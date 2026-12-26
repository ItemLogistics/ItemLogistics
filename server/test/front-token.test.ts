// The token of the unsafe requests (src/front/token.ts, #65 step 12): which requests need one, where it may come from,
// whose it must be, and that a form read for it still reaches the app whole. The cases are those of the .NET server's
// own tests and of its recorded front door.
import assert from 'node:assert/strict';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { connect, type AddressInfo } from 'node:net';
import { randomBytes } from 'node:crypto';
import { test } from 'node:test';
import { getRequestListener } from '@hono/node-server';
import { BODY_LIMITS, type BodyClock } from '../src/front/limits.ts';
import { checkToken, readBody } from '../src/front/token.ts';
import { checkVisitor } from '../src/front/visitor.ts';
import { CSRF_COOKIE, decodeRaw, FIELD_NAME, mask } from '../src/signin/csrf.ts';
import { ROLES } from '../src/signin/rules.ts';
import { execute, type At } from './any-db.ts';
import {
    call, cookieOf, OTHER_METHOD, pageToken, parts, route, seen, signedInAs, signIn, TABLES, UNKNOWN, type CallOptions,
} from './front-call-helpers.ts';
import { open, signinDb, write } from './signin-helpers.ts';

const HEADER = 'RequestVerificationToken';
const FORM = { 'Content-Type': 'application/x-www-form-urlencoded' };
const REFUSED = { status: 400, location: null, body: '' };
const ADMIN = signedInAs('Admin');
const VENDOR: CallOptions = { match: route('POST /api/vendors'), user: ADMIN };
const LOGOUT: CallOptions = { match: route('POST /Auth/Logout') };
/** An anonymous visitor: the raw token, its cookie, and the token of a page. */
const raw = randomBytes(32);
const COOKIE = { Cookie: `${CSRF_COOKIE}=${raw.toString('base64url')}` };

const ask = async (options: CallOptions, file: At | null = null): Promise<unknown> => seen(await checkToken(call(options), parts(file)));
const passes = async (options: CallOptions, name?: string): Promise<void> => assert.equal(await ask(options), null, name ?? JSON.stringify(options.headers));
const refuses = async (options: CallOptions, name?: string): Promise<void> => assert.deepEqual(await ask(options), REFUSED, name ?? JSON.stringify(options.headers));

test('every unsafe route of the table needs the token, signed in or not, pages too', async () => {
    let checked = 0;
    for (const entry of TABLES.filter((r) => r.method !== 'GET')) {
        const name = `${entry.method} ${entry.pattern}`;
        const match = { kind: 'route', entry, path: entry.pattern } as const;
        if (entry.pattern.startsWith('/api/v1/') || entry.pattern.startsWith('/api/local/')) {
            await passes({ match }, name);
            continue;
        }
        await refuses({ match, user: ADMIN }, name);
        await refuses({ match, headers: COOKIE }, name);
        await passes({ match, user: ADMIN, headers: { [HEADER]: pageToken(ADMIN) } }, name);
        checked++;
    }
    assert.ok(checked > 30);
    for (const page of ['POST /Auth/Login', 'POST /Auth/Setup', 'POST /Auth/ResetPassword', 'POST /Account'])
        assert.equal(TABLES.some((r) => `${r.method} ${r.pattern}` === page), true, page);
});

test('GET, HEAD, OPTIONS and TRACE need none, every other method does, also one the path does not take', async () => {
    for (const method of ['GET', 'HEAD', 'OPTIONS']) {
        await passes({ match: route('GET /api/vendors'), method });
        await passes({ match: OTHER_METHOD, method, path: '/Reports' });
    }
    const trace = call({ match: OTHER_METHOD, path: '/Reports' });
    Object.defineProperty(trace.request, 'method', { value: 'TRACE' });
    assert.equal(await checkToken(trace, parts(null)), null);
    for (const method of ['POST', 'PUT', 'DELETE', 'PATCH', 'BOOK']) {
        for (const user of [null, ADMIN]) await refuses({ match: OTHER_METHOD, method, path: '/Reports', user }, method);
        await passes({ match: OTHER_METHOD, method, path: '/Reports', headers: { ...COOKIE, [HEADER]: mask(raw) } }, method);
        await passes({ match: UNKNOWN, method, path: '/nope' }, method);
    }
    // No match yet: nothing passes
    assert.equal((await checkToken(call({ match: null }), parts(null)))?.status, 503);
});

test('left out: the Public API and the local key, by the route and not by what the client wrote', async () => {
    await passes({ match: route('POST /api/v1/consumables/{id:int}/consume') });
    for (const path of ['/api/v1/consumables', '/API/V1/x', '/%61pi/v1/x', '/api/v1', '/api/local/status', '/Api/Local/x'])
        await passes({ match: OTHER_METHOD, method: 'PUT', path }, path);
    for (const path of ['/api/v10/x', '/api/v1x', '/api/localx', '/x/api/v1/y', '/api/v1%2Fx', '/api/vendors'])
        await refuses({ match: OTHER_METHOD, method: 'PUT', path }, path);
    // A matched route decides by its own entry
    await refuses({ ...VENDOR, path: '/api/v1/vendors' });
});

test('a list to move: no token only for a role that may not book, which the app refuses first', async () => {
    for (const role of ROLES) {
        const user = signedInAs(role);
        const move: CallOptions = { match: route('POST /api/scan/move'), user };
        if (role === 'Viewer') await passes(move);
        else await refuses(move, role);
        await refuses({ ...move, match: route('POST /api/barcode-lookup') }, role);
        await passes({ ...move, headers: { [HEADER]: pageToken(user) } }, role);
        // Only the list itself is left out, not another method on its path
        await refuses({ match: OTHER_METHOD, method: 'PUT', path: '/api/scan/move', user }, role);
    }
    await refuses({ match: route('POST /api/scan/move') });
});

test('signed in, only the token of this sign-in counts; each page masks it anew', async () => {
    const tokens = [pageToken(ADMIN), pageToken(ADMIN), pageToken(ADMIN)];
    assert.equal(new Set(tokens).size, 3);
    for (const token of tokens) await passes({ ...VENDOR, headers: { [HEADER]: token } });
    const [good] = tokens as [string];
    const bare = Buffer.from(ADMIN.csrf, 'base64url');
    const wrong = {
        'of another sign-in': pageToken(signedInAs('Admin', 'B'.repeat(43))), none: '', x: 'x', short: good.slice(1), long: `${good}A`, 'other letters': `!${good.slice(1)}`,
        'the raw token': ADMIN.csrf, twice: `${good}, ${good}`, 'the raw token twice': Buffer.concat([bare, bare]).toString('base64url'),
        'one bit': Buffer.from(Buffer.from(good, 'base64url').map((b, i) => (i === 63 ? b ^ 1 : b))).toString('base64url'),
    };
    for (const [name, token] of Object.entries(wrong)) await refuses({ ...VENDOR, headers: { [HEADER]: token } }, name);
    // Only the letters a page writes: what a lenient decoder passes over or takes for the same is refused
    let dashed = good;
    while (!dashed.includes('-')) dashed = pageToken(ADMIN);
    for (const token of [`${good}!`, `${good}==`, `${good.slice(0, 40)}.${good.slice(40)}`, dashed.replace('-', '+')])
        await refuses({ ...VENDOR, headers: { [HEADER]: token } }, token);
    await passes({ ...VENDOR, headers: { [HEADER]: dashed } });
    // Two headers are no token, as the text they join to is none
    const twice = call(VENDOR);
    twice.request.headers.append(HEADER, good);
    twice.request.headers.append(HEADER, good);
    assert.deepEqual(await seen(await checkToken(twice, parts(null))), REFUSED);
    // A cookie of the anonymous pages opens nothing for a sign-in, and a sign-in without a usable token has none
    await refuses({ ...VENDOR, headers: { ...COOKIE, [HEADER]: mask(raw) } });
    await refuses({ ...LOGOUT, user: ADMIN, headers: { ...COOKIE, [HEADER]: mask(raw) } });
    for (const csrf of ['', 'short', `${ADMIN.csrf}A`]) await refuses({ ...VENDOR, user: { ...ADMIN, csrf }, headers: { [HEADER]: good } }, csrf);
    // Not even where a visitor who is not signed in may use the cookie
    for (const csrf of ['', 'short']) await refuses({ ...LOGOUT, user: { ...ADMIN, csrf }, headers: { ...COOKIE, [HEADER]: mask(raw) } }, csrf);
    await refuses({ ...VENDOR, path: '/api/vendors', query: `?${FIELD_NAME}=${good}` });
});

test('not signed in, the token is the one of the cookie, and only where no sign-in is needed', async () => {
    const token = { [HEADER]: mask(raw) };
    for (const match of [LOGOUT.match!, route('POST /Auth/Login'), OTHER_METHOD]) await passes({ match, method: 'POST', headers: { ...COOKIE, ...token } });
    await refuses({ ...LOGOUT, headers: token });
    await refuses({ ...LOGOUT, headers: COOKIE });
    await refuses({ ...LOGOUT, headers: { Cookie: `${CSRF_COOKIE}=${randomBytes(32).toString('base64url')}`, ...token } });
    await refuses({ ...LOGOUT, headers: { Cookie: `${CSRF_COOKIE}=short`, ...token } });
    for (const name of ['POST /api/vendors', 'POST /Account', 'POST /api/admin/restart']) await refuses({ match: route(name), headers: { ...COOKIE, ...token } }, name);
});

test('the form field counts without the header; a header that is wrong is not made good by the field', async () => {
    const field = (token: string): string => `returnUrl=%2FOffline&${FIELD_NAME}=${token}`;
    const good = mask(raw);
    const logout = (body: string | FormData, headers: Record<string, string> = FORM): CallOptions => ({ ...LOGOUT, headers: { ...COOKIE, ...headers }, body });
    await passes(logout(field(good)));
    await passes(logout(field(good), { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8' }));
    await passes(logout(`a=${'y'.repeat(40_000)}&${field(good)}`));
    await passes(logout(field(good), { ...FORM, [HEADER]: '' }));
    await passes(logout(field('x'), { ...FORM, [HEADER]: good }));
    await refuses(logout(field(good), { ...FORM, [HEADER]: 'x' }));
    for (const body of ['', 'returnUrl=%2F', field(''), field(mask(randomBytes(32))), `${field(good)}&${FIELD_NAME}=${good}`]) await refuses(logout(body), body);
    // The name in any case and encoded; an empty value beside the token is passed over
    for (const name of [FIELD_NAME.toLowerCase(), FIELD_NAME.toUpperCase(), FIELD_NAME.replace(/./g, (c) => `%${c.charCodeAt(0).toString(16)}`)]) await passes(logout(`${name}=${good}`), name);
    const encoded = `${FIELD_NAME}=${good.replace(/./g, (c) => `%${c.charCodeAt(0).toString(16)}`)}`;
    await passes(logout(encoded));
    await refuses(logout(`${encoded}A`));
    await passes(logout(`${FIELD_NAME}=&${FIELD_NAME}&${field(good)}&${FIELD_NAME}=`));
    for (const body of [`${field(good)}A`, `${field(good)}${'%41'.repeat(200)}`, `x${FIELD_NAME}=${good}`]) await refuses(logout(body), body);
    const multipart = (...fields: [string, string][]): FormData => {
        const form = new FormData();
        for (const [name, value] of fields) form.append(name, value);
        return form;
    };
    for (const name of [FIELD_NAME, FIELD_NAME.toLowerCase(), FIELD_NAME.toUpperCase()]) await passes(logout(multipart([name, good]), {}), name);
    await passes(logout(multipart([FIELD_NAME, ''], ['a', 'ä'], [FIELD_NAME, good], [FIELD_NAME, '']), {}));
    for (const fields of [[], [['a', good]], [[FIELD_NAME, `${good}A`]], [[FIELD_NAME, good], [FIELD_NAME, 'x']]] as [string, string][][]) await refuses(logout(multipart(...fields), {}));
    // Only a form has fields
    for (const type of ['text/plain', 'application/json', 'application/x-www-form-urlencodedx']) await refuses(logout(field(good), { 'Content-Type': type }), type);
    await refuses(logout('--x\r\nno form', { 'Content-Type': 'multipart/form-data; boundary=y' }));
    await refuses(logout('no boundary', { 'Content-Type': 'multipart/form-data' }));
    // A client that hangs up in the middle
    const broken = new ReadableStream({ pull: (c) => c.error(new Error('aborted')) });
    await refuses({ ...LOGOUT, headers: { ...COOKIE, ...FORM }, body: broken });
});

test('a form no .NET server reads has no token: more than 1024 values, a name or a value that is too long', async () => {
    const field = `${FIELD_NAME}=${mask(raw)}`;
    const urlencoded = (rest: string): CallOptions => ({ ...LOGOUT, headers: { ...COOKIE, ...FORM }, body: `${field}${rest}` });
    const many = (n: number): string => '&a=1'.repeat(n);
    for (const rest of [many(1023), `${many(1023)}&`, '&'.repeat(1024), `&${'k'.repeat(2048)}=1`]) await passes(urlencoded(rest), rest.slice(0, 9));
    for (const rest of [many(1024), many(3000), '&'.repeat(1025), `${'&'.repeat(1024)}x`, `&${'k'.repeat(2049)}=1`, `&${'k'.repeat(2049)}`])
        await refuses(urlencoded(rest), rest.slice(0, 9));
    // Signed in, where a form may be large enough for it
    const part = (name: string, value: string, file = ''): string => `--front-test\r\nContent-Disposition: form-data; name="${name}"${file}\r\n\r\n${value}\r\n`;
    for (const type of ['multipart/form-data; boundary=front-test', 'Multipart/Form-Data; charset=utf-8; Boundary="front-test"; x=y']) {
        const multipart = (rest: string): CallOptions =>
            ({ ...VENDOR, headers: { 'Content-Type': type }, body: `${part(FIELD_NAME, pageToken(ADMIN))}${rest}--front-test--\r\n` });
        await passes(multipart(part('a', '1').repeat(1023)));
        await refuses(multipart(part('a', '1').repeat(1024)));
        await refuses(multipart(part('a', '1', '; filename="f"').repeat(1024)));
        await refuses(multipart(part(FIELD_NAME, pageToken(ADMIN))));
        // The headers of a part: 16, of 16 KB together
        const headers = (count: number, length = 1): string => part('a', '1').replace('\r\n\r\n', `${`\r\nx: ${'h'.repeat(length)}`.repeat(count)}\r\n\r\n`);
        await passes(multipart(headers(15)));
        await refuses(multipart(headers(16)));
        await passes(multipart(headers(1, 16_000)));
        await refuses(multipart(headers(1, 16_384)));
    }
    // The boundary is the one of the header's own parameter, not a text inside another one, so its parts are counted
    const hidden = (rest: string, boundary = 'front-test', type = `multipart/form-data; x="; boundary=nothere"; boundary=${boundary}`): CallOptions =>
        ({ ...VENDOR, headers: { 'Content-Type': type }, body: `${rest}${part(FIELD_NAME, pageToken(ADMIN))}--front-test--\r\n`.replaceAll('front-test', boundary) });
    await passes(hidden(part('a', '1').repeat(1023)));
    await refuses(hidden(part('a', '1').repeat(3000)));
    await passes(hidden('', 'b'.repeat(128)));
    await refuses(hidden('', 'b'.repeat(129)));
    await passes(hidden('', 'front-test', 'multipart/form-data; boundary=front-test; boundary=other'), 'the first of two');
    for (const type of ['multipart/form-data; boundary=front-test; x', 'multipart/form-data; boundary="front-test', 'multipart/form-data; x; boundary=front-test', 'multipart/form-dataX; boundary=front-test', 'multipart/form-data'])
        await refuses(hidden('', 'front-test', type), type);
    // A form that breaks off, or does not begin with its boundary
    const whole = hidden('').body as string;
    for (const body of [whole.slice(0, -4), whole.slice(0, 100), whole.slice(0, 12), `x${whole}`, `+${whole.slice(1)}`, whole.replace('\r\n', 'xy')]) await refuses({ ...hidden(''), body }, body);
    const value = (length: number): CallOptions => ({ ...VENDOR, headers: FORM, body: `${FIELD_NAME}=${pageToken(ADMIN)}&a=${'v'.repeat(length)}` });
    await passes(value(4_194_304));
    await refuses(value(4_194_305), 'a value over 4 MiB');
});

test('signed in, the token may stand after a file, as in the import of a list; the app gets the whole form', async () => {
    const list = 'Name,Phone\r\n'.repeat(170_000); // about 2 MB
    const form = new FormData();
    form.append('csvFile', new Blob([list], { type: 'text/csv' }), 'clients.csv');
    form.append(FIELD_NAME, pageToken(ADMIN));
    const asker = call({ ...VENDOR, body: form });
    assert.equal(await checkToken(asker, parts(null)), null);
    const got = await new Response(asker.body, { headers: { 'Content-Type': asker.request.headers.get('Content-Type')! } }).formData();
    assert.equal(await (got.get('csvFile') as File).text(), list);
    form.set(FIELD_NAME, pageToken(signedInAs('Admin', 'B'.repeat(43))));
    await refuses({ ...VENDOR, body: form });
    // A file is no field, whatever its name
    const file = new FormData();
    file.append(FIELD_NAME, new Blob([pageToken(ADMIN)]), 'token.txt');
    await refuses({ ...VENDOR, body: file });
    for (const [name, passed] of [['; filename="f"', false], ["; filename*=UTF-8''f", false], ['; x=f', true]] as const) {
        const body = `--b\r\nContent-Disposition: form-data; name="${FIELD_NAME}"${name}\r\n\r\n${pageToken(ADMIN)}\r\n--b--\r\n`;
        await (passed ? passes : refuses)({ ...VENDOR, headers: { 'Content-Type': 'multipart/form-data; boundary=b' }, body }, name);
    }
});

test('a form of 30 MB does not hold up the other requests, whatever is in it', async () => {
    const size = 29_000_000;
    const fill = (text: string, length = size): string => text.repeat(Math.floor(length / text.length));
    const b = '--front-test\r\n';
    const urlencoded = (body: string): CallOptions => ({ ...VENDOR, headers: FORM, body });
    const multipart = (body: string, boundary = 'front-test'): CallOptions =>
        ({ ...VENDOR, headers: { 'Content-Type': `multipart/form-data; boundary=${boundary}` }, body: `${body}\r\n--${boundary}--\r\n` });
    const head = (rest: string): string => `${b}Content-Disposition: form-data; name="a"${rest}\r\n\r\n1\r\n`;
    const forms: Record<string, CallOptions> = {
        'encoded values': urlencoded(Array.from({ length: 7 }, (_, i) => `a${i}=${fill('%41', 4_100_000)}`).join('&')),
        'plus signs': urlencoded(Array.from({ length: 7 }, (_, i) => `a${i}=${fill('+', 4_100_000)}`).join('&')),
        'encoded values under the name of the token': urlencoded(Array.from({ length: 7 }, () => `${FIELD_NAME}=${fill('%41', 4_100_000)}`).join('&')),
        'encoded names': urlencoded(fill(`${'%41'.repeat(680)}=${'%41'.repeat(8000)}&`, 25_000_000)),
        'pairs without end': urlencoded(fill('&')),
        'parts without end': multipart(fill(head(''))),
        'headers without end': multipart(`${b}${fill('a: b\r\n')}\r\n1`),
        'parts with many parameters': multipart(fill(head(fill('; a=b', 16_000)), 16_000_000)),
        'nearly the boundary': multipart(`--${'b'.repeat(128)}\r\nContent-Disposition: form-data; name="a"\r\n\r\n${fill('b')}`, 'b'.repeat(128)),
        'nearly the boundary, line by line': multipart(`--${'b'.repeat(128)}\r\nContent-Disposition: form-data; name="a"\r\n\r\n${fill(`\r\n--${'b'.repeat(127)}`)}`, 'b'.repeat(128)),
    };
    for (const [name, options] of Object.entries(forms)) {
        // The time this thread computes, not the one it waits on a busy machine: about 20 ms; decoding it all takes seconds
        const asker = call(options);
        const before = process.threadCpuUsage();
        const answer = await checkToken(asker, parts(null));
        const { user, system } = process.threadCpuUsage(before);
        assert.equal(answer?.status, 400, name);
        assert.ok((user + system) / 1000 < 250, `${name}: ${(user + system) / 1000} ms`);
    }
});

test('a form that is too large: 413, as the sign-in pages answer it, and no more of it is read', async () => {
    const TOO_LARGE = { status: 413, location: null, body: '' };
    const field = `${FIELD_NAME}=${mask(raw)}&a=`;
    const form = (length: number): string => field + 'y'.repeat(length - field.length);
    const login: CallOptions = { match: route('POST /Auth/Login'), headers: { ...COOKIE, ...FORM } };
    await passes({ ...login, body: form(65_536) });
    assert.deepEqual(await ask({ ...login, body: form(65_537) }), TOO_LARGE);
    // By the length the client names, before a byte is read, and by what comes
    let sent = 0;
    const endless = (chunk: number): ReadableStream => {
        sent = 0;
        return new ReadableStream({ pull: (c) => { sent++; c.enqueue(new Uint8Array(chunk)); } }, { highWaterMark: 0 });
    };
    assert.deepEqual(await ask({ ...login, headers: { ...login.headers, 'Content-Length': '65537' }, body: endless(1) }), TOO_LARGE);
    assert.equal(sent, 0);
    const refused = call({ ...login, body: endless(8_192) });
    assert.deepEqual(await seen(await checkToken(refused, parts(null))), TOO_LARGE);
    // The rest is the server's to drain, so nobody holds on to the body
    assert.deepEqual([sent, refused.request.body?.locked, refused.body], [9, false, null]);
    // Signed in, what every body may have
    assert.deepEqual(await ask({ ...VENDOR, headers: { ...FORM, 'Content-Length': '30000001' }, body: endless(1) }), TOO_LARGE);
    assert.deepEqual(await ask({ ...VENDOR, headers: { ...FORM, 'Content-Length': '30000000' }, body: endless(1_000_000) }), TOO_LARGE);
    assert.equal(sent, 31);
    // Not read at all: with the header, for another type, and where no token could fit
    for (const options of [{ ...login, headers: { ...login.headers, [HEADER]: mask(raw) } }, { ...login, headers: { ...COOKIE, 'Content-Type': 'text/plain' } },
        { ...login, headers: FORM }, { ...VENDOR, user: null, headers: { ...COOKIE, ...FORM } }]) {
        const asker = call({ ...options, body: endless(8_192) });
        const answer = await checkToken(asker, parts(null));
        assert.deepEqual([answer?.status ?? null, sent, asker.body], [options.headers && HEADER in options.headers ? null : 400, 0, null]);
    }
});

test('a form that comes too slowly is given up on: 408, and the connection ends', async () => {
    assert.deepEqual(BODY_LIMITS.clock, { grace: 5000, rate: 240, longest: 300_000 });
    /** Chunks of so many bytes, one every so many ms. */
    const pace = (bytes: number, everyMs: number, count: number): Request => new Request('http://shop.test/', {
        method: 'POST', duplex: 'half',
        body: ReadableStream.from((async function* () {
            for (let i = 0; i < count; i++) {
                await new Promise((resolve) => setTimeout(resolve, everyMs));
                yield new Uint8Array(bytes);
            }
        })()),
    });
    const outcome = async (request: Request, clock: BodyClock): Promise<unknown> => {
        const read = await readBody(request, 1_000_000, clock);
        return read instanceof Response ? [read.status, read.headers.get('Connection')] : read.byteLength;
    };
    const clock = { grace: 1000, rate: 1000, longest: 60_000 }; // a second, as a busy machine may stand still for a while
    const [slow, fast, short, long] = await Promise.all([
        outcome(pace(1, 20, 300), clock), outcome(pace(1000, 20, 100), clock), outcome(pace(1, 20, 2), clock), outcome(pace(1000, 20, 300), { ...clock, longest: 1500 }),
    ]);
    assert.deepEqual({ slow, fast, short, long }, { slow: [408, 'close'], fast: 100_000, short: 2, long: [408, 'close'] });

    // On a connection: the token is there, and then nothing more comes
    const server = createServer(getRequestListener(async (request) =>
        await checkToken({ ...call(LOGOUT), request }, parts(null)) ?? new Response('passed')) as (req: IncomingMessage, res: ServerResponse) => void);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    try {
        const socket = connect((server.address() as AddressInfo).port, '127.0.0.1');
        const started = performance.now();
        socket.write(`POST /Auth/Logout HTTP/1.1\r\nHost: shop.test\r\nCookie: ${COOKIE.Cookie}\r\nContent-Type: ${FORM['Content-Type']}\r\nContent-Length: 1000\r\n\r\n${FIELD_NAME}=${mask(raw)}`);
        let answer = '';
        for await (const chunk of socket) answer += String(chunk);
        assert.match(answer, /^HTTP\/1\.1 408 /);
        const took = performance.now() - started;
        assert.ok(took > 4_500 && took < 120_000, String(took)); // the 5 s of grace, not the longest time of 300 s
    } finally {
        server.closeAllConnections();
        await new Promise((resolve) => server.close(resolve));
    }
});

test('while the server itself stands still, the clock of a body does not run', async () => {
    // What is sent during the standstill, and what a little later: a clock that is over by then, and one that has time left
    for (const [grace, during, later] of [[200, 'cdef', ''], [1000, 'cd', 'ef']] as const) {
        let reading = (): void => undefined;
        const started = new Promise<void>((resolve) => { reading = resolve; });
        const server = createServer(getRequestListener(async (request) => {
            const read = readBody(request, 1000, { grace, rate: 1000, longest: 60_000 });
            reading();
            const body = await read;
            return body instanceof Response ? body : new Response(new TextDecoder().decode(body));
        }) as (req: IncomingMessage, res: ServerResponse) => void);
        await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
        try {
            const socket = connect((server.address() as AddressInfo).port, '127.0.0.1');
            socket.write('POST / HTTP/1.1\r\nHost: shop.test\r\nConnection: close\r\nContent-Length: 6\r\n\r\nab');
            await started;
            socket.write(during);
            for (const from = performance.now(); performance.now() - from < 1500;);
            if (later !== '') setTimeout(() => socket.write(later), 200);
            let answer = '';
            for await (const chunk of socket) answer += String(chunk);
            assert.match(answer, /^HTTP\/1\.1 200 [^]*abcdef/, String(grace));
        } finally {
            server.closeAllConnections();
            await new Promise((resolve) => server.close(resolve));
        }
    }
});

test('the app still gets every byte of a form that was read for its token', async () => {
    const asker = call({ ...LOGOUT, headers: { ...COOKIE, ...FORM }, body: `${FIELD_NAME}=${mask(raw)}&returnUrl=%2FInventory` });
    assert.equal(await checkToken(asker, parts(null)), null);
    assert.match(new TextDecoder().decode(asker.body!), /&returnUrl=%2FInventory$/);
    // The same with the request the server makes of a connection, its body in pieces
    const server = createServer(getRequestListener(async (request) => {
        const over = { ...call({ ...LOGOUT }), request };
        const answer = await checkToken(over, parts(null));
        if (answer !== null) return answer;
        return new Response(await new Request('http://app.internal/Auth/Logout', { method: 'POST', headers: request.headers, body: over.body }).text());
    }) as (req: IncomingMessage, res: ServerResponse) => void);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    try {
        const address = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
        const pieces = [`${FIELD_NAME}=${mask(raw)}`, '&a=1', `&b=${'z'.repeat(30_000)}`, '&c=ä'];
        const send = (parts: readonly string[]): Promise<Response> => fetch(address, {
            method: 'POST', headers: { ...COOKIE, ...FORM }, duplex: 'half',
            body: ReadableStream.from(parts.map((p) => new TextEncoder().encode(p))),
        });
        const passed = await send(pieces);
        assert.deepEqual([passed.status, await passed.text()], [200, pieces.join('')]);
        const refused = await send(pieces.slice(1));
        assert.deepEqual([refused.status, await refused.text()], [400, '']);
    } finally {
        server.closeAllConnections();
        await new Promise((resolve) => server.close(resolve));
    }
});

test('a sign-in that could not be checked: 503 and not 400, so a sign-out is tried again', async () => {
    const answer = (await checkToken(call({ ...LOGOUT, signInUnknown: true, headers: { ...COOKIE, [HEADER]: mask(raw) } }), parts(null)))!;
    assert.deepEqual([answer.status, answer.headers.get('Retry-After'), answer.headers.get('Set-Cookie')], [503, '5', null]);
    // What needs no token goes on
    await passes({ match: route('GET /Offline'), signInUnknown: true });
    await passes({ match: route('POST /api/v1/consumables/{id:int}/consume'), signInUnknown: true });
});

test('/Error takes every method with a token; before the first account it is left to the first run', async (t) => {
    const file = signinDb(t);
    const post: CallOptions = { match: route('GET /Error'), method: 'POST' };
    assert.deepEqual(await ask(post, file), REFUSED);
    assert.equal(await ask({ ...post, headers: { ...COOKIE, [HEADER]: mask(raw) } }, file), null);
    write(file, ['DELETE FROM Users']);
    assert.equal(await ask(post, file), null);
    // Only /Error: any other form is refused before the first account too
    for (const name of ['POST /Auth/Login', 'POST /Auth/Setup', 'POST /Auth/Logout']) assert.deepEqual(await ask({ match: route(name) }, file), REFUSED, name);
    assert.deepEqual(await ask(post, null), REFUSED);
});

test('with the sign-in the store gives: its own token passes, that of another sign-in does not', async (t) => {
    const file = signinDb(t);
    const [mine, other] = [signIn(file), signIn(file)];
    const ofSession = async (session: string): Promise<string> => {
        const asker = call({ match: route('GET /Account'), headers: cookieOf(session) });
        await checkVisitor(asker, parts(file));
        return mask(decodeRaw(asker.user!.csrf)!);
    };
    for (const [session, expected] of [[mine, null], [other, REFUSED]] as const) {
        const asker = call({ match: route('POST /api/vendors'), headers: { ...cookieOf(mine), [HEADER]: await ofSession(session) } });
        assert.equal(await checkVisitor(asker, parts(file)), null);
        assert.deepEqual(await seen(await checkToken(asker, parts(file))), expected);
    }
    // An ended sign-in is nobody: its token is worth nothing, not even for a sign-out
    const token = await ofSession(mine);
    const db = open(file);
    execute(db, 'UPDATE Sessions SET EndedAt = 1');
    db.close();
    const late = call({ ...LOGOUT, headers: { ...cookieOf(mine), [HEADER]: token } });
    assert.equal(await checkVisitor(late, parts(file)), null);
    assert.deepEqual(await seen(await checkToken(late, parts(file))), REFUSED);
});
