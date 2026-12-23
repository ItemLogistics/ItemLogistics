// The user guide page and the offline page in Node (#65 step 8f) against what the contract test recorded from the .NET
// app: the user guide's fingerprint (frame, body and page values) for each recorded role and language, the offline
// page's whole fingerprint with its six texts in every language; the routes: the guide page for any signed-in visitor
// with the token's headers, 403 without roles and 503 without the database, 500 when the shell context cannot be read,
// the error page in the frame when the page fails after that; the offline page for everyone, from memory, with no
// context, no database and no headers of its own.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { createApp, CULTURE_HEADER, KEY_HEADER, ROLES_HEADER } from '../src/app.ts';
import { dbAccess } from '../src/lib/db-access.ts';
import { LANGUAGES } from '../src/modules/texts/catalog.ts';
import type { Assets } from '../src/pages/assets.ts';
import { encodeShell, SHELL_HEADER } from '../src/pages/context.ts';
import { offlinePage } from '../src/pages/offline.ts';
import { userGuidePage } from '../src/pages/user-guide.ts';
import { ownHeaders } from './contract-records.ts';
import { allOn, assets, context, fingerprintLib, shell, texts, type FingerprintRecord } from './pages-helpers.ts';
import { signinDb } from './signin-helpers.ts';

const EXPECTED = new URL('../../tests/contract/expected/', import.meta.url);
const records = JSON.parse(readFileSync(new URL('fingerprints.json', EXPECTED), 'utf8')) as Record<string, { fingerprint: FingerprintRecord }>;
const headers = JSON.parse(readFileSync(new URL('headers.json', EXPECTED), 'utf8')) as Record<string, { names: string[]; cacheControl: string | null }>;
const KEY = 'pages-test-'.padEnd(43, 'k');
const ROLES: Readonly<Record<string, string>> = { admin: 'Admin', staff: 'Staff' };

test('the user guide page equals the recorded one, frame, body and page values', () => {
    const keys = Object.keys(records).filter((k) => k.startsWith('user-guide|') && records[k]!.fingerprint !== undefined);
    assert.equal(keys.length, 4);
    for (const key of keys) {
        const [, identity, lang] = key.split('|') as [string, string, string];
        const recorded = records[key]!.fingerprint as FingerprintRecord & { page: { user: { menu: string; name: string }; returnUrl: string } };
        const ctx = context({ lang, user: { displayName: recorded.page.user.menu, name: recorded.page.user.name }, roles: [ROLES[identity]!],
            returnUrl: recorded.page.returnUrl, modules: allOn() });
        assert.deepEqual(fingerprintLib.fingerprint(userGuidePage(ctx).toString()).record, recorded, key);
    }
});

test('the offline page equals the recorded whole page, with its six texts in every language', () => {
    const page = offlinePage(texts).toString();
    const shellOf = (key: string) => records[key]!.fingerprint.shell;
    assert.equal(fingerprintLib.fingerprint(page, { whole: true }).record.shell, shellOf('offline|anonymous|en'));
    assert.equal(shellOf('offline|admin|de'), shellOf('offline|anonymous|en'));
    assert.equal([...page.matchAll(/<main lang="([a-z]+)" hidden>/g)].map((m) => m[1]).join(), LANGUAGES.join());
    for (const text of ['Keine Verbindung', 'Die Verbindung ist wieder da.', 'Erneut versuchen', 'No connection', 'Open the start page'])
        assert.ok(page.includes(`>${text}<`), text);
    assert.ok(page.startsWith('<!DOCTYPE html>\n<html lang="en">'));
});

function request(path: string, values: { lang?: string; roles?: string | null; shell?: string | null } = {}) {
    const h: Record<string, string> = { [KEY_HEADER]: KEY, [CULTURE_HEADER]: values.lang ?? 'en' };
    if (values.roles !== null) h[ROLES_HEADER] = values.roles ?? 'Viewer';
    if (values.shell !== null) h[SHELL_HEADER] = values.shell ?? encodeShell(shell({ user: {}, path, returnUrl: encodeURIComponent(path) }));
    return new Request(`http://node${path}`, { headers: h });
}

test('GET /UserGuide: the page in the frame with the token\'s headers, as recorded for a viewer', async (t) => {
    const app = createApp(KEY, texts, () => {}, { assets, db: dbAccess(signinDb(t)) });
    const res = await app.request(request('/UserGuide', { lang: 'de' }));
    assert.equal(res.status, 200);
    const recorded = headers['user-guide|viewer|de']!;
    // The server header, where the record has one, was .NET's
    assert.deepEqual([...res.headers.keys()].sort(), ownHeaders(recorded.names));
    assert.deepEqual([res.headers.get('cache-control'), res.headers.get('pragma'), res.headers.get('x-frame-options'), res.headers.get('content-type')],
        [recorded.cacheControl, 'no-cache', 'SAMEORIGIN', 'text/html; charset=utf-8']);
    const page = await res.text();
    assert.match(page, /<iframe class="user-guide-frame"\s+src="\/guide\/index.html"\s+title="Handbuch"\s+loading="lazy">/);
    assert.match(page, /Das Handbuch gibt es nur auf Englisch\./);
    assert.match(page, /<script src="\/js\/guide-frame\.js\?v=[0-9A-Za-z_-]+"><\/script>/);
    const en = await (await app.request(request('/UserGuide'))).text();
    assert.doesNotMatch(en, /The user guide is in English/);
});

test('GET /UserGuide: 403 without roles, 503 without the database, 500 without a shell context, each with no page', async (t) => {
    const lines: string[] = [];
    const app = createApp(KEY, texts, (level, msg) => lines.push(`${level} ${msg}`), { assets, db: dbAccess(signinDb(t)) });
    assert.equal((await app.request(request('/UserGuide', { roles: null }))).status, 403);
    const none = createApp(KEY, texts, () => {}, { assets });
    assert.equal((await none.request(request('/UserGuide'))).status, 503);
    for (const bad of [null, 'e30', '!!']) {
        const res = await app.request(request('/UserGuide', { shell: bad }));
        assert.deepEqual([res.status, await res.text()], [500, ''], String(bad));
    }
    assert.deepEqual(lines, Array<string>(3).fill('error request failed'));
});

test('GET /UserGuide: a failure after the context is read shows the error page in the frame, with one error line', async (t) => {
    const lines: string[] = [];
    // Only the guide's own script fails: the context is read, and the frame and the error page find their files
    const failing: Assets = { folder: assets.folder, asset: (path) => {
        if (path === '/js/guide-frame.js') throw new Error('broken');
        return assets.asset(path);
    } };
    const app = createApp(KEY, texts, (level, msg, fields = {}) => lines.push(`${level} ${msg} ${String(fields['method'])} ${String(fields['path'])}`),
        { assets: failing, db: dbAccess(signinDb(t)) });
    const res = await app.request(request('/UserGuide', { lang: 'de' }));
    assert.equal(res.status, 500);
    assert.deepEqual([res.headers.get('content-type'), res.headers.get('cache-control'), res.headers.get('x-frame-options')],
        ['text/html; charset=utf-8', 'no-cache,no-store', 'SAMEORIGIN']);
    const page = await res.text();
    assert.match(page, /<title>Fehler - Inventory Store<\/title>/);
    assert.ok(page.includes('id="app-wrapper"'));
    assert.doesNotMatch(page, /user-guide-frame/);
    const head = await app.request(new Request('http://node/UserGuide', { method: 'HEAD', headers: request('/UserGuide').headers }));
    assert.deepEqual([head.status, head.headers.get('content-type'), await head.text()], [500, 'text/html; charset=utf-8', '']);
    assert.deepEqual(lines, ['error request failed GET /UserGuide', 'error request failed HEAD /UserGuide']);
});

test('GET /Offline: the same page for everyone, without context, database or headers of its own', async () => {
    const app = createApp(KEY, texts, () => {});
    const page = offlinePage(texts).toString();
    for (const values of [{ roles: null, shell: null }, { roles: 'Admin' }, { lang: 'de', roles: null }]) {
        const res = await app.request(request('/Offline', values));
        assert.equal(res.status, 200);
        assert.deepEqual([...res.headers.keys()], ['content-type']);
        assert.equal(res.headers.get('content-type'), 'text/html; charset=utf-8');
        assert.equal(await res.text(), page);
    }
    assert.deepEqual(ownHeaders(headers['offline|anonymous|en']!.names), ['content-type']);
    const head = await app.request(new Request('http://node/Offline', { method: 'HEAD', headers: { [KEY_HEADER]: KEY } }));
    assert.equal(head.status, 200);
});
