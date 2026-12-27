// `server.mjs https use-local|restore|status` (src/https-cli.ts): the app's HTTPS settings in its database, in-process and through
// the real entry point (src/main.ts) as a child process.
// Runs on both databases: a missing or linked inventory.db, and its -wal file, are there with SQLite alone
import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, readFileSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { httpsCommand } from '../src/https-cli.ts';
import { commandFor, emptyPlace, execute, fileOf, folderOf, onlySqlite, openDb, POSTGRES, testPlace, type At, type Place } from './any-db.ts';
import { addSettings, settingsOf } from './cert-helpers.ts';

const mainTs = fileURLToPath(new URL('../src/main.ts', import.meta.url));

/** The database of an app with these settings. */
function data(t: TestContext, settings: Record<string, string | null> = {}): Place {
    const place = testPlace(t);
    addSettings(place, settings);
    return place;
}

/** Runs the command on the data folder of this place, in the environment that goes with it. */
function call(at: At, args: string[], { uid = 1000, stdin = '' } = {}): { code: number; out: string[]; err: string[] } {
    const out: string[] = [], err: string[] = [], [command = '', ...more] = args;
    const code = httpsCommand([command, '--data', folderOf(at), ...more], { out: (l) => out.push(l), err: (l) => err.push(l), stdin: () => stdin, uid }, commandFor(at).env);
    return { code, out, err };
}

/** A database that no app has set up. */
function bare(t: TestContext): Place {
    const place = emptyPlace(t);
    mkdirSync(folderOf(place), { recursive: true });
    openDb(place).close();
    return place;
}

test('use-local sets manual HTTPS without a password, reports the settings before; restore puts them back', (t) => {
    const place = data(t, { 'https.enabled': 'false', 'https.mode': 'letsencrypt', 'https.cert.password': 'secret', 'https.domain': 'x' });
    const r = call(place, ['use-local', '--port', '8443']);
    assert.equal(r.code, 0, r.err.join('\n'));
    const said = JSON.parse(r.out[0]!);
    assert.deepEqual(said, {
        event: 'https-use-local', port: 8443,
        before: { 'https.enabled': 'false', 'https.mode': 'letsencrypt', 'https.port': null, 'https.cert.password': 'secret' },
    });
    assert.deepEqual(settingsOf(place),
        { 'https.domain': 'x', 'https.enabled': 'true', 'https.mode': 'manual', 'https.port': '8443' });
    const db = openDb(place);
    const row = db.prepare("SELECT UpdatedAt FROM AppSettings WHERE Key = 'https.enabled'").get() as { UpdatedAt: string };
    db.close();
    assert.match(row.UpdatedAt, /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(\.\d{1,7})?$/, 'written as EF Core writes a DateTime');

    const back = call(place, ['restore'], { stdin: JSON.stringify(said.before) });
    assert.equal(back.code, 0, back.err.join('\n'));
    assert.deepEqual(settingsOf(place),
        { 'https.cert.password': 'secret', 'https.domain': 'x', 'https.enabled': 'false', 'https.mode': 'letsencrypt' });

    const kept = call(data(t, { 'https.port': '9443' }), ['use-local']);
    assert.equal(JSON.parse(kept.out[0]!).port, 9443, 'without --port the setting stays');
    assert.equal(JSON.parse(call(data(t), ['use-local']).out[0]!).port, 443, 'none set: 443');
});

test('use-local refuses root, a database without AppSettings and bad ports', (t) => {
    const place = data(t);
    const root = call(place, ['use-local'], { uid: 0 });
    assert.equal(root.code, 1);
    assert.match(root.err[0]!, /never as root/);
    assert.deepEqual(settingsOf(place), {});
    assert.match(call(bare(t), ['use-local']).err[0]!, /has no AppSettings table/);
    for (const port of ['80', '5050', '0', '70000', 'x']) assert.equal(call(place, ['use-local', '--port', port]).code, 1, port);
    assert.match(call(place, ['restore'], { stdin: '{"https.enabled":"true"}' }).err[0]!, /must name exactly/);
    assert.match(call(place, ['restore'], { stdin: 'nope' }).err[0]!, /stdin is not JSON/);
    const folder = folderOf(place), plain = (args: string[]) => {
        const err: string[] = [];
        return { code: httpsCommand(args, { out: () => assert.fail('it says something'), err: (l) => err.push(l), stdin: () => '', uid: 1000 }, commandFor(place).env), err };
    };
    assert.match(plain(['use-local', '--data', 'relative']).err[0]!, /not an absolute path/);
    for (const args of [[], ['use-local'], ['use-local', '--data'], ['restore', '--data', folder, '--port', '1'], ['other', '--data', folder]]) {
        assert.equal(plain(args).code, 2, args.join(' '));
    }
    assert.deepEqual(settingsOf(place), {});
});

test('a missing or linked inventory.db is refused', onlySqlite('PostgreSQL has no file; one that is away: postgres-commands.test.ts'), (t) => {
    const missing = emptyPlace(t);
    mkdirSync(folderOf(missing), { recursive: true });
    assert.match(call(missing, ['use-local']).err[0]!, /inventory\.db is missing: start the app once first/);
    symlinkSync(fileOf(data(t)), fileOf(missing));
    assert.match(call(missing, ['use-local']).err[0]!, /is not a regular file/);
});

test('status says what the server would serve, for each mode, changes nothing and never shows the password', (t) => {
    const status = (settings: Record<string, string | null>) => {
        const place = data(t, settings);
        const before = settingsOf(place);
        const r = call(place, ['status']);
        assert.deepEqual([r.code, r.err], [0, []]);
        assert.equal(r.out.length, 1);
        assert.deepEqual(settingsOf(place), before);
        assert.doesNotMatch(r.out[0]!, /secret|password/);
        return JSON.parse(r.out[0]!);
    };
    const said = (enabled: boolean, mode: string, port: number) => ({ event: 'https-status', enabled, mode, port });
    assert.deepEqual(status({ 'https.enabled': 'true', 'https.mode': 'manual', 'https.port': '8443', 'https.cert.password': 'secret' }), said(true, 'manual', 8443));
    assert.deepEqual(status({ 'https.enabled': 'true', 'https.mode': 'letsencrypt', 'https.cert.password': 'secret' }), said(true, 'letsencrypt', 443));
    assert.deepEqual(status({ 'https.enabled': 'false', 'https.mode': 'manual' }), said(false, 'manual', 443));
    assert.deepEqual(status({}), said(false, 'manual', 443), 'nothing set');
    assert.deepEqual(status({ 'https.enabled': null, 'https.mode': null, 'https.port': null }), said(false, 'manual', 443), 'rows without a value');
    // Any other mode is manual for the server, and a port that is none is 443
    assert.deepEqual(status({ 'https.enabled': 'true', 'https.mode': 'secret', 'https.port': '99999' }), said(true, 'manual', 443));
});

test('status opens the database read-only: what an app that was cut off left beside it stays as it is', onlySqlite('PostgreSQL has no file; what the command leaves in the folder: postgres-commands.test.ts'), (t) => {
    // A connection that may write takes the -wal file into the database when it closes as the last one
    const place = data(t, { 'https.enabled': 'false' }), at = emptyPlace(t), left = folderOf(at);
    mkdirSync(left, { recursive: true });
    const app = openDb(place);
    try {
        execute(app, "UPDATE AppSettings SET Value = 'true'");
        for (const name of ['inventory.db', 'inventory.db-wal']) copyFileSync(join(folderOf(place), name), join(left, name));
    } finally {
        app.close();
    }
    const files = () => ['inventory.db', 'inventory.db-wal'].map((name) => readFileSync(join(left, name)));
    const before = files();
    assert.ok(before[1]!.length > 0);
    assert.equal(JSON.parse(call(at, ['status']).out[0]!).enabled, true, 'the row in the -wal file counts');
    assert.deepEqual(files(), before);
});

test('status works beside a writer; it refuses root, a missing table or database, and --port', (t) => {
    const place = data(t, { 'https.enabled': 'true' });
    const app = openDb(place);
    try {
        execute(app, "BEGIN IMMEDIATE; UPDATE AppSettings SET Value = 'false'");
        assert.equal(JSON.parse(call(place, ['status']).out[0]!).enabled, true, 'what is saved, without waiting for the writer');
        execute(app, 'COMMIT');
        assert.equal(JSON.parse(call(place, ['status']).out[0]!).enabled, false);
    } finally {
        app.close();
    }
    const root = call(place, ['status'], { uid: 0 });
    assert.deepEqual([root.code, root.out], [1, []]);
    assert.match(root.err[0]!, /never as root/);
    if (!POSTGRES) {
        const missing = call(emptyPlace(t), ['status']);
        assert.deepEqual([missing.code, missing.out], [1, []]);
        assert.match(missing.err[0]!, /https status: refused: .*inventory\.db is missing/);
    }
    assert.match(call(bare(t), ['status']).err[0]!, /has no AppSettings table/);
    assert.equal(call(place, ['status', '--port', '443']).code, 2);
    assert.equal(httpsCommand(['status'], { out: () => {}, err: () => {}, stdin: () => '', uid: 1000 }, commandFor(place).env), 2);
});

test('the entry point: node main.ts https use-local runs the command and exits', (t) => {
    const place = data(t);
    const r = spawnSync(process.execPath, [mainTs, 'https', 'use-local', '--data', folderOf(place), '--port', '8443'], { encoding: 'utf8', env: commandFor(place).env });
    if (process.getuid?.() === 0) {
        assert.equal(r.status, 1);
        return;
    }
    assert.equal(r.status, 0, r.stderr);
    assert.equal(JSON.parse(r.stdout).event, 'https-use-local');
    assert.equal(settingsOf(place)['https.mode'], 'manual');
    const wrong = spawnSync(process.execPath, [mainTs, 'https'], { encoding: 'utf8', env: {} });
    assert.equal(wrong.status, 2);
});
