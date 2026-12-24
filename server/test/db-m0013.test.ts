// m0013_accent_color (#199): the empty column Users.AccentColor and nothing else; every row of every earlier release is
// kept, at a start and at a restore. A migrator of a release before it finds the result newer, starts and changes nothing.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { headSchema, migrate, type Log, type Mode } from '../src/db/migrator.ts';
import { MIGRATIONS } from '../src/db/migrations/index.ts';
import type { Migration } from '../src/db/migrations/types.ts';
import { digest, HISTORY, historyDb, tempFolder, type Digest } from './db-helpers.ts';

type Line = Record<string, unknown>;
type T = { after(fn: () => void): void };
const AT = MIGRATIONS.findIndex((m) => m.id === 'm0013_accent_color');
const BEFORE: readonly Migration[] = MIGRATIONS.slice(0, AT);
const UPTO13: readonly Migration[] = MIGRATIONS.slice(0, AT + 1);

function migrateIn(file: string, mode: Mode = 'start', migrations: readonly Migration[] = UPTO13): { code: number; lines: Line[] } {
    const lines: Line[] = [];
    const log: Log = (level, event, fields = {}) => void lines.push({ level, event, ...fields });
    return { code: migrate(file, { mode, log, migrations }), lines };
}
function withDb<R>(file: string, fn: (db: DatabaseSync) => R): R {
    const db = new DatabaseSync(file, { enableForeignKeyConstraints: false });
    try {
        return fn(db);
    } finally {
        db.close();
    }
}
/** Everything but the new column. */
const digestOf = (file: string): Digest => withDb(file, (db) => digest(db, { ignoreColumns: ['Users.AccentColor'] }));
const users = (file: string): Line[] => withDb(file, (db) => db.prepare('SELECT * FROM Users ORDER BY Id').all().map((r) => ({ ...r })));

function olderDb(t: T, name = '05923f4'): string {
    const file = join(tempFolder(t), 'inventory.db');
    historyDb(name, file);
    assert.equal(migrateIn(file, 'start', BEFORE).code, 0);
    return file;
}

test('m0013 adds the column of the accounts, nothing else', () => {
    const was = headSchema(BEFORE), now = headSchema(UPTO13);
    assert.deepEqual(now.map((o) => o.name), was.map((o) => o.name));
    const changed = now.filter((o, i) => o.sql !== was[i]!.sql);
    assert.deepEqual(changed.map((o) => o.name), ['Users']);
    const plain = (sql: string): string => sql.replace(/\s+/g, ' ').replace(/ \)/g, ')');
    assert.equal(plain(changed[0]!.sql.replace(/,\s*"AccentColor" TEXT NULL/, '')), plain(was.find((o) => o.name === 'Users')!.sql));
});

for (const mode of ['start', 'restore'] as const) for (const name of HISTORY)
    test(`${name}, at a ${mode}: every row is kept, and nobody has chosen a colour`, (t) => {
        const file = olderDb(t, name), before = digestOf(file), accounts = users(file);
        const result = migrateIn(file, mode);
        assert.equal(result.code, 0, JSON.stringify(result.lines.at(-1)));
        // A restore gives every account a new stamp and sets the mark of the mails
        const kept = ({ SecurityStamp: stamp, ...rest }: Line): Line => (mode === 'start' ? { ...rest, SecurityStamp: stamp } : rest);
        assert.deepEqual(users(file).map(kept), accounts.map((r) => ({ ...kept(r), AccentColor: null })));
        const { Users: _u, NodeState: _n, ...rest } = digestOf(file).tables, { Users: _wu, NodeState: _wn, ...was } = before.tables;
        assert.deepEqual(rest, was);
        assert.deepEqual(digestOf(file).sequences, before.sequences);
        withDb(file, (db) => {
            assert.equal(db.prepare('PRAGMA integrity_check').get()!['integrity_check'], 'ok');
            assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
        });
        assert.ok(migrateIn(file, mode).lines.some((l) => l['event'] === 'up-to-date'));
    });

test('the release before starts on the result, changes nothing and refuses it as a backup; back on this one every choice is there', (t) => {
    const file = olderDb(t);
    assert.equal(migrateIn(file).code, 0);
    withDb(file, (db) => db.exec("UPDATE Users SET AccentColor = 'berry' WHERE Id = (SELECT min(Id) FROM Users)"));
    const all = (): Digest => withDb(file, (db) => digest(db)), was = all();
    const result = migrateIn(file, 'start', BEFORE);
    assert.equal(result.code, 0, JSON.stringify(result.lines.at(-1)));
    assert.equal(result.lines.find((l) => l['event'] === 'newer')?.['unknown'], 'm0013_accent_color');
    assert.notEqual(migrateIn(file, 'restore', BEFORE).code, 0);
    assert.deepEqual(all(), was);
    assert.ok(migrateIn(file).lines.some((l) => l['event'] === 'up-to-date'));
    assert.deepEqual(all(), was);
});

test('a database that has it already gets a migration listed before it as well', (t) => {
    const file = olderDb(t);
    assert.equal(migrateIn(file).code, 0);
    withDb(file, (db) => db.exec("UPDATE Users SET AccentColor = 'berry'"));
    const other: Migration = { id: 'm0012_other', run: (db) => { db.exec('CREATE TABLE "Other" ("Id" INTEGER)'); return new Map(); } };
    const was = users(file), result = migrateIn(file, 'start', [...BEFORE, other, ...UPTO13.slice(AT)]);
    assert.equal(result.code, 0, JSON.stringify(result.lines.at(-1)));
    assert.deepEqual(users(file), was);
    assert.equal(withDb(file, (db) => db.prepare("SELECT count(*) AS n FROM sqlite_master WHERE name = 'Other'").get()!['n']), 1);
});
