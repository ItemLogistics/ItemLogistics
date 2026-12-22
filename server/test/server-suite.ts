// The tests of the running server. test/server.test.ts runs them on src/main.ts, test/bundle.smoke.ts on the bundle.
// texts: the folder the server must find its translations in without being told.

import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { connect } from 'node:net';
import { DatabaseSync } from 'node:sqlite';
import { networkInterfaces, tmpdir } from 'node:os';
import { join } from 'node:path';
import { exitWithin, freePort, newKey, start, type Running, type StartOptions } from './helpers.ts';
import { addEndpoint, deliveries, notify, receiver } from './notify-helpers.ts';
import { shell } from './pages-helpers.ts';
import { addSession, DAY, sessions, signinDb } from './signin-helpers.ts';

export function serverTests(entry: string, texts: string): void {
    // One after hook per test: its servers are stopped first, then its folders removed. In the order of t.after the
    // folder of a database made before its server would go first, while the server still writes there (the sign-in
    // clean-up, the notification sender), and a removal that failed would skip the stop and leave the run hanging.
    const ends = new WeakMap<TestContext, { servers: Running[]; folders: (() => void)[] }>();
    const end = (t: TestContext): { servers: Running[]; folders: (() => void)[] } => {
        const known = ends.get(t);
        if (known !== undefined) return known;
        const made = { servers: [] as Running[], folders: [] as (() => void)[] };
        ends.set(t, made);
        t.after(async () => {
            for (const server of made.servers) server.kill();
            await Promise.all(made.servers.map((server) => server.exited));
            for (const remove of made.folders) remove();
        });
        return made;
    };
    const run = (t: TestContext, options?: StartOptions): Running => {
        const running = start(entry, options);
        end(t).servers.push(running);
        return running;
    };
    /** A database of the sign-in tests whose folder is removed after the test's servers have stopped. */
    const database = (t: TestContext, options?: Parameters<typeof signinDb>[1]): string =>
        signinDb({ after: (remove) => void end(t).folders.push(remove) }, options);
    /** A time zone list as the .NET app writes it (lib/time-zones.ts), in a folder removed after the test's servers. */
    const zones = (t: TestContext): string => {
        const folder = mkdtempSync(join(tmpdir(), 'il-zones-'));
        end(t).folders.push(() => rmSync(folder, { recursive: true, force: true }));
        const file = join(folder, 'zones.json');
        writeFileSync(file, JSON.stringify([{ id: 'Europe/Berlin', display: '(UTC+01:00) Central European Standard Time (Berlin)' }]));
        return file;
    };
    const health = (port: number, headers: Record<string, string> = {}, path = '/internal/health'): Promise<Response> =>
        fetch(`http://127.0.0.1:${port}${path}`, { headers });

    test('listens on 127.0.0.1 on a free port and prints one ready line', async (t) => {
        const server = run(t);
        const ready = await server.ready;
        assert.equal(ready.hostname, '127.0.0.1');
        assert.ok(Number.isInteger(ready.port) && ready.port > 0 && ready.port < 65536, `port ${ready.port}`);
        assert.equal(ready.pid, server.child.pid);
        const lines = server.lines();
        assert.equal(lines.filter((l) => l['event'] === 'ready').length, 1);
        for (const line of lines) {
            assert.equal(typeof line['time'], 'string');
            assert.match(String(line['level']), /^(debug|info|warn|error)$/);
            assert.equal(typeof line['msg'], 'string');
        }
    });

    test('cannot be reached on a non-loopback address', async (t) => {
        const { port } = await run(t).ready;
        const addresses = Object.values(networkInterfaces())
            .flat()
            .filter((a) => a !== undefined && !a.internal)
            .map((a) => a!.address.split('%')[0]!);
        if (addresses.length === 0) return t.skip('this machine has no non-loopback address');
        // A refused or unanswered connection both mean: not listening there.
        const results = await Promise.all(
            addresses.map(
                (host) =>
                    new Promise<string>((resolve) => {
                        const socket = connect({ host, port, timeout: 1000 });
                        socket.once('connect', () => (socket.destroy(), resolve(`${host} connected`)));
                        socket.once('timeout', () => (socket.destroy(), resolve(`${host} timeout`)));
                        socket.once('error', (e: NodeJS.ErrnoException) => resolve(`${host} ${e.code ?? 'error'}`));
                    }),
            ),
        );
        assert.deepEqual(results.filter((r) => r.endsWith(' connected')), [], `port ${port}`);
    });

    test('answers only with the right key', async (t) => {
        const key = newKey();
        const server = run(t, { key });
        const { port } = await server.ready;

        const ok = await health(port, { 'X-Internal-Key': key });
        assert.equal(ok.status, 200);
        assert.equal(await ok.text(), 'ok');
        assert.equal((await health(port, { 'x-internal-key': key })).status, 200);

        for (const wrong of [undefined, '', key.slice(0, -1), key + 'x', key.toUpperCase(), newKey(), `${key} x`]) {
            const headers: Record<string, string> = wrong === undefined ? {} : { 'X-Internal-Key': wrong };
            const res = await health(port, headers);
            assert.equal(res.status, 401, `key ${JSON.stringify(wrong)}`);
            assert.equal(await res.text(), '');
        }
        const unknownWithout = await health(port, {}, '/api/items');
        assert.equal(unknownWithout.status, 401);
        const unknown = await health(port, { 'X-Internal-Key': key }, '/api/items');
        assert.equal(unknown.status, 404);
        assert.equal(await unknown.text(), '');
    });

    test('accepts the key line with a Windows line break', async (t) => {
        const key = newKey();
        const { port } = await run(t, { key, newline: '\r\n' }).ready;
        assert.equal((await health(port, { 'X-Internal-Key': key })).status, 200);
    });

    test('never writes the key to its output', async (t) => {
        const key = newKey();
        const server = run(t, { key });
        const { port } = await server.ready;
        await (await health(port, { 'X-Internal-Key': key })).text();
        await (await health(port, { 'X-Internal-Key': key + 'x' })).text();
        await (await health(port, { 'X-Internal-Key': key }, '/nothing')).text();
        server.child.stdin!.end();
        await exitWithin(server, 5000);
        assert.ok(!server.stdout().includes(key), 'key on stdout');
        assert.ok(!server.stderr().includes(key), 'key on stderr');
        assert.ok(!server.stdout().includes(key.slice(0, 16)), 'part of the key on stdout');
    });

    test('stops when stdin closes', async (t) => {
        const server = run(t);
        await server.ready;
        server.child.stdin!.end();
        assert.deepEqual(await exitWithin(server, 5000), { code: 0, signal: null });
        assert.ok(server.lines().some((l) => l['msg'] === 'stopping' && l['reason'] === 'stdin closed'));
    });

    test('stops on SIGTERM', { skip: process.platform === 'win32' && 'no SIGTERM on Windows' }, async (t) => {
        const server = run(t);
        await server.ready;
        server.child.kill('SIGTERM');
        assert.deepEqual(await exitWithin(server, 5000), { code: 0, signal: null });
    });

    test('a half-sent request does not hold the stop', async (t) => {
        const server = run(t);
        const { port } = await server.ready;
        const socket = connect(port, '127.0.0.1');
        t.after(() => socket.destroy());
        socket.on('error', () => {});
        await new Promise<void>((resolve) => socket.once('connect', () => resolve()));
        socket.write('GET /internal/health HTTP/1.1\r\nHost: 127.0.0.1\r\n');
        await new Promise((resolve) => setTimeout(resolve, 100));
        const began = Date.now();
        server.child.stdin!.end();
        assert.deepEqual(await exitWithin(server, 5000), { code: 0, signal: null });
        assert.ok(Date.now() - began < 3000, `took ${Date.now() - began} ms`);
    });

    test('stops on SIGINT', { skip: process.platform === 'win32' && 'no SIGINT to a child on Windows' }, async (t) => {
        const server = run(t);
        await server.ready;
        server.child.kill('SIGINT');
        assert.deepEqual(await exitWithin(server, 5000), { code: 0, signal: null });
    });

    test('exits 2 when stdin closes before the key', async (t) => {
        const server = run(t, { key: null });
        server.child.stdin!.end();
        assert.equal((await exitWithin(server, 5000)).code, 2);
        assert.ok(!server.stdout().includes('"event":"ready"'));
    });

    test('exits 2 on a malformed key', async (t) => {
        for (const key of ['short', 'with space'.padEnd(40, 'x'), 'x'.repeat(257)]) {
            const server = run(t, { key });
            assert.equal((await exitWithin(server, 5000)).code, 2, `key ${key.slice(0, 12)}`);
        }
    });

    test('listens on ITEMLOGISTICS_NODE_PORT', async (t) => {
        const port = await freePort();
        const ready = await run(t, { env: { ITEMLOGISTICS_NODE_PORT: String(port) } }).ready;
        assert.equal(ready.port, port);
        assert.equal(ready.hostname, '127.0.0.1');
    });

    test('exits 2 on a bad or reserved port', async (t) => {
        for (const value of ['abc', '-1', '70000', '5050', '5051', '80 81']) {
            const server = run(t, { env: { ITEMLOGISTICS_NODE_PORT: value } });
            assert.equal((await exitWithin(server, 5000)).code, 2, `port ${value}`);
            assert.ok(server.lines().some((l) => l['level'] === 'error'), `no error line for ${value}`);
        }
    });

    test('exits 1 when the port is taken', async (t) => {
        const first = run(t);
        const { port } = await first.ready;
        const second = run(t, { env: { ITEMLOGISTICS_NODE_PORT: String(port) } });
        assert.equal((await exitWithin(second, 5000)).code, 1);
    });

    test('finds its translations, names the folder and the versions, and serves them', async (t) => {
        const key = newKey();
        const server = run(t, { key });
        const { port } = await server.ready;
        const loaded = server.lines().find((l) => l['msg'] === 'texts loaded');
        assert.equal(loaded?.['folder'], texts);
        assert.match(String(loaded?.['version_de']), /^[0-9a-f]{12}$/);
        // The pages' scripts beside it (pages/assets.ts): the repository's, or wwwroot/ beside node/ in the package shape
        assert.match(String(server.lines().find((l) => l['msg'] === 'assets folder')?.['folder']), /wwwroot$/);
        const res = await health(port, { 'X-Internal-Key': key }, '/i18n/de.js');
        assert.equal(res.status, 200);
        assert.match(await res.text(), /^window\.I18N = \{"/);
        assert.equal((await health(port, {}, '/i18n/de.js')).status, 401);
    });

    test('exits 2 when the translations are missing', async (t) => {
        const server = run(t, { env: { ITEMLOGISTICS_NODE_TEXTS: '/nonexistent/texts' } });
        assert.equal((await exitWithin(server, 5000)).code, 2);
        const missing = /no translations at \/nonexistent\/texts\/de\.json/;
        assert.ok(server.lines().some((l) => l['level'] === 'error' && missing.test(String(l['msg']))));
        assert.ok(!server.stdout().includes('"event":"ready"'));
    });

    test('exits 2 without the serve command, or with --db, --wwwroot or --zones not followed by one absolute path', async (t) => {
        for (const args of [[], ['migrate'], ['serve', 'extra'], ['serve', '--db'], ['serve', '--db', 'inventory.db'], ['serve', '--db', '/x.db', 'extra'],
            ['serve', '--DB', '/x.db'], ['serve', '/x.db', '--db'], ['serve', '--wwwroot'], ['serve', '--wwwroot', 'wwwroot'],
            ['serve', '--wwwroot', '/w', '--wwwroot', '/w'], ['serve', '--db', '/x.db', '--wwwroot'], ['serve', '--zones', 'zones.json']]) {
            const server = run(t, { args });
            assert.equal((await exitWithin(server, 5000)).code, 2, `args ${args.join(' ')}`);
            assert.match(server.stderr(), /usage/);
        }
    });

    // The session service (#65 step 5): serve --db <file>, as the .NET app starts it.
    const session = (port: number, key: string, route: string, body: unknown): Promise<Response> =>
        fetch(`http://127.0.0.1:${port}/internal/session/${route}`, {
            method: 'POST', headers: { 'X-Internal-Key': key, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
        });
    const startBody = { userId: 1, username: 'alex', persistent: false, secure: false, replaces: [], oldCookies: [] };

    test('serve --db opens the sign-ins of the database, quietly when it is in WAL mode and the zones are given', async (t) => {
        const key = newKey();
        const server = run(t, { key, args: ['serve', '--db', database(t), '--zones', zones(t)] });
        const { port } = await server.ready;
        const res = await session(port, key, 'start', startBody);
        assert.equal(res.status, 200);
        const token = String(((await res.json()) as { setCookie: string[] }).setCookie[0]).slice('inv_session='.length, 'inv_session='.length + 43);
        assert.equal((await session(port, key, 'check', { token })).status, 200);
        assert.deepEqual(server.lines().filter((l) => l['level'] === 'warn' || l['level'] === 'error'), []);
        // The user guide's 12 files, from docs/ or the package's guide/ (#65 step 8f)
        assert.deepEqual(server.lines().filter((l) => l['msg'] === 'guide loaded').map((l) => l['files']), [12]);
        // The setup page's time zones (#65 step 8j)
        assert.deepEqual(server.lines().filter((l) => l['msg'] === 'time zones loaded').map((l) => l['zones']), [1]);
        server.child.stdin!.end();
        await exitWithin(server, 5000);
        assert.ok(!server.stdout().includes(token), 'no token on stdout');
    });

    test('serve --db warns when the database is not in WAL mode', async (t) => {
        const server = run(t, { args: ['serve', '--db', database(t, { wal: false }), '--zones', zones(t)] });
        await server.ready;
        assert.deepEqual(server.lines().filter((l) => l['level'] === 'warn').map((l) => [l['msg'], l['journalMode']]),
            [['the database is not in WAL mode', 'delete']]);
    });

    test('serve without --zones, or with a file that cannot be read, warns once and starts', async (t) => {
        for (const args of [['serve'], ['serve', '--zones', join(tmpdir(), 'il-no-such-folder', 'zones.json')]]) {
            const server = run(t, { args });
            await server.ready;
            const warned = server.lines().filter((l) => l['level'] === 'warn' && /time zone list/.test(String(l['msg'])));
            assert.equal(warned.length, 1, args.join(' '));
        }
    });

    test('serve --wwwroot takes the pages\' scripts from that folder, before or after --db, and opens the database', async (t) => {
        const folder = mkdtempSync(join(tmpdir(), 'il-wwwroot-'));
        end(t).folders.push(() => rmSync(folder, { recursive: true, force: true }));
        mkdirSync(join(folder, 'js'));
        writeFileSync(join(folder, 'js', 'pwa.js'), '// pwa\n');
        const version = createHash('sha256').update('// pwa\n').digest('base64url');
        for (const order of ['wwwroot first', 'db first']) {
            const db = database(t);
            const args = order === 'wwwroot first' ? ['serve', '--wwwroot', folder, '--db', db] : ['serve', '--db', db, '--wwwroot', folder];
            const key = newKey();
            const server = run(t, { key, args });
            const { port } = await server.ready;
            assert.equal(server.lines().find((l) => l['msg'] === 'assets folder')?.['folder'], folder, order);
            const res = await fetch(`http://127.0.0.1:${port}/internal/layout`, {
                method: 'POST', headers: { 'X-Internal-Key': key, 'Content-Type': 'application/json' },
                body: JSON.stringify({ shell: shell({ user: null }), title: null, active: null }),
            });
            assert.equal(res.status, 200, order);
            assert.ok(((await res.json()) as { tail: string }).tail.includes(`/js/pwa.js?v=${version}"`), order);
            assert.equal((await session(port, key, 'start', startBody)).status, 200, order);
        }
    });

    test('the session routes answer 503 without --db and without the Sessions table, and say why once', async (t) => {
        for (const args of [['serve'], ['serve', '--db', database(t, { sessions: false })]]) {
            const key = newKey();
            const server = run(t, { key, args });
            const { port } = await server.ready;
            for (let i = 0; i < 2; i++) assert.equal((await session(port, key, 'start', startBody)).status, 503, args.join(' '));
            assert.equal((await session(port, key, 'end', { tokens: [] })).status, 503);
            const logout = await fetch(`http://127.0.0.1:${port}/Auth/Logout`, { method: 'POST', headers: { 'X-Internal-Key': key }, redirect: 'manual' });
            assert.deepEqual([logout.status, logout.headers.getSetCookie()], [503, []]);
            assert.equal(server.lines().filter((l) => l['event'] === 'sessions-unavailable').length, 1, args.join(' '));
        }
    });

    test('the clean-up and the prune of the saved lookups run on their timer', async (t) => {
        const file = database(t);
        addSession(file, { Id: 'ended-long-ago', UserId: 1, EndedAt: Date.now() - 2 * DAY });
        addSession(file, { Id: 'live', UserId: 1, ExpiresAt: Date.now() + DAY });
        const db = new DatabaseSync(file);
        db.prepare("INSERT INTO LookupCache VALUES ('pubchem', 'expired', 1, 'miss', NULL, '2020-01-01 00:00:00', '2020-01-02 00:00:00')").run();
        db.close();
        const server = run(t, { args: ['serve', '--db', file], env: { ITEMLOGISTICS_NODE_CLEANUP_MS: '50' } });
        await server.ready;
        const seen = (event: string): boolean => server.lines().some((l) => l['event'] === event);
        for (let i = 0; i < 100 && !(seen('sessions-cleaned') && seen('lookup-cache-pruned')); i++) await new Promise((r) => setTimeout(r, 50));
        assert.deepEqual(server.lines().filter((l) => l['event'] === 'sessions-cleaned').map((l) => [l['deleted'], l['batches']]), [[1, 1]]);
        assert.deepEqual(sessions(file).map((r) => r.Id), ['live']);
        assert.deepEqual(server.lines().filter((l) => l['event'] === 'lookup-cache-pruned').map((l) => l['deleted']), [1]);
    });

    test('exits 2 on a bad clean-up interval', async (t) => {
        for (const value of ['0', 'x', '86400001', '1.5']) {
            const server = run(t, { env: { ITEMLOGISTICS_NODE_CLEANUP_MS: value } });
            assert.equal((await exitWithin(server, 5000)).code, 2, value);
        }
    });

    // The notification sender (#65 step 6): only in serve with a database; its timers never keep the process alive.
    const LOOPBACK = { ITEMLOGISTICS_NODE_OUTBOUND: 'loopback', ITEMLOGISTICS_NODE_NOTIFY_MS: '20' };
    const waitFor = async (done: () => boolean): Promise<void> => {
        for (let i = 0; i < 250 && !done(); i++) await new Promise((r) => setTimeout(r, 20));
    };

    test('serve --db sends what is queued, and a stop during a send that hangs exits at once', async (t) => {
        const file = database(t);
        const r = await receiver(t, [{ status: 200 }, { hang: true }]);
        addEndpoint(file, `${r.base}/hook`);
        notify(file, 'event', 'item.checkout', { item: { id: 1 } }, Date.now());
        // Real seconds here: the send that hangs must still be in flight when the stop comes (20 ms would end it after 200 ms)
        const server = run(t, { args: ['serve', '--db', file, '--zones', zones(t)], env: { ...LOOPBACK, ITEMLOGISTICS_NODE_NOTIFY_MS: '1000' } });
        await server.ready;
        await waitFor(() => deliveries(file)[0]?.['State'] === 'sent');
        assert.equal(r.got.length, 1);
        assert.deepEqual(server.lines().filter((l) => l['event'] === 'notify-started').map((l) => [l['level'], l['second'], l['outbound']]), [['debug', 1000, 'loopback']]);
        notify(file, 'event', 'item.checkin', { item: { id: 1 } }, Date.now());
        await waitFor(() => r.got.length === 2);
        const began = Date.now();
        server.child.stdin!.end();
        assert.equal((await exitWithin(server, 5000)).code, 0);
        assert.ok(Date.now() - began < 4_000, `stopped after ${Date.now() - began} ms`);
        assert.deepEqual(deliveries(file).map((d) => d['State']), ['sent', 'sending'], 'the cut send keeps its lease');
        assert.deepEqual(server.lines().filter((l) => l['level'] === 'warn' || l['level'] === 'error'), []);
    });

    // Node's --use-env-proxy would stop the server before its first line on both values; HttpClient took the first one.
    test('a proxy variable without a scheme is used, one that cannot be used is said once, and the server starts', async (t) => {
        const server = run(t, { env: { ...LOOPBACK, HTTPS_PROXY: 'proxy.local:3128', HTTP_PROXY: 'http://' } });
        await server.ready;
        assert.deepEqual(server.lines().filter((l) => l['event'] === 'notify-proxy').map((l) => [l['level'], l['variable']]), [['warn', 'HTTP_PROXY']]);
        assert.ok(!server.stdout().includes('proxy.local'), 'never the value');
        server.child.stdin!.end();
        assert.equal((await exitWithin(server, 5000)).code, 0);
    });

    test('no sender without --db; migrate never sends', async (t) => {
        const plain = run(t, { args: ['serve'], env: LOOPBACK });
        await plain.ready;
        plain.child.stdin!.end();
        assert.equal((await exitWithin(plain, 5000)).code, 0);
        assert.ok(!plain.stdout().includes('notify'));

        const file = database(t);
        const r = await receiver(t);
        addEndpoint(file, `${r.base}/hook`);
        notify(file, 'event', 'item.checkout', {}, Date.now());
        const migrate = run(t, { key: null, args: ['migrate', '--db', file], env: LOOPBACK });
        assert.equal((await exitWithin(migrate, 10_000)).code, 0, migrate.stdout() + migrate.stderr());
        await new Promise((resolve) => setTimeout(resolve, 200));
        assert.deepEqual([r.got.length, deliveries(file).length], [0, 0]);
    });

    test('exits 2 on a bad notification setting of the tests', async (t) => {
        for (const env of [{ ITEMLOGISTICS_NODE_NOTIFY_MS: '0' } as Record<string, string>, { ITEMLOGISTICS_NODE_NOTIFY_MS: 'x' }, { ITEMLOGISTICS_NODE_NOTIFY_MS: '60001' },
            { ITEMLOGISTICS_NODE_OUTBOUND: 'none' }, { ITEMLOGISTICS_NODE_OUTBOUND: 'Loopback' }]) {
            const server = run(t, { env });
            assert.equal((await exitWithin(server, 5000)).code, 2, JSON.stringify(env));
        }
    });
}
