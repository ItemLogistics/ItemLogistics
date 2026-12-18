// `server.mjs https use-local|restore` (src/https-cli.ts): the app's HTTPS settings in a database with the AppSettings
// table as EF Core makes it, in-process and through the real entry point (src/main.ts) as a child process.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, symlinkSync } from 'node:fs';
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
