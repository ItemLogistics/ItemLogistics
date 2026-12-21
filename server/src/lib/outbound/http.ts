// One outbound POST of the sender, the test buttons or the mail route (#65 step 6), with Node's fetch; the hops of the
// lookups' GET (get.ts, #65 step 7) go the same way. Node runs with
// --use-system-ca (NodeServer.cs), so an internal CA in the system store is trusted, and each hop goes through the
// proxy of HTTP_PROXY, HTTPS_PROXY, ALL_PROXY and NO_PROXY as HttpClient chose it (proxy.ts via; main.ts reads them).
//
// - One time limit for the whole send, redirects included (AbortSignal.timeout); a send never throws.
// - Redirects are followed as HttpClient follows them: at most 50; 301, 302 and 300 turn a POST into a GET without a
//   body, 303 always; 307 and 308 send the request again; never from https to http (the redirect is the answer then);
//   the Authorization header is left out after the first hop.
// - An answer is its status, its Retry-After and at most 64 KiB of its body (only when asked: the Mailjet errors,
//   which EmailSender read whole before 6c; a Mailjet error with several entries can pass 4 KiB).
// - An error before any answer is reduced to a class (rules.ts ErrorCode). No message of an error is kept: it could
//   carry the address.
// - User information in a URL (https://user:pw@host/) is left out, as HttpClient left it out; fetch would refuse it.
// - A port on fetch's block list (for example 6000, 6666, 10080), which fetch refuses before connecting, gets that hop
//   through node:http or node:https instead (same proxy, CAs, headers, time limit, also while a proxy is asked for its
//   tunnel), as HttpClient has no such list. A proxied hop goes that way too when this Node gives fetch no dispatcher
//   of the proxy (proxy.ts), so it never goes direct.
// - fetch adds headers of its own: User-Agent "node" where the adapter sets none (ntfy), Accept "*/*",
//   Accept-Language "*", Sec-Fetch-Mode "cors", Accept-Encoding "gzip, deflate".
// - The loopback guard (ITEMLOGISTICS_NODE_OUTBOUND=loopback, tests only) refuses every host but 127.0.0.0/8 and ::1
//   before connecting, also on a redirect.
import { request as httpRequest, type IncomingMessage } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { isIPv4 } from 'node:net';
import { via } from './proxy.ts';
import type { Answer, ErrorCode } from '../../notify/rules.ts';

export type Outbound = 'any' | 'loopback';

export interface Post {
    readonly url: string;
    readonly headers: Readonly<Record<string, string>>;
    readonly body: string;
    readonly timeoutMs: number;
    /** Read up to 64 KiB of the answer's body (else it is thrown away unread). */
    readonly readBody?: boolean;
}

const MAX_REDIRECTS = 50;
const MAX_BODY_BYTES = 64 * 1024;
export const REDIRECTS: ReadonlySet<number> = new Set([300, 301, 302, 303, 307, 308]);

/** The URL to send to, without user information, or null for one HttpClient would refuse (not absolute, not http or https). */
export function parseUrl(text: string): URL | null {
    try {
        const url = new URL(text);
        url.username = '';
        url.password = '';
        return url.protocol === 'http:' || url.protocol === 'https:' ? url : null;
    } catch {
        return null;
    }
}

/** A Location against the URL it came from; null when it is no http or https URL. */
export function resolveLocation(location: string, base: URL): URL | null {
    try {
        return parseUrl(new URL(location, base).href);
    } catch {
        return null;
    }
}

/** Whether the loopback guard lets a URL through. */
export function allowed(url: URL, outbound: Outbound): boolean {
    if (outbound === 'any') return true;
    return url.hostname === '[::1]' || (isIPv4(url.hostname) && url.hostname.startsWith('127.'));
}

/** The host of a URL for a log line or LastResult: never its path, query or user information. */
export function hostOf(text: string): string {
    const url = parseUrl(text);
    return url === null ? 'invalid URL' : url.host;
}

const DNS = new Set(['ENOTFOUND', 'EAI_AGAIN', 'EAI_NONAME', 'EAI_FAIL', 'EAI_NODATA']);
const RESET = new Set(['ECONNRESET', 'EPIPE', 'ECONNABORTED', 'UND_ERR_SOCKET', 'UND_ERR_CLOSED']);
const TIMEOUT = new Set(['ETIMEDOUT', 'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_HEADERS_TIMEOUT', 'UND_ERR_BODY_TIMEOUT']);

/** A network error of a node:http hop (the cause), told apart from a request node:http refused to make. */
class HopError extends Error {}

/** The class of an error fetch or a node:http hop threw. */
export function errorCode(error: unknown): ErrorCode {
    if (error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError')) return 'timeout';
    // fetch wraps every network error in a TypeError 'fetch failed' with the cause
    const wrapped = error instanceof HopError || (error instanceof TypeError && error.message === 'fetch failed');
    if (!wrapped) return 'error';
    let cause = (error as { cause?: unknown }).cause;
    if (cause instanceof Error && cause.message === 'bad port') return 'bad-port';
    for (let i = 0; i < 4 && cause instanceof Error && (cause as { code?: unknown }).code === undefined; i++) cause = cause.cause;
    const code = String((cause as { code?: unknown } | undefined)?.code ?? '');
    if (cause instanceof Error && (cause.name === 'TimeoutError' || cause.name === 'AbortError')) return 'timeout';
    if (DNS.has(code)) return 'dns';
    if (code === 'ECONNREFUSED') return 'refused';
    if (RESET.has(code)) return 'reset';
    if (TIMEOUT.has(code)) return 'timeout';
    if (/^(ERR_TLS|ERR_SSL|CERT_|UNABLE_TO_|DEPTH_ZERO|SELF_SIGNED|HOSTNAME_MISMATCH|ERR_TLS_CERT)/.test(code)) return 'tls';
    // EHOSTUNREACH, ENETUNREACH, a proxy that refused the tunnel, ... (not the air-gap drop-in: it drops the packets,
    // so a connect it blocks hangs until the budget ends it; #65 step 7i)
    return 'unreachable';
}

/** One hop's answer, from fetch or node:http. */
export interface Hop {
    readonly status: number;
    header(name: string): string | null;
    /** Up to 64 KiB of the body; the rest is thrown away. */
    text(): Promise<string>;
    /** The whole body (decompressed by fetch), or null when it has more than max bytes; rejects when it breaks off. */
    bytes(max: number): Promise<Uint8Array | null>;
    discard(): void;
}

async function firstBytes(chunks: AsyncIterable<Uint8Array>): Promise<string> {
    const got: Uint8Array[] = [];
    let size = 0;
    try {
        for await (const chunk of chunks) {
            got.push(chunk);
            size += chunk.length;
            if (size >= MAX_BODY_BYTES) break;
        }
    } catch {
        // cut off or timed out: what came is enough for an error text
    }
    return Buffer.concat(got).subarray(0, MAX_BODY_BYTES).toString('utf8');
}

/**
 * Reads a body up to max bytes: null when there is more, an error when it breaks off. Returning from the loop ends the
 * iterator, and that stops the rest: it cancels fetch's stream and destroys node:http's answer (viaNode destroys it as
 * well), so the rest of a big body is not read.
 */
async function capped(chunks: AsyncIterable<Uint8Array>, max: number): Promise<Uint8Array | null> {
    const got: Uint8Array[] = [];
    let size = 0;
    for await (const chunk of chunks) {
        size += chunk.length;
        if (size > max) return null;
        got.push(chunk);
    }
    return new Uint8Array(Buffer.concat(got));
}

export interface Request {
    readonly method: string;
    readonly headers: Record<string, string>;
    readonly body: string | undefined;
    readonly signal: AbortSignal;
}

async function viaFetch(url: URL, r: Request): Promise<Hop> {
    const { dispatcher, agent } = via(url);
    // A proxy without fetch's dispatcher of it (proxy.ts dispatcherOf): node:http(s) with its agent, not direct
    if (agent !== undefined && dispatcher === undefined) return viaNode(url, r);
    // dispatcher is undici's option of Node's fetch; without one the hop goes direct
    const init = { method: r.method, headers: r.headers, body: r.body, redirect: 'manual', signal: r.signal, ...(dispatcher && { dispatcher }) } as RequestInit;
    const res = await fetch(url, init);
    const discard = (): void => void res.body?.cancel().catch(() => {});
    return {
        status: res.status, header: (name) => res.headers.get(name), discard,
        text: () => (res.body === null ? Promise.resolve('') : firstBytes(res.body)),
        bytes: (max) => (res.body === null ? Promise.resolve(new Uint8Array()) : capped(res.body, max)),
    };
}

// A hop to a port fetch refuses: node:http(s) with the same proxy (proxy.ts via) and the same CAs. The time limit is
// kept here, not by node:http's signal option, which a hop through a proxy does not heed while it waits for its tunnel.
function viaNode(url: URL, r: Request): Promise<Hop> {
    const headers = r.body === undefined ? r.headers : { ...r.headers, 'Content-Length': String(Buffer.byteLength(r.body)) };
    return new Promise((resolve, reject) => {
        const { agent } = via(url);
        const request = (url.protocol === 'https:' ? httpsRequest : httpRequest)(url, { method: r.method, headers, ...(agent && { agent }) }, (res) => resolve(hop(res)));
        // Until the answer is read or thrown away: a stalled body ends at the time limit too
        const done = (): void => r.signal.removeEventListener('abort', abort);
        const abort = (): void => {
            done();
            request.destroy();
            reject(r.signal.reason);
        };
        const hop = (res: IncomingMessage): Hop => ({
            status: res.statusCode ?? 0,
            header: (name) => {
                const value = res.headers[name.toLowerCase()];
                return value === undefined ? null : Array.isArray(value) ? value.join(', ') : value;
            },
            text: async () => {
                try {
                    return await firstBytes(res);
                } finally {
                    done();
                    res.destroy();
                }
            },
            bytes: async (max) => {
                try {
                    return await capped(res, max);
                } finally {
                    done();
                    res.destroy();
                }
            },
            discard: () => {
                done();
                res.destroy();
            },
        });
        request.on('error', (error) => {
            done();
            reject(r.signal.aborted ? r.signal.reason : new HopError('request failed', { cause: error }));
        });
        if (r.signal.aborted) return abort();
        r.signal.addEventListener('abort', abort, { once: true });
        request.end(r.body);
    });
}

/** One hop: fetch, or node:http(s) for a port fetch refuses. */
export function hop(url: URL, r: Request): Promise<Hop> {
    return viaFetch(url, r).catch((error: unknown) => {
        if (errorCode(error) === 'bad-port') return viaNode(url, r);
        throw error;
    });
}

/** Sends a POST; resolves with the answer or the class of the error, never rejects. */
export async function post(request: Post, outbound: Outbound): Promise<Answer> {
    const first = parseUrl(request.url);
    if (first === null) return { error: 'invalid-url' };
    let url: URL = first;
    const signal = AbortSignal.timeout(request.timeoutMs);
    let method = 'POST';
    let body: string | undefined = request.body;
    let headers: Record<string, string> = { ...request.headers };
    try {
        for (let hops = 0; ; hops++) {
            if (!allowed(url, outbound)) return { error: 'blocked (test)' };
            const r = { method, headers, body, signal };
            const res = await hop(url, r);
            const location = res.header('location');
            const next: URL | null = location === null ? null : resolveLocation(location, url);
            const follow = REDIRECTS.has(res.status) && next !== null && hops < MAX_REDIRECTS
                && !(url.protocol === 'https:' && next.protocol === 'http:');
            if (!follow) {
                const text = request.readBody ? await res.text() : '';
                if (!request.readBody) res.discard();
                return { status: res.status, retryAfter: res.header('retry-after'), body: text };
            }
            res.discard();
            if (res.status === 303 || (method === 'POST' && res.status <= 302)) {
                method = 'GET';
                body = undefined;
                headers = Object.fromEntries(Object.entries(headers).filter(([name]) => name.toLowerCase() !== 'content-type'));
            }
            headers = Object.fromEntries(Object.entries(headers).filter(([name]) => name.toLowerCase() !== 'authorization'));
            url = next!;
        }
    } catch (error) {
        return { error: errorCode(error) };
    }
}
