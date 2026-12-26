// t-products.mjs <port>: the products of the barcode lookup in the browser (#336): the window with several to choose from, opened
// from the window "Add item" and from the short form of the scan window, what it says without one, and the window "Product Metadata"
// with the stored ones, each refreshed or deleted. The answers of the lookup are made up here; t-lookup has those of the server.
import { DatabaseSync } from 'node:sqlite';
import { dbFile, ok, open, settled, summary, toasts, until, watchCalls, watchToasts } from './lib.mjs';
const port = +process.argv[2], HOSTILE = '<b title="x">Q\'s</b> & Co';
const db = (sql, ...values) => { const d = new DatabaseSync(dbFile(port), { timeout: 20000 }); try { return d.prepare(sql).all(...values).map(r => ({ ...r })); } finally { d.close(); } };
const { browser, page } = await open(port, { locale: 'en-US', serviceWorkers: 'block', onContext: async c => { await watchCalls(c); await watchToasts(c); } }), errors = []; page.on('pageerror', e => errors.push(e.message));
const same = (is, want, what) => ok(JSON.stringify(is) === JSON.stringify(want), what, is);
const text = async at => (await at.innerText()).replace(/\s+/g, ' ').trim(), seen = id => page.locator('#' + id).isVisible(), value = id => page.inputValue('#' + id);
const said = async () => { let all = []; await until(async () => (all = [...all, ...await toasts(page)]).length > 0); return all.join('|'); };
const PIXEL = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
await page.route('**/picture/*', r => (r.request().url().endsWith('gone.png') ? r.fulfill({ status: 404 }) : r.fulfill({ contentType: 'image/png', body: PIXEL })));

// ── Several products to choose from ──
let answer; const asked = []; await page.route('**/api/barcode-lookup*', r => { asked.push(new URL(r.request().url()).searchParams.get('barcode')); return answer(r); });
const none = { description: null, imageUrl: null, brand: null, category: null, size: null, weight: null }, json = body => r => r.fulfill({ json: body });
const found = [{ id: 11, source: 'openlibrary', name: HOSTILE, description: 'x'.repeat(200) + 'yz', imageUrl: '/picture/there.png?a=1&b="2"', brand: HOSTILE, category: 'Pens', size: '5 pcs', weight: '20 g' },
  { ...none, id: 12, source: 'openfoodfacts', name: 'Plain pen', description: 'y'.repeat(200) }, { ...none, id: 13, source: 'elsewhere', name: 'Third', imageUrl: '/picture/gone.png' }];
const results = page.locator('#upc-lookup-results'), cards = results.locator('.card'), waiting = () => seen('upc-lookup-spinner');
const closeLookup = async () => { await page.click('#upcLookupModal .modal-header .btn-close'); await page.locator('#upcLookupModal').waitFor({ state: 'hidden' }); };
const press = () => page.click('#addItemModal button[onclick^="openUpcLookup("]');
const lookUp = async (barcode, reply) => { answer = reply; await page.fill('#add-sku', barcode); await press(); await page.locator('#upcLookupModal.show').waitFor(); await settled(page); };
await page.goto('/Inventory'); await page.evaluate(() => openAddItemModal()); await page.locator('#addItemModal.show').waitFor();
await page.fill('#add-sku', '  '); await press(); const please = page.getByText('Please enter or scan a barcode first.'); await please.waitFor();
same([asked.length, await seen('upcLookupModal')], [0, false], 'without a barcode it asks for one, and no window opens');
let go; const late = new Promise(r => { go = r; }); answer = async r => { await late; await r.fulfill({ json: found }); };
await page.fill('#add-sku', ' 40 1&2 '); await press(); await page.locator('#upc-lookup-spinner').waitFor(); same([await cards.count(), await seen('upc-lookup-empty'), asked.at(-1)], [0, false, '40 1&2'], 'while it is asked the window waits');
go(); await cards.first().waitFor(); await settled(page);
same([await cards.count(), await waiting(), await results.locator('b').count()], [3, false, 0], 'every product is there, markup as text');
same(await text(cards.nth(0)), `${HOSTILE} Open Library Brand: ${HOSTILE} Category: Pens Size: 5 pcs Weight: 20 g ${'x'.repeat(200)}... Use This`, 'with all that is known of it, a long text cut off');
same([await text(cards.nth(1)), await text(cards.nth(2))], [`Plain pen Open Food Facts ${'y'.repeat(200)} Use This`, 'Third elsewhere Use This'], 'and without a word about what is not');
same(await cards.nth(0).locator('img').evaluate(async i => [i.getAttribute('src'), (await i.decode(), i.naturalWidth), i.alt]), ['/picture/there.png?a=1&b="2"', 1, ''], 'the picture is shown');
ok(await until(async () => await results.locator('img:visible').count() === 1), 'one that does not load is not'); ok(await cards.nth(1).locator('.bi-image').isVisible(), 'and an icon stands for none');
await cards.nth(1).getByRole('button').click(); await page.locator('#upcLookupModal').waitFor({ state: 'hidden' });
same([await value('add-name'), await value('add-metadata-id'), await seen('add-match-badge')], ['Plain pen', '12', true], 'the one that is chosen gives the item its name and is linked');
await lookUp('40 1&2', json(found)); same([await value('add-metadata-id'), await seen('add-match-badge')], ['12', true], 'looked up again it stays linked'); await cards.nth(0).getByRole('button').click(); await page.locator('#upcLookupModal').waitFor({ state: 'hidden' });
same([await value('add-name'), await value('add-metadata-id')], [HOSTILE, '11'], 'until another one is chosen');

// ── Without one: each time the window had products before ──
for (const [what, reply, says] of [['nothing found', json([]), 'No products found for this barcode.'], ['no source could be reached', json({ success: false, error: `No connection to ${HOSTILE}.` }), `No connection to ${HOSTILE}.`],
  ['no answer', r => r.abort(), 'Lookup failed. Please try again.'], ['an answer that is no list', r => r.fulfill({ status: 502, body: 'Bad gateway' }), 'Lookup failed. Please try again.']]) {
  await lookUp('4001', json(found)); same([await cards.count(), await value('add-metadata-id'), await seen('add-match-badge')], [3, '', false], 'another barcode: the product of the one before is not linked any more');
  await cards.nth(1).getByRole('button').click(); await page.locator('#upcLookupModal').waitFor({ state: 'hidden' }); await page.fill('#add-name', 'Typed');
  await lookUp('4002', reply); same([await text(page.locator('#upcLookupModal .modal-body')), await waiting(), await value('add-metadata-id')], [says, false, ''], `${what}: it says so`);
  await page.evaluate(() => applyUpcMatch(0)); same(await value('add-name'), 'Typed', 'and there is none to choose'); await closeLookup();
}

// ── The short form of the scan window ──
const unknownCode = async code => { await page.goto('/Inventory'); await page.evaluate(code => openScannerModal(code), code); await page.locator('#not-found button').click(); await page.locator('#quick-add-form').waitFor(); await page.waitForFunction(() => document.activeElement.id === 'qa-name'); };
const lookUpScanned = async () => { answer = json(found); await page.click('#quick-add-form button[onclick="lookupQaBarcode()"]'); await page.locator('#upcLookupModal.show').waitFor(); await cards.nth(1).getByRole('button').click(); await page.locator('#upcLookupModal').waitFor({ state: 'hidden' }); };
await unknownCode('40055'); await lookUpScanned(); same([asked.at(-1), await value('qa-name'), await value('qa-metadata-id'), await seen('quick-add-form')], ['40055', 'Plain pen', '12', true], 'a product for the scanned code gives the new item its name and is linked');
await unknownCode('40055'); await page.fill('#qa-name', 'Typed'); await lookUpScanned(); same([await value('qa-name'), await value('qa-metadata-id')], ['Typed', ''], 'a name that is typed already stays, and nothing is linked');

// ── The stored products ──
db('DELETE FROM ProductMetadata'); const add = (barcode, source, name, rest = []) => db('INSERT INTO ProductMetadata (Barcode, Source, Name, Brand, Category, Size, Weight, ImageUrl, FetchedAt) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING Id id', barcode, source, name, ...[0, 1, 2, 3, 4].map(i => rest[i] ?? null), '2026-03-04 12:00:00')[0].id;
const first = add('40 01', 'openlibrary', HOSTILE, [HOSTILE, 'Pens', '5 pcs', '20 g', '/picture/there.png']), second = add('4002', 'upcitemdb', 'Second'), third = add('4003', 'elsewhere', 'Third', [null, null, null, null, '/picture/gone.png']);
db('UPDATE InventoryItems SET SelectedMetadataId = ? WHERE Id IN (SELECT Id FROM InventoryItems ORDER BY Id LIMIT 2)', first);
const rows = page.locator('#md-explorer-tbody tr'), openStored = async () => { await page.click('button[onclick="openMetadataExplorer()"]'); await page.locator('#metadataExplorerModal.show').waitFor(); await settled(page); };
const parts = async () => (await Promise.all(['loading', 'empty', 'error', 'table-wrap'].map(part => seen('md-explorer-' + part)))).map(Number).join(''), TABLE = '0001', EMPTY = '0100', ERROR = '0010', cells = row => row.locator('td').evaluateAll(all => all.slice(2).map(td => td.innerText.trim()));
await page.goto('/Inventory'); await openStored();
const day = await page.evaluate(() => new Date('2026-03-04T12:00:00Z').toLocaleDateString('en'));
same([await parts(), await cells(rows.nth(0))], [TABLE, ['40 01', 'Open Library', HOSTILE, HOSTILE, 'Pens', '5 pcs', '20 g', '2', day]], 'each with all that is known of it and how many items have it');
same([await cells(rows.nth(1)), await cells(rows.nth(2))].map(all => all.join()), [`4002,UPC Item DB,Second,-,-,-,-,0,${day}`, `4003,elsewhere,Third,-,-,-,-,0,${day}`], 'a dash for what is not');
ok(await until(async () => await rows.locator('img:visible').count() === 1) && await rows.nth(1).locator('.bi-image').isVisible(), 'the picture, or an icon');

const button = (row, what) => rows.nth(row).locator(`button[onclick="md${what}(this)"]`), refresh = async (row, reply) => { await page.route('**/api/metadata/*/refresh', reply, { times: 1 }); await button(row, 'Refresh').click(); return said(); };
await toasts(page); let release; const held = new Promise(r => { release = r; }); await page.route('**/api/metadata/*/refresh', async r => { await held; await r.fulfill({ json: { success: true, item: { ...found[0], id: second, barcode: '4002', source: 'upcitemdb', name: 'New name', fetchedAt: '2026-03-04T12:00:00Z', linkedCount: 0 } } }); }, { times: 1 });
await button(1, 'Refresh').click(); same([await button(1, 'Refresh').isDisabled(), await button(1, 'Refresh').locator('i.spin').count(), await button(0, 'Refresh').isDisabled()], [true, 1, false], 'while one is refreshed its arrow turns');
release(); same([await said(), (await cells(rows.nth(1)))[2], await button(1, 'Refresh').isDisabled(), await rows.locator('.spin').count()], ['Metadata refreshed.', 'New name', false, 0], 'then its row is the new one');
for (const [reply, says] of [[json({ success: false, error: `No ${HOSTILE}` }), `No ${HOSTILE}`], [json({ success: false }), 'No data returned from the source.'], [r => r.abort(), 'Refresh failed.'], [r => r.fulfill({ status: 500, body: '' }), 'Refresh failed.']])
  same([await refresh(1, reply), await button(1, 'Refresh').isDisabled(), await rows.locator('.spin').count(), (await cells(rows.nth(1)))[2]], [says, false, 0, 'New name'], `refused: ${says}`);

const stored = () => db('SELECT Id id FROM ProductMetadata ORDER BY Id').map(r => r.id), looks = async row => [await button(row, 'Delete').innerText(), await button(row, 'Delete').getAttribute('aria-label'), await button(row, 'Delete').getAttribute('title')];
// The question goes by itself after 4 s: here only when the test says so, else a slow computer would lose it between the two presses
await page.evaluate(() => { const start = window.setTimeout, stop = window.clearTimeout, held = window.__held = new Map(); let last = 1e9;
  window.setTimeout = (f, ms, ...rest) => { if (ms !== 4000) return start(f, ms, ...rest); held.set(++last, f); return last; }; window.clearTimeout = id => { if (!held.delete(id)) stop(id); }; });
await button(2, 'Delete').click(); same([await looks(2), await looks(0), stored().length], [['Confirm', 'Confirm', 'Delete'], ['', 'Delete', 'Delete'], 3], 'the first press on "Delete" only asks');
same([await page.evaluate(() => { const all = [...__held.values()]; __held.clear(); all.forEach(f => f()); return all.length; }), await looks(2)], [1, ['', 'Delete', 'Delete']], 'without a second one it is the button of before');
for (const [reply, says] of [[json({ success: false, error: `No ${HOSTILE}` }), `No ${HOSTILE}`], [json({ success: false }), 'Delete failed.'], [r => r.abort(), 'Delete failed.']]) {
  await page.route('**/api/metadata/*/delete', reply, { times: 1 }); await button(2, 'Delete').click(); await button(2, 'Delete').click();
  same([await said(), await looks(2), await button(2, 'Delete').isDisabled(), await rows.count()], [says, ['', 'Delete', 'Delete'], false, 3], `refused: ${says}`);
}
await button(2, 'Delete').click(); await button(2, 'Delete').click(); same([await said(), await rows.count(), stored(), await page.evaluate(() => __held.size)], ['Deleted.', 2, [first, second], 0], 'the second press deletes it');
await button(0, 'Delete').click(); await button(0, 'Delete').click(); same([await said(), await rows.count(), await parts()], ['Deleted. Unlinked from 2 items.', 1, TABLE], 'with the items it is taken from');
await button(0, 'Delete').click(); await button(0, 'Delete').click(); same([await said(), stored().length, await parts()], ['Deleted.', 0, EMPTY], 'the last one: the list says that it is empty');

// ── From one answer to the next in the same window ──
const reload = async reply => { if (reply) await page.route('**/api/metadata', reply, { times: 1 }); await page.click('button[onclick="loadMetadataExplorer()"]'); await settled(page); return parts(); };
same(await reload(r => r.fulfill({ status: 500 })), ERROR, 'an error instead of the list'); same(await text(page.locator('#md-explorer-error')), 'Could not load metadata.', 'which says so');
same(await reload(), EMPTY, 'empty again'); add('4004', 'openlibrary', 'Fourth'); same([await reload(), (await cells(rows.nth(0)))[2], await rows.count()], [TABLE, 'Fourth', 1], 'and with a new one');
same(await reload(r => r.abort()), ERROR, 'no answer'); await page.click('#metadataExplorerModal .btn-close'); await page.locator('#metadataExplorerModal').waitFor({ state: 'hidden' }); await openStored(); same([await parts(), await rows.count()], [TABLE, 1], 'opened again it is read again');
ok(!errors.length, 'no script errors', errors.join(' | '));
await browser.close(); summary();
