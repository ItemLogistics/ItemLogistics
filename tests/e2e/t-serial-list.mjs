// t-serial-list.mjs <port>: pieces with a serial number in "Scan several" (#10): the label of the item and serial numbers in one
// list, out, back, into check and onto a shelf; a box with both labels counts once, out and back; a piece that may have been out before it got
// its number asks where it was; a booking without an answer, reloaded and discarded, still knows its piece; the scan window, and German;
// a number two items share, chosen on the Terminal; and on both pages a camera (its barcode detector is replaced) that reads two boxes.
import { open, launch, ok, summary, until, settled, watchCalls, apiPost, out, holds } from './lib.mjs'; import { openDb } from './db.mjs';
const port = +process.argv[2], shots = out(port);
const db = (sql, ...a) => { const d = openDb(new URL(`./.data/${port}/inventory-dev.db`, import.meta.url).pathname);
  try { return d.prepare(sql).all(...a); } finally { d.close(); } };
const code = id => 'LOC' + String(id).padStart(5, '0');
for (const name of ['Returns', 'Home Shelf', 'Other Shelf']) db('insert into Locations (Name) values (?)', name);
const [returns, other] = ['Returns', 'Other Shelf'].map(name => db('select Id from Locations where Name=?', name)[0].Id);
db('insert into CheckPlaces (LocationId) values (?)', returns);
const add = (name, sku, quantity) => {
  db(`insert into InventoryItems (Name, SKU, ItemType, Quantity, MinimumQuantity, CheckedOutCount, LostCount, OutForMaintenanceCount, Location, LocationRequired, IsPublic, IsMetadataMatched, CreatedByUserId, CreatedAt, UpdatedAt)
    values (?, ?, 1, ?, 0, 0, 0, 0, 'Home Shelf', 0, 0, 0, 1, '2026-01-01 00:00:00', '2026-01-01 00:00:00')`, name, sku, quantity);
  return db('select Id from InventoryItems where SKU=?', sku)[0].Id;
};
const drill = add('Serial Drill', 'SER-1', 5), saw = add('Serial Saw', 'SER-2', 2), lamp = add('Serial Lamp', 'SER-3', 3), box = add('Serial Box', 'SER-4', 3), tray = add('Serial Tray', 'SER-5', 2), radio = add('Serial Radio', 'SER-6', 2);
const { browser, page } = await open(port, { locale: 'en-US', onContext: watchCalls }); await holds(page.context());
const errors = [], watch = p => { p.on('pageerror', e => errors.push(e.message)); return p; }; watch(page);
const number = async (item, serial) => { const r = await apiPost(page, '/api/inventory/units/add', { itemId: item, serialNumber: serial }); ok(r.ok(), `${serial} has a number`, r.ok() ? '' : await r.text()); return (await r.json()).id; };
await page.goto('/Inventory');
const [a, b] = [await number(drill, 'DR-A'), await number(drill, 'DR-B')], x = await number(saw, 'SW-X'); await number(saw, 'SW-Y');
// What is out: "Anna 1 DR-A", in check "@Returns 1 DR-A"; and where the pieces have a shelf of their own
const held = id => db(`select r.CheckedOutBy w, r.Quantity q, u.SerialNumber s, l.Name n from CheckoutRecords r left join ItemUnits u on u.Id=r.UnitId left join CheckRecords m on m.CheckoutRecordId=r.Id
  left join Locations l on l.Id=m.LocationId where r.InventoryItemId=? and r.CheckedInAt is null and r.IsLost=0`, id).map(r => `${r.n ? '@' + r.n : r.w} ${r.q}${r.s ? ' ' + r.s : ''}`).sort().join(', ');
const shelf = unit => db('select l.Name n from ItemUnits u left join Locations l on l.Id=u.LocationId where u.Id=?', unit)[0].n;
const home = id => db('select Location l from InventoryItems where Id=?', id)[0].l;

const tools = (p, root) => { const box = p.locator(root); return {
  box,
  // A barcode scanner, with the cursor nowhere
  scan: async (...codes) => { for (const c of codes) { await p.evaluate(() => document.activeElement?.blur()); await p.keyboard.type(c); await p.keyboard.press('Enter'); await settled(p); } },
  rows: async () => (await box.locator('[data-i]').allInnerTexts()).map(text => text.replace(/\s+/g, ' ').trim()),
  row: text => box.locator('[data-i]', { hasText: text }),
  to: async name => { await box.locator('input[type=text]').first().fill(name); await box.locator('input[type=text]').first().press('Tab'); await settled(p); },
  button: async () => (await box.locator('[data-act=send]').innerText()).trim(),
  send: async () => { await box.locator('[data-act=send]').click(); await settled(p); } }; };
await page.goto('/Terminal'); await page.click('#term-list-btn');
const l = tools(page, '#term-list-box');

// Out: two without a number and two pieces
await l.scan('SER-1', 'DR-A', 'SER-1', 'dr-b', 'DR-A');
ok((await page.innerText('#term-alert')).includes('S/N DR-A is already in the list.'), 'the same number again is named', await page.innerText('#term-alert'));
ok(await l.row('S/N DR-A').count() === 1 && await l.row('S/N DR-A').locator('[data-qty]').count() === 0 && await l.box.locator('[data-qty]').inputValue() === '2', 'a row for each piece without a quantity, one for the label of the item', (await l.rows()).join(' | '));
await l.to('Anna'); ok(await l.button() === 'Check out 4 to Anna', 'the button counts all of them', await l.button());
await page.screenshot({ path: shots + 'out.png' });
await l.send(); ok(await until(() => held(drill) === 'Anna 1 DR-A, Anna 1 DR-B, Anna 2'), 'out: two pieces and two without a number', held(drill));

// Back: one piece and one without a number; then a piece onto a shelf of its own
await l.scan('DR-A', 'SER-1');
ok((await l.row('S/N DR-A').locator('[data-meaning]').innerText()) === 'Return from Anna' && await l.button() === 'Return 2', 'back: whose it is', (await l.rows()).join(' | '));
await l.send(); ok(await until(() => held(drill) === 'Anna 1, Anna 1 DR-B'), 'back: the piece scanned and one without a number', held(drill));
await l.scan('DR-B', code(other)); ok((await l.row('S/N DR-B').locator('[data-meaning]').innerText()) === 'Return from Anna. Usual place becomes Other Shelf', 'onto a shelf');
await l.send(); ok(await until(() => held(drill) === 'Anna 1' && shelf(b) === 'Other Shelf') && home(drill) === 'Home Shelf', 'only the piece moved', shelf(b));

// Into check: a free piece and Anna's without a number, in one list; one place, but two entries afterwards
await l.scan('DR-B', 'SER-1', code(returns));
ok((await l.row('S/N DR-B').locator('[data-meaning]').innerText()) === 'From the shelf into check', 'into check: the piece comes from the shelf', (await l.rows()).join(' | '));
await l.send(); ok(await until(() => held(drill) === '@Returns 1, @Returns 1 DR-B'), 'both are in check', held(drill));
await l.scan('SER-1'); ok(await l.button() === 'Return 1', 'the label of the item means the one without a number', (await l.rows()).join(' | '));
await l.send(); ok(await until(() => held(drill) === '@Returns 1 DR-B'), 'it is released, the piece is still in check', held(drill));

// A box with both labels, "Where to" last: once, as the piece. A second label waits for its number
await l.scan('SER-2', 'SW-X'); await l.to('Ben');
ok(await l.button() === 'Check out 1 to Ben' && (await l.row('Less by 1').innerText()).trim() === 'Serial Saw: Less by 1: in the list by serial number.', 'both labels of one box count once', (await l.rows()).join(' | '));
await l.scan('SER-2'); ok(await l.button() === 'Scan the serial number' && await l.box.locator('[data-act=send]').isDisabled(), 'another label of an item whose pieces all have a number', (await l.rows()).join(' | '));
await page.screenshot({ path: shots + 'serial.png' });
await l.scan('SW-Y'); await l.send(); ok(await until(() => held(saw) === 'Ben 1 SW-X, Ben 1 SW-Y'), 'two boxes, two pieces', held(saw));

// The same box comes back, into stock and into check, whichever label is read first; its item has no piece without a number on the shelf
await number(radio, 'RD-1'); await number(radio, 'RD-2');
for (const codes of [['SER-6', 'RD-1'], ['RD-1', 'SER-6']]) for (const [to, button, after] of [[[], 'Return 1', ''], [[code(returns)], 'Put 1 into check at Returns', '@Returns 1 RD-1']]) {
  await l.scan('RD-1'); await l.to('Ben'); await l.send(); ok(await until(() => held(radio) === 'Ben 1 RD-1'), 'the box is out', held(radio));
  await l.scan(...codes, ...to);
  ok(await l.button() === button && await l.box.locator('[data-act=send]').isEnabled() && await l.row('Less by 1').count() === 1, `${codes.join(', ')}: both labels come back as one`, (await l.rows()).join(' | '));
  await l.send(); ok(await until(() => held(radio) === after), `booked: ${button}`, held(radio));
  if (after) { await l.scan('RD-1'); await l.send(); ok(await until(() => held(radio) === ''), 'released', held(radio)); }
}

// Lent before the numbers: the row asks, and the answer is linked and booked
ok((await apiPost(page, '/api/inventory/checkout', { itemId: lamp, checkedOutBy: 'Cem', clientId: null, quantity: 2, notes: null, jobNumber: null })).ok(), 'lent without a number');
db("update CheckoutRecords set CheckedOutAt='2026-01-02 08:00:00' where InventoryItemId=?", lamp);
await number(lamp, 'LP-1'); await number(lamp, 'LP-2');
await l.scan('LP-1', code(other));
ok((await l.row('LP-1').innerText()).includes('Some pieces of Serial Lamp are out without a serial number. Choose where S/N LP-1 was.') && await l.box.locator('[data-act=send]').isDisabled(), 'the row asks');
ok((await l.box.locator('[data-act=whose]').allInnerTexts()).map(t => t.trim()).join('|').replace(/\d+\/\d+\/\d+/, '').replace(/\s+/g, ' ').includes('This is the one from Cem') && await l.box.locator('[data-act=whose]', { hasText: 'It was on the shelf' }).count() === 1, 'both answers are there', (await l.rows()).join(' | '));
await page.screenshot({ path: shots + 'ask.png' });
await l.box.locator('[data-act=whose]', { hasText: 'It was on the shelf' }).click(); ok(await l.button() === 'Put 1 on Other Shelf' && (await l.row('LP-1').locator('[data-meaning]').innerText()) === 'Moves 1 piece', 'it was on the shelf', (await l.rows()).join(' | '));
await l.box.locator('[data-act=whose]', { hasText: 'This is the one from Cem' }).click(); await l.send();
ok(await until(() => held(lamp) === 'Cem 1'), 'one of the two came back with its number', held(lamp));

// No answer: the page is loaded again, the list still knows the piece; discarded and sent again it has its unitId
const sent = []; page.on('request', r => { if (r.url().endsWith('/api/scan/move') && r.method() === 'POST') sent.push(r.postDataJSON()); });
await page.route('**/api/scan/move', r => r.abort('connectionreset'));
await l.scan('SW-X'); await l.send();
ok(await l.button() === 'Send again', 'locked without an answer', await l.button());
page.on('dialog', d => d.accept()); await page.unroute('**/api/scan/move'); await page.reload(); await l.row('S/N SW-X').waitFor();
ok(await l.button() === 'Send again' && (await l.row('S/N SW-X').locator('[data-meaning]').innerText()) === 'Return from Ben', 'the open booking is there again with its piece', (await l.rows()).join(' | '));
await l.box.locator('[data-act=discard]').click(); await settled(page); await until(async () => await l.button() === 'Return 1');
ok(await l.row('S/N SW-X').count() === 1 && held(saw).includes('SW-X'), 'discarded: nothing was saved, the row is still about the piece', (await l.rows()).join(' | '));
await l.send(); ok(await until(() => held(saw) === 'Ben 1 SW-Y'), 'sent again: this piece came back', held(saw));
ok(sent.length === 2 && sent.every(s => s.rows.length === 1 && s.rows[0].unitId === x) && sent[0].requestId !== sent[1].requestId, 'both requests name the piece', JSON.stringify(sent.map(s => s.rows)));

// The scan window, on a phone and in German
const context = await browser.newContext({ baseURL: `http://localhost:${port}`, locale: 'de-DE', viewport: { width: 390, height: 844 }, storageState: await page.context().storageState() });
await watchCalls(context); const german = watch(await context.newPage());
await german.goto('/Inventory'); await german.evaluate(() => { openScannerModal(); toggleScanList(); }); await german.locator('#scan-list').waitFor();
const g = tools(german, '#scan-list-box');
await g.scan('SER-2', 'SW-X', 'DR-A', 'DR-A');
ok((await german.innerText('#scanner-action-alert')).includes('S/N DR-A steht schon in der Liste.'), 'German: already in the list', await german.innerText('#scanner-action-alert'));
ok((await g.row('Um 1 verringert').innerText()).trim() === 'Serial Saw: Um 1 verringert: mit Seriennummer in der Liste.', 'German: the second label of the box', (await g.rows()).join(' | '));
await g.scan('SER-2'); await g.to('Dana'); ok(await g.button() === 'Seriennummer scannen', 'German: the button', await g.button());
ok(await german.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'nothing is wider than the phone'); await german.screenshot({ path: shots + 'phone-de.png' });
await g.row('Alle verfügbaren Stücke von Serial Saw haben eine Seriennummer.').locator('[data-act=remove]').click(); await g.send();
ok(await until(() => held(saw) === 'Ben 1 SW-Y, Dana 1 SW-X' && held(drill) === '@Returns 1 DR-B, Dana 1 DR-A'), 'both are out', `${held(saw)} | ${held(drill)}`);
ok(db(`select i.Id from InventoryItems i where i.ItemType=1 and i.CheckedOutCount<>(select coalesce(sum(r.Quantity),0) from CheckoutRecords r where r.InventoryItemId=i.Id and r.CheckedInAt is null and r.IsLost=0)`).length === 0 && a > 0, 'the counters are those of the records');

// A number two items share: the one chosen goes into the list as this piece
const twin = await number(tray, 'TWIN'); await number(box, 'TWIN');
await page.goto('/Terminal'); await page.click('#term-list-btn'); await l.scan('TWIN');
await page.locator('#term-picker-list button', { hasText: 'Serial Tray' }).click(); await settled(page); await l.row('S/N TWIN').waitFor();
await l.to('Eva'); await l.send(); ok(await until(() => held(tray) === 'Eva 1 TWIN') && sent.at(-1).rows[0].unitId === twin, 'a number of two items, chosen: this piece is out', held(tray));

// The camera reads a box without a number, then another one, its sticker before its label: two pieces, not one
await number(box, 'BX-1');
const eye = await launch('chromium', { args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });
const seeing = await eye.newContext({ baseURL: `http://localhost:${port}`, locale: 'en-US', viewport: { width: 900, height: 1200 }, storageState: await page.context().storageState() });
await watchCalls(seeing); await seeing.addInitScript(() => { window.__show = () => [];
  window.BarcodeDetector = class { static async getSupportedFormats() { return ['code_128']; } async detect() { return __show().map(rawValue => ({ rawValue, format: 'code_128' })); } }; });
const cam = watch(await seeing.newPage()); cam.on('dialog', d => d.accept());
for (const [name, root, start] of [['Terminal', '#term-list-box', async () => { await cam.goto('/Terminal'); await cam.click('#term-list-btn'); await cam.evaluate(() => termStartScan()); }],
  ['scan window', '#scan-list-box', async () => { await cam.goto('/Inventory'); await cam.evaluate(() => { openScannerModal(); toggleScanList(); }); await cam.click('#scanBtn'); }]]) {
  await start(); const c = tools(cam, root);
  await cam.evaluate(() => { window.__show = () => ['SER-4']; }); await c.row('SER-4').waitFor();
  const label = cam.waitForResponse(r => r.url().includes('code=SER-4'));
  // Nothing for a second: the first box is gone
  await cam.evaluate(() => { const at = performance.now(); let n = 0; window.__show = () => performance.now() - at < 1000 ? [] : n++ < 2 ? ['BX-1'] : ['BX-1', 'SER-4']; });
  await label; await c.row('S/N BX-1').waitFor(); await settled(cam);
  ok(await c.box.locator('[data-i]').count() === 2 && await c.box.locator('[data-qty]').inputValue() === '1', `${name}: the camera read two boxes, one of them with a number`, (await c.rows()).join(' | '));
}
await eye.close();
ok(errors.length === 0, 'no script errors', errors.join(' | ')); summary(); await browser.close();
