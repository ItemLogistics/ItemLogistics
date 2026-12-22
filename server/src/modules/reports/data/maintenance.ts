// Reports > Maintenance Due (#65 step 9) as ReportService built it: every item with a schedule or out for maintenance;
// overdue ones first, then those that are out, then by the next day.
import { all, type Db } from '../../../db/sqlite.ts';
import { ascending, descending, sortBy } from '../../../lib/collate.ts';
import { addDays } from '../../../lib/zone.ts';
import { idColumn } from '../../../stock/checkouts.ts';
import { dayColumn, int32 } from '../../../stock/items.ts';
import { itemNames } from './lookups.ts';

/** Due soon: within so many days from today. */
const SOON_DAYS = 14;
const NO_DAY = '9999-12-31';

export interface MaintenanceRow {
    readonly itemId: number;
    readonly name: string;
    readonly sku: string | null;
    readonly location: string | null;
    /** Days yyyy-MM-dd */
    readonly lastMaintained: string | null;
    readonly nextDue: string | null;
    readonly overdue: boolean;
    readonly dueSoon: boolean;
    readonly out: boolean;
    readonly vendor: string | null;
}

export interface MaintenanceReport {
    readonly rows: readonly MaintenanceRow[];
    readonly overdueCount: number;
    readonly dueSoonCount: number;
    readonly outCount: number;
}

/** DateOnly.AddMonths: a day the month does not have becomes its last one. */
function addMonths(day: string, months: number): string {
    const [y, m, d] = day.split('-').map(Number) as [number, number, number];
    const first = new Date(0);
    first.setUTCFullYear(y, m - 1 + months, 1);
    const [year, month] = [first.getUTCFullYear(), first.getUTCMonth()];
    first.setUTCFullYear(year, month + 1, 0);
    first.setUTCDate(Math.min(d, first.getUTCDate()));
    return first.toISOString().slice(0, 10);
}

/** The unit of an interval, as stored. */
const DAYS = 0, MONTHS = 1, YEARS = 2;

/** The day the next maintenance is due; null without a last one or an interval. Past the year 9999 it fails, as in .NET. */
export function nextDueDate(last: string | null, value: number, unit: number): string | null {
    if (last === null || value <= 0 || (unit !== DAYS && unit !== MONTHS && unit !== YEARS)) return null;
    const next = unit === DAYS ? addDays(last, value) : addMonths(last, unit === MONTHS ? value : value * 12);
    if (!/^\d{4}-/.test(next)) throw new RangeError('the next maintenance is past the last day a date can hold');
    return next;
}

export async function maintenanceReport(db: Db, today: string): Promise<MaintenanceReport> {
    const schedules = new Map(all(db, 'SELECT "s"."InventoryItemId", "s"."LastMaintainedDate", "s"."IntervalValue", "s"."IntervalUnit" FROM "MaintenanceSchedules" AS "s" ORDER BY "s"."Id"')
        .map((r) => {
            const last = dayColumn(r['LastMaintainedDate']);
            const next = nextDueDate(last, int32(r['IntervalValue'], 'IntervalValue'), int32(r['IntervalUnit'], 'IntervalUnit'));
            return [int32(r['InventoryItemId'], 'InventoryItemId'), { last, next }];
        }));
    // The first open visit of an item counts
    const visits = new Map<number, number | null>();
    for (const r of all(db, 'SELECT "v"."InventoryItemId", "v"."VendorId" FROM "MaintenanceVisits" AS "v" WHERE "v"."ReturnedAt" IS NULL ORDER BY "v"."Id"')) {
        const id = int32(r['InventoryItemId'], 'InventoryItemId');
        if (!visits.has(id)) visits.set(id, idColumn(r['VendorId'], 'VendorId'));
    }
    const vendors = new Map(all(db, 'SELECT "v"."Id", "v"."Name" FROM "Vendors" AS "v"').map((r) => [int32(r['Id'], 'Id'), String(r['Name'])]));
    const items = await itemNames(db);
    const soon = addDays(today, SOON_DAYS);

    const rows = [...new Set([...schedules.keys(), ...visits.keys()])].flatMap((id): MaintenanceRow[] => {
        const item = items.get(id);
        if (item === undefined) return [];
        const { last, next } = schedules.get(id) ?? { last: null, next: null };
        const vendor = visits.get(id) ?? null;
        const overdue = next !== null && next < today;
        return [{
            itemId: id, name: item.name, sku: item.sku, location: item.location, lastMaintained: last, nextDue: next, overdue,
            dueSoon: next !== null && !overdue && next <= soon, out: visits.has(id), vendor: vendor === null ? null : vendors.get(vendor) ?? null,
        }];
    });
    return {
        rows: sortBy(rows, (a, b) => descending(Number(a.overdue), Number(b.overdue)), (a, b) => descending(Number(a.out), Number(b.out)),
            (a, b) => ascending(a.nextDue ?? NO_DAY, b.nextDue ?? NO_DAY)),
        overdueCount: rows.filter((r) => r.overdue).length, dueSoonCount: rows.filter((r) => r.dueSoon).length, outCount: rows.filter((r) => r.out).length,
    };
}
