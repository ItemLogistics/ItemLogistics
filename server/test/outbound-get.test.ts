// The GETs of the online lookups (src/lib/outbound/get.ts) against a loopback fake: a proxy on 127.0.0.1 that answers
// the plain requests itself as the services would, and refuses every tunnel but those to a local https source of the
// test (its CA trusted only while the test runs). Nothing leaves the machine: the services are hosts under .invalid,
// reached only through the fake (the loopback guard is on). Most rules run with short seconds (SECOND ms each); the
// budget's own 10 s run once in real time. A call that has to answer gets its own long signal (long()), and a budget
// that has to end a call as 'budget' or 'timeout' leaves 3 short seconds or more on either side of the 5 s line, so a
// busy runner does not change the outcome.
import assert from 'node:assert/strict';
import { X509Certificate } from 'node:crypto';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { createServer as createHttpsServer } from 'node:https';
import { connect, type AddressInfo, type Socket } from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';
import test from 'node:test';
import { getCACertificates, setDefaultCACertificates } from 'node:tls';
import { gzipSync } from 'node:zlib';
import { createLookups, DOWN_S, MAX_BODY_BYTES, type Lookups, type Service, type ServiceHost } from '../src/lib/outbound/get.ts';
import { useProxy } from '../src/lib/outbound/proxy.ts';
import { freePort } from './helpers.ts';
import { issue, makeCa } from './tls-helpers.ts';

type T = { after(fn: () => Promise<void> | void): void };
type Handler = (req: IncomingMessage, res: ServerResponse) => void;

const SECOND = 100;
/** The signal of a call that has to answer: no budget ends it on a busy runner. */
const long = (): AbortSignal => AbortSignal.timeout(10_000);
const HOST = 'svc.example.invalid';
const plain = (origin: string): Record<Service, ServiceHost> =>
    Object.fromEntries((['openlibrary', 'upcitemdb', 'openfoodfacts', 'pubchem'] as const).map((s) => [s, { origin, domain: 'example.invalid' }])) as
        Record<Service, ServiceHost>;

/**
 * The fake: a proxy that answers each plain request with the handler of its path. A tunnel to a host of the https
 * source (port 443) goes to it; every other tunnel is refused (502).
 */
async function fake(t: T, handlers: Record<string, Handler>, source?: Source): Promise<{ got: string[] }> {
    const got: string[] = [];
    const sockets = new Set<Socket>();
    const server = createServer((req, res) => {
        got.push(`${req.method} ${req.url}`);
        const path = new URL(req.url!).pathname;
        (handlers[path] ?? ((_q, r) => r.writeHead(404).end()))(req, res);
    });
    server.on('connection', (s: Socket) => sockets.add(s));
    server.on('connect', (req, socket: Socket, head: Buffer) => {
        got.push(`CONNECT ${req.url}`);
        if (source === undefined || !source.hosts.some((h) => req.url === `${h}:443`)) return void socket.end('HTTP/1.1 502 Bad Gateway\r\n\r\n');
        const upstream = connect(source.port, '127.0.0.1', () => {
            socket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
            upstream.write(head);
            upstream.pipe(socket).pipe(upstream);
        });
        sockets.add(upstream);
        upstream.on('error', () => socket.destroy());
        socket.on('error', () => upstream.destroy());
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const proxy = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    useProxy({ HTTP_PROXY: proxy, HTTPS_PROXY: proxy }, () => {});
    t.after(() => new Promise<void>((resolve) => {
        useProxy({}, () => {});
        for (const s of sockets) s.destroy();
        server.close(() => resolve());
    }));
    return { got };
}

interface Source {
    readonly hosts: readonly string[];
    readonly port: number;
    /** The paths it was asked for. */
    readonly got: string[];
}

/** An https source for the hosts, with a certificate of a throwaway CA that is trusted until the test ends. */
async function httpsSource(t: T, hosts: string[], handler: Handler): Promise<Source> {
    const ca = makeCa({ domains: ['example.invalid'] });
    const leaf = issue(ca, { dns: hosts, ips: [] });
    const pem = (der: Buffer): string => new X509Certificate(der).toString();
    const got: string[] = [];
    const server = createHttpsServer({ key: leaf.key.export({ type: 'pkcs8', format: 'pem' }), cert: pem(leaf.cert) }, (req, res) => {
        got.push(`${req.headers.host}${req.url}`);
        handler(req, res);
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const before = getCACertificates('default');
    setDefaultCACertificates([...before, pem(ca.cert)]);
    t.after(() => new Promise<void>((resolve) => {
        setDefaultCACertificates(before);
        server.closeAllConnections();
        server.close(() => resolve());
    }));
    return { hosts, port: (server.address() as AddressInfo).port, got };
}

interface Line {
    level: string;
    msg: string;
    [field: string]: unknown;
}
function lookups(second = SECOND, origin = `http://${HOST}`): { l: Lookups; lines: Line[] } {
    const lines: Line[] = [];
    const l = createLookups({ log: (level, msg, fields = {}) => void lines.push({ level, msg, ...fields }), outbound: 'loopback', second,
        services: plain(origin) });
    return { l, lines };
}

const hang: Handler = () => {};
const json = (value: unknown): Handler => (_req, res) => res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(value));
const reset: Handler = (req) => req.socket.destroy();
const failure = (got: Awaited<ReturnType<Lookups['get']>>): string => (got.answered ? `answered ${got.status}` : got.failure);

test('a source that never answers: the budget of 10 s ends the call, the answer is there within 0.1 s of its end', async (t) => {
    await fake(t, { '/hang': hang });
    const { l } = lookups(1000);
    const started = performance.now();
    const budget = l.budget();
    // When the budget's timer ran: a timer that a busy machine runs late does not count against the call
    let ended = 0;
    budget.addEventListener('abort', () => (ended = performance.now()), { once: true });
    const got = await l.get('openlibrary', '/hang', budget);
    const answered = performance.now();
    assert.equal(failure(got), 'timeout', 'in flight for 5 s or more: a timeout');
    assert.ok(ended - started >= 9_900, `the budget ended after ${ended - started} ms`);
    assert.ok(answered - ended < 100, `the answer came ${answered - ended} ms after the budget ended`);
    assert.equal(l.isDown('openlibrary'), false, 'one timeout does not mark it down');
});

test('redirects: only https, only into the service\'s domain', async (t) => {
    const to = (location: string): Handler => (_req, res) => res.writeHead(302, { Location: location }).end();
    const f = await fake(t, { '/health': to('http://127.0.0.1:5052/internal/health'), '/away': to('https://other.invalid/x'),
        '/near': to('https://cdn.example.invalid/x'), '/relative': to('/x') });
    const { l } = lookups();
    assert.equal(failure(await l.get('upcitemdb', '/health', long())), 'redirect', 'to Node\'s own port, over http');
    assert.equal(failure(await l.get('upcitemdb', '/away', long())), 'redirect', 'another https host');
    assert.equal(failure(await l.get('upcitemdb', '/relative', long())), 'redirect', 'the same host, over http');
    // A subdomain over https is followed (here into the fake's refused tunnel)
    assert.equal(failure(await l.get('upcitemdb', '/near', long())), 'unreachable');
    assert.deepEqual(f.got, [`GET http://${HOST}/health`, `GET http://${HOST}/away`, `GET http://${HOST}/relative`, `GET http://${HOST}/near`,
        'CONNECT cdn.example.invalid:443']);
});

test('redirects: 5 are followed inside the service\'s domain over https, a 6th is refused', async (t) => {
    // /chain/n redirects n more times, between the service's host and a subdomain of it, then answers
    const hosts = ['svc.example.invalid', 'a.svc.example.invalid'];
    const source = await httpsSource(t, hosts, (req, res) => {
        const n = Number(req.url!.split('/')[2]);
        if (n === 0) return json({ end: true })(req, res);
        res.writeHead(302, { Location: `https://${hosts[n % 2]}/chain/${n - 1}` }).end();
    });
    await fake(t, {}, source);
    const { l } = lookups(SECOND, 'https://svc.example.invalid');
    assert.deepEqual(await l.get('pubchem', '/chain/5', AbortSignal.timeout(5000)), { answered: true, status: 200, json: { end: true } });
    assert.deepEqual(source.got, ['svc.example.invalid/chain/5', 'a.svc.example.invalid/chain/4', 'svc.example.invalid/chain/3',
        'a.svc.example.invalid/chain/2', 'svc.example.invalid/chain/1', 'a.svc.example.invalid/chain/0']);
    source.got.length = 0;
    assert.equal(failure(await l.get('pubchem', '/chain/6', AbortSignal.timeout(5000))), 'redirect');
    assert.equal(source.got.length, 6, 'the request after the 5th redirect, not the one the 6th points to');
    assert.equal(l.isDown('pubchem'), false);
});

test('the first hop goes to the service\'s origin only: a path cannot move it to another host or port', async (t) => {
    const f = await fake(t, { '/x': json(1) });
    const { l } = lookups();
    for (const path of ['@127.0.0.1:5052/internal/health', '@other.invalid/x', '.other.invalid/x', ':5052/x', 'x'])
        assert.equal(failure(await l.get('openlibrary', path, long())), 'invalid-url', path);
    assert.deepEqual(f.got, []);
    assert.deepEqual(await l.get('openlibrary', '/x?q=a@b', long()), { answered: true, status: 200, json: 1 });
    assert.equal(l.isDown('openlibrary'), false);
});

test('a body of 50 MiB is cut at 4 MiB and the call fails; 4 MiB pass; gzip is counted after decompression', async (t) => {
    let sent = 0;
    const big: Handler = (_req, res) => {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        const chunk = Buffer.alloc(64 * 1024, 0x20);
        const write = (): void => {
            while (sent < 50 * 1024 * 1024 && !res.destroyed) {
                sent += chunk.length;
                if (!res.write(chunk)) return void res.once('drain', write);
            }
            res.end();
        };
        write();
    };
    const exactly = `"${'x'.repeat(MAX_BODY_BYTES - 2)}"`;
    const zipped = (text: string): Handler => (_req, res) =>
        res.writeHead(200, { 'Content-Type': 'application/json', 'Content-Encoding': 'gzip' }).end(gzipSync(text));
    await fake(t, { '/big': big, '/gzip': zipped('{"title":"zipped"}'),
        '/bomb': zipped(`"${'0'.repeat(MAX_BODY_BYTES)}"`), '/four': (_q, r) => r.writeHead(200).end(exactly) });
    const { l } = lookups();
    assert.equal(failure(await l.get('openfoodfacts', '/big', long())), 'too-big');
    assert.ok(sent < 50 * 1024 * 1024, `the rest was not read (${sent} bytes written)`);
    const four = await l.get('openfoodfacts', '/four', long());
    assert.equal(four.answered && (four.json as string).length, MAX_BODY_BYTES - 2);
    assert.deepEqual(await l.get('openfoodfacts', '/gzip', long()), { answered: true, status: 200, json: { title: 'zipped' } });
    assert.equal(failure(await l.get('openfoodfacts', '/bomb', long())), 'too-big');
});

test('answers: JSON, a miss for 404 and other 4xx, no JSON is no data; 429 and 5xx fail without marking the service down', async (t) => {
    const status = (code: number): Handler => (_req, res) => res.writeHead(code).end('{"x":1}');
    await fake(t, { '/ok': json({ a: 1 }), '/text': (_q, r) => r.writeHead(200).end('<html>'), '/404': status(404), '/410': status(410),
        '/429': status(429), '/503': status(503) });
    const { l } = lookups();
    assert.deepEqual(await l.get('pubchem', '/ok?q=1', long()), { answered: true, status: 200, json: { a: 1 } });
    assert.deepEqual(await l.get('pubchem', '/text', long()), { answered: true, status: 200, json: undefined });
    assert.deepEqual(await l.get('pubchem', '/404', long()), { answered: true, status: 404, json: undefined });
    assert.deepEqual(await l.get('pubchem', '/410', long()), { answered: true, status: 410, json: undefined });
    for (let i = 0; i < 3; i++) {
        assert.equal(failure(await l.get('pubchem', '/429', long())), 'status');
        assert.equal(failure(await l.get('pubchem', '/503', long())), 'status');
    }
    assert.equal(l.isDown('pubchem'), false);
});

test('429 and 5xx leave the down state as it is: no strike cleared, a down service not brought up', async (t) => {
    let probe = 503;
    await fake(t, { '/r': reset, '/429': (_q, r) => r.writeHead(429).end(), '/503': (_q, r) => r.writeHead(503).end(),
        '/probe': (_q, r) => (probe === 200 ? json({ up: true })(_q, r) : r.writeHead(probe).end()) });
    const { l, lines } = lookups();
    // A reset, then 503 and 429 between: the next reset is the second in a row
    assert.equal(failure(await l.get('upcitemdb', '/r', long())), 'reset');
    assert.equal(failure(await l.get('upcitemdb', '/503', long())), 'status');
    assert.equal(failure(await l.get('upcitemdb', '/429', long())), 'status');
    assert.equal(l.isDown('upcitemdb'), false);
    assert.equal(failure(await l.get('upcitemdb', '/r', long())), 'reset');
    assert.equal(l.isDown('upcitemdb'), true, 'two resets in a row, the 5xx and 429 between them not counted');
    // A refresh that gets 503 or 429 while it is down: still down, and the next call is not sent
    for (const code of [503, 429]) {
        probe = code;
        assert.equal(failure(await l.get('upcitemdb', '/probe', long(), { probe: true })), 'status');
        assert.equal(l.isDown('upcitemdb'), true, `a probe answered ${code}`);
        assert.equal(failure(await l.get('upcitemdb', '/probe', long())), 'down');
    }
    probe = 200;
    assert.deepEqual(await l.get('upcitemdb', '/probe', long(), { probe: true }), { answered: true, status: 200, json: { up: true } });
    assert.equal(l.isDown('upcitemdb'), false);
    assert.deepEqual(lines.filter((x) => x.level === 'warn').map((x) => x.event), ['lookup-down', 'lookup-up']);
});

test('a proxy that refuses the tunnel: unreachable, the service down at once, one warn line, the others untouched', async (t) => {
    const f = await fake(t, {});
    const { l, lines } = lookups(SECOND, 'https://svc.example.invalid');
    assert.equal(failure(await l.get('openlibrary', '/isbn/1.json', long())), 'unreachable');
    assert.equal(l.isDown('openlibrary'), true);
    assert.equal(failure(await l.get('openlibrary', '/isbn/2.json', long())), 'down', 'not called while down');
    assert.equal(l.isDown('upcitemdb'), false);
    assert.deepEqual(f.got, ['CONNECT svc.example.invalid:443']);
    assert.deepEqual(lines.filter((x) => x.level === 'warn').map((x) => [x.event, x.service, x.outcome]), [['lookup-down', 'openlibrary', 'unreachable']]);
    // Service, outcome and milliseconds only: no path, no query
    assert.ok(lines.every((x) => !JSON.stringify(x).includes('isbn')));
    assert.deepEqual(Object.keys(lines.find((x) => x.event === 'lookup')!).sort(), ['event', 'level', 'ms', 'msg', 'outcome', 'service']);
});

test('the down state: one reset does not count, two in a row do; a probe goes through one at a time; an answer brings it up', async (t) => {
    let fail = true;
    await fake(t, { '/r': (req, res) => (fail ? reset(req, res) : json({ up: true })(req, res)),
        '/slow': (_req, res) => void setTimeout(() => res.writeHead(503).end(), 2 * SECOND) });
    const { l, lines } = lookups();
    assert.equal(failure(await l.get('upcitemdb', '/r', long())), 'reset');
    assert.equal(l.isDown('upcitemdb'), false, 'one reset');
    assert.equal(failure(await l.get('upcitemdb', '/r', long())), 'reset');
    assert.equal(l.isDown('upcitemdb'), true, 'two resets in a row');
    assert.equal(failure(await l.get('upcitemdb', '/r', long())), 'down');
    // A refresh probes: one at a time per service
    const first = l.get('upcitemdb', '/slow', long(), { probe: true });
    assert.equal(failure(await l.get('upcitemdb', '/r', long(), { probe: true })), 'down', 'a second probe meanwhile');
    assert.equal(failure(await first), 'status');
    fail = false;
    assert.deepEqual(await l.get('upcitemdb', '/r', long(), { probe: true }), { answered: true, status: 200, json: { up: true } });
    assert.equal(l.isDown('upcitemdb'), false);
    assert.deepEqual(lines.filter((x) => x.level === 'warn').map((x) => x.event), ['lookup-down', 'lookup-up']);
});

test('a probe the budget ended stays the probe while it holds its slot; a failed probe keeps the service down 5 minutes more', async (t) => {
    const f = await fake(t, { '/r': reset, '/slow': hang });
    // 20 ms per second: a budget of 200 ms, the 5 s line at 100 ms, a hold of 1.2 s, 5 minutes of 6 s
    const second = 20;
    const { l, lines } = lookups(second);
    assert.equal(failure(await l.get('upcitemdb', '/r', long())), 'reset');
    assert.equal(failure(await l.get('upcitemdb', '/r', long())), 'reset');
    const downAt = performance.now();
    assert.equal(l.isDown('upcitemdb'), true);
    // Half the window later a refresh probes a service that hangs: the budget ends it after 10 s in flight
    await sleep((DOWN_S / 2) * second);
    assert.equal(failure(await l.get('upcitemdb', '/slow', l.budget(), { probe: true })), 'timeout');
    // Refreshes one after another, each after the one before answered: the hung probe still holds its slot
    for (let i = 0; i < 3; i++) assert.equal(failure(await l.get('upcitemdb', '/slow', l.budget(), { probe: true })), 'down', `refresh ${i + 2}`);
    assert.equal(f.got.filter((g) => g.endsWith('/slow')).length, 1, 'one call');
    // Past the first window: still down, 5 minutes from the failed probe (one timeout is enough)
    await sleep(Math.max(0, downAt + DOWN_S * second + 500 - performance.now()));
    assert.equal(l.isDown('upcitemdb'), true);
    // The hold has ended, so the next refresh probes again
    assert.equal(failure(await l.get('upcitemdb', '/r', long(), { probe: true })), 'reset');
    assert.equal(l.isDown('upcitemdb'), true);
    assert.deepEqual(lines.filter((x) => x.level === 'warn').map((x) => x.event), ['lookup-down']);
});

test('the budget: under 5 s in flight it never counts, 5 s or more twice in a row marks the service down', async (t) => {
    await fake(t, { '/slow': hang });
    const { l } = lookups();
    // Ended after 2 of its 5 s in flight, three times: budget, never down
    for (let i = 0; i < 3; i++) assert.equal(failure(await l.get('pubchem', '/slow', AbortSignal.timeout(2 * SECOND))), 'budget');
    assert.equal(l.isDown('pubchem'), false);
    // The whole budget (10 s, more than 5 in flight): a timeout; the second in a row marks it down
    const { l: l2 } = lookups();
    assert.equal(failure(await l2.get('pubchem', '/slow', l2.budget())), 'timeout');
    assert.equal(l2.isDown('pubchem'), false);
    assert.equal(failure(await l2.get('pubchem', '/slow', l2.budget())), 'timeout');
    assert.equal(l2.isDown('pubchem'), true);
});

test('the down state lasts 5 minutes, then the next call goes out; two strikes count only within 5 minutes', async (t) => {
    const f = await fake(t, { '/r': reset });
    // 5 ms per second: 5 minutes are 1.5 s. Each call has its own long signal, so no budget ends it
    const ms = 5;
    const signal = long;
    const { l: a } = lookups(ms, 'https://svc.example.invalid');
    assert.equal(failure(await a.get('openlibrary', '/x', signal())), 'unreachable');
    assert.equal(failure(await a.get('openlibrary', '/x', signal())), 'down');
    await sleep(DOWN_S * ms + 100);
    assert.equal(a.isDown('openlibrary'), false, 'the window ended');
    assert.equal(failure(await a.get('openlibrary', '/x', signal())), 'unreachable', 'the next call is not held back');
    assert.equal(f.got.filter((g) => g.startsWith('CONNECT')).length, 2);
    assert.equal(a.isDown('openlibrary'), true, 'down again');
    const { l: b } = lookups(ms);
    assert.equal(failure(await b.get('upcitemdb', '/r', signal())), 'reset');
    await sleep(DOWN_S * ms + 100);
    assert.equal(failure(await b.get('upcitemdb', '/r', signal())), 'reset');
    assert.equal(b.isDown('upcitemdb'), false, 'two resets more than 5 minutes apart');
    assert.equal(failure(await b.get('upcitemdb', '/r', signal())), 'reset');
    assert.equal(b.isDown('upcitemdb'), true, 'two resets within 5 minutes');
});

test('a call waiting for a slot takes the first one that is freed', async (t) => {
    const open: ServerResponse[] = [];
    const f = await fake(t, { '/gate': (_q, res) => void open.push(res), '/fast': json({ fast: true }) });
    const { l } = lookups();
    const three = [1, 2, 3].map(() => l.get('openlibrary', '/gate', long()));
    while (open.length < 3) await sleep(5);
    const fourth = l.get('openfoodfacts', '/fast', long());
    await sleep(50);
    assert.equal(f.got.filter((g) => g.endsWith('/fast')).length, 0, 'it waits while three are in flight');
    const freed = performance.now();
    open[0]!.writeHead(200).end('{}');
    assert.deepEqual(await fourth, { answered: true, status: 200, json: { fast: true } });
    assert.ok(performance.now() - freed < 5000, 'the freed slot, not the end of its own wait (10 s)');
    for (const res of open.slice(1)) res.writeHead(200).end('{}');
    assert.deepEqual((await Promise.all(three)).map(failure), ['answered 200', 'answered 200', 'answered 200']);
});

test('a call to a suspect service that waited and gets its slot with under 5 s of its budget left does not go out', async (t) => {
    const open: ServerResponse[] = [];
    const f = await fake(t, { '/gate': (_q, res) => void open.push(res), '/r': reset, '/slow': hang, '/fast': json({ fast: true }) });
    // 50 ms per second: a budget of 500 ms, the 5 s line at 250 ms, a hold of 3 s
    const second = 50;
    const { l } = lookups(second);
    // One reset: a strike, not down
    assert.equal(failure(await l.get('pubchem', '/r', long())), 'reset');
    assert.equal(l.isDown('pubchem'), false);
    const three = [1, 2, 3].map(() => l.get('openlibrary', '/gate', long()));
    while (open.length < 3) await sleep(5);
    const late = l.get('pubchem', '/slow', l.budget());
    // 7 of its 10 s later a slot is freed: 3 s are left, under the 5 s line
    await sleep(7 * second);
    open.shift()!.writeHead(200).end('{}');
    assert.equal(failure(await late), 'budget');
    assert.equal(f.got.filter((g) => g.endsWith('/slow')).length, 0, 'it never went out');
    assert.equal(l.isDown('pubchem'), false);
    // The slot went on at once: the next call answers without waiting for a hold of 60 s (3 s here)
    const next = performance.now();
    assert.deepEqual(await l.get('openfoodfacts', '/fast', long()), { answered: true, status: 200, json: { fast: true } });
    assert.ok(performance.now() - next < 1500, `answered after ${performance.now() - next} ms`);
    for (const res of open.splice(0)) res.writeHead(200).end('{}');
    assert.deepEqual((await Promise.all(three)).map(failure), ['answered 200', 'answered 200', 'answered 200']);
});

test('a down service is suspect after its window too: the first call after it, late for its slot, does not go out', async (t) => {
    const open: ServerResponse[] = [];
    const f = await fake(t, { '/gate': (_q, res) => void open.push(res), '/r': reset, '/fast': json({ fast: true }) });
    // 20 ms per second: a budget of 200 ms, the 5 s line at 100 ms, 5 minutes of 6 s
    const second = 20;
    const { l } = lookups(second);
    // Two resets: down, and its strikes start again at 0, so only the down state makes it suspect
    for (let i = 0; i < 2; i++) assert.equal(failure(await l.get('pubchem', '/r', long())), 'reset');
    assert.equal(l.isDown('pubchem'), true);
    await sleep(DOWN_S * second + 200);
    assert.equal(l.isDown('pubchem'), false, 'the window ended');
    const three = [1, 2, 3].map(() => l.get('openlibrary', '/gate', long()));
    while (open.length < 3) await sleep(5);
    const late = l.get('pubchem', '/fast', l.budget());
    await sleep(7 * second);
    open.shift()!.writeHead(200).end('{}');
    assert.equal(failure(await late), 'budget');
    assert.equal(f.got.filter((g) => g.endsWith('/fast')).length, 0, 'it never went out');
    // A call that does not wait still goes out as the first call after the window, and its answer brings it up
    assert.deepEqual(await l.get('pubchem', '/fast', long()), { answered: true, status: 200, json: { fast: true } });
    for (const res of open.splice(0)) res.writeHead(200).end('{}');
    assert.deepEqual((await Promise.all(three)).map(failure), ['answered 200', 'answered 200', 'answered 200']);
});

test('a call to a healthy service that waited and gets its slot with under 5 s of its budget left still goes out', async (t) => {
    const open: ServerResponse[] = [];
    const f = await fake(t, { '/gate': (_q, res) => void open.push(res), '/fast': json({ fast: true }) });
    // Real seconds: after 5.5 s of waiting, 4.5 s of the budget are left for the call, under the 5 s line by a margin
    // that a late timer or a busy runner does not use up
    const second = 1000;
    const { l } = lookups(second);
    // One answer first, so the start-up work of the process's first answer is not part of what is left
    assert.deepEqual(await l.get('openfoodfacts', '/fast', long()), { answered: true, status: 200, json: { fast: true } });
    const three = [1, 2, 3].map(() => l.get('openlibrary', '/gate', long()));
    while (open.length < 3) await sleep(5);
    const late = l.get('openfoodfacts', '/fast', l.budget());
    await sleep(5.5 * second);
    open.shift()!.writeHead(200).end('{}');
    assert.deepEqual(await late, { answered: true, status: 200, json: { fast: true } }, 'it answers in what is left');
    assert.equal(f.got.filter((g) => g.endsWith('/fast')).length, 2);
    for (const res of open.splice(0)) res.writeHead(200).end('{}');
    assert.deepEqual((await Promise.all(three)).map(failure), ['answered 200', 'answered 200', 'answered 200']);
});

test('at most 3 calls in flight; a call waiting for a slot never counts; a call the budget ended keeps its slot 60 s', async (t) => {
    const f = await fake(t, { '/slow': hang, '/fast': json({ fast: true }) });
    // 50 ms per second: a budget of 500 ms, the 5 s line at 250 ms, a hold of 3 s
    const second = 50;
    const { l } = lookups(second);
    // Three calls the budget ends hold their slots for LOOKUP_HOLD_S more
    const held = await Promise.all([1, 2, 3].map(() => l.get('openlibrary', '/slow', l.budget())));
    const heldAt = performance.now();
    assert.deepEqual(held.map(failure), ['timeout', 'timeout', 'timeout']);
    assert.equal(l.isDown('openlibrary'), true, 'three timeouts in a row');
    // Further calls wait for a slot inside their budget, never reach their service and never count
    const waited = await Promise.all([1, 2, 3].map(() => l.get('openfoodfacts', '/fast', l.budget())));
    assert.deepEqual(waited.map(failure), ['budget', 'budget', 'budget']);
    assert.equal(l.isDown('openfoodfacts'), false);
    assert.equal(f.got.filter((g) => g.endsWith('/fast')).length, 0);
    // A call with a long signal gets a slot once the hold (60 s of 50 ms) has ended, not before
    assert.deepEqual(await l.get('openfoodfacts', '/fast', long()), { answered: true, status: 200, json: { fast: true } });
    assert.ok(performance.now() - heldAt >= 60 * second - 50, `answered ${performance.now() - heldAt} ms after the timeouts`);
});

test('the loopback guard: a hop goes only to a loopback address or through a loopback proxy', async (t) => {
    const direct = await freePort();
    const { l } = lookups(SECOND, 'https://svc.example.invalid');
    assert.equal(failure(await l.get('pubchem', '/x', long())), 'blocked (test)', 'no proxy: the TCP peer would not be loopback');
    // A loopback address goes direct: nothing listens there, refused at once
    const { l: local } = lookups(SECOND, `http://127.0.0.1:${direct}`);
    assert.equal(failure(await local.get('pubchem', '/x', long())), 'refused');
    assert.equal(local.isDown('pubchem'), true);
    await fake(t, { '/x': json(1) });
    assert.deepEqual(await l.get('pubchem', '/x', long()), { answered: false, failure: 'unreachable' }, 'through the proxy (tunnel refused)');
});
