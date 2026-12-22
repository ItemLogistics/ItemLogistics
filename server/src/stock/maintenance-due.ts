// When an item's next maintenance is due (#65 step 10), for the item window, the reports and the summary mail: the last
// date plus the interval. The units are the numbers stored: 0 days, 1 months, 2 years. No date comes out without a last
// date, with an interval of 0 or less, with any other unit, and past the year 9999, the last a date can hold (there .NET
// failed, so the item's window could not open).

/** The unit of an interval, as stored. */
export const DAYS = 0, MONTHS = 1, YEARS = 2;
const DAY_MS = 86_400_000;
const LAST_YEAR = 9999;

const daysInMonth = (year: number, month: number): number => {
    const d = new Date(0);
    d.setUTCFullYear(year, month + 1, 0);
    return d.getUTCDate();
};

const text = (year: number, month: number, day: number): string | null =>
    (year > LAST_YEAR ? null : `${String(year).padStart(4, '0')}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`);

/**
 * last and the result as yyyy-MM-dd. Months and years keep the day, but end at the last day of a shorter month:
 * 31 January and one month is 28 or 29 February, 29 February and one year is 28 February.
 */
export function nextDueDate(last: string | null, interval: number, unit: number): string | null {
    const m = last?.match(/^(\d{4})-(\d\d)-(\d\d)$/);
    if (!m || Number.isNaN(Date.parse(`${last}T00:00:00Z`)) || interval <= 0) return null;
    const [year, month, day] = [Number(m[1]), Number(m[2]) - 1, Number(m[3])];
    if (unit === DAYS) {
        const d = new Date(0);
        d.setUTCFullYear(year, month, day);
        const due = new Date(d.getTime() + interval * DAY_MS);
        return Number.isNaN(due.getTime()) ? null : text(due.getUTCFullYear(), due.getUTCMonth(), due.getUTCDate());
    }
    if (unit !== MONTHS && unit !== YEARS) return null;
    const months = year * 12 + month + (unit === MONTHS ? interval : interval * 12);
    const [y, mo] = [Math.floor(months / 12), months % 12];
    return y > LAST_YEAR ? null : text(y, mo, Math.min(day, daysInMonth(y, mo)));
}

/** The same for the maintenance report, which fails where the day is past the year 9999, as it did in .NET. */
export function nextDueDateOrFail(last: string | null, interval: number, unit: number): string | null {
    const due = nextDueDate(last, interval, unit);
    if (due === null && last !== null && interval > 0 && [DAYS, MONTHS, YEARS].includes(unit))
        throw new RangeError('the next maintenance is past the last day a date can hold');
    return due;
}
