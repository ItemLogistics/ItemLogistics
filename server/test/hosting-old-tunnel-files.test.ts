// The files the tunnels of earlier releases left in the data folder (hosting/old-tunnel-files.ts): these names go at the start, and
// nothing else; links and folders with other content stay; what cannot be removed is a warning. A public base URL that names a
// tunnel is a warning at every start, and stays as it is.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { chmodSync, mkdirSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test, type TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';
import { removeTunnelFiles, reportTunnelAddress, tunnelHost } from '../src/hosting/old-tunnel-files.ts';
import { historyDb, tempFolder } from './db-helpers.ts';
import type { LogLine } from './front-call-helpers.ts';
import { exitWithin, freePort, start } from './helpers.ts';

const HOSTS = join('.ssh', 'known_hosts'), HOST_KEY = 'serveo.net ssh-rsa AAAAB3Nza\nserveo.net,192.0.2.7 ssh-ed25519 AAAAC3Nza\n';

function folder(t: TestContext, files: Record<string, string>) {
    const data = tempFolder(t);
    for (const [name, content] of Object.entries(files)) {
        mkdirSync(dirname(join(data, name)), { recursive: true });
        writeFileSync(join(data, name), content);
    }
    const lines: LogLine[] = [];
    return {
        data, lines,
        remove: (): void => removeTunnelFiles(data, (level, msg, fields = {}) => void lines.push({ level, msg, fields })),
        left: (): string[] => readdirSync(data, { recursive: true, encoding: 'utf8' }).sort(),
    };
}

test('the known files go with one line, their folders once empty; a second start finds nothing', (t) => {
    const parts = [randomUUID(), randomUUID().replaceAll('-', '')].map((id) => `tools/cloudflared.${id}`);
    const names = ['serveo_ed25519', 'serveo_ed25519.pub', 'serveo_key', 'tools/cloudflared', ...parts, HOSTS];
    const f = folder(t, { ...Object.fromEntries(names.map((name) => [name, 'x'])), [HOSTS]: HOST_KEY, 'inventory.db': 'x', 'https.pfx': 'x' });
    f.remove();
    assert.deepEqual(f.left(), ['https.pfx', 'inventory.db']);
    assert.deepEqual(f.lines.map(({ level, fields }) => [level, fields['event'], String(fields['files']).split(', ').sort()]), [['info', 'tunnel-files', names.sort()]]);
    f.remove();
    assert.equal(f.lines.length, 1);
});

test('everything else stays: other names, a known_hosts with other hosts, folders with other content', (t) => {
    const names = ['serveo_ed25519.txt', 'serveo_ed25519x', 'tools/cloudflared.conf', 'tools/cloudflared.1234', 'tools/other', 'cloudflared', '.ssh/id_ed25519'];
    const f = folder(t, { ...Object.fromEntries(names.map((name) => [name, 'x'])), 'tools/cloudflared': 'x', [HOSTS]: `${HOST_KEY}backup.example ssh-rsa AAAA\n` });
    f.remove();
    assert.deepEqual(f.left(), [...names, HOSTS, '.ssh', 'tools'].sort());
    for (const text of ['', 'serveo.network ssh-rsa AAAA\n', '# note\n']) {
        const g = folder(t, { [HOSTS]: text });
        g.remove();
        assert.deepEqual([g.left(), g.lines], [['.ssh', HOSTS], []], JSON.stringify(text));
    }
});

test('no link is followed or removed, neither a file nor a folder, and a folder with such a name stays', (t) => {
    const target = folder(t, { 'cloudflared': 'x', 'key': 'x', 'known_hosts': HOST_KEY });
    const f = folder(t, { 'serveo_key/file': 'x' });
    symlinkSync(target.data, join(f.data, 'tools'));
    symlinkSync(target.data, join(f.data, '.ssh'));
    symlinkSync(join(target.data, 'key'), join(f.data, 'serveo_ed25519'));
    const g = folder(t, { 'tools/x': 'x', '.ssh/x': 'x' });
    symlinkSync(join(target.data, 'cloudflared'), join(g.data, 'tools', 'cloudflared'));
    symlinkSync(join(target.data, 'known_hosts'), join(g.data, HOSTS));
    for (const { remove, left, lines } of [f, g]) {
        const before = left();
        remove();
        assert.deepEqual([left(), lines], [before, []]);
    }
    assert.deepEqual(target.left(), ['cloudflared', 'key', 'known_hosts']);
    // A data folder that is itself a link is the data folder all the same
    const real = folder(t, { 'serveo_key': 'x' }), link = join(tempFolder(t), 'data');
    symlinkSync(real.data, link);
    removeTunnelFiles(link, () => {});
    assert.deepEqual(real.left(), []);
});

test('what cannot be removed is a warning, and what went before it is named', { skip: process.getuid?.() === 0 }, (t) => {
    const f = folder(t, { 'serveo_ed25519': 'x', 'tools/cloudflared': 'x' });
    chmodSync(join(f.data, 'tools'), 0o500);
    f.remove();
    chmodSync(join(f.data, 'tools'), 0o700);
    assert.deepEqual(f.lines.map(({ level, fields }) => [level, fields['event'], fields['files'] ?? /EACCES/.test(String(fields['error']))]),
        [['warn', 'tunnel-files', true], ['info', 'tunnel-files', 'serveo_ed25519']]);
    assert.deepEqual(f.left(), ['tools', 'tools/cloudflared']);
    const missing = folder(t, {});
    removeTunnelFiles(join(missing.data, 'none'), () => assert.fail('nothing to say'));
});

/** A database with this public base URL */
function dbWith(file: string, address: string): void {
    historyDb('05923f4', file);
    const db = new DatabaseSync(file);
    db.prepare("INSERT INTO AppSettings (Key, Value, UpdatedAt) VALUES ('app.publicBaseUrl', ?, 'x')").run(address);
    db.close();
}

test('a public base URL that names a tunnel is one warning with its host, other addresses are none; a database that cannot be read is a warning too', (t) => {
    for (const [address, host] of [
        ['https://shop.loca.lt', 'shop.loca.lt'], [' https://Shop.ServeoUserContent.com:443/x ', 'shop.serveousercontent.com'],
        ['https://shop.serveo.net/', 'shop.serveo.net'], ['http://a-b-c.trycloudflare.com', 'a-b-c.trycloudflare.com'], ['https://shop.loca.lt.', 'shop.loca.lt.'],
        ['https://shop.example.com', null], ['https://loca.lt.example.com', null], ['https://notloca.lt', null], ['https://shop.example.com/x.loca.lt', null],
        ['no address', null], ['', null], [null, null], [undefined, null],
    ] as const) assert.equal(tunnelHost(address), host, String(address));
    const lines: unknown[] = [], file = join(tempFolder(t), 'inventory.db');
    const report = (path: string): void => reportTunnelAddress(path, (level, _msg, fields = {}) => void lines.push([level, fields['event'], fields['host'] ?? typeof fields['error']]));
    dbWith(file, 'https://user:secret@shop.loca.lt/x');
    report(file);
    report(join(dirname(file), 'none.db'));
    assert.deepEqual(lines, [['warn', 'tunnel-address', 'shop.loca.lt'], ['warn', 'tunnel-address', 'string']]);
});

test('the server removes them when it starts, and says that the public base URL names a tunnel', async (t) => {
    const f = folder(t, { 'tools/cloudflared': 'x', 'serveo_ed25519': 'x' });
    dbWith(join(f.data, 'inventory.db'), 'https://shop.loca.lt');
    const port = await freePort();
    const running = start(fileURLToPath(new URL('./front-start-child.ts', import.meta.url)), { env: {
        INVENTORYSTORE_DATA: f.data, INVENTORYSTORE_PROXY_PORT: String(port), ITEMLOGISTICS_NODE_OUTBOUND: 'loopback', COZART_LOG_DIR: tempFolder(t) } });
    t.after(() => running.kill());
    await running.ready;
    assert.deepEqual(running.lines().filter((l) => l['event'] === 'tunnel-files').map((l) => l['files']), ['serveo_ed25519, tools/cloudflared']);
    assert.deepEqual(running.lines().filter((l) => l['event'] === 'tunnel-address').map((l) => [l['level'], l['host']]), [['warn', 'shop.loca.lt']]);
    assert.ok(!f.left().some((name) => /tools|serveo/.test(name)), f.left().join());
    // Its address answers as any that does not exist
    for (const [method, path] of [['GET', '/api/tunnel/status'], ['POST', '/api/tunnel/stop']] as const)
        assert.equal((await fetch(`http://127.0.0.1:${port}${path}`, { method })).status, (await fetch(`http://127.0.0.1:${port}/api/none`, { method })).status);
    running.child.kill('SIGTERM');
    assert.deepEqual(await exitWithin(running), { code: 0, signal: null });
    assert.ok(readFileSync(join(f.data, 'inventory.db')).length > 0);
});
