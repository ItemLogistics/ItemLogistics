// Serial numbers entered, changed and removed by Admin and Manager (#10): the rules of a number, the questions an add can ask,
// and what the quantity does. Whoever installs parts, Staff too, gives a machine the number it is missing (numberMachine, #11).
// The pieces themselves are described in units.ts, the bookings of one in unit-write.ts.
//
// A question is answered by sending the same number again with every answer so far, so nothing about it is stored.
import { insert, int, run } from '../db/db.ts';
import { isBlank, trimNet } from '../lib/dotnet-case.ts';
import type { Json } from '../lib/dotnet-json.ts';
import { Question, Refused, type Choice, type StockChange } from './change.ts';
import { codeForms, inEitherForm, isProductCode } from './code-forms.ts';
import { conditionJson } from './conditions.ts';
import { INT_MAX, setQuantity } from './consume.ts';
import type { RecordRow } from './dto.ts';
import { groupWithout, openGroups, type Group } from './groups.ts';
import { refuseFilled } from './install.ts';
import { availableOf, type StockItem } from './item-row.ts';
import { REUSABLE } from './items.ts';
import { comesBack, machinesNow, machineText, type Where } from './machines.ts';
import { itemOr, itemPayload } from './records.ts';
import { cannotBe, FreePlaces } from './unit-places.ts';
import { assetJson } from './unit-status.ts';
import { linkUnit, pieceOf, retire } from './unit-write.ts';
import { cameBackSince, NOT_OUT, openRecordOf, pieceCounts, serialKey, UNIT_LOG, unitsOf, withoutAnything, type Unit } from './units.ts';

/** The longest serial number. */
export const SERIAL_MAX = 100;

// Control characters, the separators of lines and paragraphs, and what nobody sees: zero-width characters, soft hyphens, marks of
// the writing direction, half a character. A number with one looks like the one on the label, and a scan does not find it
export const UNPRINTABLE = /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}]/u;

/** A number as it is stored; refused when it is none (with this text), or when a label or a CSV file could not hold it. */
export function serialText({ t }: Pick<StockChange, 't'>, entered: string | null, none: string = t('Enter or scan a serial number.')): string {
    if (isBlank(entered)) throw new Refused(none);
    const serial = trimNet(entered!);
    if (serial.length > SERIAL_MAX) throw new Refused(t('A serial number can have at most {0} characters.', SERIAL_MAX));
    if (serial.includes(';')) throw new Refused(t('A serial number cannot contain a semicolon.'));
    if (UNPRINTABLE.test(serial)) throw new Refused(t('The serial number contains characters that cannot be printed.'));
    return serial;
}

export function refuseUnlessReusable({ t }: Pick<StockChange, 't'>, item: Pick<StockItem, 'type'>): void {
    if (item.type !== REUSABLE) throw new Refused(t('Only reusable items can have serial numbers.'));
}

/** Refuses a number a scan could not tell from its item, or from another piece of it, in either form of a UPC-A. except: the piece that gets it. */
export function refuseTaken({ t }: Pick<StockChange, 't'>, item: Pick<StockItem, 'sku'>, pieces: readonly Unit[], serial: string,
    except: number | null = null): void {
    for (const key of codeForms(serial).map(serialKey)) {
        if (item.sku !== null && serialKey(item.sku) === key) throw new Refused(t('This is the SKU of the item, not a serial number.'));
        const same = pieces.find((piece) => !piece.retired && piece.id !== except && serialKey(piece.serialNumber) === key);
        if (same !== undefined) throw new Refused(t('S/N {0} is already there.', same.serialNumber));
    }
}

/** The removed piece that had this number, in either form of a UPC-A. */
const removedWith = (pieces: readonly Unit[], serial: string): Unit | undefined =>
    inEitherForm(serial, (form) => pieces.filter((piece) => serialKey(piece.serialNumber) === serialKey(form))).find((piece) => piece.retired);

/** Asks once per item: the pieces of an item with one such number, a removed one too, may all have one. */
function askProduct({ t }: StockChange, pieces: readonly Unit[], serial: string, sameOnEvery: boolean): void {
    if (sameOnEvery || !isProductCode(serial) || pieces.some((piece) => isProductCode(piece.serialNumber))) return;
    throw new Question(t('This number is probably the same on every piece. Add it anyway?'), 'product');
}

/** A new piece with a number that serialText and refuseTaken have let through; its Id. */
export function insertUnit(change: StockChange, itemId: number, serial: string): number {
    return insert(change.db, 'INSERT INTO "ItemUnits" ("InventoryItemId", "SerialNumber", "SerialKey", "CreatedAt") VALUES (?, ?, ?, ?)',
        int(itemId), serial, serialKey(serial), change.at);
}

/**
 * A removed number is there again, as it was entered now, and its piece keeps the history. CreatedAt is when a piece got its
 * number: pieces taken by SKU in the meantime may be this one (unit-places.ts).
 */
function restore(change: StockChange, unitId: number, serial: string): void {
    run(change.db, 'UPDATE "ItemUnits" SET "SerialNumber" = ?, "SerialKey" = ?, "RetiredAt" = NULL, "LeftStock" = 0, "LocationId" = NULL, "CreatedAt" = ? WHERE "Id" = ?',
        serial, serialKey(serial), change.at, int(unitId));
}

/** A piece gets a number that the rules have let through: a new one, or the removed one that had it. The answer is its Id. more: the end of the log line. */
function enter(change: StockChange, item: StockItem & { readonly name: string }, serial: string, removed: Unit | undefined, more: string): number {
    if (removed !== undefined) restore(change, removed.id, serial);
    const id = removed?.id ?? insertUnit(change, item.id, serial);
    if (removed === undefined) change.log(UNIT_LOG.added, item.id, `Added serial number '${serial}' to '${item.name}'${more}`);
    else change.log(UNIT_LOG.restored, item.id, `Added removed serial number '${serial}' to '${item.name}' again${more}`);
    return id;
}

/** The quantity the item gets with a new number; asks before it is raised. */
function quantityWith({ t }: StockChange, item: StockItem, active: number, leftStock: boolean, raise: boolean | null): number {
    const short = active + 1 > item.quantity;
    if (!short && (!leftStock || raise === false)) return item.quantity;
    const raised = short ? active + 1 : item.quantity + 1;
    if (raised > INT_MAX) throw new Refused(t('Quantity must be at most {0}.', INT_MAX));
    if (raise === true) return raised;
    throw short ? new Question(t('There are more serial numbers than pieces. Raise the quantity from {0} to {1}?', item.quantity, raised), 'quantity', raised)
        : new Question(t('This piece was taken out of the quantity. Raise the quantity to {0} again?', raised), 'back', raised);
}

/** Saves another quantity and reports it, as an edit of the item does; the answer is the end of the log line. */
function changeQuantity(change: StockChange, item: StockItem, quantity: number): string {
    if (quantity === item.quantity) return '';
    setQuantity(change, item, quantity);
    change.event('item.updated', { item: itemPayload(item, quantity), actor: change.actor.username });
    return `, quantity is now ${quantity}`;
}

/** An open record without a piece, which may be about the one that just got its number. */
export interface OutWithout {
    readonly recordId: number;
    /** Who has it; in check the name of the place, and the prepared order it is set aside in. */
    readonly holder: string;
    readonly quantity: number;
    readonly check: boolean;
    readonly comesBack?: true;
}

/** Whether the parts of a group are expected back from the client who has their machine: apart from those that stay in the same one. */
const isBack = ({ records, machine }: Group, at: Where): boolean => machine !== null && comesBack(records[0]!, at(machine));

/** The prepared order a group is set aside in, as an answer names it; null: in none. */
const orderText = ({ t }: StockChange, { mark }: Group): string | null => (mark?.order === undefined ? null : t('Prepared order {0}', mark.order.id));

/** The open records linkRecord would take for this piece: not one that another numbered piece needs (unit-places.ts). */
function outWithout(change: StockChange, item: StockItem, unitId: number): OutWithout[] {
    const { db } = change, at = machinesNow(db, [item.id]), open = openGroups(db, item.id, at).filter(groupWithout)
        .flatMap((of) => of.records.filter((r) => !cameBackSince(db, unitId, r.checkedOutAt)).map((r) => ({ r, of })));
    if (open.length === 0) return [];
    // All of them at once, as an item can have hundreds
    const said = { listed: new Set([unitId]), at: new Map([[unitId, open.map(({ r }) => r.id)]]), taken: new Map<number, number>() }, places = new FreePlaces(db, item, said);
    const can = new Set(cannotBe(db, item, places, said) ? [] : places.of(unitId).records);
    return open.filter(({ of }) => of.records.some((r) => can.has(r.id))).map(({ r, of }) => ({
        recordId: r.id, holder: orderText(change, of) ?? (of.mark === null ? r.checkedOutBy : of.mark.name ?? '-'), quantity: r.quantity, check: of.mark !== null && of.mark.order === undefined,
        ...(isBack(of, at) ? { comesBack: true as const } : {}),
    }));
}

export interface AddSerial {
    readonly itemId: number;
    readonly serialNumber: string | null;
    /** The answer to the question whether it is the number of the product. */
    readonly sameOnEvery?: boolean | null;
    /** The answer to the questions about the quantity; null: not asked yet. */
    readonly raise?: boolean | null;
}

export interface AddedSerial {
    readonly id: number;
    readonly serialNumber: string;
    readonly quantity: number;
    readonly active: number;
    /** It was a removed one, and has its history again. */
    readonly restored: boolean;
    /** The additional number it kept (#457), null without one; only while that module is on */
    readonly assetNumber?: string | null;
    /** The condition it kept (#455), null without one; only while there is a condition */
    readonly condition?: Json;
    readonly outWithout: readonly OutWithout[];
}

const NEW_PIECE = { assetNumber: null, condition: null };

/** One piece of the item gets this serial number, or a removed piece has it again. */
export function addSerial(change: StockChange, { itemId, serialNumber, sameOnEvery = null, raise = null }: AddSerial): AddedSerial {
    const { db } = change, serial = serialText(change, serialNumber), item = itemOr(change, itemId);
    refuseUnlessReusable(change, item);
    const pieces = unitsOf(db, itemId);
    refuseTaken(change, item, pieces, serial);
    askProduct(change, pieces, serial, sameOnEvery === true);
    const active = pieces.filter((piece) => !piece.retired).length;
    const removed = removedWith(pieces, serial);
    const quantity = quantityWith(change, item, active, removed?.leftStock === true, raise);

    const id = enter(change, item, serial, removed, changeQuantity(change, item, quantity));
    return { id, serialNumber: serial, quantity, active: active + 1, restored: removed !== undefined, ...assetJson(db)(removed ?? NEW_PIECE), ...conditionJson(db)(removed ?? NEW_PIECE), outWithout: outWithout(change, itemOr(change, itemId), id) };
}

export interface NumberMachine {
    readonly itemId: number;
    readonly number: string | null;
    /** The answer to the question where the piece is: its open checkout, 0 for none; null: not asked yet. */
    readonly recordId?: number | null;
    /** The answer to the question whether it is the number of the product. */
    readonly sameOnEvery?: boolean | null;
}

/** An answer to the question where the piece is, and the records it stands for, of which one becomes that of the piece. */
interface Place {
    readonly choice: Choice;
    readonly records: readonly RecordRow[];
    /** Every record without a number at that place */
    readonly group: readonly RecordRow[];
}

/** An open checkout as an answer; its machine has the name of today. */
export const placeOf = (change: StockChange, of: Group, records: readonly RecordRow[], at: Where): Place => ({ records, group: of.records, choice: {
    recordId: records[0]!.id, holder: orderText(change, of) ?? (of.mark !== null ? of.mark.name ?? '-' : machineText(change.db, records[0]!) ?? records[0]!.checkedOutBy),
    quantity: records.reduce((sum, r) => sum + r.quantity, 0), ...(of.mark === null || of.mark.order !== undefined ? {} : { check: true as const }),
    ...(isBack(of, at) ? { comesBack: true as const } : {}),
} });

/**
 * Where the piece can be that gets its number now: on no checkout, or on one without a number. removed: the piece that had this
 * number. Its record can be open still, as a return can be undone after the number was removed (reopen.ts): then it is there.
 * Else it cannot be on a checkout from before it came back. It is one of the pieces without a number, so it is where one of those
 * can be (unit-places.ts).
 */
function placesFor(change: StockChange, item: StockItem, pieces: readonly Unit[], removed: Unit | undefined): Place[] {
    const { db, t } = change, active = pieces.filter((piece) => !piece.retired).length;
    const at = machinesNow(db, [item.id]), groups = openGroups(db, item.id, at).filter(groupWithout);
    const own = removed === undefined ? null : openRecordOf(db, removed.id);
    if (own?.isLost === true) throw new Refused(t('S/N {0} is marked as lost. Mark it as found first.', removed!.serialNumber));
    if (own !== null) return groups.filter((g) => g.records.some((r) => r.id === own.id)).map((g) => placeOf(change, g, [own], at));

    const can = new FreePlaces(db, item).withoutNumber();
    const held = groups.flatMap((group): Place[] => {
        // One that is about a piece whose number was removed is the last choice, as in a list (move-unit.ts linkIn)
        const records = group.records.filter((r) => can.records.includes(r.id) && (removed === undefined || !cameBackSince(db, removed.id, r.checkedOutAt)))
            .sort((a, b) => Number(a.unit !== null) - Number(b.unit !== null));
        return records.length === 0 ? [] : [placeOf(change, group, records, at)];
    });
    // Of what is there it counts as many as have no number for certain, else all that may have none
    const free = withoutAnything(db, item, active) || Math.min(availableOf(item) + item.maintenance, item.quantity - active);
    if (can.there && free > 0) return [{ records: [], group: [], choice: { recordId: 0, holder: item.location, quantity: free } }, ...held];
    if (held.length > 0) return held;
    throw new Refused(removed !== undefined && groups.length > 0
        ? t('S/N {0} has come back since this checkout began, so it is not one of the pieces still out.', removed.serialNumber)
        : t('The other pieces of {0} are lost. Mark one of them as found first.', item.name));
}

/**
 * Gives a piece its missing number, so that parts can be installed in it (#11). The rules are those of an add, but the quantity
 * never changes: it is one of the pieces that are there without a number. Its loan or check stays, and has the number from now on.
 */
export function numberMachine(change: StockChange, { itemId, number, recordId = null, sameOnEvery = null }: NumberMachine): { id: number; serialNumber: string } {
    const { db, t } = change, serial = serialText(change, number, t('Enter or scan the number of the machine.')), item = itemOr(change, itemId);
    refuseUnlessReusable(change, item);
    const pieces = unitsOf(db, itemId);
    refuseTaken(change, item, pieces, serial);
    if (pieces.filter((piece) => !piece.retired).length >= item.quantity) throw new Refused(t('Every piece of {0} already has a number. Choose one of them.', item.name));
    const removed = removedWith(pieces, serial), places = placesFor(change, item, pieces, removed);
    askProduct(change, pieces, serial, sameOnEvery === true);
    const place = recordId === null && places.length === 1 ? places[0]
        : places.find(({ choice, records }) => (recordId === 0 ? choice.recordId === 0 : records.some((r) => r.id === recordId)));
    // Also when the answer is one that no longer holds
    if (place === undefined) throw new Question(t('Where is this machine right now?'), 'where', undefined, places.map(({ choice }) => choice));

    // Of several the one that other pieces can do without, as in a list (unit-places.ts); the one that is named first
    const named = place.records.toSorted((a, b) => Number(b.id === recordId) - Number(a.id === recordId)), ids = (of: readonly RecordRow[]): number[] => of.map((r) => r.id);
    const chosen = new FreePlaces(db, item).chosen(ids(named), ids(named.filter((r) => r.unit === null)), ids(place.group)), record = place.records.find((r) => r.id === chosen);
    // Said once, it is not asked again for the next number (unit-places.ts)
    const id = enter(change, item, serial, removed, record === undefined && places.length > 1 ? NOT_OUT : '');
    // The record of a removed piece has its number again by itself
    if (record !== undefined && record.unit?.id !== id) linkUnit(change, item, record, id);
    return { id, serialNumber: serial };
}

export interface RenameSerial {
    /** The piece */
    readonly id: number;
    readonly serialNumber: string | null;
    readonly sameOnEvery?: boolean | null;
}

/** A piece gets another number. Everything that is known about it hangs on its Id, so it stays. */
export function renameSerial(change: StockChange, { id, serialNumber, sameOnEvery = null }: RenameSerial): { id: number; serialNumber: string } {
    const { db, t } = change, serial = serialText(change, serialNumber), piece = pieceOf(change, null, id), item = itemOr(change, piece.itemId);
    refuseUnlessReusable(change, item);
    const pieces = unitsOf(db, item.id);
    refuseTaken(change, item, pieces, serial, id);
    if (removedWith(pieces, serial) !== undefined)
        throw new Refused(t('S/N {0} belonged to a removed piece of this item. Add it as a new number to bring that piece back.', serial));
    askProduct(change, pieces, serial, sameOnEvery === true);
    if (serial !== piece.serialNumber) {
        run(db, 'UPDATE "ItemUnits" SET "SerialNumber" = ?, "SerialKey" = ? WHERE "Id" = ?', serial, serialKey(serial), int(id));
        change.log(UNIT_LOG.renamed, item.id, `Changed serial number '${piece.serialNumber}' of '${item.name}' to '${serial}'`);
    }
    return { id, serialNumber: serial };
}

/**
 * The number of a piece on the shelf goes; its row stays for the history. gone: the piece itself is gone, so the quantity is one
 * less. Otherwise it is one of those without a number from now on. A piece with parts installed in it (#11) keeps its number.
 */
export function removeSerial(change: StockChange, id: number, gone: boolean): { quantity: number; active: number } {
    const { db, t } = change, piece = pieceOf(change, null, id), item = itemOr(change, piece.itemId);
    refuseUnlessReusable(change, item);
    if (openRecordOf(db, id) !== null) throw new Refused(t('S/N {0} cannot be removed: it is not in stock.', piece.serialNumber));
    refuseFilled(change, { kind: 'own', id });
    const { active } = pieceCounts(db, item)!;
    // It may be one of those a kit or maintenance took by count. An older release can leave more numbers than pieces: then one of
    // them belongs to no piece, and may always go
    if (availableOf(item) < 1 && (gone || active <= item.quantity))
        throw new Refused(t('S/N {0} cannot be removed: nothing of this item is available.', piece.serialNumber));
    retire(change, id, gone);
    const quantity = gone ? item.quantity - 1 : item.quantity, more = changeQuantity(change, item, quantity);
    change.log(UNIT_LOG.removed, item.id, `Removed serial number '${piece.serialNumber}' from '${item.name}'${gone ? ', the piece is gone' : ''}${more}`);
    return { quantity, active: active - 1 };
}
