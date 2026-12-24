// A row of a scanned list that is about one piece with a serial number (#10). What it does follows from where the piece is:
//   free     to a person, into check, or onto a shelf of its own
//   out      back; from there into check, or onto a shelf of its own
//   in check to another check place, or released; also onto a shelf of its own
//   lost     refused, as only Admin and Manager say that something was found
// A free piece may be one of those that are out without a number. Then the record it was on becomes that of the piece first.
//
// The rows of a list say what the page saw before any of them was booked. So what a row means follows from the item as it was
// then (Before), not from the rows before it: neither what they brought back nor what they put into check counts.
import { Refused, type StockChange } from './change.ts';
import { groupWithout, intoCheck, namedGroup, openGroups, tooMany, type Group } from './check.ts';
import { marksOf } from './check-places.ts';
import type { RecordRow } from './dto.ts';
import { setUnitPlace, type Place } from './item-location.ts';
import { availableOf, itemById, type StockItem } from './item-row.ts';
import { REUSABLE } from './items.ts';
import { checkIn, checkOut } from './records.ts';
import { linkUnit, notOnShelf, pieceOf, refuseUnlessFree, refuseUnlessTakeable } from './unit-write.ts';
import { itemText, lastBack, maybeOut, openRecordOf, pieceCounts, stillOutSince, unitById, type Unit } from './units.ts';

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
    /** The free pieces of the list by their Id. Read once, as each row of a long list looks at those of all rows after it. */
    readonly free: ReadonlyMap<number, FreePiece>;
}

interface FreePiece {
    /** When it last came back (lastBack) */
    readonly back: string | null;
    /** The groups without a number its row may mean; none: it was on the shelf. */
    readonly meant: readonly Group[];
}

/** The rows of a list about the same item, as far as they say which pieces they mean. */
export type PieceRows = readonly { readonly unitId: number | null; readonly recordId: number | null }[];

/** null: the item has no piece with a serial number, and its rows are booked one after the other, as ever. */
export function beforeList({ db }: StockChange, itemId: number, rows: PieceRows): Before | null {
    const item = itemById(db, itemId);
    if (item === null || pieceCounts(db, item) === null) return null;
    const available = availableOf(item), groups = openGroups(db, itemId), without = groups.filter(groupWithout), free = new Map<number, FreePiece>();
    for (const { unitId, recordId } of rows) {
        const piece = unitId === null ? null : unitById(db, unitId);
        if (piece === null || openRecordOf(db, piece.id) !== null) continue;
        const back = lastBack(db, piece.id), mayBeIn = (g: Group): boolean => g.records.some((r) => fits(back, r));
        const meant = recordId !== null ? without.filter((g) => g.records.some((r) => r.id === recordId))
            : available >= 1 && !maybeOut(db, piece) ? [] : without.filter(mayBeIn);
        free.set(piece.id, { back, meant });
    }
    return { available, groups, free };
}

/** The pieces on the shelf that were there before the list; those its rows brought back do not count. */
export const onShelf = (before: Before | null, item: StockItem): number => Math.min(before?.available ?? Infinity, availableOf(item));

/** The numbered piece whose open record this was before the list, if any. */
export const pieceOn = (before: Before | null, recordId: number | null): number | null =>
    before?.groups.find((g) => g.unit !== null && g.records[0]!.id === recordId)?.unit!.id ?? null;

/** A group without a number as the rows before have left it; refused when they have used all of it. */
function leftOf(change: StockChange, itemId: number, was: Group): Group {
    const left = openGroups(change.db, itemId).find((g) => groupWithout(g)
        && (was.mark === null ? g.records[0]!.id === was.records[0]!.id : g.mark !== null && g.mark.id === was.mark.id));
    if (left === undefined) throw tooMany(change, was);
    return left;
}

/**
 * The open record a row names. In check it stands for its whole group, which other rows of the list may name by the same
 * record: if one of them has used it, this is the oldest that is left.
 */
export function stillOpen(change: StockChange, before: Before | null, itemId: number, recordId: number | null): number | null {
    const was = before?.groups.find((g) => g.records.some((r) => r.id === recordId));
    if (was === undefined || was.mark === null || !groupWithout(was)) return recordId;
    const { records } = leftOf(change, itemId, was);
    return records.some((r) => r.id === recordId) ? recordId : records[0]!.id;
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

/** Whether a free piece can be the one of a record: it did not come back since the loan began. */
const fits = (back: string | null, record: RecordRow): boolean => stillOutSince(back, record.checkedOutAt);

/** Which of the pieces out without a number a free one was, as a group; null: it was on the shelf. */
function groupOf(change: StockChange, item: StockItem, piece: Unit, recordId: number | null, before: Before): Group | null {
    const { db, t } = change;
    if (recordId !== null && recordId !== 0) return namedGroup(change, item, openGroups(db, item.id), recordId);
    if (recordId === 0) {
        if (before.available < 1 && before.groups.some(groupWithout)) throw notOnShelf(change, item, piece);
        return null;
    }
    const found = before.free.get(piece.id)!.meant;
    if (found.length === 0) return null;
    if (before.available >= 1 || found.length > 1)
        throw new Refused(t('Some pieces of {0} are out without a serial number. Choose where S/N {1} was.', item.name, piece.serialNumber));
    return leftOf(change, item.id, found[0]!);
}

/**
 * The record of a group that becomes the one of the piece: the oldest that began after the piece came back, if any. One that
 * is about a piece whose number was removed is the last choice, as it is all that says where that piece is. The free pieces
 * of later rows that mean the same group each need one too: those that came back last have the fewest records to choose from
 * and come first, so that none is left without because of the order of the rows.
 */
function linkIn(change: StockChange, item: StockItem, piece: Unit, { records }: Group, before: Before, later: readonly number[]): RecordRow {
    const order = [...records.filter((r) => r.unit === null), ...records.filter((r) => r.unit !== null)];
    const was = before.groups.find((g) => g.records.some((r) => r.id === records[0]!.id)), left = new Map(order.map((r) => [r.id, r.quantity]));
    const others = later.filter((id) => was !== undefined && before.free.get(id)?.meant.includes(was));
    const wanting = [piece.id, ...others].map((id) => ({ id, back: before.free.get(id)!.back }))
        .sort((a, b) => (a.back === b.back ? 0 : (a.back ?? '') > (b.back ?? '') ? -1 : 1));
    for (const { id, back } of wanting) {
        const record = order.find((r) => left.get(r.id)! > 0 && fits(back, r));
        if (id === piece.id) return linkUnit(change, item, record ?? order.find((r) => fits(back, r)) ?? order[0]!, id);
        if (record !== undefined) left.set(record.id, left.get(record.id)! - 1);
    }
    throw new RangeError(`no record for piece ${piece.id}`);
}

/** Back, into check or onto a shelf (null: where it belongs); the kit checkout the piece came back from, if any. */
export function returnUnit(change: StockChange, item: StockItem, row: UnitRow, place: Place | null, check: boolean, before: Before | null,
    later: readonly number[]): number | null {
    const { db, t } = change, piece = pieceIn(change, item, row), open = openRecordOf(db, piece.id);
    // Lost, or somewhere else than the row says
    if (open !== null && (open.isLost || (row.recordId !== null && row.recordId !== open.id))) refuseUnlessFree(change, piece);
    // An item with an active piece has a Before, so none is missing here
    const group = open === null ? groupOf(change, item, piece, row.recordId, before!) : null;
    const record = group === null ? open : linkIn(change, item, piece, group, before!, later);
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
