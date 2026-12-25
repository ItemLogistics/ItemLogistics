// Unit tests of the masking and the digest of the contract test. They need no server, so the static CI step runs them:
// node --test tests/contract/*.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { maskJson, maskText } from './lib/mask.mjs';
import { answerDigest, decodeEntities, htmlDigest, withoutGuide } from './lib/digest.mjs';
import { Jar, afToken } from './lib/http.mjs';
import { API_KEY } from './lib/fixtures.mjs';

const cases = (pairs, options) => { for (const [input, want] of pairs) assert.equal(maskText(input, options), want, input); };

test('mask: German and English dates and times', () => cases([
    ['am 17.12.2026 um 14:05', 'am <date> um <time>'],
    ['17.12.26, 09:30:15 Uhr', '<date>, <time>'],
    ['17. Dezember 2026', '<date>'],
    ['3. Mär. 2026', '<date>'],
    ['on 12/17/2026 at 2:05 PM', 'on <date> at <time>'],
    ['Dec 17, 2026', '<date>'],
    ['December 7 2026', '<date>'],
    ['2026-12-17T14:05:09.1234567Z', '<ts>'],
    ['2026-12-17 14:05:09', '<ts>'],
    ['2026-12-17T14:05:09+01:00 and 2026-12-17', '<ts> and <date>'],
]));

test('mask: relative ages', () => cases([
    ['vor 3 Tagen', '<ago>'],
    ['vor einer Stunde', '<ago>'],
    ['vor wenigen Sekunden', '<ago>'],
    ['3 days ago', '<ago>'],
    ['an hour ago', '<ago>'],
    ['a few seconds ago', '<ago>'],
    ['Gerade eben, just now', '<ago>, <ago>'],
    ['in 3 Tagen fällig, due in 2 weeks', '<in> fällig, due <in>'],
    // ordinary words stay
    ['Tage im Lager: 5', 'Tage im Lager: 5'],
]));

test('mask: antiforgery tokens, API keys, hex, GUIDs', () => cases([
    ['value="CfDJ8KBlGmnat_YJ-vYo"', 'value="<af>"'],
    [`key ${API_KEY}.`, 'key <apikey>.'],
    ['inv_short stays', 'inv_short stays'],
    ['c0ffee'.padEnd(64, '0'), '<hex>'],
    ['sha 0123456789abcdef0123456789abcdef', 'sha <hex>'],
    ['id 3f2504e0-4f89-11d3-9a0c-0305e82c3301', 'id <guid>'],
    ['cafe 1234 stays', 'cafe 1234 stays'],
]));

// The token and cookies of #65 step 5 (server/src/signin): a token as a page carries it is 86
// characters of base64url, the cookies hold 43
const MASKED = 'Ab9_-'.repeat(17) + 'z';
const RAW = 'Q'.repeat(42) + '_';
test('mask: the sign-in token, the token cookie and the dates of their cookies', () => cases([
    [`<input id="af-token" type="hidden" value="${MASKED}">`, '<input id="af-token" type="hidden" value="<af>">'],
    [`value="${MASKED}x" stays`, `value="${MASKED}x" stays`],
    [`inv_session=${RAW}; expires=Sat, 22 Jan 2028 10:00:00 GMT; path=/`, 'inv_session=<af>; expires=<ts>; path=/'],
    [`inv_csrf=${RAW}; path=/; httponly`, 'inv_csrf=<af>; path=/; httponly'],
    ['inv_session=; expires=Thu, 01 Jan 1970 00:00:00 GMT', 'inv_session=; expires=<ts>'],
]));

test('mask: hosts, file hashes and versions', () => cases([
    ['http://127.0.0.1:7190/Auth/Login?ReturnUrl=%2F', 'http://<host>/Auth/Login?ReturnUrl=%2F'],
    ['http://192.168.0.111:7190', 'http://<host>'],
    ['https://localhost/x', 'https://<host>/x'],
    ['http://[::1]:5000/', 'http://<host>/'],
    ['http://inventar.example:8080/a', 'http://<host>/a'],
    ['https://github.com/x stays', 'https://github.com/x stays'],
    ['Address 10.0.0.5:7190', 'Address <host>'],
    ['/css/site.css?v=69d25c7dc5bd', '/css/site.css?v=<v>'],
    ['/js/a.js?x=1&v=DimILJEy9Cf3Cj_4NrTl', '/js/a.js?x=1&v=<v>'],
    ['Version 1.4.2', 'Version <ver>'],
    ['v1.4.2-beta.1+abc', 'v<ver>'],
    ['version: 11.0.1', 'version: <ver>'],
]));

test('mask: the data folder', () => {
    assert.equal(maskText('db in /tmp/x/.data/7190/inventory-dev.db', { dataDir: '/tmp/x/.data/7190/' }), 'db in <data>/inventory-dev.db');
});

test('mask: JSON fields ending in At or Date, version, nested values', () => {
    const got = maskJson({
        id: 7, createdAt: '2026-01-01T00:00:00', expiryDate: '2026-02-01', lastUsedAt: null, version: '1.2.3',
        items: [{ note: 'seit 17.12.2026', updatedAt: 'x' }], ok: true, url: 'http://127.0.0.1:1/',
    });
    assert.deepEqual(got, {
        id: 7, createdAt: '<ts>', expiryDate: '<ts>', lastUsedAt: null, version: '<ver>',
        items: [{ note: 'seit <date>', updatedAt: '<ts>' }], ok: true, url: 'http://<host>/',
    });
});

test('mask: JSON fields counting days from or to today', () => {
    assert.deepEqual(maskJson({ daysOut: 348, daysRemaining: 2.5, daysOverdue: null, days: 3, holidays: 4, isOverdue: true }),
        { daysOut: '<days>', daysRemaining: '<days>', daysOverdue: null, days: 3, holidays: 4, isOverdue: true });
});

const PAGE = `<!DOCTYPE html><html lang="de"><head><title>Einstellungen &#x2013; ItemLogistics</title>
<script>var x = '<div class="alert alert-danger">from a script</div>';</script><style>.alert{}</style></head><body>
<!-- <div class="alert">a comment</div> -->
<h1 class="h3">Einstellungen <small>f&#xFC;r alle</small></h1>
<form method="POST" action="/Settings?handler=ChangePassword">
  <input type="password" name="CurrentPassword"><select name="Role"><option>1</option></select>
  <div><input name="__RequestVerificationToken" type="hidden" value="CfDJ8abc"></div><button type="submit">OK</button>
</form>
<form><input name="q"></form>
<div class="alert alert-success" role="alert"><div>Gespeichert am 17.12.2026 <div>um 14:05</div></div></div>
<div class="alert d-none"></div><a class="alert-link">not an alert</a>
<input id="af-token" type="hidden" value="CfDJ8token">
</body></html>`;

test('digest: lang, title, h1, forms and alerts of a page', () => {
    assert.deepEqual(htmlDigest(PAGE), {
        lang: 'de',
        title: 'Einstellungen – ItemLogistics',
        h1: ['Einstellungen für alle'],
        headings: [],
        forms: [
            { method: 'post', action: '/Settings?handler=ChangePassword', fields: ['CurrentPassword', 'Role', '__RequestVerificationToken'] },
            { method: 'get', action: null, fields: ['q'] },
        ],
        alerts: ['Gespeichert am <date> um <time>'],
        nav: [],
        tabs: [],
        buttons: ['OK'],
    });
});

// The parts that differ by role: headings, the links of the navigation, tabs and buttons.
const ROLE_PAGE = `<html lang="en"><body>
<header><a href="/">Home</a><a href="/Terminal" title="Terminal"><i></i></a><a href="#" onclick="x()">Scan</a>
  <button id="theme-toggle" title="Toggle theme"><i class="bi"></i></button><a href="/">Home again</a></header>
<div id="mobile-nav"><a href="/NotInTheNav">no</a></div>
<select onchange="go()"><option value="/Settings?tab=users">Users</option><option value="1">One</option></select>
<nav class="page-sidenav"><a href="/Settings?tab=users">Users</a><a href="javascript:void(0)">x</a>
  <a href="http://127.0.0.1:7190/Settings?tab=info&amp;v=0123456789abcdef">Info</a></nav>
<h2>Users <small>3</small></h2><h4>not kept</h4><h3 class="h5">Updated 17.12.2026</h3>
<ul class="nav nav-tabs"><li><button data-bs-target="#pane-a" type="button">A</button></li>
  <li><a href="#pane-b" data-bs-toggle="tab">B</a></li><li><a href="#">none</a></li></ul>
<button aria-label="Open menu"><i></i></button><button><i></i></button><button id="save">Save &amp; close</button>
<script>document.write('<button>from a script</button><h2>no</h2>')</script>
</body></html>`;

test('digest: headings, navigation, tabs and buttons, in page order and masked', () => {
    const d = htmlDigest(ROLE_PAGE);
    assert.deepEqual(d.headings, ['Users 3', 'Updated <date>']);
    assert.deepEqual(d.nav, ['/', '/Terminal', '/Settings?tab=users', 'http://<host>/Settings?tab=info&v=<v>']);
    assert.deepEqual(d.tabs, ['/Settings?tab=users', 'http://<host>/Settings?tab=info&v=<v>', '#pane-a', '#pane-b']);
    assert.deepEqual(d.buttons, ['Toggle theme #theme-toggle', 'A', 'Open menu', 'Save & close #save']);
    assert.deepEqual(htmlDigest(ROLE_PAGE), d, 'the same page gives the same digest');
});

test('digest: entities', () => {
    assert.equal(decodeEntities('&lt;b&gt; &amp; &quot;x&quot; &#39;y&#39; &#xE4;&#246; &unknown;'), `<b> & "x" 'y' äö &unknown;`);
});

const headers = h => new Headers(h);

test('digest: a 500 keeps only the status, never the body', () => {
    assert.deepEqual(answerDigest({ status: 500, headers: headers({ 'content-type': 'text/html' }), text: '<pre>at Program.Main()</pre>' }), { status: 500 });
});

test('digest: redirects, empty, JSON and text answers', () => {
    assert.deepEqual(answerDigest({ status: 302, headers: headers({ location: 'http://127.0.0.1:7190/Auth/Login?ReturnUrl=%2FSettings' }), text: '' }),
        { status: 302, type: '', location: 'http://<host>/Auth/Login?ReturnUrl=%2FSettings', body: '' });
    assert.deepEqual(answerDigest({ status: 200, headers: headers({ 'content-type': 'application/json; charset=utf-8' }), text: '{"at":1,"createdAt":"x"}' }),
        { status: 200, type: 'application/json', body: { at: 1, createdAt: '<ts>' } });
    assert.deepEqual(answerDigest({ status: 400, headers: headers({ 'content-type': 'application/json' }), text: 'not json 14:05' }),
        { status: 400, type: 'application/json', body: 'not json <time>' });
    assert.deepEqual(answerDigest({ status: 200, headers: headers({ 'content-type': 'text/plain; charset=utf-8' }), text: 'Healthy' }),
        { status: 200, type: 'text/plain', body: 'Healthy' });
});

test('digest: statusOnly keeps status, type and Location, never the body', () => {
    const db = { status: 200, headers: headers({ 'content-type': 'application/octet-stream' }), text: 'SQLite format 3 secret' };
    assert.deepEqual(answerDigest(db, { statusOnly: true }), { status: 200, type: 'application/octet-stream' });
    const moved = { status: 302, headers: headers({ location: 'http://localhost:7190/Settings?tab=database' }), text: '' };
    assert.deepEqual(answerDigest(moved, { statusOnly: true }), { status: 302, type: '', location: 'http://<host>/Settings?tab=database' });
    assert.deepEqual(answerDigest({ status: 500, headers: headers({}), text: 'x' }, { statusOnly: true }), { status: 500 });
});

test('http: the jar keeps cookies, drops removed ones and never keeps the culture cookie', () => {
    const jar = new Jar();
    const set = (...lines) => jar.store({ getSetCookie: () => lines });
    set('.AspNetCore.Cookies=abc; path=/; httponly', '.AspNetCore.Culture=c%3Dde; path=/', 'x=1; path=/');
    assert.equal(jar.header, '.AspNetCore.Cookies=abc; x=1');
    set('x=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/', '.AspNetCore.Cookies=def; max-age=28800');
    assert.equal(jar.header, '.AspNetCore.Cookies=def');
    set('.AspNetCore.Cookies=ghi; max-age=0');
    assert.equal(jar.header, '');
    // The cookies of #65 step 5: the sign-in, a "stay" sign-in (400 days) and the token cookie of the sign-in pages
    set(`inv_csrf=${RAW}; path=/; samesite=lax; httponly`, `inv_session=${RAW}; path=/; samesite=lax; httponly`);
    assert.equal(jar.header, `inv_csrf=${RAW}; inv_session=${RAW}`);
    set(`inv_session=${MASKED.slice(0, 43)}; expires=${new Date(Date.now() + 400 * 86400000).toUTCString()}; path=/`);
    assert.equal(jar.header, `inv_csrf=${RAW}; inv_session=${MASKED.slice(0, 43)}`);
    set('inv_session=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/');
    assert.equal(jar.header, `inv_csrf=${RAW}`);
});

test('http: the antiforgery token of a page', () => {
    assert.equal(afToken(PAGE), 'CfDJ8token');
    assert.equal(afToken('<input name="__RequestVerificationToken" type="hidden" value="CfDJ8x">'), 'CfDJ8x');
    assert.equal(afToken('<p>none</p>'), null);
    assert.equal(afToken(`<input type="hidden" id="af-token" value="${MASKED}" />`), MASKED);
});

test('the user guide: its text and contents are left out, its language and all around it stay', () => {
    const page = (text, contents, lang = 'de', after = '<button>Menu</button>') => `<html lang="de"><head><title>T</title></head><body><nav><a href="/">x</a></nav>
<nav id="guide-contents" class="il-side" lang="${lang}">${contents}</nav><article id="guide-text" class="page-content" lang="${lang}">${text}</article>${after}</body></html>`;
    const one = page('<h1>Handbuch</h1><section id="a" lang="en"><h2>A</h2><button>Copy</button></section>', '<a href="#a">A</a>');
    assert.equal(withoutGuide(one), `<html lang="de"><head><title>T</title></head><body><nav><a href="/">x</a></nav>
<nav id="guide-contents"></nav><article id="guide-text" lang="de"></article><button>Menu</button></body></html>`);
    assert.deepEqual(htmlDigest(one), htmlDigest(page('<h2>B</h2>', '')));
    assert.deepEqual([htmlDigest(one).headings, htmlDigest(one).nav, htmlDigest(one).buttons], [[], ['/'], ['Menu']]);
    assert.notEqual(withoutGuide(one), withoutGuide(page('', '', 'en')));
    assert.notDeepEqual(htmlDigest(one), htmlDigest(page('', '', 'de', '<button>Other</button>')));
    // Another article or navigation is not the guide's
    const other = '<article class="x" lang="de"><h2>A</h2></article><nav id="settings-nav"><a href="/a">a</a></nav>';
    assert.equal(withoutGuide(other), other);
});
