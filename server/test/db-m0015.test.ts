// m0015_search (#237): the tables of the full-text search, their index and triggers, and nothing else; every row of every earlier
// release is kept, at a start and at a restore. A start makes what is missing again and empties the index then; a restore empties
// it in any case. A damaged index is no damage of the data. What the triggers note is in search-index.test.ts.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { integrityProblem } from '../src/db/schema.ts';
import { headSchema, migrate, type Log, type Mode } from '../src/db/migrator.ts';
import { MIGRATIONS } from '../src/db/migrations/index.ts';
import { SEARCH_INDEXES } from '../src/db/migrations/m0015-search.ts';
import { INDEX_NAMES, isOfSearch } from '../src/db/search-names.ts';
import { all, openDb } from '../src/db/sqlite.ts';
import { checkDatabaseCopy } from '../src/update/dbcheck.ts';
import { currentShape, digest, HISTORY, historyDb, indexState, shapeOf, tempFolder } from './db-helpers.ts';

type T = { after(fn: () => void): void };
const AT = MIGRATIONS.findIndex((m) => m.id === 'm0015_search');
const BEFORE = MIGRATIONS.slice(0, AT), UPTO15 = MIGRATIONS.slice(0, AT + 1);

function migrateIn(file: string, mode: Mode = 'start', migrations = UPTO15): { code: number; events: string[]; last: string } {
    const lines: Record<string, unknown>[] = [];
    const log: Log = (level, event, fields = {}) => void lines.push({ level, event, ...fields });
    return { code: migrate(file, { mode, log, migrations }), events: lines.map((l) => String(l['event'])), last: JSON.stringify(lines.at(-1)) };
}
function withDb<R>(file: string, fn: (db: DatabaseSync) => R, own = false): R {
    const db = own ? new DatabaseSync(file, { enableForeignKeyConstraints: false, defensive: false }) : openDb(file);
    try {
        return fn(db);
    } finally {
        db.close();
    }
}
function olderDb(t: T, name = HISTORY.at(-1)!): string {
    const file = join(tempFolder(t), 'inventory.db');
    historyDb(name, file);
    assert.equal(migrateIn(file, 'start', BEFORE).code, 0);
    return file;
}
/** An up-to-date database with something in every table of the search. */
function filled(t: T): string {
    const file = olderDb(t);
    assert.equal(migrateIn(file).code, 0);
    withDb(file, (db) => db.exec(`INSERT INTO SearchState VALUES ('items', 1); INSERT INTO SearchQueue (Part, Kind, Of) VALUES ('items', 'item', 1);
        INSERT INTO SearchItems (rowid, Name) VALUES (1, 'cable'), (2, 'drill'); INSERT INTO SearchLog (rowid, Entry) VALUES (1, 'x')`));
    return file;
}
const EMPTY = { parts: [], queue: 0, items: 0, checkouts: 0, log: 0 };

test('m0015 adds the tables of the search, their index and their triggers, nothing else', () => {
    const was = headSchema(BEFORE), now = headSchema(UPTO15), added = now.filter((o) => !was.some((w) => w.name === o.name));
    assert.ok(added.every(isOfSearch));
    assert.deepEqual(now.filter((o) => !added.includes(o)), was);
    assert.deepEqual(added.filter((o) => o.type !== 'trigger').map((o) => `${o.type} ${o.name}`).sort(),
        ['index IX_SearchQueue_Part', 'table SearchCheckouts', 'table SearchItems', 'table SearchLog', 'table SearchQueue', 'table SearchState']);
    assert.equal(added.filter((o) => o.type === 'trigger').length, 39);
    assert.deepEqual(Object.keys(SEARCH_INDEXES), INDEX_NAMES);
});

for (const mode of ['start', 'restore'] as const) for (const name of HISTORY)
    test(`${name}, at a ${mode}: every row is kept, and the search is empty`, (t) => {
        const file = olderDb(t, name), before = withDb(file, (db) => digest(db));
        const result = migrateIn(file, mode);
        assert.equal(result.code, 0, result.last);
        assert.deepEqual(indexState(file), EMPTY);
        // A restore gives every account a new stamp and sets the mark of the mails
        const left = (d: ReturnType<typeof digest>) => Object.fromEntries(Object.entries(d.tables).filter(([table]) => !isOfSearch({ name: table, table }) && (mode === 'start' || !['Users', 'NodeState'].includes(table))));
        const after = withDb(file, (db) => digest(db));
        assert.deepEqual(left(after), left(before));
        assert.deepEqual(after.sequences, before.sequences);
        withDb(file, (db) => {
            assert.equal(db.prepare('PRAGMA integrity_check').get()!['integrity_check'], 'ok');
            if (UPTO15.length === MIGRATIONS.length) assert.equal(shapeOf(db), currentShape());
        });
    });

test('a start leaves a sound search alone, a restore empties it', (t) => {
    const file = filled(t), was = indexState(file);
    assert.deepEqual(migrateIn(file).events, ['migrate-start', 'up-to-date']);
    assert.deepEqual(indexState(file), was);
    assert.equal(migrateIn(file, 'restore').code, 0);
    assert.deepEqual(indexState(file), EMPTY);
});

test('a start makes a dropped trigger and a dropped index again and empties the index, which may lack a change', (t) => {
    for (const damage of ['DROP TRIGGER TR_Search_Tags_Update', 'DROP INDEX IX_SearchQueue_Part; DROP TRIGGER TR_Search_Tags_Insert']) {
        const file = filled(t), was = withDb(file, (db) => shapeOf(db)), rows = withDb(file, (db) => digest(db).tables['InventoryItems']);
        withDb(file, (db) => db.exec(damage));
        const result = migrateIn(file);
        assert.equal(result.code, 0, `${damage}: ${result.last}`);
        assert.ok(!result.events.includes('audit-triggers-repaired'));
        assert.equal(withDb(file, (db) => shapeOf(db)), was, damage);
        assert.deepEqual([indexState(file), withDb(file, (db) => digest(db).tables['InventoryItems'])], [EMPTY, rows], damage);
    }
});

test('a damaged index: the data counts as sound, for a start, a restore and the check of the updater; other damage is found', async (t) => {
    const file = filled(t), folder = join(file, '..');
    withDb(file, (db) => db.exec("UPDATE SearchItems_data SET block = x'00ff00ff'"), true);
    withDb(file, (db) => {
        assert.notEqual(all(db, 'PRAGMA integrity_check')[0]!['integrity_check'], 'ok', 'it is damaged');
        assert.equal(integrityProblem(db), null);
        all(db, 'PRAGMA wal_checkpoint(TRUNCATE)');
    });
    assert.equal(await checkDatabaseCopy(folder, ['inventory.db']), null);
    assert.equal(migrateIn(file, 'restore').code, 0);
    assert.deepEqual(indexState(file), EMPTY);
    // A row that breaks a rule of its own table, beside a damaged index
    withDb(file, (db) => db.exec(`INSERT INTO SearchItems (rowid, Name) VALUES (1, 'cable'); UPDATE SearchItems_data SET block = x'00ff00ff'; PRAGMA writable_schema = ON;
        UPDATE sqlite_master SET sql = replace(sql, '"Name" TEXT NOT NULL', '"Name" TEXT NULL') WHERE name = 'Tags'`), true);
    withDb(file, (db) => db.exec('INSERT INTO Tags (Name) VALUES (NULL)'), true);
    withDb(file, (db) => db.exec(`PRAGMA writable_schema = ON; UPDATE sqlite_master SET sql = replace(sql, '"Name" TEXT NULL', '"Name" TEXT NOT NULL') WHERE name = 'Tags'`), true);
    withDb(file, (db) => assert.match(String(integrityProblem(db)), /NULL value in Tags\.Name/));
});

test('a damaged index beside damage of the pages: that is found, also when SQLite cannot open the index', (t) => {
    const damages = { content: "UPDATE SearchItems_data SET block = x'00ff00ff'", format: "UPDATE SearchItems_config SET v = 99 WHERE k = 'version'" };
    for (const [what, damage] of Object.entries(damages)) {
        const file = filled(t);
        withDb(file, (db) => db.exec(damage), true);
        const state = withDb(file, (db) => [integrityProblem(db), JSON.stringify(all(db, 'SELECT * FROM SearchItems_config'))]);
        assert.deepEqual(state, [null, JSON.stringify([{ k: 'version', v: what === 'format' ? 99 : 4 }])], `${what}: only the index, which stays as it is`);
        // A page of the index that a table has as well: the root page of one is given to the other
        withDb(file, (db) => db.exec(`CREATE TABLE Data (A TEXT); PRAGMA writable_schema = ON;
            UPDATE sqlite_master SET rootpage = (SELECT rootpage FROM sqlite_master WHERE name = 'SearchItems_docsize') WHERE name = 'Data'`), true);
        withDb(file, (db) => assert.match(String(integrityProblem(db)), /2nd reference to page|never used/, what));
    }
});
