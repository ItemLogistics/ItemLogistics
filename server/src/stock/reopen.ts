// The way back from a wrong click on "Check In" or "OK, back to stock" (#199): the record that was just closed is open again,
// as if nobody had pressed the button. Only for a few minutes, only for exactly the return the page saw, and only while the
// pieces are still there. Nothing is deleted: the return stays in the activity log, and one more line says that it was undone.
//
// A record in check keeps its mark when it is released (check-places.ts), so it is in check again by itself, at the place under the
// name it has by now. locations.ts lets no place go, or be no check place any more, that something is in check at; a record just
// released does not hold it, so it is not opened again without its check place. Its release sent no event, so its way back sends
// none either; for any other record a receiver gets the checkout again, marked as undone.
import { get, int, run } from '../db/sqlite.ts';
import { apiDate } from '../lib/answers.ts';
import { moment } from '../lib/ef-date.ts';
import { Refused, type StockChange } from './change.ts';
import { isCheckPlace, isMarked, marksOf, storedHolder } from './check-places.ts';
import { RECORD_COLUMNS, recordRow, type RecordRow } from './dto.ts';
import { availableOf, itemById, type StockItem } from './item-row.ts';
import { REUSABLE } from './items.ts';
import { itemPayload, setCheckedOut, type Booked } from './records.ts';
import { freeAndAvailable, hasPiece, itemText, pieceCounts, unitById } from './units.ts';

/** How long after a return it can be undone. */
export const UNDO_MS = 10 * 60_000;

export interface Reopen {
    readonly recordId: number;
    /** The time of the return, as its answer had it: another return of the same record is not meant. */
    readonly checkedInAt: string | null;
    /** The note of the record from before the return. */
    readonly notes: string | null;
}

/** A return into a check place put the same pieces on a record there, at the same time: they would be out twice. */
const wentIntoCheck = (change: StockChange, record: RecordRow): boolean => get(change.db, `SELECT 1 FROM "CheckoutRecords" AS "r"
    INNER JOIN "CheckRecords" AS "m" ON "m"."CheckoutRecordId" = "r"."Id"
    WHERE "r"."InventoryItemId" = ? AND "r"."Id" <> ? AND "r"."CheckedOutAt" = ?`, int(record.itemId), int(record.id), record.checkedInAt) !== undefined;

/** Whether the pieces of the record are still on the shelf: the numbered one itself, else as many without a number. */
function areThere(change: StockChange, item: StockItem, record: RecordRow): boolean {
    if (hasPiece(change.db, record.id)) {
        const piece = unitById(change.db, record.unit!.id);
        return piece !== null && freeAndAvailable(change.db, item, piece);
    }
    return Math.min(availableOf(item), pieceCounts(change.db, item)?.withoutNumber ?? Infinity) >= record.quantity;
}

/** The check place a released record goes back to, null for a record that was not in check, undefined when it is none any more. */
function checkPlaceOf(change: StockChange, record: RecordRow): string | null | undefined {
    if (!isMarked(change.db, record.id)) return null;
    const place = marksOf(change.db, record.itemId).get(record.id);
    return place?.id != null && isCheckPlace(change.db, place.id) ? place.name! : undefined;
}

/** The return of a record is undone. */
export function reopen(change: StockChange, { recordId, checkedInAt, notes }: Reopen): Booked {
    const no = (): Refused => new Refused(change.t('This check-in can no longer be undone.'));
    const row = get(change.db, `SELECT ${RECORD_COLUMNS} FROM "CheckoutRecords" AS "r" WHERE "r"."Id" = ?`, int(recordId));
    if (row === undefined) throw new Refused(change.t('Checkout record not found.'));
    const old = recordRow(row);
    if (old.checkedInAt === null || old.isLost || old.writtenOffAt !== null || old.kitCheckoutId !== null) throw no();
    if (apiDate(old.checkedInAt) !== checkedInAt || change.now.getTime() - moment(old.checkedInAt).ms > UNDO_MS) throw no();
    const item = itemById(change.db, old.itemId);
    if (item === null || item.type !== REUSABLE || wentIntoCheck(change, old) || !areThere(change, item, old)) throw no();
    const place = checkPlaceOf(change, old);
    if (place === undefined) throw no();

    const record = { ...old, checkedInAt: null, notes, checkedOutBy: place === null ? old.checkedOutBy : storedHolder(place) }, what = itemText(item, record);
    run(change.db, 'UPDATE "CheckoutRecords" SET "CheckedInAt" = NULL, "Notes" = ?, "CheckedOutBy" = ? WHERE "Id" = ?', notes, record.checkedOutBy, int(record.id));
    setCheckedOut(change, item, item.checkedOut + record.quantity);
    if (place !== null) {
        change.log('CheckInUndone', item.id, `${record.quantity}x '${what}' in check again at '${place}'`);
        return { record, item };
    }
    change.log('CheckInUndone', item.id, `'${record.checkedOutBy}' has ${record.quantity}x '${what}' again`);
    change.event('item.checkout', {
        item: itemPayload(item), actor: change.actor.username, checkedOutBy: record.checkedOutBy, quantity: record.quantity,
        ...(record.unit === null ? {} : { serialNumber: record.unit.serialNumber }), undone: true,
    });
    return { record, item };
}
