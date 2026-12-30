// What the tabs of the Reports page write (#65 step 9): the counts with their singular, the line about the time zone of
// the days while the site has none, the Kit choice of the type filters, the list of kits to reconcile for a role that may
// not count, and the reasons of an incomplete kit.
import assert from 'node:assert/strict';
import test from 'node:test';
import type { CheckoutRow } from '../src/modules/reports/data/checkout-list.ts';
import { NO_JOB_FILTER, type JobCheckout } from '../src/modules/reports/data/jobs.ts';
import type { LostRow } from '../src/modules/reports/data/lost.ts';
import type { CheckoutState, LabelKind } from '../src/modules/reports/query.ts';
import { activityTab } from '../src/modules/reports/view/activity.ts';
import { barcodesTab, type BarcodeData } from '../src/modules/reports/view/barcodes.ts';
import { checkoutsTab } from '../src/modules/reports/view/checkouts.ts';
import { expiryTab } from '../src/modules/reports/view/expiry.ts';
import { inventoryTab } from '../src/modules/reports/view/inventory.ts';
import { jobsTab } from '../src/modules/reports/view/jobs.ts';
import { kitsTab } from '../src/modules/reports/view/kits.ts';
import { lostTab } from '../src/modules/reports/view/lost.ts';
import type { Held } from '../src/modules/reports/view/pagers.ts';
import { reconcileTab } from '../src/modules/reports/view/reconcile.ts';
import { stockTab } from '../src/modules/reports/view/stock.ts';
import { NONE } from '../src/modules/labels/sizes.ts';
import type { Html } from '../src/pages/html.ts';
import { sideList } from '../src/pages/side-list.ts';
import type { PageContext } from '../src/pages/context.ts';
import type { ReportItem } from '../src/stock/items.ts';
import { allOn, context } from './pages-helpers.ts';

const TODAY = '2026-12-22', TIME = '2026-12-01 10:00:00';
const text = (parts: Iterable<Html>): string => [...parts].map(String).join('').replace(/\s+/g, ' ');
const item = (more: Partial<ReportItem> = {}): ReportItem => ({
    id: 1, name: 'Fuel', type: 0, quantity: 5, minimum: 0, location: null, checkedOut: 0, lost: 0, maintenance: 0, sku: null, category: null, categoryId: null,
    expiry: null, description: null, scanWarning: null, ...more,
});
const KIT = item({ id: 2, name: 'Set', type: 2 });
const checkoutRow = (quantity: number): CheckoutRow => ({
    id: 1, itemId: 1, itemName: 'Drill', itemLocation: null, sku: null, kitName: null, checkedOutBy: 'Sam', checkPlace: null, storedBy: 'Sam', clientId: null, clientName: null, quantity,
    checkedOutAt: TIME, checkedInAt: null, writtenOffAt: null, writtenOffBy: null, jobNumber: null, notes: null, standing: 'Checked out', daysOut: 1, serial: null, installed: null, expectedBack: false, machine: null, service: null,
});
const lostRow = (quantity: number): LostRow => ({
    itemId: 1, itemName: 'Drill', itemLocation: null, sku: null, lastCheckedOutBy: 'Sam', storedBy: 'Sam', clientName: null, quantity, lostAt: TIME, jobNumber: null, notes: null,
    writtenOffAt: null, writtenOffBy: null, serial: null, asset: null, condition: null, direct: false, wasIn: null,
});
const checkouts = (ctx: PageContext, show: CheckoutState, rows: readonly CheckoutRow[] = []): string => text(checkoutsTab(ctx, {
    filter: { show, clientId: null, text: null, from: null, to: null, onlyOverdue: false, withUsed: false, withInstalled: false }, rows, clients: new Map(), installed: { all: 0, here: 0 }, expected: false, prepared: false, services: null,
}));
const lost = (ctx: PageContext, writtenOff: boolean, rows: readonly LostRow[] = []): string =>
    text(lostTab(ctx, { from: null, to: null, writtenOff }, { rows, total: rows.reduce((sum, r) => sum + r.quantity, 0) }));
const NONE_ASIDE = { pieces: new Map<number, number>(), consumables: new Map<number, number>() };
const NOTHING: Held = { inCheck: new Map(), installed: new Map(), aside: NONE_ASIDE };
const stock = (ctx: PageContext, items: readonly ReportItem[], held = NOTHING): string => text(stockTab(ctx,
    { rows: items.map((i) => ({ item: i, available: 1, low: false })), totalItems: items.length, totalQuantity: 1, lowStockCount: 0 }, TODAY, held));
const inventory = (ctx: PageContext, items: readonly ReportItem[], own: ReadonlyMap<number, ReadonlyMap<string, number>> = new Map(), held = NOTHING): string =>
    text(inventoryTab(ctx, items.map((i) => ({ item: i, available: 1 })), held, own, new Map()));

test('what is out, what is lost and what is counted, with one and with more', () => {
    const cases: [string, number, string, string, string][] = [
        ['en', 1, '<strong>1 piece</strong> currently checked out (checkouts: 1).', '<strong>1 piece</strong> marked as lost.', 'Total: 1 item<'],
        ['en', 2, '<strong>2 pieces</strong> currently checked out (checkouts: 1).', '<strong>2 pieces</strong> marked as lost.', 'Total: 2 items<'],
        ['de', 1, '<strong>1 Stück</strong> derzeit ausgeliehen (Ausleihen: 1).', '<strong>1 Stück</strong> als verloren gemeldet.', 'Gesamt: 1 Artikel<'],
        ['de', 2, '<strong>2 Stück</strong> derzeit ausgeliehen (Ausleihen: 1).', '<strong>2 Stück</strong> als verloren gemeldet.', 'Gesamt: 2 Artikel<'],
    ];
    for (const [lang, count, out, gone, counted] of cases) {
        const ctx = context({ user: {}, lang });
        assert.ok(checkouts(ctx, 'Out', [checkoutRow(count)]).includes(out), out);
        assert.ok(lost(ctx, false, [lostRow(count)]).includes(gone), gone);
        assert.ok(inventory(ctx, Array.from({ length: count }, () => item())).includes(counted), counted);
    }
});

test('while the site has no time zone or an unknown one, a line above the days names the one they are counted in', () => {
    const withDays = (ctx: PageContext): string[] => [checkouts(ctx, 'Returned'), lost(ctx, true), text(activityTab(ctx, { from: null, to: null }, []))];
    const without = (ctx: PageContext): string[] => [checkouts(ctx, 'Out'), lost(ctx, false), stock(ctx, [])];
    const unset = { user: {}, tz: '', zone: 'Asia/Kolkata' };
    for (const page of withDays(context(unset))) {
        const note = page.indexOf('Dates are counted in the server&#39;s time zone (Asia/Kolkata). <a href="/Settings?tab=general">Set the time zone</a>');
        assert.ok(note >= 0 && note < page.indexOf('<form'), page.slice(0, 600));
    }
    for (const role of ['Manager', 'Viewer'])
        for (const page of withDays(context({ ...unset, lang: 'de', roles: [role] }))) {
            assert.ok(page.includes('Datumsangaben werden in der Zeitzone des Servers gezählt (Asia/Kolkata).'), role);
            assert.ok(!page.includes('/Settings?tab=general'), role);
        }
    // A zone the server does not know, as only a changed database holds one: the days are counted in the server's own then too
    const unknown = { user: {}, tz: 'W. Europe Standard Time', zone: 'Asia/Kolkata' };
    for (const page of withDays(context(unknown))) assert.ok(page.includes('server&#39;s time zone (Asia/Kolkata). <a href="/Settings?tab=general">'));
    for (const page of [...without(context(unset)), ...without(context(unknown)), ...withDays(context({ user: {} }))]) assert.ok(!page.includes('time zone'));
});

test('the type filters offer Kit while the kits module is on and the list has one', () => {
    const option = '<option value="Kit">Kit</option> </select>';
    for (const tab of [stock, inventory]) {
        assert.ok(tab(context({ user: {} }), [item(), KIT]).includes(option));
        assert.ok(!tab(context({ user: {} }), [item()]).includes('value="Kit"'));
        assert.ok(!tab(context({ user: {}, modules: allOn('kits') }), [item(), KIT]).includes('value="Kit"'));
    }
});

test('an overdue checkout says so on the screen only, and what became of a checkout has its icon and its word', () => {
    const ctx = context({ user: {} }), overdue = '<span class="il-st il-st-warn il-late no-print"><i class="bi bi-clock-history" aria-hidden="true"></i>Overdue</span>';
    assert.ok(checkouts(ctx, 'Out', [{ ...checkoutRow(1), daysOut: 9 }]).includes(`${overdue}9</td>`));
    assert.ok(!checkouts(ctx, 'Out', [checkoutRow(1)]).includes('Overdue</span>'));
    const all = checkouts(ctx, 'All', [checkoutRow(1), { ...checkoutRow(1), standing: 'Lost' }, { ...checkoutRow(1), standing: 'Returned' }]);
    assert.ok(!all.includes('Overdue</span>'));
    const late = checkouts(ctx, 'All', [{ ...checkoutRow(1), daysOut: 9 }, { ...checkoutRow(1), standing: 'Lost', daysOut: 9 }]);
    assert.equal(late.split(`Checked out</span> <div class="no-print">${overdue.replace(' il-late no-print', '')}</div></td>`).length, 2);
    assert.equal(late.split('Overdue</span>').length, 2, 'not a lost one, also when it has no date');
    for (const [tone, icon, word] of [['', 'box-arrow-up-right', 'Checked out'], [' il-st-bad', 'x-circle', 'Lost'], [' il-st-ok', 'check-circle', 'Returned']])
        assert.ok(all.includes(`<span class="il-st${tone}"><i class="bi bi-${icon}" aria-hidden="true"></i>${word}</span>`), word);
});

test('Jobs: a part that is expected back says so below its state, as the list of checkouts does (#11)', () => {
    const row = (expectedBack: boolean): JobCheckout => ({ who: 'PC', inMachine: true, quantity: 1, checkedOutAt: TIME, endedAt: null, duration: 1n, standing: 'Installed', expectedBack, client: 'Acme', serial: null });
    const jobs = (back: boolean): string => text(jobsTab(context({ user: {} }), NO_JOB_FILTER, [{ jobNumber: 'J-1', lastActivityAt: TIME, consumables: [], reusables: [{ itemName: 'RAM', checkouts: [row(back)] }] }]));
    assert.deepEqual([jobs(true), jobs(false)].map((page) => [page.includes('Installed</span>'), page.includes('Expected back</span>')]), [[true, true], [true, false]]);
});

test('Expiry: what expires today says so, and a single day is one day', () => {
    const says = (lang: string): (string | undefined)[] => [0, 1, 2].map((days) => text(expiryTab(context({ user: {}, lang }), { expired: [], expiring: [{ item: item({}), expiry: '2026-05-01', days }] }, NONE_ASIDE))
        .match(/bi-clock-history" aria-hidden="true"><\/i>([^<]*)<\/span>/)?.[1]);
    assert.deepEqual([says('en'), says('de')], [['today', '1 day', '2 days'], ['heute', '1 Tag', '2 Tage']]);
});

test('Activity: the entries in the language of the page, and the search box finds them by its words; markup is text, an unknown line is as stored', () => {
    const line = "'Max' checked out 2x '<i>Saw</i> \"5'", rows = [line, "Something '<i>' else", null].map((details, i) => ({ id: i, username: 'alex', action: 'CheckOut', details, timestamp: TIME }));
    const said = (lang: string): string => text(activityTab(context({ user: {}, lang }), { from: null, to: null } as never, rows as never));
    const [de, en] = [said('de'), said('en')];
    assert.equal(de.split('„Max“ hat 2x „&lt;i&gt;Saw&lt;/i&gt; &quot;5“ ausgeliehen').length, 3, 'shown, and for the search box');
    assert.equal(en.split('checked out 2x').length, 3);
    for (const page of [de, en]) assert.ok(!page.includes('<i>') && page.includes('&lt;i&gt;&#39; else'), page);
});

test('the serial number of a piece is below the name of its item, in the jobs below who had it; without one the row is as ever (#10)', () => {
    const ctx = context({ user: {}, lang: 'de' }), line = ' <div class="text-muted small fw-normal text-break">S/N F&amp;1</div>';
    const checkout = (serial: string | null): JobCheckout => ({ who: 'Sam', inMachine: false, quantity: 1, checkedOutAt: TIME, endedAt: TIME, duration: 1n, standing: 'Returned', expectedBack: false, client: 'Acme', serial });
    const jobs = (serial: string | null): string => text(jobsTab(ctx, NO_JOB_FILTER, [{ jobNumber: 'J-1', lastActivityAt: TIME, consumables: [], reusables: [{ itemName: 'Drill', checkouts: [checkout(serial)] }] }]));
    for (const [page, at] of [[(serial: string | null) => checkouts(ctx, 'Out', [{ ...checkoutRow(1), kitName: 'Set', serial }]), 'Drill'],
        [(serial: string | null) => checkouts(ctx, 'All', [{ ...checkoutRow(1), serial }]), 'Drill'], [jobs, 'Acme</div>'],
        [(serial: string | null) => lost(ctx, true, [{ ...lostRow(1), notes: 'wet', serial }]), 'Drill']] as const) {
        const numbered = page('F&1');
        assert.ok(numbered.includes(`${at}${line}`), numbered);
        assert.equal(numbered.replace(line, '').replace('F&amp;1">', '">'), page(null));
    }
    // The search box above the list finds it too
    assert.ok(lost(ctx, false, [{ ...lostRow(1), serial: 'F&1' }]).includes('data-search="Drill Sam F&amp;1">'));
});

test('Stock and Take Inventory: what is in check and what is installed are lines below the available pieces and not out (#11)', () => {
    const ctx = context({ user: {}, lang: 'de' }), some = [item({ type: 1, checkedOut: 6 })], line = (words: string): string => `<div class="text-muted small fw-normal text-nowrap">${words}</div>`;
    const held = (inCheck: number, installed: number): Held => ({ inCheck: new Map([[1, inCheck]]), installed: new Map([[1, installed]]), aside: NONE_ASIDE });
    for (const page of [(of: Held) => stock(ctx, some, of), (of: Held) => inventory(ctx, some, undefined, of)]) {
        const out = (of: Held): string => [...page(of).matchAll(/<td class="text-end[^"]* d-lg-table-cell">([^<]*)<\/td>/g)].at(-2)![1]!;
        assert.ok(page(held(1, 2)).includes(`>1${line('In Prüfung: 1')}${line('Eingebaut: 2')}</td>`));
        assert.ok(page(held(0, 2)).includes(`>1${line('Eingebaut: 2')}</td>`));
        assert.deepEqual([out(NOTHING), out(held(1, 0)), out(held(1, 2)), out(held(2, 4))], ['6', '5', '3', '-']);
    }
});

test('a lost part says which machine it was in last, and the search box finds it by that (#11)', () => {
    const row = { ...lostRow(1), lastCheckedOutBy: 'as stored', wasIn: { machine: 'Adapter (S/N A&1)', in: ['Laptop (S/N L1)'] } };
    const page = lost(context({ user: {}, lang: 'de' }), false, [row]);
    assert.ok(page.includes('<td>Zuletzt eingebaut in Adapter (S/N A&amp;1), in Laptop (S/N L1)</td>'));
    assert.match(page, /data-search="Drill Zuletzt eingebaut in Adapter \(S\/N A&amp;1\), in Laptop \(S\/N L1\) /);
    assert.ok(!page.includes('as stored'));
});

test('Take Inventory names the shelves single pieces have of their own, and the filter by location has them (#10)', () => {
    const ctx = context({ user: {}, lang: 'de' }), items = [item({ type: 1, location: 'Zelt' }), item({ id: 3, name: 'Rope', location: 'Aal' })];
    const page = inventory(ctx, items, new Map([[1, new Map([['Zug', 1], ['Äste "1"', 2]])]]));
    assert.ok(page.includes('data-location="Zelt" data-shelves="[&quot;Zug&quot;,&quot;Äste \\&quot;1\\&quot;&quot;]" data-search="Fuel Zelt Zug Äste &quot;1&quot;">'), page);
    assert.ok(page.includes('>Zelt<div>Äste &quot;1&quot;: 2</div><div>Zug: 1</div></td>'));
    assert.deepEqual([...page.split('id="f-inv-location"')[1]!.split('</select>')[0]!.matchAll(/<option value="([^"]+)">/g)].map((m) => m[1]), ['Aal', 'Äste &quot;1&quot;', 'Zelt', 'Zug']);
    assert.ok(page.includes('data-location="Aal" data-search="Rope Aal">') && page.includes('>Aal</td>'), 'an item without such a piece is as ever');
});

test('the Barcode Sheet: a third button for the serial numbers, only while there is one (#10)', () => {
    const label = { name: 'Drill', code: 'FXC', place: 'Shelf B', ticked: true, size: null };
    const sheet = (lang: string, show: LabelKind, more: Partial<BarcodeData> = {}): string => text(barcodesTab(context({ user: {}, lang }),
        { show, hasSerials: true, hasSeals: false, labels: [label], withoutSku: 0, shared: { sizes: NONE, rev: '', categoryList: null }, ...more }));
    const chips = (page: string): [string, boolean][] => [...page.matchAll(/<a href="\/Reports\?tab=barcodes([^"]*)" class="il-chip"( aria-current="true")?>/g)].map((m) => [m[1]!, m[2] !== undefined]);
    for (const [show, query] of [['items', ''], ['locations', '&show=locations'], ['serials', '&show=serials']] as const) {
        assert.deepEqual(chips(sheet('en', show)), ['', '&show=locations', '&show=serials'].map((q) => [q, q === query]), show);
        if (show !== 'serials') assert.deepEqual(chips(sheet('en', show, { hasSerials: false })), ['', '&show=locations'].map((q) => [q, q === query]), show);
    }
    // And one for the seals while their module is on (#460): seal-labels.test.ts
    for (const show of ['items', 'seals'] as const) assert.deepEqual(chips(sheet('en', show, { hasSeals: true })).at(-1), ['&show=seals', show === 'seals']);
    const page = sheet('de', 'serials');
    assert.match(page, /<\/i>Seriennummern<\/a>/);
    assert.match(page, /placeholder="Name oder Seriennummer suchen…"/);
    assert.match(page, /data-name="Drill" data-sku-val="FXC" data-location="Shelf B" data-pick="1">/);
    assert.match(page, /<div class="barcode-sku">FXC<\/div>/);
    // The box to tick names the piece, as all pieces of an item have the same name
    const boxes = (show: LabelKind): string | undefined => sheet('en', show).match(/barcode-tick no-print" aria-label="([^"]*)"/)?.[1];
    assert.deepEqual([boxes('serials'), boxes('items'), boxes('locations')], ['Drill, FXC', 'Drill', 'Drill']);
    // Its address, while there is none: said so, and the list that is shown has its button
    const none = sheet('de', 'serials', { hasSerials: false, labels: [] });
    assert.deepEqual([chips(none).at(-1), none.includes('Es gibt noch keine Seriennummern.'), none.includes('SKU')], [['&show=serials', true], true, false]);
    assert.ok(sheet('de', 'locations', { labels: [] }).includes('Es gibt noch keine Lagerorte.'));
});

test('the list beside a page: groups with and without a title, one marked tab, and the same tabs in the select', () => {
    const link = (label: string, active = false) => ({ href: `/Settings?tab=${label}`, icon: 'bi-tag', label, active });
    const page = text([sideList('Set & go', [{ title: null, links: [link('a')] }, { title: '<b>', links: [link('b', true), link('c')] }])]);
    assert.equal(page.match(/aria-label="Set &amp; go"/g)!.length, 2);
    assert.deepEqual([...page.matchAll(/class="page-sidenav-section">(.*?)<\/div>/g)].map((m) => m[1]), ['&lt;b&gt;']);
    assert.deepEqual([...page.matchAll(/<option value="([^"]*)"( selected="selected")?>/g)].map((m) => [m[1], m[2] !== undefined]),
        [['/Settings?tab=a', false], ['/Settings?tab=b', true], ['/Settings?tab=c', false]]);
    assert.deepEqual([...page.matchAll(/<a href="([^"]*)" class="nav-link il-line( active" aria-current="page)?">/g)].map((m) => [m[1], m[2] !== undefined]),
        [['/Settings?tab=a', false], ['/Settings?tab=b', true], ['/Settings?tab=c', false]]);
});

test('only who may count has the button of a kit to reconcile and its column', () => {
    const tab = (role: string): string => text(reconcileTab(context({ user: {}, roles: [role] }),
        [{ kitCheckoutId: 7, kitItemId: 2, kitName: 'Set', checkedOutBy: 'Sam', checkedOutAt: TIME, checkedInAt: TIME, lines: [] }]));
    for (const role of ['Admin', 'Manager', 'Viewer']) {
        const page = tab(role), counts = role !== 'Viewer';
        assert.ok(page.includes('>Set</td>'), role);
        assert.deepEqual([page.includes('openReconcile(7)'), page.includes('>Action</th>')], [counts, counts], role);
        assert.equal(page.match(/<th[ >]/g)!.length, page.match(/<td[ >]/g)!.length, role);
    }
});

test('an incomplete kit: a member without a quantity has its own line, and the card counts every line', () => {
    const kits = [
        { kit: KIT, buildable: 0, memberCount: 2, shortfalls: [{ item: item({ name: 'Rope' }), perKit: 4, available: 1, short: 3 }], withoutQuantity: [item()] },
        { kit: item({ id: 3, name: 'Minus', type: 2 }), buildable: -3, memberCount: 1, shortfalls: [{ item: item(), perKit: 1, available: -3, short: 4 }], withoutQuantity: [] },
    ];
    const page = text(kitsTab(context({ user: {}, lang: 'de' }), kits));
    assert.match(page, /<span class="fw-semibold">Fuel<\/span> <span class="text-muted">- Menge pro Kit fehlt<\/span> <\/li>/);
    assert.match(page, /<span class="il-boxed">-3<\/span>/);
    assert.equal(page.match(/<li>/g)!.length, 3);
    assert.match(page, /<b class="il-num">3<\/b><span>Fehlende Artikel<\/span>/);
});
