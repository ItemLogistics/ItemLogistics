// Every value a template takes from data, given each text of the contract test's hostile list (data-fixtures.mjs
// HOSTILE), adds no tag, attribute or script: the page has the same structure as with a plain value, and the value
// reads back as the text it was.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { attrs, html, join, jsonData, tHtml, type Html } from '../src/pages/html.ts';
import { errorBody } from '../src/pages/error-page.ts';
import { layout } from '../src/pages/layout/index.ts';
import { languageLinks } from '../src/pages/layout/nav.ts';
import { utcTime } from '../src/pages/utc-time.ts';
import { inventoryBody, rowAnswer } from '../src/modules/inventory/view/page.ts';
import { loginPage } from '../src/signin/pages/views.ts';
import { clientRows, clientsPage, type ClientsView } from '../src/modules/clients/view.ts';
import type { CheckoutRow } from '../src/modules/reports/data/checkout-list.ts';
import type { LostRow } from '../src/modules/reports/data/lost.ts';
import type { PieceRow } from '../src/modules/reports/data/pieces.ts';
import type { SoftwareRow } from '../src/modules/reports/data/software.ts';
import { reportQuery } from '../src/modules/reports/query.ts';
import { activityTab } from '../src/modules/reports/view/activity.ts';
import { barcodesTab } from '../src/modules/reports/view/barcodes.ts';
import { checkoutsTab, type ServiceChoices } from '../src/modules/reports/view/checkouts.ts';
import { expiryTab } from '../src/modules/reports/view/expiry.ts';
import { inventoryTab } from '../src/modules/reports/view/inventory.ts';
import { jobsTab } from '../src/modules/reports/view/jobs.ts';
import { kitsTab } from '../src/modules/reports/view/kits.ts';
import { lostTab } from '../src/modules/reports/view/lost.ts';
import { maintenanceTab } from '../src/modules/reports/view/maintenance.ts';
import { reportsBody } from '../src/modules/reports/view/page.ts';
import { piecesTab } from '../src/modules/reports/view/pieces.ts';
import { reconcileTab } from '../src/modules/reports/view/reconcile.ts';
import { softwareTab } from '../src/modules/reports/view/software.ts';
import { stockTab } from '../src/modules/reports/view/stock.ts';
import { rowsOfSoftware, softwarePage } from '../src/modules/software/view.ts';
import { terminalPage } from '../src/modules/terminal/view.ts';
import type { ClientRow } from '../src/stock/borrower.ts';
import type { ReportItem } from '../src/stock/items.ts';
import type { SoftwareEntry } from '../src/stock/software-read.ts';
import { allOn, context, fingerprintLib, type ContextOptions } from './pages-helpers.ts';

const { HOSTILE } = (await import(new URL('../../tests/contract/lib/data-fixtures.mjs', import.meta.url).href)) as { HOSTILE: Record<string, string> };
const hostile = Object.values(HOSTILE);
const PLAIN = 'plain';

/** The structure of a page: its tags with their attribute names, without texts and attribute values. */
const structure = (page: string): string[] => fingerprintLib.normalize(page).lines.filter((l) => l.startsWith('<'))
    .map((l) => l.replace(/="(?:[^"\\]|\\.)*"/g, ''));
/** The texts and attribute values of a page, decoded. */
const values = (page: string): string => fingerprintLib.normalize(page).lines.join('\n');
/** A value as the fingerprint writes it: white space collapsed, quoted as JSON with U+2028 and U+2029 escaped. */
const readBack = (v: string): string => JSON.stringify(v.replace(/[ \t\n\f\r]+/g, ' ').trim()).slice(1, -1)
    .replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');

// Every data value of the frame, one at a time
const FIELDS: Record<string, (v: string) => ContextOptions> = {
    title: () => ({}),
    displayName: (v) => ({ user: { displayName: v } }),
    name: (v) => ({ user: { name: v } }),
    account: (v) => ({ user: { account: v } }),
    returnUrl: (v) => ({ user: {}, returnUrl: v }),
    currency: (v) => ({ user: {}, currency: v }),
    tz: (v) => ({ user: {}, tz: v }),
    trace: (v) => ({ user: {}, trace: v }),
    sw: (v) => ({ user: {}, sw: v }),
    swAnonymous: (v) => ({ user: null, sw: v }),
};

function frame(field: string, v: string): string {
    const options = { roles: ['Admin'], ...FIELDS[field]!(v) };
    const ctx = context(options);
    return layout(ctx, { title: field === 'title' ? v : 'T', active: null, body: errorBody(ctx) }).toString();
}

test('no value of the frame adds structure, and each reads back', () => {
    for (const field of Object.keys(FIELDS)) {
        const plain = structure(frame(field, PLAIN));
        for (const v of hostile) {
            const page = frame(field, v);
            assert.deepEqual(structure(page), plain, `${field}: ${v}`);
            // The account is masked by the fingerprint (<acct>); currency and zone are JSON (the next test)
            if (!['account', 'currency', 'tz'].includes(field)) assert.ok(values(page).includes(readBack(v)), `${field}: ${v}`);
        }
    }
});

test('the app-config block holds the values as JSON and nothing ends it', () => {
    for (const v of hostile) {
        const page = layout(context({ user: {}, currency: v, tz: v, services: v }), { title: 'T', active: null, body: html`` }).toString();
        const block = page.match(/<script type="application\/json" id="app-config">([^<]*)<\/script>/);
        assert.ok(block !== null, v);
        assert.deepEqual(JSON.parse(block[1]!), { tz: v, canManage: true, modules: context({ user: {} }).modules, currency: v, services: { all: v, one: v } });
    }
});

test('the other template functions escape every value', () => {
    for (const v of hostile) {
        const ctx = context({ returnUrl: v });
        assert.deepEqual(JSON.parse(jsonData('x', { v }).toString().slice('<script type="application/json" id="x">'.length, -'</script>'.length)), { v });
        const parts = [
            html`<div>${languageLinks(ctx, v)}</div>`, attrs({ title: v, 'data-x': v }),
            tHtml('Request ID: <code>{0}</code>', [v]), utcTime(null, 'date', { empty: v, className: v }),
            utcTime('2025-07-04 09:30:00.5', 'datetime', { className: v }),
        ].map((p) => p.toString());
        for (const out of parts) {
            assert.doesNotMatch(out, /<(?:img|svg|script>)/i, `${v}: ${out}`);
            assert.doesNotMatch(out.replace(/="[^"]*"/g, ''), /"/, `${v}: ${out}`);
        }
    }
});

test('the sign-in page (#65 step 8h): its success text and return address add no structure and read back', () => {
    const login = (v: string): string => loginPage(context(), { success: v, returnUrl: v, forgotLink: false, token: 't' }).toString();
    const plain = structure(login(PLAIN));
    for (const v of hostile) {
        assert.deepEqual(structure(login(v)), plain, v);
        assert.ok(values(login(v)).includes(readBack(v)), v);
    }
});

// Every text of the data and of the address in each tab of the Reports page (#65 step 9), all of them at once
const DAY = '2026-12-22', TIME = '2026-12-01 10:00:00';
const ctx = context({ user: {}, lang: 'de' });
const reportItem = (v: string): ReportItem => ({
    id: 1, name: v, type: 1, quantity: 5, minimum: 9, location: v, checkedOut: 1, lost: 1, maintenance: 0, sku: v, category: v, categoryId: 1, expiry: DAY,
    description: v, scanWarning: v,
});
const checkoutRow = (v: string): CheckoutRow => ({
    id: 1, itemId: 1, itemName: v, itemLocation: v, sku: v, kitName: v, checkedOutBy: v, checkPlace: null, storedBy: v, clientId: 7, clientName: v, quantity: 1, checkedOutAt: TIME,
    checkedInAt: null, writtenOffAt: null, writtenOffBy: null, jobNumber: v, notes: v, standing: 'Checked out', daysOut: 21, serial: v, installed: null, expectedBack: false, machine: null, service: { id: 1, name: v },
});
const lostRow = (v: string): LostRow => ({
    itemId: 1, itemName: v, itemLocation: v, sku: v, lastCheckedOutBy: v, storedBy: v, clientName: v, quantity: 1, lostAt: TIME, jobNumber: v, notes: v,
    writtenOffAt: TIME, writtenOffBy: v, serial: v, asset: v, condition: { id: 1, name: v, color: v }, direct: false, wasIn: null,
});
const pieceRow = (v: string): PieceRow => ({
    itemName: v, sku: v, serial: v, asset: v, condition: { id: 1, name: v, color: v }, location: v, state: 'Checked out', person: v, storedBy: v, clientName: `${v}2`, check: null, installed: null, machine: null, expectedBack: false,
});
const softwareRow = (v: string): SoftwareRow => ({
    id: 1, name: v, version: v, label: v, isLicence: true, seats: 1, used: 1, endsOn: DAY, nextCheckOn: DAY, state: 'expired',
    device: { unitId: 1, itemId: 1, item: v, sku: v, serialNumber: v, asset: v, place: v, around: [v], holder: () => v },
});
const NONE_ASIDE = { pieces: new Map<number, number>(), consumables: new Map<number, number>() };
const SERVICES = (v: string): ServiceChoices => ({ name: v, entries: [{ id: 1, client: { id: 7, name: v }, name: v, number: v, startsOn: null, endsOn: null, notes: v }] });
const REPORT_TABS: Record<string, (v: string) => Iterable<Html>> = {
    stock: (v) => stockTab(ctx, { rows: [{ item: reportItem(v), available: 3, low: true }], totalItems: 1, totalQuantity: 5, lowStockCount: 1 }, DAY, { inCheck: new Map([[1, 1]]), installed: new Map([[1, 2]]), aside: NONE_ASIDE }),
    inventory: (v) => inventoryTab(ctx, [{ item: reportItem(v), available: 3 }], { inCheck: new Map(), installed: new Map([[1, 2]]), aside: NONE_ASIDE }, new Map([[1, new Map([[v, 2]])]]), new Map([[v, [{ id: 1, name: v }]]])),
    kits: (v) => kitsTab(ctx, [{ kit: reportItem(v), buildable: 0, memberCount: 1, shortfalls: [{ item: reportItem(v), perKit: 2, available: 1, short: 1 }], withoutQuantity: [reportItem(v)] }]),
    reconcile: (v) => reconcileTab(ctx, [{ kitCheckoutId: 1, kitItemId: 1, kitName: v, checkedOutBy: v, checkedOutAt: TIME, checkedInAt: TIME, lines: [] }]),
    expiry: (v) => expiryTab(ctx, { expired: [{ item: reportItem(v), expiry: DAY, days: -1 }], expiring: [{ item: reportItem(v), expiry: DAY, days: 3 }] }, NONE_ASIDE),
    barcodes: (v) => barcodesTab(ctx, {
        show: 'serials', hasSerials: true, hasSeals: true, labels: [{ name: v, code: v, place: v, ticked: true, size: v }], withoutSku: 1,
        shared: { rev: 'r', sizes: { sizes: [{ name: v, width: 62, height: 29 }], locations: v, uncategorized: v, categories: { 1: v } }, categoryList: [{ id: 1, name: v }] },
    }),
    activity: (v) => activityTab(ctx, { from: DAY, to: null }, [{ id: 1, username: v, action: v, details: v, timestamp: TIME }]),
    maintenance: (v) => maintenanceTab(ctx, {
        rows: [{ itemId: 1, name: v, sku: v, location: v, lastMaintained: DAY, nextDue: DAY, overdue: true, dueSoon: false, out: true, vendor: v }],
        overdueCount: 1, dueSoonCount: 0, outCount: 1,
    }),
    checkout: (v) => checkoutsTab(ctx, {
        filter: { show: 'Out', clientId: 7, service: 1, text: v, from: null, to: null, onlyOverdue: false, withUsed: false, withInstalled: false }, rows: [checkoutRow(v), { ...checkoutRow(v), standing: 'In check', checkPlace: v }],
        clients: new Map([[7, { name: v, number: v }]]), installed: { all: 2, here: 1 }, expected: true, prepared: true, services: SERVICES(v),
    }),
    'checkout&show=Installed': (v) => checkoutsTab(ctx, {
        filter: { show: 'Installed', clientId: 7, text: v, from: null, to: null, onlyOverdue: false, withUsed: false, withInstalled: true },
        rows: ([{ state: 'out', holder: v }, { state: 'out', client: { id: 7, name: v } }, { state: 'free', location: v, locationIn: [v] }, { state: 'check', location: v }] as const)
            .map((at) => ({ ...checkoutRow(v), standing: 'Installed', installed: { machine: v, in: [v], ...at }, expectedBack: true, machine: v })),
        clients: new Map([[7, { name: v, number: v }]]), installed: { all: 2, here: 1 }, expected: false, prepared: false, services: SERVICES(v),
    }),
    jobs: (v) => jobsTab(ctx, { client: v, jobNumber: v, item: v, show: 'All' }, [{
        jobNumber: v, lastActivityAt: TIME, consumables: [{ itemName: v, quantityUsed: 1, client: v }],
        reusables: [{ itemName: v, checkouts: [{ who: v, inMachine: true, quantity: 1, checkedOutAt: TIME, endedAt: null, duration: 1n, standing: 'Lost', expectedBack: true, client: v, serial: v }] }],
    }]),
    lost: (v) => lostTab(ctx, { writtenOff: true, from: DAY, to: DAY }, { rows: [lostRow(v), { ...lostRow(v), wasIn: { machine: v, in: [v] } }], total: 2 }, v),
    pieces: (v) => piecesTab(ctx, { filter: { text: v, onlyNumbered: true, condition: 1 }, name: v, conditions: [{ id: 1, name: v, color: v }], rows: [pieceRow(v), { ...pieceRow(v), state: 'Lost' }, { ...pieceRow(v), state: 'In check', person: null, clientName: null, check: { place: v } },
        { ...pieceRow(v), state: 'Installed', person: null, installed: { machine: v, in: [v], state: 'out', holder: v }, machine: v, expectedBack: true },
        { ...pieceRow(v), state: 'Lost', person: null, installed: { machine: v, in: [v], state: 'free', location: v }, machine: v }] }),
    software: (v) => softwareTab(ctx, { filter: { text: v, kind: 'licence', show: 'all' }, name: v, today: DAY, rows: [softwareRow(v), { ...softwareRow(v), device: null }] }),
};
const GATES = { roles: ['Admin'], modules: allOn(), reconcile: true, conditions: [], services: false, software: true };

test('the Reports page (#65 step 9): no text of a tab, a filter or the export link adds structure, and each reads back', () => {
    for (const [tab, rows] of Object.entries(REPORT_TABS)) {
        const page = (v: string): string => {
            const q = encodeURIComponent(v);
            const query = reportQuery(`http://node/Reports?tab=${tab}&q=${q}&client=${q}&job=${q}&item=${q}&pick=${q}&show=${q}&from=${q}`, GATES, DAY);
            assert.equal(query.tab.name, tab.split('&')[0]);
            return join([...reportsBody(ctx, query, GATES, 0, rows(v))]).toString();
        };
        const plain = structure(page(PLAIN));
        assert.ok(values(page(PLAIN)).includes(PLAIN), tab);
        for (const v of hostile) {
            assert.deepEqual(structure(page(v)), plain, `${tab}: ${v}`);
            assert.ok(values(page(v)).includes(readBack(v)), `${tab}: ${v}`);
        }
    }
});

// The values of the Clients page (#65 step 10f), one at a time
const CLIENT: ClientRow = {
    id: 1, number: 'n', firstName: 'f', lastName: null, phone: 'p', email: 'e', dateOfBirth: '1990-04-02', address: 'a', notes: 'x',
    createdAt: '2026-01-01 00:00:00', updatedAt: '2026-01-01 00:00:00', displayName: 'd',
};
const VIEW: ClientsView = {
    canManage: true, query: 'q', count: 1, open: 1, services: true, mapLinks: true, templates: [{ id: 1, next: 'K-1' }, { id: 2, next: 'X-1' }], imported: 'i', problem: 'p',
};
const CLIENTS: Record<string, (v: string) => { client?: Partial<ClientRow>; view?: Partial<ClientsView> }> = {
    displayName: (v) => ({ client: { displayName: v } }),
    number: (v) => ({ client: { number: v } }),
    phone: (v) => ({ client: { phone: v } }),
    address: (v) => ({ client: { address: v } }),
    query: (v) => ({ view: { query: v } }),
    template: (v) => ({ view: { templates: [{ id: 1, next: v }, { id: 2, next: 'X-1' }] } }),
    imported: (v) => ({ view: { imported: v } }),
    problem: (v) => ({ view: { problem: v } }),
};

test('the Clients page (#65 step 10f): no text of a client, the search or a message adds structure, and each reads back', () => {
    for (const [field, change] of Object.entries(CLIENTS)) {
        const page = (v: string): string => {
            const { client, view } = change(v);
            const rows = join([...clientRows(ctx, [{ ...CLIENT, ...client }])]);
            return clientsPage(ctx, { ...VIEW, ...view }, rows).toString();
        };
        const plain = structure(page(PLAIN));
        for (const v of hostile) {
            assert.deepEqual(structure(page(v)), plain, `${field}: ${v}`);
            assert.ok(values(page(v)).includes(readBack(v)), `${field}: ${v}`);
        }
    }
});

test('the Software page (#459): no name, version or search adds structure, and each reads back; notes and who checked are not on it', () => {
    const ENTRY: SoftwareEntry = { id: 1, name: 'n', version: 'v', seats: 5, hasKey: true, endsOn: '2027-01-14', isQuiet: false, remindDays: null, checkEvery: 1, checkUnit: 1, nextCheckOn: '2027-01-02', checkedOn: '2026-12-01', checkedBy: 'c', notes: 'x', updatedAt: '2026-01-01 00:00:00', used: 0, apart: null };
    const page = (entry: Partial<SoftwareEntry>, query = 'q'): string =>
        softwarePage(ctx, { query, kind: 'all', show: 'current', count: 1, isEmpty: false, isAnywhere: true, canManage: true, canPut: true, open: 1, add: null }, join([...rowsOfSoftware(ctx, '2026-12-15', [{ ...ENTRY, ...entry }])])).toString();
    for (const [field, shown, build] of [['name', true, (v: string) => page({ name: v })], ['version', true, (v: string) => page({ version: v })], ['query', true, (v: string) => page({}, v)], ['notes', false, (v: string) => page({ notes: v })], ['checkedBy', false, (v: string) => page({ checkedBy: v })]] as const) {
        const plain = structure(build(PLAIN));
        for (const v of hostile) {
            assert.deepEqual(structure(build(v)), plain, `${field}: ${v}`);
            if (shown) assert.ok(values(build(v)).includes(readBack(v)), `${field}: ${v}`);
            else assert.equal(values(build(v)), values(page({})), `${field}: ${v}`);
        }
    }
});

test('the Inventory page (#65 step 10h): no text of an item, a category, a tag, the search or the message adds structure, and each reads back', () => {
    const VALUES = { name: 'n', sku: 's', location: 'l', category: 'c', tag: 't', choice: 'k', serial: 'z', search: 'q', message: 'm' };
    const page = (more: Partial<typeof VALUES>): string => {
        const v = { ...VALUES, ...more };
        const row = { item: { ...reportItem('x'), name: v.name, sku: v.sku, location: v.location, category: v.category }, available: 3, states: ['low', 'lost', 'check'] as const, tags: [v.tag], serials: [v.serial], pictograms: ['Flammable'] };
        const list = { asked: [row], categories: [{ id: 1, name: v.choice, color: null, locationRequired: false, numberTemplateId: null }], rows: [row], total: 2, similar: true, ownNumbers: true, states: new Map([[null, 1]]), kinds: new Map(), hasKits: true, hasInstalled: true, hasCondition: true, hasAside: true };
        const query = { search: v.search, category: 1, state: 'low', type: 'kit', sort: '-qty', item: null, open: 1, row: null, message: `ok:${v.message}` } as const;
        return join([...inventoryBody(ctx, { query, list, canWrite: true }), rowAnswer(ctx, { query, list, canWrite: true })]).toString();
    };
    for (const field of Object.keys(VALUES)) {
        const plain = structure(page({ [field]: PLAIN }));
        for (const v of hostile) {
            assert.deepEqual(structure(page({ [field]: v })), plain, `${field}: ${v}`);
            assert.ok(values(page({ [field]: v })).includes(readBack(v)), `${field}: ${v}`);
        }
    }
});

test('the Terminal (#65 step 10f): no name, account, address or zone adds structure, and each reads back', () => {
    const FIELDS_SHOWN: Record<string, (v: string) => ContextOptions> = {
        name: (v) => ({ user: { name: v } }), returnUrl: (v) => ({ user: {}, returnUrl: v }), tz: (v) => ({ user: {}, tz: v }), account: (v) => ({ user: { account: v } }),
    };
    for (const [field, options] of Object.entries(FIELDS_SHOWN)) {
        const page = (v: string): string => terminalPage(context(options(v))).toString();
        const plain = structure(page(PLAIN));
        for (const v of hostile) {
            assert.deepEqual(structure(page(v)), plain, `${field}: ${v}`);
            // The account is masked by the fingerprint (<acct>), the zone is JSON
            if (field === 'name') assert.ok(values(page(v)).includes(readBack(v)), `${field}: ${v}`);
        }
    }
});

test('utcTime writes the tag helper\'s form', () => {
    assert.equal(utcTime('2025-07-04 09:30:00.5', 'datetime').toString(),
        '<time datetime="2025-07-04T09:30:00.500Z" data-fmt="datetime" class="js-dt">Jul 4, 2025 9:30 AM</time>');
    assert.equal(utcTime('2025-03-03 14:05:09.1239', 'date').toString(),
        '<time datetime="2025-03-03T14:05:09.123Z" data-fmt="date" class="js-dt">Mar 3, 2025</time>');
    assert.equal(utcTime('2025-11-30 21:07:00', 'date').toString(),
        '<time datetime="2025-11-30T21:07:00.000Z" data-fmt="date" class="js-dt">Nov 30, 2025</time>');
    assert.equal(utcTime('2099-07-04 00:00:00', 'datetime-short').toString(),
        '<time datetime="2099-07-04T00:00:00.000Z" data-fmt="datetime-short" class="js-dt">Jul 4, 12:00 AM</time>');
    assert.equal(utcTime(null).toString(), '<time>—</time>');
});
