// node t-clients.mjs <port>: the Clients page on a fresh demo database (#65 step 10f): a client added, changed and deleted with
// the page's windows, its checkouts in its window and kept after the delete, the CSV import with commas or semicolons and German column names, its
// messages shown once (gone after a reload and after the language switch), a refused file, a name full of markup, and what
// a Viewer sees. The Terminal makes a new client from a typed name. Customer numbers and the Terminal's bookings are in t-client.
import { DatabaseSync } from 'node:sqlite';
import { addUsers, launch, ok, open, out, PASS, summary, WAIT_MS } from './lib.mjs';
const port = +process.argv[2], shots = out(port);
const db = (sql, ...a) => {
  const d = new DatabaseSync(new URL(`./.data/${port}/inventory-dev.db`, import.meta.url).pathname, { timeout: 20000 });
  try { return d.prepare(sql).all(...a); } finally { d.close(); }
};
const count = () => db('select count(*) n from Clients')[0].n;
const { browser, page, base } = await open(port, { locale: 'en-US' });
const errs = []; let probing = false;
const watch = p => {
  p.on('pageerror', e => errs.push(e.message));
  p.on('console', m => m.type() === 'error' && !probing && errs.push(`${m.text()} ${m.location().url}`));
};
watch(page);
const row = name => page.locator('tbody tr', { hasText: name });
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
ok(card.includes('555 0199') && card.includes('Main St 1') && await page.locator('#client-history tbody tr').count() === 1, 'the window shows the client and its checkout');
await page.screenshot({ path: shots + 'client-view.png' });
await page.click('#view-edit-btn'); await page.locator('#clientEditModal.show').waitFor();
await page.waitForFunction(() => document.getElementById('edit-firstname').value === 'Nora');
await page.fill('#edit-lastname', 'Changed'); await page.click('#btn-save-client');
ok(await toast('Client saved.'), 'changed'); await row('Nora Changed').waitFor();

// Delete: the question names the client; the checkout stays without its link (#87)
await row('Nora Changed').locator('button').click(); await page.locator('#clientDeleteModal.show').waitFor();
ok((await page.innerText('#delete-client-name')) === 'Nora Changed', 'the question names the client');
await page.locator('#clientDeleteModal .btn-danger').click();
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
await row(markup).locator('button').click(); await page.locator('#clientDeleteModal.show').waitFor();
ok((await page.innerText('#delete-client-name')) === markup, 'the question shows such a name as text');
await page.locator('#clientDeleteModal .btn-danger').click(); await toast('Client deleted.');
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

// A Viewer reads the list and nothing else
const made = await addUsers(page, [['cl-view', 'Viewer'], ['cl-staff', 'Staff']]); ok(made.every(m => m.includes('success=')), 'users made', made);
for (const [name, path] of [['cl-view', '/Clients'], ['cl-staff', '/Terminal']]) {
  const b = await launch(), p = await (await b.newContext({ baseURL: base, locale: 'en-US' })).newPage(); watch(p);
  await p.goto('/Auth/Login'); await p.fill('#username', name); await p.fill('#password', PASS);
  await Promise.all([p.waitForURL(u => !u.pathname.startsWith('/Auth/')), p.click('#login-btn')]);
  await p.goto(path);
  if (name === 'cl-view') {
    ok(await p.locator('tbody tr').count() > 0 && await p.locator('main button', { hasText: /Import|Add Client/ }).count() === 0
      && await p.locator('tbody button').count() === 0, 'a Viewer sees the list without buttons');
    probing = true;
    const status = await p.evaluate(async () => (await apiFetch('/api/clients', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"firstName":"No"}' })).status);
    probing = false; ok(status === 403, 'and adds none', status);
  } else ok(await p.locator('#term-search-input').isVisible() && await p.locator('#term-restock-btn, a[href="/"]').count() === 0, 'staff: no restock, no way to the app');
  await b.close();
}
ok(!errs.length, 'no script or console errors', errs.join(' | '));
await browser.close(); summary();
