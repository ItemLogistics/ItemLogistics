// The modules in every combination that matters (#65 step 15a, #49): all on, all off, each alone off and each alone on, 42
// states. In each of them every page, every tab of Reports and Settings, every file and every other GET route is asked for, as
// Admin and Viewer, with all on and all off as all four roles, and the open ones without a sign-in:
//   - nothing fails (500) and nothing is logged as an error;
//   - a route, a file or a document of a module that is off is an empty 404, for a role without it 403 all the same; every other
//     answer has the status it has with all modules on. What answers otherwise is in EXPECTED, with its reason;
//     the backup, the one slow answer, is asked for with all on and all off only;
//   - each link, form, script and picture of a page leads to a file or to a route of the table whose module is on, and never
//     to a tab, a handler or a section of a module that is off;
//   - no answer and no log line holds a stored secret, the key of the Public API or the token of the sign-in (secretsOf).
// The answers themselves are in tests/contract (modules.md), what the scripts of a page ask for with all modules off in
// tests/e2e/t-modules-off.mjs.
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { SERVER } from '../src/audit/who.ts';
import { createApp, CULTURE_HEADER, KEY_HEADER, ROLES_HEADER } from '../src/app.ts';
import { loadApiDocs, serveApiDocs } from '../src/front/api-docs.ts';
import { MODULES, type ModuleMap } from '../src/modules/registry.ts';
import { TABS as REPORT_TABS } from '../src/modules/reports/tabs.ts';
import { GET_HANDLERS } from '../src/modules/settings/handlers.ts';
import { TABS as SETTINGS_TABS } from '../src/modules/settings/tabs.ts';
import { encodeShell, SHELL_HEADER } from '../src/pages/context.ts';
import { ROUTES, type RouteEntry } from '../src/routes/table.ts';
import { createSessionStore } from '../src/signin/store.ts';
import { USER_HEADER } from '../src/visitor.ts';
import { accessTo, POSTGRES } from './any-db.ts';
import { ask as askStep } from './front-files.ts';
import { addressesIn, API_KEY, deadEnd, HANDLER_MODULES, matrixDb, NOW, pathOf, secretsOf } from './module-matrix-helpers.ts';
import { open } from './signin-helpers.ts';
import { allOn, assets, shell, texts } from './pages-helpers.ts';
import { ZONES } from './settings-helpers.ts';
import { sentAgo, sql } from './step7-helpers.ts';

const KEY = 'module-matrix-'.padEnd(43, 'k');
const ROLES = ['Admin', 'Manager', 'Staff', 'Viewer'] as const;
type Role = (typeof ROLES)[number] | null;
const KEYS = MODULES.map((m) => m.key);

interface State { readonly name: string; readonly modules: ModuleMap; readonly roles: readonly Role[] }
const state = (name: string, on: (key: string) => boolean, roles: readonly Role[] = ['Admin', 'Viewer', null]): State =>
    ({ name, modules: Object.fromEntries(KEYS.map((key) => [key, on(key)])), roles });
const ALL_ON = state('all on', () => true, [...ROLES, null]);
const STATES: readonly State[] = [
    state('all off', () => false, [...ROLES, null]),
    ...KEYS.map((key) => state(`${key} off`, (k) => k !== key)),
    ...KEYS.map((key) => state(`only ${key}`, (k) => k === key)),
];

interface Asked { readonly entry: RouteEntry; readonly target: string; readonly handler?: string }
const GET = ROUTES.filter((r) => r.method === 'GET');
/** Every GET route once, and its page with each tab, section and file. The steps of the front (extra) but the documents of the API answer nothing of a module. */
const ASKED: readonly Asked[] = GET.filter((r) => r.pattern !== '/.well-known/acme-challenge/{token}').flatMap((entry) => {
    const one = (query: string, handler?: string): Asked => ({ entry, target: pathOf(entry.pattern) + query, ...(handler === undefined ? {} : { handler }) });
    const files = (entry.handlers ?? []).map((name) => one(`?handler=${name}${name.endsWith('ItemsJson') ? '&id=1&location=Shelf' : ''}`, name));
    switch (entry.pattern) {
        case '/Reports': return [one(''), ...REPORT_TABS.map(({ name }) => one(`?tab=${name}`)), one('?tab=barcodes&show=locations'), one('?tab=barcodes&show=serials'), one('?tab=barcodes&show=seals'), one('?tab=lost&show=writtenoff'), ...files];
        case '/Settings': return [one(''), ...SETTINGS_TABS.map(({ key }) => one(`?tab=${key}`)), ...KEYS.map((key) => one(`?tab=modules&section=${key}`)), ...files];
        case '/Inventory': return [one(''), one('?open=3'), one('?q=Drill&category=1')];
        case '/Clients': return [one(''), one('?open=1')];
        case '/Orders': return [one(''), one('?open=1'), one('?show=ended')];
        case '/Services': return [one(''), one('?open=1'), one('?client=1&add=1'), one('?show=all')];
        case '/Software': return [one(''), one('?open=1'), one('?add=licence'), one('?show=all&q=a')];
        case '/api/orders': return [one(''), one('?show=ended')];
        case '/api/inventory/form-data': return [one(''), one('?item=1')];
        case '/api/inventory/status': return [one('?sku=TIES')];
        case '/api/inventory/search': return [one('?q=Drill')];
        case '/api/scan': return [one('?code=DRILL')];
        default: return [one('')];
    }
});

/** The status of what is no 200 with every module on, for a visitor whose role is right. */
const ON: Readonly<Record<string, number>> = {
    // Without HTTPS there is no certificate for the devices
    '/ca.crt': 404, '/ca.pem': 404, '/ca-new.crt': 404,
    '/language/de': 302, '/api/docs': 301,
    // A program on this computer has to show a key, and there are accounts already
    '/api/local/status': 403, '/Auth/Setup': 302,
    // Nothing here has a serial number
    '/api/seals/1': 404,
};
/** What a module that is off changes besides the routes that are off with it. */
const EXPECTED: readonly { readonly target: RegExp; readonly module: string; readonly status: number; readonly body?: string }[] = [
    { target: /^\/api\/v1\//, module: 'api', status: 404, body: 'API_DISABLED' }, // the key is checked first
    { target: /^\/api\/docs/, module: 'api', status: 404 },
    { target: /^\/Auth\/ForgotPassword$/, module: 'email', status: 302 }, // back to the sign-in page
];

const allowed = ({ roles }: RouteEntry, role: Role): boolean =>
    roles === null || (role !== null && (roles === '*' || roles.split(',').includes(role)));
/** The status with every module on. */
function usualStatus({ entry, target, handler }: Asked, role: Role): number {
    if (!allowed(entry, role)) return 403;
    if (entry.pattern === '/api/scan/move/{requestId}' && role === 'Viewer') return 403; // checked by the route itself
    // A handler of the Settings page the role may not use leads to the sign-in page
    if (entry.pattern === '/Settings' && handler !== undefined && !GET_HANDLERS[handler]!.roles.includes(role!)) return 302;
    // With PostgreSQL there is no backup to get here, and it leads to the page that says so
    if (POSTGRES && handler === 'DownloadBackup') return 302;
    // The file of the audit history is for an admin alone
    if (handler === 'ExportAuditCsv' && role !== 'Admin') return 403;
    return ON[target] ?? 200;
}
/** Whether the visitor asks for it: without a sign-in only what is open, as the front lets nothing else through. */
const asks = ({ entry }: Asked, role: Role): boolean => (role === null ? entry.roles === null : entry.roles !== null);

async function matrix(t: { after(fn: () => void): void }) {
    const { file } = matrixDb(t);
    const lines: string[] = [];
    const log = (level: string, msg: string, fields = {}): void => void lines.push(JSON.stringify({ level, msg, ...fields }));
    const access = accessTo(file);
    const sessions = createSessionStore(file, { now: () => NOW });
    const notify = { place: file, second: 1_000, outbound: 'loopback', now: () => NOW, log } as const;
    const app = createApp(KEY, texts, log, { assets, db: access, zones: ZONES, now: () => NOW, sessions, notify });
    const token = sessions.start({ userId: 1, username: 'alex', persistent: false, replaces: [] });
    assert.ok(token !== null);
    const cookie = `inv_session=${token}`, secrets = secretsOf(token);
    const docs = serveApiDocs(await loadApiDocs(fileURLToPath(new URL('../api-docs', import.meta.url)), () => assert.fail('a file of the API page is missing')), access);
    const db = open(file);
    t.after(() => db.close());
    const put = db.prepare(`INSERT INTO AppSettings ("Key", "Value", UpdatedAt) VALUES (?, ?, '2026-01-01 00:00:00')
        ON CONFLICT ("Key") DO UPDATE SET "Value" = excluded."Value"`);
    return {
        file, lines,
        leaks: (text: string): boolean => secrets.some((secret) => text.includes(secret)),
        turn: ({ modules }: State): void => { for (const key of KEYS) put.run(`module.${key}.enabled`, modules[key] === true ? 'true' : 'false'); },
        ask: async ({ target }: Asked, role: Role): Promise<Response> => {
            // The front answers the files of the API page itself
            const page = target.startsWith('/api/docs') ? await askStep(docs, target) : null;
            if (page !== null) return page;
            const headers: Record<string, string> = {
                [KEY_HEADER]: KEY, [CULTURE_HEADER]: 'en', ...sentAgo(), ...(target.startsWith('/api/v1/') ? { 'X-Api-Key': API_KEY } : {}),
                [SHELL_HEADER]: encodeShell(shell({ user: role === null ? null : {}, path: target.split('?')[0]!, returnUrl: encodeURIComponent(target) })),
            };
            if (role !== null) {
                headers['Cookie'] = cookie;
                headers[ROLES_HEADER] = role;
                headers[USER_HEADER] = Buffer.from(JSON.stringify({ id: 1, username: 'alex', account: '1:1' })).toString('base64url');
            }
            return app.request(new Request(`http://node${target}`, { headers }));
        },
    };
}

const isPage = (res: Response): boolean => (res.headers.get('content-type') ?? '').startsWith('text/html');

test('seven handlers belong to a module (the routes: module-off.test.ts)', () => {
    assert.deepEqual(HANDLER_MODULES, {
        ExportAuditCsv: 'audit', ExportJobsCsv: 'jobs', ExportPiecesCsv: 'asset-number', ExportSoftwareCsv: 'software', AddNumberTemplate: 'numbers', EditNumberTemplate: 'numbers', DeleteNumberTemplate: 'numbers',
    });
    const handlers = ROUTES.flatMap((r) => r.handlers ?? []);
    assert.deepEqual(Object.keys(HANDLER_MODULES).filter((name) => !handlers.includes(name)), []);
    assert.deepEqual([...Object.values(HANDLER_MODULES), ...EXPECTED.map((e) => e.module)].filter((key) => !KEYS.includes(key)), []);
});

test('every page, tab and GET route with all modules on, all off, each alone off and each alone on', async (t) => {
    const { lines, leaks, turn, ask } = await matrix(t);
    const problems: string[] = [];
    const seen = { answers: 0, pages: 0, addresses: 0 };
    for (const now of [ALL_ON, ...STATES]) {
        turn(now);
        const dead = new Map<string, string | null>();
        const off = (key: string | null | undefined): boolean => key != null && now.modules[key] !== true;
        for (const role of now.roles)
            for (const asked of ASKED.filter((a) => asks(a, role) && (a.handler !== 'DownloadBackup' || now.roles.length > 3))) {
                const { entry, target, handler } = asked;
                const at = `${now.name}, ${role ?? 'signed out'}: GET ${target}`;
                const res = await ask(asked, role);
                const body = await res.text();
                seen.answers++;
                if (leaks(body) && handler !== 'DownloadBackup') problems.push(`${at}: a stored secret`);
                let wanted = usualStatus(asked, role);
                const special = EXPECTED.find((e) => e.target.test(target) && off(e.module));
                const gone = allowed(entry, role) && (off(entry.module) || (wanted !== 403 && off(HANDLER_MODULES[handler ?? ''])));
                if (special !== undefined) wanted = special.status;
                else if (gone) wanted = 404;
                if (res.status !== wanted) problems.push(`${at}: ${res.status} instead of ${wanted}`);
                if (gone && (body !== '' || res.headers.get('content-type') !== null)) problems.push(`${at}: a 404 that is not empty`);
                if (special?.body !== undefined && !body.includes(special.body)) problems.push(`${at}: ${body.slice(0, 80)}`);
                // The API page is a document of its own, without a link into the app
                if (res.status !== 200 || !isPage(res) || entry.extra === true) continue;
                seen.pages++;
                for (const address of addressesIn(body)) {
                    seen.addresses++;
                    const name = `${address.method} ${new URL(address.target, `http://node${target}`).href}`;
                    if (!dead.has(name)) dead.set(name, deadEnd(address, target, now.modules));
                    if (dead.get(name) !== null) problems.push(`${at}: ${address.method} ${address.target}: ${dead.get(name)}`);
                }
            }
    }
    problems.push(...lines.filter((line) => line.includes('"level":"error"') || leaks(line)));
    assert.deepEqual([...new Set(problems)], []);
    t.diagnostic(JSON.stringify(seen));
    assert.ok(seen.answers > 4_000 && seen.pages > 1_500 && seen.addresses > 50_000, JSON.stringify(seen));
});

test('the Barcode Sheet and the links to it are there only while labels and reports are both on', async (t) => {
    const { turn, ask } = await matrix(t);
    const [sheet, reports, locations] = ['/Reports?tab=barcodes', '/Reports', '/Settings?tab=locations'].map((target) => ASKED.find((a) => a.target === target)!);
    for (const now of [ALL_ON, ...STATES]) {
        turn(now);
        const page = now.modules['reports'] === true, on = page && now.modules['labels'] === true;
        for (const role of ['Admin', 'Manager', 'Viewer'] as const) {
            const at = `${now.name}, ${role}`, res = await ask(sheet!, role), body = await res.text();
            // Without the module the tab asked for by its address is the first one, as for every other tab
            assert.deepEqual([res.status, body.includes('id="label-paper"'), body.includes('id="stock-tbody"')], [page ? 200 : 404, on, page && !on], at);
            assert.equal((await (await ask(reports!, role)).text()).includes('?tab=barcodes'), on, `${at}: the entry of the navigation`);
            // A viewer has no such tab
            assert.equal((await (await ask(locations!, role)).text()).includes('?tab=barcodes'), on && role !== 'Viewer', `${at}: the printer icon`);
        }
    }
});

/** Every answer for every role, without the token that each has of its own; the search index is made anew before, as its first answer says that it is not there. */
async function answersOf(file: Parameters<typeof accessTo>[0], ask: Awaited<ReturnType<typeof matrix>>['ask'], asked: readonly Asked[]): Promise<Map<string, string>> {
    await accessTo(file).write(SERVER, () => undefined);
    const all = new Map<string, string>();
    for (const role of [...ROLES, null]) for (const one of asked.filter((a) => asks(a, role))) {
        const res = await ask(one, role);
        all.set(`${role ?? 'signed out'} ${one.target}`, `${res.status} ${(await res.text()).replace(/(?<= value=")[\w-]{60,}(?=")/g, '')}`);
    }
    return all;
}
const differ = (a: Map<string, string>, b: Map<string, string>): string[] => [...a].filter(([at, text]) => b.get(at) !== text).map(([at]) => at);

test('the additional number of a piece is shown where its serial number is, and while its module is off every answer is as without one', async (t) => {
    const { file, turn, ask } = await matrix(t), NUMBER = 'ASSET-4711', PLACE = `UPDATE ItemUnits SET AssetNumber = '${NUMBER}', AssetKey = '${NUMBER}'`;
    sql(file, "INSERT INTO ItemUnits (InventoryItemId, SerialNumber, SerialKey, CreatedAt, LeftStock) SELECT Id, 'SN-1', 'SN-1', '2026-01-01 00:00:00', 0 FROM InventoryItems WHERE SKU = 'DRILL'");
    sql(file, 'UPDATE CheckoutRecords SET UnitId = (SELECT Id FROM ItemUnits) WHERE JobNumber = ?', 'J-1');
    const item = (target: string, pattern: string): Asked => ({ entry: GET.find((r) => r.pattern === pattern)!, target });
    const asked = [...ASKED.filter(({ handler }) => handler !== 'DownloadBackup'), item('/api/inventory/status/2?unit=1', '/api/inventory/status/{id:int}'), item('/api/inventory/item/2', '/api/inventory/item/{id:int}'),
        item('/api/inventory/units/2', '/api/inventory/units/{id:int}'),
        item('/api/inventory/item/2/audit', '/api/inventory/item/{id:int}/audit'), item('/api/scan?code=SN-1', '/api/scan'), item(`/api/scan?code=${NUMBER}`, '/api/scan'),
        item(`/api/inventory/search?q=${NUMBER}`, '/api/inventory/search'), item(`/api/search/items?q=${NUMBER}`, '/api/search/items')];
    const answers = (): Promise<Map<string, string>> => answersOf(file, ask, asked);
    // Without the history, too: it grows by the files that are asked for here
    turn(state('all but it', (key) => key !== 'asset-number' && key !== 'audit'));
    await answers();    // the first use of the key is written down
    const without = await answers();
    assert.deepEqual(differ(without, await answers()), [], 'two answers to the same question are the same');
    sql(file, PLACE);
    assert.deepEqual(differ(without, await answers()), [], 'the module is off');
    turn(ALL_ON);
    const all = [...await answers()].filter(([at]) => !at.includes(NUMBER)), having = (what: string): string[] => all.filter(([, text]) => text.includes(what)).map(([at]) => at).sort();
    const shown = ['/Inventory', '/Inventory?open=3', '/api/inventory/status/2?unit=1', '/api/inventory/units/2', '/api/scan?code=SN-1', '/Reports?tab=pieces', '/Reports?handler=ExportPiecesCsv'];
    assert.deepEqual(having(NUMBER), ROLES.flatMap((role) => shown.filter((target) => role !== 'Staff' || !target.startsWith('/Reports')).map((target) => `${role} ${target}`)).sort());
    // These have the serial number alone: the lists of checkouts, their files and that of the inventory, and the labels
    assert.deepEqual([...new Set(having('SN-1').filter((at) => !having(NUMBER).includes(at)).map((at) => at.replace(/^\w+ /, '')))].sort(), ['/', '/Reports?handler=ExportCheckoutsCsv',
        '/Reports?handler=ExportCsv', '/Reports?handler=ExportJobsCsv', '/Reports?tab=barcodes&show=serials', '/Reports?tab=checkout', '/Reports?tab=jobs', '/api/clients/1/history',
        '/api/clients/1/history.csv', '/api/inventory/item/2', '/api/services/1']);
});

test('what a checkout belongs to (#461) shows nowhere while its module is off, and while there is no entry nothing but the way to the module is new', async (t) => {
    const { file, turn, ask } = await matrix(t), item = (target: string, pattern: string): Asked => ({ entry: GET.find((r) => r.pattern === pattern)!, target });
    const asked = [...ASKED.filter(({ handler, entry }) => handler !== 'DownloadBackup' && !/services/i.test(entry.pattern)), item('/api/inventory/status/2', '/api/inventory/status/{id:int}'), item('/api/inventory/status/5', '/api/inventory/status/{id:int}')];
    const link = (id: string): void => { for (const table of ['CheckoutRecords', 'KitCheckouts']) sql(file, `UPDATE ${table} SET ServiceId = ${id}`); };
    const answers = (on: boolean): Promise<Map<string, string>> => { turn(state('', (key) => key !== 'audit' && (on || key !== 'services'))); return answersOf(file, ask, asked); };
    link('NULL');
    await answers(false);
    const before = await answers(false);
    link('1');
    assert.deepEqual(differ(before, await answers(false)), [], 'the module is off');
    const named = differ(before, await answers(true)).filter((at) => /^Admin \/(api|$)/.test(at));
    assert.ok(named.includes('Admin /api/inventory/status/2') && named.includes('Admin /'), `with the module on it is there: ${named.join(' ')}`);
    sql(file, 'DELETE FROM ClientServices');
    const gone = await answers(true);
    link('NULL');
    const none = await answers(true);
    assert.deepEqual(differ(gone, none), [], 'an Id that leads nowhere counts as none');
    /** Without the link in the menu, what the scripts are told of the name, the scripts themselves, and the hidden selects. */
    const bare = (text: string): string => text.replace(/\s*<a\b[^>]*href="\/Services"[\s\S]*?<\/a>/g, '').replace(/,?"services":\{[^}]*\}/g, '').replace(/\s*<script src="\/js\/service-[^>]*><\/script>/g, '').replace(/\s*<div class="[^"]*" data-service-pick>[\s\S]*?<\/div>/g, '')
        .replace(/"services":(?:true|false)/g, '').replace(/\s+/g, ' ');
    const other = [...none].filter(([at, text]) => bare(text) !== bare(before.get(at)!)).map(([at]) => at.replace(/^\w+ (\/\w*).*/, '$1'));
    assert.deepEqual([...new Set(other)].sort(), ['/Settings', '/UserGuide'], 'the guide and the list of the modules');
});

test('software and licences (#459) show on their own page, on the overview and in a report: while their module is off nothing of them is there but the note about the stored licence keys at the backup, and while it is on nothing else but the way to it, its script, its name in the scan views and the tick at a category is new', async (t) => {
    const { file, turn, ask } = await matrix(t), asked = ASKED.filter(({ handler, entry }) => handler !== 'DownloadBackup' && !/software/i.test(entry.pattern));
    const answers = (on: boolean): Promise<Map<string, string>> => { turn(state('', (key) => key !== 'audit' && (on || key !== 'software'))); return answersOf(file, ask, asked); };
    sql(file, "INSERT INTO ItemUnits (InventoryItemId, SerialNumber, SerialKey, CreatedAt, LeftStock) SELECT Id, 'SN-1', 'SN-1', '2026-01-01 00:00:00', 0 FROM InventoryItems WHERE SKU = 'DRILL'");
    for (const id of [1, 2]) sql(file, "INSERT INTO DeviceSoftware (SoftwareId, UnitId, CreatedAt) VALUES (?, 1, '2026-01-01 00:00:00')", id);
    sql(file, 'UPDATE Categories SET HasSoftware = 1');
    await answers(false);
    const off = await answers(false), on = await answers(true);
    for (const table of ['DeviceSoftware', 'SoftwareEntries']) sql(file, `DELETE FROM ${table}`);
    sql(file, 'UPDATE Categories SET HasSoftware = NULL');
    const none = [await answers(false), await answers(true)] as const, inReports = (at: string): boolean => at.includes(' /Reports');
    assert.deepEqual([differ(off, none[0]), differ(on, none[1]).filter((at) => !inReports(at))], [['Admin /Settings?tab=database'], ['Admin /', 'Admin /Settings?tab=database', 'Admin /Settings?tab=categories', 'Manager /', 'Manager /Settings?tab=categories', 'Staff /', 'Viewer /']],
        'with entries as without, but for the tick, what is due and the note at the backup');
    const bare = (text: string): string => text.replace(/\s*<a\b[^>]*href="\/(?:Software|Reports\?tab=software)"[\s\S]*?<\/a>/g, '').replace(/\s*<option value="\/Reports\?tab=software">.*?<\/option>/g, '').replace(/\s*<script src="\/js\/unit-software\.js[^>]*><\/script>/g, '').replace(/\s*<button\b[^>]*data-view="parts"[\s\S]*?<\/button>/g, '').replace(/"software":(?:true|false)/g, '').replace(/\s+/g, ' ');
    const isOwn = (at: string): boolean => /tab=software|ExportSoftwareCsv/.test(at);
    const other = [...on].filter(([at, text]) => bare(text) !== bare(off.get(at)!)).map(([at]) => (isOwn(at) ? 'its report' : at === 'Admin /api/mail/notify' ? 'the box for its mail' : at.replace(/^\w+ (\/\w*).*/, '$1')));
    assert.deepEqual([...new Set(other)].sort(), ['/', '/Settings', '/UserGuide', 'its report', 'the box for its mail'], 'and the overview, the guide and the list of the modules');
    // Without an entry the reports are as while the module is off
    assert.deepEqual([...none[1]].filter(([at, text]) => inReports(at) && bare(text) !== bare(none[0].get(at)!)), []);
    assert.ok(![...none[1]].some(([at, text]) => inReports(at) && text.includes('tab=software')));
});

test('a seal (#460) is in the answers about its piece and in its labels: while its module is off every answer is as without one, and while it is on nothing else but its scripts and the button of the labels is new', async (t) => {
    const { file, turn, ask } = await matrix(t), item = (target: string, pattern: string): Asked => ({ entry: GET.find((r) => r.pattern === pattern)!, target });
    const asked = [...ASKED.filter(({ handler }) => handler !== 'DownloadBackup'), item('/api/inventory/status/2?unit=1', '/api/inventory/status/{id:int}'), item('/api/inventory/units/2', '/api/inventory/units/{id:int}'),
        item('/api/scan?code=SN-1', '/api/scan'), item('/api/scan?code=SEAL-1', '/api/scan')];
    const answers = (on: boolean): Promise<Map<string, string>> => { turn(state('', (key) => key !== 'audit' && (on || key !== 'seals'))); return answersOf(file, ask, asked); };
    sql(file, "INSERT INTO ItemUnits (InventoryItemId, SerialNumber, SerialKey, CreatedAt, LeftStock) SELECT Id, 'SN-1', 'SN-1', '2026-01-01 00:00:00', 0 FROM InventoryItems WHERE SKU = 'DRILL'");
    await answers(false);
    const off = await answers(false), on = await answers(true);
    sql(file, `INSERT INTO Seals (UnitId, Number, NumberKey, SealedAt, SealedBy, LookedAt, LookedBy, TouchedAt)
        VALUES (1, 'SEAL-1', 'SEAL-1', '2026-01-02 00:00:00', 'alex', '2026-01-02 00:00:00', 'alex', '2026-01-02 00:00:00')`);
    assert.deepEqual(differ(off, await answers(false)), [], 'the module is off');
    const own = ['/api/inventory/status/2?unit=1', '/api/inventory/units/2', '/api/scan?code=SN-1', '/api/scan?code=SEAL-1', '/api/seals/1'], LABELS = '/Reports?tab=barcodes&show=seals';
    assert.deepEqual(differ(on, await answers(true)).sort(), [...ROLES.flatMap((role) => own.map((target) => `${role} ${target}`)), ...['Admin', 'Manager', 'Viewer'].map((role) => `${role} ${LABELS}`)].sort());
    const bare = (text: string): string => text.replace(/\s*<a href="\/Reports\?tab=barcodes&show=seals" class="il-chip">.*?<\/a>/g, '').replace(/\s*<script src="\/js\/(?:seal-ask|unit-seal|scan-seal)\.js[^>]*><\/script>/g, '').replace(/"seals":(?:true|false)/g, '').replace(/\s+/g, ' ');
    const other = [...on].filter(([at, text]) => bare(text) !== bare(off.get(at)!)).map(([at]) => (at.endsWith(` ${LABELS}`) ? 'its labels' : at.replace(/^\w+ (\/\w*).*/, '$1')));
    assert.deepEqual([...new Set(other)].sort(), ['/Settings', '/UserGuide', '/api', 'its labels'], 'the guide, the list of the modules and its own addresses');
});

test('the reader of a page finds a dead link, form, handler, tab, section and script', () => {
    const page = `<a href="/Nowhere">x</a><a class='a' href="/Reports?tab=jobs&amp;x=1">x</a><form method="post" action="/Settings?handler=Nope"></form>
        <form action="/api/cost/item/1" method="post"><button formaction="/Clients"></button></form><select onchange="go('/api/metadata')"></select>
        <option value="/Settings?tab=numbers"><img src="/img/none.svg" /><a href="/Settings?tab=modules&amp;section=sds">x</a><a href="//else.test">x</a>
        <script type="application/json">{"url":"/api/forecast"}</script><a href="/Clients">fine</a><script src="/js/site.js?v=1"></script>`;
    const found = addressesIn(page);
    const dead = (modules: ModuleMap): string[] => found.map((a) => [`${a.method} ${a.target}`, deadEnd(a, '/', modules)]).filter(([, why]) => why !== null).map((x) => x.join(': '));
    const always = ['GET /Nowhere: no route and no file', 'POST /Settings?handler=Nope: no handler Nope', 'GET /img/none.svg: no route and no file'];
    assert.deepEqual(dead(allOn()), always);
    assert.deepEqual(dead(Object.fromEntries(KEYS.map((key) => [key, key === 'reports']))).sort(), [...always, 'GET /Reports?tab=jobs&x=1: the report jobs is off',
        'POST /api/cost/item/1: the module cost is off', 'GET /api/metadata: the module lookup is off', 'GET /Settings?tab=numbers: the module numbers is off',
        'GET /Settings?tab=modules&section=sds: the module sds is off', 'GET /api/forecast: the module forecast is off'].sort());
});
