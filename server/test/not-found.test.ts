// The page "not found" (front/not-found.ts, pages/not-found.ts, #170) through the steps of the server and the app: a
// signed-in visitor who opens an address without a page, or the page of a module that is off, sees it in the frame with
// status 404; without a sign-in, and for scripts, files, the API and a prefetch, the 404 stays without a body.
import assert from 'node:assert/strict';
import { request } from 'node:http';
import { test } from 'node:test';
import { createApp, KEY_HEADER, ROLES_HEADER } from '../src/app.ts';
import { frontSteps } from '../src/front/steps.ts';
import { dbAccess } from '../src/lib/db-access.ts';
import { createSessionStore } from '../src/signin/store.ts';
import { cookieOf, signIn } from './front-call-helpers.ts';
import { KEY, raw, serveFront } from './front-helpers.ts';
import { setting, sql } from './notify-helpers.ts';
import { assets, texts } from './pages-helpers.ts';
import { ALEX, NOW, signinDb } from './signin-helpers.ts';

const HTML = 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8';

/** A request with exactly these headers: fetch would add Sec-Fetch-Mode: cors, by which the server knows a script. */
const ask = (port: number, path: string, method: string, headers: Record<string, string>): Promise<Response> => new Promise((resolve, reject) => {
    request({ port, host: '127.0.0.1', path, method, headers, agent: false }, (incoming) => {
        const chunks: Buffer[] = [];
        incoming.on('data', (chunk: Buffer) => chunks.push(chunk)).on('error', reject).on('end', () => resolve(new Response(
            [204, 304].includes(incoming.statusCode!) ? null : Buffer.concat(chunks), { status: incoming.statusCode!, headers: incoming.headers as Record<string, string> })));
    }).on('error', reject).end();
});

type App = (request: Request) => Response | Promise<Response>;

/** The server on a database whose account ALEX has the role; wrap changes the app behind the front. */
async function server(t: Parameters<typeof serveFront>[0] & Parameters<typeof signinDb>[0], role = 'Admin', wrap: (app: App) => App = (app) => app) {
    const file = signinDb(t);
    sql(file, 'UPDATE Users SET Role = ? WHERE Id = ?', ['Admin', 'Manager', 'Viewer', 'Staff'].indexOf(role), ALEX.id);
    const own = { db: dbAccess(file), sessions: createSessionStore(file, { now: () => NOW }) };
    const app = createApp(KEY, texts, () => {}, { ...own, assets });
    const { port } = await serveFront(t, frontSteps({ portRedirect: () => null, statics: () => null, docs: () => null }),
        wrap((request) => app.fetch(request)), own);
    const cookie = cookieOf(signIn(file));
    const open = (path: string, headers: Record<string, string> = {}, method = 'GET'): Promise<Response> =>
        ask(port, path, method, { Accept: HTML, 'Accept-Language': 'en', ...cookie, ...headers });
    return { file, app, port, cookie, open };
}
const NAMES = ['cache-control', 'content-length', 'content-type', 'pragma', 'x-frame-options'];
const plain = async (answer: Response, what: string, cache: string | null = null): Promise<void> => assert.deepEqual(
    [answer.status, await answer.text(), ...NAMES.map((n) => answer.headers.get(n))], [404, '', cache, '0', null, null, null], what);
const isPage = async (answer: Response, what: string): Promise<string> => {
    const text = await answer.text();
    assert.deepEqual([answer.status, text.includes('id="page-not-found"'), text.includes('id="app-wrapper"')], [404, true, true], what);
    return text;
};

test('an address without a page: the page in the frame, in the visitor\'s language, with status 404 and the headers of a page', async (t) => {
    const { open } = await server(t);
    const known = await open('/Account');
    await known.text();
    for (const [lang, title, text, link, cat] of [['en', 'Page not found', 'There is no page at this address.', 'Go to Dashboard', 'Nothing here but the cat.'],
        ['de', 'Seite nicht gefunden', 'Unter dieser Adresse gibt es keine Seite.', 'Zur Übersicht', 'Hier ist nur die Katze.']] as const) {
        const answer = await open('/no/such?a=1', { 'Accept-Language': lang });
        assert.deepEqual(['cache-control', 'pragma', 'x-frame-options', 'content-type'].map((n) => answer.headers.get(n)),
            ['no-cache, no-store', 'no-cache', 'SAMEORIGIN', 'text/html; charset=utf-8']);
        assert.deepEqual([...answer.headers.keys()].sort(), [...known.headers.keys()].sort(), 'the headers of every page');
        const page = await isPage(answer, lang);
        assert.ok(page.includes(`<html lang="${lang}"`) && page.includes(`<title>${title} - ItemLogistics</title>`));
        for (const part of [`<h1 class="mt-3">${title}</h1>`, text, `<p class="text-muted">${cat}</p>`, '<svg class="brand-mark" width="112"', `<a href="/" class="btn btn-primary mt-2">${link}</a>`]) assert.ok(page.includes(part), part);
        assert.ok(!page.includes('href="/Settings?tab=modules"'));
        // The language links come back to the address
        assert.ok(page.includes(`href="/language/${lang === 'en' ? 'de' : 'en'}?returnUrl=%2Fno%2Fsuch%3Fa%3D1"`));
    }
});

test('what counts as opened in the browser', async (t) => {
    const { open } = await server(t);
    for (const path of ['/no/such/', '/nope.html', '/nope.HTM', '/apis', '/Reports/Nope', '/no?handler=Nope', '/no?x=/a.png', '/internal/not-found', '/internal/not-found/reports'])
        await isPage(await open(path), path);
    for (const headers of [{ Accept: 'TEXT/HTML' }, { 'Sec-Fetch-Mode': 'navigate', 'Sec-Fetch-Dest': 'document' },
        { 'Sec-Fetch-Mode': 'navigate', 'Service-Worker-Navigation-Preload': 'true' },
        { 'Sec-Fetch-Mode': 'navigate', 'Sec-Fetch-Dest': 'empty' }] as Record<string, string>[])
        await isPage(await open('/nope', headers), JSON.stringify(headers));
    for (const headers of [{ Accept: '*/*' }, { Accept: 'application/json' }, { Accept: '' }, { 'Sec-Fetch-Mode': 'cors' }, { 'Sec-Fetch-Mode': 'no-cors' },
        { 'Sec-Fetch-Dest': 'iframe' }, { 'Sec-Fetch-Dest': 'empty' },
        { 'Sec-Fetch-Mode': 'same-origin', 'Sec-Fetch-Dest': 'empty' }, { 'Sec-Fetch-Mode': 'navigate', 'Sec-Fetch-Dest': 'iframe' }, { 'Sec-Purpose': 'prefetch' }, { 'Sec-Purpose': 'prefetch;prerender' },
        { Purpose: 'prefetch' }, { 'X-Moz': 'prefetch' }] as Record<string, string>[])
        await plain(await open('/nope', headers), JSON.stringify(headers));
    for (const path of ['/api/nope', '/API/nope', '/%61pi/nope', '/api', '/nope.css', '/nope.js?v=1', '/css/nope.PNG', '/nope.csv', '/no?handler=ExportCsv',
        '/no?a=1&HANDLER=downloadBackup', '/i18n/xx.js', '/guide/nope'])
        await plain(await open(path), path);
    // Another method keeps its answer: 404 without a page, and 405 where only a POST is known
    for (const method of ['POST', 'PUT', 'DELETE', 'OPTIONS']) assert.deepEqual(await open('/nope', {}, method).then(async (r) => [r.status, await r.text()]), [404, ''], method);
    assert.deepEqual(await open('/Auth/Logout').then(async (r) => [r.status, r.headers.get('allow'), await r.text()]), [405, 'POST', '']);
});

test('HEAD: the headers of GET without a body', async (t) => {
    const { open, port, cookie } = await server(t);
    const get = await open('/nope'), head = await open('/nope', {}, 'HEAD');
    await get.text();
    assert.deepEqual([head.status, ...NAMES.filter((n) => n !== 'content-length').map((n) => head.headers.get(n))],
        [404, ...NAMES.filter((n) => n !== 'content-length').map((n) => get.headers.get(n))]);
    const sent = await raw(port, `HEAD /nope HTTP/1.1\r\nHost: h\r\nAccept: text/html\r\nCookie: ${cookie['Cookie']}\r\nConnection: close\r\n\r\n`);
    assert.ok(sent.startsWith('HTTP/1.1 404 ') && sent.endsWith('\r\n\r\n') && sent.indexOf('\r\n\r\n') === sent.length - 4, sent);
});

// The word is long, as the tokens of a page are random letters
test('the address stands in the page only escaped', async (t) => {
    const { port, cookie } = await server(t);
    const open = (target: string): Promise<string> =>
        raw(port, `GET ${target} HTTP/1.1\r\nHost: h\r\nAccept: text/html\r\nCookie: ${cookie['Cookie']}\r\nConnection: close\r\n\r\n`);
    for (const target of ['/reflected%22%3E%3Cscript%3Ereflected(1)%3C/script%3E', '/reflected"><script>reflected(1)</script>',
        '/no?reflected="><script>reflected(1)</script>&handler=\'"><script>reflected(1)', '/reflected%27%20onclick=%27reflected(1)', '/reflected%26quot;%3E%3Cscript%3Ereflected(1)']) {
        const page = await open(target);
        assert.ok(page.startsWith('HTTP/1.1 404 ') && page.includes('id="page-not-found"'), target);
        const links = /href="\/language\/[a-z]+\?returnUrl=[A-Za-z0-9%._~-]*reflected[A-Za-z0-9%._~-]*"/g;
        assert.ok(links.test(page) && !page.replace(links, '').includes('reflected'), target);
    }
    // An address of two slashes leads to no other site
    const page = await open('//evil.example/x');
    assert.ok(page.includes('href="/language/de?returnUrl=%2F%2Fevil.example%2Fx"') && !page.includes('"//evil'));
    const back = await raw(port, 'GET /language/de?returnUrl=%2F%2Fevil.example%2Fx HTTP/1.1\r\nHost: h\r\nConnection: close\r\n\r\n');
    assert.match(back, /\r\nlocation: \/\r\n/i);
});

test('the page of a module that is off says so, with a link to the modules for admins; its files keep the 404 without a body', async (t) => {
    for (const role of ['Admin', 'Manager', 'Viewer']) {
        const { file, open } = await server(t, role);
        assert.equal((await open('/Reports')).status, 200, role);
        setting(file, 'module.reports.enabled', 'false');
        for (const path of ['/Reports', '/reports/index?tab=activity', '/Reports?handler=Nope']) {
            const page = await isPage(await open(path), `${role} ${path}`);
            assert.ok(page.includes('The Reports module is disabled.') && !page.includes('There is no page at this address.') && !page.includes('the cat'));
            assert.equal(page.includes('An administrator can enable the module.'), role !== 'Admin');
            assert.equal(page.includes('<a href="/Settings?tab=modules" class="btn'), role === 'Admin');
        }
        const german = await isPage(await open('/Reports', { 'Accept-Language': 'de' }), role);
        assert.ok(german.includes('Das Modul „Berichte“ ist deaktiviert.'));
        for (const name of ['ExportCsv', 'exportjobscsv', 'ExportLostCsv']) await plain(await open(`/Reports?handler=${name}`), name, 'no-store');
        await plain(await open('/Reports', { Accept: '*/*' }), role, 'no-store');
        assert.equal((await open('/Reports', {}, 'HEAD')).headers.get('x-frame-options'), 'SAMEORIGIN');
        // Another address says nothing about the module
        assert.ok(!(await isPage(await open('/Reports/Nope'), role)).includes('module is disabled'));
    }
});

test('a module is named only while it is off', async (t) => {
    // The app answers 404 for the page whatever its module is
    const { file, open } = await server(t, 'Admin', (app) => (request) =>
        (new URL(request.url).pathname === '/Reports' ? new Response(null, { status: 404 }) : app(request)));
    const on = await isPage(await open('/Reports'), 'on');
    assert.ok(on.includes('There is no page at this address.') && !on.includes('module is disabled'));
    setting(file, 'module.reports.enabled', 'false');
    assert.ok((await isPage(await open('/Reports'), 'off')).includes('The Reports module is disabled.'));
});

test('who may not use the page is sent away as before, whether its module is on or off', async (t) => {
    const { file, open } = await server(t, 'Staff');
    for (const on of ['true', 'false']) {
        setting(file, 'module.reports.enabled', on);
        const answer = await open('/Reports');
        assert.deepEqual([answer.status, answer.headers.get('location'), await answer.text()], [302, '/Auth/Login', ''], on);
    }
    await isPage(await open('/nope'), 'Staff');
});

test('without a sign-in nothing tells which pages or modules exist', async (t) => {
    const { file, open, port } = await server(t);
    const nobody = [{ Cookie: '' }, { Cookie: `inv_session=${'A'.repeat(43)}` }];
    for (const headers of nobody) {
        for (const path of ['/nope', '/Reports/Nope', '/internal/not-found', '/nope?handler=x']) await plain(await open(path, headers), path);
        const seen: unknown[] = [];
        for (const on of ['true', 'false']) {
            setting(file, 'module.reports.enabled', on);
            const answer = await open('/Reports', headers);
            seen.push([answer.status, answer.headers.get('location'), await answer.text()]);
        }
        assert.deepEqual(seen[0], seen[1]);
        assert.equal((seen[0] as unknown[])[0], 302);
    }
    // Byte for byte the same for a browser and for a program, but for the date
    const bytes = async (accept: string): Promise<string> =>
        (await raw(port, `GET /nope HTTP/1.1\r\nHost: h\r\n${accept}Connection: close\r\n\r\n`)).replace(/\r\nDate: [^\r]*/i, '');
    assert.equal(await bytes('Accept: text/html\r\n'), await bytes(''));
});

test('a page that cannot be made leaves the 404 without a body', async (t) => {
    for (const status of [500, 503]) {
        const { open } = await server(t, 'Admin', (app) => (request) =>
            (new URL(request.url).pathname.startsWith('/internal/') ? new Response('no', { status }) : app(request)));
        await plain(await open('/nope'), String(status));
    }
});

test('the app gives the page only to a signed-in visitor with the database', async (t) => {
    const { app } = await server(t);
    const status = async (a: typeof app, headers: Record<string, string>): Promise<number> =>
        (await a.request('/internal/not-found', { headers: { [KEY_HEADER]: KEY, ...headers } })).status;
    assert.equal((await app.request('/internal/not-found')).status, 401);
    assert.equal(await status(app, {}), 403);
    assert.equal(await status(createApp(KEY, texts, () => {}, { assets }), { [ROLES_HEADER]: 'Admin' }), 503);
});
