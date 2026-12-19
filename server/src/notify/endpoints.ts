// The webhook endpoints of the Settings page (#65 step 6d): GET /api/webhooks, POST /api/webhooks and
// POST /api/webhooks/{id}/delete, answered as the .NET handlers answered them (Program.cs before 6d; the answers are
// recorded in tests/contract/expected). The .NET app forwards them (NodeHostRules) after its sign-in, Admin role and
// token checks, and Node checks the role again (403). Since 6d Node is the only writer of WebhookEndpoints; the table
// keeps its shape (current.sql), so the release before reads and writes it as before.
//   - The list: 404 with the module off; every endpoint by id, LastSentAt in the API's date form, never the secret.
//   - A create binds its body as the minimal API bound WebhookInput(Url, Events, Secret), before the module check: a
//     request without a body 400, a content type that is not JSON 415, a body that does not bind 400, all empty; the
//     body read in the charset of the content type as .NET read it (one .NET does not have fails, 500). Then 404 with
//     the module off; an address that cannot be saved 400 {error} in the visitor's language (webhook-url.ts); else
//     the row is inserted as EF inserted it and the answer is {success, id}.
//   - A delete: 404 with the module off; the row is deleted, its open deliveries are dropped (endpoint-gone) and its
//     target state goes, in one transaction; {success: true}, also for an id that does not exist. A delivery being sent
//     right then is left to the sender, which writes how that send went but no target state for the gone endpoint.
// Without the queue tables (no --db) every route answers 503.
import { setTimeout as sleep } from 'node:timers/promises';
import type { Context, Hono } from 'hono';
import { dropTarget, targetUp } from '../db/notify-queue.ts';
import { all, efDate, int, openDb, withImmediate, type Db } from '../db/sqlite.ts';
import { empty } from '../lib/empty.ts';
import type { Texts } from '../modules/texts/catalog.ts';
import { isBusy, type Log } from '../signin/store.ts';
import { language, roles } from '../visitor.ts';
import { isBlank, trimNet } from './render.ts';
import { ok, routeInt } from './routes.ts';
import { maxLeaseMs } from './rules.ts';
import { LOCK_TRY_MS, type NotifyContext } from './sender.ts';
import { moduleOn } from './settings.ts';
import { urlRefusal } from './webhook-url.ts';

/**
 * How long a create or delete waits for the write lock, the event loop free between tries, then 500. EF waited 30 s
 * (SharedDatabase.BusyTimeoutMs, long enough for a restore); the forwarder gives Node 15 s (NodeForwarding), so 12 s
 * keeps every wait the forwarder still lets through.
 */
const WRITE_WAIT_MS = 12_000;
/** System.Text.Json's default MaxDepth. */
const MAX_DEPTH = 64;
const FIELDS = ['url', 'events', 'secret'] as const;

export interface WebhookInput {
    readonly url: string | null;
    readonly events: string | null;
    readonly secret: string | null;
}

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

/**
 * OrdinalIgnoreCase as System.Text.Json's PropertyNameCaseInsensitive matches the three ASCII names: only ASCII letters
 * fold. .NET's ordinal casing keeps U+017F and U+0131, which toUpperCase() would turn into S and I.
 */
const upper = (s: string): string => s.replace(/[a-z]+/g, (m) => m.toUpperCase());
const sameName = (a: string, b: string): boolean => a.length === b.length && upper(a) === upper(b);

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
 * The body as the minimal API bound WebhookInput with the web defaults of System.Text.Json: a JSON object (a leading
 * byte order mark skipped), the fields matched ignoring case, the last of a name counting, each a string or null; other
 * members are skipped, but nothing may nest deeper than 64. A wrong type, a string that is not valid UTF-16, a field
 * whose own bytes are not UTF-8 (bytes in a skipped member are never decoded, as in .NET), any JSON error, an empty
 * body or null: 400.
 */
export function bindInput(bytes: Uint8Array): WebhookInput | 400 {
    let value: unknown;
    try {
        value = JSON.parse(new TextDecoder('utf-8').decode(bytes));
    } catch {
        return 400;
    }
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return 400;
    const { list, depth } = members(bytes);
    if (depth > MAX_DEPTH) return 400;
    const strict = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
    const input: Record<(typeof FIELDS)[number], string | null> = { url: null, events: null, secret: null };
    for (const [key, raw] of list) {
        const field = FIELDS.find((f) => sameName(key, f));
        if (field === undefined) continue;
        let v: unknown;
        try {
            v = JSON.parse(strict.decode(raw));
        } catch {
            return 400;
        }
        if (v !== null && (typeof v !== 'string' || !v.isWellFormed())) return 400;
        input[field] = v;
    }
    return input;
}

/** A DateTime column as the API writes it (UtcDateTimeConverter): yyyy-MM-ddTHH:mm:ss.fffZ, the fraction cut, not rounded. */
export function apiDate(value: unknown): string | null {
    if (value === null || value === undefined) return null;
    const m = String(value).match(/^(\d{4}-\d\d-\d\d)[ T](\d\d:\d\d:\d\d)(?:\.(\d{1,7}))?Z?$/);
    if (m !== null) return `${m[1]}T${m[2]}.${(m[3] ?? '').padEnd(3, '0').slice(0, 3)}Z`;
    const date = new Date(String(value));
    if (Number.isNaN(date.getTime())) throw new Error('WebhookEndpoints.LastSentAt is not a date');
    return date.toISOString();
}

export function registerEndpointRoutes(app: Hono, ctx: NotifyContext | null, texts: Texts, log: Log): void {
    const read = <T>(body: (db: Db) => T): T => {
        const db = openDb(ctx!.file, { timeoutMs: 2_000 });
        try {
            return body(db);
        } finally {
            db.close();
        }
    };
    // In BEGIN IMMEDIATE, each try blocking the event loop at most LOCK_TRY_MS, as the sender's writes
    const write = async <T>(body: (db: Db) => T): Promise<T> => {
        const until = performance.now() + WRITE_WAIT_MS;
        for (;;) {
            try {
                const db = openDb(ctx!.file, { timeoutMs: LOCK_TRY_MS });
                try {
                    return withImmediate(db, () => body(db), 0);
                } finally {
                    db.close();
                }
            } catch (error) {
                if (!isBusy(error) || performance.now() >= until) throw error;
                await sleep(LOCK_TRY_MS);
            }
        }
    };
    const refused = (c: Context): Response | null =>
        ctx === null ? empty(c, 503) : (roles(c)?.includes('Admin') ?? false) ? null : empty(c, 403);
    const moduleOff = (): boolean => !read((db) => moduleOn(db, 'webhooks'));

    app.get('/api/webhooks', (c) => {
        const no = refused(c);
        if (no !== null) return no;
        if (moduleOff()) return empty(c, 404);
        const rows = read((db) => all(db, 'SELECT Id, Url, Events, Secret, Enabled, LastStatus, LastSentAt FROM WebhookEndpoints ORDER BY Id'));
        return ok(c, rows.map((r) => ({
            id: Number(r['Id']), url: String(r['Url']), events: String(r['Events']), enabled: Number(r['Enabled']) !== 0,
            lastStatus: r['LastStatus'] === null ? null : String(r['LastStatus']), lastSentAt: apiDate(r['LastSentAt']),
            signed: !isBlank(r['Secret'] === null ? null : String(r['Secret'])),
        })));
    });

    app.post('/api/webhooks', async (c) => {
        const no = refused(c);
        if (no !== null) return no;
        // A request without a body (Kestrel's CanHaveBody false; the forwarder then sends Content-Length: 0) skipped the
        // JSON check of the minimal API and failed as a missing body: 400. An empty chunked body did not.
        if (/^0+$/.test(c.req.header('Content-Length') ?? '')) return empty(c, 400);
        const type = c.req.header('Content-Type');
        if (!isJsonType(type)) return empty(c, 415);
        const input = bindInput(utf8Body(new Uint8Array(await c.req.arrayBuffer()), mediaType(type)!.charset));
        if (input === 400) return empty(c, 400);
        if (moduleOff()) return empty(c, 404);
        const t = texts.translator(language(c));
        const refusal = urlRefusal(input.url);
        if (refusal === 'not-absolute') return ok(c, { error: t('A valid absolute URL is required.') }, 400);
        if (refusal === 'not-http') return ok(c, { error: t('The URL must start with http:// or https://.') }, 400);
        const id = await write((db) => Number(db.prepare(`INSERT INTO WebhookEndpoints (Url, Events, Secret, Enabled, CreatedAt, LastStatus,
            LastSentAt) VALUES (?, ?, ?, ?, ?, NULL, NULL)`).run(trimNet(input.url!), isBlank(input.events) ? 'all' : trimNet(input.events!),
        isBlank(input.secret) ? null : trimNet(input.secret!), int(1), efDate(new Date(ctx!.now()))).lastInsertRowid));
        return ok(c, { success: true, id });
    });

    app.post('/api/webhooks/:id/delete', async (c) => {
        const no = refused(c);
        if (no !== null) return no;
        const id = routeInt(c.req.param('id'));
        if (id === null || moduleOff()) return empty(c, 404);
        const dropped = await write((db) => {
            db.prepare('DELETE FROM WebhookEndpoints WHERE Id = ?').run(int(id));
            const count = dropTarget(db, { now: ctx!.now(), leaseMaxMs: maxLeaseMs(ctx!.second) }, 'webhook', String(id), 'endpoint-gone');
            targetUp(db, `webhook:${id}`);
            return count;
        });
        if (dropped > 0) log('info', 'notify-dropped', { event: 'notify-dropped', reason: 'endpoint-gone', count: dropped });
        return ok(c, { success: true });
    });
}
