// What is written about the numbered pieces of the items (#10): their own shelves. Foreign keys are off on Node's
// connections (db/sqlite.ts), so what the database would do with a location that goes is done here.
import { int, run } from '../db/sqlite.ts';
import type { StockChange } from './change.ts';

// A piece is where its item is
const AT_HOME = `"LocationId" IN (SELECT "l"."Id" FROM "Locations" AS "l" INNER JOIN "InventoryItems" AS "i" ON "i"."Location" = "l"."Name"
    WHERE "i"."Id" = "ItemUnits"."InventoryItemId")`;

/** After an item got a new place: a piece whose own shelf is that place has none of its own any more. */
export function tidyPlaces(change: StockChange, itemId: number): void {
    run(change.db, `UPDATE "ItemUnits" SET "LocationId" = NULL WHERE "InventoryItemId" = ? AND ${AT_HOME}`, int(itemId));
}

/** The pieces with their own shelf at one location get another one. Their items have moved already. */
export function movePieces(change: StockChange, from: number, to: number): void {
    run(change.db, 'UPDATE "ItemUnits" SET "LocationId" = ? WHERE "LocationId" = ?', int(to), int(from));
    run(change.db, `UPDATE "ItemUnits" SET "LocationId" = NULL WHERE "LocationId" = ? AND ${AT_HOME}`, int(to));
}

/** The location goes: its pieces are then where their item is. */
export function clearShelf(change: StockChange, locationId: number): void {
    run(change.db, 'UPDATE "ItemUnits" SET "LocationId" = NULL WHERE "LocationId" = ?', int(locationId));
}
