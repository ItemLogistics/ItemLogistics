// t-typed.mjs <port>: what is typed into a field and cannot be meant (#392). A quantity that is empty, unreadable, 0 or a decimal number books
// nothing at any place that books by a script, and the page says why: the view of an item, the count and the members of a kit, maintenance,
// the scan window with its short form, the Terminal, its list "Scan several" and the count in the reports. The 1 that is in the field from the
// start books one piece. A date that is typed incompletely keeps the one on file: the expiry date, the purchase date, the last maintenance and
// the date of birth. And each field for a number has a name for a screen reader. What is booked is read from the database.
import { open, ok, summary, dbFile, settled, until, watchCalls } from './lib.mjs';
import { openDb } from './db.mjs';

const port = +process.argv[2], SAYS = 'Enter the quantity as a whole number.';
const db = (sql, ...args) => { const d = openDb(dbFile(port)); try { return d.prepare(sql).all(...args); } finally { d.close(); } };
const set = (key, value) => db("insert or replace into AppSettings(Key,Value,UpdatedAt) values(?,?,'2026-01-01 00:00:00')", key, value);
for (const name of ['kits.enabled', 'kits.reconcile', 'maintenance.enabled', 'cost.enabled', 'reports.enabled']) set('module.' + name, 'true');
set('module.kits.reconcile.mode', 'remain');

const { browser, page } = await open(port, { locale: 'en-US', viewport: { width: 1300, height: 1000 }, onContext: watchCalls }), errors = [];
page.on('pageerror', e => errors.push(e.message));
const sent = []; page.on('request', r => { if (r.method() !== 'GET') sent.push(new URL(r.url()).pathname); });
await page.goto('/Inventory');
const post = (path, body) => page.evaluate(async ([path, body]) => { const text = await (await apiSend(path, body)).text(); return text ? JSON.parse(text) : null; }, [path, body]);
const make = async (name, itemType, quantity, more = {}) => (await post('/api/inventory/create', { name, itemType, quantity, minimumQuantity: 0, ...more })).id;
const drill = await make('W-Drill', 'Reusable', 20, { sku: 'W-DRL' }), tape = await make('W-Tape', 'Consumable', 50, { sku: 'W-TPE', expiryDate: '2031-03-24' }), kit = await make('W-Case', 'Kit', 1, { sku: 'W-KIT' });
await post('/api/inventory/kit/link', { kitId: kit, componentItemId: tape, quantity: 2 });
const client = (await post('/api/clients', { firstName: 'W-Anna', dateOfBirth: '1980-01-31' })).id;
await post('/api/cost/item/' + tape, { unitCost: 5, purchaseDate: '2025-06-15', usefulLifeMonths: null });
await post('/api/inventory/maintenance/schedule', { itemId: drill, lastMaintainedDate: '2026-01-15', intervalValue: 2, intervalUnit: 1, notes: null });

const text = async at => (await page.locator(at).innerText()).replace(/\s+/g, ' ').trim();
const spin = (name, at = 'body') => page.locator(at).getByRole('spinbutton', { name, exact: true });
// Whether anything that was typed into the field is sent by go(), and what is said at `alert` each time. zero: none is a number here
async function refuses(what, field, go, alert, { zero = false, says = () => text(alert) } = {}) {
  const wrong = [];
  for (const typed of ['1e', ...zero ? [] : ['0'], '', '2.5']) {    // "1e" and an empty field are the same to the browser, which tells no change from one to the other
    await page.locator(field).fill('1');    // so that the message of the one before is not taken for this one
    if (typed === '1e') { await page.locator(field).press('Control+a'); await page.locator(field).pressSequentially('1e'); } else await page.locator(field).fill(typed);
    if (alert) await page.evaluate(at => { const el = document.querySelector(at); if (el) el.textContent = ''; }, alert);
    sent.length = 0; await go(); await settled(page);
    const said = await says(); if (sent.length || said !== SAYS) wrong.push([typed, ...sent, said]);
  }
  return ok(wrong.length === 0, `${what}: nothing is booked, and it says why`, wrong);
}
const stock = id => db('select Quantity q, CheckedOutCount o from InventoryItems where Id=?', id)[0];
// The 1 from the start: booked at once, as one piece
async function books(what, act, number, by) {
  const before = number(); await act(); ok(await until(() => number() === before + by), `${what}: with 1 in it as before`, [before, number()]); await settled(page);
}

// ── The view of an item ──
const show = async id => { await page.goto('/Inventory?open=' + id); await page.locator('#item-panel:not(.is-empty) #modal-content').waitFor(); await settled(page); };
const tab = async name => { await page.locator(`[data-bs-toggle=tab][id$="-tab-${name}-btn"]`).filter({ visible: true }).click(); await page.locator(`.tab-pane.active[id$="-pane-${name}"]`).filter({ visible: true }).waitFor(); };
await show(drill); await page.fill('#co-by', 'Sam');
await refuses('check out', '#co-qty', () => page.click('#co-form [type=submit]'), '#modal-alert');
await page.fill('#co-qty', '1'); await books('check out', () => page.click('#co-form [type=submit]'), () => stock(drill).o, 1);
await tab('maintenance'); await refuses('maintenance', '#maint-qty', () => page.click('button[onclick="handleMaintenanceOut()"]'), '#modal-alert');
await show(tape); await refuses('use', '#adjust-qty', () => page.click('#adjust-form [type=submit]'), '#modal-alert');
await refuses('refill', '#adjust-qty', () => page.click('button[onclick="handleRestock()"]'), '#modal-alert');
await show(tape); await books('refill', () => page.click('button[onclick="handleRestock()"]'), () => stock(tape).q, 1);

// ── A kit: out, its count, its members ──
const kits = () => db('select Id id, CheckedInAt back from KitCheckouts where KitItemId=? order by Id desc', kit);
await show(kit); await page.fill('#kit-co-by', 'Sam'); await refuses('a kit out', '#kit-co-qty', () => page.click('#kit-co-form [type=submit]'), '#modal-alert');
await page.fill('#kit-co-qty', '1'); await books('a kit out', () => page.click('#kit-co-form [type=submit]'), () => kits().length, 1);
await page.locator('button[onclick^="handleKitCheckin("]').click(); await page.locator('#kit-recon-modal.show').waitFor();
ok(await spin('W-Tape', '#kit-recon-modal').count() === 1, 'the count has the name of its item');
await refuses('the count of a kit', '.kit-recon-input', () => page.click('#kit-recon-confirm'), '#kit-recon-alert', { zero: true });
ok(await page.locator('#kit-recon-modal').isVisible() && kits()[0].back === null, 'and the window stays open');
await page.fill('.kit-recon-input', '0'); await page.click('#kit-recon-confirm'); ok(await until(() => kits()[0].back !== null), 'none came back: it is checked in'); await settled(page);
const edit = async id => { await page.goto('/Inventory'); await page.evaluate(id => { openEditModal(id); }, id); await page.locator('#edit-form').waitFor(); await settled(page); };
await edit(kit); const member = '#edit-kit-members input[type=number]', needs = () => db('select Quantity q from KitComponents where KitItemId=?', kit)[0].q;
ok(await spin('W-Tape', '#edit-kit-members').count() === 1, 'the number in the kit has the name of its item');
await refuses('a member of a kit', member, () => page.press(member, 'Tab'), '#edit-alert'); await page.fill(member, '3'); await page.press(member, 'Tab'); ok(await until(() => needs() === 3), 'a whole number is taken', needs()); await settled(page);
// Save pressed straight from the field: a real click, which leaves the field first
const save = async () => { const at = await page.locator('#edit-save-btn').boundingBox(); await page.mouse.click(at.x + at.width / 2, at.y + at.height / 2); };
await refuses('a member of a kit, straight to Save and again', member, async () => { await save(); await settled(page); await save(); }, '#edit-alert'); ok(await page.locator('#editItemModal.show').count() === 1 && needs() === 3, 'and the window stays open', needs());
await page.fill(member, '999999999999'); await save(); await settled(page); ok(await page.locator('#editItemModal.show').count() === 1 && await text('#edit-alert') !== '' && needs() === 3, 'one the server refuses keeps it open too', await text('#edit-alert'));
// A real press takes its time: the server has refused before the button is let go. The message is there from the last one, so nothing moves
const press = page.locator('#edit-save-btn'); await page.fill(member, '999999999998'); { const at = await press.boundingBox(); await page.mouse.move(at.x + at.width / 2, at.y + at.height / 2); await page.mouse.down(); await settled(page); await page.mouse.up(); await settled(page); }
ok(await page.locator('#editItemModal.show').count() === 1 && await text('#edit-alert') !== '' && needs() === 3 && await page.locator(member).inputValue() === '999999999998', 'also when it refused before the button was let go, and what was typed stays', await text('#edit-alert'));
// No connection for a moment: what is typed stays, and the next Save sends it
await page.context().setOffline(true); await page.fill(member, '5'); await save(); await settled(page); await page.context().setOffline(false);
ok(await page.locator('#editItemModal.show').count() === 1 && needs() === 3 && await page.locator(member).inputValue() === '5', 'without a connection the window stays open with what was typed', await text('#edit-alert'));
await save(); ok(await until(() => needs() === 5), 'and the next Save stores it', needs()); await page.locator('#editItemModal').waitFor({ state: 'hidden' }); await settled(page); await edit(kit);
await page.fill(member, '4'); await save(); ok(await until(() => needs() === 4), 'Save takes a whole number along', needs()); await page.locator('#editItemModal').waitFor({ state: 'hidden' }); await settled(page);

// ── The scan window ──
await page.goto('/'); await page.evaluate(() => new Promise(r => { document.getElementById('scannerModal').addEventListener('shown.bs.modal', () => r(), { once: true }); openScannerModal(); }));
const look = async code => { await page.fill('#modal-manual-sku', code); await page.press('#modal-manual-sku', 'Enter'); await settled(page); }, ALERT = '#scanner-action-alert';
await look('W-DRL'); await page.fill('#checkout-client-input', 'Sam'); await refuses('scan window, check out', '#action-qty', () => page.click('#btn-checkout'), ALERT);
await look('W-TPE'); await refuses('scan window, use', '#consume-qty', () => page.click('#btn-consume'), ALERT); await refuses('scan window, refill', '#consume-qty', () => page.click('#btn-restock'), ALERT);
await page.fill('#consume-qty', '1'); await books('scan window, use', () => page.click('#btn-consume'), () => stock(tape).q, -1);
await look('W-NEW'); await page.locator('#not-found button[onclick="showQuickAddForm()"]').click(); await page.fill('#qa-name', 'W-New'); await refuses('a new item', '#qa-qty', () => page.click('#btn-quick-add'), ALERT);
ok(db("select count(*) n from InventoryItems where Name='W-New'")[0].n === 0, 'and there is no such item');

// ── The Terminal ──
await page.goto('/Terminal'); const scan = async code => { await page.fill('#term-search-input', code); await page.press('#term-search-input', 'Enter'); await settled(page); }, SAID = '#term-alert';
await scan('W-DRL'); ok(await spin('Qty', '#term-result').count() === 1 && await page.getByRole('combobox', { name: 'Borrower', exact: true }).count() === 1, 'Terminal: the borrower and the number have a name');
await page.fill('#term-client-input', 'Sam'); await refuses('Terminal, check out', '#term-co-qty', () => page.click('#term-checkout-btn'), SAID);
await page.fill('#term-co-qty', '1'); await books('Terminal, check out', () => page.click('#term-checkout-btn'), () => stock(drill).o, 1);
await scan('W-TPE'); ok(await spin('Adjust stock').count() === 1, 'Terminal: so has the number for the stock');
await refuses('Terminal, use', '#term-adjust-qty', () => page.click('#term-consume-btn'), SAID); await refuses('Terminal, add', '#term-adjust-qty', () => page.click('#term-restock-btn'), SAID);
await scan('W-KIT'); ok(await spin('Number of kits').count() === 1 && await page.getByRole('combobox', { name: 'Borrower', exact: true }).count() === 1, 'Terminal: and the form of a kit');
await page.fill('#term-kit-by', 'Sam'); await refuses('Terminal, a kit out', '#term-kit-co-qty', () => page.click('#term-kit .term-btn-lg'), '#term-kit-alert');
await page.fill('#term-kit-co-qty', '1'); await books('Terminal, a kit out', () => page.click('#term-kit .term-btn-lg'), () => kits().length, 1);
await page.locator('#term-kit .term-co-item button').click(); await page.locator('#term-recon-modal.show').waitFor(); ok(await spin('W-Tape', '#term-recon-modal').count() === 1, 'Terminal: the count has the name of its item');
await refuses('Terminal, the count of a kit', '.term-recon-input', () => page.click('#term-recon-confirm'), '#term-recon-alert', { zero: true }); ok(kits()[0].back === null, 'and it is still out');
await page.click('#term-recon-skip'); ok(await until(() => kits()[0].back !== null), 'skipped, it is back and waits for its count'); await settled(page);

// ── Scan several: the row says it, and the list cannot be sent ──
await page.click('#term-list-btn'); await scan('W-DRL'); const list = '#term-list-box', count = `${list} [data-qty]`; await page.fill(`${list} .position-relative > input[type=text]`, 'Sam'); await settled(page);
// A click on the button leaves the field first: it is off by then
const send = async () => { const at = await page.locator(`${list} [data-act=send]`).boundingBox(); await page.mouse.click(at.x + at.width / 2, at.y + at.height / 2); };
await refuses('a list', count, send, '', { says: () => text(`${list} [data-meaning]`) });
ok(await page.isDisabled(`${list} [data-act=send]`) && await page.inputValue(count) === '2.5', 'the list waits, and what was typed is still there', await page.inputValue(count));
await page.click(`${list} [data-act=plus]`); ok(await page.inputValue(count) === '2' && await page.isEnabled(`${list} [data-act=send]`), 'the button + gives it a number again', await page.inputValue(count));
await page.click(`${list} [data-act=minus]`); await books('a list', send, () => stock(drill).o, 1);
await page.click('#term-list-btn');

// ── The count in the reports ──
await page.goto('/Reports?tab=reconcile'); await page.locator('tr', { hasText: 'W-Case' }).getByRole('button').click(); await page.locator('.rec-input').waitFor(); await settled(page);
ok(await spin('W-Tape', '#reconcileModal').count() === 1, 'the count in the reports has the name of its item');
await refuses('the count in the reports', '.rec-input', () => page.click('#rec-confirm'), '#rec-error', { zero: true });

// ── Dates: what is on file stays ──
// The first part of the date is taken out, as when somebody begins to type a new one: the field has no value then
const half = async at => { await page.focus(at); await page.keyboard.press('Backspace'); return page.locator(at).evaluate(el => el.value === '' && el.validity.badInput); };
async function keeps(what, field, go, alert, sentence, onFile, stored, next) {
  const isHalf = await half(field); sent.length = 0; await go(); await settled(page);
  ok(isHalf && onFile() === stored && !sent.length && await text(alert) === sentence, `${what}: half a date changes nothing, and it says so`, [isHalf, onFile(), sent, await text(alert)]);
  await page.fill(field, next); await go(); ok(await until(() => onFile() === next), `${what}: a whole one is saved`, onFile()); await settled(page);
}
const day = (sql, id) => () => db(sql, id)[0].d?.slice(0, 10);
await edit(tape); await tab('cost'); await keeps('purchase', '#edit-cost-purchase', () => page.click('#edit-cost-save-btn'), '#edit-cost-status', 'The purchase date is not a valid date.', day('select PurchaseDate d from ItemCosts where InventoryItemId=?', tape), '2025-06-15', '2025-07-01');
await page.locator('#editItemModal [id$="-tab-general-btn"]').click(); if (!await page.locator('#edit-expiry').isVisible()) await tab('details');
await keeps('expiry', '#edit-expiry', () => page.click('#edit-save-btn'), '#edit-alert', 'The expiry date is not a valid date.', day('select ExpiryDate d from InventoryItems where Id=?', tape), '2031-03-24', '2032-01-02');
await edit(drill); await tab('maintenance'); await keeps('maintenance', '#edit-maint-last', () => page.click('#edit-maint-save-btn'), '#edit-maint-status', 'The day of the last maintenance is not a valid date.', day('select LastMaintainedDate d from MaintenanceSchedules where InventoryItemId=?', drill), '2026-01-15', '2026-02-01');
await page.goto('/Clients'); await page.evaluate(id => { openClientEdit(id); }, client); await page.locator('#clientEditModal.show').waitFor(); await settled(page);
await keeps('birth', '#edit-dob', () => page.click('#btn-save-client'), '#client-edit-alert', 'The date of birth is not a valid date.', day('select DateOfBirth d from Clients where Id=?', client), '1980-01-31', '1981-02-03');

ok(errors.length === 0, 'no script error', errors.join(' | '));
await browser.close(); summary();
