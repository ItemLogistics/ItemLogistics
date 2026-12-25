// node t-clients.mjs <port>: the Clients page on a fresh demo database (#65 step 10f): a client added, changed and deleted with
// the page's windows, its checkouts in its window and kept after the delete, the CSV import with commas or semicolons and German column names, its
// messages shown once (gone after a reload and after the language switch), a refused file, a name full of markup, and what
// a Viewer and Staff see. The list by keyboard (#199, U4c): a client opened, edited, asked for and closed, and the cursor back on
// its row; a refused delete; a late answer for another client; a slow and a refused save; the number to call; the widths, light and dark, and paper. The Terminal makes a new client from a typed name. Customer numbers and the Terminal's bookings are in t-client.
import { DatabaseSync } from 'node:sqlite';
import { addUsers, launch, ok, open, out, PASS, summary, until, WAIT_MS, holds } from './lib.mjs';
const port = +process.argv[2], shots = out(port);
const db = (sql, ...a) => {
  const d = new DatabaseSync(new URL(`./.data/${port}/inventory-dev.db`, import.meta.url).pathname, { timeout: 20000 });
  try { return d.prepare(sql).all(...a); } finally { d.close(); }
};
const count = () => db('select count(*) n from Clients')[0].n;
// Without the service worker: with it Playwright does not see every request, and the answers held back below would pass
const { browser, page, base } = await open(port, { locale: 'en-US', serviceWorkers: 'block' }); await holds(page.context());
const errs = []; let probing = false;
const watch = p => {
  p.on('pageerror', e => errs.push(e.message));
  p.on('console', m => m.type() === 'error' && !probing && errs.push(`${m.text()} ${m.location().url}`));
};
watch(page);
const row = name => page.locator('tbody tr', { hasText: name });
// Opens the question of a client from its window, the only place that has the button
const askDelete = async name => {
  await row(name).click(); await page.locator('#view-delete-btn:enabled').click(); await page.locator('#clientDeleteModal.show').waitFor();
};
const toast = text => page.getByText(text, { exact: true }).first().waitFor({ timeout: WAIT_MS }).then(() => true, () => false);

// Add: a first name is needed, then the client is in the list
await page.goto('/Clients'); const before = count();
await page.getByRole('button', { name: 'Add Client' }).click();
await page.locator('#clientEditModal.show').waitFor();
await page.click('#btn-save-client');
ok(await page.locator('#edit-firstname-err').isVisible() && count() === before, 'without a first name nothing is saved');
await page.fill('#edit-firstname', 'Nora'); await page.fill('#edit-lastname', 'Example'); await page.fill('#edit-dob', '1990-04-02');
await page.fill('#edit-phone', '555 0199'); await page.fill('#edit-address', 'Main St 1');
await page.click('#btn-save-client');
ok(await toast('Client added.'), 'added'); await row('Nora Example').waitFor();
ok((await row('Nora Example').innerText()).includes('Apr 2, 1990'), 'the list shows the date of birth', await row('Nora Example').innerText());
const id = db("select Id from Clients where FirstName='Nora'")[0].Id;

// Its window: the contact card, its checkouts, then Edit
const item = db("select Id from InventoryItems where ItemType=1 and Quantity-CheckedOutCount-LostCount>2 order by Id limit 1")[0].Id;
await page.evaluate(([itemId, clientId]) => apiFetch('/api/inventory/checkout', {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ itemId, clientId, checkedOutBy: 'Nora Example', quantity: 1 }),
}), [item, id]);
await row('Nora Example').click(); await page.locator('#client-history tbody tr').first().waitFor();
const card = await page.innerText('#view-modal-body');
ok(await page.innerText('#view-title') === 'Nora Example' && await page.innerText('#view-avatar') === 'NE', 'its name and initials are the head of the window');
ok(await page.locator('#view-modal-body a[href="tel:5550199"]').innerText() === '555 0199', 'the phone number can be called');
ok(card.includes('555 0199') && card.includes('Main St 1') && await page.locator('#client-history tbody tr').count() === 1, 'the window shows the client and its checkout');
await page.screenshot({ path: shots + 'client-view.png' });
await page.click('#view-edit-btn'); await page.locator('#clientEditModal.show').waitFor();
await page.waitForFunction(() => document.getElementById('edit-firstname').value === 'Nora');
await page.fill('#edit-lastname', 'Changed'); await page.click('#btn-save-client');
ok(await toast('Client saved.'), 'changed'); await row('Nora Changed').waitFor();

// Delete: the question names the client; the checkout stays without its link (#87)
await askDelete('Nora Changed');
ok((await page.innerText('#delete-client-name')) === 'Nora Changed', 'the question names the client');
await page.locator('#btn-delete-client').click();
ok(await toast('Client deleted.') && count() === before, 'deleted'); await page.waitForLoadState();
const record = db('select ClientId c, CheckedOutBy b from CheckoutRecords order by Id desc limit 1')[0];
ok(record.c === null && record.b === 'Nora Example', 'its checkout keeps the name', record);

// The import: messages once, in the visitor's language
const upload = async csv => {
  await page.click('[data-bs-target="#clientImportModal"]'); await page.locator('#clientImportModal.show').waitFor();
  await page.setInputFiles('#client-csv', { name: 'clients.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });
  await Promise.all([page.waitForNavigation(), page.locator('#clientImportModal button[type=submit]').click()]);
};
const alerts = () => page.locator('main > .alert').allInnerTexts();
const markup = '<img src=x onerror=alert(1)>';
await page.goto('/Clients?q=example');
await upload(`\ufeffName,Phone,DateOfBirth\nPia Import,"+49 30, 7",2.4.1990\nPia Import,,\nBad Date,,2/30/1990\n"${markup}",,\n`);
let shown = await alerts();
ok(shown.length === 2 && shown[0].includes('2 clients imported, 1 skipped') && shown[1].includes('1 problem. Row 4:'), 'the import says what it did', shown);
ok(new URL(page.url()).search === '', 'the messages are out of the address', page.url());
await page.screenshot({ path: shots + 'client-import.png' });
ok(await row('Pia Import').count() === 1 && await row(markup).count() === 1 && await page.locator('tbody img').count() === 0, 'imported, and markup in a name is text');
await page.reload(); ok((await alerts()).length === 0, 'after a reload they are gone');
await askDelete(markup);
ok((await page.innerText('#delete-client-name')) === markup, 'the question shows such a name as text');
await page.locator('#btn-delete-client').click(); await toast('Client deleted.');
await page.waitForLoadState(); await row(markup).waitFor({ state: 'detached' });
await page.goto('/Clients?imported=Hello&problem=There&q=pia');
ok((await alerts()).length === 2 && new URL(page.url()).search === '?q=pia', 'the search stays in the address', page.url());
await Promise.all([page.waitForNavigation(), page.evaluate(() => document.querySelector('a[hreflang=de]').click())]);
ok((await alerts()).length === 0 && new URL(page.url()).search === '?q=pia' && await page.evaluate(() => document.documentElement.lang) === 'de',
  'the language switch comes back in German without the messages', page.url());
await upload('Telefon\n1\n'); shown = await alerts();
ok(shown.length === 2 && shown[1].includes('„Name“ oder „Vorname“'), 'a file without a name column, in German', shown);
// A file of a spreadsheet with German settings: semicolons, and a comma is text
await page.click('[data-bs-target="#clientImportModal"]'); await page.locator('#clientImportModal.show').waitFor();
ok((await page.innerText('#clientImportModal')).includes('durch Kommas oder durch Semikolons getrennt'), 'the import window names both separators');
await page.goto('/Clients');
await upload('\ufeffName;Phone;Address\r\nSina Strich;555 0170;"Hauptstr. 1, Hof; links"\r\n'); shown = await alerts();
const sina = db("select FirstName f, LastName l, Phone p, Address a from Clients where FirstName='Sina'");
ok(shown.length === 1 && sina.length === 1 && sina[0].l === 'Strich' && sina[0].p === '555 0170' && sina[0].a === 'Hauptstr. 1, Hof; links',
  'a file with semicolons is imported', { shown, sina });
// German column names, and the message names the column that was not used
await upload('Vorname;Nachname;Telefon;<i>Farbe</i>\r\nTilda;Tausch;555 0171;rot\r\n'); shown = await alerts();
const tilda = db("select LastName l, Phone p from Clients where FirstName='Tilda'");
ok(shown.length === 2 && shown[1].trim() === '1 Spalte wurde nicht verwendet: <i>Farbe</i>.' && tilda.length === 1 && tilda[0].l === 'Tausch' && tilda[0].p === '555 0171',
  'German column names are read, a column nobody knows is named as text', { shown, tilda });
await page.goto('/language/en?returnUrl=/Clients');

// ── The list by keyboard ──
await page.goto('/Clients');
const list = await page.locator('#clients-tbody b').allInnerTexts(), focused = () => page.evaluate(() => document.activeElement.closest('#clients-tbody button')?.querySelector('b').textContent);
const inside = id => until(() => page.evaluate(id => !!document.activeElement.closest(id), id));
// Gone is a window with the last grey ground behind it: then the cursor is back too
const closed = async () => { await page.keyboard.press('Escape'); await page.waitForFunction(() => !document.querySelector('.modal.show, .modal-backdrop') && [...document.querySelectorAll('.modal')].every(m => !m.checkVisibility())); };
const shows = name => until(async () => await page.locator('#clientViewModal.show').count() === 1 && await page.innerText('#view-title') === name && await page.locator('#view-edit-btn').isEnabled());
await page.focus('main input[name=q]');
for (const _ of [1, 2, 3]) await page.keyboard.press('Tab');    // the button of the search, the first row, the second
ok(await focused() === list[1], 'Tab leads through the search to the names', await focused());
await page.keyboard.press('Enter'); ok(await shows(list[1]) && await inside('#clientViewModal'), 'Enter opens the client');
await closed(); ok(await focused() === list[1], 'closed, the cursor is on its row again', await focused());
await page.keyboard.press('Space'); await shows(list[1]); await inside('#clientViewModal'); await page.focus('#view-edit-btn'); await page.keyboard.press('Enter'); await inside('#clientEditModal');
await page.locator('#btn-save-client:enabled').waitFor(); await closed(); ok(await focused() === list[1], 'also when the way led through its edit window', await focused());
await page.keyboard.press('Enter'); await shows(list[1]); await inside('#clientViewModal'); await page.focus('#view-delete-btn'); await page.keyboard.press('Enter'); await inside('#clientDeleteModal');
ok(await page.innerText('#delete-client-name') === list[1], 'and the question names it'); await closed(); ok(await focused() === list[1], 'also after the question', await focused());
await row(list[0]).first().click({ position: { x: 700, y: 20 } }); await shows(list[0]); await inside('#clientViewModal'); await closed();
ok(await focused() === undefined, 'after the mouse the cursor stays away from the names', await focused());
await page.focus('main input[name=q]'); await page.keyboard.type('sina'); await Promise.all([page.waitForURL(/q=sina/), page.keyboard.press('Enter')]);
ok(await page.locator('#clients-tbody tr').count() === 1 && await page.getByRole('link', { name: 'Clear filters' }).count() === 1, 'Enter searches');

// ── A refused delete stays in the window ──
const sinaId = db("select Id from Clients where FirstName='Sina'")[0].Id, there = count();
await page.goto(`/Clients?q=sina&open=${sinaId}`); await shows('Sina Strich'); await page.click('#view-delete-btn'); await page.locator('#clientDeleteModal.show').waitFor();
let answer; probing = true;
await page.route('**/api/clients/*', async r => { await new Promise(go => { answer = go; }); await r.fulfill({ status: 503, json: { error: 'The data is in use right now. Try again.' } }); });
await page.click('#btn-delete-client'); await until(() => answer);
await page.evaluate(() => { deleteClient(); bootstrap.Modal.getInstance('#clientDeleteModal').hide(); });
ok(await page.locator('#clientDeleteModal.show').count() === 1 && await page.isDisabled('#btn-delete-client'), 'while the request runs the window stays open and sends nothing twice');
answer(); await page.locator('#client-delete-alert:visible').waitFor();
ok(await page.innerText('#client-delete-alert') === 'The data is in use right now. Try again.' && count() === there, 'a refusal is shown with the question', await page.innerText('#client-delete-alert'));
ok(await page.evaluate(() => document.activeElement.id) === 'btn-delete-client', 'and the cursor is on the button again');
await page.unroute('**/api/clients/*'); probing = false;
await page.click('#btn-delete-client');
ok(await toast('Client deleted.') && count() === there - 1, 'the second try deletes');
ok(new URL(page.url()).search === '?q=sina' && await page.locator('.modal.show').count() === 0, 'the address no longer asks for its window', page.url());

// ── A late answer is not shown at another client ──
await page.goto('/Clients'); const [a, b] = db("select Id from Clients where FirstName in ('Pia','Tilda') order by FirstName").map(c => c.Id);
for (const [what, open, name, field] of [['window', 'openClientView', 'Tilda Tausch', '#view-title'], ['edit window', 'openClientEdit', 'Tilda', '#edit-firstname']]) {
  let late; await page.route(`**/api/clients/${a}`, async r => { await new Promise(go => { late = go; }); await r.continue(); });
  await page.evaluate(([open, id]) => window[open](id), [open, a]); await until(() => late);
  if (open === 'openClientEdit') ok(await page.isDisabled('#btn-save-client'), 'nothing is saved before the fields are filled');
  await page.evaluate(([open, id]) => window[open](id), [open, b]);
  const text = () => page.locator(field).evaluate(el => el.value ?? el.textContent); await until(async () => await text() === name);
  const over = page.waitForResponse(r => r.url().endsWith('/api/clients/' + a)); late(); await (await over).finished(); await page.evaluate(() => new Promise(go => setTimeout(go)));
  ok(await text() === name, `${what}: the late answer of the client before is dropped`, await text());
  await page.unroute(`**/api/clients/${a}`); await page.goto('/Clients');
}
probing = true; await page.route(`**/api/clients/${a}`, r => r.fulfill({ status: 500, body: '' }));
await page.evaluate(id => openClientEdit(id), a); await page.locator('#client-edit-alert:visible').waitFor();
ok(await page.innerText('#client-edit-alert') === 'Failed to load client.' && await page.isDisabled('#btn-save-client'), 'a client that could not be read is not overwritten with empty fields');
await page.unroute(`**/api/clients/${a}`); probing = false;

// ── A save under way keeps its window, so its answer cannot reach the window of another client ──
await page.goto('/Clients'); let puts = 0, reply; probing = true;
await page.route(`**/api/clients/${a}`, async r => {
  if (r.request().method() !== 'PUT') return r.continue();
  puts++; await new Promise(go => { reply = go; }); await r.fulfill({ status: 503, json: { error: 'The data is in use right now. Try again.' } });
});
await page.evaluate(id => openClientEdit(id), a); await inside('#clientEditModal'); await page.locator('#btn-save-client:enabled').waitFor();
await page.fill('#edit-notes', 'kept'); await page.focus('#btn-save-client'); await page.keyboard.press('Enter'); await until(() => reply);
await page.locator('#edit-notes').press('Escape'); await page.locator('#clientEditModal .btn-close').click();
await page.evaluate(() => { saveClient(); bootstrap.Modal.getInstance('#clientEditModal').hide(); });
ok(await page.locator('#clientEditModal.show').count() === 1 && await page.isDisabled('#btn-save-client') && puts === 1, 'while a save runs its window stays open and sends nothing twice', puts);
await page.evaluate(() => document.activeElement.blur()); reply(); await page.locator('#client-edit-alert:visible').waitFor();
ok(await page.innerText('#client-edit-alert') === 'The data is in use right now. Try again.' && await page.inputValue('#edit-notes') === 'kept' && await page.isEnabled('#btn-save-client'), 'a refused save is shown there and keeps what was typed');
ok(await page.evaluate(() => document.activeElement.id) === 'btn-save-client', 'and the cursor is on the button again');
await closed(); ok(await page.locator('.modal.show').count() === 0, 'then the window can be closed');
await page.unroute(`**/api/clients/${a}`); probing = false;
await page.evaluate(id => openClientEdit(id), a); await page.locator('#btn-save-client:enabled').waitFor(); await page.fill('#edit-notes', 'stored'); await page.click('#btn-save-client');
ok(await toast('Client saved.') && db('select Notes n from Clients where Id=?', a)[0].n === 'stored' && await page.locator('.modal.show').count() === 0, 'a save that works closes it with the reload');

// ── Widths, both themes, paper ──
const heads = () => page.locator('.il-cl th').evaluateAll(all => all.filter(th => th.offsetParent).map(th => th.textContent.trim()).join());
db("update Clients set Phone='+49 170 0000 123', Address='A long street with its number 17, 12345 Town', DateOfBirth='1980-01-02', Number='K-0815', Email='a.rather.long.address@example.test' where Id=?", b);
db('update CheckoutRecords set ClientId=? where Id in (select Id from CheckoutRecords order by Id limit 6)', b);
await page.emulateMedia({ reducedMotion: 'reduce' });    // the pictures show a window that is there, not one half way
for (const [width, height, want] of [[1440, 900, 'Name,Phone,Address,Date of Birth'], [1360, 900, 'Name,Phone,Address,Date of Birth'], [1024, 800, 'Name,Phone'], [768, 1024, 'Name,Phone'], [390, 844, ''], [360, 740, '']]) {
  await page.setViewportSize({ width, height }); await page.goto('/Clients');
  ok(await heads() === want && await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${width} px: the columns that fit`, await heads());
  const bar = await page.evaluate(() => { const [form, field, button] = ['.il-inv-order', '.il-inv-order input', '.il-inv-order [type=submit]'].map(s => document.querySelector(s).getBoundingClientRect()); return { form: form.width, field: field.width, row: Math.abs(field.top - button.top), gap: button.left - field.right }; });
  ok(bar.row < 2 && bar.gap >= 0 && bar.gap < 12 && (width > 600 ? bar.field > 260 : bar.field > bar.form - 90), `${width} px: the search button stands beside its field, which has its room`, bar);
  const flat = async () => width > 899 ? [] : page.locator('main :is(a, button, select, input, tbody tr):visible, .modal.show :is(a, button, select, input):visible').evaluateAll(all =>
    all.filter(el => el.getBoundingClientRect().height < 43.9 && !el.matches('.btn-close')).map(el => `${el.tagName} ${el.textContent.trim().slice(0, 20)} ${el.getBoundingClientRect().height}`));
  ok((await flat()).length === 0, `${width} px: every row and button can be hit with a finger`, await flat());
  for (const theme of width === 1360 || width === 390 ? ['light', 'dark'] : ['light']) {
    await page.evaluate(theme => document.documentElement.setAttribute('data-bs-theme', theme), theme);
    const shot = what => page.screenshot({ path: `${shots}clients-${what}-${width}-${theme}.png` });
    await shot('list');
    await page.evaluate(id => openClientView(id), b); await shows('Tilda Tausch'); await page.locator('#client-history tbody tr').first().waitFor(); await shot('window');
    ok((await flat()).length === 0 && await page.locator('#clientViewModal .modal-body').evaluate(el => el.scrollWidth <= el.clientWidth), `${width} px, ${theme}: the window fits`, await flat());
    await page.click('#view-edit-btn'); await inside('#clientEditModal'); await page.locator('#btn-save-client:enabled').waitFor(); await shot('edit'); await closed();
    await askDelete('Tilda Tausch'); await inside('#clientDeleteModal'); await shot('delete'); await closed();
    await page.click('[data-bs-target="#clientImportModal"]'); await inside('#clientImportModal'); await shot('import'); await closed();
  }
}
await page.emulateMedia({ media: 'print' }); await page.evaluate(() => window.dispatchEvent(new Event('beforeprint')));
ok(await heads() === 'Name,Phone,Address,Date of Birth' && await page.locator('.client-list-avatar, main button:not(.il-cl-name), main input').filter({ visible: true }).count() === 0, 'paper: all four columns, no field and no button', await heads());
await page.screenshot({ path: shots + 'clients-paper.png' });
await page.evaluate(() => window.dispatchEvent(new Event('afterprint'))); await page.emulateMedia({ media: null, reducedMotion: null }); await page.setViewportSize({ width: 1280, height: 720 });

// The Terminal: a name typed in the bar becomes a client, the same name does not become a second one, and it is booked on
const quick = async name => {
  await page.click('#term-for button'); await page.fill('#term-for input', name);
  await page.locator('#term-for [data-create]').click(); await page.locator('#term-for [role=status]').waitFor();
  return (await page.innerText('#term-for strong')).trim();
};
await page.goto('/Terminal');
ok(await page.locator('#term-restock-btn').count() === 1, 'the Terminal of an admin has the restock button');
const quinn = () => db("select Id from Clients where FirstName='Quinn' collate nocase");
ok(await quick('Quinn Quick') === 'Quinn Quick' && quinn().length === 1, 'a typed name becomes a client and is picked', quinn());
await page.click('#term-for button'); await page.locator('#term-for .client-pick-link').waitFor();
ok(await quick('quinn quick') === 'Quinn Quick' && quinn().length === 1, 'the same name gives no second client', quinn());
const sku = db('select SKU from InventoryItems where Id=?', item)[0].SKU;
await page.fill('#term-search-input', sku); await page.press('#term-search-input', 'Enter');
await page.locator('#term-checkout-text', { hasText: 'Check out to Quinn Quick' }).click();
await page.waitForFunction(() => /checked out/i.test(document.getElementById('term-alert')?.innerText ?? ''));
ok(db('select ClientId c from CheckoutRecords order by Id desc limit 1')[0].c === quinn()[0].Id, 'and a checkout is booked on it');

// A Viewer and Staff read the list and nothing else
const made = await addUsers(page, [['cl-view', 'Viewer'], ['cl-staff', 'Staff']]); ok(made.every(m => m.includes('success=')), 'users made', made);
for (const [name, path] of [['cl-view', '/Clients'], ['cl-staff', '/Clients'], ['cl-staff', '/Terminal']]) {
  const b = await launch(), p = await (await b.newContext({ baseURL: base, locale: 'en-US' })).newPage(); watch(p);
  await p.goto('/Auth/Login'); await p.fill('#username', name); await p.fill('#password', PASS);
  await Promise.all([p.waitForURL(u => !u.pathname.startsWith('/Auth/')), p.click('#login-btn')]);
  await p.goto(path);
  if (path === '/Clients') {
    await p.locator('#clients-tbody button').first().click(); await p.locator('#view-modal-body dl').waitFor();
    ok(await p.getByRole('button', { name: /^(Import|Add Client|Edit|Delete)$/ }).count() === 0 && await p.locator('#clientEditModal, #clientDeleteModal').count() === 0,
      `${name}: opens a client, without a button that changes something`);
    probing = true;
    const status = await p.evaluate(async () => (await apiFetch('/api/clients', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"firstName":"No"}' })).status);
    probing = false; ok(status === 403, 'and adds none', status);
  } else ok(await p.locator('#term-search-input').isVisible() && await p.locator('#term-restock-btn').count() === 0 && await p.locator('a[href="/"]').count() === 1, 'staff: no restock, but the way back to the app');
  await b.close();
}
ok(!errs.length, 'no script or console errors', errs.join(' | '));
await browser.close(); summary();
