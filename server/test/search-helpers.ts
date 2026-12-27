// A database for the tests of the full-text search (#237): one item for each place the search looks into, so that a word in
// only one of them finds only that item.
//
// It is a SQLite file. postgres-search.test.ts and postgres-search-index.test.ts say onPostgresNow() and then load the same tests once more.
import assert from 'node:assert/strict';
import { SERVER } from '../src/audit/who.ts';
import { int, run, scalar, type Db } from '../src/db/db.ts';
import { placeAt } from '../src/db/place.ts';
import { openDb, type At } from './any-db.ts';
import { indexState } from './db-helpers.ts';
import { dbAccess, type DbAccess } from '../src/lib/db-access.ts';
import { findItems } from '../src/modules/search/find.ts';
import { firstItems } from '../src/stock/list.ts';
import { serialKey } from '../src/stock/units.ts';
import { ourDatabase } from './postgres-helpers.ts';
import { write } from './signin-helpers.ts';
import { AT, CONSUMABLE, KIT, REUSABLE, type Cells, type Value } from './stock-read-helpers.ts';
import { setting, sql, stepApp, stepDb } from './step7-helpers.ts';

type Test = Parameters<typeof ourDatabase>[0];
let postgres = false;
/** From now on the databases of this file are on PostgreSQL. */
export const onPostgresNow = (): void => void (postgres = true);
/** The options of a test about what only a SQLite file has. */
export const onlySqlite = (why: string): { skip: string | false } => ({ skip: postgres && why });

/** stepDb, or a new database on PostgreSQL with the same accounts and the module on. */
export function searchPlace(t: { after(fn: () => void): void }, module: string): At {
    if (!postgres) return stepDb(t, module);
    const { place } = ourDatabase(t as Test);
    write(place, ...([[1, 'alex', 0], [2, 'sam', 3]] as const).map(([id, name, role]): [string, ...Value[]] =>
        ["INSERT INTO Users (Id, Username, PasswordHash, Role, IsActive, CreatedAt) VALUES (?, ?, 'x', ?, 1, '2026-01-02 03:04:05')", id, name, role]));
    setting(place, `module.${module}.enabled`, 'true');
    return place;
}

/** The access of the app. */
export const accessTo = (at: At): DbAccess => dbAccess(at, null, placeAt(at).kind === 'postgres' ? '/nowhere' : undefined);

/** Runs several statements, one after the other; none of them has "; " in it. */
export const several = (db: Db, statements: string): void => { for (const statement of statements.split('; ')) run(db, statement); };

export const LATER = '2026-02-05 08:00:00';
export const PLACES = {
    name: 1, sku: 2, location: 3, description: 4, category: 5, tag: 6, shelf: 7, product: 8, hazard: 9, serial: 10, borrower: 11, client: 12, kit: 13, closed: 14, check: 15,
} as const;

/** Every row; `Zebra` with an ending of its own is in one place only. */
export function fill(file: At): void {
    const all: [string, ...Value[]][] = [];    // in one transaction
    const put = (table: string, row: Cells): void => void all.push([`INSERT INTO ${table} (${Object.keys(row).join(', ')}) VALUES (${Object.keys(row).map(() => '?').join(', ')})`, ...Object.values(row)]);
    const item = (Id: number, ItemType: number, row: Cells = {}): void => put('InventoryItems', { Id, ItemType, Name: `item ${Id}`, SKU: `S-${Id}`, Quantity: 1, LocationRequired: 0, MinimumQuantity: 0,
        IsPublic: 0, IsMetadataMatched: 0, CreatedAt: AT, UpdatedAt: AT, CreatedByUserId: 1, ...row });
    const unit = (InventoryItemId: number, SerialNumber: string, row: Cells = {}): void => put('ItemUnits', { InventoryItemId, SerialNumber, SerialKey: serialKey(SerialNumber), CreatedAt: AT, ...row });
    const record = (Id: number, InventoryItemId: number, row: Cells): void => put('CheckoutRecords', { Id, InventoryItemId, Quantity: 1, CheckedOutAt: AT, IsLost: 0, ...row });
    item(1, CONSUMABLE, { Name: 'Zebraname Überkabel, 5 m²' });
    item(2, CONSUMABLE, { SKU: 'ZEBRASKU-2' });
    item(3, CONSUMABLE, { Location: 'Zebraplace' });
    item(4, CONSUMABLE, { Description: 'a zebratext of some length' });
    put('Categories', { Id: 1, Name: 'Zebracategory', LocationRequired: 0 });
    item(5, CONSUMABLE, { CategoryId: 1 });
    item(6, CONSUMABLE);
    put('Tags', { Id: 1, Name: 'Zebratag' });
    put('InventoryItemTags', { InventoryItemId: 6, TagId: 1 });
    put('Locations', { Id: 1, Name: 'Zebrashelf' });
    for (const id of [7, 10, 11, 12, 14, 15]) item(id, REUSABLE);
    unit(7, 'A-7', { LocationId: 1 });
    put('ProductMetadata', { Id: 1, Name: 'Zebraproduct', Brand: 'Zebrabrand', Description: 'Zebraabout', Barcode: '1', Source: 'x', FetchedAt: AT });
    item(8, CONSUMABLE, { SelectedMetadataId: 1 });
    item(9, CONSUMABLE);
    put('SafetyDataSheets', { InventoryItemId: 9, ChemicalName: 'Zebrachemical', CasNumber: '64-17-5', Source: 'x', FetchedAt: AT });
    unit(10, 'ZEBRASERIAL-1');
    unit(10, 'ZEBRAGONE-1', { RetiredAt: LATER });
    record(1, 11, { CheckedOutBy: 'Zebraborrower', JobNumber: 'ZEBRAJOB-1', Notes: 'zebranote' });
    put('Clients', { Id: 1, FirstName: 'Zebrafirst', LastName: 'Zebralast', CreatedAt: AT, UpdatedAt: AT, Number: 'ZEBRANUMBER', Notes: 'Zebrasecret', Address: 'Zebrastreet', Phone: '0815zebraphone', Email: 'zebra@mail.test', DateOfBirth: '1990-01-02' });
    record(2, 12, { CheckedOutBy: 'sam', ClientId: 1, IsLost: 1, CheckedInAt: LATER });
    item(13, KIT);
    put('KitCheckouts', { Id: 1, KitItemId: 13, CheckedOutBy: 'Zebrakitter', Quantity: 1, CheckedOutAt: AT, IsLost: 0, NeedsReconciliation: 0, Notes: 'zebrakitnote' });
    record(3, 14, { CheckedOutBy: 'Zebraformer', CheckedInAt: LATER, Notes: 'zebraended' });
    record(4, 14, { CheckedOutBy: 'x', ClientId: 1, CheckedInAt: LATER, JobNumber: 'ZEBRAOLDJOB', Notes: 'zebraendedtoo' });
    record(5, 15, { CheckedOutBy: 'In check: Zebracheck' });
    put('Locations', { Id: 2, Name: 'Zebracheck' });
    put('CheckPlaces', { LocationId: 2 });
    put('CheckRecords', { CheckoutRecordId: 5, LocationId: 2 });
    put('ActivityLogs', { Id: 1, UserId: 1, Username: 'zebraadmin', Action: 'Updated', EntityType: 'Item', EntityId: 1, Details: 'zebralogone', Timestamp: AT });
    put('ActivityLogs', { Id: 2, UserId: 2, Username: 'zebrastaff', Action: 'Updated', EntityType: 'Item', EntityId: 1, Details: 'zebralogtwo', Timestamp: AT });
    write(file, ...all);
    if (placeAt(file).kind === 'sqlite') return;
    // PostgreSQL does not count the Ids that were given
    const db = openDb(file);
    for (const table of ['InventoryItems', 'CheckoutRecords', 'KitCheckouts', 'ActivityLogs', 'Tags', 'Locations', 'Clients', 'Categories'])
        db.postgres!.own('SELECT setval(pg_get_serial_sequence(quote_ident($1), $2), $3)').get(table, 'Id', int(Number(scalar(db, `SELECT max("Id") FROM "${table}"`))));
    db.close();
}

/** More items named "Mass <id> Teil", with these Ids. */
export const mass = (file: At, from: number, to: number): void => void sql(file, `INSERT INTO InventoryItems (Id, Name, SKU, Quantity, LocationRequired, MinimumQuantity, IsPublic, IsMetadataMatched, CreatedAt, UpdatedAt, CreatedByUserId, ItemType)
    WITH RECURSIVE "n" ("i") AS (SELECT ${from} UNION ALL SELECT "i" + 1 FROM "n" WHERE "i" < ${to}) SELECT "i", 'Mass ' || "i" || ' Teil', 'M-' || "i", 1, 0, 0, 0, 0, '${AT}', '${AT}', 1, 0 FROM "n"`);

/** The database, filled and with a complete index. */
export async function searchDb(t: { after(fn: () => void): void }, ...modules: string[]) {
    const file = searchPlace(t, 'jobs');
    for (const module of modules) setting(file, `module.${module}.enabled`, 'true');
    fill(file);
    const db = accessTo(file);
    await touch(db);
    await ready(file);
    return {
        file, db,
        found: (query: string): readonly number[] | null => db.read((d) => {
            const hits = findItems(d, query);
            return hits === null ? null : [...hits.ids].sort((a, b) => a - b);
        }),
        best: (query: string, limit = 50): number[] => db.read((d) => firstItems(d, query, limit).map((row) => (row as { id: number }).id)),
        set: (key: string, value: boolean) => set(db, `module.${key}`, value),
        write: (sql: string, ...values: (string | number | null)[]) => db.write(SERVER, (d) => run(d, sql, ...values.map((v) => (typeof v === 'number' ? int(v) : v)))),
    };
}

/** A write of the app that changes nothing: it brings the index up to date. */
export const touch = (db: DbAccess): Promise<void> => db.write(SERVER, () => undefined);
export const set = (db: DbAccess, key: string, value: boolean): Promise<unknown> => db.write(SERVER, (d) => run(d,
    "INSERT INTO AppSettings (Key, Value, UpdatedAt) VALUES (?, ?, '2026-01-01 00:00:00') ON CONFLICT (Key) DO UPDATE SET Value = excluded.Value", key, String(value)));

/** Waits until the parts are there and nothing is left for the background. Far more time than it takes: then it names what is left. */
export async function ready(file: At, parts: readonly string[] = []): Promise<void> {
    const until = Date.now() + 60_000;
    for (let state = indexState(file); state.queue > 0 || !parts.every((part) => state.parts.includes(part)); state = indexState(file)) {
        if (Date.now() > until) assert.fail(`the index is not complete after a minute: ${JSON.stringify(state)}`);
        await new Promise((resolve) => setTimeout(resolve, 10));
    }
}
