// The translations of the repository for the in-process tests, and the app on them with the internal key; and which texts the
// source uses, for the tests of the translations and of the user guide.

import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Hono } from 'hono';
import { createApp, KEY_HEADER } from '../src/app.ts';
import { MODULES } from '../src/modules/registry.ts';
import { loadTexts, type Texts } from '../src/modules/texts/catalog.ts';
import { browserScripts, isBrowserScript, webText } from './web-files.ts';

/** The folder of the repository, with a slash at the end. */
export const REPOSITORY = fileURLToPath(new URL('../..', import.meta.url));
export const REPOSITORY_TEXTS = fileURLToPath(new URL('../texts', import.meta.url));
const CONTRACT = new URL('../../tests/contract/expected/', import.meta.url);

let texts: Texts | undefined;
export function repositoryTexts(): Texts {
    texts ??= loadTexts(REPOSITORY_TEXTS, MODULES);
    return texts;
}

const KEY = 'test-key-'.padEnd(43, 'k');

// Sends a GET to the app as the front does: with the key and the given internal headers.
export function forwarded(options: Parameters<typeof createApp>[3] = {}): (path: string, headers?: Record<string, string>) => Promise<Response> {
    const app: Hono = createApp(KEY, repositoryTexts(), () => {}, options);
    return async (path, headers = {}) => app.request(path, { headers: { [KEY_HEADER]: KEY, ...headers } });
}

// A file of the contract test's records (tests/contract/expected), recorded from the .NET app.
export function contractRecords(name: string): Record<string, { status: number; type: string; body?: unknown }> {
    return JSON.parse(readFileSync(new URL(`${name}.json`, CONTRACT), 'utf8')) as Record<string, { status: number; type: string; body?: unknown }>;
}

const LITERAL = String.raw`(?:"((?:[^"\\\r\n]|\\.)*)"|'((?:[^'\\\r\n]|\\.)*)')`;
const USED = [
    String.raw`\b(?:T|THtml|N|t)\(\s*${LITERAL}`,
    String.raw`\b(?:Tn|tn)\((?:[^,()"']|\([^()]*\))+,\s*${LITERAL}\s*,\s*${LITERAL}`,
];
const JOINED = String.raw`\b(?:(?:T|THtml|N|t)\(\s*(?:${LITERAL}\s*\+|[$\x60@]).*|(?:Tn|tn)\([^)\r\n]*(?:\$"|\x60|"\s*\+|'\s*\+).*)`;

const unescape = (literal: string): string => literal.replace(/\\(u([0-9a-fA-F]{4})|.)/g, (_, char: string, code: string | undefined) =>
    (code !== undefined ? String.fromCharCode(parseInt(code, 16)) : char === 'n' ? '\n' : char));

/** The texts a source uses: t('...'), N('...') and THtml('...') with a literal first, tn(n, 'one', 'many') with two. */
export function usedIn(source: string): string[] {
    // A script in a template of TypeScript writes \' as \\'
    const text = source.replace(/^\s*\/\/\/.*$/gm, '').replaceAll("\\\\'", "\\'");
    return USED.flatMap((rule) => [...text.matchAll(new RegExp(rule, 'g'))])
        .flatMap((m) => m.slice(1).filter((g): g is string => g !== undefined).map(unescape));
}
/** The calls whose text is joined with + or built from a template. */
export const joinedIn = (source: string): string[] => [...source.matchAll(new RegExp(JOINED, 'g'))].map((m) => m[0]);

export interface UsedTexts {
    /** The files of server/src, below the folder of the repository */
    readonly node: readonly string[];
    /** The scripts of the pages, those in the folders of the modules too */
    readonly scripts: readonly string[];
    /** The text of each of them, of a script as it is served */
    readonly sources: ReadonlyMap<string, string>;
    /** Each text with the files that use it */
    readonly used: ReadonlyMap<string, readonly string[]>;
}

let read: UsedTexts | undefined;
/** Every text the source uses, in TypeScript and in the scripts of the pages. */
export function usedTexts(): UsedTexts {
    if (read !== undefined) return read;
    const files = (dir: string, ending: string): string[] => readdirSync(join(REPOSITORY, dir), { recursive: true, withFileTypes: true })
        .filter((e) => e.isFile() && e.name.endsWith(ending)).map((e) => relative(REPOSITORY, join(e.parentPath, e.name)));
    const node = files('server/src', '.ts').filter((file) => !isBrowserScript(file)).sort().map((file) => [file, readFileSync(join(REPOSITORY, file), 'utf8')] as const);
    // Those a page loads: the service worker has no texts. i18n.js is the one that gives t() itself
    const scripts = [...browserScripts()].filter(([name]) => name.startsWith('js/') && name !== 'js/i18n.js')
        .map(([name, path]) => [relative(REPOSITORY, path), webText(name)] as const).sort(([a], [b]) => (a < b ? -1 : 1));
    const sources = new Map([...node, ...scripts]), used = new Map<string, string[]>();
    for (const [file, source] of sources)
        for (const text of usedIn(source)) used.set(text, [...used.get(text) ?? [], file]);
    return read = { node: node.map(([file]) => file), scripts: scripts.map(([file]) => file), sources, used };
}
