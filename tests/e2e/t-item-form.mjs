// t-item-form.mjs <port>: the fields of an item, in the edit window and in the view (#336). The edit window shows every value of the
// item, with the fields its kind has, and sends each of them back as it was typed. The small form for a new category: the
// colours, a name that is missing, Cancel, and Enter, which sends it once however often the window was opened before. A conversion
// asks first, forgets that after some seconds, also while another item is converted, and says what stands in its way. The view: the
// tab of an item that is read again stays, another item begins with the first one, its numbers go by its kind, a date tells how long
// it is still good, a refill makes the number glow for a moment, and a job number goes with its booking and never to the next item.
import { open, ok, summary, until, settled, watchCalls, watchToasts, toasts, dbFile, holds, WAIT_MS } from './lib.mjs'; import { DatabaseSync } from 'node:sqlite'; import { isDeepStrictEqual } from 'node:util';
const port = +process.argv[2];
const db = (sql, ...a) => { const d = new DatabaseSync(dbFile(port), { timeout: 20000 }); try { return d.prepare(sql).all(...a); } finally { d.close(); } };
const { browser, page } = await open(port, { locale: 'en-US', viewport: { width: 1360, height: 900 }, onContext: async c => { await watchCalls(c); await watchToasts(c); } }); await holds(page.context());
const errors = []; page.on('pageerror', e => errors.push(e.message));
const same = (is, should, what) => ok(isDeepStrictEqual(is, should), what, isDeepStrictEqual(is, should) ? '' : JSON.stringify(is));
await page.goto('/Inventory');
const send = (path, body) => page.evaluate(async ([path, body]) => { const text = await (await apiSend('/api/inventory/' + path, body)).text(); return text ? JSON.parse(text) : null; }, [path, body]);
const day = days => page.evaluate(days => { const d = new Date(); d.setDate(d.getDate() + days); return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map(n => String(n).padStart(2, '0')).join('-'); }, days);
const shelf = (await send('categories', { name: 'Form <Shelf>', color: '#198754' })).id, other = (await send('categories', { name: 'Form Other' })).id;
db('update Categories set LocationRequired=1 where Id=?', shelf);
const make = async (name, itemType, more = {}) => (await send('create', { name, itemType, quantity: 20, minimumQuantity: 2, ...more })).id;
const glue = await make('Form "Glue"', 'Consumable', { categoryId: shelf, sku: 'FORM-1', location: 'Rack <1>', expiryDate: await day(20), scanWarning: 'Wear gloves & goggles', description: 'Two\nlines', tags: 'form-a, form-b' });
const drill = await make('Form Drill', 'Reusable'), saw = await make('Form Saw', 'Reusable'), box = await make('Form Box', 'Kit', { quantity: 0 });

// Opens the edit window of an item on a page of its own, or once more on the same one
const edit = page.locator('#editItemModal'), form = page.locator('#edit-form');
const openEdit = async (id, isAgain = false, except = '') => {
  if (!isAgain) await page.goto('/Inventory');
  await page.evaluate(id => new Promise(done => { document.getElementById('editItemModal').addEventListener('shown.bs.modal', () => done(), { once: true }); openEditModal(id); }), id);
  await form.waitFor(); await settled(page, { except });
};
const leave = async () => { await edit.locator('.modal-footer [data-bs-dismiss]').click(); await edit.waitFor({ state: 'hidden' }); };
const values = () => page.evaluate(() => Object.fromEntries(['name', 'quantity', 'min-quantity', 'sku', 'location', 'expiry', 'scan-warning', 'description', 'category', 'metadata-id'].map(name => [name, document.getElementById('edit-' + name).value])));
const isOff = name => page.evaluate(id => document.getElementById(id).classList.contains('d-none'), 'edit-' + name), text = id => page.locator(id).evaluate(el => el.textContent.trim());

await openEdit(glue);
const was = { name: 'Form "Glue"', quantity: '20', 'min-quantity': '2', sku: 'FORM-1', location: 'Rack <1>', expiry: await day(20), 'scan-warning': 'Wear gloves & goggles', description: 'Two\nlines', category: String(shelf), 'metadata-id': '' };
same(await values(), was, 'the window shows every value of the item');
same(await page.locator('#edit-tags .tag-pill, #edit-tags .badge').allInnerTexts().then(all => all.map(s => s.replace(/[^\w-]/g, '')).filter(Boolean).sort()), ['form-a', 'form-b'], 'and its tags');
ok(await page.locator('#edit-category option', { hasText: 'Form <Shelf>' }).count() === 1 && await page.locator('#edit-category option').first().evaluate(o => o.value) === '' && await page.locator('#edit-location-list option').evaluateAll(all => all.some(o => o.value === 'Rack <1>')), 'the categories and the places are there to choose from');
same([await text('#edit-quantity-label'), await isOff('quantity-col'), await isOff('quantity-help'), await isOff('expiry-col'), await isOff('location-required-wrap'), await isOff('location-star')], ['In Stock', false, true, false, false, false], 'a consumable: what is in stock and until when it is good; its category asks for a place');
await page.selectOption('#edit-category', ''); ok(await isOff('location-star'), 'without a category the star is gone'); await page.check('#edit-location-required'); ok(!await isOff('location-star'), 'the item can ask for a place itself');

// Everything typed anew
const typed = { name: ' Form Glue 2 ', quantity: '25', 'min-quantity': '3', sku: ' FORM-2 ', location: ' Rack 2 ', 'scan-warning': ' None ', description: ' One line ' };
for (const [name, value] of Object.entries(typed)) await page.locator('#edit-' + name).evaluate((el, value) => { el.value = value; }, value);
await page.locator('#edit-expiry').evaluate((el, value) => { el.value = value; }, await day(40)); await page.selectOption('#edit-category', String(other));
let asked = page.waitForRequest(r => r.url().endsWith('/api/inventory/edit')); await page.click('#edit-save-btn');
same((await asked).postDataJSON(), { id: glue, name: 'Form Glue 2', quantity: 25, openingQuantity: 20, openingLocation: 'Rack <1>', minimumQuantity: 3, sku: 'FORM-2', location: 'Rack 2', locationRequired: true, categoryId: other,
  expiryDate: await day(40), scanWarning: 'None', description: 'One line', selectedMetadataId: null, tags: 'form-a,form-b', allowPartial: false, numberTemplateId: null }, 'Save sends every field, and what the window was opened with');
await edit.waitFor({ state: 'hidden', timeout: WAIT_MS });
same({ ...db('select Name, Quantity, SKU, Location, Description, CategoryId from InventoryItems where Id=?', glue)[0] }, { Name: 'Form Glue 2', Quantity: 25, SKU: 'FORM-2', Location: 'Rack 2', Description: 'One line', CategoryId: other }, 'and it is saved');
await openEdit(glue); await page.fill('#edit-name', '  '); await page.click('#edit-save-btn');
same([await text('#edit-alert'), db('select Name from InventoryItems where Id=?', glue)[0].Name], ['Name is required.', 'Form Glue 2'], 'without a name nothing is saved');

// ── A new category ──
const calls = []; page.on('request', r => { if (r.method() === 'POST' && r.url().endsWith('/api/inventory/categories')) calls.push(r.postDataJSON()); });
const colors = page.locator('#edit-new-cat-swatches button'), frames = () => colors.evaluateAll(all => all.map(b => getComputedStyle(b).borderColor)), BLACK = 'rgb(0, 0, 0)', catForm = page.locator('#edit-new-cat-form');
await leave(); await openEdit(drill, true); await leave(); await openEdit(glue, true);
ok(await colors.count() === 12, 'opened several times, there are 12 colours, one of them none', String(await colors.count()));
await page.click('#edit-new-cat-btn'); ok(await catForm.isVisible() && await page.evaluate(() => document.activeElement.id) === 'edit-new-cat-name', 'the form opens with the cursor in the name');
ok(!(await frames()).includes(BLACK), 'no colour is chosen yet');
await page.click('#edit-new-cat-save'); ok(await text('#edit-new-cat-error') === 'Name is required.' && calls.length === 0, 'a name that is missing is told');
await colors.nth(3).click(); same([(await frames()).indexOf(BLACK), (await frames()).lastIndexOf(BLACK), await page.inputValue('#edit-new-cat-color')], [3, 3, '#dc3545'], 'the chosen colour has a frame, and no other');
await colors.first().click(); same([(await frames()).indexOf(BLACK), await page.inputValue('#edit-new-cat-color')], [0, ''], 'none can be chosen again');
await colors.nth(5).click(); await page.fill('#edit-new-cat-name', 'Dropped'); await page.click('#edit-new-cat-cancel');
same([await catForm.isVisible(), await page.inputValue('#edit-new-cat-name'), await page.inputValue('#edit-new-cat-color'), (await frames()).includes(BLACK), await isOff('new-cat-error')], [false, '', '', false, true], 'Cancel closes the form and empties it');
await page.click('#edit-new-cat-btn'); await colors.nth(2).click(); await page.fill('#edit-new-cat-name', ' Form New '); await page.press('#edit-new-cat-name', 'Enter');
await catForm.waitFor({ state: 'hidden' }); await settled(page);
same([calls, await page.locator('#edit-category').evaluate(s => s.selectedOptions[0].text), await edit.isVisible()], [[{ name: 'Form New', color: '#198754' }], 'Form New', true], 'Enter makes the category, once, and chooses it; the window stays');
// The answer comes when the window is there for another item, for which another one is being typed
for (const [name, there] of [['Form Late', 1], ['Form Refused', 0]]) {
  let go; const held = new Promise(r => { go = r; }), url = '**/api/inventory/categories';
  await page.route(url, async r => { await held; await (there ? r.continue() : r.fulfill({ status: 400, contentType: 'text/plain', body: 'No.' })); }, { times: 1 });
  await page.click('#edit-new-cat-btn'); await page.fill('#edit-new-cat-name', name); await page.click('#edit-new-cat-save'); await leave(); await openEdit(drill, true, 'inventory/categories');
  same([await catForm.isVisible(), await page.inputValue('#edit-new-cat-name'), await page.isEnabled('#edit-new-cat-save')], [false, '', true], 'the next item has nothing of a category that is being sent');
  await page.click('#edit-new-cat-btn'); await page.fill('#edit-new-cat-name', 'Being typed'); const answered = page.waitForResponse(url); await toasts(page); go(); await answered; await settled(page);
  same([await page.inputValue('#edit-category'), await page.locator('#edit-category option', { hasText: name }).count(), await page.inputValue('#edit-new-cat-name'), await catForm.isVisible(), await isOff('new-cat-error')], ['', there, 'Being typed', true, true],
    there ? 'made late it can be chosen, but is not chosen for that item, and what is typed stays' : 'refused late nothing is said in the window of that item');
  same(await toasts(page), there ? [] : ['Form Glue 2: No.'], there ? 'and nothing more is said' : 'but a message names the item it was typed for');
  await leave(); await openEdit(glue, true);
}
// No window is open when it is refused
{ let go; const held = new Promise(r => { go = r; }), url = '**/api/inventory/categories';
  await page.route(url, async r => { await held; await r.fulfill({ status: 400, contentType: 'text/plain', body: 'No.' }); }, { times: 1 });
  await page.click('#edit-new-cat-btn'); await page.fill('#edit-new-cat-name', 'Form Closed'); await page.click('#edit-new-cat-save'); await leave(); await toasts(page);
  const answered = page.waitForResponse(url); go(); await answered; await settled(page);
  same(await toasts(page), ['Form Glue 2: No.'], 'refused after the window was closed, a message says so'); }

// ── The other kinds, and the conversion ──
const kind = async () => (await page.locator('#edit-type-display > *').allInnerTexts()).map(s => s.trim()).join(': ');
await openEdit(box); same([await kind(), await isOff('quantity-col'), await isOff('expiry-col'), await isOff('location-required-wrap')], ['Kit: A kit is a bundle of other items; its type cannot be changed.', true, true, true], 'a kit has no stock of its own and stays a kit');
await send('checkout', { itemId: saw, quantity: 2, checkedOutBy: 'Sam' }); await send('checkout', { itemId: saw, quantity: 1, checkedOutBy: 'Kim' }); await send('lost', { recordId: db('select max(Id) id from CheckoutRecords')[0].id });
await openEdit(saw); same([await kind(), await text('#edit-quantity-label'), await text('#edit-quantity-help'), await isOff('expiry-col')],
  ['Reusable: Convert to Consumable — check in all units first (2 checked out, 1 lost)', 'Total Quantity', '2 checked out · 1 lost · 17 available', true], 'pieces that are out or lost: all are counted, and it says why the item cannot be converted');
await send('units/add', { itemId: drill, serialNumber: 'FORM-SN' }); await openEdit(drill);
ok(await kind() === 'Reusable: Cannot convert: 1 piece has a serial number. Remove the serial numbers first.', 'nor can one with serial numbers', await kind());
await openEdit(glue); const convert = page.locator('#convert-type-btn'), label = () => convert.innerText();
let posts = 0; page.on('request', r => { if (r.url().endsWith('/api/inventory/convert')) posts++; });
ok(await label() === 'Convert to Reusable', 'a consumable can become reusable', await label());
// Pressed and read in one go, or a slow computer could get to it when the question is over
const press = () => convert.evaluate(b => { b.click(); return [b.innerText, b.classList.contains('il-btn-risk')]; });
same(await press(), ['Confirm convert to Reusable?', true], 'the first press asks');
ok(await until(async () => await label() === 'Convert to Reusable') && !await convert.evaluate(b => b.classList.contains('il-btn-risk')), 'after some seconds it is as before');
same(await convert.evaluate(b => { b.click(); const asks = b.innerText; b.click(); return asks; }), 'Confirm convert to Reusable?', 'then the next press asks again'); await edit.waitFor({ state: 'hidden', timeout: WAIT_MS });
ok(posts === 1 && db('select ItemType t from InventoryItems where Id=?', glue)[0].t === 1, 'the second press converts');
// Another item is opened while the answer for the one before is still on its way
const slow = await make('Form Slow', 'Consumable'), next = await make('Form Next', 'Consumable'), risk = () => convert.evaluate(b => b.classList.contains('il-btn-risk')), refusal = 'Form Slow: Not now.';
let refuse; const held = new Promise(done => { refuse = done; }); await page.route('**/api/inventory/convert', async route => { await held; await route.fulfill({ status: 400, json: { error: 'Not now.' } }); });
await openEdit(slow); asked = page.waitForRequest('**/api/inventory/convert'); await convert.evaluate(b => { b.click(); b.click(); }); await asked; await leave(); await openEdit(next, true, '/convert');
same(await convert.evaluate(b => { b.click(); b.click(); return b.innerText; }), 'Confirm convert to Reusable?', 'a second press does nothing while another item is converted');
ok(await until(async () => !await risk()), 'and the question is over after some seconds');
await press(); refuse(); await page.locator('.toast', { hasText: refusal }).waitFor({ timeout: WAIT_MS });
ok(await until(async () => !await risk()) && await label() === 'Convert to Reusable', 'also when the item before is refused in the meantime');
await page.unroute('**/api/inventory/convert'); same([posts, ...db('select ItemType t from InventoryItems where Id in (?, ?)', slow, next).map(r => r.t)], [2, 0, 0], 'only the first was sent, and neither is converted');

// ── The view ──
const show = async (id, isNew = true) => { if (isNew) await page.goto('/Clients'); await page.evaluate(id => openItemModal(id), id); await page.locator('#modal-content').waitFor(); await settled(page); };
const tab = () => page.locator('#itemDetailModal .nav-link.active').evaluate(el => el.id);
const figures = () => page.locator('#modal-stats > div').evaluateAll(all => Object.fromEntries(all.filter(el => el.checkVisibility()).map(el => [el.querySelector('dt').textContent, el.querySelector('dd').textContent.trim() + (el.querySelector('.text-danger') ? ' red' : el.querySelector('.text-warning') ? ' yellow' : el.querySelector('.text-success') ? ' green' : '')])));
await show(saw); await page.click('#view-tab-details-btn'); await page.evaluate(() => refreshModal()); await settled(page); ok(await tab() === 'view-tab-details-btn', 'read again, the open tab stays', await tab());
same(await figures(), { Available: '17 green', 'Checked Out': '2', Lost: '1 red', 'Min Qty': '2', Total: '20' }, 'the numbers of a reusable item');
await show(drill, false); ok(await tab() === 'view-tab-general-btn', 'another item begins with the first tab', await tab());
const rows = id => page.locator(id + ' .il-out').allInnerTexts().then(all => all.map(s => s.replace(/\s+/g, ' ').trim()));
await show(saw, false); db("update CheckoutRecords set CheckedOutAt=datetime('now', '-49 hours') where InventoryItemId=? and CheckedOutBy='Sam'", saw); await page.evaluate(() => refreshModal());
same([await rows('#active-checkouts-list'), (await rows('#lost-checkouts-list')).map(s => s.replace(/lost .* \d{4}/, 'lost ...'))], [['Sam x2 2 days ago Mark Lost Check In'], ['Kim x1 lost ... Write off Mark Found']], 'who has how many since when, and what is lost');
const tape = await make('Form Tape', 'Consumable', { quantity: 2, expiryDate: await day(5) }); await show(tape);
same([await figures(), await text('#modal-stock-badge'), (await text('#modal-expiry-banner')).startsWith('Expires in 5 days')], [{ 'In Stock': '2 yellow', 'Min Qty': '2' }, 'Low Stock', true], 'a consumable that is low and expires soon');
await page.fill('#adjust-qty', '3');
// The class of the glow, noted as it comes: it goes by itself after a second
await page.evaluate(() => { const el = document.getElementById('modal-stat-qty'), seen = window.__glow = new Set(); new MutationObserver(() => { for (const name of el.classList) if (name.startsWith('stat-flash')) seen.add(name); }).observe(el, { attributes: true }); });
await page.evaluate(() => handleRestock()); await settled(page);
ok(await until(() => page.evaluate(() => [...window.__glow].join() === 'stat-flash-up' && !document.querySelector('.stat-flash-up'))) && await text('#modal-stat-qty') === '5', 'a refill makes the number glow, and it stops by itself');
db('update InventoryItems set ExpiryDate=?, Quantity=0 where Id=?', await day(-1), tape); await page.evaluate(() => refreshModal());
same([(await text('#modal-expiry-banner')).startsWith('Expired'), await page.locator('#modal-expiry-banner').evaluate(el => el.classList.contains('il-note-alarm')), await figures(), await text('#modal-stock-badge')], [true, true, { 'In Stock': '0 red', 'Min Qty': '2' }, 'Out of Stock'], 'expired and used up');
await page.evaluate(() => showAlert('modal-alert', 'Said <b>so</b>', 'warning')); same([await text('#modal-alert'), await page.getAttribute('#modal-alert', 'class')], ['Said <b>so</b>', 'alert alert-warning'], 'a message is text, in the colour of its kind');
await show(box, false); same([await page.locator('#modal-alert').isVisible(), Object.keys(await figures()), await text('#modal-stat-qty')], [false, ['Kits Available', 'Min Qty'], '0'], 'the next item has no message; a kit counts how many can be made');
// The job number goes with the booking of its item and never into that of the next one
const last = id => ({ ...db('select CheckedOutBy, Quantity, JobNumber from CheckoutRecords where InventoryItemId=? order by Id desc limit 1', id)[0] }), job = id => page.inputValue(id);
const discard = async id => { await page.evaluate(id => { openItemModal(id); }, id); await page.click('#item-discard'); await until(() => page.evaluate(id => _currentItemId === id, id)); await settled(page); };
await show(saw, false); await page.fill('#co-by', 'Jo'); await page.fill('#co-qty', '2'); await page.fill('#co-job', ' J-17 '); await page.evaluate(() => handleCheckOut()); await settled(page);
same([last(saw), await job('#co-job')], [{ CheckedOutBy: 'Jo', Quantity: 2, JobNumber: 'J-17' }, ''], 'a checkout has its job number, and the field is empty again');
await page.fill('#co-job', 'J-18'); await discard(drill); same(await job('#co-job'), '', 'one typed for an item is not there for the next, after "Discard"');
const oil = await make('Form Oil', 'Consumable'); await show(oil, false); await page.fill('#adjust-job', ' J-19 '); await page.evaluate(() => handleConsume()); await settled(page);
same([db('select JobNumber j from StockMovements where InventoryItemId=? order by Id desc limit 1', oil)[0].j, await job('#adjust-job')], ['J-19', ''], 'what is used has its job number too');
await page.fill('#adjust-job', 'J-20'); await discard(tape); same(await job('#adjust-job'), '', 'and it is not there for the next item either');
ok(errors.length === 0, 'no script error', errors.join(' | '));
await browser.close(); summary();
