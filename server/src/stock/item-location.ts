// The usual place of an item (#65 steps 10c and 10i), with the rules of the .NET app's InventoryService and LocationService:
// an item or its category may need one, a name typed in another case means the location that is there, a new name makes one.
import { all, get, int, run } from '../db/db.ts';
import { equalsIgnoreCase, isBlank, trimNet } from '../lib/dotnet-case.ts';
import { INDEXED_MAX } from '../lib/text-length.ts';
import { Refused, type StockChange } from './change.ts';
import { isCheckPlace } from './check-places.ts';
import { itemById } from './item-row.ts';
import { int32, KIT, type ItemType } from './items.ts';
import type { Names } from './names.ts';
import { pieceOf, tidyPlaces } from './unit-write.ts';
import { itemText, UNIT_LOG } from './units.ts';

export interface Place {
    readonly id: number;
    readonly name: string;
}

/** The location with this Id; refused when it is gone. */
export function placeOr(change: StockChange, id: number): Place {
    const row = get(change.db, 'SELECT "Id", "Name" FROM "Locations" WHERE "Id" = ?', int(id));
    if (row === undefined) throw new Refused(change.t('This location no longer exists.'));
    return { id: int32(row['Id'], 'Id'), name: String(row['Name']) };
}

/** What decides whether an item needs a place; the category is the one it has, or will have after the change. */
export interface PlaceNeed {
    readonly type: ItemType;
    readonly locationRequired: boolean;
    readonly category: { readonly name: string; readonly locationRequired: boolean } | null;
}

/** Refuses an empty place where the item or its category needs one. A kit holds no stock of its own, so it never does. */
export function ensureLocation(change: StockChange, item: PlaceNeed, location: string | null): void {
    if (item.type === KIT || !isBlank(location)) return;
    if (item.locationRequired) throw new Refused(change.t('Location is required for this item.'));
    if (item.category?.locationRequired === true)
        throw new Refused(change.t("Location is required for items in category '{0}'.", item.category.name));
}

export function refuseCheckPlace(change: StockChange, name: string): never {
    throw new Refused(change.t("'{0}' is a check place. It cannot be the usual place of an item.", name));
}

/** Refuses the name of a new location that is too long. */
export function checkLocationLength({ t }: Pick<StockChange, 't'>, name: string): void {
    if (name.length > INDEXED_MAX) throw new Refused(t('A location name can have at most {0} characters.', INDEXED_MAX));
}

/**
 * The name of the location a text stands for: the one written so, else the first that differs only in upper and lower
 * case (compared here, as SQLite ignores the case only for A to Z); null when there is none yet. A check place is refused: it is
 * no usual place (#9), and so is a name too long for a new one. names: the cache of an import.
 */
export function findLocation(change: StockChange, entered: string, names?: Names): string | null {
    const { db } = change, name = trimNet(entered);
    const row = names !== undefined ? undefined : get(db, 'SELECT "Id", "Name" FROM "Locations" WHERE "Name" = ?', name)
        ?? all(db, 'SELECT "Id", "Name" FROM "Locations" ORDER BY "Id"').find((r) => equalsIgnoreCase(String(r['Name']), name));
    const known = names !== undefined ? names.locations.find(name) : row && { name: String(row['Name']), check: isCheckPlace(db, int32(row['Id'], 'Id')) };
    if (known === undefined) {
        checkLocationLength(change, name);
        return null;
    }
    if (known.check) refuseCheckPlace(change, known.name);
    return known.name;
}

/** Makes the location of a text findLocation knows none for; its name. */
export function addLocation(change: StockChange, entered: string, names?: Names): string {
    const name = trimNet(entered);
    run(change.db, 'INSERT INTO "Locations" ("Name") VALUES (?)', name);
    names?.locations.add({ name, check: false });
    return name;
}

/** Gives an item its usual place, or none (blank). A name that was not changed stays as it is written. */
export function setItemLocation(change: StockChange, itemId: number, location: string | null): void {
    const item = itemById(change.db, itemId);
    if (item === null) throw new Refused(change.t('Item {0} not found.', itemId));
    ensureLocation(change, item, location);
    const old = item.location;
    const place = isBlank(location) ? null : old !== null && trimNet(location!) === trimNet(old) ? old
        : findLocation(change, location!) ?? addLocation(change, location!);
    if (place === old) return;
    run(change.db, 'UPDATE "InventoryItems" SET "Location" = ?, "UpdatedAt" = ? WHERE "Id" = ?', place, change.at, int(item.id));
    tidyPlaces(change, item.id);
    change.log('LocationChanged', item.id, `'${item.name}' location changed from '${old ?? 'none'}' to '${place ?? 'none'}'`);
}

/** Makes a location the usual place of an item. What is checked out stays checked out. */
export function moveItem(change: StockChange, itemId: number, locationId: number): void {
    setItemLocation(change, itemId, placeOr(change, locationId).name);
}

/** Gives one numbered piece a shelf of its own; none, if that is where its item is. What is checked out stays checked out. */
export function setUnitPlace(change: StockChange, itemId: number, unitId: number, locationId: number): void {
    const item = itemById(change.db, itemId);
    if (item === null) throw new Refused(change.t('Item {0} not found.', itemId));
    const piece = pieceOf(change, item.id, unitId), place = placeOr(change, locationId);
    if (isCheckPlace(change.db, place.id)) refuseCheckPlace(change, place.name);
    const old = piece.locationId === null ? item.location : placeOr(change, piece.locationId).name;
    if (place.name === old) return;
    run(change.db, 'UPDATE "ItemUnits" SET "LocationId" = ? WHERE "Id" = ?', int(place.id), int(piece.id));
    tidyPlaces(change, item.id);
    change.log(UNIT_LOG.moved, item.id, `'${itemText(item, { unit: piece })}' moved from '${old ?? 'none'}' to '${place.name}'`);
}
