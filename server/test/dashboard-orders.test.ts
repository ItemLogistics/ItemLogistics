// The prepared orders on the overview (#454, modules/dashboard): the group of those whose day has come, the chips that show one kind of what there is to do, the
// line "Set aside" below "Checked Out", and the list for the address (?todo=), of which every other part of the page takes no notice. Without an order and
// with the module off there is nothing of it. The groups themselves are in pages-dashboard.test.ts, the browser's part in tests/e2e/t-orders-today.mjs.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createApp, CULTURE_HEADER, KEY_HEADER, ROLES_HEADER } from '../src/app.ts';
import { dashboardSummary, LIMIT, type DashboardSummary, type DueRow, type OutRow, type Some } from '../src/modules/dashboard/summary.ts';
import { dashboardPage } from '../src/modules/dashboard/view/page.ts';
import { encodeShell, SHELL_HEADER } from '../src/pages/context.ts';
import type { OrderRow } from '../src/stock/order-list.ts';
import { withOrdersOf, type Orders } from './order-helpers.ts';
import { allOn, assets, context, shell, texts, type ContextOptions } from './pages-helpers.ts';
import { sql } from './stock-helpers.ts';
import { justSent, NOW, setting } from './step7-helpers.ts';
import { pieces } from './unit-helpers.ts';

const TODAY = '2026-12-21', NONE = { count: 0, rows: [] };
const list = <T>(...rows: T[]): Some<T> => ({ count: rows.length, rows });
const OUT: OutRow = { itemId: 8, itemName: 'Drill', itemLocation: 'Shelf', recordId: 31, isKit: false, checkedOutBy: 'alex', clientName: null, quantity: 1, jobNumber: null, notes: null, daysOut: 12, serial: null, service: null };
const DUE: DueRow = { itemId: 5, itemName: 'Lift', itemLocation: null, sku: null, quantity: 3, date: '2026-12-28', isPast: false };
const ORDER: OrderRow = { id: 4, forName: 'Miller', jobNumber: 'J-1', location: 'Table', reviewOn: '2026-12-18', state: 'ready', isOverdue: true, pieces: 3, endedAt: null };
const EMPTY: DashboardSummary = { totalItems: 9, totalQuantity: 0, checkedOutCount: 5, inCheckCount: 0, settledCount: 0, installedCount: 0, setAsideCount: 0, orders: NONE, software: NONE, overdue: NONE,
    inCheck: NONE, expiring: NONE, maintenance: NONE, lowStock: NONE, otherOut: NONE, lost: NONE, items: { free: 0, out: 0, lost: 0 }, activity: [] };
const LATE = { overdue: list(OUT) }, SERVICE = { maintenance: list(DUE) }, ORDERS = { orders: list(ORDER, { ...ORDER, id: 5, forName: '<b>&"', reviewOn: TODAY, pieces: 1, location: null, jobNumber: null }) };
const ALL = { ...EMPTY, ...LATE, ...SERVICE, ...ORDERS, settledCount: 2, inCheck: list({ itemId: 8, itemName: 'Saw', itemLocation: null, recordId: 32, place: 'Returns', quantity: 2, notes: null, days: 0, serial: null }) };

const pageOf = (s: DashboardSummary, wanted?: string, options: ContextOptions = {}): string => {
    const page = dashboardPage(context({ user: {}, ...options }), s, TODAY, null, [], wanted).toString();
    return page.slice(page.indexOf('<main'), page.indexOf('</main>'));
};
const textOf = (html: string): string => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').replace(/&#x([0-9A-F]+);/g, (_, code: string) => String.fromCodePoint(parseInt(code, 16))).trim();
const todoOf = (page: string): string => page.slice(page.indexOf('id="todo-list"'), page.indexOf('</section>', page.indexOf('id="todo-list"')));
const groups = (page: string): string[] => [...todoOf(page).matchAll(/<h2>([^<]*)<\/h2><span class="il-cnt" data-fresh="(\w+)">(\d+)</g)].map((m) => textOf(`${m[1]!} ${m[2]!} ${m[3]!}`));
const chips = (page: string): string[] => [...page.matchAll(/<a class="il-chip" href="([^"]*)"( aria-current="page")?>([^<]*)</g)].map((m) => textOf(`${m[2] === undefined ? '' : '*'}${m[3]!} ${m[1]!}`));
const EVERY = ['All /', 'Maintenance ?todo=maintenance', 'Checkout time overdue ?todo=checkouts', 'Overdue prepared orders ?todo=orders', 'Software ?todo=software'];
const chosen = (at: number): string[] => EVERY.map((chip, i) => (i === at ? `*${chip}` : chip));
const OFF = { modules: allOn('orders') };

test('with the module off and without an order there is nothing of it, whatever the address says', () => {
    for (const s of [EMPTY, { ...EMPTY, ...LATE, ...SERVICE }]) {
        const page = pageOf(s, undefined, OFF);
        assert.doesNotMatch(page, /il-chip|todo=|Orders|Set aside|Checkout time/);
        for (const wanted of ['orders', 'maintenance', 'checkouts', 'x', '']) assert.equal(pageOf(s, wanted, OFF), page, wanted);
    }
    assert.deepEqual(groups(pageOf({ ...EMPTY, ...LATE, ...SERVICE }, undefined, OFF)), ['Overdue late 1', 'Maintenance due maint 1']);
});

test('with the module on and no order only the chips are new, and the name of the group they show', () => {
    const page = pageOf({ ...EMPTY, ...LATE }), off = pageOf({ ...EMPTY, ...LATE }, undefined, OFF);
    assert.deepEqual([chips(page), groups(page)], [chosen(0), ['Checkout time overdue late 1']]);
    assert.equal(page.replace(/\s*<nav class="il-chips"[^]*?<\/nav>/, '').replace('<h2>Checkout time overdue<', '<h2>Overdue<'), off);
    assert.ok(pageOf(EMPTY).includes('Nothing to do today.'));
});

test('the group: one row for each order, with its day, what is in it and the way to its window, for every role', () => {
    for (const role of ['Admin', 'Manager', 'Staff', 'Viewer']) {
        const page = pageOf({ ...EMPTY, ...ORDERS }, undefined, { roles: [role] });
        assert.deepEqual(groups(page), ['Overdue prepared orders orders 2'], role);
        const rows = todoOf(page).split('<li class="il-job">').slice(1);
        assert.deepEqual(rows.map((row) => textOf(row.split('</li>')[0]!)), ['Dec 18 Overdue Miller Prepared order 4 · 3 pieces · Table · Job J-1 Open prepared order',
            'Dec 21 Review today &lt;b&gt;&amp;&quot; Prepared order 5 · 1 piece Open prepared order'], role);
        assert.match(rows[0]!, /<b class="il-num il-bad">[^]*<a class="il-open" href="\/Orders\?open=4">[^]*<a class="btn il-btn" href="\/Orders\?open=4" aria-label="Open prepared order: Miller">/);
        assert.match(rows[1]!, /<b class="il-num il-warn">/);
        assert.doesNotMatch(page, /Nothing to do today/);
    }
    assert.ok(!pageOf({ ...EMPTY, ...ORDERS }, undefined, { modules: allOn('jobs') }).includes('J-1'), 'the job only with its module');
    const german = todoOf(pageOf({ ...EMPTY, ...ORDERS }, undefined, { lang: 'de' }));
    for (const text of ['Überfällige Bereitstellungen', 'Wiedervorlage heute', 'Überfällig ', 'Bereitstellung 4', 'Bereitstellung öffnen', 'Ausleihzeit überschritten', 'Wartung', 'Alle ']) assert.ok(textOf(german).includes(text), text);
    const last = (row: OrderRow) => /<span class="il-st il-st-(\w+)"><i class="bi bi-bag-check"/.exec(pageOf({ ...EMPTY, orders: list(row) }))![1];
    assert.deepEqual([last(ORDER), last({ ...ORDER, reviewOn: TODAY })], ['bad', 'warn']);
    assert.match(pageOf({ ...EMPTY, orders: { count: LIMIT + 3, rows: Array<OrderRow>(LIMIT).fill(ORDER) } }), /<p class="il-rest"><a href="\/Orders">\.\.\. and 3 more<\/a>/);
});

test('a chip shows one group and nothing else of the list, and the rest of the page stays', () => {
    const all = pageOf(ALL), rest = (page: string) => page.replace(todoOf(page), '');
    assert.deepEqual([chips(all), groups(all)], [chosen(0), ['Checkout time overdue late 1', 'Overdue prepared orders orders 2', 'In check check 1', 'Maintenance due maint 1']]);
    for (const [i, wanted, group] of [[1, 'maintenance', 'Maintenance due maint 1'], [2, 'checkouts', 'Checkout time overdue late 1'], [3, 'orders', 'Overdue prepared orders orders 2']] as const) {
        const page = pageOf(ALL, wanted);
        assert.deepEqual([chips(page), groups(page)], [chosen(i), [group]], wanted);
        assert.ok(!page.includes('data-settled') && !page.includes('Nothing'), wanted);
        assert.equal(rest(page), rest(all), wanted);
    }
    for (const wanted of ['', 'all', 'Orders', 'late', '<b>', 'toString']) assert.equal(pageOf(ALL, wanted), all, wanted);
});

test('a chip without a row says so, with the way to all of them', () => {
    for (const [wanted, there] of [['maintenance', { ...LATE, ...ORDERS }], ['checkouts', { ...SERVICE, ...ORDERS }], ['orders', { ...LATE, ...SERVICE }], ['orders', {}]] as const) {
        const page = todoOf(pageOf({ ...EMPTY, ...there }, wanted));
        assert.match(page, /<p class="il-none">Nothing matches the filter\. <a href="\/">All<\/a><\/p>/, wanted);
        assert.ok(!page.includes('<h2>') && !page.includes('Nothing to do today'), wanted);
    }
});

test('an overdue order brings the chips with its module off, too; "Maintenance" only while its own is on', () => {
    assert.deepEqual(chips(pageOf({ ...EMPTY, ...ORDERS }, 'orders', OFF)), chosen(3));
    const page = pageOf(ALL, 'maintenance', { modules: allOn('maintenance') });
    assert.deepEqual(chips(page), chosen(0).filter((chip) => !chip.startsWith('Maintenance')));
    assert.ok(groups(page).length > 1, 'all of it');
});

test('"Set aside" stands below the figure, while there is some', () => {
    const line = (s: Partial<DashboardSummary>, lang = 'en') => textOf(/<a href="\/Inventory\?state=out"><b[^]*?<\/a>/.exec(pageOf({ ...EMPTY, ...s }, undefined, { lang }))![0]);
    assert.deepEqual([line({}), line({ setAsideCount: 4 }), line({ setAsideCount: 4, inCheckCount: 1, installedCount: 2 }, 'de')],
        ['5 Checked Out', '5 Checked Out Set aside: 4', '5 Ausgeliehen In Prüfung: 1 Bereitgelegt: 4 Eingebaut: 2']);
});

const KEY = 'dashboard-orders-'.padEnd(43, 'k');
async function get(s: Orders, path: string, now = NOW): Promise<string> {
    const headers = { [KEY_HEADER]: KEY, [CULTURE_HEADER]: 'en', [ROLES_HEADER]: 'Admin', ...justSent(), [SHELL_HEADER]: encodeShell(shell({ user: {}, path: '/', returnUrl: '%2F' })) };
    const res = await createApp(KEY, texts, () => undefined, { assets, db: s.access, now: () => now }).request(path, { headers });
    assert.equal(res.status, 200, path);
    const page = await res.text();
    return page.slice(page.indexOf('<main'), page.indexOf('</main>'));
}

test('GET /?todo=: from the bookings to the page, until the orders are over', async (t) => {
    const s = withOrdersOf(pieces(t)), drill = s.drill('Drill', 8), glue = s.consumable('Glue', 9), before = await get(s, '/');
    assert.equal(await get(s, '/?todo=orders'), before);
    const day = (ahead: number) => new Date(NOW + ahead * 86_400_000).toISOString().slice(0, 10);
    const [past, due, later] = [await s.make({ forName: 'Past', reviewOn: day(-2) }), await s.make({ forName: 'Due', reviewOn: day(0) }), await s.make({ forName: 'Later', reviewOn: day(1) })];
    await s.aside(past, drill, 2);
    await s.aside(past, glue, 3);
    await s.aside(later, drill, 1);
    const page = await get(s, '/'), only = await get(s, '/?todo=orders');
    assert.ok(page.includes('<small>Set aside: 6</small>'), 'the pieces of all that wait, consumables too');
    for (const shown of [page, only]) assert.deepEqual([...todoOf(shown).matchAll(/<b>(\w+)<\/b>/g)].map((m) => m[1]), ['Past', 'Due']);
    assert.ok((await get(s, '/?todo=checkouts')).includes('Nothing matches the filter.'));
    assert.deepEqual(groups(await get(s, '/', NOW + 86_400_000)), ['Overdue prepared orders orders 3']);
    await s.cancel(past);
    await s.hand(later);
    await s.cancel(due);
    const after = await get(s, '/?todo=orders');
    assert.doesNotMatch(after, /il-chip|Set aside: |Overdue prepared/, 'nothing is left of it');
    setting(s.file, 'module.orders.enabled', 'true');
    assert.ok((await get(s, '/?todo=orders')).includes('Nothing matches the filter.'));
    s.fits();
    s.sound();
});

test('its day comes by the clock of the site, and a list with many of them says how many there are', async (t) => {
    const s = withOrdersOf(pieces(t)), at = Date.UTC(2026, 11, 20, 23, 30), read = async (zone: string) => (await dashboardSummary(s.access, { now: at, zone, hosted: false, maintenance: false, unknown: 'Unknown' })).orders;
    await s.make({ reviewOn: '2026-12-21' });
    assert.deepEqual([(await read('UTC')).count, (await read('Europe/Berlin')).count, (await read('America/New_York')).count], [0, 1, 0]);
    sql(s.file, `INSERT INTO PreparedOrders (ForName, ReviewOn, CreatedAt, CreatedBy) SELECT 'Many', '2026-12-01', '2026-11-01 00:00:00', 'alex' FROM (${Array.from({ length: LIMIT + 4 }, (_, i) => `SELECT ${i} AS n`).join(' UNION ALL ')}) AS x`);
    const { count, rows } = await read('UTC');
    assert.deepEqual([count, rows.length], [LIMIT + 4, LIMIT]);
});
