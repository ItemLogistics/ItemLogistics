// The GETs of the online lookups (src/lib/outbound/get.ts) against a loopback fake: a proxy on 127.0.0.1 that answers
// the plain requests itself as the services would, and refuses every tunnel but those to a local https source of the
// test (its CA trusted only while the test runs). Nothing leaves the machine: the services are hosts under .invalid,
// reached only through the fake (the loopback guard is on). A call that has to answer gets its own long signal (long()).
// The rules that count seconds run on a clock the test moves (clocked()), so a busy or halted runner does not change the
// outcome; the real clock is used once for the budget's own 10 s and once for the hold of a slot.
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
import { LOOKUP_HOLD_S } from '../src/notify/rules.ts';
import { freePort } from './helpers.ts';
import { answered, LIMIT, reached, testClock, type TestClock } from './outbound-clock.ts';
import { issue, makeCa } from './tls-helpers.ts';

type T = { after(fn: () => Promise<void> | void): void };
type Handler = (req: IncomingMessage, res: ServerResponse) => void;

const SECOND = 100;
/** The signal of a call that has to answer: far over any pause of the runner. */
const long = (): AbortSignal => AbortSignal.timeout(120_000);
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
function lookups(second = SECOND, origin = `http://${HOST}`, clock?: TestClock): { l: Lookups; lines: Line[] } {
    const lines: Line[] = [];
    const l = createLookups({ log: (level, msg, fields = {}) => void lines.push({ level, msg, ...fields }), outbound: 'loopback', second,
        services: plain(origin), ...clock });
    return { l, lines };
}
/** The lookups on a clock that stands until the test moves it, SECOND ms per second. */
function clocked(origin?: string): { l: Lookups; lines: Line[]; clock: TestClock } {
    const clock = testClock();
    return { ...lookups(SECOND, origin, clock), clock };
}

const hang: Handler = () => {};
const json = (value: unknown): Handler => (_req, res) => res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(value));
const reset: Handler = (req) => req.socket.destroy();
const asked = (f: { got: string[] }, path: string): number => f.got.filter((g) => g.endsWith(path)).length;
const failure = (got: Awaited<ReturnType<Lookups['get']>>): string => (got.answered ? `answered ${got.status}` : got.failure);

test('a source that never answers: the budget of 10 s ends the call, the answer is there at once', async (t) => {
    await fake(t, { '/hang': hang });
    const { l } = lookups(1000);
    const started = performance.now();
    const budget = l.budget();
    // From the moment the budget's timer ran the turns of the event loop are counted, not the time: a runner that stands
    // still makes none, an answer that waited for another timer would let thousands go by
    let ended = 0, turns = 0, answered = false;
    const count = (): void => void (answered || (turns++, setImmediate(count)));
    budget.addEventListener('abort', () => {
        ended = performance.now();
        count();
    }, { once: true });
    const got = await l.get('openlibrary', '/hang', budget);
    answered = true;
    assert.equal(failure(got), 'timeout', 'in flight for 5 s or more: a timeout');
    assert.ok(ended - started >= 9_900, `the budget ended after ${ended - started} ms`);
    assert.ok(turns < 50, `the answer came ${turns} turns after the budget ended`);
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
    assert.deepEqual(await l.get('pubchem', '/chain/5', long()), { answered: true, status: 200, json: { end: true } });
    assert.deepEqual(source.got, ['svc.example.invalid/chain/5', 'a.svc.example.invalid/chain/4', 'svc.example.invalid/chain/3',
        'a.svc.example.invalid/chain/2', 'svc.example.invalid/chain/1', 'a.svc.example.invalid/chain/0']);
    source.got.length = 0;
    assert.equal(failure(await l.get('pubchem', '/chain/6', long())), 'redirect');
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

test('a probe the budget ended stays the probe while it holds its slot; a failed probe keeps the service down 5 minutes more', LIMIT, async (t) => {
    const f = await fake(t, { '/r': reset, '/slow': hang });
    const { l, lines, clock } = clocked();
    assert.equal(failure(await l.get('upcitemdb', '/r', long())), 'reset');
    assert.equal(failure(await l.get('upcitemdb', '/r', long())), 'reset');
    assert.equal(l.isDown('upcitemdb'), true);
    // Half the window later a refresh probes a service that hangs: the budget ends it after 10 s in flight
    await clock.advance((DOWN_S / 2) * SECOND);
    const probe = l.get('upcitemdb', '/slow', l.budget(), { probe: true });
    await reached(() => asked(f, '/slow') === 1, 'the probe is in flight');
    await clock.advance(10 * SECOND);
    assert.equal(failure(await answered(probe, 'the end of the budget')), 'timeout');
    // Refreshes one after another, each after the one before answered: the hung probe still holds its slot
    const refresh = (what: string) => answered(l.get('upcitemdb', '/slow', long(), { probe: true }), what);
    for (let i = 2; i <= 4; i++) assert.equal(failure(await refresh(`refresh ${i}`)), 'down', `refresh ${i}`);
    await clock.advance(LOOKUP_HOLD_S * SECOND - 1);
    assert.equal(failure(await refresh('a refresh within the hold')), 'down', 'to the end of the hold');
    assert.equal(asked(f, '/slow'), 1, 'one call');
    // Past the first window: still down, 5 minutes from the failed probe (one timeout is enough)
    await clock.advance(DOWN_S * SECOND + 1 - clock.now());
    assert.equal(l.isDown('upcitemdb'), true);
    // The hold has ended, so the next refresh probes again, inside the window of the failed one
    assert.equal(failure(await l.get('upcitemdb', '/r', long(), { probe: true })), 'reset');
    assert.equal(l.isDown('upcitemdb'), true);
    assert.deepEqual(lines.filter((x) => x.level === 'warn').map((x) => x.event), ['lookup-down']);
});

test('the budget: under 5 s in flight it never counts, 5 s or more twice in a row marks the service down', LIMIT, async (t) => {
    const f = await fake(t, { '/slow': hang });
    /** A call that hangs, its signal ended once it was in flight for so many seconds. */
    const endedAfter = async ({ l, clock }: { l: Lookups; clock: TestClock }, seconds: number): Promise<string> => {
        const before = asked(f, '/slow');
        const call = l.get('pubchem', '/slow', clock.timeout(seconds * SECOND));
        await reached(() => asked(f, '/slow') === before + 1, 'the call is in flight');
        await clock.advance(seconds * SECOND);
        return failure(await answered(call, 'the end of its signal'));
    };
    // Ended after 2 of its 5 s in flight, three times: budget, never down
    const short = clocked();
    for (let i = 0; i < 3; i++) assert.equal(await endedAfter(short, 2), 'budget');
    assert.equal(short.l.isDown('pubchem'), false);
    // The whole budget (10 s, more than 5 in flight): a timeout; the second in a row marks it down
    const whole = clocked();
    assert.equal(await endedAfter(whole, 10), 'timeout');
    assert.equal(whole.l.isDown('pubchem'), false);
    assert.equal(await endedAfter(whole, 10), 'timeout');
    assert.equal(whole.l.isDown('pubchem'), true);
});

test('the down state lasts 5 minutes, then the next call goes out; two strikes count only within 5 minutes', LIMIT, async (t) => {
    const f = await fake(t, { '/r': reset });
    const { l: a, clock: aClock } = clocked('https://svc.example.invalid');
    assert.equal(failure(await a.get('openlibrary', '/x', long())), 'unreachable');
    await aClock.advance(DOWN_S * SECOND - 1);
    assert.equal(failure(await a.get('openlibrary', '/x', long())), 'down');
    await aClock.advance(1);
    assert.equal(a.isDown('openlibrary'), false, 'the window ended');
    assert.equal(failure(await a.get('openlibrary', '/x', long())), 'unreachable', 'the next call is not held back');
    assert.equal(f.got.filter((g) => g.startsWith('CONNECT')).length, 2);
    assert.equal(a.isDown('openlibrary'), true, 'down again');
    const { l: b, clock: bClock } = clocked();
    assert.equal(failure(await b.get('upcitemdb', '/r', long())), 'reset');
    await bClock.advance(DOWN_S * SECOND + 1);
    assert.equal(failure(await b.get('upcitemdb', '/r', long())), 'reset');
    assert.equal(b.isDown('upcitemdb'), false, 'two resets more than 5 minutes apart');
    await bClock.advance(DOWN_S * SECOND);
    assert.equal(failure(await b.get('upcitemdb', '/r', long())), 'reset');
    assert.equal(b.isDown('upcitemdb'), true, 'two resets within 5 minutes');
});

test('a call waiting for a slot takes the first one that is freed', async (t) => {
    const open: ServerResponse[] = [];
    const f = await fake(t, { '/gate': (_q, res) => void open.push(res), '/fast': json({ fast: true }) });
    const { l } = lookups();
    const three = [1, 2, 3].map(() => l.get('openlibrary', '/gate', long()));
    await reached(() => open.length === 3, 'three calls in flight');
    const fourth = l.get('openfoodfacts', '/fast', long());
    await sleep(50);
    assert.equal(f.got.filter((g) => g.endsWith('/fast')).length, 0, 'it waits while three are in flight');
    const freed = performance.now();
    open[0]!.writeHead(200).end('{}');
    assert.deepEqual(await fourth, { answered: true, status: 200, json: { fast: true } });
    assert.ok(performance.now() - freed < 60_000, 'the freed slot, not the end of its own wait (120 s)');
    for (const res of open.slice(1)) res.writeHead(200).end('{}');
    assert.deepEqual((await Promise.all(three)).map(failure), ['answered 200', 'answered 200', 'answered 200']);
});

test('a call to a suspect service that waited and gets its slot with under 5 s of its budget left does not go out', LIMIT, async (t) => {
    const open: ServerResponse[] = [];
    const f = await fake(t, { '/gate': (_q, res) => void open.push(res), '/r': reset, '/late': json({ late: true }), '/fast': json({ fast: true }) });
    const { l, clock } = clocked();
    // One reset: a strike, not down
    assert.equal(failure(await l.get('pubchem', '/r', long())), 'reset');
    assert.equal(l.isDown('pubchem'), false);
    const three = [1, 2, 3].map(() => l.get('openlibrary', '/gate', long()));
    await reached(() => open.length === 3, 'three calls in flight');
    const late = l.get('pubchem', '/late', l.budget());
    // 7 of its 10 s later a slot is freed: 3 s are left, under the 5 s line
    await clock.advance(7 * SECOND);
    open.shift()!.writeHead(200).end('{}');
    assert.equal(failure(await late), 'budget');
    assert.equal(asked(f, '/late'), 0, 'it never went out');
    assert.equal(l.isDown('pubchem'), false);
    // The slot went on at once: the next call answers while the clock stands, so no hold of 60 s has ended
    assert.deepEqual(await answered(l.get('openfoodfacts', '/fast', long()), 'the next call'), { answered: true, status: 200, json: { fast: true } });
    for (const res of open.splice(0)) res.writeHead(200).end('{}');
    assert.deepEqual((await Promise.all(three)).map(failure), ['answered 200', 'answered 200', 'answered 200']);
});

test('a down service is suspect after its window too: the first call after it, late for its slot, does not go out', LIMIT, async (t) => {
    const open: ServerResponse[] = [];
    const f = await fake(t, { '/gate': (_q, res) => void open.push(res), '/r': reset, '/fast': json({ fast: true }) });
    const { l, clock } = clocked();
    // Two resets: down, and its strikes start again at 0, so only the down state makes it suspect
    for (let i = 0; i < 2; i++) assert.equal(failure(await l.get('pubchem', '/r', long())), 'reset');
    assert.equal(l.isDown('pubchem'), true);
    await clock.advance(DOWN_S * SECOND);
    assert.equal(l.isDown('pubchem'), false, 'the window ended');
    const three = [1, 2, 3].map(() => l.get('openlibrary', '/gate', long()));
    await reached(() => open.length === 3, 'three calls in flight');
    const late = l.get('pubchem', '/fast', l.budget());
    await clock.advance(7 * SECOND);
    open.shift()!.writeHead(200).end('{}');
    assert.equal(failure(await late), 'budget');
    assert.equal(asked(f, '/fast'), 0, 'it never went out');
    // A call that does not wait still goes out as the first call after the window, and its answer brings it up
    assert.deepEqual(await l.get('pubchem', '/fast', long()), { answered: true, status: 200, json: { fast: true } });
    for (const res of open.splice(0)) res.writeHead(200).end('{}');
    assert.deepEqual((await Promise.all(three)).map(failure), ['answered 200', 'answered 200', 'answered 200']);
});

test('a call to a healthy service that waited and gets its slot with under 5 s of its budget left still goes out', LIMIT, async (t) => {
    const open: ServerResponse[] = [];
    const f = await fake(t, { '/gate': (_q, res) => void open.push(res), '/fast': json({ fast: true }) });
    const { l, clock } = clocked();
    const three = [1, 2, 3].map(() => l.get('openlibrary', '/gate', long()));
    await reached(() => open.length === 3, 'three calls in flight');
    const late = l.get('openfoodfacts', '/fast', l.budget());
    // Just under the 5 s line
    await clock.advance(5 * SECOND + 1);
    open.shift()!.writeHead(200).end('{}');
    assert.deepEqual(await late, { answered: true, status: 200, json: { fast: true } }, 'it answers in what is left');
    assert.equal(asked(f, '/fast'), 1);
    for (const res of open.splice(0)) res.writeHead(200).end('{}');
    assert.deepEqual((await Promise.all(three)).map(failure), ['answered 200', 'answered 200', 'answered 200']);
});

test('at most 3 calls in flight; a call waiting for a slot never counts; a call the budget ended keeps its slot 60 s', LIMIT, async (t) => {
    const f = await fake(t, { '/slow': hang, '/fast': json({ fast: true }) });
    const { l, clock } = clocked();
    // Three calls the budget ends hold their slots for LOOKUP_HOLD_S more
    const three = Promise.all([1, 2, 3].map(() => l.get('openlibrary', '/slow', l.budget())));
    await reached(() => asked(f, '/slow') === 3, 'three calls in flight');
    await clock.advance(10 * SECOND);
    assert.deepEqual((await answered(three, 'the end of the budgets')).map(failure), ['timeout', 'timeout', 'timeout']);
    assert.equal(l.isDown('openlibrary'), true, 'three timeouts in a row');
    // Further calls wait for a slot inside their time, the last one to 1 ms before the end of the hold: they never reach
    // their service and never count
    const signals = [l.budget(), l.budget(), l.budget(), clock.timeout(LOOKUP_HOLD_S * SECOND - 1)];
    const waiting = Promise.all(signals.map((signal) => l.get('openfoodfacts', '/fast', signal)));
    await clock.advance(LOOKUP_HOLD_S * SECOND - 1);
    assert.deepEqual((await answered(waiting, 'the end of their time')).map(failure), ['budget', 'budget', 'budget', 'budget']);
    assert.equal(l.isDown('openfoodfacts'), false);
    // The next call gets its slot as the hold ends
    const next = l.get('openfoodfacts', '/fast', long());
    await clock.advance(1);
    assert.deepEqual(await answered(next, 'the call after the hold'), { answered: true, status: 200, json: { fast: true } });
    assert.equal(asked(f, '/fast'), 1, 'only the call after the hold went out');
});

test('the hold of a slot on the real clock', async (t) => {
    await fake(t, { '/slow': hang, '/fast': json({ fast: true }) });
    // 50 ms per second: a budget of 500 ms, a hold of 3 s. Measured from before the budgets, so a pause only adds to it
    const second = 50;
    const { l } = lookups(second);
    const started = performance.now();
    const held = await Promise.all([1, 2, 3].map(() => l.get('openlibrary', '/slow', l.budget())));
    assert.ok(held.every((got) => !got.answered));
    assert.deepEqual(await l.get('openfoodfacts', '/fast', long()), { answered: true, status: 200, json: { fast: true } });
    const took = performance.now() - started;
    assert.ok(took >= (10 + LOOKUP_HOLD_S) * second - 50, `answered ${took} ms after the start of the budgets`);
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
