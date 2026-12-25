// `server.mjs migrate`: the calls, the exit codes, --check and --for-restore (#65 step 4, server/README.md "Database
// setup"). The history of shapes is in db-history.test.ts, the failure paths in db-safety.test.ts.
import assert from 'node:assert/strict';
import { chownSync, mkdirSync, readdirSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { migrate, type Log } from '../src/db/migrator.ts';
import { m0001 } from '../src/db/migrations/m0001-adopt.ts';
import { run } from '../src/db/sqlite.ts';
import { currentShape, events, fileHash, historyDb, migrateProcess, shapeOf, tempFolder } from './db-helpers.ts';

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

/** An old database (a C# release's shape and rows) in rollback-journal mode, so its bytes can be compared. */
function oldDb(t: { after(fn: () => void): void }, name = 'b8500e8'): string {
    const file = join(tempFolder(t), 'inventory.db');
    historyDb(name, file);
    sql(file, 'PRAGMA journal_mode = DELETE');
    return file;
}

test('an empty file gets the shape of current.sql; a second start changes nothing and makes no backup', (t) => {
    const dir = tempFolder(t);
    const file = join(dir, 'inventory.db');
    const first = migrateProcess(['--db', file]);
    assert.equal(first.status, 0, first.stderr);
    assert.deepEqual(events(first).slice(-1), ['migrated']);
    const db = new DatabaseSync(file, { readOnly: true });
    assert.equal(shapeOf(db), currentShape());
    assert.deepEqual(db.prepare('SELECT Id FROM SchemaMigrations ORDER BY Id').all().map((r) => r.Id),
        ['m0001_adopt', 'm0002_normalize', 'm0003_signin', 'm0004_notify', 'm0005_no_usage_id', 'm0006_no_assistant', 'm0007_lookup_cache',
            'm0008_activity_timestamp', 'm0009_check_places', 'm0010_no_tunnels', 'm0011_item_units', 'm0012_audit',
            'm0013_accent_color', 'm0014_location_parent', 'm0015_search', 'm0016_installed_parts', 'm0017_audit_erased',
            'm0018_installed_for']);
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

test('--check: exit 3 while changes are pending, the file untouched; 0 once migrated; also for a WAL database', (t) => {
    const file = oldDb(t);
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
    sql(file, "INSERT INTO SchemaMigrations VALUES ('m9999_future', '2030-01-01 00:00:00')");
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
    const file = oldDb(t);
    assert.equal(migrateProcess(['--for-restore', '--db', file]).status, 0);
    assert.deepEqual(readdirSync(join(file, '..')).filter((n) => n === 'backups'), []);
    // A table of the admin's own (the e2e test pads a backup with one) is only data: kept, with a warning
    const own = oldDb(t);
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
        const copy = oldDb(t);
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

test('at a start, an index or table of the admin\'s own is kept and named in a warning', (t) => {
    const file = oldDb(t);
    sql(file, 'CREATE INDEX my_names ON InventoryItems (Name); CREATE TABLE Notes (x)');
    const result = migrateProcess(['--db', file]);
    assert.equal(result.status, 0, JSON.stringify(result.lines.at(-1)));
    assert.ok(result.lines.some((l) => l.event === 'extra-objects' && String(l.objects).includes('my_names')));
    const db = new DatabaseSync(file, { readOnly: true });
    assert.ok(db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'my_names'").get());
    db.close();
    assert.equal(migrateProcess(['--db', file]).status, 0);
});

test('a linked database file is used, with a warning', (t) => {
    const dir = tempFolder(t);
    mkdirSync(join(dir, 'disk'));
    historyDb('05923f4', join(dir, 'disk', 'inventory.db'));
    symlinkSync(join(dir, 'disk', 'inventory.db'), join(dir, 'inventory.db'));
    const result = migrateProcess(['--db', join(dir, 'inventory.db')]);
    assert.equal(result.status, 0);
    assert.ok(events(result).includes('linked'));
});

// The upgrade tests of the C# initializer (WriteOffTests, SignInStampTests, NumberTemplateTests, DatabaseBackupTests):
// a database the last C# release made (m0001 only, no bookkeeping) that lacks what a later release added.
for (const [what, drop] of [
    ['the write-off columns', 'ALTER TABLE CheckoutRecords DROP COLUMN WrittenOffAt; ALTER TABLE CheckoutRecords DROP COLUMN WrittenOffBy'],
    ['the sign-in stamp', 'ALTER TABLE Users DROP COLUMN SecurityStamp'],
    ['the number templates', 'DROP TABLE NumberTemplates; ALTER TABLE Categories DROP COLUMN NumberTemplateId'],
    ['the job number, maintenance visits and reset tokens', 'ALTER TABLE StockMovements DROP COLUMN JobNumber; DROP TABLE MaintenanceVisits; DROP TABLE PasswordResetTokens'],
] as const) {
    for (const mode of ['start', 'restore'] as const) {
        test(`a database without ${what} gets it (${mode})`, (t) => {
            const file = join(tempFolder(t), 'inventory.db');
            historyDb('05923f4', file);
            const db = open(file);
            run(db, 'BEGIN');
            m0001.run(db, { note: () => {} });
            run(db, 'COMMIT');
            run(db, "INSERT INTO Users (Username, PasswordHash, Role, IsActive, CreatedAt) VALUES ('kim', 'z', 1, 1, '2026-01-01 00:00:00')");
            db.close();
            sql(file, drop);
            const result = migrateProcess(mode === 'start' ? ['--db', file] : ['--for-restore', '--db', file]);
            assert.equal(result.status, 0, JSON.stringify(result.lines.at(-1)));
            const after = new DatabaseSync(file, { readOnly: true });
            assert.equal(shapeOf(after), currentShape());
            // At a start, accounts without a stamp keep none: their sign-ins stay until the next password change. A
            // restore gives every account a new one, as everybody signs in again after it.
            const stamp = after.prepare("SELECT SecurityStamp FROM Users WHERE Username = 'kim'").get()?.SecurityStamp;
            if (mode === 'start') assert.equal(stamp, null);
            else assert.match(String(stamp), /^[0-9A-F]{32}$/);
            after.close();
        });
    }
}
