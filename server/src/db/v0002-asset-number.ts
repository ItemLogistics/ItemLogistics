// The additional number of a piece with a serial number (#457, modules/asset-number): the number as it was entered, and its key, by
// which it is compared and which no two pieces have. Both are NULL without one, and an index takes any number of these.
//
// Version 1.0.0 goes on working on these tables, as an update can be taken back without the data: it names the columns it writes, so a
// piece it adds has no number, and one that it changes keeps its own. The tables of the search stay as they are, as 1.0.0 makes them
// anew by its own text; so only a trigger is new here, which notes the item of the piece like those of start/search.ts do. Its
// name begins like theirs, so that it counts as part of the search (search-names.ts isOfSearch).
import { run } from './db.ts';
import type { Migration } from './migration.ts';

const INDEX = 'CREATE UNIQUE INDEX "IX_ItemUnits_AssetKey" ON "ItemUnits" ("AssetKey")';
const TRIGGER = '"TR_Search_ItemUnits_Asset"', ON_CHANGE = 'AFTER UPDATE OF "AssetNumber" ON "ItemUnits"';
const NOTE = `INSERT INTO "SearchQueue" ("Part", "Kind", "Of") SELECT "Part", 'item', NEW."InventoryItemId" FROM "SearchState" WHERE "Part" IN ('items');`;

export const assetNumber: Migration = {
    id: 'v0002_asset_number',
    sqlite(db) {
        run(db, 'ALTER TABLE "ItemUnits" ADD COLUMN "AssetNumber" TEXT NULL');
        run(db, 'ALTER TABLE "ItemUnits" ADD COLUMN "AssetKey" TEXT NULL');
        run(db, INDEX);
        run(db, `CREATE TRIGGER ${TRIGGER} ${ON_CHANGE} BEGIN ${NOTE} END`);
        return new Map();
    },
    postgres: [
        'ALTER TABLE "ItemUnits" ADD COLUMN "AssetNumber" text COLLATE "C" NULL',
        'ALTER TABLE "ItemUnits" ADD COLUMN "AssetKey" text COLLATE "C" NULL',
        INDEX,
        `CREATE FUNCTION ${TRIGGER}() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN ${NOTE} RETURN NULL; END $$`,
        `CREATE TRIGGER ${TRIGGER} ${ON_CHANGE} FOR EACH ROW EXECUTE FUNCTION ${TRIGGER}()`,
    ],
};
