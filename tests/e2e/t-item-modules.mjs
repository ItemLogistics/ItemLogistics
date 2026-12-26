// t-item-modules.mjs <port>: what the parts of the modules do in the item window and in the edit window, beside what t-item-parts and
// t-kits do (#336): a kit with a part that is short goes out with what is there, only after "Proceed with available"; what came back of
// it is counted with the buttons; a safety sheet is looked up by a name that PubChem does not know, attached under one that it
// suggests, and warned of; a tool goes to a vendor out of the list; the next service is told while the schedule is typed. PubChem is
// played by the test. What is booked is read from the database.
import { open, ok, summary, dbFile, settled, until, watchCalls } from './lib.mjs';
import { DatabaseSync } from 'node:sqlite';

const port = +process.argv[2];
const db = (sql, ...args) => {
  const d = new DatabaseSync(dbFile(port), { timeout: 20000 });
  try { return d.prepare(sql).all(...args); } finally { d.close(); }
};
const set = (key, value) => db("insert or replace into AppSettings(Key,Value,UpdatedAt) values(?,?,'2026-01-01 00:00:00')", key, value);
for (const name of ['kits', 'kits.reconcile', 'maintenance', 'sds']) set(name.includes('.') ? `module.${name}` : `module.${name}.enabled`, 'true');
set('module.kits.reconcile.mode', 'remain');

const { browser, page } = await open(port, { locale: 'en-US', viewport: { width: 1300, height: 950 }, onContext: watchCalls }), errors = [];
page.on('pageerror', e => errors.push(e.message));
await page.goto('/Inventory');
const make = (name, itemType, quantity, more = {}) => page.evaluate(async body => (await (await apiSend('/api/inventory/create', body)).json()).id, { name, itemType, quantity, minimumQuantity: 0, ...more });
const drill = await make('M-Drill', 'Reusable', 3), tape = await make('M-Tape', 'Consumable', 2), kit = await make('M-Case', 'Kit', 1);
await page.evaluate(async ([kit, tape]) => { await apiSend('/api/inventory/kit/link', { kitId: kit, componentItemId: tape, quantity: 4 }); await apiSend('/api/vendors/quick-create', { name: 'M-Works <b>' }); }, [kit, tape]);
db('update InventoryItems set AllowPartial=1 where Id=?', kit);
const show = async id => { await page.goto('/Inventory?open=' + id); await page.locator('#item-panel:not(.is-empty) #modal-content').waitFor(); await settled(page); return page.locator('#item-panel'); };
const edit = async id => { await page.goto('/Inventory'); await page.evaluate(id => { openEditModal(id); }, id); await page.locator('#edit-form').waitFor(); await settled(page); return page.locator('#editItemModal'); };
const tab = async (win, name) => { await win.locator(`[data-bs-toggle=tab][id$="-tab-${name}-btn"]`).click(); await win.locator(`.tab-pane.active[id$="-pane-${name}"]`).waitFor(); };

// ── A kit with less than it needs ──
const left = () => db('select Quantity q from InventoryItems where Id=?', tape)[0].q, out = () => db('select Id id, CheckedInAt back from KitCheckouts where KitItemId=?', kit);
let win = await show(kit); const short = win.locator('#kit-shortage');
await win.locator('#kit-co-by').fill('Sam'); await win.locator('#kit-co-form button[type=submit]').click(); await short.waitFor();
ok(/M-Tape: need 4, 2 available/.test(await short.innerText()) && out().length === 0, 'what is short is named, nothing is booked', await short.innerText());
await win.locator('#kit-partial-no').click(); await settled(page); ok(!await short.isVisible() && out().length === 0, 'Cancel books nothing');
const refused = await page.evaluate(() => performance.now()); await page.waitForFunction(at => performance.now() > at + 600, refused);    // sooner it can be the second click of a double click
await win.locator('#kit-co-form button[type=submit]').click(); await win.locator('#kit-partial-go').click();
ok(await until(() => out().length === 1) && left() === 0, 'it goes out with what is there', left()); await settled(page);

// ── What came back of it ──
await win.locator('button[onclick^="handleKitCheckin("]').click(); const count = page.locator('#kit-recon-modal.show'), field = count.locator('.kit-recon-input'), step = n => count.locator('.input-group button').nth(n).click();
await count.waitFor(); ok((await count.innerText()).includes('How many came back unused?') && (await count.innerText()).includes('2 went out'), 'what came back is asked for', await count.innerText());
await step(0); const least = await field.inputValue(); for (let i = 0; i < 4; i++) await step(1); const most = await field.inputValue(); await step(0);
ok(least === '0' && most === '2' && await field.inputValue() === '1', 'not below none, not above what went out', [least, most]);
await count.locator('#kit-recon-confirm').click(); ok(await until(() => out()[0].back !== null) && left() === 1, 'one is back in stock', left()); await settled(page);
ok(await until(async () => await page.locator('#kit-recon-modal').count() === 0), 'the window is gone');

// ── Safety data ──
let asked = [];
await page.route('**/api/sds/lookup?*', async route => {
  const name = new URL(route.request().url()).searchParams.get('name'); asked.push(name);
  if (name !== 'propan-2-one <x>') return route.fulfill({ json: { success: false, error: `No exact chemical match for "${name}".`, suggestions: ['propan-2-one <x>', 'acetal'] } });
  db("insert into SafetyDataSheets(InventoryItemId,Source,ChemicalName,SignalWord,Pictograms,HazardStatements,FetchedAt) values(?,'pubchem',?,'Danger','Flammable; Irritant','H225 & more','2026-01-01 00:00:00')", tape, name);
  const sheets = await (await page.request.get('/api/sds/item/' + tape)).json(); return route.fulfill({ json: { success: true, sheets } });
});
win = await edit(tape); await tab(win, 'safety'); const status = win.locator('#edit-sds-status'), sheets = win.locator('#edit-sds-result');
ok(await win.locator('#edit-sds-name').inputValue() === 'M-Tape' && (await sheets.innerText()).trim() === 'No SDS attached yet.', 'the name of the item is there to look up, no sheet yet');
await win.locator('#edit-sds-name').fill('aceton'); await win.locator('#edit-sds-lookup-btn').click(); await status.locator('button').first().waitFor();
ok((await status.innerText()).includes('Did you mean:') && await status.locator('button').count() === 2, 'names that are near', await status.innerText());
await status.locator('button').first().click(); await status.locator('.text-success').waitFor(); await settled(page);
ok(asked.join() === 'aceton,propan-2-one <x>' && await win.locator('#edit-sds-name').inputValue() === 'propan-2-one <x>', 'one is taken with a click', asked);
ok(/propan-2-one <x>/.test(await sheets.innerText()) && (await sheets.innerText()).includes('H225 & more'), 'its sheet is attached', await sheets.innerText());
win = await show(tape); const hazard = win.locator('#modal-hazard-banner'); await hazard.waitFor();
ok((await hazard.innerText()).trim() === 'Danger' && await hazard.locator('img').count() === 2, 'the item window warns of it', await hazard.innerText());
await tab(win, 'safety'); await win.locator('button[onclick="viewSds()"]').click(); await page.locator('#sdsInfoModal.show').waitFor(); ok((await page.locator('#sds-info-body').innerText()).includes('H225 & more'), 'and shows the sheet');

// ── Maintenance ──
win = await show(drill); await tab(win, 'maintenance'); await win.locator('#maint-vendor-input').fill('m-w'); const vendor = win.locator('#maint-vendor-dd .client-row', { hasText: 'M-Works' }).first(); await vendor.waitFor();
await vendor.click(); ok(await win.locator('#maint-vendor-input').inputValue() === 'M-Works <b>' && !await win.locator('#maint-vendor-dd').isVisible(), 'a vendor is chosen from the list');
await win.locator('#maint-qty').fill('2'); await win.locator('#maint-notes').fill('noisy'); await win.locator('button[onclick="handleMaintenanceOut()"]').click();
const visit = () => db('select r.Quantity q, r.Notes notes, v.Name vendor from MaintenanceVisits r left join Vendors v on v.Id=r.VendorId where r.InventoryItemId=?', drill)[0];
ok(await until(() => visit()) && visit().q === 2 && visit().notes === 'noisy' && visit().vendor === 'M-Works <b>', 'and the tool goes there', visit()); await settled(page);
await tab(win, 'maintenance'); ok(/Out for maintenance to M-Works <b>\s+x2/.test(await win.locator('#modal-maintenance-actions').innerText()), 'the window says where it is', await win.locator('#modal-maintenance-actions').innerText());
win = await edit(drill); await tab(win, 'maintenance'); const next = win.locator('#edit-maint-next');
await win.locator('#edit-maint-last').fill('2026-01-15'); await win.locator('#edit-maint-interval').fill('2'); ok(await next.innerText() === 'Next due: Mar 15, 2026', 'the next service is told while it is typed', await next.innerText());
await win.locator('#edit-maint-unit').selectOption('0'); ok(await next.innerText() === 'Next due: Jan 17, 2026', 'in days', await next.innerText());
await win.locator('#edit-maint-save-btn').click(); await win.locator('#edit-maint-status .text-success').waitFor(); await settled(page);
win = await show(drill); await tab(win, 'maintenance'); ok(await win.locator('#modal-maint-last').innerText() === 'Jan 15, 2026' && (await win.locator('#modal-maint-next').innerText()).startsWith('Overdue'), 'and shown in the item window', await win.locator('#modal-maint-next').innerText());

ok(errors.length === 0, 'no script error', errors.join(' | '));
await browser.close(); summary();
