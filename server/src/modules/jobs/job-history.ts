// Every job one item was used on (#65 step 10b, JobHistory.cs): the checkouts of a reusable item and the stock movements
// of a consumable that carry a job number, newest first. Entries of the same time keep their order: the checkouts first,
// each list as its query gives it.
import { all, int, type Db } from '../../db/sqlite.ts';
import { apiDate } from '../../lib/answers.ts';
import type { Json } from '../../lib/dotnet-json.ts';
import { moment } from '../../lib/ef-date.ts';
import { RECORD_COLUMNS, recordRow, textOrNull, type RecordRow } from '../../stock/dto.ts';
import { int32 } from '../../stock/items.ts';

/** Where a checkout stands, as the key of its text. */
export const standing = (r: RecordRow): string =>
    (r.writtenOffAt !== null ? 'Written off' : r.isLost ? 'Lost' : r.checkedInAt !== null ? 'Returned' : 'Checked out');

interface Entry {
    readonly jobNumber: string;
    readonly at: string;
    readonly who: string;
    readonly action: string;
    readonly quantity: number;
    /** Only of a checkout of a numbered piece (#10). */
    readonly serialNumber?: string;
}

/** JobHistoryEntryDto: jobNumber, at, who, action, quantity, and serialNumber only when there is one. */
export function jobHistory(db: Db, itemId: number): Json[] {
    const checkouts = all(db, `SELECT ${RECORD_COLUMNS} FROM "CheckoutRecords" AS "r" WHERE "r"."InventoryItemId" = ? ORDER BY "r"."CheckedOutAt" DESC`, int(itemId))
        .map(recordRow)
        .flatMap((r): Entry[] => (r.jobNumber === null ? []
            : [{ jobNumber: r.jobNumber, at: r.checkedOutAt, who: r.checkedOutBy, action: standing(r), quantity: r.quantity, ...(r.unit === null ? {} : { serialNumber: r.unit.serialNumber }) }]));
    const movements = all(db, `SELECT "s"."ChangeType", "s"."Quantity", "s"."Timestamp", "s"."Username", "s"."JobNumber" FROM "StockMovements" AS "s"
        WHERE "s"."InventoryItemId" = ? ORDER BY "s"."Timestamp" DESC`, int(itemId))
        .flatMap((r): Entry[] => (r['JobNumber'] === null ? [] : [{
            jobNumber: String(r['JobNumber']), at: String(r['Timestamp']), who: textOrNull(r['Username']) ?? '',
            action: r['ChangeType'] === 'Consume' ? 'Used' : 'Returned unused', quantity: int32(r['Quantity'], 'Quantity'),
        }]));
    return [...checkouts, ...movements]
        .map((entry) => ({ entry, key: moment(entry.at).key }))
        .sort((a, b) => (a.key < b.key ? 1 : a.key > b.key ? -1 : 0))
        .map(({ entry }) => ({ ...entry, at: apiDate(entry.at) }));
}
