// When an item's next maintenance is due (#65 step 10b), as MaintenanceSchedule.NextDueDate: the last date plus the
// interval. The units are those of MaintenanceIntervalUnit: 0 days, 1 months, 2 years. No date comes out without a last
// date, with an interval of 0 or less, with any other unit, and past the year 9999, the last a date can hold (there .NET
// failed, so the item's window could not open).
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
    if (!m || interval <= 0) return null;
    const [year, month, day] = [Number(m[1]), Number(m[2]) - 1, Number(m[3])];
    if (unit === 0) {
        const d = new Date(0);
        d.setUTCFullYear(year, month, day);
        const due = new Date(d.getTime() + interval * DAY_MS);
        return Number.isNaN(due.getTime()) ? null : text(due.getUTCFullYear(), due.getUTCMonth(), due.getUTCDate());
    }
    if (unit !== 1 && unit !== 2) return null;
    const months = year * 12 + month + (unit === 1 ? interval : interval * 12);
    const [y, mo] = [Math.floor(months / 12), months % 12];
    return y > LAST_YEAR ? null : text(y, mo, Math.min(day, daysInMonth(y, mo)));
}
