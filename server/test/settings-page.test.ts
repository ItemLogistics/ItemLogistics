// The Settings page around its tabs (#65 step 11, modules/settings/{index,nav,tabs}.ts) against what the contract test recorded
// of the .NET app's page: the navigation for every role and tab, with its modules on and off, and the whole page where a
// visitor does not get the tab. Then the tab an address names, the two messages, what a tab is given, its scripts and
// many rows, the answers without a role, a user or a database, and the page in createApp.
import assert from 'node:assert/strict';
import { X509Certificate } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { Hono } from 'hono';
import { get } from '../src/db/db.ts';
import { MODULES } from '../src/modules/registry.ts';
import { NO_HOST, registerSettings, type SettingsTables } from '../src/modules/settings/index.ts';
import { TABS } from '../src/modules/settings/tabs.ts';
import type { Tab, View } from '../src/modules/settings/types.ts';
import { ASSETS } from '../src/pages/assets.ts';
import { html } from '../src/pages/html.ts';
import { signInParts } from '../src/signin/pages/login.ts';
import { accessTo, POSTGRES } from './any-db.ts';
import { contract, recorded } from './contract-records.ts';
import { assets, fingerprintLib, isBrowserScript, texts } from './pages-helpers.ts';
import { createApp, KEY_HEADER, ROLES_HEADER } from '../src/app.ts';
import { settingsApp, ZONES } from './settings-helpers.ts';
import { makeCa } from './tls-helpers.ts';

const READERS = { admin: 'Admin', manager: 'Manager', viewer: 'Viewer' } as const;
const LANGS = ['en', 'de'];
const ADMIN_TABS = ['general', 'users', 'network', 'certificates', 'publicview', 'database', 'notifications', 'modules'];
const WRITER_TABS = ['categories', 'tags', 'conditions', 'locations', 'numbers', 'vendors'];
const ALL = ['account', ...ADMIN_TABS, ...WRITER_TABS, 'info'];

interface Digest { readonly title: string; readonly h1: string[]; readonly nav: string[]; readonly tabs: string[]; readonly alerts: string[] }
const digest = (await contract('lib/digest.mjs')).htmlDigest as (html: string) => Digest;
const bodyOf = (area: string, key: string): Digest => (recorded(area, key) as unknown as { body: Digest }).body;
/** The addresses of the page's own tabs in a list, without the sections of the tab "modules" */
const pageTabs = (tabs: readonly string[]): string[] => tabs.filter((v) => /^\/Settings\?tab=\w+$/.test(v));
/** Only empty tabs: the page around them is what is compared */
const EMPTY: SettingsTables = { tabs: TABS.map(({ key, shown }) => ({ key, shown, body: () => html`` })), get: {}, post: {} };
const only = (tab: Partial<Tab> & Pick<Tab, 'body'>): SettingsTables => ({ tabs: [{ key: 'account', shown: () => true, ...tab }], get: {}, post: {} });

test('the tabs: all of them, each for the roles and modules Index.cshtml showed it to', () => {
    assert.deepEqual(TABS.map((tab) => tab.key), ALL);
    const visible = (role: string, modules: Record<string, boolean>): string[] =>
        TABS.filter((tab) => tab.shown({ id: 1, username: 'x', account: '1:1', roles: [role] }, modules)).map((tab) => tab.key);
    const on = { numbers: true, maintenance: true };
    assert.deepEqual(visible('Admin', on), ALL);
    assert.deepEqual(visible('Manager', on), ['account', ...WRITER_TABS, 'info']);
    assert.deepEqual(visible('Viewer', on), ['account', 'info']);
    assert.deepEqual(visible('Admin', { numbers: true }), ALL.filter((tab) => tab !== 'vendors'));
    assert.deepEqual(visible('Manager', { maintenance: true }), ['account', 'categories', 'tags', 'conditions', 'locations', 'vendors', 'info']);
    assert.deepEqual(visible('Admin', {}), ALL.filter((tab) => tab !== 'vendors' && tab !== 'numbers'));
});

test('the navigation of every tab for every role and language is the recorded one', async (t) => {
    // The contract test records it without the prepared orders (#454), the contracts (#461) and the software (#459), as in a new installation
    const { ask } = settingsApp(t, { tables: EMPTY, off: ['orders', 'services', 'software'] });
    for (const tab of ALL) for (const [identity, roles] of Object.entries(READERS)) for (const lang of LANGS) {
        const name = tab === 'account' ? 'smoke|settings' : `settings|settings-${tab}`;
        const [area, id] = name.split('|') as [string, string];
        const want = bodyOf(area, `${id}|${identity}|${lang}`);
        const query = tab === 'account' ? '' : `?tab=${tab}`;
        const page = await (await ask(query, { roles, lang, shell: { returnUrl: encodeURIComponent(`/Settings${query}`) } })).text();
        const got = digest(page);
        const label = `${tab} ${identity} ${lang}`;
        assert.deepEqual([got.title, got.h1, got.nav], [want.title, want.h1, want.nav], label);
        assert.deepEqual(pageTabs(got.tabs), pageTabs(want.tabs), label);
        // The tab itself is marked, in the select and in the side menu
        const marked = want.nav.includes(`/Settings?tab=${tab}`) ? [tab] : [];
        assert.deepEqual([...page.matchAll(/<option value="\/Settings\?tab=(\w+)" selected="selected">/g)].map((m) => m[1]), marked, label);
        assert.deepEqual([...page.matchAll(/<a href="\/Settings\?tab=(\w+)" class="nav-link il-line active" aria-current="page">/g)].map((m) => m[1]), marked, label);
    }
});

test('with a module off its tab is missing in the navigation, as recorded, and empty when it is asked for', async (t) => {
    for (const [module, tab] of [['numbers', 'numbers'], ['maintenance', 'vendors']] as const) {
        const { ask } = settingsApp(t, { tables: { ...EMPTY, tabs: [{ key: tab, shown: TABS.find((x) => x.key === tab)!.shown, body: () => html`<p>shown</p>` }] }, off: [module, 'orders', 'services', 'software'] });
        for (const [identity, roles] of Object.entries(READERS)) for (const lang of LANGS) {
            const want = bodyOf(`modules-off-${module}`, `settings/settings-${tab}|${identity}|${lang}|off:${module}`);
            const query = `?tab=${tab}`;
            const page = await (await ask(query, { roles, lang, shell: { returnUrl: encodeURIComponent(`/Settings${query}`) } })).text();
            assert.deepEqual([digest(page).nav, pageTabs(digest(page).tabs)], [want.nav, pageTabs(want.tabs)], `${tab} ${identity} ${lang}`);
            assert.ok(!page.includes('<p>shown</p>'));
        }
    }
});

test('a tab the visitor does not get: a sentence in its place, and the whole page equals the recorded one', async (t) => {
    const { ask } = settingsApp(t);
    const cases = [...ADMIN_TABS.map((tab) => ['manager', tab] as const), ...[...ADMIN_TABS, ...WRITER_TABS].map((tab) => ['viewer', tab] as const)];
    for (const [identity, tab] of cases) for (const lang of LANGS) {
        const res = await ask(`?tab=${tab}`, { roles: READERS[identity], lang });
        assert.equal(res.status, 200);
        const { record } = fingerprintLib.fingerprint(await res.text());
        assert.equal(record.body, recorded('fingerprints', `settings-${tab}|${identity}|${lang}`).fingerprint!.body, `${tab} ${identity} ${lang}`);
    }
});

test('?tab=: the first value, compared exactly; without it the first tab, an empty or unknown one shows none', async (t) => {
    const shown = { tabs: ALL.map((key) => ({ key, shown: () => true, body: () => html`<p>tab ${key}</p>` })), get: {}, post: {} };
    const { ask } = settingsApp(t, { tables: shown });
    const tabOf = async (query: string, form?: Record<string, string>) => (await (await ask(query, form === undefined ? {} : { form })).text()).match(/<p>tab (\w+)<\/p>/)?.[1] ?? null;
    for (const [query, tab] of [['', 'account'], ['?tab=users', 'users'], ['?TAB=users', 'users'], ['?tab=users&tab=info', 'users'], ['?tab=Users', null], ['?tab=', null],
        ['?tab=%20', null], ['?tab=nope', null], ['?tab=__proto__', null], ['?handler=Nope&tab=info', 'info'], ['?handler=&tab=info', 'info']] as const)
        assert.equal(await tabOf(query), tab, query);
    // Where there is no tab a sentence says so, and the choice on a phone shows none as chosen
    for (const [query, none] of [['?tab=nope', true], ['?tab=users', false]] as const) {
        const page = await (await ask(query)).text();
        assert.deepEqual([page.includes('There is nothing to set here.'), page.includes('<option value="" selected disabled hidden></option>')], [none, none], query);
    }
    // A POST that names no handler: the page with the first tab, whatever its address says
    for (const query of ['', '?tab=users', '?handler=Nope&tab=users&success=x', '?handler=nope&handler=AddTag']) assert.equal(await tabOf(query, { a: '1' }), 'account', query);
    assert.ok(!(await (await ask('?handler=Nope&success=x', { form: {} })).text()).includes('alert-success'));
});

test('the two messages of the address are shown as text, never as markup', async (t) => {
    const { ask } = settingsApp(t, { tables: EMPTY });
    const alerts = async (query: string) => {
        const page = await (await ask(`?tab=nope${query}`)).text();
        return [...page.matchAll(/<div class="alert alert-(\w+) alert-dismissible fade show">\s*<i class="bi [\w-]+" aria-hidden="true"><\/i>([\s\S]*?)\s*<button/g)].map((m) => [m[1], m[2]]);
    };
    const text = '<b onclick="x()">it\'s & done</b>';
    const escaped = '&lt;b onclick=&quot;x()&quot;&gt;it&#39;s &amp; done&lt;/b&gt;';
    assert.deepEqual(await alerts(`&success=${encodeURIComponent(text)}`), [['success', escaped]]);
    assert.deepEqual(await alerts(`&error=${encodeURIComponent(text)}`), [['danger', escaped]]);
    assert.deepEqual(await alerts('&error=no&success=yes&success=other'), [['success', 'yes'], ['danger', 'no']]);
    assert.deepEqual(await alerts('&success=&error=%20'), []);
});

test('the headers of the page; HEAD gives them without a body', async (t) => {
    const { ask } = settingsApp(t);
    const head = (res: Response) => ['content-type', 'cache-control', 'pragma', 'x-frame-options'].map((name) => res.headers.get(name));
    const page = await ask('');
    assert.deepEqual([page.status, ...head(page)], [200, 'text/html; charset=utf-8', 'no-cache, no-store', 'no-cache', 'SAMEORIGIN']);
    const res = await ask('', { method: 'HEAD' });
    assert.deepEqual([res.status, ...head(res), await res.text()], [200, ...head(page), '']);
});

test('a tab gets the section, the visitor, one read of the database and the clock; it may answer later and in pieces', async (t) => {
    const views: View[] = [];
    const rows = 1_200;
    const { ask } = settingsApp(t, { tables: only({
        body: async (v) => {
            views.push(v);
            await new Promise((resolve) => setImmediate(resolve));
            const { name } = get(v.db, 'SELECT Username AS name FROM Users WHERE Id = 1') as { name: string };
            // With PostgreSQL a statement that fails ends the transaction of the page, unless it is in a savepoint
            v.db.postgres?.own('SAVEPOINT "Try"').run();
            assert.throws(() => v.db.prepare("DELETE FROM Users").run(), POSTGRES ? /in a read-only transaction/ : /readonly/);
            v.db.postgres?.own('ROLLBACK TO "Try"').run();
            return Array.from({ length: rows }, (_, i) => html`<i>${name} ${i}</i>`);
        },
        scripts: ['/js/notifications.js', '/lib/qrcode/qrcode.js'],
    }) });
    const res = await ask('?section=cost&section=api', { roles: 'Manager', user: { id: 7, username: 'max', account: '7:3' } });
    const page = await res.text();
    assert.equal([...page.matchAll(/<i>alex \d+<\/i>/g)].length, rows);
    assert.equal(Number(res.headers.get('content-length')), Buffer.byteLength(page));
    assert.deepEqual([views[0]!.section, views[0]!.visitor], ['cost', { id: 7, username: 'max', account: '7:3', roles: ['Manager'] }]);
    assert.ok(views[0]!.raw !== null);
    assert.throws(() => get(views[0]!.db, 'SELECT 1 AS n'), /database is not open/, 'closed again');
    const own = [...page.slice(page.lastIndexOf('/js/scanner.js')).matchAll(/<script src="([^"]+)"><\/script>/g)].map((m) => m[1]);
    assert.deepEqual(own, [assets.asset('/js/notifications.js'), '/lib/qrcode/qrcode.js']);
    await ask('?section=');
    assert.equal(views[1]!.section, null);
});

test('scripts that depend on the section; a script nobody listed is a mistake and no page', async (t) => {
    const { ask } = settingsApp(t, { tables: only({ body: () => html``, scripts: (v) => (v.section === 'cost' ? ['/js/notifications.js'] : []) }) });
    assert.ok((await (await ask('?section=cost')).text()).includes('/js/notifications.js?v='));
    assert.ok(!(await (await ask('?section=api')).text()).includes('/js/notifications.js'));
    const wrong = settingsApp(t, { tables: only({ body: () => html``, scripts: ['/js/nobody.js' as '/js/site.js'] }) });
    const res = await wrong.ask();
    assert.equal(res.status, 500);
    assert.ok((await res.text()).includes('Something went wrong'));
});

test('403 for Staff and without a sign-in, 503 without a readable user or a database', async (t) => {
    const { ask, request } = settingsApp(t);
    const EMPTY_BODY = (status: number) => [status, ''];
    for (const method of ['GET', 'POST']) {
        const status = async (a: Parameters<typeof ask>[1]) => {
            const res = await ask('?handler=ChangePassword', { method, ...a });
            return [res.status, await res.text()];
        };
        assert.deepEqual(await status({ roles: 'Staff' }), EMPTY_BODY(403), method);
        assert.deepEqual(await status({ roles: null }), EMPTY_BODY(403), method);
        assert.deepEqual(await status({ user: null }), EMPTY_BODY(503), method);
    }
    const none = new Hono(), log = () => {};
    registerSettings(none, { texts, assets, db: null, sessions: null, signIn: signInParts(log), zones: ZONES, app: NO_HOST.app, host: NO_HOST, log, now: Date.now });
    assert.equal((await none.request(request('', { headers: { [ROLES_HEADER]: 'Admin' } }))).status, 503);
});

test('createApp serves the page, with the host it was given', async (t) => {
    const { file, request } = settingsApp(t);
    const key = 'settings-test-'.padEnd(43, 'k');
    let asked = 0;
    const host = { ...NO_HOST, get app() { asked++; return NO_HOST.app; } };
    const app = createApp(key, texts, () => {}, { db: accessTo(file), assets, host });
    assert.equal((await app.request(request('', { headers: { [KEY_HEADER]: key } }))).status, 200);
    assert.ok(asked > 0);
});

// From tests/scripts/scripts.test.mjs, which read the Razor views
test('every script of a tab is a file with a version, none is inline, and every settings-*.js belongs to a tab', async (t) => {
    // Where updates can be installed, "App Info" has one more, and so has "Certificates" with a certificate for the devices
    const ca = new X509Certificate(makeCa().cert);
    const { ask } = settingsApp(t, { host: { ...NO_HOST, updates: () => 'ready', https: { mode: 'manual', chain: () => [ca] }, ca: () => ca } });
    const files = new Set<string>();
    for (const roles of Object.values(READERS)) for (const tab of ALL) for (const { key } of tab === 'modules' ? MODULES : [{ key: '' }]) {
        const query = `?tab=${tab}${key === '' ? '' : `&section=${key}`}`;
        const page = await (await ask(query, { roles })).text();
        for (const [, attributes, inline] of page.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)) {
            const label = `${query} ${roles}: <script${attributes}>`;
            if (/ type="application\/json"/.test(attributes!)) continue;
            const src = attributes!.match(/^ src="(\/[^"?]+)(?:\?v=[^"]+)?"(?: data-\w+="[^"]*")*$/)?.[1];
            assert.ok(src !== undefined && inline === '', label);
            if (src.startsWith('/js/')) assert.match(attributes!, /^ src="[^"?]+\?v=[^"]+"/, label);
            if (src.startsWith('/js/settings-')) files.add(src.slice('/js/'.length));
        }
    }
    // With PostgreSQL there is no backup to send or to get here
    assert.deepEqual([...files].sort(), ASSETS.filter((a) => a.startsWith('/js/settings-') && !(POSTGRES && a === '/js/settings-database.js')).map((a) => a.slice('/js/'.length)).sort());
});

test('no file of a tab imports the tables that import it', () => {
    const folder = new URL('../src/modules/', import.meta.url);
    const files = readdirSync(folder, { recursive: true, encoding: 'utf8' }).filter((name) => name.endsWith('.ts') && !isBrowserScript(`modules/${name}`));
    const tables = files.filter((name) => (name.startsWith('settings/') ? /from '\.\/(tabs|handlers|index)\.ts'/ : /from '[./]+\/settings\/(tabs|handlers|index)\.ts'/)
        .test(readFileSync(new URL(name, folder), 'utf8')));
    assert.deepEqual(tables, ['settings/index.ts']);
});
