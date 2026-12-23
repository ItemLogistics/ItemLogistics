// itemlogistics-update apply, status and rollback end to end (docs/offline-updates.md, sections 4.2 and 4.4): the
// updater bundle of a test build under env -i against a server below a temporary root (update-server.mjs), with each pair
// of packages: from one with the .NET app to today's (and back), and between two of today's.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, readlinkSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { assetName } from '../../server/src/update/rules.ts';
import { DATA, DB, each, migrated, pack, setup, V1, V2, WAL } from './update-server.mjs';

const ok = (r) => assert.equal(r.status, 0, `${r.stdout}\n${r.stderr}`);

each('apply, status and rollback: the update runs, keeps the old data in a set, and goes back to its bytes', async (good) => {
    const s = setup();
    s.mark(`migrate-${V2}`, migrated(V2));
    const applied = await s.run(['apply', good.path]);
    ok(applied);
    assert.match(applied.stderr, /THIS IS A TEST BUILD/);
    assert.match(applied.stdout, /done: updated from 27\.0101\.1200-il to 27\.0115\.0930-il/);
    assert.equal(s.current(), `releases/${V2}`);
    assert.equal(readlinkSync(s.at('opt/itemlogistics/updater')), `releases/${V2}`, 'the new updater passed its self test');
    assert.deepEqual(s.db(), [migrated(V2), null]);
    assert.match(readFileSync(s.at('etc/systemd/system/itemlogistics.service'), 'utf8'), /# 27\.0115\.0930-il\n$/);
    assert.match(s.calls(), /^stop itemlogistics\nis-active --quiet itemlogistics\ndaemon-reload\nshow -p Environment --value itemlogistics\nstart itemlogistics\n/m);
    // The start ran the resume unit's command first (Requires=); it saw this update running at its start and let it go on.
    assert.match(s.resumeLog(), /nothing to resume now: the apply that runs is at the step start and starts the app itself/);
    assert.match(readFileSync(s.at('etc/systemd/system/itemlogistics-update-resume.service'), 'utf8'), /# 27\.0115\.0930-il\n$/);
    assert.equal(existsSync(s.at('var/lib/itemlogistics-update/state/state.json')), false);
    const release = s.at(`opt/itemlogistics/releases/${V2}`);
    assert.equal((readFileSync(join(release, 'VERSION'), 'utf8')), `${V2}\n`);
    assert.deepEqual(readdirSync(s.at('var/lib/itemlogistics-update/staging')), []);

    const status = await s.run(['status']);
    ok(status);
    assert.match(status.stdout, /installed: 27\.0115\.0930-il/);
    assert.match(status.stdout, /previous:  27\.0101\.1200-il \(rollback with backup set 27\.0101\.1200-il-to-27\.0115\.0930-il-\d{8}T\d{6}Z\)/);
    assert.match(status.stdout, /last run:  apply 27\.0101\.1200-il -> 27\.0115\.0930-il: updated/);

    // Without --yes rollback only tells; the apply stays the last run.
    const dry = await s.run(['rollback']);
    ok(dry);
    assert.match(dry.stdout, /nothing was changed; to roll back, run it again with --yes/);
    assert.equal(s.status().result, 'updated');

    ok(await s.run(['rollback', '--yes']));
    assert.equal(s.current(), `releases/${V1}`);
    assert.deepEqual(s.db(), [DB, WAL], 'the database has the bytes it had before the update');
    assert.deepEqual(s.data(), DATA);
    assert.equal(s.status().result, 'reverted');
});

each('health failing: rolled back to the old release with identical database bytes', async (good) => {
    const s = setup();
    s.mark(`migrate-${V2}`, migrated(V2));
    s.mark(`unhealthy-${V2}`);
    const r = await s.run(['apply', good.path], { IL_HEALTH_TIMEOUT: '2' });
    assert.equal(r.status, 1);
    assert.match(r.stderr, /the update to 27\.0115\.0930-il failed: \/health\?node=1 on port \d+ was not Healthy within 2 s/);
    assert.equal(s.current(), `releases/${V1}`);
    assert.equal(readlinkSync(s.at('opt/itemlogistics/updater')), `releases/${V1}`);
    assert.deepEqual(s.db(), [DB, WAL]);
    assert.equal(s.status().result, 'rolled-back');
    assert.ok(existsSync(join(s.state, 'active')), 'the old version runs again');
});

each('a failure mid-way (after the backup, after the switch, a failing start) ends on the old release and data', async (good) => {
    for (const [env, mark] of [[{ IL_TEST_FAIL_AFTER: 'backup' }], [{ IL_TEST_FAIL_AFTER: 'switch' }], [{}, `fail-start-${V2}`]]) {
        const s = setup();
        s.mark(`migrate-${V2}`, migrated(V2));
        if (mark) s.mark(mark);
        const r = await s.run(['apply', good.path], env);
        assert.equal(r.status, 1, JSON.stringify(env));
        assert.equal(s.current(), `releases/${V1}`);
        assert.deepEqual(s.db(), [DB, WAL]);
        assert.equal(s.status().result, 'rolled-back');
        assert.match(s.calls(), /start itemlogistics\n(is-failed --quiet itemlogistics\n|show -p (MainPID|SubState) --value itemlogistics\n)*$/);
    }
});

each('when both versions crash-loop, the updater reports it and exits at once, not when the start client ends', async (good) => {
    const s = setup();
    s.mark('crash-loop');
    const began = Date.now();
    const r = await s.run(['apply', good.path]);
    assert.equal(r.status, 1, `${r.stdout}\n${r.stderr}`);
    // The start client of the stand-in ends after 90 s, and each version is started once
    assert.ok(Date.now() - began < 80_000, `exited after ${Date.now() - began} ms`);
    assert.match(r.stderr, /crashes while starting/);
    assert.equal(s.current(), `releases/${V1}`);
    assert.equal(s.status().result, 'failed');
});

each('refused before anything stops: a second apply, a symlinked package, an older one, minFromVersion', async (good) => {
    const s = setup();
    const refused = async (args, pattern) => {
        const before = s.calls();
        const r = await s.run(args);
        assert.equal(r.status, 1);
        assert.match(r.stderr, pattern);
        assert.doesNotMatch(s.calls().slice(before.length), /^(stop|start)/m, 'nothing was stopped');
        assert.equal(s.current(), `releases/${V1}`);
        assert.deepEqual(s.db(), [DB, WAL]);
        assert.deepEqual(readdirSync(s.at('opt/itemlogistics/releases')), [V1]);
    };
    // Another apply holds the lock (its process runs update.mjs).
    mkdirSync(s.at('proc/777'), { recursive: true });
    writeFileSync(s.at('proc/777/cmdline'), '/opt/itemlogistics/updater/node/node\0/opt/itemlogistics/updater/node/update.mjs\0apply\0');
    writeFileSync(s.at('var/lib/itemlogistics-update/state/apply.lock'), '777 apply\n');
    await refused(['apply', good.path], /refused: another itemlogistics-update runs \(process 777, apply\)/);
    rmSync(s.at('var/lib/itemlogistics-update/state/apply.lock'));

    const stick = join(s.root, 'stick');
    mkdirSync(stick);
    symlinkSync(good.path, join(stick, assetName(V2)));
    await refused(['apply', join(stick, assetName(V2)), good.sig], /check 5 of 6\): .* is a symbolic link/);

    const older = pack('26.1230.1000-il');
    await refused(['apply', older.path], /check 4 of 6\): 26\.1230\.1000-il is older than the installed 27\.0101\.1200-il/);
    const far = pack(V2, { minFrom: '27.0110.0000-il' });
    await refused(['apply', far.path], /check 4 of 6\): 27\.0115\.0930-il updates only from 27\.0110\.0000-il or newer/);
    assert.equal(existsSync(s.at('var/lib/itemlogistics-update/status.json')), true);
    assert.equal(s.status().result, 'refused');
});

each('a strict umask, and Ctrl-C and a hangup at the terminal while the app starts: the update ends healthy and readable', async (good) => {
    const s = setup();
    s.mark('slow-start');
    const node = s.at('opt/itemlogistics/updater/node');
    // As at a terminal: the updater leads its process group, and the terminal signals the whole group.
    const child = spawn('/bin/sh', ['-c', 'umask 077; exec "$0" "$@"', join(node, 'node'), join(node, 'update.mjs'), 'apply', good.path],
        { env: { IL_ROOT: s.root, IL_HEALTH_TIMEOUT: '60' }, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => { stdout += chunk; });
    child.stderr.on('data', (chunk) => { stderr += chunk; });
    const exited = new Promise((resolve) => child.on('exit', resolve));
    for (let i = 0; i < 1200 && child.exitCode === null && !existsSync(join(s.state, 'starting')); i++) await new Promise((r) => setTimeout(r, 50));
    assert.ok(existsSync(join(s.state, 'starting')), `${stdout}\n${stderr}`);
    // The start goes on only when the updater has seen both.
    for (const signal of ['SIGINT', 'SIGHUP']) {
        process.kill(-child.pid, signal);
        for (let i = 0; i < 1200 && child.exitCode === null && !stderr.includes(`${signal} ignored`); i++) await new Promise((r) => setTimeout(r, 50));
    }
    s.mark('go-on');
    assert.equal(await exited, 0, `${stdout}\n${stderr}`);
    assert.match(stderr, /SIGINT ignored/);
    assert.match(stderr, /SIGHUP ignored/);
    assert.match(stdout, /done: updated from 27\.0101\.1200-il to 27\.0115\.0930-il/);
    assert.equal(s.current(), `releases/${V2}`);
    assert.equal(readlinkSync(s.at('opt/itemlogistics/updater')), `releases/${V2}`, 'the self test was not ended by the signals');
    // Every folder of the release can be read by the app's user, every file too.
    const modes = spawnSync('find', [s.at(`opt/itemlogistics/releases/${V2}`), '-printf', '%y %m %p\n'], { encoding: 'utf8' }).stdout.trim().split('\n');
    assert.deepEqual(modes.filter((m) => m.startsWith('d ') && !m.startsWith('d 755 ')), []);
    assert.deepEqual(modes.filter((m) => m.startsWith('f ') && !/^f (755|644) /.test(m)), []);
});
