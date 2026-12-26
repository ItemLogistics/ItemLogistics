// POST /Auth/Logout (src/signin/logout.ts) on a database file of this release: the key, 503 without a database or with the
// database locked, which sign-ins end, and the redirects the page recorded in the contract test.
import assert from 'node:assert/strict';
import test from 'node:test';
import { createApp, KEY_HEADER } from '../src/app.ts';
import { urlEncode } from '../src/lib/url-encode.ts';
import { isLocalUrl } from '../src/signin/local-url.ts';
import { sessionId } from '../src/signin/rules.ts';
import { createSessionStore, type SessionStore } from '../src/signin/store.ts';
import { timed } from './helpers.ts';
import { clock, open, sessions, signinDb } from './signin-helpers.ts';
import { contractRecords, repositoryTexts } from './texts-helpers.ts';

const KEY = 'session-routes-key-'.padEnd(43, 'k');
const DELETED = '=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/';

function setUp(t: { after(fn: () => void): void }, withDb = true) {
    const file = signinDb(t);
    const store: SessionStore | null = withDb ? createSessionStore(file, { now: clock().now }) : null;
    const lines: string[] = [];
    const app = createApp(KEY, repositoryTexts(), (level, msg, fields) => lines.push(JSON.stringify({ level, msg, ...fields })), { sessions: store });
    const logout = (cookie?: string, form?: string, path = '/Auth/Logout', type = 'application/x-www-form-urlencoded') => app.request(path, {
        method: 'POST', headers: { [KEY_HEADER]: KEY, 'Content-Type': type, ...(cookie === undefined ? {} : { Cookie: cookie }) }, body: form ?? '',
    });
    return { file, store, app, logout, lines };
}

test('the sign-out needs the internal key', async (t) => {
    const { app } = setUp(t);
    for (const headers of [{}, { [KEY_HEADER]: 'x'.repeat(43) }]) {
        const res = await app.request('/Auth/Logout', { method: 'POST', headers, body: '' });
        assert.equal(res.status, 401);
        assert.deepEqual(res.headers.getSetCookie(), []);
    }
});

test('without a database the sign-out answers 503 and touches no cookie', async (t) => {
    const { logout } = setUp(t, false);
    const res = await logout(`inv_session=${'a'.repeat(43)}`, 'returnUrl=%2FTerminal');
    assert.equal(res.status, 503);
    assert.deepEqual(res.headers.getSetCookie(), []);
    assert.equal(res.headers.get('Location'), null);
});

test('the sign-out ends the sign-in of inv_session and deletes that cookie; a .NET cookie is ignored', async (t) => {
    const { file, store, logout } = setUp(t);
    const token = store!.start({ userId: 1, username: 'alex', persistent: false, replaces: [] })!;
    const other = store!.start({ userId: 1, username: 'alex', persistent: false, replaces: [] })!;

    const res = await logout(`inv_session=${token}; .AspNetCore.Cookies=chunks-2; .AspNetCore.CookiesC1=CfDJ8first-half; .AspNetCore.CookiesC2=second-half`);
    assert.equal(res.status, 302);
    assert.equal(res.headers.get('Location'), '/Auth/Login');
    assert.deepEqual(res.headers.getSetCookie(), [`inv_session${DELETED}`]);
    assert.equal(res.headers.get('Cache-Control'), 'no-cache,no-store');
    assert.equal(res.headers.get('Pragma'), 'no-cache');
    assert.equal(res.headers.get('Expires'), 'Thu, 01 Jan 1970 00:00:00 GMT');
    assert.equal(await res.text(), '');
    assert.equal(store!.check(token), null);
    assert.notEqual(store!.check(other), null, 'another browser stays signed in');
    assert.deepEqual(sessions(file).filter((r) => r.EndedAt !== null).map((r) => r.Id), [sessionId(token)]);

    // Alone it is no sign-in: nothing ends
    assert.deepEqual((await logout('.AspNetCore.Cookies=CfDJ8rubbish')).headers.getSetCookie(), [`inv_session${DELETED}`]);
    assert.equal(sessions(file).filter((r) => r.EndedAt !== null).length, 1);
});

test('the sign-out reads the cookies as ASP.NET does', async (t) => {
    const { store, logout } = setUp(t);
    // Each header holds a live sign-in's token as T; whether the sign-out finds it
    const cases: [string, boolean, string][] = [
        ['inv_session=first;  INV_Session=T ; bad pair; =x', true, 'names ignore case, the last value counts, malformed pairs are skipped'],
        ['x=1;inv_session=T;y=2', true, 'spaces are optional'],
        ['inv_session=T; inv_session=', true, 'an empty value is left out'],
        ['inv_session=T; inv_session=v w', true, 'a value with a space is no value'],
        ['inv_session=T; inv_session="open', true, 'nor is one without its closing quote'],
        ['inv_session=%T', true, '%XX is decoded'],
        ['inv_session="T"', false, 'quotes stay, so it is no token'],
        ['inv_session=T; inv_session=short', false, 'the last value counts, also one that is no token'],
    ];
    for (const [header, found, why] of cases) {
        const token = store!.start({ userId: 1, username: 'alex', persistent: false, replaces: [] })!;
        // '%T' is the token with its first character written as %XX
        const encoded = `%${token.charCodeAt(0).toString(16)}${token.slice(1)}`;
        const res = await logout(header.replace(/%?T/, (mark) => (mark === 'T' ? token : encoded)));
        assert.deepEqual([store!.check(token) === null, res.headers.getSetCookie()], [found, [`inv_session${DELETED}`]], why);
    }

    // A malformed inv_session costs nothing and is still deleted
    for (const cookie of [`inv_session=${'a'.repeat(42)}`, undefined]) {
        const res = await logout(cookie);
        assert.deepEqual([res.status, res.headers.getSetCookie()], [302, [`inv_session${DELETED}`]]);
    }
});

test('while another program holds the write lock, the sign-out answers 503 without a body and touches no cookie', async (t) => {
    const { file, store, logout, lines } = setUp(t);
    const token = store!.start({ userId: 1, username: 'alex', persistent: false, replaces: [] })!;
    let said: string[] = [];
    const other = open(file);
    other.prepare('BEGIN IMMEDIATE').run();
    try {
        // It waits 2 s for the lock
        const took = await timed(3_000, async () => {
            const out = await logout(`inv_session=${token}`, 'returnUrl=%2FTerminal');
            assert.deepEqual([out.status, await out.text(), out.headers.getSetCookie(), out.headers.get('Location')], [503, '', [], null]);
        });
        assert.ok(took.at(-1)! < 3_000, `the sign-out took ${took.join(', ')} ms`);
        said = took.map(() => '/Auth/Logout');
    } finally {
        other.prepare('ROLLBACK').run();
        other.close();
    }
    assert.deepEqual(sessions(file).map((r) => [r.Id, r.EndedAt]), [[sessionId(token), null]]);
    assert.deepEqual(lines.map((line) => JSON.parse(line) as Record<string, unknown>).map(({ level, event, path }) => [level, event, path]),
        said.map((path) => ['warn', 'sessions-busy', path]));
    assert.ok(lines.every((line) => !line.includes(token) && !line.includes(sessionId(token))), 'no token or id in the log');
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
