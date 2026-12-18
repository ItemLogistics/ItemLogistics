// Power cuts during a rollback, resumes that fail, and an update whose new release served long after its run was killed
// (docs/offline-updates.md, section 4.4, "Power loss"). The updater runs as a process of its own (update-child.ts),
// waits after one step (IL_TEST_PAUSE_AT) and is killed there with SIGKILL; then `resume` runs.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readdirSync, readFileSync, readlinkSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Layout } from '../src/update/paths.ts';
import { childServer, type Server } from './update-child.ts';
import { newKey, workFolder } from './update-helpers.ts';
import { DATA_FILES, DB, healthServer, makeRoot, migrated, NEW, OLD, releaseFiles, WAL, writeSignedPackage } from './update-root.ts';

const dir = workFolder();
const key = newKey('test-resume-rollback');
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
const step = (l: Layout) => (JSON.parse(readFileSync(l.stateFile, 'utf8')) as { step: string }).step;
const setOf = (l: Layout) => readdirSync(l.backups).find((n) => n.startsWith(`${OLD}-to-${NEW}-`))!;

/** An apply that ended healthy on NEW: its database migrated, its units in place. */
async function updated(): Promise<Server> {
    const s = setup();
    const r = await s.run(['apply', good.path]);
    assert.equal(r.code, 0, r.stderr);
    return s;
}

/** NEW with its data and units, as the update left it; state.json gone. */
function assertNew(s: Server, what: string): void {
    const { l } = s;
    assert.equal(readlinkSync(l.current), `releases/${NEW}`, what);
    assert.deepEqual(db(l), [migrated(NEW), null], what);
    for (const [path, content] of Object.entries(DATA_FILES)) assert.equal(readFileSync(join(l.data, path), 'utf8'), content, `${what}: ${path}`);
    assert.equal(readFileSync(join(l.ca, 'ca.key'), 'utf8'), 'the CA key', what);
    assert.equal(readFileSync(l.unitFile, 'utf8'), releaseFiles(NEW)['system/itemlogistics.service']![0], what);
    assert.equal(readFileSync(l.resumeUnitFile, 'utf8'), releaseFiles(NEW)['system/itemlogistics-update-resume.service']![0], what);
    assert.equal(existsSync(l.stateFile), false, what);
}

async function resumeOk(s: Server, what: string) {
    const r = await s.run(['resume']);
    assert.equal(r.code, 0, `${what}: ${r.stdout}\n${r.stderr}`);
    return r;
}

test('a rollback killed at every step: resume returns to the release and data it started from, or finishes it', async () => {
    const expected: Record<string, string> = {
        stop: 'interrupted', backup: 'interrupted', switch: 'interrupted', restore: 'rolled-back', start: 'rolled-back',
        back: 'rolled-back', 'back-done': 'rolled-back',
    };
    for (const [at, result] of Object.entries(expected)) {
        const s = await updated();
        // The way back needs a failed start of OLD.
        if (at.startsWith('back')) s.mark(`fail-start-${OLD}`);
        const killed = await s.killAt(at, ['rollback', '--yes']);
        assert.equal(killed.signal, 'SIGKILL', `${at}: ${killed.stdout}\n${killed.stderr}`);
        assert.equal(step(s.l), at);
        rmSync(join(s.state, `fail-start-${OLD}`), { force: true });
        await resumeOk(s, at);
        assertNew(s, at);
        assert.equal(status(s.l).result, result, at);
        assert.equal(existsSync(s.l.failedFile), false, `${at}: a rollback marks no version as failed`);
    }
    // Killed after healthy: OLD with the data of the update's set stays, the run is finished.
    const s = await updated();
    await s.killAt('healthy', ['rollback', '--yes']);
    await resumeOk(s, 'healthy');
    assert.equal(readlinkSync(s.l.current), `releases/${OLD}`);
    assert.equal(readlinkSync(s.l.updater), `releases/${OLD}`);
    assert.deepEqual(db(s.l), [DB, WAL]);
    assert.equal(status(s.l).result, 'reverted');
});

test('a rollback cut in the middle of its data restore: the database is never left missing', async () => {
    const s = await updated();
    await s.killAt('restore', ['rollback', '--yes']);
    assert.deepEqual(db(s.l), [migrated(NEW), null], 'restore is recorded before the first file of the data changes');
    // What putBack does first, and a half-copied file of the rest of the data.
    rmSync(join(s.l.data, 'inventory.db'));
    writeFileSync(join(s.l.data, '.https.pfx.restore'), 'half');
    writeFileSync(join(s.l.data, 'https.pfx'), 'pfx of OLD');
    const r = await resumeOk(s, 'restore');
    assert.match(r.stdout, /and the data of the backup set/);
    assertNew(s, 'restore cut');
    assert.equal(existsSync(join(s.l.data, '.https.pfx.restore')), false, 'the temporary name was used again and renamed into place');
});

test('a resume that fails keeps state.json: the next start of the app runs it again instead of starting on wrong data', async () => {
    const s = setup();
    await s.killAt('start', ['apply', good.path]);
    const set = setOf(s.l);
    writeFileSync(join(s.l.backups, set, 'inventory.db'), 'damaged');
    for (const attempt of [1, 2]) {
        const r = await s.run(['resume']);
        assert.equal(r.code, 1, `${attempt}: ${r.stdout}`);
        assert.match(r.stderr, new RegExp(`refused: the backup set ${set} is damaged: inventory\\.db does not have the bytes it had`));
        assert.match(r.stderr, /state\.json stays \(step back\): the app does not start until itemlogistics-update resume succeeds/);
        assert.equal(step(s.l), 'back', `${attempt}: the record stays`);
    }
    assert.equal(status(s.l).result, 'refused');

    // A plain error in the healthy branch keeps it too, without "the app was not stopped".
    const h = setup();
    await h.killAt('healthy', ['apply', good.path]);
    rmSync(h.l.current);
    symlinkSync(`releases/${OLD}`, h.l.current);
    const r = await h.run(['resume']);
    assert.equal(r.code, 1);
    assert.match(r.stderr, /state\.json says 27\.0115\.0930-plus ran healthy, but .* points at 27\.0101\.1200-plus/);
    assert.doesNotMatch(r.stderr, /the app was not stopped/);
    assert.equal(step(h.l), 'healthy');
});

test('a resume cut before it finished an interrupted run does not mark the version as failed', async () => {
    const s = setup();
    await s.killAt('switch', ['apply', good.path]);
    // The first resume fails half way (the unit is a folder it cannot replace); the record keeps the step switch.
    rmSync(s.l.unitFile);
    mkdirSync(join(s.l.unitFile, 'odd'), { recursive: true });
    assert.equal((await s.run(['resume'])).code, 1);
    assert.equal(step(s.l), 'switch', 'no step "back" recorded: the data was not touched');
    rmSync(s.l.unitFile, { recursive: true });
    await resumeOk(s, 'second resume');
    assert.equal(readlinkSync(s.l.current), `releases/${OLD}`);
    assert.deepEqual(db(s.l), [DB, WAL]);
    assert.equal(status(s.l).result, 'interrupted');
    assert.equal(existsSync(s.l.failedFile), false, 'an interruption is no failed version');
});

test('a new release that served long after its update was killed: resume refuses and changes nothing; status warns', async () => {
    const s = setup();
    await s.killAt('start', ['apply', good.path]);
    // The kill came while the new version started; it kept serving and wrote its database a day later.
    s.mark('active');
    writeFileSync(join(s.l.data, 'inventory.db'), migrated(NEW));
    rmSync(join(s.l.data, 'inventory.db-wal'));
    const recorded = statSync(s.l.stateFile).mtime;
    const later = new Date(recorded.getTime() + 24 * 3600_000);
    utimesSync(join(s.l.data, 'inventory.db'), later, later);
    const shown = await s.run(['status']);
    assert.match(shown.stderr, /WARNING: {2}itemlogistics runs while the apply 27\.0101\.1200-plus -> 27\.0115\.0930-plus is open \(step start\)\. .* discards what was entered since\. .*to keep 27\.0115\.0930-plus: sudo rm .*state\.json/);
    const r = await s.run(['resume']);
    assert.equal(r.code, 1);
    assert.match(r.stderr, new RegExp(`but ${NEW.replace(/\./g, '\\.')} has run since: the database changed at ${later.toISOString().slice(0, 16)}`));
    assert.match(r.stderr, /To keep .*: sudo rm .*state\.json; sudo systemctl start itemlogistics\. To go back to .*: sudo rm .*state\.json; sudo itemlogistics-update rollback --yes/);
    assert.equal(step(s.l), 'start', 'kept: the app does not start');
    assert.equal(readlinkSync(s.l.current), `releases/${NEW}`);
    assert.deepEqual(db(s.l), [migrated(NEW), null]);
    assert.ok(s.active(), 'nothing was stopped');
    // The way back it names works: the set of the update is the rollback set.
    rmSync(s.l.stateFile);
    assert.equal((await s.run(['rollback', '--yes'])).code, 0);
    assert.equal(readlinkSync(s.l.current), `releases/${OLD}`);
    assert.deepEqual(db(s.l), [DB, WAL]);
});
