// t-item-view.mjs <port>: the item window (#199, U5), here over the clients; beside the list of the inventory it is t-item-panel.mjs. An answer that comes after another item was opened changes nothing in it:
// neither the late status of the item before, nor its booking, which says so in a toast with its name while what is typed for the
// open item stays; nor what the modules answer late. A double click books once, however fast the answer comes; a booking pressed while
// another one is on its way is not sent, and the window says so. A return is undone by its message. A whole checkout by keyboard; the Enter of a
// scanner chooses a client and never books, whatever has the cursor, and a number field keeps what it had. The bar and its numbers, "Show all", the description, the full screen on a phone with its way back. Staff hand a kit
// out and take it back, and see neither "Refill" nor "Mark Lost".
import { open, ok, summary, until, apiPost, settled, watchCalls, watchToasts, toasts, addUsers, dbFile, out, PASS, holds } from './lib.mjs'; import { clickAt, sendKeys } from './keys.mjs'; import { DatabaseSync } from 'node:sqlite';
const port = +process.argv[2], shots = out(port), base = `http://localhost:${port}`;
const db = (sql, ...a) => { const d = new DatabaseSync(dbFile(port), { timeout: 20000 }); try { return d.prepare(sql).all(...a); } finally { d.close(); } };
const item = sku => db('select Id id, Name name from InventoryItems where SKU=?', sku)[0];
const [monitor, dock, wipes, kit, plug] = ['MON-27', 'DOCK-USBC', 'FCW-100', 'KIT-WORK', 'SFP-1G-LX'].map(item);
const outOf = id => db('select CheckedOutBy who, ClientId client, Quantity q, Notes notes from CheckoutRecords where InventoryItemId=? and CheckedInAt is null order by Id', id);
const client = db("select Id id, trim(FirstName || ' ' || coalesce(LastName, '')) name from Clients order by Id limit 1")[0];
db("update Clients set Number='A-100' where Id=?", client.id);
db("update InventoryItems set Description='Two inputs, with its cable' where Id=?", dock.id);
const wipe = () => db('select Quantity q from InventoryItems where Id=?', wipes.id)[0].q;
db('update InventoryItems set Quantity=40 where Id in (?, ?)', dock.id, wipes.id);
db("insert or replace into AppSettings (Key, Value, UpdatedAt) values ('module.sds.enabled', 'true', '2026-01-01 00:00:00')");

const { browser, page } = await open(port, { locale: 'en-US', viewport: { width: 1360, height: 900 }, onContext: async c => { await watchCalls(c); await watchToasts(c); } }); await holds(page.context());
const errors = [], watch = p => { p.on('pageerror', e => errors.push(e.message)); return p; }; watch(page);
// Every message the window has shown since heard() was asked last, also one that another has replaced
await page.addInitScript(() => addEventListener('DOMContentLoaded', () => {
  const el = document.getElementById('modal-alert'), said = window.__said = []; if (!el) return;
  new MutationObserver(() => { const text = el.classList.contains('d-none') ? '' : el.textContent.trim(); if (text && text !== said.at(-1)) said.push(text); }).observe(el, { attributes: true, childList: true });
}));
const heard = () => page.evaluate(() => window.__said.splice(0).join(' | '));
ok((await addUsers(page, [['sam', 'Staff']]))[0].includes('success='), 'Staff is there');
const show = async (p, id) => { await p.goto('/Clients'); await p.evaluate(id => openItemModal(id), id); await p.locator('#modal-content').waitFor(); await settled(p); };
const text = (p, id) => p.locator(id).innerText();
// Holds the answers of one address until the function it gives back is called
const hold = async (p, address) => {
  let free; const wait = new Promise(done => { free = done; });
  await p.route(address, async route => { const answer = await route.fetch(); await wait; await route.fulfill({ response: answer }); });
  return async () => { free(); await settled(p); await p.unroute(address); };
};

// A, then B; the answer of A comes last
await page.goto('/Clients');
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
await page.goto('/Clients'); ok(await page.evaluate(() => ['cost', 'sds', 'maintenance'].every(key => itemParts.some(part => part.module === key))), 'the three modules are on');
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

// The answer is there before the second click, 120 ms after the first. The clicks carry these times, so a slow computer changes nothing
const posts = []; page.on('request', r => { if (r.method() === 'POST' && r.url().includes('/api/inventory/')) posts.push(r.url().split('/api/inventory/')[1]); });
const middle = async button => { await button.scrollIntoViewIfNeeded(); const b = await button.boundingBox(); return [b.x + b.width / 2, b.y + b.height / 2]; };
const twice = async button => {
  const place = await middle(button), start = Date.now(); posts.length = 0; await heard();
  await clickAt(page, place, start); await until(() => posts.length); await settled(page);
  await clickAt(page, place, start + 120, 2); await settled(page); return posts.join();
};
const said = () => page.locator('#modal-alert').innerText(), inWindow = (id, name) => page.locator(`${id} .il-btn`, { hasText: name });
const lent = () => db('select Id from KitCheckouts where KitItemId=? and CheckedInAt is null', kit.id).length;
const slowly = ms => page.route(/\/api\/inventory\/(checkout|consume|restock|kit\/|maintenance\/(out|return))/, async route => { const answer = await route.fetch(); await new Promise(done => setTimeout(done, ms)); await route.fulfill({ response: answer }); });
let did;
for (const ms of [10, 80]) {
  // The second time the kit is counted when it comes back
  db("insert or replace into AppSettings (Key, Value, UpdatedAt) values ('module.kits.reconcile', ?, '2026-01-01 00:00:00')", String(ms === 80));
  await slowly(ms); await show(page, wipes.id); const start = wipe(); await page.fill('#adjust-qty', '5');
  ok(await twice(inWindow('#adjust-form', 'Consume stock')) === 'consume' && wipe() === start - 5, `answered after ${ms} ms, "Consume stock" pressed twice uses 5 pieces, not 6`, [posts, start, wipe()]);
  await page.fill('#adjust-qty', '5'); ok(await twice(inWindow('#adjust-form', 'Refill')) === 'restock' && wipe() === start, 'and "Refill" adds 5', [posts, start, wipe()]);
  await show(page, dock.id); await page.fill('#co-by', `Quick ${ms}`);
  did = [await twice(inWindow('#co-form', 'Check Out')), await heard()]; ok(did.join() === 'checkout,' + 'Checked out successfully.' && !await page.locator('#co-client-err').isVisible(), 'a checkout is booked once and says so', did);
  await page.click('#view-tab-maintenance-btn'); const work = '#modal-maintenance-actions'; await inWindow(work, 'Send Out').waitFor();
  did = [await twice(inWindow(work, 'Send Out')), await heard()]; ok(did.join() === 'maintenance/out,' + 'Sent out for maintenance.', 'so is sending out', did);
  did = [await twice(inWindow(work, 'Return from maintenance')), await heard()]; ok(did.join() === 'maintenance/return,' + 'Returned from maintenance.', 'and the return', did);
  await show(page, kit.id); const kitsOut = lent(); await page.fill('#kit-co-by', `Quick ${ms}`);
  did = [await twice(inWindow('#kit-co-form', 'Check Out')), await heard()]; ok(did.join() === 'kit/checkout,' + 'Kit checked out.' && lent() === kitsOut + 1, 'a kit goes out once, without a warning', did);
  const row = page.locator('#actions-kit .il-out', { hasText: `Quick ${ms}` }), start2 = Date.now(), place = await middle(row.getByRole('button', { name: 'Check In' })); posts.length = 0; await heard();
  await clickAt(page, place, start2); const count = page.locator('#kit-recon-confirm'); await until(async () => posts.length || await count.isVisible()); await settled(page); await clickAt(page, place, start2 + 120, 2); await settled(page);
  if (!posts.length) { ok(await count.isVisible(), 'the second click does not close the count'); await page.locator('#kit-recon-modal.show').waitFor(); await count.click(); await until(() => posts.length); await settled(page); }
  did = await heard(); ok(posts.join() === 'kit/checkin' && did === 'Kit checked in.' && lent() === kitsOut, 'and comes back once', [posts, did, lent()]);
  await page.unrouteAll({ behavior: 'wait' });
}
// Enter twice in the form of the kit, which is a new one with the cursor in the same field once the booking was answered. The page takes
// its own clock for this one: a try in which the computer needed more than half a second between the two does not count
await show(page, kit.id); await page.evaluate(() => document.addEventListener('submit', () => (window.__enters ??= []).push(performance.now()), true));
for (let i = 0, gap = Infinity; i < 5 && gap > 500; i++) {
  await page.fill('#kit-co-by', `Enter ${i}`); await page.focus('#kit-co-qty'); await page.evaluate(() => { window.__enters = []; document.getElementById('kit-co-form').isOld = true; }); posts.length = 0; await heard();
  await sendKeys(page, [['Enter', Date.now()]]); await page.waitForFunction(() => !document.getElementById('kit-co-form').isOld && document.activeElement.id === 'kit-co-qty');
  await sendKeys(page, [['Enter', Date.now()]]); await settled(page); gap = await page.evaluate(() => window.__enters.length === 2 ? window.__enters[1] - window.__enters[0] : -1); did = [posts.join(), await heard()];
  if (gap <= 500) ok(gap > 0 && did.join() === 'kit/checkout,Kit checked out.', 'Enter pressed twice for a kit books once, and the success stays', [did, gap]);
}
// Its count: an Enter right after a number is held back, which the count itself says. After more tries than two the window shows the
// newest rows only
{ const all = page.locator('#actions-kit').getByRole('button', { name: 'Show all' }); if (await all.isVisible()) await all.click(); }
await page.locator('#actions-kit .il-out', { hasText: 'Enter 0' }).getByRole('button', { name: 'Check In' }).click(); await page.locator('#kit-recon-modal.show').waitFor();
{ const start = Date.now(); posts.length = 0; await heard(); await page.focus('.kit-recon-input'); await sendKeys(page, [['0', start]]); await page.focus('#kit-recon-confirm'); await sendKeys(page, [['Enter', start + 250]]);
  ok(await text(page, '#kit-recon-alert') === 'Press Enter again.' && await heard() === '' && !posts.length, 'an Enter held back in the count says so there', await text(page, '#kit-recon-alert'));
  await until(() => Date.now() > start + 700); await page.keyboard.press('Enter'); await until(() => posts.length); await settled(page); ok(posts.join() === 'kit/checkin', 'the next one books', posts); }
// Two clicks meant as two, more than half a second apart, the first one while the page is busy for 300 ms
await show(page, wipes.id); { const start = Date.now(), use = inWindow('#adjust-form', 'Consume stock'), place = await middle(use), n = wipe(); posts.length = 0;
  await page.evaluate(() => { setTimeout(() => { const end = performance.now() + 300; while (performance.now() < end); }); });
  await clickAt(page, place, start); await until(() => wipe() === n - 1); await settled(page); await until(() => Date.now() > start + 600); await clickAt(page, place, Date.now());
  ok(await until(() => wipe() === n - 2) && posts.join() === 'consume,consume', 'pressed again a moment later the next one is used', [posts, n, wipe()]); await settled(page); }
const noDouble = async () => { const at = Date.now(); await until(() => Date.now() > at + 600); };    // the next click is no second one
// Another booking while the first one is on its way: not sent, the window says so, and what is typed for it stays
{ const n = wipe(), use = inWindow('#adjust-form', 'Consume stock'); posts.length = 0; free = await hold(page, '**/api/inventory/consume');
  await page.fill('#adjust-qty', '2'); await use.click(); await until(() => posts.length); await page.fill('#adjust-qty', '3'); await page.fill('#adjust-notes', 'for the hall'); await use.click();
  ok(await said() === 'The booking before is still on its way. This one was not sent: try again after the answer.' && posts.length === 1, 'the window says that the second one was not sent', [posts, await said()]);
  await free(); ok(wipe() === n - 2 && await page.inputValue('#adjust-qty') === '3' && await page.inputValue('#adjust-notes') === 'for the hall', 'what was typed for it stays', [n, wipe(), await page.inputValue('#adjust-qty')]);
  ok(await said() === 'What is in the form now is not booked yet. The booking before: Changes saved.', 'and the window says which one was booked', await said());
  await noDouble(); await use.click(); ok(await until(() => wipe() === n - 5), 'pressed again it is booked', [n, wipe()]); await settled(page); ok(await page.inputValue('#adjust-qty') === '1' && !await page.locator('#modal-alert').isVisible(), 'and the form is empty'); }
// The same form for the other button, without a change; and only the button with the plus
{ const n = wipe(); posts.length = 0; free = await hold(page, '**/api/inventory/consume'); await page.fill('#adjust-qty', '5'); await inWindow('#adjust-form', 'Consume stock').click(); await until(() => posts.length);
  await inWindow('#adjust-form', 'Refill').click(); await free(); ok(posts.join() === 'consume' && await page.inputValue('#adjust-qty') === '5' && await said() === 'What is in the form now is not booked yet. The booking before: Changes saved.', 'a "Refill" that was not sent is not forgotten', [posts, await said()]);
  await noDouble(); await inWindow('#adjust-form', 'Refill').click(); ok(await until(() => wipe() === n), 'pressed again it is booked', [n, wipe()]); await settled(page);
  posts.length = 0; free = await hold(page, '**/api/inventory/consume'); await inWindow('#adjust-form', 'Consume stock').click(); await until(() => posts.length); await page.locator('#adjust-form [data-step="1"]').click(); await free();
  ok(await page.inputValue('#adjust-qty') === '2', 'a number counted up meanwhile stays', await page.inputValue('#adjust-qty')); }
// A client created while the checkout is on its way: the page puts it in, which is no other booking
await show(page, dock.id); { const freeClient = await hold(page, '**/api/clients/quick-create'); free = await hold(page, '**/api/inventory/checkout'); posts.length = 0; await heard();
  await page.locator('#co-by').pressSequentially('Nina New'); await list.locator('[data-create]').waitFor(); await list.locator('[data-create]').click(); await inWindow('#co-form', 'Check Out').click(); await until(() => posts.length);
  const done = freeClient(); await until(() => page.inputValue('#co-client-id')); await free(); await done; did = await heard();
  ok(await page.inputValue('#co-by') === '' && did === 'Checked out successfully.', 'the form is empty after it', [await page.inputValue('#co-by'), did]); }
// What is typed for the maintenance stays when a checkout is answered meanwhile
await show(page, dock.id); await page.fill('#co-by', 'Quick'); free = await hold(page, '**/api/inventory/checkout'); await inWindow('#co-form', 'Check Out').click();
await page.click('#view-tab-maintenance-btn'); await page.fill('#maint-notes', 'loose plug'); await heard(); await free();
ok(await heard() === 'Checked out successfully.' && await page.inputValue('#maint-notes') === 'loose plug', 'a note typed for the maintenance stays when a checkout is answered');
await show(page, dock.id); await page.click('#view-tab-maintenance-btn'); await page.locator('#maint-notes').waitFor(); ok(await page.inputValue('#maint-notes') === '', 'and is gone when the item is opened again');
// Enter on the button right after typing
await show(page, wipes.id); { const n = wipe(), start = Date.now(); await page.focus('#adjust-notes'); await sendKeys(page, [['x', start]]); await inWindow('#adjust-form', 'Consume stock').focus(); await sendKeys(page, [['Enter', start + 250]]);
  await settled(page); ok(wipe() === n && await said() === 'Press Enter again to book.', 'an Enter held back on a button says so', [n, wipe(), await said()]); }

// A return and its way back: by the message, whose button can have the cursor while the window is open, after the window was closed,
// which loads the page anew, and after another item was opened
await show(page, dock.id); {
  const record = id => db('select CheckedInAt back, Notes notes from CheckoutRecords where Id=?', id)[0];
  const { id } = db('select Id id from CheckoutRecords where InventoryItemId=? and CheckedInAt is null and KitCheckoutId is null order by CheckedOutAt desc, Id desc', dock.id)[0];
  db("update CheckoutRecords set Notes='with its cable' where Id=?", id); await show(page, dock.id);
  const back = page.locator(`[onclick="handleCheckIn(${id}, false)"]`), undo = page.locator(`[data-undone="${id}"] [data-undo]`), all = page.locator('#active-checkouts-list button', { hasText: 'Show all' });
  const giveBack = async note => { if (await all.count()) await all.click(); if (note) await page.fill(`#ci-notes-${id}`, note); await noDouble(); await back.click(); await until(() => record(id).back); };
  const taken = press => until(async () => { if (await undo.and(page.locator(':enabled')).count()) await press().catch(() => {}); return !record(id).back; });
  await heard(); await giveBack('scratched'); await settled(page);
  ok(await heard() === 'Checked in successfully.' && record(id).notes === 'scratched' && await undo.count() === 1 && !await back.count(), 'a return says so, and has "Undo"', record(id));
  await page.screenshot({ path: shots + 'undo.png' });
  await toasts(page); await undo.focus(); ok(await undo.evaluate(el => el === document.activeElement), 'which can have the cursor while the window is open');
  await taken(async () => { await undo.focus(); await page.keyboard.press('Enter'); }); await settled(page);
  ok(!record(id).back && record(id).notes === 'with its cable' && await back.count() === 1 && await page.locator('#itemDetailModal.show').count() === 1, 'it is out again with the note from before, and the window shows it', record(id));
  let shown = await toasts(page); ok(shown.join() === `${dock.name}: Check-in undone.`, 'and a message says it', shown);
  // Its 8 seconds count on over the new page: here a minute more, for a slow computer
  await giveBack(); await settled(page); await page.evaluate(() => { const kept = JSON.parse(sessionStorage.getItem('it-undo')); sessionStorage.setItem('it-undo', JSON.stringify({ ...kept, until: kept.until + 60000 })); });
  await Promise.all([page.waitForEvent('load'), page.keyboard.press('Escape')]);
  await undo.waitFor(); await Promise.all([page.waitForEvent('load'), taken(() => undo.click({ timeout: 2000 }))]);
  ok(await until(async () => (await toasts(page)).includes(`${dock.name}: Check-in undone.`)) && !record(id).back && !await undo.count(), 'the window closed and the page loaded anew, it can still be undone', record(id));
  await show(page, dock.id); free = await hold(page, '**/api/inventory/checkin'); await giveBack(); await page.evaluate(id => openItemModal(id), wipes.id); await page.locator('#adjust-qty').waitFor(); await toasts(page); await free(); shown = await toasts(page);
  ok(await undo.count() === 1 && shown.length === 1 && shown[0].startsWith(`${dock.name}: Checked in.`), 'answered when another item is open, one message says it and has "Undo"', shown);
  await taken(() => undo.click({ timeout: 2000 })); await settled(page); ok(await text(page, '#modal-item-name') === wipes.name && !record(id).back, 'which leaves the open item alone');
}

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
ok(await page.inputValue('#co-qty') === '1' && await page.inputValue('#co-by') === client.name && await text(page, '#modal-alert') === '4006381: No item found.' && outOf(dock.id).length === n, 'a code scanned into the quantity leaves it as it was, books nothing and is named; the client scanned before is kept (#200)', [await page.inputValue('#co-qty'), await page.inputValue('#co-by'), await text(page, '#modal-alert')]);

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
// "Mark Lost" asks as the scan window does; "Cancel" books nothing
{
  const lent = await (await apiPost(page, '/api/inventory/checkout', { itemId: dock.id, checkedOutBy: 'Lost Asked', quantity: 1 })).json();
  await show(page, dock.id); const lose = page.locator(`button[onclick="handleMarkLost(${lent.id})"]`), isLost = () => db('select IsLost lost from CheckoutRecords where Id=?', lent.id)[0].lost, asked = [];
  page.once('dialog', d => { asked.push(d.message()); return d.dismiss(); }); await lose.click(); await settled(page); ok(asked.join() === 'Mark this item as lost?' && isLost() === 0, '"Mark Lost" asks first, and "Cancel" books nothing', asked);
  page.once('dialog', d => d.accept()); await lose.click(); ok(await until(() => isLost() === 1), 'after the yes it is lost'); await settled(page);
}

// A lost piece says since when, one of imported data without a day only who had it
for (const [who, day] of [['Lost Dated', '2026-01-03 10:00:00'], ['Lost Dayless', null]]) db("insert into CheckoutRecords(InventoryItemId,Quantity,CheckedOutBy,CheckedOutAt,CheckedInAt,IsLost) values(?,1,?,'2026-01-02 10:00:00',?,1)", plug.id, who, day);
await show(page, plug.id); const lostRow = who => page.locator('#lost-checkouts-list .il-out', { hasText: who }).locator('.il-out-say p').first().innerText();
ok(/lost .*2026/.test(await lostRow('Lost Dated')) && !/lost|-/.test(await lostRow('Lost Dayless')), 'a lost piece without a day shows none', [await lostRow('Lost Dated'), await lostRow('Lost Dayless')]);
db("delete from CheckoutRecords where CheckedOutBy like 'Lost Da%'");

// A phone, as Staff
const context = await browser.newContext({ baseURL: base, locale: 'en-US', viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }); await watchCalls(context); await holds(context);
// On the users tab of the settings "Edit" of an item is not that of a user
await page.goto('/Settings?tab=users'); await page.evaluate(id => openItemModal(id), wipes.id); await page.locator('#modal-content').waitFor(); await settled(page);
await page.click('#btn-switch-edit'); await page.locator('#editItemModal.show #edit-form').waitFor(); await settled(page);
ok(await page.inputValue('#edit-name') === wipes.name, 'over the users of the settings "Edit" opens the item', await page.inputValue('#edit-name'));
await page.goto('/Settings?tab=users'); await page.locator('.js-edit-user').first().click(); await page.locator('#editUserModal.show').waitFor(); await settled(page);
ok(await page.inputValue('#editUserId') !== '' && !await page.locator('#editItemModal').isVisible(), 'and the pencil of a user the user');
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
