// What is written about the numbered pieces of the items (#10): their own shelves, the record a piece belongs to, and its
// end; and what a booking of one piece is refused for. Entering and removing the numbers is in unit-edit.ts. Foreign keys are
// off on Node's connections (db/sqlite.ts), so what the database would do with a location that goes is done here.
import { get, int, run } from '../db/db.ts';
import { Refused, type StockChange } from './change.ts';
import { isMarked, orderOf, type OrderRef } from './check-places.ts';
import { RECORD_COLUMNS, recordRow, type RecordRow } from './dto.ts';
import { groupOf, recordFor } from './groups.ts';
import { refuseCircle } from './install.ts';
import { itemById, type StockItem as FullItem } from './item-row.ts';
import type { StockItem } from './items.ts';
import { machineText } from './machines.ts';
import { splitOff } from './record-rows.ts';
import { cannotBe, FreePlaces, type Possible } from './unit-places.ts';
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

/** What is set aside in a prepared order (#454) is booked only by the order itself (order-book.ts). what: the name of the pieces. */
export const setAsideIn = ({ t }: StockChange, what: string, { id }: OrderRef): Refused => new Refused(t('{0} belongs to prepared order {1}. Open it to book it.', what, id));

/**
 * Refuses every other booking of a record that is set aside in one. Each function that books a record asks this itself, before it gives the record a
 * number. Giving it one is no booking, as the piece stays in the order: linkUnit, linkNamed and whoever calls only these do not ask.
 */
export function refuseSetAside(change: StockChange, item: { readonly name: string }, record: Pick<RecordRow, 'id' | 'unit'>): void {
    const order = orderOf(change.db, record.id);
    if (order !== null) throw setAsideIn(change, itemText(item, record), order);
}

/** What is in check is only released by whoever says that it is fine. serial: of a numbered piece; null: pieces without one. */
export const inCheck = ({ t }: StockChange, item: { readonly name: string }, serial: string | null): Refused =>
    new Refused(serial !== null ? t('S/N {0} is in check. Release it first.', serial) : t('{0} is in check. Release it first.', item.name));

/** Why a piece that is on this record cannot leave the shelf. */
function heldBy(change: StockChange, piece: Unit, record: RecordRow): string {
    const { db, t } = change, { serialNumber } = piece;
    if (record.isLost) return t('S/N {0} is marked as lost. Mark it as found first.', serialNumber);
    const order = orderOf(db, record.id);
    if (order !== null) return setAsideIn(change, itemText({ name: itemById(db, record.itemId)?.name ?? '' }, { unit: piece }), order).message;
    if (isMarked(db, record.id)) return t('S/N {0} is in check. Release it first.', serialNumber);
    const machine = machineText(db, record);
    return machine !== null ? t('S/N {0} is installed in {1}. Take it out first.', serialNumber, machine)
        : t('S/N {0} is already checked out to {1}.', serialNumber, record.checkedOutBy);
}

/** Refuses a piece that is out, in check, installed or lost. */
export function refuseUnlessFree(change: StockChange, piece: Unit): void {
    const record = openRecordOf(change.db, piece.id);
    if (record !== null) throw new Refused(heldBy(change, piece, record));
}

/** The question where a free piece was: nothing says it. */
export const whereWas = ({ t }: StockChange, item: { readonly name: string }, { serialNumber }: Unit): Refused =>
    new Refused(t('Some pieces of {0} are out without a serial number. Choose where S/N {1} was.', item.name, serialNumber));

/**
 * Refuses a free piece that may be one of those that are out or lost without a number. recordId: what was said about it, 0: it was on
 * the shelf; null: nothing. can: every place it can be at (unit-places.ts).
 */
export function refuseUnlessOnShelf(change: StockChange, item: { readonly id: number; readonly name: string }, piece: Unit, recordId: number | null, can: Possible): void {
    const ids = recordId === null ? [...can.records, ...can.lost] : recordId === 0 ? [] : [recordId];
    if (ids.length === 0) return;
    if (recordId === null && can.there) throw whereWas(change, item, piece);
    const why = new Set(ids.map((id) => {
        const row = get(change.db, `SELECT ${RECORD_COLUMNS} FROM "CheckoutRecords" AS "r" WHERE "r"."Id" = ? AND "r"."InventoryItemId" = ?
            AND ("r"."CheckedInAt" IS NULL OR "r"."IsLost" <> 0)`, int(id), int(item.id));
        return row === undefined ? change.t('This checkout of {0} is no longer open.', item.name) : heldBy(change, piece, recordRow(row));
    }));
    throw why.size === 1 ? new Refused([...why][0]!) : whereWas(change, item, piece);
}

/** A free piece cannot come from the shelf, as nothing of its item is there. */
export function notOnShelf(change: StockChange, item: StockItem & { readonly name: string }, piece: Unit): Refused {
    const { db, t } = change, can = new FreePlaces(db, itemById(db, item.id)!).of(piece.id), [order, ...others] = can.records.map((id) => orderOf(db, id));
    // It is in a prepared order for certain
    if (order != null && !can.there && can.lost.length === 0 && others.every((other) => other?.id === order.id)) return setAsideIn(change, itemText(item, { unit: piece }), order);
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

/** The piece a record can be about; refused when the record has one, or when the piece is out itself. */
function refuseUnlessLinkable(change: StockChange, item: StockItem, record: RecordRow, unitId: number): Unit {
    if (hasPiece(change.db, record.id)) throw new Refused(change.t('This checkout already has a serial number.'));
    const piece = pieceOf(change, item.id, unitId);
    refuseUnlessFree(change, piece);
    return piece;
}

/**
 * As linkUnit, for a button on the record. In check or in a machine it stands for every record there (groups.ts), and the piece gets
 * the one that no other numbered piece needs, as in a list. Nobody's loan is taken for another one: refused when a numbered piece
 * would be nowhere then.
 */
export function linkNamed(change: StockChange, item: FullItem, record: RecordRow, unitId: number): RecordRow {
    const piece = refuseUnlessLinkable(change, item, record, unitId), { records } = groupOf(change.db, record);
    const said = { listed: new Set([unitId]), at: new Map([[unitId, records.map((r) => r.id)]]), taken: new Map<number, number>() }, places = new FreePlaces(change.db, item, said);
    const isWrong = cannotBe(change.db, item, places, said), chosen = recordFor(places, unitId, places.of(unitId), records, record.id);
    const linked = linkUnit(change, item, records.find((r) => r.id === chosen) ?? record, unitId);
    if (isWrong) throw whereWas(change, item, piece);
    return linked;
}

/**
 * Says which piece an open or lost record is about. Of several pieces this one gets a record of its own, which is the
 * answer. The kit it went out with and its check stay, and no counter changes. That nothing is available does not matter:
 * the piece is the one that is away. A piece that came back since the loan began is refused, or a return sent twice would take
 * back a second piece; not for a lost record, where nothing comes back, and which must get its piece to be written off.
 * A record of a part in a machine (#11) is not that of the machine itself, nor of a piece this machine is in.
 */
export function linkUnit(change: StockChange, item: StockItem & { readonly name: string }, record: RecordRow, unitId: number): RecordRow {
    const piece = refuseUnlessLinkable(change, item, record, unitId);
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
