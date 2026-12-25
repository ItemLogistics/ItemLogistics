// t-serial.mjs <port>: serial numbers entered in the edit window of an item (#10), and what follows from it. Ten numbers with Enter only:
// without a question while there are enough pieces, with one question for all of them, with none while a higher quantity is typed; a
// question is answered by no scan, holds what comes after it and keeps the window open; a refused number stays named; changed and removed
// in both ways; back with its history; which of them somebody has; saving over a number not entered yet and over a quantity somebody
// else changed; closing over a number on its way; answers that come late. Then the whole way of numbers entered here: lent, returned, moved, checked, lost and found, at the desk, on the
// Terminal and on a phone in German, as Staff and as a Viewer. Last a shelf with single pieces only is deleted in the settings.
import { open, ok, summary, until, settled, watchCalls, addUsers, signIn, apiPost, out, holds } from './lib.mjs'; import { scanKeys } from './keys.mjs'; import { DatabaseSync } from 'node:sqlite';
const port = +process.argv[2], shots = out(port);
const db = (sql, ...a) => { const d = new DatabaseSync(new URL(`./.data/${port}/inventory-dev.db`, import.meta.url).pathname, { timeout: 20000 });
  try { return d.prepare(sql).all(...a); } finally { d.close(); } };
const code = id => 'LOC' + String(id).padStart(5, '0'), flat = text => text.replace(/\s+/g, ' ').trim();
for (const name of ['Returns', 'Home Shelf', 'Own Shelf']) db('insert into Locations (Name) values (?)', name);
const [returns, own] = ['Returns', 'Own Shelf'].map(name => db('select Id from Locations where Name=?', name)[0].Id);
db('insert into CheckPlaces (LocationId) values (?)', returns);
const add = (name, sku, quantity) => {
  db(`insert into InventoryItems (Name, SKU, ItemType, Quantity, MinimumQuantity, CheckedOutCount, LostCount, OutForMaintenanceCount, Location, LocationRequired, IsPublic, IsMetadataMatched, CreatedByUserId, CreatedAt, UpdatedAt)
    values (?, ?, 1, ?, 0, 0, 0, 0, 'Home Shelf', 0, 0, 0, 1, '2026-01-01 00:00:00', '2026-01-01 00:00:00')`, name, sku, quantity);
  return db('select Id from InventoryItems where SKU=?', sku)[0].Id;
};
const ten = add('Enter Ten', 'ENT-10', 10), one = add('Enter One', 'ENT-1', 1), typed = add('Enter Typed', 'ENT-2', 1), ean = add('Enter Ean', 'ENT-3', 5), way = add('Enter Way', 'ENT-4', 3);
const quantity = id => db('select Quantity q from InventoryItems where Id=?', id)[0].q;
const numbers = id => db('select SerialNumber s from ItemUnits where InventoryItemId=? and RetiredAt is null order by SerialKey', id).map(r => r.s).join(' ');
// What is not back: "Anna 1", "lost Ben 1 SW-X", in check "@Returns 1 DR-A"
const held = id => db(`select r.CheckedOutBy w, r.Quantity q, r.IsLost l, u.SerialNumber s, p.Name n from CheckoutRecords r left join ItemUnits u on u.Id=r.UnitId left join CheckRecords m on m.CheckoutRecordId=r.Id
  left join Locations p on p.Id=m.LocationId where r.InventoryItemId=? and (r.CheckedInAt is null or r.IsLost=1)`, id).map(r => `${r.l ? 'lost ' : ''}${r.n ? '@' + r.n : r.w} ${r.q}${r.s ? ' ' + r.s : ''}`).sort().join(', ');

const { browser, page } = await open(port, { locale: 'en-US', onContext: watchCalls }); await holds(page.context());
const errors = [], sent = [], watch = p => { p.on('pageerror', e => errors.push(e.message)); p.on('dialog', d => d.accept());
  p.on('request', r => { if (r.method() === 'POST' && r.url().includes('/api/inventory/')) sent.push([r.url().split('/api/inventory/')[1], r.postDataJSON()]); }); return p; }; watch(page);
await addUsers(page, [['serstaff', 'Staff'], ['serviewer', 'Viewer'], ['sermanager', 'Manager']]);
const as = async (username, options = {}) => {
  const context = await browser.newContext({ baseURL: `http://localhost:${port}`, locale: 'en-US', ...options }); await watchCalls(context); await holds(context);
  await context.addCookies([{ name: 'inv_session', value: (await signIn(port, false, username)).cookie, url: `http://localhost:${port}` }]);
  return watch(await context.newPage());
};
const post = async (action, body) => { const r = await apiPost(page, '/api/inventory/' + action, body); if (!r.ok()) ok(false, action, await r.text()); return r.json().catch(() => null); };
const lend = (itemId, checkedOutBy, more = {}) => post('checkout', { itemId, checkedOutBy, clientId: null, quantity: 1, notes: null, jobNumber: null, ...more });

// The edit window. at: the page it is opened on. A scanner types a code and Enter, one code right after the other
const editor = p => { const win = p.locator('#editItemModal'), block = p.locator('#edit-units-block'), field = p.locator('#edit-serial'); return {
  win, block, field, ask: p.locator('#edit-serial-ask .il-note'), row: text => block.locator('[data-piece]', { hasText: text }), alert: p.locator('#edit-alert'), save: p.locator('#edit-save-btn'),
  open: async (id, at = '/Inventory') => { await p.goto(at); await p.evaluate(id => new Promise(done => { document.getElementById('editItemModal').addEventListener('shown.bs.modal', () => done(), { once: true }); openEditModal(id); }), id);
    await p.locator('#edit-form').waitFor(); await settled(p); await p.evaluate(() => { window.__sounds = []; if (window.scanFeedback) scanFeedback.play = kind => __sounds.push(kind); }); sent.length = 0; },
  scan: async (...codes) => { for (const c of codes) { await p.keyboard.type(c); await p.keyboard.press('Enter'); } await settled(p); },
  type: async text => { await p.keyboard.type(text); await p.keyboard.press('Enter'); },
  refused: async () => (await p.locator('#edit-serial-refused [data-refused]').allInnerTexts()).map(flat),
  saved: async () => { await p.click('#edit-save-btn'); await win.waitFor({ state: 'hidden' }); await settled(p); },
  sounds: () => p.evaluate(() => window.__sounds.splice(0).join(' ')) }; };
// The next request of this kind waits until the returned function is called
const holdNext = async path => { let go; const released = new Promise(done => { go = done; }); await page.route('**/api/inventory/units/' + path, async r => { await released; await r.continue(); }, { times: 1 }); return go; };
const e = editor(page), hasCursor = () => page.evaluate(() => document.activeElement.id === 'edit-serial');
const codes = (prefix, from = 1, to = 10) => Array.from({ length: to - from + 1 }, (_, i) => `${prefix}-${String(from + i).padStart(2, '0')}`), asks = () => sent.filter(([path]) => path === 'units/add').length;

// ── Ten numbers with Enter only ──
await e.open(ten); ok(await e.block.isVisible() && await e.row('').count() === 0 && await page.locator('#convert-type-btn').count() === 1, 'a reusable item without numbers: the field is there, and it can be converted');
await e.field.click(); await e.scan(...codes('TEN'));
ok(numbers(ten) === codes('TEN').join(' ') && quantity(ten) === 10 && asks() === 10 && await e.ask.count() === 0, 'ten into a quantity of 10: no question', numbers(ten));
ok(await hasCursor() && await page.inputValue('#edit-serial') === '' && await e.sounds() === Array(10).fill('ok').join(' '), 'the cursor stays, each scan sounds');
ok(await e.block.locator('[data-piece]').count() === 10 && flat(await e.block.locator('[data-count]').innerText()) === 'With a serial number: 10 of 10' && flat(await e.row('').first().innerText()).startsWith('S/N TEN-10 On the shelf'), 'the list has them, the last one first', flat(await e.row('').first().innerText()));
ok(await page.locator('#convert-type-btn').count() === 0 && (await page.innerText('#edit-type-display')).includes('Cannot convert: 10 pieces have a serial number.'), 'and the window says why it cannot be converted any more', flat(await page.innerText('#edit-type-display')));
// A box on a rack (#23): both are named, on the number just entered and when the window is opened again
db("insert into Locations (Name) values ('Nest Rack')"); db("insert into Locations (Name, ParentId) select 'Nest Box', Id from Locations where Name='Nest Rack'");
const nest = add('Enter Nest', 'ENT-9', 2), where = 'S/N NST-1 On the shelf Nest Box, on Nest Rack'; db("update InventoryItems set Location='Nest Box' where Id=?", nest);
await e.open(nest); await e.field.click(); await e.scan('NST-1'); ok(flat(await e.row('NST-1').innerText()).startsWith(where), 'a box on a rack: both are named beside the new number', flat(await e.row('NST-1').innerText()));
await e.open(nest); ok(flat(await e.row('NST-1').innerText()).startsWith(where), 'and when the window is opened again', flat(await e.row('NST-1').innerText()));
await e.open(ten);
await page.screenshot({ path: shots + 'ten.png' });
await page.fill('#edit-min-quantity', '2'); await e.saved(); ok(db('select MinimumQuantity m from InventoryItems where Id=?', ten)[0].m === 2 && quantity(ten) === 10, 'then Save, without "changed in the meantime"');

await e.open(ten); ok(await e.row('').count() === 10 && flat(await e.row('').first().innerText()).startsWith('S/N TEN-01') && await page.locator('#convert-type-btn').count() === 0, 'opened again: they are listed by number, and it cannot be converted', flat(await e.block.innerText()));
for (let i = 1; i <= 50; i++) db("insert into ItemUnits (InventoryItemId, SerialNumber, SerialKey, CreatedAt) values (?, ?, ?, '2026-01-01 00:00:00')", ten, `T-${100 + i}`, `T-${100 + i}`);
db('update InventoryItems set Quantity=60 where Id=?', ten); await e.open(ten); ok(await e.row('').count() === 50, 'fifty of many'); await e.block.locator('[data-act=all]').click(); ok(await e.row('').count() === 60, 'then all of them');

await e.open(one); await e.field.click(); await e.scan(...codes('ONE'));
ok(numbers(one) === 'ONE-01' && flat(await e.ask.innerText()).startsWith('S/N ONE-02 There are more serial numbers than pieces. Raise the quantity from 1 to 2?') && await hasCursor(), 'ten into a quantity of 1: the second one asks, the others wait and answer nothing', flat(await e.ask.innerText()));
ok(/^ok( bad)+$/.test(await e.sounds()), 'a question sounds like a refusal'); await page.screenshot({ path: shots + 'question.png' });
await e.save.click(); await e.alert.filter({ hasText: 'Answer the question about S/N ONE-02 first.' }).waitFor(); ok(await e.win.isVisible() && !sent.some(([path]) => path === 'edit'), 'Save waits for the answer');
await e.win.locator('.modal-footer [data-bs-dismiss]').click(); ok(await e.win.isVisible() && await e.ask.count() === 1, 'and the window does not close over it');
await e.ask.locator('[data-yes]').click(); await settled(page);
ok(numbers(one) === codes('ONE').join(' ') && quantity(one) === 10 && asks() === 11 && await e.ask.count() === 0 && !await e.alert.isVisible(), 'one Yes is for all of them', `${numbers(one)}, ${quantity(one)}, ${asks()}`);
ok(await page.inputValue('#edit-quantity') === '10' && (await page.innerText('#edit-quantity-help')).includes('10 available') && await hasCursor(), 'the new quantity is in its field', await page.innerText('#edit-quantity-help'));
await e.saved(); ok(quantity(one) === 10, 'then Save, without "changed in the meantime"');

await e.open(typed); await page.fill('#edit-quantity', '10'); await e.field.click(); await e.scan(...codes('TYP'));
ok(numbers(typed) === codes('TYP').join(' ') && asks() === 10 && await e.ask.count() === 0 && await page.inputValue('#edit-quantity') === '10', 'with 10 typed and not saved yet: no question', `${numbers(typed)}, ${asks()}`);
await e.scan('TYP-11'); ok(await e.ask.count() === 1, 'one more than that asks'); await e.ask.locator('[data-no]').click(); await settled(page);
await e.saved(); ok(quantity(typed) === 10 && numbers(typed) === codes('TYP').join(' '), 'No leaves it out, then Save, without "changed in the meantime"', numbers(typed));

// ── The number of a product, refusals, what is typed and not entered ──
await e.open(ean); await e.field.click(); await e.scan('4042448563446', 'E-1', 'E-2');
ok(numbers(ean) === '' && flat(await e.ask.innerText()).startsWith('S/N 4042448563446 This number is probably the same on every piece. Add it anyway?'), 'a product number and at once two scans: they confirm nothing', flat(await e.ask.innerText()));
// Somebody went to the button with the keyboard: the next scan still does not press it
await e.ask.locator('[data-yes]').focus(); await e.scan('E-3'); ok(numbers(ean) === '' && await hasCursor(), 'nor does one with the cursor on the button');
await e.ask.locator('[data-no]').click(); await settled(page); ok(numbers(ean) === 'E-1 E-2 E-3', 'after No the others are saved', numbers(ean));
await e.sounds(); await e.scan('e-1', 'ENT-3', 'E;4');
ok((await e.refused()).join(' | ') === 'S/N e-1 S/N E-1 is already there. | S/N ENT-3 This is the SKU of the item, not a serial number. | S/N E;4 A serial number cannot contain a semicolon.' && await e.sounds() === 'bad bad bad', 'refused numbers stay named', (await e.refused()).join(' | '));
await e.scan('E-4'); ok(numbers(ean) === 'E-1 E-2 E-3 E-4' && (await e.refused()).length === 3 && await hasCursor(), 'and the next one is taken'); await page.screenshot({ path: shots + 'refused.png' });
// A scan with the cursor in the quantity or nowhere is a number too
await page.click('#edit-quantity'); await scanKeys(page, '77005'); await settled(page); ok(await page.inputValue('#edit-quantity') === '5' && numbers(ean).startsWith('77005 '), 'scanned while the cursor is in the quantity: that stays', `${await page.inputValue('#edit-quantity')}, ${numbers(ean)}`);
await page.evaluate(() => document.activeElement.blur());
// Typo, removed in both ways
await e.row('E-4').locator('[data-act=rename]').click(); await page.keyboard.type('E-1'); await page.keyboard.press('Enter'); await settled(page);
ok(flat(await e.row('E-4').locator('[data-said]').innerText()) === 'S/N E-1 is already there.' && await page.inputValue('#edit-serial-rename') === 'E-1', 'changed to one that is there: the row says why', flat(await e.row('E-4').innerText()));
await page.fill('#edit-serial-rename', 'E-44'); await page.keyboard.press('Enter'); await settled(page); ok(numbers(ean) === '77005 E-1 E-2 E-3 E-44' && await e.row('E-44').count() === 1, 'a typing error is put right', numbers(ean));
// A product number scanned into it: the question names the new number, and typing another one takes it back
await e.row('E-44').locator('[data-act=rename]').click(); await page.keyboard.type('4042448563446'); await page.keyboard.press('Enter'); await settled(page);
ok(flat(await e.ask.innerText()).startsWith('S/N E-44 → 4042448563446 This number is probably the same on every piece.'), 'changed to a product number: the question names it', flat(await e.ask.innerText()));
await page.keyboard.type('E-45'); ok(await e.ask.count() === 0 && await page.inputValue('#edit-serial-rename') === 'E-45', 'typed over: the question is gone'); await page.keyboard.press('Enter'); await settled(page);
ok(numbers(ean) === '77005 E-1 E-2 E-3 E-45' && await e.ask.count() === 0, 'and the other number is saved', numbers(ean));
await e.row('E-45').locator('[data-act=rename]').click(); await page.keyboard.type('4042448563446'); await page.keyboard.press('Enter'); await settled(page); await page.keyboard.press('Escape');
ok(await e.ask.count() === 0 && await page.locator('#edit-serial-rename').count() === 0 && numbers(ean).endsWith('E-45'), 'Escape takes the question back too', numbers(ean));
// An answer comes while a number is typed in its row: the cursor and what is selected stay
{ const go = await holdNext('add'); await e.field.click(); await e.type('e-1'); await e.row('E-45').locator('[data-act=rename]').click(); await page.keyboard.type('E-');
  go(); await settled(page); await page.keyboard.type('44'); await page.keyboard.press('Enter'); await settled(page);
  ok(numbers(ean) === '77005 E-1 E-2 E-3 E-44', 'an answer in the middle of typing: the text stays in its order', numbers(ean)); }
await e.row('E-44').locator('[data-act=rename]').click(); await page.keyboard.press('Escape'); ok(await e.win.isVisible() && await page.locator('#edit-serial-rename').count() === 0, 'Escape leaves the number as it is, not the window');
await e.row('E-44').locator('[data-act=remove]').click(); await page.screenshot({ path: shots + 'remove.png' });
ok((await e.row('E-44').locator('button').allInnerTexts()).map(flat).join('|') === 'Piece is gone (quantity -1)|Only remove the number|Cancel', 'removing asks what became of the piece');
await e.row('E-44').locator('[data-act=only]').click(); await settled(page); ok(numbers(ean) === '77005 E-1 E-2 E-3' && quantity(ean) === 5, 'only the number: the quantity stays', numbers(ean));
await e.row('77005').locator('[data-act=remove]').click(); await e.row('77005').locator('[data-act=gone]').click(); await settled(page);
ok(numbers(ean) === 'E-1 E-2 E-3' && quantity(ean) === 4 && await page.inputValue('#edit-quantity') === '4', 'the piece is gone: one less', `${numbers(ean)}, ${quantity(ean)}`);
await e.field.click(); await e.scan('77005'); ok(flat(await e.ask.innerText()).startsWith('S/N 77005 This piece was taken out of the quantity. Raise the quantity to 5 again?') && flat(await e.ask.locator('[data-no]').innerText()) === 'Do not raise', 'entered again: it asks about the quantity', flat(await e.ask.innerText()));
await e.ask.locator('[data-no]').click(); await settled(page); ok(quantity(ean) === 4 && flat(await e.row('77005').innerText()).includes('S/N 77005 is back with its history.'), 'No: it is back, the quantity stays', flat(await e.row('77005').innerText()));
await page.fill('#edit-serial', 'E;5'); await e.save.click(); await e.alert.filter({ hasText: 'S/N E;5: A serial number cannot contain a semicolon.' }).waitFor(); ok(await e.win.isVisible(), 'Save with a number that is typed and refused: the window stays and says so');
await e.row('E-3').locator('[data-act=remove]').click(); await e.row('E-3').locator('[data-act=only]').click(); await settled(page);
await page.fill('#edit-serial', 'E-5'); await e.saved(); ok(numbers(ean) === '77005 E-1 E-2 E-5' && quantity(ean) === 4, 'Save with a number that is typed and not entered: it is added first', numbers(ean));
// Somebody else changed the quantity while another one is typed here: a number added meanwhile does not hide it
await e.open(ean); await page.fill('#edit-quantity', '20'); db('update InventoryItems set Quantity=9 where Id=?', ean); await e.field.click(); await e.scan('E-6'); await e.save.click();
await e.alert.filter({ hasText: 'changed to 9' }).waitFor(); ok(quantity(ean) === 9 && numbers(ean).includes('E-6'), 'the quantity that somebody else changed meanwhile is still told before it is saved over', await e.alert.innerText());
// The same with a change by one, which a number could have made too, but did not: there are pieces enough
await e.open(ean); await page.fill('#edit-quantity', '20'); db('update InventoryItems set Quantity=10 where Id=?', ean); await e.field.click(); await e.scan('E-9'); await e.save.click();
await e.alert.filter({ hasText: 'changed to 10' }).waitFor(); ok(quantity(ean) === 10 && numbers(ean).endsWith('E-9'), 'also when it is one more', await e.alert.innerText());
// Somebody else adds one, and here one is gone: the quantity is that of before again, which hides nothing
await e.open(ean); await page.fill('#edit-quantity', '20'); db('update InventoryItems set Quantity=11 where Id=?', ean); await e.row('E-9').locator('[data-act=remove]').click(); await e.row('E-9').locator('[data-act=gone]').click(); await settled(page);
ok(quantity(ean) === 10 && await page.inputValue('#edit-quantity') === '20', 'one more by somebody else and one less here: as before, and what is typed stays', quantity(ean)); await e.save.click();
await e.alert.filter({ hasText: 'changed to 10' }).waitFor(); ok(quantity(ean) === 10, 'and Save tells it', await e.alert.innerText()); await e.saved(); ok(quantity(ean) === 20, 'saved again, it is taken', quantity(ean));
// One taken away here with nobody else at it, and a number added that needs no raise: nothing to tell
await e.open(ean); await page.fill('#edit-quantity', '30'); await e.row('E-6').locator('[data-act=remove]').click(); await e.row('E-6').locator('[data-act=gone]').click(); await settled(page); await e.field.click(); await e.scan('E-9A');
await e.saved(); ok(quantity(ean) === 30, 'only changes of this window: Save goes through at once', quantity(ean)); db('update InventoryItems set Quantity=10 where Id=?', ean);
// An older release left more numbers than pieces: the raise by several is that of the window
db('update InventoryItems set Quantity=7 where Id=?', typed); await e.open(typed); await page.fill('#edit-quantity', '12'); await e.field.click(); await e.scan('TYP-11');
ok(quantity(typed) === 11 && await e.ask.count() === 0, 'more numbers than pieces: raised by several', quantity(typed)); await e.saved(); ok(quantity(typed) === 12, 'then Save, without "changed in the meantime"', quantity(typed));
// Closed while a number is on its way: refused, it stays open and says so; taken, it closes
await e.open(ean); await e.field.click(); const shut = e.win.locator('.modal-footer [data-bs-dismiss]');
{ const go = await holdNext('add'); await e.type('e-1'); await shut.click(); await shut.click(); ok(await e.win.isVisible(), 'closing waits for the number on its way'); go(); await e.alert.filter({ hasText: 'S/N e-1: S/N E-1 is already there.' }).waitFor(); await settled(page);
  ok(await e.win.evaluate(win => win.classList.contains('show')) && (await e.refused()).length === 1, 'it is refused: the window stays and says so', await e.alert.innerText()); }
{ const go = await holdNext('add'); await e.type('E-10'); await shut.click(); go(); await e.win.waitFor({ state: 'hidden' }); ok(numbers(ean).includes('E-10'), 'it is saved: the window closes', numbers(ean)); }
// Somebody else removed the piece whose number is being changed
await e.open(ean); await e.row('E-10').locator('[data-act=rename]').click(); db("update ItemUnits set RetiredAt='2026-01-02 00:00:00' where SerialNumber='E-10'"); await page.keyboard.type('E-11'); await page.keyboard.press('Enter'); await settled(page);
ok((await e.refused()).join() === 'S/N E-10 S/N E-10 was removed from this item.' && await e.row('E-10').count() === 0, 'removed by somebody else: said below the field', (await e.refused()).join()); await e.saved(); ok(!numbers(ean).includes('E-11'), 'and Save goes on');
// The list of one item comes when another one is in the window
{ const go = await holdNext(ean); await page.goto('/Inventory'); const opened = id => page.evaluate(id => new Promise(done => { document.getElementById('editItemModal').addEventListener('shown.bs.modal', () => done(), { once: true }); openEditModal(id); }), id);
  await opened(ean); await page.locator('#edit-units-block').waitFor(); await shut.click(); await e.win.waitFor({ state: 'hidden' }); await opened(way); await page.locator('#edit-name').waitFor(); await until(() => page.evaluate(() => _editItem.name === 'Enter Way'));
  const late = page.waitForResponse('**/api/inventory/units/' + ean); go(); await (await late).finished(); await settled(page);
  ok(await e.row('').count() === 0 && await page.inputValue('#edit-quantity') === '3', 'the list of the item before comes too late: it is not shown', flat(await e.block.innerText())); }
// No answer: named, and the list is read again
await e.open(ean); await e.field.click(); await page.route('**/api/inventory/units/add', async r => { await r.fetch(); await r.abort(); }); await e.scan('E-7'); await page.unroute('**/api/inventory/units/add');
ok((await e.refused()).join() === 'S/N E-7 No answer from the server. It may have been saved. Check before trying again.' && await e.row('S/N E-7').count() === 1 && (await page.innerText('#edit-type-display')).includes(`${numbers(ean).split(' ').length} pieces`), 'an answer that is lost: the window says that it is there', (await e.refused()).join());

// ── Lent before the numbers ──
const old = add('Enter Old', 'ENT-5', 4); await lend(old, 'Anna', { quantity: 2 });
await e.open(old, '/'); await e.field.click(); await e.scan('OLD-1', 'OLD-2', 'OLD-3');
const offers = async text => (await e.row(text).locator('[data-offers] button').allInnerTexts()).map(flat).join('|');
ok(await offers('OLD-1') === 'It was on the shelf|This is the one from Anna (x2)' && await offers('OLD-3') === await offers('OLD-1'), 'two are out without a number: each new one may be one of them', await offers('OLD-1')); await page.screenshot({ path: shots + 'offers.png' });
await e.row('OLD-1').locator('[data-act=shelf]').click(); ok(await offers('OLD-1') === '' && held(old) === 'Anna 2', 'it was on the shelf: nothing is booked');
await e.row('OLD-2').locator('[data-act=link]').click(); await settled(page);
ok(held(old) === 'Anna 1, Anna 1 OLD-2' && flat(await e.row('OLD-2').innerText()) === 'S/N OLD-2 Checked Out Anna Home Shelf' && await offers('OLD-3') === 'It was on the shelf|This is the one from Anna', 'the one from Anna: linked, one is left for the others', `${held(old)} | ${flat(await e.row('OLD-2').innerText())}`);
ok(await e.row('OLD-2').locator('[data-act=remove]').count() === 0 && await e.row('OLD-2').locator('[data-act=rename]').count() === 1, 'one that is out can be changed, not removed');
await e.row('OLD-3').locator('[data-act=link]').click(); await settled(page); ok(held(old) === 'Anna 1 OLD-2, Anna 1 OLD-3', 'and the last one', held(old));
// On another page the window of the item is behind it, and the page is loaded again once it is closed
await Promise.all([page.waitForEvent('load'), e.win.locator('.modal-footer [data-bs-dismiss]').click()]); ok(true, 'closed without Save: the page is loaded again, as the numbers are saved');
{ const r = await apiPost(page, '/api/scan/move', { requestId: crypto.randomUUID(), locationId: returns, rows: [{ itemId: old, quantity: 1 }] }); ok(r.ok(), 'one into check without a number', r.ok() ? '' : await r.text()); }
await e.open(old); await e.field.click(); await e.scan('OLD-4'); ok(await offers('OLD-4') === 'It was on the shelf|It was in check at Returns', 'one is in check: asked too', await offers('OLD-4'));
await e.row('OLD-4').locator('[data-act=link]').click(); await settled(page); ok(held(old).includes('@Returns 1 OLD-4') && flat(await e.row('OLD-4').innerText()).includes('In check'), 'it is that one', held(old));
// Three records in one check place, and CK-1 is from before the last two: the first button sends the oldest one, and another one is taken
const kept = add('Enter Kept', 'ENT-6', 3);
for (const n of [1, 2, 3]) ok((await apiPost(page, '/api/scan/move', { requestId: crypto.randomUUID(), locationId: returns, rows: [{ itemId: kept, quantity: 1 }] })).ok(), `${n} into check`);
await e.open(kept); await e.field.click(); await e.scan('CK-1'); db("update ItemUnits set CreatedAt=(select CheckedOutAt from CheckoutRecords where InventoryItemId=? order by Id limit 1 offset 1) where SerialNumber='CK-1'", kept); await e.scan('CK-2', 'CK-3');
const places = Array(3).fill('It was in check at Returns'); ok(await offers('CK-2') === places.join('|') && await offers('CK-3') === await offers('CK-2'), 'each may be any of the three', await offers('CK-3'));
await e.row('CK-2').locator('[data-act=link]').first().click(); await settled(page); ok(await offers('CK-3') === places.slice(1).join('|'), 'two are left for the other one', await offers('CK-3'));
await e.row('CK-3').locator('[data-act=link]').first().click(); await settled(page);
ok(held(kept) === '@Returns 1, @Returns 1 CK-2, @Returns 1 CK-3' && db('select UnitId u from CheckoutRecords where InventoryItemId=? order by Id', kept)[0].u === null, 'the oldest one stays for CK-1', held(kept));
// No longer an item with numbers in the window: a consumable and a kit have no field
const other = db('select Id from InventoryItems where ItemType=0')[0].Id; await e.open(other); ok(!await e.block.isVisible(), 'a consumable has no serial numbers');

// ── The whole way, from the field to a loss, by a Manager at the desk ──
const boss = await as('sermanager'), m = editor(boss); await boss.goto('/Inventory');
await boss.keyboard.type('ENT-4'); await boss.keyboard.press('Enter'); await boss.locator('#btn-switch-edit').click(); await boss.locator('#edit-form').waitFor(); await settled(boss);
await m.field.click(); await m.scan('WAY-1', 'WAY-2', 'WAY-3'); await m.win.locator('.modal-header .btn-close').click(); await m.win.waitFor({ state: 'hidden' }); await settled(boss);
const list = p => p.locator('#serials-section'), piece = (p, text) => list(p).locator('[data-piece]', { hasText: text });
await until(() => boss.evaluate(() => !document.querySelector('.modal-backdrop')));
ok(await until(async () => await list(boss).locator('[data-piece]').count() === 3) && numbers(way) === 'WAY-1 WAY-2 WAY-3', 'a Manager enters three, the item beside the list has them at once', numbers(way));
// At the desk the cursor is nowhere. Two scans are 200 ms apart, or the page takes them for one (sendScansTo, site.js)
const scanner = p => async (...codes) => { for (const c of codes) { await p.evaluate(() => { document.activeElement?.blur(); return new Promise(next => setTimeout(next, 220)); }); await p.keyboard.type(c); await p.keyboard.press('Enter'); await settled(p); } };
const desk = scanner(boss), out1 = boss.locator('#active-checkouts-list .il-out', { hasText: 'WAY-1' });
await desk('WAY-1'); await until(async () => await boss.inputValue('#co-serial').catch(() => '') === 'S/N WAY-1');
await boss.fill('#co-by', 'Anna'); await boss.click('#co-form [type=submit]'); await settled(boss); ok(await until(() => held(way) === 'Anna 1 WAY-1'), 'desk: scanned and lent', held(way));
await out1.locator('.il-btn').click(); await settled(boss); ok(await until(() => held(way) === ''), 'desk: returned', held(way));
await desk('WAY-1'); await until(async () => await boss.inputValue('#co-serial').catch(() => '') === 'S/N WAY-1'); await boss.fill('#co-by', 'Ben'); await boss.click('#co-form [type=submit]'); await settled(boss);
await out1.locator('.il-link-risk').click(); await settled(boss); ok(await until(() => held(way) === 'lost Ben 1 WAY-1') && await until(async () => flat(await piece(boss, 'WAY-1').innerText()).includes('Lost')), 'desk: lost', held(way));
await boss.locator('#lost-checkouts-list .il-btn', { hasText: 'Mark Found' }).click(); await settled(boss); ok(await until(() => held(way) === 'Ben 1 WAY-1'), 'desk: found, Ben has it again', held(way));
await out1.locator('.il-btn').click(); await settled(boss); ok(await until(() => held(way) === ''), 'desk: and back', held(way));

// Staff on the Terminal: the card of a piece, then a list
const staff = await as('serstaff'), t = scanner(staff), card = staff.locator('#term-reusable [data-unit]'), place = staff.locator('#term-location-box'), shelf = s => db('select l.Name n from ItemUnits u left join Locations l on l.Id=u.LocationId where u.SerialNumber=?', s)[0].n;
await staff.goto('/Terminal'); await t('WAY-2'); await staff.fill('#term-client-input', 'Cem'); await staff.click('#term-checkout-btn'); await settled(staff); ok(await until(() => held(way) === 'Cem 1 WAY-2'), 'Staff, Terminal: lent', held(way));
await card.locator('[data-act=back]').click(); await settled(staff); ok(await until(() => held(way) === ''), 'Staff, Terminal: returned', held(way));
await t('WAY-2', code(own)); await place.locator('[data-move]').click(); await settled(staff); ok(await until(() => shelf('WAY-2') === 'Own Shelf') && shelf('WAY-1') === null, 'Staff, Terminal: moved alone', shelf('WAY-2'));
await t('WAY-2', code(returns)); await place.locator('[data-check]').click(); await settled(staff); ok(await until(() => held(way) === '@Returns 1 WAY-2'), 'Staff, Terminal: into check', held(way));
await t('WAY-2', code(own)); await place.locator('[data-check]').click(); await settled(staff); ok(await until(() => held(way) === ''), 'Staff, Terminal: checked, back on its shelf', held(way));
await staff.goto('/Terminal'); await staff.click('#term-list-btn'); await t('WAY-1', 'WAY-3'); const box = staff.locator('#term-list-box');
await box.locator('input[type=text]').first().fill('Dora'); await box.locator('input[type=text]').first().press('Tab'); await settled(staff); await box.locator('[data-act=send]').click(); await settled(staff);
ok(await until(() => held(way) === 'Dora 1 WAY-1, Dora 1 WAY-3'), 'Staff, "Scan several": two in one list', held(way));
// Staff and a Viewer read the numbers and enter none, whatever they send
for (const [name, p] of [['Staff', staff], ['a Viewer', await as('serviewer')]]) {
  await p.goto('/Inventory'); await p.evaluate(id => openItemModal(id), way); await list(p).locator('[data-piece]').first().waitFor(); await settled(p);
  ok(await list(p).locator('[data-piece]').count() === 3 && flat(await piece(p, 'WAY-1').innerText()).includes('Dora') && await p.locator('#btn-switch-edit').filter({ visible: true }).count() === 0, `${name}: reads them, has no way to the edit window`, flat(await list(p).innerText()));
  await p.evaluate(id => openEditModal(id), way); await p.locator('#edit-form').waitFor(); await settled(p); ok(!await p.locator('#edit-units-block').isVisible(), `${name}: nor a field for numbers in it`);
  const id = db("select Id from ItemUnits where SerialNumber='WAY-2'")[0].Id, answers = [];
  for (const [action, body] of [['add', { itemId: way, serialNumber: 'NO' }], ['rename', { id, serialNumber: 'NO' }], ['remove', { id, gone: false }]]) answers.push((await apiPost(p, '/api/inventory/units/' + action, body)).status());
  ok(answers.join() === '403,403,403' && numbers(way) === 'WAY-1 WAY-2 WAY-3', `${name}: refused by the server`, answers.join());
}

// ── German, on a phone ──
const phone = await as('sermanager', { locale: 'de-DE', viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }), g = editor(phone); await g.open(way);
ok(flat(await g.block.locator('[data-count]').innerText()) === 'Mit Seriennummer: 3 von 3' && flat(await g.row('WAY-1').innerText()).startsWith('S/N WAY-1 Ausgeliehen Dora'), 'phone, German: what is there and who has it', flat(await g.block.innerText()));
ok(await phone.evaluate(() => !document.activeElement?.matches('input, textarea')), 'phone: opened, no field has the cursor, so no keyboard opens');
await phone.fill('#edit-serial', 'WAY-4'); await phone.tap('#edit-serial-add'); await settled(phone);
ok(flat(await g.ask.innerText()) === 'S/N WAY-4 Es gibt mehr Seriennummern als Stücke. Die Menge von 3 auf 4 erhöhen? Menge erhöhen Nicht hinzufügen', 'phone, German: the question', flat(await g.ask.innerText()));
const fits = () => phone.evaluate(() => { const body = document.querySelector('#editItemModal .modal-body'); return document.documentElement.scrollWidth <= innerWidth && body.scrollWidth <= body.clientWidth; });
await g.ask.scrollIntoViewIfNeeded(); await phone.screenshot({ path: shots + 'phone-question.png' }); ok(await fits(), 'phone: nothing is wider than the screen');
await g.ask.locator('[data-yes]').tap(); await settled(phone); ok(numbers(way).endsWith('WAY-4') && quantity(way) === 4 && await phone.evaluate(() => !document.activeElement?.matches('input, textarea')), 'phone: added, the keyboard stays closed', numbers(way));
await phone.keyboard.type('WAY-5'); await phone.keyboard.press('Enter'); await settled(phone); ok(numbers(way).endsWith('WAY-5') && quantity(way) === 5, 'phone: a scanner goes on without a tap', numbers(way));
await g.row('WAY-5').locator('[data-act=remove]').tap(); await g.row('WAY-5').scrollIntoViewIfNeeded(); await phone.screenshot({ path: shots + 'phone-remove.png' });
ok((await g.row('WAY-5').locator('button').allInnerTexts()).map(flat).join('|') === 'Stück ist weg (Menge -1)|Nur die Nummer entfernen|Abbrechen' && await fits(), 'phone, German: removing');
const low = await g.block.locator('button').evaluateAll(all => all.filter(b => b.checkVisibility() && b.getBoundingClientRect().height < 43.5).map(b => b.outerHTML.slice(0, 80))); ok(low.length === 0, 'phone: every button is high enough for a finger', low.join(' | '));
await g.row('WAY-5').locator('[data-act=gone]').tap(); await settled(phone); ok(quantity(way) === 4 && !numbers(way).includes('WAY-5'), 'phone: gone', numbers(way)); await g.saved();
await phone.goto('/Inventory'); await scanner(phone)('WAY-4'); await list(phone).waitFor(); await settled(phone);
ok(await phone.inputValue('#co-serial') === 'S/N WAY-4', 'phone: scanned in the list, the piece is in the form'); await phone.fill('#co-by', 'Emil'); await phone.locator('#co-form [type=submit]').tap(); await settled(phone);
ok(await until(() => held(way).includes('Emil 1 WAY-4')), 'phone: lent', held(way)); await phone.locator('#active-checkouts-list .il-out', { hasText: 'WAY-4' }).locator('.il-btn').tap(); await settled(phone); ok(await until(() => !held(way).includes('Emil')), 'phone: returned', held(way));

// ── A shelf where only single pieces are ──
await page.goto('/Settings?tab=locations'); const form = page.locator('form[data-name="Own Shelf"]'), remove = form.locator('button'), asked = []; page.removeAllListeners('dialog');
let says = false; page.on('dialog', d => { asked.push(flat(d.message())); return says ? d.accept() : d.dismiss(); });
await remove.click(); await until(() => asked.length === 1); await settled(page);
ok(asked[0]?.includes('1 single piece loses its own shelf and is then where its item is.') && db('select 1 from Locations where Id=?', own).length === 1 && shelf('WAY-2') === 'Own Shelf', 'deleting a shelf with a single piece names it, and Cancel keeps it', asked[0]);
db("update ItemUnits set LocationId=? where SerialNumber='WAY-4'", own); says = true;
await Promise.all([page.waitForNavigation(), remove.click()]); ok(db('select 1 from Locations where Id=?', own).length === 1 && (await page.innerText('#content-wrapper')).includes('The number of its items has changed in the meantime.'), 'another piece came there meanwhile: refused', asked.at(-1));
await Promise.all([page.waitForNavigation(), remove.click()]); ok(asked.at(-1).includes('2 single pieces lose their own shelf') && db('select 1 from Locations where Id=?', own).length === 0 && shelf('WAY-2') === null && numbers(way).includes('WAY-2'), 'then it is deleted, and the pieces are where their item is', asked.at(-1));

ok(db(`select i.Id from InventoryItems i where i.ItemType=1 and i.CheckedOutCount<>(select coalesce(sum(r.Quantity),0) from CheckoutRecords r where r.InventoryItemId=i.Id and r.CheckedInAt is null and r.IsLost=0)`).length === 0, 'the counters are those of the records');
ok(db('select i.Id from InventoryItems i where i.Quantity < (select count(*) from ItemUnits u where u.InventoryItemId=i.Id and u.RetiredAt is null)').length === 0, 'no item has more numbers than pieces');
ok(errors.length === 0, 'no script error', errors.join(' | '));
summary(); await browser.close();
