// A row of a scanned list that is about one piece with a serial number (#10). What it does follows from where the piece is:
//   free     to a person, into check, or onto a shelf of its own
//   out      back; from there into check, or onto a shelf of its own
//   in check to another check place, or released; also onto a shelf of its own
//   installed   out of the machine (#11), like one that is out; not to a person
//   lost     refused, as only Admin and Manager say that something was found
// A free piece may be one of those that are out without a number. Then the record it was on becomes that of the piece first; never
// unasked that of a part that stays with a client. Into a machine (move-install.ts) it goes from wherever it is, unless it is lost.
//
// The rows of a list say what the page saw before any of them was booked. So what a row means follows from the item as it was
// then (Before), not from the rows before it: neither what they brought back nor what they put into check counts, and parts stay
// with a client or not as the machine they are in was with one then.
import { Refused, type StockChange } from './change.ts';
import { groupWithout, intoCheck, namedGroup, openGroups, tooMany, type Group } from './check.ts';
import { marksOf } from './check-places.ts';
import type { RecordRow } from './dto.ts';
import { refuseCircle } from './install.ts';
import { setUnitPlace, type Place } from './item-location.ts';
import { availableOf, itemById, type StockItem } from './item-row.ts';
import { REUSABLE } from './items.ts';
import { sameMachine, type Machine, type Where } from './machines.ts';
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
    readonly at: Where;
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

/** The groups a row can mean without naming one: those that stay with a client only when nothing else is out and nothing on the shelf. Then it asks. */
function unnamed(groups: readonly Group[], available: number): readonly Group[] {
    const others = groups.filter((g) => !g.stays);
    return others.length > 0 || available >= 1 ? others : groups;
}

/** null: the item has no piece with a serial number, and its rows are booked one after the other, as ever. */
export function beforeList({ db }: StockChange, itemId: number, rows: PieceRows, at: Where): Before | null {
    const item = itemById(db, itemId);
    if (item === null || pieceCounts(db, item) === null) return null;
    const available = availableOf(item), groups = openGroups(db, itemId, at), without = groups.filter(groupWithout), free = new Map<number, FreePiece>();
    for (const { unitId, recordId } of rows) {
        const piece = unitId === null ? null : unitById(db, unitId);
        if (piece === null || openRecordOf(db, piece.id) !== null) continue;
        const back = lastBack(db, piece.id), mayBeIn = (g: Group): boolean => g.records.some((r) => fits(back, r));
        free.set(piece.id, { back, meant: recordId !== null ? without.filter((g) => g.records.some((r) => r.id === recordId))
            : available >= 1 && !maybeOut(db, piece) ? [] : unnamed(without.filter(mayBeIn), available) });
    }
    return { available, groups, at, free };
}

/** The pieces on the shelf that were there before the list; those its rows brought back do not count. */
export const onShelf = (before: Before | null, item: StockItem): number => Math.min(before?.available ?? Infinity, availableOf(item));

/** The numbered piece whose open record this was before the list, if any. */
export const pieceOn = (before: Before | null, recordId: number | null): number | null =>
    before?.groups.find((g) => g.unit !== null && g.records[0]!.id === recordId)?.unit!.id ?? null;

/** A group without a number as the rows before have left it; refused when they have used all of it. */
function leftOf(change: StockChange, itemId: number, was: Group, at: Where): Group {
    const left = openGroups(change.db, itemId, at).find((g) => groupWithout(g)
        && (was.mark !== null ? g.mark !== null && g.mark.id === was.mark.id
            : was.machine !== null ? sameMachine(g.machine, was.machine) && g.stays === was.stays : g.records[0]!.id === was.records[0]!.id));
    if (left === undefined) throw tooMany(change, was);
    return left;
}

/**
 * The open record a row names. In check or in a machine it stands for its whole group, which other rows of the list may name by the same
 * record: if one of them has used it, this is the oldest that is left.
 */
export function stillOpen(change: StockChange, before: Before | null, itemId: number, recordId: number | null): number | null {
    const was = before?.groups.find((g) => g.records.some((r) => r.id === recordId));
    if (before === null || was === undefined || (was.mark === null && was.machine === null) || !groupWithout(was)) return recordId;
    const { records } = leftOf(change, itemId, was, before.at);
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
    if (recordId !== null && recordId !== 0) return namedGroup(change, item, openGroups(db, item.id, before.at), recordId);
    if (recordId === 0) {
        if (before.available < 1 && before.groups.some(groupWithout)) throw notOnShelf(change, item, piece);
        return null;
    }
    const found = before.free.get(piece.id)!.meant;
    if (found.length === 0) return null;
    if (before.available >= 1 || found.length > 1 || found[0]!.stays)
        throw new Refused(t('Some pieces of {0} are out without a serial number. Choose where S/N {1} was.', item.name, piece.serialNumber));
    return leftOf(change, item.id, found[0]!, before.at);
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
            return intoCheck(change, item, { records: [], mark: null, machine: null, quantity: 1, unit: piece }, place);
        }
        const mark = marksOf(db, item.id).get(record.id) ?? null;
        if (mark?.id === place.id) throw new Refused(t('{0} is already in check at {1}.', what, place.name));
        return intoCheck(change, item, { records: [record], mark, machine: record.installedIn, quantity: 1, unit: record.unit }, place);
    }

    if (record !== null) checkIn(change, record.id, null); // or released or taken out
    else if (place === null) throw new Refused(t('{0} is not checked out. Scan a shelf or enter who gets it.', what));
    // Only this piece: the others stay where they are
    if (place !== null) setUnitPlace(change, item.id, piece.id, place.id);
    return record?.kitCheckoutId ?? null;
}

/** The only group without a number a free piece can be from when nothing is on the shelf; null: there is none. */
function onlyGroup(change: StockChange, item: StockItem, piece: Unit, machine: Machine, before: Before): Group | null {
    const { back } = before.free.get(piece.id)!, found = before.groups.filter((g) => groupWithout(g) && g.records.some((r) => fits(back, r)));
    const others = found.filter((g) => !sameMachine(g.machine, machine.ref)), [only, ...more] = others.filter((g) => !g.stays);
    if (others.length === 0) return found[0] ?? null;
    if (only === undefined || more.length > 0)
        throw new Refused(change.t('Some pieces of {0} are out without a serial number. Choose where S/N {1} was.', item.name, piece.serialNumber));
    return leftOf(change, item.id, only, before.at);
}

/**
 * The piece of a row that goes into a machine, and the open record it comes from (null: the shelf). Nobody is asked while that is
 * known: a free piece is on the shelf as long as something of its item is there. Else it is one of those out without a number.
 */
export function pieceToInstall(change: StockChange, item: StockItem, row: UnitRow, machine: Machine, before: Before | null,
    later: readonly number[]): { readonly piece: Unit; readonly record: RecordRow | null } {
    const { db } = change, piece = pieceIn(change, item, row), open = openRecordOf(db, piece.id), what = itemText(item, { unit: piece });
    const already = (): Refused => new Refused(change.t('{0} is already installed in {1}.', what, machine.text));
    refuseCircle(change, piece.id, what, machine);
    if (open !== null) {
        if (!open.isLost && sameMachine(open.installedIn, machine.ref)) throw already();
        // Lost, or somewhere else than the row says
        if (open.isLost || (row.recordId !== null && row.recordId !== open.id)) refuseUnlessFree(change, piece);
        return { piece, record: open };
    }
    // An item with an active piece has a Before
    const group = row.recordId !== null ? groupOf(change, item, piece, row.recordId, before!)
        : availableOf(item) >= 1 ? null : onlyGroup(change, item, piece, machine, before!);
    if (group === null) return { piece: refuseUnlessTakeable(change, item, piece), record: null };
    if (sameMachine(group.machine, machine.ref)) throw already();
    return { piece, record: linkIn(change, item, piece, group, before!, later) };
}
