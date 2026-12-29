// The conditions of pieces with a serial number (#455), such as "Broken" or "Test device": names an admin or a manager keeps in Settings >
// Conditions, and at each piece at most one of them, which Admin, Manager and Staff set, change and clear. A condition is only a hint. Where a
// piece is and whether it can be handed out never depends on it, and nothing but a person changes it (unit-condition.ts): no booking of the
// piece does, and a removed serial number that comes back has it still. No webhook, push or mail, not the public page and not /api/v1 has it.
//
// Its colour is that of its name, as for a tag, or the one that was chosen for it. A stored text that is none of the palette counts as none.
//
// As long as there is no condition nothing of this is shown but the tab of the settings: every answer is built with the functions here,
// which then add nothing. An Id at a piece that leads to no condition counts as none, as 1.0.0 could leave one (db/v0003-conditions.ts).
//
// A condition can have a standard location, where its pieces are kept. It is only proposed, by a button on the card of such a piece
// (browser/location-card.ts putOffer). Whether it is a check place is looked up each time. One that is gone counts as none, and one that is
// renamed stays. When two are put together the conditions go along, and when one is deleted they have none (locations.ts).
import { all, get, int, run, type Db, type Row } from '../db/db.ts';
import { paletteColor } from '../lib/color.ts';
import { isBlank, trimNet } from '../lib/dotnet-case.ts';
import type { Json } from '../lib/dotnet-json.ts';
import { Refused, type StockChange } from './change.ts';
import { intOrNull, textOrNull } from './dto.ts';
import { placeOr, type Place } from './item-location.ts';
import { int32, pagedRows, REUSABLE } from './items.ts';
import { checkConditionLength, nameTaken } from './names.ts';
import type { Condition } from './units.ts';

const listed = (r: Row): Condition => ({ id: int32(r['Id'], 'Id'), name: String(r['Name']), color: paletteColor(textOrNull(r['Color'])) });

/** Every condition by its name. */
export const conditions = (db: Db): Condition[] => all(db, 'SELECT "Id", "Name", "Color" FROM "Conditions" ORDER BY "Name", "Id"').map(listed);

/** Where the pieces with a condition are kept. */
export interface StandardPlace extends Place {
    /** It is a check place */
    readonly check: boolean;
}
export interface PlacedCondition extends Condition {
    /** null: it has none, or that location is gone */
    readonly place: StandardPlace | null;
}

/** Every condition by its name, with its standard location as it is now. */
export const placedConditions = (db: Db): PlacedCondition[] => all(db, `SELECT "c"."Id", "c"."Name", "c"."Color", "l"."Id" AS "PlaceId", "l"."Name" AS "Place", "k"."LocationId" AS "CheckId"
    FROM "Conditions" AS "c" LEFT JOIN "Locations" AS "l" ON "l"."Id" = "c"."LocationId" LEFT JOIN "CheckPlaces" AS "k" ON "k"."LocationId" = "l"."Id" ORDER BY "c"."Name", "c"."Id"`)
    .map((r) => {
        const place = intOrNull(r['PlaceId'], 'PlaceId');
        return { ...listed(r), place: place === null ? null : { id: place, name: String(r['Place']), check: r['CheckId'] !== null } };
    });

export const anyCondition = (db: Db): boolean => get(db, 'SELECT 1 FROM "Conditions" LIMIT 1') !== undefined;

/** How many pieces have a condition. retired: those that were removed or written off, which the reports still show with it */
export interface ConditionPieces { readonly active: number; readonly retired: number }

/** The pieces of each condition, by its Id; one that no piece has is not in it. */
export const piecesByCondition = (db: Db): Map<number, ConditionPieces> => new Map(all(db, `SELECT "u"."ConditionId", count(*) AS "Pieces", count("u"."RetiredAt") AS "Retired"
    FROM "ItemUnits" AS "u" INNER JOIN "InventoryItems" AS "i" ON "u"."InventoryItemId" = "i"."Id"
    WHERE "u"."ConditionId" IS NOT NULL AND ("u"."RetiredAt" IS NOT NULL OR "i"."ItemType" = ${REUSABLE}) GROUP BY "u"."ConditionId" -- any order`)
    .map((r) => {
        const retired = int32(r['Retired'], 'Retired');
        return [int32(r['ConditionId'], 'ConditionId'), { active: int32(r['Pieces'], 'Pieces') - retired, retired }];
    }));

/** The reusable items that have a piece with a condition. Read in pages. */
export async function itemsWithCondition(db: Db): Promise<Set<number>> {
    const found = new Set<number>();
    await pagedRows(db, `SELECT "u"."Id", "u"."InventoryItemId" FROM "ItemUnits" AS "u" INNER JOIN "Conditions" AS "c" ON "c"."Id" = "u"."ConditionId"
        INNER JOIN "InventoryItems" AS "i" ON "u"."InventoryItemId" = "i"."Id" AND "i"."ItemType" = ${REUSABLE}
        WHERE "u"."Id" > ? AND "u"."RetiredAt" IS NULL ORDER BY "u"."Id" LIMIT ?`, (r) => void found.add(int32(r['InventoryItemId'], 'InventoryItemId')));
    return found;
}

/** The condition of a piece in an answer, null without one; nothing at all while there is no condition. */
export function conditionJson(db: Db): (piece: { readonly condition: Condition | null }) => { condition?: Json } {
    const shown = anyCondition(db);
    return ({ condition }) => (shown ? { condition: condition === null ? null : { ...condition } } : {});
}

/**
 * What a piece can get, for whoever is shown its condition; nothing while there is no condition. place: the standard location of one that
 * has it, with check: true for a check place.
 */
export function choicesJson(db: Db): { conditions?: Json } {
    const choices = placedConditions(db);
    return choices.length === 0 ? {} : { conditions: choices.map(({ place, ...condition }) => ({
        ...condition, ...(place === null ? {} : { place: { id: place.id, name: place.name, ...(place.check ? { check: true } : {}) } }),
    })) };
}

export const notFound = ({ t }: StockChange): Refused => new Refused(t('This condition no longer exists.'));

function required(change: StockChange, name: string | null): string {
    if (isBlank(name)) throw new Refused(change.t('Condition name is required.'));
    return trimNet(name!);
}

function ensureFree(change: StockChange, name: string, exceptId?: number): void {
    checkConditionLength(change, name);
    if (nameTaken(change.db, 'Conditions', name, exceptId)) throw new Refused(change.t("A condition named '{0}' already exists.", name));
}

/** The colour to store: none when blank, else one of the palette. */
function chosenColor({ t }: StockChange, entered: string | null): string | null {
    if (isBlank(entered)) return null;
    const color = paletteColor(trimNet(entered!));
    if (color === null) throw new Refused(t('Choose a color from the list.'));
    return color;
}

/** Makes a condition; its name as it is stored. place: the Id of its standard location, null for none. color: null for that of its name. */
export function addCondition(change: StockChange, entered: string | null, place: number | null = null, color: string | null = null): string {
    const name = required(change, entered);
    ensureFree(change, name);
    const at = place === null ? null : int(placeOr(change, place).id);
    run(change.db, 'INSERT INTO "Conditions" ("Name", "Color", "LocationId") VALUES (?, ?, ?)', name, chosenColor(change, color), at);
    return name;
}

/** Another name, standard location or colour. place: its Id, null for none; color: null for that of its name; undefined: it stays as it is. */
export function editCondition(change: StockChange, id: number, entered: string | null, place?: number | null, color?: string | null): void {
    const name = required(change, entered), old = get(change.db, 'SELECT "Name" FROM "Conditions" WHERE "Id" = ?', int(id));
    if (old === undefined) throw notFound(change);
    // A name that stays is not checked, as for a tag
    if (name !== String(old['Name'])) ensureFree(change, name, id);
    if (color !== undefined) run(change.db, 'UPDATE "Conditions" SET "Color" = ? WHERE "Id" = ?', chosenColor(change, color), int(id));
    if (place !== undefined) run(change.db, 'UPDATE "Conditions" SET "LocationId" = ? WHERE "Id" = ?', place === null ? null : int(placeOr(change, place).id), int(id));
    run(change.db, 'UPDATE "Conditions" SET "Name" = ? WHERE "Id" = ?', name, int(id));
}

/** The names of the conditions with a standard location, by the Id of that location; one without any is not in it. */
export function conditionsByPlace(db: Db): Map<number, string[]> {
    const found = new Map<number, string[]>();
    for (const { name, place } of placedConditions(db)) if (place !== null) found.set(place.id, [...found.get(place.id) ?? [], name]);
    return found;
}

/** The conditions kept at one location get another one, or none (null): it goes (locations.ts). */
export function moveStandard(change: StockChange, from: number, to: number | null): void {
    run(change.db, 'UPDATE "Conditions" SET "LocationId" = ? WHERE "LocationId" = ?', to === null ? null : int(to), int(from));
}

/** Deletes a condition. The pieces that have it, the removed ones too, have none afterwards; nothing else happens to them. */
export function deleteCondition(change: StockChange, id: number): void {
    // Foreign keys are off on Node's connections (db/sqlite.ts), so the pieces are cleared by hand
    run(change.db, 'UPDATE "ItemUnits" SET "ConditionId" = NULL WHERE "ConditionId" = ?', int(id));
    if (run(change.db, 'DELETE FROM "Conditions" WHERE "Id" = ?', int(id)) === 0) throw notFound(change);
}
