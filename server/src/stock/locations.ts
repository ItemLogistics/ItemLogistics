// The locations as things of their own (#65 step 11, Settings > Locations), with the rules of the .NET app's LocationService: a
// name counts once whatever its case, a rename takes the items along, a name that is in use puts two locations together
// (only when the form names the other one), and a location goes only with the number of items the form showed. An item
// holds the name of its place, not its Id; the Id is what the printed label carries (location-label.ts).
import { all, int, run, type Db } from '../db/sqlite.ts';
import { cultureCompareIgnoreCase, sortBy } from '../lib/collate.ts';
import { equalsIgnoreCase, isBlank, trimNet } from '../lib/dotnet-case.ts';
import { Refused, type StockChange } from './change.ts';
import { flag } from './dto.ts';
import { placeOr, type Place } from './item-location.ts';
import { int32, KIT } from './items.ts';

export interface LocationRow extends Place {
    /** How many items have it as their usual place */
    readonly items: number;
}

const places = (db: Db): Place[] =>
    all(db, 'SELECT "Id", "Name" FROM "Locations" ORDER BY "Id"').map((r) => ({ id: int32(r['Id'], 'Id'), name: String(r['Name']) }));

/** Every location with the number of its items, by name in the order of the language. */
export function locationRows(db: Db, lang: string): LocationRow[] {
    const counts = new Map(all(db, `SELECT "Location", count(*) AS "Items" FROM "InventoryItems" WHERE "Location" <> '' GROUP BY "Location"`)
        .map((r) => [String(r['Location']), int32(r['Items'], 'Items')]));
    const byName = cultureCompareIgnoreCase(lang);
    return sortBy(places(db).map((p) => ({ ...p, items: counts.get(p.name) ?? 0 })), (a, b) => byName(a.name, b.name));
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

function removeLocation(change: StockChange, id: number): void {
    run(change.db, 'DELETE FROM "Locations" WHERE "Id" = ?', int(id));
}

export function createLocation(change: StockChange, entered: string | null): void {
    const name = required(change, entered);
    const existing = sameName(places(change.db), name);
    if (existing !== null) throw new Refused(change.t("Location '{0}' already exists.", existing.name));
    run(change.db, 'INSERT INTO "Locations" ("Name") VALUES (?)', name);
    log(change, 'LocationCreated', `Location '${name}' created`);
}

/**
 * Renames a location, its items too; its Id stays. A name that another location has is refused unless mergeInto is the Id of
 * that one: then the items of both are together there, and this one is deleted.
 */
export function renameLocation(change: StockChange, id: number, entered: string | null, mergeInto: number | null): void {
    const name = required(change, entered);
    const from = placeOr(change, id).name;
    if (from === name) return;
    // Only upper and lower case changed: the location itself does not count as another one
    const target = sameName(places(change.db).filter((p) => p.id !== id), name);
    if ((target?.id ?? null) !== mergeInto)
        throw new Refused(target === null ? change.t('This location no longer exists.') : change.t("Location '{0}' already exists.", target.name));
    moveItems(change, from, target?.name ?? name);
    if (target === null) {
        run(change.db, 'UPDATE "Locations" SET "Name" = ? WHERE "Id" = ?', name, int(id));
        log(change, 'LocationRenamed', `Location '${from}' renamed to '${name}'`);
    } else {
        removeLocation(change, id);
        log(change, 'LocationMerged', `Location '${from}' merged into '${target.name}'`);
    }
}

const NAMED = 5;

/** Deletes a location; its items have none then. expectedItems: how many the form said it has. */
export function deleteLocation(change: StockChange, id: number, expectedItems: number): void {
    const { db, t } = change;
    const { name } = placeOr(change, id);
    const items = all(db, `SELECT "i"."Name", "i"."ItemType", "i"."LocationRequired", "c"."LocationRequired" AS "cLocationRequired"
        FROM "InventoryItems" AS "i" LEFT JOIN "Categories" AS "c" ON "i"."CategoryId" = "c"."Id"
        WHERE "i"."Location" = ? ORDER BY "i"."Name", "i"."Id"`, name);
    // A kit holds no stock of its own, so it never needs a place (item-location.ts ensureLocation)
    const need = items.filter((r) => int32(r['ItemType'], 'ItemType') !== KIT && (flag(r['LocationRequired']) || flag(r['cLocationRequired'])))
        .map((r) => t("'{0}'", String(r['Name'])));
    if (need.length > NAMED)
        throw new Refused(t("Location '{0}' was not removed. These items need one: {1} and {2} more.", name, need.slice(0, NAMED).join(', '), need.length - NAMED));
    if (need.length > 0) throw new Refused(t("Location '{0}' was not removed. These items need one: {1}.", name, need.join(', ')));
    if (items.length !== expectedItems)
        throw new Refused(t("Location '{0}' was not removed. The number of its items has changed in the meantime.", name));
    moveItems(change, name, null);
    removeLocation(change, id);
    log(change, 'LocationDeleted', `Location '${name}' deleted`);
}
