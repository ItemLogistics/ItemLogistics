// The time zones of the first-run setup page and of Settings > General (#65 steps 8j and 12g): server/data/zones.json, in
// the package node/zones.json, west to east, as the server with .NET wrote it on 2026-12-23. Read once, at
// the start. An id counts only when it is in this list. Without the file, or with one that cannot be read, the list is
// empty: the page offers only each viewer's device time zone and stores none, and one warning says so. The zones.json
// that an earlier version left beside the database is not read.
//
// de is the German name without the offset: the usual one of the zone and of the place, else as in English. A new zone gets one by hand.
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { cultureCompare, sortBy } from './collate.ts';
import { isZone as isKnown } from './zone.ts';

export interface TimeZone {
    readonly id: string;
    readonly display: string;
    /** The German name, without the offset in front of display */
    readonly de?: string;
}

export interface TimeZones {
    /** The file read, null without one */
    readonly file: string | null;
    /** In the order of the file, with the English names */
    readonly options: readonly TimeZone[];
    /** To choose from on a page in this language: with its names, those of the same offset in its alphabetical order */
    in(lang: string): readonly TimeZone[];
    /** Whether the id, exactly as written, is in the list */
    has(id: string): boolean;
}

type Warn = (msg: string, fields: Readonly<Record<string, string>>) => void;

const isZone = (v: unknown): v is TimeZone => typeof v === 'object' && v !== null && !Array.isArray(v)
    && typeof (v as Record<string, unknown>)['id'] === 'string' && (v as Record<string, unknown>)['id'] !== ''
    && typeof (v as Record<string, unknown>)['display'] === 'string' && ['undefined', 'string'].includes(typeof (v as Record<string, unknown>)['de']);

/** The offset of an English name, such as (UTC+01:00). */
const offsetOf = ({ display }: TimeZone): string => /^\(UTC[^)]*\)/.exec(display)?.[0] ?? '';
function inGerman(options: readonly TimeZone[]): TimeZone[] {
    const byText = cultureCompare('de');
    return [...Map.groupBy(options, offsetOf)].flatMap(([offset, zones]) =>
        sortBy(zones.map(({ id, display, de }) => ({ id, display: de === undefined ? display : `${offset} ${de}`.trim() })), (a, b) => byText(a.display, b.display)));
}

export function timeZones(file: string | null, options: readonly TimeZone[]): TimeZones {
    const ids = new Set(options.map((z) => z.id));
    let german: readonly TimeZone[] | undefined;
    return { file, options, in: (lang) => (lang === 'de' ? german ??= inGerman(options) : options), has: (id) => ids.has(id) };
}

export const NO_ZONES: TimeZones = timeZones(null, []);

/** The list of the file: [{ "id": ..., "display": ... }, ...]. */
export function loadTimeZones(file: string, warn: Warn): TimeZones {
    let value: unknown;
    try {
        value = JSON.parse(readFileSync(file, 'utf8'));
    } catch (error) {
        warn('the time zone list cannot be read: the setup page offers only the device time zone', { file, error: (error as Error).message });
        return timeZones(file, []);
    }
    if (!Array.isArray(value) || !value.every(isZone)) {
        warn('the time zone list is not a list of zones: the setup page offers only the device time zone', { file });
        return timeZones(file, []);
    }
    if (value.length === 0) warn('the time zone list is empty: the setup page offers only the device time zone', { file });
    return timeZones(file, value.map(({ id, display, de }) => ({ id, display, ...(de === undefined ? {} : { de }) })));
}

/** The list beside the server file (the package), else server/data/zones.json of the repository (src/ and dist/ alike). */
export function zonesFile(serverFolder: string): string {
    const shipped = join(serverFolder, 'zones.json');
    return existsSync(shipped) ? shipped : resolve(serverFolder, '..', 'data', 'zones.json');
}

/** The zones of the server: those of the list that this Node knows too, as it counts the days of a site in them. */
export function ownTimeZones(serverFolder: string, warn: Warn): TimeZones {
    const { file, options } = loadTimeZones(zonesFile(serverFolder), warn);
    // Asking for each one alone takes a tenth of a second; this list has all but some older names
    const known = new Set(Intl.supportedValuesOf('timeZone'));
    return timeZones(file, options.filter(({ id }) => known.has(id) || isKnown(id)));
}
