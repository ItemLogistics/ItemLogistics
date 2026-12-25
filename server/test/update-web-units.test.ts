// The units of an update from the browser on a server (web-units.ts), `web off` and `web on` (web-switch.ts), and who
// waits for a run from the browser (lock.ts); docs/offline-updates.md, sections 4.1 and 4.3.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, readlinkSync, rmSync, statSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { rememberFailed } from '../src/update/failed.ts';
import { WEB_WAIT_MS } from '../src/update/lock.ts';
import { WEB_PATH_UNIT, WEB_UNIT, type Layout } from '../src/update/paths.ts';
import type { Systemctl } from '../src/update/service.ts';
import { newAnswer, writeAnswer, type Answer } from '../src/update/web-files.ts';
import { recordRun } from '../src/update/web-state.ts';
import { webUnits } from '../src/update/web-units.ts';
import { certServer } from './cert-helpers.ts';
import { until } from './notify-helpers.ts';
import { newKey, workFolder } from './update-helpers.ts';
import { healthAnswer, healthServer, installRelease, NEW, NEWER, OLD, releaseEntries, releaseFiles, writeSignedPackage, type Built } from './update-root.ts';
import { answer, ask, fullDisk, newId, snapshot, webServer, webState, type Web } from './update-web.ts';

const dir = workFolder();
const key = newKey('test-web-units');
let active: Web | undefined;
const { port, server } = await healthServer(() => (active ? healthAnswer(active.l, active.fake) : 'Unhealthy'));
after(() => server.close());
const setup = (): Web => (active = webServer(dir, key, port));

const text = (name: string, version: string): string => `[Unit]\n# ${name} of ${version}\n`;
/** Gives the installed copy of a release the two units. */
function bring(l: Layout, version: string): void {
    for (const name of [WEB_PATH_UNIT, WEB_UNIT]) writeFileSync(join(l.release(version), 'system', name), text(name, version));
}
/** A package with the two units, or one without them. */
const packed = (version: string, units: boolean): Built => {
    const files = releaseFiles(version);
    if (units) for (const name of [WEB_PATH_UNIT, WEB_UNIT]) files[`system/${name}`] = [text(name, version), 0o644];
    return writeSignedPackage(join(dir, units ? 'with' : 'without'), version, key, { entries: releaseEntries(files) });
};
const withUnits = packed(NEW, true);
const without = packed(NEWER, false);
const inPlace = (l: Layout) => [WEB_PATH_UNIT, WEB_UNIT].map((name) => (existsSync(join(l.units, name)) ? readFileSync(join(l.units, name), 'utf8') : null));
const of = (version: string) => [WEB_PATH_UNIT, WEB_UNIT].map((name) => text(name, version));
/** The calls about the units, without the questions. */
const did = (w: Web) => w.fake.calls.filter((c) => c === 'daemon-reload' || (c.includes(WEB_PATH_UNIT) && !c.startsWith('show')));
const log = () => {
    const lines: string[] = [];
    return { lines, info: (line: string) => void lines.push(line), error: (line: string) => void lines.push(`ERROR ${line}`) };
};
const START = `start --no-block ${WEB_PATH_UNIT}`;

test('an update brings the units once updater has moved, a rollback to a release without them takes them away', async () => {
    const w = setup();
    const { l, fake } = w;
    let updater = '';
    const real = fake.sc;
    w.extra = { systemctl: async (...args) => {
        if (args.includes(WEB_PATH_UNIT) && args[0] !== 'show') updater = `${args[0]} with updater ${readlinkSync(l.updater)}, files ${inPlace(l).filter(Boolean).length}`;
        return await real(...args);
    } };
    assert.equal(await w.run('apply', withUnits.path), 0, w.err.join('\n'));
    assert.deepEqual(inPlace(l), of(NEW));
    assert.equal(updater, `start with updater releases/${NEW}, files 2`);
    assert.deepEqual([did(w).slice(-2), fake.watching], [['daemon-reload', START], true]);
    assert.equal(statSync(join(l.units, WEB_PATH_UNIT)).mode & 0o777, 0o644);
    // The set of the update knows none of them: an older updater refuses a set with a name it does not know
    const set = join(l.backups, readdirSync(l.backups)[0]!);
    assert.deepEqual(readdirSync(join(set, 'units')).sort(), ['airgap.conf', 'itemlogistics-update-resume.service', 'itemlogistics.service']);

    fake.calls.length = 0;
    assert.equal(await w.run('rollback', '--yes'), 0, w.err.join('\n'));
    assert.deepEqual(inPlace(l), [null, null]);
    // The stop while the files are there: a unit without its file stays active
    assert.equal(updater, `stop with updater releases/${OLD}, files 2`);
    assert.deepEqual([did(w).slice(-2), fake.watching], [[`stop ${WEB_PATH_UNIT}`, 'daemon-reload'], false]);
    for (const name of readdirSync(l.backups)) assert.ok(readdirSync(join(l.backups, name, 'units')).every((u) => !u.startsWith('itemlogistics-update.')), name);
});

test('the units follow updater: when the self test fails, both stay as they were', async () => {
    const w = setup();
    w.extra = { selftest: async () => false };
    assert.equal(await w.run('apply', withUnits.path), 0);
    assert.deepEqual([readlinkSync(w.l.updater), inPlace(w.l), did(w).filter((c) => c.includes(WEB_PATH_UNIT))], [`releases/${OLD}`, [null, null], []]);
});

test('every start of the app repairs them: a server that an older updater has updated gets them with the next one', async () => {
    const w = setup();
    const { l, fake } = w;
    bring(l, OLD);
    // As the resume unit finds it: the app is down, its start waits
    Object.assign(fake, { active: false, job: true });
    assert.equal(await w.run('resume'), 0, w.err.join('\n'));
    assert.deepEqual([inPlace(l), did(w), w.app()], [of(OLD), ['daemon-reload', START], []]);
    // In order: a look, and nothing else
    fake.calls.length = 0;
    fake.watching = false;
    assert.equal(await w.run('resume'), 0);
    assert.deepEqual(did(w), [START]);
    fake.calls.length = 0;
    // Its start waits already, as the app's Wants= asks for it
    Object.assign(fake, { watching: false, pathJob: true });
    assert.equal(await w.run('resume'), 0);
    assert.deepEqual([did(w), fake.calls.length], [[], 1]);
    fake.calls.length = 0;
    Object.assign(fake, { active: true, job: false, pathJob: false, watching: true });
    assert.equal(await w.run('resume'), 0);
    assert.deepEqual([did(w), fake.calls.length], [[], 1]);
    // Changed by hand, or on the disk but not read by systemd (a kill in between)
    writeFileSync(join(l.units, WEB_UNIT), 'changed');
    assert.equal(await w.run('resume'), 0);
    assert.deepEqual([inPlace(l), did(w)], [of(OLD), ['daemon-reload']]);
    fake.calls.length = 0;
    fake.stale.add(WEB_UNIT);
    assert.equal(await w.run('resume'), 0);
    assert.deepEqual(did(w), ['daemon-reload']);
    // By hand while the app is down: nothing may watch the inbox then
    fake.calls.length = 0;
    Object.assign(fake, { active: false, watching: false });
    assert.equal(await w.run('resume'), 0);
    assert.deepEqual(did(w), []);
});

test('the start of the app does not depend on them: whatever goes wrong is one line and exit 0', async () => {
    const w = setup();
    const { l, fake } = w;
    bring(l, OLD);
    const bad = (call: string): Systemctl => async (...args) => (args.join(' ').startsWith(call) ? { code: 1, stdout: '', stderr: 'no \u001bbus' } : await fake.sc(...args));
    for (const call of ['show', 'daemon-reload', 'start']) {
        rmSync(join(l.units, WEB_PATH_UNIT), { force: true });
        fake.watching = false;
        w.err.length = 0;
        w.extra = { systemctl: bad(call) };
        assert.equal(await w.run('resume'), 0, call);
        assert.equal(w.err.length, 1, w.err.join('\n'));
        assert.match(w.err[0]!, /^itemlogistics-update: the units for requests from the browser: .* failed: no \\u001bbus$/);
    }
    w.extra = {};
    mkdirSync(join(l.release(OLD), 'system', 'x'));
    rmSync(join(l.units, WEB_UNIT));
    mkdirSync(join(l.units, WEB_UNIT));
    w.err.length = 0;
    assert.equal(await w.run('resume'), 0);
    assert.equal(w.err.length, 1, w.err.join('\n'));
    unlinkSync(l.updater);
    assert.equal(await w.run('resume'), 0);
    symlinkSync('/somewhere', l.updater);
    assert.equal(await w.run('resume'), 0);

    // An update does not turn back for them either
    const x = setup();
    x.extra = { systemctl: async (...args) => (args.includes(WEB_PATH_UNIT) && args[0] !== 'show' ? { code: 1, stdout: '', stderr: 'no' } : await x.fake.sc(...args)) };
    assert.equal(await x.run('apply', withUnits.path), 0);
    assert.equal(readlinkSync(x.l.current), `releases/${NEW}`);
    assert.match(x.err.join('\n'), /the units for requests from the browser: systemctl start itemlogistics-update\.path failed: no/);
});

test('while install.sh or another updater runs, the start of the app leaves the units alone', async () => {
    const w = setup();
    const { l } = w;
    bring(l, OLD);
    mkdirSync(join(l.proc, '4711'));
    writeFileSync(join(l.proc, '4711/cmdline'), 'sh\0/root/pkg/app/system/install.sh\0');
    assert.equal(await w.run('resume'), 0);
    writeFileSync(join(l.proc, '4711/cmdline'), 'node\0/opt/itemlogistics/updater/node/update.mjs\0prune\0');
    writeFileSync(l.lockFile, '4711 prune\n');
    assert.equal(await w.run('resume'), 0);
    assert.deepEqual([inPlace(l), did(w)], [[null, null], []]);
    // In place, but not read by systemd or not watching: the other one's business too
    for (const name of [WEB_PATH_UNIT, WEB_UNIT]) writeFileSync(join(l.units, name), text(name, OLD));
    w.fake.stale.add(WEB_UNIT);
    assert.equal(await w.run('resume'), 0);
    w.fake.stale.clear();
    assert.equal(await w.run('resume'), 0);
    // Nor are they taken away
    for (const name of [WEB_PATH_UNIT, WEB_UNIT]) rmSync(join(l.release(OLD), 'system', name));
    assert.equal(await w.run('resume'), 0);
    assert.deepEqual([inPlace(l), did(w)], [of(OLD), []]);
});

test('a link at the place of a unit is a mask made by hand: it stays, is named, and nothing is started', async () => {
    for (const name of [WEB_PATH_UNIT, WEB_UNIT]) {
        const { l, fake } = setup();
        bring(l, OLD);
        installRelease(l, NEW);
        symlinkSync('/dev/null', join(l.units, name));
        const said = log();
        assert.equal(await webUnits(l, fake.sc, OLD, said), 'masked');
        assert.equal(readlinkSync(join(l.units, name)), '/dev/null');
        assert.match(said.lines.join('\n'), new RegExp(`${name.replaceAll('.', '\\.')} is a link; it is left as it is`));
        assert.equal(fake.watching, false);
        // Also when the release has no such units: only the other one goes
        assert.equal(await webUnits(l, fake.sc, NEW, said), 'absent');
        assert.ok(lstatSync(join(l.units, name)).isSymbolicLink());
        assert.equal(readdirSync(l.units).filter((n) => n.startsWith('itemlogistics-update.')).length, 1);
        assert.equal(await webUnits(l, fake.sc, NEW, said), 'absent');
    }
});

test('web off: the file for the app to see, no watching, also after a start and an update; web on forgets what holds requests up', async () => {
    const w = setup();
    const { l, fake } = w;
    bring(l, OLD);
    await w.run('resume');
    assert.equal(fake.watching, true);
    assert.equal(await w.run('web', 'off'), 0, w.err.join('\n'));
    assert.deepEqual([fake.watching, statSync(l.webOffFile).mode & 0o777], [false, 0o644]);
    fake.calls.length = 0;
    await w.run('resume');
    assert.equal(await w.run('apply', withUnits.path), 0);
    assert.deepEqual([fake.watching, inPlace(l), fake.calls.includes(START)], [false, of(NEW), false], 'the files are kept up to date');
    ask(l, without);
    assert.equal(await w.run('run'), 1);
    assert.equal(answer(l).code, 'off');
    w.out.length = 0;
    await w.run('status');
    assert.match(w.out.join('\n'), /^browser: {3}requests are switched off \(on again: sudo itemlogistics-update web on\)$/m);
    assert.equal(await w.run('web', 'off'), 0, 'twice is no fault');

    await recordRun(l, { to: NEWER, updated: false, stopped: true }, new Date());
    await rememberFailed(l, NEWER, 'rolled-back');
    assert.equal(await w.run('web', 'on'), 0, w.err.join('\n'));
    assert.deepEqual([fake.watching, existsSync(l.webOffFile), existsSync(l.webStateFile), existsSync(l.failedFile)], [true, false, false, false]);
    ask(l, without);
    assert.equal(await w.run('run'), 0, w.err.join('\n'));
    assert.deepEqual([answer(l).result, webState(l).blocked], ['updated', []]);
    // That release has none: there is nothing to switch on
    assert.equal(await w.run('web', 'on'), 1);
    assert.match(w.err.at(-1)!, /takes no requests from the browser/);
});

test('web on ends the pause for the app too, which reads it from the answer; an answer that is still running is not touched', async (t) => {
    const w = setup();
    const { l } = w;
    bring(l, OLD);
    const made: Answer = { ...newAnswer(newId(), 'update', new Date()), state: 'done', result: 'refused', code: 'space', needMb: 9, message: 'x' };
    const next = await recordRun(l, { to: NEW, updated: false, stopped: false }, new Date());
    await writeAnswer(l.webFile, { ...made, next });
    assert.equal(await w.run('web', 'on'), 0, w.err.join('\n'));
    assert.deepEqual([answer(l), statSync(l.webFile).mode & 0o777], [{ ...made, next: null }, 0o644]);
    for (const content of ['damaged', `${JSON.stringify({ ...made, state: 'running', next })}\n`]) {
        writeFileSync(l.webFile, content);
        assert.equal(await w.run('web', 'on'), 0);
        assert.equal(readFileSync(l.webFile, 'utf8'), content);
    }
    // A full disk: root takes requests again, and it says that the app may not know it
    await w.run('web', 'off');
    await writeAnswer(l.webFile, { ...made, next });
    await fullDisk(t, join(dir, 'probe'), /"state":"done"/);
    assert.equal(await w.run('web', 'on'), 0);
    assert.deepEqual([existsSync(l.webOffFile), answer(l).next], [false, next]);
    assert.match(w.err.at(-1)!, /web\.json could not be written, so the app may still name the end of the pause: ENOSPC/);
});

test('web on with a state that is not valid, with the app down and behind a mask; web off when the unit cannot be stopped', async () => {
    const w = setup();
    const { l, fake } = w;
    bring(l, OLD);
    writeFileSync(l.webStateFile, 'damaged');
    fake.active = false;
    assert.equal(await w.run('web', 'on'), 0);
    assert.match(w.out.at(-1)!, /once the app runs/);
    assert.deepEqual([fake.watching, existsSync(l.webStateFile), inPlace(l)], [false, false, of(OLD)]);
    fake.active = true;
    assert.equal(await w.run('web', 'on'), 0);
    assert.equal(fake.watching, true);
    w.extra = { systemctl: async (...args) => (args[0] === 'stop' ? { code: 1, stdout: '', stderr: 'no' } : await fake.sc(...args)) };
    assert.equal(await w.run('web', 'off'), 1);
    assert.match(w.err.at(-1)!, /are refused from now on, but itemlogistics-update\.path could not be stopped: no/);
    assert.ok(existsSync(l.webOffFile));
    w.extra = {};
    fake.watching = false;
    rmSync(join(l.units, WEB_PATH_UNIT));
    symlinkSync('/dev/null', join(l.units, WEB_PATH_UNIT));
    assert.equal(await w.run('web', 'on'), 1);
    assert.match(w.err.at(-1)!, /still not taken: remove the link by hand/);
    for (const args of [[], ['aus'], ['on', 'off'], ['--off']]) assert.equal(await w.run('web', ...args), 2);
});

test('web off when its file cannot be written: the watching ends all the same, and it says for how long', async (t) => {
    const w = setup();
    const { l, fake } = w;
    bring(l, OLD);
    await w.run('resume');
    await fullDisk(t, join(dir, 'probe'), /switched off at the server/);
    assert.equal(await w.run('web', 'off'), 1);
    assert.deepEqual([fake.watching, existsSync(l.webOffFile)], [false, false]);
    assert.match(w.err[0]!, /web-off could not be written: ENOSPC/);
    assert.match(w.err[1]!, /switched off only until the app starts again/);
    w.extra = { systemctl: async (...args) => (args[0] === 'stop' ? { code: 1, stdout: '', stderr: 'no' } : await fake.sc(...args)) };
    fake.watching = true;
    assert.equal(await w.run('web', 'off'), 1);
    assert.match(w.err.at(-1)!, /are still taken: itemlogistics-update\.path could not be stopped: no/);
    // Switched off already: nothing has to be written
    w.extra = {};
    writeFileSync(l.webOffFile, '');
    assert.equal(await w.run('web', 'off'), 0);
    assert.equal(fake.watching, false);
});

test('web on changes nothing while install.sh or another updater runs, and starts the watching without the lock', async () => {
    const w = setup();
    const { l, fake } = w;
    bring(l, OLD);
    await w.run('web', 'off');
    await recordRun(l, { to: NEWER, updated: false, stopped: true }, new Date());
    await rememberFailed(l, NEWER, 'rolled-back');
    const before = [snapshot(l.state), inPlace(l)];
    fake.calls.length = 0;
    mkdirSync(join(l.proc, '4711'));
    for (const [args, says] of [['sh\0/root/pkg/app/system/install.sh\0', /install\.sh runs/], ['node\0/x/update.mjs\0rollback\0', /another itemlogistics-update runs/]] as const) {
        writeFileSync(join(l.proc, '4711/cmdline'), args);
        if (args.startsWith('node')) writeFileSync(l.lockFile, '4711 rollback\n');
        assert.equal(await w.run('web', 'on'), 1);
        assert.match(w.err.at(-1)!, says);
        rmSync(l.lockFile, { force: true });
        assert.deepEqual([[snapshot(l.state), inPlace(l)], existsSync(l.webOffFile), fake.calls], [before, true, []]);
    }
    rmSync(join(l.proc, '4711'), { recursive: true });
    let held: boolean | undefined;
    w.extra = { systemctl: async (...args) => {
        if (args[0] === 'start') held = existsSync(l.lockFile);
        return await fake.sc(...args);
    } };
    assert.equal(await w.run('web', 'on'), 0, w.err.join('\n'));
    assert.deepEqual([held, fake.watching, inPlace(l)], [false, true, of(OLD)]);
});

test('status says whether requests are taken, from when, and which versions are not', async () => {
    const w = setup();
    const { l, fake } = w;
    const line = async () => {
        w.out.length = 0;
        await w.run('status');
        return w.out.find((s) => s.startsWith('browser:'));
    };
    assert.equal(await line(), 'browser:   requests are not taken: itemlogistics-update.path is inactive');
    fake.watching = true;
    assert.equal(await line(), 'browser:   requests are taken');
    const next = await recordRun(l, { to: NEW, updated: false, stopped: true }, new Date());
    assert.equal(await line(), `browser:   requests are taken, the next one from ${next} on; only at the terminal or after web on, as they did not succeed: ${NEW}`);
    writeFileSync(l.webStateFile, '{}');
    assert.match((await line())!, /^browser: {3}requests are taken; .*web-state\.json is not valid.*web on/);
});

/** Another updater holds the lock, with an answer for the browser that says running or not. Its end: once it is gone. */
async function busy(l: Layout, running: boolean): Promise<() => Promise<void>> {
    const made = newAnswer(newId(), 'update', new Date());
    await writeAnswer(l.webFile, running ? made : { ...made, state: 'done', result: 'updated' });
    mkdirSync(join(l.proc, '4243'), { recursive: true });
    writeFileSync(join(l.proc, '4243/cmdline'), 'node\0/opt/itemlogistics/updater/node/update.mjs\0run\0');
    writeFileSync(l.lockFile, '4243 apply\n');
    return async () => {
        // The answer first, the lock last, as a run ends
        await writeAnswer(l.webFile, { ...made, state: 'done', result: 'updated' });
        await new Promise((resolve) => setTimeout(resolve, 700));
        rmSync(join(l.proc, '4243'), { recursive: true });
        rmSync(l.lockFile);
    };
}
const WAITS = /^a request from the browser is carried out; waiting for its end \(at most (\d+) minutes\)$/;

test('apply and rollback wait for a run from the browser, but not for another updater and not without end', async () => {
    assert.equal(WEB_WAIT_MS, 600_000);
    const w = setup();
    const { l } = w;
    let end = await busy(l, false);
    assert.equal(await w.run('apply', withUnits.path), 1);
    assert.match(w.err.at(-1)!, /another itemlogistics-update runs \(process 4243, apply\)/);
    assert.equal(w.out.some((line) => WAITS.test(line)), false, 'refused at once');

    for (const args of [['apply', withUnits.path], ['rollback', '--yes']]) {
        await busy(l, true).then((f) => { end = f; });
        w.out.length = 0;
        const run = w.run(...args);
        await until(() => w.out.some((line) => WAITS.test(line)));
        await end();
        assert.equal(await run, 0, w.err.join('\n'));
        assert.deepEqual(w.out.filter((line) => WAITS.test(line)).map((line) => WAITS.exec(line)![1]), ['10'], 'one line');
    }

    end = await busy(l, true);
    w.extra = { webWaitMs: 300 };
    assert.equal(await w.run('apply', withUnits.path), 1);
    assert.match(w.err.at(-1)!, /another itemlogistics-update runs/);
    // A second request does not wait, and neither do the others
    w.extra = {};
    assert.equal(await w.run('prune'), 1);
    ask(l, withUnits);
    w.out.length = 0;
    assert.equal(await w.run('run'), 1);
    assert.equal(w.out.some((line) => WAITS.test(line)), false);
    await end();
});

test('the nightly renewal waits for a run from the browser instead of skipping the night', async (t) => {
    const s = await certServer(dir);
    t.after(() => s.close());
    assert.equal(await s.cert(['init', '--domain', 'lager.example']), 0, s.err.join('\n'));
    const end = await busy(s.l, true);
    const run = s.cert(['renew-if-due']);
    await until(() => s.err.some((line) => WAITS.test(line)));
    await end();
    assert.equal(await run, 0);
    assert.doesNotMatch(s.out.join('\n'), /skipped/);
    const other = await busy(s.l, false);
    assert.equal(await s.cert(['renew-if-due']), 0);
    assert.match(s.out.join('\n'), /renew-if-due: skipped: another itemlogistics-update runs/);
    await other();
});
