// Pieces leave the inventory for good (#65 step 10, #455): what is lost (writeOff), and what is known to be of no use any more, without
// calling it lost (writeOffInCheck, writeOffFromShelf). They leave the quantity, the record is closed for good, and a numbered piece leaves
// with its number.
//
// What was not lost is written off where it is: in check, or a free piece with a number from the shelf. Whoever has a piece brings it back
// first, and a part comes out of its machine first. Such a record ends when it is written off (isDirect in dto.ts), and nobody is named on
// it: one from check says the check place as before, one from the shelf is made here, for nobody.
import { int, run } from '../db/db.ts';
import type { Json } from '../lib/dotnet-json.ts';
import { Question, Refused, type StockChange } from './change.ts';
import { isMarked } from './check-places.ts';
import { tooMany } from './check.ts';
import type { RecordRow, RecordUnit } from './dto.ts';
import { groupOf, takeFrom } from './groups.ts';
import { refuseFilled } from './install.ts';
import { itemById, type StockItem } from './item-row.ts';
import { int32, REUSABLE } from './items.ts';
import { machineText } from './machines.ts';
import { insertRecord } from './record-rows.ts';
import { asOne, atLeastOne, bookEach, itemOr, openRecord, recordEvent, reusableOf, type Booked } from './records.ts';
import { allFit, FreePlaces } from './unit-places.ts';
import { linkNamed, pieceOf, refuseSetAside, refuseUnlessOnShelf, retire } from './unit-write.ts';
import { cameBackSince, freeAndAvailable, freePieces, hasPiece, itemText, openRecordOf, pieceCounts, unitsOf, type Unit } from './units.ts';

/**
 * The free numbered pieces a record without a number can be about: first those that by the bookings can be on it, or on
 * another one of its group, then the others, as a piece is also taken by its SKU. Each in the order of their numbers.
 */
function piecesFor(change: StockChange, item: StockItem, record: RecordRow): RecordUnit[] {
    const { db } = change, free = new Set(freePieces(db, item.id).map(({ id }) => id));
    if (free.size === 0) return [];
    const { records } = groupOf(db, record), group = new Set(records.map(({ id }) => id));
    // One that came back since cannot be what is in check still (linkUnit). What is lost must get its piece, whenever that came back
    const since = records.map(({ checkedOutAt }) => checkedOutAt).reduce((a, b) => (a > b ? a : b));
    const pieces = unitsOf(db, item.id).filter(({ id }) => free.has(id) && (record.isLost || !cameBackSince(db, id, since))).map(({ id, serialNumber }) => ({ id, serialNumber }));
    const places = new FreePlaces(db, item);
    const likely = new Set(pieces.filter(({ id }) => { const { records: open, lost } = places.of(id); return [...open, ...lost].some((at) => group.has(at)); }));
    return [...likely, ...pieces.filter((piece) => !likely.has(piece))];
}

/** What is asked, and what is said when a number must be named. */
interface Asks { readonly may: string; readonly must: string }

/**
 * Pieces of a record are given up. A numbered one leaves with its number, but not while parts are installed in it (#11). If the record names
 * no piece and one with a number may be it, it is asked first which it is, or its number would stay in the list. unitId: that piece, which
 * then leaves alone; 0: none of these, or nobody knows; null: nobody said it. 0 is refused when a numbered piece can only be one of these.
 * quantity: how many go when no piece is named. book: what is written then; known: the record names its piece.
 */
function giveUp(change: StockChange, item: StockItem, record: RecordRow, unitId: number | null, quantity: number, asks: Asks, book: (record: RecordRow, known: boolean) => Booked): Booked {
    const { db, t } = change;
    let old = record, known = hasPiece(db, old.id);
    if (unitId === 0 && known) throw new Refused(t('This checkout already has a serial number.'));
    if (unitId !== null && unitId !== 0 && !(known && old.unit!.id === unitId)) [old, known] = [linkNamed(change, item, old, unitId), true];
    // Else more pieces would have a serial number than there are (#10)
    const pieces = pieceCounts(db, item);
    if (known) refuseFilled(change, { kind: 'own', id: old.unit!.id });
    const offered = known ? [] : piecesFor(change, item, old);
    const which = (): Refused => (offered.length === 0 ? new Refused(asks.must) : new Question(asks.must, 'which', undefined, undefined, { pieces: offered, must: true }));
    if (pieces !== null && item.quantity - quantity < pieces.active && !known) throw which();
    const fitted = pieces !== null && !known && allFit(db, item), booked = book(old, known);
    if (fitted && !allFit(db, itemOr(change, item.id))) throw which();
    // Asked only now, when it is certain whether 0 is an answer: what was booked above is taken back with the question
    if (offered.length > 0 && unitId === null) throw new Question(asks.may, 'which', undefined, undefined, { pieces: offered, must: false });
    return booked;
}

/** Lost pieces are given up. unitId: as for giveUp. */
export function writeOff(change: StockChange, recordId: number, notes: string | null, unitId: number | null = null): Booked {
    const { db, t } = change, old = openRecord(change, recordId);
    if (!old.isLost) {
        const item = itemById(db, old.itemId);
        if (item !== null) refuseSetAside(change, item, old);
        throw new Refused(t('This item is not marked lost.'));
    }
    const item = reusableOf(change, old);
    return giveUp(change, item, old, unitId, old.quantity, {
        may: t("The lost piece may have a serial number. Say first which one it was. With 'None of these, or not known' all serial numbers stay in the list."),
        must: t('This cannot be written off without a serial number: more pieces would have one than are left. Say first which piece was lost.'),
    }, (record, known) => bookEach(change, item, record, notes, (now, one, note) => writeOffOne(change, now, one, note, known)));
}

function writeOffOne(change: StockChange, item: StockItem, old: RecordRow, notes: string | null, known: boolean): RecordRow {
    const record = { ...old, isLost: false, writtenOffAt: change.at, writtenOffBy: change.actor.username, notes: notes ?? old.notes };
    run(change.db, 'UPDATE "CheckoutRecords" SET "IsLost" = 0, "WrittenOffAt" = ?, "WrittenOffBy" = ?, "Notes" = ? WHERE "Id" = ?',
        record.writtenOffAt, record.writtenOffBy, record.notes, int(record.id));
    if (known) retire(change, old.unit!.id, true);
    const quantity = Math.max(0, item.quantity - record.quantity);
    run(change.db, 'UPDATE "InventoryItems" SET "LostCount" = ?, "Quantity" = ?, "UpdatedAt" = ? WHERE "Id" = ?',
        int(int32(Math.max(0, item.lost - record.quantity), 'LostCount')), int(quantity), change.at, int(item.id));
    change.log('WriteOff', item.id, `${record.quantity}x '${itemText(item, record)}' written off (lost by '${record.checkedOutBy}'), quantity is now ${quantity}`);
    recordEvent(change, 'item.writtenoff', item, record, quantity);
    return record;
}

/** What left without being lost goes out of the quantity, and to the webhooks. checkedOut: the pieces that are out then. The answer is the quantity that is left. */
function leave(change: StockChange, item: StockItem, record: RecordRow, checkedOut: number, more: { readonly [key: string]: Json } = {}): number {
    const quantity = Math.max(0, item.quantity - record.quantity);
    run(change.db, 'UPDATE "InventoryItems" SET "CheckedOutCount" = ?, "Quantity" = ?, "UpdatedAt" = ? WHERE "Id" = ?',
        int(int32(Math.max(0, checkedOut), 'CheckedOutCount')), int(quantity), change.at, int(item.id));
    recordEvent(change, 'item.writtenoff', item, record, quantity, { direct: true, ...more });
    return quantity;
}

export interface FromCheck {
    /** Any record of the pieces in one check place (groups.ts). */
    readonly recordId: number;
    readonly quantity: number;
    readonly notes: string | null;
    /** As for giveUp. With a piece the quantity is 1. */
    readonly unitId?: number | null;
    /** What the page showed: the check place by Id, null when that location is gone, and how many pieces are in check there with that record. */
    readonly placeId: number | null;
    readonly inCheck: number;
}

/** Pieces in check are written off, all or some of them. Refused when they are not there any more as the page showed them: so the same request twice books once. */
export function writeOffInCheck(change: StockChange, { recordId, quantity, notes, unitId = null, placeId, inCheck }: FromCheck): Booked {
    const { db, t } = change, old = openRecord(change, recordId);
    atLeastOne(change, quantity);
    if (old.isLost) throw new Refused(t('This item is already marked lost.'));
    if (old.checkedInAt !== null) throw new Refused(t('This item is already checked in.'));
    const item = reusableOf(change, old), group = groupOf(db, old), { mark } = group;
    refuseSetAside(change, item, old);
    if (mark === null) {
        const machine = machineText(db, old);
        throw new Refused(machine === null ? t('{0} is checked out to {1}. It has to come back before it can be written off.', itemText(item, old), old.checkedOutBy)
            : t('{0} is installed in {1}. It has to be taken out before it can be written off.', itemText(item, old), machine));
    }
    if (mark.id !== placeId || group.quantity !== inCheck) throw new Refused(t('What is in check of {0} has changed in the meantime. Look at it again, then write it off.', item.name));
    if (quantity > group.quantity) throw tooMany(change, group);
    if (unitId !== null && unitId !== 0 && quantity !== 1) throw new Refused(t('The quantity of a piece with a serial number is always 1.'));
    return giveUp(change, item, old, unitId, quantity, {
        may: t("What is written off may have a serial number. Say first which one it is. With 'None of these, or not known' all serial numbers stay in the list."),
        must: t('This cannot be written off without a serial number: more pieces would have one than are left. Say first which piece it is.'),
    }, (record, known) => {
        const ended = takeFrom(change, item, groupOf(db, record), quantity, record.id).map((one) => {
            const done = { ...one, checkedInAt: change.at, writtenOffAt: change.at, writtenOffBy: change.actor.username, notes: notes ?? one.notes };
            run(db, 'UPDATE "CheckoutRecords" SET "CheckedInAt" = ?, "WrittenOffAt" = ?, "WrittenOffBy" = ?, "Notes" = ? WHERE "Id" = ?',
                done.checkedInAt, done.writtenOffAt, done.writtenOffBy, done.notes, int(done.id));
            return done;
        });
        if (known) retire(change, record.unit!.id, true);
        const gone = asOne(ended), left = leave(change, item, gone, item.checkedOut - quantity, { inCheck: mark.name });
        change.log('WriteOff', item.id, `${gone.quantity}x '${itemText(item, gone)}' written off from check${mark.name === null ? '' : ` at '${mark.name}'`}, quantity is now ${left}`);
        return { record: gone, item };
    });
}

/** Why a piece that is somewhere else than on the shelf cannot be written off from there. */
function refuseUnlessThere(change: StockChange, item: StockItem, { id, serialNumber }: Unit): void {
    const { db, t } = change, record = openRecordOf(db, id);
    if (record === null) return;
    refuseSetAside(change, item, record);
    if (record.isLost) throw new Refused(t('S/N {0} is marked as lost. It is written off with the lost pieces of the item.', serialNumber));
    if (isMarked(db, record.id)) throw new Refused(t('S/N {0} is in check now. Look at it again, then write it off.', serialNumber));
    const machine = machineText(db, record);
    throw new Refused(machine !== null ? t('S/N {0} is installed in {1}. It has to be taken out before it can be written off.', serialNumber, machine)
        : t('S/N {0} is checked out to {1}. It has to come back before it can be written off.', serialNumber, record.checkedOutBy));
}

/** A free piece with a number is written off. recordId: where it was, as for a checkout. It gets a record of its own, for nobody. */
export function writeOffFromShelf(change: StockChange, { unitId, recordId, notes }: { readonly unitId: number; readonly recordId: number | null; readonly notes: string | null }): Booked {
    const { db, t } = change, piece = pieceOf(change, null, unitId), { id, serialNumber } = piece, item = itemOr(change, piece.itemId);
    if (item.type !== REUSABLE) throw new Refused(t('This serial number no longer exists.'));
    refuseUnlessThere(change, item, piece);
    if (!freeAndAvailable(db, item, piece)) throw new Refused(t('S/N {0} cannot be written off: nothing of {1} is available. What is out with a kit or in maintenance has to come back first.', serialNumber, item.name));
    refuseUnlessOnShelf(change, item, piece, recordId, new FreePlaces(db, item).of(id));
    refuseFilled(change, { kind: 'own', id });
    const record = insertRecord(change, {
        itemId: item.id, checkedOutBy: '', quantity: 1, checkedOutAt: change.at, checkedInAt: change.at, isLost: false, notes,
        clientId: null, jobNumber: null, writtenOffAt: change.at, writtenOffBy: change.actor.username, kitCheckoutId: null, unit: { id, serialNumber }, installedIn: null, comesBack: null, installedFor: null, serviceId: null,
    });
    retire(change, id, true);
    const quantity = leave(change, item, record, item.checkedOut);
    change.log('WriteOff', item.id, `${record.quantity}x '${itemText(item, record)}' written off from the shelf, quantity is now ${quantity}`);
    return { record, item };
}
