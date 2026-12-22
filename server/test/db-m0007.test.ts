// m0007_lookup_cache (#65 step 7f): the empty table LookupCache and its index, and nothing else; at a start, at a
// restore and on a database of a release before the migrator. A migrator of step 7b (or older) finds the result newer,
// starts and changes nothing, so a keep-data rollback leaves the table alone.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { headSchema, migrate, type Log, type Mode } from '../src/db/migrator.ts';
import { MIGRATIONS } from '../src/db/migrations/index.ts';
import type { Migration } from '../src/db/migrations/types.ts';
import { currentShape, digest, historyDb, shapeOf, tempFolder, type Digest } from './db-helpers.ts';

type Line = Record<string, unknown>;
/** The migrator of a release of step 7b: every migration before m0007. */
const STEP7B: readonly Migration[] = MIGRATIONS.slice(0, MIGRATIONS.findIndex((m) => m.id === 'm0007_lookup_cache'));
const UPTO7: readonly Migration[] = MIGRATIONS.slice(0, STEP7B.length + 1);
const EMPTY = { rows: 0, sha256: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855' };

function migrateIn(file: string, mode: Mode = 'start', migrations: readonly Migration[] = UPTO7): { code: number; lines: Line[] } {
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

/** A database a release of step 7b left, with a row in every table the seed fills. */
function step7bDb(t: { after(fn: () => void): void }): string {
    const file = join(tempFolder(t), 'inventory.db');
    historyDb('05923f4', file);
    assert.equal(migrateIn(file, 'start', STEP7B).code, 0);
    return file;
}

test('m0007 adds the table LookupCache and its index, nothing else', () => {
    const added = headSchema(UPTO7).filter((o) => !headSchema(STEP7B).some((w) => w.name === o.name));
    assert.deepEqual(added.map((o) => `${o.type} ${o.name}`), ['table LookupCache', 'index IX_LookupCache_ExpiresAt']);
    assert.deepEqual(headSchema(UPTO7).filter((o) => o.table !== 'LookupCache'), headSchema(STEP7B));
});

for (const mode of ['start', 'restore'] as const)
    test(`at a ${mode}: the empty table is added, every row kept`, (t) => {
        const file = step7bDb(t);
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
        assert.deepEqual(mode === 'start' ? after.tables : rest, { ...(mode === 'start' ? before.tables : was), LookupCache: EMPTY });
        assert.deepEqual(after.sequences, before.sequences);
        if (UPTO7.length === MIGRATIONS.length) withDb(file, (db) => assert.equal(shapeOf(db), currentShape()));
        assert.ok(migrateIn(file, mode).lines.some((l) => l.event === 'up-to-date'));
    });

test('a database of a release before the migrator gets the table with the rest', (t) => {
    const file = join(tempFolder(t), 'inventory.db');
    historyDb('05923f4', file);
    assert.equal(migrateIn(file, 'start', MIGRATIONS).code, 0);
    withDb(file, (db) => assert.equal(db.prepare('SELECT count(*) AS n FROM LookupCache').get()?.n, 0));
});

test('a migrator of step 7b finds the result newer: it starts and changes nothing, rows of the cache included', (t) => {
    const file = step7bDb(t);
    assert.equal(migrateIn(file).code, 0);
    withDb(file, (db) => db.prepare("INSERT INTO LookupCache VALUES ('upcitemdb', '4000000000024', 1, 'miss', NULL, '2026-12-15 12:00:00', '2026-12-16 12:00:00')").run());
    const was = digestOf(file);
    const result = migrateIn(file, 'start', STEP7B);
    assert.equal(result.code, 0, JSON.stringify(result.lines.at(-1)));
    assert.equal(result.lines.find((l) => l.event === 'newer')?.unknown, UPTO7.slice(STEP7B.length).map((m) => m.id).join(','));
    assert.deepEqual(digestOf(file), was);
});
