// What the full-text search (#237) knows of a row, folded (fold.ts): a text for each column of its index (db/start/search.ts), the values of
// one column on lines of their own, so that no word is found across two of them. All columns are always filled; which of them a
// search looks into is decided when it is asked (find.ts), so a switch of the module counts at once. The additional numbers of the pieces
// (#457) stand beside the serial numbers only while their module is on; the version of the index says which (keep.ts versionOf).
//
// An entry of the log is in it in every language (activity/text.ts), so that it is found with the words the page shows, and with the
// English ones that are stored.
//
// Of a client only the name and the number are in it, never a note, the date of birth, an address, a phone number or a mail address.
import { inOthers } from '../../activity/text.ts';
import { rowIdOf, type SearchIndex } from '../../db/search-names.ts';
import { all, ident, insertMany, int, run, type Db, type Row } from '../../db/db.ts';
import { hasAssetNumbers } from '../asset-number/name.ts';
import { displayName } from '../dashboard/summary.ts';
import { markJoin } from '../../stock/check-places.ts';
import { directSql } from '../../stock/checkouts.ts';
import { idsIn } from '../../stock/in-list.ts';
import { KIT, REUSABLE } from '../../stock/items.ts';
import { fold } from './fold.ts';

const IN = `IN ${idsIn()}`;
/** What is out or lost: it is not closed, as a lost piece can be found again. */
const CURRENT = '"r"."WrittenOffAt" IS NULL AND ("r"."CheckedInAt" IS NULL OR "r"."IsLost" <> 0)';
const CURRENT_KIT = '"k"."CheckedInAt" IS NULL AND "k"."IsLost" = 0';

type Texts = Map<number, unknown[]>;
const lines = (values: readonly unknown[]): string => values.filter((v) => v !== null && v !== undefined && v !== '').map((v) => fold(String(v))).join('\n');

/** Adds the values of each row to the row it belongs to ("Of"). */
function collect(into: Texts, rows: readonly Row[], values: (row: Row) => readonly unknown[]): void {
    for (const row of rows) {
        const id = Number(row['Of']), known = into.get(id);
        if (known === undefined) into.set(id, [...values(row)]);
        else known.push(...values(row));
    }
}

const client = (row: Row): unknown[] => (row['FirstName'] === null ? []
    : [displayName(String(row['FirstName']), row['LastName'] === null ? null : String(row['LastName'])), row['Number']]);

/** Writes the rows of an index and takes those away whose source is gone. */
function write(db: Db, index: SearchIndex, columns: readonly string[], ids: readonly number[], texts: ReadonlyMap<number, readonly string[]>): void {
    const id = rowIdOf(db);
    run(db, `DELETE FROM ${ident(index)} WHERE ${id} ${IN}`, JSON.stringify(ids));
    insertMany(db, index, [id.replaceAll('"', ''), ...columns], ids.flatMap((of) => (texts.has(of) ? [[int(of), ...texts.get(of)!]] : [])));
}

export const ITEM_COLUMNS = ['Name', 'Sku', 'More', 'Product', 'Hazard', 'Serials', 'Who', 'Job', 'Notes'] as const;
export const CHECKOUT_COLUMNS = ['Who', 'Job', 'Notes'] as const;
export const LOG_COLUMNS = ['Entry'] as const;

function items(db: Db, ids: readonly number[]): void {
    const these = JSON.stringify(ids);
    const [more, serials, hazard, who, job, notes]: Texts[] = [new Map(), new Map(), new Map(), new Map(), new Map(), new Map()] as Texts[];
    collect(more!, all(db, `SELECT "it"."InventoryItemId" AS "Of", "t"."Name" FROM "InventoryItemTags" AS "it" INNER JOIN "Tags" AS "t" ON "it"."TagId" = "t"."Id"
        WHERE "it"."InventoryItemId" ${IN} ORDER BY "it"."InventoryItemId", "it"."TagId"`, these), (r) => [r['Name']]);
    const pieces = all(db, `SELECT "u"."InventoryItemId" AS "Of", "u"."SerialNumber", "u"."AssetNumber", "l"."Name" FROM "ItemUnits" AS "u"
        INNER JOIN "InventoryItems" AS "i" ON "u"."InventoryItemId" = "i"."Id" AND "i"."ItemType" = ${REUSABLE} LEFT JOIN "Locations" AS "l" ON "u"."LocationId" = "l"."Id"
        WHERE "u"."InventoryItemId" ${IN} AND "u"."RetiredAt" IS NULL ORDER BY "u"."Id"`, these);
    collect(more!, pieces, (r) => [r['Name']]);
    const assets = hasAssetNumbers(db);
    collect(serials!, pieces, (r) => [r['SerialNumber'], assets ? r['AssetNumber'] : null]);
    collect(hazard!, all(db, `SELECT "InventoryItemId" AS "Of", "ChemicalName", "CasNumber" FROM "SafetyDataSheets" WHERE "InventoryItemId" ${IN} ORDER BY "Id"`, these),
        (r) => [r['ChemicalName'], r['CasNumber']]);
    const out = [
        // A check place has the pieces that are in check, and no person (stock/check-places.ts)
        ...all(db, `SELECT "r"."InventoryItemId" AS "Of", CASE WHEN "m"."CheckoutRecordId" IS NULL THEN "r"."CheckedOutBy" END AS "By", "r"."JobNumber", "r"."Notes",
            "c"."FirstName", "c"."LastName", "c"."Number" FROM "CheckoutRecords" AS "r"
            INNER JOIN "InventoryItems" AS "i" ON "r"."InventoryItemId" = "i"."Id" AND "i"."ItemType" = ${REUSABLE}
            LEFT JOIN "CheckRecords" AS "m" ON "m"."CheckoutRecordId" = "r"."Id" LEFT JOIN "Clients" AS "c" ON "r"."ClientId" = "c"."Id"
            WHERE "r"."InventoryItemId" ${IN} AND ${CURRENT} ORDER BY "r"."Id"`, these),
        ...all(db, `SELECT "k"."KitItemId" AS "Of", "k"."CheckedOutBy" AS "By", "k"."JobNumber", "k"."Notes", "c"."FirstName", "c"."LastName", "c"."Number" FROM "KitCheckouts" AS "k"
            INNER JOIN "InventoryItems" AS "i" ON "k"."KitItemId" = "i"."Id" AND "i"."ItemType" = ${KIT} LEFT JOIN "Clients" AS "c" ON "k"."ClientId" = "c"."Id"
            WHERE "k"."KitItemId" ${IN} AND ${CURRENT_KIT} ORDER BY "k"."Id"`, these),
    ];
    collect(who!, out, (r) => [r['By'], ...client(r)]);
    collect(job!, out, (r) => [r['JobNumber']]);
    collect(notes!, out, (r) => [r['Notes']]);
    const texts = new Map(all(db, `SELECT "i"."Id", "i"."Name", "i"."SKU", "i"."Location", "i"."Description", "c"."Name" AS "Category", "p"."Brand", "p"."Name" AS "Product", "p"."Description" AS "About"
        FROM "InventoryItems" AS "i" LEFT JOIN "Categories" AS "c" ON "i"."CategoryId" = "c"."Id" LEFT JOIN "ProductMetadata" AS "p" ON "i"."SelectedMetadataId" = "p"."Id"
        WHERE "i"."Id" ${IN} -- any order`, these).map((r) => {
        const id = Number(r['Id']), of = (part: Texts | undefined): string => lines(part?.get(id) ?? []);
        return [id, [lines([r['Name']]), lines([r['SKU']]), lines([r['Location'], r['Category'], ...(more!.get(id) ?? []), r['Description']]),
            lines([r['Brand'], r['Product'], r['About']]), of(hazard), of(serials), of(who), of(job), of(notes)]] as const;
    }));
    write(db, 'SearchItems', ITEM_COLUMNS, ids, texts);
}

/**
 * The checkouts that ended, as Reports > Checked Out lists them: not those that were only in check, whose return is a record of its
 * own. One that was lost in check and written off has no person, but the check place under the name it has now. What was written off without being
 * lost was no checkout: the log says it.
 */
function checkouts(db: Db, ids: readonly number[]): void {
    write(db, 'SearchCheckouts', CHECKOUT_COLUMNS, ids, new Map(all(db, `SELECT "r"."Id", CASE WHEN "m"."CheckoutRecordId" IS NULL THEN "r"."CheckedOutBy" ELSE "p"."Name" END AS "By", "r"."JobNumber", "r"."Notes",
            "c"."FirstName", "c"."LastName", "c"."Number" FROM "CheckoutRecords" AS "r" ${markJoin('r')} LEFT JOIN "Clients" AS "c" ON "r"."ClientId" = "c"."Id"
        WHERE "r"."Id" ${IN} AND NOT (${CURRENT}) AND ("m"."CheckoutRecordId" IS NULL OR "r"."WrittenOffAt" IS NOT NULL) AND NOT ${directSql('r')} -- any order`, JSON.stringify(ids))
        .map((r) => [Number(r['Id']), [lines([r['By'], ...client(r)]), lines([r['JobNumber']]), lines([r['Notes']])]])));
}

function log(db: Db, ids: readonly number[]): void {
    write(db, 'SearchLog', LOG_COLUMNS, ids, new Map(all(db, `SELECT "Id", "Username", "Action", "Details" FROM "ActivityLogs" WHERE "Id" ${IN} -- any order`, JSON.stringify(ids))
        .map((r) => [Number(r['Id']), [lines([r['Username'], r['Details'], ...(r['Details'] === null ? [] : inOthers(String(r['Action']), String(r['Details'])))])]])));
}

export interface Part {
    readonly index: SearchIndex;
    /** Makes the rows of the index with these Ids anew */
    readonly make: (db: Db, ids: readonly number[]) => void;
    /** What a row of the queue about the row itself is called */
    readonly own: string;
    /** By what else a row of the queue can be about: SQL that gives the rows of the index it changes */
    readonly leads: Readonly<Record<string, readonly string[]>>;
    /** The Ids of everything that belongs into the index */
    readonly all: string;
}

export const PARTS = {
    items: {
        index: 'SearchItems', make: items, own: 'item', all: 'SELECT "Id" FROM "InventoryItems" ORDER BY "Id"',
        leads: {
            record: [`SELECT "InventoryItemId" AS "Id" FROM "CheckoutRecords" WHERE "Id" ${IN} -- any order`],
            client: [`SELECT "r"."InventoryItemId" AS "Id" FROM "CheckoutRecords" AS "r" WHERE "r"."ClientId" ${IN} AND ${CURRENT} -- any order`,
                `SELECT "k"."KitItemId" AS "Id" FROM "KitCheckouts" AS "k" WHERE "k"."ClientId" ${IN} AND ${CURRENT_KIT} -- any order`],
            category: [`SELECT "Id" FROM "InventoryItems" WHERE "CategoryId" ${IN} -- any order`],
            tag: [`SELECT "InventoryItemId" AS "Id" FROM "InventoryItemTags" WHERE "TagId" ${IN} -- any order`],
            location: [`SELECT "InventoryItemId" AS "Id" FROM "ItemUnits" WHERE "LocationId" ${IN} -- any order`],
            product: [`SELECT "Id" FROM "InventoryItems" WHERE "SelectedMetadataId" ${IN} -- any order`],
        },
    },
    checkouts: {
        index: 'SearchCheckouts', make: checkouts, own: 'record', all: `SELECT "r"."Id" FROM "CheckoutRecords" AS "r" WHERE NOT (${CURRENT}) ORDER BY "r"."Id"`,
        leads: {
            client: [`SELECT "Id" FROM "CheckoutRecords" WHERE "ClientId" ${IN} -- any order`],
            location: [`SELECT "CheckoutRecordId" AS "Id" FROM "CheckRecords" WHERE "LocationId" ${IN} -- any order`],
        },
    },
    log: { index: 'SearchLog', make: log, own: 'log', all: 'SELECT "Id" FROM "ActivityLogs" ORDER BY "Id"', leads: {} },
} as const satisfies Readonly<Record<string, Part>>;
export type PartName = keyof typeof PARTS;
