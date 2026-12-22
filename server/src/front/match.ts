// From a method and a raw path to an entry of the route tables, routes/forwarded.ts and routes/hosting.ts (#65 step 12,
// PR 12b-2). It works on the raw target of the request line: new URL() would tidy it in its own way (it turns \ into /).
//
// readTarget: path and query of the request line. Dot segments are removed, also the escaped ones, before the match.
// matcher: which entry answers, as ASP.NET's routing decided it.
//   - A path is split at its slashes, one slash at the end does not count, and each part is decoded once; %2F stays.
//   - Literal parts match ignoring the case of A to Z; {x:int} takes a 32-bit number with an optional sign.
//   - At each part a literal goes before {a}.js, that before {x:int}, that before {x}, that before a catch-all.
//   - 405 with the methods of the path only when no route of that shape takes the method: /api/vendors/x gives 405 for
//     POST, but 404 for PUT, as PUT /api/vendors/{id:int} has the shape and x is no number.
//   - HEAD is answered by pages, /Error takes every method. The entries with extra were middleware: they come after all
//     others, answer GET and HEAD, and any other method is an unknown path.
import { routeInt } from '../lib/answers.ts';
import type { Hosting } from '../routes/hosting.ts';

export type Match =
    /** path: the canonical path for the app, built from the entry's pattern */
    | { readonly kind: 'route'; readonly entry: Hosting; readonly path: string }
    /** A known path with another method: 405, allow is the Allow header */
    | { readonly kind: 'method'; readonly allow: string }
    | { readonly kind: 'none' };

/** Matches a method and the raw path of the request target, without its query. */
export type Matcher = (method: string, rawPath: string) => Match;

export interface Target {
    /** Raw, dot segments removed, not decoded; "" for * */
    readonly path: string;
    /** With its "?", or "" */
    readonly query: string;
}

const lower = (text: string): string => text.replace(/[A-Z]/g, (c) => c.toLowerCase());

const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

/** Decodes a text once: %2F stays as it is, and so does an escape that is broken or no UTF-8. */
export function decodeOnce(raw: string): string {
    return raw.replace(/(?:%[0-9a-f]{2})+/gi, (run) => {
        const bytes = Buffer.from(run.replaceAll('%', ''), 'hex');
        let out = '';
        for (let i = 0; i < bytes.length;) {
            const b = bytes[i]!;
            const length = b < 0x80 ? 1 : b >= 0xc2 && b < 0xe0 ? 2 : b >= 0xe0 && b < 0xf0 ? 3 : b >= 0xf0 && b < 0xf5 ? 4 : 0;
            let char: string | null = null;
            if (b !== 0x2f && length > 0 && i + length <= bytes.length) {
                try {
                    char = utf8.decode(bytes.subarray(i, i + length));
                } catch { /* no UTF-8: it stays escaped */ }
            }
            out += char ?? run.slice(3 * i, 3 * i + 3);
            i += char === null ? 1 : length;
        }
        return out;
    });
}

// RFC 3986, 5.2.4. The path begins with a slash.
function withoutDots(path: string): string {
    const parts = path.split('/').slice(1);
    const kept: string[] = [];
    parts.forEach((part, i) => {
        const plain = part.replace(/%2e/gi, '.');
        if (plain !== '.' && plain !== '..') return void kept.push(part);
        if (plain === '..') kept.pop();
        if (i === parts.length - 1) kept.push('');
    });
    return `/${kept.join('/')}`;
}

const refused = (status: number, headers: Record<string, string> = {}): Response =>
    new Response(null, { status, headers: { ...headers, Connection: 'close', 'Content-Length': '0' } });

/**
 * Reads the target of the request line (incoming.url). An address of a proxy request (http://host/path) counts when its
 * host is the one of the Host header. Else the answer: 400 for a target that is none, 405 for * with another method.
 */
export function readTarget(method: string, target: string, host: string): Target | Response {
    if (target === '*') return method === 'OPTIONS' ? { path: '', query: '' } : refused(405, { Allow: 'OPTIONS' });
    let own = target;
    const full = /^(https?):\/\/([^/?]*)(.*)$/is.exec(target);
    if (full !== null) {
        const port = full[1]!.toLowerCase() === 'https' ? ':443' : ':80';
        const name = (text: string): string => (lower(text).endsWith(port) ? lower(text).slice(0, -port.length) : lower(text));
        if (full[2] === '' || name(full[2]!) !== name(host)) return refused(400);
        own = full[3]!.startsWith('/') ? full[3]! : `/${full[3]}`;
    }
    if (!own.startsWith('/') || /[^\x21-\x7e]|#/.test(own)) return refused(400);
    const mark = own.indexOf('?');
    const path = mark < 0 ? own : own.slice(0, mark);
    if (path.includes('%00')) return refused(400);
    return { path: withoutDots(path), query: mark < 0 ? '' : own.slice(mark) };
}

/** A raw path as a link or a redirect names it: decoded once, then escaped again where a path needs it. */
export const shownPath = (rawPath: string): string =>
    decodeOnce(rawPath).replace(/%(?![0-9A-Fa-f]{2})|[^A-Za-z0-9!$&'()*+,/:;=@\-._~%]/gu, encodeURIComponent);

type Part = { readonly kind: 'literal'; readonly text: string }
    | { readonly kind: 'value'; readonly name: string; readonly int: boolean; readonly before: string; readonly after: string }
    | { readonly kind: 'rest'; readonly name: string };

interface Route {
    readonly entry: Hosting;
    /** null: every method */
    readonly methods: readonly string[] | null;
    readonly parts: readonly Part[];
    /** One digit per part, a literal lowest; the smaller text wins */
    readonly rank: string;
}

const ANY_METHOD = '/Error';
const CATCH_ALLS = ['/guide/{**path}', '/api/docs/{**file}'];
const VALUE = /^([^{}]*)\{([A-Za-z_][A-Za-z0-9_]*)(:int)?\}([^{}]*)$/;

function partsOf(pattern: string): Part[] {
    if (!pattern.startsWith('/') || /^\/internal/i.test(pattern)) throw new Error(`${pattern} cannot be answered for clients`);
    return (pattern === '/' ? [] : pattern.slice(1).split('/')).map((part) => {
        if (!/[{}]/.test(part)) return { kind: 'literal', text: lower(part) };
        if (part.startsWith('{**') && CATCH_ALLS.includes(pattern)) return { kind: 'rest', name: part.slice(3, -1) };
        const m = VALUE.exec(part);
        if (m === null) throw new Error(`${pattern}: only plain {name} and {name:int} parameters, one to a part`);
        return { kind: 'value', name: m[2]!, int: m[3] !== undefined, before: lower(m[1]!), after: lower(m[4]!) };
    });
}

const digit = (p: Part): string => (p.kind === 'literal' ? '1' : p.kind === 'rest' ? '5' : p.before + p.after !== '' ? '2' : p.int ? '3' : '4');

const routesOf = (entry: Hosting): Route[] => [entry.pattern, ...entry.aliases ?? []].map((pattern) => {
    const parts = partsOf(pattern);
    const head = entry.method === 'GET' && (entry.page === true || entry.extra === true);
    return { entry, parts, rank: parts.map(digit).join(''), methods: pattern === ANY_METHOD ? null : head ? ['GET', 'HEAD'] : [entry.method] };
});

// The value of a part, or null when the part does not fit
function valueIn(part: Part, text: string): string | null {
    if (part.kind !== 'value') return part.kind === 'rest' || part.text === lower(text) ? text : null;
    const { before, after, int } = part;
    if (text.length <= before.length + after.length || !lower(text).startsWith(before) || !lower(text).endsWith(after)) return null;
    const value = text.slice(before.length, text.length - after.length);
    return int && routeInt(value) === null ? null : value;
}

/**
 * The routes whose shape a path has. Where a part of the path is a literal of one of the routes left, the others stay
 * only if their value may be that text; where it is none, every route with a value there stays, whether it fits or not.
 */
function shaped(routes: readonly Route[], parts: readonly string[]): Route[] {
    let left = [...routes];
    parts.forEach((text, i) => {
        const at = (r: Route): Part | undefined => r.parts[i] ?? (r.parts.at(-1)?.kind === 'rest' ? r.parts.at(-1) : undefined);
        const literal = left.some((r) => { const p = at(r); return p?.kind === 'literal' && valueIn(p, text) !== null; });
        left = left.filter((r) => {
            const p = at(r);
            return p !== undefined && (p.kind === 'rest' || (literal || p.kind === 'literal' ? valueIn(p, text) !== null : text !== ''));
        });
    });
    return left.filter((r) => r.parts.length <= parts.length || (r.parts.length === parts.length + 1 && r.parts.at(-1)!.kind === 'rest'));
}

// A value escaped for the inner request, which decodes it once
const escaped = (value: string): string =>
    encodeURIComponent(value).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
// The value of a catch-all, part by part. A part of dots only is escaped twice, as an address loses a dot segment even
// when it is escaped once.
const escapedRest = (value: string): string =>
    value.split('/').map((part) => (/^\.+$/.test(part) ? part.replaceAll('.', '%252E') : escaped(part))).join('/');

/** The path the app gets: the pattern's literal parts as written, each value (decoded once) escaped again. */
export const canonicalPath = (pattern: string, values: Readonly<Record<string, string>>): string =>
    pattern.replace(/\{(\*\*)?([A-Za-z_][A-Za-z0-9_]*)(?::int)?\}/g, (_, rest: string | undefined, name: string) =>
        (rest === undefined ? escaped : escapedRest)(values[name] ?? ''));

// The values of a path, or null when one of them does not fit
function valuesOf(route: Route, parts: readonly string[], whole: string): Record<string, string> | null {
    const values: Record<string, string> = {};
    for (const [i, part] of route.parts.entries()) {
        if (part.kind === 'literal') continue;
        const value = part.kind === 'rest' ? (i < parts.length ? whole.split('/').slice(i + 1).join('/') : '') : valueIn(part, parts[i]!);
        if (value === null) return null;
        values[part.name] = value;
    }
    return values;
}

function find(routes: readonly Route[], method: string, parts: readonly string[], whole: string): Match {
    const all = shaped(routes, parts);
    if (all.length === 0) return { kind: 'none' };
    const taking = all.filter((r) => r.methods === null || r.methods.includes(method));
    if (taking.length === 0) return { kind: 'method', allow: [...new Set(all.flatMap((r) => r.methods ?? []))].sort().join(', ') };
    for (const route of taking.sort((a, b) => (a.rank < b.rank ? -1 : a.rank > b.rank ? 1 : 0))) {
        const values = valuesOf(route, parts, whole);
        if (values !== null) return { kind: 'route', entry: route.entry, path: canonicalPath(route.entry.pattern, values) };
    }
    return { kind: 'none' };
}

/** The matcher of both tables. It refuses a table with a pattern it cannot match, or with two entries for one request. */
export function matcher(table: readonly Hosting[]): Matcher {
    const routes = table.flatMap(routesOf);
    const seen = new Set<string>();
    for (const { methods, parts } of routes) {
        const shape = parts.map((p) => (p.kind === 'literal' ? p.text : p.kind === 'rest' ? '{**}' : `${p.before}{${p.int ? 'int' : ''}}${p.after}`)).join('/');
        for (const method of methods ?? ['any']) {
            if (seen.has(`${method} /${shape}`)) throw new Error(`two entries for ${method} /${shape}`);
            seen.add(`${method} /${shape}`);
        }
    }
    const own = routes.filter((r) => r.entry.extra !== true);
    const extra = routes.filter((r) => r.entry.extra === true);
    return (method, rawPath) => {
        const whole = decodeOnce(rawPath);
        const parts = whole.split('/').slice(1);
        if (parts.at(-1) === '') parts.pop(); // one slash at the end does not count
        const name = method.toUpperCase();
        const match = find(own, name, parts, whole);
        if (match.kind !== 'none') return match;
        const last = find(extra, name, parts, whole);
        return last.kind === 'route' ? last : match;
    };
}
