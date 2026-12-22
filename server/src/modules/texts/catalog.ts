// The translations: the same <code>.json files the .NET app embeds (src/InventoryStore.Application/Localization), read
// once at start. English is the key language: its file is optional, and a text without a translation stays English.
//
// Where the files are (the first that applies):
// 1. ITEMLOGISTICS_NODE_TEXTS: a folder, absolute or relative to the folder of the server file.
// 2. texts/ next to the server file: the shipped layout, server.mjs and texts/de.json side by side.
// 3. ../../src/InventoryStore.Application/Localization from the server file: the repository, for both
//    server/src/main.ts and server/dist/server.mjs.

import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';
import { ConfigError } from '../../config.ts';
import { toJson } from '../../lib/dotnet-json.ts';
import { format, type TextValue } from '../../lib/texts.ts';

// As Texts.Languages in the .NET app: to add a language, add it here, there, its name in pages/layout/nav.ts and its json file.
export const LANGUAGES: readonly string[] = ['en', 'de'];
export const DEFAULT_LANGUAGE = 'en';
const REPOSITORY_TEXTS = ['..', '..', 'src', 'InventoryStore.Application', 'Localization'];

export type Translate = (text: string, ...values: TextValue[]) => string;
/** Texts.Tn: one for a count of exactly 1, else many, translated; the count fills {0}, the values {1} on. */
export type TranslatePlural = (count: number, one: string, many: string, ...values: TextValue[]) => string;

export interface Texts {
    readonly folder: string;
    // The translations of one language, in the order of its file; empty for English. undefined for an unknown code.
    catalog(code: string): ReadonlyMap<string, string> | undefined;
    // The catalog as .NET's JsonSerializer writes it (default encoder): the body of /i18n/<code>.js.
    json(code: string): string | undefined;
    // The first 12 hex characters of the SHA-256 of json(code): the ?v= of the pages.
    version(code: string): string | undefined;
    // t('Save') in the given language. Pass whole literal texts: TextCatalogTests reads the t( calls from the source.
    // Values come after the literal and fill {0}, {1} ... as Texts.T(text, values) does (lib/texts.ts).
    translator(code: string): Translate;
    // tn(count, one, many) in the given language, for the same gate: both texts as whole literals.
    plural(code: string): TranslatePlural;
}

export function textsFolder(env: Readonly<Record<string, string | undefined>>, serverFolder: string): string {
    const configured = env['ITEMLOGISTICS_NODE_TEXTS'];
    if (configured !== undefined && configured !== '')
        return isAbsolute(configured) ? configured : resolve(serverFolder, configured);
    const shipped = join(serverFolder, 'texts');
    return existsSync(shipped) ? shipped : resolve(serverFolder, ...REPOSITORY_TEXTS);
}

// An integer-like key ("1", "42") would move to the front of a JavaScript object, so the order, the bytes and the
// version would differ from .NET's.
const INTEGER_LIKE = /^(?:0|[1-9]\d{0,9})$/;

function readCatalog(folder: string, code: string): Map<string, string> {
    const file = join(folder, `${code}.json`);
    if (!existsSync(file)) {
        if (code === DEFAULT_LANGUAGE) return new Map();
        throw new ConfigError(`no translations at ${file} (set ITEMLOGISTICS_NODE_TEXTS to the folder of ${code}.json)`);
    }
    let parsed: unknown;
    try {
        const raw = readFileSync(file, 'utf8');
        parsed = JSON.parse(raw.charCodeAt(0) === 0xfeff ? raw.slice(1) : raw); // a byte order mark, as .NET allows
    } catch (error) {
        throw new ConfigError(`${file} is not valid JSON: ${error instanceof Error ? error.message : String(error)}`);
    }
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed))
        throw new ConfigError(`${file} must hold one object of texts`);
    const catalog = new Map<string, string>();
    for (const [key, value] of Object.entries(parsed)) {
        if (typeof value !== 'string') throw new ConfigError(`${file}: the translation of '${key.slice(0, 60)}' is not a text`);
        if (INTEGER_LIKE.test(key)) throw new ConfigError(`${file}: the key '${key}' would change the order of the texts`);
        catalog.set(key, value);
    }
    return catalog;
}

export function loadTexts(folder: string): Texts {
    const catalogs = new Map(LANGUAGES.map((code) => [code, readCatalog(folder, code)] as const));
    const jsons = new Map([...catalogs].map(([code, map]) => [code, toJson(Object.fromEntries(map), 'default')] as const));
    const versions = new Map(
        [...jsons].map(([code, json]) => [code, createHash('sha256').update(json, 'utf8').digest('hex').slice(0, 12)] as const),
    );
    const translator = (code: string): Translate => {
        const catalog = catalogs.get(code) ?? new Map<string, string>();
        return (text, ...values) => {
            const translated = catalog.get(text) ?? text;
            return values.length === 0 ? translated : format(translated, ...values);
        };
    };
    return {
        folder,
        catalog: (code) => catalogs.get(code),
        json: (code) => jsons.get(code),
        version: (code) => versions.get(code),
        translator,
        plural: (code) => {
            const translate = translator(code);
            return (count, one, many, ...values) => translate(count === 1 ? one : many, count, ...values);
        },
    };
}
