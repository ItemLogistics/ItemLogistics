// The route list of tests/contract/routes.json, made from the route table (table.ts): of each entry one row a pattern and
// alias, and a HEAD row for each of a GET page. An entry with extra is no row: it is in tests/contract/routes-extra.json.
//
// Used by dump.ts, which must run without node_modules (the package job of the CI): Node's own modules, the
// table and what tells a script of the pages only.
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { isBrowserScript } from '../pages/module-scripts.ts';
import { ROUTES, type RouteEntry } from './table.ts';

/** A row of routes.json; the fields in the order of the file. */
export interface ContractRow {
    readonly method: string;
    readonly path: string;
    readonly kind: string;
    /** The module file under server/src that answers */
    readonly handler: string;
    readonly auth: string;
    readonly roles: readonly string[];
    readonly antiforgery: boolean;
    readonly group: string | null;
    readonly aliases: readonly string[];
}

export interface Source {
    /** Relative to the source folder, as modules/cost/routes.ts */
    readonly file: string;
    readonly text: string;
}

const TABLE_FILE = 'routes/table.ts';

const ordinal = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const escaped = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The files that can register a route: all of the folder but routes/ and the scripts of the pages. */
export function readSources(folder: string): Source[] {
    return readdirSync(folder, { recursive: true, withFileTypes: true })
        .filter((e) => e.isFile() && e.name.endsWith('.ts'))
        .map((e) => join(e.parentPath, e.name))
        .map((path) => ({ file: relative(folder, path), text: readFileSync(path, 'utf8') }))
        .filter((s) => !s.file.startsWith('routes/') && !isBrowserScript(s.file))
        .sort((a, b) => ordinal(a.file, b.file));
}

/** The pattern as the text of a Hono route: a parameter of any name. */
const honoPath = (pattern: string): string =>
    pattern.split('/').map((segment) => (segment.startsWith('{') ? ':\\w+' : escaped(segment))).join('/');

/** The same, where a template literal may stand for any segment: `/api/inventory/${action}` */
const templatePath = (pattern: string): string =>
    honoPath(pattern).split('/').map((segment) => (segment === '' ? '' : `(?:${segment}|\\$\\{\\w+\\})`)).join('/');

/**
 * The files that register the route, by the first way of writing it that is found: the path itself in app.get('...'), a
 * constant of the same file, a template literal, and the path handed to a helper that registers it.
 */
export function registeredIn(sources: readonly Source[], method: string, pattern: string): string[] {
    const call = `\\.${method.toLowerCase()}\\(\\s*`;
    const literal = `'${honoPath(pattern)}'`;
    const direct = new RegExp(`${call}${literal}`);
    const constant = new RegExp(`\\bconst (\\w+) = ${literal}`, 'g');
    const template = new RegExp(`${call}\`${templatePath(pattern)}\``);
    const helper = new RegExp(`\\b(?!fetch\\b)\\w+\\(\\s*${literal},`);
    const ways: ((text: string) => boolean)[] = [
        (text) => direct.test(text),
        (text) => [...text.matchAll(constant)].some((m) => new RegExp(`${call}${m[1]},`).test(text)),
        (text) => template.test(text),
        (text) => helper.test(text),
    ];
    for (const way of ways) {
        const files = sources.filter((s) => way(s.text)).map((s) => s.file);
        if (files.length > 0) return files;
    }
    return [];
}

const safe = (method: string): boolean => method === 'GET' || method === 'HEAD';
const below = (path: string, folder: string): boolean => {
    const lower = path.toLowerCase();
    return lower === folder || lower.startsWith(`${folder}/`);
};

/** Whether the front asks for a token (front/token.ts): every unsafe method, but under /api/v1 (an API key) and /api/local (the local key). */
export const needsToken = (method: string, path: string): boolean => !safe(method) && !below(path, '/api/v1') && !below(path, '/api/local');

/** The rows of the entries, sorted as the file is: by path, then method. */
export function contractRows(sources: readonly Source[], table: readonly RouteEntry[] = ROUTES): ContractRow[] {
    const rowsOf = (entry: RouteEntry): ContractRow[] => {
        const handler = registeredIn(sources, entry.method, entry.pattern)[0] ?? TABLE_FILE;
        const methods = entry.page === true && entry.method === 'GET' ? ['GET', 'HEAD'] : [entry.method];
        return [entry.pattern, ...entry.aliases ?? []].flatMap((path) => methods.map((method) => ({
            method, path,
            kind: entry.page === true ? 'page' : 'minimal',
            handler,
            auth: entry.roles === null ? 'none' : 'cookie',
            roles: entry.roles === null || entry.roles === '*' ? [] : entry.roles.split(',').map((r) => r.trim()).sort(ordinal),
            antiforgery: needsToken(method, path),
            group: null,
            aliases: [],
        })));
    };
    return table.filter((entry) => entry.extra !== true).flatMap(rowsOf).sort((a, b) => ordinal(a.path, b.path) || ordinal(a.method, b.method));
}

/** The text of the file: one row a line. */
export const contractJson = (rows: readonly ContractRow[]): string => `[\n${rows.map((r) => JSON.stringify(r)).join(',\n')}\n]\n`;

const name = (r: { readonly method: string; readonly path: string }): string => `${r.method} ${r.path}`;

/** What differs between the file and the table, one line each; none when they are the same. */
export function differences(file: readonly ContractRow[], table: readonly ContractRow[]): string[] {
    const own = new Map(table.map((r) => [name(r), r]));
    const listed = new Set(file.map(name));
    return [
        ...file.filter((r) => !own.has(name(r))).map((r) => `${name(r)}: not in the table`),
        ...table.filter((r) => !listed.has(name(r))).map((r) => `${name(r)}: not in the file`),
        ...file.flatMap((r) => {
            const mine = own.get(name(r));
            if (mine === undefined) return [];
            return (Object.keys(mine) as (keyof ContractRow)[]).filter((f) => JSON.stringify(r[f]) !== JSON.stringify(mine[f]))
                .map((f) => `${name(r)}: ${f} ${JSON.stringify(r[f])}, in the table ${JSON.stringify(mine[f])}`);
        }),
    ];
}
