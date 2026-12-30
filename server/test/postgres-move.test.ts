// `database move` (src/db/postgres/move.ts, #50): all data of a SQLite file goes into an empty PostgreSQL database and is compared there; what
// PostgreSQL cannot keep is changed only where that is said, and named, or refused. A move that is stopped: postgres-move-stop.test.ts; a server
// before and after it: postgres-move-server.test.ts.
import assert from 'node:assert/strict';
import { existsSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { connectTo } from '../src/db/open.ts';
import { MIGRATIONS } from '../src/db/migrations.ts';
import { placeText } from '../src/db/place.ts';
import { Postgres } from '../src/db/postgres/client.ts';
import { Lost, PostgresError } from '../src/db/postgres/errors.ts';
import { ServerLock } from '../src/db/postgres/server-lock.ts';
import { createSessionStore } from '../src/signin/store.ts';
import { currentDb, fileHash, tempFolder } from './db-helpers.ts';
import { ALEX_TOKEN, companies } from './db-next-cases.ts';
import { command, dataFolder, moveIt, noteOf, numbersIn, onFile, rowsAt, rowsOf, SECRET } from './postgres-move-cases.ts';
import { inDatabase, onPostgres, placeOf, psql, testDatabase } from './postgres-helpers.ts';
import { frozenPostgres, leftOver, numbersOf, valuesOf } from './postgres-migrate-cases.ts';
import { ownCluster } from './postgres-start-helpers.ts';

const NOTHING = "SELECT relname FROM pg_class WHERE relnamespace = 'public'::regnamespace";
test('a file with rows in every table is moved: the same rows, numbers, sign-ins and history, and audit check says the same before and after', onPostgres, async (t) => {
    // The rows of 1.0.0, and a value in what came after it
    const { data, file } = dataFolder(t, "UPDATE ItemUnits SET AssetNumber = 'inv-1', AssetKey = 'INV-1' WHERE Id = 1; INSERT INTO Conditions (Name, Color) VALUES ('Broken', '#dc3545'); UPDATE ItemUnits SET ConditionId = 1 WHERE Id = 1"
        + `; INSERT INTO PreparedOrders (ForName, ReviewOn, CreatedAt, CreatedBy) VALUES ('Kai', '2026-12-27', '2026-12-20 08:00:00', 'ada'); INSERT INTO PreparedConsumables (OrderId, InventoryItemId, Quantity) VALUES (1, 3, 2);
            INSERT INTO CheckoutRecords (InventoryItemId, CheckedOutBy, Quantity, CheckedOutAt, IsLost) VALUES (2, 'Prepared order 1', 1, '2026-12-20 08:00:00', 0); INSERT INTO CheckRecords VALUES (5, NULL); INSERT INTO PreparedRecords VALUES (5, 1, NULL);
            INSERT INTO ClientServices (ClientId, Name, Number, StartsOn, EndsOn, Notes, CreatedAt, UpdatedAt) VALUES (1, 'Wartung "X"', 'V-1', '2026-01-01', '2026-12-31', 'süß', '2026-12-20 08:00:00', '2026-12-20 08:00:00');
            UPDATE CheckoutRecords SET ServiceId = 1 WHERE Id = 1; UPDATE KitCheckouts SET ServiceId = 7;
            INSERT INTO SoftwareEntries (Name, Version, Seats, LicenceKey, EndsOn, RemindDays, CheckEvery, CheckUnit, NextCheckOn, CheckedOn, CheckedBy, EndSeenFor, Notes, CreatedAt, UpdatedAt)
                VALUES ('Büro "X"', '13', 10, '-----BEGIN' || char(13, 10) || 'ä''ß	=' || char(10) || '-----END', '2027-01-31', 60, 1, 1, '2027-01-01', '2026-12-01', 'ada', '2027-01-31', 'a' || char(10) || 'b', '2026-12-20 08:00:00', '2026-12-20 08:00:00');
            INSERT INTO DeviceSoftware (SoftwareId, UnitId, CreatedAt) VALUES (1, 1, '2026-12-20 08:00:00'); UPDATE Categories SET HasSoftware = 1 WHERE Id = 1;
            INSERT INTO Seals (UnitId, Number, NumberKey, SealedAt, SealedBy, LookedAt, LookedBy, EndedAt, EndedBy, Outcome, TouchedAt) VALUES
                (1, 'Süß-1', 'SÜß-1', '2026-12-20 08:00:00', 'ada', '2026-12-21 08:00:00', 'kim', '2026-12-22 08:00:00', 'kim', 'Broken', '2026-12-22 09:00:00'), (99, 'a-2', 'A-2', '2026-12-20 08:00:00', 'ada', '2026-12-20 08:00:00', 'ada', NULL, NULL, NULL, NULL)`), address = testDatabase(t), env = { ITEMLOGISTICS_DATABASE: address, ITEMLOGISTICS_DATA: data };
    noteOf(file);
    const before = rowsOf(file), numbers = numbersIn(file), check = await command(['audit', 'check', '--db', file]);
    const tables = new Set(before.map((line) => line.split(' ')[1]));
    // All but SchemaMigrations, which has the id of the start and is compared by the move itself
    assert.deepEqual(onFile(file, (db) => db.prepare("SELECT name FROM sqlite_schema WHERE type = 'table' AND name NOT LIKE 'sqlite%' AND name NOT LIKE 'Search%' ORDER BY name").all()
        .map((row) => String(row['name'])).filter((name) => !tables.has(name))), ['SchemaMigrations']);
    assert.match(check.out, /"note": \{[^}]*"found": true/);

    const { code, out, events } = await command(['database', 'move', '--from', file], env);
    assert.deepEqual([code, events], [0, ['move-start', 'moved']], out);
    assert.match(out, /"next":"start the service with the address in \/etc\/itemlogistics\/database\.env/);
    assert.deepEqual([rowsAt(address), rowsOf(file), leftOver(address)], [before, before, []]);
    const now = numbersOf(address);
    for (const [name, last] of numbers) if (!name.startsWith('Search')) assert.equal([...now].find(([sequence]) => sequence === `${name}_Id_seq`)?.[1], last, name);
    const after = await command(['audit', 'check'], env);
    assert.deepEqual([after.code, after.out, after.err], [check.code, check.out, '']);

    // The triggers are on again, and a sign-in of before counts
    assert.throws(() => psql(address, 'DELETE FROM "AuditEntries"'), /only added to/);
    const place = placeOf(address), server = connectTo(place, null);
    t.after(() => server.close());
    assert.equal(createSessionStore(place).check(ALEX_TOKEN)?.username, 'alex');
    // Once more: it was done
    const then = rowsAt(address);
    const again = await command(['database', 'move', '--from', file], env);
    assert.deepEqual([again.code, again.events, rowsAt(address)], [0, ['moved'], then], again.out);
    assert.match(again.out, /it was moved already/);
    // Into another one: refused, until the mark is taken away
    const other = testDatabase(t), refused = moveIt(other, file);
    assert.match(refused.reason, /^the data of this file was moved to PostgreSQL t_\w+ on .* on \d{4}-.*: to work with the file again, run database use --db /);
    assert.deepEqual(valuesOf(other, NOTHING), []);
});

/** The other columns for an amount, each with 3.9 in its first row. */
const AMOUNTS = ['CheckoutRecords.Quantity', 'InventoryItems.CheckedOutCount', 'InventoryItems.OutForMaintenanceCount', 'ItemCosts.UsefulLifeMonths', 'KitCheckouts.Quantity', 'KitComponents.Quantity',
    'KitConsumableAllocations.AllocatedQuantity', 'KitConsumableAllocations.UsedQuantity', 'MaintenanceSchedules.IntervalValue', 'MaintenanceVisits.Quantity', 'NumberTemplates.Digits', 'NumberTemplates.NextNumber', 'PreparedConsumables.HandedOver', 'PreparedConsumables.Quantity',
    'SoftwareEntries.CheckEvery', 'SoftwareEntries.RemindDays', 'SoftwareEntries.Seats'].map((name) => name.split('.') as [string, string]);
test('odd values: amounts become whole numbers, a sign-in and a message with one stay behind, all of them are named', onPostgres, (t) => {
    const { file } = dataFolder(t, `
        UPDATE InventoryItems SET Quantity = 7.9, MinimumQuantity = ' 12 pieces' WHERE Id = (SELECT min(Id) FROM InventoryItems);
        UPDATE StockMovements SET Quantity = -2.5 WHERE Id = (SELECT min(Id) FROM StockMovements);
        UPDATE InventoryItems SET LostCount = 'none' WHERE Id = (SELECT max(Id) FROM InventoryItems);
        UPDATE Tags SET Name = 'a' || char(0) || 'b' WHERE Id = (SELECT min(Id) FROM Tags);
        INSERT INTO Notifications (Id, Kind, Name, Payload, CreatedAt) VALUES (900, 'notice', 'checkout', '{}', '2026-01-01 00:00:00'), (901, 'notice', 'checkout', '{}', 1);
        INSERT INTO NotificationDeliveries (Id, NotificationId, "Key", Channel, Target, State, NextAt, NotAfter, CreatedAt) VALUES (900, 900, 'a', 'mail', 'x', 'pending', 1, 2, 3), (901, 901, 'b', 'mail', 'x', 'pending', 1, 2, 3), (902, 901, 'c', 'mail', 'y', 'pending', 1.5, 2, 3);
        INSERT INTO PreparedConsumables (OrderId, InventoryItemId, Quantity) VALUES (1, 3, 2);
        INSERT INTO SoftwareEntries (Name, Seats, RemindDays, CheckEvery, CheckUnit, CreatedAt, UpdatedAt) VALUES ('Office', 10, 60, 1, 1, '2026-12-20 08:00:00', '2026-12-20 08:00:00');
        INSERT INTO Sessions SELECT 'odd', UserId, UserCreatedAt, Stamp, Persistent, 'secret', ExpiresAt, RenewedAt, EndedAt FROM Sessions LIMIT 1;
        UPDATE sqlite_sequence SET seq = 0 WHERE name = 'Tags'; ${AMOUNTS.map(([table, column]) => `UPDATE ${table} SET ${column} = 3.9 WHERE Id = (SELECT min(Id) FROM ${table})`).join('; ')}`);
    const address = testDatabase(t), before = rowsOf(file), [low, high, move, tag, top] = onFile(file, (db) => ['min(Id) FROM InventoryItems', 'max(Id) FROM InventoryItems', 'min(Id) FROM StockMovements', 'min(Id) FROM Tags', 'max(Id) FROM Tags']
        .map((what) => Number(db.prepare(`SELECT ${what}`).get()![what.split(' ')[0]!])));
    const { code, reason, all } = moveIt(address, file), CUT = 'a fraction or a text, cut to a whole number: look at it, as a page that went by the fraction can say something else now', OUT = 'left out: a sign-in, or a message with its deliveries, that has something else where a whole number belongs';
    assert.equal(code, 0, reason);
    const sorted = <T>(list: T[]): T[] => list.sort((a, b) => (JSON.stringify(a) < JSON.stringify(b) ? -1 : 1));
    assert.deepEqual(sorted(all('converted')), sorted([
        ...AMOUNTS.map(([table, column]) => ({ table, column, what: CUT, rows: 1, first: 'Id 1' })),
        { table: 'InventoryItems', column: 'LostCount', what: CUT, rows: 1, first: `Id ${high}` }, { table: 'InventoryItems', column: 'MinimumQuantity', what: CUT, rows: 1, first: `Id ${low}` },
        { table: 'InventoryItems', column: 'Quantity', what: CUT, rows: 1, first: `Id ${low}` }, { table: 'StockMovements', column: 'Quantity', what: CUT, rows: 1, first: `Id ${move}` },
        { table: 'Tags', column: 'Name', what: 'the character 0 became U+FFFD', rows: 1, first: `Id ${tag}` },
    ]));
    const left = all('left-out').map(({ table, rows, first, what }) => { assert.equal(what, OUT); return [table, rows, table === 'Sessions' ? String(first).replace(/\d+/, 'n') : first]; });
    assert.deepEqual(left.sort(), [['NotificationDeliveries', 2, 'Id 900, Id 902'], ['Notifications', 1, 'Id 900'], ['Sessions', 1, 'row n']]);
    const expected = before.filter((line) => !/"Id","?(900|902|odd)"?\]/.test(line)).map((line) => line.replace('["Quantity",7.9]', '["Quantity",7]').replace('["MinimumQuantity"," 12 pieces"]', '["MinimumQuantity",12]')
        .replace('["Quantity",-2.5]', '["Quantity",-2]').replace('["LostCount","none"]', '["LostCount",0]').replace('a\\u0000b', 'a\uFFFDb').replaceAll(',3.9]', ',3]')).sort();
    assert.deepEqual([before.length - expected.length, rowsAt(address)], [4, expected]);
    // The file itself keeps them, and no number is given out twice, also of a row that stayed behind
    assert.deepEqual(rowsOf(file), before);
    assert.deepEqual(['Notifications', 'Tags'].map((table) => numbersOf(address).get(`${table}_Id_seq`)), [901, top]);
});

test('the character 0 in a text that is a key: its row comes in another order in PostgreSQL, and is the same', onPostgres, (t) => {
    const cached = (query: string, result = "'{}'"): string => `INSERT INTO LookupCache VALUES ('pubchem', ${query}, 1, 'none', ${result}, '2026-12-16 09:00:00', '2027-01-16 09:00:00');`;
    const address = testDatabase(t), { file } = dataFolder(t, `${cached("'a' || char(0) || 'b'", 'char(65533)')} ${cached("'a1'")} ${cached("'aä'")} ${cached("'a' || char(128512)")} ${cached("'a' || char(0, 0)")}
        INSERT INTO NodeState VALUES ('odd' || char(0), 'x'), ('odd.', 'y');`), before = rowsOf(file);
    const { code, reason, all } = moveIt(address, file);
    assert.equal(code, 0, reason);
    assert.deepEqual(all('converted').map(({ table, column, rows }) => [table, column, rows]), [['LookupCache', 'Query', 2], ['NodeState', 'Key', 1]]);
    assert.deepEqual(rowsAt(address), before.map((line) => line.replaceAll('\\u0000', '\uFFFD')).sort());
});

test('what cannot go along is refused with its table, Id and column, before anything is written', onPostgres, (t) => {
    const address = testDatabase(t), refused = (change: string, reason: RegExp): void => {
        const { file } = dataFolder(t, change), before = fileHash(file), done = moveIt(address, file);
        assert.deepEqual([done.code, done.events.at(-1), valuesOf(address, NOTHING), fileHash(file)], [1, 'refused', [], before], change);
        assert.match(done.reason, reason, change);
        assert.match(String(done.said('refused')?.['note']), /^nothing was moved: the server can go on with the file/);
        assert.equal(onFile(file, (db) => db.prepare("SELECT count(*) AS n FROM NodeState WHERE Key LIKE 'database.%'").get()!['n']), 0);
    };
    const HAS = '^the file has values that PostgreSQL cannot keep as they are: ';
    const one = (change: string, reason: string): void => refused(change, new RegExp(`${HAS}${reason}$`));
    one("UPDATE InventoryItems SET Quantity = x'01' WHERE Id = 1", 'InventoryItems, Id 1: Quantity holds bytes and not a whole number');
    one("UPDATE Tags SET Name = x'00ff' WHERE Id = 1", 'Tags, Id 1: Name holds bytes and not a text');
    one("UPDATE Tags SET Name = CAST(x'41ff42' AS TEXT) WHERE Id = 1", 'Tags, Id 1: Name has bytes that are no text');
    // Cut off in the middle of a character: as many bytes as U+FFFD has
    one("UPDATE Tags SET Name = CAST(x'41f09f98' AS TEXT) WHERE Id = 1", 'Tags, Id 1: Name has bytes that are no text');
    one('UPDATE InventoryItems SET Quantity = 3000000000.5 WHERE Id = 1', 'InventoryItems, Id 1: Quantity is not a whole number');
    // A role, a flag, a kind and the Id of another row would mean something else
    one("UPDATE Users SET Role = 'none' WHERE Id = 1", 'Users, Id 1: Role is not a whole number');
    one("UPDATE Users SET IsActive = 0.5 WHERE Id = 1", 'Users, Id 1: IsActive is not a whole number');
    one("UPDATE InventoryItems SET ItemType = 1.5 WHERE Id = 1", 'InventoryItems, Id 1: ItemType is not a whole number');
    one('UPDATE InventoryItems SET CategoryId = 1.5 WHERE Id = 1', 'InventoryItems, Id 1: CategoryId is not a whole number');
    one('INSERT INTO Tags (Id, Name) VALUES (9007199254740993, \'far\')', 'Tags, Id 9007199254740993: Id is beyond 2\\^53, which the app cannot read; Tags: the last Id that was given out is no whole number up to 2\\^53, and the app cannot read it');
    one("UPDATE sqlite_sequence SET seq = 'x' WHERE name = 'Tags'", 'Tags: the last Id that was given out is no whole number up to 2\\^53, and the app cannot read it');
    // Two that must differ, and would not any more
    const SAME = 'would be the same as in another row, as PostgreSQL cannot store the character 0 and U\\+FFFD takes its place';
    one("INSERT INTO Tags (Id, Name) VALUES (50, 'q' || char(0)), (51, 'q' || char(65533))", `Tags, Id 50: Name ${SAME}`);
    one("INSERT INTO Tags (Id, Name) VALUES (50, char(0, 65533)), (51, char(65533, 0))", `Tags, Id 51: Name ${SAME}`);
    one("INSERT INTO LookupCache SELECT Service, 'q' || char(n), Version, Outcome, Result, FetchedAt, ExpiresAt FROM LookupCache, (SELECT 0 AS n UNION SELECT 65533)", `LookupCache, row 2: Query ${SAME}`);
    // The history keeps its hashes: nothing in it is changed
    const free = 'DROP TRIGGER TR_AuditEntries_Update; UPDATE AuditEntries SET ', trigger = '; CREATE TRIGGER "TR_AuditEntries_Update"';
    const text = onFile(dataFolder(t).file, (db) => String(db.prepare("SELECT sql FROM sqlite_schema WHERE name = 'TR_AuditEntries_Update'").get()!['sql'])).replace(/^CREATE TRIGGER "TR_AuditEntries_Update"/, trigger);
    const id = onFile(dataFolder(t).file, (db) => Number(db.prepare('SELECT max(Id) AS n FROM AuditEntries').get()!['n']));
    one(`${free}Username = 'a' || char(0) WHERE Id = ${id}${text}`, `AuditEntries, Id ${id}: Username has the character 0, which PostgreSQL cannot store, and an entry of the history must stay as it is`);
    one(`${free}Batch = 1.5 WHERE Id = ${id}${text}`, `AuditEntries, Id ${id}: Batch is not a whole number, and an entry of the history must stay as it is`);
    // An entry of an index has room for 2,704 bytes; more than 600 characters alone are no reason
    one(`UPDATE Tags SET Name = '${'ü'.repeat(1_400)}' WHERE Id = 1`, 'Tags, Id 1: Name is too long for an index of PostgreSQL \\(2800 bytes\\)');
    // The first 20 of them are named
    refused(`WITH RECURSIVE n(i) AS (SELECT 5000 UNION ALL SELECT i + 1 FROM n WHERE i < 5024) INSERT INTO Tags (Id, Name) SELECT i, CAST('x' || i AS BLOB) FROM n`, new RegExp(`${HAS}Tags, Id 5000: .*Tags, Id 5019: Name holds bytes and not a text; and 5 more$`));
    const long = dataFolder(t, `UPDATE Tags SET Name = '${'x'.repeat(2_600)}' WHERE Id = 1`), done = moveIt(address, long.file);
    assert.equal(done.code, 0, done.reason);
});

test('only a stopped server, an empty database and a file of this release', onPostgres, async (t) => {
    const address = testDatabase(t), { data, file } = dataFolder(t), folder = tempFolder(t), at = (name: string): string => join(folder, name);
    const refused = (from: string, reason: RegExp, options: Parameters<typeof moveIt>[2] = {}, to = address): void => {
        const done = moveIt(to, from, options);
        assert.equal(done.code, 1);
        assert.match(done.reason, reason);
    };
    // A server holds a connection to the file all the time, and one to PostgreSQL with its lock
    onFile(file, (db) => {
        db.prepare('SELECT count(*) FROM Users').get();
        refused(file, /^a server or another program has the file open: stop it first \(sudo systemctl stop itemlogistics\)$/);
    });
    const running = new Postgres(placeOf(address), null);
    try {
        assert.equal(new ServerLock(running).take(), true);
        refused(file, /^a server is using this database: stop it first/);
    } finally { running.close(); }
    // The look at the file can take longer than PostgreSQL lets a connection be silent, and nobody else gets the lock meanwhile
    const silent = testDatabase(t), other = new Postgres(placeOf(silent), null), slow = dataFolder(t), locks: boolean[] = [];
    psql(silent, `ALTER DATABASE ${/\/(t_\w+)/.exec(silent)![1]!} SET idle_session_timeout = '500ms'`);
    try {
        const done = moveIt(silent, slow.file, { check: () => {
            Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, locks.length === 0 ? 1_500 : 1);
            locks.push(new ServerLock(other).take());
            return {};
        } });
        assert.deepEqual([done.code, locks], [0, [false, false]], done.reason);
    } finally { other.close(); }
    // A server PostgreSQL that the app cannot use, before anything is made there
    const latin = `l_${/t_(\w+)/.exec(address)![1]!}`, user = `u_${latin}`;
    psql(address, `CREATE DATABASE ${latin} ENCODING 'LATIN1' LOCALE_PROVIDER libc LOCALE 'C' TEMPLATE template0`);
    t.after(() => psql(inDatabase('postgres'), `DROP DATABASE ${latin} WITH (FORCE)`));
    refused(file, /^the encoding of the database is LATIN1; it must be UTF8/, {}, inDatabase(latin));
    psql(address, `CREATE ROLE ${user} LOGIN`);
    t.after(() => psql(inDatabase('postgres'), `DROP ROLE ${user}`));
    refused(file, new RegExp(`^the account ${user} may not create tables in this database: make it the owner`), {}, address.replace(/user=\w+/, `user=${user}`));
    const full = frozenPostgres(t);
    refused(file, /^the database is not empty \(table .* more\): nothing is ever overwritten, make a new one$/, {}, full);

    refused(at('nowhere.db'), /^there is no such file$/);
    assert.ok(!existsSync(at('nowhere.db')), 'none is made');
    writeFileSync(at('text.db'), 'no database at all, but long enough to be read as one'.repeat(20));
    refused(at('text.db'), /^the file cannot be used: /);
    writeFileSync(at('empty.db'), '');
    refused(at('empty.db'), /^the file has no tables of the app$/);
    refused(file, /^the file has the tables of v0007_seals, and this release those of v0002_companies: start this release once with the file, or run migrate --db <file>, and move it then$/, { migrations: [...MIGRATIONS, companies] });
    currentDb(at('changed.db'));
    onFile(at('changed.db'), (db) => db.exec('ALTER TABLE Tags ADD COLUMN Mine TEXT'));
    refused(at('changed.db'), /^the tables of the file are not those of this release: table Tags$/);
    currentDb(at('copy.db'));
    onFile(at('copy.db'), (db) => db.exec(`PRAGMA application_id = ${0x494c5047}`));
    refused(at('copy.db'), /^this is a copy of a PostgreSQL database: it is read with database put-back$/);
    // Without WAL a server that has it open would not show
    onFile(file, (db) => db.exec('PRAGMA journal_mode = DELETE'));
    refused(file, /^the file is not in WAL mode, /, { dataDir: data });
    // The same through a link to the folder, and when the file of the server is itself a link to another place
    const linked = tempFolder(t);
    symlinkSync(data, at('data'));
    symlinkSync(file, join(linked, 'inventory.db'));
    for (const [from, dataDir] of [[join(at('data'), 'inventory.db'), data], [file, at('data')], [join(linked, 'inventory.db'), linked], [file, linked]] as const) refused(from, /^the file is not in WAL mode, /, { dataDir });
    assert.deepEqual(valuesOf(address, NOTHING), []);

    // Of two sides that differ nothing stays
    for (const [change, reason] of [['UPDATE "Vendors" SET "Name" = "Name" || \'x\'', /^failed: Vendors is not the same in PostgreSQL and in the file/], ['UPDATE "AuditEntries" SET "Hash" = "Hash"', null]] as const) {
        let left = 1;
        const done = moveIt(address, file, {}, (db) => {
            const own = db.own.bind(db);
            db.own = (text) => { if (reason !== null && text.startsWith('ALTER TABLE "Vendors" ENABLE') && left-- > 0) own(change).run(); return own(text); };
        }), { code } = done;
        if (reason === null) { assert.equal(code, 0, done.reason); continue; }
        assert.match(done.reason, reason);
        assert.deepEqual([code, valuesOf(address, NOTHING), onFile(file, (db) => db.prepare("SELECT Key FROM NodeState WHERE Key LIKE 'database.%'").all())], [1, [], []]);
    }
    // The history is checked on both sides
    let calls = 0;
    const second = dataFolder(t), empty = testDatabase(t);
    refused(second.file, /^failed: the check of the history does not say the same in PostgreSQL and in the file$/, { check: () => ({ call: ++calls }) }, empty);
    assert.deepEqual(valuesOf(empty, NOTHING), []);
});

test('the command: wrong use, root, a wrong address, and use', onPostgres, async (t) => {
    const { data, file } = dataFolder(t), address = testDatabase(t);
    for (const args of [['move'], ['move', '--from'], ['move', '--from', 'x.db'], ['move', '--db', file], ['move', '--from', file, 'y'], ['use'], ['use', '--from', file]]) {
        const { code, out, err } = await command(['database', ...args], { ITEMLOGISTICS_DATABASE: address });
        assert.deepEqual([code, out], [2, ''], args.join(' '));
        assert.match(err, /^usage: node server\.mjs database check\n.*database move --from <absolute file>/s);
    }
    const none = await command(['database', 'move', '--from', file]);
    assert.deepEqual([none.code, none.out], [2, '']);
    assert.match(none.err, /^ITEMLOGISTICS_DATABASE is not set/);
    const { databaseCommand } = await import('../src/database-cli.ts'), said: string[] = [];
    if (process.getuid!() !== 0) {
        assert.equal(databaseCommand(['move', '--from', file], (line) => said.push(line), { ITEMLOGISTICS_DATABASE: address }, 0), 2);
        assert.match(said.join(), /never as root/);
    }
    for (const wrong of [`mysql://user:${SECRET}@host/x`, `postgres://user:${SECRET}@host/x`]) assert.equal((await command(['database', 'move', '--from', file], { ITEMLOGISTICS_DATABASE: wrong })).code, 2);
    const nowhere = await command(['database', 'move', '--from', file], { ITEMLOGISTICS_DATABASE: `postgres:///x?host=${data}&user=nobody` });
    assert.deepEqual([nowhere.code, nowhere.events], [1, ['refused']]);
    const unmarked = await command(['database', 'use', '--db', file]);
    assert.match(unmarked.out, /the file has no mark that it was moved/);
    assert.equal((await command(['database', 'move', '--from', file], { ITEMLOGISTICS_DATABASE: address, ITEMLOGISTICS_DATA: data })).code, 0);
    const again = await command(['database', 'use', '--db', file]);
    assert.deepEqual([again.code, again.events], [0, ['in-use-again']], again.out);
    assert.match(again.out, /what was entered in PostgreSQL t_\w+ on .* since is not in it/);
});

test('the note of a refusal says where the data is when an earlier run moved it, or may have', onPostgres, (t) => {
    const { file } = dataFolder(t), address = testDatabase(t), noteOfRun = (to: string, change?: Parameters<typeof moveIt>[3]): string => {
        const done = moveIt(to, file, {}, change);
        assert.equal(done.code, 1, done.reason);
        return String(done.said('refused')!['note']);
    };
    const away = (): never => { throw new Lost('LOST', 'the connection broke'); }, text = placeText(placeOf(address)).replaceAll('.', '\\.');
    assert.match(noteOfRun(address, (db) => { const own = db.own.bind(db); db.own = (sql) => (sql === 'COMMIT' ? { ...own(sql), run: away } : own(sql)); }), /^whether the data was saved is not known; run the same command again/);
    // PostgreSQL is still away, or the address is another one now
    const unsure = new RegExp(`^whether an earlier run saved the data in ${text} is not known yet: keep that address in /etc/itemlogistics/database\\.env and run the same command again$`);
    assert.match(noteOfRun(address, (db) => { db.own = away; }), unsure);
    assert.match(noteOfRun(inDatabase('nowhere')), unsure);
    // It stays so when a move to another address fails at its end, and the first one can still be ended
    const full = (): never => { throw new PostgresError('53100', 'the disk is full'); };
    assert.match(noteOfRun(testDatabase(t), (db) => { const own = db.own.bind(db); db.own = (sql) => (sql === 'COMMIT' ? { ...own(sql), run: full } : own(sql)); }), unsure);

    for (let left = 100; moveIt(address, file).code !== 0; left--) assert.ok(left > 0);
    const moved = new RegExp(`^this run changed nothing: the data of this file was moved to ${text} on \\d{4}-.*, and no server starts with the file$`), server = new Postgres(placeOf(address), null);
    try {
        assert.equal(new ServerLock(server).take(), true);
        assert.match(noteOfRun(address), moved);
    } finally { server.close(); }
    assert.match(noteOfRun(testDatabase(t)), moved);
});

test('a password that PostgreSQL refuses, and the right one: neither is shown', { ...onPostgres, timeout: 300_000 }, async (t) => {
    const cluster = await ownCluster(t), { host } = placeOf(cluster.address), { data, file } = dataFolder(t), before = fileHash(file);
    cluster.psql(`CREATE ROLE app LOGIN PASSWORD 'another one'; COPY (VALUES ('local all app scram-sha-256'), ('local all all trust')) TO '${cluster.psql('SHOW hba_file').trim()}'`);
    cluster.psql('CREATE DATABASE store OWNER app');
    await cluster.stop();
    await cluster.start();
    // command looks for the password in all that comes out
    const env = { ITEMLOGISTICS_DATABASE: `postgres:///store?host=${host}&user=app`, ITEMLOGISTICS_DATA: data }, wrong = await command(['database', 'move', '--from', file], env);
    assert.deepEqual([wrong.code, wrong.events, fileHash(file)], [1, ['refused'], before]);
    assert.match(wrong.out, /it does not take this account with this password/);
    cluster.psql(`ALTER ROLE app PASSWORD '${SECRET}'`);
    const right = await command(['database', 'move', '--from', file], env);
    assert.equal(right.code, 0, right.out);
});
