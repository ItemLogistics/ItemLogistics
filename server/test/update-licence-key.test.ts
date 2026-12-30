// The file that encrypts the licence keys (#459, db/licence-key-file.ts) and the updater: every backup set holds it, and it goes back only when none is
// there. The one there now is never replaced or removed, by no rollback, by no way back after an update that failed and by no resume: the database may hold
// licence keys that only its newest line reads. When it lacks a key of the set, the log says where that one is. With SQLite and with PostgreSQL, below a root folder with a stand-in for systemctl.
// Runs on both databases: each case says which one the updater is told, and inventory.db is looked at with SQLite alone
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, readlinkSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { keyFileToEncrypt, LICENCE_KEY_FILE, readKeyFile } from '../src/db/licence-key-file.ts';
import { restoreData, takeBackup } from '../src/update/backup.ts';
import { run } from '../src/update/cli.ts';
import type { Database } from '../src/update/database.ts';
import { Log } from '../src/update/log.ts';
import type { Layout } from '../src/update/paths.ts';
import { prune } from '../src/update/prune.ts';
import { childServer, type Server } from './update-child.ts';
import { newKey, trust, workFolder } from './update-helpers.ts';
import { DATA_FILES, DB, fakeService, healthAnswer, healthServer, makeRoot, migrated, NEW, OLD, writeSignedPackage } from './update-root.ts';

const dir = workFolder(), key = newKey('test-licence-key');
let healthy: () => string = () => 'Unhealthy';
const { port, server } = await healthServer(() => healthy());
after(() => server.close());
const good = writeSignedPackage(join(dir, 'stick'), NEW, key);

const BOTH: readonly Database['kind'][] = ['sqlite', 'postgres'];
const path = (l: Layout): string => join(l.data, LICENCE_KEY_FILE);
const text = (l: Layout): string | null => (existsSync(path(l)) ? readFileSync(path(l), 'utf8') : null);

/** A server whose data is in this database, with a licence.key as the app makes it; its text. */
function root(kind: Database['kind']): { l: Layout; first: string } {
    const { l } = makeRoot(dir);
    if (kind === 'postgres') {
        mkdirSync(dirname(l.databaseFile), { recursive: true });
        writeFileSync(l.databaseFile, 'ITEMLOGISTICS_DATABASE=postgres://lager@db.example/inventar\nITEMLOGISTICS_DATABASE_PASSWORD=x\n', { mode: 0o600 });
    }
    keyFileToEncrypt(l.data);
    return { l, first: text(l)! };
}

/** The file of another server, put here with the line of this one below it, or in its place. */
function another(l: Layout, below = ''): string {
    const other = makeRoot(dir).l;
    keyFileToEncrypt(other.data);
    writeFileSync(path(l), text(other)! + below, { mode: 0o600 });
    return text(l)!;
}

/** The update puts its data back: a file that is no licence.key is the one of the set again. */
const changed = (l: Layout): void => writeFileSync(join(l.data, 'https.pfx'), 'a newer certificate');
const wentBack = (l: Layout, what: string): void => assert.equal(readFileSync(join(l.data, 'https.pfx'), 'utf8'), DATA_FILES['https.pfx'], what);

test('a backup set holds the file; it comes back when none is there, and one that is there stays as it is', async () => {
    const said: string[] = [], log = new Log({ out: () => {}, err: (line) => said.push(line) });
    /** What the log said since the last look: whether it names the file of the set, once, and nothing of a key. */
    const named = (saved: string): boolean => {
        const lines = said.splice(0);
        assert.ok(lines.length < 2 && !/[0-9a-f]{64}/.test(lines.join()), lines.join('\n'));
        return lines.length === 1 && lines[0]!.includes(`${saved} is another one`);
    };
    for (const kind of BOTH) {
        const { l, first } = root(kind), draft = `.${LICENCE_KEY_FILE}.0123456789abcdef.new`;
        // A server that was cut off while it made one: that is no key anybody used
        writeFileSync(join(l.data, draft), 'half');
        const set = await takeBackup(l, OLD, NEW, new Date(), kind), saved = join(set.dir, 'data', LICENCE_KEY_FILE);
        assert.deepEqual([readFileSync(saved, 'utf8'), statSync(saved).mode & 0o777, existsSync(join(set.dir, 'data', draft))], [first, 0o600, false], kind);

        changed(l);
        const both = another(l, first), before = statSync(path(l));
        await restoreData(l, set, log);
        wentBack(l, kind);
        assert.equal(text(l), both, `${kind}: the newer one stays`);
        assert.deepEqual([statSync(path(l)).ino, statSync(path(l)).mtimeMs], [before.ino, before.mtimeMs], `${kind}: nobody wrote to it`);
        assert.deepEqual(said, [], `${kind}: it has the line of the set`);
        // One that cannot be used is not for the updater to judge
        for (const make of [() => writeFileSync(path(l), 'damaged'), () => symlinkSync('/nowhere', path(l)), () => mkdirSync(path(l))]) {
            rmSync(path(l), { recursive: true });
            make();
            const { ino } = lstatSync(path(l));
            await restoreData(l, set, log);
            assert.equal(lstatSync(path(l)).ino, ino, kind);
            assert.ok(named(saved), kind);
        }
        // The other way round, a good one now and a damaged one in the set: its lines would only do harm
        rmSync(path(l), { recursive: true });
        writeFileSync(path(l), 'damaged', { mode: 0o600 });
        const worse = await takeBackup(l, OLD, NEW, new Date(Date.now() + 2_000), kind);
        writeFileSync(path(l), first);
        await restoreData(l, worse, log);
        assert.deepEqual(said, [], `${kind}: the damaged file of the set is not recommended`);
        // Lost, and made anew by the app: it stays, and the set has the only copy of the first key
        rmSync(path(l), { recursive: true });
        keyFileToEncrypt(l.data);
        const anew = text(l);
        await restoreData(l, set, log);
        assert.deepEqual([text(l), named(saved)], [anew, true], kind);

        rmSync(path(l));
        await restoreData(l, set, log);
        assert.deepEqual(said, [], kind);
        assert.deepEqual([text(l), statSync(path(l)).mode & 0o777], [first, 0o600], `${kind}: put back`);
        assert.equal(readKeyFile(l.data)!.keys.length, 1);

        // A set of before the first licence key does not have the file, and takes it from nobody
        rmSync(path(l));
        const older = await takeBackup(l, OLD, NEW, new Date(Date.now() + 5_000), kind);
        await restoreData(l, older, log);
        assert.equal(text(l), null);
        const made = another(l);
        await restoreData(l, older, log);
        assert.equal(text(l), made, `${kind}: made since`);
        assert.deepEqual(said, [], `${kind}: the set has none`);
    }
});

test('an update that fails and a rollback leave the file of now, and a rollback brings back one that is gone', async () => {
    for (const kind of BOTH) for (const command of ['apply', 'rollback', 'rollback that fails'] as const) {
        const { l, first } = root(kind), fake = fakeService(l, port), lines: string[] = [], what = `${kind}: ${command}`;
        healthy = () => healthAnswer(l, fake);
        const go = (...argv: string[]): Promise<number> => run(argv, {
            keys: trust([key, 'test']), root: l.root, systemctl: fake.sc, selftest: async () => true, waitMs: 300, io: { out: (line) => lines.push(line), err: (line) => lines.push(line) },
        });
        let now = first;
        // The new version saves a licence key with a file that has another line in front
        fake.onStart = (v) => { if (v === NEW && now === first) { now = another(l, first); changed(l); } };
        if (command === 'apply') fake.unhealthy.add(NEW);
        assert.equal(await go('apply', good.path), command === 'apply' ? 1 : 0, `${what}\n${lines.join('\n')}`);
        assert.notEqual(now, first, what);
        if (command === 'rollback that fails') fake.unhealthy.add(OLD);
        if (command !== 'apply') assert.equal(await go('rollback', '--yes'), command === 'rollback' ? 0 : 1, `${what}\n${lines.join('\n')}`);
        assert.equal(readlinkSync(l.current), `releases/${command === 'rollback that fails' ? NEW : OLD}`, what);
        if (command !== 'rollback that fails') wentBack(l, what);
        assert.equal(text(l), now, what);
        // Whatever the updater says and logs has nothing of the key in it
        const secret = readKeyFile(l.data)!.keys.map(({ bytes }) => bytes.toString('hex'));
        for (const said of [lines.join('\n'), readFileSync(l.statusFile, 'utf8')]) assert.ok(!secret.some((hex) => said.includes(hex)), what);
    }
    for (const anew of [false, true]) {
        const { l, first } = root('sqlite'), fake = fakeService(l, port), lines: string[] = [], io = { out: () => {}, err: (line: string) => lines.push(line) };
        healthy = () => healthAnswer(l, fake);
        const go = (...argv: string[]): Promise<number> => run(argv, { keys: trust([key, 'test']), root: l.root, systemctl: fake.sc, selftest: async () => true, waitMs: 300, io });
        assert.equal(await go('apply', good.path), 0);
        rmSync(path(l));
        if (anew) keyFileToEncrypt(l.data);
        const now = text(l);
        assert.equal(await go('rollback', '--yes'), 0, lines.join('\n'));
        assert.equal(text(l), now ?? first);
        // The data of before the update is back, and the file that reads its licence keys is only in the set: the log names it
        assert.equal(lines.filter((line) => /stays as it is, but \S+\/data\/licence\.key is another one/.test(line)).length, anew ? 1 : 0, lines.join('\n'));
    }
});

test('the newest set with a key that the file of now lacks is kept for as long as it lacks it, however many sets are newer', async () => {
    for (const kind of BOTH) {
        const { l, first } = root(kind), said: string[] = [], log = new Log({ out: (line) => said.push(line), err: (line) => said.push(line) });
        const take = async (n: number): Promise<string> => (await takeBackup(l, OLD, NEW, new Date(Date.now() + n * 1_000), kind)).name;
        const names = (): string[] => readdirSync(l.backups).sort(), tidied = async (): Promise<string[]> => (said.length = 0, await prune({ l, log }), names());
        const older = await take(0), old = await take(1);
        rmSync(path(l));
        const other = another(l), newer: string[] = [];
        for (let n = 2; n < 8; n++) newer.push(await take(n));
        assert.deepEqual(await tidied(), [old, ...newer.slice(1)].sort(), `${kind}: ${older} has the same key, and one copy is enough`);
        assert.deepEqual(said.filter((line) => line.includes('kept the backup set')).map((line) => line.includes(old)), [true], said.join('\n'));
        assert.ok(!/[0-9a-f]{64}/.test(said.join()), said.join('\n'));
        assert.equal(readFileSync(join(l.backups, old, 'data', LICENCE_KEY_FILE), 'utf8'), first, kind);
        writeFileSync(path(l), other + first);
        assert.deepEqual(await tidied(), newer.slice(1).sort(), `${kind}: its line is in the file now`);
    }
});

test('a run that was cut off: resume leaves the file of now too, at every step whose data goes back', async () => {
    for (const kind of BOTH) for (const [step, args] of [['start', ['apply', good.path]], ['back', ['apply', good.path]], ['restore', ['rollback', '--yes']], ['start', ['rollback', '--yes']]] as const) {
        const { l, first } = root(kind), what = `${kind}: ${args[0]} at ${step}`;
        const s: Server = childServer(l, dir, key, port);
        healthy = () => (s.active() ? 'Healthy' : 'Unhealthy');
        if (kind === 'sqlite') s.mark(`migrate-${NEW}`, migrated(NEW));
        if (args[0] === 'rollback') {
            const updated = await s.run(['apply', good.path]);
            assert.equal(updated.code, 0, updated.stderr);
        } else if (step === 'back') s.mark(`fail-start-${NEW}`);
        const killed = await s.killAt(step, [...args]);
        assert.equal(killed.signal, 'SIGKILL', `${what}: ${killed.stdout}\n${killed.stderr}`);
        const now = another(l, first);
        changed(l);
        const resumed = await s.run(['resume']);
        assert.equal(resumed.code, 0, `${what}: ${resumed.stdout}\n${resumed.stderr}`);
        wentBack(l, what);
        assert.equal(text(l), now, what);
        if (kind === 'sqlite' && args[0] === 'apply') assert.deepEqual(readFileSync(join(l.data, 'inventory.db')), DB, what);
        assert.deepEqual(readdirSync(l.data).filter((name) => name.startsWith('.')), [], what);
    }
});

test('what to do by hand says to keep the file that is there', async () => {
    for (const kind of BOTH) {
        const { l } = root(kind), fake = fakeService(l, port), io = { out: () => {}, err: () => {} };
        healthy = () => 'Unhealthy';
        fake.failStart.add(NEW).add(OLD);
        assert.equal(await run(['apply', good.path], { keys: trust([key, 'test']), root: l.root, systemctl: fake.sc, selftest: async () => true, waitMs: 300, io }), 1);
        assert.match((JSON.parse(readFileSync(l.statusFile, 'utf8')) as { message: string }).message, /copy the files of (?:the|its) data\/ folder.* \(owner itemlogistics, but keep a licence\.key that is there\)/, kind);
    }
});
