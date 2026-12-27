// t-item-windows.mjs <port>: the scripts of the Inventory page (#65 step 10h). For a Viewer and the admin the page loads
// without a script error, sorts, filters and opens the item of ?open=; the Viewer gets no script of a window that role does not
// have. Then, as admin, the import and the delete window: an answer that leads to no page is shown in the window, which
// stays open; it cannot be closed while a request runs, and says so when no answer came; the delete window does not keep
// the message for the next item; a file that is too large is not sent, a double click sends once, and a file and a delete that
// work lead to the list with its message. If loading that list is stopped, the window is free again and leads to the result; a
// sign-in that ends while the import runs does not hide it.
// Last the edit window: an item that could not be loaded cannot be saved with the fields of the one edited before.
import { open, ok, summary, PASS, WAIT_MS, holds } from './lib.mjs'; import { DatabaseSync } from 'node:sqlite';
const port = +process.argv[2];
const db = (sql, ...a) => { const d = new DatabaseSync(new URL(`./.data/${port}/inventory-dev.db`, import.meta.url).pathname, { timeout: 20000 });
  try { return d.prepare(sql).all(...a); } finally { d.close(); } };
db("insert into Users(Username,FirstName,LastName,Email,PasswordHash,Role,IsActive,CreatedAt) select 'vic','Vic','Test','vic@example.test',PasswordHash,2,1,CreatedAt from Users where Id=1");
const { browser, page } = await open(port, { locale: 'en-US' }); await holds(page.context());
const viewer = await (await browser.newContext({ baseURL: 'http://localhost:' + port, locale: 'en-US' })).newPage();
await viewer.goto('/Auth/Login'); await viewer.locator('input[type=text],input:not([type])').first().fill('vic'); await viewer.locator('input[type=password]').first().fill(PASS);
await Promise.all([viewer.waitForNavigation(), viewer.locator('input[type=password]').first().press('Enter')]);
const errors = []; for (const p of [viewer, page]) p.on('pageerror', e => errors.push(e.message));
const item = db('select Id id, Name name from InventoryItems where ItemType=0 limit 1')[0];
const scripts = p => p.evaluate(() => [...document.scripts].map(s => s.src.match(/js\/([\w-]+)\.js/)?.[1] ?? (s.type || s.textContent.trim() ? s.type || 'inline' : '')));
const windows = ['sku-scanner', 'inventory-add', 'inventory-import', 'metadata-explorer'];
for (const [role, p] of [['Viewer', viewer], ['Admin', page]]) {
  await p.goto('/Inventory');
  const seen = await scripts(p);
  ok(seen.includes('inventory-list') && windows.every(w => seen.includes(w) === (role === 'Admin')), role + ': only the scripts of the windows the role has', seen.join());
  const names = () => p.locator('#inv-tbody tr:visible td:first-child').allInnerTexts();
  const all = await names(); await p.locator('th.sortable a').first().click(); await p.waitForURL(/[?&]sort=-name$/); await p.locator('#inv-tbody tr').first().waitFor();
  ok((await names()).join() !== all.join(), role + ': the list can be sorted');
  await p.locator('#desk-q').fill('no such item'); await p.waitForFunction(() => ![...document.querySelectorAll('#inv-tbody tr')].some(r => r.offsetParent));
  ok(true, role + ': the search box filters the list');
  await p.goto('/Inventory?open=' + item.id);
  // The name is there at once, from the row; the rest once the item is read
  ok(await p.locator('#item-panel:has(#modal-content:not(.d-none)) #modal-item-name', { hasText: item.name }).waitFor({ timeout: WAIT_MS }).then(() => true, () => false), role + ': ?open= shows the item', item.name);
}
ok(errors.length === 0, 'no script error', errors.join(' | '));

// The page's token is spoilt, as after a new sign-in in another tab: the answer is a 400 without a page
const csv = 'Type,Name,Quantity\nConsumable,Window Test,3\n', file = { name: 'items.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) };
const count = () => db("select count(*) n from InventoryItems where Name='Window Test'")[0].n;
const spoil = () => page.evaluate(() => { const token = document.getElementById('af-token'); token.dataset.was = token.value; token.value = 'x'; });
const restore = () => page.evaluate(() => { const token = document.getElementById('af-token'); token.value = token.dataset.was; });
let posts = 0; page.on('request', r => { if (r.method() === 'POST' && r.url().includes('/api/inventory/import')) posts++; });
await page.goto('/Inventory'); await page.locator('[data-bs-target="#importModal"]').click(); await page.locator('#importModal.show').waitFor();
await page.locator('#importModal input[type=file]').setInputFiles(file);
await spoil(); await page.locator('#importModal button[type=submit]').click(); await page.locator('#import-alert:not(.d-none)').waitFor({ timeout: WAIT_MS });
ok(/out of date/.test(await page.locator('#import-alert').innerText()) && count() === 0, 'import refused: the reason is in the window', await page.locator('#import-alert').innerText());
await restore();
// No answer: the window stays open while the request runs, and its message is still there when it is opened again
const importUrl = /api\/inventory\/import/, importAlert = page.locator('#import-alert'), submit = page.locator('#importModal button[type=submit]');
const reopen = async () => { await page.keyboard.press('Escape'); await page.locator('#importModal').waitFor({ state: 'hidden' });
  await page.locator('[data-bs-target="#importModal"]').click(); await page.locator('#importModal.show').waitFor(); };
let lose; const lost = new Promise(done => { lose = done; });
await page.route(importUrl, async route => { await lost; await route.abort('connectionreset'); });
await submit.click(); await page.locator('#importModal button:disabled').first().waitFor();
await page.evaluate(() => bootstrap.Modal.getInstance(document.getElementById('importModal')).hide()); await page.waitForTimeout(500);
ok(await page.locator('#importModal.show').isVisible() && await page.locator('#importModal button:enabled').count() === 0, 'import: the window cannot be closed while the request runs');
lose(); await importAlert.filter({ hasText: 'No answer from the server' }).waitFor({ timeout: WAIT_MS }); await page.unroute(importUrl); await reopen();
ok(/may have been saved/.test(await importAlert.innerText()), 'import without an answer: opened again, the window still says so', await importAlert.innerText());
// Over the size the server takes: said before anything is sent
posts = 0; await page.locator('#importModal input[type=file]').setInputFiles({ ...file, buffer: Buffer.alloc(2 * 1024 * 1024 + 1, 'x') }); await submit.click();
await importAlert.filter({ hasText: 'The file is larger than 2 MB.' }).waitFor({ timeout: WAIT_MS }); ok(posts === 0, 'import: a file that is too large is not sent');
await page.locator('#importModal input[type=file]').setInputFiles(file);
posts = 0;
await Promise.all([page.waitForURL(/importResult=ok/), page.locator('#importModal button[type=submit]').dblclick()]);
ok(posts === 1 && count() === 1, 'import: a double click sends the file once', `${posts} sent, ${count()} saved`);
ok((await page.locator('.alert-success').innerText()).includes('1 item imported'), 'import: the list shows the result');

const id = db("select Id id from InventoryItems where Name='Window Test'")[0].id;
const askDelete = (id, name) => page.evaluate(([id, name]) => new Promise(done => { document.getElementById('deleteModal').addEventListener('shown.bs.modal', () => done(), { once: true });
  confirmDelete({ dataset: { itemId: String(id), itemName: name } }); }), [id, name]);
await askDelete(id, 'Window Test');
await spoil(); await page.locator('#deleteModal button[type=submit]').click(); await page.locator('#delete-alert:not(.d-none)').waitFor({ timeout: WAIT_MS });
ok(/out of date/.test(await page.locator('#delete-alert').innerText()) && count() === 1, 'delete refused: the reason is in the window');
for (const [next, name] of [[item.id, item.name], [id, 'Window Test']]) {
  await page.locator('#deleteModal [data-bs-dismiss=modal]').last().click(); await page.waitForFunction(() => !document.body.classList.contains('modal-open')); await askDelete(next, name);
  const asks = [await page.locator('#deleteItemName').innerText(), await page.locator('#deleteItemId').inputValue(), await page.locator('#delete-alert').isVisible()];
  ok(JSON.stringify(asks) === JSON.stringify([name, String(next), false]), 'delete: opened for another item it names that one, without the message of the one before', JSON.stringify(asks));
}
await restore(); await Promise.all([page.waitForNavigation(), page.locator('#deleteModal button[type=submit]').click()]);
ok(new URL(page.url()).pathname + new URL(page.url()).search === '/Inventory' && count() === 0, 'delete: the item is gone, back in the list', page.url());

// Refused because pieces are out: the reason stands above the list until something is booked, and no way back says it again
const [lent] = db('select Id id, Name name from InventoryItems where ItemType=1 and Quantity-CheckedOutCount>1 and CheckedOutCount=0 and not exists (select 1 from ItemUnits u where u.InventoryItemId=InventoryItems.Id) limit 1'), reason = page.locator('#inv-refused');
await page.evaluate(([itemId]) => apiSend('/api/inventory/checkout', { itemId, quantity: 2, checkedOutBy: 'Vic Test' }), [lent.id]);
const refuse = async () => { await askDelete(lent.id, lent.name); await Promise.all([page.waitForNavigation(), page.locator('#deleteModal button[type=submit]').click()]); };
await refuse(); ok((await reason.innerText()).includes('2 pieces are checked out') && !page.url().includes('importResult'), 'delete refused: the list says why, the address does not keep it', page.url());
await page.reload(); ok(await reason.count() === 0, 'loaded again, the list does not say it any more'); await refuse();
await page.locator(`.inventory-row[data-item-id="${lent.id}"] .il-inv-name`).click(); await page.locator('#active-checkouts-list button[onclick^=handleCheckIn]').first().waitFor(); ok(await reason.isVisible(), 'delete refused: the reason stays while the item is looked at');
// The edit window reads the row again when it closes, saved or not: only saving takes the reason away
const editLent = async button => { await page.evaluate(id => openEditModal(id), lent.id); await page.locator('#edit-form').waitFor({ timeout: WAIT_MS });
  await Promise.all([page.waitForResponse(r => r.url().includes('row=' + lent.id)), page.locator(button).click()]); await page.locator('#editItemModal').waitFor({ state: 'hidden', timeout: WAIT_MS }); };
await editLent('#editItemModal .modal-footer [data-bs-dismiss]'); ok(await reason.isVisible(), 'and when its edit window is closed again without saving');
await editLent('#edit-save-btn'); ok(await reason.count() === 0, 'once the item is saved it is gone'); await refuse();
await page.locator(`.inventory-row[data-item-id="${lent.id}"] .il-inv-name`).click();
await page.locator('#active-checkouts-list button[onclick^=handleCheckIn]').first().click(); ok(await reason.waitFor({ state: 'detached', timeout: WAIT_MS }).then(() => true, () => false), 'once the pieces are back it is gone');

// Loading the list with the result is stopped, as with the browser's Stop button: the window stays shut for a while, then it can be closed and leads to the result
const chooseFile = async () => { await page.goto('/Inventory'); await page.locator('[data-bs-target="#importModal"]').click();
  await page.locator('#importModal.show').waitFor(); await page.locator('#importModal input[type=file]').setInputFiles(file); };
await chooseFile(); await page.evaluate(() => addEventListener('beforeunload', () => setTimeout(() => stop()), { once: true })); posts = 0; await submit.click();
await importAlert.filter({ hasText: 'The server has already answered. Do not send it again.' }).waitFor({ timeout: WAIT_MS });
ok(posts === 1 && count() === 1 && await page.locator('#importModal button:disabled').count() === 0, 'import: loading the result was stopped, the window says so and is free');
await reopen(); await Promise.all([page.waitForURL(/importResult=ok/), importAlert.locator('a').click()]);
ok((await page.locator('.alert-success').innerText()).includes('1 item imported'), 'import: its link shows the result');

// The sign-in ends: before the import nothing is saved; while it runs (with the first item saved) the sign-in page leads to the result
const end = 'update Sessions set EndedAt=unixepoch()*1000 where EndedAt is null';
await chooseFile(); db(end); await submit.click(); await importAlert.filter({ hasText: 'signed out' }).waitFor({ timeout: WAIT_MS });
ok(/Nothing was saved/.test(await importAlert.innerText()) && count() === 1, 'import after the sign-in ended: nothing is saved, and the window says so');
const signIn = async () => { await page.locator('input[type=text],input:not([type])').first().fill('testadmin'); await page.locator('input[type=password]').first().fill(PASS);
  await Promise.all([page.waitForURL(/\/Inventory/), page.locator('input[type=password]').first().press('Enter')]); };
await importAlert.locator('a').click(); await page.waitForURL(/\/Auth\/Login/); await signIn(); await chooseFile();
db(`create trigger EndSignIn after insert on InventoryItems begin ${end}; end`);
await submit.click(); await page.waitForURL(/\/Auth\/Login/, { timeout: WAIT_MS }); db('drop trigger EndSignIn');
ok(count() === 2, 'import while the sign-in ends: saved, and on to the sign-in page', page.url());
await signIn(); ok((await page.locator('.alert-success').innerText()).includes('1 item imported'), 'import while the sign-in ends: the result is shown after signing in', page.url());
// Typing or scanning while the add window still opens: every digit stays in its field; without that the cursor waits in the name
for (const wait of [0, 50, 150]) {
  await page.goto('/Inventory'); await page.evaluate(() => openAddItemModal()); await page.locator('#add-sku').waitFor(); await page.waitForTimeout(wait);
  await page.locator('#add-sku').focus(); await page.keyboard.type('4000000000024', { delay: 40 });
  const typed = await page.evaluate(() => [document.getElementById('add-sku').value, document.getElementById('add-name').value]);
  ok(typed[0] === '4000000000024' && typed[1] === '', `add: a number typed ${wait} ms after the window shows stays whole`, JSON.stringify(typed));
}
await page.goto('/Inventory'); await page.evaluate(() => openAddItemModal());
ok(await page.waitForFunction(() => document.activeElement?.id === 'add-name', null, { timeout: WAIT_MS }).then(() => true, () => false), 'add: the cursor starts in the name');

// "Edit" after a booking beside the list: the edit window opens, and the row shows the new number without a reload
const stock = () => db('select Quantity q from InventoryItems where Id=?', item.id)[0].q, editButton = page.locator('#item-panel #btn-switch-edit');
for (const way of ['cancelled', 'saved']) {
  await page.goto('/Inventory?item=' + item.id); await editButton.waitFor(); await page.evaluate(() => { window.sameDocument = true; });
  const before = stock(); await page.locator('#item-panel button[onclick="handleRestock()"]').click();
  await page.locator('#modal-stat-qty', { hasText: new RegExp(`^${before + 1}$`) }).waitFor(); await editButton.click();
  const opened = await page.locator('#editItemModal.show #edit-form').waitFor({ timeout: WAIT_MS }).then(() => true, () => false);
  ok(opened, `edit after a booking: the edit window opens (${way})`); if (!opened) continue;
  if (way === 'saved') {
    await page.locator('#edit-save-btn').click();
  } else await page.locator('#editItemModal [data-bs-dismiss=modal]').last().click();
  await page.locator('#editItemModal').waitFor({ state: 'hidden' }); await editButton.waitFor();
  await page.locator(`.inventory-row[data-item-id="${item.id}"] .il-c-av b`, { hasText: new RegExp(`^${before + 1}$`) }).waitFor({ timeout: WAIT_MS }).catch(() => {});
  ok(await page.evaluate(() => window.sameDocument === true), `edit after a booking: no reload (${way})`);
  const row = await page.locator(`.inventory-row[data-item-id="${item.id}"]`).innerText();
  ok(stock() === before + 1 && row.split(/\s+/).includes(String(before + 1)), `edit after a booking: the list shows the new stock (${way})`, row.replace(/\s+/g, ' '));
}

// Edit an item and cancel, then edit another one that does not load: its fields stay as they are, whatever is pressed
const [one, two] = db('select Id id, Name name from InventoryItems where ItemType=0 order by Id limit 2');
const saveBtn = page.locator('#edit-save-btn'), form = page.locator('#edit-form'), editUrl = id => new RegExp('form-data\\?item=' + id + '$');
const edit = id => page.evaluate(id => { openEditModal(id); }, id), whole = id => JSON.stringify(db('select * from InventoryItems where Id=?', id));
const cancel = async () => { await page.locator('#editItemModal .modal-footer [data-bs-dismiss]').click(); await page.locator('#editItemModal').waitFor({ state: 'hidden' }); };
await page.goto('/Inventory'); await edit(one.id); await form.waitFor(); await page.waitForTimeout(500);
ok(await saveBtn.isEnabled() && await page.locator('#edit-name').inputValue() === one.name, 'edit: the item is loaded and can be saved'); await cancel();
const before = whole(two.id); posts = 0;
await page.route(editUrl(two.id), route => route.abort('connectionreset')); await edit(two.id);
await page.locator('#edit-alert').filter({ hasText: 'No connection to the server.' }).waitFor({ timeout: WAIT_MS }); await page.waitForTimeout(500);
await page.unroute(editUrl(two.id)); await saveBtn.click({ force: true }).catch(() => {}); await page.waitForTimeout(500);
ok(await saveBtn.isDisabled() && !await form.isVisible() && posts === 0 && whole(two.id) === before, 'edit: an item that did not load cannot be saved', `${posts} sent`);
await cancel(); await edit(two.id); await form.waitFor(); await page.waitForTimeout(500);
ok(await page.locator('#edit-name').inputValue() === two.name, 'edit: opened again, the window has the right item');
await Promise.all([page.waitForResponse(/\/api\/inventory\/edit$/), saveBtn.click()]); await page.locator('#editItemModal').waitFor({ state: 'hidden' });
ok(db('select Name name from InventoryItems where Id=?', two.id)[0].name === two.name, 'edit: and saves it');

ok(errors.length === 0, 'no script error in the windows', errors.join(' | '));
await browser.close(); summary();
