// The session routes and POST /Auth/Logout of the in-process app (src/signin/internal-routes.ts, logout.ts) on a
// database file of this release: the key, the checked bodies, every answer, 503 without a database or with the database
// locked, and the sign-out with the redirects the Razor page recorded in the contract test.
import assert from 'node:assert/strict';
import test from 'node:test';
import { createApp, KEY_HEADER } from '../src/app.ts';
import { urlEncode } from '../src/lib/url-encode.ts';
import { isLocalUrl } from '../src/signin/local-url.ts';
import { bridgeToken, newToken, sessionId } from '../src/signin/rules.ts';
import { createSessionStore, START_LIMIT_MS, type SessionStore } from '../src/signin/store.ts';
import { timed } from './helpers.ts';
import { ALEX, clock, DAY, HOUR, holdLock, NOW, open, sessions, signinDb } from './signin-helpers.ts';
import { contractRecords, repositoryTexts } from './texts-helpers.ts';

const KEY = 'session-routes-key-'.padEnd(43, 'k');
const DELETED = '=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/';

function setUp(t: { after(fn: () => void): void }, withDb = true, wrap = (store: SessionStore): SessionStore => store) {
    const file = signinDb(t);
    const store: SessionStore | null = withDb ? wrap(createSessionStore(file, { now: clock().now })) : null;
    const lines: string[] = [];
    const app = createApp(KEY, repositoryTexts(), (level, msg, fields) => lines.push(JSON.stringify({ level, msg, ...fields })), { sessions: store });
    const post = (route: string, body: unknown, headers: Record<string, string> = {}) => app.request(`/internal/session/${route}`, {
        method: 'POST', headers: { [KEY_HEADER]: KEY, 'Content-Type': 'application/json', ...headers },
        body: typeof body === 'string' ? body : JSON.stringify(body),
    });
    const logout = (cookie?: string, form?: string, path = '/Auth/Logout', type = 'application/x-www-form-urlencoded') => app.request(path, {
        method: 'POST', headers: { [KEY_HEADER]: KEY, 'Content-Type': type, ...(cookie === undefined ? {} : { Cookie: cookie }) }, body: form ?? '',
    });
    return { file, store, app, post, logout, lines };
}

const startBody = (over: Record<string, unknown> = {}) =>
    ({ userId: 1, username: 'alex', persistent: false, secure: false, replaces: [], oldCookies: [], ...over });
const bridgeBody = (over: Record<string, unknown> = {}) => ({
    token: 'b'.repeat(43), userId: 1, username: 'alex', stamp: 'S1', persistent: false, secure: false, issued: NOW - HOUR, expires: NOW + 7 * HOUR, ...over,
});
const tokenOf = (setCookie: string): string => setCookie.match(/^inv_session=([A-Za-z0-9_-]{43});/)![1]!;

test('the session routes and the sign-out need the internal key', async (t) => {
    const { app } = setUp(t);
    for (const path of ['/internal/session/check', '/internal/session/start', '/internal/session/end', '/Auth/Logout']) {
        for (const headers of [{}, { [KEY_HEADER]: 'x'.repeat(43) }]) {
            const res = await app.request(path, { method: 'POST', headers, body: JSON.stringify({ token: 'a'.repeat(43) }) });
            assert.equal(res.status, 401, path);
            assert.deepEqual(res.headers.getSetCookie(), []);
        }
    }
    assert.equal((await app.request('/internal/session/check', { headers: { [KEY_HEADER]: KEY } })).status, 404, 'GET');
});

test('a body that is not exactly the fields of the route is 400 and writes nothing', async (t) => {
    const { file, post } = setUp(t);
    const token = 'a'.repeat(43);
    const bad: [string, unknown][] = [
        ['check', 'not json'], ['check', '[]'], ['check', 'null'], ['check', {}], ['check', { token, more: 1 }],
        ['check', { token: token.slice(1) }], ['check', { token: `${token}a` }], ['check', { token: `${token.slice(1)}+` }],
        ['check', { token: `${token.slice(1)}=` }], ['check', { token: 7 }], ['check', { Token: token }], ['check', `{"token":"${token}","token":1}`],
        ['check', JSON.stringify({ token, pad: 'x'.repeat(20_000) })], ['check', `{"__proto__":{},"token":"${token}"}`],
        ['start', startBody({ userId: '1' })], ['start', startBody({ userId: 1.5 })], ['start', startBody({ userId: 0 })],
        ['start', startBody({ userId: -1 })], ['start', startBody({ username: null })], ['start', startBody({ persistent: 'true' })],
        ['start', startBody({ secure: 1 })], ['start', startBody({ replaces: [token.slice(2)] })], ['start', startBody({ replaces: token })],
        ['start', startBody({ replaces: Array(33).fill(token) })], ['start', startBody({ oldCookies: ['inv_session'] })],
        ['start', startBody({ oldCookies: ['.AspNetCore.CookiesC'] })], ['start', startBody({ oldCookies: ['.aspnetcore.cookies'] })],
        ['start', startBody({ oldCookies: ['.AspNetCore.Cookies; path=/'] })], ['start', startBody({ oldCookies: [1] })],
        ['start', { userId: 1, username: 'alex', persistent: false, secure: false, replaces: [] }],
        ['keep', { token }], ['keep', { token, stamp: null }], ['keep', { token, stamp: 'x'.repeat(1_025) }],
        ['bridge', bridgeBody({ stamp: 1 })], ['bridge', bridgeBody({ issued: null })], ['bridge', bridgeBody({ expires: '1' })],
        ['bridge', bridgeBody({ issued: -1 })], ['bridge', bridgeBody({ token: token.slice(1) })], ['bridge', { ...bridgeBody(), secure: undefined }],
        ['end', { tokens: [token, 'short'] }], ['end', { tokens: null }], ['end', { token }], ['nothing', { token }],
    ];
    for (const [route, body] of bad) {
        const res = await post(route, body);
        assert.equal(res.status, route === 'nothing' ? 404 : 400, `${route} ${typeof body === 'string' ? body.slice(0, 60) : JSON.stringify(body).slice(0, 80)}`);
        assert.equal(await res.text(), '');
    }
    assert.deepEqual(sessions(file), []);
});

test('start answers the new cookie and the deletions of the old ones, or 409', async (t) => {
    const { file, post } = setUp(t);
    const res = await post('start', startBody({ oldCookies: ['.AspNetCore.Cookies', '.AspNetCore.CookiesC1', '.AspNetCore.CookiesC1'] }));
    assert.equal(res.status, 200);
    assert.match(res.headers.get('Content-Type')!, /^application\/json/);
    const { setCookie } = await res.json() as { setCookie: string[] };
    assert.equal(setCookie.length, 3);
    assert.equal(setCookie[0], `inv_session=${tokenOf(setCookie[0]!)}; path=/; samesite=lax; httponly`);
    assert.deepEqual(setCookie.slice(1), [`.AspNetCore.Cookies${DELETED}`, `.AspNetCore.CookiesC1${DELETED}`]);
    assert.equal(sessions(file)[0]!.Id, sessionId(tokenOf(setCookie[0]!)));

    // "Stay signed in" under HTTPS: 400 days, Secure
    const stay = await (await post('start', startBody({ persistent: true, secure: true, replaces: [tokenOf(setCookie[0]!)] }))).json() as { setCookie: string[] };
    assert.deepEqual(stay.setCookie, [`inv_session=${tokenOf(stay.setCookie[0]!)}; expires=Wed, 19 Jan 2028 12:00:00 GMT; path=/; secure; samesite=lax; httponly`]);
    assert.equal(new Date('Wed, 19 Jan 2028 12:00:00 GMT').getTime(), NOW + 400 * DAY);
    assert.deepEqual(sessions(file, 'EndedAt IS NOT NULL').map((r) => [r.Id, r.EndedAt]), [[sessionId(tokenOf(setCookie[0]!)), NOW]], 'the replaced sign-in ended');

    const refused = await post('start', startBody({ username: 'ALEX' }));
    assert.equal(refused.status, 409);
    assert.equal(await refused.text(), '');
});

// Since #65 step 8h the sign-in page is Node's own and queues its login push itself: start takes no login flag (an
// extra field, 400) and queues no push.
test('start takes no login flag and queues no push; an extra field is 400', async (t) => {
    const { file, post } = setUp(t);
    assert.equal((await post('start', startBody())).status, 200);
    for (const over of [{ login: false }, { login: true }, { Login: true }, { other: true }])
        assert.equal((await post('start', startBody(over))).status, 400, JSON.stringify(over));
    assert.equal((await post('start', { ...startBody(), persistent: undefined })).status, 400, 'a required field stays required');
    assert.equal(sessions(file).length, 1);
    assert.equal(open(file).prepare('SELECT count(*) AS n FROM Notifications').get()!['n'], 0);
});

test('check answers the sign-in or 204, keep 200 or 204, end 200', async (t) => {
    const { post, lines } = setUp(t);
    const token = tokenOf(((await (await post('start', startBody())).json()) as { setCookie: string[] }).setCookie[0]!);
    const res = await post('check', { token });
    assert.equal(res.status, 200);
    const body = await res.json() as Record<string, unknown>;
    assert.deepEqual(Object.keys(body), ['sid', 'userId', 'username', 'name', 'role', 'createdAt', 'persistent', 'csrf']);
    assert.deepEqual({ ...body, csrf: '' }, {
        sid: sessionId(token), userId: 1, username: 'alex', name: 'Alex Admin', role: 'Admin', createdAt: ALEX.createdAt, persistent: false, csrf: '',
    });
    const unknown = await post('check', { token: newToken() });
    assert.equal(unknown.status, 204);
    assert.equal(await unknown.text(), '');

    assert.equal((await post('keep', { token, stamp: 'S1' })).status, 200);
    assert.equal((await post('keep', { token, stamp: 'S0' })).status, 204);
    const end = await post('end', { tokens: [token] });
    assert.deepEqual([end.status, await end.text()], [200, '']);
    assert.equal((await post('end', { tokens: [token] })).status, 200);
    assert.equal((await post('end', { tokens: [] })).status, 200);
    assert.equal((await post('check', { token })).status, 204);
    assert.ok(lines.every((line) => !line.includes(token) && !line.includes(sessionId(token))), 'no token or id in the log');
});

test('bridge answers the sign-in with the same token in its cookie, or 204', async (t) => {
    const { file, post } = setUp(t);
    const res = await post('bridge', bridgeBody({ secure: true }));
    assert.equal(res.status, 200);
    const body = await res.json() as Record<string, unknown>;
    assert.deepEqual(Object.keys(body), ['sid', 'userId', 'username', 'name', 'role', 'createdAt', 'persistent', 'csrf', 'setCookie']);
    assert.equal(body['sid'], sessionId('b'.repeat(43)));
    assert.deepEqual(body['setCookie'], [`inv_session=${'b'.repeat(43)}; path=/; secure; samesite=lax; httponly`]);
    const again = await post('bridge', bridgeBody());
    assert.deepEqual((await again.json() as Record<string, unknown>)['setCookie'], [`inv_session=${'b'.repeat(43)}; path=/; samesite=lax; httponly`]);
    assert.equal(sessions(file).length, 1);

    const stay = await post('bridge', bridgeBody({ token: 'c'.repeat(43), persistent: true, expires: NOW + 29 * DAY }));
    assert.deepEqual((await stay.json() as Record<string, unknown>)['setCookie'],
        [`inv_session=${'c'.repeat(43)}; expires=Wed, 19 Jan 2028 12:00:00 GMT; path=/; samesite=lax; httponly`]);
    const refused = await post('bridge', bridgeBody({ token: 'd'.repeat(43), stamp: 'S0' }));
    assert.deepEqual([refused.status, await refused.text()], [204, '']);
});

test('without a database every session route and the sign-out answer 503 and touch no cookie', async (t) => {
    const { post, logout } = setUp(t, false);
    const bodies: Record<string, unknown> = {
        check: { token: 'a'.repeat(43) }, start: startBody(), keep: { token: 'a'.repeat(43), stamp: 'S1' }, bridge: bridgeBody(), end: { tokens: [] },
    };
    for (const [route, body] of Object.entries(bodies)) {
        const res = await post(route, body);
        assert.deepEqual([res.status, await res.text()], [503, ''], route);
    }
    const res = await logout(`inv_session=${'a'.repeat(43)}`, 'returnUrl=%2FTerminal');
    assert.equal(res.status, 503);
    assert.deepEqual(res.headers.getSetCookie(), []);
    assert.equal(res.headers.get('Location'), null);
});

test('the sign-out ends inv_session and the sign-in of a chunked old cookie, and deletes every sign-in cookie', async (t) => {
    const { file, store, logout, post } = setUp(t);
    const token = store!.start({ userId: 1, username: 'alex', persistent: false, replaces: [] })!;
    const old = bridgeToken('CfDJ8first-half' + 'second-half');
    assert.equal((await post('bridge', bridgeBody({ token: old }))).status, 200);
    const other = store!.start({ userId: 1, username: 'alex', persistent: false, replaces: [] })!;

    const res = await logout(`inv_session=${token}; .AspNetCore.Cookies=chunks-2; .AspNetCore.CookiesC1=CfDJ8first-half; .AspNetCore.CookiesC2=second-half`);
    assert.equal(res.status, 302);
    assert.equal(res.headers.get('Location'), '/Auth/Login');
    assert.deepEqual(res.headers.getSetCookie(),
        ['inv_session', '.AspNetCore.Cookies', '.AspNetCore.CookiesC1', '.AspNetCore.CookiesC2'].map((name) => name + DELETED));
    assert.equal(res.headers.get('Cache-Control'), 'no-cache,no-store');
    assert.equal(res.headers.get('Pragma'), 'no-cache');
    assert.equal(res.headers.get('Expires'), 'Thu, 01 Jan 1970 00:00:00 GMT');
    assert.equal(await res.text(), '');
    assert.equal(store!.check(token), null);
    assert.equal(store!.check(old), null);
    assert.notEqual(store!.check(other), null, 'another browser stays signed in');
    assert.equal(sessions(file).filter((r) => r.EndedAt !== null).length, 2);
});

test('the sign-out reads the cookies as ASP.NET does', async (t) => {
    const { store, logout } = setUp(t);
    const bridged = (value: string): string => {
        const token = bridgeToken(value);
        assert.notEqual(store!.bridge({ token, userId: 1, username: 'alex', stamp: 'S1', persistent: false, issued: NOW, expires: NOW + HOUR }), null);
        return token;
    };
    // A missing chunk: ASP.NET reads the value "chunks-3" itself, and so does Node
    const partial = bridged('chunks-3');
    let res = await logout('.AspNetCore.Cookies=chunks-3; .AspNetCore.CookiesC1=a; .AspNetCore.CookiesC3=c');
    assert.equal(store!.check(partial), null);
    assert.deepEqual(res.headers.getSetCookie(),
        ['inv_session', '.AspNetCore.Cookies', '.AspNetCore.CookiesC1', '.AspNetCore.CookiesC3'].map((name) => name + DELETED));

    // Names ignore case, the last value counts, %XX is decoded, quotes stay, malformed pairs are skipped
    const decoded = bridged('a b"');
    res = await logout('.AspNetCore.Cookies=first;  .aspnetcore.cookies=a%20b%22 ; bad pair; =x; inv_session=short');
    assert.equal(store!.check(decoded), null);
    assert.deepEqual(res.headers.getSetCookie(), ['inv_session', '.AspNetCore.Cookies'].map((name) => name + DELETED));
    const quoted = bridged('"q"');
    await logout('x=1;.AspNetCore.Cookies="q";y=2');
    assert.equal(store!.check(quoted), null);
    const kept = bridged('v');
    await logout('.AspNetCore.Cookies=v w; .AspNetCore.Cookies=');
    assert.notEqual(store!.check(kept), null, 'a value with a space is no value; an empty one is left out');

    // "chunks-2" followed by NUL characters is a count, as int.TryParse(NumberStyles.None) reads it; a leading one is not
    const nul = bridged('ab');
    res = await logout('.AspNetCore.Cookies=chunks-2%00; .AspNetCore.CookiesC1=a; .AspNetCore.CookiesC2=b');
    assert.equal(store!.check(nul), null);
    const nuls = bridged('cd');
    await logout('.AspNetCore.Cookies=chunks-2%00%00; .AspNetCore.CookiesC1=c; .AspNetCore.CookiesC2=d');
    assert.equal(store!.check(nuls), null);
    const leading = bridged('chunks-\u00002');
    await logout('.AspNetCore.Cookies=chunks-%002; .AspNetCore.CookiesC1=e; .AspNetCore.CookiesC2=f');
    assert.equal(store!.check(leading), null, 'a NUL before the digits: the value itself');

    // A malformed inv_session costs nothing and is still deleted
    res = await logout(`inv_session=${'a'.repeat(42)}`);
    assert.deepEqual(res.headers.getSetCookie(), ['inv_session', '.AspNetCore.Cookies'].map((name) => name + DELETED));
    res = await logout();
    assert.deepEqual([res.status, res.headers.getSetCookie().length], [302, 2]);
});

test('while another program holds the write lock, a write answers 503 without a body, and the sign-out touches no cookie', async (t) => {
    const { file, store, post, logout, lines } = setUp(t);
    const token = store!.start({ userId: 1, username: 'alex', persistent: false, replaces: [] })!;
    let said: string[] = [];
    const other = open(file);
    other.prepare('BEGIN IMMEDIATE').run();
    try {
        // Each waits 2 s for the lock
        const started = await timed(3_000, async () => {
            const res = await post('start', startBody({ replaces: [token] }));
            assert.deepEqual([res.status, res.headers.get('Content-Length'), await res.text()], [503, '0', '']);
        });
        const ended = await timed(3_000, async () => {
            const out = await logout(`inv_session=${token}`, 'returnUrl=%2FTerminal');
            assert.deepEqual([out.status, await out.text(), out.headers.getSetCookie(), out.headers.get('Location')], [503, '', [], null]);
        });
        for (const took of [started, ended]) assert.ok(took.at(-1)! < 3_000, `start or the sign-out took ${took.join(', ')} ms`);
        said = [...started.map(() => '/internal/session/start'), ...ended.map(() => '/Auth/Logout')];
    } finally {
        other.prepare('ROLLBACK').run();
        other.close();
    }
    assert.deepEqual(sessions(file).map((r) => [r.Id, r.EndedAt]), [[sessionId(token), null]]);
    assert.deepEqual(lines.map((line) => JSON.parse(line) as Record<string, unknown>).map(({ level, event, path }) => [level, event, path]),
        said.map((path) => ['warn', 'sessions-busy', path]));
    assert.ok(lines.every((line) => !line.includes(token) && !line.includes(sessionId(token))), 'no token or id in the log');
});

test('a start not done within its limit of the request answers 503 without a body and writes neither the sign-in nor its notice', async (t) => {
    // The limit (2.5 s) shortened to 200 ms; the lock is held 1 s, within the 2 s the start waits for it
    const { file, post, lines } = setUp(t, true, (store) => ({ ...store, start: (input, deadline) => store.start(input, deadline! - START_LIMIT_MS + 200) }));
    const { gone } = await holdLock(file, 1_000);
    const res = await post('start', startBody());
    assert.deepEqual([res.status, res.headers.get('Content-Length'), await res.text(), res.headers.getSetCookie()], [503, '0', '', []]);
    await gone;
    assert.deepEqual([sessions(file).length, open(file).prepare('SELECT count(*) AS n FROM Notifications').get()!['n']], [0, 0]);
    assert.deepEqual(lines.map((line) => JSON.parse(line) as Record<string, unknown>).map(({ level, event, path }) => [level, event, path]),
        [['warn', 'sessions-late', '/internal/session/start']]);
    assert.equal((await post('start', startBody())).status, 200, 'without the lock it is in time');
});

// The forms of tests/contract/cases/unsafe-pages-auth.mjs and writes/page-auth.mjs, against what the Razor page answered
test('the sign-out redirects exactly as the recorded Razor page', async (t) => {
    const { logout } = setUp(t);
    const recorded = contractRecords('unsafe-pages-auth') as Record<string, { status: number; location?: string }>;
    const writes = contractRecords('writes-page-auth') as unknown as Record<string, { answer: { status: number; location: string } }>;
    const cases: [string, string, string | undefined][] = [
        ['', recorded['logout|anonymous|en']!.location!, undefined],
        ['returnUrl=%2FTerminal', recorded['logout-return|anonymous|de']!.location!, undefined],
        ['returnUrl=%2F%2Fexample.test%2F', recorded['logout-foreign-return|tray|en']!.location!, undefined],
        ['returnUrl=%2FTerminal', writes['logout|p-logout|en']!.answer.location, undefined],
    ];
    assert.deepEqual(cases.map((c) => c[1]), ['/Auth/Login', '/Auth/Login?returnUrl=%2FTerminal', '/Auth/Login', '/Auth/Login?returnUrl=%2FTerminal']);
    for (const [form, location] of cases) {
        const res = await logout(undefined, form);
        assert.deepEqual([res.status, res.headers.get('Location')], [302, location], form);
    }
});

test('the return address: form before query, the first value, Url.IsLocalUrl, encoded as RedirectToPage does', async (t) => {
    const { logout } = setUp(t);
    const where = async (form: string, path = '/Auth/Logout', type?: string): Promise<string | null> =>
        (await logout(undefined, form, path, type)).headers.get('Location');
    const login = '/Auth/Login';
    const cases: [string, string, string | null, string?][] = [
        ['returnUrl=/Items?id=4&tab=b', '/Auth/Logout', `${login}?returnUrl=%2FItems%3Fid%3D4`],
        ['returnUrl=%2FItems%3Fid%3D4%26tab%3Db', '/Auth/Logout', `${login}?returnUrl=%2FItems%3Fid%3D4%26tab%3Db`],
        ['RETURNURL=/a+b%20c', '/Auth/Logout', `${login}?returnUrl=%2Fa%20b%20c`],
        ['returnUrl=~/Reports', '/Auth/Logout', `${login}?returnUrl=~%2FReports`],
        ['returnUrl=/%C3%A4%E2%82%AC%F0%9F%98%80!$()*,;@-._', '/Auth/Logout', `${login}?returnUrl=%2F%C3%A4%E2%82%AC%F0%9F%98%80!$()*,;@-._`],
        ['returnUrl=/x%ZZ', '/Auth/Logout', `${login}?returnUrl=%2Fx%25ZZ`],
        ['returnUrl=/a&returnUrl=/b', '/Auth/Logout', `${login}?returnUrl=%2Fa`],
        ['returnUrl=&returnUrl=/b', '/Auth/Logout?returnUrl=/q', login],
        ['other=1', '/Auth/Logout?returnUrl=/q', `${login}?returnUrl=%2Fq`],
        ['', '/Auth/Logout?ReturnUrl=/q&returnUrl=/r', `${login}?returnUrl=%2Fq`],
        // Pairs split at '&' first, then at the first '=' (FormPipeReader): a segment without '=' is a name with the value ''
        ['x&returnUrl=/a', '/Auth/Logout', `${login}?returnUrl=%2Fa`],
        ['returnUrl&x=1', '/Auth/Logout?returnUrl=/q', login],
        ['&&returnUrl=/a', '/Auth/Logout', `${login}?returnUrl=%2Fa`],
        ['returnUrl=/a=b&', '/Auth/Logout', `${login}?returnUrl=%2Fa%3Db`],
        ['returnUrl=/a', '/Auth/Logout?returnUrl=/q', `${login}?returnUrl=%2Fq`, 'text/plain'],
        ['returnUrl=/a', '/Auth/Logout', `${login}?returnUrl=%2Fa`, 'Application/X-WWW-Form-UrlEncoded; charset=utf-8'],
        // A multipart form is read too (its text fields); a form over 64 KB is not read
        ['--b\r\nContent-Disposition: form-data; name="ReturnUrl"\r\n\r\n/m\r\n--b--\r\n', '/Auth/Logout?returnUrl=/q', `${login}?returnUrl=%2Fm`,
            'multipart/form-data; boundary=b'],
        [`returnUrl=/a&x=${'a'.repeat(64 * 1024)}`, '/Auth/Logout?returnUrl=/q', `${login}?returnUrl=%2Fq`],
        ['returnUrl=//evil.test', '/Auth/Logout', login],
        ['returnUrl=/%5Cevil.test', '/Auth/Logout', login],
        ['returnUrl=https://evil.test/', '/Auth/Logout', login],
        ['returnUrl=/a%0Ab', '/Auth/Logout', login],
        ['returnUrl=%20/a', '/Auth/Logout', login],
        ['returnUrl=+', '/Auth/Logout', login],
    ];
    for (const [form, path, location, type] of cases) assert.equal(await where(form, path, type), location, `${form} ${path} ${type ?? ''}`);
});

// The cases of ASP.NET Core's own tests (src/Mvc/Mvc.Core/test/Routing/UrlHelperTestBase.cs, IsLocalUrl_*)
test('isLocalUrl answers as Url.IsLocalUrl on ASP.NET\'s own cases', () => {
    const local = ['/foo.html', '/www.example.com', '/', '~/', '~/foo.html'];
    const notLocal = [
        null, '', ' ', 'foo.html', '../foo.html', 'fold/foo.html', 'http:/foo.html', 'hTtP:foo.html', 'http:/www.example.com',
        'HtTpS:/www.example.com', 'http://www.mysite.com/appDir/foo.html', 'http://WWW.MYSITE.COM', 'http://localhost/foobar.html',
        'http://127.0.0.1/foobar.html', 'https://www.mysite.com/', 'http://www.example.com', 'https://www.example.com',
        'hTtP://www.example.com', 'HtTpS://www.example.com', 'http://///www.example.com/foo.html', 'https://///www.example.com/foo.html',
        'HtTpS://///www.example.com/foo.html', 'http:///www.example.com/foo.html', 'http:////www.example.com/foo.html',
        '//www.example.com', '//www.example.com?', '//www.example.com:80', '//www.example.com/foobar.html', '///www.example.com',
        '//////www.example.com', 'http:\\\\www.example.com', 'http:\\\\www.example.com\\', '/\\', '/\\foo', '~//www.example.com',
        '~//www.example.com?', '~//www.example.com:80', '~//www.example.com/foobar.html', '~///www.example.com', '~//////www.example.com',
        '~/\\', '~/\\foo', '\n', '\\n', '/\n', '~\n', '~/\n', '/\r\nsomepath', '~/\r\nsomepath', '/some\npath', '~/some\npath',
        '\\path\b', '~\\path\b',
    ];
    for (const url of local) assert.equal(isLocalUrl(url), true, url);
    for (const url of notLocal) assert.equal(isLocalUrl(url), false, JSON.stringify(url));
    // char.IsControl also covers DEL and the C1 controls; other characters are fine
    for (const url of ['/a\u007f', '/a\u0085', '~/a\u009f']) assert.equal(isLocalUrl(url), false, JSON.stringify(url));
    for (const url of ['/a\u00a0', '/ä€😀', '/a b', '/a?b=c#d']) assert.equal(isLocalUrl(url), true, url);
});

// Checked against UrlEncoder.Default.Encode of .NET 11
test('urlEncode writes a value as UrlEncoder.Default does', () => {
    const vectors: [string, string][] = [
        ['/Terminal', '%2FTerminal'], ['/a b?c=d&e#f', '%2Fa%20b%3Fc%3Dd%26e%23f'], ['ä€😀', '%C3%A4%E2%82%AC%F0%9F%98%80'],
        ['\uD800x', '%EF%BF%BDx'], ['\u00A0\u00FF', '%C2%A0%C3%BF'], ['~/x', '~%2Fx'], ['\uFFF0\uFDD0', '%EF%BF%B0%EF%B7%90'],
        ['"\'+<>`%:[]^{|}\\\u0000\u007f', '%22%27%2B%3C%3E%60%25%3A%5B%5D%5E%7B%7C%7D%5C%00%7F'],
    ];
    for (const [value, encoded] of vectors) assert.equal(urlEncode(value), encoded, value);
    const allowed = '!$()*,-.0123456789;@ABCDEFGHIJKLMNOPQRSTUVWXYZ_abcdefghijklmnopqrstuvwxyz~';
    assert.equal(urlEncode(allowed), allowed);
});
