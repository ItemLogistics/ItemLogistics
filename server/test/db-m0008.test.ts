// m0008_activity_timestamp (#65 step 9c): the index on the activity log's time, and nothing else, no row changed; at a
// start, at a restore and on a database of a release before the migrator. A migrator of a release before it finds the
// result newer, starts and changes nothing.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { headSchema, migrate, type Log, type Mode } from '../src/db/migrator.ts';
import { MIGRATIONS } from '../src/db/migrations/index.ts';
import type { Migration } from '../src/db/migrations/types.ts';
import { currentShape, digest, historyDb, shapeOf, tempFolder, type Digest } from './db-helpers.ts';

type Line = Record<string, unknown>;
/** The migrator of a release of step 8: every migration before m0008. */
const STEP8: readonly Migration[] = MIGRATIONS.slice(0, MIGRATIONS.findIndex((m) => m.id === 'm0008_activity_timestamp'));
const UPTO8: readonly Migration[] = MIGRATIONS.slice(0, STEP8.length + 1);

function migrateIn(file: string, mode: Mode = 'start', migrations: readonly Migration[] = UPTO8): { code: number; lines: Line[] } {
    const lines: Line[] = [];
    const log: Log = (level, event, fields = {}) => void lines.push({ level, event, ...fields });
    return { code: migrate(file, { mode, log, migrations }), lines };
}

function withDb<T>(file: string, fn: (db: DatabaseSync) => T): T {
    const db = new DatabaseSync(file);
    try {
        return fn(db);
    } finally {
        db.close();
    }
}
const digestOf = (file: string): Digest => withDb(file, (db) => digest(db));
const ids = (file: string): unknown[] => withDb(file, (db) => db.prepare('SELECT Id FROM ActivityLogs ORDER BY Timestamp DESC').all().map((r) => r['Id']));

/** A database a release of step 8 left, with a row in every table the seed fills and two log entries of one time. */
function step8Db(t: { after(fn: () => void): void }): string {
    const file = join(tempFolder(t), 'inventory.db');
    historyDb('05923f4', file);
    assert.equal(migrateIn(file, 'start', STEP8).code, 0);
    withDb(file, (db) => db.exec(`DELETE FROM ActivityLogs;
        INSERT INTO ActivityLogs (Id, Username, Action, Timestamp) VALUES (1, 'a', 'x', '2026-01-04 00:00:00'), (2, 'b', 'x', '2026-01-04 00:00:00'), (3, 'c', 'x', '2026-01-03 00:00:00')`));
    return file;
}

test('m0008 adds the index and nothing else', () => {
    const added = headSchema(UPTO8).filter((o) => !headSchema(STEP8).some((w) => w.name === o.name));
    assert.deepEqual(added.map((o) => `${o.type} ${o.name} on ${o.table}`), ['index IX_ActivityLogs_Timestamp on ActivityLogs']);
    assert.deepEqual(headSchema(UPTO8).filter((o) => o.name !== 'IX_ActivityLogs_Timestamp'), headSchema(STEP8));
});

for (const mode of ['start', 'restore'] as const)
    test(`at a ${mode}: the index is added, every row kept`, (t) => {
        const file = step8Db(t);
        const before = digestOf(file);
        const result = migrateIn(file, mode);
        assert.equal(result.code, 0, JSON.stringify(result.lines.at(-1)));
        assert.ok(result.lines.some((l) => l.event === 'migrated'), JSON.stringify(result.lines));
        const after = digestOf(file);
        // A restore gives every account a new stamp (the sign-ins of the copy end) and sets the mark of the mails (a row
        // of NodeState more), so Users and NodeState are left out there
        const { Users: _a, NodeState: marks, ...rest } = after.tables;
        const { Users: _b, NodeState: had, ...was } = before.tables;
        assert.equal(marks!.rows, had!.rows + (mode === 'restore' ? 1 : 0));
        assert.deepEqual(mode === 'start' ? after.tables : rest, mode === 'start' ? before.tables : was);
        assert.deepEqual(after.sequences, before.sequences);
        if (UPTO8.length === MIGRATIONS.length) withDb(file, (db) => assert.equal(shapeOf(db), currentShape()));
        assert.ok(migrateIn(file, mode).lines.some((l) => l.event === 'up-to-date'));
    });

test('log entries of one time are read with the later one first from now on', (t) => {
    const file = step8Db(t);
    assert.deepEqual(ids(file), [1, 2, 3]);
    assert.equal(migrateIn(file).code, 0);
    assert.deepEqual(ids(file), [2, 1, 3]);
});

test('a database of a release before the migrator gets the index with the rest', (t) => {
    const file = join(tempFolder(t), 'inventory.db');
    historyDb('05923f4', file);
    assert.equal(migrateIn(file, 'start', MIGRATIONS).code, 0);
    withDb(file, (db) => assert.equal(db.prepare("SELECT count(*) AS n FROM sqlite_master WHERE name = 'IX_ActivityLogs_Timestamp'").get()?.['n'], 1));
});

test('a migrator of step 8 finds the result newer: it starts and changes nothing, and refuses it as a backup', (t) => {
    const file = step8Db(t);
    assert.equal(migrateIn(file).code, 0);
    const was = digestOf(file);
    const result = migrateIn(file, 'start', STEP8);
    assert.equal(result.code, 0, JSON.stringify(result.lines.at(-1)));
    assert.equal(result.lines.find((l) => l['event'] === 'newer')?.['unknown'], UPTO8.slice(STEP8.length).map((m) => m.id).join(','));
    assert.deepEqual(digestOf(file), was);
    assert.notEqual(migrateIn(file, 'restore', STEP8).code, 0);
    assert.deepEqual(digestOf(file), was);
});
