// The user guide's files (#65 step 8f): the fixed list of what /guide/* serves, read once at start into memory, so a
// request never reaches the file system. The source of truth is docs/ in the repository; the package carries the same
// files under the same names in node/guide/ (copy.ts, run by .forgejo/scripts/node-folder.sh).
//
// A file that is missing, a link, not a regular file, or under a linked folder is left out with one warn line, and its
// path answers 404 (index.html too, when user-guide.html is missing). A changed file shows after a restart.
// Imports only node: modules, as copy.ts runs this file with the pinned Node and no build step.
import { existsSync } from 'node:fs';
import { extname, join, resolve } from 'node:path';
import { lstatOrNull, openForReading } from '../../update/files.ts';
import { withoutPictures } from './filter.ts';

export interface GuideFile {
    /** The path under /guide/ */
    readonly served: string;
    /** The path under docs/ (and under node/guide/ in the package) */
    readonly source: string;
}

/** The guide page: user-guide.html, filtered (filter.ts), served as /guide/index.html and never under its own name. */
export const GUIDE_PAGE = 'index.html';

const SAME = (path: string): GuideFile => ({ served: path, source: path });

/** Exactly the files the .NET app embedded until #65 step 8f (its csproj's globs). */
export const GUIDE_FILES: readonly GuideFile[] = [
    { served: GUIDE_PAGE, source: 'user-guide.html' },
    SAME('theme.css'),
    SAME('site.css'),
    SAME('favicon.svg'),
    SAME('fonts/Inter-latin.woff2'),
    SAME('fonts/Inter-OFL.txt'),
    SAME('fonts/Manrope-latin.woff2'),
    SAME('fonts/Manrope-OFL.txt'),
    SAME('lib/fontawesome/css/all.min.css'),
    SAME('lib/fontawesome/webfonts/fa-brands-400.woff2'),
    SAME('lib/fontawesome/webfonts/fa-regular-400.woff2'),
    SAME('lib/fontawesome/webfonts/fa-solid-900.woff2'),
];

/** The Content-Type of a file, as FileExtensionContentTypeProvider gives it for the listed extensions, no charset added. */
export const GUIDE_TYPES: Readonly<Record<string, string>> = {
    '.css': 'text/css', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.txt': 'text/plain', '.html': 'text/html',
};

/** The type of a served path; text/plain for any other extension, as the .NET app answered. */
export const guideType = (path: string): string => GUIDE_TYPES[extname(path).toLowerCase()] ?? 'text/plain';

/** The guide beside the server file (the package: node/guide), else docs/ of the repository (src/ and dist/ alike). */
export function guideFolder(serverFolder: string): string {
    const shipped = join(serverFolder, 'guide');
    return existsSync(shipped) ? shipped : resolve(serverFolder, '..', '..', 'docs');
}

export interface Guide {
    readonly folder: string;
    /** The bytes of each file that was read, by served path */
    readonly files: ReadonlyMap<string, Uint8Array>;
    readonly bytes: number;
}

export const NO_GUIDE: Guide = { folder: '', files: new Map(), bytes: 0 };

type Warn = (msg: string, fields: Readonly<Record<string, string>>) => void;

/**
 * The bytes of folder/source: the folder and every folder below it on the way checked with lstat (no link), the file
 * opened without following a link. Throws with the reason.
 */
export async function readListed(folder: string, source: string): Promise<Buffer> {
    const parts = source.split('/');
    if (parts.some((p) => p === '' || p.startsWith('.'))) throw new Error('not a plain name');
    for (let i = 0; i < parts.length; i++) {
        const path = join(folder, ...parts.slice(0, i));
        const stat = await lstatOrNull(path);
        if (stat === null) throw new Error(`${path} is missing`);
        if (!stat.isDirectory()) throw new Error(`${path} is not a folder`);
    }
    const path = join(folder, ...parts);
    if ((await lstatOrNull(path)) === null) throw new Error(`${path} is missing`);
    const { handle } = await openForReading(path);
    try {
        return await handle.readFile();
    } finally {
        await handle.close();
    }
}

/** The page's bytes from user-guide.html's: read as UTF-8, one leading byte order mark dropped, filtered, as UTF-8. */
export function guidePage(source: Uint8Array): Uint8Array {
    const text = new TextDecoder('utf-8', { ignoreBOM: true }).decode(source);
    return Buffer.from(withoutPictures(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text), 'utf8');
}

export async function loadGuide(folder: string, warn: Warn): Promise<Guide> {
    const files = new Map<string, Uint8Array>();
    let bytes = 0;
    for (const { served, source } of GUIDE_FILES) {
        let read: Uint8Array;
        try {
            read = await readListed(folder, source);
        } catch (error) {
            warn('a file of the user guide is left out: its path answers 404', { file: source, reason: (error as Error).message });
            continue;
        }
        const file = served === GUIDE_PAGE ? guidePage(read) : read;
        files.set(served, file);
        bytes += file.byteLength;
    }
    return { folder, files, bytes };
}
