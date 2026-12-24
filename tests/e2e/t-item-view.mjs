// t-item-view.mjs <port>: the item window (#199, U5). An answer that comes after another item was opened changes nothing in it:
// neither the late status of the item before, nor its booking, which says so in a toast with its name while what is typed for the
// open item stays; nor what the modules answer late. A double click books once. A whole checkout by keyboard; the Enter of a
// scanner chooses a client and never books, whatever has the cursor, and a number field keeps what it had. The bar and its numbers, "Show all", the description, the full screen on a phone with its way back. Staff hand a kit
// out and take it back, and see neither "Refill" nor "Mark Lost".
import { open, ok, summary, until, settled, watchCalls, addUsers, dbFile, out, PASS } from './lib.mjs'; import { sendKeys } from './keys.mjs'; import { DatabaseSync } from 'node:sqlite';
const port = +process.argv[2], shots = out(port), base = `http://localhost:${port}`;
const db = (sql, ...a) => { const d = new DatabaseSync(dbFile(port), { timeout: 20000 }); try { return d.prepare(sql).all(...a); } finally { d.close(); } };
const item = sku => db('select Id id, Name name from InventoryItems where SKU=?', sku)[0];
const [monitor, dock, wipes, kit, plug] = ['MON-27', 'DOCK-USBC', 'FCW-100', 'KIT-WORK', 'SFP-1G-LX'].map(item);
const outOf = id => db('select CheckedOutBy who, ClientId client, Quantity q, Notes notes from CheckoutRecords where InventoryItemId=? and CheckedInAt is null order by Id', id);
const client = db("select Id id, trim(FirstName || ' ' || coalesce(LastName, '')) name from Clients order by Id limit 1")[0];
db("update Clients set Number='A-100' where Id=?", client.id);
db("update InventoryItems set Description='Two inputs, with its cable' where Id=?", dock.id);
const wipe = () => db('select Quantity q from InventoryItems where Id=?', wipes.id)[0].q;
db("insert or replace into AppSettings (Key, Value, UpdatedAt) values ('module.sds.enabled', 'true', '2026-01-01 00:00:00')");

const { browser, page } = await open(port, { locale: 'en-US', viewport: { width: 1360, height: 900 }, onContext: watchCalls });
const errors = [], watch = p => { p.on('pageerror', e => errors.push(e.message)); return p; }; watch(page);
ok((await addUsers(page, [['sam', 'Staff']]))[0].includes('success='), 'Staff is there');
const show = async (p, id) => { await p.goto('/Inventory'); await p.evaluate(id => openItemModal(id), id); await p.locator('#modal-content').waitFor(); await settled(p); };
const text = (p, id) => p.locator(id).innerText();
// Holds the answers of one address until the function it gives back is called
const hold = async (p, address) => {
  let free; const wait = new Promise(done => { free = done; });
  await p.route(address, async route => { const answer = await route.fetch(); await wait; await route.fulfill({ response: answer }); });
  return async () => { free(); await settled(p); await p.unroute(address); };
};

// A, then B; the answer of A comes last
await page.goto('/Inventory');
let free = await hold(page, `**/api/inventory/item/${monitor.id}`);
await page.evaluate(id => { openItemModal(id); }, monitor.id); await page.evaluate(id => openItemModal(id), dock.id);
await page.locator('#modal-content').waitFor(); ok(await text(page, '#modal-item-name') === dock.name, 'the item opened last is shown');
await free(); ok(await text(page, '#modal-item-name') === dock.name, 'the late answer of the item before changes nothing', await text(page, '#modal-item-name'));
await page.click('#view-tab-details-btn'); ok(await text(page, '#modal-detail-desc') === 'Two inputs, with its cable', 'the description is in the details');

// A booked, B opened while the request is on its way
await show(page, monitor.id); const before = outOf(monitor.id).length;
await page.fill('#co-by', 'Rita Late'); await page.fill('#co-notes', 'for the fair');
free = await hold(page, '**/api/inventory/checkout');
await page.click('#co-form button[type=submit]'); await page.evaluate(id => openItemModal(id), dock.id); await page.locator('#modal-content').waitFor();
await until(() => page.evaluate(name => document.getElementById('modal-item-name').textContent === name, dock.name));
ok(await page.inputValue('#co-by') === '' && await page.inputValue('#co-notes') === '', 'nothing of the item before is in the form');
await page.fill('#co-by', 'Someone else'); await page.fill('#co-notes', 'typed meanwhile');
await free();
const toast = page.locator('.toast', { hasText: monitor.name }); await toast.waitFor();
ok((await toast.innerText()).includes('Checked out successfully.'), 'a toast says it, with the name of the item', await toast.innerText());
ok(await page.inputValue('#co-by') === 'Someone else' && await page.inputValue('#co-notes') === 'typed meanwhile' && !await page.locator('#modal-alert').isVisible(), 'what was typed for the open item stays, no message in its window');
ok(outOf(monitor.id).length === before + 1 && outOf(monitor.id).at(-1).notes === 'for the fair' && !outOf(dock.id).some(r => r.who === 'Someone else'), 'booked once, for the item it was meant for');

// By keyboard alone: type, choose with the arrow, Enter chooses, Enter books
await show(page, dock.id); await page.focus('#co-by'); await page.keyboard.type(client.name.slice(0, 3), { delay: 90 });
const list = page.locator('#co-client-dd'); await list.waitFor();
ok(await page.getAttribute('#co-by', 'role') === 'combobox' && await page.getAttribute('#co-by', 'aria-expanded') === 'true', 'the list is announced');
await page.keyboard.press('Escape'); ok(!await list.isVisible() && await page.locator('#itemDetailModal.show').isVisible(), 'Escape closes the list, not the window');
await page.keyboard.press('ArrowDown'); await list.waitFor(); await page.keyboard.press('ArrowDown');
ok(await page.getAttribute('#co-by', 'aria-activedescendant') === await list.locator('[aria-selected=true]').getAttribute('id'), 'the arrow marks the first client');
await page.keyboard.press('Enter'); ok(await page.inputValue('#co-by') === client.name && await page.inputValue('#co-client-id') === String(client.id), 'the first Enter chooses');
const had = outOf(dock.id).length; await settled(page); ok(outOf(dock.id).length === had, 'and books nothing yet');
const at = await page.evaluate(() => performance.now()); await page.waitForFunction(at => performance.now() > at + 300, at);    // an Enter soon after typing is held back
await page.keyboard.press('Tab'); await page.keyboard.press('ArrowUp'); ok(await page.inputValue('#co-qty') === '2', 'the arrow key counts');
await page.keyboard.press('Enter'); await page.locator('#modal-alert.alert-success').waitFor(); await settled(page);
ok(outOf(dock.id).length === had + 1 && outOf(dock.id).at(-1).client === client.id && outOf(dock.id).at(-1).q === 2, 'the next Enter books', outOf(dock.id).at(-1));
ok(await page.inputValue('#co-by') === '' && await page.inputValue('#co-qty') === '1', 'the form is empty again');
// Closed after a booking, the window loads the page again. The next page must not be asked for before that
await Promise.all([page.waitForEvent('load'), page.keyboard.press('Escape')]); await page.locator('.toast', { hasText: 'Changes saved.' }).waitFor(); ok(!await page.locator('#itemDetailModal').isVisible(), 'Escape closes the window');

// Opened again as soon as it is hidden, before Bootstrap says that it was closed: the window belongs to the next item, whether its answer
// comes before that or after it, and what was booked for the one before is still loaded into the list
for (const [when, ms] of [['before', 0], ['after', 700]]) {
  await show(page, dock.id); const n = wipe();
  await page.route(`**/api/inventory/item/${wipes.id}`, async route => { const answer = await route.fetch(); await new Promise(go => setTimeout(go, ms)); await route.fulfill({ response: answer }); });
  await page.evaluate(id => new Promise(done => {
    const el = document.getElementById('itemDetailModal'); _needsReload = true;
    el.addEventListener('hidden.bs.modal', () => { window.saidClosed = true; }, { once: true });
    _detailModal.hide(); (function look() { if (getComputedStyle(el).display === 'none') { window.wasEarly = !window.saidClosed; openItemModal(id); done(); } else setTimeout(look, 2); }());
  }), wipes.id);
  await until(() => page.evaluate(() => window.saidClosed)); await page.locator('#adjust-qty').waitFor(); await settled(page);
  ok(await page.evaluate(id => window.wasEarly && _currentItemId === id, wipes.id) && await text(page, '#modal-item-name') === wipes.name, `opened again at once, its answer ${when} the window said it was closed: the item is shown`);
  await page.locator('#adjust-form button[type=submit]').click(); ok(await until(() => wipe() === n - 1), 'and can be booked', [n, wipe()]); await settled(page);
  await page.unroute(`**/api/inventory/item/${wipes.id}`);
  await Promise.all([page.waitForEvent('load'), page.keyboard.press('Escape')]);
}
db('update InventoryItems set Quantity=Quantity+2 where Id=?', wipes.id);    // for the tests below

// The answers of the modules about the item before come last: its costs, its safety data and its maintenance stay out
await page.goto('/Inventory'); ok(await page.evaluate(() => ['cost', 'sds', 'maintenance'].every(key => itemParts.some(part => part.module === key))), 'the three modules are on');
let letGo; const gate = new Promise(done => { letGo = done; }), asked = [];
const late = (address, first, then) => page.route(address, async route => {
  const isFirst = route.request().url().endsWith(`/${monitor.id}`); if (isFirst) { asked.push(address); await gate; }
  await route.fulfill({ json: isFirst ? first : then });
});
const served = date => ({ schedule: { lastMaintainedDate: date, nextDueDate: null }, openVisit: null });
const parts = ['**/api/cost/item/*', '**/api/sds/item/*', '**/api/inventory/maintenance/status/*'];
await late(parts[0], { unitCost: 12.5 }, { unitCost: null }); await late(parts[1], [{ chemicalName: 'Acid', signalWord: 'Danger' }], []); await late(parts[2], served('2020-05-05'), served('2026-01-02'));
await page.evaluate(id => openItemModal(id), monitor.id); await until(() => asked.length === 3);
await page.evaluate(id => openItemModal(id), dock.id); await until(async () => (await page.textContent('#modal-maint-last')).includes('2026')); await page.locator('#modal-content').waitFor();    // seen, or nothing in it is visible
letGo(); await settled(page); for (const address of parts) await page.unroute(address);
ok(!await page.locator('#view-tab-cost').isVisible(), 'the late costs of the item before are left out');
ok(!await page.locator('#view-tab-safety').isVisible() && !await page.locator('#modal-hazard-banner').isVisible(), 'so is its safety data');
ok((await page.textContent('#modal-maint-last')).includes('2026'), 'and its maintenance', await page.textContent('#modal-maint-last'));

// Pressed twice it is booked once; once it is answered the next one is booked, also while the item is still being read
await show(page, dock.id); const sent = []; page.on('request', r => { if (r.url().endsWith('/api/inventory/checkout')) sent.push(r.postDataJSON().checkedOutBy); });
free = await hold(page, '**/api/inventory/checkout');
await page.fill('#co-by', 'Twice'); await page.dblclick('#co-form button[type=submit]'); await until(() => sent.length); await free();
ok(sent.join() === 'Twice' && outOf(dock.id).filter(r => r.who === 'Twice').length === 1, 'a double click books once', sent);
free = await hold(page, `**/api/inventory/item/${dock.id}`);
for (const who of ['Ada', 'Ben']) { await page.fill('#co-by', who); await page.click('#co-form button[type=submit]'); await until(async () => await page.inputValue('#co-by') === ''); }
ok(sent.join() === 'Twice,Ada,Ben' && outOf(dock.id).at(-1).who === 'Ben', 'the next borrower is booked while the item is still being read', sent); await free();

// A scanner types fast and ends with Enter, some send two; a slow one takes 60 ms for a key. It types into what has the cursor.
const scan = async (p, field, code, gap = 8) => {
  if (field) await p.focus(field);
  const keys = [...code, 'Enter', 'Enter'], start = Date.now();
  await sendKeys(p, keys.map((key, i) => [key, start + i * gap]), gap / 2);
  await until(() => Date.now() > start + keys.length * gap + 400); await settled(p);    // the next key is later than these
};
await show(page, dock.id); const n = outOf(dock.id).length;
await scan(page, '#co-by', 'A-100'); await until(async () => await page.inputValue('#co-client-id') === String(client.id)); await settled(page);
ok(await page.inputValue('#co-by') === client.name && outOf(dock.id).length === n, 'a customer number is chosen by its scan, and nothing is booked');
await scan(page, '#co-qty', '4006381'); ok(await page.inputValue('#co-qty') === '1' && outOf(dock.id).length === n, 'with the client chosen, a code scanned into the quantity books nothing');
await scan(page, '#co-notes', '4006381'); ok(outOf(dock.id).length === n, 'nor does one scanned into the notes');
await show(page, dock.id);
await scan(page, '#co-qty', '4006381');
ok(await page.inputValue('#co-qty') === '1' && await page.inputValue('#co-by') === '4006381' && outOf(dock.id).length === n, 'a code scanned into the quantity leaves it as it was and books nothing', [await page.inputValue('#co-qty'), await page.inputValue('#co-by')]);

// The same on a button pressed before, with a short code and with a slow scanner
let left = wipe();
await show(page, wipes.id); const on = () => page.evaluate(() => document.activeElement.textContent.trim());
for (const [name, more] of [['Consume stock', -1], ['Refill', 1]]) {
  await page.locator('#adjust-form .il-btn', { hasText: name }).click(); left += more; await until(() => wipe() === left); await settled(page);
  ok(await on() === name, `the cursor is on "${name}"`, await on());
  await scan(page, null, '4006381'); await scan(page, null, '4006381', 60); ok(wipe() === left, `a scan does not press "${name}" again`, [wipe(), left]);
}
await page.click('#adjust-form [data-step="1"]'); await scan(page, null, '4006381'); ok(await page.inputValue('#adjust-qty') === '2', 'nor plus', await page.inputValue('#adjust-qty'));
await page.fill('#adjust-qty', '1'); await scan(page, '#adjust-qty', '42'); ok(wipe() === left, 'a short code in the quantity books nothing', [wipe(), left]);
await page.fill('#adjust-qty', '1'); await scan(page, '#adjust-notes', '4006381', 60);
ok(wipe() === left && await text(page, '#modal-alert') === 'Press Enter again to book.', 'nor does a slow scanner in the notes, and the window says what to do', [wipe(), left]);
await page.keyboard.press('Enter'); left--; ok(await until(() => wipe() === left), 'which books', [wipe(), left]); await settled(page);

// Many checkouts, and the bar with its numbers
for (const who of ['Ada', 'Ben', 'Cem', 'Dora']) await page.evaluate(([id, who]) => apiSend('/api/inventory/checkout', { itemId: id, checkedOutBy: who, clientId: null, quantity: 1, notes: null, jobNumber: null }), [plug.id, who]);
await show(page, plug.id); const rows = page.locator('#active-checkouts-list .il-out:visible'), total = outOf(plug.id).length;
ok(await rows.count() === 3, 'three checkouts are shown'); await page.getByRole('button', { name: `Show all ${total}` }).click(); ok(await rows.count() === total, 'and all of them after "Show all"', total);
const s = db('select Quantity q, CheckedOutCount o, LostCount l, OutForMaintenanceCount m from InventoryItems where Id=?', plug.id)[0];
ok(await page.locator('#modal-level .il-level > i').count() === s.q && await page.locator('#modal-level .il-level-out').count() === s.o, 'one box in the bar for each piece', s);
ok(await text(page, '#modal-stat-qty') === String(s.q) && await text(page, '#modal-stat-available') === String(s.q - s.o - s.l - s.m) && await text(page, '#modal-stat-out') === String(s.o), 'the numbers below it');
await page.screenshot({ path: shots + 'item.png' });

// A phone, as Staff
const context = await browser.newContext({ baseURL: base, locale: 'en-US', viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }); await watchCalls(context);
const staff = watch(await context.newPage()); await staff.goto('/Auth/Login');
await staff.locator('input[type=text],input:not([type])').first().fill('sam'); await staff.locator('input[type=password]').first().fill(PASS);
await Promise.all([staff.waitForNavigation(), staff.locator('input[type=password]').first().press('Enter')]);
await show(staff, kit.id);
await until(() => staff.evaluate(() => document.querySelector('#itemDetailModal .modal-content').getBoundingClientRect().top === 0));
const frame = await staff.evaluate(() => { const r = document.querySelector('#itemDetailModal .modal-content').getBoundingClientRect(); return [r.left, r.top, r.width, r.height, document.documentElement.scrollWidth]; });
ok(JSON.stringify(frame) === '[0,0,390,844,390]', 'the window fills the phone', frame);
const small = await staff.evaluate(() => [...document.querySelectorAll('#itemDetailModal :is(.btn:not(.btn-link), input:not([type=hidden]), .nav-link)')].filter(e => e.checkVisibility() && e.getBoundingClientRect().height < 42)
  .map(e => e.id || e.className));
ok(!small.length, 'buttons and fields are large enough for a finger', small);
const kits = () => db('select CheckedOutBy who, CheckedInAt back from KitCheckouts where KitItemId=? order by Id desc', kit.id);
await staff.fill('#kit-co-by', 'Kit Person'); await staff.click('#kit-co-form button[type=submit]'); await staff.locator('#modal-alert.alert-success').waitFor(); await settled(staff);
ok(kits()[0].who === 'Kit Person' && kits()[0].back === null, 'Staff hands a kit out, to a name that is no client');
ok(await staff.locator('button[onclick^="handleKitLost("]').count() === 0, 'and cannot mark it lost');
await staff.locator('#actions-kit .il-out', { hasText: 'Kit Person' }).getByRole('button', { name: 'Check In' }).click();
await until(async () => await staff.locator('#kit-recon-confirm').isVisible() || kits()[0].back !== null);
if (await staff.locator('#kit-recon-confirm').isVisible()) await staff.click('#kit-recon-confirm');
ok(await until(() => kits()[0].back !== null), 'and takes it back'); await settled(staff);
await staff.screenshot({ path: shots + 'kit-staff.png' });
await show(staff, wipes.id); const used = wipe();
ok(await staff.locator('#actions-consumable button[onclick="handleRestock()"]').count() === 0 && !(await staff.innerText('#actions-consumable')).includes('Refill'), 'Staff sees no way to refill');
await staff.click('#adjust-form button[type=submit]'); ok(await until(() => wipe() === used - 1), 'but may use one', wipe()); await settled(staff);
await show(staff, plug.id); ok(await staff.locator('button[onclick^="handleMarkLost("]').count() === 0, 'nor to mark a checkout lost');
await staff.locator('button[onclick^="handleCheckIn("]').first().click(); ok(await until(() => outOf(plug.id).length === total - 1), 'but takes one back'); await settled(staff);
await Promise.all([staff.waitForEvent('load'), staff.locator('.il-item-back button').click()]); ok(!await staff.locator('#itemDetailModal').isVisible(), 'the way back closes the window');

ok(!errors.length, 'no script errors', errors.join(' | ')); await browser.close(); summary();
