// `update.mjs run` (web-run.ts, docs/offline-updates.md, section 4.3): a good request does what `apply` does with the
// same files; every other one is refused by its name without a trace in status.json and the logs; what counts is found
// with the lock held; one package stops the app once; and there is a pause between two runs.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import {
    appendFileSync, copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, readlinkSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { listBackups } from '../src/update/backup.ts';
import { rememberFailed } from '../src/update/failed.ts';
import type { Systemctl } from '../src/update/service.ts';
import { stateText } from '../src/update/state.ts';
import { pausedUntil, pauseMs, readWebState, recordRun, unblock } from '../src/update/web-state.ts';
import { newKey, workFolder } from './update-helpers.ts';
import { DB, healthAnswer, healthServer, installRelease, makeRoot, migrated, NEW, NEWER, OLD, writeSignedPackage, type Built } from './update-root.ts';
import { answer, ask, atRead, failing, fullDisk, snapshot, webServer, webState, type Web } from './update-web.ts';

const dir = workFolder();
const key = newKey('test-web');
let active: Web | undefined;
const { port, server } = await healthServer(() => (active ? healthAnswer(active.l, active.fake) : 'Unhealthy'));
after(() => server.close());
const good = writeSignedPackage(join(dir, 'stick'), NEW, key);
const newer = writeSignedPackage(join(dir, 'stick'), NEWER, key);
const setup = (): Web => (active = webServer(dir, key, port));

const status = (w: Web) => JSON.parse(readFileSync(w.l.statusFile, 'utf8')) as Record<string, unknown>;
const logs = (w: Web) => readdirSync(w.l.state).filter((n) => n.endsWith('.log'));
const sets = (w: Web) => readdirSync(w.l.backups);
const end = (w: Web) => [answer(w.l).state, answer(w.l).result, answer(w.l).code];
const minutes = (from: number, until: string) => Math.round((Date.parse(until) - from) / 60_000);

/** Sends the request and expects a refusal by this name without a stop, a log or a new status.json. */
async function refused(w: Web, code: string, built: Built = good): Promise<string> {
    const before = [snapshot(w.l.data), existsSync(w.l.statusFile) && readFileSync(w.l.statusFile, 'utf8'), logs(w), sets(w), w.app().length];
    const id = ask(w.l, built);
    assert.equal(await w.run('run'), 1);
    assert.deepEqual([answer(w.l).id, ...end(w)], [id, 'done', 'refused', code], w.err.join('\n'));
    assert.deepEqual([snapshot(w.l.data), existsSync(w.l.statusFile) && readFileSync(w.l.statusFile, 'utf8'), logs(w), sets(w), w.app().length], before);
    assert.equal(existsSync(join(w.l.inbox, 'request')), false);
    assert.equal(existsSync(w.l.lockFile), false);
    return id;
}

test('a good request: the same result, folders and status.json as apply with the same files', async () => {
    const atTerminal = setup();
    assert.equal(await atTerminal.run('apply', good.path), 0);
    const w = setup();
    const id = ask(w.l, good);
    assert.equal(await w.run('run'), 0, w.err.join('\n'));
    const [a, b] = [atTerminal.l, w.l];
    for (const link of ['current', 'updater'] as const) assert.equal(readlinkSync(b[link]), readlinkSync(a[link]));
    for (const folder of ['releases', 'staging', 'data', 'units', 'sbin'] as const) {
        assert.deepEqual(readdirSync(b[folder], { recursive: true }).sort(), readdirSync(a[folder], { recursive: true }).sort(), folder);
    }
    assert.deepEqual(readFileSync(join(b.data, 'inventory.db')), migrated(NEW));
    assert.equal(sets(w).length, 1);
    const plain = (s: Web) => ({ ...status(s), backup: null, log: null, started: null, finished: null, certificates: null });
    assert.deepEqual(plain(w), plain(atTerminal));
    assert.deepEqual(w.app(), atTerminal.app());
    assert.deepEqual(readdirSync(b.inbox), [], 'the request and its two files are gone');
    assert.equal(existsSync(b.stateFile), false);

    const said = answer(b);
    assert.deepEqual([said.id, ...end(w), said.stopped, said.from, said.to], [id, 'done', 'updated', null, true, OLD, NEW]);
    assert.equal(said.message, `updated from ${OLD} to ${NEW}`);
    assert.equal(statSync(b.webFile).mode & 0o777, 0o644);
    assert.equal(statSync(b.webStateFile).mode & 0o777, 0o600);
    assert.equal(minutes(Date.parse(said.finished!), said.next!), 1);
    assert.deepEqual([webState(b).failures, webState(b).blocked], [0, []]);
});

test('every refusal by its name; a package that was tampered with is found under the lock and leaves nothing', async () => {
    const w = setup();
    await refused(w, 'older', writeSignedPackage(join(dir, 'same'), OLD, key));
    await refused(w, 'older', writeSignedPackage(join(dir, 'older'), '1.8.0', key));
    await refused(w, 'signature', writeSignedPackage(join(dir, 'foreign'), NEW, newKey('test-foreign')));
    assert.equal(answer(w.l).to, null, 'a version nobody signed is not repeated');
    assert.equal(existsSync(w.l.webStateFile), false, 'none of them took the lock');

    const bytes = readFileSync(good.path);
    bytes[bytes.length - 5]! ^= 1;
    mkdirSync(join(dir, 'tampered'));
    const tampered = { ...good, path: join(dir, 'tampered/package') };
    writeFileSync(tampered.path, bytes);
    await refused(w, 'package', tampered);
    assert.deepEqual([readdirSync(w.l.inbox), readdirSync(w.l.staging), readdirSync(w.l.releases)], [[], [], [OLD]]);
    assert.deepEqual([webState(w.l).failures, webState(w.l).blocked], [1, []], 'not blocked: the app was not stopped');
    const id = await refused(w, 'wait');
    assert.equal(answer(w.l).next, webState(w.l).until);
    assert.deepEqual(readdirSync(w.l.inbox).sort(), [`${id}.sig.json`, `${id}.tar.gz`], 'only the moment was wrong, not the files');

    w.later();
    await rememberFailed(w.l, NEW, 'rolled-back');
    await refused(w, 'failed-before');
    await refused(w, 'package', { ...newer, path: good.path });
});

test('switched off, an app that is down, a busy lock, install.sh: refused; nothing is started', async () => {
    const w = setup();
    writeFileSync(w.l.webOffFile, '');
    w.fake.active = false;
    await refused(w, 'off');
    rmSync(w.l.webOffFile);
    await refused(w, 'stopped');
    assert.deepEqual(w.app(), []);
    w.fake.active = true;

    const program = (...args: string[]) => {
        mkdirSync(join(w.l.proc, '4243'), { recursive: true });
        writeFileSync(join(w.l.proc, '4243/cmdline'), args.map((a) => `${a}\0`).join(''));
    };
    program('node', '/opt/itemlogistics/updater/node/update.mjs', 'rollback');
    writeFileSync(w.l.lockFile, '4243 rollback\n');
    ask(w.l, good);
    assert.equal(await w.run('run'), 1);
    assert.deepEqual(end(w), ['done', 'refused', 'busy']);
    assert.equal(readFileSync(w.l.lockFile, 'utf8'), '4243 rollback\n');
    rmSync(w.l.lockFile);
    program('sh', '/root/app/system/install.sh');
    await refused(w, 'busy');
    assert.equal(existsSync(w.l.webStateFile), false, 'no pause: the lock was not taken');
});

test('an app that is stopped while the package is unpacked: refused, and it stays down', async () => {
    const w = setup();
    const real = w.fake.sc;
    const sc: Systemctl = async (...args) => {
        if (existsSync(w.l.incoming(NEW))) w.fake.active = false;
        return await real(...args);
    };
    w.extra = { systemctl: sc };
    ask(w.l, good);
    assert.equal(await w.run('run'), 1);
    assert.deepEqual(end(w), ['done', 'refused', 'stopped']);
    assert.equal(answer(w.l).stopped, false);
    assert.deepEqual([w.app(), w.fake.active], [[], false]);
    assert.deepEqual([readdirSync(w.l.releases), existsSync(w.l.stateFile), existsSync(w.l.statusFile), logs(w)], [[OLD], false, false, []]);
});

/** Does something at the moment the lock is taken: after the first checks, before those that count. */
function atTheLock(w: Web, act: () => void): void {
    let done = false;
    const out = w.out.push.bind(w.out);
    w.out.push = (line: string) => {
        if (/^itemlogistics-update apply \(process/.test(line) && !done) {
            done = true;
            act();
        }
        return out(line);
    };
}

test('the checks with the lock held decide: installed or failed in between', async () => {
    const w = setup();
    installRelease(w.l, NEWER);
    atTheLock(w, () => {
        rmSync(w.l.current);
        symlinkSync(`releases/${NEWER}`, w.l.current);
    });
    ask(w.l, good);
    assert.equal(await w.run('run'), 1);
    assert.deepEqual(end(w), ['done', 'refused', 'older'], w.err.join('\n'));
    assert.deepEqual(w.app(), []);

    const x = setup();
    atTheLock(x, () => writeFileSync(x.l.failedFile, JSON.stringify({ format: 1, failed: [{ version: NEW, result: 'failed', at: new Date().toISOString() }] })));
    ask(x.l, good);
    assert.equal(await x.run('run'), 1);
    assert.deepEqual(end(x), ['done', 'refused', 'failed-before']);
    assert.deepEqual([x.app(), logs(x), existsSync(x.l.statusFile)], [[], [], false]);
});

test('an open run of somebody else: refused as open, its record stays byte for byte, also after ended', async () => {
    const w = setup();
    const record = stateText({ format: 1, command: 'apply', step: 'verify', from: OLD, to: NEW, set: null });
    writeFileSync(w.l.stateFile, record);
    await refused(w, 'open');
    assert.equal(await w.run('ended'), 0);
    assert.equal(readFileSync(w.l.stateFile, 'utf8'), record);
    // Opened between the first look and the lock.
    rmSync(w.l.stateFile);
    atTheLock(w, () => writeFileSync(w.l.stateFile, record));
    ask(w.l, good);
    assert.equal(await w.run('run'), 1);
    assert.deepEqual(end(w), ['done', 'refused', 'open']);
    assert.equal(await w.run('ended'), 0);
    assert.equal(readFileSync(w.l.stateFile, 'utf8'), record);
    assert.deepEqual(w.app(), []);
});

test('too little space: both numbers, and not a byte in staging', async () => {
    const w = setup();
    let looked: string[] | undefined;
    w.extra = { fs: { device: async () => 1, free: async () => { looked = readdirSync(w.l.staging); return 10 * 1024 * 1024; } } };
    await refused(w, 'space');
    assert.equal(answer(w.l).freeMb, 10);
    assert.ok(answer(w.l).needMb! > 64);
    assert.deepEqual([looked, readdirSync(w.l.staging)], [[], []]);
});

test('a damaged database and the same package five times: one stop, no set of these runs, then failed-before', async () => {
    const w = setup();
    assert.equal(await w.run('apply', good.path), 0);
    const kept = snapshot(w.l.backups);
    writeFileSync(join(w.l.data, 'inventory.db'), Buffer.concat([DB.subarray(0, 4096), Buffer.alloc(DB.length - 4096, 0x55)]));
    w.fake.calls.length = 0;
    ask(w.l, newer);
    assert.equal(await w.run('run'), 1);
    assert.deepEqual(end(w), ['done', 'refused', 'database']);
    assert.equal(answer(w.l).stopped, true);
    assert.deepEqual(w.app(), ['stop itemlogistics', 'stop itemlogistics', 'start itemlogistics'], 'stopped, and the way back');
    assert.deepEqual([status(w).result, 'backup' in status(w)], ['refused', false], 'a run that stopped the app is in status.json');
    assert.deepEqual(webState(w.l).blocked, [NEWER]);
    for (let i = 0; i < 4; i++) {
        w.later();
        await refused(w, 'failed-before', newer);
    }
    assert.deepEqual(snapshot(w.l.backups), kept);
    // At the terminal it is tried again, and once it is installed the browser may ask for the next one.
    writeFileSync(join(w.l.data, 'inventory.db'), migrated(NEW));
    assert.equal(await w.run('apply', newer.path), 0, w.err.join('\n'));
    assert.deepEqual(webState(w.l).blocked, []);
});

test('a set that is only half removed after a refusal does not count as complete, and status.json names none', async (t) => {
    const w = setup();
    rmSync(join(w.l.data, 'inventory.db-wal'));
    writeFileSync(join(w.l.data, 'inventory.db'), Buffer.concat([DB.subarray(0, 4096), Buffer.alloc(DB.length - 4096, 0x55)]));
    failing(t, 'rm', /\/backups\/[^/]+$/, 'EIO');
    ask(w.l, good);
    assert.equal(await w.run('run'), 1);
    assert.deepEqual(end(w), ['done', 'refused', 'database']);
    assert.match(w.err.join('\n'), /could not be removed: EIO/);
    assert.deepEqual((await listBackups(w.l)).map(({ set }) => set), [null], 'the next prune removes it');
    assert.equal('backup' in status(w), false);
});

test('a version that does not get healthy: rolled back, then failed-before without a stop', async () => {
    const w = setup();
    w.fake.unhealthy.add(NEW);
    const id = ask(w.l, good);
    assert.equal(await w.run('run'), 1);
    assert.deepEqual([answer(w.l).id, ...end(w)], [id, 'done', 'rolled-back', 'start']);
    assert.equal(readlinkSync(w.l.current), `releases/${OLD}`);
    assert.equal(status(w).result, 'rolled-back');
    assert.equal(sets(w).length, 1, 'the set of a run that had switched stays, as at the terminal');
    assert.deepEqual(webState(w.l).blocked, [NEW]);
    w.later();
    await refused(w, 'failed-before');
    rmSync(w.l.failedFile);
    await refused(w, 'failed-before');
});

test('a way back that fails too: failed, and the run stays open as at the terminal', async () => {
    const w = setup();
    for (const v of [OLD, NEW]) w.fake.failStart.add(v);
    ask(w.l, good);
    assert.equal(await w.run('run'), 1);
    assert.deepEqual(end(w), ['done', 'failed', 'start']);
    assert.match(answer(w.l).message!, /ItemLogistics may be down\. By hand/);
    assert.equal(status(w).result, 'failed');
});

test('the message is one line without control characters and at most 1500 characters long', async () => {
    const w = setup();
    const real = w.fake.sc;
    w.extra = { systemctl: async (...args) => (args[0] === 'start' && readlinkSync(w.l.current) === `releases/${NEW}`
        ? { code: 1, stdout: '', stderr: `\u001b[31mred\u0007\u202e\u0000${'x'.repeat(3000)}` } : await real(...args)) };
    ask(w.l, good);
    assert.equal(await w.run('run'), 1);
    assert.deepEqual(end(w), ['done', 'rolled-back', 'start']);
    const message = answer(w.l).message!;
    assert.match(message, /\\u001b\[31mred/, 'the text of the error is there, escaped');
    assert.doesNotMatch(message, /[\p{Cc}\p{Cf}]/u);
    // The file itself: what reads an answer would cut it too.
    assert.equal(message.length, 1500);
});

test('a process of the service user that stays after the stop: refused, the data untouched, the old release runs', async () => {
    const w = setup();
    const uid = statSync(w.l.inbox).uid;
    mkdirSync(join(w.l.proc, '700'));
    writeFileSync(join(w.l.proc, '700/status'), `State:\tS (sleeping)\nUid:\t${[uid, uid, uid, uid].join('\t')}\n`);
    const data = snapshot(w.l.data);
    ask(w.l, good);
    assert.equal(await w.run('run'), 1);
    assert.deepEqual(end(w), ['done', 'refused', 'process']);
    assert.match(answer(w.l).message!, /are left after the stop \(700\)/);
    assert.deepEqual(snapshot(w.l.data), data);
    assert.deepEqual([w.app().at(-1), w.fake.active, readlinkSync(w.l.current)], ['start itemlogistics', true, `releases/${OLD}`]);
    assert.deepEqual([sets(w), webState(w.l).blocked], [[], [NEW]]);

    // One that needs a moment to end does not matter.
    const x = setup();
    mkdirSync(join(x.l.proc, '700'));
    writeFileSync(join(x.l.proc, '700/status'), `State:\tS (sleeping)\nUid:\t${[uid, uid, uid, uid].join('\t')}\n`);
    let asked = 0;
    const real = x.fake.sc;
    x.extra = { waitMs: 20_000, systemctl: async (...args) => {
        if (args[0] === 'is-active' && ++asked === 1) setTimeout(() => rmSync(join(x.l.proc, '700'), { recursive: true }), 300);
        return await real(...args);
    } };
    ask(x.l, good);
    assert.equal(await x.run('run'), 0, x.err.join('\n'));
});

test('without the mark on the disk nothing is stopped', async (t) => {
    const w = setup();
    await fullDisk(t, join(dir, 'probe'), /"stopped":true/);
    ask(w.l, good);
    assert.equal(await w.run('run'), 1);
    assert.deepEqual(end(w), ['done', 'failed', 'other']);
    assert.deepEqual([w.app(), answer(w.l).stopped, webState(w.l).blocked, logs(w)], [[], false, [], []]);
    assert.deepEqual([readdirSync(w.l.releases), existsSync(w.l.statusFile)], [[OLD], false]);
});

test('a full disk at the end of a run: the answer is not done before the pause and the blocked version are kept', async (t) => {
    for (const [text, unhealthy] of [[/"until"/, true], [/"until"/, false], [/"state":"done"/, true], [/"state":"done"/, false]] as const) {
        const w = setup();
        if (unhealthy) w.fake.unhealthy.add(NEW);
        await fullDisk(t, join(dir, 'probe'), text);
        ask(w.l, good);
        assert.equal(await w.run('run'), 1);
        assert.deepEqual([answer(w.l).state, answer(w.l).stopped, existsSync(w.l.stateFile)], ['running', true, false], w.err.join('\n'));
        t.mock.restoreAll();
        const calls = w.app().length;
        assert.equal(await w.run('ended'), 0, w.err.join('\n'));
        assert.deepEqual(end(w), unhealthy ? ['done', 'rolled-back', 'other'] : ['done', 'updated', null]);
        assert.deepEqual(webState(w.l).blocked, unhealthy ? [NEW] : []);
        assert.equal(answer(w.l).next, webState(w.l).until);
        assert.equal(w.app().length, calls, 'the app runs');
    }
});

test('the pause: 1, 2, 4 ... 60 minutes after failures, 1 after a success, none that lies too far ahead', async () => {
    assert.deepEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 99].map((n) => pauseMs(n) / 60_000), [1, 1, 2, 4, 8, 16, 32, 60, 60, 60]);
    const { l } = makeRoot(dir);
    const now = new Date('2027-01-20T10:00:00.000Z');
    const run = { to: NEW, updated: false, stopped: false };
    const waits: number[] = [];
    for (let i = 0; i < 8; i++) waits.push(minutes(now.getTime(), await recordRun(l, run, now)));
    assert.deepEqual(waits, [1, 2, 4, 8, 16, 32, 60, 60]);
    const state = await readWebState(l);
    assert.equal(pausedUntil(state, now), '2027-01-20T11:00:00.000Z');
    assert.equal(pausedUntil(state, new Date('2027-01-20T11:00:00.000Z')), null);
    assert.equal(pausedUntil(state, new Date('2027-01-20T09:59:59.000Z')), null, 'the clock was set back');
    assert.equal(minutes(now.getTime(), await recordRun(l, { ...run, updated: true }, now)), 1);
    assert.equal(minutes(now.getTime(), await recordRun(l, run, now)), 1);

    // The newest 20 stay blocked, each once; one that was installed is free.
    const version = (i: number) => `1.11.${i}`;
    for (let i = 0; i < 22; i++) await recordRun(l, { to: version(i), updated: false, stopped: true }, now);
    await recordRun(l, { to: version(5), updated: false, stopped: true }, now);
    const { blocked } = await readWebState(l);
    assert.deepEqual([blocked.length, blocked[0], blocked.at(-1)], [20, version(2), version(5)]);
    await unblock(l, version(5));
    assert.equal((await readWebState(l)).blocked.includes(version(5)), false);

    // A version is three numbers: with a date among them the whole file is not valid.
    const withBlocked = (...versions: unknown[]) => writeFileSync(l.webStateFile, JSON.stringify({ format: 1, until: null, failures: 1, blocked: versions }));
    withBlocked(NEW, NEWER);
    assert.deepEqual((await readWebState(l)).blocked, [NEW, NEWER]);
    for (const wrong of ['26.1223.2006-il', 'x', 1]) {
        withBlocked(NEW, wrong);
        await assert.rejects(readWebState(l), /web-state\.json is not valid; requests from the browser are refused/, String(wrong));
    }
});

test('within the pause no lock is taken; after it the request goes through', async () => {
    const w = setup();
    ask(w.l, writeSignedPackage(join(dir, 'short'), NEW, key, { entries: [{ name: 'app/', type: '5' }], unpackedSize: 1 }));
    assert.equal(await w.run('run'), 1);
    assert.deepEqual(end(w), ['done', 'refused', 'package']);
    const { until } = webState(w.l);
    const before = snapshot(w.l.state);
    w.extra = { now: new Date(Date.parse(until) - 1000) };
    await refused(w, 'wait');
    assert.deepEqual(snapshot(w.l.state), before);
    w.extra = { now: new Date(until) };
    ask(w.l, good);
    assert.equal(await w.run('run'), 0, w.err.join('\n'));
});

test('files that change between the first look and the copy: the bytes that are copied count', async () => {
    const w = setup();
    const id = ask(w.l, good);
    const path = join(w.l.inbox, `${id}.tar.gz`);
    // Another file of the same size under the same name.
    atTheLock(w, () => {
        const bytes = readFileSync(good.path);
        bytes[100]! ^= 1;
        writeFileSync(`${path}.new`, bytes);
        renameSync(`${path}.new`, path);
        writeFileSync(join(w.l.inbox, `${id}.sig.json`), 'something else');
    });
    assert.equal(await w.run('run'), 1);
    assert.deepEqual(end(w), ['done', 'refused', 'package']);
    assert.match(answer(w.l).message!, /the sha256 of the package/);
    assert.deepEqual([w.app(), readdirSync(w.l.staging)], [[], []]);
});

test('once the package is open its names are gone, and another file under them does not matter', async (t) => {
    const w = setup();
    const id = ask(w.l, good);
    let left: string[] | undefined;
    await atRead(t, join(dir, 'probe'), () => existsSync(join(w.l.staging, NEW)), () => {
        left = readdirSync(w.l.inbox);
        writeFileSync(join(w.l.inbox, `${id}.tar.gz`), Buffer.alloc(statSync(good.path).size, 1));
        writeFileSync(join(w.l.inbox, `${id}.sig.json`), 'something else');
    });
    assert.equal(await w.run('run'), 0, w.err.join('\n'));
    assert.deepEqual([left, end(w), readdirSync(w.l.inbox)], [[], ['done', 'updated', null], []]);
});

test('20 refused requests: status.json and every log stay byte for byte; a log that the last update left too', async () => {
    const w = setup();
    assert.equal(await w.run('apply', good.path), 0);
    for (let i = 0; i < 19; i++) copyFileSync(join(w.l.state, logs(w)[0]!), join(w.l.state, `20260101T0000${String(i).padStart(2, '0')}Z-apply.log`));
    const kept = () => [readFileSync(w.l.statusFile, 'utf8'), snapshot(w.l.state).filter((entry) => String((entry as unknown[])[0]).endsWith('.log'))];
    const before = kept();
    const damaged = { ...newer, path: join(dir, 'damaged') };
    copyFileSync(newer.path, damaged.path);
    const bytes = readFileSync(newer.path);
    bytes[50]! ^= 1;
    writeFileSync(damaged.path, bytes);
    for (let i = 0; i < 20; i++) {
        w.later();
        await refused(w, i % 2 ? 'older' : 'package', i % 2 ? good : damaged);
    }
    assert.deepEqual(kept(), before);
    assert.equal(before[1]!.length, 20);
});

test('a request written while the app was stopped is gone at the end; its text never reaches the answer', async () => {
    const w = setup();
    const start = w.fake.onStart!;
    w.fake.onStart = (v) => {
        start(v);
        writeFileSync(join(w.l.inbox, 'request'), 'written by the new version');
    };
    ask(w.l, good);
    appendFileSync(join(w.l.inbox, 'request'), '\n');
    assert.equal(await w.run('run'), 0, w.err.join('\n'));
    assert.deepEqual(readdirSync(w.l.inbox), []);
    assert.deepEqual(end(w), ['done', 'updated', null]);
    assert.doesNotMatch(readFileSync(w.l.webFile, 'utf8'), /written by/);
});
