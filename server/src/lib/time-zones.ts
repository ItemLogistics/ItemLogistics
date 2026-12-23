// The time zones of the first-run setup page (#65 step 8j): the list the .NET app offers in Settings > General
// (TimeZones.Options: the ids and English labels of the server's time zone data, west to east), which the app writes
// to zones.json beside the database at every start of Node and names with serve --zones (NodeServer.cs). Read once,
// at the start. An id counts only when it is in this list, so the .NET app can always resolve it and Settings shows it
// selected. Without the file, or with one that cannot be read, the list is empty: the page offers only each viewer's
// device time zone and stores none, and one warning says so.
//
// `start` has no .NET app to ask (#65 step 12g): its list is server/data/zones.json, in the package node/zones.json, which is
// what the .NET app wrote on 2026-12-23. The zones.json beside the database is left alone.
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { isZone as isKnown } from './zone.ts';

export interface TimeZone {
    readonly id: string;
    readonly display: string;
}

export interface TimeZones {
    /** The file read, null without --zones */
    readonly file: string | null;
    /** In the .NET app's order */
    readonly options: readonly TimeZone[];
    /** Whether the id, exactly as written, is in the list */
    has(id: string): boolean;
}

type Warn = (msg: string, fields: Readonly<Record<string, string>>) => void;

const isZone = (v: unknown): v is TimeZone => typeof v === 'object' && v !== null && !Array.isArray(v)
    && typeof (v as Record<string, unknown>)['id'] === 'string' && (v as Record<string, unknown>)['id'] !== ''
    && typeof (v as Record<string, unknown>)['display'] === 'string';

export function timeZones(file: string | null, options: readonly TimeZone[]): TimeZones {
    const ids = new Set(options.map((z) => z.id));
    return { file, options, has: (id) => ids.has(id) };
}

export const NO_ZONES: TimeZones = timeZones(null, []);

/** The list of the file `serve --zones` names: [{ "id": ..., "display": ... }, ...]. */
export function loadTimeZones(file: string | undefined, warn: Warn): TimeZones {
    if (file === undefined) {
        warn('no time zone list (serve without --zones): the setup page offers only the device time zone', {});
        return NO_ZONES;
    }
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
    return timeZones(file, value.map((z) => ({ id: z.id, display: z.display })));
}

/** The list beside the server file (the package), else server/data/zones.json of the repository (src/ and dist/ alike). */
export function zonesFile(serverFolder: string): string {
    const shipped = join(serverFolder, 'zones.json');
    return existsSync(shipped) ? shipped : resolve(serverFolder, '..', 'data', 'zones.json');
}

/** The zones of `start`: those of the list that this Node knows too, as it counts the days of a site in them. */
export function ownTimeZones(serverFolder: string, warn: Warn): TimeZones {
    const { file, options } = loadTimeZones(zonesFile(serverFolder), warn);
    // Asking for each one alone takes a tenth of a second; this list has all but some older names
    const known = new Set(Intl.supportedValuesOf('timeZone'));
    return timeZones(file, options.filter(({ id }) => known.has(id) || isKnown(id)));
}
