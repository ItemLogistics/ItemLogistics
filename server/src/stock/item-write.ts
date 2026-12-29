// Items made and edited (#65 step 10i), with the rules of the .NET app's InventoryService: the order of the checks (the first
// refusal is the answer), what a blank field means, the log and the event. Every function runs in a stock change (change.ts).
//
// Foreign keys are off on Node's connections (db/sqlite.ts), so a category or product data that is gone is refused here.
// An edit writes only what the form holds: never a counter, and the quantity only when the user changed it, so nothing that
// was booked while the form was open is undone.
import { get, int, run } from '../db/db.ts';
import { parseDateInput } from '../lib/date-input.ts';
import { isBlank, trimNet } from '../lib/dotnet-case.ts';
import { INDEXED_MAX } from '../lib/text-length.ts';
import { Refused, type StockChange } from './change.ts';
import { codeForms } from './code-forms.ts';
import { addLocation, ensureLocation, findLocation } from './item-location.ts';
import type { StockItem } from './item-row.ts';
import { KIT, REUSABLE, type ItemType } from './items.ts';
import { checkedOutOf } from './machines.ts';
import { checkCategoryLength, checkTagLength, findOrCreateTags, insertCategory, Names, setTags, type CategoryRow } from './names.ts';
import { NewRows, writeRows } from './new-rows.ts';
import { ITEM_NUMBER, takeMany } from './numbers.ts';
import { itemOr, itemPayload } from './records.ts';
import { allFit } from './unit-places.ts';
import { tidyPlaces } from './unit-write.ts';
import { goneWithout, pieceCounts, serialKey, unitsOf } from './units.ts';

export interface NewItem {
    readonly name: string;
    readonly quantity: number;
    readonly minimum: number;
    readonly type: ItemType;
    readonly sku: string | null;
    readonly location: string | null;
    readonly locationRequired: boolean;
    readonly categoryId: number | null;
    /** Only the import: the name of a category that is made with the item if there is none yet; categoryId is null then. */
    readonly newCategory?: string;
    /** The product data found for its code; an import has none. */
    readonly metadataId: number | null;
    /** The product was chosen in the add window: marked like one chosen in the edit window. Quick-add does not mark it. */
    readonly isMatched?: boolean;
    /** As it was typed (parseDateInput); one that cannot be read is none. */
    readonly expiry: string | null;
    readonly scanWarning: string | null;
    readonly description: string | null;
    readonly tags: readonly string[];
    /** Only of a kit. */
    readonly allowPartial: boolean;
    /** Gives the SKU when none was typed. */
    readonly templateId: number | null;
}

/** An item checkNew found nothing wrong with; good only within the same stock change. */
export interface CheckedItem extends NewItem {
    /** The location the entered one stands for; null when there is none yet, or none was entered. */
    readonly place: string | null;
}

/** What the edit form holds. */
export interface ItemEdit {
    readonly name: string | null;
    /** null: the field was empty. */
    readonly quantity: number | null;
    /** The quantity the form was opened with; null for a caller that does not know it. */
    readonly openingQuantity: number | null;
    readonly minimum: number;
    readonly sku: string | null;
    readonly location: string | null;
    /** The location the form was opened with, '' for none; null for a caller that does not know it. */
    readonly openingLocation: string | null;
    /** null: stays as it is. */
    readonly locationRequired: boolean | null;
    readonly categoryId: number | null;
    /** The product data of a new lookup; null keeps what the item has. */
    readonly selectedMetadataId: number | null;
    readonly expiry: string | null;
    readonly scanWarning: string | null;
    readonly description: string | null;
    /** Replaces the tags the item has. */
    readonly tags: readonly string[];
    readonly allowPartial: boolean;
    readonly templateId: number | null;
}

/** The stock changed while the form was open. */
export class StockChanged extends Refused {
    readonly current: number;
    constructor(message: string, current: number) {
        super(message);
        this.current = current;
    }
}

const TYPE_NAMES = { 0: 'Consumable', 1: 'Reusable', 2: 'Kit' } as const;
const textOf = (entered: string | null): string | null => (isBlank(entered) ? null : trimNet(entered!));
const idOf = (id: number | null): bigint | null => (id === null ? null : int(id));
const bit = (value: boolean): bigint => int(value ? 1 : 0);

/** The category with this Id (none for null); refused when it is gone. */
function categoryOr(change: StockChange, id: number | null, names: Names): CategoryRow | null {
    if (id === null) return null;
    const category = names.category(id);
    if (category === null) throw new Refused(change.t('This category no longer exists. Choose another one.'));
    return category;
}

function checkSkuLength({ t }: StockChange, sku: string | null): void {
    if (sku !== null && sku.length > INDEXED_MAX) throw new Refused(t('A SKU can have at most {0} characters.', INDEXED_MAX));
}

function ensureProduct(change: StockChange, id: number | null): void {
    if (id !== null && get(change.db, 'SELECT "Id" FROM "ProductMetadata" WHERE "Id" = ?', int(id)) === undefined)
        throw new Refused(change.t('This product data no longer exists. Look it up again.'));
}

/**
 * Every rule for a new item. Throws Refused and writes nothing, so a refused row of an import leaves nothing behind. names:
 * the cache of an import.
 */
export function checkNew(change: StockChange, input: NewItem, names?: Names): CheckedItem {
    const { t } = change, known = names ?? new Names(change.db);
    if (isBlank(input.name)) throw new Refused(t('Name is required.'));
    if (input.quantity < 0) throw new Refused(t('Quantity cannot be negative.'));
    const category = input.categoryId === null && input.newCategory !== undefined ? known.categoryNamed(input.newCategory)
        : categoryOr(change, input.categoryId, known);
    ensureProduct(change, input.metadataId);
    ensureLocation(change, { type: input.type, locationRequired: input.locationRequired, category }, input.location);
    const place = isBlank(input.location) ? null : findLocation(change, input.location!, names);
    checkSkuLength(change, textOf(input.sku));
    if (category === null && !isBlank(input.newCategory)) checkCategoryLength(change, trimNet(input.newCategory!));
    for (const tag of input.tags.map(trimNet)) if (tag.length > INDEXED_MAX && known.tags.find(tag) === undefined) checkTagLength(change, tag);
    // The template is asked now, so that insertNew has nothing left to refuse; with the module off none gives a number
    if (isBlank(input.sku) && input.templateId !== null && known.itemTemplates?.has(input.templateId) === false)
        throw new Refused(t('This number template no longer exists. Choose another one or type a number.'));
    return { ...input, categoryId: category?.id ?? null, place };
}

/**
 * Stores an item that was checked in the same change, and refuses nothing any more. number: the one its template gave.
 * For an import: its names; rows, where the rows wait for writeRows; alsoInUse, numbers a template must not give, in upper case, such as
 * the SKUs in its other rows.
 */
export function insertNew(change: StockChange, item: CheckedItem,
    { names, rows, alsoInUse }: { readonly names?: Names; readonly rows?: NewRows; readonly alsoInUse?: ReadonlySet<string> } = {}): { id: number; number: string | null } {
    const { at, actor } = change, into = rows ?? new NewRows(1);
    if (actor.id === null) throw new Error('an item needs the account that made it');
    const name = trimNet(item.name), typed = textOf(item.sku);
    const location = item.place ?? (isBlank(item.location) ? null : addLocation(change, item.location!, names));
    const categoryId = item.categoryId ?? (isBlank(item.newCategory) ? null : insertCategory(change, trimNet(item.newCategory!), null, names));
    const number = typed === null ? takeMany(change, item.templateId, ITEM_NUMBER, 1, alsoInUse, item.templateId === null ? undefined : names?.numbers())[0] ?? null : null;
    const sku = typed ?? number;
    if (sku !== null) names?.addNumber(sku);
    // Only a reusable item has counters; the columns of the other kinds stay NULL, as EF wrote them
    const counter = item.type === REUSABLE ? int(0) : null;
    const id = into.item(change, {
        Name: name, Quantity: int(item.quantity), Description: textOf(item.description), Location: location, LocationRequired: bit(item.locationRequired), SKU: sku,
        MinimumQuantity: int(item.minimum), ScanWarning: textOf(item.scanWarning), ExpiryDate: parseDateInput(item.expiry), CategoryId: idOf(categoryId), IsPublic: bit(false),
        IsMetadataMatched: bit(item.isMatched ?? false), SelectedMetadataId: idOf(item.metadataId), CreatedAt: at, UpdatedAt: at, CreatedByUserId: int(actor.id),
        ItemType: int(item.type), AllowPartial: item.type === KIT ? bit(item.allowPartial) : null, CheckedOutCount: counter, LostCount: counter, OutForMaintenanceCount: counter,
    });
    if (item.tags.length > 0) {
        // A new tag is written at once, and the history names the tables in the order they were first written to: the item comes first
        if (into.isFirst) writeRows(change, into);
        for (const tag of findOrCreateTags(change, item.tags, names)) into.tag(id, tag);
    }
    into.line(change, 'Created', id, `Created ${TYPE_NAMES[item.type]} item '${name}'`);
    change.event('item.created', { item: itemPayload({ id, name, sku, quantity: item.quantity }), actor: actor.username });
    if (rows === undefined) writeRows(change, into);
    return { id, number };
}

/** Makes an item; number: the one its template gave. */
export const createItem = (change: StockChange, input: NewItem): { id: number; number: string | null } => insertNew(change, checkNew(change, input));

/** The quantity an edit leaves the item with. */
export function newQuantity(change: StockChange, item: StockItem, quantity: number, opening: number | null): number {
    // Not touched by the user, so a change made in the meantime stays
    if (quantity === opening) return item.quantity;
    if (opening !== null && opening !== item.quantity) {
        const message = change.t('The quantity has changed to {0} in the meantime, so nothing was saved. Check the quantity and save again.', item.quantity);
        throw new StockChanged(message, item.quantity);
    }
    // Only lowering is refused: an item that is already below can still be renamed or corrected upwards
    if (quantity >= item.quantity) return quantity;
    if (item.type === REUSABLE && quantity < item.checkedOut + item.lost + item.maintenance) {
        const { out, inCheck, installed, prepared, orders } = checkedOutOf(change.db, item);
        if (prepared > 0)
            throw new Refused(change.t('Cannot set Quantity to {0}: {1} set aside in prepared orders ({2}), {3} checked out, {4} in check, {5} installed, {6} lost, {7} in maintenance.',
                quantity, prepared, orders.join(', '), out, inCheck, installed, item.lost, item.maintenance));
        if (installed > 0)
            throw new Refused(change.t('Cannot set Quantity to {0}: {1} checked out, {2} in check, {3} installed, {4} lost, {5} in maintenance.',
                quantity, out, inCheck, installed, item.lost, item.maintenance));
        throw new Refused(inCheck === 0
            ? change.t('Cannot set Quantity to {0}: {1} checked out, {2} lost, {3} in maintenance.', quantity, out, item.lost, item.maintenance)
            : change.t('Cannot set Quantity to {0}: {1} checked out, {2} in check, {3} lost, {4} in maintenance.', quantity, out, inCheck, item.lost, item.maintenance));
    }
    if (quantity < 0) throw new Refused(change.t('Quantity cannot be negative.'));
    const numbered = pieceCounts(change.db, item)?.active ?? 0;
    if (quantity < numbered)
        throw new Refused(numbered === 1
            ? change.t('Cannot set Quantity to {0}: {1} piece has a serial number. Remove the number of the piece that is gone first.', quantity, numbered)
            : change.t('Cannot set Quantity to {0}: {1} pieces have a serial number. Remove the numbers of the pieces that are gone first.', quantity, numbered));
    // Each limit alone can hold while both together do not: then a piece with a number is on the shelf, but the counters say that nothing is
    if (numbered > 0 && allFit(change.db, item) && !allFit(change.db, { ...item, quantity }))
        throw new Refused(change.t('Cannot set Quantity to {0}: Pieces with a serial number: {1}, checked out, installed or lost without one: {2}. Return or correct those pieces first.',
            quantity, numbered, goneWithout(change.db, item)));
    return quantity;
}

/** A scan must name the item or one piece of it, not both (#10), in either form of a UPC-A. A SKU that was not changed stays. */
function refuseSerial(change: StockChange, item: StockItem, sku: string | null): void {
    if (item.type !== REUSABLE || sku === null || sku === item.sku) return;
    const keys = codeForms(sku).map(serialKey);
    if (unitsOf(change.db, item.id).some((piece) => !piece.retired && keys.includes(serialKey(piece.serialNumber))))
        throw new Refused(change.t('{0} is a serial number of this item. It cannot be its SKU too.', sku));
}

function editedQuantity(change: StockChange, item: StockItem, edit: ItemEdit): number {
    if (edit.quantity !== null) return newQuantity(change, item, edit.quantity, edit.openingQuantity);
    // A kit holds no stock of its own
    if (item.type === KIT) return item.quantity;
    throw new Refused(change.t('Enter the quantity as a whole number.'));
}

/**
 * Saves an edit. ownNumber: the number the chosen template gave; keptNumber: the SKU the item had already, which a template
 * never replaces, also when it was given while the form was open.
 */
export function updateItem(change: StockChange, id: number, edit: ItemEdit): { ownNumber: string | null; keptNumber: string | null } {
    const { db, t } = change, names = new Names(db);
    const item = itemOr(change, id);
    if (isBlank(edit.name)) throw new Refused(t('Name is required.'));
    const quantity = editedQuantity(change, item, edit);
    const category = categoryOr(change, edit.categoryId, names);
    ensureProduct(change, edit.selectedMetadataId);

    const old = item.location, locationRequired = edit.locationRequired ?? item.locationRequired;
    // Untouched in the form: a move or rename since the form was opened stays
    const untouched = edit.openingLocation !== null && trimNet(edit.openingLocation) === trimNet(edit.location ?? '');
    const entered = untouched ? old : edit.location;
    ensureLocation(change, { type: item.type, locationRequired, category }, entered);
    const location = isBlank(entered) ? null : old !== null && trimNet(entered!) === trimNet(old) ? old
        : findLocation(change, entered!) ?? addLocation(change, entered!);

    // Without a template, an emptied field removes the SKU
    const typed = textOf(edit.sku), asks = typed === null && edit.templateId !== null;
    const keptNumber = asks && !isBlank(item.sku) ? item.sku : null;
    const ownNumber = asks && keptNumber === null ? takeMany(change, edit.templateId, ITEM_NUMBER, 1)[0] ?? null : null;
    const name = trimNet(edit.name!), sku = typed ?? keptNumber ?? ownNumber;
    if (sku !== item.sku) checkSkuLength(change, sku);
    refuseSerial(change, item, sku);
    run(db, `UPDATE "InventoryItems" SET "Name" = ?, "Description" = ?, "Location" = ?, "LocationRequired" = ?, "SKU" = ?, "MinimumQuantity" = ?,
        "ScanWarning" = ?, "CategoryId" = ?, "ExpiryDate" = ?, "UpdatedAt" = ? WHERE "Id" = ?`, name, textOf(edit.description), location,
    bit(locationRequired), sku, int(edit.minimum), textOf(edit.scanWarning), idOf(edit.categoryId), parseDateInput(edit.expiry), change.at, int(id));
    if (location !== old) tidyPlaces(change, id);
    if (quantity !== item.quantity) run(db, 'UPDATE "InventoryItems" SET "Quantity" = ? WHERE "Id" = ?', int(quantity), int(id));
    if (item.type === KIT) run(db, 'UPDATE "InventoryItems" SET "AllowPartial" = ? WHERE "Id" = ?', bit(edit.allowPartial), int(id));
    if (edit.selectedMetadataId !== null)
        run(db, 'UPDATE "InventoryItems" SET "SelectedMetadataId" = ?, "IsMetadataMatched" = 1 WHERE "Id" = ?', int(edit.selectedMetadataId), int(id));
    setTags(change, id, findOrCreateTags(change, edit.tags, names));
    change.log('Updated', id, `Updated item '${name}'`);
    change.event('item.updated', { item: itemPayload({ id, name, sku, quantity }), actor: change.actor.username });
    return { ownNumber, keptNumber };
}
