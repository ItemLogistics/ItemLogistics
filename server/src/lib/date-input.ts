// A typed date, read as the .NET app read it (DateInput.Parse, #65 step 7): DateTime.TryParseExact with
// 10 date forms times 5 time forms plus 3 ISO forms, the invariant culture, AllowWhiteSpaces and RoundtripKind, then
// DateOnly.FromDateTime. The rows of tests/fixtures/date-input.json were checked against .NET too.
//
// How TryParseExact reads these forms:
// - White space (char.IsWhiteSpace) may stand before and after the text and before every part of the form; a space in
//   the form needs none ("6May2026" is a date). Other characters of the form must be there as written.
// - yyyy is exactly 4 digits, yy and MM, dd, HH, mm, ss exactly 2 (yy: 00-49 are 2000-2049, 50-99 1950-1999);
//   M, d, H and h 1 or 2. MMM and MMMM are the English month names in any case, the longest that matches; tt is AM
//   or PM in any case (h is 0-12; 12 AM is 0). FFFFFFF is up to 7 digits. Its point may be left out, and then the
//   whole F run is skipped: no digits are read ("10:00:00123Z" is no date). Every other point must be there.
// - Hour 24 with no minutes or seconds is the start of the next day.
// - K: nothing (the time as written), Z (UTC, the date as written) or an offset as +5:30, -05:00 or -0500, at most
//   14 hours: that moment in the server's local time, whose date is the answer. TZ reaches Node as it reaches .NET.
// Anything else is no date (null), never a guess.
import { NET_WHITE } from './dotnet-case.ts';

const DATES = ['yyyy-M-d', 'yyyy/M/d', 'd.M.yyyy', 'd.M.yy', 'M/d/yyyy', 'M/d/yy', 'd MMM yyyy', 'd MMMM yyyy', 'MMM d, yyyy', 'MMMM d, yyyy'];
const TIMES = ['', ' H:mm', ' H:mm:ss', ' h:mm tt', ' h:mm:ss tt'];
const FORMS = [...DATES.flatMap((date) => TIMES.map((time) => date + time)), "yyyy-MM-dd'T'HH:mmK", "yyyy-MM-dd'T'HH:mm:ssK", "yyyy-MM-dd'T'HH:mm:ss.FFFFFFFK"];

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const WHITE = new RegExp(`[${NET_WHITE}]`);

interface Parts {
    year?: number;
    month?: number;
    day?: number;
    hour: number;
    minute: number;
    second: number;
    /** Ticks of 100 ns within the second. */
    fraction: number;
    pm?: boolean;
    hour12: boolean;
    /** Minutes east of UTC; undefined for no zone, 0 with utc for Z. */
    offset?: number;
    utc: boolean;
}

/** The tokens of a form: a run of one letter, a quoted literal, or one other character. */
function tokens(form: string): string[] {
    const out: string[] = [];
    for (let i = 0; i < form.length; ) {
        const c = form[i]!;
        let j = i + 1;
        if (c === "'") j = form.indexOf("'", i + 1) + 1;
        else if (/[A-Za-z]/.test(c)) while (form[j] === c) j++;
        out.push(form.slice(i, j));
        i = j;
    }
    return out;
}

const TOKENS = FORMS.map(tokens);

class Reader {
    i = 0;
    readonly text: string;
    constructor(text: string) {
        this.text = text;
    }
    skipWhite(): void {
        while (this.i < this.text.length && WHITE.test(this.text[this.i]!)) this.i++;
    }
    digits(min: number, max: number): number | null {
        let j = this.i;
        while (j < this.text.length && j - this.i < max && this.text[j]! >= '0' && this.text[j]! <= '9') j++;
        if (j - this.i < min) return null;
        const value = Number(this.text.slice(this.i, j));
        this.i = j;
        return value;
    }
    literal(text: string): boolean {
        if (!this.text.startsWith(text, this.i)) return false;
        this.i += text.length;
        return true;
    }
    /** The longest of the words that the text continues with, in any case; its index. */
    word(words: readonly string[]): number | null {
        let best: number | null = null;
        words.forEach((w, k) => {
            if (this.text.slice(this.i, this.i + w.length).toLowerCase() === w.toLowerCase() && (best === null || w.length > words[best]!.length)) best = k;
        });
        if (best !== null) this.i += words[best]!.length;
        return best;
    }
}

function token(r: Reader, t: string, p: Parts): boolean {
    const c = t[0]!;
    const n = t.length;
    const set = (key: 'year' | 'month' | 'day', value: number | null): boolean => value !== null && (p[key] = value) !== undefined;
    switch (c) {
        case 'y':
            if (n <= 2) {
                const yy = r.digits(2, 2);
                return set('year', yy === null ? null : yy + (yy <= 49 ? 2000 : 1900));
            }
            return set('year', r.digits(n, n));
        case 'M':
            if (n >= 3) {
                const k = r.word(n === 3 ? MONTHS.map((m) => m.slice(0, 3)) : MONTHS);
                return set('month', k === null ? null : k + 1);
            }
            return set('month', r.digits(n === 1 ? 1 : 2, 2));
        case 'd':
            return set('day', r.digits(n === 1 ? 1 : 2, 2));
        case 'H':
        case 'h':
        case 'm':
        case 's': {
            const value = r.digits(n === 1 ? 1 : 2, 2);
            if (value === null) return false;
            if (c === 'm') p.minute = value;
            else if (c === 's') p.second = value;
            else p.hour = value;
            if (c === 'h') p.hour12 = true;
            return true;
        }
        case 't': {
            const k = r.word(['AM', 'PM']);
            if (k === null) return false;
            p.pm = k === 1;
            return true;
        }
        case 'F': {
            const start = r.i;
            const value = r.digits(0, n);
            p.fraction = value === null || r.i === start ? 0 : value * 10 ** (7 - (r.i - start));
            return true;
        }
        case 'K':
            return zone(r, p);
        case "'":
            return r.literal(t.slice(1, -1));
        case ' ':
            return true;
        default:
            return r.literal(t);
    }
}

function zone(r: Reader, p: Parts): boolean {
    if (r.literal('Z')) {
        p.utc = true;
        p.offset = 0;
        return true;
    }
    const sign = r.text[r.i];
    if (sign !== '+' && sign !== '-') return true;
    r.i++;
    const hours = r.digits(1, 2);
    if (hours === null) return false;
    r.literal(':');
    const minutes = r.digits(2, 2);
    if (minutes === null || minutes >= 60 || hours * 60 + minutes > 14 * 60) return false;
    p.offset = (sign === '-' ? -1 : 1) * (hours * 60 + minutes);
    return true;
}

const DAY_MS = 86_400_000;

/** Milliseconds since 1970 of a UTC date and time, for years 1 to 9999. */
function utcMs(year: number, month: number, day: number, ms: number): number {
    const d = new Date(0);
    d.setUTCFullYear(year, month - 1, day);
    return d.getTime() + ms;
}

const dateText = (year: number, month: number, day: number): string =>
    `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;

function build(p: Parts): string | null {
    const { year, month, day } = p;
    if (year === undefined || month === undefined || day === undefined) return null;
    if (year < 1 || year > 9999 || month < 1 || month > 12 || day < 1) return null;
    if (new Date(utcMs(year, month, day, 0)).getUTCDate() !== day) return null;
    let hour = p.hour;
    if (p.hour12) {
        if (hour > 12) return null;
        if (p.pm === true && hour !== 12) hour += 12;
        if (p.pm === false && hour === 12) hour = 0;
    }
    if (p.minute > 59 || p.second > 59) return null;
    if (hour > 23 && !(hour === 24 && p.minute === 0 && p.second === 0 && p.fraction === 0)) return null;
    // Whole milliseconds: the ticks below one cannot move the date
    const ms = hour * 3_600_000 + p.minute * 60_000 + p.second * 1000 + Math.floor(p.fraction / 10_000);
    const local = utcMs(year, month, day, ms);
    // The last moment .NET can hold: 9999-12-31 23:59:59.9999999
    const max = utcMs(9999, 12, 31, DAY_MS);
    if (local >= max) return null;
    if (p.offset === undefined || p.utc) {
        const d = new Date(local);
        return dateText(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
    }
    // AdjustTimeZoneToLocal: the moment in UTC plus the server's offset at that moment. On the first day of year 1 .NET
    // takes the text as a time of day: the offset of that day, and a time before midnight wraps around to the same day.
    const min = utcMs(1, 1, 1, 0);
    const utc = local - p.offset * 60_000;
    let wall: number;
    if (local - min < DAY_MS) {
        wall = local - min - p.offset * 60_000 + localOffset(local - localOffset(local));
        wall = min + (wall < 0 ? wall + DAY_MS : wall);
    } else wall = utc + localOffset(utc < max ? utc : local - localOffset(local));
    if (wall < min || wall >= max) return null;
    const d = new Date(wall);
    return dateText(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
}

/** The server's offset from UTC at a moment, in milliseconds (with the seconds of a local mean time). */
function localOffset(instant: number): number {
    const d = new Date(instant);
    const ms = ((d.getHours() * 60 + d.getMinutes()) * 60 + d.getSeconds()) * 1000 + d.getMilliseconds();
    return utcMs(d.getFullYear(), d.getMonth() + 1, d.getDate(), ms) - instant;
}

/** The tokens of a form in order, white space skipped before each (DateTimeParse.DoStrictParse with AllowInnerWhite). */
function readForm(r: Reader, form: readonly string[], p: Parts): boolean {
    for (let k = 0; k < form.length; k++) {
        r.skipWhite();
        const t = form[k]!;
        // ParseByFormat: a point that is not there is allowed only before F, and then the F run is skipped with it
        if (t === '.') {
            if (r.literal('.')) continue;
            if (form[k + 1]?.[0] !== 'F') return false;
            k++;
        } else if (!token(r, t, p)) return false;
    }
    return true;
}

/** Whether yyyy-MM-dd is a day of the calendar, from year 1 on. */
export function isDay(text: string): boolean {
    const date = new Date(`${text}T00:00:00Z`);
    return /^\d{4}-\d\d-\d\d$/.test(text) && !text.startsWith('0000') && !Number.isNaN(date.getTime()) && date.toISOString().startsWith(text);
}

/** The date as yyyy-MM-dd, or null. */
export function parseDateInput(text: string | null | undefined): string | null {
    if (text === null || text === undefined) return null;
    for (const form of TOKENS) {
        const r = new Reader(text);
        const p: Parts = { hour: 0, minute: 0, second: 0, fraction: 0, hour12: false, utc: false };
        if (!readForm(r, form, p)) continue;
        r.skipWhite();
        if (r.i !== text.length) continue;
        const date = build(p);
        if (date !== null) return date;
    }
    return null;
}
