// The site's time zone, its days and the UTC time they start and end (#65 step 9), as DayRange and AppTimeZone of the
// .NET app counted them. An instant is counted in ticks, .NET's 100 ns since 0001-01-01, in a bigint: a day ends one
// tick before the next one starts, which milliseconds cannot hold.
//
// A day starts at local midnight. Some countries change the clocks at midnight: where that midnight is missing, the day
// starts at the next quarter of an hour that exists, and where it comes twice, with the first one.
import type { Db } from '../db/sqlite.ts';
import { log } from '../log.ts';
import { moment } from './ef-date.ts';
import { setting } from './settings.ts';

const DAY_MS = 86_400_000;
const QUARTER_MS = 900_000;
const TICKS_PER_MS = 10_000n;
/** The ticks of 1970-01-01, DateTime.UnixEpoch. */
const EPOCH_TICKS = 621_355_968_000_000_000n;
/** DateTime.MinValue and MaxValue. */
export const MIN_TICKS = 0n;
export const MAX_TICKS = 3_155_378_975_999_999_999n;
const MIN_MS = -62_135_596_800_000;
const LAST_DAY = '9999-12-31';

export const msToTicks = (ms: number): bigint => EPOCH_TICKS + BigInt(ms) * TICKS_PER_MS;
/** Whole milliseconds of a length in ticks, the rest cut. */
export const spanMs = (ticks: bigint): number => Number(ticks / TICKS_PER_MS);

/** The ticks of a stored DateTime. */
export function efTicks(value: unknown): bigint {
    const { key, ms } = moment(value);
    return msToTicks(ms) + BigInt(key.slice(-4));
}

/** The text EF compares a DateTime column with: yyyy-MM-dd HH:mm:ss and up to seven digits of the second. */
export function efBound(ticks: bigint): string {
    const sub = ticks % 10_000_000n;
    const whole = new Date(Number((ticks - sub - EPOCH_TICKS) / TICKS_PER_MS)).toISOString();
    const digits = String(sub).padStart(7, '0').replace(/0+$/, '');
    return `${whole.slice(0, 10)} ${whole.slice(11, 19)}${digits === '' ? '' : `.${digits}`}`;
}

/** The time zone of the process: TZ, else /etc/localtime, as the .NET app's TimeZoneInfo.Local. */
export const processZone = (): string => new Intl.DateTimeFormat().resolvedOptions().timeZone;

const formats = new Map<string, Intl.DateTimeFormat>();
function format(zone: string): Intl.DateTimeFormat {
    let known = formats.get(zone);
    if (known === undefined) {
        known = new Intl.DateTimeFormat('en-US', {
            timeZone: zone, calendar: 'gregory', numberingSystem: 'latn', hourCycle: 'h23',
            year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
        });
        formats.set(zone, known);
    }
    return known;
}

/** Whether the id names a time zone Intl knows; an offset as +05:30, which Intl takes too, is none. */
export function isZone(id: string | null | undefined): id is string {
    if (id === null || id === undefined || !/^[A-Za-z]/.test(id)) return false;
    try {
        format(id);
        return true;
    } catch {
        return false;
    }
}

type Warn = (msg: string, fields: Record<string, string>) => void;

/** zoneOfPage with a warning of its own: once, not once per request. */
export function zoneReader(warn: Warn): (shell: { readonly zone: string }) => string {
    let warned = false;
    return ({ zone }) => {
        if (isZone(zone)) return zone;
        const used = processZone();
        if (!warned) warn('the site\'s time zone has no IANA id: the reports use the time zone of this process', { zone, used });
        warned = true;
        return used;
    };
}

/**
 * The time zone of a page: the one the front resolved for the request and sends in the shell context. It is empty
 * where that zone has no IANA id; then, and for an id Intl does not know, the time zone of the process.
 */
export const zoneOfPage = zoneReader((msg, fields) => log('warn', msg, fields));

/** The time zone of a request without a shell context: the stored one when Intl knows it, else the process's. */
export function zoneOfDb(db: Db): string {
    const stored = setting(db, 'general.timezone');
    return isZone(stored) ? stored : processZone();
}

/** The local time at an instant, as the ms since 1970 of a UTC clock that shows the same. */
function localMs(zone: string, ms: number): number {
    const part: Record<string, number> = {};
    for (const { type, value } of format(zone).formatToParts(ms)) if (type !== 'literal') part[type] = Number(value);
    const date = new Date(0);
    date.setUTCFullYear(part['year']!, part['month']! - 1, part['day']!);
    return date.setUTCHours(part['hour']!, part['minute']!, part['second']!);
}

// Before 0001-01-02 the local year can be one before the first, whose number Intl writes without a sign
const offsetAt = (zone: string, ms: number): number => {
    const at = Math.max(ms, MIN_MS + DAY_MS);
    return localMs(zone, at) - Math.floor(at / 1_000) * 1_000;
};

const dayMs = (day: string): number => {
    const ms = Date.parse(`${day}T00:00:00Z`);
    if (Number.isNaN(ms)) throw new RangeError(`not a day: ${day}`);
    return ms;
};
const dayText = (ms: number): string => new Date(ms).toISOString().slice(0, 10);

/** The day yyyy-MM-dd so many days later. */
export const addDays = (day: string, days: number): string => dayText(dayMs(day) + days * DAY_MS);
/** Whole days from one day to another. */
export const daysBetween = (from: string, to: string): number => (dayMs(to) - dayMs(from)) / DAY_MS;

/** The calendar day yyyy-MM-dd in the zone. */
export const today = (zone: string, now: number): string => dayText(localMs(zone, now));

/** The time of day in the zone, HH:mm. */
export const clockTime = (zone: string, now: number): string => new Date(localMs(zone, now)).toISOString().slice(11, 16);

/** The instant a local day starts, in ms since 1970. */
export function startOfDayUtc(zone: string, day: string): number {
    for (let wall = dayMs(day); ; wall += QUARTER_MS) {
        // The instants the clock shows this time: the offsets around it, each checked at the instant it gives
        const offsets = new Set([-DAY_MS, 0, DAY_MS].map((d) => offsetAt(zone, wall + d)));
        const instants = [...offsets].map((offset) => ({ at: wall - offset, offset })).filter(({ at, offset }) => offsetAt(zone, at) === offset);
        if (instants.length > 0) return Math.max(MIN_MS, Math.min(...instants.map(({ at }) => at)));
    }
}

/** The first and the last instant of a range of days, in ticks. */
export interface DayRange {
    readonly start: bigint;
    readonly end: bigint;
}

/** The time span of whole local days; the last day counts in full, null leaves a side open. */
export function dayRange(zone: string, from: string | null, to: string | null): DayRange {
    return {
        start: from === null ? MIN_TICKS : msToTicks(startOfDayUtc(zone, from)),
        end: to === null || to >= LAST_DAY ? MAX_TICKS : msToTicks(startOfDayUtc(zone, addDays(to, 1))) - 1n,
    };
}
