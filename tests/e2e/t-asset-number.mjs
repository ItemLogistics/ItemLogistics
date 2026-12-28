// t-asset-number.mjs <port>: the additional number of a piece with a serial number (#457). While its module is off nothing shows or finds
// one; switched on in the settings and given a name; entered, refused, changed and cleared in the edit window; scanned in the scan window,
// at the desk, on the Terminal and in "Scan several", alone and with a code that is also a SKU and a serial number; in the view of the item
// and the filter of the inventory; Staff see it and change nothing; the list of the pieces in the reports with its filter,
// print and file, and what was lost and written off; the module off and on again. Once in German, on a phone.
import { open, ok, summary, until, settled, watchCalls, addUsers, signIn, apiPost, out, holds, dbFile } from './lib.mjs'; import { scanKeys } from './keys.mjs'; import { openDb } from './db.mjs'; import { readFileSync } from 'node:fs';
const port = +process.argv[2], shots = out(port), flat = text => text.replace(/\s+/g, ' ').trim();
const db = (sql, ...a) => { const d = openDb(dbFile(port)); try { return d.prepare(sql).all(...a); } finally { d.close(); } };
const add = (name, sku, quantity) => {
  db(`insert into InventoryItems (Name, SKU, ItemType, Quantity, MinimumQuantity, CheckedOutCount, LostCount, OutForMaintenanceCount, Location, LocationRequired, IsPublic, IsMetadataMatched, CreatedByUserId, CreatedAt, UpdatedAt)
    values (?, ?, 1, ?, 0, 0, 0, 0, 'Asset Shelf', 0, 0, 0, 1, '2026-01-01 00:00:00', '2026-01-01 00:00:00')`, name, sku, quantity);
  return db('select Id from InventoryItems where SKU=?', sku)[0].Id;
};
db("insert into Locations (Name) values ('Asset Shelf')");
const drill = add('Asset Drill', 'AST-1', 3), saw = add('Asset Saw', 'AST-2', 3), dock = add('Asset Dock', 'SAME-1', 2);
const numbers = () => db('select SerialNumber s, AssetNumber a from ItemUnits where AssetNumber is not null order by SerialKey').map(r => `${r.s}=${r.a}`).join(' ');

const { browser, page } = await open(port, { locale: 'en-US', onContext: watchCalls }); await holds(page.context());
const errors = [], sent = [], watch = p => { p.on('pageerror', e => errors.push(e.message)); p.on('dialog', d => d.accept());
  p.on('request', r => { if (r.method() === 'POST' && r.url().includes('/api/')) sent.push([new URL(r.url()).pathname, r.postDataJSON()]); }); return p; }; watch(page);
await addUsers(page, [['assetstaff', 'Staff']]);
const as = async (username, options = {}) => {
  const context = await browser.newContext({ baseURL: `http://localhost:${port}`, locale: 'en-US', ...options }); await watchCalls(context); await holds(context);
  await context.addCookies([{ name: 'inv_session', value: (await signIn(port, false, username)).cookie, url: `http://localhost:${port}` }]);
  return watch(await context.newPage());
};
await page.goto('/Inventory');
for (const [item, serial] of [[drill, 'AD-1'], [drill, 'AD-2'], [saw, 'AW-1'], [saw, 'SAME-1']]) {
  const r = await apiPost(page, '/api/inventory/units/add', { itemId: item, serialNumber: serial }); ok(r.ok(), `${serial} is entered`, r.ok() ? '' : await r.text());
}

const edit = p => ({ row: text => p.locator('#edit-units-block [data-piece]', { hasText: text }), field: p.locator('#edit-serial-rename'),
  open: async id => { await p.goto('/Inventory'); await p.evaluate(id => new Promise(done => { document.getElementById('editItemModal').addEventListener('shown.bs.modal', () => done(), { once: true }); openEditModal(id); }), id); await p.locator('#edit-form').waitFor(); await settled(p); },
  // The button of the number at a piece, then the number and Enter
  give: async function (serial, text) { await this.row(serial).locator('[data-act=asset]').click(); await p.keyboard.press('Delete'); await p.keyboard.type(text); await p.keyboard.press('Enter'); await settled(p); },
  said: async function (serial) { return flat(await this.row(serial).locator('[data-said]').innerText()); } });
// The scan window: a code typed by a scanner, then the card of the piece or what there is to choose from
const windowOf = p => ({ card: p.locator('#reusable-actions [data-unit]'), picks: p.locator('#search-results-list button'), none: p.locator('#not-found'),
  open: async () => { await p.goto('/Inventory'); await p.evaluate(() => new Promise(done => { document.getElementById('scannerModal').addEventListener('shown.bs.modal', () => done(), { once: true }); openScannerModal(); })); await settled(p); },
  scan: async code => { await p.evaluate(() => { document.activeElement?.blur(); return new Promise(next => setTimeout(next, 220)); }); await p.keyboard.type(code); await p.keyboard.press('Enter'); await settled(p); } });
const e = edit(page), w = windowOf(page), row = '.il-mod[data-module="asset-number"]';
const turn = async on => { await page.goto('/Settings?tab=modules'); const box = page.locator(`${row} input[role=switch]`); if (await box.isChecked() !== on) { await Promise.all([page.waitForNavigation(), box.click()]); }
  await until(async () => await page.locator(`${row} input[role=switch]`).isChecked() === on); };

// ── The module is off, as in a new installation ──
await e.open(drill); ok(await page.locator('#edit-units-block [data-piece]').count() === 2 && await page.locator('[data-act=asset]').count() === 0, 'off: the edit window has no button for it');
ok(await page.evaluate(() => window.assetNumberName) === undefined, 'off: the page knows no name of it');
await page.goto('/Settings?tab=modules'); ok(!await page.locator(`${row} input[role=switch]`).isChecked(), 'the module is off at first');
// A Terminal that stays open while an admin switches the module on
const staff = await as('assetstaff'), t = windowOf(staff), card = staff.locator('#term-reusable [data-unit]'), atTerminal = () => until(() => staff.evaluate(() => document.activeElement?.id === 'term-search-input'));
await staff.goto('/Terminal'); await atTerminal();

// ── On, with the name of the app; then entered, refused, changed and cleared ──
await turn(true); await e.open(drill);
const button = e.row('AD-1').locator('[data-act=asset]'); ok(await button.getAttribute('title') === 'Inventory number', 'on: a button at each piece, with the name of the app', await button.getAttribute('title'));
sent.length = 0; await e.give('AD-1', 'INV-0815');
ok(numbers() === 'AD-1=INV-0815' && JSON.stringify(sent) === JSON.stringify([['/api/inventory/units/asset', { id: db("select Id from ItemUnits where SerialNumber='AD-1'")[0].Id, number: 'INV-0815' }]]), 'entered with Enter: one request, and it is stored', `${numbers()} ${JSON.stringify(sent)}`);
ok(flat(await e.row('AD-1').innerText()).startsWith('S/N AD-1 Inventory number: INV-0815 On the shelf'), 'it stands behind the serial number', flat(await e.row('AD-1').innerText())); await page.screenshot({ path: shots + 'edit.png' });
await e.give('AD-2', 'inv-0815'); ok(await e.said('AD-2') === 'INV-0815 is already the number of Asset Drill (S/N AD-1).' && await e.field.inputValue() === 'inv-0815' && numbers() === 'AD-1=INV-0815', 'one that is taken: the row says whose it is, and what was typed stays', await e.said('AD-2'));
await e.field.fill('A;B'); await page.keyboard.press('Enter'); await settled(page); ok(await e.said('AD-2') === 'The number cannot contain a semicolon.', 'a semicolon', await e.said('AD-2'));
await page.keyboard.press('Escape'); ok(await e.field.count() === 0 && await page.locator('#editItemModal').isVisible(), 'Escape closes the field, not the window');
await e.give('AD-1', 'INV-0816'); ok(numbers() === 'AD-1=INV-0816', 'changed', numbers());
await e.give('AD-1', ''); ok(numbers() === '' && !flat(await e.row('AD-1').innerText()).includes('Inventory number'), 'an empty field clears it', `${numbers()} ${flat(await e.row('AD-1').innerText())}`);
// Typed and not confirmed: the window saves it with the item
await e.row('AD-1').locator('[data-act=asset]').click(); await page.keyboard.type('INV-0815'); await page.click('#edit-save-btn'); await page.locator('#editItemModal').waitFor({ state: 'hidden' }); await settled(page);
ok(numbers() === 'AD-1=INV-0815', 'typed only, then Save of the window: it is stored', numbers());
// Its serial number removed and entered again: the piece has its number still, in the row and in the field
await e.open(drill); await e.row('AD-1').locator('[data-act=remove]').click(); await page.click('#edit-serials [data-act=only]'); await settled(page);
ok(await e.row('AD-1').count() === 0 && numbers() === 'AD-1=INV-0815', 'the serial number is removed, the additional one stays with the piece', numbers());
await page.fill('#edit-serial', 'AD-1'); await page.keyboard.press('Enter'); await settled(page); const back = flat(await e.row('AD-1').innerText());
ok(back.startsWith('S/N AD-1 Inventory number: INV-0815') && back.endsWith('S/N AD-1 is back with its history.'), 'entered again: the row has the number at once', back);
await e.row('AD-1').locator('[data-act=asset]').click(); ok(await e.field.inputValue() === 'INV-0815', 'and so has the field to change it', await e.field.inputValue());
await page.keyboard.press('Enter'); await settled(page); ok(numbers() === 'AD-1=INV-0815', 'Enter in it keeps the number', numbers());
await e.open(saw); await e.give('AW-1', 'SAME-1'); ok(numbers() === 'AD-1=INV-0815 AW-1=SAME-1', 'one that is a SKU and a serial number elsewhere may be entered', numbers());

// ── Found by it ──
await w.open(); await w.scan('inv-0815'); ok(flat(await w.card.innerText()).startsWith('S/N AD-1 On the shelf Inventory number: INV-0815 Asset Shelf'), 'scan window: the card of the piece, with both numbers', flat(await w.card.innerText())); await page.screenshot({ path: shots + 'card.png' });
await w.scan('AD-2'); ok(!flat(await w.card.innerText()).includes('Inventory number'), 'scan window: a piece without one says nothing of it', flat(await w.card.innerText()));
await w.scan('SAME-1'); let picks = (await w.picks.allInnerTexts()).map(flat);
ok(picks.length === 3 && picks[0].startsWith('Asset Dock') && picks[1].includes('S/N SAME-1') && picks[2].includes('S/N AW-1 · Inventory number: SAME-1'), 'a code of three: the item, the piece with that serial number and the one with that additional number', picks.join(' | ')); await page.screenshot({ path: shots + 'three.png' });
await w.picks.nth(2).click(); await settled(page); ok(flat(await w.card.innerText()).startsWith('S/N AW-1 On the shelf Inventory number: SAME-1'), 'and the one chosen is this piece', flat(await w.card.innerText()));
await page.goto('/'); await scanKeys(page, 'SAME-1'); await until(async () => await page.locator('#desk-list li').count() === 3); const hits = (await page.locator('#desk-list li').allInnerTexts()).map(flat);
ok(hits.length === 3 && hits[2].includes('AW-1 · SAME-1'), 'the field of the desk: the same three', hits.join(' | '));
await page.goto('/'); await scanKeys(page, 'INV-0815'); ok(await until(async () => (await page.locator('body').innerText()).includes('Inventory number: INV-0815')), 'at the desk its piece is shown at once');
await page.goto('/Inventory'); await page.fill('#desk-q', 'nv-08'); ok(await until(async () => await page.locator('#inv-tbody tr:visible').count() === 1) && (await page.locator('#inv-tbody tr:visible').innerText()).includes('Asset Drill'), 'the filter of the inventory finds the item by a part of it');

// ── On the Terminal, as Staff: seen and scanned, not changed ──
await t.scan('INV-0815'); ok(await staff.evaluate(() => window.assetNumberName) === undefined && flat(await card.innerText()).startsWith('S/N AD-1 On the shelf Inventory number: INV-0815'), 'a Terminal open since before the module was on: the name of the app', flat(await card.innerText()));
await staff.goto('/Terminal'); await atTerminal();
await t.scan('INV-0815'); ok(flat(await card.innerText()).startsWith('S/N AD-1 On the shelf Inventory number: INV-0815'), 'Terminal: the card of the piece', flat(await card.innerText()));
await t.scan('SAME-1'); picks = (await staff.locator('#term-picker-list button').allInnerTexts()).map(flat); ok(picks.length === 3 && picks[2].includes('S/N AW-1 · Inventory number: SAME-1'), 'Terminal: the same three to choose from', picks.join(' | '));
await staff.locator('#term-picker-list button').nth(2).click(); await settled(staff); ok(flat(await card.innerText()).startsWith('S/N AW-1'), 'Terminal: the one chosen', flat(await card.innerText()));
await staff.goto('/Terminal'); await staff.click('#term-list-btn'); await t.scan('INV-0815'); const listed = staff.locator('#term-list-box [data-i]');
ok(await listed.count() === 1 && flat(await listed.innerText()).includes('S/N AD-1'), '"Scan several": a row for the piece', flat((await listed.allInnerTexts()).join(' | ')));
await t.scan('AD-1'); ok(await listed.count() === 1 && (await staff.innerText('#term-alert')).includes('S/N AD-1 is already in the list.'), 'and its serial number is the same piece', await staff.innerText('#term-alert'));
await staff.locator('#term-list-box input[type=text]').first().fill('Anna'); await staff.keyboard.press('Tab'); await settled(staff); await staff.locator('#term-list-box [data-act=send]').click(); await settled(staff);
ok(await until(() => db('select u.SerialNumber s from CheckoutRecords r join ItemUnits u on u.Id=r.UnitId where r.CheckedOutBy=?', 'Anna').map(r => r.s).join() === 'AD-1'), 'and is lent as this piece');
await staff.goto('/Inventory'); await staff.evaluate(id => openItemModal(id), drill); await settled(staff); const seen = staff.locator('#serials-section [data-piece]', { hasText: 'AD-1' });
ok(flat(await seen.innerText()).startsWith('S/N AD-1 Inventory number: INV-0815'), 'the view of the item: Staff see it in the list of the pieces', flat(await seen.innerText()));
ok(await staff.locator('[data-act=asset]').count() === 0, 'and have no button to change it');

// ── A name of its own, the longest there can be, in German on a phone ──
const NAME = 'Buchhaltung <b> Inventarverzeichnis 2026'; ok(NAME.length === 40, 'a name of 40 characters');
// The window is as wide as the phone and scrolls by itself, so the document says nothing: each row and what can be pressed in it
const wide = p => p.evaluate(() => [...document.querySelectorAll('#editItemModal .modal-body, #edit-units-block, #edit-serials, #edit-serials [data-piece], #edit-serials [data-piece] *')].filter(el => {
  const r = el.getBoundingClientRect(); return r.width > 0 && (r.left < 0 || r.right > innerWidth + 0.5 || !el.matches('input') && getComputedStyle(el).display !== 'inline' && el.scrollWidth > el.clientWidth + 1); }).map(el => `${el.tagName} ${el.className} ${el.scrollWidth}>${el.clientWidth}`));
await page.goto('/Settings?tab=modules&section=asset-number'); await page.fill('form[action*=SaveModule] input[type=text]', NAME); await Promise.all([page.waitForNavigation(), page.click('form[action*=SaveModule] button[type=submit]')]);
await page.goto('/Settings?tab=modules&section=asset-number'); ok(await page.inputValue('form[action*=SaveModule] input[type=text]') === NAME, 'the name is saved'); await page.screenshot({ path: shots + 'settings.png' });
const german = await browser.newContext({ baseURL: `http://localhost:${port}`, locale: 'de-DE', viewport: { width: 390, height: 844 }, storageState: await page.context().storageState() }); await watchCalls(german); await holds(german);
const p = watch(await german.newPage()), d = edit(p), g = windowOf(p);
await d.open(drill); ok(await d.row('AD-2').locator('[data-act=asset]').getAttribute('title') === NAME && await d.row('AD-1').locator('[data-asset]').innerText() === `${NAME}: INV-0815` && await p.locator('#edit-units-block [data-asset] b').count() === 0, 'German: the chosen name as it is, and no markup', await d.row('AD-1').innerText());
await d.give('AD-2', 'inv-0815'); ok(await d.said('AD-2') === 'INV-0815 ist schon die Nummer von Asset Drill (S/N AD-1).', 'German: one that is taken', await d.said('AD-2'));
await d.field.fill('INV-9'); await p.keyboard.press('Enter'); await settled(p); ok(numbers().includes('AD-2=INV-9'), 'German: entered', numbers()); let over = await wide(p); ok(over.length === 0, 'nothing in the rows is wider than the phone', over.join(' | ')); await p.screenshot({ path: shots + 'phone-de.png' });
await d.row('AD-2').locator('[data-act=asset]').click(); over = await wide(p); ok(await p.locator('#edit-serials [data-act=cancel]').isVisible() && over.length === 0, 'nor is the field with its buttons', over.join(' | ')); await d.row('AD-2').scrollIntoViewIfNeeded(); await p.screenshot({ path: shots + 'phone-field-de.png' });
await g.open(); await g.scan('INV-9'); ok(flat(await g.card.innerText()).startsWith(`S/N AD-2 Auf Lager ${NAME}: INV-9`), 'German: scanned', flat(await g.card.innerText()));
await page.goto('/Settings?tab=modules&section=asset-number'); await page.fill('form[action*=SaveModule] input[type=text]', ''); await Promise.all([page.waitForNavigation(), page.click('form[action*=SaveModule] button[type=submit]')]);
await d.open(drill); ok(await d.row('AD-2').locator('[data-asset]').innerText() === 'Inventarnummer: INV-9', 'German: without a name of its own it has the one of the app', await d.row('AD-2').innerText());

// ── In the reports: the list of the pieces with its filter, print and file; the number of what was written off ──
const list = q => ({ rows: async () => (await q.locator('#rpc-tbody tr:visible').allInnerTexts()).map(flat), all: () => q.locator('#rpc-tbody tr').count(),
  file: async () => { const [got] = await Promise.all([q.waitForEvent('download'), q.click('a[href*="handler=Export"]')]); return [got.suggestedFilename(), readFileSync(await got.path(), 'utf8').replace(/^\ufeff/, '').trimEnd().split('\n')]; },
  filter: async (text, only) => { await q.fill('#pc-text', text); await q.locator('#pc-numbered').setChecked(only); await Promise.all([q.waitForNavigation(), q.click('.il-rep-form button[type=submit]')]); await settled(q); } });
const pieces = list(page), many = add('Asset Many', 'AST-9', 60); for (let i = 1; i <= 60; i++) db("insert into ItemUnits (InventoryItemId, SerialNumber, SerialKey, CreatedAt, LeftStock) values (?, ?, ?, '2026-01-01 00:00:00', 0)", many, `M-${i}`, `M-${i}`);
await page.goto('/Reports'); await Promise.all([page.waitForNavigation(), page.click('.page-sidenav a[href="/Reports?tab=pieces"]')]); await settled(page);
ok(await page.locator('#pieces-table thead').innerText().then(flat) === 'Item SKU Serial number Inventory number Location Status With' && await pieces.all() === 64, 'Reports, Serial numbers: a row for each piece, under the name of the number', `${await pieces.all()} ${flat(await page.locator('#pieces-table thead').innerText())}`);
ok((await pieces.rows()).length === 50 && (await pieces.rows())[0].includes('AD-1 INV-0815 Asset Shelf Checked out Anna'), 'the first 50 of them, with who has a piece', (await pieces.rows())[0]);
await page.click('#rpc-pg-next'); ok((await pieces.rows()).length === 14, 'and the other 14 on the next page', String((await pieces.rows()).length)); await page.screenshot({ path: shots + 'pieces.png' });
await page.emulateMedia({ media: 'print' }); await page.evaluate(() => window.dispatchEvent(new Event('beforeprint'))); ok((await pieces.rows()).length === 64 && !await page.locator('.il-rep-form').isVisible(), 'printed are all of them, without the form', String((await pieces.rows()).length));
await page.evaluate(() => window.dispatchEvent(new Event('afterprint'))); await page.emulateMedia({ media: null });
await pieces.filter('', true); ok((await pieces.rows()).length === 3 && new URL(page.url()).searchParams.get('numbered') === 'true' && flat(await page.innerText('.page-content')).includes('3 pieces'), 'only those with the number', (await pieces.rows()).join(' | ')); await page.screenshot({ path: shots + 'pieces-numbered.png' });
let [name, lines] = await pieces.file(); ok(/^serial-numbers-\d{4}-\d\d-\d\d\.csv$/.test(name) && lines[0] === 'Item,SKU,SerialNumber,InventoryNumber,Location,Status,Person,Client,Machine,CheckPlace' && lines.length === 4 && lines[1] === 'Asset Drill,AST-1,AD-1,INV-0815,Asset Shelf,Checked out,Anna,,,', 'Export CSV: the same three', `${name} ${lines.join(' | ')}`);
await pieces.filter('m-6', false); ok((await pieces.rows()).length === 2, 'a text finds a serial number by a part of it', (await pieces.rows()).join(' | ')); [name, lines] = await pieces.file(); ok(lines.length === 3 && lines[1].startsWith('Asset Many,AST-9,M-6,'), 'and the file has these', lines.join(' | '));
// A piece that was lost and written off, in German on the phone, under a name that is a formula
const post = async (path, body) => { const r = await apiPost(page, path, body); ok(r.ok(), path, r.ok() ? '' : await r.text()); }, unitOf = serial => db('select Id from ItemUnits where SerialNumber=?', serial)[0].Id;
await post('/api/inventory/checkout', { itemId: drill, unitId: unitOf('AD-2'), checkedOutBy: 'Kim', quantity: 1 }); const gone = db('select Id from CheckoutRecords where UnitId=?', unitOf('AD-2'))[0].Id; await post('/api/inventory/lost', { recordId: gone });
await page.goto('/Settings?tab=modules&section=asset-number'); await page.fill('form[action*=SaveModule] input[type=text]', '=Büro; 1'); await Promise.all([page.waitForNavigation(), page.click('form[action*=SaveModule] button[type=submit]')]);
await p.goto('/Reports?tab=lost'); await settled(p); ok(flat(await p.locator('#rlost-tbody tr', { hasText: 'AD-2' }).innerText()).includes('S/N AD-2 =Büro; 1: INV-9'), 'German: what is lost has the number below its serial number', flat(await p.innerText('#rlost-tbody')));
await p.fill('#f-lost-q', 'inv-9'); ok(await until(async () => await p.locator('#rlost-tbody tr:visible').count() === 1), 'and is found by it'); await post('/api/inventory/writeoff', { recordId: gone });
await p.goto('/Reports?tab=lost&show=writtenoff'); await settled(p); const phone = list(p); [name, lines] = await phone.file();
ok(name.startsWith('written-off-') && lines.length === 2 && lines[0].endsWith(`;SerialNumber;Machine;"'=Büro; 1"`) && lines[1].endsWith(';AD-2;;INV-9'), 'German: the file of what was written off has it last, under the chosen name, guarded', lines.join(' | '));
await p.goto('/Reports?tab=pieces&numbered=true'); await settled(p); ok((await phone.rows()).length === 2 && (await phone.rows())[0].includes('AD-1 INV-0815') && (await phone.rows())[0].includes('Ausgeliehen Anna') && await p.locator('label[for=pc-numbered]').innerText() === 'Nur mit =Büro; 1', 'German: the list, without the piece that is gone', (await phone.rows()).join(' | '));
ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'the page is not wider than the phone'); await p.screenshot({ path: shots + 'pieces-phone-de.png', fullPage: true });
[name, lines] = await phone.file(); ok(lines[0] === `Item;SKU;SerialNumber;"'=Büro; 1";Location;Status;Person;Client;Machine;CheckPlace` && lines.length === 3, 'German: its file', lines.join(' | '));
await page.goto('/Settings?tab=modules&section=asset-number'); await page.fill('form[action*=SaveModule] input[type=text]', ''); await Promise.all([page.waitForNavigation(), page.click('form[action*=SaveModule] button[type=submit]')]);

// ── Off again: gone everywhere and kept; on again: there ──
const kept = numbers(); await turn(false);
await page.goto('/Reports?tab=pieces'); ok(await page.locator('#stock-tbody').count() === 1 && await page.locator('a[href*="tab=pieces"]').count() === 0, 'off: no such report');
await w.open(); await w.scan('INV-0815'); ok(await until(() => w.none.isVisible()) && await w.card.count() === 0, 'off: a scan finds nothing');
await w.scan('AD-1'); ok(await w.card.locator('[data-asset]').count() === 0 && !flat(await w.card.innerText()).includes('INV-0815'), 'off: the card of the piece is as before', flat(await w.card.innerText()));
await e.open(drill); ok(await page.locator('[data-act=asset], [data-asset]').count() === 0 && numbers() === kept, 'off: nothing in the edit window, and the numbers are kept', numbers());
await turn(true); await w.open(); await w.scan('INV-0815'); ok(flat(await w.card.innerText()).startsWith('S/N AD-1 Checked Out Inventory number: INV-0815'), 'on again: found as before', flat(await w.card.innerText()));
ok(errors.length === 0, 'no script errors', errors.join(' | ')); summary(); await browser.close();
