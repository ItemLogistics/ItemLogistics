// The rows of CheckoutRecords that bookings add (#65 step 10): a new one, and a part of one that is there. The rules of the
// bookings are in records.ts.
import { insert, int, run } from '../db/db.ts';
import type { StockChange } from './change.ts';
import type { MachineRef, RecordRow } from './dto.ts';

export function insertRecord(change: StockChange, record: Omit<RecordRow, 'id'>): RecordRow {
    const { db } = change;
    const machine = (kind: MachineRef['kind']): bigint | null => (record.installedIn?.kind === kind ? int(record.installedIn.id) : null);
    const id = insert(db, `INSERT INTO "CheckoutRecords" ("InventoryItemId", "CheckedOutBy", "Quantity", "CheckedOutAt", "CheckedInAt",
        "IsLost", "Notes", "ClientId", "JobNumber", "WrittenOffAt", "WrittenOffBy", "KitCheckoutId", "UnitId", "InstalledInUnitId", "InstalledInClientMachineId", "ComesBack",
        "InstalledForClientId", "ServiceId") VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        int(record.itemId), record.checkedOutBy, int(record.quantity), record.checkedOutAt, record.checkedInAt, int(record.isLost ? 1 : 0),
            record.notes, record.clientId === null ? null : int(record.clientId), record.jobNumber, record.writtenOffAt, record.writtenOffBy,
            record.kitCheckoutId === null ? null : int(record.kitCheckoutId),
            record.unit === null ? null : int(record.unit.id), machine('own'), machine('client'),
            record.comesBack === null ? null : int(record.comesBack ? 1 : 0), record.installedFor === null ? null : int(record.installedFor),
            record.serviceId === null ? null : int(record.serviceId));
    return { id, ...record };
}

/**
 * Splits pieces off an open record into a record of their own, a copy with every other column (the kit and
 * the contract it belongs to and the machine it is in too, whether it is in check, and the prepared order it is set aside in), so that a part can be booked alone. The sum stays, so no counter changes. A record of a
 * numbered piece has one piece, so it is never split.
 */
export function splitOff(change: StockChange, record: RecordRow, quantity: number): RecordRow {
    if (!Number.isInteger(quantity) || quantity < 1 || quantity >= record.quantity)
        throw new RangeError(`${quantity} of ${record.quantity} pieces cannot be split off`);
    const { id, ...rest } = record;
    run(change.db, 'UPDATE "CheckoutRecords" SET "Quantity" = ? WHERE "Id" = ?', int(record.quantity - quantity), int(id));
    const part = insertRecord(change, { ...rest, quantity });
    run(change.db, 'INSERT INTO "CheckRecords" ("CheckoutRecordId", "LocationId") SELECT ?, "LocationId" FROM "CheckRecords" WHERE "CheckoutRecordId" = ?', int(part.id), int(id));
    run(change.db, 'INSERT INTO "PreparedRecords" ("CheckoutRecordId", "OrderId", "HandedOverAt") SELECT ?, "OrderId", "HandedOverAt" FROM "PreparedRecords" WHERE "CheckoutRecordId" = ?',
        int(part.id), int(id));
    return part;
}

/** The part on this record does not come back any more: it stays with its machine. */
export function endAnswer(change: StockChange, id: number): void {
    run(change.db, 'UPDATE "CheckoutRecords" SET "ComesBack" = 0, "InstalledForClientId" = NULL WHERE "Id" = ?', int(id));
}
