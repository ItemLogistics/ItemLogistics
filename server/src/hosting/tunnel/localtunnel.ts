// A tunnel of localtunnel.me (#65 step 12, PR 12f; TunnelService.cs before), without a program. The service is asked for an
// address of the wanted name and says on which of its ports it takes connections. Up to ten are kept open there; when a visitor
// comes, the service sends the request over one of them, and only then the connection to this server is opened.
import type { LookupAddress } from 'node:dns';
import { connect, type Socket, type TcpNetConnectOpts } from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';
import { allowed, parseUrl, type Outbound } from '../../lib/outbound/http.ts';
import { known } from '../../lib/outbound/names.ts';
import { errorText } from '../../log.ts';
import { TunnelError } from './errors.ts';
import { get, WrongAnswer } from './get.ts';
import type { Attempt, Started } from './start.ts';

const MOST_CONNECTIONS = 10;
const MAX_ANSWER = 64 * 1024;

interface Place { readonly url: string; readonly port: number; readonly connections: number }

const unexpected = (): TunnelError => new TunnelError((t) => t('localtunnel.me returned an unexpected response.'));
const whole = (value: unknown): number => (typeof value === 'number' && Number.isInteger(value) ? value : 0);

/** What the service says to one question, or null when it is not what it should be. */
async function ask(subdomain: string, { services, names, outbound }: Attempt, signal: AbortSignal): Promise<Place | null> {
    const answer = await get(new URL(encodeURIComponent(subdomain), services.localtunnel).href, { names, outbound, signal });
    let text = '';
    for await (const chunk of answer.setEncoding('utf8')) if ((text += chunk).length > MAX_ANSWER) return null;
    let said: Record<string, unknown> | null;
    try {
        said = JSON.parse(text) as Record<string, unknown> | null;
    } catch {
        return null;
    }
    const url = said?.['url'], port = whole(said?.['port']), most = whole(said?.['max_conn_count']);
    // The page makes a link of the address
    if (typeof url !== 'string' || parseUrl(url) === null || port < 1 || port > 65_535) return null;
    return { url, port, connections: Math.min(most > 0 ? most : MOST_CONNECTIONS, MOST_CONNECTIONS) };
}

async function placeOf(subdomain: string, attempt: Attempt): Promise<Place> {
    const { times: { ask: limit, retries }, services, log, signal } = attempt;
    for (let tries = 0; ; tries++) {
        const late = AbortSignal.timeout(limit);
        try {
            const place = await ask(subdomain, attempt, AbortSignal.any([signal, late]));
            if (place === null) throw unexpected();
            return place;
        } catch (error) {
            if (signal.aborted || error instanceof TunnelError) throw error;
            // A service that says nothing is not asked again: until a start has ended the page offers no other tunnel
            if (late.aborted) throw new Error(`no answer from ${new URL(services.localtunnel).host}`);
            const pause = retries[tries];
            if (pause === undefined) throw error instanceof WrongAnswer ? unexpected() : error;
            log('warn', 'localtunnel.me cannot be reached yet', { event: 'tunnel-retry', attempt: tries + 1, of: retries.length + 1, error: errorText(error) });
            await sleep(pause, undefined, { signal });
        }
    }
}

/** An open connection, or an error; the signal destroys it at any time. */
function opened(options: TcpNetConnectOpts, limitMs: number, signal: AbortSignal): Promise<Socket> {
    return new Promise((resolve, reject) => {
        const socket = connect(options);
        const end = (): void => void socket.destroy(new Error('stopped'));
        const timer = setTimeout(() => socket.destroy(new Error('no answer in time')), limitMs);
        signal.addEventListener('abort', end, { once: true });
        socket.on('error', reject);
        socket.once('close', () => {
            clearTimeout(timer);
            signal.removeEventListener('abort', end);
            reject(new Error('closed'));
        });
        socket.once('connect', () => {
            clearTimeout(timer);
            resolve(socket);
        });
        if (signal.aborted) end();
    });
}

const closed = (socket: Socket): Promise<void> =>
    new Promise((resolve) => (socket.closed ? resolve() : void socket.once('close', () => resolve())));

/** Waits on an open connection for a request and carries it to this server, until one of the two sides ends. */
async function carry(remote: Socket, port: number, limitMs: number, signal: AbortSignal): Promise<void> {
    remote.setKeepAlive(true, 30_000);
    const first = await new Promise<Buffer | null>((resolve) => {
        remote.once('data', (chunk: Buffer) => {
            remote.pause();
            resolve(chunk);
        });
        remote.once('close', () => resolve(null));
    });
    if (first === null) return;
    let local: Socket;
    try {
        local = await opened({ host: '127.0.0.1', port }, limitMs, signal);
    } catch (error) {
        remote.destroy();
        throw error;
    }
    remote.once('close', () => local.destroy());
    // What was written still goes out: end() closes the connection after the last byte
    local.once('close', () => remote.end(() => remote.destroy()));
    local.write(first);
    remote.pipe(local);
    local.pipe(remote, { end: false });
    await Promise.all([closed(remote), closed(local)]);
}

/**
 * The addresses of the service's host for all connections together: one lookup a round. They are kept until connecting to them
 * fails.
 */
function sharedAddresses(host: string, { names, outbound, signal }: Attempt): { get(): Promise<readonly LookupAddress[]>; failed(round: readonly LookupAddress[]): void } {
    let round: Promise<readonly LookupAddress[]> | null = null;
    let last: readonly LookupAddress[] | null = null;
    return {
        get: () => (round ??= names.resolve(host, signal).then((found) => {
            if (!found.every(({ address }) => passes(address, outbound))) throw new Error('blocked (test)');
            return (last = found);
        }).catch((error: unknown) => {
            round = null;
            throw error;
        })),
        failed: (addresses) => {
            if (addresses === last) round = last = null;
        },
    };
}
const passes = (address: string, outbound: Outbound): boolean => allowed(new URL(`http://${address.includes(':') ? `[${address}]` : address}/`), outbound);

/** Keeps one connection open until the tunnel is stopped. */
async function keepConnection(place: Place, host: string, addresses: ReturnType<typeof sharedAddresses>, { port, times, signal }: Attempt): Promise<void> {
    let pause = times.pause;
    while (!signal.aborted) {
        let remote: Socket | null = null;
        let round: readonly LookupAddress[] | null = null;
        try {
            round = await addresses.get();
            remote = await opened({ host, port: place.port, lookup: known(round) }, times.connect, signal);
        } catch {
            if (round !== null) addresses.failed(round);
        }
        if (remote !== null) {
            pause = times.pause;
            await carry(remote, port, times.connect, signal).catch(() => {});
        }
        await sleep(pause, undefined, { signal }).catch(() => {});
        if (remote === null) pause = Math.min(pause * 2, times.longestPause);
    }
}

export async function startLocaltunnel(subdomain: string, attempt: Attempt): Promise<Started> {
    const place = await placeOf(subdomain, attempt);
    attempt.signal.throwIfAborted();
    const host = new URL(attempt.services.localtunnel).hostname;
    const addresses = sharedAddresses(host, attempt);
    for (let i = 0; i < place.connections; i++) void keepConnection(place, host, addresses, attempt);
    return { url: place.url, ended: null };
}
