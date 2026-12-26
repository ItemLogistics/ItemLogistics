// Every job one item was used on (#65 step 10b, JobHistory.cs): the checkouts of a reusable item and the stock movements
// of a consumable that carry a job number, newest first. Entries of the same time keep their order: the checkouts first,
// each list as its query gives it. A part in a machine (#11) has that for who had it.
import { all, int, type Db } from '../../db/sqlite.ts';
import { apiDate } from '../../lib/answers.ts';
import type { Json } from '../../lib/dotnet-json.ts';
import { moment } from '../../lib/ef-date.ts';
import { RECORD_COLUMNS, recordRow, textOrNull, type RecordRow } from '../../stock/dto.ts';
import { int32 } from '../../stock/items.ts';
import { machinesLater } from '../../stock/machines.ts';

/** Where a checkout stands, as the key of its text. */
export const standing = (r: RecordRow): string =>
    (r.writtenOffAt !== null ? 'Written off' : r.isLost ? 'Lost' : r.checkedInAt !== null ? 'Returned' : r.installedIn !== null ? 'Installed' : 'Checked out');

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
    const where = machinesLater(db);
    const who = (r: RecordRow): string => (r.installedIn === null ? null : where(r.installedIn).chain[0]?.text) ?? r.checkedOutBy;
    const checkouts = all(db, `SELECT ${RECORD_COLUMNS} FROM "CheckoutRecords" AS "r" WHERE "r"."InventoryItemId" = ? ORDER BY "r"."CheckedOutAt" DESC, "r"."Id"`, int(itemId))
        .map(recordRow)
        .flatMap((r): Entry[] => (r.jobNumber === null ? []
            : [{ jobNumber: r.jobNumber, at: r.checkedOutAt, who: who(r), action: standing(r), quantity: r.quantity, ...(r.unit === null ? {} : { serialNumber: r.unit.serialNumber }) }]));
    const movements = all(db, `SELECT "s"."ChangeType", "s"."Quantity", "s"."Timestamp", "s"."Username", "s"."JobNumber" FROM "StockMovements" AS "s"
        WHERE "s"."InventoryItemId" = ? ORDER BY "s"."Timestamp" DESC, "s"."Id"`, int(itemId))
        .flatMap((r): Entry[] => (r['JobNumber'] === null ? [] : [{
            jobNumber: String(r['JobNumber']), at: String(r['Timestamp']), who: textOrNull(r['Username']) ?? '',
            action: r['ChangeType'] === 'Consume' ? 'Used' : 'Returned unused', quantity: int32(r['Quantity'], 'Quantity'),
        }]));
    return [...checkouts, ...movements]
        .map((entry) => ({ entry, key: moment(entry.at).key }))
        .sort((a, b) => (a.key < b.key ? 1 : a.key > b.key ? -1 : 0))
        .map(({ entry }) => ({ ...entry, at: apiDate(entry.at) }));
}
