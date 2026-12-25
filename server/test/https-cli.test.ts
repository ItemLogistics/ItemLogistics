// `server.mjs https use-local|restore|status` (src/https-cli.ts): the app's HTTPS settings in a database with the AppSettings
// table as EF Core makes it, in-process and through the real entry point (src/main.ts) as a child process.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, readFileSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { httpsCommand } from '../src/https-cli.ts';
import { makeDatabase, settingsOf } from './cert-helpers.ts';
import { workFolder } from './update-helpers.ts';

const dir = workFolder();
let folders = 0;
const mainTs = fileURLToPath(new URL('../src/main.ts', import.meta.url));

function data(settings: Record<string, string | null> = {}): string {
    const folder = join(dir, `data-${++folders}`);
    mkdirSync(folder);
    makeDatabase(join(folder, 'inventory.db'), settings);
    return folder;
}

function call(args: string[], { uid = 1000, stdin = '' } = {}): { code: number; out: string[]; err: string[] } {
    const out: string[] = [];
    const err: string[] = [];
    const code = httpsCommand(args, { out: (l) => out.push(l), err: (l) => err.push(l), stdin: () => stdin, uid });
    return { code, out, err };
}

test('use-local sets manual HTTPS without a password, reports the settings before; restore puts them back', () => {
    const folder = data({ 'https.enabled': 'false', 'https.mode': 'letsencrypt', 'https.cert.password': 'secret', 'https.domain': 'x' });
    const r = call(['use-local', '--data', folder, '--port', '8443']);
    assert.equal(r.code, 0, r.err.join('\n'));
    const said = JSON.parse(r.out[0]!);
    assert.deepEqual(said, {
        event: 'https-use-local', port: 8443,
        before: { 'https.enabled': 'false', 'https.mode': 'letsencrypt', 'https.port': null, 'https.cert.password': 'secret' },
    });
    assert.deepEqual(settingsOf(join(folder, 'inventory.db')),
        { 'https.domain': 'x', 'https.enabled': 'true', 'https.mode': 'manual', 'https.port': '8443' });
    const db = new DatabaseSync(join(folder, 'inventory.db'));
    const row = db.prepare("SELECT UpdatedAt FROM AppSettings WHERE Key = 'https.enabled'").get() as { UpdatedAt: string };
    db.close();
    assert.match(row.UpdatedAt, /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(\.\d{1,7})?$/, 'written as EF Core writes a DateTime');

    const back = call(['restore', '--data', folder], { stdin: JSON.stringify(said.before) });
    assert.equal(back.code, 0, back.err.join('\n'));
    assert.deepEqual(settingsOf(join(folder, 'inventory.db')),
        { 'https.cert.password': 'secret', 'https.domain': 'x', 'https.enabled': 'false', 'https.mode': 'letsencrypt' });

    const keep = data({ 'https.port': '9443' });
    const kept = call(['use-local', '--data', keep]);
    assert.equal(JSON.parse(kept.out[0]!).port, 9443, 'without --port the setting stays');
    assert.equal(JSON.parse(call(['use-local', '--data', data()]).out[0]!).port, 443, 'none set: 443');
});

test('use-local refuses root, a missing or linked database, a database without AppSettings and bad ports', () => {
    const folder = data();
    const root = call(['use-local', '--data', folder], { uid: 0 });
    assert.equal(root.code, 1);
    assert.match(root.err[0]!, /never as root/);
    assert.deepEqual(settingsOf(join(folder, 'inventory.db')), {});
    const empty = join(dir, 'empty');
    mkdirSync(empty);
    assert.match(call(['use-local', '--data', empty]).err[0]!, /inventory\.db is missing: start the app once first/);
    const linked = join(dir, 'linked');
    mkdirSync(linked);
    symlinkSync(join(folder, 'inventory.db'), join(linked, 'inventory.db'));
    assert.match(call(['use-local', '--data', linked]).err[0]!, /is not a regular file/);
    const bare = join(dir, 'bare');
    mkdirSync(bare);
    new DatabaseSync(join(bare, 'inventory.db')).close();
    assert.match(call(['use-local', '--data', bare]).err[0]!, /has no AppSettings table/);
    for (const port of ['80', '5050', '0', '70000', 'x']) assert.equal(call(['use-local', '--data', folder, '--port', port]).code, 1, port);
    assert.match(call(['use-local', '--data', 'relative']).err[0]!, /not an absolute path/);
    assert.match(call(['restore', '--data', folder], { stdin: '{"https.enabled":"true"}' }).err[0]!, /must name exactly/);
    assert.match(call(['restore', '--data', folder], { stdin: 'nope' }).err[0]!, /stdin is not JSON/);
    for (const args of [[], ['use-local'], ['use-local', '--data'], ['restore', '--data', folder, '--port', '1'], ['other', '--data', folder]]) {
        assert.equal(call(args).code, 2, args.join(' '));
    }
});

test('status says what the server would serve, for each mode, changes nothing and never shows the password', () => {
    const status = (settings: Record<string, string | null>) => {
        const folder = data(settings);
        const before = settingsOf(join(folder, 'inventory.db'));
        const r = call(['status', '--data', folder]);
        assert.deepEqual([r.code, r.err], [0, []]);
        assert.equal(r.out.length, 1);
        assert.deepEqual(settingsOf(join(folder, 'inventory.db')), before);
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

test('status opens the database read-only: what an app that was cut off left beside it stays as it is', () => {
    // A connection that may write takes the -wal file into the database when it closes as the last one
    const folder = data({ 'https.enabled': 'false' });
    const left = join(dir, 'status-left');
    mkdirSync(left);
    const app = new DatabaseSync(join(folder, 'inventory.db'));
    try {
        app.exec("UPDATE AppSettings SET Value = 'true'");
        for (const name of ['inventory.db', 'inventory.db-wal']) copyFileSync(join(folder, name), join(left, name));
    } finally {
        app.close();
    }
    const files = () => ['inventory.db', 'inventory.db-wal'].map((name) => readFileSync(join(left, name)));
    const before = files();
    assert.ok(before[1]!.length > 0);
    assert.equal(JSON.parse(call(['status', '--data', left]).out[0]!).enabled, true, 'the row in the -wal file counts');
    assert.deepEqual(files(), before);
});

test('status works beside a writer; it refuses root, a missing table or database, and --port', () => {
    const folder = data({ 'https.enabled': 'true' });
    const app = new DatabaseSync(join(folder, 'inventory.db'));
    try {
        app.exec("BEGIN IMMEDIATE; UPDATE AppSettings SET Value = 'false'");
        assert.equal(JSON.parse(call(['status', '--data', folder]).out[0]!).enabled, true, 'what is saved, without waiting for the writer');
        app.exec('COMMIT');
        assert.equal(JSON.parse(call(['status', '--data', folder]).out[0]!).enabled, false);
    } finally {
        app.close();
    }
    const root = call(['status', '--data', folder], { uid: 0 });
    assert.deepEqual([root.code, root.out], [1, []]);
    assert.match(root.err[0]!, /never as root/);
    const none = join(dir, 'status-none');
    mkdirSync(none);
    const missing = call(['status', '--data', none]);
    assert.deepEqual([missing.code, missing.out], [1, []]);
    assert.match(missing.err[0]!, /https status: refused: .*inventory\.db is missing/);
    new DatabaseSync(join(none, 'inventory.db')).close();
    assert.match(call(['status', '--data', none]).err[0]!, /has no AppSettings table/);
    assert.equal(call(['status', '--data', folder, '--port', '443']).code, 2);
    assert.equal(call(['status']).code, 2);
});

test('the entry point: node main.ts https use-local runs the command and exits', () => {
    const folder = data();
    const r = spawnSync(process.execPath, [mainTs, 'https', 'use-local', '--data', folder, '--port', '8443'], { encoding: 'utf8', env: {} });
    if (process.getuid?.() === 0) {
        assert.equal(r.status, 1);
        return;
    }
    assert.equal(r.status, 0, r.stderr);
    assert.equal(JSON.parse(r.stdout).event, 'https-use-local');
    assert.equal(settingsOf(join(folder, 'inventory.db'))['https.mode'], 'manual');
    const wrong = spawnSync(process.execPath, [mainTs, 'https'], { encoding: 'utf8', env: {} });
    assert.equal(wrong.status, 2);
});
