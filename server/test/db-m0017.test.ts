// m0017_audit_erased (#236): one index, no row and no trigger changed, from every earlier release, at a start and at a restore. The
// trigger that lets values go finds the entry ValuesErased with it, so erasing takes no longer per entry the more there are.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import test from 'node:test';
import { headSchema, migrate, type Log, type Mode } from '../src/db/migrator.ts';
import { MIGRATIONS } from '../src/db/migrations/index.ts';
import type { Migration } from '../src/db/migrations/types.ts';
import { openDb, type Db } from '../src/db/sqlite.ts';
import { currentShape, digest, HISTORY, historyDb, shapeOf, tempFolder, type Digest } from './db-helpers.ts';

type Line = Record<string, unknown>;
type T = { after(fn: () => void): void };
const AT = MIGRATIONS.findIndex((m) => m.id === 'm0017_audit_erased');
/** The migrator of a release before the index. */
const BEFORE: readonly Migration[] = MIGRATIONS.slice(0, AT);
const UPTO17: readonly Migration[] = MIGRATIONS.slice(0, AT + 1);
const INDEX = 'IX_AuditEntries_Erased';

function migrateIn(file: string, mode: Mode = 'start', migrations: readonly Migration[] = UPTO17): { code: number; lines: Line[] } {
    const lines: Line[] = [];
    const log: Log = (level, event, fields = {}) => void lines.push({ level, event, ...fields });
    return { code: migrate(file, { mode, log, migrations }), lines };
}
function withDb<R>(file: string, fn: (db: Db) => R): R {
    const db = openDb(file);
    try {
        return fn(db);
    } finally {
        db.close();
    }
}
const digestOf = (file: string): Digest => withDb(file, (db) => digest(db));
const said = (lines: Line[], event: string): boolean => lines.some((l) => l['event'] === event);

/** A database of an old release with its rows and a history of three entries about client 7, brought up to these migrations. */
function olderDb(t: T, name = '05923f4', migrations = BEFORE): string {
    const file = join(tempFolder(t), 'inventory.db');
    historyDb(name, file);
    assert.equal(migrateIn(file, 'start', migrations).code, 0);
    withDb(file, (db) => {
        for (const [id, action] of ['Created', 'Updated', 'ValuesErased'].entries())
            db.exec(`INSERT INTO AuditEntries (Id, At, Batch, Origin, Action, EntityType, EntityId, Hash) VALUES (${id + 1}, 'x', 1, 'page', '${action}', 'Client', 7, 'h');
                INSERT INTO AuditValues (EntryId, Data) VALUES (${id + 1}, '{}')`);
    });
    return file;
}

test('m0017 adds the index, nothing else', () => {
    const was = headSchema(BEFORE), now = headSchema(UPTO17);
    assert.deepEqual(now.filter((o) => o.name === INDEX).map((o) => o.type), ['index']);
    assert.deepEqual(now.filter((o) => o.name !== INDEX), was);
});

for (const mode of ['start', 'restore'] as const) for (const name of HISTORY)
    test(`${name}, at a ${mode}: every row is kept, and the triggers still hold`, (t) => {
        const file = olderDb(t, name), before = digestOf(file);
        const result = migrateIn(file, mode);
        assert.equal(result.code, 0, JSON.stringify(result.lines.at(-1)));
        assert.ok(said(result.lines, 'migrated'), JSON.stringify(result.lines));
        const after = digestOf(file);
        // A restore gives every account a new stamp and sets the mark of the mails
        const { Users: users, NodeState: marks, ...rest } = after.tables, { Users: hadUsers, NodeState: hadMarks, ...was } = before.tables;
        assert.deepEqual(rest, was);
        assert.equal(users!.rows, hadUsers!.rows);
        if (mode === 'start') assert.deepEqual([users, marks], [hadUsers, hadMarks]);
        assert.deepEqual(after.sequences, before.sequences);
        withDb(file, (db) => {
            assert.equal(db.prepare('PRAGMA integrity_check').get()!['integrity_check'], 'ok');
            assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
            if (UPTO17.length === MIGRATIONS.length) assert.equal(shapeOf(db), currentShape());
            assert.throws(() => db.exec('DELETE FROM AuditValues WHERE EntryId = 3'), /the audit history is only added to/);
            db.exec('DELETE FROM AuditValues WHERE EntryId < 3');
        });
        assert.ok(said(migrateIn(file, mode).lines, 'up-to-date'));
    });

test('the trigger finds the entry ValuesErased by its thing and Id in the index, whatever else is known about the thing', (t) => {
    const file = olderDb(t);
    assert.equal(migrateIn(file).code, 0);
    const asked = /NOT EXISTS \((SELECT 1 FROM "AuditEntries" AS "o".*?)\) BEGIN/.exec(headSchema(UPTO17).find((o) => o.name === 'TR_AuditValues_Delete')!.sql)![1]!;
    const plan = withDb(file, (db) => db.prepare(`EXPLAIN QUERY PLAN ${asked.replace('OLD."EntryId"', '?')}`).all(1).map((r) => String(r['detail'])));
    assert.match(plan.join('\n'), new RegExp(`SEARCH e USING .*INDEX ${INDEX} \\(EntityType=\\? AND EntityId=\\? AND rowid>\\?\\)`));
});

test('a migrator of the release before finds the result newer: it starts and changes nothing, and refuses it as a backup', (t) => {
    const file = olderDb(t);
    assert.equal(migrateIn(file).code, 0);
    const was = digestOf(file), result = migrateIn(file, 'start', BEFORE);
    assert.equal(result.code, 0, JSON.stringify(result.lines.at(-1)));
    assert.equal(result.lines.find((l) => l['event'] === 'newer')?.['unknown'], 'm0017_audit_erased');
    assert.notEqual(migrateIn(file, 'restore', BEFORE).code, 0);
    assert.deepEqual(digestOf(file), was);
    assert.ok(said(migrateIn(file).lines, 'up-to-date'));
});
