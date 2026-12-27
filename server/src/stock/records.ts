// Bookings of the pieces people take and bring back (#65 step 10), with the rules of the .NET app's CheckoutService: the
// order of the checks (the first refusal is the answer), the log details and the messages. Every function runs in a
// stock change (change.ts) and answers with the record as it is stored now, and its item.
//
// The counters of an item follow its records: CheckedOutCount is the sum of the open ones, LostCount that of the lost
// ones, and a piece written off leaves the quantity. A record's IsLost, CheckedInAt and WrittenOffAt say which it is.
// A record in check (check-places.ts) is booked like any other; only its return is a release without a message. So is one of a
// part in a machine (#11, machines.ts): its return takes the part out. Its messages say who did it and name the machine as it
// is called now. For a webhook the machine is who has the part, always with the name it had when the part went in: so all events
// of a record name the same holder, as those of a loan do, and whoever counts along stays right.
//
// A record can be about one piece with a serial number (#10, units.ts). It is booked like any other; its messages and log
// lines name the piece.
//
// Nobody can tell the records in one check place or machine apart. So a booking of one of them that names no piece ends as many pieces of
// that place on the records no numbered piece needs (groups.ts), and the answer is what it ended: mostly one record, with its own
// quantity and note.
import { get, int, run } from '../db/db.ts';
import type { Json } from '../lib/dotnet-json.ts';
import { findBorrower, jobNumber, jobSuffix } from './borrower.ts';
import { Question, Refused, type StockChange } from './change.ts';
import { CHECK_LOG, isMarked, marksOf } from './check-places.ts';
import { RECORD_COLUMNS, recordRow, type RecordRow, type RecordUnit } from './dto.ts';
import { groupOf, meantBy } from './groups.ts';
import { availableOf, itemById, type StockItem } from './item-row.ts';
import { int32, REUSABLE } from './items.ts';
import { refuseFilled } from './install.ts';
import { machineText, PART_LOG } from './machines.ts';
import { insertRecord } from './record-rows.ts';
import { allFit, FreePlaces, type Possible } from './unit-places.ts';
import { linkNamed, pieceOf, refuseUnlessOnShelf, refuseUnlessTakeable, retire } from './unit-write.ts';
import { freePieces, hasPiece, itemText, pieceCounts, unitsOf } from './units.ts';

/** A record as a booking left it, and its item with the counters from before. */
export interface Booked {
    readonly record: RecordRow;
    readonly item: StockItem;
    /** Only when a note was written on another record of the check place than the named one: what that had until then, for its way back (reopen.ts). */
    readonly notesBefore?: string | null;
}

export interface CheckOut {
    readonly itemId: number;
    readonly checkedOutBy: string | null;
    readonly quantity: number;
    readonly notes: string | null;
    readonly clientId?: number | null;
    readonly jobNumber?: string | null;
    /** The numbered piece that is taken; without it the pieces have no number. */
    readonly unitId?: number | null;
    /** Where that piece was, when others are out without a number: 0: on the shelf; else on this open record, and is refused. null: nobody said it. */
    readonly recordId?: number | null;
}

/** The item part of a webhook payload; quantity as it is after the change. */
export const itemPayload = (item: Pick<StockItem, 'id' | 'name' | 'sku' | 'quantity'>, quantity = item.quantity): Json =>
    ({ id: item.id, name: item.name, sku: item.sku, quantity });

/** The item, or the refusal every booking gives without it. */
export function itemOr(change: StockChange, id: number): StockItem {
    const item = itemById(change.db, id);
    if (item === null) throw new Refused(change.t('Item not found.'));
    return item;
}

export function atLeastOne(change: StockChange, quantity: number): void {
    if (quantity < 1) throw new Refused(change.t('Quantity must be at least 1.'));
}

/** The record, refused when it was written off, which closes it for good. */
function openRecord(change: StockChange, id: number): RecordRow {
    const row = get(change.db, `SELECT ${RECORD_COLUMNS} FROM "CheckoutRecords" AS "r" WHERE "r"."Id" = ?`, int(id));
    if (row === undefined) throw new Refused(change.t('Checkout record not found.'));
    const record = recordRow(row);
    if (record.writtenOffAt !== null)
        throw new Refused(change.t('This was written off. If it turned up again, raise the quantity of the item.'));
    return record;
}

function reusableOf(change: StockChange, record: RecordRow): StockItem {
    const item = itemOr(change, record.itemId);
    if (item.type !== REUSABLE) throw new Refused(change.t('Expected a reusable item for this checkout record.'));
    return item;
}

/** The pieces of an item that are out, never below 0; a number that would leave the range of an int is an error. */
export function setCheckedOut(change: StockChange, item: StockItem, checkedOut: number): void {
    run(change.db, 'UPDATE "InventoryItems" SET "CheckedOutCount" = ?, "UpdatedAt" = ? WHERE "Id" = ?',
        int(int32(Math.max(0, checkedOut), 'CheckedOutCount')), change.at, int(item.id));
}

/** The pieces that are out and those that are lost, in the same way. */
export function setCounters(change: StockChange, item: StockItem, checkedOut: number, lost: number): void {
    run(change.db, 'UPDATE "InventoryItems" SET "CheckedOutCount" = ?, "LostCount" = ?, "UpdatedAt" = ? WHERE "Id" = ?',
        int(int32(Math.max(0, checkedOut), 'CheckedOutCount')), int(int32(Math.max(0, lost), 'LostCount')), change.at, int(item.id));
}

function recordEvent(change: StockChange, name: string, item: StockItem, record: RecordRow, quantity = item.quantity, more: { readonly [key: string]: Json } = {}): void {
    const { checkedOutBy } = record;
    change.event(name, { item: itemPayload(item, quantity), actor: change.actor.username, checkedOutBy, quantity: record.quantity,
        ...(record.unit === null ? {} : { serialNumber: record.unit.serialNumber }), ...(record.installedIn === null ? {} : { installedIn: checkedOutBy }), ...more });
}

/** Refuses to take more pieces off the shelf than there are, or than there are without a serial number. */
export function refuseUnlessWithout(change: StockChange, item: StockItem, quantity: number): void {
    const { t } = change, available = availableOf(item);
    if (available < quantity) throw new Refused(t('Only {0} available. Cannot check out {1}.', available, quantity));
    const without = pieceCounts(change.db, item)?.withoutNumber ?? quantity;
    if (without >= quantity) return;
    throw new Refused(without === 0 ? t('Every available piece of {0} has a serial number. Scan the serial number.', item.name)
        : t('Only {0} available without a serial number. Scan the serial numbers of the others.', without));
}

/** The piece a checkout names, which must be on the shelf for certain; without one, enough pieces that have no number must be there. */
function pieceToTake(change: StockChange, item: StockItem & { readonly name: string }, { quantity, unitId, recordId = null }: CheckOut, can?: Possible): RecordUnit | null {
    const { t } = change;
    if (unitId !== undefined && unitId !== null) {
        if (quantity !== 1) throw new Refused(t('The quantity of a piece with a serial number is always 1.'));
        const piece = refuseUnlessTakeable(change, item, pieceOf(change, item.id, unitId)), { id, serialNumber } = piece;
        refuseUnlessOnShelf(change, item, piece, recordId, can ?? new FreePlaces(change.db, item).of(id));
        return { id, serialNumber };
    }
    refuseUnlessWithout(change, item, quantity);
    return null;
}

/** Somebody takes pieces of a reusable item, or one piece with a serial number. can: every place that one can be at, when a list has found it. */
export function checkOut(change: StockChange, input: CheckOut, can?: Possible): Booked {
    atLeastOne(change, input.quantity);
    const item = itemOr(change, input.itemId);
    if (item.type !== REUSABLE) throw new Refused(change.t('Only reusable items can be checked out.'));
    const unit = pieceToTake(change, item, input, can);

    const { clientId, name } = findBorrower(change.db, input.clientId ?? null, input.checkedOutBy);
    const job = jobNumber(input.jobNumber);
    const record = insertRecord(change, {
        itemId: item.id, checkedOutBy: name, quantity: input.quantity, checkedOutAt: change.at, checkedInAt: null, isLost: false,
        notes: input.notes, clientId, jobNumber: job, writtenOffAt: null, writtenOffBy: null, kitCheckoutId: null, unit, installedIn: null, comesBack: null, installedFor: null,
    }), what = itemText(item, record);
    setCheckedOut(change, item, item.checkedOut + input.quantity);
    change.log('CheckOut', item.id, `'${name}' checked out ${input.quantity}x '${what}'${jobSuffix(job)}`);
    change.push({ out: true, item: what, who: name, quantity: input.quantity },
        () => change.notice('checkout', { item: what, by: name, client: null, quantity: input.quantity }));
    recordEvent(change, 'item.checkout', item, record);
    return { record, item };
}

function closeRecord(change: StockChange, old: RecordRow, notes: string | null): RecordRow {
    const record = { ...old, checkedInAt: change.at, notes: notes ?? old.notes };
    run(change.db, 'UPDATE "CheckoutRecords" SET "CheckedInAt" = ?, "Notes" = ? WHERE "Id" = ?', record.checkedInAt, record.notes, int(record.id));
    return record;
}

/** Several records of one booking as one: the first with the quantity of all. */
const asOne = (records: readonly RecordRow[]): RecordRow =>
    (records.length === 1 ? records[0]! : { ...records[0]!, quantity: records.reduce((sum, { quantity }) => sum + quantity, 0), unit: null });

/** The pieces of these records of an item, all in one place, are available again; the answer is them as one record. The first one gets the note. */
function closeRecords(change: StockChange, item: StockItem, records: readonly RecordRow[], notes: string | null): RecordRow {
    const closed = asOne(records.map((record, i) => closeRecord(change, record, i === 0 ? notes : null)));
    setCheckedOut(change, item, item.checkedOut - closed.quantity);
    return closed;
}

/** Records in check are released: their pieces are available again. No message, as the return was reported when they went into check. */
export function release(change: StockChange, item: StockItem, records: readonly RecordRow[], notes: string | null): RecordRow {
    const closed = closeRecords(change, item, records, notes);
    change.log(CHECK_LOG.done, item.id, `${closed.quantity}x '${itemText(item, closed)}' checked and back in stock`);
    return closed;
}

/** Parts are in a machine now, on this record (#11): told as a checkout, by whoever did it. */
export function tellInstalled(change: StockChange, item: StockItem, record: RecordRow, machine: string): void {
    const what = itemText(item, record), who = change.actor.username, { quantity } = record;
    change.push({ out: true, item: what, who, quantity, machine }, () => change.notice('checkout', { item: what, by: who, client: null, quantity, machine }));
    recordEvent(change, 'item.checkout', item, record);
}

/** Parts come out of the one machine these records say they are in (#11): they are available again, unless they go into check next. */
export function takeOut(change: StockChange, item: StockItem, records: readonly RecordRow[], notes: string | null, intoCheck?: string): RecordRow {
    const machine = machineText(change.db, records[0]!)!, closed = closeRecords(change, item, records, notes);
    const what = itemText(item, closed), who = change.actor.username, { quantity } = closed;
    change.log(PART_LOG.out, item.id, `${quantity}x '${what}' taken out of '${machine}'`);
    const check = intoCheck === undefined ? {} : { check: intoCheck };
    change.push({ out: false, item: what, who, quantity, ...check, machine }, () => change.notice('checkin', { item: what, by: who, quantity, ...check, machine }));
    // Records from before and after the machine got another name have a different holder, so each has its own event
    for (const checkedOutBy of new Set(records.map((r) => r.checkedOutBy))) {
        const those = records.filter((r) => r.checkedOutBy === checkedOutBy).reduce((sum, r) => sum + r.quantity, 0);
        recordEvent(change, 'item.checkin', item, { ...closed, checkedOutBy, quantity: those }, item.quantity, intoCheck === undefined ? {} : { inCheck: intoCheck });
    }
    return closed;
}

export interface CheckIn {
    /** The check place the pieces go to next (check.ts), which the messages name. */
    readonly intoCheck?: string;
    /** The numbered piece that came back. If the record names none yet, it is this one: only this piece comes back then. */
    readonly unitId?: number | null;
}

/** The pieces of a record come back, from a person, a check place or a machine. notes null keeps the note of the record. */
export function checkIn(change: StockChange, recordId: number, notes: string | null, { intoCheck, unitId = null }: CheckIn = {}): Booked {
    let old = openRecord(change, recordId);
    // Marking as lost also closes the record, so this comes first
    if (old.isLost) throw new Refused(change.t('This item was marked lost and cannot be checked in.'));
    if (old.checkedInAt !== null) throw new Refused(change.t('This item is already checked in.'));
    const item = reusableOf(change, old);
    if (unitId !== null && old.unit?.id !== unitId) old = linkNamed(change, item, old, unitId);
    const isCheck = isMarked(change.db, old.id);
    if (isCheck || old.installedIn !== null) {
        const records = meantBy(change, item, old), [{ id, notes: notesBefore }] = records as [RecordRow];
        return { record: (isCheck ? release : takeOut)(change, item, records, notes), item, ...(isCheck && notes !== null && id !== old.id ? { notesBefore } : {}) };
    }
    const record = closeRecord(change, old, notes), what = itemText(item, record);
    setCheckedOut(change, item, item.checkedOut - record.quantity);
    change.log('CheckIn', item.id, `'${record.checkedOutBy}' checked in ${record.quantity}x '${what}'`);
    const check = intoCheck === undefined ? {} : { check: intoCheck };
    change.push({ out: false, item: what, who: record.checkedOutBy, quantity: record.quantity, ...check },
        () => change.notice('checkin', { item: what, by: record.checkedOutBy, quantity: record.quantity, ...check }));
    recordEvent(change, 'item.checkin', item, record, item.quantity, intoCheck === undefined ? {} : { inCheck: intoCheck });
    return { record, item };
}

/** Books each record a button means (meantBy), the item as the one before has left it; the answer is them as one, and the item from before. */
function bookEach(change: StockChange, item: StockItem, old: RecordRow, notes: string | null, book: (item: StockItem, record: RecordRow, notes: string | null) => RecordRow): Booked {
    return { record: asOne(meantBy(change, item, old).map((record, i) => book(i === 0 ? item : itemOr(change, item.id), record, i === 0 ? notes : null))), item };
}

/** The pieces of a record are lost: they stay in the quantity until they are written off. */
export function markLost(change: StockChange, recordId: number, notes: string | null): Booked {
    const old = openRecord(change, recordId);
    if (old.isLost) throw new Refused(change.t('This item is already marked lost.'));
    if (old.checkedInAt !== null) throw new Refused(change.t('Cannot mark a returned item as lost.'));
    return bookEach(change, reusableOf(change, old), old, notes, (item, record, note) => loseOne(change, item, record, note));
}

function loseOne(change: StockChange, item: StockItem, old: RecordRow, notes: string | null): RecordRow {
    const record = { ...old, isLost: true, checkedInAt: change.at, notes: notes ?? old.notes };
    run(change.db, 'UPDATE "CheckoutRecords" SET "IsLost" = 1, "CheckedInAt" = ?, "Notes" = ? WHERE "Id" = ?', record.checkedInAt, record.notes, int(record.id));
    setCounters(change, item, item.checkedOut - record.quantity, item.lost + record.quantity);
    change.log('Lost', item.id, `${record.quantity}x '${itemText(item, record)}' marked as lost (checked out by '${record.checkedOutBy}')`);
    const place = marksOf(change.db, item.id).get(record.id)?.name ?? null, machine = machineText(change.db, record);
    change.notice('lost', { item: itemText(item, record), by: record.checkedOutBy, quantity: record.quantity, ...(place === null ? {} : { check: place }), ...(machine === null ? {} : { machine }) });
    recordEvent(change, 'item.lost', item, record);
    return record;
}

/** Lost pieces turned up: the same person has them again. */
export function markFound(change: StockChange, recordId: number, notes: string | null): Booked {
    const old = openRecord(change, recordId);
    if (!old.isLost) throw new Refused(change.t('This item is not marked lost.'));
    return bookEach(change, reusableOf(change, old), old, notes, (item, record, note) => findOne(change, item, record, note));
}

function findOne(change: StockChange, item: StockItem, old: RecordRow, notes: string | null): RecordRow {
    const record = { ...old, isLost: false, checkedInAt: null, notes: notes ?? old.notes };
    run(change.db, 'UPDATE "CheckoutRecords" SET "IsLost" = 0, "CheckedInAt" = NULL, "Notes" = ? WHERE "Id" = ?', record.notes, int(record.id));
    setCounters(change, item, item.checkedOut + record.quantity, item.lost - record.quantity);
    change.log('Found', item.id, `${record.quantity}x '${itemText(item, record)}' marked as found (was checked out by '${record.checkedOutBy}')`);
    recordEvent(change, 'item.found', item, record);
    return record;
}

/**
 * The free numbered pieces a lost record without a number can be about: first those that by the bookings can be on it, or on
 * another one of its group, then the others, as a piece is also taken by its SKU. Each in the order of their numbers.
 */
function piecesFor(change: StockChange, item: StockItem, record: RecordRow): RecordUnit[] {
    const free = new Set(freePieces(change.db, item.id).map(({ id }) => id));
    if (free.size === 0) return [];
    const pieces = unitsOf(change.db, item.id).filter(({ id }) => free.has(id)).map(({ id, serialNumber }) => ({ id, serialNumber }));
    const places = new FreePlaces(change.db, item), records = new Set(groupOf(change.db, record).records.map(({ id }) => id));
    const likely = new Set(pieces.filter(({ id }) => places.of(id).lost.some((lost) => records.has(lost))));
    return [...likely, ...pieces.filter((piece) => !likely.has(piece))];
}

/**
 * Lost pieces are given up: they leave the quantity, and the record is closed for good. A numbered piece leaves with its number, but not
 * while parts are installed in it (#11). If the record names no piece and one with a number may be the lost one, it is asked first which
 * it was, or its number would stay in the list. unitId: that piece, which then leaves alone; 0: none of these, or nobody knows; null: nobody
 * said it. 0 is refused when a numbered piece can only be one of these.
 */
export function writeOff(change: StockChange, recordId: number, notes: string | null, unitId: number | null = null): Booked {
    const { db, t } = change;
    let old = openRecord(change, recordId);
    if (!old.isLost) throw new Refused(t('This item is not marked lost.'));
    const item = reusableOf(change, old);
    let known = hasPiece(db, old.id);
    if (unitId === 0 && known) throw new Refused(t('This checkout already has a serial number.'));
    if (unitId !== null && unitId !== 0 && !(known && old.unit!.id === unitId)) [old, known] = [linkNamed(change, item, old, unitId), true];
    // Else more pieces would have a serial number than there are (#10)
    const pieces = pieceCounts(db, item);
    if (known) refuseFilled(change, { kind: 'own', id: old.unit!.id });
    const offered = known ? [] : piecesFor(change, item, old);
    const which = (): Refused => {
        const text = t('This cannot be written off without a serial number: more pieces would have one than are left. Say first which piece was lost.');
        return offered.length === 0 ? new Refused(text) : new Question(text, 'which', undefined, undefined, { pieces: offered, must: true });
    };
    if (pieces !== null && item.quantity - old.quantity < pieces.active && !known) throw which();
    const fitted = pieces !== null && !known && allFit(db, item), booked = bookEach(change, item, old, notes, (now, record, note) => writeOffOne(change, now, record, note, known));
    if (fitted && !allFit(db, itemOr(change, item.id))) throw which();
    // Asked only now, when it is certain whether 0 is an answer: what was booked above is taken back with the question
    if (offered.length > 0 && unitId === null)
        throw new Question(t("The lost piece may have a serial number. Say first which one it was. With 'None of these, or not known' all serial numbers stay in the list."),
            'which', undefined, undefined, { pieces: offered, must: false });
    return booked;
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

/** Says which numbered piece an open or lost record is about; the answer is the record of that piece alone. */
export function linkRecord(change: StockChange, recordId: number, unitId: number): RecordRow {
    const record = openRecord(change, recordId);
    if (!record.isLost && record.checkedInAt !== null) throw new Refused(change.t('This item is already checked in.'));
    return linkNamed(change, reusableOf(change, record), record, unitId);
}
