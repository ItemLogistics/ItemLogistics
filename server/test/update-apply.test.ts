// apply, rollback, status and prune as commands (cli.ts run()), in-process against a root folder with a stand-in for
// systemctl and a real /health server on a free port (docs/offline-updates.md, sections 4.2, 4.4, 5).
import { TRUSTED_KEYS } from '../src/update/trusted-keys.ts';
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import {
    existsSync, mkdirSync, readdirSync, readFileSync, readlinkSync, rmSync, symlinkSync, writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { run, type Context } from '../src/update/cli.ts';
import type { Layout } from '../src/update/paths.ts';
import { releaseProblem, startedFiles } from '../src/update/prune.ts';
import { newKey, trust, workFolder } from './update-helpers.ts';
import {
    DB, fakeService, healthAnswer, healthServer, installRelease, makeRoot, migrated, NEW, NEWER, OLD, releaseEntries,
    releaseFiles, WAL, writeSignedPackage, type FakeService,
} from './update-root.ts';

const dir = workFolder();
const key = newKey('test-apply');
let active: { l: Layout; fake: FakeService } | undefined;
const { port, server } = await healthServer(() => (active ? healthAnswer(active.l, active.fake) : 'Unhealthy'));
after(() => server.close());

interface Setup {
    l: Layout;
    fake: FakeService;
    out: string[];
    err: string[];
    run(...argv: string[]): Promise<number>;
    selftestOk: boolean;
    /** More of the context for the next runs. */
    extra: Partial<Context>;
}

function setup(version = OLD, options: Partial<Context> = {}): Setup {
    const { l } = makeRoot(dir, version);
    const fake = fakeService(l, port);
    active = { l, fake };
    const t: Setup = {
        l, fake, out: [], err: [], selftestOk: true, extra: {},
        run: (...argv) => run(argv, {
            keys: trust([key, 'test']), root: l.root, systemctl: fake.sc,
            io: { out: (line) => t.out.push(line), err: (line) => t.err.push(line) },
            selftest: async () => t.selftestOk, ...options, ...t.extra,
        }),
    };
    return t;
}

const stick = join(dir, 'stick');
const good = writeSignedPackage(stick, NEW, key);
const status = (l: Layout) => JSON.parse(readFileSync(l.statusFile, 'utf8')) as Record<'command' | 'result' | 'from' | 'to' | 'message' | 'log', string>;
const db = (l: Layout) => [readFileSync(join(l.data, 'inventory.db')), existsSync(join(l.data, 'inventory.db-wal')) ? readFileSync(join(l.data, 'inventory.db-wal')) : null];
/** The new version migrates its database when it starts. */
const migrates = (t: Setup) => {
    t.fake.onStart = (v) => {
        if (v !== OLD) {
            writeFileSync(join(t.l.data, 'inventory.db'), migrated(v));
            rmSync(join(t.l.data, 'inventory.db-wal'), { force: true });
            writeFileSync(join(t.l.data, 'inventory.db-shm'), 'shm');
        }
    };
};

test('a good update: verified, staged, stopped, backed up, switched, healthy; updater, wrappers, status, log', async () => {
    const t = setup();
    migrates(t);
    assert.equal(await t.run('apply', good.path), 0, t.err.join('\n'));
    const { l } = t;
    assert.equal(readlinkSync(l.current), `releases/${NEW}`);
    assert.equal(readlinkSync(l.updater), `releases/${NEW}`);
    assert.match(readFileSync(l.unitFile, 'utf8'), /unit of 27\.0115\.0930-il/);
    assert.equal(readFileSync(join(l.sbin, 'itemlogistics-update'), 'utf8'), releaseFiles(NEW)['system/itemlogistics-update']![0]);
    assert.deepEqual(readFileSync(join(l.data, 'inventory.db')), migrated(NEW));
    assert.deepEqual(readdirSync(l.releases).sort(), [OLD, NEW].sort(), 'the previous release stays, no .incoming');
    assert.deepEqual(readdirSync(l.staging), []);
    const [set] = readdirSync(l.backups);
    assert.match(set!, new RegExp(`^${OLD}-to-${NEW}-\\d{8}T\\d{6}Z$`));
    assert.deepEqual(readFileSync(join(l.backups, set!, 'inventory.db')), DB);
    assert.deepEqual(readFileSync(join(l.backups, set!, 'inventory.db-wal')), WAL);
    // The order of the calls: stop before the backup, daemon-reload for the changed unit, then start.
    assert.deepEqual(t.fake.calls.filter((c) => /^(stop|start|daemon-reload)/.test(c)), ['stop itemlogistics', 'daemon-reload', 'start itemlogistics']);
    assert.equal(existsSync(l.lockFile), false);
    const s = status(l);
    assert.deepEqual([s.command, s.result, s.from, s.to], ['apply', 'updated', OLD, NEW]);
    const log = readFileSync(join(l.state, s.log!), 'utf8');
    for (const step of ['verify', 'stage', 'unpack', 'stop', 'backup', 'switch', 'healthy', 'finish']) assert.match(log, new RegExp(`step ${step} done`));
    assert.match(t.out.join('\n'), /done: updated from 27\.0101\.1200-il to 27\.0115\.0930-il/);

    t.out.length = 0;
    assert.equal(await t.run('status'), 0);
    const shown = t.out.join('\n');
    assert.match(shown, new RegExp(`installed: ${NEW.replace(/\./g, '\\.')} \\(commit [0-9a-f]{40}\\)`));
    assert.match(shown, /previous:  27\.0101\.1200-il \(rollback with backup set 27\.0101\.1200-il-to-27\.0115\.0930-il-/);
    assert.match(shown, /last run:  apply 27\.0101\.1200-il -> 27\.0115\.0930-il: updated/);
    assert.match(shown, /2 database file\(s\)/);
});

test('health failing: back to the old release, its unit, and the database with identical bytes', async () => {
    const t = setup();
    migrates(t);
    t.fake.unhealthy.add(NEW);
    assert.equal(await t.run('apply', good.path), 1);
    const { l } = t;
    assert.equal(readlinkSync(l.current), `releases/${OLD}`);
    assert.equal(readlinkSync(l.updater), `releases/${OLD}`);
    assert.deepEqual(db(l), [DB, WAL]);
    assert.equal(existsSync(join(l.data, 'inventory.db-shm')), false);
    assert.equal(readFileSync(l.unitFile, 'utf8'), releaseFiles(OLD)['system/itemlogistics.service']![0]);
    assert.equal(t.fake.active, true, 'the old version runs again');
    const s = status(l);
    assert.equal(s.result, 'rolled-back');
    assert.match(s.message, /update to 27\.0115\.0930-il failed \(\/health\?node=1 on port \d+ was not Healthy within 2 s \(the answer "Unhealthy"\)\); 27\.0101\.1200-il runs again on the data of the backup set\. Changes made between/);
    assert.match(t.err.join('\n'), /the update to 27\.0115\.0930-il failed/);
});

test('a start that fails, and failures right after the backup and after the switch, all end on the old release', async () => {
    for (const [what, prepare, restored] of [
        ['start fails', (t: Setup) => t.fake.failStart.add(NEW), true],
        ['after backup', undefined, false],
        ['after switch', undefined, false],
        ['after healthy', undefined, true],
    ] as const) {
        const step = what.replace('after ', '');
        const t = setup(OLD, what.startsWith('after') ? { failAfter: step } : {});
        migrates(t);
        prepare?.(t);
        assert.equal(await t.run('apply', good.path), 1, what);
        assert.equal(readlinkSync(t.l.current), `releases/${OLD}`, what);
        assert.deepEqual(db(t.l), [DB, WAL], what);
        assert.equal(status(t.l).result, 'rolled-back', what);
        assert.equal(/data of the backup set/.test(status(t.l).message), restored, `${what}: ${status(t.l).message}`);
        assert.equal(t.fake.active, true, what);
        assert.equal(existsSync(t.l.lockFile), false);
    }
});

test('refused before anything stops: no install, older, same, minFrom, symlink, tampered, a ".." in the tar, a lock held', async () => {
    const refusedBefore = async (t: Setup, argv: string[], pattern: RegExp) => {
        t.err.length = 0;
        t.fake.calls.length = 0;
        assert.equal(await t.run(...argv), 1);
        assert.match(t.err.join('\n'), pattern);
        assert.deepEqual(t.fake.calls.filter((c) => /^(stop|start)/.test(c)), [], 'nothing was stopped');
        assert.equal(readlinkSync(t.l.current), `releases/${OLD}`);
        assert.deepEqual(readdirSync(t.l.releases), [OLD]);
        assert.deepEqual(readdirSync(t.l.staging), []);
        assert.deepEqual(readdirSync(t.l.backups), []);
        assert.deepEqual(db(t.l), [DB, WAL]);
    };
    const t = setup();
    const older = writeSignedPackage(join(dir, 'older'), '26.1230.1000-il', key);
    await refusedBefore(t, ['apply', older.path], /refused \(check 4 of 6\): 26\.1230\.1000-il is older than the installed 27\.0101\.1200-il/);
    const same = writeSignedPackage(join(dir, 'same'), OLD, key);
    await refusedBefore(t, ['apply', same.path], /check 4 of 6\): 27\.0101\.1200-il is already installed/);
    const far = writeSignedPackage(join(dir, 'far'), NEWER, key, { minFromVersion: '27.0110.0000-il' });
    await refusedBefore(t, ['apply', far.path], /check 4 of 6\): 27\.0201\.0800-il updates only from 27\.0110\.0000-il or newer/);
    const link = join(dir, 'link', good.path.split('/').at(-1)!);
    mkdirSync(join(dir, 'link'), { recursive: true });
    symlinkSync(good.path, link);
    writeFileSync(`${link}.sig.json`, readFileSync(good.sigPath));
    await refusedBefore(t, ['apply', link], /check 5 of 6\): .* is a symbolic link/);
    const evil = writeSignedPackage(join(dir, 'evil'), NEW, key, {
        entries: [...releaseEntries(releaseFiles(NEW)), { name: 'app/../../etc/cron.d/x', data: 'x' }],
    });
    await refusedBefore(t, ['apply', evil.path], /check 6 of 6\): the package has a path that leads out with "\.\."/);
    const linked = writeSignedPackage(join(dir, 'linked'), NEW, key, {
        entries: [...releaseEntries(releaseFiles(NEW)), { name: 'app/node/evil', type: '2', linkname: '/etc/shadow' }],
    });
    await refusedBefore(t, ['apply', linked.path], /check 6 of 6\): the package has a symbolic link/);
    const stranger = writeSignedPackage(join(dir, 'stranger'), NEW, newKey('test-other'));
    await refusedBefore(t, ['apply', stranger.path], /check 2 of 6\): signed with the key test-other, which this updater does not trust/);
    const full = setup(OLD, { fs: { device: async () => 1, free: async () => 1000 } });
    await refusedBefore(full, ['apply', good.path], /refused: not enough free space/);

    // A second apply while one runs.
    writeFileSync(t.l.lockFile, '4242 apply\n');
    mkdirSync(join(t.l.proc, '4242'), { recursive: true });
    writeFileSync(join(t.l.proc, '4242', 'cmdline'), 'node\0/opt/itemlogistics/updater/node/update.mjs\0apply\0');
    await refusedBefore(t, ['apply', good.path], /refused: another itemlogistics-update runs \(process 4242, apply\)/);
    rmSync(t.l.lockFile);

    // Nothing installed: check 4 cannot be skipped.
    const none = setup();
    rmSync(none.l.current);
    assert.equal(await none.run('apply', good.path), 1);
    assert.match(none.err.join('\n'), /check 4 of 6\): no installed ItemLogistics found/);
    assert.deepEqual(none.fake.calls, []);
});

test('a drop-in with a setting under its old name only refuses the update before anything stops; with both names it goes on', async () => {
    const t = setup();
    const conf = join(t.l.units, 'itemlogistics.service.d', 'hosted.conf');
    writeFileSync(conf, '[Service]\nEnvironment=INVENTORYSTORE_PROXY_PORT=8080\n');
    const [unit, data] = [readFileSync(t.l.unitFile, 'utf8'), db(t.l)];
    assert.equal(await t.run('apply', good.path), 1);
    assert.match(t.err.join('\n'), new RegExp(`${NEW} would not start with the settings of this server: the setting INVENTORYSTORE_PROXY_PORT has a new name: `
        + `write ITEMLOGISTICS_PROXY_PORT with the same value beside it in ${conf}\\.`));
    assert.deepEqual(t.fake.calls.filter((c) => /^(stop|start|daemon-reload)/.test(c)), [], 'nothing was stopped');
    assert.deepEqual([readlinkSync(t.l.current), readFileSync(t.l.unitFile, 'utf8'), db(t.l)], [`releases/${OLD}`, unit, data]);
    assert.equal(existsSync(t.l.incoming(NEW)), false, 'the unpacked release is gone');
    assert.equal(existsSync(t.l.stateFile), false);
    // Not remembered as a version that failed: no --reinstall is needed
    writeFileSync(conf, '[Service]\nEnvironment=INVENTORYSTORE_PROXY_PORT=8080\nEnvironment=ITEMLOGISTICS_PROXY_PORT=8080\n');
    assert.equal(await t.run('apply', good.path), 0, t.err.join('\n'));
    assert.equal(readlinkSync(t.l.current), `releases/${NEW}`);
    assert.match(readFileSync(conf, 'utf8'), /INVENTORYSTORE_PROXY_PORT/, 'the drop-in is the site\'s');
});

test('an updater that fails its self test is not switched to; the update still stands', async () => {
    const t = setup();
    t.selftestOk = false;
    assert.equal(await t.run('apply', good.path), 0);
    assert.equal(readlinkSync(t.l.current), `releases/${NEW}`);
    assert.equal(readlinkSync(t.l.updater), `releases/${OLD}`);
    assert.match(t.err.join('\n'), /self test of 27\.0115\.0930-il's updater failed/);
});

test('a version that crashes on start is left at once, not after the start timeout; a failure after the way back says so', async () => {
    const t = setup(OLD, { healthTimeoutMs: 600_000 });
    migrates(t);
    t.fake.crashLoop.add(NEW);
    const began = Date.now();
    assert.equal(await t.run('apply', good.path), 1);
    assert.ok(Date.now() - began < 300_000, 'it did not wait for the 600 s timeout');
    assert.equal(readlinkSync(t.l.current), `releases/${OLD}`);
    assert.deepEqual(db(t.l), [DB, WAL]);
    assert.equal(status(t.l).result, 'rolled-back');
    assert.match(status(t.l).message, /update to 27\.0115\.0930-il failed \(itemlogistics\.service ended and systemd restarts it again and again/);
    assert.equal(t.fake.active, true, 'the old version runs again');

    // A failure right after the old version is healthy again (P3b records that step) is reported as what it is.
    const u = setup(OLD, { failAfter: 'restored' });
    u.fake.unhealthy.add(NEW);
    assert.equal(await u.run('apply', good.path), 1);
    assert.equal(status(u.l).result, 'failed');
    assert.match(status(u.l).message, /27\.0101\.1200-il runs healthy again, but recording that failed: test failure injected after the step restored/);
    assert.doesNotMatch(status(u.l).message, /the app was not stopped/);
});

test('rollback checks the free space before it stops, and moves the updater only after its self test', async () => {
    const t = setup();
    assert.equal(await t.run('apply', good.path), 0);
    t.fake.calls.length = 0;
    t.extra = { fs: { device: async () => 1, free: async () => 1000 } };
    assert.equal(await t.run('rollback', '--yes'), 1);
    assert.match(t.err.join('\n'), /refused: not enough free space .*\(the backup of the current data /);
    assert.deepEqual(t.fake.calls.filter((c) => /^(stop|start)/.test(c)), [], 'nothing was stopped');
    assert.equal(readlinkSync(t.l.current), `releases/${NEW}`);

    // OLD -> NEW with a failing updater (the updater stays OLD's), NEW -> NEWER, then back to NEW: NEW's updater
    // failed its test, so the updater stays NEWER's.
    const newer = writeSignedPackage(join(dir, 'newer'), NEWER, key);
    const u = setup();
    u.selftestOk = false;
    assert.equal(await u.run('apply', good.path), 0);
    assert.equal(readlinkSync(u.l.updater), `releases/${OLD}`);
    u.selftestOk = true;
    assert.equal(await u.run('apply', newer.path), 0, u.err.join('\n'));
    assert.equal(readlinkSync(u.l.updater), `releases/${NEWER}`);
    u.selftestOk = false;
    u.err.length = 0;
    assert.equal(await u.run('rollback', '--yes'), 0, u.err.join('\n'));
    assert.equal(readlinkSync(u.l.current), `releases/${NEW}`);
    assert.equal(readlinkSync(u.l.updater), `releases/${NEWER}`);
    assert.match(u.err.join('\n'), /the self test of 27\.0115\.0930-il's updater failed; the updater stays the one that ran this run/);
    assert.ok(existsSync(u.l.release(NEWER)), 'prune keeps the updater\'s release');
});

test('rollback: refused without a set or with one that does not fit; --yes restores the release and its database', async () => {
    const t = setup();
    const { l } = t;
    assert.equal(await t.run('rollback', '--yes'), 1);
    assert.match(t.err.join('\n'), /refused: there is no backup set of an update to 27\.0101\.1200-il/);

    migrates(t);
    assert.equal(await t.run('apply', good.path), 0);
    t.fake.calls.length = 0;
    t.err.length = 0;
    // Without --yes it only tells: exit 0, and the apply stays the last run that status (and later the app) shows.
    assert.equal(await t.run('rollback'), 0);
    assert.match(t.out.join('\n'), /rollback: 27\.0115\.0930-il -> 27\.0101\.1200-il; restores the data of/);
    assert.match(t.out.join('\n'), /nothing was changed; to roll back, run it again with --yes/);
    assert.deepEqual(t.fake.calls.filter((c) => c.startsWith('stop')), []);
    assert.equal(status(l).command, 'apply');
    assert.equal(status(l).result, 'updated');

    const [set] = readdirSync(l.backups);
    // A damaged set and a missing previous release are refused; a backup.json naming another pair hides the set.
    const wal = join(l.backups, set!, 'inventory.db-wal');
    writeFileSync(wal, 'damaged');
    assert.equal(await t.run('rollback', '--yes'), 1);
    assert.match(t.err.join('\n'), /the backup set .* is damaged/);
    writeFileSync(wal, WAL);
    const info = join(l.backups, set!, 'backup.json');
    const saved = readFileSync(info, 'utf8');
    writeFileSync(info, saved.replace(`"from": "${OLD}"`, '"from": "26.1201.0000-il"'));
    assert.equal(await t.run('rollback', '--yes'), 1);
    assert.match(t.err.join('\n'), /no backup set of an update to 27\.0115\.0930-il/);
    writeFileSync(info, saved);
    rmSync(join(l.release(OLD), 'node/node'));
    assert.equal(await t.run('rollback', '--yes'), 1);
    assert.match(t.err.join('\n'), /cannot go back to 27\.0101\.1200-il with .*: releases\/27\.0101\.1200-il lacks node\/node/);
    rmSync(l.release(OLD), { recursive: true });
    installRelease(l, OLD);

    t.fake.onStart = undefined;
    assert.equal(await t.run('rollback', '--yes'), 0, t.err.join('\n'));
    assert.equal(readlinkSync(l.current), `releases/${OLD}`);
    assert.equal(readlinkSync(l.updater), `releases/${OLD}`);
    assert.deepEqual(db(l), [DB, WAL]);
    assert.equal(existsSync(join(l.data, 'inventory.db-shm')), false);
    assert.equal(readFileSync(l.unitFile, 'utf8'), releaseFiles(OLD)['system/itemlogistics.service']![0]);
    assert.equal(status(l).result, 'reverted');
    // The data of NEW is kept in a fresh set, and the way back to NEW is open.
    const fresh = readdirSync(l.backups).find((n) => n.startsWith(`${NEW}-to-${OLD}-`))!;
    assert.deepEqual(readFileSync(join(l.backups, fresh, 'inventory.db')), migrated(NEW));
    t.out.length = 0;
    await t.run('status');
    assert.match(t.out.join('\n'), /previous:  27\.0115\.0930-il \(rollback with backup set 27\.0115\.0930-il-to-27\.0101\.1200-il-/);
});

test('a previous release without the program its own unit starts is refused before anything stops', async () => {
    const t = setup();
    assert.equal(await t.run('apply', good.path), 0, t.err.join('\n'));
    t.fake.calls.length = 0;
    t.out.length = 0;
    // As a release with .NET, whose unit starts a program that no list of files names
    const old = t.l.release(OLD), written = join(old, 'system/itemlogistics.service');
    writeFileSync(written, '[Service]\nExecStart=/opt/itemlogistics/current/Old.Program\n');
    await t.run('status');
    assert.match(t.out.join('\n'), /previous:  27\.0101\.1200-il \(.*; not possible: releases\/27\.0101\.1200-il lacks Old\.Program\)/);
    assert.equal(await t.run('rollback', '--yes'), 1);
    assert.match(t.err.join('\n'), /cannot go back to 27\.0101\.1200-il with .*: releases\/27\.0101\.1200-il lacks Old\.Program/);
    assert.deepEqual(t.fake.calls.filter((c) => /^(stop|start)/.test(c)), [], 'nothing was stopped');
    assert.equal(readlinkSync(t.l.current), `releases/${NEW}`);
    assert.equal(readdirSync(t.l.backups).length, 1, 'no further backup set');

    // A release whose unit starts Node needs the files its unit names.
    const unit = (script: string) => writeFileSync(written,
        `[Service]\nExecStart=/opt/itemlogistics/current/node/node --some-flag /opt/itemlogistics/current/${script} start\n`);
    unit('node/server.mjs');
    assert.equal(await releaseProblem(t.l, OLD), null);
    unit('node/other.mjs');
    assert.equal(await releaseProblem(t.l, OLD), `releases/${OLD} lacks node/other.mjs`);
    // The unit in the repository is written in a way this finds.
    assert.notDeepEqual(startedFiles(readFileSync(new URL('../../linux/system/itemlogistics.service', import.meta.url), 'utf8')), []);
});

test('rollback --keep-data keeps the current database; a previous release that fails brings the current one back', async () => {
    const t = setup();
    migrates(t);
    assert.equal(await t.run('apply', good.path), 0);
    assert.equal(await t.run('rollback', '--keep-data', '--yes'), 0, t.err.join('\n'));
    assert.equal(readlinkSync(t.l.current), `releases/${OLD}`);
    assert.deepEqual(readFileSync(join(t.l.data, 'inventory.db')), migrated(NEW));

    const u = setup();
    migrates(u);
    assert.equal(await u.run('apply', good.path), 0);
    u.fake.onStart = undefined;
    u.fake.unhealthy.add(OLD);
    assert.equal(await u.run('rollback', '--yes'), 1);
    assert.equal(readlinkSync(u.l.current), `releases/${NEW}`);
    assert.deepEqual(readFileSync(join(u.l.data, 'inventory.db')), migrated(NEW));
    assert.equal(status(u.l).result, 'rolled-back');
    assert.match(status(u.l).message, /rollback to 27\.0101\.1200-il failed .*; 27\.0115\.0930-il runs again on its data/);
});

test('rollback to a release that reads the old names is refused for a drop-in with a new name alone, before anything stops', async () => {
    const t = setup();
    assert.equal(await t.run('apply', good.path), 0, t.err.join('\n'));
    writeFileSync(join(t.l.release(OLD), 'system/itemlogistics.service'), '[Service]\nEnvironment=INVENTORYSTORE_DATA=/var/lib/itemlogistics\n');
    const conf = join(t.l.units, 'itemlogistics.service.d', 'hosted.conf');
    writeFileSync(conf, '[Service]\nEnvironment=ITEMLOGISTICS_PROXY_PORT=8080\n');
    t.fake.calls.length = 0;
    for (const argv of [['rollback'], ['rollback', '--yes'], ['rollback', '--keep-data', '--yes']]) {
        t.err.length = 0;
        assert.equal(await t.run(...argv), 1);
        assert.match(t.err.join('\n'), new RegExp(`refused: cannot go back to ${OLD} with the settings of this server: it does not know the setting `
            + `ITEMLOGISTICS_PROXY_PORT: write INVENTORYSTORE_PROXY_PORT with the same value beside it in ${conf}\\.`));
    }
    assert.deepEqual(t.fake.calls.filter((c) => /^(stop|start|daemon-reload)/.test(c)), []);
    assert.equal(readlinkSync(t.l.current), `releases/${NEW}`);
    writeFileSync(conf, '[Service]\nEnvironment=ITEMLOGISTICS_PROXY_PORT=8080 INVENTORYSTORE_PROXY_PORT=8080\n');
    assert.equal(await t.run('rollback', '--yes'), 0, t.err.join('\n'));
    assert.equal(readlinkSync(t.l.current), `releases/${OLD}`);
});

test('prune keeps current, updater and previous, the rollback set and the newest sets, five in all; removes leftovers', async () => {
    const t = setup(NEW);
    const { l } = t;
    for (const v of ['26.1201.0000-il', '26.1202.0000-il', OLD]) installRelease(l, v);
    mkdirSync(l.incoming(NEWER));
    mkdirSync(join(l.staging, NEWER));
    let sequence = 0;
    const set = (from: string, to: string, created: string, complete = true) => {
        const name = `${from}-to-${to}-${created.replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z')}`;
        mkdirSync(join(l.backups, name, 'units'), { recursive: true });
        writeFileSync(join(l.backups, name, 'backup.json'), JSON.stringify({ format: 1, from, to, created, sequence: ++sequence, files: [], units: [] }));
        if (complete) writeFileSync(join(l.backups, name, 'complete'), '');
        return name;
    };
    const rollbackSet = set(OLD, NEW, '2027-01-15T09:30:00.000Z');
    // The clock stepped back after the first of these: the order is the sequence, not the time.
    const later = ['20', '02', '03', '04', '05'].map((d) => set('26.1201.0000-il', '26.1202.0000-il', `2027-02-${d}T00:00:00.000Z`));
    const broken = set(OLD, NEW, '2027-03-01T00:00:00.000Z', false);
    // Made by an updater of the earlier -plus suffix (D8): not ours, so it stays, complete as it is.
    const plusSet = set('26.1201.0000-plus', '26.1202.0000-plus', '2027-03-02T00:00:00.000Z');

    // Without current, prune would keep only the updater's release: refused, nothing removed.
    rmSync(l.current);
    assert.equal(await t.run('prune'), 1);
    assert.match(t.err.join('\n'), /refused: no installed ItemLogistics found .*; nothing was removed/);
    assert.equal(readdirSync(l.releases).filter((n) => !n.startsWith('.')).length, 4);
    symlinkSync(`releases/${NEW}`, l.current);

    assert.equal(await t.run('prune'), 0, t.err.join('\n'));
    assert.deepEqual(readdirSync(l.releases).sort(), [OLD, NEW].sort());
    const left = readdirSync(l.backups).sort();
    assert.ok(left.includes(rollbackSet), 'the rollback set stays even when five are newer');
    assert.ok(!left.includes(broken), 'an incomplete set goes');
    assert.ok(left.includes(plusSet), 'a set of another version suffix stays');
    assert.ok(existsSync(join(l.backups, plusSet, 'complete')));
    assert.doesNotMatch(t.out.join('\n'), /plus/, 'and is not logged as removed');
    assert.deepEqual(left.filter((n) => later.includes(n)), later.slice(1).sort(), 'the four highest sequences, not the latest times');
    assert.deepEqual(readdirSync(l.staging), []);
    assert.equal(existsSync(l.statusFile), false, 'prune writes no status');
    await t.run('status');
    assert.match(t.out.join('\n'), new RegExp(`^  ${plusSet}: of another version suffix, not used and kept$`, 'm'));
});

test('the commands and their wrong use', async () => {
    const t = setup();
    for (const argv of [['apply'], ['apply', 'a', 'b', 'c'], ['apply', '--force', 'x'], ['rollback', 'x'], ['rollback', '--force'], ['status', 'x'], ['prune', 'x'], ['resume', 'x'], ['run', 'x'], ['ended', 'x']]) {
        t.err.length = 0;
        assert.equal(await t.run(...argv), 2, argv.join(' '));
        assert.match(t.err.join('\n'), /^usage: itemlogistics-update verify/m);
    }
    t.out.length = 0;
    assert.equal(await t.run('resume'), 0, 'nothing open: nothing to do');
    assert.deepEqual(t.out, ['itemlogistics-update: nothing to resume']);
    // The sources trust the committed key (trusted-keys.ts): the self test passes. An updater that trusts no key must
    // never become the updater (selftest.ts refuses it; the bundle tests in update-cli.test.ts build one).
    t.out.length = 0;
    t.err.length = 0;
    const trusts = TRUSTED_KEYS.current !== null || TRUSTED_KEYS.next !== null;
    assert.equal(await t.run('selftest'), trusts ? 0 : 1, t.err.join('\n'));
    if (!trusts) assert.match(t.err.join('\n'), /selftest failed: this updater trusts no signing key/);
});
