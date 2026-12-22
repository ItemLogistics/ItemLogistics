// The route list of tests/contract/routes.json, made from the two route tables (#65 step 13): forwarded.ts and
// hosting.ts. The file itself is the app's (.forgejo/scripts/dump-routes.sh) as long as .NET is in front; until then
// compareLists() says what is missing here, so that no route is lost when Node takes over. The rows are those
// NodeForwarding.MapRoutes makes of an entry: one a pattern and alias, and a HEAD row for each of a GET page. An entry
// with extra is no row: it is in tests/contract/routes-extra.json.
//
// Used by dump.ts, which must run without node_modules (the package job of the CI): Node's own modules and the tables only.
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { FORWARDED } from './forwarded.ts';
import { HOSTING, type Hosting } from './hosting.ts';

/** A row of routes.json; the fields in the order of the file. */
export interface ContractRow {
    readonly method: string;
    readonly path: string;
    readonly kind: string;
    /** .NET: the method that answers. Here: the module file under server/src. */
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

const HOST_FILE = 'routes/hosting.ts';
const TABLE_FILE = 'routes/forwarded.ts';
const NODE_HANDLER = 'Node.NodeForwarding.MapRoutes';

const ordinal = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const escaped = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The files that can register a route: all of the folder but the tables in routes/. */
export function readSources(folder: string): Source[] {
    return readdirSync(folder, { recursive: true, withFileTypes: true })
        .filter((e) => e.isFile() && e.name.endsWith('.ts'))
        .map((e) => join(e.parentPath, e.name))
        .map((path) => ({ file: relative(folder, path), text: readFileSync(path, 'utf8') }))
        .filter((s) => !s.file.startsWith('routes/'))
        .sort((a, b) => ordinal(a.file, b.file));
}

/** The pattern as the text of a Hono route: a parameter of any name, /guide/* for the catch-all. */
function honoPath(pattern: string): string {
    return pattern.split('/').map((segment) => {
        if (/^\{\*\*/.test(segment)) return '\\*';
        return segment.startsWith('{') ? ':\\w+' : escaped(segment);
    }).join('/');
}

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

/** SessionCsrf.Requires: every unsafe method, but under /api/v1 (an API key) and /api/local (the local key). */
export const needsToken = (method: string, path: string): boolean => !safe(method) && !below(path, '/api/v1') && !below(path, '/api/local');

/** The rows of the entries, sorted as the file is: by path, then method. */
export function contractRows(sources: readonly Source[], forwarded: readonly Hosting[] = FORWARDED, hosting: readonly Hosting[] = HOSTING): ContractRow[] {
    const rowsOf = (entry: Hosting, table: string): ContractRow[] => {
        const handler = registeredIn(sources, entry.method, entry.pattern)[0] ?? table;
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
    return [
        ...forwarded.flatMap((entry) => rowsOf(entry, TABLE_FILE)),
        ...hosting.filter((entry) => entry.extra !== true).flatMap((entry) => rowsOf(entry, HOST_FILE)),
    ].sort((a, b) => ordinal(a.path, b.path) || ordinal(a.method, b.method));
}

/** The text of the file: one row a line. */
export const contractJson = (rows: readonly ContractRow[]): string => `[\n${rows.map((r) => JSON.stringify(r)).join(',\n')}\n]\n`;

export interface Comparison {
    /** Rows .NET still answers itself: no entry of the tables has them. The hosting's own routes are not among them. */
    readonly dotnet: string[];
    /** Rows of the file that Node answers, or that belong to the hosting, and the tables lack. */
    readonly lost: string[];
    /** Rows of the tables that the file lacks. */
    readonly unknown: string[];
    /** Rows of both that differ in another field than kind and handler, each with the two values. */
    readonly different: string[];
}

const name = (r: { readonly method: string; readonly path: string }): string => `${r.method} ${r.path}`;

/** Compares the app's list with the one of the tables, all fields but kind and handler. */
export function compareLists(file: readonly ContractRow[], tables: readonly ContractRow[], hosting: readonly Hosting[] = HOSTING): Comparison {
    const own = new Map(tables.map((r) => [name(r), r]));
    const listed = new Set(file.map(name));
    const host = new Set(hosting.map((r) => `${r.method} ${r.pattern}`));
    const missing = file.filter((r) => !own.has(name(r)));
    const ofNode = (r: ContractRow): boolean => r.handler === NODE_HANDLER || host.has(name(r));
    const fields = ['auth', 'roles', 'antiforgery', 'group', 'aliases'] as const;
    return {
        dotnet: missing.filter((r) => !ofNode(r)).map(name),
        lost: missing.filter(ofNode).map(name),
        unknown: tables.filter((r) => !listed.has(name(r))).map(name),
        different: file.flatMap((r) => {
            const mine = own.get(name(r));
            if (mine === undefined) return [];
            return fields.filter((f) => JSON.stringify(r[f]) !== JSON.stringify(mine[f]))
                .map((f) => `${name(r)}: ${f} ${JSON.stringify(r[f])}, in the tables ${JSON.stringify(mine[f])}`);
        }),
    };
}

/** Whether the two lists are the same but for kind and handler. */
export const isEqual = (c: Comparison): boolean => [c.dotnet, c.lost, c.unknown, c.different].every((list) => list.length === 0);
