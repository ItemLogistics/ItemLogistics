// m0011_item_units (#10): the serial numbers of single pieces of an item. A table of its own, and one more column of the
// checkout records, so an item without serial numbers has nothing new and a release before this one works by count.
//   - ItemUnits: one numbered piece. SerialKey is the number in upper case as the app compares it (SQLite's NOCASE folds
//     only A to Z), once per item. LocationId is its own shelf; NULL: it is where its item is.
//   - RetiredAt: the number was removed, or the piece is gone; the row stays, as the history hangs on it. LeftStock: 1
//     when the piece left the quantity with it, 0 when only the number was removed.
//   - CheckoutRecords.UnitId: which piece the record is about. A piece has at most one record that is open or lost.
// ALTER TABLE adds the column in place, so no row of the checkouts is copied. It adds no rows. Frozen: applied migrations
// never change.
import { runScript } from '../sqlite.ts';
import type { Migration, RowChanges } from './types.ts';

export const ITEM_UNITS = `
CREATE TABLE "ItemUnits" (
    "Id" INTEGER NOT NULL CONSTRAINT "PK_ItemUnits" PRIMARY KEY AUTOINCREMENT,
    "InventoryItemId" INTEGER NOT NULL,
    "SerialNumber" TEXT NOT NULL,
    "SerialKey" TEXT NOT NULL,
    "LocationId" INTEGER NULL,
    "CreatedAt" TEXT NOT NULL,
    "RetiredAt" TEXT NULL,
    "LeftStock" INTEGER NOT NULL DEFAULT 0,
    CONSTRAINT "FK_ItemUnits_InventoryItems_InventoryItemId" FOREIGN KEY ("InventoryItemId") REFERENCES "InventoryItems" ("Id") ON DELETE CASCADE,
    CONSTRAINT "FK_ItemUnits_Locations_LocationId" FOREIGN KEY ("LocationId") REFERENCES "Locations" ("Id") ON DELETE SET NULL
);

CREATE UNIQUE INDEX "IX_ItemUnits_InventoryItemId_SerialKey" ON "ItemUnits" ("InventoryItemId", "SerialKey");

CREATE INDEX "IX_ItemUnits_SerialKey" ON "ItemUnits" ("SerialKey");

CREATE INDEX "IX_ItemUnits_LocationId" ON "ItemUnits" ("LocationId");

ALTER TABLE "CheckoutRecords" ADD COLUMN "UnitId" INTEGER NULL REFERENCES "ItemUnits" ("Id") ON DELETE SET NULL;

CREATE INDEX "IX_CheckoutRecords_UnitId" ON "CheckoutRecords" ("UnitId");

CREATE UNIQUE INDEX "IX_CheckoutRecords_UnitId_Open" ON "CheckoutRecords" ("UnitId") WHERE "UnitId" IS NOT NULL AND ("CheckedInAt" IS NULL OR "IsLost");
`;

export const m0011: Migration = {
    id: 'm0011_item_units',
    run(db): RowChanges {
        runScript(db, ITEM_UNITS);
        return new Map();
    },
};
