// An update as a program calls it that is not the command line (applyPackage in apply.ts, docs/offline-updates.md,
// section 4.4): every refusal has a name, the two places before and after the stop where a caller may refuse, a version
// that failed is remembered, and the processes of a user (app-processes.ts).
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import {
    existsSync, mkdirSync, readdirSync, readFileSync, readlinkSync, rmSync, statSync, symlinkSync, writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { appProcesses, uidsIn } from '../src/update/app-processes.ts';
import { apply, applyPackage, type ApplyOptions, type UpdateFiles } from '../src/update/apply.ts';
import { run } from '../src/update/cli.ts';
import { LockBusy, takeLock } from '../src/update/lock.ts';
import { Log } from '../src/update/log.ts';
import { layout, type Layout } from '../src/update/paths.ts';
import { packageFile, SPACE_MARGIN } from '../src/update/staging.ts';
import { RunState } from '../src/update/state.ts';
import type { Env, Outcome } from '../src/update/steps.ts';
import { refusalOf, UpdateRefused, type Refusal } from '../src/update/verify.ts';
import { changed, newKey, signed, trust, workFolder } from './update-helpers.ts';
import {
    DB, fakeService, healthAnswer, healthServer, makeRoot, migrated, NEW, NEWER, OLD, releaseEntries, releaseFiles, WAL,
    writeSignedPackage, type Built, type FakeService,
} from './update-root.ts';

const dir = workFolder();
const key = newKey('test-refusals');
const keys = trust([key, 'test']);
let active: { l: Layout; fake: FakeService } | undefined;
const { port, server } = await healthServer(() => (active ? healthAnswer(active.l, active.fake) : 'Unhealthy'));
after(() => server.close());

interface Caller {
    readonly l: Layout;
    readonly fake: FakeService;
    readonly env: Env;
    readonly state: RunState;
    readonly err: string[];
}

/** A caller that is not cli.ts: it makes the Env itself. */
function caller(more: Partial<Env> = {}): Caller {
    const { l } = makeRoot(dir);
    const fake = fakeService(l, port);
    active = { l, fake };
    const err: string[] = [];
    const state = new RunState(l, 'apply');
    const env: Env = {
        l, keys, sc: fake.sc, log: new Log({ out: () => {}, err: (line) => err.push(line) }), selftest: async () => true,
        record: (step, detail) => state.write(step, detail), ...more,
    };
    return { l, fake, env, state, err };
}

const files = (built: Built): UpdateFiles => ({ sigFile: readFileSync(built.sigPath, 'utf8'), tarball: packageFile(built.path) });
const good = writeSignedPackage(join(dir, 'stick'), NEW, key);
const stops = (fake: FakeService) => fake.calls.filter((c) => /^(stop|start)/.test(c));
const only = (refusal: Refusal): Refusal => JSON.parse(JSON.stringify(refusal)) as Refusal;

/** The refusal body ends with. */
async function refusedBy(body: Promise<unknown>): Promise<UpdateRefused> {
    const error = await body.then(() => assert.fail('it was not refused'), (e: unknown) => e);
    assert.ok(error instanceof UpdateRefused, String(error));
    return error;
}

/** Nothing was stopped, switched or left behind. */
function untouched({ l, fake }: Caller): void {
    assert.deepEqual(stops(fake), []);
    assert.equal(readlinkSync(l.current), `releases/${OLD}`);
    assert.deepEqual(readdirSync(l.releases), [OLD]);
    assert.deepEqual(readdirSync(l.staging), []);
    assert.deepEqual(readdirSync(l.backups), []);
}

test('every refusal before the stop has its name', async () => {
    const other = newKey('test-other');
    const manifest = (change: Parameters<typeof changed>[1]): UpdateFiles =>
        ({ sigFile: signed(changed(good.manifest, change), key), tarball: packageFile(good.path) });
    const tampered = join(dir, 'tampered.tar.gz');
    const bytes = readFileSync(good.path);
    bytes[bytes.length - 5]! ^= 1;
    writeFileSync(tampered, bytes);
    const link = join(dir, 'link.tar.gz');
    symlinkSync(good.path, link);
    const without = releaseFiles(NEW);
    delete without['node/server.mjs'];

    const cases: [string, UpdateFiles, Refusal, number][] = [
        ['not JSON', { ...files(good), sigFile: 'x' }, { code: 'signature' }, 1],
        ['a key not trusted', files(writeSignedPackage(join(dir, 'other'), NEW, other)), { code: 'signature' }, 2],
        ['another product', manifest((m) => { (m as { product: string }).product = 'other'; }), { code: 'signature' }, 3],
        ['the same version', files(writeSignedPackage(join(dir, 'same'), OLD, key)), { code: 'older' }, 4],
        ['an older version', files(writeSignedPackage(join(dir, 'older'), '26.1230.1000-il', key)), { code: 'older' }, 4],
        ['needs a newer one', files(writeSignedPackage(join(dir, 'far'), NEWER, key, { minFromVersion: '27.0110.0000-il' })), { code: 'older' }, 4],
        ['no such package', { ...files(good), tarball: packageFile(join(dir, 'missing')) }, { code: 'package' }, 5],
        ['a link', { ...files(good), tarball: packageFile(link) }, { code: 'package' }, 5],
        ['another size', { ...files(good), tarball: packageFile(good.sigPath) }, { code: 'package' }, 5],
        ['changed bytes', { ...files(good), tarball: packageFile(tampered) }, { code: 'package' }, 5],
        ['a release without its server', files(writeSignedPackage(join(dir, 'without'), NEW, key, { entries: releaseEntries(without) })), { code: 'package' }, 6],
    ];
    for (const [what, update, refusal, step] of cases) {
        const t = caller();
        const error = await refusedBy(applyPackage(t.env, update));
        assert.deepEqual([only(refusalOf(error)), error.step], [refusal, step], `${what}: ${error.message}`);
        untouched(t);
        assert.equal(existsSync(t.l.failedFile), false, `${what}: a refused version is not a failed one`);
    }
    const none = caller();
    rmSync(none.l.current);
    assert.equal((await refusedBy(applyPackage(none.env, files(good)))).code, 'older');
});

test('too little space: named, with the two numbers of the message, and the package is not opened', async () => {
    const t = caller({ fs: { device: async () => 1, free: async () => 10 * 1024 * 1024 } });
    let opened = 0;
    const error = await refusedBy(applyPackage(t.env, {
        ...files(good), tarball: { name: 'the package', open: () => { opened++; return packageFile(good.path).open(); } },
    }));
    assert.equal(error.code, 'space');
    assert.equal(error.freeMb, 10);
    assert.ok(error.needMb! >= SPACE_MARGIN / 1024 / 1024);
    assert.match(error.message, new RegExp(`: it needs ${error.needMb} MB \\(.*\\), 10 MB are free$`));
    assert.equal(opened, 0);
    untouched(t);
});

test('an open run, an invalid record of one, a busy lock and an install.sh that runs have their names', async () => {
    const t = caller();
    writeFileSync(t.l.stateFile, `${JSON.stringify({ format: 1, command: 'apply', step: 'verify', from: OLD, to: NEW, set: null })}\n`);
    const before = readFileSync(t.l.stateFile);
    // Told before anything about the files: also the terminal's way, whose signature file is not there. One after the other: a refusal
    // that comes while the other call is waited for counts as an error of the test, which goes on beside the next one then.
    for (const body of [() => applyPackage(t.env, { ...files(good), sigFile: 'x' }), () => apply(t.env, 'none', 'none.sig.json')]) {
        const error = await refusedBy(body());
        assert.deepEqual([error.code, error.step], ['open', 0]);
        assert.match(error.message, /an earlier apply .* did not end/);
    }
    assert.deepEqual(readFileSync(t.l.stateFile), before);
    // So is a missing install.
    const none = caller();
    rmSync(none.l.current);
    assert.match((await refusedBy(apply(none.env, 'none', 'none.sig.json'))).message, /^no installed ItemLogistics found/);

    writeFileSync(t.l.stateFile, '{}');
    assert.equal((await refusedBy(applyPackage(t.env, files(good)))).code, 'open');
    untouched(t);

    const { l } = makeRoot(dir);
    mkdirSync(join(l.proc, '4243'), { recursive: true });
    const program = (...args: string[]) => writeFileSync(join(l.proc, '4243', 'cmdline'), args.map((a) => `${a}\0`).join(''));
    program('node', '/opt/itemlogistics/updater/node/update.mjs', 'apply');
    writeFileSync(l.lockFile, '4243 apply\n');
    const held = await refusedBy(takeLock(l, 'apply', () => {}));
    assert.ok(held instanceof LockBusy);
    assert.equal(held.code, 'busy');
    program('sh', '/root/app/system/install.sh');
    const installer = await refusedBy(takeLock(l, 'apply', () => {}));
    assert.ok(!(installer instanceof LockBusy));
    assert.equal(installer.code, 'busy');
});

test('a version that failed here is remembered for every caller, refused by its name, and forgotten once it runs', async () => {
    const t = caller();
    t.fake.unhealthy.add(NEW);
    const again = async (options?: ApplyOptions): Promise<Outcome> => {
        const outcome = await applyPackage(t.env, files(good), options);
        await t.state.clear();
        return outcome;
    };
    assert.equal((await again()).result, 'rolled-back');
    const failed = () => (JSON.parse(readFileSync(t.l.failedFile, 'utf8')) as { failed: { version: string; result: string }[] }).failed
        .map((f) => [f.version, f.result]);
    assert.deepEqual(failed(), [[NEW, 'rolled-back']]);
    t.fake.calls.length = 0;
    const error = await refusedBy(again());
    assert.deepEqual([error.code, error.step], ['failed-before', 4]);
    assert.deepEqual(stops(t.fake), []);
    t.fake.unhealthy.clear();
    assert.equal((await again({ reinstall: true })).result, 'updated');
    assert.deepEqual(failed(), []);
});

test('a damaged database: refused by its name after the stop; status.json gets no new field', async () => {
    const t = caller();
    writeFileSync(join(t.l.data, 'inventory.db'), Buffer.concat([DB.subarray(0, 4096), Buffer.alloc(DB.length - 4096, 0x55)]));
    rmSync(join(t.l.data, 'inventory.db-wal'));
    const outcome = await applyPackage(t.env, files(good));
    assert.equal(outcome.result, 'refused', outcome.message);
    assert.deepEqual(only(outcome.refusal!), { code: 'database' });
    assert.match(outcome.message, /^refused: the copy of the database fails PRAGMA integrity_check .*; nothing was switched, 27\.0101\.1200-il runs again$/);
    assert.equal(t.fake.active, true);
    assert.equal(existsSync(t.l.failedFile), false);
    await t.state.clear();

    const argv = ['apply', good.path];
    assert.equal(await run(argv, { keys, root: t.l.root, systemctl: t.fake.sc, io: { out: () => {}, err: () => {} }, selftest: async () => true }), 1);
    const kept = () => Object.keys(JSON.parse(readFileSync(t.l.statusFile, 'utf8')) as object);
    assert.deepEqual(kept(), ['command', 'result', 'from', 'to', 'backup', 'message', 'started', 'finished', 'log', 'certificates']);
    const full = { device: async () => 1, free: async () => 1000 };
    assert.equal(await run(argv, { keys, root: t.l.root, systemctl: t.fake.sc, fs: full, io: { out: () => {}, err: () => {} } }), 1);
    assert.deepEqual(kept(), ['command', 'result', 'message', 'started', 'finished', 'log', 'certificates']);
});

test('beforeStop comes last before the stop; a refusal there leaves the app running and nothing behind', async () => {
    const seen: unknown[] = [];
    const t: Caller = caller({
        protect: () => seen.push('protect'),
        beforeStop: async () => {
            seen.push(t.state.step, stops(t.fake), existsSync(t.l.incoming(NEW)));
            throw new UpdateRefused(0, 'the caller says no', { code: 'busy' });
        },
    });
    const error = await refusedBy(applyPackage(t.env, files(good)));
    assert.deepEqual([error.message, error.code], ['the caller says no', 'busy']);
    assert.deepEqual(seen, ['unpack', [], true], 'called once, with the release unpacked, before protect');
    assert.equal(t.fake.active, true);
    untouched(t);
});

test('afterStop comes right after the stop, before the data; a refusal there starts the old release again', async () => {
    const seen: unknown[] = [];
    const t: Caller = caller({
        afterStop: async () => {
            seen.push(t.state.step, stops(t.fake), t.fake.active, readdirSync(t.l.backups));
            throw new UpdateRefused(0, 'something still runs', { code: 'busy' });
        },
    });
    const data = () => readdirSync(t.l.data).map((name) => [name, statSync(join(t.l.data, name), { bigint: true }).ctimeNs]);
    const before = data();
    const outcome = await applyPackage(t.env, files(good));
    assert.deepEqual(seen, ['stop', ['stop itemlogistics'], false, []],
        'recorded as stopped: a resume must not say that the app ran on, nor let it start');
    assert.equal(outcome.result, 'refused');
    assert.deepEqual(only(outcome.refusal!), { code: 'busy' });
    assert.equal(outcome.message, `refused: something still runs; nothing was switched, ${OLD} runs again`);
    assert.equal(outcome.backup, undefined);
    assert.equal(t.fake.active, true, 'the old release runs');
    assert.equal(stops(t.fake).at(-1), 'start itemlogistics');
    assert.equal(readlinkSync(t.l.current), `releases/${OLD}`);
    assert.deepEqual(readdirSync(t.l.releases), [OLD]);
    assert.deepEqual(readdirSync(t.l.backups), []);
    assert.deepEqual(data(), before, 'the data folder is untouched');
    assert.equal(existsSync(t.l.failedFile), false);
});

test('both places without a refusal: the update goes through, each called once', async () => {
    const seen: string[] = [];
    const t = caller({ beforeStop: async () => void seen.push('before'), afterStop: async () => void seen.push('after') });
    t.fake.onStart = (v) => {
        writeFileSync(join(t.l.data, 'inventory.db'), migrated(v));
        rmSync(join(t.l.data, 'inventory.db-wal'), { force: true });
    };
    const outcome = await applyPackage(t.env, files(good));
    assert.equal(outcome.result, 'updated', t.err.join('\n'));
    assert.equal(outcome.refusal, undefined);
    assert.deepEqual(seen, ['before', 'after']);
    const [set] = readdirSync(t.l.backups);
    assert.deepEqual(readFileSync(join(t.l.backups, set!, 'inventory.db-wal')), WAL);
});

/** One process, or one thread, in a made-up /proc. */
function addProcess(l: Layout, path: string, state: string, uids: string): void {
    mkdirSync(join(l.proc, path), { recursive: true });
    writeFileSync(join(l.proc, path, 'status'), `Name:\tUid: 990\nState:\t${state}\nUid:\t${uids.replaceAll(' ', '\t')}\nGid:\t990\t990\t990\t990\n`);
}

test('the processes of a user: at any place of the line Uid; ended ones do not count', async () => {
    const { l } = makeRoot(dir);
    const add = (path: string, state: string, uids: string) => addProcess(l, path, state, uids);
    for (const [i, uids] of ['990 0 0 0', '0 990 0 0', '0 0 990 0', '0 0 0 990'].entries()) add(String(100 + i), 'S (sleeping)', uids);
    add('200', 'R (running)', '0 0 0 0');
    add('201', 'R (running)', '1990 9901 99 1990');
    add('202', 'Z (zombie)', '990 990 990 990');
    add('202/task/202', 'Z (zombie)', '990 990 990 990');
    add('203', 'X (dead)', '990 990 990 990');
    add('203/task/203', 'X (dead)', '990 990 990 990');
    add('204', 'D (disk sleep)', '990 990 990 990');
    add('self', 'R (running)', '990 990 990 990');
    // The first thread ended, another one runs: the process is not gone.
    add('206', 'Z (zombie)', '990 990 990 990');
    add('206/task/206', 'Z (zombie)', '990 990 990 990');
    add('206/task/207', 'S (sleeping)', '990 990 990 990');
    add('208', 'Z (zombie)', '990 990 990 990');
    add('208/task/208', 'Z (zombie)', '990 990 990 990');
    assert.deepEqual(await appProcesses(l, 990), [100, 101, 102, 103, 204, 206]);
    assert.deepEqual(await appProcesses(l, 991), []);
    assert.deepEqual(uidsIn(''), []);
    // Ended ones that nobody cleared away stay in the list for good: they do not count either.
    for (const id of ['100', '101', '102', '103', '204', '206']) rmSync(join(l.proc, id), { recursive: true });
    assert.deepEqual(await appProcesses(l, 990), []);

    // Something that cannot be read is an error, never "nobody is left".
    mkdirSync(join(l.proc, '300', 'status'), { recursive: true });
    await assert.rejects(appProcesses(l, 990), /EISDIR/);
    rmSync(l.proc, { recursive: true });
    await assert.rejects(appProcesses(l, 990), /ENOENT/);
});

test('the processes of a user: one that starts another and ends while the list is read is not overlooked', async () => {
    const ALL = '990 990 990 990';
    /** A /proc that changes at the n-th use of its path: use 1 reads the list, every one after it a process of the list. */
    const changing = (change: (l: Layout, use: number) => void): Layout => {
        const { l } = makeRoot(dir);
        mkdirSync(l.proc, { recursive: true });
        const path = l.proc;
        let use = 0;
        change(l, use);
        return { ...l, get proc() { change(l, ++use); return path; } };
    };
    const gone = (l: Layout, id: number) => rmSync(join(l.proc, String(id)), { recursive: true });

    // Each one is gone at its turn and has started the next: use 1 list, 2 process 100, 3 list, 4 process 101 ...
    const chain = (length: number) => changing((l, use) => {
        const id = 99 + use / 2;
        if (use === 0) return addProcess(l, '100', 'S (sleeping)', ALL);
        if (use % 2 || id - 99 >= length) return;
        gone(l, id);
        addProcess(l, String(id + 1), 'S (sleeping)', ALL);
    });
    assert.deepEqual(await appProcesses(chain(2), 990), [101]);
    assert.deepEqual(await appProcesses(chain(6), 990), [105]);
    assert.notDeepEqual(await appProcesses(chain(Infinity), 990), [], 'it never gets quiet: something may be left');

    // The old one is still there, but ended.
    assert.deepEqual(await appProcesses(changing((l, use) => {
        if (use === 0) addProcess(l, '100', 'S (sleeping)', ALL);
        if (use === 2) for (const [id, state] of [['100', 'Z (zombie)'], ['101', 'S (sleeping)']] as const) addProcess(l, id, state, ALL);
    }), 990), [101]);
    // The same with threads: the listed one is gone at its turn.
    assert.deepEqual(await appProcesses(changing((l, use) => {
        if (use === 0) {
            addProcess(l, '100', 'Z (zombie)', ALL);
            mkdirSync(join(l.proc, '100/task/101'), { recursive: true });
        }
        if (use === 3) {
            rmSync(join(l.proc, '100/task/101'), { recursive: true });
            addProcess(l, '100/task/102', 'S (sleeping)', ALL);
        }
    }), 990), [100]);
    assert.deepEqual(await appProcesses(changing((l, use) => {
        if (use === 0) addProcess(l, '100', 'Z (zombie)', ALL);
        if (use === 0) addProcess(l, '100/task/101', 'Z (zombie)', ALL);
        if (use === 3) rmSync(join(l.proc, '100/task/101'), { recursive: true });
    }), 990), [], 'its last thread ended too');
    // The numbers started again: the list has neither the old one, which ended, nor the new one with a low number.
    assert.deepEqual(await appProcesses(changing((l, use) => {
        if (use === 0) addProcess(l, '500', 'S (sleeping)', '0 0 0 0');
        if (use === 2) addProcess(l, '101', 'S (sleeping)', ALL);
    }), 990), [101]);
    // One that ended and started nothing: nobody is left.
    assert.deepEqual(await appProcesses(changing((l, use) => {
        if (use === 0) addProcess(l, '100', 'S (sleeping)', ALL);
        if (use === 2) gone(l, 100);
    }), 990), []);
});

test('the processes of a user in the real /proc: a child is there until it ended', async (t) => {
    const real = layout('/');
    const uid = process.getuid!();
    const child = spawn(process.execPath, ['-e', 'process.stdin.resume()'], { stdio: ['pipe', 'ignore', 'inherit'] });
    t.after(() => child.kill());
    await once(child, 'spawn');
    const listed = await appProcesses(real, uid);
    assert.ok(listed.includes(process.pid));
    assert.ok(listed.includes(child.pid!));
    child.stdin.end();
    await once(child, 'exit');
    assert.ok(!(await appProcesses(real, uid)).includes(child.pid!));
});
