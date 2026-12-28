// A page GET (or HEAD) whose handler fails (#65 step 8c, first used by the Node pages of 8f): status 500 with the error page in
// the frame and one error line with method, path and the request id that the page shows, never the query; nothing the
// handler set goes out. The headers and the language links are those of .NET's exception handler, which ran
// /Error with the request's query; the page equals the recorded /Error page of the .NET app; a HEAD gets the same status
// and headers. Every other route, and a page route asked with another method, keeps the empty 500.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import type { Context } from 'hono';
import { createApp, KEY_HEADER } from '../src/app.ts';
import type { Fields, Level } from '../src/log.ts';
import { errorPage, errorShell, markPage } from '../src/pages/error-page.ts';
import { assets, context, fingerprintLib, recordedModules, shell, texts, type ContextOptions, type FingerprintRecord } from './pages-helpers.ts';

const KEY = 'error-test-'.padEnd(43, 'k');

function app(signedIn: boolean) {
    const lines: { level: Level; msg: string; fields: Fields }[] = [];
    const a = createApp(KEY, texts, (level, msg, fields = {}) => void lines.push({ level, msg, fields }), { assets });
    const fail = (c: Context): Response => {
        const failed = { lang: 'de', trace: 'TRACE-1', path: '/page', returnUrl: '%2Fpage%3Fsecret%3D1' };
        markPage(c, () => context(signedIn ? { ...failed, user: {}, roles: ['Viewer'] } : { ...failed, user: null }));
        c.header('Set-Cookie', 'x=1');
        c.header('ETag', '"1"');
        throw new Error('broken');
    };
    a.get('/page', fail);
    a.post('/page', fail);
    a.get('/api/x', (): Response => {
        throw new Error('broken');
    });
    return { lines, request: (path: string, method = 'GET') => a.request(path, { method, headers: { [KEY_HEADER]: KEY } }) };
}

test('a failed page GET shows the error page in the frame, with one error line', async () => {
    for (const signedIn of [false, true]) {
        const { lines, request } = app(signedIn);
        const res = await request('/page?secret=1');
        assert.equal(res.status, 500);
        assert.equal(res.headers.get('Content-Type'), 'text/html; charset=utf-8');
        assert.equal(res.headers.get('Set-Cookie'), null);
        assert.equal(res.headers.get('ETag'), null);
        // ClearCacheHeaders of the exception handler, signed in or not
        assert.deepEqual([res.headers.get('Cache-Control'), res.headers.get('Pragma'), res.headers.get('Expires')], ['no-cache,no-store', 'no-cache', '-1']);
        assert.equal(res.headers.get('X-Frame-Options'), signedIn ? 'SAMEORIGIN' : null);
        const page = await res.text();
        assert.match(page, /<title>Fehler - ItemLogistics<\/title>/);
        assert.ok(page.includes(`<h1>${texts.translator('de')('Something went wrong')}</h1>`));
        assert.match(page, /<code>TRACE-1<\/code>/);
        assert.equal(page.includes('id="app-wrapper"'), signedIn);
        // The language links return to /Error with the request's query, as .NET runs the error page
        if (signedIn) assert.ok(page.includes('href="/language/en?returnUrl=%2FError%3Fsecret%3D1"'));
        assert.ok(!page.includes('%2Fpage'));
        // The id the page tells the visitor finds the line
        assert.deepEqual(lines, [{ level: 'error', msg: 'request failed', fields: { method: 'GET', path: '/page', error: 'broken', requestId: 'TRACE-1' } }]);
        assert.ok(!JSON.stringify(lines).includes('secret'));
    }
});

test('a failed page HEAD gets the error page\'s status and headers, without a body', async () => {
    for (const signedIn of [false, true]) {
        const { lines, request } = app(signedIn);
        const res = await request('/page?secret=1', 'HEAD');
        assert.equal(res.status, 500);
        assert.equal(res.headers.get('Content-Type'), 'text/html; charset=utf-8');
        assert.deepEqual([res.headers.get('Cache-Control'), res.headers.get('Pragma'), res.headers.get('Expires')], ['no-cache,no-store', 'no-cache', '-1']);
        assert.equal(res.headers.get('X-Frame-Options'), signedIn ? 'SAMEORIGIN' : null);
        assert.deepEqual([res.headers.get('Set-Cookie'), res.headers.get('ETag')], [null, null]);
        assert.equal(await res.text(), '');
        assert.deepEqual(lines.map((l) => [l.level, l.fields['method'], l.fields['path']]), [['error', 'HEAD', '/page']]);
    }
});

test('the error page returns to /Error and the query of the failed page', () => {
    const at = (path: string, returnUrl: string) => errorShell(shell({ path, returnUrl }));
    assert.deepEqual([at('/Inventory', '%2FInventory').path, at('/Inventory', '%2FInventory').returnUrl], ['/Error', '%2FError']);
    assert.equal(at('/Inventory', '%2FInventory%3Fq%3Da%2526b%26page%3D2').returnUrl, '%2FError%3Fq%3Da%2526b%26page%3D2');
    assert.equal(at('/Items/%3F', '%2FItems%2F%253F%3Fx%3D1').returnUrl, '%2FError%3Fx%3D1');
    assert.equal(at('/Other', '%2FInventory%3Fq%3D1').returnUrl, '%2FError');
});

test('an API route and a page POST keep the empty 500', async () => {
    const { lines, request } = app(true);
    for (const [path, method] of [['/api/x', 'GET'], ['/page', 'POST']] as const) {
        const res = await request(path, method);
        assert.equal(res.status, 500);
        assert.equal(await res.text(), '');
        // No page shows an id, so the line has none
        assert.deepEqual(lines.pop()?.fields, { method, path, error: 'broken' });
    }
});

// The recorded /Error pages of the .NET app (tests/contract/expected/fingerprints.json), whose frame and body Node's
// error page must give: shell, body and scripts digests and the lifted page values.
const RECORDED = JSON.parse(readFileSync(new URL('../../tests/contract/expected/fingerprints.json', import.meta.url), 'utf8')) as
    Record<string, { fingerprint: FingerprintRecord & { page: { user?: { menu: string; name: string | null } } } }>;
const ROLES: Readonly<Record<string, string | null>> = { anonymous: null, admin: 'Admin', manager: 'Manager', staff: 'Staff', viewer: 'Viewer' };

test('the error page equals the recorded .NET error page for each role and language', async () => {
    let compared = 0;
    for (const [identity, role] of Object.entries(ROLES)) {
        for (const lang of ['en', 'de']) {
            const recorded = RECORDED[`error|${identity}|${lang}`]!.fingerprint;
            const user = recorded.page.user;
            const options: ContextOptions = {
                lang, path: '/Inventory', returnUrl: '%2FInventory',
                ...(role === null ? { user: null } : { user: { displayName: user!.menu, name: user!.name ?? user!.menu }, roles: [role], modules: recordedModules() }),
            };
            const page = errorPage(context(options));
            assert.equal(page.status, 500);
            const { record } = fingerprintLib.fingerprint(await page.text());
            assert.deepEqual(record, recorded, `error|${identity}|${lang}`);
            compared++;
        }
    }
    assert.equal(compared, 10);
});

