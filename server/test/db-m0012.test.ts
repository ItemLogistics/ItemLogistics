// m0012_audit (#236): the three empty tables of the audit history, their indexes and triggers, and nothing else; every row of
// every earlier release is kept, at a start and at a restore. The triggers let the history only be added to, but for a cut and
// for erased values. A start makes a missing or changed trigger again; a restore refuses a changed one, and one in another place.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { headSchema, migrate, type Log, type Mode } from '../src/db/migrator.ts';
import { MIGRATIONS } from '../src/db/migrations/index.ts';
import type { Migration } from '../src/db/migrations/types.ts';
import { readSchema } from '../src/db/schema.ts';
import { isOfSearch } from '../src/db/search-names.ts';
import { openDb } from '../src/db/sqlite.ts';
import { currentShape, digest, fileHash, HISTORY, historyDb, shapeOf, tempFolder, type Digest } from './db-helpers.ts';

type Line = Record<string, unknown>;
type T = { after(fn: () => void): void };
const AT = MIGRATIONS.findIndex((m) => m.id === 'm0012_audit');
/** The migrator of a release before the audit history. */
const BEFORE: readonly Migration[] = MIGRATIONS.slice(0, AT);
const UPTO12: readonly Migration[] = MIGRATIONS.slice(0, AT + 1);
const TABLES = ['AuditCuts', 'AuditEntries', 'AuditValues'];
const TRIGGERS = TABLES.flatMap((table) => ['Delete', 'Insert', 'Update'].map((what) => `TR_${table}_${what}`));
const REFUSED = /the audit history is only added to/;

function migrateIn(file: string, mode: Mode = 'start', migrations: readonly Migration[] = UPTO12): { code: number; lines: Line[] } {
    const lines: Line[] = [];
    const log: Log = (level, event, fields = {}) => void lines.push({ level, event, ...fields });
    return { code: migrate(file, { mode, log, migrations }), lines };
}
/** With the server's own opener, or with one that can write to sqlite_master. */
function withDb<R>(file: string, fn: (db: DatabaseSync) => R, own = false): R {
    const db = own ? new DatabaseSync(file, { enableForeignKeyConstraints: false, defensive: false }) : openDb(file);
    try {
        return fn(db);
    } finally {
        db.close();
    }
}
const digestOf = (file: string): Digest => withDb(file, (db) => digest(db));
const triggersOf = (file: string): unknown => withDb(file, (db) => readSchema(db).filter((o) => o.type === 'trigger'));
const OURS = headSchema(UPTO12).filter((o) => o.type === 'trigger');
const textOf = (name: string): string => OURS.find((o) => o.name === name)!.sql;

/** A database of an old release with its rows, brought up to these migrations. */
function olderDb(t: T, name = '05923f4', migrations = BEFORE): string {
    const file = join(tempFolder(t), 'inventory.db');
    historyDb(name, file);
    assert.equal(migrateIn(file, 'start', migrations).code, 0);
    return file;
}

const entry = (id: number, action = 'Updated', thing: string | null = 'Client', about: number | null = 7, from: string | null = null): string =>
    `INSERT INTO AuditEntries (Id, At, Batch, Origin, Action, EntityType, EntityId, TakenFrom, Hash)
     VALUES (${id}, 'x', ${id}, 'page', '${action}', ${thing === null ? 'NULL' : `'${thing}'`}, ${about}, ${from === null ? 'NULL' : `'${from}'`}, 'h${id}');`;
const values = (id: number): string => `INSERT INTO AuditValues (EntryId, Data) VALUES (${id}, '{"n":${id}}');`;
const cut = (id: number, by: number, last: number): string =>
    `INSERT INTO AuditCuts (Id, EntryId, StartHash, LastId, LastHash, Entries, At) VALUES (${id}, ${by}, 's', ${last}, 'h${last}', ${last}, 'x');`;
const FIVE = [1, 2, 3, 4, 5].map((id) => entry(id) + values(id)).join('\n');

/** An up-to-date database with five entries about client 7. */
function filled(t: T, more = ''): string {
    const file = olderDb(t);
    assert.equal(migrateIn(file).code, 0);
    withDb(file, (db) => db.exec(FIVE + more));
    return file;
}
/** Each statement is refused, and none changes a row. */
function refuses(file: string, statements: readonly string[]): void {
    const was = digestOf(file);
    withDb(file, (db) => {
        for (const sql of statements) assert.throws(() => db.exec(sql), REFUSED, sql);
    });
    assert.deepEqual(digestOf(file), was);
}

test('m0012 adds the three tables, their indexes and triggers, nothing else', () => {
    const was = headSchema(BEFORE), now = headSchema(UPTO12);
    const added = now.filter((o) => !was.some((w) => w.name === o.name));
    assert.deepEqual(added.map((o) => `${o.type} ${o.name}`).sort(), [
        ...['At', 'EntityType_EntityId_At', 'UserId_At'].map((name) => `index IX_AuditEntries_${name}`),
        ...TABLES.map((name) => `table ${name}`), ...TRIGGERS.map((name) => `trigger ${name}`)].sort());
    assert.deepEqual(now.filter((o) => !added.includes(o)), was);
    // Those of the search (m0015) are repaired without a word about the history; a later trigger of another kind has to look at
    // what a repair and a restore say about it
    assert.deepEqual(headSchema().filter((o) => o.type === 'trigger' && !isOfSearch(o)).map((o) => o.name).sort(), [...TRIGGERS].sort());
});

for (const mode of ['start', 'restore'] as const) for (const name of HISTORY)
    test(`${name}, at a ${mode}: every row is kept, and the history is empty`, (t) => {
        const file = olderDb(t, name);
        const before = digestOf(file);
        const result = migrateIn(file, mode);
        assert.equal(result.code, 0, JSON.stringify(result.lines.at(-1)));
        assert.ok(!result.lines.some((l) => l['event'] === 'audit-triggers-repaired'));
        const { AuditCuts, AuditEntries, AuditValues, Users: users, NodeState: marks, ...rest } = digestOf(file).tables;
        // A restore gives every account a new stamp and sets the mark of the mails
        const { Users: hadUsers, NodeState: hadMarks, ...was } = before.tables;
        assert.deepEqual([AuditCuts, AuditEntries, AuditValues].map((one) => one!.rows), [0, 0, 0]);
        assert.deepEqual(rest, was);
        assert.equal(users!.rows, hadUsers!.rows);
        if (mode === 'start') assert.deepEqual([users, marks], [hadUsers, hadMarks]);
        assert.deepEqual(digestOf(file).sequences, before.sequences);
        assert.deepEqual(triggersOf(file), OURS);
        withDb(file, (db) => {
            assert.equal(db.prepare('PRAGMA integrity_check').get()!['integrity_check'], 'ok');
            assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
            if (UPTO12.length === MIGRATIONS.length) assert.equal(shapeOf(db), currentShape());
        });
        assert.ok(migrateIn(file, mode).lines.some((l) => l['event'] === 'up-to-date'));
    });

test('an empty database gets it with the rest', (t) => {
    const file = join(tempFolder(t), 'inventory.db');
    assert.equal(migrateIn(file).code, 0);
    assert.deepEqual(triggersOf(file), OURS);
});

test('an entry and its values are not changed, deleted or written over', (t) => {
    refuses(filled(t), [
        "UPDATE AuditEntries SET Username = 'kim' WHERE Id = 3", 'UPDATE AuditEntries SET Id = 9 WHERE Id = 5',
        "UPDATE OR REPLACE AuditEntries SET Id = 1 WHERE Id = 5", 'DELETE FROM AuditEntries WHERE Id = 5', 'DELETE FROM AuditEntries',
        entry(3).replace('INSERT', 'INSERT OR REPLACE'), entry(3).replace('INSERT', 'REPLACE'), entry(3),
        entry(3).replace(';', " ON CONFLICT (Id) DO UPDATE SET Hash = 'new';"),
        "UPDATE AuditValues SET Data = '{}' WHERE EntryId = 3", 'DELETE FROM AuditValues WHERE EntryId = 3', 'DELETE FROM AuditValues',
        values(3).replace('INSERT', 'INSERT OR REPLACE'), values(3), values(3).replace(';', " ON CONFLICT (EntryId) DO UPDATE SET Data = '{}';"),
    ]);
});

test('entries are added with the next number, their values with them', (t) => {
    const file = filled(t);
    withDb(file, (db) => {
        const added = db.prepare("INSERT INTO AuditEntries (At, Batch, Origin, Action, Hash) VALUES ('x', 6, 'server', 'ServerUpdated', 'h')").run();
        assert.equal(added.lastInsertRowid, 6);
        db.exec(values(6));
        assert.equal(db.prepare('SELECT count(*) AS n FROM AuditValues').get()!['n'], 6);
    });
});

test('a cut needs its entry: one that is there, says so, is of this data and lies behind the cut', (t) => {
    const file = filled(t, entry(6, 'HistoryShortened', null, null) + entry(7, 'HistoryShortened', null, null, '{"id":3}'));
    refuses(file, [cut(1, 5, 3), cut(1, 99, 3), cut(1, 6, 6), cut(1, 6, 8), cut(1, 7, 3), 'DELETE FROM AuditEntries WHERE Id = 1']);
    withDb(file, (db) => db.exec(cut(1, 6, 3)));
    refuses(file, [
        cut(1, 6, 4).replace('INSERT', 'INSERT OR REPLACE'), cut(2, 6, 3), cut(2, 6, 2), 'UPDATE AuditCuts SET LastId = 5', 'DELETE FROM AuditCuts',
        'DELETE FROM AuditEntries WHERE Id = 4', 'DELETE FROM AuditValues WHERE EntryId = 4', 'DELETE FROM AuditEntries',
    ]);
    // The values first, so that it also works with the foreign keys on, which openDb leaves off
    withDb(file, (db) => {
        db.exec('PRAGMA foreign_keys = ON; DELETE FROM AuditValues WHERE EntryId <= 3; DELETE FROM AuditEntries WHERE Id <= 3');
        assert.deepEqual(db.prepare('SELECT Id FROM AuditEntries ORDER BY Id').all().map((r) => r['Id']), [4, 5, 6, 7]);
        assert.deepEqual(db.prepare('SELECT EntryId FROM AuditValues ORDER BY EntryId').all().map((r) => r['EntryId']), [4, 5]);
    });
});

test('a later cut deletes the entry of an earlier one, and the database stays sound', (t) => {
    const file = filled(t, entry(6, 'HistoryShortened', null, null) + values(6) + entry(7) + entry(8, 'HistoryShortened', null, null));
    withDb(file, (db) => {
        db.exec('PRAGMA foreign_keys = ON');
        for (const [id, by, last] of [[1, 6, 3], [2, 8, 7]] as const)
            db.exec(`${cut(id, by, last)} DELETE FROM AuditValues WHERE EntryId <= ${last}; DELETE FROM AuditEntries WHERE Id <= ${last}`);
        assert.deepEqual(db.prepare('SELECT Id FROM AuditEntries').all().map((r) => r['Id']), [8]);
        assert.deepEqual(db.prepare('SELECT EntryId FROM AuditCuts ORDER BY Id').all().map((r) => r['EntryId']), [6, 8]);
        assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
    });
    // Broken foreign keys are looked for only when there is something to do, here a trigger to repair
    for (const mode of ['start', 'restore'] as const) {
        withDb(file, (db) => db.exec('DROP TRIGGER TR_AuditCuts_Delete'));
        const result = migrateIn(file, mode);
        assert.equal(result.code, 0, JSON.stringify(result.lines.at(-1)));
        assert.ok(result.lines.some((l) => l['event'] === 'audit-triggers-repaired'));
        assert.ok(!result.lines.some((l) => l['event'] === 'foreign-key-problem'), JSON.stringify(result.lines));
    }
    refuses(file, ['DELETE FROM AuditCuts', 'DELETE FROM AuditEntries']);
});

test('values go only behind a later entry that says so, about the same thing and of the same data', (t) => {
    // 6 and 7: about another client, about no thing; 8: taken over from other data; 9: about client 7, said by 10
    const file = filled(t, [entry(6, 'Updated', 'Client', 8), entry(7, 'Updated', null, null), entry(8, 'Updated', 'Client', 7, '{"id":1}'),
        entry(9), entry(10, 'ValuesErased'), entry(11), ...[6, 7, 8, 9, 10, 11].map(values)].join('\n'));
    refuses(file, [6, 7, 8, 10, 11].map((id) => `DELETE FROM AuditValues WHERE EntryId = ${id}`));
    withDb(file, (db) => {
        db.exec('DELETE FROM AuditValues WHERE EntryId IN (1, 2, 3, 4, 5, 9)');
        assert.equal(db.prepare('SELECT count(*) AS n FROM AuditEntries').get()!['n'], 11);
    });
    // An erasing that was taken over says nothing about this data
    const other = filled(t, entry(6, 'ValuesErased', 'Client', 7, '{"id":1}'));
    refuses(other, ['DELETE FROM AuditValues WHERE EntryId = 1']);
});

test('a start makes a dropped, a changed and a moved trigger again, says so and keeps the history', (t) => {
    const file = filled(t);
    const was = digestOf(file);
    withDb(file, (db) => db.exec(`DROP TRIGGER TR_AuditEntries_Update; DROP TRIGGER TR_AuditValues_Delete; DROP TRIGGER TR_AuditCuts_Delete;
        CREATE TRIGGER tr_auditvalues_delete BEFORE DELETE ON AuditValues WHEN 0 BEGIN SELECT 1; END;
        CREATE TRIGGER TR_AuditCuts_Delete BEFORE DELETE ON Users BEGIN SELECT 1; END`));
    const result = migrateIn(file);
    assert.equal(result.code, 0, JSON.stringify(result.lines.at(-1)));
    const repaired = result.lines.filter((l) => String(l['event']).endsWith('-repaired'));
    assert.deepEqual(repaired, [{ level: 'warn', event: 'audit-triggers-repaired',
        objects: 'trigger TR_AuditCuts_Delete, trigger TR_AuditEntries_Update, trigger TR_AuditValues_Delete' }]);
    // For the entry that the server makes of it (audit/head-note.ts)
    withDb(file, (db) => assert.equal(db.prepare("DELETE FROM NodeState WHERE Key = 'audit.triggers-repaired'").run().changes, 1));
    assert.deepEqual(digestOf(file), was);
    refuses(file, ['UPDATE AuditEntries SET Id = 9 WHERE Id = 5', 'DELETE FROM AuditValues']);
    assert.ok(migrateIn(file).lines.some((l) => l['event'] === 'up-to-date'));
});

test('a rebuild of other tables, and of the history itself, keeps its rows and triggers', (t) => {
    const file = filled(t);
    // MetadataSource is the mark of an older release, whose clean-up touches NodeState
    const now = (): unknown => {
        const { tables: { NodeState: _marks, ...tables }, ...rest } = digestOf(file);
        return { tables, ...rest };
    };
    const was = now();
    withDb(file, (db) => db.exec('ALTER TABLE InventoryItems ADD COLUMN MetadataSource TEXT NULL'));
    const other = migrateIn(file);
    assert.equal(other.code, 0, JSON.stringify(other.lines.at(-1)));
    assert.ok(other.lines.some((l) => l['event'] === 'drift-repaired') && !other.lines.some((l) => l['event'] === 'audit-triggers-repaired'));
    assert.deepEqual(now(), was);
    withDb(file, (db) => {
        db.exec('PRAGMA writable_schema = ON');
        db.exec(`UPDATE sqlite_master SET sql = replace(sql, '"Origin" TEXT NOT NULL', '"Origin" TEXT NULL') WHERE name = 'AuditEntries'`);
    }, true);
    assert.notDeepEqual(now(), was);
    const own = migrateIn(file);
    assert.equal(own.code, 0, JSON.stringify(own.lines.at(-1)));
    assert.ok(own.lines.some((l) => l['event'] === 'rebuilt' && l['table'] === 'AuditEntries'), JSON.stringify(own.lines));
    assert.deepEqual(now(), was);
});

const text = textOf('TR_AuditEntries_Update');
/** Statements that put a trigger or view into a backup that no backup of this app has. */
const STRANGE: Record<string, string> = {
    'a foreign one': 'CREATE TRIGGER mine AFTER INSERT ON AuditEntries BEGIN DELETE FROM Users; END',
    'ours with another text': `DROP TRIGGER TR_AuditEntries_Update; ${text.replace("'the audit history is only added to'", "'no'")}`,
    'ours without its effect': 'DROP TRIGGER TR_AuditEntries_Update; CREATE TRIGGER "TR_AuditEntries_Update" BEFORE UPDATE ON "AuditEntries" BEGIN SELECT 1; END',
    'ours on Users': `DROP TRIGGER TR_AuditEntries_Update; ${text.replace('ON "AuditEntries"', 'ON "Users"')}`,
    'ours in another case': `DROP TRIGGER TR_AuditEntries_Update; ${text.replace('"TR_AuditEntries_Update"', '"tr_auditentries_update"')}`,
    'a view': 'CREATE VIEW mine AS SELECT * FROM Users',
};
for (const [name, sql] of Object.entries(STRANGE))
    test(`a backup with ${name} is refused, and the file is untouched`, (t) => {
        const file = filled(t);
        withDb(file, (db) => db.exec(`${sql}; PRAGMA journal_mode = DELETE`));
        const before = fileHash(file);
        const result = migrateIn(file, 'restore');
        assert.equal(result.code, 1, JSON.stringify(result.lines));
        const line = result.lines.at(-1)!;
        assert.deepEqual([line['event'], line['code']], ['refused', 'restore-refused']);
        assert.match(String(line['reason']), /objects this app never makes: (trigger|view) (mine|tr_auditentries_update)$/i);
        assert.equal(fileHash(file), before);
    });

test('a trigger or view is found whatever its name and the case of its type', (t) => {
    for (const [change, kind] of [["name = 'sqlite_mine', sql = replace(sql, 'mine', 'sqlite_mine')", 'trigger sqlite_mine'], ["type = 'TRIGGER'", 'trigger mine']] as const) {
        const file = filled(t);
        withDb(file, (db) => {
            db.exec('CREATE TRIGGER mine AFTER INSERT ON Tags BEGIN SELECT 1; END; PRAGMA writable_schema = ON');
            db.exec(`UPDATE sqlite_master SET ${change} WHERE name = 'mine'`);
            db.exec('PRAGMA writable_schema = OFF; PRAGMA journal_mode = DELETE');
        }, true);
        const before = fileHash(file);
        const result = migrateIn(file, 'restore');
        assert.equal(result.code, 1, JSON.stringify(result.lines));
        assert.ok(String(result.lines.at(-1)!['reason']).endsWith(kind), String(result.lines.at(-1)!['reason']));
        assert.equal(fileHash(file), before);
    }
});

test('a backup with our own triggers is taken with its history; a missing one is made again', (t) => {
    const file = filled(t);
    const history = (): unknown => TABLES.map((name) => digestOf(file).tables[name]);
    const was = history();
    assert.equal(migrateIn(file, 'restore').code, 0);
    withDb(file, (db) => db.exec('DROP TRIGGER TR_AuditValues_Insert'));
    const result = migrateIn(file, 'restore');
    assert.equal(result.code, 0, JSON.stringify(result.lines.at(-1)));
    assert.ok(result.lines.some((l) => l['event'] === 'audit-triggers-repaired'));
    assert.deepEqual(history(), was);
    assert.deepEqual(triggersOf(file), OURS);
});

test('a migrator of the release before finds the result newer: it starts and changes nothing, and refuses it as a backup', (t) => {
    const file = filled(t);
    const was = digestOf(file);
    const result = migrateIn(file, 'start', BEFORE);
    assert.equal(result.code, 0, JSON.stringify(result.lines.at(-1)));
    assert.equal(result.lines.find((l) => l['event'] === 'newer')?.['unknown'], 'm0012_audit');
    assert.notEqual(migrateIn(file, 'restore', BEFORE).code, 0);
    assert.deepEqual(digestOf(file), was);
    assert.ok(migrateIn(file).lines.some((l) => l['event'] === 'up-to-date'));
});
