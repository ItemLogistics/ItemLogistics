// The maintenance of an item (#65 step 10e), with the rules of the .NET app's MaintenanceService: its schedule, and the
// pieces that are out for it (MaintenanceVisits, counted in OutForMaintenanceCount). "Today" is the day in the site's
// time zone.
import { get, int, run, type Db } from '../../db/db.ts';
import { apiDate } from '../../lib/answers.ts';
import { isBlank, trimNet } from '../../lib/dotnet-case.ts';
import type { Json } from '../../lib/dotnet-json.ts';
import { today, zoneOfDb } from '../../lib/zone.ts';
import { Refused, type StockChange } from '../../stock/change.ts';
import { dateOnly, intOrNull, textOrNull } from '../../stock/dto.ts';
import { availableOf } from '../../stock/item-row.ts';
import { int32, REUSABLE } from '../../stock/items.ts';
import { DAYS, MONTHS, nextDueDate, YEARS } from '../../stock/maintenance-due.ts';
import { atLeastOne, itemOr } from '../../stock/records.ts';
import { freeSealed } from '../../stock/seal-read.ts';
import { sealedText } from '../../stock/seal-rules.ts';

interface Visit {
    readonly id: number;
    readonly quantity: number;
    readonly vendorId: number | null;
    readonly outAt: string;
    readonly notes: string | null;
}

/** The visit an item is out for, the last to go out; null while it is in. */
function openVisit(db: Db, itemId: number): Visit | null {
    const r = get(db, `SELECT "Id", "Quantity", "VendorId", "OutForMaintenanceAt", "Notes" FROM "MaintenanceVisits"
        WHERE "InventoryItemId" = ? AND "ReturnedAt" IS NULL ORDER BY "OutForMaintenanceAt" DESC, "Id" LIMIT 1`, int(itemId));
    return r === undefined ? null : {
        id: int32(r['Id'], 'Id'), quantity: int32(r['Quantity'], 'Quantity'), vendorId: intOrNull(r['VendorId'], 'VendorId'),
        outAt: String(r['OutForMaintenanceAt']), notes: textOrNull(r['Notes']),
    };
}

const vendorName = (db: Db, id: number | null): string | null =>
    (id === null ? null : textOrNull(get(db, 'SELECT "Name" FROM "Vendors" WHERE "Id" = ?', int(id))?.['Name'] ?? null));

function schedule(db: Db, itemId: number, now: number): Json {
    const r = get(db, 'SELECT "LastMaintainedDate", "IntervalValue", "IntervalUnit", "Notes" FROM "MaintenanceSchedules" WHERE "InventoryItemId" = ? LIMIT 1', int(itemId));
    if (r === undefined) return null;
    const last = dateOnly(r['LastMaintainedDate']), intervalValue = int32(r['IntervalValue'], 'IntervalValue'), intervalUnit = int32(r['IntervalUnit'], 'IntervalUnit');
    const due = nextDueDate(last, intervalValue, intervalUnit);
    return {
        inventoryItemId: itemId, lastMaintainedDate: last, intervalValue, intervalUnit, notes: textOrNull(r['Notes']), nextDueDate: due,
        isOverdue: due !== null && due < today(zoneOfDb(db), now),
    };
}

/** The schedule of an item and the visit it is out for. Call it inside one read transaction. */
export function maintenanceStatus(db: Db, itemId: number, now: number): Json {
    const visit = openVisit(db, itemId);
    return {
        inventoryItemId: itemId, schedule: schedule(db, itemId, now),
        openVisit: visit === null ? null : {
            id: visit.id, inventoryItemId: itemId, quantity: visit.quantity, vendorId: visit.vendorId, vendorName: vendorName(db, visit.vendorId),
            outForMaintenanceAt: apiDate(visit.outAt), returnedAt: null, notes: visit.notes, isOut: true,
        },
    };
}

export interface Schedule {
    readonly itemId: number;
    /** yyyy-MM-dd */
    readonly last: string | null;
    readonly intervalValue: number;
    readonly intervalUnit: number;
    readonly notes: string | null;
}

/** Writes the schedule of an item. An interval below 0 is none; a unit that is none is saved as months. */
export function saveSchedule(change: StockChange, input: Schedule): void {
    const item = itemOr(change, input.itemId);
    const unit = [DAYS, MONTHS, YEARS].includes(input.intervalUnit) ? input.intervalUnit : MONTHS;
    const notes = input.notes === null ? null : trimNet(input.notes), value = int(Math.max(0, input.intervalValue));
    const changed = run(change.db, `UPDATE "MaintenanceSchedules" SET "LastMaintainedDate" = ?, "IntervalValue" = ?, "IntervalUnit" = ?, "Notes" = ?,
        "UpdatedAt" = ? WHERE "InventoryItemId" = ?`, input.last, value, int(unit), notes, change.at, int(item.id));
    if (changed === 0) addSchedule(change, item.id, input.last, value, unit, notes);
    change.log('MaintenanceSchedule', item.id, `Updated maintenance schedule for '${item.name}'`);
}

function addSchedule(change: StockChange, itemId: number, last: string | null, value: bigint, unit: number, notes: string | null): void {
    run(change.db, `INSERT INTO "MaintenanceSchedules" ("InventoryItemId", "LastMaintainedDate", "IntervalValue", "IntervalUnit", "Notes", "UpdatedAt")
        VALUES (?, ?, ?, ?, ?, ?)`, int(itemId), last, value, int(unit), notes, change.at);
}

export interface SendOut {
    readonly itemId: number;
    readonly quantity: number;
    readonly vendorId: number | null;
    readonly notes: string | null;
}

function setOut(change: StockChange, itemId: number, count: number): void {
    run(change.db, 'UPDATE "InventoryItems" SET "OutForMaintenanceCount" = ?, "UpdatedAt" = ? WHERE "Id" = ?',
        int(int32(Math.max(0, count), 'OutForMaintenanceCount')), change.at, int(itemId));
}

/** Pieces of a reusable item go out for maintenance; one visit at a time. */
export function sendOut(change: StockChange, input: SendOut): void {
    const { t, db } = change, { quantity } = input;
    atLeastOne(change, quantity);
    const item = itemOr(change, input.itemId);
    if (item.type !== REUSABLE) throw new Refused(t('Only reusable items can be sent out for maintenance.'));
    if (openVisit(db, item.id) !== null) throw new Refused(t('This item is already out for maintenance.'));
    const available = availableOf(item);
    if (available < quantity) throw new Refused(t('Only {0} available. Cannot send out {1} for maintenance.', available, quantity));
    // By count nobody could say that a sealed one went (#460)
    const sealed = freeSealed(db, item);
    if (available - sealed < quantity) throw new Refused(sealedText(change, sealed));
    // A vendor that was deleted in the meantime is none, as in the visits it had
    const vendor = vendorName(db, input.vendorId);
    run(db, `INSERT INTO "MaintenanceVisits" ("InventoryItemId", "Quantity", "VendorId", "OutForMaintenanceAt", "ReturnedAt", "Notes")
        VALUES (?, ?, ?, ?, NULL, ?)`, int(item.id), int(quantity), vendor === null ? null : int(input.vendorId!), change.at,
    input.notes === null ? null : trimNet(input.notes));
    setOut(change, item.id, item.maintenance + quantity);
    change.log('MaintenanceOut', item.id, `Sent ${quantity}x '${item.name}' out for maintenance${vendor === null ? '' : ` to '${vendor}'`}`);
    change.event('maintenance.out', { item: { id: item.id, name: item.name }, actor: change.actor.username, quantity, vendor });
}

/** The pieces come back: maintained today, so the next date moves on. */
export function takeBack(change: StockChange, itemId: number, notes: string | null): void {
    const { db } = change;
    const item = itemOr(change, itemId);
    const visit = openVisit(db, item.id);
    if (visit === null) throw new Refused(change.t('This item is not currently out for maintenance.'));
    run(db, 'UPDATE "MaintenanceVisits" SET "ReturnedAt" = ?, "Notes" = ? WHERE "Id" = ?', change.at, isBlank(notes) ? visit.notes : trimNet(notes!), int(visit.id));
    if (item.type === REUSABLE) setOut(change, item.id, item.maintenance - visit.quantity);
    const day = today(zoneOfDb(db), change.now.getTime());
    const changed = run(db, 'UPDATE "MaintenanceSchedules" SET "LastMaintainedDate" = ?, "UpdatedAt" = ? WHERE "InventoryItemId" = ?', day, change.at, int(item.id));
    if (changed === 0) addSchedule(change, item.id, day, int(0), MONTHS, null);
    change.log('MaintenanceReturn', item.id, `Returned ${visit.quantity}x '${item.name}' from maintenance`);
    change.event('maintenance.returned', { item: { id: item.id, name: item.name }, actor: change.actor.username, quantity: visit.quantity });
}
