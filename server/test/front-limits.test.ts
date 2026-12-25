// The limits of a request (src/front/limits.ts, #65 step 12): head, Host, body size and body clock, in the process with
// short clocks, and over a socket for what the client sees of a refused body.
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { connect } from 'node:net';
import type { IncomingMessage, Server } from 'node:http';
import { after, test } from 'node:test';
import { serve, type HttpBindings } from '@hono/node-server';
import { Context } from 'hono';
import { BODY_LIMITS, FORM_LIMITS, NODE_HEADER_SIZE, bodyLimits, checkHead, withBodyLimits, type BodyLimits } from '../src/front/limits.ts';
import { matcher, readTarget } from '../src/front/match.ts';
import { ROUTES } from '../src/routes/table.ts';
import { readForm } from '../src/signin/logout.ts';
import { PATIENT_MS } from './helpers.ts';

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
const KB = new Uint8Array(1024);

const head = (url: string, headers: readonly string[], more: Partial<IncomingMessage> = {}): number | null =>
    checkHead({ method: 'GET', url, httpVersion: '1.1', rawHeaders: headers, ...more } as unknown as IncomingMessage)?.status ?? null;

test('the request line and the headers', () => {
    const line = (n: number): string => `/${'a'.repeat(n - 'GET / HTTP/1.1\r\n'.length)}`;
    assert.equal(head(line(8192), ['Host', 'x']), null);
    assert.equal(head(line(8193), ['Host', 'x']), 414);
    const lines = (n: number): string[] => ['Host', 'x', 'X-Long', 'a'.repeat(n - 'Host: x\r\nX-Long: \r\n'.length)];
    assert.equal(head('/', lines(32_768)), null);
    assert.equal(head('/', lines(32_769)), 431);
    const count = (n: number): string[] => ['Host', 'x', ...Array.from({ length: n - 1 }, (_, i) => [`X-${i}`, '1']).flat()];
    assert.equal(head('/', count(100)), null);
    assert.equal(head('/', count(101)), 431);
    assert.ok(NODE_HEADER_SIZE > 8193 + 32_769);
    const refused = checkHead({ method: 'GET', url: line(8193), httpVersion: '1.1', rawHeaders: [] } as unknown as IncomingMessage)!;
    assert.equal(refused.headers.get('connection'), 'close');
});

test('one well-formed Host, and header values in UTF-8', () => {
    for (const host of ['', 'a', 'a:99999', '[::1]:81', 'a_b']) assert.equal(head('/', ['Host', host]), null, host);
    for (const host of ['a b', 'a/b', 'a@b', 'a:x', '\xe4.example.test', '::1', '<b>', 'a, b', 'a,b']) assert.equal(head('/', ['host', host]), 400, host);
    assert.equal(head('/', []), 400);
    assert.equal(head('/', [], { httpVersion: '1.0' }), null);
    assert.equal(head('/', ['Host', 'x', 'HOST', 'x']), 400);
    assert.equal(head('/', ['Host', 'x', 'Foo', '\xc3\xa4']), null);
    assert.equal(head('/', ['Host', 'x', 'Foo', '\xe4']), 400);
});

/** Sends parts of a body, each after its wait, through the limits to a route; gives the status and what the route read. */
async function send(limits: BodyLimits, parts: readonly (readonly [number, number])[], length: number | null, route?: (r: Request) => Promise<Response>) {
    const read = { bytes: 0, error: '' };
    let cancelled = false;
    const list = [...parts];
    const source = new ReadableStream<Uint8Array>({
        async pull(controller) {
            const next = list.shift();
            if (next === undefined) return controller.close();
            await sleep(next[0]);
            for (let left = next[1]; left > 0; left -= KB.length) controller.enqueue(KB.subarray(0, Math.min(left, KB.length)));
        },
        cancel() { cancelled = true; },
    }, { highWaterMark: 0 });
    const request = new Request('http://x/', { method: 'POST', body: source, duplex: 'half', headers: length === null ? {} : { 'Content-Length': `${length}` } });
    const answer = await withBodyLimits(request, limits, async (body) => {
        const inner = new Request('http://app.internal/', { method: 'POST', body: body as ReadableStream<Uint8Array<ArrayBuffer>>, duplex: 'half' });
        if (route !== undefined) return route(inner);
        try {
            for await (const chunk of inner.body!) read.bytes += chunk.byteLength;
            return new Response('read');
        } catch (error) {
            read.error = String(error);
            return new Response('broken', { status: 400 });
        }
    });
    return { status: answer.status, close: answer.headers.get('connection') === 'close', ...read, cancelled };
}
const size = (max: number): BodyLimits => ({ max, clock: null });

test('a body over the limit is refused with a length before it is read, and without one while it is read', async () => {
    assert.deepEqual(await send(size(3000), [[0, 3000]], 3000), { status: 200, close: false, bytes: 3000, error: '', cancelled: false });
    assert.deepEqual(await send(size(3000), [[0, 3001]], 3001), { status: 413, close: true, bytes: 0, error: '', cancelled: false });
    assert.equal((await send(size(3000), [[0, 3000]], null)).status, 200);
    const over = await send(size(3000), [[0, 2000], [0, 2000], [0, 2000]], null);
    assert.deepEqual([over.status, over.close, over.cancelled], [413, true, false]);
    assert.ok(over.bytes <= 3000);
    // Whatever the route makes of it, also one that never ends
    assert.equal((await send(size(3000), [[0, 3001]], null, async (r) => r.text().then(() => new Response(), () => new Response('fine')))).status, 413);
    assert.equal((await send(size(3000), [[0, 3001]], null, async (r) => { await r.text().catch(() => {}); return new Promise<Response>(() => {}); })).status, 413);
});

test('a route that does not read the body answers as it likes', async () => {
    assert.equal((await send({ max: 3000, clock: { grace: 20, rate: 240, longest: 50 } }, [[0, 9000]], null, async () => { await sleep(100); return new Response(null, { status: 403 }); })).status, 403);
    // Also when the first byte comes after the time of grace: the clock runs only while the route waits for the body
    assert.equal((await send({ max: 3000, clock: { grace: 20, rate: 240, longest: 50 } }, [[200, 10]], null, async () => { await sleep(100); return new Response(null, { status: 403 }); })).status, 403);
    const answer = await withBodyLimits(new Request('http://x/', { headers: { 'Content-Length': '30000001' } }), BODY_LIMITS, (body) => new Response(`${body}`));
    assert.equal(await answer.text(), 'null');
    await assert.rejects(withBodyLimits(new Request('http://x/', { method: 'POST', body: 'x' }), BODY_LIMITS, () => { throw new Error('the route'); }), /the route/);
});

test('the clock of a body: a time of grace, then a rate, and a longest time', async () => {
    const clock = { grace: 150, rate: 10_000, longest: 600 };
    const steady = (n: number, bytes: number): [number, number][] => Array.from({ length: n }, () => [50, bytes]);
    const slow = await send({ max: 1e6, clock }, steady(40, 10), 400);
    assert.deepEqual([slow.status, slow.close, slow.cancelled], [408, true, false]);
    assert.ok(slow.bytes >= 10 && slow.bytes < 100, `${slow.bytes}`);
    // What came fast enough may take longer than the time of grace
    assert.equal((await send({ max: 1e6, clock: { ...clock, rate: 100, longest: 60_000 } }, [[0, 2000], ...steady(6, 100)], null)).status, 200);
    // Fast enough, but over the longest time
    assert.equal((await send({ max: 1e6, clock }, steady(40, 5000), null)).status, 408);
    // The time of the route does not count
    assert.equal((await send({ max: 1e6, clock }, [[0, 1024], [0, 1024]], null, async (r) => {
        for await (const _ of r.body!) await sleep(200);
        return new Response();
    })).status, 200);
    assert.deepEqual(BODY_LIMITS, { max: 30_000_000, clock: { grace: 5000, rate: 240, longest: 300_000 } });
});

test('a form that is read for its token has the clock too, and leaves the body for the app', async () => {
    const token = (request: Request, limits: BodyLimits): Promise<string | Response> => withBodyLimits(request.clone(), limits, async (body) => {
        const form = await readForm(new Context(new Request('http://x/', { method: 'POST', headers: request.headers, body: body as ReadableStream<Uint8Array<ArrayBuffer>>, duplex: 'half' })));
        return form === null ? 'too large' : form('token').join();
    });
    const form = (body: string, wait: number, length = body.length): Request => {
        const left = [...body];
        const source = new ReadableStream<Uint8Array>({
            async pull(controller) {
                await sleep(wait);
                const next = left.shift();
                if (next === undefined) controller.close(); else controller.enqueue(Buffer.from(next));
            },
        });
        return new Request('http://x/Auth/Login', { method: 'POST', body: source as ReadableStream<Uint8Array<ArrayBuffer>>, duplex: 'half', headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'Content-Length': `${length}` } });
    };
    assert.deepEqual(FORM_LIMITS, { max: Infinity, clock: BODY_LIMITS.clock });
    const slow = await token(form('token=abc&x=yz', 50), { ...FORM_LIMITS, clock: { grace: 150, rate: 240, longest: 5000 } });
    assert.ok(slow instanceof Response);
    assert.deepEqual([slow.status, slow.headers.get('connection')], [408, 'close']);
    const request = form('token=abc&x=yz', 0);
    assert.equal(await token(request, FORM_LIMITS), 'abc');
    assert.equal(await withBodyLimits(request, BODY_LIMITS, (body) => new Response(body as ReadableStream<Uint8Array<ArrayBuffer>>).text()), 'token=abc&x=yz');
    // The form's own size limit answers, not the 413
    assert.equal(await token(form('token=abc', 0, 30_000_001), FORM_LIMITS), 'too large');
    // Also for a reader that hands on the failed read as it is
    const late = await withBodyLimits(form('a', 200), { max: 10, clock: { grace: 20, rate: 240, longest: 20 } }, (body) => body!.getReader().read());
    assert.equal(late instanceof Response && late.status, 408);
});

test('a client that hangs up breaks the body, and the route answers', async () => {
    const source = new ReadableStream<Uint8Array>({ pull(controller) { controller.error(new Error('gone')); } });
    const answer = await withBodyLimits(new Request('http://x/', { method: 'POST', body: source, duplex: 'half' }), BODY_LIMITS, async (body) =>
        new Response(null, { status: await new Response(body as ReadableStream<Uint8Array<ArrayBuffer>>).text().then(() => 200, () => 499) }));
    assert.equal(answer.status, 499);
});

test('the upload entry has its own limit, for its handler and its roles, and no clock', async () => {
    const upload = { handler: 'RestoreBackup', roles: 'Admin,Manager', maxBody: 4_294_967_296 };
    const entry = { method: 'POST', pattern: '/Settings', roles: 'Admin,Viewer', page: true, upload } as const;
    const large = { max: 4_294_967_296, clock: null };
    for (const query of ['?handler=RestoreBackup', '?a=1&HANDLER=restorebackup']) assert.deepEqual(bodyLimits(entry, query, ['Admin']), large, query);
    for (const [query, roles] of [['?handler=RestoreBackup', ['Viewer']], ['?handler=RestoreBackup', null], ['?handler=RestoreBackup', []], ['?handler=Other', ['Admin']], ['', ['Admin']],
        ['?handler=Other&handler=RestoreBackup', ['Admin']]] as const) assert.equal(bodyLimits(entry, query, roles), BODY_LIMITS, `${query} ${roles}`);
    // Without a handler the whole route, still for its roles only
    const route = { method: 'POST', pattern: '/api/x', roles: 'Admin,Viewer', upload: { roles: 'Admin', maxBody: 4_294_967_296 } } as const;
    for (const query of ['', '?handler=Other']) {
        assert.deepEqual(bodyLimits(route, query, ['Viewer', 'Admin']), large, query);
        for (const roles of [['Viewer'], [], null]) assert.equal(bodyLimits(route, query, roles), BODY_LIMITS, `${query} ${roles}`);
    }
    const { upload: _, ...plain } = entry;
    assert.equal(bodyLimits(plain, '?handler=RestoreBackup', ['Admin']), BODY_LIMITS);
    // Over the usual size and slower than the usual rate
    assert.equal((await send({ max: 40_000_000, clock: null }, [[0, 30_000_001], [100, 1]], null)).status, 200);
});

// The same over a socket: a small front of head, target, match and body, with a short clock
const match = matcher(ROUTES);
const LIMITS: BodyLimits = { max: 100_000, clock: { grace: 1000, rate: 240, longest: 5000 } };
const server = serve({
    port: 0, hostname: '127.0.0.1', serverOptions: { maxHeaderSize: NODE_HEADER_SIZE },
    fetch: async (request, env) => {
        const { incoming } = env as HttpBindings;
        const refused = checkHead(incoming);
        if (refused !== null) return refused;
        const target = readTarget(incoming.method!, incoming.url!, incoming.headers.host ?? '');
        if (target instanceof Response) return target;
        const found = match(incoming.method!, target.path);
        if (found.kind !== 'route') return new Response(null, { status: found.kind === 'none' ? 404 : 405 });
        const limits = found.entry.pattern === '/api/sds/lookup' ? { max: 1e7, clock: null } : LIMITS;
        return withBodyLimits(request, limits, async (body) => {
            if (found.entry.pattern === '/api/webhooks') return new Response('unread');
            try {
                return new Response(`${(await new Response(body as ReadableStream<Uint8Array<ArrayBuffer>>).bytes()).length}`);
            } catch {
                return new Response('broken', { status: 400 });
            }
        });
    },
}) as Server;
after(() => server.close());

/**
 * Sends a head and then the parts, one every 50 ms; gives the first line of the answer and whether the server closed.
 * closes: it has to, and is waited for; else it has 400 ms after the first piece of the answer to do so.
 */
function talk(start: string, parts: readonly string[] = [], closes = false): Promise<{ line: string; closed: boolean; text: string }> {
    return new Promise((resolve) => {
        const socket = connect((server.address() as AddressInfo).port, '127.0.0.1');
        let text = '';
        let closed = false;
        const left = [...parts];
        const timer = setInterval(() => { if (left.length > 0 && !text) socket.write(left.shift()!); }, 50);
        const end = (): void => {
            clearInterval(timer);
            socket.destroy();
            resolve({ line: text.split('\r\n')[0]!, closed, text });
        };
        socket.on('error', () => {});
        socket.on('close', () => { closed = true; end(); });
        socket.on('data', (data) => { if (text === '' && !closes) setTimeout(end, 400); text += data.toString('latin1'); });
        if (closes) socket.setTimeout(PATIENT_MS, end);
        socket.write(start);
    });
}
const post = (path: string, ...headers: string[]): string => [`POST ${path} HTTP/1.1`, 'Host: x', ...headers, '', ''].join('\r\n');

test('over a socket: 413 and 408 reach the client, then the connection closes; an answered body leaves it open', async () => {
    await Promise.all(([
        ['known length', post('/api/vendors', 'Content-Length: 100001'), [], 413, true],
        ['chunks', post('/api/vendors', 'Transfer-Encoding: chunked'), Array(4).fill(`8000\r\n${'x'.repeat(0x8000)}\r\n`), 413, true],
        ['slow', post('/Auth/Login', 'Content-Length: 400'), Array(80).fill('x'), 408, true],
        ['nothing comes', post('/Auth/Login', 'Content-Length: 400'), [], 408, true],
        ['slow upload', post('/api/sds/lookup', 'Content-Length: 10'), ['x', ...Array(30).fill(''), 'xxxxxxxxx'], 200, false],
        ['in time', post('/api/vendors', 'Content-Length: 5'), ['hello'], 200, false],
        ['head too long', `GET /${'a'.repeat(8200)} HTTP/1.1\r\nHost: x\r\n\r\n`, [], 414, true],
        ['two hosts', 'GET /health HTTP/1.1\r\nHost: x\r\nHost: y\r\n\r\n', [], 400, true],
    ] as const).map(async ([name, start, parts, status, closed]) => {
        const answer = await talk(start, parts, closed);
        assert.equal(answer.line.split(' ')[1], `${status}`, `${name}: ${answer.text}`);
        assert.equal(answer.closed, closed, name);
        if (closed) assert.match(answer.text, /\r\nconnection: close\r\n/i, name);
    }));
});

test('over a socket: a large body that nobody reads does not change the answer', async () => {
    assert.match((await talk(post('/nope', 'Content-Length: 100001'))).line, / 404 /);
    assert.match((await talk(post('/api/webhooks', 'Transfer-Encoding: chunked'), [`8000\r\n${'x'.repeat(0x8000)}\r\n`])).text, / 200 [^]*unread/);
});
