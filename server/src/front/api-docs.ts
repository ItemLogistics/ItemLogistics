// The page of the Public API's document under /api/docs (#65 step 12, PR 12c): Swagger UI, open to everyone while the
// module "api" is on, 404 for every path below /api/docs while it is off. The document itself, v1/openapi.json, is a
// route of the app (modules/public-api/openapi.ts); this step only closes it with the module.
//
// The files are in server/api-docs/, in the package in node/api-docs/. They are the answers of the .NET app, which had
// them from Swashbuckle.AspNetCore.SwaggerUI 11.0.1: index.html and index.js with the title and the address of the
// document filled in, the rest as Swagger UI ships it (Apache License 2.0, LICENSE beside them). They load nothing from
// other servers. The page is not under the web root, as files there are served also while the module is off.
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { gzip } from 'node:zlib';
import type { DbAccess } from '../lib/db-access.ts';
import { readListed } from '../modules/guide/files.ts';
import { isOn } from '../modules/registry.ts';
import type { Step } from './pipeline.ts';
import { etagOf, namesEtag, pathParts } from './static.ts';

/** The version of Swagger UI, which the two files with a title and an address filled in tell in a header */
export const UI_VERSION = '5.34.1';

interface Listed { readonly type: string; readonly filledIn?: true }
/** Exactly the files that are served. */
export const DOCS_FILES: Readonly<Record<string, Listed>> = {
    'index.html': { type: 'text/html;charset=utf-8', filledIn: true },
    'index.js': { type: 'application/javascript;charset=utf-8', filledIn: true },
    'index.css': { type: 'text/css' },
    'swagger-ui.css': { type: 'text/css' },
    'swagger-ui-bundle.js': { type: 'text/javascript' },
    'swagger-ui-standalone-preset.js': { type: 'text/javascript' },
    'favicon-16x16.png': { type: 'image/png' },
    'favicon-32x32.png': { type: 'image/png' },
};

type Bytes = Uint8Array<ArrayBuffer>;
export interface ApiDocs {
    readonly folder: string;
    readonly files: ReadonlyMap<string, Bytes>;
}

/** The files beside the server file (the package: node/api-docs), else server/api-docs of the repository (src/ and dist/ alike). */
export function apiDocsFolder(serverFolder: string): string {
    const shipped = join(serverFolder, 'api-docs');
    return existsSync(shipped) ? shipped : resolve(serverFolder, '..', 'api-docs');
}

/** Reads the listed files; one that is missing or a link is left out with a warning, and its path answers 404. */
export async function loadApiDocs(folder: string, warn: (msg: string, fields: Readonly<Record<string, string>>) => void): Promise<ApiDocs> {
    const files = new Map<string, Bytes>();
    for (const name of Object.keys(DOCS_FILES)) {
        try {
            files.set(name, new Uint8Array(await readListed(folder, name)));
        } catch (error) {
            warn('a file of the API page is left out: its path answers 404', { file: name, reason: (error as Error).message });
        }
    }
    return { folder, files };
}

const compress = promisify(gzip);

const takesGzip = (accepted: string | null): boolean => (accepted ?? '').split(',')
    .some((one) => /^\s*gzip\s*(?:;|$)/i.test(one) && !/;\s*q\s*=\s*0(?:\.0*)?\s*$/i.test(one));

interface Body { readonly bytes: Bytes; readonly etag: string }

/** The step of the front, after the sign-in and the token and before the first run. db: where the module's switch is. */
export function serveApiDocs(docs: ApiDocs, db: DbAccess): Step {
    // Compressed when first asked for, as most servers never show the page: the big script is 1.7 MB, 0.5 MB with gzip
    const plain = new Map([...docs.files].map(([name, bytes]): [string, Body] => [name, { bytes, etag: etagOf(bytes) }]));
    const zipped = new Map<string, Promise<Body>>();
    const compressed = ({ bytes }: Body, name: string): Promise<Body> => zipped.getOrInsertComputed(name, async () => {
        const out = new Uint8Array(await compress(bytes));
        return { bytes: out, etag: etagOf(out) };
    });
    return async ({ request, path }) => {
        const [api, prefix, ...rest] = pathParts(path);
        if (api?.toLowerCase() !== 'api' || prefix?.toLowerCase() !== 'docs') return null;
        if (!db.read((open) => isOn(open, 'api'))) return new Response(null, { status: 404, headers: { 'Content-Length': '0' } });
        if (request.method !== 'GET' && request.method !== 'HEAD') return null;
        const asked = rest.join('/');
        // Relative, so it still leads to the page when a proxy serves the app under a path of its own
        if (asked === '')
            return new Response(null, { status: 301, headers: { Location: rest.length === 0 ? `${prefix}/index.html` : 'index.html', 'Content-Length': '0' } });
        // The page and its start script are found in any case, the other files only by their exact name
        const name = /^index\.(?:html|js)$/i.test(asked) ? asked.toLowerCase() : asked;
        const file = plain.get(name);
        if (file === undefined) return null;
        const { type, filledIn } = DOCS_FILES[name]!;
        const zips = filledIn !== true, zip = zips && takesGzip(request.headers.get('accept-encoding'));
        const { bytes, etag } = zip ? await compressed(file, name) : file;
        const headers = { 'Cache-Control': 'max-age=0, private', ETag: etag, ...(zips ? { Vary: 'Accept-Encoding' } : { 'X-Swagger-UI-Version': UI_VERSION }) };
        if (namesEtag(request.headers.get('if-none-match') ?? '', etag)) return new Response(null, { status: 304, headers });
        return new Response(request.method === 'HEAD' ? null : bytes, {
            headers: { ...headers, 'Content-Type': type, 'Content-Length': String(bytes.byteLength), ...(zip ? { 'Content-Encoding': 'gzip' } : {}) },
        });
    };
}
