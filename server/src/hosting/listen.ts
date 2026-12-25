// The ports of the server (#65 step 12): the plain HTTP port and, with a certificate, the HTTPS port and port 80, which
// leads to it (redirects.ts). HTTPS speaks HTTP/1.1 over TLS 1.2 and 1.3.
import { createAdaptorServer, type HttpBindings } from '@hono/node-server';
import { createServer, type IncomingMessage, type RequestListener, type Server, type ServerOptions } from 'node:http';
import { createServer as createTlsServer, type Server as TlsServer } from 'node:https';
import type { AddressInfo, Socket } from 'node:net';
import type { SecureContextOptions, TlsOptions, TLSSocket } from 'node:tls';
import { keepAddress } from '../front/addresses.ts';
import { NODE_HEADER_SIZE } from '../front/limits.ts';
import type { Front } from '../front/pipeline.ts';
import { errorText } from '../log.ts';
import type { Log } from '../signin/store.ts';
import { REDIRECT_PORT } from './redirects.ts';

export interface TlsConfig {
    /** The HTTPS port, on every address */
    readonly port: number;
    /** The certificate with its key (certificate.ts) */
    readonly certificate: SecureContextOptions;
    /** For certificates from Let's Encrypt (acme/challenges.ts); without it a client gets HTTP/1.1 or no connection */
    readonly challenges?: { readonly choose: NonNullable<TlsOptions['ALPNCallback']>; end(socket: TLSSocket): boolean };
    /** The plain port that leads to it; the tests name another */
    readonly redirectPort?: number;
}

export interface ListenConfig {
    /** The plain HTTP port, on every address */
    readonly httpPort: number;
    /** null or left out: no HTTPS, and port 80 stays closed */
    readonly tls?: TlsConfig | null;
    /** The addresses to listen on, the first that this computer has; the tests name others */
    readonly addresses?: readonly string[];
}

export interface Listeners {
    /** The plain HTTP port that is open */
    readonly httpPort: number;
    /** The HTTPS port that is open; null: none */
    readonly httpsPort: number | null;
    /** Serves another certificate from the next connection on, without a restart. Without an HTTPS port it does nothing. */
    swapCertificate(certificate: SecureContextOptions): void;
    /** Takes no new connections; resolves when the open ones have ended. */
    close(): Promise<void>;
    closeIdleConnections(): void;
    closeAllConnections(): void;
}

/** Every address: IPv6 with IPv4 on the same port (::ffff:a.b.c.d), or IPv4 alone where IPv6 is switched off. */
const EVERY_ADDRESS = ['::', '0.0.0.0'];

const LIMITS: ServerOptions = {
    headersTimeout: 30_000,
    // The upload of a backup of 4096 MB with 2.4 Mbit/s; every other body has a clock of its own (front/limits.ts)
    requestTimeout: 4 * 3_600_000,
    keepAliveTimeout: 130_000,
    // How often the two above are looked at; the default of 30 s would let a slow client take twice its time
    connectionsCheckingInterval: 1_000,
    maxHeaderSize: NODE_HEADER_SIZE,
};

const TLS_LIMITS = { handshakeTimeout: 10_000, minVersion: 'TLSv1.2' } as const;

// @hono/node-server makes a Request from the target and the Host header and answers 400 to some it cannot put in a URL,
// before the front sees them. So it gets this address instead, and the front reads the raw target, which is put back.
const MADE_UP = 'http://front/';

/**
 * Takes the web stream off a body nobody read to its end, once the answer is out. The library then reads the rest and
 * throws it away, so that the connection stays open for the next request; but the stream pauses the socket after every
 * chunk, and the library would close the connection after half a second instead.
 */
function letGo(incoming: IncomingMessage): void {
    if (!incoming.readableEnded) incoming.removeAllListeners('data');
}

type MakeServer = (options: ServerOptions, listener: RequestListener) => Server;

function httpServer(front: Front, make: MakeServer): Server {
    const targets = new WeakMap<IncomingMessage, string>();
    return createAdaptorServer({
        fetch: (request, env) => {
            const { incoming } = env as HttpBindings;
            incoming.url = targets.get(incoming) ?? '';
            return front(request, env as HttpBindings);
        },
        createServer: ((options: ServerOptions, listener: RequestListener) => make(options, (incoming, outgoing) => {
            targets.set(incoming, incoming.url ?? '');
            incoming.url = MADE_UP;
            outgoing.once('finish', () => letGo(incoming));
            listener(incoming, outgoing);
        })) as typeof createServer,
        serverOptions: LIMITS,
    }) as Server;
}

const plainServer = (front: Front): Server => httpServer(front, createServer).on('connection', keepAddress);

/** The HTTPS server, and the end of every connection to it: Node knows only those whose handshake is done. */
function tlsServer(front: Front, { certificate, challenges }: TlsConfig): { readonly server: TlsServer; cutAll(): void } {
    const open = new Set<Socket>();
    // Over the connection of a challenge a request may come right behind the handshake
    const guarded = (listener: RequestListener): RequestListener => (challenges === undefined ? listener : (incoming, outgoing) => {
        if (!challenges.end(incoming.socket as TLSSocket)) listener(incoming, outgoing);
    });
    const server = httpServer(front, (options, listener) => createTlsServer(
        { ...options, ...TLS_LIMITS, ...certificate, ...(challenges && { ALPNCallback: challenges.choose }) }, guarded(listener))) as TlsServer;
    if (challenges !== undefined) server.on('secureConnection', (socket) => void challenges.end(socket));
    server.on('secureConnection', keepAddress);
    server.on('connection', (socket: Socket) => {
        open.add(socket);
        socket.once('close', () => open.delete(socket));
    });
    return { server, cutAll: () => open.forEach((socket) => socket.destroy()) };
}

const codeOf = (error: unknown): string | undefined => (error as NodeJS.ErrnoException).code;

/** Listens on the first of the addresses this computer has. */
async function listen(server: Server, port: number, addresses: readonly string[]): Promise<void> {
    for (const [i, host] of addresses.entries()) {
        try {
            await new Promise<void>((resolve, reject) => {
                server.once('error', reject);
                server.listen({ port, host }, () => {
                    server.off('error', reject);
                    resolve();
                });
            });
            return;
        } catch (error) {
            const code = codeOf(error);
            if ((code === 'EAFNOSUPPORT' || code === 'EADDRNOTAVAIL') && i < addresses.length - 1) continue;
            const why = code === 'EADDRINUSE' ? 'is taken by another program'
                : code === 'EACCES' ? 'may not be opened by this user' : `cannot be opened (${errorText(error)})`;
            throw new Error(`port ${port} ${why}`, { cause: error });
        }
    }
}

const portOf = (server: Server): number => (server.address() as AddressInfo).port;

const closed = (server: Server): Promise<void> => new Promise((resolve) => void server.close(() => resolve()));

/** Opens every port, or none: it rejects with the port in the message. */
export async function openListeners(front: Front, { httpPort, tls = null, addresses = EVERY_ADDRESS }: ListenConfig, log: Log): Promise<Listeners> {
    const secure = tls === null ? null : tlsServer(front, tls);
    const plan: (readonly [Server, number])[] = [[plainServer(front), httpPort]];
    if (tls !== null && secure !== null) plan.push([plainServer(front), tls.redirectPort ?? REDIRECT_PORT], [secure.server, tls.port]);
    const twice = plan.map(([, port]) => port).find((port, i, all) => port !== 0 && all.indexOf(port) !== i);
    if (twice !== undefined) throw new Error(`port ${twice} is set for HTTPS, but plain HTTP needs it`);

    const servers: Server[] = [];
    try {
        for (const [server, port] of plan) {
            await listen(server, port, addresses);
            servers.push(server);
            server.on('error', (error) => log('error', 'server error', { port, error: errorText(error) }));
        }
    } catch (error) {
        const done = servers.map(closed);
        servers.forEach((server) => server.closeAllConnections());
        await Promise.all(done);
        throw error;
    }
    return {
        httpPort: portOf(servers[0]!),
        httpsPort: secure === null ? null : portOf(secure.server),
        // A context of its own: what is left out here would go back to Node's default
        swapCertificate: (certificate) => secure?.server.setSecureContext({ minVersion: TLS_LIMITS.minVersion, ...certificate }),
        close: async () => void await Promise.all(servers.map(closed)),
        closeIdleConnections: () => servers.forEach((server) => server.closeIdleConnections()),
        closeAllConnections: () => {
            servers.forEach((server) => server.closeAllConnections());
            secure?.cutAll();
        },
    };
}
