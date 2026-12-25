// The limits of a request (#65 step 12, PR 12b-2): the size of its head, a well-formed Host, the size of its body and
// the time its body may take. Kestrel held the same ones, but for the longest time of a body, which is new.
//
// checkHead comes before everything else. The body counts only once it is read: a request that is refused before (404,
// 401, a token that is not in the header of a request without a form) gets that answer, however large or slow its body
// is. So withBodyLimits stands around the call of the app, and also around a step before it that reads the body: the
// token step, when the token can only be in a form field. That one takes FORM_LIMITS. Without it such a body would have
// no clock but the four hours the HTTP server gives a whole request.
import type { IncomingMessage } from 'node:http';
import { queryValues } from '../lib/aspnet-query.ts';
import { equalsIgnoreCase } from '../lib/dotnet-case.ts';
import type { RouteEntry } from '../routes/table.ts';
import { isHost } from './addresses.ts';

/** The request line with its line end */
const MAX_LINE = 8192;
/** All header lines with their line ends */
const MAX_HEADERS = 32_768;
const MAX_HEADER_COUNT = 100;
/** maxHeaderSize of the HTTP server: above both limits together, so that checkHead tells which one was passed. */
export const NODE_HEADER_SIZE = 65_536;

export interface BodyLimits {
    /** In bytes */
    readonly max: number;
    /** null: no clock, only the limit the HTTP server has for a whole request */
    readonly clock: BodyClock | null;
}

/** Only the time spent waiting for the client counts. */
export interface BodyClock {
    /** So long a body may be slower, in ms */
    readonly grace: number;
    /** Bytes per second on average after that */
    readonly rate: number;
    /** The longest time for a whole body, in ms */
    readonly longest: number;
}

export const BODY_LIMITS: BodyLimits = { max: 30_000_000, clock: { grace: 5000, rate: 240, longest: 300_000 } };

/** For a step that reads a form before the app: the same clock; readForm (signin/logout.ts) has a size limit of its own. */
export const FORM_LIMITS: BodyLimits = { max: Infinity, clock: BODY_LIMITS.clock };

/** The clock runs in steps of so many ms at most, and a step counts no more than that, however long the server itself stood still in it. */
const STEP = 250;

/** So many ms, and then one more round of input: after a standstill the timers come before what the client sent meanwhile. */
function pause(ms: number): { readonly over: Promise<null>; readonly stop: () => void } {
    let round: NodeJS.Immediate | undefined;
    let timer: NodeJS.Timeout | undefined;
    const over = new Promise<null>((resolve) => { timer = setTimeout(() => { round = setImmediate(resolve, null); }, ms); });
    return { over, stop: () => { clearTimeout(timer); clearImmediate(round); } };
}

/** What a clock keeps between two pieces of a body. */
export interface BodyProgress { received: number; waited: number }

/** The next piece of a body; null when the clock ran out, or once `given up` says that nobody waits for it any more. */
export async function nextPiece(
    reader: ReadableStreamDefaultReader<Uint8Array>, clock: BodyClock | null, progress: BodyProgress, givenUp: () => boolean = () => false,
): Promise<Awaited<ReturnType<typeof reader.read>> | null> {
    const reading = reader.read();
    if (clock === null) return reading;
    const allowed = Math.min(clock.longest, Math.max(clock.grace, progress.received / clock.rate * 1000));
    for (;;) {
        const step = Math.max(0, Math.min(STEP, allowed - progress.waited));
        const from = performance.now();
        const { over, stop } = pause(step);
        const next = await Promise.race([reading, over]).finally(stop);
        progress.waited += Math.min(step, performance.now() - from);
        if (next !== null) return next;
        if (progress.waited < allowed && !givenUp()) continue;
        reading.catch(() => {}); // a client that hangs up later is no error of anybody
        return null;
    }
}

/** The field `upload` of a route entry: what takes a large file, for these roles. */
export interface Upload {
    /** Left out: the whole route */
    readonly handler?: string;
    readonly roles: string;
    readonly maxBody: number;
}

// The connection cannot be used again: the rest of the request may still be on its way
const refusal = (status: number): Response => new Response(null, { status, headers: { Connection: 'close', 'Content-Length': '0' } });

const utf8 = new TextDecoder('utf-8', { fatal: true });

// Node hands on a header as one character per byte
function isUtf8(value: string): boolean {
    if (!/[\x80-\xff]/.test(value)) return true;
    try {
        utf8.decode(Buffer.from(value, 'latin1'));
        return true;
    } catch {
        return false;
    }
}

/** null to go on; else 414 for a long request line, 431 for large or many headers, 400 for a broken header or Host. */
export function checkHead(incoming: IncomingMessage): Response | null {
    const { rawHeaders, httpVersion } = incoming;
    if (`${incoming.method} ${incoming.url} HTTP/${httpVersion}\r\n`.length > MAX_LINE) return refusal(414);
    // name: value and the line end
    const size = rawHeaders.reduce((sum, text) => sum + text.length + 2, 0);
    if (rawHeaders.length / 2 > MAX_HEADER_COUNT || size > MAX_HEADERS) return refusal(431);
    const hosts = rawHeaders.filter((_, i) => i % 2 === 1 && rawHeaders[i - 1]!.toLowerCase() === 'host');
    if (hosts.length > 1 || (hosts.length === 0 && httpVersion !== '1.0')) return refusal(400);
    if (hosts.some((host) => host !== '' && !isHost(host)) || !rawHeaders.every(isUtf8)) return refusal(400);
    return null;
}

/**
 * The limits of the matched route: those of its upload for a visitor with its role, and only for its handler (?handler=) when it names
 * one, else the usual ones.
 */
export function bodyLimits(entry: RouteEntry & { readonly upload?: Upload }, query: string, roles: readonly string[] | null): BodyLimits {
    const { upload } = entry;
    if (upload === undefined || roles === null || !upload.roles.split(',').some((role) => roles.includes(role))) return BODY_LIMITS;
    const large: BodyLimits = { max: upload.maxBody, clock: null };
    if (upload.handler === undefined) return large;
    const handler = queryValues(query, 'handler')[0];
    return handler !== undefined && equalsIgnoreCase(handler, upload.handler) ? large : BODY_LIMITS;
}

/**
 * Hands the body of a request, cut off at the limits, to the app or to a step that reads it, and gives what that makes
 * of it. Instead 413 for a body that is too large, before anything is read when its length is known, and 408 for one
 * that comes too slowly; both whatever the reader makes of the broken body.
 */
export async function withBodyLimits<T>(
    request: Request, limits: BodyLimits, send: (body: ReadableStream<Uint8Array> | null) => T | Promise<T>,
): Promise<T | Response> {
    const source = request.body;
    if (source === null) return send(null);
    if (Number(request.headers.get('content-length') ?? 0) > limits.max) return refusal(413);

    const reader = source.getReader() as ReadableStreamDefaultReader<Uint8Array>;
    const { promise: refused, resolve: refuse } = Promise.withResolvers<void>();
    let verdict: Response | null = null;
    const progress: BodyProgress = { received: 0, waited: 0 };
    let over = false;
    const { max, clock } = limits;
    const ended = (): boolean => over || verdict !== null;
    const body = new ReadableStream<Uint8Array>({
        pull(controller) {
            // The source is only left alone, not cancelled: that would close the connection before the answer is out
            const stop = (status: number): void => {
                verdict = refusal(status);
                refuse(); // first, so that it wins over a reader that fails at once
                controller.error(new Error(status === 413 ? 'the body is too large' : 'the body came too slowly'));
            };
            return nextPiece(reader, clock, progress, ended).then((next) => {
                if (ended()) return;
                if (next === null) return stop(408);
                if (next.done) return controller.close();
                progress.received += next.value.byteLength;
                if (progress.received > max) return stop(413);
                controller.enqueue(next.value);
            }, (error: unknown) => {
                if (!ended()) controller.error(error);
            });
        },
        cancel() {
            over = true;
        },
    }, { highWaterMark: 0 });
    try {
        const answer = await Promise.race([refused, send(body)]);
        return verdict ?? answer as T;
    } finally {
        over = true;
    }
}
