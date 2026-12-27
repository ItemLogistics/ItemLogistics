// How the index of the full-text search is kept (#237, modules/search/keep.ts): after every kind of change it is what a new
// one would be, in the same transaction; with a second server, after a restore, an import and a damage; and that a booking never
// fails because of it. What is found with it is in search.test.ts.
// Runs on both databases: a restore, a second server and a damaged index are cases of a SQLite file
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { join } from 'node:path';
import { test } from 'node:test';
import { promisify } from 'node:util';
import { SERVER } from '../src/audit/who.ts';
import { all, run } from '../src/db/db.ts';
import { WATCHED } from '../src/db/start/search.ts';
import { emptyIndex, resetSearch } from '../src/db/search-index.ts';
import { rowIdOf } from '../src/db/search-names.ts';
import { asSqlite } from '../src/db/sqlite.ts';
import { holdWrites, releaseWrites } from '../src/lib/db-access.ts';
import { AT_ONCE, isReady, VERSION } from '../src/modules/search/keep.ts';
import { findItems } from '../src/modules/search/find.ts';
import { USER_HEADER } from '../src/visitor.ts';
import { accessTo, execute, fileOf, folderOf, onlySqlite, openDb, type At } from './any-db.ts';
import { digest, indexState, openUnguarded } from './db-helpers.ts';
import { site } from './restore-helpers.ts';
import { fill, mass, ready, searchDb, set, several, touch } from './search-helpers.ts';
import { rows, sql, stepApp, stepDb } from './step7-helpers.ts';

/** Everything the three indexes hold. */
const holds = (file: At): unknown => {
    const db = openDb(file, { readOnly: true, timeoutMs: 10_000 });
    try {
        return ['SearchItems', 'SearchCheckouts', 'SearchLog'].map((index) => all(db, `SELECT ${rowIdOf(db)} AS "Id", * FROM ${index} ORDER BY 1`));
    } finally {
        db.close();
    }
};
/** The index is complete, and it is what a new one is. */
async function right(file: At, what: string): Promise<void> {
    const db = accessTo(file);
    assert.equal(indexState(file).queue, 0, what);
    const kept = holds(file);
    await db.write(SERVER, resetSearch);
    await ready(file);
    assert.deepEqual(kept, holds(file), what);
    db.read((d) => findItems(d, 'zebra'));
}

test('after every kind of change the index is what a new one would be, in the same transaction', async (t) => {
    const { file, db, set } = await searchDb(t);
    await set('search.closed', true);
    await set('search.log', true);
    const at = "'2026-03-01 08:00:00'";
    const steps = [
        "UPDATE InventoryItems SET Name = 'Renamed', SKU = NULL, Location = 'Elsewhere', Description = 'ß' WHERE Id = 1",
        "INSERT INTO InventoryItems (Id, Name, Quantity, LocationRequired, MinimumQuantity, IsPublic, IsMetadataMatched, CreatedAt, UpdatedAt, CreatedByUserId, ItemType) VALUES (50, 'New', 1, 0, 0, 0, 0, 'x', 'x', 1, 1)",
        "UPDATE Categories SET Name = 'Other category'", 'UPDATE InventoryItems SET CategoryId = NULL WHERE Id = 5; DELETE FROM Categories',
        "UPDATE Tags SET Name = 'Other tag'", 'INSERT INTO InventoryItemTags (InventoryItemId, TagId) VALUES (50, 1)', 'DELETE FROM InventoryItemTags WHERE InventoryItemId = 6', 'DELETE FROM Tags; DELETE FROM InventoryItemTags',
        "UPDATE Locations SET Name = 'Other shelf' WHERE Id = 1", "INSERT INTO ItemUnits (InventoryItemId, SerialNumber, SerialKey, CreatedAt, LocationId) VALUES (50, 'NEW-1', 'new-1', 'x', 1)",
        "UPDATE ItemUnits SET SerialNumber = 'NEW-2' WHERE InventoryItemId = 50", `UPDATE ItemUnits SET RetiredAt = ${at} WHERE InventoryItemId = 50`, 'DELETE FROM ItemUnits WHERE InventoryItemId = 7',
        "UPDATE ProductMetadata SET Brand = 'Other brand'", 'UPDATE InventoryItems SET SelectedMetadataId = 1 WHERE Id = 50', 'UPDATE InventoryItems SET SelectedMetadataId = NULL; DELETE FROM ProductMetadata',
        "UPDATE SafetyDataSheets SET CasNumber = '1-1-1'", 'DELETE FROM SafetyDataSheets',
        // A checkout from the beginning to the end, and back out of what ended
        `INSERT INTO CheckoutRecords (Id, InventoryItemId, CheckedOutBy, Quantity, CheckedOutAt, IsLost, JobNumber) VALUES (60, 50, 'Kim', 1, ${at}, 0, 'J-9')`,
        "UPDATE CheckoutRecords SET Notes = 'a note' WHERE Id = 60", 'UPDATE CheckoutRecords SET ClientId = 1 WHERE Id = 60', "UPDATE Clients SET LastName = 'Married', Number = 'C-2'",
        `UPDATE CheckoutRecords SET CheckedInAt = ${at} WHERE Id = 60`, `UPDATE CheckoutRecords SET WrittenOffAt = ${at} WHERE Id = 2`, 'UPDATE CheckoutRecords SET CheckedInAt = NULL WHERE Id = 60',
        `INSERT INTO CheckRecords (CheckoutRecordId, LocationId) VALUES (60, 2)`, `UPDATE CheckoutRecords SET CheckedInAt = ${at} WHERE Id = 60`, 'DELETE FROM CheckRecords WHERE CheckoutRecordId = 60', 'DELETE FROM CheckoutRecords WHERE Id = 60',
        'UPDATE CheckoutRecords SET ClientId = NULL; DELETE FROM Clients', "UPDATE KitCheckouts SET CheckedOutBy = 'Sam', JobNumber = 'J-1'", 'UPDATE KitCheckouts SET IsLost = 1; DELETE FROM KitCheckouts',
        'UPDATE InventoryItems SET ItemType = 0 WHERE Id = 10', "INSERT INTO ActivityLogs (Id, UserId, Username, Action, EntityType, EntityId, Details, Timestamp) VALUES (70, 1, 'alex', 'Updated', 'Item', 1, 'Größe', 'x')",
        'DELETE FROM ActivityLogs WHERE Id = 1', 'DELETE FROM InventoryItems WHERE Id = 11; DELETE FROM CheckoutRecords WHERE InventoryItemId = 11',
    ];
    for (const step of steps) {
        const before = holds(file);
        await db.write(SERVER, (d) => several(d, step));
        assert.equal(indexState(file).queue, 0, step);
        const kept = holds(file);
        assert.notDeepEqual(kept, before, `${step}: it is in the index`);
        await right(file, step);
    }
});

/** For each column a trigger watches a change of it alone, in this order. */
const COLUMNS: readonly (readonly [column: string, value: string, where: string])[] = [
    ['ItemUnits.LocationId', 'NULL', "SerialNumber = 'A-7'"], ['ItemUnits.SerialNumber', "'OTHER-7'", "SerialNumber = 'A-7'"], ['ItemUnits.RetiredAt', "'x'", "SerialNumber = 'OTHER-7'"],
    ['InventoryItemTags.TagId', '2', 'InventoryItemId = 6'], ['Tags.Name', "'Other tag'", 'Id = 2'], ['Categories.Name', "'Other category'", 'Id = 1'],
    ['ProductMetadata.Name', "'Other product'", 'Id = 1'], ['ProductMetadata.Brand', "'Other brand'", 'Id = 1'], ['ProductMetadata.Description', "'Other text'", 'Id = 1'],
    ['SafetyDataSheets.ChemicalName', "'Other chemical'", 'InventoryItemId = 9'], ['SafetyDataSheets.CasNumber', "'1-1-1'", 'InventoryItemId = 9'],
    ['CheckoutRecords.CheckedOutBy', "'Other borrower'", 'Id = 1'], ['CheckoutRecords.JobNumber', "'OTHER-JOB'", 'Id = 1'], ['CheckoutRecords.Notes', "'other note'", 'Id = 1'],
    ['CheckoutRecords.ClientId', '1', 'Id = 1'], ['Clients.FirstName', "'Other first'", 'Id = 1'], ['Clients.LastName', "'Other last'", 'Id = 1'], ['Clients.Number', "'OTHER-NUMBER'", 'Id = 1'],
    ['CheckoutRecords.CheckedInAt', "'x'", 'Id = 1'], ['CheckoutRecords.IsLost', '1', 'Id = 1'], ['CheckoutRecords.WrittenOffAt', "'x'", 'Id = 1'],
    // Written off in check: the group of closed checkouts has the place
    ['CheckoutRecords.WrittenOffAt', "'x'", 'Id = 5'], ['Locations.Name', "'Other place'", 'Id = 2'], ['CheckRecords.LocationId', '1', 'CheckoutRecordId = 5'],
    ['KitCheckouts.CheckedOutBy', "'Other kitter'", 'Id = 1'], ['KitCheckouts.JobNumber', "'OTHER-KIT-JOB'", 'Id = 1'], ['KitCheckouts.Notes', "'other kit note'", 'Id = 1'], ['KitCheckouts.ClientId', '1', 'Id = 1'],
    ['KitCheckouts.CheckedInAt', "'x'", 'Id = 1'], ['KitCheckouts.CheckedInAt', 'NULL', 'Id = 1'], ['KitCheckouts.IsLost', '1', 'Id = 1'],
    ['InventoryItems.Name', "'Other name'", 'Id = 1'], ['InventoryItems.SKU', "'OTHER-SKU'", 'Id = 1'], ['InventoryItems.Location', "'Other shelf'", 'Id = 1'], ['InventoryItems.Description', "'other words'", 'Id = 1'],
    ['InventoryItems.CategoryId', '1', 'Id = 1'], ['InventoryItems.SelectedMetadataId', '1', 'Id = 1'], ['InventoryItems.ItemType', '0', 'Id = 10'],
    ['ActivityLogs.Username', "'other user'", 'Id = 1'], ['ActivityLogs.Details', "'other details'", 'Id = 1'],
];
test('every column that is in the index is watched: a change of it alone is in the index in the same transaction', async (t) => {
    const { file, db, set } = await searchDb(t);
    await set('search.closed', true);
    await set('search.log', true);
    sql(file, "INSERT INTO Tags (Id, Name) VALUES (2, 'Second tag')");
    await touch(db);
    const watched = WATCHED.flatMap(({ table, columns }) => columns.map((column) => `${table}.${column}`));
    assert.deepEqual([...new Set(COLUMNS.map(([column]) => column))].sort(), watched.sort());
    for (const [column, value, where] of COLUMNS) {
        const what = `${column} = ${value} where ${where}`, [table, name] = column.split('.'), before = holds(file);
        await db.write(SERVER, (d) => assert.equal(run(d, `UPDATE ${table} SET ${name} = ${value} WHERE ${where}`), 1, what));
        assert.notDeepEqual(holds(file), before, `${what}: it is in the index`);
        await right(file, what);
    }
});

test('an import: a few items are in the index with it, many at once a moment later', async (t) => {
    const { file, found } = await searchDb(t), { call } = stepApp(file);
    const send = async (names: readonly string[]): Promise<void> => {
        const csv = `Type,Name,Quantity,MinimumQuantity,SKU,Location,Category,ExpiryDate,Description,ScanWarning,Tags\n${names.map((name) => `Consumable,${name},5,,,,,,Bolzen aus Stahl,,`).join('\n')}\n`;
        const mark = 'items'.padEnd(40, '-'), body = `--${mark}\r\nContent-Disposition: form-data; name="csvFile"; filename="items.csv"\r\nContent-Type: text/csv\r\n\r\n${csv}\r\n--${mark}--\r\n`;
        const user = Buffer.from(JSON.stringify({ id: 1, username: 'alex', account: '1:1' })).toString('base64url');
        const res = await call('/api/inventory/import', { method: 'POST', type: `multipart/form-data; boundary=${mark}`, body, headers: { [USER_HEADER]: user } });
        assert.match(await res.text(), /^\{"result":"ok:/);
    };
    await send(['Imported first', 'Imported second']);
    assert.deepEqual([indexState(file).queue, found('stahl imported')!.length, found('second bolzen')!.length], [0, 2, 1]);
    await send(Array.from({ length: AT_ONCE * 2 }, (_, i) => `Many ${i}`));
    await ready(file);
    assert.deepEqual([found('stahl many')!.length, found('bolzen stahl')!.length], [AT_ONCE * 2, AT_ONCE * 2 + 2]);
    await right(file, 'after an import');
});

test('a search alone begins the index, when nothing was written since the start', async (t) => {
    const file = stepDb(t, 'jobs');
    fill(file);
    const db = accessTo(file);
    assert.equal(db.read((d) => findItems(d, 'zebraname')), null, 'the search of before answers');
    await ready(file, ['items']);
    assert.deepEqual(db.read((d) => findItems(d, 'zebraname')!.ids), [1]);
});

test('a write that fails leaves the index as it was, and what does not concern the search costs no row', async (t) => {
    const { file, db } = await searchDb(t), was = holds(file);
    await assert.rejects(db.write(SERVER, (d) => {
        run(d, "UPDATE InventoryItems SET Name = 'Never'");
        throw new Error('no');
    }), /no/);
    assert.deepEqual([holds(file), indexState(file).queue], [was, 0]);
    await db.write(SERVER, (d) => {
        run(d, 'UPDATE InventoryItems SET Quantity = 7, MinimumQuantity = 2');
        run(d, "UPDATE Clients SET Notes = 'x', Phone = '1', Address = 'y'");
        assert.equal(all(d, 'SELECT * FROM SearchQueue').length, 0);
    });
});

test('off: nothing is kept and nothing is noted; on again: everything is there', async (t) => {
    const { file, db, set, found } = await searchDb(t);
    await set('search.enabled', false);
    await db.write(SERVER, (d) => run(d, "UPDATE InventoryItems SET Name = 'Changed while off' WHERE Id = 1"));
    assert.deepEqual(indexState(file), { parts: [], queue: 0, items: 0, checkouts: 0, log: 0 });
    assert.equal(found('off while'), null);
    await set('search.enabled', true);
    assert.deepEqual(indexState(file), { parts: ['items'], queue: 0, items: 15, checkouts: 0, log: 0 });
    assert.deepEqual(found('off while'), [1]);
    await set('search.closed', true);
    await set('search.log', true);
    assert.deepEqual(indexState(file), { parts: ['checkouts', 'items', 'log'], queue: 0, items: 15, checkouts: 2, log: 2 });
    await set('search.closed', false);
    assert.deepEqual(indexState(file), { parts: ['items', 'log'], queue: 0, items: 15, checkouts: 0, log: 2 });
});

test('an index of another version of the rules is made anew', async (t) => {
    const { file, db, found } = await searchDb(t);
    sql(file, 'UPDATE SearchState SET Version = 0');
    sql(file, 'DELETE FROM SearchItems WHERE Name <> \'item 2\'');
    assert.equal(found('zebratag'), null);
    await touch(db);
    assert.deepEqual([indexState(file).items, rows(file, 'SELECT Version FROM SearchState')[0]!['Version'], found('zebratag')], [15, VERSION, [6]]);
});

test('a change to many items at once: the booking does not wait for them, and bookings go on meanwhile', async (t) => {
    const { file, db, found } = await searchDb(t);
    mass(file, 100, 1599);
    await touch(db);
    await ready(file);
    sql(file, "INSERT INTO Categories (Id, Name, LocationRequired) VALUES (9, 'Schrauben', 0)");
    await db.write(SERVER, (d) => run(d, 'UPDATE InventoryItems SET CategoryId = 9 WHERE Id >= 100'));
    assert.ok(indexState(file).queue > 1000, 'left for later');
    assert.equal(found('schrauben 100'), null, 'an index that is not right is not used');
    await db.write(SERVER, (d) => run(d, 'UPDATE InventoryItems SET Quantity = 5 WHERE Id = 1'));
    await ready(file);
    assert.deepEqual([found('schrauben 1599'), found('schrauben')!.length], [[1599], 1500]);
    // One row of the queue that leads to all of them
    await db.write(SERVER, (d) => run(d, "UPDATE Categories SET Name = 'Muttern' WHERE Id = 9"));
    await ready(file);
    assert.equal(found('muttern')!.length, 1500);
    await right(file, 'after both');
});

test('the module off and on again while bookings run: each of them is saved, and at the end the index is what a new one would be', async (t) => {
    const { file, db, set, found } = await searchDb(t);
    mass(file, 100, 899);
    const book = async (): Promise<void> => {
        for (let i = 0; i < 40; i++) {
            await db.write(SERVER, (d) => assert.equal(run(d, "UPDATE InventoryItems SET Name = 'Booked ' || ? WHERE Id = ?", String(i), BigInt(100 + i)), 1));
            await new Promise((resolve) => setImmediate(resolve));
        }
    };
    const switches = async (): Promise<void> => {
        for (const on of [false, true, false, true]) {
            await set('search.enabled', on);
            await new Promise((resolve) => setTimeout(resolve, 20));
        }
    };
    await Promise.all([book(), switches()]);
    await ready(file, ['items']);
    assert.deepEqual([indexState(file).items, found('booked')!.length, found('teil mass')!.length], [815, 40, 760]);
    await right(file, 'after all of it');
});

test('while writes are held back for a restore the background waits, and goes on after it', onlySqlite('only a SQLite file is restored in the app'), async (t) => {
    const { file, db, found } = await searchDb(t);
    mass(file, 100, 1099);
    await touch(db);
    holdWrites();
    try {
        await new Promise((resolve) => setTimeout(resolve, 100));
        assert.ok(indexState(file).queue > 0);
    } finally {
        releaseWrites();
    }
    await touch(db);
    await ready(file);
    assert.deepEqual(found('mass 1099'), [1099]);
});

const second = promisify(execFile);
/** What another server on the same file does: the same code in a process of its own. */
const OTHER = `
const [, file, work] = process.argv, src = new URL(${JSON.stringify(new URL('../src/', import.meta.url).href)});
const { dbAccess } = await import(new URL('lib/db-access.ts', src));
const { run } = await import(new URL('db/sqlite.ts', src));
const { SERVER } = await import(new URL('audit/who.ts', src));
const db = dbAccess(file);
if (work === 'once') await db.write(SERVER, (d) => run(d, "UPDATE InventoryItems SET Name = 'From the other server' WHERE Id = 1"), { deadlineMs: 60000 });
else for (let i = 0; i < 40; i++) await db.write(SERVER, (d) => run(d, "UPDATE InventoryItems SET Description = 'other server ' || ? WHERE Id % 40 = ?", String(i), BigInt(i)), { deadlineMs: 60000 });
`;
test('two servers on one database: what one writes the other finds, also while both make the index', onlySqlite('one server for each database with PostgreSQL'), async (t) => {
    const { file, db, found } = await searchDb(t);
    const other = (work: string) => second(process.execPath, ['--input-type=module', '-e', OTHER, fileOf(file), work], { env: { PATH: process.env['PATH'] } });
    await other('once');
    assert.deepEqual(found('server other'), [1], 'at once: it was committed with the change');
    mass(file, 100, 1599);
    await touch(db);
    const running = other('many');
    for (let i = 0; i < 40; i++) await db.write(SERVER, (d) => run(d, "UPDATE InventoryItems SET Name = 'mine ' || ? WHERE Id % 37 = ?", String(i), BigInt(i % 37)), { deadlineMs: 60_000 });
    await running;
    // The process of the other one is gone; this one goes on with what it left
    await touch(db);
    await ready(file);
    assert.ok(found('mine server')!.length > 100);
    await right(file, 'after both');
});

for (const [what, damage] of Object.entries({
    'its data is not that of an index': "UPDATE SearchItems_data SET block = x'00ff00ff00ff00ff'",
    'the number of its format is wrong': "UPDATE SearchItems_config SET v = 99 WHERE k = 'version'",
    'a table behind it is empty': 'DELETE FROM SearchItems_content',
})) test(`a damaged index, ${what}: a search answers as before the search, a booking is saved, and it is made again`, onlySqlite('an index of SQLite'), async (t) => {
    const { file, db, set } = await searchDb(t), { call } = stepApp(file);
    await set('jobs.enabled', true);
    // SQLite refuses such a write to every connection of the app
    const raw = openUnguarded(file);
    execute(raw, damage);
    raw.close();
    const search = await call('/api/inventory/search?q=Zebraname&limit=9');
    assert.equal(search.status, 200);
    await db.write(SERVER, (d) => run(d, "UPDATE InventoryItems SET Name = 'Booked all the same' WHERE Id = 1"));
    assert.equal(rows(file, 'SELECT Name FROM InventoryItems WHERE Id = 1')[0]!['Name'], 'Booked all the same');
    db.read((d) => findItems(d, 'same booked'));
    await touch(db);
    await ready(file);
    if (!db.read((d) => isReady(d, 'items'))) assert.fail('it is ready again');
    await right(file, what);
});

test('a write without the tables of the search is made as ever', onlySqlite('PostgreSQL is used only after migrate'), async (t) => {
    const file = join(folderOf(stepDb(t, 'kits')), 'other.db');
    const db = openDb(file);
    // What the recorder asks before every write
    execute(db, 'CREATE TABLE T (A TEXT); CREATE TABLE AppSettings (Key TEXT, Value TEXT); CREATE TABLE AuditValues (EntryId INTEGER, Data TEXT)');
    db.close();
    await accessTo(file).write(SERVER, (d) => run(d, "INSERT INTO T VALUES ('x')"));
    assert.equal(rows(file, 'SELECT * FROM T').length, 1);
});

test('a restore: the backup brings no index, everything else is the same, and the first write makes a new one', onlySqlite('only a SQLite file is restored in the app'), async (t) => {
    const s = site(t), db = accessTo(s.live);
    sql(s.live, 'DELETE FROM InventoryItems');
    fill(s.live);
    await touch(db);
    await set(db, 'module.search.log', true);
    const upload = s.backup();
    assert.ok(indexState(upload).items > 0, 'the download has it, as it is a copy of the file');
    await db.write(SERVER, (d) => run(d, "UPDATE InventoryItems SET Name = 'After the backup'"));
    assert.equal(await s.restore(upload), null);
    assert.deepEqual(indexState(s.live), { parts: [], queue: 0, items: 0, checkouts: 0, log: 0 });
    assert.equal(db.read((d) => findItems(d, 'zebraname 5')), null);
    await touch(db);
    await ready(s.live);
    assert.deepEqual(db.read((d) => [findItems(d, 'zebraname 5')!.ids, findItems(d, 'After the backup')!.ids]), [[1], []]);
    await right(s.live, 'after a restore');
});

test('an index that is emptied and made again is the same table, and the digest of the data does not know it', onlySqlite('an index of SQLite'), async (t) => {
    const { file } = await searchDb(t), db = openDb(file);
    t.after(() => db.close());
    const was = digest(asSqlite(db));
    emptyIndex(db, 'SearchItems');
    assert.deepEqual(digest(asSqlite(db)), was);
});
