// A JSON body bound as the .NET app's minimal API binds a record parameter (or ReadFromJsonAsync reads it), with the
// web defaults of System.Text.Json (#65 steps 6d and 7). Checked against .NET 11 (server/test/json-body.test.ts):
// - The body: a request without one (Content-Length: 0) is a binding error; a content type that is not JSON is 415;
//   the body is read in the charset of the content type as .NET reads it (one .NET does not have throws: 500).
// - The value must be a JSON object (a leading byte order mark skipped), nested at most 64 deep; null, an array or any
//   JSON error is a binding error. Other members are skipped (their bytes never decoded, as in .NET).
// - Fields match their names ignoring case (OrdinalIgnoreCase); the last of a name counts. A missing field gets its
//   default: the record's own (RotateApiKeyInput(GraceHours = 0)), else 0, false or null.
// - string: a JSON string (valid UTF-16) or null. int: a JSON integer within 32 bits, or a string holding one ("+30"
//   and "030" too, no white space). bool: true or false, never a string. decimal: a JSON number with its digits and
//   scale (1.250 stays 1.250), or a string holding one. null for int, bool or decimal: an error, unless the field is
//   nullable (int?, bool?, decimal?). long: as int, within 64 bits; above 2^53 the number is the nearest one JavaScript
//   has, which is enough to compare it with a limit.
// - { type: 'list', of: fields } (#65 step 10, List<Record>?): a JSON array whose members bind as a body does; a null
//   member stays null, null or a missing field is null, any other value is a binding error.
// - Not .NET's: a field marked required that is missing or null is a binding error (only for new routes).
// Each route says when the body is bound and how a binding error is answered:
// - phase 'binding': a typed handler parameter, bound before the handler's module check; 'handler': ReadFromJsonAsync
//   in the handler, after it.
// - onError 'aspnet': 415 or 400 without a body, as .NET answers in Production; 'json': 400 {"error": ...} (#80).
// - maxBytes: a larger body is not parsed, on the one thread that answers every request, but answered 413 (not .NET's).
import type { Context } from 'hono';
import type { Translate } from '../modules/texts/catalog.ts';
import { empty, jsonError } from './answers.ts';
import { Decimal, parseDecimal } from './decimal.ts';
import { equalsIgnoreCase } from './dotnet-case.ts';

export type Phase = 'binding' | 'handler';
export type OnError = 'aspnet' | 'json';
export type FieldType = 'string' | 'string?' | 'int' | 'int?' | 'long' | 'bool' | 'bool?' | 'decimal' | 'decimal?';
type Value<T extends FieldType> = T extends 'int' | 'long' ? number : T extends 'bool' ? boolean : T extends 'decimal' ? Decimal
    : T extends 'int?' ? number | null : T extends 'bool?' ? boolean | null : T extends 'decimal?' ? Decimal | null : string | null;
export interface FieldSpec {
    readonly type: FieldType;
    /** The record's default for a missing field. */
    readonly default?: string | number | boolean | Decimal | null;
    /** Missing or null is a binding error (not .NET's). */
    readonly required?: boolean;
}
/** A list of records: each member binds to the fields `of`. */
export interface ListSpec {
    readonly type: 'list';
    readonly of: Fields;
}
export type Fields = { readonly [name: string]: FieldType | FieldSpec | ListSpec };
type ValueOf<F> = F extends { readonly type: 'list'; readonly of: infer O extends Fields } ? readonly (Bound<O> | null)[] | null
    : F extends FieldType ? Value<F> : F extends { readonly type: infer T extends FieldType } ? Value<T> : never;
export type Bound<F extends Fields> = { -readonly [K in keyof F]: ValueOf<F[K]> };

/** System.Text.Json's default MaxDepth. */
const MAX_DEPTH = 64;

/**
 * The members of a JSON object at its top level, in their order and with duplicates, as the bytes of each value, and its
 * deepest nesting. The body is valid JSON; the structural characters are ASCII, which UTF-8 never uses inside another
 * character, so the bytes are read as they are.
 */
function members(bytes: Uint8Array): { list: [string, Uint8Array][]; depth: number } {
    const loose = new TextDecoder('utf-8');
    const list: [string, Uint8Array][] = [];
    let depth = 0, deepest = 0, key = '', from = 0, inValue = false;
    for (let i = 0; i < bytes.length; i++) {
        const ch = bytes[i];
        if (ch === 0x22) { // "
            const start = i;
            for (i++; bytes[i] !== 0x22; i++) if (bytes[i] === 0x5c) i++;
            if (depth === 1 && !inValue) key = JSON.parse(loose.decode(bytes.subarray(start, i + 1))) as string;
        } else if (ch === 0x7b || ch === 0x5b) { // { [
            deepest = Math.max(deepest, ++depth);
        } else if (ch === 0x7d || ch === 0x5d) { // } ]
            if (depth === 1 && inValue) list.push([key, bytes.subarray(from, i)]);
            depth--;
        } else if (depth === 1 && ch === 0x3a) { // :
            [inValue, from] = [true, i + 1];
        } else if (depth === 1 && ch === 0x2c) { // ,
            list.push([key, bytes.subarray(from, i)]);
            inValue = false;
        }
    }
    return { list, depth: deepest };
}

/** The bytes of each element of a JSON array, read as members() reads an object. */
function elements(bytes: Uint8Array): Uint8Array[] {
    const list: Uint8Array[] = [];
    let depth = 0, from = 0, any = false;
    for (let i = 0; i < bytes.length; i++) {
        const ch = bytes[i]!;
        if (depth === 1 && ch > 0x20 && ch !== 0x5d) any = true;
        if (ch === 0x22) { // "
            for (i++; bytes[i] !== 0x22; i++) if (bytes[i] === 0x5c) i++;
        } else if (ch === 0x7b || ch === 0x5b) { // { [
            if (++depth === 1) from = i + 1;
        } else if (ch === 0x7d || ch === 0x5d) { // } ]
            if (depth-- === 1 && any) list.push(bytes.subarray(from, i));
        } else if (depth === 1 && ch === 0x2c) { // ,
            list.push(bytes.subarray(from, i));
            from = i + 1;
        }
    }
    return list;
}

const INT = /^[+-]?[0-9]+$/;
const inInt32 = (n: number): boolean => n >= -2_147_483_648 && n <= 2_147_483_647;
const BINDING_ERROR = Symbol('binding error');

/** One field's value from its JSON text, or BINDING_ERROR. */
function fieldValue(type: FieldType, text: string): unknown {
    const nullable = type.endsWith('?') || type === 'string';
    if (text === 'null') return nullable ? null : BINDING_ERROR;
    let parsed: unknown;
    try {
        parsed = JSON.parse(text);
    } catch {
        return BINDING_ERROR;
    }
    switch (type.replace('?', '')) {
        case 'string':
            return typeof parsed === 'string' && parsed.isWellFormed() ? parsed : BINDING_ERROR;
        case 'bool':
            return typeof parsed === 'boolean' ? parsed : BINDING_ERROR;
        case 'int': {
            // A number token without fraction or exponent, or a string with a sign and digits (Utf8Parser)
            const digits = typeof parsed === 'string' ? parsed : /^-?[0-9]+$/.test(text) ? text : null;
            if (digits === null || !INT.test(digits)) return BINDING_ERROR;
            const n = Number(digits) + 0;
            return inInt32(n) ? n : BINDING_ERROR;
        }
        case 'long': {
            const digits = typeof parsed === 'string' ? parsed : /^-?[0-9]+$/.test(text) ? text : null;
            if (digits === null || !INT.test(digits)) return BINDING_ERROR;
            const n = BigInt(digits.replace(/^\+/, ''));
            return n === BigInt.asIntN(64, n) ? Number(n) : BINDING_ERROR;
        }
        default: {
            // decimal: the number's own digits, or a string with a number and no white space
            const lexeme = typeof parsed === 'number' ? text : typeof parsed === 'string' && !/[^0-9+\-.eE]/.test(parsed) ? parsed : null;
            return (lexeme === null ? null : parseDecimal(lexeme)) ?? BINDING_ERROR;
        }
    }
}

/** A list's members, each bound to the fields; null for null, or BINDING_ERROR. */
function listValue(raw: Uint8Array, text: string, of: Fields): unknown {
    if (text === 'null') return null;
    if (!text.startsWith('[')) return BINDING_ERROR;
    const list: unknown[] = [];
    for (const element of elements(raw)) {
        const isNull = new TextDecoder('utf-8').decode(element).trim() === 'null';
        const bound = isNull ? null : bindJson(element, of);
        if (bound === null && !isNull) return BINDING_ERROR;
        list.push(bound);
    }
    return list;
}

const spec = (f: FieldType | FieldSpec | ListSpec): FieldSpec | ListSpec => (typeof f === 'string' ? { type: f } : f);

const typeDefault = (type: FieldType | 'list'): unknown =>
    type === 'int' || type === 'long' ? 0 : type === 'bool' ? false : type === 'decimal' ? Decimal.fromInt(0) : null;

/** The fields of a JSON body (UTF-8) as the web defaults bind them; null for a binding error. */
export function bindJson<F extends Fields>(bytes: Uint8Array, fields: F): Bound<F> | null {
    let value: unknown;
    try {
        value = JSON.parse(new TextDecoder('utf-8').decode(bytes));
    } catch {
        return null;
    }
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
    const { list, depth } = members(bytes);
    if (depth > MAX_DEPTH) return null;
    const strict = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
    const names = Object.keys(fields);
    const given = new Map<string, unknown>();
    for (const [key, raw] of list) {
        const name = names.find((n) => equalsIgnoreCase(key, n));
        if (name === undefined) continue;
        let text: string;
        try {
            text = strict.decode(raw).trim();
        } catch {
            return null;
        }
        const f = spec(fields[name]!);
        const v = f.type === 'list' ? listValue(raw, text, f.of) : fieldValue(f.type, text);
        if (v === BINDING_ERROR) return null;
        given.set(name, v);
    }
    const bound: Record<string, unknown> = {};
    for (const name of names) {
        const f = spec(fields[name]!);
        const more: Partial<FieldSpec> = f.type === 'list' ? {} : f;
        const v = given.has(name) ? given.get(name) : more.default !== undefined ? more.default : typeDefault(f.type);
        if (more.required === true && (v === null || !given.has(name))) return null;
        bound[name] = v;
    }
    return bound as Bound<F>;
}

const TOKEN = "[!#$%&'*+.^_`|~0-9A-Za-z-]+";
const MEDIA = new RegExp(`^[ \\t]*(${TOKEN})[ \\t]*/[ \\t]*(${TOKEN})[ \\t]*`);
const PARAMETER = new RegExp(`^;[ \\t]*(${TOKEN})[ \\t]*(?:(=)[ \\t]*(${TOKEN}|"(?:[^"\\\\]|\\\\[\\s\\S])*")?[ \\t]*)?`);

/**
 * A Content-Type as MediaTypeHeaderValue.TryParse reads it: the media type, and the value of the first charset
 * parameter as it is written (quotes kept; '' for "charset="; null without a value), or null when it does not parse.
 */
export function mediaType(value: string | undefined): { type: string; charset: string | null } | null {
    const m = value?.match(MEDIA);
    if (m === undefined || m === null) return null;
    let rest = value!.slice(m[0].length), charset: string | null | undefined;
    while (rest !== '' && !/^;[ \t]*$/.test(rest)) {
        const p = rest.match(PARAMETER);
        if (p === null) return null;
        if (charset === undefined && p[1]!.toLowerCase() === 'charset') charset = p[2] === undefined ? null : (p[3] ?? '');
        rest = rest.slice(p[0].length);
    }
    return { type: `${m[1]}/${m[2]}`, charset: charset ?? null };
}

/** The media type of a JSON body, as HttpRequestJsonExtensions.HasJsonContentType: application/json or a +json suffix. */
export function isJsonType(contentType: string | undefined): boolean {
    const type = mediaType(contentType)?.type.toLowerCase();
    return type !== undefined && (type === 'application/json' || type.endsWith('+json'));
}

const UTF8 = new Set(['utf-8', 'unicode-1-1-utf-8', 'unicode-2-0-utf-8', 'x-unicode-1-1-utf-8', 'x-unicode-2-0-utf-8']);
const UTF16 = new Set(['utf-16', 'utf-16le', 'unicode', 'ucs-2', 'iso-10646-ucs-2']);
const UTF16BE = new Set(['utf-16be', 'unicodefffe']);
const ASCII = new Set(['us-ascii', 'ascii', 'us', 'ansi_x3.4-1968', 'ansi_x3.4-1986', 'cp367', 'csascii', 'ibm367', 'iso-ir-6', 'iso646-us',
    'iso_646.irv:1991']);
const LATIN1 = new Set(['iso-8859-1', 'latin1', 'l1', 'cp819', 'csisolatin1', 'ibm819', 'iso-ir-100', 'iso8859-1', 'iso_8859-1', 'iso_8859-1:1987']);

/** UTF-32 as .NET decodes it: U+FFFD for a unit that is no scalar value and for a cut unit at the end. */
function utf32(bytes: Uint8Array, little: boolean): string {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let text = '';
    for (let i = 0; i + 4 <= bytes.length; i += 4) {
        const cp = view.getUint32(i, little);
        text += cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff) ? '\ufffd' : String.fromCodePoint(cp);
    }
    return bytes.length % 4 === 0 ? text : `${text}\ufffd`;
}

/**
 * The body in UTF-8, as ReadFromJsonAsync reads it for the charset of its Content-Type: UTF-8 (or none) as it is; the
 * other encodings .NET has without code pages transcoded, what they cannot decode as U+FFFD ("?" in ASCII). Any other
 * charset, a quoted one too, throws (500), as .NET threw.
 */
export function utf8Body(bytes: Uint8Array, charset: string | null): Uint8Array {
    const name = charset?.toLowerCase() ?? 'utf-8';
    if (UTF8.has(name)) return bytes;
    let text: string;
    if (UTF16.has(name) || UTF16BE.has(name)) text = new TextDecoder(UTF16.has(name) ? 'utf-16le' : 'utf-16be', { ignoreBOM: true }).decode(bytes);
    else if (name === 'utf-32' || name === 'utf-32le' || name === 'utf-32be') text = utf32(bytes, name !== 'utf-32be');
    else if (ASCII.has(name)) text = Array.from(bytes, (b) => (b < 0x80 ? String.fromCharCode(b) : '?')).join('');
    else if (LATIN1.has(name)) text = Buffer.from(bytes).toString('latin1');
    else throw new Error(`the request content type charset '${charset}' is not a known encoding`);
    return new TextEncoder().encode(text);
}

/**
 * Whether the body is the JSON null, which ReadFromJsonAsync reads as no object (a null dto). Only JSON's whitespace
 * (space, tab, CR, LF) may stand around it, after at most one BOM (the decoder keeps it, so a second one is seen); any
 * other (a no-break space, a vertical tab, a second BOM) fails .NET's read, as the binder does. maxBytes: the one the route
 * gives bindBody after it.
 */
export async function isJsonNull(c: Context, maxBytes?: number): Promise<boolean> {
    const type = c.req.header('Content-Type');
    if (!isJsonType(type) || /^0+$/.test(c.req.header('Content-Length') ?? '')) return false;
    const bytes = await bytesOf(c, maxBytes);
    if (bytes === null) return false;
    try {
        const body = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(utf8Body(bytes, mediaType(type)!.charset));
        return /^\uFEFF?[ \t\r\n]*null[ \t\r\n]*$/.test(body);
    } catch {
        return false;
    }
}

/**
 * The body, or null when it has more than `limit` bytes. It is read to its end either way, the rest without being kept: with
 * a body left unread the server closes the connection after half a second, and the .NET app could be using it again by then.
 * onPiece: called for each piece that came.
 */
export async function bodyUpTo(request: Request, limit: number, onPiece?: () => void): Promise<Uint8Array | null> {
    const chunks: Uint8Array[] = [];
    let size = 0;
    for await (const chunk of request.body ?? []) {
        onPiece?.();
        size += chunk.byteLength;
        if (size <= limit) chunks.push(chunk);
        else chunks.length = 0;
    }
    return size > limit ? null : Buffer.concat(chunks);
}

/** The bodies read with a limit, as bodyUpTo leaves nothing to read again. */
const limited = new WeakMap<Request, Uint8Array | null>();

/** The bytes of the body, the same ones however often it is asked; null when it has more than maxBytes. */
async function bytesOf(c: Context, maxBytes?: number): Promise<Uint8Array | null> {
    if (maxBytes === undefined) return new Uint8Array(await c.req.arrayBuffer());
    const request = c.req.raw;
    if (!limited.has(request)) limited.set(request, await bodyUpTo(request, maxBytes));
    return limited.get(request) ?? null;
}

/** The request's body bound to the fields: 400 without a body or for a binding error, 415 for a type that is not JSON, 413 over maxBytes. */
export async function readBody<F extends Fields>(c: Context, fields: F, maxBytes?: number): Promise<Bound<F> | 400 | 413 | 415> {
    // A request without a body (Kestrel's CanHaveBody false; the forwarder then sends Content-Length: 0) skipped the
    // JSON check of the minimal API and failed as a missing body: 400. An empty chunked body did not.
    if (/^0+$/.test(c.req.header('Content-Length') ?? '')) return 400;
    const type = c.req.header('Content-Type');
    if (!isJsonType(type)) return 415;
    const bytes = await bytesOf(c, maxBytes);
    return bytes === null ? 413 : bindJson(utf8Body(bytes, mediaType(type)!.charset), fields) ?? 400;
}

/** A binding error as the route answers it: .NET's empty 415 or 400, or 400 {"error": "The request is not valid."}; 413 stays 413. */
export function bindingError(c: Context, onError: OnError, status: 400 | 413 | 415, t: Translate): Response {
    return onError === 'aspnet' ? empty(c, status) : jsonError(c, status === 413 ? 413 : 400, t('The request is not valid.'));
}

/** A check of the handler, such as the module's: its answer, or null to go on. */
export type Check = () => Response | null | Promise<Response | null>;

/** Runs the binding and the handler's check in the order of the phase; the first answer that stops the request wins. */
export async function inPhase<T>(phase: Phase, bind: () => Promise<T | Response> | T | Response, check: Check): Promise<T | Response> {
    if (phase === 'handler') {
        const stop = await check();
        if (stop !== null) return stop;
    }
    const bound = await bind();
    if (bound instanceof Response || phase === 'handler') return bound;
    return (await check()) ?? bound;
}

export interface BodyRoute<F extends Fields> {
    readonly fields: F;
    readonly phase: Phase;
    readonly onError: OnError;
    /** The most bytes of the body; without it only the .NET app's own limit counts. */
    readonly maxBytes?: number;
}

/** The body of a route bound in its phase around the check (the module's), each error answered by its onError. */
export function bindBody<F extends Fields>(c: Context, route: BodyRoute<F>, t: Translate, check: Check): Promise<Bound<F> | Response> {
    return inPhase(route.phase, async () => {
        const bound = await readBody(c, route.fields, route.maxBytes);
        return typeof bound === 'number' ? bindingError(c, route.onError, bound, t) : bound;
    }, check);
}
