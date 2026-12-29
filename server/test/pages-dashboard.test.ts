// The dashboard in Node (#65 step 8g, modules/dashboard): the route for any signed-in visitor, in the frame with the
// token's headers as recorded, 403 without roles, 503 without the database, 500 without a shell context, the error page
// in the frame when the page fails after that (a date nobody can read); the body (#199): the day and the figures, the groups
// of "To do today" with their rows, what each role may do, the lists beside it, the links to the reports and the rest of a long
// list; PROFESSIONAL_SERVICES_HOSTED read from the environment on each request. What the prepared orders add (#454): dashboard-orders.test.ts.
// The contract test records the whole page on its data fixtures (tests/contract/writes/pages-data.mjs).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { createApp, CULTURE_HEADER, KEY_HEADER, ROLES_HEADER } from '../src/app.ts';
import type { DashboardSummary, DueRow, LostRow, LowStockRow, OutRow, Some } from '../src/modules/dashboard/summary.ts';
import { dashboardPage } from '../src/modules/dashboard/view/page.ts';
import { encodeShell, SHELL_HEADER } from '../src/pages/context.ts';
import { accessTo } from './any-db.ts';
import { ownHeaders } from './contract-records.ts';
import { allOn, assets, context, shell, texts, type ContextOptions } from './pages-helpers.ts';
import { rows, sql } from './notify-helpers.ts';
import { signinDb } from './signin-helpers.ts';

const headers = JSON.parse(readFileSync(new URL('../../tests/contract/expected/headers.json', import.meta.url), 'utf8')) as
    Record<string, { names: string[]; cacheControl: string | null }>;
const KEY = 'dashboard-test-'.padEnd(43, 'k');
const NOW = Date.UTC(2026, 11, 21, 12);

function request(values: { lang?: string; roles?: string | null; shell?: string | null; method?: string } = {}) {
    const h: Record<string, string> = { [KEY_HEADER]: KEY, [CULTURE_HEADER]: values.lang ?? 'en' };
    if (values.roles !== null) h[ROLES_HEADER] = values.roles ?? 'Viewer';
    if (values.shell !== null) h[SHELL_HEADER] = values.shell ?? encodeShell(shell({ user: {}, path: '/', returnUrl: '%2F' }));
    return new Request('http://node/', { headers: h, method: values.method ?? 'GET' });
}

const NONE = { count: 0, rows: [] };
const EMPTY: DashboardSummary = { totalItems: 9, totalQuantity: 0, checkedOutCount: 0, inCheckCount: 0, settledCount: 0, installedCount: 0, setAsideCount: 0, orders: NONE, software: NONE, overdue: NONE, inCheck: NONE,
    expiring: NONE, maintenance: NONE, lowStock: NONE, otherOut: NONE, lost: NONE, items: { free: 0, out: 0, lost: 0 }, activity: [] };
const TODAY = '2026-12-21';
const list = <T>(...rows: T[]): Some<T> => ({ count: rows.length, rows });
const OUT: OutRow = { itemId: 8, itemName: 'Drill', itemLocation: 'Shelf', recordId: 31, isKit: false, checkedOutBy: 'alex', clientName: null, quantity: 1,
    jobNumber: null, notes: null, daysOut: 12, serial: null, service: null };
const DUE: DueRow = { itemId: 5, itemName: 'Glue', itemLocation: null, sku: null, quantity: 3, date: '2026-12-28', isPast: false };
const LOW: LowStockRow = { itemId: 7, itemName: 'A <b>', itemLocation: '', sku: 'S-1', available: -3, minimum: 1, isConsumable: true };
const LOST: LostRow = { itemId: 9, itemName: 'Saw', itemLocation: null, lastCheckedOutBy: 'kim', quantity: 4, lostAt: '2025-03-01 10:20:30.4567', serial: null, wasIn: null };
const FULL: DashboardSummary = { ...EMPTY, totalItems: 3, totalQuantity: -2, checkedOutCount: 5, inCheckCount: 2, items: { free: 6, out: 2, lost: 1 },
    overdue: list(OUT, { ...OUT, itemId: 40, itemName: 'Field Kit', recordId: null, isKit: true, quantity: 3 }),
    inCheck: list({ itemId: 8, itemName: 'Drill', itemLocation: 'Shelf', recordId: 32, place: 'Returns', quantity: 2, notes: null, days: 0, serial: null }),
    expiring: list({ ...DUE, date: '2025-12-20', isPast: true }, DUE), maintenance: list({ ...DUE, itemId: 6, itemName: 'Lift' }),
    lowStock: list(LOW, { ...LOW, itemId: 17, itemName: 'Lamp', isConsumable: false }),
    otherOut: list({ ...OUT, recordId: 33, daysOut: 7, clientName: 'Ada', quantity: 2 }, { ...OUT, recordId: 34, daysOut: 0, itemId: null, itemName: 'Unknown' }),
    lost: list(LOST), activity: [{ id: 1, username: 'alex', action: 'Login', details: null, timestamp: '2025-03-01 10:20:30' }] };

const pageOf = (s: DashboardSummary, options: ContextOptions = {}): string => {
    const page = dashboardPage(context({ user: {}, modules: allOn('orders'), ...options }), s, TODAY).toString();
    return page.slice(page.indexOf('<main'), page.indexOf('</main>'));
};
/** The text of a piece of markup, with single spaces. */
const textOf = (html: string): string => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').replaceAll('&#xFC;', 'ü').trim();
const rowOf = (page: string, name: string): string => page.split(/<li class="il-(?:job|line)">/).slice(1).find((row) => row.includes(`<b>${name}</b>`))!.split('</li>')[0]!;
const headings = (page: string): string[] => [...page.matchAll(/<h[12][^>]*>([^<]*)</g)].map((m) => m[1]!);

test('nothing to do, and no list beside it but what can be checked out; the filter offers "Add Item" only to Admin and Manager', () => {
    for (const role of ['Admin', 'Manager', 'Staff', 'Viewer']) {
        const body = pageOf(EMPTY, { roles: [role] });
        assert.deepEqual(headings(body), ['To do today', 'Available to Checkout', 'Recent Activity'], role);
        assert.equal(body.includes('</i>Add Item</button>'), role === 'Admin' || role === 'Manager', role);
        for (const text of ['Nothing to do today.', 'No activity recorded yet.']) assert.ok(body.includes(text), `${role}: ${text}`);
        assert.equal(body.includes('data-can-book'), role !== 'Viewer', role);
        assert.doesNotMatch(body, /il-job|il-line|state=free/);
    }
    assert.match(dashboardPage(context({ user: {} }), EMPTY, TODAY).toString(),
        /<script src="\/js\/dashboard\.js\?v=[\w-]+"><\/script>\s*<script src="\/js\/dashboard-todo\.js\?v=[\w-]+"><\/script>\s*<\/body>/);
});

test('the activity in the language of the page, names with markup escaped', () => {
    const activity = [["'Max' checked out 2x '<b>Saw</b>'", 'CheckOut'], ["'Max' did something 2x", 'CheckOut'], [null, 'Login']]
        .map(([details, action], i) => ({ id: i, username: 'alex', action: action!, details: details!, timestamp: '2025-03-01 10:20:30' }));
    const said = (lang: string): string => pageOf({ ...EMPTY, activity }, { lang });
    assert.ok(said('de').includes('„Max“ hat 2x „&lt;b&gt;Saw&lt;/b&gt;“ ausgeliehen'), said('de').split('Max')[1]);
    assert.ok(said('en').includes('checked out 2x &#39;&lt;b&gt;Saw&lt;/b&gt;&#39;'), said('en').split('Max')[1]);
    for (const lang of ['en', 'de']) assert.ok(said(lang).includes('did something 2x') && !said(lang).includes('<b>Saw'), lang);
});

test('an empty database: the cat, and the way to the first item for Admin and Manager', () => {
    for (const role of ['Admin', 'Manager', 'Staff', 'Viewer']) {
        const body = pageOf({ ...EMPTY, totalItems: 0 }, { roles: [role] });
        assert.deepEqual(headings(body), ['To do today']);
        assert.ok(body.includes('No items yet. The cat is waiting.') && body.includes('class="brand-mark"'), role);
        assert.equal(body.includes('</i>Add Item</button>'), role === 'Admin' || role === 'Manager', role);
        assert.doesNotMatch(body, /id="(?:todo|avail)"/);
    }
    // What was done before the last one was deleted stays in sight
    assert.deepEqual(headings(pageOf({ ...FULL, totalItems: 0 })), ['To do today', 'Recent Activity']);
});

test('the day and the figures, in the language of the page; two of them lead to the list for every role', () => {
    for (const [lang, day, figures] of [['en', 'Monday, December 21', '3 Items -2 Total Quantity 2 Low Stock 5 Checked Out In check: 2'],
        ['de', 'Montag, 21. Dezember', '3 Artikel -2 Gesamtmenge 2 Knapp 5 Ausgeliehen In Prüfung: 2']] as const) {
        const body = pageOf(FULL, { lang, roles: ['Staff'] });
        assert.ok(body.includes(`<time id="day" datetime="2026-12-21">${day}</time>`), lang);
        const part = body.slice(body.indexOf('class="il-sums"'), body.indexOf('id="todo"'));
        assert.ok(textOf(part.slice(part.indexOf('>') + 1, part.lastIndexOf('<section'))).startsWith(figures), textOf(part));
        assert.deepEqual([...part.matchAll(/href="([^"]+)"/g)].map((m) => m[1]), ['/Inventory?state=low', '/Inventory?state=out'], lang);
    }
    assert.doesNotMatch(pageOf(EMPTY), /In check/);
});

test('what is installed in machines has a line of its own below the figure, only while there is something (#11)', () => {
    for (const [lang, figure, line] of [['en', '5 Checked Out', 'Installed: 4'], ['de', '5 Ausgeliehen', 'Eingebaut: 4']] as const) {
        const link = (s: DashboardSummary): string => textOf(pageOf(s, { lang }).match(/<a href="\/Inventory\?state=out"><b[\s\S]*?<\/a>/)![0]);
        assert.deepEqual([link({ ...FULL, installedCount: 4 }), link({ ...FULL, inCheckCount: 0, installedCount: 4 })],
            [`${figure} ${lang === 'en' ? 'In check' : 'In Prüfung'}: 2 ${line}`, `${figure} ${line}`]);
    }
    assert.doesNotMatch(pageOf(FULL), /Installed/);
});

test('a lost part says which machine it was in last, instead of who had it (#11)', () => {
    const wasIn = { machine: 'Adapter <b> (S/N A1)', in: ['Laptop (S/N L1)'] };
    const row = (lang: string): string => textOf(rowOf(pageOf({ ...FULL, lost: list({ ...LOST, serial: 'S1', wasIn }) }, { lang }), 'Saw'));
    assert.equal(row('en'), 'Saw S/N S1 · Last installed in Adapter &lt;b&gt; (S/N A1), in Laptop (S/N L1) · Since Mar 1, 2025 4 pieces');
    assert.ok(row('de').startsWith('Saw S/N S1 · Zuletzt eingebaut in Adapter &lt;b&gt; (S/N A1), in Laptop (S/N L1) · Seit '), row('de'));
});

test('what a checkout belongs to (#461) under the name of the module, last below the name, overdue or not; nothing while the module is off', () => {
    const under = { ...OUT, jobNumber: 'J1', service: 'SLA <b>' }, both = { ...FULL, overdue: list(under), otherOut: list({ ...under, itemName: 'Saw', daysOut: 1 }) };
    const said = (options: ContextOptions): string[] => ['Drill', 'Saw'].map((name) => textOf(pageOf({ ...both, lost: NONE, inCheck: NONE }, options).split(`<b>${name}</b>`)[1]!.split('</small>')[0]!));
    assert.deepEqual(said({ services: '' }), ['With alex · Shelf · Job J1 · Contract: SLA &lt;b&gt;', 'With alex · Shelf · Contract: SLA &lt;b&gt;']);
    assert.deepEqual(said({ services: '', lang: 'de' }).map((text) => text.split(' · ').at(-1)), Array(2).fill('Vertrag: SLA &lt;b&gt;'));
    assert.ok(said({ services: 'Sub <i>' }).every((text) => text.endsWith(' · Sub &lt;i&gt;: SLA &lt;b&gt;')));
    assert.deepEqual(said({ modules: allOn('services') }), ['With alex · Shelf · Job J1', 'With alex · Shelf']);
});

test('the groups in their order, each with its number, its rows and what there is to do', () => {
    const body = pageOf(FULL);
    assert.deepEqual(headings(body), ['To do today', 'Overdue', 'In check', 'Expired or expiring soon', 'Maintenance due', 'Low Stock', 'Available to Checkout',
        'Other checkouts', 'Lost Items', 'Recent Activity']);
    assert.deepEqual([...body.matchAll(/data-fresh="(late|check|exp|maint|low)">(\d+)</g)].map((m) => `${m[1]} ${m[2]}`), ['late 2', 'check 1', 'exp 2', 'maint 1', 'low 2']);
    const rows = body.split('<li class="il-job">').slice(1).map((row) => textOf(row.split('</li>')[0]!));
    assert.deepEqual(rows, [
        '12 days Drill With alex · Shelf Notes Check In', '12 days Field Kit Kit · With alex · 3 pieces · Shelf Open kit', 'today Drill 2 pieces · Returns OK, back to stock',
        'Dec 20, 2025 Expired Glue 3 pieces', 'Dec 28 Expiring soon Glue 3 pieces', 'Dec 28 Due soon Lift Send Out',
        '-3 Min 1 A &lt;b&gt; S-1 Refill', '-3 Min 1 Lamp S-1']);
    assert.match(rowOf(body, 'Drill'), /onclick="openItemModal\(8\)"[\s\S]*aria-controls="note-31"[\s\S]*data-book="31" aria-label="Check In: Drill"[\s\S]*id="note-31"[^>]* hidden>/);
    assert.match(rowOf(body, 'Field Kit'), /class="btn il-btn" onclick="openItemModal\(40\)" aria-label="Open kit: Field Kit"/);
    assert.match(body, /data-book="32" data-check aria-label="OK, back to stock: Drill"/);
    assert.match(body, /data-service="6"[\s\S]*data-refill="7"/);
});

test('pieces in check where their condition is kept (#455): one quiet line, with the group or without any, and the way to the report', () => {
    const line = /<p class="il-rest text-muted" data-settled>[^]*?<\/p>/, link = 'href="/Reports?tab=pieces&amp;condition=any"';
    const alone = pageOf({ ...EMPTY, inCheckCount: 1, settledCount: 1 });
    assert.equal(textOf(line.exec(alone)![0]), '1 piece is in check at the standard location of its condition. View report');
    assert.ok(alone.includes('Nothing to do today.') && alone.indexOf('Nothing to do today.') < alone.indexOf('data-settled') && !headings(alone).includes('In check'));
    const both = pageOf({ ...FULL, settledCount: 3 }), rows = both.slice(both.indexOf('data-settled') - 60);
    assert.equal(textOf(line.exec(both)![0]), '3 pieces are in check at the standard location of their condition. View report');
    assert.ok(both.indexOf('>In check<') < both.indexOf('data-settled') && rows.includes('Expired or expiring soon'), 'it ends its group');
    for (const [role, has] of [['Admin', true], ['Manager', true], ['Staff', false], ['Viewer', true]] as const) assert.equal(line.exec(pageOf({ ...FULL, settledCount: 3 }, { roles: [role] }))![0].includes(link), has, role);
    assert.ok(!line.exec(pageOf({ ...FULL, settledCount: 3 }, { modules: allOn('reports') }))![0].includes(link), 'the module is off');
    assert.ok(![EMPTY, FULL].some((s) => pageOf(s).includes('data-settled')), 'nothing of it without such a piece');
});

test('a row says who has it, for whom, the job and the note; one whose item is gone has no button at all', () => {
    const row = (more: Partial<OutRow>): string => rowOf(pageOf({ ...EMPTY, overdue: list({ ...OUT, ...more }) }), more.itemName ?? 'Drill');
    assert.equal(textOf(row({ clientName: 'Ada Bee', quantity: 2, jobNumber: 'J-7', notes: 'for <b>', daysOut: 8 })),
        '8 days Drill With alex, Ada Bee · 2 pieces · Shelf · Job J-7 for &lt;b&gt; Notes Check In');
    assert.ok(textOf(row({ clientName: 'alex' })).startsWith('12 days Drill With alex · Shelf'));
    assert.doesNotMatch(row({ itemId: null, recordId: null, itemName: 'Unknown' }), /<button/);
    const kit = row({ itemId: null, recordId: null, isKit: true, itemName: 'Unknown' });
    assert.ok(!kit.includes('<button') && kit.includes('Kit'), kit);
});

test('a piece with a serial number is named below the item, and by the buttons, that two of one item are told apart (#10)', () => {
    const serial = 'F&1', body = pageOf({ ...FULL, overdue: list({ ...OUT, serial }), inCheck: list({ ...FULL.inCheck.rows[0]!, quantity: 1, serial }),
        otherOut: list({ ...OUT, itemName: 'Lamp', daysOut: 1, serial }), lost: list({ ...LOST, quantity: 1, serial }) });
    const [late, held] = body.split('<li class="il-job">').slice(1) as [string, string];
    assert.deepEqual([late, held].map((row) => textOf(row.split('</li>')[0]!)),
        ['12 days Drill S/N F&amp;1 · With alex · Shelf Notes Check In', 'today Drill S/N F&amp;1 · 1 piece · Returns OK, back to stock']);
    for (const [row, label] of [[late, 'Notes'], [late, 'Check In'], [late, 'Note for the return'], [held, 'OK, back to stock']] as const)
        assert.ok(row.includes(`aria-label="${label}: Drill (S/N F&amp;1)"`), label);
    // For the messages of dashboard-todo.js; a row without a number has no such attribute
    for (const row of [late, held]) assert.match(row, /<button [^>]*data-book="\d+"[^>]* data-piece="Drill \(S\/N F&amp;1\)"/);
    assert.doesNotMatch(pageOf(FULL), /data-piece/);
    assert.deepEqual([body.slice(body.indexOf('id="co-rows"')), body.slice(body.indexOf('id="lost-rows"'))].map((part) => textOf(rowOf(part, part.includes('<b>Lamp</b>') ? 'Lamp' : 'Saw'))),
        ['Lamp S/N F&amp;1 · With alex · Shelf 1 day ago', 'Saw S/N F&amp;1 · Last With: kim · Since Mar 1, 2025 1 piece']);
});

test('what a role may do: a Viewer has the groups without a button, Staff what it may book, writing is for Admin and Manager', () => {
    const buttons = (role: string): string[] => [...pageOf(FULL, { roles: [role] }).matchAll(/<div class="il-act">([\s\S]*?)<\/div>/g)].map((m) => textOf(m[1]!));
    assert.deepEqual(buttons('Viewer'), []);
    assert.deepEqual(buttons('Staff'), ['Notes Check In', 'Open kit', 'OK, back to stock']);
    for (const role of ['Admin', 'Manager']) assert.deepEqual(buttons(role), ['Notes Check In', 'Open kit', 'OK, back to stock', 'Send Out', 'Refill'], role);
    assert.equal(pageOf(FULL, { roles: ['Viewer'] }).split('<li class="il-job">').length, 9);
});

test('beside the list: other checkouts, lost items and the activity', () => {
    const body = pageOf(FULL, { lang: 'de' });
    const lines = body.split('<li class="il-line">').slice(1).map((row) => textOf(row.split('</li>')[0]!));
    assert.deepEqual(lines, ['Drill Bei alex, Ada · 2 Stück · Shelf vor 7 Tagen', 'Unknown Bei alex · Shelf heute', 'Saw Zuletzt bei: kim · Seit Mar 1, 2025 4 Stück']);
    assert.doesNotMatch(rowOf(body, 'Unknown'), /<button/);
    assert.match(body, /<time datetime="2025-03-01T10:20:30\.456Z" data-fmt="date" class="js-dt">Mar 1, 2025<\/time>/);
    for (const link of ['type=reusable&amp;state=free">Alle 6<', 'state=out">Alle 2<', 'state=lost">Alle 1<']) assert.ok(body.includes(`<a href="/Inventory?${link}`), link);
    assert.match(body, /<b>alex<\/b>: <\/span>/);
    assert.doesNotMatch(body, /pg-(?:prev|next)"/);
    const many = pageOf({ ...EMPTY, lost: { count: 11, rows: Array<LostRow>(11).fill(LOST) } });
    assert.ok(many.includes(`onclick="pgGo('lost-pg',-1)"`) && many.includes(`onclick="pgGo('lost-pg',1)"`));
});

test('the rest of a long list is a link to all of them (#197)', () => {
    const much = <T>(row: T): Some<T> => ({ count: 103, rows: [row] });
    const body = pageOf({ ...FULL, overdue: much(OUT), inCheck: much(FULL.inCheck.rows[0]!), expiring: much(DUE), maintenance: much(DUE), lowStock: much(LOW), otherOut: much(OUT), lost: much(LOST) });
    assert.deepEqual([...body.matchAll(/<p class="il-rest"><a href="\/Inventory\?state=(\w+)">([^<]+)</g)].map((m) => `${m[1]} ${m[2]}`),
        ['late', 'check', 'exp', 'maint', 'low', 'out', 'lost'].map((state) => `${state} ... and 102 more`));
    assert.doesNotMatch(pageOf(FULL), /il-rest/);
});

test('the links to the reports are there while the Reports module is on, for the roles that may open them', () => {
    const links = (options: ContextOptions): (string | undefined)[] => [...pageOf(FULL, options).matchAll(/<a href="(\/Reports[^"]*)"/g)].map((m) => m[1]);
    for (const role of ['Admin', 'Manager', 'Viewer'])
        assert.deepEqual(links({ roles: [role] }), ['checkout&amp;overdue=true', 'stock', 'lost', 'activity'].map((tab) => `/Reports?tab=${tab}`), role);
    assert.deepEqual([links({ roles: ['Staff'] }), links({ modules: allOn('reports') })], [[], []]);
    const off = pageOf(FULL, { modules: allOn('reports') });
    for (const tag of ['div', 'a', 'ul', 'li', 'section']) assert.equal(off.split(`<${tag} `).length + off.split(`<${tag}>`).length, off.split(`</${tag}>`).length + 1, tag);
});

test('GET /: the page in the frame with the token\'s headers, as recorded', async (t) => {
    const file = signinDb(t);
    sql(file, `INSERT INTO InventoryItems (Name, Quantity, LocationRequired, MinimumQuantity, IsPublic, IsMetadataMatched, CreatedAt, UpdatedAt,
        CreatedByUserId, ItemType) VALUES ('Fuel', 1, 0, 2, 0, 0, '2026-01-01', '2026-01-01', 1, 0)`);
    const id = Number(rows(file, 'SELECT max(Id) AS Id FROM InventoryItems')[0]!['Id']);
    sql(file, `INSERT INTO CheckoutRecords (InventoryItemId, CheckedOutBy, Quantity, CheckedOutAt, IsLost) VALUES (?, 'alex', 1, '2026-12-11 12:00:00', 0)`, id);
    const app = createApp(KEY, texts, () => {}, { assets, db: accessTo(file), now: () => NOW });
    const res = await app.request(request({ roles: 'Admin' }));
    assert.equal(res.status, 200);
    const recorded = headers['dashboard|admin|en']!;
    assert.deepEqual([...res.headers.keys()].sort(), ownHeaders(recorded.names));
    assert.deepEqual([res.headers.get('cache-control'), res.headers.get('x-frame-options')], [recorded.cacheControl, 'SAMEORIGIN']);
    const page = await res.text();
    assert.match(page, /<title>Dashboard - ItemLogistics<\/title>/);
    assert.match(page, new RegExp(`onclick="openItemModal\\(${id}\\)"`));
    assert.match(page, /<b class="il-num il-bad">10<\/b><small>days<\/small>/);
    assert.match(page, /<time id="day" datetime="2026-12-21">Monday, December 21<\/time>/);
});

test('GET /: 403 without roles, 503 without the database, 500 without a shell context, the error page after that', async (t) => {
    const lines: string[] = [];
    const file = signinDb(t);
    const app = createApp(KEY, texts, (level, msg) => lines.push(`${level} ${msg}`), { assets, db: accessTo(file), now: () => NOW });
    assert.equal((await app.request(request({ roles: null }))).status, 403);
    assert.equal((await createApp(KEY, texts, () => {}, { assets }).request(request())).status, 503);
    assert.deepEqual([(await app.request(request({ shell: null }))).status, lines.length], [500, 1]);
    // A date the page cannot read
    sql(file, 'INSERT INTO CheckoutRecords (InventoryItemId, CheckedOutBy, Quantity, CheckedOutAt, IsLost) VALUES (1, \'x\', 1, \'some day\', 0)');
    const res = await app.request(request({ lang: 'de' }));
    assert.deepEqual([res.status, res.headers.get('content-type'), res.headers.get('cache-control')], [500, 'text/html; charset=utf-8', 'no-cache,no-store']);
    const page = await res.text();
    assert.match(page, /<title>Fehler - ItemLogistics<\/title>/);
    assert.ok(page.includes('id="app-wrapper"'));
    assert.deepEqual(lines, Array<string>(2).fill('error request failed'));
});

test('GET /: PROFESSIONAL_SERVICES_HOSTED from the environment hides the first admin\'s activity, read per request', async (t) => {
    const before = process.env['PROFESSIONAL_SERVICES_HOSTED'];
    t.after(() => {
        if (before === undefined) delete process.env['PROFESSIONAL_SERVICES_HOSTED'];
        else process.env['PROFESSIONAL_SERVICES_HOSTED'] = before;
    });
    const file = signinDb(t);
    for (const [userId, name, minute] of [[1, 'first-admin-row', 1], [2, 'other-user-row', 2]] as const)
        sql(file, 'INSERT INTO ActivityLogs (UserId, Username, Action, Details, Timestamp) VALUES (?, ?, ?, ?, ?)',
            userId, name, 'Login', null, `2026-12-21 11:0${minute}:00`);
    const app = createApp(KEY, texts, () => {}, { assets, db: accessTo(file), now: () => NOW });
    const shown = async () => {
        const page = await (await app.request(request())).text();
        return ['first-admin-row', 'other-user-row'].filter((name) => page.includes(`<b>${name}</b>:`));
    };
    delete process.env['PROFESSIONAL_SERVICES_HOSTED'];
    assert.deepEqual(await shown(), ['first-admin-row', 'other-user-row']);
    process.env['PROFESSIONAL_SERVICES_HOSTED'] = 'TRUE';
    assert.deepEqual(await shown(), ['other-user-row']);
    process.env['PROFESSIONAL_SERVICES_HOSTED'] = 'false';
    assert.deepEqual(await shown(), ['first-admin-row', 'other-user-row']);
});
