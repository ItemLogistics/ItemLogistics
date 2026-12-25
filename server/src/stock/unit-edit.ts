// Serial numbers entered, changed and removed by Admin and Manager (#10): the rules of a number, the questions an add can ask,
// and what the quantity does. The pieces themselves are described in units.ts, the bookings of one in unit-write.ts.
//
// A question is answered by sending the same number again with every answer so far, so nothing about it is stored.
import { insert, int, run } from '../db/sqlite.ts';
import { isBlank, trimNet } from '../lib/dotnet-case.ts';
import { Question, Refused, type StockChange } from './change.ts';
import { groupWithout, openGroups } from './check.ts';
import { codeForms, inEitherForm, isProductCode } from './code-forms.ts';
import { INT_MAX, setQuantity } from './consume.ts';
import { refuseFilled } from './install.ts';
import { availableOf, type StockItem } from './item-row.ts';
import { REUSABLE } from './items.ts';
import { machinesNow } from './machines.ts';
import { itemOr, itemPayload } from './records.ts';
import { pieceOf, retire } from './unit-write.ts';
import { cameBackSince, openRecordOf, pieceCounts, serialKey, UNIT_LOG, unitsOf, type Unit } from './units.ts';

/** The longest serial number. */
export const SERIAL_MAX = 100;

// Control characters, the separators of lines and paragraphs, and what nobody sees: zero-width characters, soft hyphens, marks of
// the writing direction, half a character. A number with one looks like the one on the label, and a scan does not find it
const UNPRINTABLE = /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}]/u;

/** A number as it is stored; refused when it is none, or when a label or a CSV file could not hold it. */
export function serialText({ t }: Pick<StockChange, 't'>, entered: string | null): string {
    if (isBlank(entered)) throw new Refused(t('Enter or scan a serial number.'));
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
 * number: pieces taken by SKU in the meantime may be this one (units.ts maybeOut).
 */
function restore(change: StockChange, unitId: number, serial: string): void {
    run(change.db, 'UPDATE "ItemUnits" SET "SerialNumber" = ?, "SerialKey" = ?, "RetiredAt" = NULL, "LeftStock" = 0, "LocationId" = NULL, "CreatedAt" = ? WHERE "Id" = ?',
        serial, serialKey(serial), change.at, int(unitId));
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
    /** Who has it; in check the name of the place. */
    readonly holder: string;
    readonly quantity: number;
    readonly check: boolean;
}

/** The open records linkUnit would take for this piece. */
const outWithout = ({ db }: StockChange, itemId: number, unitId: number): OutWithout[] => openGroups(db, itemId, machinesNow(db, [itemId])).filter(groupWithout)
    .flatMap(({ records, mark }) => records.filter((r) => !cameBackSince(db, unitId, r.checkedOutAt)).map((r) => ({
        recordId: r.id, holder: mark === null ? r.checkedOutBy : mark.name ?? '-', quantity: r.quantity, check: mark !== null,
    })));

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
    readonly outWithout: readonly OutWithout[];
}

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

    if (removed !== undefined) restore(change, removed.id, serial);
    const id = removed?.id ?? insertUnit(change, itemId, serial);
    const more = changeQuantity(change, item, quantity);
    if (removed === undefined) change.log(UNIT_LOG.added, itemId, `Added serial number '${serial}' to '${item.name}'${more}`);
    else change.log(UNIT_LOG.restored, itemId, `Added removed serial number '${serial}' to '${item.name}' again${more}`);
    return { id, serialNumber: serial, quantity, active: active + 1, restored: removed !== undefined, outWithout: outWithout(change, itemId, id) };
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
