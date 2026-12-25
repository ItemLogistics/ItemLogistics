// What is written about the numbered pieces of the items (#10): their own shelves, the record a piece belongs to, and its
// end; and what a booking of one piece is refused for. Entering and removing the numbers is in unit-edit.ts. Foreign keys are
// off on Node's connections (db/sqlite.ts), so what the database would do with a location that goes is done here.
import { int, run } from '../db/sqlite.ts';
import { Refused, type StockChange } from './change.ts';
import { isMarked } from './check-places.ts';
import type { RecordRow } from './dto.ts';
import { refuseCircle } from './install.ts';
import type { StockItem } from './items.ts';
import { machineText } from './machines.ts';
import { splitOff } from './record-rows.ts';
import { cameBackSince, freeAndAvailable, hasPiece, itemText, openRecordOf, pieceCounts, UNIT_LOG, unitById, type Unit } from './units.ts';

// A piece is where its item is
const AT_HOME = `"LocationId" IN (SELECT "l"."Id" FROM "Locations" AS "l" INNER JOIN "InventoryItems" AS "i" ON "i"."Location" = "l"."Name"
    WHERE "i"."Id" = "ItemUnits"."InventoryItemId")`;

/** After an item got a new place: a piece whose own shelf is that place has none of its own any more. */
export function tidyPlaces(change: StockChange, itemId: number): void {
    run(change.db, `UPDATE "ItemUnits" SET "LocationId" = NULL WHERE "InventoryItemId" = ? AND ${AT_HOME}`, int(itemId));
}

/** The pieces with their own shelf at one location get another one. Their items have moved already. */
export function movePieces(change: StockChange, from: number, to: number): void {
    run(change.db, 'UPDATE "ItemUnits" SET "LocationId" = ? WHERE "LocationId" = ?', int(to), int(from));
    run(change.db, `UPDATE "ItemUnits" SET "LocationId" = NULL WHERE "LocationId" = ? AND ${AT_HOME}`, int(to));
}

/** The location goes: its pieces are then where their item is. */
export function clearShelf(change: StockChange, locationId: number): void {
    run(change.db, 'UPDATE "ItemUnits" SET "LocationId" = NULL WHERE "LocationId" = ?', int(locationId));
}

/** The piece of this item (null: of any) with this Id; refused when there is none, or its number was removed. */
export function pieceOf(change: StockChange, itemId: number | null, unitId: number): Unit {
    const piece = unitById(change.db, unitId);
    if (piece === null || (itemId !== null && piece.itemId !== itemId)) throw new Refused(change.t('This serial number no longer exists.'));
    if (piece.retired) throw new Refused(change.t('S/N {0} was removed from this item.', piece.serialNumber));
    return piece;
}

/** Refuses a piece that is out, in check, installed or lost. */
export function refuseUnlessFree(change: StockChange, { id, serialNumber }: Unit): void {
    const { t } = change, record = openRecordOf(change.db, id);
    if (record === null) return;
    if (record.isLost) throw new Refused(t('S/N {0} is marked as lost. Mark it as found first.', serialNumber));
    if (isMarked(change.db, record.id)) throw new Refused(t('S/N {0} is in check. Release it first.', serialNumber));
    const machine = machineText(change.db, record);
    if (machine !== null) throw new Refused(t('S/N {0} is installed in {1}. Take it out first.', serialNumber, machine));
    throw new Refused(t('S/N {0} is already checked out to {1}.', serialNumber, record.checkedOutBy));
}

/** A free piece cannot come from the shelf, as nothing of its item is there. */
export function notOnShelf({ db, t }: StockChange, item: StockItem & { readonly name: string }, piece: Unit): Refused {
    // Returning helps only if something is out that may be this piece; not after maintenance or a loss
    return new Refused((pieceCounts(db, item)?.outWithout ?? 0) > 0
        ? t('S/N {0} cannot be handed out: nothing of {1} is available. Return the piece first.', piece.serialNumber, item.name)
        : t('S/N {0} cannot be handed out: nothing of {1} is available.', piece.serialNumber, item.name));
}

/** The piece, refused unless it may leave the shelf. */
export function refuseUnlessTakeable(change: StockChange, item: StockItem & { readonly name: string }, piece: Unit): Unit {
    refuseUnlessFree(change, piece);
    if (!freeAndAvailable(change.db, item, piece)) throw notOnShelf(change, item, piece);
    return piece;
}

/** The line of the activity log that says which piece a record is about. before: the piece it named until then, whose number was removed. */
export const linkedText = (item: { readonly name: string }, record: RecordRow, before: Pick<Unit, 'serialNumber'> | null): string =>
    `'${itemText(item, record)}' is the piece ${record.isLost ? 'lost' : 'held'} by '${record.checkedOutBy}'${before === null ? '' : `, until then S/N ${before.serialNumber}`}`;

/**
 * Says which piece an open or lost record is about. Of several pieces this one gets a record of its own, which is the
 * answer. The kit it went out with and its check stay, and no counter changes. That nothing is available does not matter:
 * the piece is the one that is away. A piece that came back since the loan began is refused, or a return sent twice would take
 * back a second piece; not for a lost record, where nothing comes back, and which must get its piece to be written off.
 * A record of a part in a machine (#11) is not that of the machine itself, nor of a piece this machine is in.
 */
export function linkUnit(change: StockChange, item: StockItem & { readonly name: string }, record: RecordRow, unitId: number): RecordRow {
    if (hasPiece(change.db, record.id)) throw new Refused(change.t('This checkout already has a serial number.'));
    const piece = pieceOf(change, item.id, unitId);
    refuseUnlessFree(change, piece);
    if (!record.isLost && cameBackSince(change.db, piece.id, record.checkedOutAt))
        throw new Refused(change.t('S/N {0} has come back since this checkout began, so it is not one of the pieces still out.', piece.serialNumber));
    if (record.installedIn !== null)
        refuseCircle(change, piece.id, itemText(item, { unit: piece }), { ref: record.installedIn, text: machineText(change.db, record)! });
    const one = record.quantity > 1 ? splitOff(change, record, 1) : record;
    run(change.db, 'UPDATE "CheckoutRecords" SET "UnitId" = ? WHERE "Id" = ?', int(piece.id), int(one.id));
    const linked = { ...one, unit: { id: piece.id, serialNumber: piece.serialNumber } };
    change.log(UNIT_LOG.linked, item.id, linkedText(item, linked, record.unit));
    return linked;
}

/**
 * The number of a piece is gone from its item. leftStock: the piece left the quantity too, so it raises it again if it comes
 * back. It has no shelf of its own any more: it would come back where its item is.
 */
export function retire(change: StockChange, unitId: number, leftStock: boolean): void {
    run(change.db, 'UPDATE "ItemUnits" SET "RetiredAt" = ?, "LeftStock" = ?, "LocationId" = NULL WHERE "Id" = ?', change.at, int(leftStock ? 1 : 0), int(unitId));
}
