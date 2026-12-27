// The updater of a server whose data is in PostgreSQL (#50, update/database.ts): the database is never copied, put back or explained as a
// file, an old inventory.db in the data folder stays as it is, and every message says so. All of it below a root folder with a stand-in
// for systemctl; the ways of SQLite are in update-*.test.ts. With a real PostgreSQL: postgres-update.test.ts.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readdirSync, readFileSync, readlinkSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { HEAD_NOTE } from '../src/db/audit-head-file.ts';
import { listBackups, readBackup, takeBackup } from '../src/update/backup.ts';
import { run, type Context } from '../src/update/cli.ts';
import { addressIn, copySince } from '../src/update/database.ts';
import type { Layout } from '../src/update/paths.ts';
import { carryProbe } from '../src/update/sessions-carry.ts';
import { stateText, type RunRecord } from '../src/update/state.ts';
import { closeLeft } from '../src/update/web-close.ts';
import { newAnswer, writeAnswer } from '../src/update/web-files.ts';
import { newKey, trust, workFolder } from './update-helpers.ts';
import { DATA_FILES, DB, fakeService, healthAnswer, healthServer, makeRoot, NEW, OLD, releaseFiles, WAL, writeSignedPackage, type FakeService } from './update-root.ts';
import { answer, ask, makeInbox, newId } from './update-web.ts';

const dir = workFolder(), key = newKey('test-database');
let active: { l: Layout; fake: FakeService; says?: () => string } | undefined;
const { port, server } = await healthServer(() => active?.says?.() ?? (active ? healthAnswer(active.l, active.fake) : 'Unhealthy'));
after(() => server.close());
const good = writeSignedPackage(join(dir, 'stick'), NEW, key);

const MARKER = 'Geheim-4711', PLACE = 'PostgreSQL inventar on db.example:5433';
const ENV = `# the data of this server\nITEMLOGISTICS_DATABASE=postgres://lager@db.example:5433/inventar\nITEMLOGISTICS_DATABASE_PASSWORD="${MARKER} x"\n`;
/** The files an updater must not touch here: an old database, and what only a way back of SQLite writes. */
const OLD_FILES: [string, string | Buffer][] = [['inventory.db', DB], ['inventory.db-wal', WAL], [HEAD_NOTE, 'the note of the history']];

const usesPostgres = (l: Layout, text = ENV): void => {
    mkdirSync(dirname(l.databaseFile), { recursive: true });
    writeFileSync(l.databaseFile, text, { mode: 0o600 });
};

function setup(t?: { extra?: Partial<Context> }) {
    const { l } = makeRoot(dir), fake = fakeService(l, port), lines: string[] = [];
    makeInbox(l);
    usesPostgres(l);
    writeFileSync(join(l.data, HEAD_NOTE), 'the note of the history');
    active = { l, fake };
    const s = {
        l, fake, lines,
        said: () => lines.join('\n'),
        run: (...argv: string[]) => run(argv, {
            keys: trust([key, 'test']), root: l.root, systemctl: fake.sc, selftest: async () => true, waitMs: 300,
            io: { out: (line) => lines.push(line), err: (line) => lines.push(line) }, ...t?.extra,
        }),
        /** Everything the updater said or wrote, but for the copies of the folders. */
        everything: () => [...lines, ...[l.statusFile, l.webFile].filter((f) => existsSync(f)).map((f) => readFileSync(f, 'utf8')),
            ...readdirSync(l.state).map((name) => readFileSync(join(l.state, name), 'utf8')),
            ...readdirSync(l.backups).map((name) => readFileSync(join(l.backups, name, 'backup.json'), 'utf8'))].join('\n'),
    };
    return s;
}
type Setup = ReturnType<typeof setup>;
const status = (l: Layout) => JSON.parse(readFileSync(l.statusFile, 'utf8')) as Record<'result' | 'message' | 'databaseStays', string>;

/** The new version changes the certificate, and the tables after a copy of its own, whose path is given. */
function migrates(s: Setup): string {
    const copy = join(s.l.data, 'backups', `${new Date(Date.now() + 60_000).toISOString().replace(/[-:.]/g, '')}-migrate-to-0002_more.db`);
    writeFileSync(join(s.l.data, 'backups', '20260101T000000000Z-migrate-to-0001_start.db'), 'of an earlier update');
    s.fake.onStart = (v) => {
        if (v !== NEW) return;
        writeFileSync(join(s.l.data, 'https.pfx'), 'a newer certificate');
        writeFileSync(copy, 'a copy');
    };
    return copy;
}

/** The old database lies there with its bytes, no set has it, nothing was carried, and nobody was told to put it back. */
function assertUntouched(s: Setup, what: string): void {
    for (const [name, bytes] of OLD_FILES) assert.deepEqual(readFileSync(join(s.l.data, name)), Buffer.from(bytes), `${what}: ${name}`);
    assert.deepEqual(readdirSync(s.l.data).filter((n) => n.startsWith('.')), [], what);
    for (const name of readdirSync(s.l.backups)) assert.deepEqual(readdirSync(join(s.l.backups, name)).sort(), ['backup.json', 'ca', 'complete', 'data', 'units'], what);
    const all = s.everything();
    assert.doesNotMatch(all, /delete inventory\.db|copy the inventory\.db|are lost|on the data of the backup set|sign-ins of the replaced/, what);
    assert.ok(!all.includes(MARKER) && !all.includes('lager@'), `${what}: neither password nor account`);
}

test('database.env is read as systemd reads it, and what it could read in another way is refused without its content', () => {
    const A = 'postgres://a@b/c';
    for (const [text, address] of [
        ['', null], ['# ITEMLOGISTICS_DATABASE=x\n\n ; x\n', null], [`ITEMLOGISTICS_DATABASE=${A}`, A], [`  ITEMLOGISTICS_DATABASE = "${A}"  \r\nX=1`, A],
        [`ITEMLOGISTICS_DATABASE='${A}'\n`, A], ['ITEMLOGISTICS_DATABASE=\n', null], ['ITEMLOGISTICS_DATABASE=""', null], [`ITEMLOGISTICS_DATABASE=x\nITEMLOGISTICS_DATABASE=${A}`, A],
        [`ITEMLOGISTICS_DATABASE=${A}\nITEMLOGISTICS_DATABASE=`, null], [`ITEMLOGISTICS_DATABASE_PASSWORD=a\\b#'"c = d\nITEMLOGISTICS_DATABASE=${A}`, A],
        [`ITEMLOGISTICS_DATABASE_PASSWORD="a\\"b"\nITEMLOGISTICS_DATABASE=${A}`, A],
    ] as const) assert.equal(addressIn(text), address, text);
    for (const [text, line] of [
        [`X=1\n${MARKER}\n`, 2], [`export ITEMLOGISTICS_DATABASE=${MARKER}`, 1], [`# x\n\nX='${MARKER}\nITEMLOGISTICS_DATABASE=a'`, 3], [`X="${MARKER}\\"`, 1],
        [`X=${MARKER}\\\nITEMLOGISTICS_DATABASE=a`, 1], [`# ${MARKER} \\\nITEMLOGISTICS_DATABASE=a`, 1], ['#\\', 1], [`ITEMLOGISTICS_DATABASE=a\\${MARKER}`, 1], [`X="a"${MARKER}`, 1],
    ] as const) {
        assert.throws(() => addressIn(text), (e: Error) => e.message.startsWith(`line ${line} cannot be read`) && !e.message.includes(MARKER), text);
    }
});

test('an address the updater cannot use refuses an update and a rollback before anything stops', async () => {
    const s = setup();
    const refused = async (why: RegExp) => {
        for (const argv of [['apply', good.path], ['rollback', '--keep-data', '--yes']]) {
            s.lines.length = 0;
            assert.equal(await s.run(...argv), 1);
            assert.match(s.said(), why, argv[0]);
            assert.ok(!s.said().includes(MARKER));
            assert.deepEqual(s.fake.calls.filter((c) => /^(stop|start)/.test(c)), []);
            assert.equal(existsSync(s.l.stateFile), false);
        }
    };
    const set = await takeBackup(s.l, NEW, OLD, new Date(), 'postgres');
    assert.deepEqual([set.info.database, set.info.files, set.integrity], ['postgres', [], null]);
    mkdirSync(s.l.release(NEW), { recursive: true });
    for (const [path, [data, mode]] of Object.entries(releaseFiles(NEW))) {
        mkdirSync(dirname(join(s.l.release(NEW), path)), { recursive: true });
        writeFileSync(join(s.l.release(NEW), path), data, { mode });
    }
    usesPostgres(s.l, `ITEMLOGISTICS_DATABASE=postgres://a:${MARKER}@b/c`);
    await refused(/refused: .*database\.env: ITEMLOGISTICS_DATABASE must not have the password in it/);
    usesPostgres(s.l, `X=1\n${MARKER}`);
    await refused(/refused: .*database\.env: line 2 cannot be read/);
    rmSync(s.l.databaseFile);
    symlinkSync('/etc/hostname', s.l.databaseFile);
    await refused(/refused: .*database\.env: cannot be read \(ELOOP\)/);
    rmSync(s.l.databaseFile);
    // Only the app would find it there
    const real = s.fake.sc, shown = `A=1 "ITEMLOGISTICS_DATABASE=postgres://a:${MARKER}@b/c"\n`;
    active = { l: s.l, fake: Object.assign(s.fake, { sc: async (...args: string[]) => (args[2] === 'Environment' ? { code: 0, stdout: shown, stderr: '' } : real(...args)) }) };
    await refused(/refused: ITEMLOGISTICS_DATABASE is set in an Environment= line of itemlogistics\.service or of one of its drop-ins.*set it in .*database\.env instead/);
});

test('an update: the set has no database and says so, and before the stop the updater says what a way back does not do', async () => {
    const s = setup();
    migrates(s);
    // Not looked at, so also what refuses an update with SQLite is of no interest
    rmSync(join(s.l.data, 'inventory.db-wal'));
    symlinkSync('/etc/hostname', join(s.l.data, 'inventory.db-wal'));
    carryProbe.opened = (file) => assert.fail(file);
    assert.equal(await s.run('apply', good.path), 0, s.said());
    const [{ set } = { set: null }] = await listBackups(s.l);
    assert.deepEqual([set?.info.format, set?.info.database, set?.info.files], [2, 'postgres', []]);
    assert.deepEqual(readFileSync(join(s.l.data, 'inventory.db')), DB);
    const said = s.said(), told = said.indexOf(`the database (${PLACE}) is not in the backup set. If the update fails, ${OLD} comes back, but the data does not go back`);
    assert.ok(told > 0 && told < said.indexOf('stopping itemlogistics'), said);
    assert.ok(said.includes(`A copy that ${NEW} makes before it changes the tables is in ${join(s.l.data, 'backups')}`));
    assert.match(said, /backup set .*: without the database \(PostgreSQL inventar on db\.example:5433\); /);
    s.lines.length = 0;
    await s.run('status');
    assert.match(s.said(), /^database: {2}PostgreSQL inventar on db\.example:5433; it is in no backup set/m);
    assert.match(s.said(), /: without the database \(PostgreSQL\), \d+ KB/);

    // A set that does not name its database, or has files with PostgreSQL, is none
    const file = join(set!.dir, 'backup.json'), text = readFileSync(file, 'utf8');
    for (const wrong of [{ database: undefined }, { database: 'x' }, { files: [{ name: 'inventory.db', size: 1, sha256: 'a'.repeat(64), mode: 0, uid: 0, gid: 0 }] }]) {
        writeFileSync(file, JSON.stringify({ ...JSON.parse(text) as object, ...wrong }));
        assert.equal(await readBackup(s.l, set!.name), null);
    }
});

test('an update that fails: the program, the units and the folder go back, the data stays, and the message names the copy', async () => {
    for (const how of ['unhealthy', 'crashLoop', 'no copy'] as const) {
        const s = setup(), copy = migrates(s);
        if (how === 'crashLoop') s.fake.crashLoop.add(NEW);
        else s.fake.unhealthy.add(NEW);
        if (how === 'no copy') s.fake.onStart = undefined;
        assert.equal(await s.run('apply', good.path), 1);
        const { result, message, databaseStays } = status(s.l);
        assert.deepEqual([result, databaseStays, readlinkSync(s.l.current)], ['rolled-back', true, `releases/${OLD}`]);
        assert.equal(readFileSync(s.l.unitFile, 'utf8'), releaseFiles(OLD)['system/itemlogistics.service']![0]);
        for (const [path, content] of Object.entries(DATA_FILES)) assert.equal(readFileSync(join(s.l.data, path), 'utf8'), content, path);
        assert.ok(message.includes(`; ${OLD} runs again. The database (${PLACE}) was not put back: what was entered stays in it, and ${OLD} works on its tables as they are now.`), message);
        // A version that ends while it starts has not come as far in this stand-in
        assert.ok(message.endsWith(how === 'unhealthy' ? ` is ${copy}.` : ` (it would be in ${join(s.l.data, 'backups')}).`), message);
        assertUntouched(s, how);
    }
    // Before the new version was started there is nothing to say about the data
    const s = setup({ extra: { failAfter: 'switch' } });
    assert.equal(await s.run('apply', good.path), 1);
    assert.deepEqual([status(s.l).databaseStays, /failed \(.*\); 1\.9\.0 runs again\.$/.test(status(s.l).message)], [undefined, true], status(s.l).message);
    assertUntouched(s, 'switch');
});

test('neither version starts: what to do by hand leaves the database alone', async () => {
    const s = setup();
    s.fake.failStart.add(NEW).add(OLD);
    assert.equal(await s.run('apply', good.path), 1);
    const { result, message } = status(s.l);
    assert.equal(result, 'failed');
    assert.match(message, /By hand: .*copy the files of the data\/ folder of .* into .*; the database \(PostgreSQL inventar on db\.example:5433\) was not changed by the updater and stays as it is, and a copy from before a change of its tables, if the app made one, is in .*backups/);
    assertUntouched(s, 'both');

    // The same for a rollback, which also does not look at the old files: with SQLite a link among them refuses it
    const back = setup();
    migrates(back);
    assert.equal(await back.run('apply', good.path), 0, back.said());
    rmSync(join(back.l.data, 'inventory.db-wal'));
    symlinkSync('/etc/hostname', join(back.l.data, 'inventory.db-wal'));
    back.fake.failStart.add(NEW).add(OLD);
    assert.equal(await back.run('rollback', '--yes'), 1);
    assert.equal(status(back.l).result, 'failed', back.said());
    assert.match(status(back.l).message, /By hand: .*releases\/1\.10\.0; if .*copy the files of the data\/ folder of .*; the database \(PostgreSQL inventar on db\.example:5433\) was not changed by the updater/);
    assert.doesNotMatch(back.everything(), /delete inventory\.db|copy the inventory\.db/);
    assert.equal(readlinkSync(join(back.l.data, 'inventory.db-wal')), '/etc/hostname');
});

test('the start waits for a database that comes late: the update waits with it. One that ends meanwhile goes back, and the old version waits too', async () => {
    const wait = (s: Setup, version: string, ready: () => Promise<void> | void): { asked: number } => {
        const seen = { asked: 0 }, real = s.fake.sc;
        let waiting = false;
        Object.assign(s.fake, { sc: async (...args: string[]) => {
            if (args[0] === 'start' && args.length === 2 && readlinkSync(s.l.current) === `releases/${version}`) {
                waiting = true;
                await ready();
                waiting = false;
            }
            // As systemd has a unit that has not said READY: it is activating, and has not ended
            if (waiting && args[0] === 'show' && args[2] === 'SubState') { seen.asked++; return { code: 0, stdout: 'start\n', stderr: '' }; }
            return real(...args);
        } });
        return seen;
    };
    const untilAsked = (seen: () => number) => async () => { while (seen() < 3) await new Promise((r) => { setTimeout(r, 5); }); };
    const late = setup();
    // The page of a server that waits is no "Healthy" either
    let page = 0;
    const seen: { asked: number } = wait(late, NEW, untilAsked(() => seen.asked));
    active = { l: late.l, fake: late.fake, says: () => (++page < 3 ? 'The database cannot be reached just now.' : healthAnswer(late.l, late.fake)) };
    assert.equal(await late.run('apply', good.path), 0, late.said());
    assert.deepEqual([status(late.l).result, readlinkSync(late.l.current), page >= 3], ['updated', `releases/${NEW}`, true]);

    const gone = setup();
    gone.fake.crashLoop.add(NEW);
    const back: { asked: number } = wait(gone, OLD, untilAsked(() => back.asked));
    assert.equal(await gone.run('apply', good.path), 1);
    assert.match(status(gone.l).message, /itemlogistics\.service ended and systemd restarts it again and again .*1\.9\.0 runs again\. The database/);
    assert.deepEqual([status(gone.l).result, back.asked >= 3, readlinkSync(gone.l.current)], ['rolled-back', true, `releases/${OLD}`]);
    assertUntouched(gone, 'gone');
});

test('rollback: the plan says that the data stays and names the copy; --yes puts back the files, --keep-data nothing', async () => {
    for (const keep of [[], ['--keep-data']]) {
        const s = setup(), copy = migrates(s);
        assert.equal(await s.run('apply', good.path), 0, s.said());
        s.lines.length = 0;
        const calls = s.fake.calls.length;
        assert.equal(await s.run('rollback', ...keep), 0);
        const plan = s.said();
        assert.ok(plan.includes(`the database (${PLACE}) stays as it is: the rollback does not bring back the data of `) && plan.includes(` is ${copy}.`), plan);
        assert.equal(/the certificate file was changed since .*HTTPS may not start\. --keep-data/.test(plan), keep.length === 0);
        assert.doesNotMatch(plan, /would be gone|audit history/);
        assert.deepEqual(s.fake.calls.slice(calls).filter((c) => /^(stop|start)/.test(c)), []);
        s.lines.length = 0;
        assert.equal(await s.run('rollback', '--yes', ...keep), 0, s.said());
        assert.deepEqual([status(s.l).result, readlinkSync(s.l.current)], ['reverted', `releases/${OLD}`]);
        // The app is healthy without HTTPS too, so nobody else says it
        const warned = s.said().indexOf('the certificate file was changed since');
        assert.ok(keep.length ? warned < 0 : warned >= 0 && warned < s.said().indexOf('stopping itemlogistics'), s.said());
        assert.equal(/its password in the database stayed: if HTTPS does not start/.test(status(s.l).message), keep.length === 0, status(s.l).message);
        assert.match(status(s.l).message, keep.length ? /\(current data kept\); the database \(PostgreSQL .*\) stays as it is/ : /with the files of the data folder of .*; the database \(PostgreSQL .*\) stays as it is/);
        assert.equal(readFileSync(join(s.l.data, 'https.pfx'), 'utf8'), keep.length ? 'a newer certificate' : DATA_FILES['https.pfx']);
        assertUntouched(s, keep.join());
    }
    // The same certificate, or none any more: nothing to say about it
    for (const gone of [false, true]) {
        const s = setup();
        assert.equal(await s.run('apply', good.path), 0, s.said());
        if (gone) rmSync(join(s.l.data, 'https.pfx'));
        assert.equal(await s.run('rollback', '--yes'), 0, s.said());
        assert.doesNotMatch(s.everything(), /HTTPS/);
    }
    // The older version does not get healthy: the files of now come back
    const s = setup();
    migrates(s);
    assert.equal(await s.run('apply', good.path), 0);
    s.fake.onStart = undefined;
    s.fake.unhealthy.add(OLD);
    assert.equal(await s.run('rollback', '--yes'), 1);
    assert.deepEqual([status(s.l).result, status(s.l).databaseStays, readlinkSync(s.l.current)], ['rolled-back', true, `releases/${NEW}`]);
    assert.equal(readFileSync(join(s.l.data, 'https.pfx'), 'utf8'), 'a newer certificate');
    assertUntouched(s, 'back');
});

test('rollback with a set from the time of the other database: refused before anything stops, but for --keep-data', async () => {
    for (const [then, now, why] of [['sqlite', 'postgres', /holds the data of .*, when it was in inventory\.db, and now it is in the database \(PostgreSQL inventar on/],
        ['postgres', 'sqlite', /has no database, as the data of .* was in PostgreSQL, and now it is in .*inventory\.db/]] as const) {
        const s = setup();
        if (then === 'sqlite') rmSync(s.l.databaseFile);
        assert.equal(await s.run('apply', good.path), 0, s.said());
        if (now === 'sqlite') rmSync(s.l.databaseFile);
        else usesPostgres(s.l);
        const calls = s.fake.calls.length;
        for (const more of [[], ['--yes']]) {
            s.lines.length = 0;
            assert.equal(await s.run('rollback', ...more), 1);
            assert.match(s.said(), why);
            assert.match(s.said(), /keep the current data: itemlogistics-update rollback --keep-data --yes/);
        }
        assert.deepEqual(s.fake.calls.slice(calls).filter((c) => /^(stop|start)/.test(c)), []);
        assert.equal(await s.run('rollback', '--keep-data', '--yes'), 0, s.said());
        assert.equal(readlinkSync(s.l.current), `releases/${OLD}`);
        for (const [name, bytes] of OLD_FILES) assert.deepEqual(readFileSync(join(s.l.data, name)), Buffer.from(bytes), name);
        const fresh = (await listBackups(s.l))[0]!.set!;
        assert.deepEqual([fresh.info.from, fresh.info.database, fresh.info.files.length], [NEW, now, now === 'sqlite' ? 2 : 0]);
    }
});

/** A run that was ended after a step, as it left the server: the new version in place, its set, its record. */
async function cut(step: RunRecord['step'], command: RunRecord['command'] = 'apply'): Promise<Setup> {
    const s = setup();
    const set = await takeBackup(s.l, OLD, NEW, new Date(), 'postgres');
    for (const [path, [data, mode]] of Object.entries(releaseFiles(NEW))) {
        mkdirSync(dirname(join(s.l.release(NEW), path)), { recursive: true });
        writeFileSync(join(s.l.release(NEW), path), data, { mode });
    }
    rmSync(s.l.current);
    symlinkSync(`releases/${NEW}`, s.l.current);
    writeFileSync(s.l.unitFile, releaseFiles(NEW)['system/itemlogistics.service']![0]);
    writeFileSync(join(s.l.data, 'https.pfx'), 'a newer certificate');
    writeFileSync(s.l.stateFile, stateText({ format: 1, command, step, from: OLD, to: NEW, set: set.name }));
    s.fake.active = false;
    return s;
}

test('resume: the files go back, the data does not, and no time of an old inventory.db keeps the app down', async () => {
    for (const [step, result, command] of [['backup', 'interrupted', 'apply'], ['switch', 'interrupted', 'apply'], ['start', 'rolled-back', 'apply'],
        ['back', 'rolled-back', 'apply'], ['restore', 'rolled-back', 'rollback']] as const) {
        const s = await cut(step, command), touched = result === 'rolled-back';
        // With SQLite this is a version that has served since, and the resume refuses
        const later = new Date(Date.now() + 48 * 3600_000);
        utimesSync(join(s.l.data, 'inventory.db'), later, later);
        assert.equal(await s.run('resume'), 0, `${step}: ${s.said()}`);
        assert.deepEqual([status(s.l).result, status(s.l).databaseStays, readlinkSync(s.l.current)], [result, touched ? true : undefined, `releases/${OLD}`], step);
        assert.equal(readFileSync(join(s.l.data, 'https.pfx'), 'utf8'), touched ? DATA_FILES['https.pfx'] : 'a newer certificate', step);
        assert.equal(status(s.l).message.includes(`The database (${PLACE}) was not put back`), touched, step);
        // The set of a rollback is of the current data: its certificate fits the password in the database
        assert.equal(/if HTTPS does not start.*\. It starts next/.test(status(s.l).message), touched && command === 'apply', status(s.l).message);
        assert.equal(existsSync(s.l.stateFile), false);
        assertUntouched(s, step);
    }
    // What the set says counts, also when the file cannot be read or is gone
    for (const text of [`${MARKER}\n`, null]) {
        const s = await cut('start');
        if (text === null) rmSync(s.l.databaseFile); else usesPostgres(s.l, text);
        assert.equal(await s.run('resume'), 0, s.said());
        assert.match(status(s.l).message, text === null ? /The database \(PostgreSQL\) was not put back/ : /The database \(PostgreSQL, but its address in .*database\.env cannot be read\) was not put back/);
        assertUntouched(s, String(text));
    }
    // The app runs although the run is open: what the next start would do
    const s = await cut('start');
    s.fake.active = true;
    await s.run('status');
    assert.match(s.said(), /it goes back to 1\.9\.0 with the files of the data folder of .*; the database stays as it is\. Decide now: sudo itemlogistics-update resume goes back at once; to keep 1\.10\.0/);
    assert.doesNotMatch(s.said(), /discards/);
});

test('a state.json that cannot be read says what to do by hand for the database of now', async () => {
    for (const postgres of [true, false]) {
        const s = setup();
        if (!postgres) rmSync(s.l.databaseFile);
        for (const broken of ['x', null]) {
            rmSync(s.l.stateFile, { force: true });
            if (broken === null) symlinkSync('/etc/hostname', s.l.stateFile); else writeFileSync(s.l.stateFile, broken);
            s.lines.length = 0;
            assert.equal(await s.run('resume'), 1);
            assert.match(s.said(), broken === null ? /is not valid \(a symbolic link\)/ : /is not valid \(not JSON\)/);
            assert.equal(/delete inventory\.db/.test(s.said()), !postgres);
            assert.equal(s.said().includes(`the database (${PLACE}) was not changed by the updater`), postgres);
        }
    }
});

test('a request from the browser gets the same message, and a reason of its own for data that stays', async () => {
    const s = setup();
    migrates(s);
    s.fake.unhealthy.add(NEW);
    ask(s.l, good);
    assert.equal(await s.run('run'), 1);
    const { state, result, code, message } = answer(s.l);
    assert.deepEqual([state, result, code], ['done', 'rolled-back', 'kept']);
    assert.equal(message, status(s.l).message);
    assertUntouched(s, 'web');

    // The same for a run that was killed: once its record is there, once only its status
    const killed = await cut('start'), running = { ...newAnswer(newId(), 'update' as const, new Date()), from: OLD, to: NEW, stopped: true };
    await writeAnswer(killed.l.webFile, running);
    assert.equal(await killed.run('resume'), 0, killed.said());
    const closed = () => [answer(killed.l).state, answer(killed.l).result, answer(killed.l).code, answer(killed.l).message];
    const want = ['done', 'rolled-back', 'kept', status(killed.l).message];
    assert.deepEqual(closed(), want);
    await writeAnswer(killed.l.webFile, running);
    await closeLeft(killed.l, () => new Date());
    assert.deepEqual(closed(), want);
});

test('a run that ended once the files were back, while the old version waited for the database: resume says that the data stayed', async () => {
    for (const step of ['back-done', 'restored'] as const) for (const has of ['set', 'no set', 'sqlite'] as const) {
        const s = await cut(step), name = readdirSync(s.l.backups)[0]!, what = `${step}, ${has}`;
        // A run that was refused after the stop has removed its set
        if (has === 'no set') rmSync(join(s.l.backups, name), { recursive: true });
        if (has === 'sqlite') {
            const file = join(s.l.backups, name, 'backup.json');
            writeFileSync(file, readFileSync(file, 'utf8').replace('"database": "postgres"', '"database": "sqlite"'));
        }
        await writeAnswer(s.l.webFile, { ...newAnswer(newId(), 'update' as const, new Date()), from: OLD, to: NEW, stopped: true });
        assert.equal(await s.run('resume'), 0, s.said());
        const { result, databaseStays, message } = status(s.l), stays = has !== 'sqlite';
        assert.deepEqual([result, databaseStays, answer(s.l).result, answer(s.l).code], ['rolled-back', stays ? true : undefined, 'rolled-back', stays ? 'kept' : 'other'], what);
        assert.equal(answer(s.l).message, message, what);
        assert.ok(has === 'set' ? message.includes(`put back. The database (${PLACE}) was not put back: what was entered stays in it`) && message.endsWith(` (it would be in ${join(s.l.data, 'backups')}).`)
            : message.endsWith(stays ? `; nothing was left to put back. The database (${PLACE}) stays as it is.` : '; nothing was left to put back'), message);
        if (stays) assertUntouched(s, what);
    }
    // A run that had gone well stays one
    const s = await cut('finish');
    assert.equal(await s.run('resume'), 0, s.said());
    assert.deepEqual([status(s.l).result, status(s.l).databaseStays], ['updated', undefined]);
});

test('the copy that is named is the first since the update began, a plain file with a name of the app', async () => {
    const { l } = makeRoot(dir), folder = join(l.data, 'backups'), since = '2027-01-15T09:30:00.000Z';
    const put = (name: string): void => writeFileSync(join(folder, name), '');
    assert.equal(await copySince(l, since), null);
    put('20270115T092959999Z-migrate-to-0002_x.db');
    put('20270115T093100000Z-migrate-to-0002_x.db.tmp');
    put('20270115T093100000Z-migrate-to-0002 x.db');
    symlinkSync('/etc/hostname', join(folder, '20270115T093000001Z-migrate-to-0002_x.db'));
    assert.equal(await copySince(l, since), null);
    put('20270116T093000000Z-migrate-to-0003_y.db');
    put('20270115T093100000Z-migrate-to-0002_x-2.db');
    assert.equal(await copySince(l, since), join(folder, '20270115T093100000Z-migrate-to-0002_x-2.db'));
    rmSync(folder, { recursive: true });
    symlinkSync(dir, folder);
    assert.equal(await copySince(l, since), null, 'a link in the place of the folder is not followed');
});
