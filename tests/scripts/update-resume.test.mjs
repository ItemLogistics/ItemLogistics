// A power cut at every step (docs/offline-updates.md, section 4.4, "Power loss"), end to end: the updater bundle of a
// test build, run under env -i as the wrapper runs it, waits after one step (IL_TEST_PAUSE_AT) and is killed there with
// SIGKILL; then `update.mjs resume` runs as the resume unit runs it before the app starts (update-server.mjs). It ends
// on the old release with identical bytes, or finishes a release that had run healthy, and never starts the app.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, readlinkSync, rmSync, writeFileSync } from 'node:fs';
import { DATA, DB, migrated, pack, setup, V1, V2, WAL } from './update-server.mjs';

const good = pack(V2);
const STATE = 'var/lib/itemlogistics-update/state/state.json';
const FAILED = 'var/lib/itemlogistics-update/state/failed-versions.json';

async function killThenResume(s, step, args = ['apply', good.path], env = {}) {
    const killed = await s.killAt(step, args, env);
    assert.equal(killed.signal, 'SIGKILL', `${step}: ${killed.stdout}\n${killed.stderr}`);
    assert.equal(JSON.parse(readFileSync(s.at(STATE), 'utf8')).step, step);
    const before = s.calls().length;
    const resumed = await s.run(['resume']);
    assert.equal(resumed.status, 0, `${step}: ${resumed.stdout}\n${resumed.stderr}`);
    assert.doesNotMatch(s.calls().slice(before), /^start/m, 'resume never starts the app');
    assert.equal(existsSync(s.at(STATE)), false, step);
    return resumed;
}

/** The old release with the bytes it had: current, both units, the database and the rest of the data, ca/. */
function assertOld(s, what) {
    assert.equal(s.current(), `releases/${V1}`, what);
    assert.deepEqual(s.db(), [DB, WAL], what);
    assert.deepEqual(s.data(), DATA, what);
    assert.equal(readFileSync(s.at('var/lib/itemlogistics-update/ca/ca.key'), 'utf8'), 'the CA key', what);
    for (const unit of ['itemlogistics.service', 'itemlogistics-update-resume.service']) {
        assert.match(readFileSync(s.at(`etc/systemd/system/${unit}`), 'utf8'), /# 27\.0101\.1200-plus\n$/, `${what}: ${unit}`);
    }
    assert.deepEqual(readdirSync(s.at('opt/itemlogistics/releases')).filter((n) => n.startsWith('.')), [], what);
}

test('killed at each step before the start: back to the old release, units and data untouched', async () => {
    for (const step of ['verify', 'stage', 'unpack', 'stop', 'backup', 'switch', 'start']) {
        const s = setup();
        s.mark(`migrate-${V2}`, migrated(V2));
        await killThenResume(s, step);
        assertOld(s, step);
        assert.equal(s.status().command, 'resume');
        assert.equal(s.status().result, step === 'start' ? 'rolled-back' : 'interrupted', step);
    }
});

test('killed while the new version ran: its database and data changes are undone, and the version counts as failed', async () => {
    const s = setup();
    await s.killAt('start', ['apply', good.path]);
    // The power cut came after the new version had started, migrated and written its data.
    writeFileSync(s.at('var/lib/itemlogistics/inventory.db'), migrated(V2));
    rmSync(s.at('var/lib/itemlogistics/inventory.db-wal'));
    writeFileSync(s.at('var/lib/itemlogistics/https.pfx'), 'a new certificate');
    const resumed = await s.run(['resume']);
    assert.equal(resumed.status, 0, resumed.stderr);
    assertOld(s, 'start');
    assert.deepEqual(JSON.parse(readFileSync(s.at(FAILED), 'utf8')).failed.map((f) => f.version), [V2]);
    const again = await s.run(['apply', good.path]);
    assert.equal(again.status, 1);
    assert.match(again.stderr, /was rolled back .*; to try it again: itemlogistics-update apply --reinstall/);
    const reinstalled = await s.run(['apply', '--reinstall', good.path]);
    assert.equal(reinstalled.status, 0, reinstalled.stderr);
    assert.equal(s.current(), `releases/${V2}`);
});

test('killed during the way back, or after healthy: the way back is finished, a healthy release stays', async () => {
    for (const step of ['back', 'back-done']) {
        const s = setup();
        s.mark(`fail-start-${V2}`);
        await killThenResume(s, step);
        assertOld(s, step);
        assert.equal(s.status().result, 'rolled-back');
    }
    for (const step of ['healthy', 'finish']) {
        const s = setup();
        s.mark(`migrate-${V2}`, migrated(V2));
        await killThenResume(s, step);
        assert.equal(s.current(), `releases/${V2}`, step);
        assert.equal(readlinkSync(s.at('opt/itemlogistics/updater')), `releases/${V2}`, step);
        assert.deepEqual(s.db(), [migrated(V2), null], step);
        assert.equal(s.status().result, 'updated', step);
    }
});

test('a start after the kill runs the resume first, as the app unit\'s Requires= does', async () => {
    const s = setup();
    await s.killAt('switch', ['apply', good.path]);
    // The stand-in systemctl runs `update.mjs resume` before it starts the app, as systemd runs the resume unit.
    const started = spawnSync(s.at('usr/bin/systemctl'), ['start', 'itemlogistics'], { encoding: 'utf8' });
    assert.equal(started.status, 0, started.stderr);
    assertOld(s, 'start after the kill');
    assert.match(s.resumeLog(), /the update from 27\.0101\.1200-plus to 27\.0115\.0930-plus was interrupted after the step switch/);
    assert.equal(s.status().result, 'interrupted');
});

test('a rollback cut in the middle of its restore goes back to the newer release with its data', async () => {
    const s = setup();
    s.mark(`migrate-${V2}`, migrated(V2));
    assert.equal((await s.run(['apply', good.path])).status, 0);
    const killed = await s.killAt('restore', ['rollback', '--yes']);
    assert.equal(killed.signal, 'SIGKILL');
    assert.deepEqual(s.db(), [migrated(V2), null], 'restore is recorded before the data changes');
    rmSync(s.at('var/lib/itemlogistics/inventory.db'));
    const resumed = await s.run(['resume']);
    assert.equal(resumed.status, 0, resumed.stderr);
    assert.equal(s.current(), `releases/${V2}`);
    assert.deepEqual(s.db(), [migrated(V2), null]);
    assert.equal(existsSync(s.at(STATE)), false);
});

test('a resume that fails keeps state.json, so a start of the app fails again until it succeeds', async () => {
    const s = setup();
    await s.killAt('start', ['apply', good.path]);
    const set = readdirSync(s.at('var/lib/itemlogistics-update/backups'))[0];
    writeFileSync(s.at(`var/lib/itemlogistics-update/backups/${set}/inventory.db`), 'damaged');
    for (const attempt of [1, 2]) {
        const started = spawnSync(s.at('usr/bin/systemctl'), ['start', 'itemlogistics'], { encoding: 'utf8' });
        assert.equal(started.status, 1, `${attempt}`);
        assert.match(started.stderr, /Dependency failed for itemlogistics\.service/);
        assert.equal(JSON.parse(readFileSync(s.at(STATE), 'utf8')).step, 'back', `${attempt}`);
    }
    assert.match(s.resumeLog(), /refused: the backup set .* is damaged/);
});
