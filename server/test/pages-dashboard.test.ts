// The dashboard in Node (#65 step 8g, modules/dashboard): the route for any signed-in visitor, in the frame with the
// token's headers as recorded, 403 without roles, 503 without the database, 500 without a shell context, the error page
// in the frame when the page fails after that (a date nobody can read); the body: the empty cards' texts, the
// rows of the lists, "Add Item" only for Admin and Manager, an overdue row marked, dashboard.js in the Scripts part;
// PROFESSIONAL_SERVICES_HOSTED read from the environment on each request.
// The contract test compares the whole page with .NET's on its data fixtures (tests/contract/writes/pages-data.mjs).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { createApp, CULTURE_HEADER, KEY_HEADER, ROLES_HEADER } from '../src/app.ts';
import { dbAccess } from '../src/lib/db-access.ts';
import { dashboardPage } from '../src/modules/dashboard/view.ts';
import type { DashboardSummary } from '../src/modules/dashboard/summary.ts';
import { encodeShell, SHELL_HEADER } from '../src/pages/context.ts';
import { ownHeaders } from './contract-records.ts';
import { allOn, assets, context, shell, texts } from './pages-helpers.ts';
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

const EMPTY: DashboardSummary = { totalItems: 0, totalQuantity: 0, lowStockCount: 0, checkedOutCount: 0, inCheckCount: 0, lostItemCount: 0,
    lowStock: [], checkedOut: [], lost: [], activity: [] };

test('the body: the empty cards, and "Add Item" only for Admin and Manager', () => {
    for (const role of ['Admin', 'Manager', 'Staff', 'Viewer']) {
        const page = dashboardPage(context({ user: {}, roles: [role] }), EMPTY).toString();
        const body = page.slice(page.indexOf('<main'), page.indexOf('</main>'));
        assert.equal(body.includes('<i class="bi bi-plus-lg me-1"></i> Add Item'), role === 'Admin' || role === 'Manager', role);
        for (const text of ['All stock levels OK.', 'No items currently checked out.', 'No lost items recorded.', 'No activity recorded yet.'])
            assert.ok(body.includes(text), `${role}: ${text}`);
        assert.doesNotMatch(body, /ls-tbody|co-tbody|lost-tbody|act-list|class="badge bg-(?:warning|info|danger)/);
        assert.match(page, /<script src="\/js\/dashboard\.js\?v=[0-9A-Za-z_-]+"><\/script>\s*<\/body>/);
    }
});

test('the body: the rows of the lists, an overdue row marked, the badges by their counts', () => {
    const s: DashboardSummary = { ...EMPTY, totalItems: 3, totalQuantity: -2, lowStockCount: 1, checkedOutCount: 3, lostItemCount: 4,
        lowStock: [{ id: 7, name: 'A <b>', location: '', available: -3, minimum: 1 }],
        checkedOut: [
            { itemId: 8, itemName: 'Old', itemLocation: 'Shelf', checkedOutBy: 'alex', clientName: null, quantity: 1, daysOut: 8 },
            { itemId: 9, itemName: 'New', itemLocation: null, checkedOutBy: 'sam', clientName: 'Ada', quantity: 2, daysOut: 7 },
        ],
        lost: [{ itemId: 9, itemName: 'New', itemLocation: null, lastCheckedOutBy: 'kim', quantity: 4, lostAt: '2025-03-01 10:20:30.4567' }],
        activity: [{ id: 1, username: 'alex', details: null, timestamp: '2025-03-01 10:20:30' }] };
    const page = dashboardPage(context({ user: {}, roles: ['Viewer'], lang: 'de' }), s).toString();
    assert.match(page, /onclick="openItemModal\(7\)" class="btn btn-link p-0 fw-semibold text-start text-decoration-none">A &lt;b&gt;<\/button>\s*<\/td>/);
    assert.match(page, /<td class="text-end fw-bold text-danger">-3<\/td>/);
    assert.match(page, /<tr class="table-warning"\s+style="cursor:pointer" onclick="openItemModal\(8\)">/);
    assert.match(page, /<tr class=""\s+style="cursor:pointer" onclick="openItemModal\(9\)">/);
    assert.match(page, /<td class="text-end text-warning fw-bold">8<\/td>/);
    assert.match(page, /<td class="text-end text-muted">7<\/td>/);
    assert.match(page, /<td class="small text-muted d-none d-md-table-cell">—<\/td>/);
    assert.match(page, /<time datetime="2025-03-01T10:20:30\.456Z" data-fmt="date" class="js-dt">Mar 1, 2025<\/time>/);
    assert.match(page, /<span class="text-muted">: <\/span>/);
    assert.match(page, /<span class="badge bg-info text-dark ms-2">3<\/span>/);
    assert.match(page, /<span class="badge bg-danger ms-2">4<\/span>/);
    assert.match(page, /<div class="stat-value">-2<\/div><div class="stat-label text-wrap">Auf Lager<\/div>/);
    for (const id of ['ls-pg', 'co-pg', 'lost-pg', 'act-pg'])
        assert.ok(page.includes(`onchange="pgSz('${id}',this.value)"`) && page.includes(`id="${id}-bar"`), id);
});

test('the links to the reports, in the cards and in the frame, are there while the Reports module is on', () => {
    const page = (modules: ReturnType<typeof allOn>): string => dashboardPage(context({ user: {}, modules }), { ...EMPTY, lowStockCount: 5 }).toString();
    const on = page(allOn()), off = page(allOn('reports'));
    assert.deepEqual([...on.matchAll(/<a href="(\/Reports[^"]*)"/g)].map((m) => m[1]),
        ['/Reports', '/Reports', '/Reports?tab=stock', '/Reports?tab=checkout', '/Reports?tab=stock', '/Reports?tab=checkout', '/Reports?tab=lost', '/Reports?tab=activity']);
    assert.doesNotMatch(off.replace(/window\.modules[^\n]*/, ''), /\/Reports/);
    // The cards stay, as cards that lead nowhere
    assert.match(off, /<div class="stat-card h-100 border-start border-warning border-4">\s*<div class="stat-icon text-warning"><i class="bi bi-exclamation-triangle"><\/i><\/div>\s*<div><div class="stat-value">5<\/div>/);
    assert.match(off, /<div class="stat-card h-100 border-start border-info border-4">/);
    assert.doesNotMatch(off, /style="cursor:pointer" title=/);
    // The page is as before otherwise: the same tags open and close
    for (const tag of ['div', 'a']) assert.equal(off.split(`<${tag} `).length + off.split(`<${tag}>`).length, off.split(`</${tag}>`).length + 1, tag);
    assert.ok(off.includes('href="/Settings"'));
});

test('the links to the reports are only for the roles that may open them', () => {
    const page = (roles: readonly string[]): string => dashboardPage(context({ user: {}, roles }), { ...EMPTY, lowStockCount: 5 }).toString();
    const card = /<div class="stat-card h-100 border-start border-warning border-4"( style="cursor:pointer" title="[^"]+")?>/;
    for (const role of ['Admin', 'Manager', 'Viewer']) {
        assert.equal(page([role]).match(/<a href="\/Reports\?tab=/g)?.length, 6, role);
        assert.ok(page([role]).match(card)?.[1], role);
    }
    const staff = page(['Staff']);
    assert.doesNotMatch(staff, /href="\/Reports/);
    assert.equal(staff.match(card)?.[1], undefined);
    assert.match(staff, card);
});

test('GET /: the page in the frame with the token\'s headers, as recorded', async (t) => {
    const file = signinDb(t);
    sql(file, `INSERT INTO InventoryItems (Name, Quantity, LocationRequired, MinimumQuantity, IsPublic, IsMetadataMatched, CreatedAt, UpdatedAt,
        CreatedByUserId, ItemType) VALUES ('Fuel', 1, 0, 2, 0, 0, '2026-01-01', '2026-01-01', 1, 0)`);
    const id = Number(rows(file, 'SELECT max(Id) AS Id FROM InventoryItems')[0]!['Id']);
    sql(file, `INSERT INTO CheckoutRecords (InventoryItemId, CheckedOutBy, Quantity, CheckedOutAt, IsLost) VALUES (?, 'alex', 1, '2026-12-11 12:00:00', 0)`, id);
    const app = createApp(KEY, texts, () => {}, { assets, db: dbAccess(file), now: () => NOW });
    const res = await app.request(request({ roles: 'Admin' }));
    assert.equal(res.status, 200);
    const recorded = headers['dashboard|admin|en']!;
    assert.deepEqual([...res.headers.keys()].sort(), ownHeaders(recorded.names));
    assert.deepEqual([res.headers.get('cache-control'), res.headers.get('x-frame-options')], [recorded.cacheControl, 'SAMEORIGIN']);
    const page = await res.text();
    assert.match(page, /<title>Dashboard - Inventory Store<\/title>/);
    assert.match(page, new RegExp(`onclick="openItemModal\\(${id}\\)"`));
    assert.match(page, /<td class="text-end text-warning fw-bold">10<\/td>/);
});

test('GET /: 403 without roles, 503 without the database, 500 without a shell context, the error page after that', async (t) => {
    const lines: string[] = [];
    const file = signinDb(t);
    const app = createApp(KEY, texts, (level, msg) => lines.push(`${level} ${msg}`), { assets, db: dbAccess(file), now: () => NOW });
    assert.equal((await app.request(request({ roles: null }))).status, 403);
    assert.equal((await createApp(KEY, texts, () => {}, { assets }).request(request())).status, 503);
    assert.deepEqual([(await app.request(request({ shell: null }))).status, lines.length], [500, 1]);
    // A date the page cannot read
    sql(file, 'INSERT INTO CheckoutRecords (InventoryItemId, CheckedOutBy, Quantity, CheckedOutAt, IsLost) VALUES (1, \'x\', 1, \'some day\', 0)');
    const res = await app.request(request({ lang: 'de' }));
    assert.deepEqual([res.status, res.headers.get('content-type'), res.headers.get('cache-control')], [500, 'text/html; charset=utf-8', 'no-cache,no-store']);
    const page = await res.text();
    assert.match(page, /<title>Fehler - Inventory Store<\/title>/);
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
    const app = createApp(KEY, texts, () => {}, { assets, db: dbAccess(file), now: () => NOW });
    const shown = async () => {
        const page = await (await app.request(request())).text();
        return ['first-admin-row', 'other-user-row'].filter((name) => page.includes(`<span class="fw-semibold">${name}</span>`));
    };
    delete process.env['PROFESSIONAL_SERVICES_HOSTED'];
    assert.deepEqual(await shown(), ['first-admin-row', 'other-user-row']);
    process.env['PROFESSIONAL_SERVICES_HOSTED'] = 'TRUE';
    assert.deepEqual(await shown(), ['other-user-row']);
    process.env['PROFESSIONAL_SERVICES_HOSTED'] = 'false';
    assert.deepEqual(await shown(), ['first-admin-row', 'other-user-row']);
});
