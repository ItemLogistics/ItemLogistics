// A row of a scanned list that is about one piece with a serial number (#10). What it does follows from where the piece is:
//   free     to a person, into check, or onto a shelf of its own
//   out      back; from there into check, or onto a shelf of its own
//   in check to another check place, or released; also onto a shelf of its own
//   installed   out of the machine (#11), like one that is out; not to a person
//   lost     refused, as only Admin and Manager say that something was found
// A free piece may be one of those that are out without a number. Then the record it was on becomes that of the piece first. Where it
// was is asked unless it is certain (unit-places.ts), and always when it would be a part that stays with a client. Into a machine
// (move-install.ts) it goes from wherever it is, unless it is lost.
//
// The rows of a list say what the page saw before any of them was booked. So what a row means follows from the item as it was
// then (Before), not from the rows before it: neither what they brought back nor what they put into check counts, and parts stay
// with a client or not as the machine they are in was with one then.
import { Refused, type StockChange } from './change.ts';
import { intoCheck, namedGroup, tooMany } from './check.ts';
import { isMarked, marksOf, sameMark } from './check-places.ts';
import type { RecordRow } from './dto.ts';
import { groupWithout, openGroups, recordFor, type Group } from './groups.ts';
import { refuseCircle } from './install.ts';
import { setUnitPlace, type Place } from './item-location.ts';
import { availableOf, itemById, type StockItem } from './item-row.ts';
import { REUSABLE } from './items.ts';
import { sameMachine, type Machine, type Where } from './machines.ts';
import { checkIn, checkOut } from './records.ts';
import { cannotBe, FreePlaces, type Possible } from './unit-places.ts';
import { linkUnit, notOnShelf, pieceOf, refuseSetAside, refuseUnlessFree, refuseUnlessOnShelf, refuseUnlessTakeable, setAsideIn, whereWas } from './unit-write.ts';
import { itemText, lastBack, openRecordOf, pieceCounts, stillOutSince, type Unit } from './units.ts';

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
    /** The pieces of the list by their Id, as far as they are free. */
    readonly free: ReadonlyMap<number, FreePiece>;
    /**
     * The first piece whose row names a record, when these cannot all be those of the pieces: another numbered piece would be nowhere.
     * It is asked for when every row is booked, so that a row that is refused anyway still says why.
     */
    readonly wrong: number | null;
}

interface FreePiece {
    /** Every place it can have been at, with what the rows of the list say */
    readonly can: Possible;
    /** The groups of these records */
    readonly groups: readonly Group[];
    /** The record that becomes that of the piece, when its row names the group or it can only be from one. */
    readonly record: number | null;
}

/** A row of a list, as far as it says which pieces it means. */
export interface PieceRow {
    readonly unitId: number | null;
    readonly recordId: number | null;
    readonly quantity: number;
}

/**
 * null: the item has no piece with a serial number, and its rows are booked one after the other, as ever. byCount: a row without a
 * number that names the shelf takes as many from there as it says.
 */
export function beforeList({ db }: StockChange, itemId: number, rows: readonly PieceRow[], at: Where, byCount: boolean): Before | null {
    const item = itemById(db, itemId);
    if (item === null || pieceCounts(db, item) === null) return null;
    const groups = openGroups(db, itemId, at), without = groups.filter(groupWithout), free = new Map<number, FreePiece>();
    const groupOf = new Map(without.flatMap((g) => g.records.map((r) => [r.id, g])));
    const named = new Map<number, readonly number[]>(), taken = new Map<number, number>(), listed = new Set<number>();
    for (const { unitId, recordId, quantity } of rows) {
        const records = recordId === null ? undefined : groupOf.get(recordId)?.records;
        if (unitId === null) {
            // Which of several records its pieces are from does not matter to anybody, so there nothing is known
            const from = recordId === 0 && byCount ? 0 : records?.length === 1 ? recordId : null;
            if (from !== null) taken.set(from, (taken.get(from) ?? 0) + quantity);
            continue;
        }
        listed.add(unitId);
        if (recordId === 0) named.set(unitId, []);
        else if (records !== undefined) named.set(unitId, records.map((r) => r.id));
    }
    const places = new FreePlaces(db, item, { listed, at: named, taken });
    // When a name cannot be right, the list is refused in the end (move.ts). Until then no other piece is asked about because of it
    const onRecords = new Map([...named].filter(([, ids]) => ids.length > 0)), isWrong = cannotBe(db, item, places, { listed, at: onRecords });
    const others = isWrong ? new FreePlaces(db, item, { listed, at: new Map([...named].filter(([, ids]) => ids.length === 0)), taken }) : places;
    const found = [...listed].sort((a, b) => a - b).map((id) => {
        const can = (onRecords.has(id) ? places : others).of(id);
        return { id, can, groups: [...new Set(can.records.map((record) => groupOf.get(record)!))] };
    });
    // In the order of the pieces, so that it is the same whatever the order of the rows
    const names = new Map(rows.map(({ unitId, recordId }) => [unitId, recordId]));
    for (const { id, can, groups: of } of found) {
        const group = of.length === 1 && !can.there && can.lost.length === 0 ? of[0]!.records : [];
        free.set(id, { can, groups: of, record: recordFor(places, id, can, group, names.get(id) ?? null) });
    }
    const [first = null] = onRecords.keys();
    return { available: availableOf(item), groups, at, free, wrong: isWrong ? first : null };
}

/**
 * The rows in the order they are booked in, by their index. While something of an item is out without a number, its rows about a piece
 * come first, as beforeList has found where each was. Then come those without a number, the ones that say the most before the others:
 * only then it is known how many of the pieces on the shelf have none. So it does not matter how they were scanned.
 */
export function bookingOrder(rows: readonly (PieceRow & { readonly itemId: number })[], items: ReadonlyMap<number, Before | null>): number[] {
    const order = rows.map((_, i) => i), rank = ({ unitId, recordId }: PieceRow): number => (unitId !== null ? 0 : recordId === null ? 3 : recordId === 0 ? 2 : 1);
    for (const [item, before] of items) {
        const turns = order.filter((i) => rows[i]!.itemId === item);
        if (before === null || !before.groups.some(groupWithout) || !turns.some((i) => rows[i]!.unitId !== null)) continue;
        const sorted = [...turns].sort((a, b) => rank(rows[a]!) - rank(rows[b]!)
            || (rows[a]!.unitId !== null ? 0 : (rows[a]!.recordId ?? 0) - (rows[b]!.recordId ?? 0) || rows[a]!.quantity - rows[b]!.quantity));
        turns.forEach((turn, k) => void (order[turn] = sorted[k]!));
    }
    return order;
}

/** The pieces on the shelf that were there before the list; those its rows brought back do not count. */
export const onShelf = (before: Before | null, item: StockItem): number => Math.min(before?.available ?? Infinity, availableOf(item));

/** The numbered piece whose open record this was before the list, if any. */
export const pieceOn = (before: Before | null, recordId: number | null): number | null =>
    before?.groups.find((g) => g.unit !== null && g.records[0]!.id === recordId)?.unit!.id ?? null;

/** A group without a number as the rows before have left it; refused when they have used all of it. */
function leftOf(change: StockChange, itemId: number, was: Group, at: Where): Group {
    const left = openGroups(change.db, itemId, at).find((g) => groupWithout(g)
        && (was.mark !== null ? g.mark !== null && sameMark(g.mark, was.mark)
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
    readonly serviceId: number | null;
}

/** The piece of a row; refused when there is none, or the row wants more than this one. */
function pieceIn(change: StockChange, item: StockItem, row: UnitRow): Unit {
    const { t } = change;
    if (row.quantity !== 1) throw new Refused(t('The quantity of a piece with a serial number is always 1.'));
    if (item.type !== REUSABLE) throw new Refused(t('This serial number no longer exists.'));
    return pieceOf(change, item.id, row.unitId);
}

export function takeUnit(change: StockChange, item: StockItem, row: UnitRow, { person, clientId, jobNumber, serviceId }: Taker, before: Before | null): void {
    const { id } = pieceIn(change, item, row);
    checkOut(change, { itemId: item.id, checkedOutBy: person, quantity: 1, notes: null, clientId, jobNumber, unitId: id, recordId: row.recordId, serviceId },
        before?.free.get(id)?.can);
}

/** Whether a free piece can be the one of a record: it did not come back since the loan began. */
const fits = (back: string | null, record: RecordRow): boolean => stillOutSince(back, record.checkedOutAt);

/** Which of the pieces out without a number a free one was, as a group; null: it was on the shelf. into: the machine it goes into. */
function groupOf(change: StockChange, item: StockItem, piece: Unit, recordId: number | null, before: Before, into: Machine | null = null): Group | null {
    if (recordId === 0) {
        if (before.available < 1 && before.groups.some(groupWithout)) throw notOnShelf(change, item, piece);
        return null;
    }
    if (recordId !== null) return namedGroup(change, item, openGroups(change.db, item.id, before.at), recordId);
    const { can, groups } = before.free.get(piece.id)!, [group] = groups;
    // It is in there for certain, also when it is one of those that stay or one of those that come back
    if (into !== null && group !== undefined && !can.there && can.lost.length === 0 && groups.every((g) => sameMachine(g.machine, into.ref))) return group;
    if (groups.length + Number(can.there) + Number(can.lost.length > 0) > 1) throw whereWas(change, item, piece);
    if (can.lost.length > 0) throw new Refused(change.t('S/N {0} is marked as lost. Mark it as found first.', piece.serialNumber));
    if (group === undefined) return null;
    if (group.mark?.order !== undefined) throw setAsideIn(change, itemText(item, { unit: piece }), group.mark.order);
    if (group.stays) throw whereWas(change, item, piece);
    return leftOf(change, item.id, group, before.at);
}

/** The record of a group that becomes the one of the piece: that which was found for it before the list (beforeList), else the one it names. */
function recordIn({ db }: StockChange, piece: Unit, { records }: Group, recordId: number | null, before: Before): RecordRow {
    const { record } = before.free.get(piece.id)!, back = lastBack(db, piece.id), fit = records.filter((r) => fits(back, r));
    return records.find((r) => r.id === record) ?? fit.find((r) => r.id === recordId) ?? fit[0] ?? records[0]!;
}

/** It gets the piece. */
export const linkIn = (change: StockChange, item: StockItem, piece: Unit, group: Group, recordId: number | null, before: Before): RecordRow =>
    linkUnit(change, item, recordIn(change, piece, group, recordId, before), piece.id);

/**
 * The record a row about a piece will take back from a person or out of a machine, before anything of the list is booked: that of the piece, or the one
 * without a number it is on. null: it comes from the shelf or a check, or the booking will ask or refuse. into: the machine it goes into.
 */
export function returnOf(change: StockChange, item: StockItem, piece: Unit, recordId: number | null, before: Before | null, into: Machine | null): RecordRow | null {
    const open = openRecordOf(change.db, piece.id);
    if (open !== null) return open.isLost || (recordId !== null && recordId !== open.id) || isMarked(change.db, open.id) ? null : open;
    if (before === null || !before.free.has(piece.id)) return null;
    try {
        const group = groupOf(change, item, piece, recordId, before, into);
        return group === null || group.mark !== null ? null : recordIn(change, piece, group, recordId, before);
    } catch (error) {
        // Only what the booking says itself, which reads and writes nothing here that ends the change
        if (error instanceof Refused) return null;
        throw error;
    }
}

/** Back, into check or onto a shelf (null: where it belongs); the kit checkout the piece came back from, if any. */
export function returnUnit(change: StockChange, item: StockItem, row: UnitRow, place: Place | null, check: boolean, before: Before | null): number | null {
    const { db, t } = change, piece = pieceIn(change, item, row), open = openRecordOf(db, piece.id);
    // Lost, or somewhere else than the row says
    if (open !== null && (open.isLost || (row.recordId !== null && row.recordId !== open.id))) refuseUnlessFree(change, piece);
    if (open !== null) refuseSetAside(change, item, open);
    // An item with an active piece has a Before, so none is missing here
    const group = open === null ? groupOf(change, item, piece, row.recordId, before!) : null;
    const record = group === null ? open : linkIn(change, item, piece, group, row.recordId, before!);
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

const alreadyIn = ({ t }: StockChange, what: string, machine: Machine): Refused => new Refused(t('{0} is already installed in {1}.', what, machine.text));

/** The open record of a piece that goes into a machine; null: it has none. Refused when it cannot go in from there, or that machine is inside it. */
function openToInstall(change: StockChange, item: StockItem, piece: Unit, recordId: number | null, machine: Machine): RecordRow | null {
    const open = openRecordOf(change.db, piece.id), what = itemText(item, { unit: piece });
    refuseCircle(change, piece.id, what, machine);
    if (open === null) return null;
    if (!open.isLost && sameMachine(open.installedIn, machine.ref)) throw alreadyIn(change, what, machine);
    // Lost, or somewhere else than the row says
    if (open.isLost || (recordId !== null && recordId !== open.id)) refuseUnlessFree(change, piece);
    refuseSetAside(change, item, open);
    return open;
}

/** Whether the booking will refuse to install a piece because of where it is, or where the machine is. record: what returnOf found for it. */
export function cannotInstall(change: StockChange, item: StockItem, piece: Unit, recordId: number | null, record: RecordRow | null, machine: Machine): boolean {
    if (record !== null && sameMachine(record.installedIn, machine.ref)) return true;
    try {
        openToInstall(change, item, piece, recordId, machine);
        return false;
    } catch (error) {
        if (error instanceof Refused) return true;
        throw error;
    }
}

/** A piece that goes into a machine, with its open record. */
export interface Part { readonly piece: Unit; readonly open: RecordRow | null }

/** The piece of a row that goes into a machine; refused when it is known already that it cannot. */
export function partOf(change: StockChange, item: StockItem, row: UnitRow, machine: Machine): Part {
    const piece = pieceIn(change, item, row);
    return { piece, open: openToInstall(change, item, piece, row.recordId, machine) };
}

/** The same with the open record it comes from (null: the shelf), which is now that of the piece. */
export function pieceToInstall(change: StockChange, item: StockItem, row: UnitRow, { piece, open }: Part, machine: Machine, before: Before | null): { readonly piece: Unit; readonly record: RecordRow | null } {
    if (open !== null) return { piece, record: open };
    // An item with an active piece has a Before
    const group = groupOf(change, item, piece, row.recordId, before!, machine);
    if (group === null) return { piece: refuseUnlessTakeable(change, item, piece), record: null };
    if (sameMachine(group.machine, machine.ref)) throw alreadyIn(change, itemText(item, { unit: piece }), machine);
    return { piece, record: linkIn(change, item, piece, group, row.recordId, before!) };
}

/**
 * One piece gets another shelf, where it belongs from now on. That also says that a free one is on none of the checkouts without a
 * number, so it must be certain: else it is asked for, and answered in a list, which takes the piece back too. What is set aside in a prepared
 * order stays there until that is over.
 */
export function moveUnit(change: StockChange, itemId: number, unitId: number, locationId: number): void {
    const item = itemById(change.db, itemId), piece = item === null ? null : pieceOf(change, item.id, unitId);
    if (item !== null && piece !== null) {
        const open = openRecordOf(change.db, piece.id);
        if (open === null) refuseUnlessOnShelf(change, item, piece, null, new FreePlaces(change.db, item).of(piece.id));
        else refuseSetAside(change, item, open);
    }
    setUnitPlace(change, itemId, unitId, locationId);
}
