// Where the locations are (#23, read only): a location can be inside another one, as a box on a shelf (Locations.ParentId).
// What may be put where is in locations.ts. The file can have been changed by hand or by an older release, so a location that is
// gone counts as none, and a circle ends at the first location seen twice.
import { all, get, int, type Db } from '../db/sqlite.ts';
import type { Translate } from '../modules/texts/catalog.ts';
import type { Place } from './item-location.ts';
import { byCulture } from './item-row.ts';
import { int32, REUSABLE } from './items.ts';

/** "in": the Ids of a location, the first parameter, and of everything in it. UNION, not UNION ALL, ends on a circle. */
const WITHIN = `WITH RECURSIVE "in" ("Id") AS (SELECT CAST(?1 AS BIGINT) UNION
    SELECT "l"."Id" FROM "Locations" AS "l" INNER JOIN "in" ON "l"."ParentId" = "in"."Id")`;

/** The places each location is in, the nearest first, by its name; a location in none is not in it. */
export type Above = ReadonlyMap<string, readonly Place[]>;

export function placesAbove(db: Db): Above {
    const above = new Map<string, readonly Place[]>();
    // Without boxes this is all it costs
    if (get(db, 'SELECT 1 FROM "Locations" WHERE "ParentId" IS NOT NULL LIMIT 1') === undefined) return above;
    const known = new Map(all(db, 'SELECT "Id", "Name", "ParentId" FROM "Locations" ORDER BY "Id"').map((r) => {
        const place: Place = { id: int32(r['Id'], 'Id'), name: String(r['Name']) };
        return [place.id, { place, parent: r['ParentId'] === null ? null : Number(r['ParentId']) }];
    }));
    for (const { place, parent } of known.values()) {
        const places: Place[] = [], seen = new Set([place.id]);
        for (let next = parent; next !== null && !seen.has(next);) {
            const at = known.get(next);
            if (at === undefined) break;
            places.push(at.place);
            seen.add(next);
            next = at.parent;
        }
        if (places.length > 0) above.set(place.name, places);
    }
    return above;
}

/** locationIn beside the name of a place in an answer: the names of the places it is in, the nearest first; without any, no member. */
export function locationIn(above: Above, name: string | null): { locationIn: string[] } | Record<string, never> {
    const places = name === null ? undefined : above.get(name);
    return places === undefined ? {} : { locationIn: places.map((p) => p.name) };
}

/** The names of the locations inside one whose name fits, at any depth: what is there is also found by the place around it. */
export const namesInside = (above: Above, fits: (name: string) => boolean): string[] =>
    [...above].filter(([, places]) => places.some((p) => fits(p.name))).map(([name]) => name);

/** A place as a person reads it, with every place it is in: "Box 3, on Box 7, on Shelf A". */
export const placeText = (t: Translate, name: string, above: readonly Pick<Place, 'name'>[]): string =>
    [name, ...above.map((p) => p.name)].reduceRight((outer, inner) => t('{0}, on {1}', inner, outer));

/** The Ids of a location and of everything in it, at any depth. */
export const within = (db: Db, id: number): Set<number> =>
    new Set(all(db, `${WITHIN} SELECT "Id" FROM "in" -- any order`, int(id)).map((r) => int32(r['Id'], 'Id')));

/** The locations directly in this one, by name. */
export const boxesIn = (db: Db, id: number): Place[] =>
    all(db, 'SELECT "Id", "Name" FROM "Locations" WHERE "ParentId" = ?1 AND "Id" <> ?1 ORDER BY "Name"', int(id))
        .map((r) => ({ id: int32(r['Id'], 'Id'), name: String(r['Name']) })).sort((a, b) => byCulture(a.name, b.name));

/** How many locations are directly in each one, by its Id; one without any is not in it. */
export const boxCounts = (db: Db): Map<number, number> =>
    new Map(all(db, 'SELECT "ParentId", count(*) AS "Boxes" FROM "Locations" WHERE "ParentId" <> "Id" GROUP BY "ParentId" -- any order')
        .map((r) => [Number(r['ParentId']), int32(r['Boxes'], 'Boxes')]));

/**
 * How many items a location holds with everything in it, each counted once: what a scan of the labels lists (scanned in list.ts),
 * so the items and the single pieces with their place there, and at a check place what is in check instead.
 * CROSS JOIN keeps SQLite at the few locations first; without it every location or every piece would be read (stock-place-tree.test.ts has the plan).
 */
export const itemsWithin = (db: Db, id: number): number => int32(get(db, `${WITHIN},
    "checks" AS (SELECT "Id" FROM "in" WHERE "Id" IN (SELECT "LocationId" FROM "CheckPlaces")),
    "shelves" AS (SELECT "l"."Id", "l"."Name" FROM "in" CROSS JOIN "Locations" AS "l" ON "l"."Id" = "in"."Id" WHERE "l"."Id" NOT IN (SELECT "Id" FROM "checks"))
    SELECT count(*) AS "Items" FROM "InventoryItems" AS "i"
    WHERE "i"."Location" IN (SELECT "Name" FROM "shelves")
        OR ("i"."ItemType" = ${REUSABLE} AND "i"."Id" IN (SELECT "u"."InventoryItemId" FROM "shelves" AS "s"
            CROSS JOIN "ItemUnits" AS "u" ON "u"."LocationId" = "s"."Id" WHERE "u"."RetiredAt" IS NULL))
        OR "i"."Id" IN (SELECT "r"."InventoryItemId" FROM "checks" AS "k" CROSS JOIN "CheckRecords" AS "m" ON "m"."LocationId" = "k"."Id"
            INNER JOIN "CheckoutRecords" AS "r" ON "m"."CheckoutRecordId" = "r"."Id" WHERE "r"."CheckedInAt" IS NULL)`, int(id))!['Items'], 'Items');
