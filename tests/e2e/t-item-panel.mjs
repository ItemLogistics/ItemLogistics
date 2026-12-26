// t-item-panel.mjs <port>: an item beside the list of /Inventory (#199, U6). Going through 20 items with the arrows reads the last one
// and leaves one entry in the history; wide is an entry of its own, and "back" leads to the list. What is typed for an item is asked
// for before another one is shown. A booking and an edit show in the row, the chips and the panel without a reload, and a row that
// no longer fits the filter stays. The desk field filters the list, a scan does not. Delete by keyboard and on a phone, also refused;
// no button for Staff, no form for a Viewer. A phone has the list or the item. An item that is gone. Scans with the cursor in the
// quantity, the borrower and the notes; an item then a shelf label, a check place, a customer number, also while the item waits for
// "Discard". The widths from 1440 to 360 px in German, with one scroll area on a phone, and paper from a wide window.
import { open, ok, summary, until, settled, watchCalls, addUsers, dbFile, out, PASS, holds } from './lib.mjs'; import { scanKeys } from './keys.mjs'; import { DatabaseSync } from 'node:sqlite';
const port = +process.argv[2], shots = out(port), base = `http://localhost:${port}`;
const item1 = id => db('select Id id, Name name from InventoryItems where Id=?', id)[0];
const db = (sql, ...a) => { const d = new DatabaseSync(dbFile(port), { timeout: 20000 }); try { return d.prepare(sql).all(...a); } finally { d.close(); } };
const item = sku => db('select Id id, Name name from InventoryItems where SKU=?', sku)[0], stock = id => db('select Quantity q from InventoryItems where Id=?', id)[0].q;
const [dock, monitor, wipes, kit, tester] = ['DOCK-USBC', 'MON-27', 'FCW-100', 'KIT-WORK', 'TL-CABLE'].map(item);
const outOf = id => db('select CheckedOutBy who, ClientId client, Quantity q from CheckoutRecords where InventoryItemId=? and CheckedInAt is null order by Id', id);
const client = db("select Id id, trim(FirstName || ' ' || coalesce(LastName, '')) name from Clients order by Id limit 1")[0];
db("update Clients set Number='A-100' where Id=?", client.id);
db('update InventoryItems set Quantity=40 where Id=?', dock.id); db('update InventoryItems set Quantity=3, MinimumQuantity=5 where Id=?', wipes.id);
const extra = name => { db(`insert into InventoryItems (Name,Quantity,LocationRequired,MinimumQuantity,IsPublic,IsMetadataMatched,CreatedAt,UpdatedAt,CreatedByUserId,ItemType,CheckedOutCount,LostCount,OutForMaintenanceCount)
  values (?,1,0,0,0,0,'2026-01-01 00:00:00','2026-01-01 00:00:00',1,0,0,0,0)`, name); return { id: db('select Id id from InventoryItems where Name=?', name)[0].id, name }; };
const gone = ['Aa Gone 1', 'Aa Gone 2', 'Aa Gone 3', 'Aa Gone 4'].map(extra), total = db('select count(*) n from InventoryItems')[0].n;
db("insert into Locations (Name) values ('Check Corner')"); const corner = db("select Id id from Locations where Name='Check Corner'")[0].id; db('insert into CheckPlaces (LocationId) values (?)', corner);
const shelf = db("select Id id from Locations where Name='Shelf A1'")[0].id, label = id => 'LOC' + String(id).padStart(5, '0');

const { browser, page } = await open(port, { locale: 'en-US', viewport: { width: 1440, height: 900 }, onContext: watchCalls }); await holds(page.context());
// Every message of the page, also one that has gone again
await page.addInitScript(() => { window.__toasts = []; new MutationObserver(all => all.forEach(m => m.addedNodes.forEach(n => { if (n.matches?.('.toast')) __toasts.push(n.textContent.trim()); }))).observe(document, { childList: true, subtree: true }); });
const toasts = () => page.evaluate(() => __toasts.join()), missing = () => until(async () => await toasts() === 'Item not found.');
const errors = [], watch = p => { p.on('pageerror', e => errors.push(e.message)); return p; }; watch(page);
ok((await addUsers(page, [['sam', 'Staff'], ['vic', 'Viewer']])).every(said => said.includes('success=')), 'Staff and a Viewer are there');
const helpers = p => {
  const title = () => p.innerText('#modal-item-name'), row = one => p.locator(`#inv-tbody tr[data-item-id="${one.id}"]`), q = () => new URL(p.url()).search;
  return {
    title, row, q, panel: p.locator('#item-panel'),
    list: async (path = '/Inventory') => { await p.goto(path); await settled(p); await p.evaluate(() => { window.sameDocument = true; }); },
    same: () => p.evaluate(() => window.sameDocument === true), steps: () => p.evaluate(() => history.length),
    shown: async one => await until(async () => await title() === one.name && await p.locator('#modal-content').isVisible()) && (await settled(p), true),
    chosen: () => p.locator('#inv-tbody tr[aria-current]').evaluateAll(all => all.map(tr => +tr.dataset.itemId).join()),
    pick: async one => { if (!await row(one).isVisible()) await p.locator('#inv-pg-next').click(); await row(one).locator('.il-inv-name').click(); await settled(p); },
    available: async one => Number((await row(one).locator('.il-c-av b').innerText()).trim()),
    focused: () => p.evaluate(() => { const at = document.activeElement; return at.id || at.closest('tr')?.dataset.itemId || at.tagName; }),
  };
};
const { title, row, q, panel, list, same, steps, shown, chosen, pick, available, focused } = helpers(page);
const chip = name => page.locator('.il-chip').filter({ hasText: new RegExp(`^${name} \\d+$`) }), count = async name => Number((await chip(name).innerText()).match(/\d+$/)[0]);
const reads = []; page.on('request', r => { const m = r.url().match(/\/api\/inventory\/item\/(\d+)$/); if (m) reads.push(+m[1]); });

// ── Through the list ──
await page.goto('/Clients'); await list();
ok(await page.locator('#itemDetailModal').count() === 0 && (await panel.innerText()).trim() === 'Choose an item from the list.', 'the panel instead of the window, and nothing is chosen yet');
const ids = await page.locator('#inv-tbody tr').evaluateAll(all => all.map(tr => +tr.dataset.itemId)), entries = await steps();
await page.locator('.il-inv-name').first().focus();
// All in one go: the pauses between keys of a slow computer would read some on the way
await page.evaluate(() => { for (let i = 0; i < 20; i++) document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true })); });
ok(await chosen() === String(ids[20]) && await focused() === String(ids[20]), 'the arrows choose at once', await chosen());
await until(() => q() === '?item=' + ids[20]); await settled(page);
ok(reads.join() === String(ids[20]), '20 steps: only the item they end on is read', reads);
ok(await steps() === entries, 'and the history has no new entry', [entries, await steps()]);
await page.goBack(); await page.waitForURL('**/Clients'); await page.goForward(); await settled(page);
ok(q() === '?item=' + ids[20] && await until(async () => await chosen() === String(ids[20])) && await page.locator('#modal-content').isVisible(), 'one step back is the page before, and forward the item again', q());

// ── The answer for another item ──
await list(); { let go; const gate = new Promise(done => { go = done; });
  await page.route(`**/api/inventory/item/${monitor.id}`, async route => { const answer = await route.fetch(); await gate; await route.fulfill({ response: answer }); });
  await row(monitor).locator('.il-inv-name').click(); ok(await title() === monitor.name, 'the name is there before the item is read');
  await row(dock).locator('.il-inv-name').click(); await until(() => page.locator('#modal-content').isVisible()); go(); await settled(page);
  ok(await title() === dock.name && await chosen() === String(dock.id), 'an answer for the item before is dropped', await title()); await page.unroute(`**/api/inventory/item/${monitor.id}`); }

// ── Wide, and back ──
let before = await steps(); await page.click('#btn-item-wide');
ok(q() === '?open=' + dock.id && await steps() === before + 1 && !await page.locator('.il-inv-head').isVisible() && await row(monitor).isVisible(), 'wide is a step of its own, with a strip of the list', q());
await pick(monitor); await pick(tester); ok(q() === '?open=' + tester.id && await steps() === before + 1, 'another item is none', q());
await page.goBack(); await until(() => q().startsWith('?item=')); await settled(page);
ok(q() === '?item=' + tester.id && await title() === tester.name && await page.locator('.il-inv-head').isVisible() && await same(), 'back leads to the list, beside the item seen last', q());
await page.goForward(); await until(() => q().startsWith('?open=')); await settled(page); ok(await page.locator('.is-wide').count() === 1, 'and forward to the wide one', q());
await page.click('#btn-item-beside'); await until(async () => !await page.locator('.is-wide').count()); ok(q().startsWith('?item='), '"Show beside the list" as well', q());
await row(tester).locator('.il-inv-name').focus(); await page.keyboard.press('Enter'); ok(await until(() => page.locator('.is-wide').count()), 'Enter on the row that is shown already shows it wide');
await page.keyboard.press('Escape'); ok(await until(async () => !await page.locator('.is-wide').count()) && await until(async () => await focused() === String(tester.id)), 'Escape leads back to its row', await focused());
await list(`/Inventory?open=${dock.id}`); ok(q() === '?open=' + dock.id && await shown(dock) && await page.locator('.is-wide').count() === 1, 'the address of the scan window opens the item wide');
await page.locator('.il-inv-strip button').click(); ok(q() === '?item=' + dock.id && await row(dock).isVisible(), 'and its way back stays on the page', q());

// ── The item of the address on another page of the list ──
await list('/Inventory?item=' + ids.at(-1)); ok(ids.length > 50 && await shown(await item1(ids.at(-1))) && await row({ id: ids.at(-1) }).isVisible() && !await row({ id: ids[0] }).isVisible() && await chosen() === String(ids.at(-1)), 'the list turns to the page of its row', ids.length);

// ── Typed text ──
const line = page.locator('#item-typed'); await list(); await pick(dock); await page.fill('#co-notes', 'for the fair'); await row(monitor).locator('.il-inv-name').click();
ok(await line.isVisible() && await title() === dock.name && await chosen() === String(dock.id) && q() === '?item=' + dock.id, 'something is typed: another item asks first', await line.innerText());
await page.getByRole('button', { name: 'Keep editing' }).click(); ok(!await line.isVisible() && await focused() === 'co-notes' && await page.inputValue('#co-notes') === 'for the fair', '"Keep editing" leads back to it', await focused());
await row(dock).locator('.il-inv-name').click(); await settled(page); ok(!await line.isVisible() && await page.inputValue('#co-notes') === 'for the fair', 'the same item again asks nothing and keeps it');
await row(dock).locator('.il-inv-name').focus(); await page.keyboard.press('ArrowDown'); ok(await line.isVisible() && await title() === dock.name, 'the arrows ask too');
await page.getByRole('button', { name: 'Discard' }).click(); await until(async () => await title() !== dock.name); await settled(page);
ok(!await line.isVisible() && await page.locator('#co-notes').inputValue() === '', '"Discard" goes on', await title());
await pick(dock); await page.click('#btn-item-wide'); await page.fill('#co-by', 'Ri'); await page.goBack(); await until(() => q().startsWith('?item=')); ok(await page.inputValue('#co-by') === 'Ri' && await title() === dock.name, 'back to the list keeps it');
await page.fill('#co-by', ''); await pick(monitor); ok(await title() === monitor.name, 'emptied again it asks nothing');
await pick(dock); await page.fill('#co-notes', 'typed'); await row(monitor).locator('.il-inv-name').click(); await line.waitFor(); await page.fill('#co-notes', ''); ok(!await line.isVisible() && await title() === dock.name, 'emptied after the question, the question goes');
await page.fill('#co-by', 'Ina Booked'); await row(monitor).locator('.il-inv-name').click(); await line.waitFor(); await page.locator('#co-form button[type=submit]').click();
ok(await until(() => outOf(dock.id).some(r => r.who === 'Ina Booked')) && await until(async () => !await line.isVisible()) && await title() === dock.name && await page.inputValue('#co-by') === '', 'booked after the question, it goes as well');

// ── A booking ──
await list('/Inventory?state=low'); await pick(wipes); const low = await count('Low Stock'), all = await count('All');
await page.fill('#adjust-qty', '7'); await page.locator('#item-panel').getByRole('button', { name: 'Refill' }).click();
ok(await until(async () => await available(wipes) === 10) && await until(async () => await page.innerText('#modal-stat-qty') === '10') && await same(), 'a booking: the row and the panel show the new number, without a reload', await available(wipes));
ok(await until(async () => await count('Low Stock') === low - 1) && await count('All') === all, 'the chips have the new numbers', [low, await count('Low Stock')]);
ok(await chosen() === String(wipes.id) && !(await row(wipes).innerText()).includes('Low Stock'), 'a row that no longer fits the filter stays, marked as chosen');
await page.reload(); await settled(page); ok(await row(wipes).count() === 0 && await title() === wipes.name, 'until the list is asked for again; the item stays shown');
await list(); await pick(dock); const had = await available(dock); await page.fill('#co-by', 'Rita Beside'); await page.locator('#co-form button[type=submit]').click(); await row(monitor).locator('.il-inv-name').click();
ok(!await line.isVisible() && await until(async () => await available(dock) === had - 1) && await title() === monitor.name && outOf(dock.id).at(-1).who === 'Rita Beside', 'what is being booked does not keep anybody, and its row gets the new number');
// A return beside the list and its way back, with the item shown, and with another one
await list(); await pick(dock); for (const other of [null, monitor]) {
  const { id } = db("select Id id from CheckoutRecords where InventoryItemId=? and CheckedOutBy='Rita Beside'", dock.id)[0], open = () => outOf(dock.id).some(r => r.who === 'Rita Beside'), now = await available(dock), undo = page.locator(`[data-undone="${id}"] [data-undo]`);
  await page.locator(`[onclick="handleCheckIn(${id}, false)"]`).click(); await undo.waitFor(); await settled(page);
  ok(!open() && await until(async () => await available(dock) === now + 1), 'a return shows in the row, and its message has "Undo"', await available(dock)); if (other) await pick(other);
  await until(async () => { if (await undo.and(page.locator(':enabled')).count()) await undo.click({ timeout: 2000 }).catch(() => {}); return open(); }); await settled(page);
  ok(open() && await until(async () => await available(dock) === now) && await title() === (other ?? dock).name && await same(), `undone, the row shows it again without a reload${other ? ', and another item stays' : ''}`, [now, await available(dock)]);
  if (!other) ok(await page.locator(`[onclick="handleCheckIn(${id}, false)"]`).count() === 1, 'and the panel has the record again'); }
// A kit has the pieces of its parts
const part = db('select ComponentItemId id from KitComponents where KitItemId=? order by Id limit 1', kit.id)[0], parts = db('select ComponentItemId id from KitComponents where KitItemId=?', kit.id);
db('update InventoryItems set Quantity=Quantity+5 where Id in (select ComponentItemId from KitComponents where KitItemId=?)', kit.id); await list(); await pick(kit); const kits = await available(kit), one = await available(part);
await page.fill('#kit-co-by', 'Kit Person'); await page.locator('#kit-co-form button[type=submit]').click();
ok(await until(async () => await available(kit) === kits - 1) && await available(part) < one && parts.length > 1 && await same(), 'a kit goes out: its row and those of its parts', [kits, await available(kit), one, await available(part)]);

// ── Edit ──
await list(); await pick(wipes); await page.locator('#btn-switch-edit').focus(); await page.keyboard.press('Enter'); await page.locator('#editItemModal.show #edit-form').waitFor(); await settled(page);
await page.fill('#edit-name', 'Wipes, large'); await page.click('#edit-save-btn'); await page.locator('#editItemModal').waitFor({ state: 'hidden' });
ok(await until(async () => await title() === 'Wipes, large') && await until(async () => (await row(wipes).innerText()).includes('Wipes, large')) && await same(), 'saved: the row and the panel have the new name', await title());
ok(await until(async () => await focused() === 'btn-switch-edit'), 'and the cursor is on "Edit" again', await focused());
// Closed before the answer comes
await list(); await pick(wipes); await page.click('#btn-switch-edit'); await page.locator('#editItemModal.show #edit-form').waitFor(); await settled(page); { let go; const gate = new Promise(done => { go = done; });
  await page.route('**/api/inventory/edit', async route => { await gate; await route.continue(); }); await page.fill('#edit-name', 'Wipes, larger'); await page.click('#edit-save-btn');
  await page.click('#editItemModal .btn-close'); await page.locator('#editItemModal').waitFor({ state: 'hidden' }); await settled(page, { except: '/api/inventory/edit' }); const old = await title(); go();
  ok(old === 'Wipes, large' && await until(async () => await title() === 'Wipes, larger') && await until(async () => (await row(wipes).innerText()).includes('Wipes, larger')), 'the window closed before the answer: the row and the panel have the new name too', [old, await title()]);
  await page.unroute('**/api/inventory/edit'); db("update InventoryItems set Name='Wipes, large' where Id=?", wipes.id); }

// ── The desk field ──
const field = page.locator('#desk-q'), visible = () => page.locator('#inv-tbody tr:visible').count();
await list(); await pick(dock); await field.fill('cable'); await until(async () => await visible() < 20);
ok(!await page.locator('#desk-hits').isVisible() && await title() === dock.name && await row(dock).isHidden(), 'typed into the desk field the rows are filtered, no hits lie over them, and the item stays', await visible());
await field.press('Enter'); const first = page.locator('#inv-tbody tr:visible').first(); await until(async () => await chosen() === await first.getAttribute('data-item-id')); await settled(page);
ok((await title()).startsWith('Cable') && await visible() < 20, 'Enter opens the first row', await title());
await field.fill('cable'); await until(async () => await page.locator('[data-hit]').count() === 1); await page.keyboard.press('ArrowDown'); await page.keyboard.press('ArrowDown'); await until(async () => await chosen() === await page.locator('#inv-tbody tr:visible').nth(2).getAttribute('data-item-id'));
ok(await focused() === 'desk-q', 'the arrows go through the rows while the cursor stays in the field', await title()); await settled(page);
await page.keyboard.press('Escape'); ok(await field.inputValue() === '' && await until(async () => await visible() === Math.min(50, total)), 'Escape shows all rows again', await visible());
await field.fill('cable'); await until(async () => await visible() < 20); const some = await visible(); await page.evaluate(() => document.activeElement.blur());
// The filter waits 120 ms for the next key: nothing may come after the answer
const still = async () => { await settled(page); await page.waitForTimeout(400); return visible(); };
await scanKeys(page, 'MON-27'); ok(await shown(monitor) && await still() === some && await field.inputValue() === 'cable', 'a scan opens its item and leaves the search as it is', [await field.inputValue(), await visible()]);
await page.evaluate(() => document.activeElement.blur()); await scanKeys(page, 'XX-404'); ok(await until(() => page.locator('#desk-hits').isVisible()) && await still() === some, 'so does a code nobody knows', await visible());
await list(); const whole = await visible(); await scanKeys(page, 'DOCK-USBC'); ok(await shown(dock) && await still() === whole && await field.inputValue() === '', 'and without a search all rows stay', [whole, await visible()]);
await page.goto('/Inventory?q=cable'); await settled(page); ok(await field.inputValue() === 'cable', 'the search of the address is in the field');
await field.fill('monitor'); await Promise.all([page.waitForURL('**/Inventory?q=monitor'), field.press('Enter')]); ok(await row(monitor).count() === 1, 'another one asks the server, as it left out the other rows');
await field.fill(''); await Promise.all([page.waitForURL(u => u.search === ''), field.press('Enter')]); ok(await page.locator('#inv-tbody tr').count() === total, 'none asks for all of them');

// ── Gone ──
await list('/Inventory?item=99999'); ok(await missing() && q() === '' && (await panel.innerText()).trim() === 'Choose an item from the list.' && await visible() > 10, 'an item that is not there: said, and the list', q());
await list('/Inventory?open=99999'); ok(await missing() && q() === '' && !await page.locator('.is-wide').count(), 'the same for a wide one', q());
await list(); db('delete from InventoryItems where Id=?', gone[0].id); await row(gone[0]).locator('.il-inv-name').click();
ok(await until(async () => await row(gone[0]).count() === 0) && await missing() && await chosen() === '', 'deleted by somebody else meanwhile: its row goes too');

// ── Delete, by keyboard ──
const trash = page.locator('#btn-delete-item'), ask = page.locator('#deleteModal.show');
const byKeys = async () => { await trash.focus(); await page.keyboard.press('Enter'); await ask.waitFor(); await page.waitForFunction(() => document.activeElement.closest('#deleteModal')); };
await list(); await pick(gone[1]); await byKeys(); ok((await ask.innerText()).includes(gone[1].name), 'the window names the item');
await page.keyboard.press('Escape'); ok(await until(async () => await focused() === 'btn-delete-item') && await row(gone[1]).count() === 1, 'Escape keeps it, and the cursor is on the button again', await focused());
await byKeys(); await page.locator('#deleteForm button').focus(); await Promise.all([page.waitForEvent('load'), page.keyboard.press('Enter')]); await settled(page);
ok(!db('select Id from InventoryItems where Id=?', gone[1].id).length && await row(gone[1]).count() === 0 && !q().includes('item='), 'deleted: the list without it', q());
await list(); await pick(dock); await byKeys(); await page.locator('#deleteForm button').focus(); await Promise.all([page.waitForEvent('load'), page.keyboard.press('Enter')]); await settled(page);
const refused = p => p.locator('#main .alert-danger').first().innerText();
ok(/checked out/i.test(await refused(page)) && db('select Id from InventoryItems where Id=?', dock.id).length === 1, 'an item that is out cannot be deleted, and the list says why', await refused(page));

// ── Scans ──
const by = () => page.inputValue('#co-by'), records = () => outOf(dock.id).length, scanWindow = page.locator('#scannerModal.show'), alert = page.locator('#modal-alert');
const closeScan = async () => { await page.evaluate(() => bootstrap.Modal.getInstance(document.getElementById('scannerModal')).hide()); await page.locator('#scannerModal').waitFor({ state: 'hidden' }); };
for (const [name, value] of [['co-qty', '2'], ['co-notes', 'with care'], ['co-by', 'Ri']]) {
  await list(); await pick(dock); const n = records(); await page.fill('#' + name, value); await page.focus('#' + name); await scanKeys(page, 'A-100');
  ok(await until(async () => await by() === client.name) && await page.inputValue('#co-client-id') === String(client.id) && (name === 'co-by' || await page.inputValue('#' + name) === value) && records() === n, `a customer number scanned into ${name}: the client is in the form, the field is as it was, nothing is booked`, [await by(), await page.inputValue('#' + name)]);
  await list(); await pick(dock); await page.focus('#' + name); await scanKeys(page, 'MON-27'); ok(await shown(monitor) && records() === n, `an item scanned into ${name} is shown instead`, await title());
}
await list(); await pick(dock); await page.fill('#co-qty', '3'); await page.focus('#co-qty'); await scanKeys(page, '4006381');
ok(await until(async () => await alert.isVisible() && (await alert.innerText()).includes('4006381: No item found.')) && await page.inputValue('#co-qty') === '3', 'a code nobody knows in the quantity is said in the panel', await alert.innerText());
await page.focus('#co-by'); await scanKeys(page, '4006381'); ok(await until(async () => await by() === '4006381') && await page.locator('#co-client-id').inputValue() === '', 'in the field of the borrower it stays, and clients are searched for it', await by());
await page.focus('#co-notes'); await scanKeys(page, 'MON-27'); ok(await until(() => line.isVisible()) && await title() === dock.name, 'an item scanned over typed text asks first', await title());
await page.click('#item-discard'); ok(await shown(monitor), 'and is shown after "Discard"');
// What is scanned after an item that waits is for that one, not for the one that is still shown
await list(); await pick(dock); await page.fill('#co-by', 'Hans'); await page.evaluate(() => document.activeElement.blur()); await scanKeys(page, 'MON-27'); await line.waitFor(); await scanKeys(page, 'A-100'); await settled(page);
ok(await title() === dock.name && await by() === 'Hans' && await line.isVisible(), 'a customer number while an item waits: the form that is shown stays as it is', [await title(), await by()]);
await page.click('#item-discard'); ok(await shown(monitor) && await until(async () => await by() === client.name), 'and after "Discard" the client is in the form of the one that waited', await by());
await list(); await pick(dock); await page.fill('#co-by', 'Hans'); await page.evaluate(() => document.activeElement.blur()); await scanKeys(page, 'TL-CABLE'); await line.waitFor(); await scanKeys(page, label(shelf)); await scanWindow.waitFor(); await settled(page);
ok((await page.locator('#scan-location').innerText()).includes(tester.name) && !(await page.locator('#scan-location').innerText()).includes(dock.name), 'the label of a shelf as well', await page.locator('#scan-location').innerText()); await closeScan();
// The label scanned after an item is for that item
await list(); await scanKeys(page, 'TL-CABLE'); await shown(tester); await scanKeys(page, label(shelf)); await scanWindow.waitFor(); await settled(page);
const card = page.locator('#scan-location'); ok((await card.innerText()).includes(tester.name) && (await card.locator('[data-move]').innerText()).includes('Move to Shelf A1'), 'an item, then the label of a shelf: it can be moved there', await card.innerText());
await card.locator('[data-move]').click(); ok(await until(() => db('select Location l from InventoryItems where Id=?', tester.id)[0].l === 'Shelf A1'), 'and is'); await settled(page); await Promise.all([page.waitForEvent('load'), closeScan()]); await settled(page);
await list(); await scanKeys(page, 'MON-27'); await shown(monitor); await page.fill('#co-by', 'Checked Person'); await page.locator('#co-form button[type=submit]').click(); await until(() => outOf(monitor.id).some(r => r.who === 'Checked Person')); await settled(page);
db("delete from CheckoutRecords where InventoryItemId=? and CheckedInAt is null and CheckedOutBy<>'Checked Person'", monitor.id); db('update InventoryItems set CheckedOutCount=1 where Id=?', monitor.id);
await list(); await scanKeys(page, 'MON-27'); await shown(monitor); await scanKeys(page, label(corner)); await scanWindow.waitFor(); await settled(page);
ok((await card.innerText()).includes('Return from Checked Person, then into check'), 'an item, then the label of a check place: it can go into check', await card.innerText());
await card.locator('[data-check]').click(); ok(await until(() => db('select count(*) n from CheckRecords')[0].n === 1), 'and does'); await settled(page); await Promise.all([page.waitForEvent('load'), page.keyboard.press('Escape')]); ok(true, 'its button is gone with the cursor, and Escape still closes the window'); await settled(page);
await list(); await scanKeys(page, 'MON-27'); await shown(monitor); await scanKeys(page, label(shelf)); await scanWindow.waitFor(); await settled(page);
ok((await card.locator('[data-check]').innerText()).includes('Check finished.'), 'an item in check, then a shelf: back to stock', await card.innerText()); await card.locator('[data-check]').click(); ok(await until(() => !outOf(monitor.id).length), 'with as many steps as before'); await settled(page);
await Promise.all([page.waitForEvent('load'), closeScan()]); await settled(page);
// An item, then a customer number: used for that client
await list(); await scanKeys(page, 'FCW-100'); await until(async () => await title() === 'Wipes, large'); await settled(page); await scanKeys(page, 'A-100');
ok(await until(async () => (await page.innerText('#adjust-for')).includes(client.name)), 'a consumable, then a customer number: "For" the client', await page.innerText('#adjust-for')); const left = stock(wipes.id);
await page.fill('#adjust-qty', '2'); await page.locator('#adjust-form button[type=submit]').click(); ok(await until(() => stock(wipes.id) === left - 2) && await until(async () => (await alert.innerText()).includes(`Consumed 2 units for ${client.name}.`)), 'used for the client, and said so', await alert.innerText());
await page.goto('/Clients?open=' + client.id); await settled(page); ok(await until(async () => (await page.locator('#clientViewModal.show').innerText()).includes('Wipes, large')), 'the history of the client shows it');

// ── Staff and a Viewer; a phone ──
const signed = async (name, more = {}) => { const context = await browser.newContext({ baseURL: base, locale: 'en-US', viewport: { width: 1440, height: 900 }, ...more }); await watchCalls(context); await holds(context); const p = watch(await context.newPage());
  await p.goto('/Auth/Login'); await p.locator('input[type=text],input:not([type])').first().fill(name); await p.locator('input[type=password]').first().fill(PASS); await Promise.all([p.waitForNavigation(), p.locator('input[type=password]').first().press('Enter')]); return p; };
for (const name of ['sam', 'vic']) { const p = await signed(name), his = helpers(p); await his.list(); await his.pick(dock); await his.shown(dock);
  ok(await p.locator('#btn-delete-item, #btn-switch-edit').filter({ visible: true }).count() === 0 && await p.locator('#co-form').count() === (name === 'sam' ? 1 : 0) && await p.locator('#btn-item-wide').isVisible(), `${name === 'sam' ? 'Staff books, but has neither "Edit" nor "Delete"' : 'a Viewer sees the item and no form'}`);
  if (name === 'vic') { await p.evaluate(() => document.activeElement.blur()); await scanKeys(p, 'MON-27'); ok(await his.shown(monitor), 'and opens one with a scan'); } await p.context().close(); }
const phone = await signed('testadmin', { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }), on = helpers(phone);
await on.list(); await on.row(dock).scrollIntoViewIfNeeded(); await on.row(dock).locator('.il-inv-name').tap(); await on.shown(dock);
ok(on.q() === '?open=' + dock.id && !await phone.locator('.il-inv').isVisible() && await phone.evaluate(() => !document.activeElement.matches('input, textarea') && document.documentElement.scrollWidth <= innerWidth), 'phone: the item in place of the list, and no field takes the cursor', on.q());
const small = await phone.locator('#item-panel :is(.btn, input:not([type=hidden]), .nav-link):visible').evaluateAll(els => els.filter(el => !el.matches('.btn-link:not(.il-item-back *)') && el.getBoundingClientRect().height < (el.matches('.il-step input') ? 41.9 : 43.9)).map(el => el.id || el.className));
ok(!small.length, 'phone: everything can be hit with a finger', small); await phone.screenshot({ path: shots + 'phone.png' });
await phone.getByRole('button', { name: 'Back to the list' }).filter({ visible: true }).tap(); ok(await until(() => phone.locator('.il-inv').isVisible()) && on.q() === '' && !await on.panel.isVisible() && await on.row(dock).evaluate(el => { const r = el.getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight; }), 'phone: back to the list, with the row in sight', on.q());
await on.row(dock).locator('.il-inv-name').tap(); await on.shown(dock); await phone.fill('#co-notes', 'typed'); await phone.goBack(); await until(() => phone.locator('.il-inv').isVisible());
await on.row(monitor).locator('.il-inv-name').tap(); ok(await until(() => phone.locator('#item-typed').isVisible()) && await on.title() === dock.name, 'phone: typed text is asked for there as well'); await phone.locator('#item-discard').tap(); ok(await on.shown(monitor) && on.q() === '?open=' + monitor.id, 'phone: and the other item after "Discard"', on.q());
const risk = async one => { await on.list(); await on.row(one).locator('.il-inv-name').tap(); await on.shown(one); await phone.locator('#btn-delete-item').tap(); await phone.locator('#deleteModal.show').waitFor(); };
await risk(dock); await Promise.all([phone.waitForEvent('load'), phone.locator('#deleteForm button').tap()]); await settled(phone); ok(/checked out/i.test(await refused(phone)) && db('select Id from InventoryItems where Id=?', dock.id).length === 1, 'phone: a refused delete says why', await refused(phone));
await risk(gone[2]); await Promise.all([phone.waitForEvent('load'), phone.locator('#deleteForm button').tap()]); await settled(phone); ok(!db('select Id from InventoryItems where Id=?', gone[2].id).length && await phone.locator('.il-inv').isVisible(), 'phone: deleted, and the list');
await phone.context().close();

// ── Widths in German, and paper ──
const german = await signed('testadmin', { locale: 'de-DE' }), his = helpers(german);
// The bar of the way back and the tabs, which scroll, go to the edge of a phone on purpose
const wider = () => german.evaluate(() => ['html', '#content-wrapper', '.il-inv-rows', innerWidth < 900 ? 'body' : '#item-panel'].map(s => document.querySelector(s)).filter(el => el.checkVisibility() && el.scrollWidth > el.clientWidth + 1).map(el => el.id || el.className || el.tagName)
  .concat([...document.querySelectorAll('#item-panel :is(h2, .btn, input, select, label)')].filter(el => el.checkVisibility({ visibilityProperty: true }) && !el.matches('.visually-hidden, [type=hidden]') && el.getBoundingClientRect().right > el.closest('#item-panel').getBoundingClientRect().right + 1).map(el => el.id || el.textContent.trim())));
for (const [width, height] of [[1440, 900], [1200, 800], [1024, 768], [900, 700], [390, 844], [360, 740]]) {
  await german.setViewportSize({ width, height }); await his.list(); const bad = [], areas = () => german.evaluate(() => document.documentElement.scrollHeight - innerHeight);
  if (await areas() > 0) bad.push(`list: ${await areas()} px more`);
  for (const one of [dock, wipes, kit]) for (const how of ['item', 'open']) {
    if (how === 'item' && width < 900) continue;
    await his.list(`/Inventory?${how}=${one.id}`); await german.locator('#item-panel #modal-content').waitFor(); await settled(german);
    bad.push(...(await wider()).map(what => `${how} ${one.name}: ${what}`)); if (await areas() > 0) bad.push(`${how} ${one.name}: ${await areas()} px more`);
    if (one === dock && (width === 1024 || width === 360)) await german.screenshot({ path: `${shots}german-${how}-${width}.png` });
  }
  ok(!bad.length && await german.evaluate(() => document.documentElement.lang === 'de'), `German, ${width} px: nothing is cut off or stands out, and the page has one scroll area`, bad);
}
await german.setViewportSize({ width: 1440, height: 900 }); await his.list('/Inventory?item=' + dock.id); await german.locator('#item-panel #modal-content').waitFor(); const count1 = db('select count(*) n from InventoryItems')[0].n;
await german.emulateMedia({ media: 'print' }); await german.evaluate(() => window.dispatchEvent(new Event('beforeprint')));
ok(await german.locator('#inv-tbody tr:visible').count() === count1 && !await his.panel.isVisible() && await german.evaluate(() => { const list = document.querySelector('.il-inv-rows'); return list.scrollHeight <= list.clientHeight + 1; }), 'paper from a wide window with an item shown: the whole list and no item');
await german.context().close();

ok(!errors.length, 'no script errors', errors.join(' | ')); await browser.close(); summary();
