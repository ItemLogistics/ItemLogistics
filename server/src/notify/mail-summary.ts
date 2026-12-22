// The mail summary (#13): when it is due, and what it reports.
//
// A slot is the last 07:00 (weekly: the last Monday 07:00) at or before now in the zone of the settings
// (general.timezone; without one, or with one Intl does not know, the zone of the process). It is named by its date, so
// a clock change never moves or doubles it. NodeState mail.summary-day holds the mode and the date of the last slot
// handled ("daily 2026-12-22"), or "off": a slot is due when its date is later than that one, so a server that was down
// at 07:00 sends it later, and one that was down for a week sends one.
import { all, type Db } from '../db/sqlite.ts';
import { allItems, Availability, byNameThenId, codePointOrder, isLowStock, kitMembers } from '../stock/items.ts';
import type { SummaryMode } from './mail-options.ts';

/** The hour of a slot, and how far ahead maintenance and expiry are reported (as the reports do). */
export const SLOT_HOUR = 7;
export const MAINTENANCE_DAYS = 14;
export const EXPIRY_DAYS = 30;

const DAY_MS = 86_400_000;

const isDate = (text: string): boolean => /^\d{4}-\d\d-\d\d$/.test(text) && !Number.isNaN(Date.parse(`${text}T00:00:00Z`));

/** A date as yyyy-MM-dd, some days later; null outside the years 1 to 9999. */
export function addDays(date: string, days: number): string | null {
    const at = new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS);
    return Number.isNaN(at.getTime()) || at.getUTCFullYear() < 1 || at.getUTCFullYear() > 9999 ? null : at.toISOString().slice(0, 10);
}

/** DateOnly.AddMonths: the last day of a shorter month; null outside the years 1 to 9999. */
export function addMonths(date: string, months: number): string | null {
    const [year, month, day] = date.split('-').map(Number) as [number, number, number];
    const index = year * 12 + month - 1 + months;
    const y = Math.floor(index / 12), m = index - y * 12;
    if (y < 1 || y > 9999) return null;
    const end = new Date(0);
    end.setUTCFullYear(y, m + 1, 0);
    const two = (n: number): string => String(n).padStart(2, '0');
    return `${String(y).padStart(4, '0')}-${two(m + 1)}-${two(Math.min(day, end.getUTCDate()))}`;
}

/** The date and the hour now in the zone. */
export function localTime(now: number, zone: string | null): { date: string; hour: number } {
    const options = { calendar: 'gregory', numberingSystem: 'latn', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit' } as const;
    const format = (() => {
        try {
            return new Intl.DateTimeFormat('en-US', zone === null || zone === '' ? options : { ...options, timeZone: zone });
        } catch {
            return new Intl.DateTimeFormat('en-US', options);
        }
    })();
    const parts = Object.fromEntries(format.formatToParts(now).map((p) => [p.type, p.value]));
    return { date: `${parts['year']!.padStart(4, '0')}-${parts['month']}-${parts['day']}`, hour: Number(parts['hour']) };
}

/** The mark of the slot at or before now: "daily 2026-12-22", "weekly 2026-12-21", "off". */
export function currentSlot(mode: SummaryMode, now: number, zone: string | null): string {
    if (mode === 'off') return 'off';
    const { date, hour } = localTime(now, zone);
    const day = hour >= SLOT_HOUR ? date : addDays(date, -1)!;
    const sinceMonday = (new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7;
    return `${mode} ${mode === 'daily' ? day : addDays(day, -sinceMonday)!}`;
}

/** What to do about the summary: nothing, write the mark anew (none yet, or the mode changed), or a slot is due. */
export function summaryStep(mark: string | undefined, mode: SummaryMode, slot: string): 'nothing' | 'start' | 'due' {
    if (mark === undefined || !/^(?:off|(?:daily|weekly) \d{4}-\d\d-\d\d)$/.test(mark) || mark.split(' ')[0] !== mode) return 'start';
    return slot > mark ? 'due' : 'nothing';
}

export interface DatedItem {
    readonly id: number;
    readonly name: string;
    /** yyyy-MM-dd */
    readonly date: string;
}

export interface SummaryData {
    readonly low: readonly { readonly name: string; readonly available: number; readonly minimum: number }[];
    readonly maintenance: readonly DatedItem[];
    readonly expired: readonly DatedItem[];
    readonly expiring: readonly DatedItem[];
}

/** MaintenanceSchedule.NextDueDate: the last maintenance and the interval in days (0), months (1) or years (2). */
export function nextDue(last: string, value: number, unit: number): string | null {
    if (!isDate(last) || value <= 0) return null;
    return unit === 0 ? addDays(last, value) : unit === 1 ? addMonths(last, value) : unit === 2 ? addMonths(last, value * 12) : null;
}

const byDate = (a: DatedItem, b: DatedItem): number => codePointOrder(a.date, b.date) || byNameThenId(a, b);

/** What the summary reports on this date, in the caller's read transaction: the items are read in pages. */
export async function summaryData(db: Db, today: string, maintenanceOn: boolean): Promise<SummaryData> {
    const items = await allItems(db);
    const available = new Availability(items, kitMembers(db));
    const low = [...items.values()].sort(byNameThenId).map((item) => ({ item, count: available.of(item) }))
        .filter(({ item, count }) => isLowStock(item, count)).map(({ item, count }) => ({ name: item.name, available: count, minimum: item.minimum }));
    const soon = addDays(today, MAINTENANCE_DAYS)!;
    const maintenance = !maintenanceOn ? [] : all(db, `SELECT i.Id, i.Name, substr(s.LastMaintainedDate, 1, 10) AS Last, s.IntervalValue, s.IntervalUnit
        FROM MaintenanceSchedules s JOIN InventoryItems i ON i.Id = s.InventoryItemId WHERE s.LastMaintainedDate IS NOT NULL`)
        .flatMap((r) => {
            const date = nextDue(String(r['Last']), Number(r['IntervalValue']), Number(r['IntervalUnit']));
            return date !== null && date <= soon ? [{ id: Number(r['Id']), name: String(r['Name']), date }] : [];
        }).sort(byDate);
    const expiry = all(db, `SELECT Id, Name, substr(ExpiryDate, 1, 10) AS Expiry FROM InventoryItems
        WHERE ItemType = 0 AND Quantity > 0 AND ExpiryDate IS NOT NULL AND substr(ExpiryDate, 1, 10) <= ?`, addDays(today, EXPIRY_DAYS)!)
        .map((r) => ({ id: Number(r['Id']), name: String(r['Name']), date: String(r['Expiry']) }))
        .filter((i) => isDate(i.date)).sort(byDate);
    return { low, maintenance, expired: expiry.filter((i) => i.date < today), expiring: expiry.filter((i) => i.date >= today) };
}
