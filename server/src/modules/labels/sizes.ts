// The shared label sizes of the Barcode Sheet (#14): one row of AppSettings, 'labels.sizes', as JSON:
//   {"sizes":[{"name":"Small","width":62,"height":29}],"locations":"Box","uncategorized":null,"categories":{"3":"Small"}}
// Sizes are named by their name (unique ignoring case) and measured in mm; locations, uncategorized and categories
// (Categories.Id -> name) say which labels use which size. At most 30 short rows, always read and written as a whole, so
// no table. parseSizes is the one check for a request's body and for the stored text; a stored text it refuses (edited by
// hand) counts as no sizes, and the next save replaces it.
import { createHash } from 'node:crypto';
import { all, type Db } from '../../db/sqlite.ts';
import { equalsIgnoreCase, trimNet } from '../../lib/dotnet-case.ts';
import { setting, setValue } from '../../lib/settings.ts';

export const KEY = 'labels.sizes';
/** The smallest and largest side of a label in mm, as LABEL_MIN and LABEL_MAX of js/labels.ts. */
export const MIN_MM = 15, MAX_MM = 200;
export const MAX_SIZES = 30, MAX_NAME = 40;

export interface LabelSize {
    readonly name: string;
    readonly width: number;
    readonly height: number;
}

export interface LabelSizes {
    readonly sizes: readonly LabelSize[];
    /** The size of every location's label; like the two below, the name of a size, or null for none. */
    readonly locations: string | null;
    /** The size of the items without a category. */
    readonly uncategorized: string | null;
    /** Categories.Id -> the size of its items; a category without a size is not in it. */
    readonly categories: Readonly<Record<string, string>>;
}

export const NONE: LabelSizes = { sizes: [], locations: null, uncategorized: null, categories: {} };

/** Why sizes are refused: a name that is empty or too long, one used twice, a width or height, too many, anything else. */
export type Problem = { readonly text: 'name' | 'twice' | 'size' | 'many' | 'invalid'; readonly name?: string };

const INVALID: Problem = { text: 'invalid' };
const CONTROL = /[\u0000-\u001f\u007f]/;
const CATEGORY = /^[1-9]\d{0,9}$/;

// Names are trimmed; a text much longer than a name is refused as it is
const MAX_UNTRIMMED = 2 * MAX_NAME;

const isObject = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value);

/** A side in mm, rounded to 0.1, or null when it is no number from 15 to 200. */
function side(value: unknown): number | null {
    if (typeof value !== 'number' || !Number.isFinite(value)) return null;
    const mm = Math.round(value * 10) / 10;
    return mm >= MIN_MM && mm <= MAX_MM ? mm : null;
}

/** The sizes of a parsed JSON value (a request's body or the stored text), names trimmed and sides rounded, or why not. */
export function parseSizes(value: unknown): LabelSizes | Problem {
    if (!isObject(value) || !Array.isArray(value['sizes'])) return INVALID;
    if (value['sizes'].length > MAX_SIZES) return { text: 'many' };
    const sizes: LabelSize[] = [];
    for (const entry of value['sizes'] as unknown[]) {
        if (!isObject(entry) || typeof entry['name'] !== 'string') return INVALID;
        if (entry['name'].length > MAX_UNTRIMMED) return { text: 'name' };
        const name = trimNet(entry['name']);
        // Half a surrogate pair would come back from the database as another text
        if (CONTROL.test(name) || !name.isWellFormed()) return INVALID;
        if (name === '' || name.length > MAX_NAME) return { text: 'name' };
        if (sizes.some((size) => equalsIgnoreCase(size.name, name))) return { text: 'twice', name };
        const width = side(entry['width']), height = side(entry['height']);
        if (width === null || height === null) return { text: 'size', name };
        sizes.push({ name, width, height });
    }

    // The name of a size of this list (trimmed like it), null for none, undefined for anything else
    const chosen = (reference: unknown): string | null | undefined => {
        if (reference === null) return null;
        if (typeof reference !== 'string' || reference.length > MAX_UNTRIMMED) return undefined;
        const name = trimNet(reference);
        return sizes.find((size) => size.name === name)?.name;
    };
    const locations = chosen(value['locations']), uncategorized = chosen(value['uncategorized']);
    if (locations === undefined || uncategorized === undefined || !isObject(value['categories'])) return INVALID;
    const categories: [string, string][] = [];
    for (const [id, reference] of Object.entries(value['categories'])) {
        const name = chosen(reference);
        if (!CATEGORY.test(id) || typeof name !== 'string') return INVALID;
        categories.push([id, name]);
    }
    return { sizes, locations, uncategorized, categories: Object.fromEntries(categories) };
}

/** Which stored text a page was made from: '' without one, else the start of its SHA-256. */
const revision = (text: string | null | undefined): string =>
    text === null || text === undefined ? '' : createHash('sha256').update(text, 'utf8').digest('hex').slice(0, 16);

function parseText(text: string | null | undefined): LabelSizes {
    if (text === null || text === undefined) return NONE;
    let value: unknown;
    try {
        value = JSON.parse(text);
    } catch {
        return NONE;
    }
    const parsed = parseSizes(value);
    return 'text' in parsed ? NONE : parsed;
}

/** The saved sizes, and the revision a save of them must name. */
export function readSizes(db: Db): { readonly sizes: LabelSizes; readonly rev: string } {
    const text = setting(db, KEY);
    return { sizes: parseText(text), rev: revision(text) };
}

/**
 * Saves the sizes, without the categories that are gone. False, and nothing written, when the stored ones are no longer
 * those of rev. Called inside the caller's BEGIN IMMEDIATE, so of two saves at once the second one is refused.
 */
export function saveSizes(db: Db, sizes: LabelSizes, rev: string, now: Date): boolean {
    if (revision(setting(db, KEY)) !== rev) return false;
    const known = new Set(all(db, 'SELECT Id FROM Categories -- any order').map((row) => String(row['Id'])));
    setValue(db, KEY, JSON.stringify({
        sizes: sizes.sizes.map(({ name, width, height }) => ({ name, width, height })),
        locations: sizes.locations,
        uncategorized: sizes.uncategorized,
        categories: Object.fromEntries(Object.entries(sizes.categories).filter(([id]) => known.has(id))),
    }), now);
    return true;
}

/** The size of an item's label, by its category. */
export const sizeOf = (sizes: LabelSizes, categoryId: number | null): string | null =>
    categoryId === null ? sizes.uncategorized : sizes.categories[String(categoryId)] ?? null;
