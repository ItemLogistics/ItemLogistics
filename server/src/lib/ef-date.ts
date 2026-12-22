// A DateTime column as EF Core reads it from the database file (#65 steps 8g and 9).
const DAY_MS = 86_400_000;

/** A DateTime column as EF reads it: its text (date, time, a fraction up to 100 ns), with T or a space between. */
const DATE = /^(\d{4})-(\d\d)-(\d\d)(?:[ T]([01]\d|2[0-3]):(\d\d)(?::(\d\d)(?:\.(\d{1,7}))?)?)?Z?$/;

export interface Moment {
    /** Sorts as the DateTime does, to the 100 ns: yyyy-MM-dd HH:mm:ss.fffffff */
    readonly key: string;
    /** ms since 1970, the fraction below 1 ms dropped */
    readonly ms: number;
}

/** Julian day of 1970-01-01, as SQLite counts a REAL or INTEGER date */
const UNIX_JULIAN = 2_440_587.5;

export function moment(value: unknown): Moment {
    const m = String(value).match(DATE);
    if (m === null) return lenient(value);
    const [y, mo, d, h, mi, s] = [1, 2, 3, 4, 5, 6].map((i) => m[i] ?? '00') as [string, string, string, string, string, string];
    const fraction = (m[7] ?? '').padEnd(7, '0');
    const whole = new Date(0);
    whole.setUTCFullYear(Number(y), Number(mo) - 1, Number(d));
    whole.setUTCHours(Number(h), Number(mi), Number(s), Number(fraction.slice(0, 3)));
    return { key: `${y}-${mo}-${d} ${h}:${mi}:${s}.${fraction}`, ms: whole.getTime() };
}

/** An offset after a time */
const OFFSET = /:\d\d.*(?:Z|[+-]\d\d?(?::?\d\d)?)$/i;

/**
 * A date EF did not write, read as Microsoft.Data.Sqlite's GetDateTime would: a number as a julian day, other text as
 * DateTime.Parse (single-digit parts, a t for the T, more digits of the second, rounded to 100 ns, 24:00, an offset;
 * without one the time stands as it is, whatever the time zone of the process); only text that is no date is an error.
 */
function lenient(value: unknown): Moment {
    const n = typeof value === 'bigint' ? Number(value) : value;
    // Date gets the text without the fraction and with a space for the T, as it reads no T in a text that ends in " UTC"
    const text = String(value).trim().replace(/(\d)T(?=\d)/i, '$1 ');
    const fraction = text.match(/:\d\d\.(\d+)/)?.[1] ?? '';
    const ticks = Math.round(Number(`0.${fraction}`) * 1e7);
    const whole = text.replace(/(:\d\d)\.\d+/, '$1');
    const read = new Date(typeof n === 'number' ? (n - UNIX_JULIAN) * DAY_MS : OFFSET.test(whole) ? whole : `${whole} UTC`).getTime();
    if (Number.isNaN(read)) throw new RangeError('a date column holds no date');
    const ms = read + Math.floor(ticks / 1e4);
    const iso = new Date(ms).toISOString();
    return { key: `${iso.slice(0, 10)} ${iso.slice(11, 23)}${String(ticks % 1e4).padStart(4, '0')}`, ms };
}
