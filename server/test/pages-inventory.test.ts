// The Inventory page in Node (#65 step 10h; modules/inventory): who may open it and what each role gets, the search and
// the category, the message and the item of the address, the badges, the hazard pictograms, a long list, a request given
// up, 503, the error page and HEAD, and GET /api/inventory/form-data. The contract test compares the whole pages with
// those of the .NET app.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test, type TestContext } from 'node:test';
import { createApp, CULTURE_HEADER, KEY_HEADER, ROLES_HEADER } from '../src/app.ts';
import type { Db } from '../src/db/sqlite.ts';
import { dbAccess, type DbAccess } from '../src/lib/db-access.ts';
import { inventoryList, inventoryQuery } from '../src/modules/inventory/data.ts';
import { addNames, pictogramNames, pictureOf } from '../src/modules/inventory/pictograms.ts';
import { encodeShell, SHELL_HEADER } from '../src/pages/context.ts';
import { CLIENT_NUMBER, ITEM_NUMBER } from '../src/stock/numbers.ts';
import { USER_HEADER } from '../src/visitor.ts';
import { allOn, assets, shell, texts } from './pages-helpers.ts';
import { signinDb, write } from './signin-helpers.ts';
import { add, addItem, addPart, addRecord, addTag, addUnit, AT, CONSUMABLE, KIT, REUSABLE } from './stock-read-helpers.ts';
import { NOW, setting } from './step7-helpers.ts';

const recorded = JSON.parse(readFileSync(new URL('../../tests/contract/expected/headers.json', import.meta.url), 'utf8')) as
    Record<string, { names: string[]; cacheControl: string | null }>;
const KEY = 'inventory-test-'.padEnd(43, 'k');
const USER = Buffer.from(JSON.stringify({ id: 7, username: 'kim', account: '7:2026' })).toString('base64url');
const ROLES = ['Admin', 'Manager', 'Staff', 'Viewer'], WRITERS = ['Admin', 'Manager'];
const NO_MATCH = /<section class="il-sheet il-inv"(?:(?!<template|<\/section>)[\s\S])*<p>No items found\.<\/p>\s*<div class="no-print">\s*<a class="btn il-btn" href="\/Inventory">Clear filters<\/a>/;

interface Ask { readonly lang?: string; readonly roles?: string | null; readonly method?: string; readonly zone?: string; readonly now?: number; readonly signal?: AbortSignal }

function serve(file: string | null, wrap: (db: DbAccess) => DbAccess = (db) => db) {
    const lines: string[] = [];
    let time = NOW;
    const app = createApp(KEY, texts, (level, msg) => lines.push(`${level} ${msg}`), { assets, db: file === null ? null : wrap(dbAccess(file)), now: () => time });
    const send = async (path: string, { lang = 'en', roles = 'Admin', method = 'GET', zone, now = NOW, signal }: Ask = {}): Promise<Response> => {
        time = now;
        const h: Record<string, string> = {
            [KEY_HEADER]: KEY, [CULTURE_HEADER]: lang, [USER_HEADER]: USER,
            [SHELL_HEADER]: encodeShell(shell({ user: { name: 'kim', account: '7-2026' }, path: path.split('?')[0], returnUrl: encodeURIComponent(path), zone })),
        };
        if (roles !== null) h[ROLES_HEADER] = roles;
        return app.request(new Request(`http://node${path}`, { method, headers: h, ...(signal === undefined ? {} : { signal }) }));
    };
    return { send, lines, page: async (path: string, ask: Ask = {}) => (await send(path, ask)).text() };
}

/** Five items of two categories; the page lists them by name. */
function database(t: TestContext): string {
    const file = signinDb(t);
    add(file, 'Categories', { Id: 1, Name: 'Tools', Color: '#112233', LocationRequired: 0 });
    add(file, 'Categories', { Id: 2, Name: 'Cables', LocationRequired: 1 });
    addItem(file, 1, CONSUMABLE, { Name: 'Glue', SKU: 'G-1', Location: 'Shelf <1>', CategoryId: 1, Quantity: 5, MinimumQuantity: 5, ExpiryDate: '2026-12-15' });
    addItem(file, 2, REUSABLE, { Name: 'Drill', CategoryId: 1, Quantity: 3, CheckedOutCount: 1, LostCount: 0, OutForMaintenanceCount: 0 });
    addItem(file, 3, REUSABLE, { Name: 'Saw', CategoryId: 2, Quantity: 4, CheckedOutCount: 1, LostCount: 1, OutForMaintenanceCount: 0 });
    addItem(file, 4, KIT, { Name: 'Set', Quantity: 0 });
    addItem(file, 5, CONSUMABLE, { Name: 'Tape', Quantity: 9, SKU: '', Location: '' });
    addPart(file, 4, 1, 2);
    addTag(file, 1, 'zebra', 2, 3);
    addTag(file, 2, 'Äpfel', 2);
    return file;
}
const names = (page: string): string[] => [...page.matchAll(/<b title="([^"]*)"/g)].map((m) => m[1]!);
/** The cells of an item's row, without tags. */
function cells(page: string, name: string): string[] {
    const row = page.split('<tr class="inventory-row il-row"').slice(1).map((r) => r.slice(0, r.indexOf('</tr>'))).find((r) => names(r)[0] === name)!;
    return [...row.matchAll(/<td\b[^>]*>(.*?)<\/td>/gs)].map((m) => m[1]!.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim());
}

test('every signed-in role reads the list; the windows and the buttons are for Admin and Manager', async (t) => {
    const { page } = serve(database(t));
    for (const roles of ROLES) {
        const text = await page('/Inventory', { roles });
        assert.deepEqual(names(text), ['Drill', 'Glue', 'Saw', 'Set', 'Tape'], roles);
        for (const part of ['openAddItemModal()', 'id="addItemModal"', 'id="importModal"', 'id="metadataExplorerModal"', 'id="deleteModal"', 'id="btn-delete-item"', 'inventory-add.js'])
            assert.equal(text.includes(part), WRITERS.includes(roles), `${roles} ${part}`);
        assert.ok(text.includes('<span>5 items</span>'));
        assert.equal(cells(text, 'Glue').length, 10);
    }
    assert.match(await page('/Inventory', { lang: 'de' }), /<title>Inventar - ItemLogistics<\/title>/);
});

test('the cells of a row: type, category, empty and missing values, counts, states, and the text the filter reads', async (t) => {
    const { page } = serve(database(t));
    const text = await page('/Inventory');
    assert.deepEqual(cells(text, 'Glue').slice(1, 10), ['Consumable', 'Tools', 'G-1', 'Shelf &lt;1&gt;', '5', '5 available', '5', 'Dec 15, 2026', 'Low Stock Expiring soon']);
    assert.deepEqual(cells(text, 'Drill').slice(1, 10), ['Reusable', 'Tools', '-', '-', '3', '2 of 3 available', '0', '-', 'Checked Out']);
    assert.deepEqual(cells(text, 'Saw').slice(4, 10), ['-', '4', '2 of 4 available', '0', '-', 'Lost Checked Out']);
    assert.deepEqual(cells(text, 'Set').slice(1, 7), ['Kit', '-', '-', '-', '0', '2 available'], 'two sets can be built');
    assert.deepEqual(cells(text, 'Tape').slice(2, 5), ['-', '', ''], 'only a missing value is a dash');
    assert.ok(text.includes('data-search="Drill   Tools Äpfel zebra"') && text.includes('data-search="Glue G-1 Shelf &lt;1&gt; Tools "'));
    // The name is a button: the kind in words, below it the number and the category, on a phone the place and the number
    assert.equal(cells(text, 'Glue')[0], 'Consumable Glue G-1 · Tools Shelf &lt;1&gt; · G-1');
    assert.equal(cells(text, 'Set')[0], 'Kit Set');
    assert.match(text, /<td class="il-c-name"><button type="button" class="il-inv-name">/);
});

test('the filter and the search find an item by the serial number of a piece; a row without one is as ever', async (t) => {
    const file = database(t);
    const { page } = serve(file);
    // Without the token, which is another one on every page
    const list = async () => (await page('/Inventory')).replaceAll(/(\bvalue=")[\w-]{86}"/g, '$1"');
    const before = await list();
    addUnit(file, 2, 'Old', { RetiredAt: AT });
    // Left by an older release
    addUnit(file, 1, 'Left');
    assert.equal(await list(), before);
    addUnit(file, 2, 'FXC');
    addUnit(file, 2, '8Q "7"');
    addUnit(file, 3, 'fxc');
    const text = await list();
    assert.ok(text.includes('data-search="Drill   Tools Äpfel zebra FXC 8Q &quot;7&quot;"') && text.includes('data-search="Saw   Cables zebra fxc"'));
    assert.equal(text.replaceAll(/ FXC 8Q &quot;7&quot;| fxc/g, ''), before, 'nothing else of the page changes');
    assert.deepEqual([names(await page('/Inventory?q=fxc')), names(await page('/Inventory?q=old'))], [['Drill', 'Saw'], []]);
});

test('the state of the expiry date at -1, 0, 30 and 31 days, counted by the day of the site\'s zone', async (t) => {
    const file = signinDb(t);
    for (const [id, day] of [[1, '2026-12-14'], [2, '2026-12-15'], [3, '2027-01-14'], [4, '2027-01-15']] as const) addItem(file, id, CONSUMABLE, { Quantity: 1, MinimumQuantity: -1, ExpiryDate: day });
    const { page } = serve(file);
    const shown = async (ask: Ask = {}) => { const text = await page('/Inventory', ask); return [1, 2, 3, 4].map((id) => cells(text, `item ${id}`)[9]); };
    const days = ['Expired', 'Expiring soon', 'Expiring soon', ''];
    const dates = await page('/Inventory');
    assert.deepEqual([1, 2, 3, 4].map((id) => cells(dates, `item ${id}`)[8]), ['Dec 14, 2026', 'Dec 15, 2026', 'Jan 14, 2027', 'Jan 15, 2027']);
    assert.deepEqual(await shown(), days);
    // 23:30 UTC on the 15th is the 16th in Berlin and still the 15th in New York; 00:30 UTC on the 16th as well
    const late = Date.UTC(2026, 11, 15, 23, 30);
    assert.deepEqual(await shown({ now: late, zone: 'Europe/Berlin' }), ['Expired', 'Expired', 'Expiring soon', 'Expiring soon']);
    assert.deepEqual(await shown({ now: late, zone: 'America/New_York' }), days);
    assert.deepEqual(await shown({ now: late + 3_600_000, zone: 'America/New_York' }), days);
});

test('the search reads name, SKU, place, description, category and tags; the category narrows what it found', async (t) => {
    const file = database(t);
    write(file, ["UPDATE InventoryItems SET Description = 'Two parts' WHERE Id = 1"]);
    const { page } = serve(file);
    const found = async (query: string) => names(await page(`/Inventory${query}`));
    for (const [query, items] of [
        ['?q=g-1', ['Glue']], ['?q=SHELF', ['Glue']], ['?q=parts', ['Glue']], ['?q=cable', ['Saw']], ['?q=zeb', ['Drill', 'Saw']], ['?q=%25', []],
        ['?q=zeb&category=1', ['Drill']], ['?category=1', ['Drill', 'Glue']], ['?category=9', []], ['?category=x', ['Drill', 'Glue', 'Saw', 'Set', 'Tape']],
        ['?category=%202%20&category=1', ['Saw']], ['?q=%20&q=glue', ['Drill', 'Glue', 'Saw', 'Set', 'Tape']], ['?Q=tape', ['Tape']],
    ] as const) assert.deepEqual(await found(query), [...items], query);
    // How many of how many: the total is that of the search, before the category
    const both = await page('/Inventory?q=zeb&category=1');
    assert.ok(both.includes('Showing <strong>1</strong> of <strong>2</strong> items') && both.includes('Clear filters'));
    assert.match(both, /<option value="1" selected="selected">Tools<\/option>/);
    assert.ok((await page('/Inventory?q=glue')).includes('<span>1 item</span>'));
    const odd = await page('/Inventory?q=%22%3E%3Cb%3E');
    assert.ok(odd.includes('value="&quot;&gt;&lt;b&gt;"') && !odd.includes('"><b>'));
    assert.ok(!/<\/template>[\s\S]*Clear filters|Clear filters[\s\S]*<template/.test(await page('/Inventory')));
});

test('inventoryList: total before the category filter, pictograms only with the module', async (t) => {
    const file = database(t);
    for (const [id, item, names, at] of [[1, 1, 'Flammable; ;Corrosive', '2026-01-01 00:00:00'], [2, 1, 'flammable;Irritant', '2026-02-01 00:00:00'], [3, 2, null, AT]] as const)
        add(file, 'SafetyDataSheets', { Id: id, InventoryItemId: item, Source: 'Test', ChemicalName: 'Glue', Pictograms: names, FetchedAt: at });
    const read = (query: string, off: string | null = null) => dbAccess(file).readPaged((db) =>
        inventoryList(db, inventoryQuery(`http://node/Inventory${query}`), { modules: allOn(off), canWrite: true, today: '2026-12-15', now: NOW, texts: { lang: 'en', t: (key) => key }, place: (name) => name ?? '' }));
    const list = await read('?q=l&category=1');
    assert.deepEqual([list.rows.map((r) => r.item.name), list.total, list.categories.map((c) => c.name)], [['Drill', 'Glue'], 3, ['Cables', 'Tools']]);
    const glue = async (off: string | null) => (await read('', off)).rows.find((r) => r.item.name === 'Glue')!.pictograms;
    assert.deepEqual(await glue(null), ['flammable', 'Irritant', 'Corrosive'], 'the newest sheet first, each name once');
    assert.deepEqual(await glue('sds'), []);
});

test('a hazard name gives its picture, the special words before the general ones', () => {
    for (const [name, picture] of [
        ['Explosive', 'GHS01'], ['FLAMMABLE', 'GHS02'], ['Oxidizing', 'GHS03'], ['Compressed Gas', 'GHS04'], ['Gas cylinder', 'GHS04'], ['Corrosive', 'GHS05'],
        ['Acute Toxicity', 'GHS06'], ['Toxic', 'GHS06'], ['Environmental Hazard', 'GHS09'], ['Health Hazard', 'GHS08'], ['Irritant', 'GHS07'], ['Harmful', 'GHS07'], ['Other', null], ['', null],
    ] as const) assert.equal(pictureOf(name), picture, name);
    assert.deepEqual(pictogramNames(' A; ;B;'), ['A', 'B']);
    assert.deepEqual(pictogramNames(null), []);
    const known = ['Toxic'];
    addNames(known, ['TOXIC', 'Harmful']);
    assert.deepEqual(known, ['Toxic', 'Harmful']);
    // The item window draws them with ghsPictogramImg of site.js: the same words in the same order
    const words = (file: string) => [...readFileSync(new URL(`../../${file}`, import.meta.url), 'utf8').matchAll(/\['([a-z ]+)', '(GHS\d\d)'\]/g)].map((m) => [m[1], m[2]]);
    const ours = words('server/src/modules/inventory/pictograms.ts');
    assert.equal(ours.length, 12);
    assert.deepEqual(words('server/wwwroot/js/site.js'), ours);
});

test('?item= and ?open= name the item beside the list or wide, ?importResult= shows a message as text', async (t) => {
    const { page } = serve(database(t));
    for (const [query, open] of [['', null], ['?open=2', '2'], ['?open=99', '99'], ['?open=-1', '-1'], ['?open=x', null], ['?open=2147483648', null], ['?open=1%22', null]] as const)
        for (const [asked, isWide] of [[query, open !== null], [query.replace('open', 'item'), false]] as const) {
            const split = /<div class="il-split( is-wide)?"(?: data-item="([^"]*)")?>/.exec(await page(`/Inventory${asked}`))!;
            assert.deepEqual([split[2] ?? null, split[1] !== undefined], [open, isWide], asked);
        }
    for (const [result, colour, text] of [['ok:3 items: imported', 'success', '3 items: imported'], ['warn:One', 'warning', 'One'], ['error:Two', 'danger', 'Two'], ['Three', 'danger', 'Three'],
        ['ok:<b>x</b>', 'success', '&lt;b&gt;x&lt;/b&gt;']] as const) {
        const shown = (await page(`/Inventory?importResult=${encodeURIComponent(result)}`)).match(/<div class="alert alert-(\w+) alert-dismissible fade show">\s*(.*?)\s*<button/s)!;
        assert.deepEqual(shown.slice(1), [colour, text], result);
    }
    assert.ok(!(await page('/Inventory?importResult=%20')).includes('alert-dismissible fade show'));
});

test('?row= answers the row of an item and those that share its stock, with the numbers of the chips, to who may read the page', async (t) => {
    const file = database(t), { page, send } = serve(file);
    const chips = (text: string) => [...text.matchAll(/<a class="il-chip"[^>]*>(?:<i[^>]*><\/i>)?([^<]*)<\/a>/g)].map((m) => m[1]!);
    for (const roles of ROLES) {
        const text = await page('/Inventory?row=2', { roles }), whole = await page('/Inventory', { roles });
        assert.deepEqual([names(text), /<html|<script|af-token/.test(text)], [['Drill'], false], roles);
        assert.deepEqual(cells(text, 'Drill'), cells(whole, 'Drill'), roles);
        assert.deepEqual(chips(text), chips(whole), roles);
    }
    // The set is built from the glue: a booking of one changes what is available of the other
    assert.deepEqual([names(await page('/Inventory?row=1')).toSorted(), names(await page('/Inventory?row=4')).toSorted()], [['Glue', 'Set'], ['Glue', 'Set']]);
    // The filters decide on the numbers, not on the row: it stays until the next filter
    const filtered = await page('/Inventory?q=tape&state=low&row=2'), list = await page('/Inventory?q=tape&state=low');
    assert.deepEqual([names(filtered), chips(filtered)], [['Drill'], chips(list)]);
    assert.deepEqual(names(await page('/Inventory?row=99')), [], 'an item that is gone has no row');
    assert.deepEqual(names(await page('/Inventory?row=x')).length, 5, 'no number: the page');
    const row = await send('/Inventory?row=2'), whole = await send('/Inventory');
    for (const name of ['cache-control', 'content-type']) assert.equal(row.headers.get(name), whole.headers.get(name), name);
    assert.equal((await send('/Inventory?row=2', { roles: null })).status, (await send('/Inventory', { roles: null })).status);
    assert.match(await page('/Inventory?row=1', { lang: 'de' }), /Verbrauch/);
});

test('the item is shown in a panel beside the list, not in a window as well, and the search of the list is the desk field', async (t) => {
    const { page } = serve(database(t));
    for (const roles of ROLES) {
        const text = await page('/Inventory?q=%22zeb%22', { roles });
        assert.deepEqual([text.split('id="item-panel"').length, text.includes('id="itemDetailModal"'), text.split('id="modal-item-name"').length], [2, false, 2], roles);
        assert.equal(/<input\b[^>]*\bid="desk-q"[^>]*>/.exec(text)?.[0].match(/\bvalue="([^"]*)"/)?.[1], '&quot;zeb&quot;', roles);
        assert.equal(text.includes('id="inv-q"'), false);
        assert.equal(/<section[^>]*id="item-panel"[^>]*>/.exec(text)![0].includes('data-can-write="1"'), WRITERS.includes(roles), roles);
    }
    const other = serve(signinDb(t));    // without an item there is no list, and the window as on every other page
    const empty = await other.page('/Inventory');
    assert.deepEqual([empty.includes('id="item-panel"'), empty.includes('id="itemDetailModal"')], [false, true]);
});

test('without an item: only who has the window is offered to add one', async (t) => {
    const { page } = serve(signinDb(t));
    for (const roles of ROLES) {
        const text = await page('/Inventory', { roles });
        assert.ok(text.includes('No items yet. The cat is waiting.') && text.includes('<svg class="brand-mark" width="84"') && !text.includes('No items found.') && !text.includes('il-chips') && !text.includes('id="inv-tbody"') && !text.includes('0 items'));
        const empty = text.slice(text.indexOf('id="inventory-empty"'));
        assert.equal(empty.slice(0, empty.indexOf('</div>')).includes('onclick="openAddItemModal()"'), WRITERS.includes(roles), roles);
        // A search that finds nothing is no empty inventory
        const search = await page('/Inventory?q=nothing', { roles });
        assert.ok(NO_MATCH.test(search) && !search.includes('id="inventory-empty"'));
        assert.equal(search.includes('data-add-searched'), WRITERS.includes(roles), roles);
    }
    assert.ok((await page('/Inventory', { lang: 'de' })).includes('Noch keine Artikel. Die Katze wartet.'));
});

test('a search or a category without a hit among the items shows no cat', async (t) => {
    const { page } = serve(database(t));
    for (const query of ['?q=nothing-has-this-name', '?category=9999']) {
        const text = await page(`/Inventory${query}`);
        assert.ok(NO_MATCH.test(text) && !text.includes('id="inventory-empty"') && !/first item|openAddItemModal\(\);return/.test(text), query);
    }
    assert.ok((await page('/Inventory?q=nothing-has-this-name', { lang: 'de' })).includes('<p>Keine Artikel gefunden.</p>'));
    assert.ok(!NO_MATCH.test(await page('/Inventory')));
});

test('the parts of the modules: kits, lookup and the numbers of the import', async (t) => {
    const file = database(t);
    const { page } = serve(file);
    const has = async (part: string) => (await page('/Inventory')).includes(part);
    for (const [module, parts] of [['kits', ['id="add-type-kit"']], ['lookup', ['openMetadataExplorer()', 'Lookup Product', 'metadata-explorer.js']]] as const)
        for (const on of [true, false]) {
            setting(file, `module.${module}.enabled`, String(on));
            for (const part of parts) assert.equal(await has(part), on, `${part} ${on}`);
        }
    setting(file, 'module.numbers.enabled', 'true');
    add(file, 'NumberTemplates', { Id: 1, Kind: CLIENT_NUMBER, Prefix: 'C-', NextNumber: 1, Digits: 1 });
    assert.equal(await has('name="giveNumbers"'), false, 'no template for items');
    add(file, 'NumberTemplates', { Id: 2, Kind: ITEM_NUMBER, Prefix: 'I-', NextNumber: 1, Digits: 1 });
    assert.equal(await has('name="giveNumbers"'), true);
    setting(file, 'module.numbers.enabled', 'false');
    assert.equal(await has('name="giveNumbers"'), false);
});

test('the old edit address leads to the list with the item opened, for Admin and Manager', async (t) => {
    const { send } = serve(database(t));
    for (const [query, open] of [['?id=3', '3'], ['?id=99', '99'], ['?id=', '0'], ['', '0'], ['?id=abc', '0'], ['?id=1&id=2', '1']] as const) {
        const res = await send(`/Inventory/Edit${query}`);
        assert.deepEqual([res.status, res.headers.get('location'), await res.text()], [302, `/Inventory?open=${open}`, ''], query);
    }
    for (const roles of ['Staff', 'Viewer', null]) assert.equal((await send('/Inventory/Edit?id=3', { roles })).status, 403, String(roles));
});

test('form-data: categories, places and tags for every role, with an item also the item', async (t) => {
    const file = database(t);
    for (const [id, name] of [[1, 'zoo'], [2, 'Äcker'], [3, 'Zelt']] as const) add(file, 'Locations', { Id: id, Name: name });
    addRecord(file, 1, 2);
    const { send } = serve(file);
    const lists = {
        categories: [{ id: 2, name: 'Cables', color: null, locationRequired: true, numberTemplateId: null }, { id: 1, name: 'Tools', color: '#112233', locationRequired: false, numberTemplateId: null }],
        locations: ['Äcker', 'Zelt', 'zoo'], tags: ['zebra', 'Äpfel'],
    };
    for (const roles of ROLES) assert.deepEqual(await (await send('/api/inventory/form-data', { roles })).json(), lists, roles);
    const { item, ...rest } = await (await send('/api/inventory/form-data?item=1', { lang: 'de' })).json() as { item: Record<string, unknown> };
    assert.deepEqual(rest, lists);
    assert.deepEqual(item, {
        id: 1, name: 'Glue', quantity: 5, availableQuantity: 5, description: null, location: 'Shelf <1>', sku: 'G-1', minimumQuantity: 5, itemType: 'Consumable',
        checkedOutCount: 0, lostCount: 0, isLowStock: true, scanWarning: null, createdAt: '2026-01-05T08:00:00.000Z', updatedAt: '2026-01-05T08:00:00.000Z', categoryId: 1, categoryName: 'Tools',
        expiryDate: '2026-12-15', isPublic: false, categoryColor: '#112233', tags: [], metadataImageUrl: null, metadataBrand: null, metadataCategory: null, metadataDescription: null,
        allowPartial: false, buildableQuantity: 0, components: null, locationRequired: false,
    });
    const kit = (await (await send('/api/inventory/form-data?item=4')).json() as { item: Record<string, unknown> }).item;
    assert.deepEqual([kit['availableQuantity'], kit['buildableQuantity'], kit['components']],
        [2, 2, [{ componentItemId: 1, name: 'Glue', sku: 'G-1', itemType: 'Consumable', perKitQuantity: 2, availableQuantity: 5 }]]);
    for (const query of ['?item=99', '?item=x', '?item=']) {
        const res = await send(`/api/inventory/form-data${query}`, { lang: 'de' });
        assert.deepEqual([res.status, await res.json()], [404, { error: 'Artikel nicht gefunden.' }], query);
    }
    assert.equal((await send('/api/inventory/form-data', { roles: null })).status, 403);
});

test('form-data: every field of the item, as the edit window sends it back on save', async (t) => {
    const file = signinDb(t);
    add(file, 'NumberTemplates', { Id: 7, Kind: ITEM_NUMBER, Prefix: 'I-', NextNumber: 1, Digits: 1 });
    add(file, 'Categories', { Id: 3, Name: 'Acids', Color: '#aa0000', LocationRequired: 0, NumberTemplateId: 7 });
    add(file, 'ProductMetadata', { Id: 9, Barcode: '4001', Source: 'Test', Name: 'Product', FetchedAt: AT, Brand: 'Brand', Category: 'Product category', Description: 'Product text', ImageUrl: 'https://example.test/a.png' });
    const full = { Description: 'Own text', SKU: 'F-1', Location: 'Shelf', CategoryId: 3, Quantity: 9, MinimumQuantity: 2, ExpiryDate: '2027-02-03', ScanWarning: 'Wear gloves',
        LocationRequired: 1, IsPublic: 1, SelectedMetadataId: 9, IsMetadataMatched: 1, UpdatedAt: '2026-02-06 09:10:11' };
    addItem(file, 1, REUSABLE, { ...full, CheckedOutCount: 3, LostCount: 1, OutForMaintenanceCount: 0 });
    addItem(file, 2, KIT, { Quantity: 0, AllowPartial: 1 });
    addTag(file, 4, 'red', 1);
    addTag(file, 5, 'Blue', 1);
    const { send } = serve(file);
    const read = async (id: number) => await (await send(`/api/inventory/form-data?item=${id}`)).json() as { item: Record<string, unknown>; categories: unknown[] };
    const { item, categories } = await read(1);
    assert.deepEqual(categories, [{ id: 3, name: 'Acids', color: '#aa0000', locationRequired: false, numberTemplateId: 7 }]);
    assert.deepEqual(item, {
        id: 1, name: 'item 1', quantity: 9, availableQuantity: 5, description: 'Own text', location: 'Shelf', sku: 'F-1', minimumQuantity: 2, itemType: 'Reusable',
        checkedOutCount: 3, lostCount: 1, isLowStock: false, scanWarning: 'Wear gloves', createdAt: '2026-01-05T08:00:00.000Z', updatedAt: '2026-02-06T09:10:11.000Z', categoryId: 3, categoryName: 'Acids',
        expiryDate: '2027-02-03', isPublic: true, categoryColor: '#aa0000', tags: [{ id: 5, name: 'Blue' }, { id: 4, name: 'red' }], metadataImageUrl: 'https://example.test/a.png', metadataBrand: 'Brand',
        metadataCategory: 'Product category', metadataDescription: 'Product text', allowPartial: false, buildableQuantity: 0, components: null, locationRequired: true,
    });
    assert.equal((await read(2)).item['allowPartial'], true);
});

test('503 without the database, the error page with the frame when it fails, HEAD, and the recorded headers', async (t) => {
    const { send } = serve(database(t));
    for (const path of ['/Inventory', '/Inventory/Edit?id=1', '/api/inventory/form-data']) assert.equal((await serve(null).send(path)).status, 503, path);
    assert.equal((await send('/Inventory', { roles: null })).status, 403);
    const res = await send('/Inventory'), was = recorded['inventory|admin|en']!;
    assert.deepEqual([res.status, res.headers.get('cache-control'), res.headers.get('x-frame-options')], [200, was.cacheControl, 'SAMEORIGIN']);
    for (const path of ['/Inventory', '/Inventory?open=1']) {
        const head = await send(path, { method: 'HEAD' });
        assert.deepEqual([head.status, head.headers.get('content-type'), await head.text()], [200, res.headers.get('content-type'), ''], path);
    }
    const broken = serve(database(t), (db) => ({ ...db, readPaged: () => Promise.reject(new Error('broken')) }));
    const failed = await broken.send('/Inventory');
    assert.equal(failed.status, 500);
    assert.match(await failed.text(), /Something went wrong[\s\S]*<\/html>/);
});

/** 5,000 items, more than one page of rows and more than one part of the markup. */
function longList(t: TestContext): string {
    const file = signinDb(t);
    write(file, [`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 5000)
        INSERT INTO InventoryItems (Name, Quantity, LocationRequired, MinimumQuantity, IsPublic, IsMetadataMatched, CreatedAt, UpdatedAt, CreatedByUserId, ItemType)
        SELECT printf('item %05d', i), 1, 0, 0, 0, 0, '${AT}', '${AT}', 1, 0 FROM n`]);
    return file;
}

test('a long list: every row once, read in pages of 1,000 rows and rendered in parts', async (t) => {
    let most = 0, body = '', length = 0;
    const { send } = serve(longList(t), (real) => ({
        ...real,
        readPaged: (read) => real.readPaged((db) => {
            const prepare = db.prepare.bind(db);
            db.prepare = ((sql: string) => {
                const statement = prepare(sql);
                const rows = statement.all.bind(statement) as (...params: unknown[]) => Record<string, unknown>[];
                statement.all = ((...params: unknown[]) => {
                    const found = rows(...params);
                    most = Math.max(most, found.length);
                    return found;
                }) as typeof statement.all;
                return statement;
            }) as Db['prepare'];
            return read(db);
        }),
    }));
    const reader = (await send('/Inventory?q=ITEM')).body!.getReader();
    const utf8 = new TextDecoder();
    // The answer comes in the parts it was rendered in, with the event loop free between them
    for (let part = await reader.read(); !part.done; part = await reader.read()) {
        const text = utf8.decode(part.value as Uint8Array, { stream: true });
        length = Math.max(length, text.split('<tr class="inventory-row il-row"').length - 1);
        body += text;
    }
    const listed = names(body);
    assert.deepEqual([listed.length, new Set(listed).size, listed[0], listed.at(-1)], [5000, 5000, 'item 00001', 'item 05000']);
    assert.ok(body.includes('<span>5000 items</span>'));
    assert.equal(most, 1000, 'rows of one statement');
    assert.ok(length > 0 && length <= 500, `${length} rows in one part`);
});

test('a request given up: the read stops at its next page, the markup at its next part, one debug line', async (t) => {
    const file = longList(t);
    for (const when of ['reading', 'rendering']) {
        const stop = new AbortController();
        let pages = 0;
        const { send, lines } = serve(file, (real) => ({
            ...real,
            readPaged: async (body) => {
                const read = await real.readPaged((db) => {
                    const prepare = db.prepare.bind(db);
                    db.prepare = ((sql: string) => {
                        if (/FROM "InventoryItems"/.test(sql) && ++pages === 2 && when === 'reading') stop.abort();
                        return prepare(sql);
                    }) as Db['prepare'];
                    return body(db);
                });
                if (when === 'rendering') stop.abort();
                return read;
            },
        }));
        const res = await send('/Inventory', { signal: stop.signal });
        assert.deepEqual([res.status, await res.text(), lines], [400, '', ['debug request aborted']], when);
        assert.equal(when === 'reading' ? pages === 2 : pages > 2, true, `${when}: ${pages} pages`);
    }
});
