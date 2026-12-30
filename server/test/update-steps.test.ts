// The parts of an update run one by one (docs/offline-updates.md, section 4.4): the free-space check, the lock, the
// backup set and its restore byte for byte, the switch of current and back, the unit kept and put back, the time
// spans of systemd, and staging with the tree check.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import {
    chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, readlinkSync, rmSync, symlinkSync, writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { checkBackup, databaseSize, listBackups, readBackup, restoreData, restoreUnits, takeBackup } from '../src/update/backup.ts';
import { breakStaleLock, liveHolder, runningInstaller, takeLock } from '../src/update/lock.ts';
import { layout } from '../src/update/paths.ts';
import { installedRelease, linkedVersion, pointAt, putUnits } from '../src/update/release.ts';
import { parseTimespan, servicePort, settingIn, startWatched, waitHealthy, type Result, type Systemctl } from '../src/update/service.ts';
import { checkSpace, checkTree, packageFile, SPACE_MARGIN, stagePackage, unpackRelease, type FileSystems } from '../src/update/staging.ts';
import { checkSigned, UpdateRefused } from '../src/update/verify.ts';
import { until } from './notify-helpers.ts';
import { newKey, oneByteWrites, quiet, trust, workFolder } from './update-helpers.ts';
import { DB, installRelease, makeRoot, NEW, OLD, releaseFiles, WAL, writeSignedPackage } from './update-root.ts';

const dir = workFolder();
const key = newKey('test-steps');
const keys = trust([key, 'test']);

test('the port of the app: the setting of its unit, of one set twice the last value, else 5050', async () => {
    const port = async (environment: string): Promise<number> => servicePort((async () => ({ code: 0, stdout: `${environment}\n`, stderr: '' })) satisfies Systemctl);
    assert.equal(await port('ITEMLOGISTICS_DATA=/d ITEMLOGISTICS_PROXY_PORT=8080'), 8080);
    assert.equal(await port('ITEMLOGISTICS_PROXY_PORT=8080 ITEMLOGISTICS_PROXY_PORT=8081'), 8081);
    for (const none of ['', 'ITEMLOGISTICS_DATA=/d Proxy__Port=8082', '"A=x ITEMLOGISTICS_PROXY_PORT=1"']) assert.equal(await port(none), 5050, none);
    assert.equal(settingIn(`'A=it is' "B=two words"  C=\\x20`, 'B'), 'two words');
    assert.equal(settingIn('AB=1', 'B'), null);
    assert.equal(settingIn('B=', 'B'), '');
});

const isRefused = (pattern: RegExp, step = 0) => (error: unknown): boolean => {
    assert.ok(error instanceof UpdateRefused, String(error));
    assert.equal(error.step, step, error.message);
    assert.match(error.message, pattern);
    return true;
};

test('free space: the needs of one file system add up, plus a tenth and a margin', async () => {
    const fs = (free: Record<string, number>, devices: Record<string, number>): FileSystems => ({
        device: async (p) => devices[p]!, free: async (p) => free[p]!,
    });
    const needs = [
        { path: '/staging', bytes: 100e6, what: 'the package copy' },
        { path: '/opt', bytes: 300e6, what: 'the release' },
        { path: '/backups', bytes: 50e6, what: 'the database backup' },
    ];
    const enough = 450e6 + 45e6 + SPACE_MARGIN;
    await checkSpace(needs, fs({ '/staging': enough, '/opt': enough, '/backups': enough }, { '/staging': 1, '/opt': 1, '/backups': 1 }));
    await assert.rejects(checkSpace(needs, fs({ '/staging': enough - 1 }, { '/staging': 1, '/opt': 1, '/backups': 1 })),
        isRefused(/not enough free space on the file system of \/staging: it needs \d+ MB \(the package copy 96 MB, the release 287 MB, the database backup 48 MB, plus a margin\)/));
    // On separate file systems each needs only its own share.
    const separate = { '/staging': 1, '/opt': 2, '/backups': 3 };
    await checkSpace(needs, fs({ '/staging': 110e6 + SPACE_MARGIN, '/opt': 330e6 + SPACE_MARGIN, '/backups': 55e6 + SPACE_MARGIN }, separate));
    await assert.rejects(checkSpace(needs, fs({ '/staging': 1e9, '/opt': 1e9, '/backups': 1e6 }, separate)), isRefused(/of \/backups/));
    // The real file systems answer too.
    await checkSpace([{ path: dir, bytes: 1, what: 'a byte' }]);
});

test('the lock: one holder, a stale lock removed, a running updater or install.sh refused', async () => {
    const { l } = makeRoot(dir);
    const notes: string[] = [];
    const lock = await takeLock(l, 'apply', (n) => notes.push(n));
    assert.equal(readFileSync(l.lockFile, 'utf8'), `${process.pid} apply\n`);
    await lock.release();
    assert.equal(existsSync(l.lockFile), false);
    // Another updater sees the lock; its holder runs update.mjs.
    writeFileSync(l.lockFile, '4243 apply\n');
    mkdirSync(join(l.proc, '4243'), { recursive: true });
    writeFileSync(join(l.proc, '4243', 'cmdline'), '/opt/itemlogistics/updater/node/node\0/opt/itemlogistics/updater/node/update.mjs\0apply\0x\0');
    await assert.rejects(takeLock(l, 'rollback', () => {}), isRefused(/another itemlogistics-update runs \(process 4243, apply\)/));
    // After a reboot the id in a lock may be this very process's: that lock is stale, not "another updater".
    mkdirSync(join(l.proc, String(process.pid)), { recursive: true });
    writeFileSync(join(l.proc, String(process.pid), 'cmdline'), '/opt/itemlogistics/updater/node/node\0/opt/itemlogistics/updater/node/update.mjs\0resume\0');
    writeFileSync(l.lockFile, `${process.pid} apply\n`);
    await (await takeLock(l, 'resume', () => {})).release();
    rmSync(join(l.proc, '4243'), { recursive: true });

    // A lock of a process that is gone, or whose id now belongs to another program, is stale.
    writeFileSync(l.lockFile, '999999 apply\n');
    const again = await takeLock(l, 'prune', (n) => notes.push(n));
    assert.match(notes.join('\n'), /removed a stale lock \("999999 apply"\)/);
    await again.release();
    writeFileSync(l.lockFile, `${process.pid} apply\n`);
    writeFileSync(join(l.proc, String(process.pid), 'cmdline'), 'bash\0');
    await (await takeLock(l, 'prune', () => {})).release();

    // install.sh running (from a package or from an installed release) refuses the updater.
    mkdirSync(join(l.proc, '4711'));
    writeFileSync(join(l.proc, '4711', 'cmdline'), 'sh\0app/system/install.sh\0--lan\0x\0');
    await assert.rejects(takeLock(l, 'apply', () => {}), isRefused(/install\.sh runs \(process 4711\)/));
    rmSync(join(l.proc, '4711'), { recursive: true });

    // Also `cd app/system && sudo sh install.sh`: a relative install.sh next to the unit and the wrapper, found
    // through the process's folder. Another program's install.sh is none of ours; an unreadable folder counts as ours.
    const system = join(dir, 'package/app/system');
    mkdirSync(system, { recursive: true });
    writeFileSync(join(system, 'itemlogistics.service'), '');
    writeFileSync(join(system, 'itemlogistics-update'), '');
    mkdirSync(join(l.proc, '4712'));
    writeFileSync(join(l.proc, '4712', 'cmdline'), 'sh\0install.sh\0');
    symlinkSync(system, join(l.proc, '4712', 'cwd'));
    await assert.rejects(takeLock(l, 'apply', () => {}), isRefused(/install\.sh runs \(process 4712\)/));
    rmSync(join(l.proc, '4712', 'cwd'));
    symlinkSync(join(dir, 'package'), join(l.proc, '4712', 'cwd'));
    await (await takeLock(l, 'apply', () => {})).release();
    rmSync(join(l.proc, '4712', 'cwd'));
    await assert.rejects(takeLock(l, 'apply', () => {}), isRefused(/install\.sh runs \(process 4712\)/));
    rmSync(join(l.proc, '4712'), { recursive: true });
    assert.deepEqual(readdirSync(l.state).filter((n) => n.startsWith('apply.lock')), [], 'no lock and no temporary file left');

    // Without the state folder there is no install.
    rmSync(l.state, { recursive: true });
    await assert.rejects(takeLock(l, 'apply', () => {}), isRefused(/state is missing/));
});

test('only processes of root count: an install.sh or a lock holder of another user holds up nothing', async () => {
    // A test cannot make the files of another user, so here another user than this one is the one that counts.
    const { l } = makeRoot(dir);
    const own = process.getuid!();
    assert.equal(l.rootUid, own, 'in a test root: the user of this process');
    assert.equal(layout('/').rootUid, 0, 'on a server: root');
    const foreign = { ...l, rootUid: own + 1 };
    const add = (pid: string, ...args: string[]) => {
        mkdirSync(join(l.proc, pid));
        writeFileSync(join(l.proc, pid, 'cmdline'), args.map((a) => `${a}\0`).join(''));
    };
    add('4711', 'sh', '/root/pkg/app/system/install.sh');
    add('4712', 'sh', 'install.sh'); // its folder cannot be read
    assert.ok([4711, 4712].includes((await runningInstaller(l))!));
    assert.equal(await runningInstaller(foreign), null);
    await assert.rejects(takeLock(l, 'apply', () => {}), isRefused(/install\.sh runs \(process 471[12]\)/));
    await (await takeLock(foreign, 'apply', () => {})).release();
    // The user who started it counts too: the first number of the line Uid. The others are the one it runs as.
    const startedBy = (pid: string, uid: number) =>
        writeFileSync(join(l.proc, pid, 'status'), `Name:\tsh\nUmask:\t0022\nUid:\t${uid}\t${own}\t${own}\t${own}\nGid:\t0\t0\t0\t0\n`);
    for (const pid of ['4711', '4712']) startedBy(pid, own + 1);
    assert.equal(await runningInstaller(l), null);
    startedBy('4712', own);
    assert.equal(await runningInstaller(l), 4712);
    for (const pid of ['4711', '4712']) rmSync(join(l.proc, pid), { recursive: true });

    add('4243', 'node', '/opt/itemlogistics/updater/node/update.mjs', 'apply', 'x');
    writeFileSync(l.lockFile, '4243 apply\n');
    assert.deepEqual(await liveHolder(l), { pid: 4243, command: 'apply' });
    assert.equal(await liveHolder(foreign), null);
    await assert.rejects(takeLock(l, 'rollback', () => {}), isRefused(/another itemlogistics-update runs \(process 4243, apply\)/));
    const notes: string[] = [];
    await (await takeLock(foreign, 'rollback', (n) => notes.push(n))).release();
    assert.deepEqual(notes, ['removed a stale lock ("4243 apply"): no other updater of root runs under its process id']);
    writeFileSync(l.lockFile, '4243 apply\n');
    startedBy('4243', own);
    assert.deepEqual(await liveHolder(l), { pid: 4243, command: 'apply' });
    startedBy('4243', own + 1);
    assert.equal(await liveHolder(l), null);
    await (await takeLock(l, 'rollback', (n) => notes.push(n))).release();
    assert.equal(notes.length, 2, 'the lock was stale');

    // A process that ended after the list was read: its folder is gone, or a link in it leads nowhere.
    rmSync(join(l.proc, '4243'), { recursive: true });
    symlinkSync(join(dir, 'ended'), join(l.proc, '4244'));
    mkdirSync(join(l.proc, '4245'));
    assert.equal(await runningInstaller(l), null);
});

test('a stale lock is removed only while it is still the one judged stale', async () => {
    const { l } = makeRoot(dir);
    // Two updaters judged "999999 apply" stale; the first removed it and took the lock: the second must leave it.
    writeFileSync(l.lockFile, '888 apply\n');
    assert.equal(await breakStaleLock(l, '999999 apply\n'), false);
    assert.equal(readFileSync(l.lockFile, 'utf8'), '888 apply\n');
    assert.deepEqual(readdirSync(l.state).filter((n) => n !== 'apply.lock'), []);
    assert.equal(await breakStaleLock(l, '888 apply\n'), true);
    assert.equal(existsSync(l.lockFile), false);
    assert.equal(await breakStaleLock(l, '888 apply\n'), true, 'a lock that is gone already is fine');
});

test('a backup set holds the database files and units byte for byte; a restore brings exactly those bytes back', async () => {
    const { l } = makeRoot(dir);
    assert.equal(await databaseSize(l), DB.length + WAL.length);
    const set = await takeBackup(l, OLD, NEW, new Date('2027-01-15T09:30:00Z'));
    assert.equal(set.name, `${OLD}-to-${NEW}-20270115T093000Z`);
    assert.deepEqual(set.info.files.map((f) => [f.name, f.size]), [['inventory.db', DB.length], ['inventory.db-wal', WAL.length]]);
    assert.deepEqual(set.info.units.map((f) => f.name), ['itemlogistics.service', 'itemlogistics-update-resume.service', 'airgap.conf']);
    assert.ok(existsSync(join(set.dir, 'complete')));
    assert.equal(set.integrity, null, 'the copy of the database passed its integrity check');
    assert.deepEqual((await readBackup(l, set.name))?.info, set.info);

    // The new version writes: the database changes, a -shm appears, the -wal is gone.
    writeFileSync(join(l.data, 'inventory.db'), 'changed by the new version');
    writeFileSync(join(l.data, 'inventory.db-shm'), 'shm');
    rmSync(join(l.data, 'inventory.db-wal'));
    await restoreData(l, set, quiet);
    assert.deepEqual(readFileSync(join(l.data, 'inventory.db')), DB);
    assert.deepEqual(readFileSync(join(l.data, 'inventory.db-wal')), WAL);
    assert.equal(existsSync(join(l.data, 'inventory.db-shm')), false, 'a file the set does not hold is removed');

    // A link planted in place of the database is removed as a link, never followed.
    const outside = join(dir, 'outside.txt');
    writeFileSync(outside, 'not to be touched');
    rmSync(join(l.data, 'inventory.db'));
    symlinkSync(outside, join(l.data, 'inventory.db'));
    await assert.rejects(databaseSize(l), isRefused(/inventory\.db is a symbolic link; the updater does not follow it/));
    await restoreData(l, set, quiet);
    assert.equal(readFileSync(outside, 'utf8'), 'not to be touched');
    assert.deepEqual(readFileSync(join(l.data, 'inventory.db')), DB);

    // A set whose bytes changed is refused, and so is one without its complete marker.
    writeFileSync(join(set.dir, 'inventory.db-wal'), 'tampered');
    await assert.rejects(checkBackup(set), isRefused(/is damaged: inventory\.db-wal does not have the bytes it had/));
    await assert.rejects(restoreData(l, set, quiet), isRefused(/damaged/));
    rmSync(join(set.dir, 'complete'));
    assert.equal(await readBackup(l, set.name), null);
    assert.deepEqual((await listBackups(l)).map((b) => [b.name, b.set]), [[set.name, null]]);
});

test('switch and switch back: current and its units move together, the drop-in stays the site\'s', async () => {
    const { l } = makeRoot(dir);
    installRelease(l, NEW);
    assert.equal(await installedRelease(l), OLD);
    const set = await takeBackup(l, OLD, NEW);
    assert.equal(await putUnits(l, NEW), true);
    assert.equal(await putUnits(l, NEW), false, 'the same unit again changes nothing');
    await pointAt(l, 'current', NEW);
    assert.equal(readlinkSync(l.current), `releases/${NEW}`);
    assert.equal(await installedRelease(l), NEW);
    assert.equal(await linkedVersion(l, 'updater'), OLD);
    assert.match(readFileSync(l.unitFile, 'utf8'), /unit of 1\.10\.0/);
    assert.match(readFileSync(l.resumeUnitFile, 'utf8'), /resume unit of 1\.10\.0/);

    // Back: the link, and the units and air-gap drop-in as the set holds them (also when the drop-in was changed).
    writeFileSync(l.airgapDropIn, 'changed');
    await pointAt(l, 'current', OLD);
    assert.equal(await restoreUnits(l, set), true);
    assert.equal(await restoreUnits(l, set), false);
    assert.equal(readFileSync(l.unitFile, 'utf8'), releaseFiles(OLD)['system/itemlogistics.service']![0]);
    assert.equal(readFileSync(l.resumeUnitFile, 'utf8'), releaseFiles(OLD)['system/itemlogistics-update-resume.service']![0]);
    assert.match(readFileSync(l.airgapDropIn, 'utf8'), /IPAddressAllow=localhost 192\.168\.10\.0\/24/);
    assert.equal(await installedRelease(l), OLD);

    // A release without a resume unit removes the installed one; switching back puts it back.
    rmSync(join(l.release(NEW), 'system/itemlogistics-update-resume.service'));
    assert.equal(await putUnits(l, NEW), true);
    assert.equal(existsSync(l.resumeUnitFile), false);
    assert.equal(await restoreUnits(l, set), true);
    assert.equal(readFileSync(l.resumeUnitFile, 'utf8'), releaseFiles(OLD)['system/itemlogistics-update-resume.service']![0]);

    // current pointing elsewhere is no release.
    rmSync(l.current);
    symlinkSync('/etc', l.current);
    await assert.rejects(installedRelease(l), /points at "\/etc", which is not a release/);
});

test('a release with the certificate renewal units installs them; switching back to one without removes them', async () => {
    const { l } = makeRoot(dir);
    installRelease(l, NEW);
    for (const name of ['itemlogistics-cert-renew.service', 'itemlogistics-cert-renew.timer']) {
        writeFileSync(join(l.release(NEW), 'system', name), `# ${name} of ${NEW}\n`);
    }
    const set = await takeBackup(l, OLD, NEW);
    assert.equal(await putUnits(l, NEW), true);
    assert.equal(readFileSync(l.renewUnitFile, 'utf8'), `# itemlogistics-cert-renew.service of ${NEW}\n`);
    assert.equal(readFileSync(l.renewTimerFile, 'utf8'), `# itemlogistics-cert-renew.timer of ${NEW}\n`);
    assert.equal(await restoreUnits(l, set), true);
    assert.equal(existsSync(l.renewUnitFile) || existsSync(l.renewTimerFile), false, 'the set held none');

    // Kept in the next set and put back from it.
    await putUnits(l, NEW);
    const kept = await takeBackup(l, NEW, OLD);
    assert.ok(kept.info.units.some((f) => f.name === 'itemlogistics-cert-renew.timer'));
    assert.equal(await putUnits(l, OLD), true);
    assert.equal(existsSync(l.renewTimerFile), false);
    assert.equal(await restoreUnits(l, kept), true);
    assert.equal(readFileSync(l.renewTimerFile, 'utf8'), `# itemlogistics-cert-renew.timer of ${NEW}\n`);
});

test('systemd time spans', () => {
    assert.equal(parseTimespan('15min'), 900_000);
    assert.equal(parseTimespan('1h 30min'), 5_400_000);
    assert.equal(parseTimespan('90'), 90_000);
    assert.equal(parseTimespan('1min 30s 500ms'), 90_500);
    assert.equal(parseTimespan('infinity'), null);
    assert.equal(parseTimespan(''), null);
    assert.equal(parseTimespan('5 parsecs'), null);
});

test('staging copies and checks the package; the tree check wants VERSION, COMMIT and the files of REQUIRED_FILES', async () => {
    const { l } = makeRoot(dir);
    const built = writeSignedPackage(join(dir, 'stick'), NEW, key);
    const { manifest } = checkSigned(readFileSync(built.sigPath, 'utf8'), keys);
    const staged = await stagePackage(l, packageFile(built.path), manifest);
    assert.deepEqual(readFileSync(staged), readFileSync(built.path));
    const incoming = await unpackRelease(l, staged, manifest);
    assert.equal(incoming, l.incoming(NEW));
    assert.equal(readFileSync(join(incoming, 'VERSION'), 'utf8'), `${NEW}\n`);

    // The same copy when each write takes only one byte.
    await oneByteWrites(join(dir, 'probe'), async () => {
        assert.deepEqual(readFileSync(await stagePackage(l, packageFile(built.path), manifest)), readFileSync(built.path));
        await unpackRelease(l, staged, manifest);
    });
    for (const [file, [content]] of Object.entries(releaseFiles(NEW))) {
        assert.equal(readFileSync(join(incoming, file), 'utf8'), content, file);
    }

    // A symlink on the stick, and bytes that differ from the manifest, are refused at check 5.
    const link = join(dir, 'stick/link.tar.gz');
    symlinkSync(built.path, link);
    await assert.rejects(stagePackage(l, packageFile(link), manifest), isRefused(/is a symbolic link/, 5));
    const copy = join(dir, 'stick/copy.tar.gz');
    const bytes = readFileSync(built.path);
    bytes[bytes.length - 5]! ^= 1;
    writeFileSync(copy, bytes);
    await assert.rejects(stagePackage(l, packageFile(copy), manifest), isRefused(/sha256 .* the package was changed/, 5));

    rmSync(join(incoming, 'COMMIT'));
    await assert.rejects(checkTree(incoming, manifest), isRefused(/lacks app\/COMMIT/, 6));
    writeFileSync(join(incoming, 'COMMIT'), `${'0'.repeat(40)}\n`);
    await assert.rejects(checkTree(incoming, manifest), isRefused(/app\/COMMIT says "0{40}", the manifest/, 6));
    writeFileSync(join(incoming, 'COMMIT'), `${manifest.commit}\n`);
    writeFileSync(join(incoming, 'VERSION'), 'x\n');
    await assert.rejects(checkTree(incoming, manifest), isRefused(/app\/VERSION says "x"/, 6));
    writeFileSync(join(incoming, 'VERSION'), `${NEW}\n`);
    chmodSync(join(incoming, 'node/node'), 0o644);
    await assert.rejects(checkTree(incoming, manifest), isRefused(/app\/node\/node in the package is not executable/, 6));
});

test('backup sets are ordered by their sequence, not by the clock, which may step back on a server without time source', async () => {
    const { l } = makeRoot(dir);
    const first = await takeBackup(l, OLD, NEW, new Date('2027-02-01T00:00:00Z'));
    const second = await takeBackup(l, NEW, OLD, new Date('2027-01-01T00:00:00Z'));
    assert.deepEqual([first.info.sequence, second.info.sequence], [1, 2]);
    assert.deepEqual((await listBackups(l)).map((b) => b.name), [second.name, first.name]);
    // A backup.json without a sequence is no valid set.
    const info = join(first.dir, 'backup.json');
    writeFileSync(info, readFileSync(info, 'utf8').replace(/"sequence": 1,/, ''));
    assert.equal(await readBackup(l, first.name), null);
});

test('a crash loop is seen while systemctl start still waits, and during the health wait', async () => {
    let state = 'activating';
    let release: ((r: Result) => void) | null = null;
    const calls: string[] = [];
    const sc: Systemctl = async (...args) => {
        calls.push(args.join(' '));
        if (args[0] === 'start') return new Promise<Result>((resolve) => { release = resolve; });
        if (args[0] === 'show') return { code: 0, stdout: `${state}\n`, stderr: '' };
        return { code: 1, stdout: '', stderr: '' };
    };
    const pending = startWatched(sc, 20);
    await new Promise((r) => setTimeout(r, 70));
    state = 'auto-restart';
    assert.match((await pending) ?? '', /itemlogistics\.service ended and systemd restarts it again and again/);
    release!({ code: 1, stdout: '', stderr: 'canceled' });

    // A start that returns at once asks nothing more.
    calls.length = 0;
    const quick: Systemctl = async (...args) => {
        calls.push(args.join(' '));
        return { code: 0, stdout: '', stderr: '' };
    };
    assert.equal(await startWatched(quick, 20), null);
    await new Promise((r) => setTimeout(r, 60));
    assert.deepEqual(calls, ['start itemlogistics']);

    state = 'auto-restart-queued';
    assert.match((await waitHealthy(sc, { port: 1, timeoutMs: 60_000, intervalMs: 20 })) ?? '', /restarts it again and again/);
});

test('Ctrl-C or a hangup at the terminal does not reach systemctl: it runs in its own process group', async () => {
    const { root, l } = makeRoot(dir);
    const flag = join(root, 'started-systemctl'), go = join(root, 'go-on');
    writeFileSync(l.tool('systemctl'), `#!/bin/sh\nPATH=/usr/bin:/bin\ntouch '${flag}'\ni=0; while [ ! -e '${go}' ] && [ $i -lt 1200 ]; do sleep 0.1; i=$((i+1)); done\nexit 0\n`, { mode: 0o755 });
    const script = join(root, 'start.mjs');
    const url = (p: string) => JSON.stringify(pathToFileURL(join(import.meta.dirname, p)).href);
    writeFileSync(script, `import { startService, systemctl } from ${url('../src/update/service.ts')};
import { layout } from ${url('../src/update/paths.ts')};
for (const s of ['SIGINT', 'SIGHUP']) process.on(s, () => console.log('ignored', s));
try { await startService(systemctl(layout(process.argv[2]))); console.log('started'); }
catch (error) { console.log('failed:', error.message); process.exitCode = 1; }
`);
    // The child leads a process group of its own, as the updater does at the terminal; the signals go to the group.
    const child = spawn(process.execPath, [script, root], { detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    child.stdout.on('data', (chunk) => { out += chunk; });
    child.stderr.on('data', (chunk) => { out += chunk; });
    const exited = new Promise<number | null>((resolve) => child.on('exit', resolve));
    await until(() => existsSync(flag));
    // The stand-in systemctl runs until both signals have come
    for (const signal of ['SIGINT', 'SIGHUP'] as const) {
        process.kill(-child.pid!, signal);
        await until(() => out.includes(`ignored ${signal}`));
    }
    writeFileSync(go, '');
    assert.equal(await exited, 0, out);
    assert.match(out, /^started$/m);
});
