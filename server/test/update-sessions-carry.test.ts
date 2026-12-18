// The sign-ins carried over a data rollback by the updater (#65 step 5b, update/sessions-carry.ts): rollback and the
// put-back after a failed apply read the sign-ins of the data they replace from a scratch copy, end those that no longer
// counted there, and leave them in <data>/.sessions-carry.json, which the migrator puts in at the start (here the fake
// systemctl's start runs the migrator in-process, as the app's start would).
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { chownSync, existsSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { migrate } from '../src/db/migrator.ts';
import { CARRY_FILE, CARRY_TEMP, carryText, parseCarry, type Carry, type CarrySession } from '../src/db/sessions-carry-file.ts';
import { notData, takeBackup, type BackupSet } from '../src/update/backup.ts';
import { run } from '../src/update/cli.ts';
import { Log } from '../src/update/log.ts';
import type { Layout } from '../src/update/paths.ts';
import { carryProbe, restoreCarrying } from '../src/update/sessions-carry.ts';
import { session, sid, signInDb, signInsOf, type Account } from './carry-helpers.ts';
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
    facts: { 'signin.bridge-until': '1000', 'other.fact': 'at the update' },
};
/** What the new release did while it served: a sign-out, a new stamp, an account made inactive, deleted, made again. */
const SERVED = [
    `UPDATE Sessions SET EndedAt = 7000 WHERE Id = '${sid('signed-out-later')}'`,
    "UPDATE Users SET SecurityStamp = 'S3b' WHERE Id = 3",
    'UPDATE Users SET IsActive = 0 WHERE Id = 4',
    'DELETE FROM Users WHERE Id = 5',
    "UPDATE Users SET CreatedAt = '2026-06-01 00:00:00' WHERE Id = 6",
    "INSERT INTO Users (Id, Username, PasswordHash, Role, IsActive, CreatedAt, SecurityStamp) VALUES (7, 'lee', 'x', 2, 1, '2026-01-02 03:04:05', 'S7')",
    `INSERT INTO Sessions SELECT '${sid('made-after')}', 1, UserCreatedAt, Stamp, 0, 8000, 9000000000000, 8000, NULL, 0 FROM Sessions WHERE Id = '${sid('live')}'`,
    `INSERT INTO Sessions VALUES ('${sid('of-lee')}', 7, '2026-01-02 03:04:05', 'S7', 1, 8000, 9000000000000, 8000, NULL, 0)`,
    "UPDATE NodeState SET Value = '2000' WHERE Key = 'signin.bridge-until'",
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
            keys: trust([key, 'test']), root: l.root, systemctl: fake.sc, healthTimeoutMs: 1500,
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

/** Records every database file the carry opens. */
function probe(): string[] {
    const opened: string[] = [];
    carryProbe.opened = (file) => opened.push(file);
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
    assert.deepEqual(ends(carried.sessions, from, Date.now()), {
        live: null, 'signed-out-later': 7_000, 'new-stamp-later': 'now', 'inactive-later': 'now', 'deleted-later': 'now',
        'recreated-later': 'now', 'ended-before': 5_000, 'made-after': null, 'of-lee': null,
    });
    assert.deepEqual(carried.facts, [{ Key: 'signin.bridge-until', Value: '2000' }]);
    // The start put them in: lee's sign-in skipped (no such account in the restored data), the file gone.
    const done = t.migrated.find((m) => m.event === 'sessions-carried');
    assert.deepEqual([done?.count, done?.skipped], [8, 1]);
    const restored = signInsOf(join(l.data, 'inventory.db'));
    const { 'of-lee': skipped, ...rest } = ends(carried.sessions, from, Date.now());
    assert.equal(skipped, null);
    assert.deepEqual(ends(restored.sessions, from, Date.now()), rest);
    assert.deepEqual(restored.facts, { 'other.fact': 'at the update', 'signin.bridge-until': '2000' });
    assert.equal(existsSync(join(l.data, CARRY_FILE)), false);
    // Read from scratch copies only, all removed again; nothing kept for a cut restore.
    assert.ok(opened.length >= 2, String(opened));
    for (const file of opened) assert.match(file, new RegExp(`^${l.backups}/[^/]+/\\.carry/inventory\\.db$`));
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
    // The copies lie in the folder of the set that is restored (root 0700).
    for (const file of opened) assert.ok(file.includes(`/${OLD}-to-${NEW}-`), file);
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

test('a target without Sessions (before step 5a) gets no carry file; an old carry file in the data folder goes', async () => {
    const t = setup(null);
    // The new release made the data one with sign-ins.
    t.fake.onStart = (version) => {
        if (version !== NEW) return;
        rmSync(join(t.l.data, 'inventory.db-wal'), { force: true });
        signInDb(join(t.l.data, 'inventory.db'), AT_UPDATE);
    };
    assert.equal(await t.run('apply', good.path), 0, t.err.join('\n'));
    writeFileSync(join(t.l.data, CARRY_FILE), carryText({ sessions: [], facts: [] }));
    writeFileSync(join(t.l.data, CARRY_TEMP), 'half');
    assert.equal(await t.run('rollback', '--yes'), 0, t.err.join('\n'));
    assert.match(t.out.join('\n'), /the restored data has no Sessions table \(a release from before step 5a\): no sign-ins carried/);
    assert.equal(existsSync(join(t.l.data, CARRY_FILE)), false);
    assert.equal(existsSync(join(t.l.data, CARRY_TEMP)), false);
    assert.deepEqual(t.err.filter((line) => !line.includes('TEST BUILD')), []);
});

test('newer data that cannot be read: nothing is written, the restored data keeps its own sign-ins, the log says so', async () => {
    const t = setup();
    assert.equal(await t.run('apply', good.path), 0);
    writeFileSync(join(t.l.data, 'inventory.db'), 'not a database');
    rmSync(join(t.l.data, 'inventory.db-wal'));
    assert.equal(await t.run('rollback', '--yes'), 0, t.err.join('\n'));
    assert.match(t.err.join('\n'), /the sign-ins of the replaced data were not carried \(they could not be read: .*\); the restored data keeps its own sign-ins/);
    assert.equal(t.seen, null);
    assert.equal(signInsOf(join(t.l.data, 'inventory.db')).sessions.filter((s) => s.EndedAt === null).length, 6);
    for (const set of readdirSync(t.l.backups)) assert.ok(!readdirSync(join(t.l.backups, set)).includes('.carry'), set);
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

const ONE: Carry = { sessions: [session('kept-for-the-cut', 1, 'S1')], facts: [{ Key: 'signin.bridge-until', Value: '3000' }] };

test('a restore cut short and finished by resume carries what it kept before, not the half-restored data', async () => {
    const { l, set, log } = await restoredRoot();
    writeFileSync(l.carryFile, carryText(ONE), { mode: 0o600 });
    const opened = probe();
    await restoreCarrying(l, set, 'live', log);
    assert.equal(readFileSync(join(l.data, CARRY_FILE), 'utf8'), carryText(ONE));
    assert.equal(existsSync(l.carryFile), false);
    assert.equal(opened.length, 1, 'only the restored database was opened, to see that it has Sessions');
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
    const states = Object.values(ends(carried.sessions, from, Date.now()));
    assert.deepEqual([states.filter((s) => s === 'now').length, states.filter((s) => s === null).length], [7, 0]);
    assert.match(second.out.join('\n'), /all live ones: its waiting carry file was not valid/);
});

test('the carry file and its temporary name are never part of a backup set', () => {
    assert.equal(notData(CARRY_FILE), true);
    assert.equal(notData(CARRY_TEMP), true);
    assert.equal(notData(`keys/${CARRY_FILE}`), false);
});

test('as root the carry file belongs to the owner of the data folder', { skip: process.getuid?.() !== 0 && 'needs root' }, async () => {
    const { l, set, log } = await restoredRoot();
    chownSync(l.data, 65534, 65534);
    await restoreCarrying(l, set, 'live', log);
    const s = statSync(join(l.data, CARRY_FILE));
    assert.deepEqual([s.uid, s.gid, s.mode & 0o777], [65534, 65534, 0o600]);
});
