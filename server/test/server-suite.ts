// The tests of the running server. test/server.test.ts runs them on src/main.ts, test/bundle.smoke.ts on the bundle.
// texts: the folder the server must find its translations in without being told.

import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { connect } from 'node:net';
import { networkInterfaces } from 'node:os';
import { exitWithin, freePort, newKey, start, type Running, type StartOptions } from './helpers.ts';

export function serverTests(entry: string, texts: string): void {
    const run = (t: TestContext, options?: StartOptions): Running => {
        const running = start(entry, options);
        t.after(() => running.kill());
        return running;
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

    test('exits 2 without the serve command', async (t) => {
        for (const args of [[], ['migrate'], ['serve', 'extra']]) {
            const server = run(t, { args });
            assert.equal((await exitWithin(server, 5000)).code, 2, `args ${args.join(' ')}`);
            assert.match(server.stderr(), /usage/);
        }
    });
}
