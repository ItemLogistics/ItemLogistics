// The token of the unsafe requests (#65 step 12), as SessionCsrf.cs checks it: every request to a known path that is not
// GET, HEAD, OPTIONS or TRACE needs it, signed in or not, pages too (the app does not check it again), also with a
// method the path does not take. Left out are /api/v1 (its key), /api/local (the local key) and POST /api/scan/move for
// a role that may not book, which the app refuses before anything else.
//
// The token comes in the header RequestVerificationToken, else in the form field; each page masks it anew
// (../signin/csrf.ts). Signed in, only the sign-in's own token counts; not signed in, only that of the cookie inv_csrf,
// and only on a route that needs no sign-in, so a cookie another site of the same domain set opens nothing.
//
// The field may stand after a file (the import of a list), so the form is read whole and kept in call.body for the app. A
// form that is too large or too slow is answered here: no limit after this step sees that body come in.
import { timingSafeEqual } from 'node:crypto';
import { decodeQueryPart } from '../lib/aspnet-query.ts';
import { equalsIgnoreCase } from '../lib/dotnet-case.ts';
import { parseCookies } from '../signin/cookies.ts';
import { CSRF_COOKIE, decodeRaw, FIELD_NAME } from '../signin/csrf.ts';
import { FORM, FORM_LIMIT } from '../signin/logout.ts';
import { hasAccount } from './first-run.ts';
import { closed, type FrontCall, type FrontParts, type Step } from './pipeline.ts';
import { decodedPath, empty, isBelow, signInNotChecked } from './visitor.ts';

const TOKEN_HEADER = 'RequestVerificationToken';
const SAFE = ['GET', 'HEAD', 'OPTIONS', 'TRACE'];
/** Folders with a key of their own. */
const OWN_KEY = ['/api/v1', '/api/local'];
const MOVE = '/api/scan/move';
const BOOKERS = ['Admin', 'Manager', 'Staff'];

/** Whether the request needs a token. The path of a route is the one of its entry in the table, not the one the client wrote. */
function needsToken({ request, path, match, user }: FrontCall): boolean {
    if (match === null || match.kind === 'none' || SAFE.includes(request.method.toUpperCase())) return false;
    const known = match.kind === 'route' ? match.entry.pattern : decodedPath(path);
    if (OWN_KEY.some((folder) => isBelow(known, folder))) return false;
    return !(match.kind === 'route' && known === MOVE && user !== null && !BOOKERS.includes(user.role));
}

/** The raw token the visitor must have: the sign-in's, or nothing; else the cookie's, where no sign-in is needed. */
function expected({ request, match, user }: FrontCall): Buffer | null {
    if (user !== null) return decodeRaw(user.csrf);
    if (match?.kind === 'route' && match.entry.roles !== null) return null;
    return decodeRaw(parseCookies(request.headers.get('Cookie') ?? undefined).get(CSRF_COOKIE)?.value);
}

/** Exactly 64 bytes in base64url without padding. */
const MASKED = /^[A-Za-z0-9_-]{86}$/;
/** Whether a token as a page wrote it (signin/csrf.ts mask) stands for the raw one; compared in constant time. */
function fits(masked: string, raw: Buffer): boolean {
    if (!MASKED.test(masked)) return false;
    const bytes = Buffer.from(masked, 'base64url');
    return timingSafeEqual(Buffer.from(bytes.subarray(32).map((b, i) => b ^ bytes[i]!)), raw);
}

/** The most bytes of a form: signed in, what every body may have; not signed in, what the sign-in pages read (they answer 413 too). */
const SIGNED_IN_LIMIT = 30_000_000;

/** How long a body may take, in ms of waiting for the client: `grace`, then on average `rate` bytes per second, at most `longest`. */
export const BODY_CLOCK = { grace: 5000, rate: 240, longest: 300_000 };
/** The clock runs in steps of so many ms at most, and a step counts no more than that, however long the server itself stood still in it. */
const STEP = 250;

/** So many ms, and then one more round of input: after a standstill the timers come before what the client sent meanwhile. */
function pause(ms: number): { readonly over: Promise<null>; readonly stop: () => void } {
    let round: NodeJS.Immediate | undefined;
    let timer: NodeJS.Timeout | undefined;
    const over = new Promise<null>((resolve) => { timer = setTimeout(() => { round = setImmediate(resolve, null); }, ms); });
    return { over, stop: () => { clearTimeout(timer); clearImmediate(round); } };
}

/**
 * The whole body; or the answer 413 when it has more than `limit` bytes, 408 when it comes too slowly. The rest of a
 * refused one is left to the server: a cancel would close the connection before the answer is out. Throws when it breaks off.
 */
export async function readBody(request: Request, limit: number, clock = BODY_CLOCK): Promise<Uint8Array<ArrayBuffer> | Response> {
    if (Number(request.headers.get('Content-Length') ?? 0) > limit) return empty(413);
    if (request.body === null) return new Uint8Array(0);
    const reader = (request.body as ReadableStream<Uint8Array>).getReader();
    // One buffer that grows: a list of millions of tiny pieces would take many times their size
    let bytes = new Uint8Array(Math.min(limit, 65_536));
    let size = 0;
    let waited = 0;
    try {
        for (;;) {
            const allowed = Math.min(clock.longest, Math.max(clock.grace, size / clock.rate * 1000));
            const reading = reader.read();
            let next: Awaited<typeof reading> | null = null;
            while (next === null) {
                const step = Math.max(0, Math.min(STEP, allowed - waited));
                const from = performance.now();
                const { over, stop } = pause(step);
                next = await Promise.race([reading, over]).finally(stop);
                waited += Math.min(step, performance.now() - from);
                if (next === null && waited >= allowed) return new Response(null, { status: 408, headers: { Connection: 'close' } });
            }
            if (next.done) return bytes.subarray(0, size);
            const end = size + next.value.byteLength;
            if (end > limit) return empty(413);
            if (end > bytes.length) {
                const larger = new Uint8Array(Math.min(limit, Math.max(end, bytes.length * 2)));
                larger.set(bytes.subarray(0, size));
                bytes = larger;
            }
            bytes.set(next.value, size);
            size = end;
        }
    } finally {
        reader.releaseLock();
    }
}

// The limits of .NET's form reader: a form beyond them cannot be read, so it has no token.
const MAX_VALUES = 1024;
const MAX_NAME = 2048;
const MAX_VALUE = 4 * 1024 * 1024;
const MAX_BOUNDARY = 128;
const MAX_PART_HEADERS = 16;
const MAX_PART_HEAD = 16_384;

// A form may have 30 MB, and one thread answers every request. So the two readers below only look for the borders of the
// fields and decode nothing but names and values that are short enough: a token has 86 characters, each at most %XX.
const TOKEN_LENGTH = 86;

/** Several values are one text with commas, which is no token. */
const joined = (values: readonly string[]): string => values.filter((value) => value !== '').join(',');

function urlencodedField(form: Buffer): string {
    const values: string[] = [];
    const end = form.at(-1) === 0x26 ? form.length - 1 : form.length; // an "&" at the end begins no pair
    for (let at = 0, pairs = 1; at <= end; pairs++) {
        const and = form.indexOf('&', at);
        const pair = form.subarray(at, and < 0 ? end : Math.min(and, end));
        at += pair.length + 1;
        const equals = pair.indexOf('=');
        const name = equals < 0 ? pair : pair.subarray(0, equals);
        const value = equals < 0 ? pair.subarray(pair.length) : pair.subarray(equals + 1);
        if (pairs > MAX_VALUES || name.length > MAX_NAME || value.length > MAX_VALUE) return '';
        if (name.length <= FIELD_NAME.length * 3 && equalsIgnoreCase(decodeQueryPart(name.toString()), FIELD_NAME))
            values.push(decodeQueryPart(value.toString('utf8', 0, TOKEN_LENGTH * 3 + 1))); // one more than fits, so that a longer one is none
    }
    return joined(values);
}

const PARAMETER = /;[ \t]*([^\s=;"]+)[ \t]*=[ \t]*(?:"([^"\\]*(?:\\.[^"\\]*)*)"|([^\s;"]+))[ \t]*/y;

/** The parameters of a header behind its beginning, by their names in small letters, the first of each; null for another or a broken header. */
function parameters(header: string, beginning: RegExp): Map<string, string> | null {
    const start = beginning.exec(header);
    if (start === null) return null;
    const found = new Map<string, string>();
    for (let at = start[0].length; at < header.length; at = PARAMETER.lastIndex) {
        PARAMETER.lastIndex = at;
        const parameter = PARAMETER.exec(header);
        if (parameter === null) return null;
        const name = parameter[1]!.toLowerCase();
        if (!found.has(name)) found.set(name, (parameter[2] ?? parameter[3])!);
    }
    return found;
}

const MULTIPART = /^multipart\/form-data[ \t]*/i;
const FIELD = /^content-disposition:[ \t]*form-data[ \t]*/i;
/** A longer line is not that of the token. */
const MAX_FIELD_LINE = 1024;

function isTokenField(headers: readonly string[]): boolean {
    const line = headers.find((header) => /^content-disposition:/i.test(header));
    const field = line === undefined || line.length > MAX_FIELD_LINE ? null : parameters(line, FIELD);
    return field !== null && !field.has('filename') && !field.has('filename*') && equalsIgnoreCase(field.get('name') ?? '', FIELD_NAME);
}

function multipartField(form: Buffer, boundary: string): string {
    const border = Buffer.from(`\r\n--${boundary}`);
    let at = border.length - 2; // the first one begins the form
    if (boundary.length > MAX_BOUNDARY || !form.subarray(0, at).equals(border.subarray(2))) return '';
    const values: string[] = [];
    for (let parts = 1; ; parts++) {
        const after = form.toString('latin1', at, at + 2);
        if (after === '--') return joined(values);
        if (after !== '\r\n' || parts > MAX_VALUES) return '';
        const rest = form.subarray(at + 2);
        const head = rest.subarray(0, MAX_PART_HEAD + 4).indexOf('\r\n\r\n');
        const end = head < 0 ? -1 : rest.indexOf(border, head + 4);
        if (end < 0) return '';
        const headers = rest.toString('latin1', 0, head).split('\r\n', MAX_PART_HEADERS + 1);
        if (headers.length > MAX_PART_HEADERS) return '';
        if (isTokenField(headers)) values.push(rest.toString('latin1', head + 4, Math.min(end, head + 4 + TOKEN_LENGTH + 1)));
        at += 2 + end + border.length;
    }
}

/** The token in the form of the request, "" without one; or the answer to a form that is too large or too slow. */
async function fieldOf(call: FrontCall): Promise<string | Response> {
    const type = call.request.headers.get('Content-Type') ?? '';
    const boundary = parameters(type, MULTIPART)?.get('boundary');
    if (boundary === undefined && !FORM.test(type)) return '';
    let body: Uint8Array<ArrayBuffer> | Response;
    try {
        body = await readBody(call.request, call.user === null ? FORM_LIMIT : SIGNED_IN_LIMIT);
    } catch {
        return ''; // the client hung up
    }
    if (body instanceof Response) return body;
    call.body = body;
    const form = Buffer.from(body.buffer, body.byteOffset, body.byteLength);
    return boundary === undefined ? urlencodedField(form) : multipartField(form, boundary);
}

// /Error is answered after the first run was looked at: before the first account it leads to the setup, whatever the token
const leadsToSetup = ({ match }: FrontCall, { db }: FrontParts): boolean =>
    match?.kind === 'route' && match.entry.pattern === '/Error' && db !== null && !hasAccount(db);

/**
 * Checks the token of a request that needs one, after checkVisitor: 400 without a body when it is missing or wrong; 413 or
 * 408 when it can only be in a form that is too large or comes too slowly.
 */
export const checkToken: Step = async (call, parts) => {
    if (call.match === null) return closed();
    if (!needsToken(call)) return null;
    if (call.signInUnknown) return signInNotChecked(call, parts);
    const raw = expected(call);
    let token: string | Response = call.request.headers.get(TOKEN_HEADER) ?? '';
    // Without a raw token nothing can fit, so the body is not even read
    if (raw !== null && token === '') token = await fieldOf(call);
    if (token instanceof Response) return token;
    return (raw !== null && fits(token, raw)) || leadsToSetup(call, parts) ? null : empty(400);
};
