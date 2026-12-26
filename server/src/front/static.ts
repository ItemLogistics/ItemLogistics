// The files every visitor may load, without a sign-in and before the first run: the scripts, styles, fonts and pictures
// under the web root (#65 step 12, PR 12c), and in the repository the scripts written in TypeScript, too, without their
// types (pages/module-scripts.ts, pages/browser-text.ts). Their names are read once at the start into a map, with the bytes, and a
// request only looks its path up there; no path from a request ever reaches the file system. A new file shows after a
// restart; in Development a changed one shows at once (watch).
//
// Answers as recorded from .NET (tests/contract/expected/hosting.json, group static): GET and HEAD, the conditions of
// If-Match, If-None-Match, If-Modified-Since and If-Unmodified-Since, one range; several ranges give the whole file. No
// Cache-Control, as the links of the pages carry ?v=; sw.js must never get a long life. The ETag comes from the content,
// so it stays the same over a release that did not change the file.
import { createHash } from 'node:crypto';
import { readdirSync, statSync } from 'node:fs';
import { extname, join } from 'node:path';
import { webBytes } from '../pages/browser-text.ts';
import { moduleScripts, webFile } from '../pages/module-scripts.ts';
import type { Step } from './pipeline.ts';

/** The type of each extension under the web root; a file with another one, such as a LICENSE, is not served. */
export const STATIC_TYPES: Readonly<Record<string, string>> = {
    '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon',
    '.wasm': 'application/wasm', '.woff2': 'font/woff2',
};

export interface StaticFile {
    readonly bytes: Uint8Array<ArrayBuffer>;
    readonly type: string;
    /** With its quotes */
    readonly etag: string;
    /** Whole seconds, in ms since 1970, as a header can name them */
    readonly modified: number;
    readonly mtimeMs: number;
    /** Of the file on the disk; a script with types is longer than its bytes here */
    readonly size: number;
}

export interface StaticFiles {
    readonly folder: string;
    /** The file of a name relative to the web root, such as css/site.css */
    get(name: string): StaticFile | undefined;
    readonly names: readonly string[];
    readonly bytes: number;
}

type Warn = (msg: string, fields: Readonly<Record<string, string>>) => void;

/** The first 16 hex digits of the content's SHA-256, in quotes. */
export const etagOf = (bytes: Uint8Array): string => `"${createHash('sha256').update(bytes).digest('hex').slice(0, 16)}"`;

/** name: the one it is served by, which says its type */
function readStatic(name: string, path: string): StaticFile {
    const { mtimeMs, size } = statSync(path);
    const bytes = new Uint8Array(webBytes(path));
    return { bytes, type: STATIC_TYPES[extname(name)]!, etag: etagOf(bytes), modified: Math.floor(mtimeMs / 1000) * 1000, mtimeMs, size };
}

/**
 * Reads the files under the web root; links to files or folders, hidden ones and unknown extensions are left out. Without
 * the folder it warns and has none; a single file or folder that cannot be read is left out with a warning of its own. Two
 * scripts with one name are an error.
 * watch: every request looks at the file's size and time and reads a changed file again. One that cannot be read, such as a
 * script with a syntax error, answers 404 until it can be read again, with one warning; so does one that was broken at the start.
 */
export function loadStaticFiles(folder: string, warn: Warn, watch = false): StaticFiles {
    const files = new Map<string, StaticFile>(), scripts = moduleScripts(folder), told = new Map<string, string>();
    const guarded = (name: string, read: () => void): void => {
        try {
            read();
        } catch (error) {
            warn('a static file or folder is left out: its path answers 404', { file: name, reason: (error as Error).message });
        }
    };
    const add = (name: string): void => {
        if (STATIC_TYPES[extname(name)] === undefined) return;
        try {
            files.set(name, readStatic(name, webFile(folder, scripts, name)));
        } catch (error) {
            told.set(name, (error as Error).message);
            throw error;
        }
    };
    // Folder by folder: readdirSync with recursive also goes into a linked folder. An entry that is a link is neither a
    // file nor a folder here.
    const walk = (inside: string): void => {
        for (const entry of readdirSync(join(folder, inside), { withFileTypes: true })) {
            const name = join(inside, entry.name);
            if (entry.name.startsWith('.')) continue;
            if (entry.isDirectory()) guarded(name, () => walk(name));
            else if (entry.isFile()) guarded(name, () => add(name));
        }
    };
    try {
        walk('');
    } catch (error) {
        warn('the static files cannot be read, so the pages have no styles and scripts', { folder, reason: (error as Error).message });
    }
    for (const name of scripts.keys()) guarded(name, () => add(name));
    return {
        folder,
        names: [...files.keys()].sort(),
        bytes: [...files.values()].reduce((sum, file) => sum + file.bytes.byteLength, 0),
        get(name) {
            const kept = files.get(name);
            if (!watch || (kept === undefined && !told.has(name))) return kept;
            try {
                const path = webFile(folder, scripts, name), { size, mtimeMs } = statSync(path);
                if (size === kept?.size && mtimeMs === kept.mtimeMs) return kept;
                const changed = readStatic(name, path);
                files.set(name, changed);
                told.delete(name);
                return changed;
            } catch (error) {
                // Its name stays known, so it is found again; one deleted meanwhile is no reason for a warning
                const { code, message } = error as NodeJS.ErrnoException;
                if (code !== 'ENOENT' && told.get(name) !== message) warn('a static file cannot be read: its path answers 404', { file: name, reason: message });
                told.set(name, message);
                return undefined;
            }
        },
    };
}

/** The parts of a raw path, each decoded once. A part with a %2F or a broken escape stays as it is, so it names no file. */
export function pathParts(rawPath: string): string[] {
    return rawPath.split('/').slice(1).map((part) => {
        try {
            const text = decodeURIComponent(part);
            return text.includes('/') ? part : text;
        } catch {
            return part;
        }
    });
}

/** The name under the web root: empty parts do not count, but a slash at the end does, as a file has none. */
function fileName(rawPath: string): string | null {
    const parts = pathParts(rawPath);
    return parts.at(-1) === '' ? null : parts.filter((part) => part !== '').join('/');
}

/** Whether a list of If-Match or If-None-Match names the ETag. "*" names every one, a weak one (W/) none. */
export function namesEtag(list: string, etag: string): boolean {
    return list.trim() === '*' || [...list.matchAll(/(W\/)?("[^"]*")/g)].some(([, weak, tag]) => weak === undefined && tag === etag);
}

const HTTP_DATE = /^[A-Z][a-z]{2}, \d{2} [A-Z][a-z]{2} \d{4} \d{2}:\d{2}:\d{2} GMT$/;
/** An HTTP date in ms, NaN for any other text; every comparison with NaN is false. */
const httpDate = (text: string | null): number => (text !== null && HTTP_DATE.test(text.trim()) ? Date.parse(text) : NaN);

/** A header that lists ETags, or null when there is none in it. */
const etagList = (text: string | null): string | null => (text !== null && /"|^\s*\*\s*$/.test(text) ? text : null);

/**
 * 200, 304 or 412 by the conditions of a request: one that failed wins, then If-Match and If-Unmodified-Since ask for the
 * file, as in ASP.NET. If-None-Match alone decides whether the client has the file already, and If-Modified-Since counts
 * only without it (RFC 9110, 13.1.3): a release gives every file a new time, also one with the same content and ETag. A
 * date in the future does not count.
 */
function conditions(headers: Headers, file: StaticFile, now: number): 200 | 304 | 412 {
    const match = etagList(headers.get('if-match')), noneMatch = etagList(headers.get('if-none-match'));
    const past = (name: string): number => { const date = httpDate(headers.get(name)); return date <= now ? date : NaN; };
    const unmodifiedSince = past('if-unmodified-since');
    if ((match !== null && !namesEtag(match, file.etag)) || unmodifiedSince < file.modified) return 412;
    if (match !== null || unmodifiedSince >= file.modified) return 200;
    return (noneMatch !== null ? namesEtag(noneMatch, file.etag) : past('if-modified-since') >= file.modified) ? 304 : 200;
}

type Range = { readonly from: number; readonly to: number };

/** The one range of a request: null for the whole file, 'none' when the file ends before it. The unit is not looked at. */
function rangeOf(headers: Headers, file: StaticFile): Range | 'none' | null {
    const m = /^[ \t]*[\w!#$%&'*+.^`|~-]+[ \t]*=[ \t]*(\d{0,18})[ \t]*-[ \t]*(\d{0,18})[ \t]*$/.exec(headers.get('range') ?? '');
    if (m === null || (m[1] === '' && m[2] === '')) return null;
    const size = file.bytes.byteLength;
    if (m[1] !== '' && m[2] !== '' && Number(m[1]) > Number(m[2])) return null;
    const condition = headers.get('if-range');
    if (condition !== null && (condition.includes('"') ? !namesEtag(condition, file.etag) : !(httpDate(condition) >= file.modified))) return null;
    if (m[1] === '') return Number(m[2]) === 0 || size === 0 ? 'none' : { from: Math.max(0, size - Number(m[2])), to: size - 1 };
    const from = Number(m[1]);
    return from >= size ? 'none' : { from, to: m[2] === '' ? size - 1 : Math.min(Number(m[2]), size - 1) };
}

/** The answer of a file to a GET or HEAD. */
export function staticAnswer(file: StaticFile, method: string, request: Headers, now: number): Response {
    const status = conditions(request, file, now);
    if (status === 412) return new Response(null, { status, headers: { 'Content-Length': '0' } });
    const size = file.bytes.byteLength;
    const headers: Record<string, string> = {
        'Accept-Ranges': 'bytes', 'Content-Type': file.type, ETag: file.etag, 'Last-Modified': new Date(file.modified).toUTCString(),
    };
    if (status === 304) return new Response(null, { status, headers });
    if (method === 'HEAD') return new Response(null, { headers: { ...headers, 'Content-Length': String(size) } });
    const range = rangeOf(request, file);
    if (range === null) return new Response(file.bytes, { headers: { ...headers, 'Content-Length': String(size) } });
    if (range === 'none') return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${size}`, 'Content-Length': '0' } });
    const part = file.bytes.subarray(range.from, range.to + 1);
    return new Response(part, {
        status: 206, headers: { ...headers, 'Content-Range': `bytes ${range.from}-${range.to}/${size}`, 'Content-Length': String(part.byteLength) },
    });
}

/** The step of the front: answers a GET or HEAD of a file and leaves every other request to the next one. */
export function serveStatic(files: StaticFiles, now: () => number = Date.now): Step {
    return ({ request, path }) => {
        if (request.method !== 'GET' && request.method !== 'HEAD') return null;
        const name = fileName(path);
        const file = name === null ? undefined : files.get(name);
        return file === undefined ? null : staticAnswer(file, request.method, request.headers, now());
    };
}
