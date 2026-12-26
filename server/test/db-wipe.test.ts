// The wipe (src/db/wipe.ts) after a migration that takes away what must not stay on the disk: here an invented one, which drops two
// tables and deletes settings with a key. Neither text freed before the update nor text freed by it stays in the file or its -wal; a wipe
// that cannot run (no room in the data folder or in SQLite's temporary folder, a lock) is a warning and the start goes on, but every
// restore's copy is rebuilt, also one up to date, or refused until a run again can; the migrator accepts declared drops only; a wipe owed,
// also one stopped during its VACUUM, is repeated as a warning at every start until `migrate --wipe` runs it (exit 4 while it is skipped).
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { copyFileSync, existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import type { Migration } from '../src/db/migration.ts';
import { EXIT, headSchema, migrate, type Log, type MigrateOptions, type Mode } from '../src/db/migrator.ts';
import { CARRY_FILE, carryText } from '../src/db/sessions-carry-file.ts';
import { openDb, run, runScript, scalar } from '../src/db/sqlite.ts';
import { pendingFile, sqliteTempFolder } from '../src/db/wipe.ts';
import { session, signInDb } from './carry-helpers.ts';
import { currentDb, digest, events, later, MAIN, migrateProcess, nextId, shapeOf, tempFolder, type Digest } from './db-helpers.ts';

type Line = Record<string, unknown>;
/** An invented later release with threads of its users, and the one after it, which takes them away. */
const WITH = later({ id: nextId('threads'), sqlite: (db) => (runScript(db, `CREATE TABLE "Threads" ("Id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT, "UserId" INTEGER NULL REFERENCES "Users" ("Id") ON DELETE CASCADE);
    CREATE TABLE "Posts" ("Id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT, "ThreadId" INTEGER NOT NULL REFERENCES "Threads" ("Id") ON DELETE CASCADE, "Content" TEXT NOT NULL);
    CREATE INDEX "IX_Posts_ThreadId" ON "Posts" ("ThreadId");`), new Map()) });
const SQLITE = { reason: 'only a file of SQLite is wiped' };
const TABLES = ['Posts', 'Threads'], SETTINGS = ['posts.enabled', 'posts.key', 'posts.model'];
const WITHOUT: readonly Migration[] = [...WITH, {
    id: nextId('no_threads', 2), drops: TABLES, wipe: true,
    sqlite(db, context) {
        run(db, 'PRAGMA secure_delete = ON');
        const settings = run(db, `DELETE FROM AppSettings WHERE Key IN (${SETTINGS.map((key) => `'${key}'`).join(', ')})`);
        const rows = TABLES.map((table) => Number(scalar(db, `SELECT count(*) FROM ${table}`))), [posts, threads] = rows as [number, number];
        for (const table of TABLES) run(db, `DROP TABLE ${table}`);
        context.note('threads-removed', { threads, posts, settings });
        return new Map([['Posts', -posts], ['Threads', -threads], ['AppSettings', -settings]]);
    },
    postgres: SQLITE,
}];

/**
 * Text that must not survive: freed by a cascade before the update (in a page the migration frees, and in overflow pages that
 * were already free, which only the VACUUM reaches), an overwritten key, and what the migration deletes.
 */
const CASCADED = 'cascaded-marker-5e1f';
const OVERFLOW = 'overflow-marker-3c71';
const OLD_KEY = 'key-old-marker-77c2';
const MESSAGE = 'message-marker-a93d';
const KEY = 'key-live-marker-0b4e';
const MARKERS = [CASCADED, OVERFLOW, OLD_KEY, MESSAGE, KEY];

function migrateIn(file: string, mode: Mode = 'start', more: Partial<MigrateOptions> = {}): { code: number; lines: Line[] } {
    const lines: Line[] = [];
    const log: Log = (level, event, fields = {}) => {
        lines.push({ level, event, ...fields });
    };
    return { code: migrate(file, { mode, log, migrations: WITHOUT, ...more }), lines };
}

const open = (file: string, foreignKeys = false): DatabaseSync => new DatabaseSync(file, { enableForeignKeyConstraints: foreignKeys });
function withDb<T>(file: string, fn: (db: DatabaseSync) => T): T {
    const db = open(file);
    try {
        return fn(db);
    } finally {
        db.close();
    }
}
const tableNames = (file: string): string[] =>
    withDb(file, (db) => db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('Posts', 'Threads') ORDER BY name").all()
        .map((r) => String(r.name)));
const settingKeys = (file: string): string[] =>
    withDb(file, (db) => db.prepare('SELECT Key FROM AppSettings ORDER BY Id').all().map((r) => String(r.Key)));
/** Which markers the bytes of the file and its -wal still hold. */
function markersIn(file: string, markers: readonly string[] = MARKERS): string[] {
    const bytes = [file, `${file}-wal`].filter(existsSync).map((f) => readFileSync(f).toString('latin1')).join('');
    return markers.filter((m) => bytes.includes(m));
}
const owed = (file: string): boolean => existsSync(pendingFile(file));

/**
 * A database of the release with threads: a thread of a user deleted since (the cascade freed
 * it; its long post left overflow pages on the free list), a key overwritten in place, and a thread and the
 * key that the migration deletes. The last rows are written through
 * `keeper`, which the caller keeps open, so they are still in the -wal file when migrate runs.
 */
function threadsDb(t: { after(fn: () => void): void }): { file: string; keeper: DatabaseSync } {
    const file = join(tempFolder(t), 'inventory.db');
    currentDb(file);
    assert.equal(migrateIn(file, 'start', { migrations: WITH }).code, 0);
    const db = open(file, true);
    try {
        run(db, "INSERT INTO Users (Id, Username, Email, PasswordHash, Role, IsActive, CreatedAt) VALUES (7, 'gone', 'g@example.test', 'x', 2, 1, '2026-01-01 00:00:00')");
        run(db, "INSERT INTO Threads (Id, UserId) VALUES (5, 7)");
        run(db, `INSERT INTO Posts (ThreadId, Content) VALUES (5, '${CASCADED} ${'.'.repeat(3000)}')`);
        run(db, `INSERT INTO Posts (ThreadId, Content) VALUES (5, '${`${OVERFLOW} ${'.'.repeat(300)} `.repeat(3_000)}')`);
        run(db, "INSERT INTO AppSettings (Key, Value, UpdatedAt) VALUES ('posts.enabled', 'true', 'x'), ('posts.model', 'm', 'x')");
        run(db, `INSERT INTO AppSettings (Key, Value, UpdatedAt) VALUES ('posts.key', '${OLD_KEY}', 'x')`);
        run(db, "INSERT INTO AppSettings (Key, Value, UpdatedAt) VALUES ('general.later', 'x', 'x')");
        run(db, 'PRAGMA wal_checkpoint(TRUNCATE)');
        run(db, 'DELETE FROM Users WHERE Id = 7');
        // A longer key does not fit in the old cell: the row moves and the old value stays in a freeblock of the page
        run(db, `UPDATE AppSettings SET Value = '${'k'.repeat(80)}' WHERE Key = 'posts.key'`);
    } finally {
        db.close();
    }
    const keeper = open(file);
    t.after(() => {
        if (keeper.isOpen) keeper.close();
    });
    run(keeper, "INSERT INTO Threads (Id) VALUES (6)");
    run(keeper, `INSERT INTO Posts (ThreadId, Content) VALUES (6, '${MESSAGE}'), (6, 'Seven.')`);
    run(keeper, `UPDATE AppSettings SET Value = '${KEY}' WHERE Key = 'posts.key'`);
    return { file, keeper };
}

/** Every table but those that go and AppSettings, and the sequences without theirs. */
function othersOf(d: Digest): unknown {
    const without = <V>(all: Record<string, V>, names: readonly string[]): Record<string, V> => Object.fromEntries(Object.entries(all).filter(([name]) => !names.includes(name)));
    return { tables: without(d.tables, [...TABLES, 'AppSettings']), sequences: without(d.sequences, TABLES) };
}
const shapeNow = (file: string): string => withDb(file, shapeOf);
const HEAD = headSchema(WITHOUT).map((o) => `${o.sql};`).join('\n');

test('at a start: tables dropped, settings deleted, counted; every other row kept; no text left in the file or -wal', (t) => {
    const { file, keeper } = threadsDb(t);
    assert.ok(existsSync(`${file}-wal`), 'the last rows are in the -wal file');
    assert.deepEqual(markersIn(file), MARKERS, 'the test data holds every marker before the update');
    const was = withDb(file, (db) => digest(db));
    const keys = settingKeys(file);
    const result = migrateIn(file);
    assert.equal(result.code, 0, JSON.stringify(result.lines.at(-1)));
    assert.deepEqual(result.lines.filter((l) => l.event === 'threads-removed'),
        [{ level: 'info', event: 'threads-removed', threads: 1, posts: 2, settings: 3 }]);
    assert.ok(result.lines.some((l) => l.event === 'wiped'));
    assert.ok(!result.lines.some((l) => l.event === 'extra-objects' || l.event === 'wipe-skipped'));
    assert.equal(result.lines.at(-1)?.event, 'migrated');
    // Read while `keeper` is still open, so the -wal file is the one migrate left
    assert.deepEqual(markersIn(file), []);
    assert.equal(readFileSync(`${file}-wal`).length, 0);
    // Counts and ids only, never content
    assert.ok(!MARKERS.some((m) => JSON.stringify(result.lines).includes(m)));
    keeper.close();
    assert.deepEqual(tableNames(file), []);
    assert.deepEqual(settingKeys(file), keys.filter((k) => !k.startsWith('posts.')));
    assert.deepEqual(othersOf(withDb(file, (db) => digest(db))), othersOf(was));
    assert.equal(shapeNow(file), HEAD);
    assert.ok(!owed(file), 'no wipe owed');
    // Migrate's checked copy keeps what the database held before the update (release note), named after the head
    const copies = readdirSync(join(dirname(file), 'backups')).filter((f) => f.endsWith(`-migrate-to-${nextId('no_threads', 2)}.db`));
    assert.equal(copies.length, 1, copies.join(','));
    assert.deepEqual(markersIn(join(dirname(file), 'backups', copies[0]!), [MESSAGE, KEY]), [MESSAGE, KEY]);
    // Nothing more to do at the next start
    assert.deepEqual(migrateIn(file).lines.map((l) => l.event), ['migrate-start', 'up-to-date']);
});

test('the releases before find the result newer: they start and change nothing, also with --wipe, which says so with exit 4', (t) => {
    const { file, keeper } = threadsDb(t);
    keeper.close();
    assert.equal(migrateIn(file).code, 0);
    const was = withDb(file, (db) => digest(db));
    for (const [migrations, unknown] of [[undefined, `${nextId('threads')},${nextId('no_threads', 2)}`], [WITH, nextId('no_threads', 2)]] as const) {
        const older = migrations ?? WITH.slice(0, -1);
        const result = migrateIn(file, 'start', { migrations: older });
        assert.equal(result.code, 0, JSON.stringify(result.lines.at(-1)));
        assert.equal(result.lines.find((l) => l.event === 'newer')?.unknown, unknown);
        const wiping = migrateIn(file, 'start', { migrations: older, wipe: true });
        assert.equal(wiping.code, EXIT.wipeSkipped);
        assert.deepEqual(wiping.lines.map((l) => l.event), ['migrate-start', 'newer', 'wipe-skipped']);
        assert.deepEqual(withDb(file, (db) => digest(db)), was);
    }
});

test('too little room for the wipe: a warning, the data is migrated and the start goes on', (t) => {
    const { file, keeper } = threadsDb(t);
    keeper.close();
    // Room for the checked copy and the migration (the first question), none for the wipe (the second)
    let asked = 0;
    const statfs = (): { bavail: number; bsize: number } => ({ bavail: asked++ === 0 ? 1e9 : 1, bsize: 4096 });
    const result = migrateIn(file, 'start', { statfs });
    assert.equal(result.code, 0, JSON.stringify(result.lines.at(-1)));
    const skipped = result.lines.find((l) => l.event === 'wipe-skipped');
    assert.equal(skipped?.level, 'warn');
    assert.match(String(skipped?.reason), /MB free, the rebuild needs/);
    assert.match(String(skipped?.note), /migrate --wipe/);
    assert.equal(result.lines.at(-1)?.event, 'migrated');
    assert.deepEqual(tableNames(file), []);
    // Without the wipe, secure_delete zeroed what the migration freed: the pages of the dropped tables (with the text the cascade
    // had freed in them) and the deleted settings' cells (SQLite then also clears the page's free space, the old key).
    // The overflow pages that were free before the update keep their text: only the rebuild removes it.
    assert.deepEqual(markersIn(file), [OVERFLOW]);
    // Every later start repeats the warning, without trying again
    assert.ok(owed(file));
    const next = migrateIn(file);
    assert.equal(next.code, 0);
    assert.deepEqual(next.lines.map((l) => l.event), ['migrate-start', 'wipe-skipped', 'up-to-date']);
    assert.match(String(next.lines[1]?.reason), /^an earlier rebuild did not end: .*MB free, the rebuild needs/);
    // migrate --wipe still without room: exit 4
    const none = migrateIn(file, 'start', { wipe: true, statfs: () => ({ bavail: 1, bsize: 4096 }) });
    assert.equal(none.code, EXIT.wipeSkipped);
    assert.deepEqual(none.lines.map((l) => l.event), ['migrate-start', 'wipe-skipped', 'up-to-date']);
    // Once there is room, migrate --wipe does it
    const again = migrateIn(file, 'start', { wipe: true });
    assert.equal(again.code, 0);
    assert.deepEqual(again.lines.map((l) => l.event), ['migrate-start', 'wiped', 'up-to-date']);
    assert.deepEqual(markersIn(file), []);
    assert.ok(!owed(file));
    assert.deepEqual(migrateIn(file).lines.map((l) => l.event), ['migrate-start', 'up-to-date']);
});

test('the VACUUM itself fails (another program holds the write lock): a warning, the data is migrated, the start goes on', (t) => {
    const { file, keeper } = threadsDb(t);
    keeper.close();
    // The second question about room comes from the wipe, just before its VACUUM: another program starts writing then
    let asked = 0;
    let writer: ReturnType<typeof openDb> | undefined;
    t.after(() => {
        if (writer?.isOpen) writer.close();
    });
    const statfs = (): { bavail: number; bsize: number } => {
        if (asked++ === 1) {
            writer = openDb(file);
            run(writer, 'BEGIN IMMEDIATE');
        }
        return { bavail: 1e9, bsize: 4096 };
    };
    const result = migrateIn(file, 'start', { statfs, timeoutMs: 200 });
    assert.equal(result.code, EXIT.ready, JSON.stringify(result.lines.at(-1)));
    assert.ok(!result.lines.some((l) => l.event === 'refused' || l.event === 'wiped'));
    const skipped = result.lines.find((l) => l.event === 'wipe-skipped');
    assert.equal(skipped?.level, 'warn');
    assert.match(String(skipped?.reason), /locked|busy/i);
    assert.equal(result.lines.at(-1)?.event, 'migrated');
    run(writer!, 'ROLLBACK');
    writer!.close();
    assert.deepEqual(tableNames(file), []);
    assert.ok(owed(file));
    assert.match(readFileSync(pendingFile(file), 'utf8'), /locked|busy/i);
});

test('another program reads during the wipe: a warning, the data is migrated and the start goes on', (t) => {
    const { file, keeper } = threadsDb(t);
    // An open read transaction holds the -wal file, so it cannot be emptied
    run(keeper, 'BEGIN');
    keeper.prepare('SELECT count(*) FROM Users').get();
    const result = migrateIn(file, 'start', { timeoutMs: 200 });
    run(keeper, 'COMMIT');
    assert.equal(result.code, 0, JSON.stringify(result.lines.at(-1)));
    const skipped = result.lines.find((l) => l.event === 'wipe-skipped');
    assert.equal(skipped?.level, 'warn', JSON.stringify(result.lines));
    assert.ok(!result.lines.some((l) => l.event === 'refused'));
    assert.equal(result.lines.at(-1)?.event, 'migrated');
    keeper.close();
    assert.deepEqual(tableNames(file), []);
    assert.deepEqual(settingKeys(file).filter((k) => k.startsWith('posts.')), []);
    assert.ok(owed(file));
});

test('a backup of the release before restored: the copy loses the tables and settings, counted, and is wiped or refused', (t) => {
    const { file, keeper } = threadsDb(t);
    keeper.close();
    const result = migrateIn(file, 'restore');
    assert.equal(result.code, 0, JSON.stringify(result.lines.at(-1)));
    assert.ok(result.lines.some((l) => l.event === 'threads-removed' && l.threads === 1 && l.posts === 2));
    assert.ok(result.lines.some((l) => l.event === 'wiped'));
    assert.deepEqual(tableNames(file), []);
    assert.deepEqual(markersIn(file), []);
    assert.ok(!owed(file), 'a restore leaves no reminder beside its copy');
    // The restore copies every page into the data in use, free ones too: a copy that cannot be wiped is refused
    const other = threadsDb(t);
    other.keeper.close();
    let asked = 0;
    const refused = migrateIn(other.file, 'restore', { statfs: () => ({ bavail: asked++ === 0 ? 1e9 : 1, bsize: 4096 }) });
    assert.equal(refused.code, EXIT.refused);
    const last = refused.lines.at(-1);
    assert.equal(last?.event, 'refused');
    assert.match(String(last?.reason), /^the copy to restore could not be rebuilt, .*: \S+ has 0 MB free, the rebuild needs \d+ MB$/);
    // A code and its values, for the text in the admin's language (restore/run.ts)
    assert.deepEqual([last?.code, last?.folder, last?.free, typeof last?.need], ['restore-wipe-room', dirname(other.file), 0, 'number']);
    assert.match(String(last?.note), /^the file was brought up to date but not rebuilt: .* run migrate --for-restore on it again/);
    assert.ok(!refused.lines.some((l) => l.event === 'wipe-skipped'));
    assert.ok(!owed(other.file));
});

test('--for-restore by hand refused for lack of room in SQLite\'s temporary folder: run again with room, it rebuilds', (t) => {
    const { file, keeper } = threadsDb(t);
    keeper.close();
    const tmp = tempFolder(t);
    const was = process.env.SQLITE_TMPDIR;
    t.after(() => (was === undefined ? delete process.env.SQLITE_TMPDIR : (process.env.SQLITE_TMPDIR = was)));
    process.env.SQLITE_TMPDIR = tmp;
    const refused = migrateIn(file, 'restore', { statfs: (path) => ({ bavail: path === tmp ? 1 : 1e9, bsize: 4096 }) });
    assert.equal(refused.code, EXIT.refused);
    assert.deepEqual([refused.lines.at(-1)?.code, refused.lines.at(-1)?.folder], ['restore-wipe-room', tmp]);
    assert.deepEqual(tableNames(file), [], 'brought up to date');
    assert.deepEqual(markersIn(file), [OVERFLOW], 'but not rebuilt');
    assert.ok(!owed(file));
    // The run again finds the file up to date and still rebuilds it
    const again = migrateIn(file, 'restore');
    assert.equal(again.code, 0);
    assert.deepEqual(again.lines.map((l) => l.event), ['migrate-start', 'up-to-date', 'signins-ended', 'notify-dropped', 'wiped', 'restore-ready']);
    assert.deepEqual(markersIn(file), []);
});

test('a copy already up to date with leftovers in its free pages (taken after a skipped wipe) is rebuilt by --for-restore', (t) => {
    const { file, keeper } = threadsDb(t);
    keeper.close();
    let asked = 0;
    assert.equal(migrateIn(file, 'start', { statfs: () => ({ bavail: asked++ === 0 ? 1e9 : 1, bsize: 4096 }) }).code, 0);
    // A copy of every page, free ones too, as the nightly backup takes it
    const copy = join(tempFolder(t), 'copy.db');
    withDb(file, (db) => run(db, 'PRAGMA wal_checkpoint(TRUNCATE)'));
    copyFileSync(file, copy);
    assert.deepEqual(markersIn(copy), [OVERFLOW]);
    const result = migrateIn(copy, 'restore');
    assert.equal(result.code, 0, JSON.stringify(result.lines.at(-1)));
    assert.deepEqual(result.lines.map((l) => l.event), ['migrate-start', 'up-to-date', 'signins-ended', 'notify-dropped', 'wiped', 'restore-ready']);
    assert.deepEqual(markersIn(copy), []);
    assert.ok(!owed(copy));
});

test('the check accepts only declared drops: a table dropped without its declaration is refused', (t) => {
    const file = join(tempFolder(t), 'inventory.db');
    const make: Migration = { id: nextId('make'), postgres: SQLITE, sqlite: (db) => (runScript(db, 'CREATE TABLE "Extra" ("Id" INTEGER NOT NULL);'), new Map()) };
    const drop = (declared: boolean, counted = declared): Migration => ({
        id: nextId('drop', 2), ...(declared ? { drops: ['Extra'] } : {}),
        postgres: SQLITE, sqlite: (db) => (run(db, 'DROP TABLE "Extra"'), new Map(counted ? [['Extra', -1]] : [])),
    });
    assert.equal(migrateIn(file, 'start', { migrations: [...later().slice(0, -1), make] }).code, 0);
    withDb(file, (db) => run(db, 'INSERT INTO "Extra" VALUES (1)'));
    const refused = migrateIn(file, 'start', { migrations: [...later().slice(0, -1), make, drop(false)] });
    assert.equal(refused.code, 1);
    assert.match(String(refused.lines.at(-1)?.reason), /the table Extra is gone/);
    // Declared, but its rows not counted as removals
    const uncounted = migrateIn(file, 'start', { migrations: [...later().slice(0, -1), make, drop(true, false)] });
    assert.equal(uncounted.code, 1);
    assert.match(String(uncounted.lines.at(-1)?.reason), /the table Extra went with 1 rows, 0 declared/);
    const done = migrateIn(file, 'start', { migrations: [...later().slice(0, -1), make, drop(true)] });
    assert.equal(done.code, 0, JSON.stringify(done.lines.at(-1)));
    // Not asked to wipe: no wipe
    assert.ok(!done.lines.some((l) => l.event === 'wiped'));
});

test('migrate --wipe is a flag of a start only', (t) => {
    const file = join(tempFolder(t), 'inventory.db');
    for (const args of [['--wipe', '--check'], ['--wipe', '--for-restore'], ['--wipe', '--wipe']]) {
        assert.equal(migrateProcess([...args, '--db', file]).status, 2, args.join(' '));
    }
});

test('too little room in SQLite\'s temporary folder, where the VACUUM builds its copy: the wipe is skipped and names it', (t) => {
    const { file, keeper } = threadsDb(t);
    keeper.close();
    const tmp = tempFolder(t);
    const was = process.env.SQLITE_TMPDIR;
    t.after(() => {
        if (was === undefined) delete process.env.SQLITE_TMPDIR;
        else process.env.SQLITE_TMPDIR = was;
    });
    process.env.SQLITE_TMPDIR = join(tmp, 'missing');
    assert.notEqual(sqliteTempFolder(), join(tmp, 'missing'), 'a folder that does not exist is passed over, as SQLite does');
    process.env.SQLITE_TMPDIR = tmp;
    assert.equal(sqliteTempFolder(), tmp);
    const result = migrateIn(file, 'start', { statfs: (path) => ({ bavail: path === tmp ? 1 : 1e9, bsize: 4096 }) });
    assert.equal(result.code, 0, JSON.stringify(result.lines.at(-1)));
    const reason = String(result.lines.find((l) => l.event === 'wipe-skipped')?.reason);
    assert.ok(reason.startsWith(`${tmp} (SQLite's temporary folder) has 0 MB free, the rebuild needs `), reason);
    assert.deepEqual(markersIn(file), [OVERFLOW]);
    assert.ok(owed(file));
});

test('a rebuild stopped during its VACUUM (a start stops migrate after 10 minutes): later starts still warn', async (t) => {
    const file = join(tempFolder(t), 'inventory.db');
    currentDb(file);
    // Another program holds the write lock, so the VACUUM of migrate --wipe waits; the run is killed while it waits
    const writer = openDb(file);
    t.after(() => {
        if (writer.isOpen) writer.close();
    });
    run(writer, 'BEGIN IMMEDIATE');
    const child = spawn(process.execPath, [MAIN, 'migrate', '--wipe', '--db', file], { stdio: 'ignore' });
    const exited = once(child, 'exit');
    t.after(() => child.kill('SIGKILL'));
    const reminder = (): string => {
        try {
            return readFileSync(pendingFile(file), 'utf8');
        } catch {
            return '';
        }
    };
    const deadline = Date.now() + 20_000;
    while (!/^the rebuild was stopped before it ended\n$/.test(reminder())) {
        assert.ok(child.exitCode === null && Date.now() < deadline, 'the reminder is written before the VACUUM');
        await sleep(20);
    }
    child.kill('SIGKILL');
    await exited;
    run(writer, 'ROLLBACK');
    writer.close();
    const next = migrateProcess(['--db', file]);
    assert.equal(next.status, 0, next.stderr);
    assert.deepEqual(events(next), ['migrate-start', 'wipe-skipped', 'up-to-date']);
    assert.equal(next.lines[1]?.reason, 'an earlier rebuild did not end: the rebuild was stopped before it ended');
});

test('migrate --wipe that exits 4 at the first start after a data rollback still puts in the carried sign-ins', (t) => {
    const dir = tempFolder(t);
    const file = join(dir, 'inventory.db');
    signInDb(file, { users: [{ Id: 1, Username: 'alex', SecurityStamp: 'S1' }] });
    writeFileSync(join(dir, CARRY_FILE), carryText([session('carried', 1, 'S1')]), { mode: 0o600 });
    const result = migrateIn(file, 'start', { wipe: true, statfs: () => ({ bavail: 1, bsize: 4096 }), migrations: later().slice(0, -1) });
    assert.equal(result.code, EXIT.wipeSkipped, JSON.stringify(result.lines.at(-1)));
    assert.equal(result.lines.find((l) => l.event === 'sessions-carried')?.count, 1);
    assert.ok(!existsSync(join(dir, CARRY_FILE)));
});
