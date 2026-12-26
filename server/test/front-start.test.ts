// `start` as a process (front/start.ts): from an empty folder to an answered request, the ports and settings that end
// it, the environment of the programs it starts, and the first thing it does with the database.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { createServer, type AddressInfo } from 'node:net';
import { networkInterfaces } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { runMigrate } from '../src/front/migrate.ts';
import { CSRF_COOKIE, FIELD_NAME, mask } from '../src/signin/csrf.ts';
import type { Log } from '../src/signin/store.ts';
import { endsFirst, MAIN, tempFolder } from './db-helpers.ts';
import type { LogLine } from './front-helpers.ts';
import { exitWithin, freePort, start, START_MS, type Running } from './helpers.ts';
import { rows, setting, until } from './notify-helpers.ts';
import { signinDb } from './signin-helpers.ts';
import { REPOSITORY_TEXTS } from './texts-helpers.ts';

const CHILD = fileURLToPath(new URL('./front-start-child.ts', import.meta.url));

function run(t: { after(fn: () => void): void }, env: Record<string, string>, entry = CHILD): Running {
    return endsFirst(t, start(entry, { env: { ITEMLOGISTICS_NODE_OUTBOUND: 'loopback', ITEMLOGISTICS_LOG_DIR: tempFolder(t), ...env } }));
}

/** `start` runs this file for migrate; the translations then have to be named, as they lie beside the server file. */
const fakeEntry = (entry: string): Record<string, string> => ({ FRONT_ENTRY: entry, ITEMLOGISTICS_NODE_TEXTS: REPOSITORY_TEXTS });

/** Whether the process still runs; one that ended may stay as a zombie where nothing collects it (a CI container). */
function runs(pid: number): boolean {
    try {
        return !/^State:\s*[ZX]/m.test(readFileSync(`/proc/${pid}/status`, 'utf8'));
    } catch {
        return false;
    }
}

const errors = (running: Running): string[] => running.lines().filter((l) => l['level'] === 'error').map((l) => String(l['msg']));

test('from an empty folder: sets up the database, opens the port on IPv4 and IPv6, answers, and stops', async (t) => {
    const data = join(tempFolder(t), 'new', 'data');
    const port = await freePort();
    const running = run(t, { ITEMLOGISTICS_DATA: data, ITEMLOGISTICS_PROXY_PORT: String(port), NODE_NO_WARNINGS: '1', NODE_EXTRA: 'a-secret' });
    assert.equal((await running.ready).port, port);
    assert.equal((await fetch(`http://127.0.0.1:${port}/health`)).status, 200);
    // Some containers have no IPv6
    if (Object.values(networkInterfaces()).flat().some((i) => i?.address === '::1'))
        assert.equal(await (await fetch(`http://[::1]:${port}/health?node=1`)).text(), 'Healthy');
    // The app behind the front, with its files
    assert.match(await (await fetch(`http://127.0.0.1:${port}/i18n/de.js`)).text(), /Abbrechen/);
    assert.equal(rows(join(data, 'inventory.db'), 'SELECT count(*) AS n FROM Users')[0]!['n'], 0);
    // The -wal file stays while the server runs, also when every connection with work has closed, and is gone after the stop
    const wal = join(data, 'inventory.db-wal');
    const { ino } = statSync(wal);
    rows(join(data, 'inventory.db'), 'SELECT count(*) AS n FROM Users');
    assert.equal((await fetch(`http://127.0.0.1:${port}/health`)).status, 200);
    assert.equal(statSync(wal).ino, ino);
    const said = running.lines().filter((l) => l['names'] !== undefined);
    assert.deepEqual(said.map((l) => l['level']), ['warn']);
    // Others may be set around the tests: by the test runner, in a container by the Node image
    const names = String(said[0]!['names']).split(', ');
    assert.ok(['NODE_EXTRA', 'NODE_NO_WARNINGS'].every((n) => names.includes(n)), names.join());
    assert.ok(!running.stdout().includes('a-secret'));
    const order = running.lines().map((l) => String(l['msg']));
    assert.equal(order[0], 'starting');
    const [files, ready, sender] = ['files loaded', 'ready', 'notify-started'].map((msg) => order.indexOf(msg)) as [number, number, number];
    assert.ok(0 < files && files < ready && ready < sender, order.join(', '));
    running.child.kill('SIGTERM');
    assert.deepEqual(await exitWithin(running), { code: 0, signal: null });
    assert.deepEqual(errors(running), []);
    assert.equal(running.lines().at(-1)!['msg'], 'stopped');
    assert.ok(!existsSync(wal));
});

test('the server counts the sign-ins its brake refuses, and writes their number into the audit history as it stops', async (t) => {
    const data = tempFolder(t), db = join(data, 'inventory.db'), port = await freePort();
    copyFileSync(signinDb(t), db);
    setting(db, 'module.audit.enabled', 'true');
    const running = run(t, { ITEMLOGISTICS_DATA: data, ITEMLOGISTICS_PROXY_PORT: String(port) }, MAIN);
    await running.ready;
    const raw = randomBytes(32), statuses: number[] = [];
    for (let i = 0; i < 7; i++) {
        const body = new URLSearchParams({ username: 'nobody', password: 'wrong', [FIELD_NAME]: mask(raw) });
        const res = await fetch(`http://127.0.0.1:${port}/Auth/Login`, { method: 'POST', body, headers: { Cookie: `${CSRF_COOKIE}=${raw.toString('base64url')}` } });
        await res.arrayBuffer();
        statuses.push(res.status);
    }
    assert.deepEqual(statuses, [400, 400, 400, 400, 400, 429, 429]);
    running.child.kill('SIGTERM');
    assert.deepEqual(await exitWithin(running), { code: 0, signal: null });
    const values = rows(db, "SELECT v.Data FROM AuditEntries AS e INNER JOIN AuditValues AS v ON v.EntryId = e.Id WHERE e.Action = 'SignInFailed' ORDER BY e.Id");
    assert.deepEqual(values.map((row) => (JSON.parse(String(row['Data'])) as { values: unknown }).values), [{}, {}, {}, {}, {}, { more: 2 }]);
});

test('a port in use ends the start with 1 and one line that names it', async (t) => {
    const holder = createServer();
    await new Promise<void>((resolve) => holder.listen(0, resolve));
    t.after(() => void holder.close());
    const { port } = holder.address() as AddressInfo;
    const running = run(t, { ITEMLOGISTICS_DATA: tempFolder(t), ITEMLOGISTICS_PROXY_PORT: String(port) });
    assert.deepEqual(await exitWithin(running, START_MS), { code: 1, signal: null });
    const said = running.lines().filter((l) => l['level'] === 'error');
    assert.deepEqual(said.map((l) => [l['msg'], l['error']]), [['cannot listen', `port ${port} is taken by another program`]]);
    // The other server may use the same database, so this one must not have started to send from it
    assert.ok(!running.stdout().includes('notify-started'), running.stdout());
});

test('an old name alone ends the start with 2 and the new name; beside the new one there is one warning and the new one counts', async (t) => {
    const data = join(tempFolder(t), 'data');
    const port = String(await freePort());
    const reason = (running: Running): string => running.lines().filter((l) => l['level'] === 'error').map((l) => String(l['error'])).join();
    const alone = run(t, { ITEMLOGISTICS_DATA: data, INVENTORYSTORE_PROXY_PORT: port }, MAIN);
    assert.deepEqual(await exitWithin(alone, START_MS), { code: 2, signal: null });
    assert.match(reason(alone), /^the setting INVENTORYSTORE_PROXY_PORT has a new name: write ITEMLOGISTICS_PROXY_PORT with the same value/);
    const without = run(t, {}, MAIN);
    assert.deepEqual(await exitWithin(without, START_MS), { code: 2, signal: null });
    assert.match(reason(without), /^ITEMLOGISTICS_DATA is not set/);
    assert.equal(existsSync(data), false, 'no database was made');

    const both = run(t, { INVENTORYSTORE_DATA: `${data}-old`, ITEMLOGISTICS_DATA: data, INVENTORYSTORE_PROXY_PORT: '1', ITEMLOGISTICS_PROXY_PORT: port }, MAIN);
    assert.equal((await both.ready).port, Number(port));
    const warned = both.lines().filter((l) => l['event'] === 'old-names');
    assert.deepEqual(warned.map((l) => [l['level'], l['names']]), [['warn', 'INVENTORYSTORE_DATA, INVENTORYSTORE_PROXY_PORT']]);
    assert.equal(existsSync(`${data}-old`), false);
});

test('as a service it says in which file an old name stands, and refuses the data folder of a drop-in that only the old name gives', async (t) => {
    const root = tempFolder(t);
    const units = join(root, 'etc/systemd/system'), conf = join(units, 'itemlogistics.service.d/hosted.conf');
    mkdirSync(join(conf, '..'), { recursive: true });
    const [data, shop] = [join(root, 'data'), join(root, 'shop')];
    writeFileSync(join(root, 'cgroup'), '0::/system.slice/itemlogistics.service\n');
    writeFileSync(join(units, 'itemlogistics.service'), `[Service]\nEnvironment=ITEMLOGISTICS_DATA=${data}\n`);
    writeFileSync(conf, `[Service]\nEnvironment=INVENTORYSTORE_DATA=${shop}\n`);
    const port = String(await freePort());
    const env = { OWN_ROOT: root, ITEMLOGISTICS_PROXY_PORT: port, INVENTORYSTORE_DATA: shop };
    const alone = run(t, { ...env, ITEMLOGISTICS_DATA: data });
    assert.deepEqual(await exitWithin(alone, START_MS), { code: 2, signal: null });
    const said = alone.lines().filter((l) => l['level'] === 'error').map((l) => String(l['error']));
    assert.deepEqual(said, [`the setting INVENTORYSTORE_DATA has a new name: write ITEMLOGISTICS_DATA with the same value beside it in ${conf}. `
        + 'Keep each old line, which a release from before the change still reads, and run sudo systemctl daemon-reload']);
    assert.deepEqual([existsSync(data), existsSync(shop)], [false, false], 'no database was made');

    writeFileSync(conf, `[Service]\nEnvironment=INVENTORYSTORE_DATA=${shop} ITEMLOGISTICS_DATA=${shop}\n`);
    const both = run(t, { ...env, ITEMLOGISTICS_DATA: shop });
    await both.ready;
    assert.deepEqual(both.lines().filter((l) => l['event'] === 'old-names').map((l) => l['names']), [`INVENTORYSTORE_DATA in ${conf}`]);
});

test('a start removes the log files under their old name once they are old', async (t) => {
    const logs = tempFolder(t), old = join(logs, 'inventorystore'), file = join(old, 'inventorystore.log');
    mkdirSync(old);
    writeFileSync(file, 'a line\n');
    const at = new Date(Date.now() - 31 * 86_400_000);
    utimesSync(file, at, at);
    const running = run(t, { ITEMLOGISTICS_DATA: tempFolder(t), ITEMLOGISTICS_LOG_DIR: logs, ITEMLOGISTICS_PROXY_PORT: String(await freePort()) });
    await running.ready;
    assert.equal(existsSync(old), false);
    assert.ok(existsSync(join(logs, 'itemlogistics/itemlogistics.log')));
});

test('a wrong setting or folder of translations ends it with 2 before the database is touched', async (t) => {
    const data = join(tempFolder(t), 'data');
    for (const env of [{ ITEMLOGISTICS_PROXY_PORT: '70000' }, { ITEMLOGISTICS_PROXY_TRUSTED_PROXIES: '10.0.0.0/8' }, { ITEMLOGISTICS_NODE_TEXTS: join(data, 'none') }] as Record<string, string>[]) {
        const running = run(t, { ITEMLOGISTICS_DATA: data, ...env }, MAIN);
        assert.deepEqual(await exitWithin(running, START_MS), { code: 2, signal: null });
        assert.equal(errors(running).length, 1, running.stdout());
    }
});

test('a database that cannot be brought up to date ends it with 1 and the reason', async (t) => {
    const data = tempFolder(t);
    writeFileSync(join(data, 'inventory.db'), 'this is no database, only a text that is long enough to be read as one'.repeat(20));
    const running = run(t, { ITEMLOGISTICS_DATA: data, ITEMLOGISTICS_PROXY_PORT: String(await freePort()) });
    assert.deepEqual(await exitWithin(running, START_MS), { code: 1, signal: null });
    assert.match(errors(running).at(-1)!, /^the database could not be set up, so the server does not start: ./);
    assert.ok(!running.stdout().includes('"event":"ready"'));
});

test('migrate: its lines keep their level, it gets no socket of systemd, and it ends in time', async (t) => {
    const folder = tempFolder(t);
    const lines: LogLine[] = [];
    const log: Log = (level, msg, fields = {}) => void lines.push({ level, msg, ...fields });
    const script = (text: string): string => {
        const file = join(folder, `m${lines.length}-${text.length}.mjs`);
        writeFileSync(file, text);
        return file;
    };
    process.env['NOTIFY_SOCKET'] = '/run/none';
    t.after(() => void delete process.env['NOTIFY_SOCKET']);
    assert.equal(await runMigrate({ db: '/x.db', log, entry: script(`
        console.log(JSON.stringify({ time: 't', level: 'warn', msg: 'a', event: 'e', list: [1], n: 2 }));
        console.log('plain ' + process.argv.slice(2).join(' ') + ' ' + process.env.NOTIFY_SOCKET + process.execArgv);
        console.error('odd');`) }), null);
    assert.deepEqual(lines.sort((a, b) => a.msg.localeCompare(b.msg)), [{ level: 'warn', msg: 'a', event: 'e', list: '[1]', n: 2 }, { level: 'warn', msg: 'odd' },
        { level: 'info', msg: 'plain migrate --db /x.db undefined--disable-sigusr1' }]);
    assert.equal(await runMigrate({ db: '/x', log, entry: script("console.log(JSON.stringify({ level: 'error', msg: 'm', event: 'refused', reason: 'too new' })); process.exit(3);") }), 'too new');
    assert.equal(await runMigrate({ db: '/x', log, entry: script('process.exit(4);') }), 'migrate ended with exit code 4');
    assert.match((await runMigrate({ db: '/x', log, timeoutMs: 300, entry: script('setInterval(() => {}, 1000);') }))!, /was stopped/);
    const stop = new AbortController();
    setTimeout(() => stop.abort(), 200);
    assert.equal(await runMigrate({ db: '/x', log, signal: stop.signal, entry: script('setInterval(() => {}, 1e3);') }), 'migrate ended with SIGTERM');
});

test('a second process of the same server does not take the port over', async (t) => {
    const port = String(await freePort());
    const env = { ITEMLOGISTICS_DATA: tempFolder(t), ITEMLOGISTICS_PROXY_PORT: port };
    const first = run(t, env);
    await first.ready;
    assert.equal((await exitWithin(run(t, env), START_MS)).code, 1);
    assert.equal((await fetch(`http://127.0.0.1:${port}/health`)).status, 200);
});

test('the proxy settings reach the front, and SIGINT ends the server as SIGTERM does', async (t) => {
    const port = String(await freePort());
    const running = run(t, { ITEMLOGISTICS_DATA: tempFolder(t), ITEMLOGISTICS_PROXY_PORT: port,
        ITEMLOGISTICS_PROXY_REDIRECT_TO_TLS: 'true', ITEMLOGISTICS_PROXY_TRUSTED_PROXIES: '10.0.0.1,10.0.0.2' });
    await running.ready;
    assert.deepEqual(await (await fetch(`http://127.0.0.1:${port}/proxy`)).json(), { enabled: true, redirectToTls: true, trusted: ['10.0.0.1', '10.0.0.2'] });
    running.child.kill('SIGINT');
    assert.deepEqual(await exitWithin(running), { code: 0, signal: null });
    assert.equal(running.lines().at(-1)!['msg'], 'stopped');
});

test('no program it starts gets a NODE_ variable', async (t) => {
    const folder = tempFolder(t);
    const entry = join(folder, 'names.mjs');
    writeFileSync(entry, `console.log(JSON.stringify({ level: 'info', msg: 'seen', left: Object.keys(process.env).filter((n) => /^NODE_/i.test(n)).join(), kept: process.env.KEPT }));
        process.exit(3);`);
    const running = run(t, { ...fakeEntry(entry), ITEMLOGISTICS_DATA: join(folder, 'data'), KEPT: 'yes',
        NODE_OPTIONS: '--no-deprecation', NODE_TLS_REJECT_UNAUTHORIZED: '1', NODE_EXTRA: 'x' });
    assert.deepEqual(await exitWithin(running, START_MS), { code: 1, signal: null });
    const seen = running.lines().filter((l) => l['msg'] === 'seen');
    assert.deepEqual(seen.map((l) => [l['left'], l['kept']]), [['', 'yes']], running.stdout());
});

test('a signal while it still starts ends it with 0, and migrate with it', async (t) => {
    const folder = tempFolder(t);
    const entry = join(folder, 'waits.mjs');
    writeFileSync(entry, "console.log(JSON.stringify({ level: 'info', msg: 'migrate runs', child: process.pid })); setInterval(() => {}, 1000);");
    for (const signal of ['SIGTERM', 'SIGINT'] as const) {
        const running = run(t, { ...fakeEntry(entry), ITEMLOGISTICS_DATA: join(folder, 'data') });
        const child = (): number | undefined => running.stdout().endsWith('\n') ? running.lines().find((l) => l['msg'] === 'migrate runs')?.['child'] as number | undefined : undefined;
        await until(() => child() !== undefined, START_MS);
        const pid = child();
        assert.ok(pid !== undefined, running.stdout());
        t.after(() => { if (runs(pid)) process.kill(pid, 'SIGKILL'); });
        running.child.kill(signal);
        assert.deepEqual(await exitWithin(running), { code: 0, signal: null });
        await until(() => !runs(pid));
        assert.equal(runs(pid), false, 'migrate still runs');
        assert.ok(!running.stdout().includes('"event":"ready"'), running.stdout());
    }
});
