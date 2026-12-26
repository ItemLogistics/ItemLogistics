// `server.mjs migrate`: the calls, the exit codes, --check and --for-restore (#65 step 4, server/README.md "Database
// setup"), and whose database it takes. The failure paths are in db-safety.test.ts.
import assert from 'node:assert/strict';
import { chownSync, mkdirSync, readdirSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import type { Migration } from '../src/db/migration.ts';
import { MIGRATIONS } from '../src/db/migrations.ts';
import { migrate, type Log, type Mode } from '../src/db/migrator.ts';
import { run } from '../src/db/sqlite.ts';
import { currentDb, currentShape, digest, events, fileHash, later, migrateProcess, nextId, otherText, shapeOf, tempFolder } from './db-helpers.ts';

const lines: { level: string; event: string; fields: Record<string, unknown> }[] = [];
const log: Log = (level, event, fields = {}) => {
    lines.push({ level, event, fields });
};
const open = (file: string): DatabaseSync => new DatabaseSync(file, { enableForeignKeyConstraints: false });
const sql = (file: string, text: string): void => {
    const db = open(file);
    try {
        for (const s of text.split(';').filter((x) => x.trim())) run(db, s);
    } finally {
        db.close();
    }
};

/** A database of this release with rows, in rollback-journal mode, so its bytes can be compared. */
function seeded(t: { after(fn: () => void): void }, change?: string): string {
    const file = join(tempFolder(t), 'inventory.db');
    currentDb(file);
    if (change !== undefined) sql(file, change);
    return file;
}
/** One more migration after that of later(). */
const NOTHING = { reason: 'only its id counts here' };
const LAST: Migration = { id: nextId('last', 2), sqlite: NOTHING, postgres: NOTHING };
/** The same without one of its indexes: the next start has something to do. */
const LOST = 'DROP INDEX IX_Sessions_EndedAt';

test('an empty file gets the shape of current.sql; a second start changes nothing and makes no backup', (t) => {
    const dir = tempFolder(t);
    const file = join(dir, 'inventory.db');
    const first = migrateProcess(['--db', file]);
    assert.equal(first.status, 0, first.stderr);
    assert.deepEqual(events(first).slice(-1), ['migrated']);
    const db = new DatabaseSync(file, { readOnly: true });
    assert.equal(shapeOf(db), currentShape());
    assert.deepEqual(db.prepare('SELECT Id FROM SchemaMigrations ORDER BY Id').all().map((r) => r.Id), MIGRATIONS.map(({ id }) => id));
    assert.deepEqual(db.prepare('SELECT Key, Value FROM NodeState').all().map((r) => ({ ...r })), [{ Key: 'notify.expanded-to', Value: '0' }]);
    assert.equal(db.prepare('SELECT count(*) AS n FROM AppSettings').get()?.n, 0);
    db.close();
    const second = migrateProcess(['--db', file]);
    assert.equal(second.status, 0);
    assert.deepEqual(events(second), ['migrate-start', 'up-to-date']);
    assert.deepEqual(readdirSync(dir).filter((n) => n === 'backups'), []);
});

test('wrong use exits 2 and changes nothing', (t) => {
    const dir = tempFolder(t);
    for (const args of [[], ['--db'], ['--db', 'relative.db'], ['--check', '--for-restore', '--db', join(dir, 'a.db')],
        ['--db', join(dir, 'missing', 'a.db')], ['--db', dir], ['--db', join(dir, 'a.db'), '--other']]) {
        const result = migrateProcess(args);
        assert.equal(result.status, 2, `${args.join(' ')}: ${result.stderr}`);
    }
    assert.deepEqual(readdirSync(dir), []);
});

test('root may only migrate a folder root owns: the -wal and -shm files must stay the service user\'s', (t) => {
    const folder = tempFolder(t);
    // Under root (as in CI) the test folder is root's own: hand it to nobody, as the service user owns the data folder.
    if (process.getuid?.() === 0) chownSync(folder, 65534, 65534);
    const file = join(folder, 'inventory.db');
    lines.length = 0;
    assert.equal(migrate(file, { mode: 'start', log, uid: 0 }), 2);
    assert.match(String(lines.at(-1)?.fields.reason), /never as root/);
});

test('--check: exit 3 while changes are pending, the file untouched; 0 once they are made; also for a WAL database', (t) => {
    const file = seeded(t, LOST);
    const before = fileHash(file);
    const check = migrateProcess(['--check', '--db', file]);
    assert.equal(check.status, 3, JSON.stringify(check.lines));
    assert.equal(events(check).at(-1), 'would-migrate');
    assert.equal(fileHash(file), before);
    assert.deepEqual(readdirSync(join(file, '..')), ['inventory.db']);
    sql(file, 'PRAGMA journal_mode = WAL');
    assert.equal(migrateProcess(['--check', '--db', file]).status, 3);
    assert.equal(migrateProcess(['--db', file]).status, 0);
    assert.equal(migrateProcess(['--check', '--db', file]).status, 0);
    assert.equal(migrateProcess(['--check', '--db', join(file, '..', 'new.db')]).status, 3);
});

test('a database of a newer release: a start changes nothing, a restore refuses it', (t) => {
    const file = join(tempFolder(t), 'inventory.db');
    assert.equal(migrateProcess(['--db', file]).status, 0);
    sql(file, "INSERT INTO SchemaMigrations VALUES ('v9999_future', '2030-01-01 00:00:00')");
    sql(file, "INSERT INTO Users (Id, Username, PasswordHash, Role, IsActive, CreatedAt) VALUES (1, 'alex', 'x', 0, 1, '2026-01-01 00:00:00')");
    const shapeNow = (): string => {
        const db = new DatabaseSync(file, { readOnly: true });
        try {
            return shapeOf(db);
        } finally {
            db.close();
        }
    };
    const shape = shapeNow();
    const start = migrateProcess(['--db', file]);
    assert.equal(start.status, 0);
    assert.ok(events(start).includes('newer'));
    assert.equal(shapeNow(), shape);
    sql(file, 'PRAGMA journal_mode = DELETE');
    const before = fileHash(file);
    const restore = migrateProcess(['--for-restore', '--db', file]);
    assert.equal(restore.status, 1);
    assert.match(String(restore.lines.at(-1)?.reason), /newer release/);
    assert.equal(fileHash(file), before);
});

test('--for-restore: no backup copy; views and triggers the app never makes are refused, own tables and indexes kept', (t) => {
    const file = seeded(t, LOST);
    assert.equal(migrateProcess(['--for-restore', '--db', file]).status, 0);
    assert.deepEqual(readdirSync(join(file, '..')).filter((n) => n === 'backups'), []);
    // A table of the admin's own (the e2e test pads a backup with one) is only data: kept, with a warning
    const own = seeded(t);
    sql(own, 'CREATE TABLE Filler (x); INSERT INTO Filler VALUES (1); CREATE INDEX my_names ON InventoryItems (Name)');
    const kept = migrateProcess(['--for-restore', '--db', own]);
    assert.equal(kept.status, 0, JSON.stringify(kept.lines.at(-1)));
    assert.ok(kept.lines.some((l) => l.event === 'extra-objects' && String(l.objects) === 'table Filler, index my_names'));
    const db = new DatabaseSync(own, { readOnly: true });
    assert.equal(db.prepare('SELECT count(*) AS n FROM Filler').get()?.n, 1);
    db.close();
    // A trigger or a view runs code on reads and writes
    for (const extra of ['CREATE TRIGGER t AFTER INSERT ON Tags BEGIN DELETE FROM Users; END',
        'CREATE VIEW v AS SELECT * FROM Users']) {
        const copy = seeded(t);
        const db = open(copy);
        run(db, extra);
        db.close();
        const before = fileHash(copy);
        const result = migrateProcess(['--for-restore', '--db', copy]);
        assert.equal(result.status, 1, extra);
        assert.match(String(result.lines.at(-1)?.reason), /never makes/);
        assert.equal(fileHash(copy), before);
    }
});

test('at a start, an index or table of the admin\'s own is kept and named in a warning, also an index on a table that is built anew', (t) => {
    const file = seeded(t, 'CREATE INDEX my_names ON InventoryItems (Name); CREATE TABLE Notes (x)');
    otherText(file, 'InventoryItems');
    const result = migrateProcess(['--db', file]);
    assert.equal(result.status, 0, JSON.stringify(result.lines.at(-1)));
    assert.ok(result.lines.some((l) => l.event === 'extra-objects' && String(l.objects).includes('my_names')));
    // DROP TABLE takes the index with it: it is made again
    assert.ok(result.lines.some((l) => l.event === 'rebuilt' && l.table === 'InventoryItems'), JSON.stringify(result.lines));
    const db = new DatabaseSync(file, { readOnly: true });
    assert.equal(db.prepare("SELECT sql FROM sqlite_master WHERE name = 'my_names'").get()?.sql, 'CREATE INDEX my_names ON InventoryItems (Name)');
    db.close();
    assert.equal(migrateProcess(['--db', file]).status, 0);
});

test('a linked database file is used, with a warning', (t) => {
    const dir = tempFolder(t);
    mkdirSync(join(dir, 'disk'));
    currentDb(join(dir, 'disk', 'inventory.db'));
    symlinkSync(join(dir, 'disk', 'inventory.db'), join(dir, 'inventory.db'));
    const result = migrateProcess(['--db', join(dir, 'inventory.db')]);
    assert.equal(result.status, 0);
    assert.ok(events(result).includes('linked'));
});

type Done = { code: number; events: string[]; reason: string; files: string[] };
/** migrate in this process: the exit code, the log, the reason of a refusal and what lies beside the file. */
function migrateHere(file: string, mode: Mode, migrations?: readonly Migration[]): Done {
    lines.length = 0;
    const code = migrate(file, { mode, log, ...(migrations ? { migrations } : {}) });
    return { code, events: lines.map((l) => l.event), reason: String(lines.find((l) => l.event === 'refused')?.fields.reason), files: readdirSync(join(file, '..')) };
}

// Whose database it is: own ids only, with some missing at the end or none, are this release's; all of them and more a newer release's
// (above); anything else is a version's before 1.0 or another program's, and stays as it is, in every mode.
const FOREIGN: readonly (readonly [what: string, change: string, migrations?: readonly Migration[]])[] = [
    ['the ids of a version before 1.0', "DELETE FROM SchemaMigrations; INSERT INTO SchemaMigrations VALUES ('m0001_adopt', 'x'), ('m0018_installed_for', 'x')"],
    ['one unknown id while a later one of ours is missing', "INSERT INTO SchemaMigrations VALUES ('m0018_installed_for', 'x')", later()],
    ['an unknown id in the place of one of ours', `INSERT INTO SchemaMigrations VALUES ('${nextId('other')}', 'x')`, later()],
    ['a gap: the last without the one before', `INSERT INTO SchemaMigrations VALUES ('${LAST.id}', 'x')`, [...later(), LAST]],
    ['the last without the first', `DELETE FROM SchemaMigrations; INSERT INTO SchemaMigrations VALUES ('${nextId('next')}', 'x')`, later()],
    ['tables without SchemaMigrations', 'DROP TABLE SchemaMigrations'],
    ['tables and an empty SchemaMigrations', 'DELETE FROM SchemaMigrations'],
    ['a SchemaMigrations of another program', 'DROP TABLE SchemaMigrations; CREATE TABLE SchemaMigrations (version INTEGER); INSERT INTO SchemaMigrations VALUES (7)'],
];
for (const [what, change, migrations] of FOREIGN) {
    test(`a database of a version before 1.0 or of another program is refused and untouched: ${what}`, (t) => {
        // One with something in its search: a restore empties that of a sound backup
        const file = seeded(t, `${change}; INSERT INTO SearchState VALUES ('log', 1)`);
        const before = fileHash(file);
        for (const mode of ['start', 'check', 'restore'] as const) {
            const { code, events: said, reason, files } = migrateHere(file, mode, migrations);
            assert.equal(code, 1, mode);
            assert.deepEqual(said, ['refused'], mode);
            assert.equal(reason, 'this database was made by a version before 1.0 or by another program', mode);
            // The page of the restore can show it (restore/run.ts)
            assert.equal(lines.at(-1)?.fields.code, mode === 'restore' ? 'restore-refused' : undefined);
            assert.equal(fileHash(file), before, mode);
            assert.deepEqual(files, ['inventory.db'], `${mode}: no copy is made`);
        }
    });
}

test('that refusal as a process: exit 1 for a start, --check, --for-restore and --wipe, the file untouched', (t) => {
    const file = seeded(t, "DELETE FROM SchemaMigrations; INSERT INTO SchemaMigrations VALUES ('m0001_adopt', 'x')");
    const before = fileHash(file);
    for (const args of [[], ['--check'], ['--for-restore'], ['--wipe']]) {
        const result = migrateProcess([...args, '--db', file]);
        assert.equal(result.status, 1, args.join());
        assert.match(String(result.lines.at(-1)?.reason), /version before 1\.0/);
        assert.equal(fileHash(file), before);
        assert.deepEqual(readdirSync(join(file, '..')), ['inventory.db']);
    }
});

test('a file with a table of somebody else only is no empty one', (t) => {
    const file = join(tempFolder(t), 'inventory.db');
    sql(file, 'CREATE TABLE Notes (x)');
    assert.equal(migrateHere(file, 'start').reason, 'this database was made by a version before 1.0 or by another program');
});

test('own ids with some missing at the end: a copy of the file, then the missing migrations, with every row kept', (t) => {
    const file = seeded(t);
    const data = (path: string): unknown => {
        const db = new DatabaseSync(path, { readOnly: true });
        try {
            const { tables, sequences } = digest(db);
            const { Next: next, SchemaMigrations: ids, ...rest } = tables;
            return { next: next?.rows, sequences, rest, ids: ids ?? null };
        } finally {
            db.close();
        }
    };
    const before = data(file);
    const two = [...later(), LAST];
    assert.equal(migrateHere(file, 'check', two).code, 3);
    const { code, events: said } = migrateHere(file, 'start', two);
    assert.equal(code, 0, JSON.stringify(lines.at(-1)));
    assert.deepEqual(said.filter((e) => ['backup', 'migration', 'migrated'].includes(e)), ['backup', 'migration', 'migration', 'migrated']);
    assert.deepEqual(data(String(lines.find((l) => l.event === 'backup')?.fields.file)), before);
    assert.deepEqual(data(file), { ...(before as object), next: 0 });
    const db = open(file);
    assert.deepEqual(db.prepare('SELECT Id FROM SchemaMigrations ORDER BY Id').all().map((r) => r.Id), two.map(({ id }) => id));
    db.close();
    assert.deepEqual(migrateHere(file, 'start', two).events, ['migrate-start', 'up-to-date']);
    // This release finds it newer: it starts, changes nothing and refuses it as a backup
    const shape = data(file);
    assert.ok(migrateHere(file, 'start').events.includes('newer'));
    assert.deepEqual(data(file), shape);
    assert.match(migrateHere(file, 'restore').reason, new RegExp(`newer release \\(it has ${nextId('next')}, ${LAST.id}\\)`));
    assert.deepEqual(data(file), shape);
});

test('an empty file gets every migration of a later release at once', (t) => {
    const file = join(tempFolder(t), 'inventory.db');
    const { code, events: said } = migrateHere(file, 'start', later());
    assert.equal(code, 0, JSON.stringify(lines.at(-1)));
    assert.deepEqual(said, ['migrate-start', ...later().map(() => 'migration'), 'migrated']);
});
