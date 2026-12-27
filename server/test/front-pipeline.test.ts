// The front's steps (front/pipeline.ts) over a real port (hosting/listen.ts): their order, the headers the app gets, the
// ends of the chain, /health and /Error, an error inside, a client that hangs up.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { connect } from 'node:net';
import { join } from 'node:path';
import { test } from 'node:test';
import { createApp } from '../src/app.ts';
import { Lost } from '../src/db/postgres/errors.ts';
import { reachable } from '../src/front/health.ts';
import { withSafeHeaders, type Step, type Steps } from '../src/front/pipeline.ts';
import { frontSteps } from '../src/front/steps.ts';
import { AWAY, dbAccess } from '../src/lib/db-access.ts';
import { encodeShell, SHELL_HEADER } from '../src/pages/context.ts';
import { createSessionStore, type SignedIn } from '../src/signin/store.ts';
import type { At } from './any-db.ts';
import { tempFolder } from './db-helpers.ts';
import { cookieOf, pageToken, signIn } from './front-call-helpers.ts';
import { echo, KEY, openSteps, plainMatcher, raw, serveFront, type Seen } from './front-helpers.ts';
import { until } from './notify-helpers.ts';
import { assets, shell, texts } from './pages-helpers.ts';
import { NOW, readyLock, signinDb } from './signin-helpers.ts';

const say = (name: string): Response => new Response(name, { status: 299 });
const body = async (answer: Response): Promise<string> => `${answer.status} ${await answer.text()}`;

/** Steps that answer when the request names them in x-stop, and note that they had their turn. */
function named(turns: string[]): Steps {
    const step = (name: string): Step => (call) => {
        turns.push(name);
        return call.request.headers.get('x-stop')?.split(',').includes(name) === true ? say(name) : null;
    };
    return openSteps({
        match: plainMatcher(), challenge: step('challenge'), tlsRedirect: step('tlsRedirect'), portRedirect: step('portRedirect'), statics: step('statics'),
        language: step('language'), visitor: step('visitor'), token: step('token'), docs: step('docs'), firstRun: step('firstRun'),
    });
}

test('the steps run in the order of the .NET pipeline, and the first answer ends it', async (t) => {
    const turns: string[] = [];
    const { base } = await serveFront(t, named(turns), echo);
    const order = ['challenge', 'tlsRedirect', 'portRedirect', 'statics', 'language', 'visitor', 'token', 'docs', 'firstRun'];
    assert.equal((await fetch(`${base}/api/vendors`)).status, 200);
    assert.deepEqual(turns, order);
    for (const [i, name] of order.entries()) {
        turns.length = 0;
        const answer = await fetch(`${base}/api/vendors`, { headers: { 'x-stop': order.slice(i).join(',') } });
        assert.equal(await body(answer), `299 ${name}`);
        assert.deepEqual(turns, order.slice(0, i + 1), name);
    }
});

test('a static file before the first run, the role before the first run, the token after the role', async (t) => {
    const { base } = await serveFront(t, named([]), echo);
    const first = async (path: string, stops: string): Promise<string> => body(await fetch(base + path, { method: 'POST', headers: { 'x-stop': stops } }));
    assert.equal(await first('/css/site.css', 'firstRun,statics'), '299 statics');
    assert.equal(await first('/api/vendors', 'firstRun,visitor'), '299 visitor');
    assert.equal(await first('/api/vendors', 'token,visitor'), '299 visitor');
    assert.equal(await first('/api/vendors', 'firstRun,token'), '299 token');
    // The setup before 404 and 405; the error page asks for its token only after the setup
    assert.equal(await first('/no/such', 'firstRun'), '299 firstRun');
    assert.equal(await first('/health', 'firstRun'), '299 firstRun');
    assert.equal(await first('/Error', 'firstRun,token'), '299 firstRun');
    assert.equal(await first('/Error', 'token'), '299 token');
});

test('the ends: 404 for an unknown path, 405 with Allow for another method, both empty', async (t) => {
    const { base } = await serveFront(t, openSteps({ match: plainMatcher() }), echo);
    const none = await fetch(`${base}/no/such`);
    assert.deepEqual([none.status, await none.text(), none.headers.get('content-type')], [404, '', null]);
    const method = await fetch(`${base}/health`, { method: 'DELETE' });
    assert.deepEqual([method.status, method.headers.get('allow'), await method.text()], [405, 'GET', '']);
});

test('the app gets its key, the language, the time and the visitor from the front only', async (t) => {
    const { base } = await serveFront(t, openSteps({
        match: plainMatcher(), language: (call) => { call.language = 'de'; return null; }, visitorHeaders: () => ({ 'X-Internal-Roles': 'Admin' }),
    }), echo);
    const before = process.hrtime.bigint();
    const answer = await fetch(`${base}/api/vendors?a=%2F&b=1`, { headers: {
        'X-Internal-Key': 'mine', 'X-Internal-User': 'mine', 'X-Internal-Roles': 'mine', 'X-Internal-Shell': 'mine', 'X-Forwarded-For': '1.2.3.4',
        X_Forwarded_Proto: 'https', 'X-Original-Host': 'h', Forwarded: 'for=1', 'X-Forwards': 'kept', Cookie: 'a=b', X_Internal_Roles: 'Admin',
        'X-Internal_User': 'x', 'X-Internal-New': '1', 'X-Internal-Site': 'mine', 'X-Internal-Sent': '1', 'X-Api-Key': 'inv_1',
    } });
    const seen = await answer.json() as Seen;
    assert.deepEqual([seen.method, seen.path, seen.query], ['GET', '/api/vendors', '?a=%2F&b=1']);
    const { 'x-internal-sent': sent, ...rest } = seen.headers;
    assert.ok(BigInt(sent!) >= before && BigInt(sent!) <= process.hrtime.bigint());
    assert.deepEqual(Object.fromEntries(Object.entries(rest).filter(([n]) => /^(x[-_]|forwarded|cookie)/.test(n))),
        { 'x-internal-key': KEY, 'x-internal-culture': 'de', 'x-internal-site': new URL(base).host, 'x-internal-roles': 'Admin', 'x-forwards': 'kept', cookie: 'a=b', 'x-api-key': 'inv_1' });
});

test('nosniff goes with a type only: without one a browser would save an empty 404 as a file', () => {
    const names = (answer: Response): (string | null)[] => ['X-Content-Type-Options', 'Referrer-Policy'].map((n) => withSafeHeaders(answer).headers.get(n));
    assert.deepEqual(names(new Response(null, { status: 404 })), [null, 'same-origin']);
    assert.deepEqual(names(new Response('{}', { headers: { 'Content-Type': 'application/json' } })), ['nosniff', 'same-origin']);
});

test('an answer tells no X-Internal-* header', async (t) => {
    const { base } = await serveFront(t, openSteps({ match: plainMatcher() }),
        () => new Response('x', { headers: [['X-Internal-Reload', '1'], ['X_Internal_Key', 'x'], ['Set-Cookie', 'a=1'], ['Set-Cookie', 'b=2']] }));
    const answer = await fetch(`${base}/api/vendors`);
    assert.deepEqual([answer.headers.get('x-internal-reload'), answer.headers.get('x_internal_key')], [null, null]);
    assert.deepEqual(answer.headers.getSetCookie(), ['a=1', 'b=2']);
});

test('a body reaches the app, also one a step has read; a GET never has one', async (t) => {
    const { base, port } = await serveFront(t, openSteps({
        match: plainMatcher(),
        token: async (call) => {
            if (call.request.headers.get('x-read') !== null) call.body = new Uint8Array(await call.request.arrayBuffer());
            return null;
        },
    }), echo);
    const text = 'ä'.repeat(100_000);
    for (const headers of [{}, { 'x-read': '1' }] as Record<string, string>[]) {
        const seen = await (await fetch(`${base}/api/vendors`, { method: 'POST', body: text, headers })).json() as Seen;
        assert.equal(seen.body, text);
    }
    const got = await raw(port, 'GET /api/vendors HTTP/1.1\r\nHost: h\r\nContent-Length: 5\r\nConnection: close\r\n\r\nhello');
    assert.match(got, /^HTTP\/1\.1 200 /);
    assert.match(got, /"body":""/);
});

test('a large body nobody reads to its end leaves the connection open for the next request', async (t) => {
    const refuse = (): Response => new Response(null, { status: 415 });
    const some = async (request: Request): Promise<Response> => {
        const reader = request.body!.getReader();
        await reader.read();
        reader.releaseLock();
        return refuse();
    };
    const app = async (request: Request): Promise<Response> =>
        request.method === 'GET' ? new Response('next') : new URL(request.url).search === '?some' ? some(request) : refuse();
    const { port } = await serveFront(t, openSteps({ match: plainMatcher() }), app);
    const size = 1_000_000;
    /** Whether the next request is answered and the connection is still open well after half a second. */
    const stays = async (query: string): Promise<boolean> => {
        let got = '';
        let closed = false;
        const socket = connect(port, '127.0.0.1', () => socket.write(`POST /api/vendors${query} HTTP/1.1\r\nHost: h\r\nContent-Length: ${size}\r\n\r\n${'x'.repeat(size)}`));
        t.after(() => void socket.destroy());
        socket.setEncoding('latin1').on('data', (s: string) => (got += s)).on('error', () => {}).on('close', () => (closed = true));
        await until(() => closed || got.includes('HTTP/1.1 415 '), 60_000);
        socket.write('GET /api/vendors HTTP/1.1\r\nHost: h\r\n\r\n');
        await until(() => closed || got.endsWith('next'), 60_000);
        await new Promise((r) => setTimeout(r, 700));
        return !closed && /^HTTP\/1\.1 415 [^]*HTTP\/1\.1 200 [^]*next$/.test(got);
    };
    for (const query of ['', '?some']) {
        // The library gives itself half a second for the rest, which a busy machine may miss; without letGo every try fails
        let open = false;
        for (let i = 0; i < 5 && !open; i++) open = await stays(query);
        assert.ok(open, `the connection was closed ${query}`);
    }
});

test('a request without a body tells the app so; an empty chunked body is one', async (t) => {
    const { port } = await serveFront(t, openSteps({ match: plainMatcher() }), echo);
    const length = async (line: string, headers = '', rest = ''): Promise<unknown> => {
        const got = await raw(port, `${line} HTTP/1.1\r\nHost: h\r\n${headers}Connection: close\r\n\r\n${rest}`);
        return (JSON.parse(/\{.*\}/.exec(got)![0]) as Seen).headers['content-length'];
    };
    assert.equal(await length('POST /api/vendors'), '0');
    assert.equal(await length('PUT /api/vendors/1'), '0');
    assert.equal(await length('POST /api/vendors', 'Content-Length: 2\r\n', 'hi'), '2');
    assert.equal(await length('POST /api/vendors', 'Transfer-Encoding: chunked\r\n', '0\r\n\r\n'), undefined);
    assert.equal(await length('GET /api/vendors'), undefined);
    assert.equal(await length('DELETE /api/vendors/1'), undefined);
});

test('the target and the head of a request are read before the first step', async (t) => {
    const { port } = await serveFront(t, openSteps({ statics: (call) => new Response(`${call.path}|${call.query}|${call.address.host}`) }), echo);
    const ask = (line: string, headers = 'Host: h\r\n'): Promise<string> => raw(port, `${line} HTTP/1.1\r\n${headers}Connection: close\r\n\r\n`);
    const text = async (line: string, headers?: string): Promise<string> => (await ask(line, headers)).split('\r\n\r\n')[1]!;
    const status = async (line: string, headers?: string): Promise<number> => Number((await ask(line, headers)).slice(9, 12));
    assert.match(await text('GET /a/%2e%2e/b\\c?q=1'), /\/b\\c\|\?q=1\|h/);
    assert.match(await text('GET http://h/x?y'), /\/x\|\?y\|h/);
    assert.match(await text('GET /x', 'Host: we_ird:99\r\n'), /\/x\|\|we_ird:99/);
    assert.match(await text('GET /x', 'Host: \r\n'), /\/x\|\|/);
    assert.deepEqual([await status('GET http://other/x'), await status('GET /a%00'), await status('GET *')], [400, 400, 405]);
    assert.deepEqual([await status('GET /x', 'Host: a/b\r\n'), await status(`GET /${'x'.repeat(8200)}`)], [400, 414]);
    // Above both limits of ours together, so that they decide, not the library's 431 with a page of its own
    assert.equal(await status('GET /x', `Host: h\r\nX-Long: ${'x'.repeat(33_000)}\r\n`), 431);
});

test('/health: the database decides, on every method but GET 405', async (t) => {
    const file = signinDb(t);
    const appOf = (db: At | null) => {
        const app = createApp(KEY, texts, () => {}, { assets, db: db === null ? null : dbAccess(db) });
        return (request: Request) => app.fetch(request);
    };
    const steps = openSteps({ match: plainMatcher() });
    const { base } = await serveFront(t, steps, appOf(file));
    for (const path of ['/health', '/health?node=1']) {
        const answer = await fetch(base + path);
        assert.deepEqual([answer.status, answer.headers.get('content-type'), answer.headers.get('cache-control'), await answer.text()],
            [200, 'text/plain; charset=utf-8', 'no-store', 'Healthy']);
    }
    // Opening a file reads nothing of it, so only a question finds out that it is no database
    const broken = join(tempFolder(t), 'broken.db');
    writeFileSync(broken, randomBytes(20_000));
    for (const db of [null, join(tempFolder(t), 'gone.db'), broken]) {
        const answer = await fetch(`${(await serveFront(t, steps, appOf(db))).base}/health`);
        assert.deepEqual([answer.status, answer.headers.get('cache-control'), await answer.text()], [503, 'no-store', 'Database unavailable']);
    }
    const lock = await readyLock(file, 300);
    t.after(lock.release);
    const { gone } = await lock.take();
    assert.equal(reachable(file), true);
    await gone;
});

test('/Error: a page for every method but OPTIONS, with status 200 and the frame of the visitor', async (t) => {
    const file = signinDb(t);
    const app = createApp(KEY, texts, () => {}, { assets, db: dbAccess(file) });
    const asked: unknown[] = [];
    const { base } = await serveFront(t, openSteps({
        match: plainMatcher(),
        visitor: (call) => {
            if (call.request.headers.get('x-who') === 'admin') call.user = {} as SignedIn;
            return null;
        },
        visitorHeaders: (call): Record<string, string> => {
            asked.push(call.match?.kind === 'route' && call.match.entry.page);
            return call.user === null ? { [SHELL_HEADER]: encodeShell(shell()) }
                : { [SHELL_HEADER]: encodeShell(shell({ user: {} })), 'X-Internal-Roles': 'Admin' };
        },
    }), (request) => app.fetch(request));
    for (const method of ['GET', 'POST', 'PUT', 'DELETE', 'PATCH']) {
        const answer = await fetch(`${base}/Error`, { method, ...(method === 'GET' ? {} : { body: 'x=1' }) });
        assert.equal(answer.status, 200, method);
        assert.equal(answer.headers.get('content-type'), 'text/html; charset=utf-8');
        assert.equal(answer.headers.get('x-frame-options'), null);
        assert.match(await answer.text(), /Something went wrong/);
    }
    assert.deepEqual(asked, Array(5).fill(true));
    const head = await fetch(`${base}/Error`, { method: 'HEAD' });
    assert.deepEqual([head.status, await head.text()], [200, '']);
    const options = await fetch(`${base}/Error`, { method: 'OPTIONS' });
    assert.deepEqual([options.status, options.headers.get('content-type'), await options.text()], [200, null, '']);
    const admin = await fetch(`${base}/Error`, { headers: { 'x-who': 'admin' } });
    assert.deepEqual(['x-frame-options', 'cache-control', 'pragma'].map((n) => admin.headers.get(n)), ['SAMEORIGIN', 'no-cache, no-store', 'no-cache']);
    await admin.text();
});

test('PostgreSQL goes in the middle of a request: 503 with that sentence in the form of its address, and one line', async (t) => {
    const { base, lines } = await serveFront(t, openSteps({ firstRun: () => { throw new Lost('LOST', 'the connection broke'); } }), echo);
    for (const [path, type, body] of [['/Inventory?q=x', 'text/plain', AWAY], ['/api/vendors', 'application/json', JSON.stringify({ error: AWAY })], ['/api/v1/consumables', 'application/json', JSON.stringify({ error: { code: 'DATABASE_BUSY', message: AWAY } })]] as const) {
        const answer = await fetch(base + path);
        assert.deepEqual([answer.status, answer.headers.get('content-type'), answer.headers.get('retry-after'), answer.headers.getSetCookie(), await answer.text()], [503, `${type}; charset=utf-8`, '5', [], body]);
    }
    assert.deepEqual(lines.map((l) => [l.level, l['path']]), [['error', '/Inventory'], ['error', '/api/vendors'], ['error', '/api/v1/consumables']]);
});

test('an error in a step is an empty 500 and one line without the query or a stack', async (t) => {
    const { base, lines } = await serveFront(t, openSteps({ statics: () => { throw new Error('broken'); } }), echo);
    const answer = await fetch(`${base}/a?token=secret`);
    assert.deepEqual([answer.status, await answer.text()], [500, '']);
    assert.deepEqual(lines, [{ level: 'error', msg: 'request failed in the front', method: 'GET', path: '/a', error: 'broken' }]);
});

test('a client that hangs up ends the work of the app and leaves no error', async (t) => {
    let aborted = false;
    let reached = false;
    const { port, base, lines } = await serveFront(t, openSteps({ match: plainMatcher() }), (request) => new Promise((_resolve, reject) => {
        reached = true;
        request.signal.addEventListener('abort', () => {
            aborted = true;
            reject(new Error('aborted'));
        });
    }));
    const socket = connect(port, '127.0.0.1', () => socket.write('GET /api/vendors HTTP/1.1\r\nHost: h\r\n\r\n'));
    await until(() => reached);
    socket.destroy();
    await until(() => aborted && lines.length > 0);
    assert.equal(aborted, true);
    assert.deepEqual(lines.map((l) => l.level), ['debug']);
    // One that goes in the middle of its body, and the server still answers
    const half = connect(port, '127.0.0.1', () => half.write('POST /no/such HTTP/1.1\r\nHost: h\r\nContent-Length: 100\r\n\r\nhalf', () => half.destroy()));
    await new Promise((resolve) => half.once('close', resolve));
    assert.equal((await fetch(`${base}/no/such`)).status, 404);
});

/** The steps of the server, with files and an API page that answer nothing. */
const realSteps = (): Steps => frontSteps({ portRedirect: () => null, statics: () => null, docs: () => null });

test('the steps of the server: a request without a sign-in or a token never reaches the app', async (t) => {
    const reached: string[] = [];
    const app = (request: Request): Response => {
        reached.push(`${request.method} ${request.url}`);
        return new Response('the app');
    };
    const file = signinDb(t);
    const own = { db: dbAccess(file), sessions: createSessionStore(file, { now: () => NOW }) };
    const status = async (base: string, method: string, path: string): Promise<number> => (await fetch(base + path, { method, redirect: 'manual' })).status;
    // Making the table also proves that no route is in it twice
    const all = await serveFront(t, realSteps(), app, own);
    assert.deepEqual([await status(all.base, 'GET', '/api/vendors'), await status(all.base, 'GET', '/Account'), await status(all.base, 'POST', '/api/vendors'),
        await status(all.base, 'POST', '/Auth/Logout')], [401, 302, 401, 400]);
    // Each check alone, with every other step open: one of them cannot hide that the other is missing
    const { visitor, token } = realSteps();
    const signIn = await serveFront(t, openSteps({ match: plainMatcher(), visitor }), app, own);
    assert.equal(await status(signIn.base, 'GET', '/api/vendors'), 401);
    const tokens = await serveFront(t, openSteps({ match: plainMatcher(), token }), app, own);
    assert.equal(await status(tokens.base, 'POST', '/Auth/Logout'), 400);
    // Without a database nothing is open but what needs none
    const none = await serveFront(t, realSteps(), app);
    assert.deepEqual([await status(none.base, 'GET', '/Auth/Login'), await status(none.base, 'POST', '/Auth/Logout')], [503, 400]);
    assert.deepEqual(reached, []);
});

test('the steps of the server with the app: a page in the frame of the visitor, a form with its token, nobody by a header', async (t) => {
    const file = signinDb(t);
    const own = { db: dbAccess(file), sessions: createSessionStore(file, { now: () => NOW }), commit: '0a1b2c3d4e5f' };
    const app = createApp(KEY, texts, () => {}, { ...own, assets });
    const { base } = await serveFront(t, realSteps(), (request) => app.fetch(request), own);
    const ask = (path: string, init: RequestInit = {}): Promise<Response> => fetch(base + path, { redirect: 'manual', ...init });
    const cookie = cookieOf(signIn(file));
    const page = await ask('/Account', { headers: { ...cookie, 'Accept-Language': 'de' } });
    const html = await page.text();
    assert.equal(page.status, 200);
    assert.match(html, /<html lang="de"/);
    assert.match(html, /Alex Admin/);
    assert.match(html, /\/sw\.js\?v=test-0a1b2c3d\b/);
    const lied = await ask('/api/apikeys', { headers: { 'X-Internal-Roles': 'Admin', 'X-Internal-Key': KEY } });
    assert.equal(lied.status, 401);
    // The token in the field: the token step reads the form, and the app reads the same bytes again
    const token = /name="__RequestVerificationToken"[^>]* value="([^"]+)"/.exec(html)![1]!;
    const form = (value: string): RequestInit => ({ method: 'POST', headers: cookie, body: new URLSearchParams({ __RequestVerificationToken: value }) });
    assert.equal((await ask('/Auth/Logout', form('A'.repeat(86)))).status, 400);
    assert.equal((await ask('/Account', { headers: cookie })).status, 200);
    const out = await ask('/Auth/Logout', form(token));
    assert.equal(out.status, 302);
    assert.equal((await ask('/Account', { headers: cookie })).status, 302);
});

test('the steps of the server: a body of the app keeps the limits, one the token step has read comes whole', async (t) => {
    const file = signinDb(t);
    const own = { db: dbAccess(file), sessions: createSessionStore(file, { now: () => NOW }) };
    const cookie = cookieOf(signIn(file));
    const user = own.sessions.check(cookie['Cookie']!.split('=')[1]!)!;
    const { base } = await serveFront(t, realSteps(), echo, own);
    const send = (headers: Record<string, string>, body: string): Promise<Response> => fetch(`${base}/api/vendors`, { method: 'POST', headers: { ...cookie, ...headers }, body });
    const header = { RequestVerificationToken: pageToken(user) };
    assert.equal((await send(header, 'x'.repeat(30_000_001))).status, 413);
    assert.equal((await (await send(header, 'whole')).json() as Seen).body, 'whole');
    const fields = new URLSearchParams({ a: 'ä', __RequestVerificationToken: pageToken(user) }).toString();
    assert.equal((await (await send({ 'Content-Type': 'application/x-www-form-urlencoded' }, fields)).json() as Seen).body, fields);
});
