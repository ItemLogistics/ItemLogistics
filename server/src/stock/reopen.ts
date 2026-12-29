// The way back from a wrong click on "Check In" or "OK, back to stock" (#199): the record that was just closed is open again,
// as if nobody had pressed the button. Only for a few minutes, only for exactly the return the page saw, and only while the
// pieces are still there. Nothing is deleted: the return stays in the activity log, and one more line says that it was undone.
//
// A record in check keeps its mark when it is released (check-places.ts), so it is in check again by itself, at the place under the
// name it has by now. locations.ts lets no place go, or be no check place any more, that something is in check at; a record just
// released does not hold it, so it is not opened again without its check place. Its release sent no event, so its way back sends
// none either; for any other record a receiver gets the checkout again, marked as undone.
//
// A part taken out of a machine (#11) is not put back in this way, also when that machine was deleted since: installing it again is
// the way back. Nor is a return opened again whose pieces went straight into a machine, deleted since or not.
//
// A release can have ended several records of its check place (meantBy in groups.ts). They come back together. And no return is opened
// again when another numbered piece would be nowhere then: what came back is somewhere else by now, in a kit that took it by count.
//
// A return can also have said which numbered piece came back (#10, linkUnit in unit-write.ts). Its way back takes that away again
// (unlink), or a click on the wrong person would leave the piece with somebody who never had it; the record then names again what
// it named before, a piece whose number was removed or none. Of several pieces this one was split off for it, and it stays a checkout of its own: the same person has as many as before.
import { all, get, int, run } from '../db/db.ts';
import { apiDate } from '../lib/answers.ts';
import { moment } from '../lib/ef-date.ts';
import { Refused, type StockChange } from './change.ts';
import { isCheckPlace, isMarked, marksOf, storedHolder } from './check-places.ts';
import { RECORD_COLUMNS, recordRow, type RecordRow, type RecordUnit } from './dto.ts';
import { availableOf, itemById, type StockItem } from './item-row.ts';
import { REUSABLE } from './items.ts';
import { PART_LOG } from './machines.ts';
import { itemPayload, itemOr, setCheckedOut, type Booked } from './records.ts';
import { allFit } from './unit-places.ts';
import { linkedText } from './unit-write.ts';
import { freeAndAvailable, hasPiece, itemText, pieceCounts, UNIT_LOG, unitById, unitsOf } from './units.ts';

/** How long after a return it can be undone. */
export const UNDO_MS = 10 * 60_000;

export interface Reopen {
    readonly recordId: number;
    /** The time of the return, as its answer had it: another return of the same record is not meant. */
    readonly checkedInAt: string | null;
    /** The note of the record from before the return. */
    readonly notes: string | null;
    /** The return said which piece came back: the record does not name it any more. Refused if it was known before. */
    readonly unlink?: boolean | null;
}

/**
 * Whether something of the item went into a machine at this time, as the log says it. The links of the records say it too, but a
 * client's machine that is deleted takes them along. A list has one target, so nobody was lent something at that time, or just brought it back.
 */
const wentIn = (change: StockChange, itemId: number, at: string): boolean => get(change.db, `SELECT 1 FROM "ActivityLogs"
    WHERE "Timestamp" = ? AND "Action" = ? AND "EntityType" = 'InventoryItem' AND "EntityId" = ?`, at, PART_LOG.in, int(itemId)) !== undefined;

/** A return into a check place or a machine put the same pieces on a record there, at the same time: they would be out twice. */
const wentOn = (change: StockChange, record: RecordRow): boolean => get(change.db, `SELECT 1 FROM "CheckoutRecords" AS "r"
    LEFT JOIN "CheckRecords" AS "m" ON "m"."CheckoutRecordId" = "r"."Id"
    WHERE "r"."InventoryItemId" = ? AND "r"."Id" <> ? AND "r"."CheckedOutAt" = ?
        AND ("m"."CheckoutRecordId" IS NOT NULL OR "r"."InstalledInUnitId" IS NOT NULL OR "r"."InstalledInClientMachineId" IS NOT NULL)`,
int(record.itemId), int(record.id), record.checkedInAt) !== undefined || wentIn(change, record.itemId, record.checkedInAt!);

/** Whether the record was one of a part in a machine. */
const wasInstalled = (change: StockChange, record: RecordRow): boolean => record.installedIn !== null || wentIn(change, record.itemId, record.checkedOutAt);

/** Whether the pieces of the record are still on the shelf: the numbered one itself, never another one in place of one that has left the stock since, else as many. fitted: whether they leave a place for each numbered one is asked afterwards. */
function areThere(change: StockChange, item: StockItem, record: RecordRow, fitted: boolean): boolean {
    if (hasPiece(change.db, record.id)) {
        const piece = unitById(change.db, record.unit!.id);
        return piece !== null && freeAndAvailable(change.db, item, piece);
    }
    if (record.unit !== null && unitById(change.db, record.unit.id)?.leftStock === true) return false;
    return Math.min(availableOf(item), (fitted ? null : pieceCounts(change.db, item))?.withoutNumber ?? Infinity) >= record.quantity;
}

/**
 * If the return of the record was the booking that said which piece it is: what the record named before. Else undefined. The log line of
 * that booking says it, with the time of the return. A list can have returned other pieces of the item then, so it must be this one.
 */
function namedBefore(change: StockChange, item: StockItem & { readonly name: string }, record: RecordRow): RecordUnit | null | undefined {
    if (record.unit === null) return undefined;
    const lines = new Set(all(change.db, `SELECT "Details" FROM "ActivityLogs" WHERE "Action" = ? AND "EntityType" = 'InventoryItem' AND "EntityId" = ? AND "Timestamp" = ? -- any order`,
        UNIT_LOG.linked, int(record.itemId), record.checkedInAt).map((r) => r['Details']));
    if (lines.has(linkedText(item, record, null))) return null;
    const before = unitsOf(change.db, item.id).find((u) => lines.has(linkedText(item, record, u)));
    // A number that was entered again meanwhile is a piece of its own now
    return before && (before.retired ? { id: before.id, serialNumber: before.serialNumber } : null);
}

/** The other records without a number that this release ended, from the same check place at the same time. One whose piece has left the stock since had its number then. */
const releasedWith = (change: StockChange, { id, itemId, checkedInAt }: RecordRow): RecordRow[] => all(change.db, `SELECT ${RECORD_COLUMNS} FROM "CheckoutRecords" AS "r"
    INNER JOIN "CheckRecords" AS "m" ON "m"."CheckoutRecordId" = "r"."Id" LEFT JOIN "ItemUnits" AS "n" ON "n"."Id" = "r"."UnitId" AND ("n"."RetiredAt" IS NULL OR "n"."LeftStock" <> 0)
    WHERE "r"."InventoryItemId" = ?1 AND "r"."Id" <> ?2 AND "r"."CheckedInAt" = ?3 AND "r"."IsLost" = 0 AND "r"."WrittenOffAt" IS NULL AND "n"."Id" IS NULL
        AND "m"."LocationId" = (SELECT "LocationId" FROM "CheckRecords" WHERE "CheckoutRecordId" = ?2) ORDER BY "r"."Id"`, int(itemId), int(id), checkedInAt).map(recordRow);

/** The check place a released record goes back to, null for a record that was not in check, undefined when it is none any more. */
function checkPlaceOf(change: StockChange, record: RecordRow): string | null | undefined {
    if (!isMarked(change.db, record.id)) return null;
    const place = marksOf(change.db, record.itemId).get(record.id);
    return place?.id != null && isCheckPlace(change.db, place.id) ? place.name! : undefined;
}

/** The return of a record is undone. */
export function reopen(change: StockChange, { recordId, checkedInAt, notes, unlink }: Reopen): Booked {
    const no = (): Refused => new Refused(change.t('This check-in can no longer be undone.'));
    const row = get(change.db, `SELECT ${RECORD_COLUMNS} FROM "CheckoutRecords" AS "r" WHERE "r"."Id" = ?`, int(recordId));
    if (row === undefined) throw new Refused(change.t('Checkout record not found.'));
    let old = recordRow(row);
    if (old.checkedInAt === null || old.isLost || old.writtenOffAt !== null || old.kitCheckoutId !== null || wasInstalled(change, old)) throw no();
    if (apiDate(old.checkedInAt) !== checkedInAt || change.now.getTime() - moment(old.checkedInAt).ms > UNDO_MS) throw no();
    const item = itemById(change.db, old.itemId), others = hasPiece(change.db, old.id) ? [] : releasedWith(change, old);
    old = { ...old, quantity: others.reduce((sum, { quantity }) => sum + quantity, old.quantity) };
    const fitted = item !== null && allFit(change.db, item);
    if (item === null || item.type !== REUSABLE || wentOn(change, old) || !areThere(change, item, old, fitted)) throw no();
    const place = checkPlaceOf(change, old);
    const unit = unlink === true ? namedBefore(change, item, old) : old.unit;
    if (place === undefined || unit === undefined) throw no();

    const record = { ...old, unit, checkedInAt: null, notes, checkedOutBy: place === null ? old.checkedOutBy : storedHolder(place) }, what = itemText(item, record);
    const without = unit === old.unit ? '' : `, without S/N ${old.unit!.serialNumber}`;
    run(change.db, 'UPDATE "CheckoutRecords" SET "CheckedInAt" = NULL, "Notes" = ?, "CheckedOutBy" = ?, "UnitId" = ? WHERE "Id" = ?',
        notes, record.checkedOutBy, unit === null ? null : int(unit.id), int(record.id));
    for (const { id } of others) run(change.db, 'UPDATE "CheckoutRecords" SET "CheckedInAt" = NULL, "CheckedOutBy" = ? WHERE "Id" = ?', record.checkedOutBy, int(id));
    setCheckedOut(change, item, item.checkedOut + record.quantity);
    if (fitted && !allFit(change.db, itemOr(change, item.id))) throw no();
    if (place !== null) {
        change.log('CheckInUndone', item.id, `${record.quantity}x '${what}' in check again at '${place}'${without}`);
        return { record, item };
    }
    change.log('CheckInUndone', item.id, `'${record.checkedOutBy}' has ${record.quantity}x '${what}' again${without}`);
    change.event('item.checkout', {
        item: itemPayload(item), actor: change.actor.username, checkedOutBy: record.checkedOutBy, quantity: record.quantity,
        ...(record.unit === null ? {} : { serialNumber: record.unit.serialNumber }), undone: true,
    });
    return { record, item };
}
