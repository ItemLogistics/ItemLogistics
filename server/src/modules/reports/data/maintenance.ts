// Reports > Maintenance Due (#65 step 9) as ReportService built it: every item with a schedule or out for maintenance;
// overdue ones first, then those that are out, then by the next day.
import { all, type Db } from '../../../db/sqlite.ts';
import { ascending, descending, sortBy } from '../../../lib/collate.ts';
import { addDays } from '../../../lib/zone.ts';
import { idColumn } from '../../../stock/checkouts.ts';
import { MAINTENANCE_DAYS } from '../../../stock/due.ts';
import { dayColumn, int32 } from '../../../stock/items.ts';
import { nextDueDateOrFail } from '../../../stock/maintenance-due.ts';
import { itemNames } from './lookups.ts';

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

export async function maintenanceReport(db: Db, today: string): Promise<MaintenanceReport> {
    const schedules = new Map(all(db, 'SELECT "s"."InventoryItemId", "s"."LastMaintainedDate", "s"."IntervalValue", "s"."IntervalUnit" FROM "MaintenanceSchedules" AS "s" ORDER BY "s"."Id"')
        .map((r) => {
            const last = dayColumn(r['LastMaintainedDate']);
            const next = nextDueDateOrFail(last, int32(r['IntervalValue'], 'IntervalValue'), int32(r['IntervalUnit'], 'IntervalUnit'));
            return [int32(r['InventoryItemId'], 'InventoryItemId'), { last, next }];
        }));
    // The first open visit of an item counts
    const visits = new Map<number, number | null>();
    for (const r of all(db, 'SELECT "v"."InventoryItemId", "v"."VendorId" FROM "MaintenanceVisits" AS "v" WHERE "v"."ReturnedAt" IS NULL ORDER BY "v"."Id"')) {
        const id = int32(r['InventoryItemId'], 'InventoryItemId');
        if (!visits.has(id)) visits.set(id, idColumn(r['VendorId'], 'VendorId'));
    }
    const vendors = new Map(all(db, 'SELECT "v"."Id", "v"."Name" FROM "Vendors" AS "v" -- any order').map((r) => [int32(r['Id'], 'Id'), String(r['Name'])]));
    const items = await itemNames(db);
    const soon = addDays(today, MAINTENANCE_DAYS);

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
