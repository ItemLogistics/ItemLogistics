// state.json, the failed-version memory with --reinstall, the full backup set (the rest of the data folder and ca/,
// links skipped), the integrity check of the database copy and prune with an open run (docs/offline-updates.md,
// sections 4.4 and 5). apply runs in-process against a root folder with a stand-in for systemctl and a real /health
// server on a free port.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import {
    existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, readlinkSync, rmSync, statSync, symlinkSync, writeFileSync,
} from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { readBackup, restoreData, takeBackup } from '../src/update/backup.ts';
import { run } from '../src/update/cli.ts';
import { copyHashed, writeAll } from '../src/update/files.ts';
import { layout, type Layout } from '../src/update/paths.ts';
import { prune } from '../src/update/prune.ts';
import { parseState, readState, refuseOpen, RunState, StateInvalid, stateText, type RunRecord } from '../src/update/state.ts';
import { UpdateRefused } from '../src/update/verify.ts';
import { Log } from '../src/update/log.ts';
import { newKey, oneByteWrites, quiet, trust, workFolder } from './update-helpers.ts';
import {
    DATA_FILES, DB, fakeService, healthAnswer, healthServer, installRelease, makeRoot, NEW, NEWER, NOT_SAVED, OLD,
    releaseFiles, WAL, writeSignedPackage, type FakeService,
} from './update-root.ts';

const dir = workFolder();
const key = newKey('test-state');
let active: { l: Layout; fake: FakeService } | undefined;
const { port, server } = await healthServer(() => (active ? healthAnswer(active.l, active.fake) : 'Unhealthy'));
after(() => server.close());
const good = writeSignedPackage(join(dir, 'stick'), NEW, key);

function setup(version = OLD) {
    const { l } = makeRoot(dir, version);
    const fake = fakeService(l, port);
    active = { l, fake };
    const out: string[] = [];
    const err: string[] = [];
    return {
        l, fake, out, err,
        run: (...argv: string[]) => run(argv, {
            keys: trust([key, 'test']), root: l.root, systemctl: fake.sc,
            io: { out: (line) => out.push(line), err: (line) => err.push(line) }, selftest: async () => true,
        }),
    };
}
const status = (l: Layout) => JSON.parse(readFileSync(l.statusFile, 'utf8')) as { result: string; message: string };
const invalid = (pattern: RegExp) => (error: unknown) => error instanceof StateInvalid && pattern.test(error.message);

test('state.json: written whole at each step (0600, no temporary file left), read back strictly, removed at the end', async () => {
    const { l } = makeRoot(dir);
    const state = new RunState(l, 'apply');
    await assert.rejects(state.write('verify', {}), /recorded before the versions were known/);
    await state.write('verify', { from: OLD, to: NEW });
    await state.write('backup', { set: `${OLD}-to-${NEW}-20270115T093000Z` });
    await state.write('switch', { current: NEW });
    const text = readFileSync(l.stateFile, 'utf8');
    assert.equal(text, `{"format":1,"command":"apply","step":"switch","from":"${OLD}","to":"${NEW}","set":"${OLD}-to-${NEW}-20270115T093000Z"}\n`);
    assert.equal(statSync(l.stateFile).mode & 0o777, 0o600);
    assert.deepEqual(readdirSync(l.state).filter((n) => n.includes('state.json')), ['state.json']);
    assert.deepEqual(await readState(l), parseState(l, text));
    await assert.rejects(refuseOpen(l), (e: unknown) => e instanceof UpdateRefused && /an earlier apply .* did not end \(it stopped after the step switch\)/.test(e.message));
    await state.clear();
    assert.equal(existsSync(l.stateFile), false);
    assert.equal(await readState(l), null);
});

test('state.json: anything but the exact record is refused with what to do by hand', async () => {
    const { l } = makeRoot(dir);
    const ok: RunRecord = { format: 1, command: 'apply', step: 'start', from: OLD, to: NEW, set: `${OLD}-to-${NEW}-20270115T093000Z` };
    assert.deepEqual(parseState(l, stateText(ok)), ok);
    const bad: [string, RegExp][] = [
        ['not json', /not JSON/],
        ['[]', /not a JSON object/],
        [JSON.stringify({ ...ok, extra: 1 }), /its fields are/],
        [JSON.stringify({ ...ok, format: 2 }), /format 2/],
        [JSON.stringify({ ...ok, command: 'run' }), /an unknown command/],
        [JSON.stringify({ ...ok, step: 'rm -rf' }), /an unknown step/],
        [JSON.stringify({ ...ok, from: '../../etc' }), /from or to is not a version/],
        [JSON.stringify({ ...ok, set: `${OLD}-to-${NEW}-20270115T093000Z/../../x` }), /the backup set is not one of this run/],
        [JSON.stringify({ ...ok, set: `${NEW}-to-${OLD}-20270115T093000Z` }), /the backup set is not one of this run/],
        [JSON.stringify({ ...ok, set: null }), /the step start without a backup set/],
    ];
    for (const [text, why] of bad) {
        assert.throws(() => parseState(l, text), invalid(why), text);
        writeFileSync(l.stateFile, text);
        await assert.rejects(readState(l), invalid(/By hand: read the newest run log/));
    }
    rmSync(l.stateFile);
    symlinkSync(join(dir, 'elsewhere.json'), l.stateFile);
    await assert.rejects(readState(l), invalid(/a symbolic link/));
});

test('a version that was rolled back is refused until --reinstall; status shows it; an installed one is forgotten', async () => {
    const t = setup();
    t.fake.unhealthy.add(NEW);
    assert.equal(await t.run('apply', good.path), 1);
    assert.equal(status(t.l).result, 'rolled-back');
    assert.equal(readFileSync(t.l.resumeUnitFile, 'utf8'), releaseFiles(OLD)['system/itemlogistics-update-resume.service']![0], 'the units went back');
    t.err.length = 0;
    t.fake.calls.length = 0;
    assert.equal(await t.run('apply', good.path), 1);
    assert.match(t.err.join('\n'), /refused \(check 4 of 6\): 1\.10\.0 was installed here before and was rolled back \(.*\); to try it again: itemlogistics-update apply --reinstall/);
    assert.deepEqual(t.fake.calls.filter((c) => /^(stop|start)/.test(c)), [], 'nothing was stopped');
    t.out.length = 0;
    await t.run('status');
    assert.match(t.out.join('\n'), /^failed: {4}1\.10\.0 \(rolled-back, .*\); apply refuses these until --reinstall$/m);

    t.fake.unhealthy.clear();
    assert.equal(await t.run('apply', '--reinstall', good.path), 0, t.err.join('\n'));
    assert.equal(readlinkSync(t.l.current), `releases/${NEW}`);
    assert.deepEqual(JSON.parse(readFileSync(t.l.failedFile, 'utf8')).failed, []);
    assert.equal(existsSync(t.l.stateFile), false);

    // An entry counts for its own version only.
    const at = '2027-01-20T00:00:00.000Z';
    writeFileSync(t.l.failedFile, JSON.stringify({ format: 1, failed: [
        { version: OLD, result: 'failed', at }, { version: NEWER, result: 'rolled-back', at }] }));
    const newer = writeSignedPackage(join(dir, 'newer'), NEWER, key).path;
    t.err.length = 0;
    t.out.length = 0;
    assert.equal(await t.run('apply', newer), 1);
    assert.match(t.err.join('\n'), /check 4 of 6\): 1\.11\.0 was installed here before and was rolled back/);
    await t.run('status');
    assert.match(t.out.join('\n'), /^failed: {4}1\.9\.0 \(failed, .*\), 1\.11\.0 \(rolled-back, .*\)/m);

    for (const failed of [[{ version: 'x' }], [{ version: '26.1223.2006-il', result: 'failed', at }, { version: NEWER, result: 'rolled-back', at }]]) {
        writeFileSync(t.l.failedFile, JSON.stringify({ format: 1, failed }));
        t.err.length = 0;
        assert.equal(await t.run('apply', newer), 1);
        assert.match(t.err.join('\n'), /failed-versions\.json is not valid; check it, or remove it/);
    }
});

test('--reinstall of the installed version puts the package\'s copy in place; the old copy is gone afterwards', async () => {
    const t = setup(NEW);
    writeFileSync(join(t.l.release(NEW), 'node/server.mjs'), 'damaged');
    assert.equal(await t.run('apply', good.path), 1, 'the same version without --reinstall');
    assert.match(t.err.join('\n'), /check 4 of 6\): 1\.10\.0 is already installed/);
    assert.equal(await t.run('apply', '--reinstall', good.path), 0, t.err.join('\n'));
    assert.equal(readFileSync(join(t.l.release(NEW), 'node/server.mjs'), 'utf8'), releaseFiles(NEW)['node/server.mjs']![0]);
    assert.deepEqual(readdirSync(t.l.releases), [NEW]);
    assert.deepEqual(readFileSync(join(t.l.data, 'inventory.db')), DB);
});

test('the backup set holds the rest of the data and ca/, skips links, and a restore brings it all back', async () => {
    const { l } = makeRoot(dir);
    const outside = join(dir, 'outside-secret');
    writeFileSync(outside, 'root\'s secret');
    symlinkSync(outside, join(l.data, 'evil'));
    symlinkSync('/etc', join(l.data, 'keys', 'etc'));
    const set = await takeBackup(l, OLD, NEW);
    assert.deepEqual(set.info.data.map((e) => `${e.type} ${e.path}`), ['file https.pfx', 'dir keys', 'file keys/key-1.xml', 'file local-api.key',
        'dir tools', 'file tools/helper']);
    assert.deepEqual(set.info.ca.map((e) => e.path), ['ca.key']);
    assert.deepEqual(set.info.skipped, ['data/evil (a symbolic link, not followed)', 'data/keys/etc (a symbolic link, not followed)']);
    for (const path of Object.keys(NOT_SAVED)) assert.equal(existsSync(join(set.dir, 'data', path)), false, path);
    assert.equal(statSync(join(set.dir, 'data/https.pfx')).mode & 0o777, 0o600);
    assert.deepEqual((await readBackup(l, set.name))?.info.data, set.info.data);

    // The new version changes everything; a link is planted where a saved file was, a file where the folder was.
    writeFileSync(join(l.data, 'https.pfx'), 'a new certificate', { mode: 0o644 });
    rmSync(join(l.data, 'keys'), { recursive: true });
    writeFileSync(join(l.data, 'keys'), 'not a folder');
    rmSync(join(l.data, 'local-api.key'));
    symlinkSync(outside, join(l.data, 'local-api.key'));
    writeFileSync(join(l.ca, 'ca.key'), 'another CA key');
    writeFileSync(join(l.data, 'inventory.db'), 'changed');
    await restoreData(l, set, quiet);
    await restoreData(l, set, quiet);
    for (const [path, content] of Object.entries(DATA_FILES)) assert.equal(readFileSync(join(l.data, path), 'utf8'), content, path);
    assert.equal(statSync(join(l.data, 'https.pfx')).mode & 0o777, 0o600, 'the mode it had');
    assert.equal(lstatSync(join(l.data, 'local-api.key')).isFile(), true, 'the planted link was replaced, not followed');
    assert.equal(readFileSync(outside, 'utf8'), 'root\'s secret');
    assert.equal(readFileSync(join(l.ca, 'ca.key'), 'utf8'), 'the CA key');
    assert.deepEqual(readFileSync(join(l.data, 'inventory.db')), DB);
    assert.equal(readlinkSync(join(l.data, 'evil')), outside, 'a link that was skipped is left alone');
    assert.deepEqual(readdirSync(l.data).filter((n) => n.endsWith('.restore')), []);

    // A set whose saved data lost its bytes is refused before anything is put back.
    writeFileSync(join(set.dir, 'data/keys/key-1.xml'), 'tampered');
    writeFileSync(join(l.data, 'https.pfx'), 'kept');
    await assert.rejects(restoreData(l, set, quiet), /damaged: data\/keys\/key-1\.xml does not have the bytes it had/);
    assert.equal(readFileSync(join(l.data, 'https.pfx'), 'utf8'), 'kept');
});

test('a write that takes less than it was given goes on with the rest; one that takes nothing is an error', async () => {
    const got: number[] = [];
    const handle = (most: number) => ({
        write: async (bytes: Uint8Array, offset: number, length: number) => {
            const part = bytes.subarray(offset, offset + Math.min(most, length));
            got.push(...part);
            return { bytesWritten: part.length, buffer: bytes };
        },
    }) as unknown as Parameters<typeof writeAll>[0];
    await writeAll(handle(3), Buffer.from('abcdefgh').subarray(1));
    assert.equal(Buffer.from(got).toString(), 'bcdefgh');
    await writeAll(handle(0), Buffer.alloc(0));
    await assert.rejects(writeAll(handle(0), Buffer.from('x')), /nothing more could be written after 0 of 1 bytes/);

    const to = join(dir, 'copied');
    await oneByteWrites(join(dir, 'probe'), async () => {
        assert.deepEqual(await copyHashed(good.path, to, 0o600),
            { size: statSync(good.path).size, sha256: createHash('sha256').update(readFileSync(good.path)).digest('hex') });
    });
    assert.deepEqual(readFileSync(to), readFileSync(good.path));
});

test('a second set of the same versions in the same second gets the next free second in its name', async () => {
    const { l } = makeRoot(dir);
    const now = new Date('2027-01-15T09:30:00Z');
    const first = await takeBackup(l, OLD, NEW, now);
    const second = await takeBackup(l, OLD, NEW, now);
    assert.equal(first.name, `${OLD}-to-${NEW}-20270115T093000Z`);
    assert.equal(second.name, `${OLD}-to-${NEW}-20270115T093001Z`);
    assert.equal(second.info.sequence, first.info.sequence + 1);
});

test('a failed update puts the rest of the data back too, and reports a planted link it skipped', async () => {
    const t = setup();
    symlinkSync('/etc/shadow', join(t.l.data, 'shadow'));
    t.fake.onStart = (v) => {
        if (v === NEW) writeFileSync(join(t.l.data, 'https.pfx'), 'written by the new version');
    };
    t.fake.unhealthy.add(NEW);
    assert.equal(await t.run('apply', good.path), 1);
    assert.equal(readFileSync(join(t.l.data, 'https.pfx'), 'utf8'), DATA_FILES['https.pfx']);
    assert.match(t.err.join('\n'), /not in the backup set: data\/shadow \(a symbolic link, not followed\)/);
    t.out.length = 0;
    await t.run('status');
    assert.match(t.out.join('\n'), /skipped: data\/shadow \(a symbolic link, not followed\)/);
});

test('a database copy that fails its integrity check refuses the update before the switch; the old version runs again', async () => {
    const t = setup();
    const broken = Buffer.from(DB);
    broken.fill(0x5a, 100, 2000);
    writeFileSync(join(t.l.data, 'inventory.db'), broken);
    assert.equal(await t.run('apply', good.path), 1);
    const s = status(t.l);
    assert.equal(s.result, 'refused');
    assert.match(s.message, /^refused: the copy of the database fails PRAGMA integrity_check \(.+\); repair the database before updating; nothing was switched, 1\.9\.0 runs again$/);
    assert.equal(readlinkSync(t.l.current), `releases/${OLD}`);
    assert.deepEqual(readdirSync(t.l.releases), [OLD], 'the new release was not moved into place');
    assert.deepEqual(readFileSync(join(t.l.data, 'inventory.db')), broken);
    assert.deepEqual(readFileSync(join(t.l.data, 'inventory.db-wal')), WAL);
    assert.equal(t.fake.active, true);
    assert.equal(existsSync(t.l.failedFile), false, 'not the version\'s fault');
    assert.equal(existsSync(t.l.stateFile), false);
});

test('prune keeps what an open run names, and its leftovers', async () => {
    const { l } = makeRoot(dir, NEW);
    for (const v of [OLD, '1.1.0']) installRelease(l, v);
    const set = await takeBackup(l, '1.1.0', NEW);
    mkdirSync(l.incoming(NEWER));
    const state = new RunState(l, 'apply');
    await state.write('verify', { from: '1.1.0', to: NEW });
    await state.write('backup', { set: set.name });
    await prune({ l: layout(l.root), log: new Log({ out: () => {}, err: () => {} }) });
    assert.deepEqual(readdirSync(l.releases).sort(), [`.incoming-${NEWER}`, '1.1.0', NEW].sort());
    assert.deepEqual(readdirSync(l.backups), [set.name]);
});

test('a healthy run removes what broken runs left, although its own record is still open while it prunes', async () => {
    const t = setup();
    for (const leftover of [t.l.aside('1.1.0'), t.l.incoming(NEWER), join(t.l.staging, 'junk')]) mkdirSync(leftover);
    assert.equal(await t.run('apply', good.path), 0, t.err.join('\n'));
    assert.deepEqual(readdirSync(t.l.releases).sort(), [OLD, NEW].sort());
    assert.deepEqual(readdirSync(t.l.staging), []);
});

test('resume while another updater holds the lock: the app may start only where that run starts it itself', async () => {
    const t = setup();
    mkdirSync(join(t.l.proc, '4711'));
    writeFileSync(join(t.l.proc, '4711', 'cmdline'), '/opt/itemlogistics/updater/node/node\0/opt/itemlogistics/updater/node/update.mjs\0x\0');
    const cases: [string, RunRecord['step'], number][] = [
        ['apply', 'unpack', 0], ['apply', 'start', 0], ['apply', 'back-done', 0], ['rollback', 'healthy', 0], ['rollback', 'restored', 0],
        ['apply', 'stop', 1], ['apply', 'switch', 1], ['rollback', 'restore', 1], ['apply', 'back', 1], ['prune', 'start', 1],
        ['resume', 'back-done', 1],
    ];
    for (const [holder, step, code] of cases) {
        const text = stateText({ format: 1, command: 'apply', step, from: OLD, to: NEW, set: `${OLD}-to-${NEW}-20270115T093000Z` });
        writeFileSync(t.l.stateFile, text);
        writeFileSync(t.l.lockFile, `4711 ${holder}\n`);
        t.err.length = 0;
        assert.equal(await t.run('resume'), code, `${holder} at ${step}`);
        if (code === 1) assert.match(t.err.join('\n'), new RegExp(`the app must not start now: .*\\(process 4711, ${holder}\\).* at the step ${step}, where files are being changed`));
        assert.equal(readFileSync(t.l.stateFile, 'utf8'), text, 'resume changed nothing');
        assert.deepEqual(t.fake.calls, []);
    }
    rmSync(join(t.l.proc, '4711'), { recursive: true });
});
