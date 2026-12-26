// A restore that is stopped (src/restore, #65 step 11): the copying child killed at known points, a lock that is held longer than the
// limit, a full disk, the server killed together with its restore. Each time the data in use is the old or the new one, whole;
// the earlier .bak goes only for a restore that was done; nothing is left over; the writes go on.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmdirSync, rmSync, statfsSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import test from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { asSqlite } from '../src/db/sqlite.ts';
import { problemText } from '../src/modules/settings/database.ts';
import type { Outcome } from '../src/restore/run.ts';
import { settleSafetyCopy } from '../src/restore/settle.ts';
import { fileOf } from './any-db.ts';
import { fileHash, tempFolder } from './db-helpers.ts';
import { until } from './notify-helpers.ts';
import { texts } from './pages-helpers.ts';
import { damageTable, intact, PLENTY, site, value, type Site } from './restore-helpers.ts';
import { patient, sql } from './step7-helpers.ts';
import { open } from './signin-helpers.ts';

const PARENT = fileURLToPath(new URL('restore-parent.ts', import.meta.url));
/** Data of a few hundred pages, so that a copy in steps has a third and two thirds. */
const FILL = "WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 3000) INSERT INTO ActivityLogs (Action, Username, Details, Timestamp) SELECT 'Old', 'alex', printf('%.400c', 'x'), '2026-01-01 00:00:00' FROM n;";
const say = texts.translator('en');

/** The writes of the app go on at once, and no child is left. */
async function goesOn(s: Site): Promise<void> {
    const before = s.quantity();
    // One try: it would fail if the writes were still held back
    await s.consume({ ...s.access, write: (who, body, o) => s.access.write(who, body, { ...o, deadlineMs: 0 }) });
    assert.equal(s.quantity(), before - 1);
}

for (const [point, copied] of [['kept', false], ['adjusted', false], ['third', false], ['two-thirds', false], ['copied', true]] as const)
    test(`the copying is killed at the point "${point}"`, async (t) => {
        const s = site(t);
        const upload = s.backup(FILL);
        await s.consume();
        const old = s.oldBak();
        let reached = 0;
        const problem = await s.restore(upload, {
            env: { RESTORE_STOP: point, ...(point.includes('third') ? { RESTORE_RATE: '20' } : {}) },
            at: (child) => {
                reached++;
                child.kill('SIGKILL');
            },
        });
        assert.equal(reached, 1, 'the point was reached');
        intact(fileOf(s.live));
        assert.deepEqual(s.copies(), ['inventory.db.bak']);
        if (copied) {
            assert.equal(problem, null, 'the copy was complete, so the restore is done');
            assert.equal(s.quantity(), PLENTY);
            assert.equal(s.quantity(s.bak), PLENTY - 1, 'the data before');
        } else {
            assert.equal(problemText(say, problem!), "The restore did not work. Nothing was changed; the server's log names the reason.");
            assert.equal(s.quantity(), PLENTY - 1);
            assert.equal(value(fileOf(s.live), 'SELECT COUNT(*) FROM ActivityLogs'), 1);
            assert.equal(fileHash(s.bak), old, 'the earlier .bak, byte for byte');
        }
        assert.equal(s.walBytes(), 0);
        await goesOn(s);
    });

test('another program holds the lock longer than the limit: stopped, nothing changed', async (t) => {
    const s = site(t);
    const upload = s.backup();
    await s.consume();
    const old = s.oldBak();
    const other = asSqlite(open(s.live));
    try {
        other.exec('BEGIN IMMEDIATE');
        // On a slow computer the child has not come as far as the copy when the shortest limit ends
        let problem: Outcome = null;
        for (const copyMs of [2_500, 15_000, 60_000]) {
            problem = await s.restore(s.again(upload), { limits: { copyMs } });
            if (s.event('restore-kept')) break;
        }
        assert.equal(problemText(say, problem!), 'The restore took too long and was stopped. Nothing was changed.');
        assert.ok(s.event('restore-kept'), 'it waited at the copy itself');
        assert.ok(s.event('restore-child-limit'));
        other.exec('COMMIT');
    } finally {
        other.close();
    }
    assert.equal(s.quantity(), PLENTY - 1);
    assert.equal(fileHash(s.bak), old);
    assert.deepEqual(s.copies(), ['inventory.db.bak']);
    intact(fileOf(s.live));
    await goesOn(s);
});

test('a number given out between the safety copy and the copy is not given again', async (t) => {
    const s = site(t);
    sql(s.live, "INSERT INTO NumberTemplates (Id, Kind, Prefix, NextNumber, Digits) VALUES (1, 0, 'K-', 5, 4)");
    const upload = s.backup();
    const go = join(s.folder, 'go');
    assert.equal(await s.restore(upload, {
        env: { RESTORE_STOP: 'kept', RESTORE_GO: go },
        at: () => {
            sql(s.live, 'UPDATE NumberTemplates SET NextNumber = 21');
            writeFileSync(go, '');
        },
    }), null);
    assert.equal(value(s.bak, 'SELECT NextNumber FROM NumberTemplates'), 5);
    assert.equal(value(fileOf(s.live), 'SELECT NextNumber FROM NumberTemplates'), 21);
});

test('no room, seen before anything is held, and a disk that gets full at the safety copy or the copy', async (t) => {
    const s = site(t);
    await s.consume();
    const old = s.oldBak();
    const small = { bavail: 2 * 256, bsize: 4096 };
    // The first child looks at the real disk; what it needs is there
    const before = await s.restore(s.backup(), { statfs: () => small });
    assert.equal(before!.code, 'room');
    assert.match(problemText(say, before!), /^There is too little room in the data folder .*: 2 MB are free, 1[789] MB are needed\./);
    assert.ok(!s.lines.some((l) => l.msg.startsWith('restore:')), 'the second child was not started');
    for (const [point, more] of [['kept', {}], ['adjusted', {}], ['third', { RESTORE_RATE: '20' }], ['two-thirds', { RESTORE_RATE: '20' }]] as const) {
        const problem = await s.restore(s.backup(FILL), { env: { RESTORE_FULL: point, ...more } });
        assert.equal(problem!.code, 'room', point);
        assert.match(problemText(texts.translator('de'), problem!), /^Im Datenordner \S+ ist zu wenig Platz[.:]/);
        assert.equal(fileHash(s.bak), old);
        assert.deepEqual(s.copies(), ['inventory.db.bak']);
        assert.equal(s.walBytes(), 0, 'the -wal file, which had grown by the copy, is empty');
        assert.equal(s.quantity(), PLENTY - 1);
        intact(fileOf(s.live));
    }
    await goesOn(s);
});

// A small disk: one of its own in memory, else one of up to 128 MB in a container (the CI's /small-disk), which the test fills up
const mount = spawnSync('unshare', ['-rm', 'mount', '-t', 'tmpfs', 'tmpfs', '/mnt'], { encoding: 'utf8' }).status === 0;
const small = mount ? undefined : ['/small-disk', '/dev/shm'].find((disk) => existsSync(disk) && statfsSync(disk).blocks * statfsSync(disk).bsize <= 128 * 1024 * 1024);
// In the CI it must not go missing without a word
test('a disk that is really full, for the safety copy and for the copy', { skip: mount || small || process.env['CI'] ? false : 'no small disk can be made here' }, async (t) => {
    assert.ok(mount || small, 'no small disk can be made here');
    // The data in use has about 400 KB, its .bak too, the backup 1.9 MB: room for half a safety copy, then for one and no more
    for (const [times, kept] of [[2.5, false], [4, true]] as const) {
        const s = site(t);
        await s.consume();
        const old = s.oldBak();
        const upload = join(tempFolder(t), 'upload.db');
        copyFileSync(s.backup(`${FILL} UPDATE InventoryItems SET Name = 'New'`), upload);
        // Only the data in use and the .bak go to the small disk
        const home = mount ? tempFolder(t) : mkdtempSync(join(small!, 'il-full-'));
        t.after(() => rmSync(home, { recursive: true, force: true }));
        const live = join(home, 'inventory.db');
        value(fileOf(s.live), 'PRAGMA wal_checkpoint(TRUNCATE)');
        copyFileSync(fileOf(s.live), live);
        const size = String(Math.ceil((statSync(live).size * times) / 1024));
        copyFileSync(s.bak, `${live}.bak`);
        const run = spawnSync(mount ? 'unshare' : process.execPath, [...(mount ? ['-rm', process.execPath] : []), PARENT, live, upload, size, mount ? 'mount' : 'fill'], { encoding: 'utf8' });
        rmSync(home, { recursive: true, force: true });
        const lines = run.stdout.trim().split('\n').map((l) => JSON.parse(l) as Record<string, unknown>);
        const { code, names, files, bak, wal } = lines.at(-1)!;
        assert.deepEqual({ code, names, files, bak, wal }, { code: 'room', names: 'Screws', files: 'inventory.db.bak', bak: old, wal: 0 }, run.stdout + run.stderr);
        assert.equal(lines.some((l) => l['event'] === 'restore-kept'), kept, `${size}: ${run.stdout}`);
    }
});

/** Starts a server that restores, and kills it when the copying child says or does what is asked; the child's pid. */
async function killedServer(s: Site, upload: string, when: (line: Record<string, unknown>) => boolean, env: Record<string, string> = {}): Promise<number> {
    const server = spawn(process.execPath, [PARENT, fileOf(s.live), upload], { env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'inherit'] });
    let pid = 0;
    const killed = new Promise<void>((resolve) => server.once('close', () => resolve()));
    createInterface({ input: server.stdout }).on('line', (text) => {
        const line = JSON.parse(text) as Record<string, unknown>;
        if (line['event'] === 'child' && line['command'] === 'restore') pid = Number(line['pid']);
        if (pid !== 0 && when(line)) setTimeout(() => server.kill('SIGKILL'), 300);
    });
    await killed;
    return pid;
}
/** Whether it still runs: one that has ended stays in the list (Z) where nothing collects it, as in the container of the CI. */
function alive(pid: number): boolean {
    try {
        return !/^\d+ \(.*\) Z/s.test(readFileSync(`/proc/${pid}/stat`, 'latin1'));
    } catch {
        return false;
    }
}

test('the server is killed while the copy waits for a lock: no child is left, and the next start tidies up', async (t) => {
    const s = site(t);
    const upload = s.backup();
    await s.consume();
    const old = s.oldBak();
    const other = asSqlite(open(s.live));
    let pid = 0;
    try {
        other.exec('BEGIN IMMEDIATE');
        pid = await killedServer(s, upload, (line) => line['event'] === 'restore-kept');
        assert.ok(pid > 0);
        await until(() => !alive(pid));
        assert.ok(!alive(pid), 'the child ended with its server');
        other.exec('COMMIT');
    } finally {
        other.close();
    }
    assert.equal(s.quantity(), PLENTY - 1);
    assert.deepEqual(s.copies(), ['inventory.db.bak', 'inventory.db.bak.new']);
    settleSafetyCopy(fileOf(s.live), s.log);
    assert.deepEqual(s.copies(), ['inventory.db.bak']);
    assert.equal(fileHash(s.bak), old);
    intact(fileOf(s.live));
});

test('the server is killed just before the copy: it is not begun any more', async (t) => {
    const s = site(t);
    const upload = s.backup(), go = join(s.folder, 'go'), seen = join(s.folder, 'seen');
    await s.consume();
    const old = s.oldBak();
    const pid = await killedServer(s, upload, (line) => line['event'] === 'at', { RESTORE_STOP: 'adjusted', RESTORE_GO: go, RESTORE_SEEN: seen });
    assert.ok(alive(pid), 'it is busy and has not seen that yet');
    writeFileSync(go, '');
    await until(() => !alive(pid));
    assert.ok(!alive(pid));
    assert.equal(readFileSync(seen, 'utf8'), 'kept\nhistory\nadjusted\n', 'the copy was not begun');
    assert.equal(s.quantity(), PLENTY - 1);
    settleSafetyCopy(fileOf(s.live), s.log);
    assert.deepEqual(s.copies(), ['inventory.db.bak']);
    assert.equal(fileHash(s.bak), old);
});

test('the server is gone in the middle of the copy of a large file: the copy is not committed later', async (t) => {
    const s = site(t);
    // 80 MB: the copy takes much longer than the end of stdin needs to be seen
    const upload = s.backup("WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 4000) INSERT INTO ActivityLogs (Action, Username, Details, Timestamp) SELECT 'Old', 'alex', printf('%.20000c', 'x'), '2026-01-01 00:00:00' FROM n");
    await s.consume();
    const old = s.oldBak();
    let signal: unknown = null;
    const problem = await s.restore(upload, {
        env: { RESTORE_LEFT: 'adjusted' },
        started: (command, child) => void (command === 'restore' && child.once('exit', (_code, by) => (signal = by))),
    });
    assert.deepEqual(problem, { code: 'failed' });
    assert.equal(signal, 'SIGKILL');
    assert.ok(s.event('restore-kept'));
    assert.equal(s.quantity(), PLENTY - 1);
    assert.equal(value(fileOf(s.live), 'SELECT COUNT(*) FROM ActivityLogs'), 1);
    assert.equal(fileHash(s.bak), old);
    assert.equal(s.walBytes(), 0);
    intact(fileOf(s.live));
});

test('a safety copy left over from before is put in its place first, so the next restore does not write over it', async (t) => {
    const s = site(t);
    const upload = s.backup();
    s.oldBak();
    const left = `${fileOf(s.live)}.bak.new`;
    copyFileSync(s.backup("UPDATE Users SET SecurityStamp = 'before' || Id"), left);
    const good = fileHash(left);
    assert.deepEqual(await s.restore(s.again(upload), { env: { RESTORE_STOP: 'kept' }, at: (child) => void child.kill('SIGKILL') }), { code: 'failed' });
    assert.deepEqual(s.copies(), ['inventory.db.bak']);
    assert.equal(fileHash(s.bak), good, 'the good data, byte for byte');

    // Whether it is still needed cannot be found out: it stays, and nothing is copied
    copyFileSync(s.bak, left);
    sql(s.live, 'ALTER TABLE Users RENAME TO Accounts');
    s.lines.length = 0;
    const started: string[] = [];
    assert.deepEqual(await s.restore(upload, { started: (command) => started.push(command) }), { code: 'failed' });
    assert.deepEqual(started, ['migrate']);
    assert.equal(s.event('restore-open')!.level, 'warn');
    assert.deepEqual(s.copies(), ['inventory.db.bak', 'inventory.db.bak.new']);
    assert.deepEqual([fileHash(left), fileHash(s.bak)], [good, good]);
});

test('the server stands still while the copy is about to begin: a waiting booking still waits, and is not lost', async (t) => {
    const s = site(t);
    const upload = s.backup("UPDATE InventoryItems SET Name = 'New'"), go = join(s.folder, 'go');
    let booked = false, early: boolean | null = null, booking: Promise<void> | null = null;
    // On its clock a minute and a half, so a hold with a time limit of a minute would be over
    const real = performance.now.bind(performance);
    let skipped = 0;
    t.mock.method(performance, 'now', () => real() + skipped);
    assert.equal(await s.restore(upload, {
        env: { RESTORE_STOP: 'kept', RESTORE_GO: go },
        at: async () => {
            booking = s.consume(patient(s.access)).then(() => void (booked = true));
            await sleep(100);
            Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1_500);
            skipped = 90_000;
            await sleep(100);
            early = booked;
            writeFileSync(go, '');
        },
    }), null);
    await booking;
    assert.equal(early, false);
    assert.equal(s.quantity(s.bak), PLENTY);
    assert.equal(s.quantity(), PLENTY - 1, 'the booking is in the new data');
});

test('data in use with a damaged page of the accounts: a copy that was killed leaves the earlier .bak, with and without its server', async (t) => {
    const s = site(t);
    const upload = s.backup();
    const old = s.oldBak();
    damageTable(fileOf(s.live), 'Users');
    const problem = await s.restore(s.again(upload), { env: { RESTORE_STOP: 'kept' }, at: (child) => void child.kill('SIGKILL') });
    assert.match(problemText(say, problem!), /Nothing was changed/);
    assert.equal(fileHash(s.bak), old);
    assert.deepEqual(s.copies(), ['inventory.db.bak']);

    const other = asSqlite(open(s.live));
    try {
        other.exec('BEGIN IMMEDIATE');
        const pid = await killedServer(s, s.again(upload), (line) => line['event'] === 'restore-kept');
        await until(() => !alive(pid));
        assert.ok(!alive(pid));
    } finally {
        other.close();
    }
    assert.ok(existsSync(`${fileOf(s.live)}.bak.new`));
    settleSafetyCopy(fileOf(s.live), s.log);
    assert.equal(fileHash(s.bak), old);
    assert.deepEqual(s.copies(), ['inventory.db.bak']);
    // Without a kill it ends well
    assert.equal(await s.restore(upload), null);
    intact(fileOf(s.live));
});

test('data in use that nobody can read afterwards: the answer is open, and the safety copy stays until a start can tell', async (t) => {
    const s = site(t);
    const problem = await s.restore(s.backup(), {
        env: { RESTORE_STOP: 'adjusted' }, limits: { lookMs: 300 },
        at: (child) => {
            child.kill('SIGKILL');
            renameSync(fileOf(s.live), `${fileOf(s.live)}.away`);
            mkdirSync(fileOf(s.live));
        },
    });
    assert.deepEqual(problem, { code: 'open' });
    assert.equal(problemText(say, problem), "Restore failed: the server's log names the reason");
    assert.deepEqual(s.copies(), ['inventory.db.bak.new']);
    assert.equal(s.event('restore-open')!.level, 'warn');
    rmdirSync(fileOf(s.live));
    renameSync(`${fileOf(s.live)}.away`, fileOf(s.live));
    settleSafetyCopy(fileOf(s.live), s.log);
    assert.deepEqual(s.copies(), []);
    assert.equal(s.quantity(), PLENTY);
});
