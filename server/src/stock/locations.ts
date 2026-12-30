// The locations as things of their own (#65 step 11, Settings > Locations), with the rules of the .NET app's LocationService: a
// name counts once whatever its case, a rename takes the items along, a name that is in use puts two locations together
// (only when the form names the other one), and a location goes only with the number of items the form showed. An item
// holds the name of its place, not its Id; the Id is what the printed label carries (location-label.ts).
// A numbered piece (#10) can have a shelf of its own, by the Id of the location: a rename leaves it, putting two together and
// deleting take it along (unit-write.ts).
// A location can be a check place (#9): no item has its usual place there, and it stays while something is in check at it.
// A location can be inside another one (#23), as a box on a shelf, but never in a circle and never in a check place. Moving it
// writes its row and one line of the log, no item; what a deleted location held is in none then (place-tree.ts reads it).
// A location can be the standard location of conditions (#455): a rename leaves that, they follow it into another one, and have none once it
// is deleted. Whether it is a check place does not matter to them. Prepared orders (#454) that stand there do the same.
import { all, get, int, run, type Db } from '../db/db.ts';
import { cultureCompareIgnoreCase, sortBy } from '../lib/collate.ts';
import { equalsIgnoreCase, isBlank, trimNet } from '../lib/dotnet-case.ts';
import { Refused, type StockChange } from './change.ts';
import { CHECK_LOG, checkPlaces, isCheckPlace, storedHolder } from './check-places.ts';
import { conditionsByPlace, moveStandard } from './conditions.ts';
import { flag } from './dto.ts';
import { checkLocationLength, moveItem, placeOr, refuseCheckPlace, type Place } from './item-location.ts';
import { byNameThenId, int32, KIT } from './items.ts';
import { moveOrders, ordersByPlace } from './orders.ts';
import { boxCounts, boxesIn, itemsWithin, placesAbove, within } from './place-tree.ts';
import { refuseLastCheckPlace } from './seal-rules.ts';
import { clearShelf, movePieces } from './unit-write.ts';
import { piecesAt, piecesByLocation, type PieceThere } from './units.ts';

export interface LocationRow extends Place {
    /** How many items have it as their usual place */
    readonly items: number;
    /** How many numbered pieces have it as their own shelf */
    readonly pieces: number;
    /** A check place */
    readonly check: boolean;
    /** The places it is in, the nearest first */
    readonly above: readonly Place[];
    /** How many locations are directly in it */
    readonly boxes: number;
    /** The names of the conditions that have it as their standard location */
    readonly conditions: readonly string[];
    /** How many open prepared orders stand there */
    readonly orders: number;
}

/** The items that have their usual place at a location, named exactly, by name. */
const itemsAt = (db: Db, name: string): { readonly id: number; readonly name: string }[] =>
    all(db, 'SELECT "Id", "Name" FROM "InventoryItems" WHERE "Location" = ? ORDER BY "Name", "Id"', name)
        .map((r) => ({ id: int32(r['Id'], 'Id'), name: String(r['Name']) }));

const places = (db: Db): Place[] =>
    all(db, 'SELECT "Id", "Name" FROM "Locations" ORDER BY "Id"').map((r) => ({ id: int32(r['Id'], 'Id'), name: String(r['Name']) }));

/** The pieces with their own shelf at a location, named exactly. */
export function piecesAtPlace(db: Db, name: string): PieceThere[] {
    const row = get(db, 'SELECT "Id" FROM "Locations" WHERE "Name" = ?', name);
    return row === undefined ? [] : piecesAt(db, int32(row['Id'], 'Id'));
}

/** Every location with the number of its items, by name in the order of the language. */
export function locationRows(db: Db, lang: string): LocationRow[] {
    const counts = new Map(all(db, `SELECT "Location", count(*) AS "Items" FROM "InventoryItems" WHERE "Location" <> '' GROUP BY "Location" -- any order`)
        .map((r) => [String(r['Location']), int32(r['Items'], 'Items')]));
    const byName = cultureCompareIgnoreCase(lang), check = checkPlaces(db), pieces = piecesByLocation(db);
    const above = placesAbove(db), boxes = boxCounts(db), conditions = conditionsByPlace(db), orders = ordersByPlace(db);
    return sortBy(places(db).map((p) => ({
        ...p, items: counts.get(p.name) ?? 0, pieces: pieces.get(p.id) ?? 0, check: check.has(p.id), above: above.get(p.name) ?? [], boxes: boxes.get(p.id) ?? 0,
        conditions: conditions.get(p.id) ?? [], orders: orders.get(p.id) ?? 0,
    })), (a, b) => byName(a.name, b.name));
}

/** The location with this name: the one written so, else the first that differs only in upper and lower case. */
function sameName(found: readonly Place[], name: string): Place | null {
    const same = found.filter((p) => equalsIgnoreCase(p.name, name));
    return same.find((p) => p.name === name) ?? same[0] ?? null;
}

function required(change: StockChange, name: string | null): string {
    if (isBlank(name)) throw new Refused(change.t('Enter a name for the location.'));
    return trimNet(name!);
}

// The row of a location's change names no item, unlike those of StockChange.log
function log(change: StockChange, action: string, details: string): void {
    run(change.db, `INSERT INTO "ActivityLogs" ("UserId", "Username", "Action", "EntityType", "EntityId", "Details", "Timestamp")
        VALUES (?, ?, ?, NULL, NULL, ?, ?)`, change.actor.id === null ? null : int(change.actor.id), change.actor.username, action, details, change.at);
}

/** The items at one place get another one, or none; nothing else of them changes. */
function moveItems(change: StockChange, from: string, to: string | null): void {
    run(change.db, 'UPDATE "InventoryItems" SET "Location" = ? WHERE "Location" = ?', to, from);
}

// Foreign keys are off on Node's connections: what the database would do is done here
function removeLocation(change: StockChange, id: number): void {
    clearShelf(change, id);
    moveStandard(change, id, null);
    moveOrders(change, id, null);
    run(change.db, 'UPDATE "Locations" SET "ParentId" = NULL WHERE "ParentId" = ?', int(id));
    run(change.db, 'UPDATE "CheckRecords" SET "LocationId" = NULL WHERE "LocationId" = ?', int(id));
    run(change.db, 'DELETE FROM "CheckPlaces" WHERE "LocationId" = ?', int(id));
    run(change.db, 'DELETE FROM "Locations" WHERE "Id" = ?', int(id));
}

/** The records at a check place that are out or lost: a lost piece that is found is in check there again. */
const HELD = `"CheckoutRecords" WHERE ("CheckedInAt" IS NULL OR "IsLost" <> 0) AND "Id" IN (SELECT "CheckoutRecordId" FROM "CheckRecords" WHERE "LocationId" = ?)`;

/** A location stays while something is in check at it, and as the last check place while something is sealed (#460). */
function refuseWhileHeld(change: StockChange, { id, name }: Place): void {
    if (get(change.db, `SELECT "Id" FROM ${HELD} LIMIT 1 -- any order`, int(id)) !== undefined)
        throw new Refused(change.t("Items are still in check at '{0}'. Release them first.", name));
    refuseLastCheckPlace(change, id);
}

/** What is in check at a place is stored with its name. */
function renameHolder(change: StockChange, id: number, name: string): void {
    run(change.db, `UPDATE "CheckoutRecords" SET "CheckedOutBy" = ? WHERE "Id" IN (SELECT "Id" FROM ${HELD})`, storedHolder(name), int(id));
}

/** Nothing is put into a check place, so one with other locations in it cannot become one or be put together with one. */
function refuseWithBoxes(change: StockChange, { id, name }: Place): void {
    if (boxesIn(change.db, id).length > 0) throw new Refused(change.t("Other locations are in '{0}'. Take them out first.", name));
}

/**
 * What may not be put together: pieces in check would lose their check place, or items, pieces or other locations get one as
 * their usual place.
 */
function joinPlaces(change: StockChange, from: Place, target: Place): void {
    if (!isCheckPlace(change.db, target.id)) return refuseWhileHeld(change, from);
    if (itemsAt(change.db, from.name).length > 0 || piecesAt(change.db, from.id).length > 0) refuseCheckPlace(change, target.name);
    refuseWithBoxes(change, from);
    renameHolder(change, from.id, target.name);
    run(change.db, 'UPDATE "CheckRecords" SET "LocationId" = ? WHERE "LocationId" = ?', int(target.id), int(from.id));
}

export function createLocation(change: StockChange, entered: string | null): void {
    const name = required(change, entered);
    checkLocationLength(change, name);
    const existing = sameName(places(change.db), name);
    if (existing !== null) throw new Refused(change.t("Location '{0}' already exists.", existing.name));
    run(change.db, 'INSERT INTO "Locations" ("Name") VALUES (?)', name);
    log(change, 'LocationCreated', `Location '${name}' created`);
}

/**
 * Renames a location, its items too; its Id stays. A name that another location has is refused unless mergeInto is the Id of
 * that one: then the items of both are together there, with the locations that were in this one, and this one is deleted. The
 * other one stays where it is, so it must not be inside this one.
 */
export function renameLocation(change: StockChange, id: number, entered: string | null, mergeInto: number | null): void {
    const name = required(change, entered);
    const from = placeOr(change, id).name;
    if (from === name) return;
    // Only upper and lower case changed: the location itself does not count as another one
    const target = sameName(places(change.db).filter((p) => p.id !== id), name);
    if ((target?.id ?? null) !== mergeInto)
        throw new Refused(target === null ? change.t('This location no longer exists.') : change.t("Location '{0}' already exists.", target.name));
    // The name of one that is there already is not written
    if (target === null) checkLocationLength(change, name);
    else {
        if (within(change.db, id).has(target.id))
            throw new Refused(change.t("'{0}' and '{1}' cannot be put together, because '{1}' is inside '{0}'.", from, target.name));
        joinPlaces(change, { id, name: from }, target);
    }
    moveItems(change, from, target?.name ?? name);
    if (target === null) {
        run(change.db, 'UPDATE "Locations" SET "Name" = ? WHERE "Id" = ?', name, int(id));
        renameHolder(change, id, name);
        log(change, 'LocationRenamed', `Location '${from}' renamed to '${name}'`);
    } else {
        movePieces(change, id, target.id);
        moveStandard(change, id, target.id);
        moveOrders(change, id, target.id);
        run(change.db, 'UPDATE "Locations" SET "ParentId" = ? WHERE "ParentId" = ?', int(target.id), int(id));
        removeLocation(change, id);
        log(change, 'LocationMerged', `Location '${from}' merged into '${target.name}'`);
    }
}

/**
 * Puts a location into another one, or into none (null). Its items, their pieces and what is in it go along without being
 * written. Where it is already: nothing happens, and the answer is false.
 */
export function putInside(change: StockChange, id: number, parentId: number | null): boolean {
    const { db, t } = change, { name } = placeOr(change, id);
    const target = parentId === null ? null : placeOr(change, parentId);
    if (target !== null) {
        if (target.id === id) throw new Refused(t("'{0}' cannot be put into itself.", name));
        if (isCheckPlace(db, target.id)) throw new Refused(t("'{0}' is a check place. No other location can be put there.", target.name));
        if (within(db, id).has(target.id)) throw new Refused(t("'{0}' cannot be put into '{1}', because '{1}' is inside '{0}'.", name, target.name));
    }
    // A parent that is gone counts as none
    const old = get(db, 'SELECT "p"."Id", "p"."Name" FROM "Locations" AS "l" INNER JOIN "Locations" AS "p" ON "l"."ParentId" = "p"."Id" WHERE "l"."Id" = ?', int(id));
    if ((old === undefined ? null : int32(old['Id'], 'Id')) === (target?.id ?? null)) return false;
    run(db, 'UPDATE "Locations" SET "ParentId" = ? WHERE "Id" = ?', target === null ? null : int(target.id), int(id));
    const items = itemsWithin(db, id), what = items === 0 ? '' : ` with ${items} ${items === 1 ? 'item' : 'items'}`;
    log(change, 'LocationMoved', `Location '${name}'${what} moved from '${old === undefined ? 'none' : String(old['Name'])}' to '${target?.name ?? 'none'}'`);
    return true;
}

const NAMED = 5;

/**
 * Deletes a location; its items have none then, the pieces with their own shelf there are where their item is, and the
 * locations in it are in none, with everything they hold. The conditions with it as their standard location have none then, and prepared orders
 * that stand there stand nowhere. expectedItems, expectedPieces, expectedBoxes, expectedConditions, expectedOrders: how many the form said it has.
 */
export function deleteLocation(change: StockChange, id: number, expectedItems: number, expectedPieces = 0, expectedBoxes = 0, expectedConditions = 0, expectedOrders = 0): void {
    const { db, t } = change;
    const { name } = placeOr(change, id);
    refuseWhileHeld(change, { id, name });
    const items = all(db, `SELECT "i"."Name", "i"."ItemType", "i"."LocationRequired", "c"."LocationRequired" AS "cLocationRequired"
        FROM "InventoryItems" AS "i" LEFT JOIN "Categories" AS "c" ON "i"."CategoryId" = "c"."Id"
        WHERE "i"."Location" = ? ORDER BY "i"."Name", "i"."Id"`, name);
    // A kit holds no stock of its own, so it never needs a place (item-location.ts ensureLocation)
    const need = items.filter((r) => int32(r['ItemType'], 'ItemType') !== KIT && (flag(r['LocationRequired']) || flag(r['cLocationRequired'])))
        .map((r) => t("'{0}'", String(r['Name'])));
    if (need.length > NAMED)
        throw new Refused(t("Location '{0}' was not removed. These items need one: {1} and {2} more.", name, need.slice(0, NAMED).join(', '), need.length - NAMED));
    if (need.length > 0) throw new Refused(t("Location '{0}' was not removed. These items need one: {1}.", name, need.join(', ')));
    if (items.length !== expectedItems || piecesAt(db, id).length !== expectedPieces)
        throw new Refused(t("Location '{0}' was not removed. The number of its items has changed in the meantime.", name));
    if (boxesIn(db, id).length !== expectedBoxes)
        throw new Refused(t("Location '{0}' was not removed. The number of locations in it has changed in the meantime.", name));
    if ((conditionsByPlace(db).get(id)?.length ?? 0) !== expectedConditions)
        throw new Refused(t("Location '{0}' was not removed. The conditions with this standard location have changed in the meantime.", name));
    if ((ordersByPlace(db).get(id) ?? 0) !== expectedOrders)
        throw new Refused(t("Location '{0}' was not removed. The prepared orders there have changed in the meantime.", name));
    moveItems(change, name, null);
    removeLocation(change, id);
    log(change, 'LocationDeleted', `Location '${name}' deleted`);
}

/** How many items ItemsThere names. */
const SHOWN = 20;

/** A location with items cannot become a check place before they have another usual place. */
export class ItemsThere extends Refused {
    readonly items: readonly { readonly id: number; readonly name: string }[];
    /** How many more there are. */
    readonly more: number;
    constructor(message: string, items: ItemsThere['items']) {
        super(message);
        [this.items, this.more] = [items.slice(0, SHOWN), Math.max(0, items.length - SHOWN)];
    }
}

/** The items and those of the pieces, each once, by name. */
function eachOnce(items: ItemsThere['items'], pieces: readonly PieceThere[]): ItemsThere['items'] {
    const each = new Map(items.map((i) => [i.id, i]));
    for (const { itemId, name } of pieces) if (!each.has(itemId)) each.set(itemId, { id: itemId, name });
    return [...each.values()].sort(byNameThenId);
}

/**
 * Makes a location a check place, or an ordinary one again; its name is the answer. The items that have their usual place there,
 * and the pieces with their own shelf there, get another one in the same step (moveTo, the Id of a location that is no check
 * place), else their items are named in the refusal, each once.
 */
export function setCheckPlace(change: StockChange, id: number, on: boolean, moveTo: number | null): string {
    const { db, t } = change, place = placeOr(change, id), { name } = place;
    if (isCheckPlace(db, id) === on) return name;
    if (!on) {
        refuseWhileHeld(change, place);
        run(db, 'DELETE FROM "CheckPlaces" WHERE "LocationId" = ?', int(id));
        log(change, CHECK_LOG.placeOff, `Location '${name}' is no longer a check place`);
        return name;
    }
    refuseWithBoxes(change, place);
    const items = itemsAt(db, name), pieces = piecesAt(db, id);
    if (items.length + pieces.length > 0) {
        if (moveTo === null || moveTo === id)
            throw new ItemsThere(t("These items have their usual place at '{0}'. Choose a new place for them.", name), eachOnce(items, pieces));
        const to = placeOr(change, moveTo);
        if (isCheckPlace(db, to.id)) refuseCheckPlace(change, to.name);
        for (const item of items) moveItem(change, item.id, to.id);
        movePieces(change, id, to.id);
    }
    run(db, 'INSERT INTO "CheckPlaces" ("LocationId") VALUES (?)', int(id));
    log(change, CHECK_LOG.placeOn, `Location '${name}' is now a check place`);
    return name;
}
