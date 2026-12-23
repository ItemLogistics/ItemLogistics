// The tunnel of localtunnel (hosting/tunnel/localtunnel.ts) with a service of the test on 127.0.0.1, and the gate of the
// name lookups (lib/outbound/names.ts): requests carried both ways, the repeats, a stop, and never more than one lookup at a time.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { createServer as createHttp, type Server as HttpServer } from 'node:http';
import { createServer, type AddressInfo, type Server, type Socket } from 'node:net';
import { test, type TestContext } from 'node:test';
import { createNames, type Ask } from '../src/lib/outbound/names.ts';
import { until } from './notify-helpers.ts';
import { testTunnels } from './tunnel-helpers.ts';

const listening = async <S extends Server | HttpServer>(server: S): Promise<S> => {
    await new Promise<void>((resolve) => void server.listen(0, '127.0.0.1', resolve));
    return server;
};
const portOf = (server: Server | HttpServer): number => (server.address() as AddressInfo).port;

/** The service: it answers the question for an address, and takes the connections of the tunnel. */
async function service(t: TestContext, answers: (number | string | object)[] = [], connections: number | null = 3) {
    const waiting: Socket[] = [], asked: string[] = [];
    let opened = 0;
    const tunnel = await listening(createServer((socket) => {
        opened++;
        waiting.push(socket);
        socket.on('error', () => {}).once('close', () => void (waiting.includes(socket) && waiting.splice(waiting.indexOf(socket), 1)));
    }));
    const web = await listening(createHttp((req, res) => {
        asked.push(req.url!);
        const answer = answers.shift() ?? { id: 'shop', port: portOf(tunnel), url: 'https://shop.loca.lt', max_conn_count: connections };
        if (typeof answer === 'number') return void res.writeHead(answer).end();
        res.end(typeof answer === 'string' ? answer : JSON.stringify(answer));
    }));
    t.after(() => {
        web.closeAllConnections();
        web.close();
        for (const socket of waiting) socket.destroy();
        tunnel.close();
    });
    return {
        asked, waiting, services: { cloudflared: 'http://127.0.0.1:9/', localtunnel: `http://tunnel.test:${portOf(web)}/` },
        opened: () => opened,
        /** A visitor's request on one of the connections that wait; the whole answer until the connection ends. */
        async visit(request: string | Buffer): Promise<Buffer> {
            const got: Buffer[] = [];
            let socket: Socket | undefined;
            while ((socket = waiting.shift()) === undefined) await quiet(5);
            socket.on('data', (chunk: Buffer) => void got.push(chunk));
            socket.write(request);
            const { promise, resolve } = Promise.withResolvers<void>();
            socket.once('close', () => resolve());
            await promise;
            return Buffer.concat(got);
        },
    };
}

const quiet = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

test('the connections wait at the service, and requests come through whole, also big ones and several at a time', async (t) => {
    const big = randomBytes(3_000_000);
    let visitors = 0;
    const app = await listening(createHttp((req, res) => {
        const hash = createHash('sha256');
        req.on('data', (c: Buffer) => hash.update(c)).on('end', () => res.writeHead(200, { Connection: 'close', 'Content-Length': big.length, 'X-Got': hash.digest('hex') }).end(big));
    }).on('connection', () => visitors++));
    t.after(() => { app.closeAllConnections(); app.close(); });
    const far = await service(t);
    const tunnels = testTunnels(t, { services: far.services, port: portOf(app) });
    tunnels.host.tunnels.start({ kind: 'localtunnel', subdomain: ' Shop ' });
    assert.deepEqual(await tunnels.is('Running'), { state: 'Running', url: 'https://shop.loca.lt', error: null });
    assert.deepEqual(far.asked, ['/shop']);
    await until(() => far.waiting.length === 3);
    // Nothing is opened here before a visitor comes
    assert.deepEqual([far.waiting.length, visitors], [3, 0]);
    const request = Buffer.concat([Buffer.from(`POST /x HTTP/1.1\r\nHost: shop.loca.lt\r\nContent-Length: ${big.length}\r\n\r\n`), big]);
    for (const answer of await Promise.all([1, 2, 3, 4, 5].map(() => far.visit(request)))) {
        const end = answer.indexOf('\r\n\r\n');
        assert.ok(answer.subarray(0, end).toString('latin1').includes(`X-Got: ${createHash('sha256').update(big).digest('hex')}`));
        assert.equal(answer.length - end - 4, big.length);
        assert.ok(answer.subarray(end + 4).equals(big));
    }
    assert.equal(visitors, 5);
    await until(() => far.waiting.length === 3);
    // All of them on one lookup for the question and one for the connections
    assert.deepEqual(tunnels.lookups, ['tunnel.test', 'tunnel.test']);
    await tunnels.host.stopTunnel();
    await until(() => far.waiting.length === 0);
    const opened = far.opened();
    await quiet(100);
    assert.deepEqual([far.waiting.length, far.opened()], [0, opened]);
});

test('a stop cuts a request on its way, and this server hears of a visitor who went away', async (t) => {
    let here = 0, left = 0;
    const app = await listening(createServer((socket) => {
        here++;
        socket.on('error', () => {}).on('data', () => {}).once('close', () => left++);
    }));
    t.after(() => void app.close());
    const far = await service(t);
    const tunnels = testTunnels(t, { services: far.services, port: portOf(app) });
    tunnels.host.tunnels.start({ kind: 'localtunnel', subdomain: 'shop' });
    await until(() => far.waiting.length === 3, 20_000);
    const visitor = far.waiting[0]!;
    visitor.write('GET / HTTP/1.1\r\n');
    await until(() => here === 1);
    visitor.destroy();
    await until(() => left === 1);
    assert.deepEqual([here, left], [1, 1]);
    const cut = far.visit('GET / HTTP/1.1\r\n');
    await until(() => here === 2);
    await tunnels.host.stopTunnel();
    await cut;
    await until(() => left === 2);
    assert.equal(left, 2);
});

test('a service that is not there yet is asked again; an answer that is none is an error at once', async (t) => {
    const later = await service(t, [503, 502]);
    const tunnels = testTunnels(t, { services: later.services });
    tunnels.host.tunnels.start({ kind: 'localtunnel', subdomain: 'a/b?c' });
    await tunnels.is('Running');
    assert.deepEqual(later.asked, ['/a%2Fb%3Fc', '/a%2Fb%3Fc', '/a%2Fb%3Fc']);
    assert.equal(tunnels.lines.filter((l) => l.level === 'warn').length, 2);

    for (const answer of ['no JSON', 'null', '[]', { port: 5 }, { url: 'https://shop.loca.lt', port: 0 }, { url: 'https://shop.loca.lt', port: 70_000 },
        { url: 'javascript:alert(1)', port: 5 }, 'x'.repeat(100_000)]) {
        const far = await service(t, [answer]);
        const wrong = testTunnels(t, { services: far.services });
        wrong.host.tunnels.start({ kind: 'localtunnel', subdomain: 'shop' });
        assert.equal((await wrong.is('Error')).error, 'localtunnel.me returned an unexpected response.');
        assert.deepEqual([far.asked.length, far.opened()], [1, 0]);
    }
    const never = await service(t, [500, 500, 500, 500, 500]);
    const failed = testTunnels(t, { services: never.services });
    failed.host.tunnels.start({ kind: 'localtunnel', subdomain: 'shop' });
    assert.equal((await failed.is('Error')).error, 'localtunnel.me returned an unexpected response.');
    assert.equal(never.asked.length, 5);
});

test('a service that says nothing, or stops in the middle, is an error in time and is not asked again', async (t) => {
    for (const begin of ['', '{"url":']) {
        let asked = 0;
        const web = await listening(createHttp((_req, res) => {
            asked++;
            if (begin !== '') res.writeHead(200).write(begin);
        }));
        t.after(() => { web.closeAllConnections(); web.close(); });
        const base = `tunnel.test:${portOf(web)}`;
        const tunnels = testTunnels(t, { services: { cloudflared: '', localtunnel: `http://${base}/` }, times: { ask: 500 } });
        tunnels.host.tunnels.start({ kind: 'localtunnel', subdomain: 'shop' });
        assert.equal((await tunnels.is('Error')).error, `no answer from ${base}`);
        // Longer than all the pauses between the tries
        await quiet(200);
        assert.deepEqual([asked, tunnels.lines.filter((l) => l.level === 'warn')], [1, []]);
    }
});

test('ten connections at most, also when the service offers more or does not say how many', async (t) => {
    for (const most of [50, null]) {
        const far = await service(t, [], most);
        const tunnels = testTunnels(t, { services: far.services });
        tunnels.host.tunnels.start({ kind: 'localtunnel', subdomain: 'shop' });
        await until(() => far.waiting.length >= 10, 20_000);
        await quiet(300);
        assert.deepEqual([far.waiting.length, far.opened()], [10, 10], String(most));
        await tunnels.host.stopTunnel();
    }
});

test('a server that takes no connection: each try ends in time, and the address is looked up again', async (t) => {
    // It listens with a queue of one and is then halted: the first connections fill the queue, the others get no answer
    const child = spawn(process.execPath, ['-e', "const s = require('net').createServer().listen({ port: 0, host: '127.0.0.1', backlog: 1 }, () => console.log(s.address().port))"],
        { stdio: ['ignore', 'pipe', 'inherit'] });
    t.after(() => void child.kill('SIGKILL'));
    const port = Number(String((await once(child.stdout, 'data'))[0]));
    child.kill('SIGSTOP');
    const far = await service(t, [{ url: 'https://shop.loca.lt', port, max_conn_count: 10 }]);
    const tunnels = testTunnels(t, { services: far.services, times: { connect: 300 } });
    tunnels.host.tunnels.start({ kind: 'localtunnel', subdomain: 'shop' });
    await tunnels.is('Running');
    await until(() => tunnels.lookups.length >= 5, 20_000);
    assert.ok(tunnels.lookups.length >= 5, `${tunnels.lookups.length} lookups`);
});

test('a name that is not found: five tries, then the reason', async (t) => {
    const tunnels = testTunnels(t, { services: { cloudflared: '', localtunnel: 'http://tunnel.test/' }, ask: (host, done) => done(new Error(`getaddrinfo ENOTFOUND ${host}`), []) });
    tunnels.host.tunnels.start({ kind: 'localtunnel', subdomain: 'shop' });
    assert.equal((await tunnels.is('Error')).error, 'getaddrinfo ENOTFOUND tunnel.test');
    assert.equal(tunnels.lookups.length, 5);
});

test('the name server stops answering while the tunnel runs: one lookup is open, not one for each connection', async (t) => {
    let open = 0, most = 0, dead = false;
    const ask: Ask = (_host, done) => {
        most = Math.max(most, ++open);
        if (!dead) setTimeout(() => { open--; done(null, [{ address: '127.0.0.1', family: 4 }]); }, 5);
    };
    // The port of the tunnel refuses, so every connection asks for the address again
    const closed = await listening(createServer());
    const port = portOf(closed);
    await new Promise((resolve) => void closed.close(resolve));
    const far = await service(t, [{ url: 'https://shop.loca.lt', port, max_conn_count: 50 }]);
    const tunnels = testTunnels(t, { services: far.services, ask });
    tunnels.host.tunnels.start({ kind: 'localtunnel', subdomain: 'shop' });
    await tunnels.is('Running');
    await until(() => tunnels.lookups.length > 5);
    dead = true;
    await until(() => open === 1);
    const looked = tunnels.lookups.length;
    await quiet(500);
    assert.deepEqual([open, most], [1, 1]);
    assert.ok(tunnels.lookups.length <= looked + 1);
    // A stop does not wait for it
    const from = performance.now();
    await tunnels.host.stopTunnel();
    assert.ok(performance.now() - from < 1_000);
});

test('while connecting fails the pauses grow, and a service that comes back is found again', async (t) => {
    const place = await listening(createServer());
    const port = portOf(place);
    await new Promise((resolve) => void place.close(resolve));
    const far = await service(t, [{ url: 'https://shop.loca.lt', port, max_conn_count: 1 }]);
    const tunnels = testTunnels(t, { services: far.services, times: { pause: 20, longestPause: 160 } });
    tunnels.host.tunnels.start({ kind: 'localtunnel', subdomain: 'shop' });
    await tunnels.is('Running');
    const before = tunnels.lookups.length;
    await quiet(1_000);
    // 20, 40, 80, then 160 ms: about 9 rounds, not 50
    const rounds = tunnels.lookups.length - before;
    assert.ok(rounds >= 1 && rounds <= 15, String(rounds));
    let came = 0;
    const back = createServer((socket) => { came++; socket.on('error', () => {}); });
    await new Promise<void>((resolve) => void back.listen(port, '127.0.0.1', resolve));
    t.after(() => void back.close());
    await until(() => came === 1);
    assert.equal(came, 1);
    await tunnels.host.stopTunnel();
});

test('the loopback guard of the tests holds for the connections too', async (t) => {
    const far = await service(t);
    let calls = 0;
    // The question goes to this computer by its address, the connections by a name that leads elsewhere
    const tunnels = testTunnels(t, { services: { cloudflared: '', localtunnel: far.services.localtunnel.replace('tunnel.test', '127.0.0.1') }, outbound: 'loopback', ask: () => void calls++ });
    tunnels.host.tunnels.start({ kind: 'localtunnel', subdomain: 'shop' });
    await tunnels.is('Running');
    await until(() => far.waiting.length === 3);
    assert.deepEqual([far.waiting.length, calls], [3, 0]);
    const other = testTunnels(t, { services: far.services, outbound: 'loopback' });
    other.host.tunnels.start({ kind: 'localtunnel', subdomain: 'shop' });
    assert.equal((await other.is('Error')).error, 'blocked (test)');
    assert.deepEqual(other.lookups, []);
});

test('the gate: one lookup at a time, an address needs none, and who gives up does not open it', async () => {
    const open: ((address: string) => void)[] = [], asked: string[] = [];
    const names = createNames((host, done) => {
        asked.push(host);
        open.push((address) => done(null, [{ address, family: 4 }]));
    });
    const never = new AbortController().signal, tired = new AbortController(), queued = new AbortController();
    assert.deepEqual(await names.resolve('[::1]', never), [{ address: '::1', family: 6 }]);
    const first = names.resolve('a.test', tired.signal), second = names.resolve('b.test', queued.signal), third = names.resolve('c.test', never);
    await quiet(20);
    assert.deepEqual(asked, ['a.test']);
    tired.abort(new Error('tired'));
    queued.abort(new Error('gone'));
    await assert.rejects(first, /tired/);
    await assert.rejects(second, /gone/);
    await quiet(20);
    assert.deepEqual(asked, ['a.test']);
    open[0]!('192.0.2.1');
    await until(() => asked.length === 2);
    assert.deepEqual(asked, ['a.test', 'c.test'], 'nobody waits for b.test any more');
    open[1]!('192.0.2.3');
    assert.deepEqual(await third, [{ address: '192.0.2.3', family: 4 }]);
});
