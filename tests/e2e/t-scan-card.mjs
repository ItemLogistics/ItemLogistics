// t-scan-card.mjs <port>: the scan window for one item at a time (#336): the card with its numbers, warnings, signs and picture,
// the choice from several, a new item for an unknown code, what is booked on the card and what is said when that fails, the
// camera and the photo in its place, and the page after the window is closed. "Scan several" is in t-scan-window, t-check and others.
import { ok, out, summary, launch, open, watchCalls, watchToasts, toasts, settled, until } from './lib.mjs';
import { DatabaseSync } from 'node:sqlite';
const port = +process.argv[2];
const db = (sql, ...a) => { const d = new DatabaseSync(new URL(`./.data/${port}/inventory-dev.db`, import.meta.url).pathname, { timeout: 20000 });
  try { return d.prepare(sql).all(...a); } finally { d.close(); } };
const row = sku => db('select * from InventoryItems where SKU=?', sku)[0];
db("insert or replace into AppSettings(Key,Value,UpdatedAt) values('module.sds.enabled','true','2026-01-01 00:00:00')");
const sheet = (sku, source, signal, signs) => db("insert into SafetyDataSheets(InventoryItemId,Source,ChemicalName,SignalWord,Pictograms,FetchedAt) values(?,?,'Test',?,?,'2026-01-01 00:00:00')", row(sku).Id, source, signal, signs);
sheet('IPA-1L', 'a', null, 'Flame'); sheet('IPA-1L', 'b', 'Danger', 'Irritant'); sheet('TP-4G', 'a', null, null);
db("update InventoryItems set Quantity=0 where SKU='TN-BK'"); db("update InventoryItems set Quantity=2, CheckedOutCount=2 where SKU='SW-24-10G'");

const first = await open(port), state = await first.context.storageState(); await first.browser.close();
const browser = await launch('chromium', { args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });
const errors = [], asked = [];
// A page of its own browser context. photo: as over HTTP, where a browser gives no camera
async function start({ photo = false } = {}) {
  const context = await browser.newContext({ baseURL: `http://localhost:${port}`, storageState: state, locale: 'en-US', viewport: { width: 1000, height: 1200 } });
  await watchCalls(context); await watchToasts(context); await context.route('**/always-on', route => route.continue());
  await context.addInitScript(photo => {
    if (photo) Object.defineProperty(window, 'isSecureContext', { value: false });
    window.__codes = [];
    window.BarcodeDetector = class { static async getSupportedFormats() { return ['ean_13', 'code_128']; } async detect() { return window.__codes.map(rawValue => ({ rawValue, format: 'code_128' })); } };
  }, photo);
  const page = await context.newPage(); page.on('pageerror', e => errors.push(e.message));
  page.on('dialog', async d => { asked.push(d.message()); await (page.says ?? (d => d.accept()))(d); });
  return page;
}
const p = await start(), ALERT = '#scanner-action-alert', FIELD = '#modal-manual-sku';
const has = (sel, name, page = p) => page.evaluate(([sel, name]) => document.querySelector(sel).classList.contains(name), [sel, name]);
const seen = async (...ids) => (await p.evaluate(ids => ids.filter(id => !document.getElementById(id).classList.contains('d-none')), ids)).join();
const text = async sel => (await p.locator(sel).innerText()).replace(/\s+/g, ' ').trim();
const value = id => p.inputValue('#' + id), cls = sel => p.getAttribute(sel, 'class');
const done = () => settled(p, { text: ALERT });
const PARTS = ['scanner-idle', 'scanner-active', 'scanner-processing', 'scanner-error', 'scanner-result'];
const CARD = ['reusable-actions', 'consumable-actions', 'not-found', 'search-results-picker', 'quick-add-form', 'scan-location', 'scan-warning', 'scan-maintenance-warning', 'scan-sds-section', 'item-image-container', 'item-stock-badge'];
// Opens the window and waits until it has faded in: only then the cursor is in the field, and before that it cannot be closed
const fresh = async (address = '/', page = p) => { await page.goto(address); await page.evaluate(() => new Promise(r => { document.getElementById('scannerModal').addEventListener('shown.bs.modal', () => r(), { once: true }); openScannerModal(); })); };
const look = async code => { await p.fill(FIELD, code); await p.press(FIELD, 'Enter'); return done(); };
// Closes the window with `act`. Gives back whether something was booked and what is kept to be said after a reload, at the moment
// it is closed: scanner.js has dealt with it by then
const closing = async act => {
  const closed = p.evaluate(() => new Promise(r => document.getElementById('scannerModal').addEventListener('hidden.bs.modal', () => r([_scannerDidAction, sessionStorage.getItem('_flash')].join()), { once: true })))
    .catch(() => 'the page was loaded again');
  await act(); return closed;
};
const sent = path => p.waitForRequest(r => r.method() === 'POST' && r.url().includes(path)).then(r => r.postDataJSON());

// ── The window and the card ──
await fresh();
ok(await seen(...PARTS) === 'scanner-idle' && await p.evaluate(() => document.activeElement.id) === 'modal-manual-sku', 'the window opens with the camera off and the cursor in the field', await seen(...PARTS));
ok(await text('#scanner-idle-label') === 'Click Start to activate camera' && await text('#scanBtn') === 'Start Camera', 'over HTTPS it offers the camera');
await look('NB-15-WS');
ok(await text('#item-name') === 'Laptop 15 inch Workstation' && await text('#item-meta') === 'Cabinet C1 · NB-15-WS' && await p.getAttribute('#item-edit-link', 'href') === '/Inventory/Edit?id=' + row('NB-15-WS').Id && !await has('#item-edit-link', 'd-none'), 'the card has name, place, code and the link to edit it');
ok(await seen(...PARTS, ...CARD) === 'scanner-result,reusable-actions', 'of a reusable item only its own form is shown', await seen(...PARTS, ...CARD));
ok(await text('#item-stats') === 'Total 3 Available 2 Checked Out 1' && await cls('#item-stats dd >> nth=1') === 'text-success' && await cls('#item-stats dd >> nth=0') === null, 'its numbers', await text('#item-stats'));
ok(/^Mia Vogt x1 .* Mark Lost Check In$/.test(await text('#checkout-list')) && !await has('#active-checkouts', 'd-none'), 'who has it, with the two buttons', await text('#checkout-list'));
ok(await p.evaluate(() => { const f = document.getElementById('modal-manual-sku'); return f.selectionStart === 0 && f.selectionEnd === 8; }), 'the code is selected for the next one');
await look('SFP-10G-SR'); ok((await text('#item-stats')).endsWith('Lost 1') && await cls('#item-stats dd >> nth=3') === 'text-danger', 'pieces that are lost are among the numbers', await text('#item-stats'));
await look('SW-24-10G'); ok(await text('#item-stock-badge') === 'Out of Stock' && await cls('#item-stock-badge') === 'il-st il-st-bad' && await cls('#item-stats dd >> nth=1') === 'text-danger', 'all are out: the badge says so', await cls('#item-stock-badge'));
await look('TN-BK'); ok(await text('#item-stock-badge') === 'Out of Stock' && await text('#item-stats') === 'In Stock 0 Min Qty 2', 'a consumable that is used up', await text('#item-stats'));
await look('PC-6A-3');
ok(await text('#item-stock-badge') === 'Low Stock' && await cls('#item-stock-badge') === 'il-st il-st-warn' && await cls('#item-stats dd >> nth=0') === 'text-warning', 'below its least number: "Low Stock"', await cls('#item-stock-badge'));
ok(await seen(...CARD) === 'consumable-actions,item-stock-badge', 'of a consumable only its own form is shown', await seen(...CARD));
await look('KIT-FIBER'); ok(await seen('reusable-actions', 'consumable-actions') === '' && /^Available \d+$/.test(await text('#item-stats')), 'a kit has no form here', await text('#item-stats'));
await look('SRV-1U-X2'); ok(await text('#scan-warning') === 'Two people to lift', 'what to know before it is lifted', await text('#scan-warning'));
await look('TL-SPLICER');
ok(await text('#scan-warning-text') === 'Use safety glasses' && /maintenance/i.test(await text('#scan-maintenance-text')) && await cls('#scan-maintenance-warning') === 'il-note il-note-alarm', 'maintenance that is overdue', await text('#scan-maintenance-text') + ' | ' + await cls('#scan-maintenance-warning'));
await look('TL-CABLE'); ok(await seen('scan-warning', 'scan-maintenance-warning') === '' && await text('#item-name') === 'Cable Tester', 'the next item has none of it');

// ── Signs of a safety data sheet ──
await look('IPA-1L');
ok(await seen('scan-sds-section') !== '' && await text('#scan-sds-signal') === 'Danger' && await p.locator('#scan-sds-pictograms img').count() === 2, 'the signal word and the signs of all sheets', await text('#scan-sds-section'));
await look('TP-4G'); ok(await seen('scan-sds-section') === '' && await p.locator('#scan-sds-pictograms img').count() === 0, 'a sheet without signs shows nothing');
let go; const gate = new Promise(r => { go = r; }), late = `**/api/sds/item/${row('IPA-1L').Id}`;
await p.route(late, async r => { await gate; await r.continue(); });
await p.fill(FIELD, 'IPA-1L'); await p.press(FIELD, 'Enter'); await until(async () => await text('#item-name') === 'Isopropyl Alcohol 1 l');
await p.fill(FIELD, 'VT-10'); await p.press(FIELD, 'Enter'); await until(async () => await text('#item-name') === 'Velcro Tape 10 m');
go(); await done(); await p.unroute(late); ok(await seen('scan-sds-section') === '', 'signs that come for the item before are not shown');

// ── Picture and product details ──
const product = more => p.route('**/api/inventory/status/*', async r => { const answer = await r.fetch(); await r.fulfill({ response: answer, json: { ...await answer.json(), ...more } }); });
await product({ metadataImageUrl: '/favicon.svg?x', metadataBrand: 'Acme <b>', metadataCategory: null, metadataDescription: 'Strong' }); await look('VT-10');
ok(await seen('item-image-container') !== '' && await p.getAttribute('#item-image', 'src') === '/favicon.svg?x', 'the picture of the product');
const details = async () => { await p.evaluate(() => showMetadataInfo()); await p.locator('#metadataInfoModal.show').waitFor(); return text('#metadataInfoModal .il-kv'); };
const inner = () => p.evaluate(() => ['metadata-info-image', 'metadata-info-placeholder'].map(id => document.getElementById(id).getAttribute(id.endsWith('image') ? 'src' : 'class')).join());
ok(await details() === 'Brand Acme <b> Category Not available Description Strong' && (await inner()).startsWith('/favicon.svg?x'), 'its details, and what is not known', await text('#metadataInfoModal .il-kv'));
const pictured = () => p.evaluate(() => ['metadata-info-image', 'metadata-info-placeholder'].filter(id => document.getElementById(id).checkVisibility()).join());
ok(await until(async () => await pictured() === 'metadata-info-image'), 'the picture stands in the place of the icon', await pictured());
await p.evaluate(() => bootstrap.Modal.getInstance(document.getElementById('metadataInfoModal')).hide()); await p.locator('#metadataInfoModal').waitFor({ state: 'hidden' });
await p.unroute('**/api/inventory/status/*');
// A picture that cannot be loaded, and one that comes when the next product is there already
const closed = async () => { await p.evaluate(() => bootstrap.Modal.getInstance(document.getElementById('metadataInfoModal')).hide()); await p.locator('#metadataInfoModal').waitFor({ state: 'hidden' }); };
await p.route('**/none.png', r => r.fulfill({ status: 404 })); await product({ metadataImageUrl: '/none.png' }); await look('VT-10'); const missing = p.waitForResponse('**/none.png'); await details(); await missing;
ok(await until(async () => await pictured() === 'metadata-info-placeholder'), 'one that cannot be loaded: the icon', await pictured()); await closed(); await p.unroute('**/api/inventory/status/*');
let send; const held = new Promise(done => { send = done; }); await p.route('**/slow.svg', async r => { await held; await r.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"/>' }).catch(() => {}); });
await product({ metadataImageUrl: '/slow.svg' }); await look('VT-10'); await details(); ok(await pictured() === 'metadata-info-placeholder', 'the icon until the picture is there', await pictured()); await closed();
await p.unroute('**/api/inventory/status/*'); await look('VT-10'); ok(await seen('item-image-container') === '', 'without a picture there is none');
await details(); send(); await p.evaluate(async () => { const one = new Image(); one.src = '/favicon.svg?after'; await one.decode(); }); ok(await pictured() === 'metadata-info-placeholder', 'the late picture of the product before is not shown', await pictured()); await closed();
await details(); ok(await p.locator('#metadata-info-image').isHidden() && await p.locator('#metadata-info-placeholder').isVisible(), 'the details have the icon in its place');
await p.evaluate(() => bootstrap.Modal.getInstance(document.getElementById('metadataInfoModal')).hide()); await p.locator('#metadataInfoModal').waitFor({ state: 'hidden' });

// ── What was typed for one item is not booked on the next one ──
const empty = async () => [await value('action-qty'), await value('action-notes'), await value('action-job'), await value('checkout-client-input')].join() === '1,,,';
await look('NB-14'); await p.fill('#action-qty', '3'); await p.fill('#action-notes', 'left over'); await p.fill('#action-job', 'J-1'); await p.fill('#checkout-client-input', 'Zed');
await look('NB-14'); ok(await empty(), 'scanned once more it starts anew');
await p.fill('#action-qty', '2'); await p.fill('#action-notes', 'left over'); await p.fill('#action-job', 'J-1'); await p.fill('#checkout-client-input', 'Zed'); await look('NB-15-WS'); ok(await empty(), 'another item: the fields are empty');

// ── Choice, search by name ──
await p.fill(FIELD, 'laptop'); await p.click('label[for=modal-search-name]'); await done();
const found = (await p.locator('#search-results-list button').allInnerTexts()).map(s => s.replace(/\s+/g, ' ').trim());
ok(['Laptop 14 inch Cabinet C1 8 avail', 'Laptop 15 inch Workstation Cabinet C1 2 avail'].every(one => found.includes(one)) && await text('#item-name') === 'Select an item', 'a name that several items have: all are offered', found.join(' | '));
ok(await seen('picker-add-item') !== '' && await seen(...CARD) === 'search-results-picker', 'with the way to a new item');
await p.locator('#search-results-list button', { hasText: '15 inch' }).click(); await done(); ok(await text('#item-meta') === 'Cabinet C1 · NB-15-WS' && await seen('search-results-picker') === '', 'the one that is chosen is shown');
await p.press(FIELD, 'Enter'); await done(); await p.click('#picker-add-item'); ok(await seen(...CARD) === 'quick-add-form' && await value('qa-sku') === '', 'a new item instead: no code, as a name was looked for', await value('qa-sku'));
await p.evaluate(() => { document.getElementById('modal-manual-sku').value = ''; }); let calls = 0; const count = r => { if (r.url().includes('/api/')) calls++; }; p.on('request', count);
await p.click('label[for=modal-search-sku]'); await p.press(FIELD, 'Enter'); ok(calls === 0, 'an empty field is not looked up'); p.off('request', count);
await p.click('#scannerModal button:has-text("Scan Another Item")');
ok(await seen(...PARTS) === 'scanner-idle' && await value('modal-manual-sku') === '', '"Scan Another Item" empties the window', await seen(...PARTS));

// ── A search that fails ──
for (const [how, fail, says] of [['no answer', r => r.abort(), 'No connection to the server.'], ['a refusal', r => r.fulfill({ status: 400, json: { error: 'Not now.' } }), 'Not now.']]) {
  await look('VT-10'); await p.route('**/api/scan?*', fail); const told = await look('NB-14');
  ok(told === says && (await cls(ALERT)).includes('alert-danger') && await text('#item-name') === '' && await seen(...PARTS, ...CARD) === 'scanner-result', how + ': told, and nothing of the item before is left', told + ' | ' + await seen(...PARTS, ...CARD));
  await p.unroute('**/api/scan?*'); ok(await look('NB-14') === '' && await text('#item-name') === 'Laptop 14 inch', 'looked up again: the item, without the message', await text('#item-name'));
}
await p.click('#scannerModal button:has-text("Scan Another Item")');

// ── A new item for an unknown code ──
await look('NEW-4711'); ok(await seen(...PARTS, ...CARD) === 'scanner-result,not-found' && await text('#item-name') === '', 'a code that nothing has', await seen(...PARTS, ...CARD));
await p.click('#not-found button');
ok(await seen(...CARD) === 'quick-add-form' && [await value('qa-name'), await value('qa-sku'), await value('qa-location'), await value('qa-qty'), await value('qa-type'), await value('qa-metadata-id')].join() === ',NEW-4711,,1,1,'
  && await p.evaluate(() => document.activeElement.id) === 'qa-name', 'the short form has the code, the cursor is in the name');
await p.click('#btn-quick-add'); ok(await p.locator('#qa-name-error').isVisible() && !await done(), 'without a name it says so');
await p.route('**/api/barcode-lookup*', r => r.fulfill({ json: [{ id: 7, name: 'Found by lookup', source: 'upcitemdb' }] }));
await p.click('#quick-add-form .il-join button'); await p.locator('#upc-lookup-results button').click(); await p.locator('#upcLookupModal').waitFor({ state: 'hidden' }); await done();
ok(await value('qa-name') === 'Found by lookup' && await value('qa-metadata-id') === '7' && await value('scanner-lookup-sku-temp') === 'NEW-4711', 'the product of the barcode fills the form', await value('qa-name'));
await p.click('#quick-add-form .il-join button'); await p.locator('#upc-lookup-results button').waitFor(); await p.locator('#upcLookupModal [data-bs-dismiss]').first().click(); await p.locator('#upcLookupModal').waitFor({ state: 'hidden' });
ok(await p.locator('#scanner-lookup-sku-temp').count() === 1, 'looked up twice, the hidden field is there once');
const answer = r => r.fulfill({ status: 400, json: { error: 'No more room.' } });
await p.route('**/api/inventory/quick-add', answer); await p.click('#btn-quick-add');
ok(await done() === 'No more room.' && (await cls(ALERT)).includes('alert-danger') && await seen('quick-add-form') !== '' && await p.locator('#btn-quick-add').isEnabled(), 'a refusal is told, and the form stays', await done());
await p.unroute('**/api/inventory/quick-add'); await p.evaluate(() => { document.getElementById('qa-metadata-id').value = ''; });
await p.fill('#qa-name', '  Quick Thing '); await p.fill('#qa-qty', '4'); await p.selectOption('#qa-type', '0'); await p.fill('#qa-location', ' Shelf Z ');
let body = sent('/quick-add'); await p.click('#btn-quick-add');
ok(JSON.stringify(await body) === JSON.stringify({ name: 'Quick Thing', quantity: 4, itemType: 0, location: 'Shelf Z', sku: 'NEW-4711', metadataId: null }), 'what is sent for it', JSON.stringify(await body));
ok(await done() === 'Item added successfully.' && (await cls(ALERT)).includes('alert-success') && await text('#item-name') === 'Quick Thing' && await seen(...CARD) === 'consumable-actions', 'it is there, and its card is shown', await done());
await p.click('label[for=modal-search-name]'); await look('qwertzuiop'); await p.click('#not-found button'); await p.click('#quick-add-form .il-join button');
ok(asked.pop() === 'No barcode to lookup' && await p.locator('#upcLookupModal').isHidden(), 'a name is no barcode to look up'); await p.click('label[for=modal-search-sku]'); await done();

// ── Hand out and take back ──
await look('MON-27'); await p.click('#btn-checkout'); ok(await p.locator('#checkout-client-err').isVisible() && await p.evaluate(() => document.activeElement.id) === 'checkout-client-input', 'without a name nothing goes out');
await p.fill('#checkout-client-input', ' Zoe '); await p.fill('#action-qty', '2'); await p.fill('#action-notes', ' for the fair '); await p.fill('#action-job', 'J-77');
const list = p.waitForRequest(r => r.url().includes('/api/inventory/available')); body = sent('/checkout'); await p.click('#btn-checkout');
ok(JSON.stringify(await body) === JSON.stringify({ itemId: row('MON-27').Id, checkedOutBy: 'Zoe', clientId: null, quantity: 2, notes: 'for the fair', jobNumber: 'J-77' }), 'what is sent for a checkout', JSON.stringify(await body));
ok(await done() === 'Checked out successfully.' && /Zoe x2/.test(await text('#checkout-list')) && await value('checkout-client-input') === '' && await value('action-job') === '', 'it is out, and the card says so', await done()); await list;
ok(row('MON-27').CheckedOutCount === 5, 'and so does the database', String(row('MON-27').CheckedOutCount));
await p.fill('#checkout-client-input', 'Zoe'); await p.fill('#action-qty', '500'); await p.click('#btn-checkout');
ok(/500|available/i.test(await done()) && (await cls(ALERT)).includes('alert-danger') && await value('checkout-client-input') === 'Zoe' && await p.locator('#btn-checkout').isEnabled(), 'more than there are: told, and the form stays', await done());
await p.locator('#checkout-list .il-out', { hasText: 'Zoe' }).getByText('Check In').click(); ok(await done() === 'Checked in successfully.' && !/Zoe/.test(await text('#checkout-list')) && row('MON-27').CheckedOutCount === 3, 'they are back', await done());
p.says = d => d.dismiss(); const lost = p.locator('#checkout-list .il-out', { hasText: 'Lena' }).getByText('Mark Lost'); await lost.click();
ok(asked.pop() === 'Mark this item as lost?' && row('MON-27').LostCount === 0, 'lost only after a yes'); p.says = null;
await p.route('**/api/inventory/lost', r => r.abort()); await lost.click(); ok(/server|answer|connection/i.test(await done()) && await lost.isEnabled(), 'no answer: told, and the buttons work again', await done()); await p.unroute('**/api/inventory/lost');
await lost.click(); ok(await done() === 'Item marked as lost.' && row('MON-27').LostCount === 1, 'then it is lost', await done());

// ── Use and refill ──
await look('CT-200'); const before = row('CT-200').Quantity; await p.fill('#consume-qty', '3'); await p.fill('#consume-notes', 'rack'); await p.fill('#consume-job', 'J-5');
body = sent('/consume'); await p.click('#btn-consume'); ok(JSON.stringify(await body) === JSON.stringify({ itemId: row('CT-200').Id, quantity: 3, notes: 'rack', jobNumber: 'J-5', clientId: null }), 'what is sent for a use', JSON.stringify(await body));
ok(await done() === 'Consumed 3 units.' && row('CT-200').Quantity === before - 3 && await text('#item-stats dd >> nth=0') === String(before - 3), 'three are used', await done());
await p.fill('#consume-qty', ''); body = sent('/restock'); await p.click('#btn-restock');
ok(JSON.stringify(await body) === JSON.stringify({ itemId: row('CT-200').Id, quantity: 1, notes: 'rack' }), 'an empty number means one', JSON.stringify(await body));
ok(await done() === 'Restocked 1 unit.' && row('CT-200').Quantity === before - 2 && await value('consume-job') === '' && await p.locator('#btn-restock').isEnabled(), 'one is refilled', await done());
await p.fill('#consume-qty', '99999'); await p.click('#btn-consume'); ok(/99999/.test(await done()) && (await cls(ALERT)).includes('alert-danger') && row('CT-200').Quantity === before - 2 && await p.locator('#btn-consume').isEnabled(), 'more than there are cannot be used', await done());
await p.route('**/api/inventory/restock', answer); await p.click('#btn-restock'); ok(await done() === 'No more room.' && await p.locator('#btn-restock').isEnabled(), 'a refused refill is told', await done()); await p.unroute('**/api/inventory/restock');
await p.screenshot({ path: out(port) + 'scan-card.png' });

// ── The window is closed: the page is loaded again and says that something was done ──
const loaded = p.waitForEvent('load'); await p.click('#scannerModal .btn-close'); await loaded;
let said = await toasts(p); ok(said.join() === 'Action completed.', 'after a booking the page is loaded again and says so', said.join(' | '));
await fresh(); await look('CT-200'); await p.evaluate(() => { window.__same = true; });
said = await closing(() => p.click('#scannerModal .btn-close')); await p.waitForTimeout(500);    // closed by now: nothing may come after it
ok(said === 'false,' && await p.evaluate(() => window.__same === true), 'without one it stays as it is', said);

// ── The camera ──
const live = () => p.evaluate(() => !!document.getElementById('scanner-video').srcObject);
await fresh(); await p.click('#scanBtn'); await until(live);
ok(await seen(...PARTS) === 'scanner-active' && await has('#scanBtn', 'd-none'), 'the camera is on: its picture is there, the button is not', await seen(...PARTS));
await p.click('#scanStopBtn'); ok(await seen(...PARTS) === 'scanner-idle' && !await has('#scanBtn', 'd-none') && !await live(), '"Stop" turns it off', await seen(...PARTS));
await p.click('#scanBtn'); await until(live); await p.evaluate(() => { window.__track = document.getElementById('scanner-video').srcObject.getTracks()[0]; }); await p.evaluate(() => { window.__codes = ['VT-10']; });
await until(async () => await text('#item-name') === 'Velcro Tape 10 m'); await done();
ok(await seen(...PARTS) === 'scanner-result' && !await live() && await p.evaluate(() => __track.readyState) === 'ended' && await value('modal-manual-sku') === 'VT-10', 'a code was read: the item is there and the camera off', await seen(...PARTS));
await p.evaluate(() => { window.__codes = []; resetScanner(); }); await p.click('#scanBtn'); await until(live); await closing(() => p.click('#scannerModal .btn-close')); ok(!await live(), 'closing the window turns it off');
await fresh(); await p.click('#scanBtn'); await until(live); await p.evaluate(() => { window.__track = document.getElementById('scanner-video').srcObject.getTracks()[0]; });
await closing(() => p.press(FIELD, 'Escape')); ok(!await live() && await p.evaluate(() => __track.readyState) === 'ended' && await seen(...PARTS) === 'scanner-idle', 'and so does Esc', await seen(...PARTS));
await fresh(); await p.evaluate(() => { navigator.mediaDevices.getUserMedia = async () => { throw new Error('Permission <denied>'); }; }); await p.click('#scanBtn');
await p.locator('#scanner-error').waitFor(); ok(await text('#scanner-error-msg') === 'Camera unavailable: Permission <denied>' && await seen(...PARTS) === 'scanner-idle,scanner-error' && await p.locator('#scanBtn').isVisible(), 'a camera that may not be used: told', await text('#scanner-error-msg'));
await look('VT-10'); await p.click('#scannerModal button:has-text("Scan Another Item")'); ok(await seen(...PARTS) === 'scanner-idle', 'the message goes with the next one', await seen(...PARTS));

// ── Over HTTP: a photo ──
const h = await start({ photo: true }), shown = async () => (await h.evaluate(ids => ids.filter(id => !document.getElementById(id).classList.contains('d-none')), PARTS)).join();
await fresh('/', h); ok((await h.innerText('#scanner-idle-label')).trim() === 'Tap to take a photo of the barcode' && (await h.innerText('#scanBtn')).trim() === 'Open Camera', 'over HTTP it offers a photo');
const picture = { name: 'x.png', mimeType: 'image/png', buffer: await h.screenshot({ clip: { x: 0, y: 0, width: 40, height: 40 } }) };
const take = async () => { const chooser = h.waitForEvent('filechooser'); await h.click('#scanBtn'); await (await chooser).setFiles(picture); };
await take(); await h.locator('#scanner-error').waitFor(); ok((await h.innerText('#scanner-error-msg')).trim() === 'Could not read barcode - try again with the barcode clearly in frame.' && await shown() === 'scanner-idle,scanner-error', 'a photo without a code: told', await shown());
await h.evaluate(() => { window.__codes = ['VT-10']; }); await take(); await until(async () => (await h.innerText('#item-name')).trim() === 'Velcro Tape 10 m'); await settled(h);
ok(await h.inputValue(FIELD) === 'VT-10' && await shown() === 'scanner-error,scanner-result', 'the same photo again, now with a code: the item, under the message of before', await shown());
ok(!errors.length, 'no script errors', errors.join(' | '));
await browser.close(); summary();
