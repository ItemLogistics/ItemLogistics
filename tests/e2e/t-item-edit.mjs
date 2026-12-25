// t-item-edit.mjs <port>: the edit window of an item, sent to Node (#65 step 10i). An emptied quantity, or one that is no
// whole number, is refused in the window and the stock stays; a stock that another tab changed is told, and saving again takes
// the typed number; a category that another tab removed is told, and with another one the item is saved. A new category and a
// conversion from the window work, their refusals are shown as text, and each save writes one row of the activity log.
// Add, save, convert, delete and quick-add called twice in the same moment are sent once.
// An item whose data could not be loaded cannot be saved.
import { open, ok, summary, WAIT_MS, holds } from './lib.mjs'; import { DatabaseSync } from 'node:sqlite';
const port = +process.argv[2];
const db = (sql, ...a) => { const d = new DatabaseSync(new URL(`./.data/${port}/inventory-dev.db`, import.meta.url).pathname, { timeout: 20000 });
  try { return d.prepare(sql).all(...a); } finally { d.close(); } };
const { browser, context, page } = await open(port, { locale: 'en-US' }); await holds(context);
const other = await context.newPage(); await other.goto('/Inventory');
const errors = []; for (const p of [other, page]) p.on('pageerror', e => errors.push(e.message));
const send = (path, body) => other.evaluate(async ([path, body]) => { const r = await apiSend(path, body), text = await r.text(); return text ? JSON.parse(text) : null; }, [path, body]);
const old = await send('/api/inventory/categories', { name: 'Old Shelf' }), id = (await send('/api/inventory/create',
  { name: 'Edit Test', quantity: 20, minimumQuantity: 2, itemType: 'Consumable', categoryId: old.id, tags: 'one, two' })).id;
const item = () => db('select * from InventoryItems where Id=?', id)[0], logs = () => db("select Action a from ActivityLogs where EntityId=? and EntityType='InventoryItem' order by Id", id).map(r => r.a).join();
const alert = page.locator('#edit-alert'), save = page.locator('#edit-save-btn'), view = page.locator('#editItemModal');
// Opens a window with a function of the page and waits until it is open: Bootstrap closes no window that still opens
const opened = (modal, call, arg) => page.evaluate(([modal, call, arg]) => new Promise(done => { document.getElementById(modal).addEventListener('shown.bs.modal', () => done(), { once: true }); window[call](arg); }), [modal, call, arg]);
const openEdit = async (which = id) => { await page.goto('/Inventory'); await opened('editItemModal', 'openEditModal', which); await page.locator('#edit-form').waitFor({ state: 'visible' }); };
const refused = async text => { await save.click(); await alert.filter({ hasText: text }).waitFor({ timeout: WAIT_MS }); return alert.innerText(); };
const saved = async () => { await save.click(); await view.waitFor({ state: 'hidden', timeout: WAIT_MS }); };

let posts = 0; page.on('request', r => { if (r.method() === 'POST') posts++; });
await openEdit(); await page.fill('#edit-quantity', '');
ok(await refused('Enter the quantity as a whole number.') && item().Quantity === 20 && item().Name === 'Edit Test' && logs() === 'Created', 'an emptied quantity: told, nothing saved, the stock stays', String(item().Quantity));
posts = 0; await page.fill('#edit-quantity', '1.5'); await page.evaluate(() => { document.getElementById('edit-alert').textContent = ''; }); await save.click(); await page.waitForTimeout(500);
ok(posts === 0 && item().Quantity === 20 && await alert.isVisible() && (await alert.innerText()).includes('Enter the quantity as a whole number.'), 'a fraction: told, nothing sent, the stock stays');
await page.fill('#edit-quantity', '21'); await page.fill('#edit-min-quantity', ''); await saved();
ok(item().Quantity === 21 && item().MinimumQuantity === 0, 'a whole number is saved, an emptied minimum is 0', `${item().Quantity}, ${item().MinimumQuantity}`);

await openEdit(); await send('/api/inventory/consume', { itemId: id, quantity: 5 }); await page.fill('#edit-quantity', '30');
ok(await refused('changed to 16') && item().Quantity === 16, 'the stock changed in another tab: told, nothing saved', await alert.innerText());
ok(await page.inputValue('#edit-quantity') === '30' && await save.isEnabled(), 'the typed number stays'); await saved();
ok(item().Quantity === 30, 'saving again takes it', String(item().Quantity));

const removed = async () => { await other.goto('/Inventory'); db('update InventoryItems set CategoryId=null where CategoryId=?', old.id); db('delete from Categories where Id=?', old.id); };
await openEdit(); await page.fill('#edit-name', 'Edit Test 2'); await removed();
ok(await refused('This category no longer exists. Choose another one.') && item().Name === 'Edit Test', 'the category was removed in another tab: told, nothing saved');
// A new one from the window: a name that is taken is refused with the reason
const make = async name => { await page.locator('#edit-new-cat-name').fill(name); await page.locator('#edit-new-cat-save').click(); };
await page.locator('#edit-new-cat-btn').click(); await send('/api/inventory/categories', { name: 'New Shelf' }); await make('new shelf');
await page.locator('#edit-new-cat-error', { hasText: "A category named 'new shelf' already exists." }).waitFor({ timeout: WAIT_MS }); ok(true, 'a category name that is taken: the window says so');
await make('Newer Shelf'); await page.waitForFunction(() => document.querySelector('#edit-category').selectedOptions[0]?.textContent === 'Newer Shelf'); await saved();
ok(item().Name === 'Edit Test 2' && item().CategoryId === db("select Id i from Categories where Name='Newer Shelf'")[0].i, 'with another category the item is saved');
ok(logs() === 'Created,Updated,Consume,Updated,Updated', 'one row of the activity log for each save, none for a refusal', logs());

const convert = async () => { await openEdit(); await page.evaluate(() => doConvertType()); };
await convert(); await view.waitFor({ state: 'hidden', timeout: WAIT_MS }); ok(item().ItemType === 1 && item().CheckedOutCount === 0 && item().Quantity === 30, 'converted to reusable, the stock stays');
await send('/api/inventory/checkout', { itemId: id, quantity: 1, checkedOutBy: 'Sam' }); await convert();
await alert.filter({ hasText: 'Cannot convert: 1 unit is currently checked out.' }).waitFor({ timeout: WAIT_MS }); ok(item().ItemType === 1, 'one is checked out: not converted, and the window says why');
await page.goto('/Inventory?item=' + id); const trashId = page.locator('#btn-delete-item'); await trashId.waitFor(); await trashId.evaluate(b => new Promise(done => { document.getElementById('deleteModal').addEventListener('shown.bs.modal', () => done(), { once: true }); confirmDelete(b); }));
await page.evaluate(() => document.getElementById('deleteForm').requestSubmit()); const refusal = page.locator('.alert').filter({ hasText: 'This item cannot be deleted: 1 piece is checked out.' }); await refusal.waitFor({ timeout: WAIT_MS });
await page.waitForTimeout(4500); ok(await refusal.isVisible(), 'the reason stays until it is closed');
ok(item().CheckedOutCount === 1, 'nor deleted, and the page says why');
// Twice in the same moment, without a button: sent once. Counted are the requests and the rows
const sent = []; page.on('request', r => { if (r.method() === 'POST') sent.push(new URL(r.url()).pathname); });
const rows = name => db('select Id i, Quantity q, ItemType t from InventoryItems where Name=? order by Id', name);
const acts = name => db("select Action a from ActivityLogs where EntityType='InventoryItem' and EntityId in (select Id from InventoryItems where Name=?) order by Id", name).map(r => r.a).join();
const once = async (what, path, works, note) => { await page.waitForTimeout(500); const n = sent.filter(p => p === path).length; ok(n === 1 && works(), what + ' called twice: sent once', `${n} sent, ${note()}`); sent.length = 0; };
await page.goto('/Inventory'); await opened('addItemModal', 'openAddItemModal'); await page.fill('#add-name', 'Twice'); await page.fill('#add-quantity', '4'); sent.length = 0;
await Promise.all([page.waitForNavigation(), page.evaluate(() => { saveAddItem(); saveAddItem(); })]);
await once('add', '/api/inventory/create', () => rows('Twice').length === 1 && rows('Twice')[0].q === 4 && acts('Twice') === 'Created', () => acts('Twice'));
const twice = rows('Twice')[0].i, edit = async () => { await openEdit(twice); sent.length = 0; };
await edit(); await page.fill('#edit-quantity', '6'); await page.evaluate(() => { saveEditItem(); saveEditItem(); }); await view.waitFor({ state: 'hidden', timeout: WAIT_MS });
await once('save', '/api/inventory/edit', () => rows('Twice')[0].q === 6 && acts('Twice') === 'Created,Updated', () => acts('Twice'));
await edit(); await page.evaluate(() => { doConvertType(); doConvertType(); }); await view.waitFor({ state: 'hidden', timeout: WAIT_MS });
await once('convert', '/api/inventory/convert', () => rows('Twice')[0].t === 1 && acts('Twice') === 'Created,Updated,TypeConverted', () => acts('Twice'));
await page.goto('/Inventory?item=' + twice); const trashTwice = page.locator('#btn-delete-item'); await trashTwice.waitFor(); await trashTwice.evaluate(b => new Promise(done => { document.getElementById('deleteModal').addEventListener('shown.bs.modal', () => done(), { once: true }); confirmDelete(b); })); sent.length = 0;
await Promise.all([page.waitForNavigation(), page.evaluate(() => { const f = document.getElementById('deleteForm'); f.requestSubmit(); f.requestSubmit(); })]);
await once('delete', '/api/inventory/delete', () => rows('Twice').length === 0 && !page.url().includes('importResult'), () => page.url());
await Promise.all([page.waitForResponse(r => r.url().endsWith('/api/inventory/quick-add')), page.evaluate(() => { document.getElementById('qa-name').value = 'Quick Twice'; document.getElementById('qa-qty').value = '3'; doQuickAdd(); doQuickAdd(); })]);
await once('quick-add', '/api/inventory/quick-add', () => rows('Quick Twice').length === 1 && rows('Quick Twice')[0].q === 3 && acts('Quick Twice') === 'Created', () => acts('Quick Twice'));
// Another item whose data does not come: the values of the item shown before are not saved to it
const next = rows('Quick Twice')[0].i; await openEdit(); await page.locator('#editItemModal .modal-footer [data-bs-dismiss]').click(); await page.locator('#editItemModal').waitFor({ state: 'hidden' });
await page.route('**/api/inventory/form-data?item=*', r => r.abort()); await opened('editItemModal', 'openEditModal', next); await alert.filter({ hasText: 'No connection to the server.' }).waitFor({ timeout: WAIT_MS }); sent.length = 0;
const off = await save.isDisabled(); await page.evaluate(() => saveEditItem()); await page.waitForTimeout(500); await page.unroute('**/api/inventory/form-data?item=*');
ok(off && sent.length === 0 && rows('Quick Twice')[0].i === next && acts('Quick Twice') === 'Created', 'an item that could not be loaded: Save is off, nothing is sent', `${off}, ${sent}`);
ok(db('pragma foreign_key_check').length === 0, 'no row refers to one that is gone');
ok(errors.length === 0, 'no script error', errors.join(' | '));
await browser.close(); summary();
