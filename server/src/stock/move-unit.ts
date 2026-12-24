// A row of a scanned list that is about one piece with a serial number (#10). What it does follows from where the piece is:
//   free     to a person, into check, or onto a shelf of its own
//   out      back; from there into check, or onto a shelf of its own
//   in check to another check place, or released; also onto a shelf of its own
//   lost     refused, as only Admin and Manager say that something was found
// A free piece may be one of those that are out without a number. Then the record it was on becomes that of the piece first.
//
// The rows of a list say what the page saw before any of them was booked, so what a row means does not depend on the rows
// before it: Before is the item as it was then.
import { Refused, type StockChange } from './change.ts';
import { groupWithout, intoCheck, namedGroup, openGroups, tooMany, type Group } from './check.ts';
import { marksOf } from './check-places.ts';
import type { RecordRow } from './dto.ts';
import { setUnitPlace, type Place } from './item-location.ts';
import { availableOf, itemById, type StockItem } from './item-row.ts';
import { REUSABLE } from './items.ts';
import { checkIn, checkOut } from './records.ts';
import { linkUnit, notOnShelf, pieceOf, refuseUnlessFree, refuseUnlessTakeable } from './unit-write.ts';
import { cameBackSince, itemText, maybeOut, openRecordOf, pieceCounts, type Unit } from './units.ts';

/** The part of a row that says which piece is meant and where it was. */
export interface UnitRow {
    readonly unitId: number;
    readonly quantity: number;
    /** The open record it was on; 0: it was on the shelf; null: the row does not say. */
    readonly recordId: number | null;
}

/** An item with numbered pieces as it was before the list. */
export interface Before {
    readonly available: number;
    readonly groups: readonly Group[];
}

/** null: the item has no piece with a serial number, and its rows are booked one after the other, as ever. */
export function beforeList({ db }: StockChange, itemId: number): Before | null {
    const item = itemById(db, itemId);
    return item === null || pieceCounts(db, item) === null ? null : { available: availableOf(item), groups: openGroups(db, itemId) };
}

/** The pieces on the shelf that were there before the list; those its rows brought back do not count. */
export const onShelf = (before: Before | null, item: StockItem): number => Math.min(before?.available ?? Infinity, availableOf(item));

/** The numbered piece whose open record this was before the list, if any. */
export const pieceOn = (before: Before | null, recordId: number | null): number | null =>
    before?.groups.find((g) => g.unit !== null && g.records[0]!.id === recordId)?.unit!.id ?? null;

/**
 * The open record a row names. In check it stands for its whole group, which other rows of the list may name by the same
 * record: if one of them has used it, this is the oldest that is left.
 */
export function stillOpen(change: StockChange, before: Before | null, itemId: number, recordId: number | null): number | null {
    const was = before?.groups.find((g) => g.records.some((r) => r.id === recordId));
    if (was === undefined || was.mark === null || !groupWithout(was)) return recordId;
    const { id } = was.mark, left = openGroups(change.db, itemId).find((g) => groupWithout(g) && g.mark !== null && g.mark.id === id);
    if (left === undefined) throw tooMany(change, was);
    return left.records.some((r) => r.id === recordId) ? recordId : left.records[0]!.id;
}

/** Who gets the piece. */
export interface Taker {
    readonly person: string;
    readonly clientId: number | null;
    readonly jobNumber: string | null;
}

/** The piece of a row; refused when there is none, or the row wants more than this one. */
function pieceIn(change: StockChange, item: StockItem, row: UnitRow): Unit {
    const { t } = change;
    if (row.quantity !== 1) throw new Refused(t('The quantity of a piece with a serial number is always 1.'));
    if (item.type !== REUSABLE) throw new Refused(t('This serial number no longer exists.'));
    return pieceOf(change, item.id, row.unitId);
}

export function takeUnit(change: StockChange, item: StockItem, row: UnitRow, { person, clientId, jobNumber }: Taker): void {
    const { id } = pieceIn(change, item, row);
    checkOut(change, { itemId: item.id, checkedOutBy: person, quantity: 1, notes: null, clientId, jobNumber, unitId: id });
}

/** Which of the pieces out without a number a free one was, as a group; null: it was on the shelf. */
function groupOf(change: StockChange, item: StockItem, piece: Unit, recordId: number | null, before: Before | null): Group | null {
    const groups = openGroups(change.db, item.id), without = groups.filter(groupWithout);
    if (recordId !== null && recordId !== 0) return namedGroup(change, item, groups, recordId);
    if (without.length === 0) return null;
    const there = onShelf(before, item) >= 1;
    if (recordId === 0 && !there) throw notOnShelf(change, item, piece);
    if (recordId === 0 || (there && !maybeOut(change.db, piece))) return null;
    if (there || without.length > 1)
        throw new Refused(change.t('Some pieces of {0} are out without a serial number. Choose where S/N {1} was.', item.name, piece.serialNumber));
    return without[0]!;
}

/**
 * The record of a group that becomes the one of the piece: the oldest that began after the piece came back, if any. One that
 * is about a piece whose number was removed is the last choice, as it is all that says where that piece is.
 */
function linkIn(change: StockChange, item: StockItem, piece: Unit, { records }: Group): RecordRow {
    const order = [...records.filter((r) => r.unit === null), ...records.filter((r) => r.unit !== null)];
    return linkUnit(change, item, order.find((r) => !cameBackSince(change.db, piece.id, r.checkedOutAt)) ?? order[0]!, piece.id);
}

/** Back, into check or onto a shelf (null: where it belongs); the kit checkout the piece came back from, if any. */
export function returnUnit(change: StockChange, item: StockItem, row: UnitRow, place: Place | null, check: boolean, before: Before | null): number | null {
    const { db, t } = change, piece = pieceIn(change, item, row), open = openRecordOf(db, piece.id);
    // Lost, or somewhere else than the row says
    if (open !== null && (open.isLost || (row.recordId !== null && row.recordId !== open.id))) refuseUnlessFree(change, piece);
    const group = open === null ? groupOf(change, item, piece, row.recordId, before) : null;
    const record = group === null ? open : linkIn(change, item, piece, group);
    const what = itemText(item, { unit: piece });

    if (check && place !== null) {
        if (record === null) {
            refuseUnlessTakeable(change, item, piece);
            return intoCheck(change, item, { records: [], mark: null, quantity: 1, unit: piece }, place);
        }
        const mark = marksOf(db, item.id).get(record.id) ?? null;
        if (mark?.id === place.id) throw new Refused(t('{0} is already in check at {1}.', what, place.name));
        return intoCheck(change, item, { records: [record], mark, quantity: 1, unit: record.unit }, place);
    }

    if (record !== null) checkIn(change, record.id, null); // or released, when it is in check
    else if (place === null) throw new Refused(t('{0} is not checked out. Scan a shelf or enter who gets it.', what));
    // Only this piece: the others stay where they are
    if (place !== null) setUnitPlace(change, item.id, piece.id, place.id);
    return record?.kitCheckoutId ?? null;
}
