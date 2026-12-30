// browser/pages.json says which scripts a page loads, for the check of their types (browser/typecheck.mjs). Here the pages are
// written as the server writes them, and what they link must be what the lists say: for an admin with all modules on, for the
// frame also with each module off alone, all of them off, and for a viewer. Every other role and state of the modules loads a
// part of the list of its page, in the same order.
import assert from 'node:assert/strict';
import { X509Certificate } from 'node:crypto';
import { test, type TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';
import type { HostState } from '../src/hosting/host-state.ts';
import { clientsPage } from '../src/modules/clients/view.ts';
import { ordersPage } from '../src/modules/orders/view.ts';
import { servicesPage } from '../src/modules/services/view.ts';
import { softwarePage } from '../src/modules/software/view.ts';
import type { DashboardSummary } from '../src/modules/dashboard/summary.ts';
import { dashboardPage } from '../src/modules/dashboard/view/page.ts';
import { userGuidePage } from '../src/modules/guide/page.ts';
import { inventoryQuery, type InventoryList } from '../src/modules/inventory/data.ts';
import { inventoryFrame } from '../src/modules/inventory/view/page.ts';
import { publicPage } from '../src/modules/public-view/view.ts';
import { MODULES } from '../src/modules/registry.ts';
import { TABS as REPORTS } from '../src/modules/reports/tabs.ts';
import { reportQuery } from '../src/modules/reports/query.ts';
import { reportsFrame } from '../src/modules/reports/view/page.ts';
import { NO_HOST } from '../src/modules/settings/index.ts';
import { TABS as SETTINGS } from '../src/modules/settings/tabs.ts';
import { terminalPage } from '../src/modules/terminal/view.ts';
import { createApp, CULTURE_HEADER, KEY_HEADER, ROLES_HEADER } from '../src/app.ts';
import { ASSETS } from '../src/pages/assets.ts';
import { encodeShell, SHELL_HEADER } from '../src/pages/context.ts';
import { html, type Html } from '../src/pages/html.ts';
import { layout } from '../src/pages/layout/index.ts';
import { loginPage, setupPage } from '../src/signin/pages/views.ts';
import { accessTo, POSTGRES } from './any-db.ts';
import { allOn, assets, context, shell, texts, type ContextOptions } from './pages-helpers.ts';
import { reportDb, reusable } from './report-helpers.ts';
import { settingsApp, type Ask, type SettingsOptions } from './settings-helpers.ts';
import { NOW } from './signin-helpers.ts';
import { sql } from './step7-helpers.ts';
import { issue, makeCa } from './tls-helpers.ts';

interface Checker {
    pageLists(server: string): Map<string, string[]>;
    scriptSources(server: string): Map<string, string>;
}
const { pageLists, scriptSources } = (await import(new URL('../browser/typecheck.mjs', import.meta.url).href)) as Checker;
const SERVER = fileURLToPath(new URL('..', import.meta.url));
const LISTS = pageLists(SERVER);

const ROLES = ['Admin', 'Manager', 'Staff', 'Viewer'];
const ALL_OFF = Object.fromEntries(MODULES.map((m) => [m.key, false]));
const scriptsOf = (page: string): string[] => [...page.matchAll(/<script\b[^>]* src="\/js\/([\w-]+)\.js/g)].map((m) => m[1]!);
/** The lists a test has compared with a page; at the end none is left over. */
const seen = new Set<string>();
function same(page: string, name: string, label = name): void {
    assert.ok(LISTS.has(name), `${label}: pages.json has no "${name}"`);
    assert.deepEqual(scriptsOf(page), LISTS.get(name), `${label}: other scripts than "${name}" in pages.json`);
    seen.add(name);
}
/** Whether a page loads nothing but scripts of the list, in its order. */
function part(page: string, name: string, label: string): void {
    const scripts = scriptsOf(page);
    assert.ok(scripts.length > 0, label);
    assert.deepEqual(scripts, LISTS.get(name)!.filter((script) => scripts.includes(script)), `${label}: not a part of "${name}" in pages.json`);
}

// ── The frame ────────────────────────────────────────────────────────────

const frame = (options: ContextOptions): string => layout(context({ user: {}, ...options }), { title: 'T', active: null, body: html`` }).toString();

test('the frame: an admin with all modules on, with each one off, with all off, and a viewer', () => {
    same(frame({}), 'frame');
    same(frame({ roles: ['Viewer'] }), 'viewer');
    same(frame({ modules: ALL_OFF }), 'all-off');
    // A module without a script in the frame changes nothing there
    for (const { key } of MODULES) same(frame({ modules: allOn(key) }), LISTS.has(`no-${key}`) ? `no-${key}` : 'frame', `${key} off`);
    // The other way round: a list for a module that takes nothing away would be the frame twice
    for (const [name, list] of LISTS) if (name.startsWith('no-')) assert.ok(list.length < LISTS.get('frame')!.length && MODULES.some(({ key }) => name === `no-${key}`), name);
});

// ── The pages ────────────────────────────────────────────────────────────

const NONE = { count: 0, rows: [] };
const SUMMARY = { totalItems: 0, totalQuantity: 0, checkedOutCount: 0, inCheckCount: 0, settledCount: 0, installedCount: 0, setAsideCount: 0, orders: NONE, software: NONE, overdue: NONE, inCheck: NONE, expiring: NONE,
    maintenance: NONE, lowStock: NONE, otherOut: NONE, lost: NONE, items: { free: 0, out: 0, lost: 0 }, activity: [] } as DashboardSummary;
const NOTICE = { id: 'a'.repeat(32), tone: 'ok', text: 'done' } as unknown as NonNullable<Parameters<typeof dashboardPage>[3]>;
const isWriter = (o: ContextOptions): boolean => o.roles === undefined || o.roles.some((role) => ['Admin', 'Manager'].includes(role));
const signed = (o: ContextOptions) => context({ user: {}, ...o });

/** The pages of a signed-in visitor by the name of their list, as far as they need no database. */
const PAGES: Readonly<Record<string, (o: ContextOptions) => Html>> = {
    inventory: (o) => inventoryFrame(signed(o), { canWrite: isWriter(o), query: inventoryQuery('/Inventory'), list: {} as InventoryList })(html``),
    clients: (o) => clientsPage(signed(o), { canManage: isWriter(o), query: null, count: 0, open: null, services: false, mapLinks: true, templates: [], imported: null, problem: null }, html``),
    'clients-services': (o) => clientsPage(signed(o), { canManage: isWriter(o), query: null, count: 0, open: null, services: true, mapLinks: true, templates: [], imported: null, problem: null }, html``),
    services: (o) => servicesPage(signed({ services: '', ...o }), { query: null, show: 'current', client: null, today: '2026-12-26', count: 0, canManage: isWriter(o), canAssign: o.roles?.includes('Viewer') !== true, names: [], open: null, add: false }, html``),
    software: (o) => softwarePage(signed(o), { query: null, kind: 'all', show: 'current', count: 0, isEmpty: true, isAnywhere: false, canManage: isWriter(o), canPut: o.roles?.includes('Viewer') !== true, open: null, add: null }, html``),
    orders: (o) => ordersPage(signed(o), { ended: false, today: '2026-12-26', count: 0, open: null, canBook: o.roles?.includes('Viewer') !== true, locations: [] }, html``),
    dashboard: (o) => dashboardPage(signed(o), SUMMARY, '2026-12-26'),
    'dashboard-notice': (o) => dashboardPage(signed(o), SUMMARY, '2026-12-26', NOTICE),
    guide: (o) => userGuidePage(signed(o), { texts, version: '1' }),
    terminal: (o) => terminalPage(signed(o)),
};

test('the pages: an admin with all modules on loads the list of the page, everybody else a part of it', () => {
    for (const [name, page] of Object.entries(PAGES)) {
        same(page({}).toString(), name);
        for (const lang of ['en', 'de']) for (const role of ROLES) for (const modules of [allOn(), ALL_OFF, ...MODULES.map(({ key }) => allOn(key))])
            part(page({ lang, roles: [role], modules }).toString(), name, `${name} ${lang} ${role} ${JSON.stringify(modules)}`);
    }
    same(PAGES['inventory']!({ modules: allOn('lookup') }).toString(), 'inventory-no-lookup');
    // While the module is off nothing can be set aside, and a Viewer books nothing
    same(PAGES['orders']!({ modules: allOn('orders') }).toString(), 'orders-off');
    for (const name of ['orders', 'services', 'software']) same(PAGES[name]!({ roles: ['Viewer'] }).toString(), `${name}-viewer`);
    same(PAGES['terminal']!({ modules: allOn('machines') }).toString(), 'terminal-no-machines');
    same(PAGES['terminal']!({ modules: allOn('services') }).toString(), 'terminal-no-services');
    same(PAGES['terminal']!({ modules: allOn('software') }).toString(), 'terminal-no-software');
    same(PAGES['terminal']!({ modules: allOn('scan-views') }).toString(), 'terminal-no-scan-views');
    same(PAGES['terminal']!({ modules: allOn('seals') }).toString(), 'terminal-no-seals');
});

test('the pages without a sign-in: the public view, the login and the first setup; the others load a part of the login', () => {
    const none = { value: null, error: null }, visitor = context();
    for (const list of [null, []]) same(publicPage(visitor, list, new Date(0)).toString(), 'public');
    same(loginPage(visitor, { success: null, returnUrl: null, forgotLink: false, token: 't' }).toString(), 'login');
    same(setupPage(visitor, { error: null, firstName: none, lastName: none, username: none, email: none, password: none, confirm: none, zones: [], zone: null, antiforgery: 't' }).toString(), 'setup');
    part(layout(visitor, { title: 'T', active: null, body: html`` }).toString(), 'login', 'a page of the layout without a sign-in');
});

test('the reports: the list of the tab that is open', async (t) => {
    const gates = { roles: ['Admin'], modules: allOn(), reconcile: true, conditions: [], services: false, software: true };
    const listOf = (tab: string): string => (LISTS.has(`reports-${tab}`) ? `reports-${tab}` : 'reports');
    // The labels bring their scripts with their content, so that tab is asked for at the server
    const seed = reportDb(t), KEY = 'browser-pages-'.padEnd(43, 'k');
    const app = createApp(KEY, texts, () => {}, { assets, db: accessTo(seed.file), now: () => NOW });
    const ask = async (role: string): Promise<string> => (await app.request(new Request('http://node/Reports?tab=barcodes', { headers: {
        [KEY_HEADER]: KEY, [CULTURE_HEADER]: 'en', [ROLES_HEADER]: role, [SHELL_HEADER]: encodeShell(shell({ user: {}, path: '/Reports', returnUrl: '%2FReports' })) } }))).text();
    for (const { key } of MODULES) seed.run(`INSERT INTO AppSettings ("Key", "Value", UpdatedAt) VALUES ('module.${key}.enabled', 'true', '2026-01-01') ON CONFLICT ("Key") DO UPDATE SET "Value" = 'true'`);
    seed.add('InventoryItems', reusable('Drill', { Quantity: 1, SKU: 'D-1' }));    // the scripts are there with the first label
    same(await ask('Admin'), 'reports-barcodes');
    for (const role of ['Manager', 'Viewer']) part(await ask(role), 'reports-barcodes', `labels ${role}`);
    for (const { name } of REPORTS) {
        if (name === 'barcodes') continue;
        const page = (o: ContextOptions): string => reportsFrame(signed(o), reportQuery(`http://node/Reports?tab=${name}`, gates, '2026-12-26'))(html``).toString();
        same(page({}), listOf(name), `report ${name}`);
        for (const role of ['Manager', 'Viewer']) for (const modules of [allOn(), ALL_OFF]) part(page({ roles: [role], modules }), listOf(name), `report ${name} ${role}`);
    }
});

// ── The settings ─────────────────────────────────────────────────────────

const askSettings = async (t: TestContext, query: string, o: SettingsOptions = {}, ask: Ask = {}): Promise<string> => {
    const res = await settingsApp(t, o).ask(query, { shell: { https: true }, ...ask });
    assert.equal(res.status, 200, query);
    return res.text();
};

test('the settings: the list of the tab or the screen that is open', async (t) => {
    const { ask } = settingsApp(t), page = async (query: string, a: Ask = {}): Promise<string> => (await ask(query, a)).text();
    const queries = [...SETTINGS.filter(({ key }) => key !== 'certificates').map(({ key }) => [key, `?tab=${key}`] as const),
        ...MODULES.map(({ key }) => [`modules-${key}`, `?tab=modules&section=${key}`] as const)];
    for (const [key, query] of queries) {
        // With PostgreSQL there is no backup to send or to get here
        const name = LISTS.has(`settings-${key}`) && !(POSTGRES && key === 'database') ? `settings-${key}` : 'frame';
        same(await page(query), name, `settings ${key}`);
        for (const roles of ['Manager', 'Viewer']) part(await page(query, { roles }), name, `settings ${key} ${roles}`);
    }
});

test('the settings: "App Info" with an updater, and before the restart it needs', async (t) => {
    const hostOf = (state: 'ready' | 'restart'): HostState => ({ ...NO_HOST, app: { ...NO_HOST.app, supervised: true }, updates: () => state });
    same(await askSettings(t, '?tab=info', { host: hostOf('ready') }), 'settings-info-updater');
    same(await askSettings(t, '?tab=info', { host: hostOf('restart') }), 'settings-info-restart');
});

test('the settings: "Certificates" without HTTPS, with a certificate, and with names to choose from', async (t) => {
    const now = new Date(NOW), root = makeCa({ now }), chain = [new X509Certificate(issue(root, { now }).cert), new X509Certificate(root.cert)];
    const names = { local: true, names: { dns: ['inventar'], ips: [] }, caEnd: null, next: null, codes: [] };
    const host: HostState = { ...NO_HOST, https: { mode: 'manual', chain: () => chain }, ca: () => chain[1]! };
    same(await askSettings(t, '?tab=certificates'), 'frame', 'no HTTPS');
    same(await askSettings(t, '?tab=certificates', { host }), 'settings-certificates');
    same(await askSettings(t, '?tab=certificates', { host: { ...host, updates: () => 'ready', certificates: () => names } }), 'settings-certificates-names');
});

test('the settings: the mail server on a site run by a provider is not for every admin', async (t) => {
    const before = process.env['PROFESSIONAL_SERVICES_HOSTED'];
    process.env['PROFESSIONAL_SERVICES_HOSTED'] = 'true';
    t.after(() => { if (before === undefined) delete process.env['PROFESSIONAL_SERVICES_HOSTED']; else process.env['PROFESSIONAL_SERVICES_HOSTED'] = before; });
    const { file, ask } = settingsApp(t);
    sql(file, "INSERT INTO Users (Id, Username, PasswordHash, Role, IsActive, CreatedAt) VALUES (90, 'second', 'x', 0, 1, '2026-01-05 00:00:00')");
    same(await (await ask('?tab=modules&section=email', { user: { id: 90, username: 'second', account: '90:1' } })).text(), 'settings-modules-email-hosted');
});

// ── The lists ────────────────────────────────────────────────────────────

test('pages.json: every script is in a list, every name of a list is a script, and a page has each list', () => {
    const listed = new Set([...LISTS.values()].flat()), sources = scriptSources(SERVER);
    assert.deepEqual([...listed].sort(), [...sources.keys()].sort());
    assert.deepEqual([...listed].filter((name) => name !== 'sw').sort(), ASSETS.filter((path) => path.startsWith('/js/')).map((path) => path.slice('/js/'.length, -'.js'.length)).sort());
    for (const [page, list] of LISTS) assert.equal(new Set(list).size, list.length, `${page} has a script twice`);
    // The service worker is no page
    assert.deepEqual(LISTS.get('worker'), ['sw']);
    assert.deepEqual([...LISTS.keys()].filter((name) => !seen.has(name)).sort(), [...(POSTGRES ? ['settings-database'] : []), 'worker'], 'a list no page above has loaded');
});
