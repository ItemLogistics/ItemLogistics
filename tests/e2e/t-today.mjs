// t-today.mjs <port>: "To do today" on the overview (#199, U4a; #197). Each action once: a return with and without a note, the
// release from check, both taken back by the row, the message and the keyboard (U8), "Refill" and "Send Out" into the item window.
// A double click books once; a row somebody else has booked says so and goes, and what was typed in the other rows stays; without a
// connection the row says so and works again after. A kit with two members is one row and comes back as a whole. Of 101 overdue
// rows Staff sees 100, and the link shows the item of the last. What is away for maintenance is not listed. A Viewer has no button.
// The rows are reached with the keys. Of two pieces with a serial number each message names the one it is about (#10).
import { open, ok, summary, addUsers, apiPost, watchCalls, watchToasts, toasts, settled, until, out, PASS, holds } from './lib.mjs'; import { DatabaseSync } from 'node:sqlite';
import { scanKeys, sendKeys } from './keys.mjs';
const port = +process.argv[2], O = out(port), DAY = 864e5;
const file = new URL(`./.data/${port}/inventory-dev.db`, import.meta.url).pathname;
const db = (sql, ...values) => { const d = new DatabaseSync(file, { timeout: 20000 }); try { const q = d.prepare(sql); return /^\s*select/i.test(sql) ? q.all(...values) : Number(q.run(...values).lastInsertRowid); } finally { d.close(); } };
const stamp = ms => new Date(ms).toISOString().replace('T', ' ').replace('Z', ''), ago = days => stamp(Date.now() - days * DAY - 36e5), day = days => stamp(Date.now() + days * DAY).slice(0, 10);

// Only the rows of this test: what the demo data has lent, short, dated or due is put right
for (const table of ['CheckRecords', 'CheckoutRecords', 'KitConsumableAllocations', 'KitCheckouts', 'MaintenanceVisits', 'MaintenanceSchedules']) db(`delete from ${table}`);
db('update InventoryItems set CheckedOutCount=0, LostCount=0, OutForMaintenanceCount=0 where ItemType=1'); db('update InventoryItems set MinimumQuantity=0, ExpiryDate=null');
db("update AppSettings set Value='true' where Key in ('module.kits.enabled','module.maintenance.enabled')");
const item = (Name, ItemType, Quantity, more = {}) => {
  const row = { Name, ItemType, Quantity, Location: 'Today Shelf', LocationRequired: 0, MinimumQuantity: 0, IsPublic: 0, IsMetadataMatched: 0, CreatedAt: ago(0), UpdatedAt: ago(0), CreatedByUserId: 1,
    ...(ItemType === 1 ? { CheckedOutCount: 0, LostCount: 0, OutForMaintenanceCount: 0 } : {}), ...(ItemType === 2 ? { AllowPartial: 0 } : {}), ...more };
  return db(`insert into InventoryItems (${Object.keys(row)}) values (${Object.keys(row).map(() => '?')})`, ...Object.values(row));
};
const lend = (id, days, { by = 'Anna Weber', quantity = 1, notes = null, kit = null } = {}) => {
  db('update InventoryItems set CheckedOutCount=CheckedOutCount+? where Id=?', quantity, id);
  return db('insert into CheckoutRecords (InventoryItemId,CheckedOutBy,Quantity,CheckedOutAt,IsLost,Notes,KitCheckoutId) values (?,?,?,?,0,?,?)', id, by, quantity, ago(days), notes, kit);
};
const lent = (name, days, more) => lend(item(name, 1, 5), days, more);
const plain = lent('Today Plain', 30, { notes: 'take care' }), noted = lent('Today Noted', 29, { notes: 'two keys' }), twice = lent('Today Twice', 28, { quantity: 2 });
const stale = lent('Today Stale', 27), typed = lent('Today Typed', 26), offline = lent('Today Offline', 25), byKey = lent('Today Key', 24), scanned = lent('Today Scanned', 23);
lent('Today Recent', 2);
const kit = item('Today Kit', 2, 0), parts = [item('Today Part A', 1, 3), item('Today Part B', 1, 3)];
for (const part of parts) db('insert into KitComponents (KitItemId,ComponentItemId,Quantity) values (?,?,1)', kit, part);
const kitOut = db("insert into KitCheckouts (KitItemId,CheckedOutBy,Quantity,CheckedOutAt,IsLost,NeedsReconciliation) values (?,'Anna Weber',1,?,0,0)", kit, ago(12));
for (const part of parts) lend(part, 12, { kit: kitOut });
const checked = lent('Today Checked', 3, { quantity: 2, by: 'In check: Today Returns' });
const returns = db("insert into Locations (Name) values ('Today Returns')"); db('insert into CheckPlaces (LocationId) values (?)', returns);
db('insert into CheckRecords (CheckoutRecordId,LocationId) values (?,?)', checked, returns);
item('Today Salve', 0, 4, { ExpiryDate: day(-3) }); item('Today Tape', 0, 1, { MinimumQuantity: 6 });
const saw = item('Today Saw', 1, 2), away = item('Today Away', 1, 1, { OutForMaintenanceCount: 1 });
for (const id of [saw, away]) db('insert into MaintenanceSchedules (InventoryItemId,LastMaintainedDate,IntervalValue,IntervalUnit,UpdatedAt) values (?,?,1,1,?)', id, day(-60), ago(0));
db('insert into MaintenanceVisits (InventoryItemId,Quantity,OutForMaintenanceAt) values (?,1,?)', away, ago(1));

const { browser, context, page } = await open(port, { locale: 'en-US', viewport: { width: 1360, height: 900 }, onContext: async c => { await watchCalls(c); await watchToasts(c); } }); await holds(context);
const errors = []; page.on('pageerror', e => errors.push(e.message));
const record = id => db('select CheckedInAt back, Notes notes from CheckoutRecords where Id=?', id)[0];
const row = (name, on = page) => on.locator('.il-job').filter({ has: on.locator('.il-open b', { hasText: new RegExp(`^${name}$`) }) });
const said = async name => (await row(name).innerText()).replace(/\s+/g, ' ').trim();
// What stands below the name
const told = name => row(name).locator('.il-open small').innerText();
const count = async (state, on = page) => Number(await on.locator(`#todo-list [data-fresh=${state}]`).innerText());
const figure = async () => Number(await page.locator('.il-sums a').last().locator('.il-num').innerText());
const button = (name, text, on = page) => row(name, on).getByRole('button', { name: `${text}: ${name}`, exact: true });
const focused = () => page.evaluate(() => document.activeElement.closest('.il-job')?.querySelector('.il-open b').textContent);
const title = page.locator('#itemDetailModal.show #modal-item-name'), inWindow = id => until(() => page.evaluate(id => document.activeElement.id === id, id));
// Escape counts only once the window has the cursor
const closed = async () => {
  await until(() => page.evaluate(() => !!document.activeElement.closest('.modal'))); await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.body.classList.contains('modal-open') && !document.querySelector('.modal.show'));
};

// "Undo" counts from a moment after it came in, so it is pressed until it works; not while its answer is on its way
const pressIt = (it, isDone) => until(async () => { if (await it.and(page.locator(':enabled')).count()) await it.click({ timeout: 2000 }).catch(() => {}); return isDone(); });
const pressUndo = (name, isDone) => pressIt(button(name, 'Undo'), isDone);
const UNDO = '**/api/inventory/checkin/undo';

// Keys at fixed times, gap ms apart, Enter `end` ms after the last one; done once the next key is later than these by more than 300 ms
const keysAt = async (code, gap, end = gap) => {
  const start = Date.now(), last = start + (code.length - 1) * gap + end;
  await sendKeys(page, [...[...code].map((key, i) => [key, start + i * gap]), ['Enter', last]]); await until(() => Date.now() > last + 400); await settled(page);
};

// ── What is listed ──
await page.goto('/'); await settled(page);
ok(await page.locator('h1').innerText() === 'To do today' && /^[A-Z][a-z]+day, [A-Z][a-z]+ \d+$/.test(await page.innerText('#day')), 'the day', await page.innerText('#day'));
ok((await page.locator('#todo h2').allInnerTexts()).join() === 'Overdue,In check,Expired or expiring soon,Maintenance due,Low Stock', 'every group');
ok(await row('Today Kit').count() === 1 && (await said('Today Kit')).includes('2 pieces') && !await row('Today Part A').count(), 'a kit with two members is one row', await said('Today Kit'));
ok(await row('Today Saw').count() === 1 && !await row('Today Away').count(), 'what is away for maintenance is not listed');
ok(await count('late') === 9 && await figure() === 12, 'the numbers', [await count('late'), await figure()]);
await page.screenshot({ path: O + 'today.png', fullPage: true });
// The lists beside it, and those in it that are read again, take the whole width of their column
for (const width of [1360, 820, 390]) {
  await page.setViewportSize({ width, height: 900 });
  const wide = await page.evaluate(() => { const list = document.querySelector('[data-fresh=side]'), beside = list.parentElement, cols = getComputedStyle(beside.parentElement).gridTemplateColumns.split(' ').map(parseFloat);
    return [list, beside].map(e => Math.round(e.getBoundingClientRect().width - cols.at(-1))); });
  ok(wide.every(more => Math.abs(more) <= 1), `the lists beside it have the width of their column at ${width} px`, wide);
}
await page.setViewportSize({ width: 1360, height: 900 });

// ── Returns ──
const place = () => row('Today Plain').evaluate(el => [...el.parentElement.children].indexOf(el)), before = await place();
await button('Today Plain', 'Check In').click(); await settled(page);
ok(record(plain).back && record(plain).notes === 'take care', 'a return without a note keeps the note of the checkout', record(plain));
ok(await told('Today Plain') === 'Checked in.' && await place() === before, 'the row says so and stays where it is', await said('Today Plain'));
ok(await count('late') === 8 && await figure() === 11 && !await row('Today Plain').getByRole('button', { name: /Check In/ }).count(), 'the numbers are read again', [await count('late'), await figure()]);
await button('Today Noted', 'Notes').click(); await keysAt('cable torn', 60, 400);
ok(await until(() => record(noted).back) && record(noted).notes === 'cable torn', 'a note, sent with Enter', record(noted)); await settled(page);
await button('Today Twice', 'Check In').dblclick(); await settled(page);
const times = db("select count(*) n from ActivityLogs where Action='CheckIn' and Details like '%Today Twice%'")[0].n;
ok(times === 1 && !await page.locator('.modal.show').count() && record(twice).back, 'a double click books once and opens nothing', times);

// ── Taken back ──
const undoOf = name => button(name, 'Undo'), message = name => page.locator('#toast-container [data-undone]', { hasText: name });
const undoneLines = name => db("select count(*) n from ActivityLogs where Action='CheckInUndone' and Details like ?", `%${name}%`)[0].n;
ok(await undoOf('Today Plain').count() === 1 && record(twice).back, 'a row that is done has "Undo", which the second click of the double click did not press');
const shownBefore = await count('late'); await toasts(page);
await pressUndo('Today Noted', () => !record(noted).back); await settled(page);
ok(!record(noted).back && record(noted).notes === 'two keys' && await count('late') === shownBefore + 1, 'undone it is out again, with the note from before the return', record(noted));
ok(await row('Today Noted').locator('.il-remark').inputValue() === 'cable torn' && await button('Today Noted', 'Check In').isEnabled(), 'the row is as it was, what was typed too', await said('Today Noted'));
const heard = await toasts(page); ok(heard.join() === 'Today Noted: Check-in undone.' && !await message('Today Noted').count(), 'a message says it, the one with "Undo" is gone', heard);
ok(await undoOf('Today Plain').count() === 1, 'the other rows that are done keep theirs');
await until(async () => { await button('Today Noted', 'Check In').click({ timeout: 2000 }).catch(() => {}); return record(noted).back; }); await settled(page);
ok(record(noted).notes === 'cable torn' && await message('Today Noted').count() === 1, 'returned again', record(noted));
// By the message, pressed twice; a click right after it came in still belongs to the return
await until(async () => { await message('Today Noted').locator('[data-undo]').dblclick({ timeout: 2000 }).catch(() => {}); return !record(noted).back; }); await settled(page);
ok(undoneLines('Today Noted') === 2 && await button('Today Noted', 'Check In').count() === 1 && record(noted).notes === 'two keys', 'the message undoes it as well, once', [undoneLines('Today Noted'), record(noted)]);
await until(async () => { await button('Today Noted', 'Check In').click({ timeout: 2000 }).catch(() => {}); return record(noted).back; }); await settled(page);
// The answer got lost: the row looks whether it is undone, and is as it was
await page.route(UNDO, async route => { await route.fetch(); await route.abort(); });
await pressUndo('Today Plain', () => !record(plain).back); await settled(page); await page.unroute(UNDO);
ok(!record(plain).back && await button('Today Plain', 'Check In').count() === 1 && !await row('Today Plain').locator('.il-wrong').count() && !await message('Today Plain').count(), 'the answer lost, the row shows that it is undone', await said('Today Plain'));
await until(async () => { await button('Today Plain', 'Check In').click({ timeout: 2000 }).catch(() => {}); return record(plain).back; }); await settled(page);
// Pressed in the message and in the row, and then without an answer: both say so, and both can be pressed again
let asked = 0, letGo; const held = new Promise(done => { letGo = done; });
await page.route(UNDO, async route => { asked++; await held; await route.abort(); });
const inMessage = message('Today Plain').locator('[data-undo]'); await toasts(page);
await pressIt(inMessage, () => asked); await pressIt(undoOf('Today Plain'), () => undoOf('Today Plain').isDisabled()); letGo();
await until(() => row('Today Plain').locator('.il-wrong').count()); await settled(page); const lost = await toasts(page);
ok(asked === 1 && lost.length === 1 && lost[0].startsWith('Today Plain: ') && await inMessage.isEnabled() && await undoOf('Today Plain').isEnabled() && record(plain).back, 'pressed at two places and refused, both can be pressed again', [asked, lost, await said('Today Plain')]);
await page.unroute(UNDO); await pressUndo('Today Plain', () => !record(plain).back); await settled(page); ok(await button('Today Plain', 'Check In').count() === 1, 'which undoes it');
await until(async () => { await button('Today Plain', 'Check In').click({ timeout: 2000 }).catch(() => {}); return record(plain).back; }); await settled(page);
// Too late: exactly this return, but 11 minutes ago, for the page as well. The row says so
const old = new Date(Math.floor(Date.now() / 1000) * 1000 - 11 * 6e4 + 123); db('update CheckoutRecords set CheckedInAt=? where Id=?', stamp(+old), twice);
await page.route(UNDO, route => route.continue({ postData: { ...route.request().postDataJSON(), checkedInAt: old.toISOString() } }));
await undoOf('Today Twice').click(); await until(() => row('Today Twice').locator('.il-wrong').count()); await settled(page); await page.unroute(UNDO);
ok((await said('Today Twice')).includes('This check-in can no longer be undone.') && record(twice).back, 'too late, and the row says so', await said('Today Twice'));

// ── Somebody else was faster ──
await button('Today Typed', 'Notes').click(); await row('Today Typed').locator('.il-remark').fill('half a note');
ok((await apiPost(page, '/api/inventory/checkin', { recordId: stale })).ok(), 'booked elsewhere');
await button('Today Stale', 'Check In').click(); await settled(page);
const toast = page.locator('#toast-container .toast', { hasText: 'Today Stale' }); await toast.waitFor();
ok((await toast.innerText()).includes('This item is already checked in.') && !await row('Today Stale').count(), 'the row says why and goes', await toast.innerText());
ok(await row('Today Typed').locator('.il-remark').inputValue() === 'half a note' && !record(typed).back, 'what was typed in another row stays');
ok(!await row('Today Plain').count(), 'the list was read anew');
const all5 = []; for (const state of ['late', 'check', 'exp', 'maint', 'low']) all5.push(await count(state));
ok(all5.join() === '5,1,1,1,1', 'and the numbers of its groups with it', all5);

// ── No connection ──
// The list was just drawn anew, and for a moment a click counts as the second one of a double click: so it is clicked until it works
const press = (name, done) => until(async () => { await button(name, 'Check In').click({ timeout: 2000 }).catch(() => {}); return done(); });
await context.setOffline(true); await press('Today Offline', () => row('Today Offline').locator('.il-wrong').count());
ok(await button('Today Offline', 'Check In').isEnabled() && !record(offline).back, 'without a connection the row says so and can be tried again', await row('Today Offline').locator('.il-wrong').innerText());
await context.setOffline(false); await press('Today Offline', () => record(offline).back); await settled(page);
ok(!await row('Today Offline').locator('.il-wrong').count() && await told('Today Offline') === 'Checked in.', 'and works once it is back');

// ── Keys ──
await page.goto('/'); await settled(page); const names = await page.locator('#todo .il-open b').allInnerTexts();
await page.locator('#todo .il-open').first().focus(); await page.keyboard.press('ArrowDown'); ok(await focused() === names[1], 'down', await focused());
await page.keyboard.press('End'); ok(await focused() === names.at(-1), 'through all groups to the last'); await page.keyboard.press('Home'); ok(await focused() === names[0], 'and the first');
await page.keyboard.press('Enter'); ok(await until(async () => await title.count() === 1 && await title.innerText() === names[0]), 'Enter opens the item');
await closed(); ok(await focused() === names[0], 'closed, the cursor is on its name again', await focused());
await button('Today Key', 'Check In').focus(); await page.keyboard.press('Enter'); await settled(page);
ok(record(byKey).back && await focused() === 'Today Key', 'booked with the key, the cursor is on the name', await focused());
// Once, and later than the moment in which it still belongs to the one before
const pressKey = async text => { const at = Date.now(); await until(() => Date.now() > at + 900); await button('Today Key', text).focus(); await page.keyboard.press('Enter'); };
await pressKey('Undo'); await until(() => !record(byKey).back); await settled(page);
ok(!record(byKey).back && await until(async () => await focused() === 'Today Key'), 'undone with the key, it is there again, with the cursor', await focused());
await pressKey('Check In'); await until(() => record(byKey).back); await settled(page);
await button('Today Scanned', 'Notes').click(); await scanKeys(page, '4006381333931'); await until(async () => await page.inputValue('#desk-q') === '4006381333931'); await settled(page);
ok(!record(scanned).back && !await row('Today Scanned').locator('.il-remark').inputValue(), 'a scan into the note books nothing and is no note');
const remark = row('Today Scanned').locator('.il-remark'), hint = async () => await row('Today Scanned').locator('.il-wrong').count() ? row('Today Scanned').locator('.il-wrong').innerText() : '';
for (const [code, gap] of [['4006381', 60], ['42', 8]]) {
  await remark.fill(''); await remark.focus(); await keysAt(code, gap);
  ok(!record(scanned).back && await hint() === 'Press Enter again to book.', `nor does ${code} with ${gap} ms per key, and the row says what to do`, [record(scanned), await hint()]);
}
// On a slow connection the note still takes keys after its Enter: they change nothing, and no hint stays on a row that is booked
await page.route('**/api/inventory/checkin', async route => { await new Promise(done => setTimeout(done, 1500)); await route.continue(); });
await remark.fill('by hand'); await page.keyboard.press('Enter'); await keysAt('99', 8);
ok(await until(() => record(scanned).back) && record(scanned).notes === 'by hand', 'which books', record(scanned)); await settled(page); await page.unroute('**/api/inventory/checkin');
ok(await until(async () => await told('Today Scanned') === 'Checked in. · by hand') && !await hint(), 'and an Enter while it is on its way leaves no hint', [await said('Today Scanned'), await hint()]);
await button('Today Typed', 'Notes').click(); await row('Today Typed').locator('.il-remark').fill('put away'); await page.keyboard.press('Escape');
await button('Today Typed', 'Check In').click(); ok(await until(() => record(typed).back) && record(typed).notes === null, 'a note that was put away is not sent', record(typed)); await settled(page);

// ── Check, refill, maintenance ──
await page.goto('/'); await settled(page);
await button('Today Checked', 'OK, back to stock').click(); await settled(page);
ok(record(checked).back && await told('Today Checked') === 'Back in stock.' && await count('check') === 0, 'released from check', await said('Today Checked'));
await page.screenshot({ path: O + 'today-undo.png' });
await toasts(page); await pressUndo('Today Checked', () => !record(checked).back); await settled(page);
ok(await count('check') === 1 && await button('Today Checked', 'OK, back to stock').count() === 1 && (await toasts(page)).join() === 'Today Checked: In check again.', 'and in check again', await said('Today Checked'));
await until(async () => { await button('Today Checked', 'OK, back to stock').click({ timeout: 2000 }).catch(() => {}); return record(checked).back; }); await settled(page);
await button('Today Tape', 'Refill').click(); ok(await inWindow('adjust-qty') && await title.innerText() === 'Today Tape', '"Refill" opens the item at its quantity'); await closed();
await button('Today Saw', 'Send Out').click(); ok(await inWindow('view-tab-maintenance-btn') && await page.locator('#view-pane-maintenance.active').count() === 1, '"Send Out" opens the maintenance of the item'); await closed();

// ── The lists beside it ──
ok((await page.locator('#co-rows .il-open b').allInnerTexts()).join() === 'Today Recent', 'what is not overdue stands under the other checkouts');
await page.fill('#avail-filter', 'today saw'); ok((await page.locator('#avail-rows .il-open b').allInnerTexts()).join() === 'Today Saw', 'the filter of what is available');
const free = page.locator('[data-fresh=free] a'), all = Number((await free.innerText()).match(/\d+$/)[0]); await free.click(); await page.waitForURL(/state=free/);
ok(await page.locator('#inv-tbody tr').count() === all, '"All" shows as many items as it says', all);

// ── Two pieces of one item (#10) ──
const twin = item('Today Twin', 1, 2), [first, second] = ['TW-A', 'TW-B'].map(serial => {
  const record = lend(twin, 40); db('update CheckoutRecords set UnitId=? where Id=?', db('insert into ItemUnits (InventoryItemId,SerialNumber,SerialKey,CreatedAt) values (?,?,?,?)', twin, serial, serial, ago(50)), record); return record;
});
await page.goto('/'); await settled(page); await toasts(page);
const piece = (text, serial) => page.locator('#todo').getByRole('button', { name: `${text}: Today Twin (S/N ${serial})`, exact: true });
ok((await row('Today Twin').locator('.il-open small').allInnerTexts()).map(text => text.split(' · ')[0]).join() === 'S/N TW-A,S/N TW-B', 'each row says which piece it is');
ok((await apiPost(page, '/api/inventory/checkin', { recordId: first })).ok(), 'the first one is booked elsewhere');
await piece('Check In', 'TW-A').click(); await until(async () => !await piece('Check In', 'TW-A').count()); await settled(page); const refusal = await toasts(page);
ok(refusal.join() === 'Today Twin (S/N TW-A): This item is already checked in.' && await piece('Check In', 'TW-B').count() === 1, 'refused, the message names the piece, whose row is gone; the other one is still there', refusal);
await until(async () => { await piece('Check In', 'TW-B').click({ timeout: 2000 }).catch(() => {}); return record(second).back; }); await settled(page);
ok(await row('Today Twin \\(S/N TW-B\\)').count() === 1 && await piece('Undo', 'TW-B').count() === 1 && (await toasts(page)).join().startsWith('Today Twin (S/N TW-B): Checked in.'), 'booked, the row, its "Undo" and the message name the piece');
await pressIt(piece('Undo', 'TW-B'), () => !record(second).back); await settled(page);
ok(await piece('Check In', 'TW-B').count() === 1 && (await told('Today Twin')).startsWith('S/N TW-B') && (await toasts(page)).join() === 'Today Twin (S/N TW-B): Check-in undone.', 'undone, the row is as it was', await said('Today Twin'));

// ── Two records in one check place, and a piece with a number that can only be on the older one (#11): the other one ends ──
const pair = item('Today Pair', 1, 2), [older, newer] = [[9, 'older note'], [5, 'newer note']].map(([days, notes]) => {
  const record = lend(pair, days, { by: 'In check: Today Returns', notes }); db('insert into CheckRecords (CheckoutRecordId,LocationId) values (?,?)', record, returns); return record;
});
db('insert into ItemUnits (InventoryItemId,SerialNumber,SerialKey,CreatedAt) values (?,?,?,?)', pair, 'PAIR-A', 'PAIR-A', ago(7));
await page.goto('/'); await settled(page); await toasts(page);
const notesOf = () => row('Today Pair').locator('.il-open i').allInnerTexts();
// Pressed once: the row stays, and its button works again after the booking
const olderRow = row('Today Pair').filter({ hasText: 'older note' });
await olderRow.getByRole('button', { name: 'OK, back to stock: Today Pair' }).click(); await until(() => record(newer).back); await settled(page);
ok(!record(older).back && record(newer).back && (await notesOf()).join() === 'older note' && !await row('Today Pair').getByRole('button', { name: /^Undo/ }).count(), 'the pressed row stays, as PAIR-A is on it, and the other one is gone', (await notesOf()).join());
ok((await toasts(page)).join().startsWith('Today Pair: Back in stock.'), 'the message says it');
await pressIt(page.locator(`#toast-container [data-undone="${newer}"] [data-undo]`), () => !record(newer).back); await settled(page);
ok(await until(async () => (await notesOf()).join() === 'older note,newer note') && record(newer).notes === 'newer note', 'undone, both are listed again with their notes', (await notesOf()).join());
// In the item window with a note: it goes on the one that ends, is used up, and undone that one has its own note again
const typedAt = page.locator(`#ci-notes-${older}`);    // a click just after the list was drawn anew does nothing, so it is repeated
await until(async () => { await olderRow.locator('.il-open').click({ timeout: 2000 }).catch(() => {}); return typedAt.isVisible(); }); await settled(page); await toasts(page); await typedAt.fill('cable replaced');
await page.locator(`[onclick="handleCheckIn(${older}, true)"]`).click(); await until(() => record(newer).back); await settled(page);
ok(record(newer).notes === 'cable replaced' && !record(older).back && record(older).notes === 'older note' && await typedAt.inputValue() === '', 'the note is on the one that ended, and no longer beside the other', [record(newer), record(older), await typedAt.inputValue()]);
await pressIt(page.locator(`#toast-container [data-undone="${newer}"] [data-undo]`), () => !record(newer).back); await settled(page);
ok(!record(newer).back && record(newer).notes === 'newer note' && record(older).notes === 'older note', 'undone, each has its own note', [record(newer), record(older)]);

// ── A phone ──
await page.setViewportSize({ width: 390, height: 844 }); await page.goto('/'); await settled(page);
ok(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth) <= 0, '390 px: nothing is wider than the screen');
const small = await page.locator('main :is(a, button, select, input):visible').evaluateAll(els => els.filter(el => el.getBoundingClientRect().height < 43.9).map(el => `${el.className}|${el.textContent.trim().slice(0, 20)}|${el.getBoundingClientRect().height}`));
ok(!small.length, '390 px: everything can be hit with a finger', small.slice(0, 5).join(' ; '));

// ── Staff, with more than fits (#197) ──
await addUsers(page, [['sam', 'Staff'], ['vic', 'Viewer']]);
for (const r of db('select Id, InventoryItemId i, Quantity q from CheckoutRecords where CheckedInAt is null and KitCheckoutId is null')) {
  db('update CheckoutRecords set CheckedInAt=? where Id=?', ago(0), r.Id); db('update InventoryItems set CheckedOutCount=CheckedOutCount-? where Id=?', r.q, r.i);
}
for (let i = 1; i <= 100; i++) lent(`Late ${i}`, 200 - i);
const signed = async name => {
  const own = await browser.newContext({ baseURL: `http://localhost:${port}`, locale: 'en-US', viewport: { width: 1360, height: 900 } }); await watchCalls(own); await holds(own);
  const p = await own.newPage(); p.on('pageerror', e => errors.push(`${name}: ${e.message}`)); await p.goto('/Auth/Login');
  await p.fill('input[name=username]', name); await p.fill('input[type=password]', PASS); await Promise.all([p.waitForNavigation(), p.locator('input[type=password]').press('Enter')]);
  await p.goto('/'); await settled(p); return p;
};
const sam = await signed('sam');
ok(await count('late', sam) === 101 && await sam.locator('#todo-list ul').first().locator('.il-job').count() === 100 && !await row('Today Kit', sam).count(), '101 are overdue, the oldest 100 are listed');
ok(!await sam.locator('#todo').getByRole('button', { name: /^(Refill|Send Out)/ }).count() && !await sam.locator('main a[href^="/Reports"]').count(), 'Staff has no button for what it may not do');
await sam.locator('.il-rest a').click(); await sam.waitForURL(/state=late/);
ok((await sam.locator('#inv-tbody .il-inv-title b').allInnerTexts()).includes('Today Kit'), 'the link to the rest shows the item of row 101');
db("update CheckoutRecords set CheckedOutAt=? where InventoryItemId in (select Id from InventoryItems where Name like 'Late %' and Name<>'Late 1')", ago(1));
await sam.goto('/'); await settled(sam); await button('Today Kit', 'Open kit', sam).click();
const kitWindow = sam.locator('#itemDetailModal.show'); await kitWindow.locator('#actions-kit').getByRole('button', { name: 'Check In' }).click();
const kitBack = () => db('select CheckedInAt back from KitCheckouts where Id=?', kitOut)[0].back && !db('select count(*) n from CheckoutRecords where KitCheckoutId=? and CheckedInAt is null', kitOut)[0].n;
ok(await until(kitBack), 'Staff opens the kit and checks it in with both members'); await settled(sam);

const vic = await signed('vic');
ok(await row('Late 1', vic).count() === 1 && await vic.locator('#todo h2').count() >= 4 && !await vic.locator('.il-act').count(), 'a Viewer sees the groups without a button');
ok(!await vic.locator('#avail-rows .il-btn').count() && await vic.locator('#avail-rows .il-line').count() > 0, 'nor one to check something out');

ok(!errors.length, 'no error on a page', errors.join(' ; '));
await browser.close(); summary();
