// The first migrations after 1.0.0, tried before there is one: a frozen database of 1.0.0 with rows in every table meets invented later
// releases (db-next-cases.ts), at a start, as a backup and back in the release before. Every list of migrations has a part for each
// database, or says why not.
import assert from 'node:assert/strict';
import { copyFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test, { type TestContext } from 'node:test';
import { checkHistory } from '../src/audit/check.ts';
import { SERVER } from '../src/audit/who.ts';
import { postgresOf, runSqlite, type Migration } from '../src/db/migration.ts';
import { MIGRATIONS } from '../src/db/migrations.ts';
import { headSchema, migrate, type MigrateOptions } from '../src/db/migrator.ts';
import { compareSchema, readSchema } from '../src/db/schema.ts';
import { preparedOrders } from '../src/db/v0004-prepared-orders.ts';
import { renderCurrentSql, renderPostgresSql, renderStart } from '../src/db/schema-file.ts';
import { openDb, runScript } from '../src/db/sqlite.ts';
import { POSTGRES_START } from '../src/db/start/postgres.ts';
import { SQLITE_START } from '../src/db/start/sqlite.ts';
import { dbAccess } from '../src/lib/db-access.ts';
import { findItems } from '../src/modules/search/find.ts';
import { VERSION } from '../src/modules/search/keep.ts';
import { verifyPassword } from '../src/signin/password.ts';
import { createSessionStore } from '../src/signin/store.ts';
import { digest, fileHash, indexState, shapeOf, tempFolder, type Digest } from './db-helpers.ts';
import { ALEX_TOKEN, companies, frozenDb, language, shelves, V1, V2, V3 } from './db-next-cases.ts';

type Fields = Record<string, unknown>;
type Done = { code: number; events: string[]; reason: string; said: (event: string) => Fields | undefined; copies: string[] };

function frozen(t: TestContext): string {
    const file = join(tempFolder(t), 'inventory.db');
    frozenDb(file);
    return file;
}
function migrateTo(file: string, migrations: readonly Migration[], mode: MigrateOptions['mode'] = 'start'): Done {
    const lines: [string, Fields][] = [];
    const code = migrate(file, { mode, migrations, log: (_level, event, fields = {}) => void lines.push([event, fields]) });
    const said = (event: string): Fields | undefined => lines.find(([name]) => name === event)?.[1], folder = join(file, '..');
    return { code, events: lines.map(([event]) => event), reason: String(said('refused')?.['reason']), said, copies: readdirSync(folder).includes('backups') ? readdirSync(join(folder, 'backups')) : [] };
}
function read<T>(file: string, body: (db: DatabaseSync) => T): T {
    const db = openDb(file, { readOnly: true });
    try {
        return body(db);
    } finally {
        db.close();
    }
}
function change(file: string, sql: string): void {
    const db = new DatabaseSync(file, { enableForeignKeyConstraints: false });
    db.exec(sql);
    db.close();
}
const rowsOf = (file: string, sql: string): string[] => read(file, (db) => db.prepare(sql).all().map((r) => Object.values(r).map(String).join('|')));
const dataOf = (file: string): Omit<Digest, 'schema'> => {
    const { tables, sequences } = read(file, digest);
    return { tables, sequences };
};

/** The rows of a later release in the columns and tables of 1.0.0, without the setting that came with it. */
function oldPart(file: string): Omit<Digest, 'schema'> {
    const copy = new DatabaseSync(':memory:', { enableForeignKeyConstraints: false });
    try {
        for (const { sql } of headSchema(V1).filter((o) => o.type === 'table')) copy.prepare(sql).run();
        copy.prepare('ATTACH DATABASE ? AS later').run(file);
        for (const { name } of headSchema(V1).filter((o) => o.type === 'table' && !o.sql.startsWith('CREATE VIRTUAL'))) {
            const names = copy.prepare(`PRAGMA main.table_info("${name}")`).all().map((c) => `"${String(c['name'])}"`).join(', ');
            copy.prepare(`INSERT INTO main."${name}" (${names}) SELECT ${names} FROM later."${name}" ORDER BY rowid`).run();
        }
        copy.exec("DELETE FROM main.AppSettings WHERE Key = 'next.language'; DELETE FROM main.sqlite_sequence; INSERT INTO main.sqlite_sequence SELECT * FROM later.sqlite_sequence WHERE name <> 'ClientNotes'");
        const { tables, sequences } = digest(copy);
        return { tables, sequences };
    } finally {
        copy.close();
    }
}

/** The history has no fault and as many entries; the shape is that of the release. */
async function sound(file: string, migrations: readonly Migration[]): Promise<void> {
    const found = await dbAccess(file).readPaged((db) => checkHistory(db, null));
    assert.deepEqual([found.fault, found.entries], [null, 32]);
    read(file, (db) => {
        assert.deepEqual(compareSchema(readSchema(db), headSchema(migrations)), { differs: [], extra: [] });
        assert.deepEqual(db.prepare('PRAGMA integrity_check').all().map((r) => ({ ...r })), [{ integrity_check: 'ok' }]);
        assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
    });
}
/**
 * The search answers, and its triggers still note a change. A release with another VERSION of the index makes it anew with its first write.
 * It is the search of this release, which also reads the columns and tables of its own migrations: the invented releases do not have them, so a copy gets them.
 */
async function searchWorks(made: string): Promise<void> {
    const file = `${made}.searched`;
    copyFileSync(made, file);
    change(file, 'ALTER TABLE ItemUnits ADD COLUMN AssetNumber TEXT NULL; ALTER TABLE ItemUnits ADD COLUMN AssetKey TEXT NULL');
    const db = openDb(file);
    runSqlite(preparedOrders, db, { note: () => {} });
    db.close();
    if (rowsOf(file, "SELECT Version FROM SearchState WHERE Part = 'items'")[0] !== String(VERSION)) await dbAccess(file).write(SERVER, () => {});
    assert.deepEqual(read(file, (db) => [findItems(db, 'schrauben')?.ids, findItems(db, 'pmp-a1')?.ids, findItems(db, 'tools', 9)?.ids]), [[1], [5], [2, 5]]);
    const before = indexState(file).queue;
    change(file, "UPDATE Clients SET LastName = 'Changed' WHERE Id = 1");
    assert.equal(indexState(file).queue, before + 2, 'the change is noted for both parts with clients in them');
}

test('the frozen database has rows in every table, a sound history, a sign-in that counts and a search that finds', async (t) => {
    const file = frozen(t);
    const tables = read(file, (db) => readSchema(db).filter((o) => o.type === 'table').map(({ name }) => ({ name, rows: Number(db.prepare(`SELECT count(*) AS n FROM "${name}"`).get()!['n']) })));
    assert.equal(tables.length, 43);
    assert.deepEqual(tables.filter(({ rows }) => rows === 0), []);
    await sound(file, V1);
    // Everything a history can hold: a first part that is gone, values of a person that are gone
    assert.deepEqual(rowsOf(file, "SELECT count(*) FROM AuditEntries WHERE Action IN ('HistoryShortened', 'ValuesErased')"), ['3']);
    assert.equal(createSessionStore(file).check(ALEX_TOKEN)?.username, 'alex');
    assert.equal(await verifyPassword(rowsOf(file, "SELECT PasswordHash FROM Users WHERE Username = 'alex'")[0]!, 'Frozen-Test-1234'), true);
    await searchWorks(file);
});

// A database out there has the start schema for good: were a text of it changed, this would not be "nothing to do"
test('the frozen database on the start schema of today: nothing to do and no copy; the first later migration makes one', (t) => {
    const file = frozen(t), before = dataOf(file);
    const { code, events, copies } = migrateTo(file, V1);
    assert.deepEqual([code, events, copies], [0, ['migrate-start', 'up-to-date'], []]);
    assert.deepEqual(dataOf(file), before);
    assert.equal(migrateTo(file, V1, 'check').code, 0);
    read(file, (db) => {
        for (const sql of Object.values(SQLITE_START).slice(0, 3).flat()) assert.ok(db.prepare('SELECT 1 FROM sqlite_master WHERE sql = ?').get(sql), sql);
    });
    // With the list of this release: the same until it has a second migration
    const now = migrateTo(file, MIGRATIONS);
    assert.deepEqual([now.code, now.copies.length], [0, MIGRATIONS.length === 1 ? 0 : 1], now.reason);
    assert.equal(now.events.includes('up-to-date'), MIGRATIONS.length === 1);
});

test('an update by two migrations: one copy as it was before, then every row, number, sign-in, the history and the search kept', async (t) => {
    const file = frozen(t), before = dataOf(file), bytes = fileHash(file), search = indexState(file);
    // What the search knows is what it would be made of again
    const texts = ['SELECT rowid, * FROM SearchItems ORDER BY rowid', 'SELECT rowid, * FROM SearchCheckouts ORDER BY rowid', 'SELECT rowid, * FROM SearchLog ORDER BY rowid'].map((sql) => rowsOf(file, sql));
    const check = migrateTo(file, V3, 'check');
    assert.deepEqual([check.code, check.said('would-migrate')?.['pending'], check.copies], [3, 'v0002_companies,v0003_language', []]);
    assert.equal(fileHash(file), bytes);

    const { code, events, said, copies, reason } = migrateTo(file, V3);
    assert.equal(code, 0, reason);
    assert.deepEqual(events, ['migrate-start', 'backup', 'migration', 'migration', 'migrated']);
    assert.deepEqual([said('migrated')?.['from'], said('migrated')?.['to']], ['v0001_start', 'v0003_language']);
    assert.equal(copies.length, 1);
    assert.match(copies[0]!, /-migrate-to-v0003_language\.db$/);
    const copy = String(said('backup')?.['file']);
    assert.deepEqual(dataOf(copy), before);
    await sound(copy, V1);

    assert.deepEqual(oldPart(file), { ...before, sequences: { ...before.sequences, AppSettings: '5' } });
    await sound(file, V3);
    assert.deepEqual(rowsOf(file, 'SELECT Id FROM SchemaMigrations ORDER BY Id'), ['v0001_start', 'v0002_companies', 'v0003_language']);
    assert.deepEqual(rowsOf(file, 'SELECT ClientId, Text FROM ClientNotes'), ['1|Rings twice']);
    assert.deepEqual(rowsOf(file, 'SELECT count(*) FROM InventoryItems WHERE Weight IS NULL UNION ALL SELECT count(*) FROM Users WHERE Language = \'de\''), ['6', '2']);
    assert.deepEqual(rowsOf(file, "SELECT Value FROM AppSettings WHERE Key = 'next.language'"), ['de']);
    assert.equal(createSessionStore(file).check(ALEX_TOKEN)?.username, 'alex');
    assert.deepEqual(indexState(file), search);
    assert.deepEqual(['SearchItems', 'SearchCheckouts', 'SearchLog'].map((name) => rowsOf(file, `SELECT rowid, * FROM ${name} ORDER BY rowid`)), texts);
    await searchWorks(file);
    // No number is given a second time in the table that was built anew, where the last client was deleted
    change(file, "INSERT INTO Clients (FirstName, CreatedAt, UpdatedAt) VALUES (NULL, 'x', 'x')");
    assert.deepEqual(rowsOf(file, 'SELECT max(Id) FROM Clients'), ['8']);
    assert.throws(() => change(file, "UPDATE AuditEntries SET Username = 'x'"), /only added to/);

    const again = migrateTo(file, V3);
    assert.deepEqual([again.code, again.events, again.copies], [0, ['migrate-start', 'up-to-date'], copies]);
});

test('by one migration and another, by both at once, a new database and one from the written schema: the same shape', (t) => {
    const shape = headSchema(V3).map((o) => `${o.sql};`).join('\n'), steps = frozen(t), empty = join(tempFolder(t), 'inventory.db');
    for (const list of [V2, V3]) {
        const { code, events, reason } = migrateTo(steps, list);
        assert.equal(code, 0, reason);
        assert.deepEqual(events, ['migrate-start', 'backup', 'migration', 'migrated']);
    }
    assert.equal(migrateTo(steps, V3).copies.length, 2);
    const first = migrateTo(empty, V3);
    assert.deepEqual([first.code, first.events, first.copies], [0, ['migrate-start', 'migration', 'migration', 'migration', 'migrated'], []]);
    const written = new DatabaseSync(':memory:');
    t.after(() => written.close());
    runScript(written, renderCurrentSql(V3));
    assert.deepEqual([read(steps, shapeOf), read(empty, shapeOf), shapeOf(written)], [shape, shape, shape]);
    assert.deepEqual(written.prepare('SELECT Key FROM AppSettings').all().map((r) => r['Key']), rowsOf(empty, 'SELECT Key FROM AppSettings'));
});

test('the second of two migrations fails: the file is as it was, without a copy, and the repaired release goes on from there', async (t) => {
    const file = frozen(t), before = fileHash(file);
    const breaks = (body: (db: DatabaseSync) => void): readonly Migration[] => [...V2, {
        ...language, sqlite: (db, context) => {
            const changes = runSqlite(language, db, context);
            if (db.location() !== null) body(db);
            return changes;
        },
    }];
    const faults: readonly (readonly [reason: RegExp, body: (db: DatabaseSync) => void])[] = [
        [/^failed: stopped here$/, () => { throw new Error('stopped here'); }],
        [/^Vendors has 0 rows, 1 expected$/, (db) => db.exec('UPDATE MaintenanceVisits SET VendorId = NULL; DELETE FROM Vendors')],
        [/^failed: the audit history is only added to$/, (db) => db.exec('DELETE FROM AuditValues WHERE EntryId = 49')],
    ];
    for (const [reason, body] of faults) {
        const done = migrateTo(file, breaks(body));
        assert.deepEqual([done.code, done.events.at(-1), done.copies], [1, 'refused', []]);
        assert.match(done.reason, reason);
        assert.equal(fileHash(file), before);
    }
    assert.equal(migrateTo(file, V3).code, 0);
    await sound(file, V3);
});

test('a backup of 1.0.0 is restored by a later release: up to date, its history and rows kept, its sign-ins ended', async (t) => {
    const file = frozen(t), { tables } = dataOf(file);
    const { code, events, copies, reason } = migrateTo(file, V3, 'restore');
    assert.equal(code, 0, reason);
    assert.deepEqual(events, ['migrate-start', 'migration', 'migration', 'migrated', 'signins-ended', 'notify-dropped', 'wiped', 'restore-ready']);
    assert.deepEqual(copies, []);
    await sound(file, V3);
    const now = oldPart(file).tables;
    assert.deepEqual(Object.keys(tables).filter((name) => now[name]!.sha256 !== tables[name]!.sha256).sort(), ['NodeState', 'Sessions', 'Users']);
    assert.equal(createSessionStore(file).check(ALEX_TOKEN), null);
});

test('back in the release before: it finds the database newer, starts, changes nothing, knows its sign-ins and finds its items', async (t) => {
    const file = frozen(t);
    assert.equal(migrateTo(file, V3).code, 0);
    for (const [list, unknown] of [[V1, 'v0002_companies,v0003_language'], [V2, 'v0003_language']] as const) {
        const before = dataOf(file), { code, events, said, copies } = migrateTo(file, list);
        assert.deepEqual([code, events, said('newer')?.['unknown'], copies.length], [0, ['migrate-start', 'newer'], unknown, 1]);
        assert.deepEqual(dataOf(file), before);
        await sound(file, V3);
        assert.equal(migrateTo(file, list, 'check').code, 0);
        assert.match(migrateTo(file, list, 'restore').reason, /^the backup comes from a newer release/);
    }
    assert.equal(createSessionStore(file).check(ALEX_TOKEN)?.username, 'alex');
    await searchWorks(file);
    // Forward again: nothing to do
    assert.deepEqual(migrateTo(file, V3).events, ['migrate-start', 'up-to-date']);
});

test('a later release refuses a database that is not ours, and leaves it as it is', (t) => {
    for (const sql of ["UPDATE SchemaMigrations SET Id = 'm0018_installed_for'", "INSERT INTO SchemaMigrations VALUES ('v0002_other', 'x')", "INSERT INTO SchemaMigrations VALUES ('v0003_language', 'x')",
        'DROP TABLE SchemaMigrations']) {
        const file = frozen(t);
        change(file, sql);
        const before = fileHash(file);
        for (const mode of ['start', 'check', 'restore'] as const) {
            const { code, reason, copies } = migrateTo(file, V3, mode);
            assert.deepEqual([code, reason, copies], [1, 'this database was made by a version before 1.0 or by another program', []], `${sql}, ${mode}`);
            assert.equal(fileHash(file), before);
        }
    }
});

test('a migration that only empties links: no trigger fires on it, an admin\'s own neither, and all are there afterwards', async (t) => {
    const file = frozen(t);
    change(file, `UPDATE Locations SET ParentId = 77 WHERE Id = 2; DELETE FROM SearchQueue; CREATE TABLE Seen (Id INTEGER);
        CREATE VIEW my_view AS SELECT Id, Name FROM Locations; CREATE TRIGGER my_instead INSTEAD OF UPDATE ON my_view BEGIN SELECT 1; END;
        CREATE TRIGGER my_own AFTER UPDATE ON Locations BEGIN INSERT INTO Seen VALUES (new.Id); END;`);
    const before = read(file, shapeOf);
    const { code, reason } = migrateTo(file, [...V1, shelves]);
    assert.equal(code, 0, reason);
    assert.deepEqual(rowsOf(file, 'SELECT Id, ParentId FROM Locations ORDER BY Id'), ['1|null', '2|null', '3|null']);
    assert.deepEqual(rowsOf(file, 'SELECT count(*) FROM Seen'), ['0']);
    assert.equal(read(file, shapeOf), before);
    change(file, 'UPDATE Locations SET ParentId = 1 WHERE Id = 2');
    assert.deepEqual(rowsOf(file, 'SELECT Id FROM Seen'), ['2']);
    // Nor do they stand in the way when a table is built anew
    const other = frozen(t);
    change(other, 'CREATE VIEW my_view AS SELECT Id, FirstName FROM Clients; CREATE TRIGGER my_instead INSTEAD OF UPDATE ON my_view BEGIN SELECT 1; END');
    const rebuilt = migrateTo(other, V2);
    assert.equal(rebuilt.code, 0, rebuilt.reason);
    assert.deepEqual(rowsOf(other, "SELECT name FROM sqlite_master WHERE name LIKE 'my_%' ORDER BY rowid"), ['my_view', 'my_instead']);
});

/** What is wrong with a list: ids out of order or of another form, a part that is missing or does nothing, a reason that says nothing. */
function faultsOf(migrations: readonly Migration[]): string[] {
    const faults: string[] = [], db = new DatabaseSync(':memory:', { enableForeignKeyConstraints: false });
    let statements = 0;
    db.prepare = (sql) => (statements++, DatabaseSync.prototype.prepare.call(db, sql));
    db.exec = (sql) => (statements++, DatabaseSync.prototype.exec.call(db, sql));
    for (const [i, migration] of migrations.entries()) {
        const { id, sqlite, postgres } = migration as Partial<Migration> & { id: string };
        if (!new RegExp(`^v${String(i + 1).padStart(4, '0')}_[a-z0-9]+(_[a-z0-9]+)*$`).test(id)) faults.push(`${id}: not the id of number ${i + 1}`);
        for (const [name, part] of [['sqlite', sqlite], ['postgres', postgres]] as const) {
            if (part === undefined) faults.push(`${id}: no part for ${name}`);
            else if ('reason' in part && part.reason.trim().length < 10) faults.push(`${id}: no reason why ${name} needs nothing`);
            else if (Array.isArray(part) && (part.length === 0 || part.some((sql: string) => sql.trim() === '' || /;\s*$/.test(sql)))) faults.push(`${id}: an empty statement for ${name}, or one that ends with a semicolon`);
        }
        if (typeof sqlite !== 'function') continue;
        statements = 0;
        runSqlite(migration, db, { note: () => {} });
        if (statements === 0) faults.push(`${id}: the part for sqlite does nothing`);
    }
    db.close();
    return faults;
}
test('every migration has a part for each database that does something, or the reason why it has none', () => {
    assert.deepEqual(faultsOf(MIGRATIONS), []);
    assert.deepEqual(faultsOf(V3), []);
    const reason = 'only SQLite has this index';
    assert.deepEqual(faultsOf([...V1, { ...shelves, postgres: { reason } }]), []);
    const { sqlite: _, ...half } = shelves, { postgres: __, ...other } = shelves;
    const planted: readonly (readonly [Partial<Migration>, RegExp])[] = [
        [half, /no part for sqlite/], [other, /no part for postgres/], [{ ...shelves, sqlite: () => new Map() }, /sqlite does nothing/], [{ ...shelves, postgres: [] }, /an empty statement for postgres/],
        [{ ...shelves, postgres: [' '] }, /an empty statement/], [{ ...shelves, postgres: ['SELECT 1;'] }, /semicolon/], [{ ...shelves, postgres: { reason: '' } }, /no reason why postgres/],
        [{ ...shelves, sqlite: { reason: ' ' } }, /no reason why sqlite/], [{ ...shelves, id: 'v0003_shelves' }, /not the id of number 2/], [{ ...shelves, id: 'v0002_Shelves' }, /not the id/],
    ];
    for (const [migration, fault] of planted) {
        const found = faultsOf([...V1, migration as Migration]);
        assert.equal(found.length, 1, String(fault));
        assert.match(found[0]!, fault);
    }
});

test('schema/postgres/current.sql of a later release: the start schema, then the part of each migration, then the ids', () => {
    const start = renderStart(POSTGRES_START), written = renderPostgresSql(V3), ids = start.lastIndexOf('INSERT INTO "SchemaMigrations"');
    assert.equal(renderPostgresSql(V1), start);
    assert.ok(written.startsWith(start.slice(0, ids)));
    assert.deepEqual(written.slice(ids).trimEnd().split(/;\n+/).map((s) => s.replace(/;$/, '')), [...postgresOf(companies), ...postgresOf(language),
        ...V3.map(({ id }) => `INSERT INTO "SchemaMigrations" ("Id", "AppliedAt") VALUES ('${id}', '2000-01-01 00:00:00')`)]);
    // One without a part for it still gives its id
    assert.ok(renderPostgresSql([...V1, { ...shelves, postgres: { reason: 'only SQLite' } }]).endsWith("('v0002_shelves', '2000-01-01 00:00:00');\n"));
});
