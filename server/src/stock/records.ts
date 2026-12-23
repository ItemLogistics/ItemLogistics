// Bookings of the pieces people take and bring back (#65 step 10), with the rules of the .NET app's CheckoutService: the
// order of the checks (the first refusal is the answer), the log details and the messages. Every function runs in a
// stock change (change.ts) and answers with the record as it is stored now, and its item.
//
// The counters of an item follow its records: CheckedOutCount is the sum of the open ones, LostCount that of the lost
// ones, and a piece written off leaves the quantity. A record's IsLost, CheckedInAt and WrittenOffAt say which it is.
// A record in check (check-places.ts) is booked like any other; only its return is a release without a message.
import { get, int, run } from '../db/sqlite.ts';
import type { Json } from '../lib/dotnet-json.ts';
import { findBorrower, jobNumber, jobSuffix } from './borrower.ts';
import { Refused, type StockChange } from './change.ts';
import { CHECK_LOG, isMarked, marksOf } from './check-places.ts';
import { RECORD_COLUMNS, recordRow, type RecordRow } from './dto.ts';
import { availableOf, itemById, type StockItem } from './item-row.ts';
import { int32, REUSABLE } from './items.ts';
import { hasPiece, pieceCounts } from './units.ts';

/** A record as a booking left it, and its item with the counters from before. */
export interface Booked {
    readonly record: RecordRow;
    readonly item: StockItem;
}

export interface CheckOut {
    readonly itemId: number;
    readonly checkedOutBy: string | null;
    readonly quantity: number;
    readonly notes: string | null;
    readonly clientId?: number | null;
    readonly jobNumber?: string | null;
}

/** The item part of a webhook payload; quantity as it is after the change. */
export const itemPayload = (item: Pick<StockItem, 'id' | 'name' | 'sku' | 'quantity'>, quantity = item.quantity): Json =>
    ({ id: item.id, name: item.name, sku: item.sku, quantity });

/** The item, or the refusal every booking gives without it. */
export function itemOr(change: StockChange, id: number): StockItem {
    const item = itemById(change.db, id);
    if (item === null) throw new Refused(change.t('Item not found.'));
    return item;
}

export function atLeastOne(change: StockChange, quantity: number): void {
    if (quantity < 1) throw new Refused(change.t('Quantity must be at least 1.'));
}

/** The record, refused when it was written off, which closes it for good. */
function openRecord(change: StockChange, id: number): RecordRow {
    const row = get(change.db, `SELECT ${RECORD_COLUMNS} FROM "CheckoutRecords" AS "r" WHERE "r"."Id" = ?`, int(id));
    if (row === undefined) throw new Refused(change.t('Checkout record not found.'));
    const record = recordRow(row);
    if (record.writtenOffAt !== null)
        throw new Refused(change.t('This was written off. If it turned up again, raise the quantity of the item.'));
    return record;
}

function reusableOf(change: StockChange, record: RecordRow): StockItem {
    const item = itemOr(change, record.itemId);
    if (item.type !== REUSABLE) throw new Refused(change.t('Expected a reusable item for this checkout record.'));
    return item;
}

/** The pieces of an item that are out, never below 0; a number that would leave the range of an int is an error. */
export function setCheckedOut(change: StockChange, item: StockItem, checkedOut: number): void {
    run(change.db, 'UPDATE "InventoryItems" SET "CheckedOutCount" = ?, "UpdatedAt" = ? WHERE "Id" = ?',
        int(int32(Math.max(0, checkedOut), 'CheckedOutCount')), change.at, int(item.id));
}

/** The pieces that are out and those that are lost, in the same way. */
export function setCounters(change: StockChange, item: StockItem, checkedOut: number, lost: number): void {
    run(change.db, 'UPDATE "InventoryItems" SET "CheckedOutCount" = ?, "LostCount" = ?, "UpdatedAt" = ? WHERE "Id" = ?',
        int(int32(Math.max(0, checkedOut), 'CheckedOutCount')), int(int32(Math.max(0, lost), 'LostCount')), change.at, int(item.id));
}

const recordEvent = (change: StockChange, name: string, item: StockItem, record: RecordRow, quantity = item.quantity, more: { readonly [key: string]: Json } = {}): void =>
    change.event(name, { item: itemPayload(item, quantity), actor: change.actor.username, checkedOutBy: record.checkedOutBy, quantity: record.quantity, ...more });

export function insertRecord(change: StockChange, record: Omit<RecordRow, 'id'>): RecordRow {
    const { db } = change;
    const id = db.prepare(`INSERT INTO "CheckoutRecords" ("InventoryItemId", "CheckedOutBy", "Quantity", "CheckedOutAt", "CheckedInAt",
        "IsLost", "Notes", "ClientId", "JobNumber", "WrittenOffAt", "WrittenOffBy", "KitCheckoutId") VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(int(record.itemId), record.checkedOutBy, int(record.quantity), record.checkedOutAt, record.checkedInAt, int(record.isLost ? 1 : 0),
            record.notes, record.clientId === null ? null : int(record.clientId), record.jobNumber, record.writtenOffAt, record.writtenOffBy,
            record.kitCheckoutId === null ? null : int(record.kitCheckoutId)).lastInsertRowid;
    return { id: Number(id), ...record };
}

/** Somebody takes pieces of a reusable item. */
export function checkOut(change: StockChange, input: CheckOut): Booked {
    atLeastOne(change, input.quantity);
    const item = itemOr(change, input.itemId);
    if (item.type !== REUSABLE) throw new Refused(change.t('Only reusable items can be checked out.'));
    const available = availableOf(item);
    if (available < input.quantity) throw new Refused(change.t('Only {0} available. Cannot check out {1}.', available, input.quantity));

    const { clientId, name } = findBorrower(change.db, input.clientId ?? null, input.checkedOutBy);
    const job = jobNumber(input.jobNumber);
    const record = insertRecord(change, {
        itemId: item.id, checkedOutBy: name, quantity: input.quantity, checkedOutAt: change.at, checkedInAt: null, isLost: false,
        notes: input.notes, clientId, jobNumber: job, writtenOffAt: null, writtenOffBy: null, kitCheckoutId: null,
    });
    setCheckedOut(change, item, item.checkedOut + input.quantity);
    change.log('CheckOut', item.id, `'${name}' checked out ${input.quantity}x '${item.name}'${jobSuffix(job)}`);
    change.push({ out: true, item: item.name, who: name, quantity: input.quantity },
        () => change.notice('checkout', { item: item.name, by: name, client: null, quantity: input.quantity }));
    recordEvent(change, 'item.checkout', item, record);
    return { record, item };
}

function closeRecord(change: StockChange, old: RecordRow, notes: string | null): RecordRow {
    const record = { ...old, checkedInAt: change.at, notes: notes ?? old.notes };
    run(change.db, 'UPDATE "CheckoutRecords" SET "CheckedInAt" = ?, "Notes" = ? WHERE "Id" = ?', record.checkedInAt, record.notes, int(record.id));
    return record;
}

/** Records in check are released: their pieces are available again. No message, as the return was reported when they went into check. */
export function release(change: StockChange, item: StockItem, records: readonly RecordRow[], notes: string | null): void {
    const pieces = records.reduce((sum, record) => sum + closeRecord(change, record, notes).quantity, 0);
    setCheckedOut(change, item, item.checkedOut - pieces);
    change.log(CHECK_LOG.done, item.id, `${pieces}x '${item.name}' checked and back in stock`);
}

/**
 * The pieces of a record come back. notes null keeps the note of the record. intoCheck: the check place they go to next
 * (check.ts), which the messages name.
 */
export function checkIn(change: StockChange, recordId: number, notes: string | null, intoCheck?: string): Booked {
    const old = openRecord(change, recordId);
    // Marking as lost also closes the record, so this comes first
    if (old.isLost) throw new Refused(change.t('This item was marked lost and cannot be checked in.'));
    if (old.checkedInAt !== null) throw new Refused(change.t('This item is already checked in.'));
    const item = reusableOf(change, old);
    if (isMarked(change.db, old.id)) {
        release(change, item, [old], notes);
        return { record: { ...old, checkedInAt: change.at, notes: notes ?? old.notes }, item };
    }
    const record = closeRecord(change, old, notes);
    setCheckedOut(change, item, item.checkedOut - record.quantity);
    change.log('CheckIn', item.id, `'${record.checkedOutBy}' checked in ${record.quantity}x '${item.name}'`);
    const check = intoCheck === undefined ? {} : { check: intoCheck };
    change.push({ out: false, item: item.name, who: record.checkedOutBy, quantity: record.quantity, ...check },
        () => change.notice('checkin', { item: item.name, by: record.checkedOutBy, quantity: record.quantity, ...check }));
    recordEvent(change, 'item.checkin', item, record, item.quantity, intoCheck === undefined ? {} : { inCheck: intoCheck });
    return { record, item };
}

/** The pieces of a record are lost: they stay in the quantity until they are written off. */
export function markLost(change: StockChange, recordId: number, notes: string | null): Booked {
    const old = openRecord(change, recordId);
    if (old.isLost) throw new Refused(change.t('This item is already marked lost.'));
    if (old.checkedInAt !== null) throw new Refused(change.t('Cannot mark a returned item as lost.'));
    const item = reusableOf(change, old);
    const record = { ...old, isLost: true, checkedInAt: change.at, notes: notes ?? old.notes };
    run(change.db, 'UPDATE "CheckoutRecords" SET "IsLost" = 1, "CheckedInAt" = ?, "Notes" = ? WHERE "Id" = ?', record.checkedInAt, record.notes, int(record.id));
    setCounters(change, item, item.checkedOut - record.quantity, item.lost + record.quantity);
    change.log('Lost', item.id, `${record.quantity}x '${item.name}' marked as lost (checked out by '${record.checkedOutBy}')`);
    const place = marksOf(change.db, item.id).get(record.id)?.name ?? null;
    change.notice('lost', { item: item.name, by: record.checkedOutBy, quantity: record.quantity, ...(place === null ? {} : { check: place }) });
    recordEvent(change, 'item.lost', item, record);
    return { record, item };
}

/** Lost pieces turned up: the same person has them again. */
export function markFound(change: StockChange, recordId: number, notes: string | null): Booked {
    const old = openRecord(change, recordId);
    if (!old.isLost) throw new Refused(change.t('This item is not marked lost.'));
    const item = reusableOf(change, old);
    const record = { ...old, isLost: false, checkedInAt: null, notes: notes ?? old.notes };
    run(change.db, 'UPDATE "CheckoutRecords" SET "IsLost" = 0, "CheckedInAt" = NULL, "Notes" = ? WHERE "Id" = ?', record.notes, int(record.id));
    setCounters(change, item, item.checkedOut + record.quantity, item.lost - record.quantity);
    change.log('Found', item.id, `${record.quantity}x '${item.name}' marked as found (was checked out by '${record.checkedOutBy}')`);
    recordEvent(change, 'item.found', item, record);
    return { record, item };
}

/** Lost pieces are given up: they leave the quantity, and the record is closed for good. */
export function writeOff(change: StockChange, recordId: number, notes: string | null): Booked {
    const old = openRecord(change, recordId);
    if (!old.isLost) throw new Refused(change.t('This item is not marked lost.'));
    const item = reusableOf(change, old);
    // Else more pieces would have a serial number than there are (#10)
    const pieces = pieceCounts(change.db, item);
    if (pieces !== null && item.quantity - old.quantity < pieces.active && !hasPiece(change.db, old.id))
        throw new Refused(change.t('This cannot be written off without a serial number: more pieces would have one than are left. Say first which piece was lost.'));
    const record = { ...old, isLost: false, writtenOffAt: change.at, writtenOffBy: change.actor.username, notes: notes ?? old.notes };
    run(change.db, 'UPDATE "CheckoutRecords" SET "IsLost" = 0, "WrittenOffAt" = ?, "WrittenOffBy" = ?, "Notes" = ? WHERE "Id" = ?',
        record.writtenOffAt, record.writtenOffBy, record.notes, int(record.id));
    const quantity = Math.max(0, item.quantity - record.quantity);
    run(change.db, 'UPDATE "InventoryItems" SET "LostCount" = ?, "Quantity" = ?, "UpdatedAt" = ? WHERE "Id" = ?',
        int(int32(Math.max(0, item.lost - record.quantity), 'LostCount')), int(quantity), change.at, int(item.id));
    change.log('WriteOff', item.id, `${record.quantity}x '${item.name}' written off (lost by '${record.checkedOutBy}'), quantity is now ${quantity}`);
    recordEvent(change, 'item.writtenoff', item, record, quantity);
    return { record, item };
}

/**
 * Splits pieces off an open record into a record of their own, a copy with every other column (the kit it belongs to
 * too, and whether it is in check), so that a part can be booked alone. The sum stays, so no counter changes.
 */
export function splitOff(change: StockChange, record: RecordRow, quantity: number): RecordRow {
    if (!Number.isInteger(quantity) || quantity < 1 || quantity >= record.quantity)
        throw new RangeError(`${quantity} of ${record.quantity} pieces cannot be split off`);
    const { id, ...rest } = record;
    run(change.db, 'UPDATE "CheckoutRecords" SET "Quantity" = ? WHERE "Id" = ?', int(record.quantity - quantity), int(id));
    const part = insertRecord(change, { ...rest, quantity });
    run(change.db, 'INSERT INTO "CheckRecords" SELECT ?, "LocationId" FROM "CheckRecords" WHERE "CheckoutRecordId" = ?', int(part.id), int(id));
    return part;
}
