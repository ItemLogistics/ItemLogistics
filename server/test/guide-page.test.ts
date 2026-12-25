// The user guide page (#200, modules/guide/page.ts): every section with its address, the language of the guide apart from that of the app,
// the note of a module that is off, the frame as the contract test recorded it, and the route: any signed-in role with the token's
// headers, 403 without one, 503 without the database, 500 without a shell context, the error page when the page fails after that.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { createApp, CULTURE_HEADER, KEY_HEADER, ROLES_HEADER } from '../src/app.ts';
import { dbAccess } from '../src/lib/db-access.ts';
import { userGuidePage, withoutLang } from '../src/modules/guide/page.ts';
import { CHAPTERS } from '../src/modules/guide/sections.ts';
import { de, en, LEAD } from '../src/modules/guide/text/index.ts';
import { sectionsOf, titlesOf } from '../src/modules/guide/parts.ts';
import { MODULES } from '../src/modules/registry.ts';
import { NO_HOST } from '../src/modules/settings/index.ts';
import type { Assets } from '../src/pages/assets.ts';
import { encodeShell, SHELL_HEADER } from '../src/pages/context.ts';
import { ownHeaders } from './contract-records.ts';
import { allOn, assets, context, fingerprintLib, shell, texts, type ContextOptions, type FingerprintRecord } from './pages-helpers.ts';
import { signinDb } from './signin-helpers.ts';

const EXPECTED = new URL('../../tests/contract/expected/', import.meta.url);
const records = JSON.parse(readFileSync(new URL('fingerprints.json', EXPECTED), 'utf8')) as Record<string, { fingerprint: FingerprintRecord }>;
const headers = JSON.parse(readFileSync(new URL('headers.json', EXPECTED), 'utf8')) as Record<string, { names: string[]; cacheControl: string | null }>;
const KEY = 'pages-test-'.padEnd(43, 'k');
const ROLES = ['Admin', 'Manager', 'Staff', 'Viewer'];
const SECTIONS = CHAPTERS.flatMap(({ key, sections }) => sections.map((section) => ({ ...section, key })));
const PLACES = [...titlesOf(en).keys()];
const untranslated = CHAPTERS.filter(({ key }) => de[key] === null).flatMap(({ sections }) => sections.map(({ id }) => id));

const page = (options: ContextOptions = {}, asked?: string): string => userGuidePage(context({ user: {}, ...options }), { texts, version: '1.2.3' }, asked).toString();
const articleOf = (whole: string): string => /<article id="guide-text"[\s\S]*?<\/article>/.exec(whole)![0];
const contentsOf = (whole: string): string => /<nav id="guide-contents"[\s\S]*?<\/nav>/.exec(whole)![0];
const sectionOf = (whole: string, id: string): string => new RegExp(`<section id="${id}"[\\s\\S]*?</section>`).exec(whole)![0];
const ids = (markup: string): string[] => [...markup.matchAll(/<[a-z][^>]*? id="([^"]+)"/g)].map(([, id]) => id!);

test('the page equals the recorded one but for the text and the contents, which are cut out of the record', () => {
    const keys = Object.keys(records).filter((k) => k.startsWith('user-guide|') && records[k]!.fingerprint !== undefined);
    assert.equal(keys.length, 4);
    for (const key of keys) {
        const [, identity, lang] = key.split('|') as [string, string, string];
        const recorded = records[key]!.fingerprint as FingerprintRecord & { page: { user: { menu: string; name: string }; returnUrl: string } };
        const whole = page({ lang, user: { displayName: recorded.page.user.menu, name: recorded.page.user.name }, roles: [identity === 'admin' ? 'Admin' : 'Staff'], returnUrl: recorded.page.returnUrl });
        assert.deepEqual(fingerprintLib.fingerprint(whole).record, recorded, key);
    }
});

test('every section and part is on the page once, in the order of the list, and in the contents and the select', () => {
    for (const lang of ['en', 'de']) {
        const whole = page({ lang }), article = articleOf(whole), contents = contentsOf(whole);
        assert.deepEqual([...article.matchAll(/<section id="([^"]+)"/g)].map(([, id]) => id), SECTIONS.map(({ id }) => id), lang);
        assert.deepEqual(ids(article).filter((id) => !id.startsWith('guide-')), PLACES);
        const all = ids(whole.replace(/<script\b[\s\S]*?<\/script>/g, ''));
        assert.deepEqual(all.filter((id, i) => all.indexOf(id) !== i), []);
        assert.deepEqual([...contents.matchAll(/<a href="#([^"]+)"/g)].map(([, id]) => id), SECTIONS.map(({ id }) => id));
        assert.deepEqual([...contents.matchAll(/<option value="([^"]+)"/g)].map(([, id]) => id), SECTIONS.map(({ id }) => id));
        assert.equal([...contents.matchAll(/<optgroup /g)].length, CHAPTERS.length);
        // Every link in the text leads to a place of the page
        assert.deepEqual([...article.matchAll(/href="#([^"]+)"/g)].map(([, id]) => id!).filter((id) => !PLACES.includes(id)), []);
        // The contract test cuts from the article to its end: there is no other one inside
        assert.equal([...whole.matchAll(/<article\b/g)].length, 1);
    }
});

test('it opens in the language of the app; ?lang= changes the guide only, and an unknown one counts as none', () => {
    const look = (whole: string) => ({ app: /<html lang="(\w+)"/.exec(whole)![1], title: /<title>([^<]*)/.exec(whole)![1], guide: /<article id="guide-text"[^>]* lang="(\w+)"/.exec(whole)![1],
        contents: /<nav id="guide-contents"[^>]* aria-label="([^"]+)"/.exec(whole)![1], h1: /<h1>([^<]*)/.exec(articleOf(whole))![1], lead: articleOf(whole).includes(LEAD.de),
        other: /<a href="([^"]+)" id="guide-language"[^>]* lang="(\w+)" hreflang="(\w+)">/.exec(whole)!.slice(1).join(' '), print: /<button type="button" id="guide-print"[^>]*>.*?([^<>]+)<\/button>/.exec(whole)![1] });
    const german = { app: 'de', title: 'Handbuch - ItemLogistics', guide: 'de', contents: 'Inhalt', h1: 'Handbuch', lead: true, other: '/UserGuide?lang=en en en', print: 'Handbuch drucken' };
    const english = { app: 'en', title: 'User Guide - ItemLogistics', guide: 'en', contents: 'Contents', h1: 'User Guide', lead: false, other: '/UserGuide?lang=de de de', print: 'Print the guide' };
    for (const asked of [undefined, 'de', 'xx', '', 'DE', 'toString', '__proto__']) assert.deepEqual(look(page({ lang: 'de' }, asked)), german, String(asked));
    for (const asked of [undefined, 'en', 'xx']) assert.deepEqual(look(page({ lang: 'en' }, asked)), english, String(asked));
    // From the other language the link leads back to the plain address
    assert.deepEqual(look(page({ lang: 'de' }, 'en')), { ...english, app: 'de', title: german.title, other: '/UserGuide de de' });
    assert.deepEqual(look(page({ lang: 'en' }, 'de')), { ...german, app: 'en', title: english.title, other: '/UserGuide en en' });
    // The names of the buttons are those of the guide's language
    assert.match(sectionOf(page({ lang: 'de' }, 'en'), 'checkout'), /<b class="il-word">Check Out<\/b>/);
    assert.match(sectionOf(page({ lang: 'en' }, 'de'), 'checkout'), /<b class="il-word">Ausleihen<\/b>/);
});

test('a section without a German text is the English one, marked as English, with a note in German', () => {
    const whole = page({ lang: 'de', modules: allOn() });
    for (const { id } of SECTIONS) {
        const section = sectionOf(whole, id), waiting = untranslated.includes(id);
        assert.equal(/^<section [^>]*lang="en"/.test(section), waiting, id);
        assert.equal(section.includes('<p class="guide-foreign" lang="de">Dieser Abschnitt ist noch nicht übersetzt.</p>'), waiting, id);
    }
    assert.doesNotMatch(page({ lang: 'en' }), /guide-foreign|<section [^>]*lang=/);
    const titles = new Map(sectionsOf(en).map(({ id, text }) => [id, text.title]));
    for (const id of untranslated) assert.ok(sectionOf(whole, id).includes(`<h2>${titles.get(id)!.replaceAll('&', '&amp;')}</h2>`), id);
});

test('a module that is off: its sections stay, with a note first and a mark in the contents, and no other one has it', () => {
    const marked = (whole: string): string[] => SECTIONS.map(({ id }) => id).filter((id) => new RegExp(`<a href="#${id}"(?:(?!</a>)[\\s\\S])*<small>Disabled</small>`).test(contentsOf(whole)));
    const chosen = (whole: string): string[] => [...contentsOf(whole).matchAll(/<option value="([^"]+)">[^<]*\(Disabled\)<\/option>/g)].map(([, id]) => id!);
    const noted = (whole: string): string[] => SECTIONS.map(({ id }) => id).filter((id) => /<div class="guide-body"><div><div class="il-note">/.test(sectionOf(whole, id)));
    assert.deepEqual([marked(page()), chosen(page()), noted(page())], [[], [], []]);
    for (const { key, name } of MODULES) {
        const whole = page({ modules: allOn(key) }), want = SECTIONS.filter(({ modules = [] }) => (modules as readonly string[]).includes(key)).map(({ id }) => id);
        assert.deepEqual([marked(whole), chosen(whole), noted(whole)], [want, want, want], key);
        for (const id of want) assert.ok(sectionOf(whole, id).includes(`The ${name.replaceAll('&', '&amp;')} module is disabled. An administrator can enable the module. <a href="#modules">`), `${key} ${id}`);
    }
    // The barcode sheet needs two modules: the note names the first one that is off
    const both = sectionOf(page({ modules: { ...allOn('labels'), reports: false } }), 'labels');
    assert.equal([...both.matchAll(/module is disabled/g)].length, 1);
    assert.ok(both.includes(`The ${MODULES.find(({ key }) => key === 'labels')!.name} module is disabled.`));
    // In the language of the guide
    assert.match(sectionOf(page({ lang: 'en', modules: allOn('kits') }, 'de'), 'kits'), /Das Modul „[^“]+“ ist deaktiviert\. Ein Administrator kann das Modul aktivieren\./);
});

test('every role reads the same guide', () => {
    const [admin, ...others] = ROLES.map((role) => page({ roles: [role] })).map((whole) => articleOf(whole) + contentsOf(whole));
    for (const other of others) assert.equal(other, admin);
});

test('the first line on paper has the name, the title and the version', () => {
    assert.match(page({ lang: 'de' }), /<article id="guide-text"[^>]*>\s*<div class="print-title">ItemLogistics - Handbuch - v1\.2\.3<\/div>/);
});

test('the language links of the app come back without ?lang= and with everything else as it was', () => {
    for (const [typed, kept] of [['/UserGuide?lang=en', '/UserGuide'], ['/UserGuide', '/UserGuide'], ['/UserGuide?q=zz', '/UserGuide?q=zz'], ['/UserGuide?lang=en&q=zz', '/UserGuide?q=zz'],
        ['/UserGuide?q=a%26lang%3Den&LANG=de&x', '/UserGuide?q=a%26lang%3Den&x'], ['/UserGuide?l%61ng=en', '/UserGuide'], ['/UserGuide?language=en', '/UserGuide?language=en'],
        ['/UserGuide/Index?lang=en', '/UserGuide/Index'], ['/UserGuide/Index?q=%25', '/UserGuide/Index?q=%25']] as const) {
        assert.equal(withoutLang(encodeURIComponent(typed)), encodeURIComponent(kept), typed);
        assert.ok(page({ lang: 'de', returnUrl: encodeURIComponent(typed) }, 'en').includes(`href="/language/en?returnUrl=${encodeURIComponent(kept)}"`), typed);
    }
});

function request(path: string, values: { lang?: string; roles?: string | null; shell?: string | null } = {}) {
    const h: Record<string, string> = { [KEY_HEADER]: KEY, [CULTURE_HEADER]: values.lang ?? 'en' };
    if (values.roles !== null) h[ROLES_HEADER] = values.roles ?? 'Viewer';
    if (values.shell !== null) h[SHELL_HEADER] = values.shell ?? encodeShell(shell({ user: {}, path, returnUrl: encodeURIComponent(path) }));
    return new Request(`http://node${path}`, { headers: h });
}

test('GET /UserGuide: the page for every role with the token\'s headers, as recorded for a viewer', async (t) => {
    const app = createApp(KEY, texts, () => {}, { assets, db: dbAccess(signinDb(t)), host: { ...NO_HOST, app: { ...NO_HOST.app, version: '7.8.9' } } });
    const res = await app.request(request('/UserGuide', { lang: 'de' }));
    assert.equal(res.status, 200);
    const recorded = headers['user-guide|viewer|de']!;
    assert.deepEqual([...res.headers.keys()].sort(), ownHeaders(recorded.names));
    assert.deepEqual([res.headers.get('cache-control'), res.headers.get('pragma'), res.headers.get('x-frame-options'), res.headers.get('content-type')],
        [recorded.cacheControl, 'no-cache', 'SAMEORIGIN', 'text/html; charset=utf-8']);
    const whole = await res.text();
    assert.match(whole, /<link rel="stylesheet" href="\/css\/guide\.css\?v=[\w-]{43}" \/>/);
    assert.match(whole, /<script src="\/js\/guide\.js\?v=[\w-]{43}"><\/script>/);
    assert.match(whole, /ItemLogistics - Handbuch - v7\.8\.9/);
    assert.doesNotMatch(whole, /<iframe|\/guide\//);
    for (const roles of ROLES) assert.equal((await app.request(request('/UserGuide', { roles }))).status, 200, roles);
    const english = await (await app.request(request('/UserGuide?LANG=en&lang=de', { lang: 'de' }))).text();
    assert.match(english, /<html lang="de"[\s\S]*<article id="guide-text"[^>]* lang="en"/);
    assert.match(english, /href="\/language\/en\?returnUrl=%2FUserGuide"/);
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
        if (path === '/js/guide.js') throw new Error('broken');
        return assets.asset(path);
    } };
    const app = createApp(KEY, texts, (level, msg, fields = {}) => lines.push(`${level} ${msg} ${String(fields['method'])} ${String(fields['path'])}`),
        { assets: failing, db: dbAccess(signinDb(t)) });
    const res = await app.request(request('/UserGuide', { lang: 'de' }));
    assert.equal(res.status, 500);
    assert.deepEqual([res.headers.get('content-type'), res.headers.get('cache-control'), res.headers.get('x-frame-options')],
        ['text/html; charset=utf-8', 'no-cache,no-store', 'SAMEORIGIN']);
    const whole = await res.text();
    assert.match(whole, /<title>Fehler - ItemLogistics<\/title>/);
    assert.ok(whole.includes('id="app-wrapper"'));
    assert.doesNotMatch(whole, /guide-text/);
    const head = await app.request(new Request('http://node/UserGuide', { method: 'HEAD', headers: request('/UserGuide').headers }));
    assert.deepEqual([head.status, head.headers.get('content-type'), await head.text()], [500, 'text/html; charset=utf-8', '']);
    assert.deepEqual(lines, ['error request failed GET /UserGuide', 'error request failed HEAD /UserGuide']);
});
