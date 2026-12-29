// The mail summary (#13): when it is due, and what it reports.
//
// A slot is the last 07:00 (weekly: the last Monday 07:00) at or before now in the zone of the settings
// (general.timezone; without one, or with one Intl does not know, the zone of the process). It is named by its date, so
// a clock change never moves or doubles it. NodeState mail.summary-day holds the mode and the date of the last slot
// handled ("daily 2026-12-22"), or "off": a slot is due when its date is later than that one, so a server that was down
// at 07:00 sends it later, and one that was down for a week sends one.
import type { Db } from '../db/db.ts';
import { expiryDue, maintenanceDue, type DatedItem } from '../stock/due.ts';
import { allItems, Availability, byNameThenId, isLowStock, kitMembers } from '../stock/items.ts';
import { softwareDue, type SoftwareDue } from '../stock/software-due.ts';
import type { SummaryMode } from './mail-options.ts';

/** The hour of a slot. */
export const SLOT_HOUR = 7;

const DAY_MS = 86_400_000;

/** A date as yyyy-MM-dd, some days later; null outside the years 1 to 9999. */
export function addDays(date: string, days: number): string | null {
    const at = new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS);
    return Number.isNaN(at.getTime()) || at.getUTCFullYear() < 1 || at.getUTCFullYear() > 9999 ? null : at.toISOString().slice(0, 10);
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

export type { DatedItem };

export interface SummaryData {
    readonly low: readonly { readonly name: string; readonly available: number; readonly minimum: number }[];
    readonly maintenance: readonly DatedItem[];
    readonly expired: readonly DatedItem[];
    readonly expiring: readonly DatedItem[];
    readonly software: readonly SoftwareDue[];
}

/** What the summary reports on this date (the rules are in stock/due.ts and stock/software-due.ts), in the caller's read transaction: the items are read in pages. */
export async function summaryData(db: Db, today: string, maintenanceOn: boolean, softwareOn: boolean): Promise<SummaryData> {
    const items = await allItems(db);
    const available = new Availability(items, kitMembers(db));
    const low = [...items.values()].sort(byNameThenId).map((item) => ({ item, count: available.of(item) }))
        .filter(({ item, count }) => isLowStock(item, count)).map(({ item, count }) => ({ name: item.name, available: count, minimum: item.minimum }));
    const maintenance = maintenanceOn ? maintenanceDue(db, today) : [];
    const expiry = expiryDue(db, today);
    return { low, maintenance, expired: expiry.filter((i) => i.date < today), expiring: expiry.filter((i) => i.date >= today), software: softwareDue(db, today, softwareOn) };
}
