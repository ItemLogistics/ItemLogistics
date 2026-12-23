// The ports of the server (#65 step 12): PR 12b-1 opens the plain HTTP port, 12d adds port 80 and the HTTPS port.
import { createAdaptorServer, type HttpBindings } from '@hono/node-server';
import { createServer, type IncomingMessage, type RequestListener, type Server, type ServerOptions } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { SecureContextOptions } from 'node:tls';
import { keepAddress } from '../front/addresses.ts';
import { NODE_HEADER_SIZE } from '../front/limits.ts';
import type { Front } from '../front/pipeline.ts';
import { errorText } from '../log.ts';
import type { Log } from '../signin/store.ts';

export interface ListenConfig {
    /** The plain HTTP port, on every address */
    readonly httpPort: number;
    /** The addresses to listen on, the first that this computer has; the tests name others */
    readonly addresses?: readonly string[];
}

export interface Listeners {
    /** The plain HTTP port that is open */
    readonly httpPort: number;
    /** Takes no new connections; resolves when the open ones have ended. */
    close(): Promise<void>;
    closeIdleConnections(): void;
    closeAllConnections(): void;
}

/** Every address: IPv6 with IPv4 on the same port (::ffff:a.b.c.d), or IPv4 alone where IPv6 is switched off. */
const EVERY_ADDRESS = ['::', '0.0.0.0'];

const LIMITS: ServerOptions = {
    headersTimeout: 30_000,
    // The upload of a large backup; every other body has a clock of its own (front/limits.ts)
    requestTimeout: 3_600_000,
    keepAliveTimeout: 130_000,
    // How often the two above are looked at; the default of 30 s would let a slow client take twice its time
    connectionsCheckingInterval: 1_000,
    maxHeaderSize: NODE_HEADER_SIZE,
};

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

function httpServer(front: Front): Server {
    const targets = new WeakMap<IncomingMessage, string>();
    const server = createAdaptorServer({
        fetch: (request, env) => {
            const { incoming } = env as HttpBindings;
            incoming.url = targets.get(incoming) ?? '';
            return front(request, env as HttpBindings);
        },
        createServer: ((options: ServerOptions, listener: RequestListener) => createServer(options, (incoming, outgoing) => {
            targets.set(incoming, incoming.url ?? '');
            incoming.url = MADE_UP;
            outgoing.once('finish', () => letGo(incoming));
            listener(incoming, outgoing);
        })) as typeof createServer,
        serverOptions: LIMITS,
    }) as Server;
    return server.on('connection', keepAddress);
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

/** Opens every port, or none: it rejects with the port in the message. */
export async function openListeners(front: Front, { httpPort, addresses = EVERY_ADDRESS }: ListenConfig, log: Log): Promise<Listeners> {
    const http = httpServer(front);
    await listen(http, httpPort, addresses);
    http.on('error', (error) => log('error', 'server error', { port: httpPort, error: errorText(error) }));
    return {
        httpPort: (http.address() as AddressInfo).port,
        close: () => new Promise((resolve) => void http.close(() => resolve())),
        closeIdleConnections: () => http.closeIdleConnections(),
        closeAllConnections: () => http.closeAllConnections(),
    };
}

/** Serves another certificate from the next connection on, without a restart. Without an HTTPS port it does nothing. */
export function swapCertificate(_context: SecureContextOptions): void {}
