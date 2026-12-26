// The sign-ins carried over a data rollback by the updater (#65 step 5b, update/sessions-carry.ts): rollback and the
// put-back after a failed apply read the sign-ins of the data they replace from a scratch copy, end those that no longer
// counted there, and leave them in <data>/.sessions-carry.json, which the migrator puts in at the start (here the fake
// systemctl's start runs the migrator in-process, as the app's start would).
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, chownSync, copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { migrate } from '../src/db/migrator.ts';
import { HEAD_NOTE, HEAD_NOTE_TEMP } from '../src/db/audit-head-file.ts';
import {
    CARRY_APPLYING, CARRY_FILE, CARRY_TEMP, carryText, parseCarry, type CarrySession,
} from '../src/db/sessions-carry-file.ts';
import { listBackups, notData, takeBackup, type BackupSet } from '../src/update/backup.ts';
import { run } from '../src/update/cli.ts';
import { Log } from '../src/update/log.ts';
import type { Layout } from '../src/update/paths.ts';
import { carryProbe, restoreCarrying } from '../src/update/sessions-carry.ts';
import { clearState, stateText } from '../src/update/state.ts';
import { onDb, session, sid, signInDb, signInsOf, type Account } from './carry-helpers.ts';
import { newKey, trust, workFolder } from './update-helpers.ts';
import { fakeService, healthAnswer, healthServer, makeRoot, NEW, OLD, writeSignedPackage, type FakeService } from './update-root.ts';

const dir = workFolder();
const key = newKey('test-carry');
let active: { l: Layout; fake: FakeService } | undefined;
const { port, server } = await healthServer(() => (active ? healthAnswer(active.l, active.fake) : 'Unhealthy'));
after(() => server.close());
const good = writeSignedPackage(join(dir, 'stick'), NEW, key);

const USERS: Account[] = [
    { Id: 1, Username: 'alex', SecurityStamp: 'S1' }, { Id: 2, Username: 'sam', SecurityStamp: 'S2' },
    { Id: 3, Username: 'kim', SecurityStamp: 'S3' }, { Id: 4, Username: 'pat', SecurityStamp: 'S4' },
    { Id: 5, Username: 'max', SecurityStamp: 'S5' }, { Id: 6, Username: 'ria', SecurityStamp: null },
];
/** The data when the update began: a live sign-in of each account, and one ended before. */
const AT_UPDATE = {
    users: USERS,
    sessions: [
        session('live', 1, 'S1'), session('signed-out-later', 2, 'S2'), session('new-stamp-later', 3, 'S3'),
        session('inactive-later', 4, 'S4'), session('deleted-later', 5, 'S5'), session('recreated-later', 6, ''),
        session('ended-before', 1, 'S1', 5_000),
    ],
    facts: { 'other.fact': 'at the update' },
};
/** What the new release did while it served: a sign-out, a new stamp, an account made inactive, deleted, made again. */
const SERVED = [
    `UPDATE Sessions SET EndedAt = 7000 WHERE Id = '${sid('signed-out-later')}'`,
    "UPDATE Users SET SecurityStamp = 'S3b' WHERE Id = 3",
    'UPDATE Users SET IsActive = 0 WHERE Id = 4',
    'DELETE FROM Users WHERE Id = 5',
    "UPDATE Users SET CreatedAt = '2026-06-01 00:00:00' WHERE Id = 6",
    "INSERT INTO Users (Id, Username, PasswordHash, Role, IsActive, CreatedAt, SecurityStamp) VALUES (7, 'lee', 'x', 2, 1, '2026-01-02 03:04:05', 'S7')",
    `INSERT INTO Sessions SELECT '${sid('made-after')}', 1, UserCreatedAt, Stamp, 0, 8000, 9000000000000, 8000, NULL FROM Sessions WHERE Id = '${sid('live')}'`,
    `INSERT INTO Sessions VALUES ('${sid('of-lee')}', 7, '2026-01-02 03:04:05', 'S7', 1, 8000, 9000000000000, 8000, NULL)`,
    "UPDATE NodeState SET Value = 'while it served' WHERE Key = 'other.fact'",
];
const LABELS = ['live', 'signed-out-later', 'new-stamp-later', 'inactive-later', 'deleted-later', 'recreated-later', 'ended-before', 'made-after', 'of-lee'];
const label = (id: string): string => LABELS.find((l) => sid(l) === id) ?? id;

/** Changes the database as a running app leaves it: the changes still in its -wal file. */
function serve(file: string, statements: readonly string[]): void {
    const db = new DatabaseSync(file, { enableForeignKeyConstraints: false });
    for (const sql of ['PRAGMA journal_mode = WAL', 'PRAGMA wal_autocheckpoint = 0', 'PRAGMA wal_checkpoint(TRUNCATE)']) db.prepare(sql).all();
    for (const sql of statements) db.prepare(sql).run();
    const files = [readFileSync(file), readFileSync(`${file}-wal`)] as const;
    db.close();
    writeFileSync(file, files[0]);
    writeFileSync(`${file}-wal`, files[1]);
    rmSync(`${file}-shm`, { force: true });
}

interface Setup {
    l: Layout;
    fake: FakeService;
    out: string[];
    err: string[];
    run(...argv: string[]): Promise<number>;
    /** The carry file as the start found it (its text and stat), and the migrator's lines at that start. */
    seen: { text: string; mode: number; uid: number } | null;
    migrated: Record<string, unknown>[];
}

/** A server on OLD whose data has the sign-ins of AT_UPDATE; NEW changes them as SERVED; OLD's start migrates. */
function setup(rows: typeof AT_UPDATE | null = AT_UPDATE): Setup {
    const { l } = makeRoot(dir);
    const db = join(l.data, 'inventory.db');
    if (rows) {
        rmSync(`${db}-wal`);
        signInDb(db, rows);
    }
    const fake = fakeService(l, port);
    active = { l, fake };
    const t: Setup = {
        l, fake, out: [], err: [], seen: null, migrated: [],
        run: (...argv) => run(argv, {
            keys: trust([key, 'test']), root: l.root, systemctl: fake.sc,
            io: { out: (line) => t.out.push(line), err: (line) => t.err.push(line) }, selftest: async () => true,
        }),
    };
    fake.onStart = (version) => {
        if (version === NEW) return serve(db, SERVED);
        const carry = join(l.data, CARRY_FILE);
        if (existsSync(carry)) t.seen = { text: readFileSync(carry, 'utf8'), mode: statSync(carry).mode & 0o777, uid: statSync(carry).uid };
        if (rows) migrate(db, { mode: 'start', log: (level, event, fields = {}) => t.migrated.push({ level, event, ...fields }) });
    };
    return t;
}

/** Records every database file the carry opens, and the mode of the folder it lies in. */
function probe(): string[] {
    const opened: string[] = [];
    carryProbe.opened = (file) => {
        opened.push(file);
        assert.equal(statSync(dirname(file)).mode & 0o777, 0o700, 'the scratch folder is root-only');
    };
    after(() => delete carryProbe.opened);
    return opened;
}

/** Each row's label and EndedAt, ended "now" as 'now' when it lies between from and to. */
const ends = (rows: readonly CarrySession[], from: number, to: number): Record<string, number | null | 'now'> =>
    Object.fromEntries(rows.map((r) => [label(r.Id), r.EndedAt !== null && r.EndedAt >= from && r.EndedAt <= to ? 'now' : r.EndedAt]));

/** What every rollback of these tests must carry, and what the restored data has after the start. */
function assertCarried(t: Setup, from: number, opened: string[]): void {
    const { l } = t;
    assert.ok(t.seen, `no carry file at the start: ${t.out.join('\n')}\n${t.err.join('\n')}`);
    assert.equal(t.seen.mode, 0o600);
    assert.equal(t.seen.uid, statSync(l.data).uid, 'owned by the owner of the data folder');
    const carried = parseCarry(t.seen.text);
    assert.deepEqual(ends(carried, from, Date.now()), {
        live: null, 'signed-out-later': 7_000, 'new-stamp-later': 'now', 'inactive-later': 'now', 'deleted-later': 'now',
        'recreated-later': 'now', 'ended-before': 5_000, 'made-after': null, 'of-lee': null,
    });
    // The start put them in: lee's sign-in skipped (no such account in the restored data), the file gone.
    const done = t.migrated.find((m) => m.event === 'sessions-carried');
    assert.deepEqual([done?.count, done?.skipped], [8, 1]);
    const restored = signInsOf(join(l.data, 'inventory.db'));
    const { 'of-lee': skipped, ...rest } = ends(carried, from, Date.now());
    assert.equal(skipped, null);
    assert.deepEqual(ends(restored.sessions, from, Date.now()), rest);
    assert.deepEqual(restored.facts, { 'other.fact': 'at the update' });
    assert.equal(existsSync(join(l.data, CARRY_FILE)), false);
    // Read from scratch copies in the one scratch folder only, removed again; nothing kept for a cut restore.
    assert.deepEqual(opened, [join(l.carryScratch, 'inventory.db')]);
    assert.equal(l.carryScratch, join(l.backups, '.carry'));
    assert.equal(existsSync(l.carryScratch), false);
    for (const set of readdirSync(l.backups)) assert.ok(!readdirSync(join(l.backups, set)).includes('.carry'), set);
    assert.equal(existsSync(l.carryFile), false);
}

test('rollback --yes: the sign-ins of the current data go along, read from the fresh set, its -wal included', async () => {
    const t = setup();
    assert.equal(await t.run('apply', good.path), 0, t.err.join('\n'));
    assert.ok(existsSync(join(t.l.data, 'inventory.db-wal')), 'the new release left its changes in the -wal file');
    const opened = probe();
    const from = Date.now();
    assert.equal(await t.run('rollback', '--yes'), 0, t.err.join('\n'));
    assertCarried(t, from, opened);
    assert.match(t.out.join('\n'), /carried the sign-ins of the replaced data into the restored data \(the backup set .* of that data: 9 row\(s\), 4 of them ended now/);
});

test('the put-back after a failed update carries the sign-ins of the live data, read from a copy of its files', async () => {
    const t = setup();
    t.fake.unhealthy.add(NEW);
    const opened = probe();
    const from = Date.now();
    assert.equal(await t.run('apply', good.path), 1);
    assert.match(t.out.join('\n'), /carried the sign-ins of the replaced data into the restored data \(the database in .*: 9 row\(s\)/);
    assertCarried(t, from, opened);
});

test('a set without a database gets no carry file; an old carry file in the data folder goes', async () => {
    const { l } = setup();
    for (const name of ['inventory.db', 'inventory.db-wal']) rmSync(join(l.data, name), { force: true });
    const set = await takeBackup(l, OLD, NEW);
    signInDb(join(l.data, 'inventory.db'), AT_UPDATE);
    writeFileSync(join(l.data, CARRY_FILE), carryText([]));
    writeFileSync(join(l.data, CARRY_TEMP), 'half');
    const out: string[] = [], err: string[] = [];
    await restoreCarrying(l, set, 'live', new Log({ out: (line) => out.push(line), err: (line) => err.push(line) }));
    assert.match(out.join('\n'), /the restored set has no inventory\.db: no sign-ins carried/);
    for (const name of [CARRY_FILE, CARRY_TEMP]) assert.equal(existsSync(join(l.data, name)), false, name);
    assert.deepEqual(err, []);
});

test('data without a table of the sign-ins counts as data that cannot be read: every live sign-in of the restored data ends', async () => {
    const { l, set, log, err } = await restoredRoot();
    onDb(join(l.data, 'inventory.db'), (db) => db.exec('DROP TABLE Sessions'));
    const from = Date.now();
    await restoreCarrying(l, set, 'live', log);
    assert.match(err.join('\n'), /could not be read \(they could not be read: no such table: Sessions\)/);
    const own = Object.values(ends(parseCarry(readFileSync(join(l.data, CARRY_FILE), 'utf8')), from, Date.now()));
    assert.deepEqual([own.filter((s) => s === 'now').length, own.filter((s) => s === null).length], [6, 0]);
});

test('newer data that cannot be read: the restored data\'s own sign-ins are carried with every live one ended (fails closed)', async () => {
    const t = setup();
    assert.equal(await t.run('apply', good.path), 0);
    writeFileSync(join(t.l.data, 'inventory.db'), 'not a database');
    rmSync(join(t.l.data, 'inventory.db-wal'));
    const from = Date.now();
    assert.equal(await t.run('rollback', '--yes'), 0, t.err.join('\n'));
    assert.match(t.err.join('\n'), /the sign-ins of the replaced data could not be read \(they could not be read: .*\); so that no sign-in ended since .* every live sign-in of the restored data ends at the next start \(6 of 7 row\(s\)\): everybody signs in again/);
    assert.ok(t.seen, 'a carry file was written');
    assert.deepEqual(ends(parseCarry(t.seen.text), from, Date.now()), {
        live: 'now', 'signed-out-later': 'now', 'new-stamp-later': 'now', 'inactive-later': 'now', 'deleted-later': 'now',
        'recreated-later': 'now', 'ended-before': 5_000,
    });
    assert.equal(signInsOf(join(t.l.data, 'inventory.db')).sessions.filter((s) => s.EndedAt === null).length, 0);
    assert.equal(existsSync(t.l.carryScratch), false);
});

test('only the columns of Users that the check of an account needs are read: one dropped elsewhere breaks nothing', async () => {
    const { l, set, log, out } = await restoredRoot();
    onDb(join(l.data, 'inventory.db'), (db) => {
        for (const column of ['FirstName', 'LastName']) db.prepare(`ALTER TABLE Users DROP COLUMN ${column}`).run();
    });
    await restoreCarrying(l, set, 'live', log);
    assert.match(out.join('\n'), /carried the sign-ins of the replaced data .*: 9 row\(s\), 4 of them ended now/);
});

/** A root with the data of AT_UPDATE, its backup set, then the data as SERVED left it; and a log. */
async function restoredRoot(): Promise<{ l: Layout; set: BackupSet; log: Log; out: string[]; err: string[] }> {
    const { l } = setup();
    const set = await takeBackup(l, OLD, NEW);
    serve(join(l.data, 'inventory.db'), SERVED);
    const out: string[] = [];
    const err: string[] = [];
    return { l, set, log: new Log({ out: (line) => out.push(line), err: (line) => err.push(line) }), out, err };
}

const ONE: CarrySession[] = [session('kept-for-the-cut', 1, 'S1')];

test('a restore cut short and finished by resume carries what it kept before, not the half-restored data', async () => {
    const { l, set, log } = await restoredRoot();
    writeFileSync(l.carryFile, carryText(ONE), { mode: 0o600 });
    const opened = probe();
    await restoreCarrying(l, set, 'live', log);
    assert.equal(readFileSync(join(l.data, CARRY_FILE), 'utf8'), carryText(ONE));
    assert.equal(existsSync(l.carryFile), false);
    assert.deepEqual(opened, [], 'no database is opened: neither is asked for its sign-ins');
});

test('a carry file no start has used yet is what that data\'s sign-ins are; a broken one ends every live one', async () => {
    const { l, set, log } = await restoredRoot();
    writeFileSync(join(l.data, CARRY_FILE), carryText(ONE));
    await restoreCarrying(l, set, 'live', log);
    assert.equal(readFileSync(join(l.data, CARRY_FILE), 'utf8'), carryText(ONE));

    const second = await restoredRoot();
    writeFileSync(join(second.l.data, CARRY_FILE), 'broken');
    const from = Date.now();
    await restoreCarrying(second.l, second.set, 'live', second.log);
    const carried = parseCarry(readFileSync(join(second.l.data, CARRY_FILE), 'utf8'));
    const states = Object.values(ends(carried, from, Date.now()));
    assert.deepEqual([states.filter((s) => s === 'now').length, states.filter((s) => s === null).length], [7, 0]);
    assert.match(second.out.join('\n'), /all live ones: its waiting carry file was not valid/);

    // A start cut short while it applied one: the live data may still hold rows the carry had ended
    const third = await restoredRoot();
    writeFileSync(join(third.l.data, CARRY_APPLYING), carryText(ONE));
    const since = Date.now();
    await restoreCarrying(third.l, third.set, 'live', third.log);
    const cut = parseCarry(readFileSync(join(third.l.data, CARRY_FILE), 'utf8'));
    assert.ok(cut.length > 0);
    assert.ok(cut.every((s) => s.EndedAt !== null), 'every live one is ended');
    assert.ok(cut.some((s) => s.EndedAt! >= since), 'ended now, not only before');
    assert.equal(existsSync(join(third.l.data, CARRY_APPLYING)), false);
    assert.match(third.out.join('\n'), /a start was cut short applying one/);
});

test('the carry file and its other names are never part of a backup set', () => {
    assert.equal(notData(CARRY_FILE), true);
    assert.equal(notData(CARRY_TEMP), true);
    assert.equal(notData(CARRY_APPLYING), true);
    assert.equal(notData(`keys/${CARRY_FILE}`), false);
    // Nor the note of the last entry of the audit history (db/audit-head-file.ts)
    for (const name of [HEAD_NOTE, HEAD_NOTE_TEMP]) assert.equal(notData(name), true);
});

test('as root the carry file belongs to the owner of the data folder', { skip: process.getuid?.() !== 0 && 'needs root' }, async () => {
    const { l, set, log } = await restoredRoot();
    chownSync(l.data, 65534, 65534);
    await restoreCarrying(l, set, 'live', log);
    const s = statSync(join(l.data, CARRY_FILE));
    assert.deepEqual([s.uid, s.gid, s.mode & 0o777], [65534, 65534, 0o600]);
});

/** A leftover of a read a power cut ended: a copy of a database in the scratch folder. */
function leaveScratch(l: Layout): void {
    mkdirSync(l.carryScratch, { mode: 0o700 });
    writeFileSync(join(l.carryScratch, 'inventory.db'), 'a copy a power cut left behind');
}

test('one fixed scratch folder: restoreCarrying removes a leftover first, resume removes it whatever the step', async () => {
    const { l, set, log } = await restoredRoot();
    leaveScratch(l);
    const opened = probe();
    await restoreCarrying(l, set, 'live', log);
    assert.deepEqual(opened, [join(l.carryScratch, 'inventory.db')]);
    assert.equal(existsSync(l.carryScratch), false);

    const t = setup();
    assert.equal(await t.run('apply', good.path), 0, t.err.join('\n'));
    leaveScratch(t.l);
    writeFileSync(t.l.stateFile, stateText({ format: 1, command: 'rollback', step: 'stop', from: NEW, to: OLD, set: null }));
    assert.equal(await t.run('resume'), 0, t.err.join('\n'));
    assert.equal(existsSync(t.l.carryScratch), false);
    assert.equal(readdirSync(t.l.backups).some((n) => n.startsWith('.')), false);
});

test('the sign-ins are kept in the state folder before the restore begins, and resume carries those', async () => {
    const t = setup();
    assert.equal(await t.run('apply', good.path), 0, t.err.join('\n'));
    const set = (await listBackups(t.l)).find((e) => e.set?.info.to === NEW)!.set!;
    // A rollback that took its fresh set and then stopped in the middle of the restore.
    const fresh = await takeBackup(t.l, NEW, OLD);
    writeFileSync(t.l.stateFile, stateText({ format: 1, command: 'rollback', step: 'restore', from: NEW, to: OLD, set: fresh.name }));
    const db = join(set.dir, 'inventory.db');
    const bytes = readFileSync(db);
    appendFileSync(db, 'damaged');
    const out: string[] = [];
    const log = new Log({ out: (line) => out.push(line), err: (line) => out.push(line) });
    await assert.rejects(restoreCarrying(t.l, set, fresh, log), /is damaged/);
    // Kept before restoreData: the sign-ins of the newer data, with the sign-out the target does not have.
    assert.ok(existsSync(t.l.carryFile), 'the sign-ins were kept before the restore began');
    const kept = parseCarry(readFileSync(t.l.carryFile, 'utf8'));
    assert.equal(kept.find((s) => s.Id === sid('signed-out-later'))?.EndedAt, 7_000);
    assert.ok(kept.some((s) => s.Id === sid('of-lee')));
    // The restore had already put the target's database in when the cut came.
    writeFileSync(db, bytes);
    copyFileSync(db, join(t.l.data, 'inventory.db'));
    rmSync(join(t.l.data, 'inventory.db-wal'), { force: true });
    assert.equal(await t.run('resume'), 0, t.err.join('\n'));
    const carried = parseCarry(readFileSync(join(t.l.data, CARRY_FILE), 'utf8'));
    assert.deepEqual(carried, kept);
    assert.equal(existsSync(t.l.carryFile), false);
});

test('sign-ins kept by an earlier run whose record was removed are not carried: a new run reads its own fresh set', async () => {
    const t = setup();
    assert.equal(await t.run('apply', good.path), 0, t.err.join('\n'));
    writeFileSync(t.l.carryFile, carryText(ONE), { mode: 0o600 });
    const opened = probe();
    const from = Date.now();
    assert.equal(await t.run('rollback', '--yes'), 0, t.err.join('\n'));
    assert.ok(t.seen && !t.seen.text.includes(sid('kept-for-the-cut')), 'the stale file was not carried');
    assertCarried(t, from, opened);
});

test('the end of a run removes the sign-ins it kept', async () => {
    const { l } = makeRoot(dir);
    writeFileSync(l.carryFile, carryText(ONE), { mode: 0o600 });
    await clearState(l);
    assert.equal(existsSync(l.carryFile), false);
});
