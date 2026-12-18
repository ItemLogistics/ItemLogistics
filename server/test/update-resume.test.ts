// Power cuts (docs/offline-updates.md, section 4.4, "Power loss"): the updater runs as a process of its own (a test
// build from the sources), waits after one step (IL_TEST_PAUSE_AT) and is killed there with SIGKILL; then `resume`
// runs, as the resume unit runs it before the app starts. Each branch ends on the old release with the bytes it had,
// or finishes a release that had run healthy; resume never starts the app and never retries the run.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, readlinkSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Layout } from '../src/update/paths.ts';
import { childServer, type Server } from './update-child.ts';
import { newKey, workFolder } from './update-helpers.ts';
import {
    DATA_FILES, DB, healthServer, lastRow, makeRoot, migrated, NEW, OLD, releaseFiles, WAL, writeSignedPackage,
} from './update-root.ts';

const dir = workFolder();
const key = newKey('test-resume');
let active: Server | undefined;
const { port, server } = await healthServer(() => (active?.active() ? 'Healthy' : 'Unhealthy'));
after(() => server.close());
const good = writeSignedPackage(join(dir, 'stick'), NEW, key);

function setup(): Server {
    const { l } = makeRoot(dir);
    const s = childServer(l, dir, key, port);
    s.mark(`migrate-${NEW}`, migrated(NEW));
    active = s;
    return s;
}

const read = (path: string): Buffer | null => (existsSync(path) ? readFileSync(path) : null);
const db = (l: Layout) => [read(join(l.data, 'inventory.db')), read(join(l.data, 'inventory.db-wal'))];
const status = (l: Layout) => JSON.parse(readFileSync(l.statusFile, 'utf8')) as { result: string; message: string };
const failed = (l: Layout) => (existsSync(l.failedFile) ? (JSON.parse(readFileSync(l.failedFile, 'utf8')) as { failed: { version: string }[] }).failed.map((f) => f.version) : []);

/** What the old release left: current, its units, its database and data, nothing half done; state.json gone. */
function assertOld(s: Server, what: string): void {
    const { l } = s;
    assert.equal(readlinkSync(l.current), `releases/${OLD}`, what);
    assert.deepEqual(db(l), [DB, WAL], what);
    for (const [path, content] of Object.entries(DATA_FILES)) assert.equal(readFileSync(join(l.data, path), 'utf8'), content, `${what}: ${path}`);
    assert.equal(readFileSync(l.unitFile, 'utf8'), releaseFiles(OLD)['system/itemlogistics.service']![0], what);
    assert.equal(readFileSync(l.resumeUnitFile, 'utf8'), releaseFiles(OLD)['system/itemlogistics-update-resume.service']![0], what);
    assert.equal(existsSync(l.stateFile), false, what);
    assert.deepEqual(readdirSync(l.releases).filter((n) => n.startsWith('.')), [], what);
    assert.deepEqual(readdirSync(l.staging), [], what);
}

/** Kills an apply after step, checks the open state.json, runs resume; returns the resume's output. */
async function killThenResume(s: Server, step: string, env: Record<string, string> = {}, args = ['apply', good.path]) {
    const killed = await s.killAt(step, args, env);
    assert.equal(killed.signal, 'SIGKILL', `${step}: ${killed.stdout}\n${killed.stderr}`);
    const open = JSON.parse(readFileSync(s.l.stateFile, 'utf8')) as Record<string, unknown>;
    assert.equal(open.step, step);
    assert.ok(existsSync(s.l.lockFile), 'the killed run left its lock');
    const before = s.calls().length;
    const resumed = await s.run(['resume']);
    assert.equal(resumed.code, 0, `${step}: ${resumed.stdout}\n${resumed.stderr}`);
    assert.doesNotMatch(s.calls().slice(before), /^start/m, 'resume never starts the app');
    assert.equal(existsSync(s.l.lockFile), false);
    return { open, resumed };
}

test('killed before the app stopped: the leftovers go, nothing else changed', async () => {
    for (const step of ['verify', 'stage', 'unpack']) {
        const s = setup();
        await killThenResume(s, step);
        assertOld(s, step);
        assert.ok(s.active(), `${step}: the app was never stopped`);
        assert.deepEqual(readdirSync(s.l.backups), []);
        assert.equal(status(s.l).result, 'interrupted');
        assert.deepEqual(failed(s.l), [], 'an interruption is no failed version');
    }
});

test('killed while stopped (stop, backup, switch): current and the units go back, the data stays untouched', async () => {
    for (const step of ['stop', 'backup', 'switch']) {
        const s = setup();
        const { open, resumed } = await killThenResume(s, step);
        assert.equal(open.set === null, step === 'stop', step);
        assertOld(s, step);
        assert.equal(s.active(), false, 'resume leaves the start to systemd');
        assert.equal(status(s.l).result, 'interrupted');
        assert.match(status(s.l).message, new RegExp(`interrupted after the step ${step} .*${OLD.replace(/\./g, '\\.')} is back in place with its units\\.`));
        assert.match(resumed.stdout, /It starts next/);
    }
});

test('killed after the start: the data of the set comes back, also what the new version changed besides the database', async () => {
    const s = setup();
    // The power cut came while the new version ran: it had migrated the database and changed the rest of the data.
    const killed = await s.killAt('start', ['apply', good.path]);
    assert.equal(killed.signal, 'SIGKILL');
    writeFileSync(join(s.l.data, 'inventory.db'), migrated(NEW));
    rmSync(join(s.l.data, 'inventory.db-wal'));
    writeFileSync(join(s.l.data, 'https.pfx'), 'a new certificate');
    rmSync(join(s.l.data, 'keys/key-1.xml'));
    s.mark('active');
    const resumed = await s.run(['resume']);
    assert.equal(resumed.code, 0, resumed.stderr);
    assert.match(resumed.stdout, /itemlogistics is active; stopping it before anything is put back/);
    assertOld(s, 'start');
    assert.equal(lastRow(DB, WAL), 'the data before the update');
    assert.equal(status(s.l).result, 'rolled-back');
    assert.match(status(s.l).message, /and the data of the backup set/);
    assert.deepEqual(failed(s.l), [NEW], 'the version is remembered as failed');
});

test('the app in auto-restart (its process ended, the restart waits for resume) is not stopped, its data goes back', async () => {
    const s = setup();
    const killed = await s.killAt('switch', ['apply', good.path]);
    assert.equal(killed.signal, 'SIGKILL');
    s.mark('restarting');
    const before = s.calls().length;
    const resumed = await s.run(['resume']);
    assert.equal(resumed.code, 0, resumed.stderr);
    assert.doesNotMatch(s.calls().slice(before), /^stop/m, 'a stop would cancel the queued restart');
    assertOld(s, 'auto-restart');
    assert.equal(status(s.l).result, 'rolled-back');
    assert.match(resumed.stdout, /It starts next/);
});

test('killed during the way back after a failure: resume finishes the way back; once back, nothing is left to do', async () => {
    for (const step of ['back', 'back-done']) {
        const s = setup();
        s.mark(`fail-start-${NEW}`);
        await killThenResume(s, step);
        assertOld(s, step);
        assert.equal(status(s.l).result, 'rolled-back', step);
    }
});

test('killed after healthy: resume finishes step 7 and never goes back; after finish, it only records the end', async () => {
    for (const step of ['healthy', 'finish']) {
        const s = setup();
        const { resumed } = await killThenResume(s, step);
        assert.equal(readlinkSync(s.l.current), `releases/${NEW}`, step);
        assert.equal(readlinkSync(s.l.updater), `releases/${NEW}`, `${step}: the updater moved after its self test`);
        assert.deepEqual(db(s.l), [migrated(NEW), null], `${step}: the data of the new version stays`);
        assert.equal(existsSync(s.l.stateFile), false);
        assert.equal(status(s.l).result, 'updated');
        assert.match(resumed.stdout, step === 'healthy' ? /had run healthy, so it stays/ : /nothing was left to put back/);
        assert.deepEqual(readdirSync(s.l.releases).sort(), [OLD, NEW].sort(), 'prune kept the previous release');
    }
});

test('a rollback killed after its data went back: resume returns to the release and data it started from', async () => {
    const s = setup();
    assert.equal((await s.run(['apply', good.path])).code, 0);
    const before = db(s.l);
    const { open } = await killThenResume(s, 'restore', {}, ['rollback', '--yes']);
    assert.deepEqual([open.command, open.from, open.to], ['rollback', NEW, OLD]);
    assert.equal(readlinkSync(s.l.current), `releases/${NEW}`);
    assert.deepEqual(db(s.l), before);
    assert.equal(readFileSync(s.l.unitFile, 'utf8'), releaseFiles(NEW)['system/itemlogistics.service']![0]);
    assert.equal(status(s.l).result, 'rolled-back');
    assert.deepEqual(failed(s.l), [], 'a rollback marks no version as failed');
});

test('an open run blocks apply and rollback; resume with nothing open does nothing; a broken state.json keeps the app down', async () => {
    const s = setup();
    await s.killAt('switch', ['apply', good.path]);
    const again = await s.run(['apply', good.path]);
    assert.equal(again.code, 1);
    assert.match(again.stderr, /refused: an earlier apply 27\.0101\.1200-plus -> 27\.0115\.0930-plus did not end \(it stopped after the step switch\); run: sudo itemlogistics-update resume/);
    const shown = await s.run(['status']);
    assert.match(shown.stdout, /open run:  apply 27\.0101\.1200-plus -> 27\.0115\.0930-plus, stopped after the step switch/);
    assert.equal((await s.run(['rollback', '--yes'])).code, 1);
    assert.equal(JSON.parse(readFileSync(s.l.stateFile, 'utf8')).step, 'switch', 'the refusals left the record alone');

    writeFileSync(s.l.stateFile, '{"format":1,"command":"apply","step":"switch","from":"../../etc","to":"x","set":null}\n');
    const broken = await s.run(['resume']);
    assert.equal(broken.code, 1);
    assert.match(broken.stderr, /state\.json is not valid \(from or to is not a version\)\. .* the app does not start\. By hand:/);
    assert.equal(readlinkSync(s.l.current), `releases/${NEW}`, 'nothing was changed');
    rmSync(s.l.stateFile);
    const nothing = await s.run(['resume']);
    assert.equal(nothing.code, 0);
    assert.match(nothing.stdout, /nothing to resume/);
});
