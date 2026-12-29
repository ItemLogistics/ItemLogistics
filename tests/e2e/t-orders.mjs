// t-orders.mjs <port>: the page of the prepared orders (#454), as it is used with a hand scanner. An order is made and filled: the same label three times and a
// server directly after it, a server that was in check, a piece of which it is asked where it was, a number typed for a consumable. One is put back, the order is
// ready, and with another client typed but not saved a part of it is handed over, which goes to that client; then the rest. A second order is cancelled and still
// says what was in it. Two people at one order, and a location that is new since the page was loaded. A booking whose answer is lost is booked once, and the next one like it once more. "Scan several" and the Terminal refuse a piece of an order. A Viewer reads. A switched-off module only finishes.
// The camera reads two labels one after the other. In German as wide as a phone. The day of the review in a zone where it is another day than in UTC.
import { open, ok, summary, until, settled, watchCalls, launch, signIn, addUsers, apiPost, out, dbFile } from './lib.mjs'; import { scanKeys } from './keys.mjs'; import { openDb } from './db.mjs';
const port = +process.argv[2], shots = out(port), flat = text => text.replace(/\s+/g, ' ').trim();
const db = (sql, ...a) => { const d = openDb(dbFile(port)); try { return d.prepare(sql).all(...a); } finally { d.close(); } };
const add = (name, sku, type, quantity) => {
  db(`insert into InventoryItems (Name, SKU, ItemType, Quantity, MinimumQuantity, CheckedOutCount, LostCount, OutForMaintenanceCount, Location, LocationRequired, IsPublic, IsMetadataMatched, CreatedByUserId, CreatedAt, UpdatedAt)
    values (?, ?, ?, ?, 0, 0, 0, 0, 'Order Shelf', 0, 0, 0, 1, '2026-01-01 00:00:00', '2026-01-01 00:00:00')`, name, sku, type, quantity);
  return db('select Id from InventoryItems where SKU=?', sku)[0].Id;
};
const place = name => { db('insert into Locations (Name) values (?)', name); return db('select Id from Locations where Name=?', name)[0].Id; };
const label = id => `LOC${String(id).padStart(5, '0')}`, item = id => db('select Quantity, CheckedOutCount from InventoryItems where Id=?', id)[0];
place('Order Shelf'); const table = place('Order Table'), bench = place('Order Bench'); db('insert into CheckPlaces (LocationId) values (?)', bench);
const server = add('Order Server', 'ORD-SRV', 1, 5), cable = add('Order Cable', 'ORD-CAB', 1, 20), nuts = add('Order Nuts', 'ORD-NUT', 0, 100);
const setting = (key, value) => { db('delete from AppSettings where Key=?', key); if (value !== null) db("insert into AppSettings (Key, Value, UpdatedAt) values (?, ?, '2026-01-01 00:00:00')", key, value); }, module = on => setting('module.orders.enabled', String(on));

const { browser, page } = await open(port, { locale: 'en-US', onContext: watchCalls, viewport: { width: 1280, height: 900 } });
const errors = [], watch = p => { p.on('pageerror', e => errors.push(e.message)); return p; }; watch(page);
await page.goto('/'); ok(await page.locator('a[href="/Orders"]').count() === 0, 'while the module is off nothing links to the page');
module(true); await page.goto('/'); ok(await page.locator('.topnav-link[href="/Orders"]').count() === 1, 'switched on, the navigation has it');
const post = async (what, url, body) => { const r = await apiPost(page, url, body); ok(r.ok(), what, r.ok() ? '' : await r.text()); return r.ok() ? await r.json().catch(() => null) : null; };
const unit = serial => db('select Id from ItemUnits where SerialNumber=?', serial)[0].Id;
const enter = serial => post(`${serial} is entered`, '/api/inventory/units/add', { itemId: server, serialNumber: serial }); await enter('OS-1'); await enter('OS-2');
await post('OS-2 is in check', '/api/scan/move', { requestId: 'orders-1', locationId: bench, check: true, rows: [{ itemId: server, quantity: 1, unitId: unit('OS-2'), recordId: 0 }] });
await post('Kim has a server without a number', '/api/inventory/checkout', { itemId: server, checkedOutBy: 'Kim', quantity: 1 }); await enter('OS-3');
const clientOf = async name => { const [firstName, lastName] = name.split(' '); await post(`${name} is a client`, '/api/clients', { firstName, lastName }); return db('select max(Id) as Id from Clients')[0].Id; };
const miller = await clientOf('Orla Miller'), roth = await clientOf('Orla Roth');

// ── A new one ──
const show = async (p, id) => { await p.goto(id ? `/Orders?open=${id}` : '/Orders'); if (id) await p.locator('#orderModal.show').waitFor(); await settled(p); };
const scan = async (p, code) => { await scanKeys(p, code); await settled(p); }, said = async (p = page) => flat(await p.innerText('#order-said')), says = (text, p = page) => until(async () => (await said(p)).includes(text));
const contents = async (p = page) => flat(await p.innerText('#order-lines')), has = (text, p = page) => until(async () => (await contents(p)).includes(text)), alertOf = async (p = page) => flat(await p.innerText('#order-alert'));
const choose = async (p, text, name) => { await p.fill('#order-for', text); await p.locator('#order-clients .client-list-item, #order-clients [role=option], #order-clients button', { hasText: name }).first().click(); };
await show(page); await page.click('button:has-text("New prepared order")'); await page.locator('#orderModal.show').waitFor();
ok(await until(() => page.evaluate(() => document.activeElement.id === 'order-for')) && await page.locator('#order-scan').isHidden() && await page.getAttribute('[data-days="7"]', 'aria-pressed') === 'true', 'a new one: who it is for, in seven days, and no scan field before it is saved');
await choose(page, 'Orla', 'Orla Miller'); await page.fill('#order-wanted', 'Three servers'); await page.focus('#order-wanted');
await scan(page, label(table)); ok(await page.inputValue('#order-wanted') === 'Three servers' && (await alertOf()).includes('Save the prepared order first.'), 'a scan before it is saved does not stay in "Wanted", and the window says why', await alertOf());
// Who is chosen in "For" and seen there is still the client after a scan into it, and an item is not swallowed by the field for a location
const hush = (p = page) => p.evaluate(() => orderWindow.hush()), whoIs = () => page.evaluate(() => [document.getElementById('order-for').value, +document.getElementById('order-client').value]), isMiller = async () => JSON.stringify(await whoIs()) === JSON.stringify(['Orla Miller', miller]);
for (const id of ['#order-for', '#order-place']) { await hush(); await page.focus(id); await scan(page, 'ORD-CAB'); ok((await alertOf()).includes('Save the prepared order first.') && await isMiller() && await page.inputValue('#order-place') === '', `an item scanned into ${id} before it is saved: the window says so, and the client stays`, `${await alertOf()} ${await whoIs()}`); }
// A customer number scanned into "For" chooses the client, also when "Save" is pressed at once; one that nobody has is refused
db('update Clients set Number=? where Id=?', 'ORD-K7', roth); db('update Clients set Number=? where Id=?', 'ORD-K78', miller); await hush(); await page.focus('#order-for'); await scan(page, 'ord-k7');
ok(await until(async () => JSON.stringify(await whoIs()) === JSON.stringify(['Orla Roth', roth])) && await page.locator('#order-alert').isHidden() && await page.locator('#order-clients').isHidden(), 'a customer number scanned into "For" chooses the client', `${await whoIs()} ${await alertOf()}`);
await scan(page, 'ORD-K9'); ok(await until(async () => (await alertOf()).includes('Save the prepared order first.')) && JSON.stringify(await whoIs()) === JSON.stringify(['Orla Roth', roth]), 'a number nobody has changes nothing', `${await whoIs()} ${await alertOf()}`); await hush();
let answers; const held = new Promise(go => { answers = go; }); await page.route('**/api/clients/search?q=ORD-K78', async r => { await held; await r.continue(); }); await scanKeys(page, 'ORD-K78');
await page.locator('#order-save').evaluate(button => button.click()); await new Promise(go => setTimeout(go, 300)); const early = db('select count(*) as n from PreparedOrders')[0].n; answers(); await page.locator('#order-scan').waitFor(); await settled(page); await page.unroute('**/api/clients/search?q=ORD-K78');
const whose = db('select ClientId, ForName from PreparedOrders order by Id desc limit 1')[0]; ok(early === 0 && whose.ClientId === miller && whose.ForName === 'Orla Miller' && await isMiller(), '"Save" waits for the client that is still looked up', JSON.stringify([early, whose]));
await post('that one is not needed', `/api/orders/${db('select max(Id) as Id from PreparedOrders')[0].Id}/cancel`, { requestId: 'orders-k', lines: [] }); await show(page); await page.click('button:has-text("New prepared order")'); await page.locator('#orderModal.show').waitFor(); await choose(page, 'Orla', 'Orla Miller'); await page.fill('#order-wanted', 'Three servers');
await page.focus('#order-place'); await scan(page, label(table)); ok(await until(async () => await page.inputValue('#order-place') === 'Order Table'), 'the label of a location fills the field for it', await page.inputValue('#order-place'));
await page.click('#order-save'); await page.locator('#order-scan').waitFor(); await settled(page); const first = db('select max(Id) as Id from PreparedOrders')[0].Id;
ok(flat(await page.innerText('#order-title')) === `Prepared order ${first}` && await until(() => page.evaluate(() => document.activeElement.id === 'order-code')), 'saved, and the scan field has the cursor');

// ── Scanned ──
await page.focus('#order-for');
for (const code of ['ORD-CAB', 'ORD-CAB', 'ORD-CAB', 'OS-1']) await scanKeys(page, code);
ok(await says('Order Server, S/N OS-1') && await has('Set aside: 4') && (await contents()).includes('Order Cable ORD-CAB 3'), 'the same label three times and a server directly after it: each was booked once', await contents());
ok(await isMiller() && !await page.evaluate(() => orderEdit.isChanged()), 'the first of them was typed into "For": the client is still the one that was chosen', String(await whoIs()));
await scan(page, 'OS-2'); ok(await says('It was in check at Order Bench'), 'a server that was in check: where it was', await said());
await scan(page, 'OS-3'); const question = page.locator('#order-asked [data-must]');
ok(await question.count() === 1 && await question.locator('[data-choice]').count() === 2, 'a server that may be the one Kim has: it asks where it was', flat(await page.innerText('#order-asked')));
await scan(page, 'ORD-NUT'); ok(await says('Order Nuts') && await question.count() === 1, 'the scans go on meanwhile, and the question stays'); await page.screenshot({ path: shots + 'question.png' });
await page.click('#order-hand'); ok(await until(async () => (await alertOf()).includes('Answer the open question first.')) && await page.locator('#order-step').isHidden(), 'no hand over before it is answered', await alertOf());
await question.locator('button', { hasText: 'It was on the shelf' }).click(); ok(await says('Order Server, S/N OS-3') && await question.count() === 0, 'answered, it is set aside', await said());
await scan(page, 'OS-1'); ok(await says('S/N OS-1 is already in this prepared order.'), 'the same piece again', await said());
await scan(page, label(bench)); ok(await says('Scan an item or a serial number.'), 'the label of a location'); await scan(page, 'NOBODY-1'); ok(await says('No item found.'), 'a code nobody knows');
await scan(page, 'ORD-NUT'); await page.fill('#order-said input', '30'); await page.click('#order-said button'); ok(await says('Set aside: 30') && item(nuts).Quantity === 70, 'a larger number is typed', await said());
await page.fill('#order-said input', '25'); await page.locator('#order-said input').press('Enter'); ok(await says('Set aside: 25') && item(nuts).Quantity === 75, 'and a smaller one puts back', await said());
await page.fill('#order-code', 'order cab'); await page.keyboard.press('Enter'); ok(await until(async () => (await said()).includes('Order Cable') || await page.locator('#order-asked [data-choice]').count() > 0), 'typed words find it');
ok(await has('Order Cable ORD-CAB 4'), 'and one more is set aside', await contents());
const line = (text, p = page) => p.locator('#order-lines [data-line]', { hasText: text });
await line('4 pieces').locator('input').fill('5'); await line('4 pieces').locator('[data-back]').click(); ok(await until(async () => (await alertOf()).includes('Only 4 of Order Cable are set aside.')), 'more than there is cannot be put back, and the window says why', await alertOf());
await line('4 pieces').locator('input').fill('1'); await line('4 pieces').locator('[data-back]').click(); ok(await has('Order Cable ORD-CAB 3') && item(cable).CheckedOutCount === 3, 'one is put back', await contents()); ok(await said() === '', 'and the number below the field, which is no longer true, is gone', await said());
await page.check('#order-ready'); ok(await until(() => db('select ReadyBy from PreparedOrders where Id=?', first)[0].ReadyBy === 'testadmin') && await until(async () => (await page.innerText('#order-state')).includes('Ready to hand over')), 'ready to hand over'); await page.screenshot({ path: shots + 'filled.png' });

// ── "Scan several" and the Terminal ──
const other = watch(await page.context().newPage());
await other.goto('/Terminal'); await until(() => other.evaluate(() => document.activeElement?.id === 'term-search-input')); await scan(other, 'OS-1'); const own = other.locator('#term-reusable [data-unit]');
ok(await until(async () => await own.count() === 1 && flat(await own.innerText()).includes(`In prepared order ${first} for Orla Miller`)) && await own.locator('button').count() === 0, 'the Terminal books no piece of it');
await other.goto('/Terminal'); await other.click('#term-list-btn'); await settled(other); await scan(other, 'OS-1');
ok(await until(async () => flat(await other.innerText('#term-list-box')).includes(`belongs to prepared order ${first}`)), '"Scan several" refuses it');

// ── A part of it goes to another client, who was typed and not saved ──
await choose(page, 'Orla', 'Orla Roth'); await page.click('#order-hand'); const step = page.locator('#order-step'); await step.locator('h3').waitFor();
ok(flat(await step.innerText()).includes('Goes to Orla Roth.') && db('select ClientId from PreparedOrders where Id=?', first)[0].ClientId === roth, 'the hand over saves the client first and names her', flat(await step.innerText())); await page.screenshot({ path: shots + 'hand-over.png' });
await scan(page, 'OS-1'); ok((await alertOf()).includes('Not taken. Scan it again.') && await step.isVisible(), 'a scan there books nothing');
const row = text => step.locator('[data-line]', { hasText: text });
await row('OS-2').locator('[type=checkbox]').uncheck(); await row('OS-3').locator('[type=checkbox]').uncheck(); await row('25 pieces').locator('[type=number]').fill('99'); await page.click('#order-do');
ok(await until(async () => (await alertOf()).includes('Only 25 of Order Nuts are set aside.')), 'more than there is', await alertOf());
await row('25 pieces').locator('[type=number]').fill('10'); await page.click('#order-do');
ok(await until(async () => await step.isHidden() && (await contents()).includes('Set aside: 17')) && (await contents()).includes('Handed over'), 'the rest stays in the order', await contents());
const out1 = db('select CheckedOutBy, ClientId, Quantity, UnitId from CheckoutRecords where CheckedInAt is null and ClientId=? order by Quantity', roth);
ok(out1.length === 2 && out1[0].UnitId === unit('OS-1') && out1[1].Quantity === 3 && db('select count(*) as n from CheckoutRecords where ClientId=?', miller)[0].n === 0, 'they are ordinary checkouts of the new client', JSON.stringify(out1));
ok(flat(await page.innerText('#order-cancel')) === 'Finish prepared order', 'from now on it can only be finished'); await page.screenshot({ path: shots + 'part.png' });
await page.click('#order-hand'); await step.locator('h3').waitFor(); await page.click('#order-do'); ok(await until(async () => (await page.innerText('#order-state')).includes('Handed over')) && await page.locator('#order-form').isHidden() && await page.locator('#order-scan').isHidden(), 'handed over, it can only be read');
const used = db("select Quantity from StockMovements where InventoryItemId=? and ChangeType='Consume' order by Quantity", nuts).map(m => m.Quantity); ok(item(nuts).Quantity === 75 && used.join() === '10,15', 'the consumable is used once, in the two parts that were handed over', `${JSON.stringify(item(nuts))} ${used}`); await page.screenshot({ path: shots + 'ended.png' });
await page.click('#order-close'); await page.locator('#orderModal.show').waitFor({ state: 'hidden' }); ok(await until(async () => (await page.innerText('main')).includes('No prepared order is waiting.')), 'the list has none any more');
await other.goto(`/Clients?open=${roth}`); await other.locator('#client-history tbody tr').first().waitFor(); const history = flat(await other.innerText('#client-history'));
ok(['Order Server', 'Order Cable', 'Order Nuts'].every(name => history.includes(name)), 'and the history of the client has all of it', history);

// ── A second one, cancelled ──
const second = (await post('a second one', '/api/orders', { requestId: 'orders-2', clientId: miller, reviewOn: '2026-01-05' })).id;
await show(page); ok((await page.innerText('main')).includes('Overdue'), 'its day is over: the list says so'); await page.locator('tr.il-line', { hasText: 'Orla Miller' }).click(); await page.locator('#orderModal.show').waitFor(); await settled(page);
for (const code of ['ORD-CAB', 'ORD-NUT', 'ORD-NUT']) await scan(page, code); await has('Set aside: 3');
const before = { nuts: item(nuts).Quantity, cable: item(cable).CheckedOutCount };
await page.click('#order-cancel'); await step.locator('h3').waitFor(); await page.focus('#order-to'); await scan(page, 'ORD-CAB');
ok((await alertOf()).includes('Not taken. Scan it again.') && await step.isVisible() && await page.inputValue('#order-to') === '' && item(cable).CheckedOutCount === before.cable, 'an item scanned into the field for the location is not set aside', await alertOf());
await page.focus('#order-to'); await scan(page, label(bench));
ok(await until(async () => await page.inputValue('#order-to') === 'Order Bench') && flat(await step.innerText()).includes('Reusable items go into check there.'), 'a location for what comes back, by its label', flat(await step.innerText())); await page.screenshot({ path: shots + 'cancel.png' });
await page.fill('#order-to', ''); ok(flat(await step.innerText()).includes('Everything goes back to its usual place.'), 'none is chosen'); await page.click('#order-do');
ok(await until(async () => (await page.innerText('#order-state')).includes('Cancelled')) && (await contents()).includes('What was in it') && (await contents()).includes('Order Cable') && (await contents()).includes('2 pieces'), 'cancelled, it still says what was in it', await contents());
ok(item(nuts).Quantity === before.nuts + 2 && item(cable).CheckedOutCount === before.cable - 1, 'and everything is back');
await page.goto('/Orders?show=ended'); await settled(page); const ended = await page.innerText('#orders-list'); ok(['Orla Roth', 'Orla Miller', 'Handed over', 'Cancelled'].every(text => ended.includes(text)) && await page.locator('tr.il-line').count() === 3, 'they are in the list of the ended');

// ── Two people at one order ──
const third = (await post('a third one', '/api/orders', { requestId: 'orders-3', forName: 'Bea', wanted: 'a cable', reviewOn: '2027-01-20' })).id;
await show(page, third); await show(other, third); await page.fill('#order-wanted', 'two cables'); await other.fill('#order-for', 'Bea Berg'); await other.click('#order-save'); await settled(other);
await page.click('#order-save'); await settled(page); const now = db('select ForName, Wanted from PreparedOrders where Id=?', third)[0];
ok(await until(() => db('select Wanted from PreparedOrders where Id=?', third)[0].Wanted === 'two cables') && now.ForName === 'Bea Berg' && await page.inputValue('#order-for') === 'Bea Berg', 'each changed another field: both are kept', JSON.stringify(now));
await scan(page, 'ORD-CAB'); await has('Set aside: 1'); await page.click('#order-hand'); await step.locator('h3').waitFor(); await show(other, third); await scan(other, 'ORD-CAB'); await has('Set aside: 2', other);
await other.click('#order-cancel'); await other.locator('#order-step h3').waitFor(); await page.click('#order-do'); ok(await until(async () => await step.isHidden() && (await contents()).includes('Set aside: 1')), 'one hands over what was shown; what the other added stays', await contents());
await other.click('#order-do'); ok(await until(async () => (await alertOf(other)).includes('The prepared order was changed meanwhile. Look at it again.')) && await until(async () => (await contents(other)).includes('Set aside: 1')), 'and the cancellation of the other, who saw two, is refused', await alertOf(other));
await page.fill('#order-wanted', 'three cables'); await page.click('#order-close'); await page.locator('#order-unsaved').waitFor(); ok(flat(await page.innerText('#order-unsaved')).includes('The changes are not saved yet.'), 'closing with something typed asks');
await page.click('#order-unsaved-stay'); ok(await page.locator('#orderModal.show').count() === 1, 'stay'); await page.click('#order-close'); await page.click('#order-unsaved-drop'); await page.locator('#orderModal.show').waitFor({ state: 'hidden' }); ok(db('select Wanted from PreparedOrders where Id=?', third)[0].Wanted === 'two cables', 'or discard');

// The location of an order was made after the page was loaded, and another was renamed: the window knows both by the order
await show(page); const late = place('Order Late'), said3 = { forName: 'Bea Berg', wanted: 'two cables', reviewOn: '2027-01-20' }; await post('the third one is at a new location', `/api/orders/${third}`, { requestId: 'orders-5', ...said3, locationId: late });
await page.locator('tr.il-line', { hasText: 'Bea Berg' }).click(); await page.locator('#orderModal.show').waitFor(); await settled(page); const saved = () => db('select Wanted, LocationId from PreparedOrders where Id=?', third)[0];
await page.fill('#order-wanted', 'at the new place'); await page.click('#order-save'); ok(await until(async () => saved().Wanted === 'at the new place' || (await alertOf()) !== '') && await alertOf() === '' && saved().LocationId === late && await page.inputValue('#order-place') === 'Order Late', 'something else is saved, and the order stays there', `${JSON.stringify(saved())} ${await alertOf()}`);
db("update Locations set Name='Order Later' where Id=?", late); await page.fill('#order-wanted', 'renamed'); await page.click('#order-save'); ok(await until(async () => saved().Wanted === 'renamed' || (await alertOf()) !== '') && await alertOf() === '' && saved().LocationId === late && await page.inputValue('#order-place') === 'Order Later', 'also under its new name', `${JSON.stringify(saved())} ${await alertOf()}`);

// ── The answer to a booking is lost ──
const fifth = (await post('a fifth one', '/api/orders', { requestId: 'orders-6', forName: 'Lost', reviewOn: '2027-01-20' })).id; await post('with five cables', `/api/orders/${fifth}/add`, { requestId: 'orders-7', itemId: cable, quantity: 5 }); await show(page, fifth);
const inIt = () => db('select sum(r.Quantity) as n from CheckoutRecords r join PreparedRecords p on p.CheckoutRecordId=r.Id where p.OrderId=? and r.CheckedInAt is null and p.HandedOverAt is null', fifth)[0].n;
// The next such booking is booked, and the page never hears of it; with noRead it cannot read the order after it either
const reading = new RegExp(`/api/orders/${fifth}$`), cut = r => r.abort(), lose = async (what, noRead) => { await page.route(`**/api/orders/${fifth}/${what}`, async r => { await r.fetch(); await r.abort(); }, { times: 1 }); if (noRead) await page.route(reading, cut); };
const back = async n => { await line(`${n} pieces`).locator('input').fill('1'); await line(`${n} pieces`).locator('[data-back]').click(); };
await lose('putback'); await back(5); ok(await has('Set aside: 4') && inIt() === 4 && (await alertOf()).includes('No answer'), 'put back, but the answer is lost: the window says so and shows the order as it is now', await alertOf());
await back(4); ok(await has('Set aside: 3') && inIt() === 3, 'one more is put back: that is another booking', String(inIt()));
await lose('putback', true); await back(3); await until(async () => (await alertOf()) !== ''); await settled(page); ok(inIt() === 2 && (await contents()).includes('Set aside: 3'), 'lost again, and the order cannot be read');
await page.unroute(reading); await back(3); ok(await has('Set aside: 2') && inIt() === 2, 'pressed again without having seen what became of it: booked once', String(inIt()));
await lose('putback', true); await back(2); await until(async () => (await alertOf()) !== ''); await settled(page); await page.unroute(reading); await scan(page, 'ORD-CAB'); await has('Set aside: 2'); await settled(page); await back(2);
ok(await has('Set aside: 1') && inIt() === 1, 'scanned again meanwhile, the order looks as before: put back is another booking', String(inIt()));
for (const code of ['ORD-CAB', 'ORD-CAB', 'ORD-CAB']) await scan(page, code); await has('Set aside: 4'); const hand = async () => { await page.click('#order-hand'); await step.locator('h3').waitFor(); }, handOne = async n => { await step.locator('[type=number]').fill('1'); await page.click('#order-do'); await settled(page); return until(() => inIt() === n, 5000); };
await hand(); await lose('handover'); await handOne(3); ok(inIt() === 3 && await step.isVisible(), 'handed over, and the answer is lost: the step stays'); await page.click('#order-do'); ok(await until(async () => await step.isHidden()) && await has('Set aside: 3') && inIt() === 3, 'pressed again there: booked once', String(inIt()));
await hand(); await lose('handover'); await handOne(2); await page.click('#order-back'); await hand(); await handOne(1); ok(await until(async () => await step.isHidden()) && inIt() === 1, 'back and once more, with the rest in view: that is another booking', String(inIt()));
// "Finish" is pressed while the label of the location is still looked up: the piece goes there all the same, and not to its usual place
await page.click('#order-cancel'); await step.locator('h3').waitFor(); let found; const looked = new Promise(go => { found = go; }), atBench = () => db('select sum(r.Quantity) as n from CheckoutRecords r join CheckRecords k on k.CheckoutRecordId=r.Id where r.InventoryItemId=? and r.CheckedInAt is null and k.LocationId=?', cable, bench)[0].n ?? 0;
await page.route(/\/api\/scan\?/, async r => { await looked; await r.continue(); }, { times: 1 }); await page.focus('#order-to'); await scanKeys(page, label(bench)); await page.click('#order-do'); found();
ok(await until(async () => (await page.innerText('#order-state')).includes('Handed over')) && atBench() === 1, 'a location that is still looked up counts when the order is finished', String(atBench()));

// ── The day of the review, where it is another day than in UTC and in the browser ──
const zone = new Date().getUTCHours() < 10 ? 'Pacific/Pago_Pago' : 'Pacific/Kiritimati', dayThere = shift => { const [y, m, d] = new Intl.DateTimeFormat('en-CA', { timeZone: zone }).format(new Date()).split('-').map(Number); return new Date(Date.UTC(y, m - 1, d + shift)).toISOString().slice(0, 10); };
setting('general.timezone', zone); const dated = []; for (const shift of [-1, 0, 1]) dated.push((await post(`an order for the day ${shift}`, '/api/orders', { requestId: `orders-day${shift}`, forName: `Day ${shift}`, reviewOn: dayThere(shift) })).id);
const abroad = async () => { const context = await browser.newContext({ baseURL: `http://localhost:${port}`, locale: 'en-US', timezoneId: 'UTC', storageState: await page.context().storageState() }); await watchCalls(context); return watch(await context.newPage()); };
const far = await abroad(), dueOf = text => /Overdue|Review today/.exec(text)?.[0] ?? 'no'; for (const [i, due] of ['Overdue', 'Review today', 'no'].entries()) {
  await show(far); const listed = dueOf(await far.locator('tr.il-line', { hasText: `Prepared order ${dated[i]}` }).innerText()); await show(far, dated[i]); await until(async () => (await far.innerText('#order-state')).includes('Nothing set aside yet')); const inWindow = dueOf(await far.innerText('#order-state'));
  ok(listed === due && inWindow === due, `the day ${i - 1} in ${zone}: ${due}, in the list and in the window`, `${listed} / ${inWindow}`);
}
setting('general.timezone', null); await far.context().close();
for (const id of dated) await post(`order ${id} is over`, `/api/orders/${id}/cancel`, { requestId: `orders-over-${id}`, lines: [], locationId: null });

// ── A Viewer, and the module off ──
await addUsers(page, [['orderviewer', 'Viewer']]).catch(e => ok(false, 'a viewer', e.message));
const as = async (name, more) => { const context = await browser.newContext({ baseURL: `http://localhost:${port}`, ...more }); await watchCalls(context); await context.addCookies([{ name: 'inv_session', value: (await signIn(port, false, name)).cookie, url: `http://localhost:${port}` }]); return watch(await context.newPage()); };
db('update Locations set ParentId=(select Id from Locations where Name=?) where Id=?', 'Order Shelf', table); db('update PreparedOrders set LocationId=? where Id=?', table, third);
const viewer = await as('orderviewer', { locale: 'en-US' }); await show(viewer, third); ok(flat(await viewer.innerText('#order-facts')).includes('Order Table, on Order Shelf'), 'and sees every place it is in', await viewer.innerText('#order-facts'));
ok((await contents(viewer)).includes('Order Cable') && await viewer.locator('#orderModal input, #orderModal textarea, #order-hand, #order-cancel, [data-back]').count() === 0 && await viewer.locator('button:has-text("New prepared order")').count() === 0, 'a Viewer reads it and has nothing to book with');
module(false); await show(page, third); ok(await page.locator('.topnav-link[href="/Orders"]').count() === 1 && await page.locator('#order-code').count() === 0 && await page.locator('button:has-text("New prepared order")').count() === 0, 'switched off, an open order is still there, and nothing more goes into it');
await scan(page, 'ORD-CAB'); ok((await alertOf()).includes('Not taken. Scan it again.'), 'a scan says so'); await page.click('#order-cancel'); await step.locator('h3').waitFor(); await page.click('#order-do'); await until(() => db('select EndedAt from PreparedOrders where Id=?', third)[0].EndedAt !== null);
await page.goto('/Orders'); ok(await page.locator('.topnav-link[href="/Orders"]').count() === 0, 'without an open one the link is gone'); module(true);

// ── In German on a phone ──
const p = await as('testadmin', { locale: 'de-DE', viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
const wide = () => p.evaluate(() => [...document.querySelectorAll('#orderModal, #orderModal *')].filter(el => { const r = el.getBoundingClientRect(); return r.width > 0 && (r.left < 0 || r.right > innerWidth + 0.5 || el.matches('button, .il-chip') && el.scrollWidth > el.clientWidth + 1); }).map(el => `${el.tagName} ${el.id} ${el.className}`).join(' | '));
await show(p); await p.click('button:has-text("Neue Bereitstellung")'); await p.locator('#orderModal.show').waitFor(); await p.fill('#order-for', 'Donaudampfschifffahrtsgesellschaft Obermaier & Söhne'); await p.click('#order-save'); await p.locator('#order-scan').waitFor(); await settled(p);
for (const code of ['OS-2', 'ORD-CAB', 'ORD-CAB', 'ORD-NUT']) await scan(p, code); await until(async () => await p.locator('#order-asked [data-must]').count() === 1 || (await contents(p)).includes('Bereitgelegt: 3')); await p.screenshot({ path: shots + 'phone-de.png' }); ok(await wide() === '', 'German on a phone: the window', await wide());
for (const must of await p.locator('#order-asked .btn-close').all()) await must.click();
const cables = p.locator('#order-lines [data-line]', { hasText: '2 Stück' }); await cables.locator('input').fill('9'); await cables.locator('[data-back]').click();
ok(await until(() => p.evaluate(() => { const r = document.getElementById('order-alert').getBoundingClientRect(), body = document.querySelector('#orderModal .modal-body').getBoundingClientRect(); return r.height > 0 && r.top >= body.top - 1 && r.bottom <= body.bottom + 1; }), 5000) && (await alertOf(p)).includes('sind nur 2 bereitgelegt'), 'what is wrong with a number far below is in view', await alertOf(p)); await p.screenshot({ path: shots + 'phone-alert-de.png' }); await p.click('#order-cancel'); await p.locator('#order-step h3').waitFor(); await p.screenshot({ path: shots + 'phone-cancel-de.png' }); ok(await wide() === '' && flat(await p.innerText('#order-step')).includes('Alles kommt an seinen festen Platz zurück.'), 'the cancellation', await wide());
await p.click('#order-back'); await p.click('#order-hand'); await p.locator('#order-step h3').waitFor(); await p.screenshot({ path: shots + 'phone-hand-de.png' }); ok(await wide() === '' && flat(await p.innerText('#order-step')).includes('Geht an Donaudampf'), 'the hand over', await wide());
await p.click('#order-do'); await until(async () => (await p.innerText('#order-state')).includes('Übergeben')); await p.screenshot({ path: shots + 'phone-ended-de.png' }); ok(await wide() === '', 'and the ended order', await wide());
await show(p); ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'the page'); await p.screenshot({ path: shots + 'phone-list-de.png' });

// ── The camera: it stays open, and each label counts once ──
const fourth = (await post('a fourth one', '/api/orders', { requestId: 'orders-4', forName: 'Cam', reviewOn: '2027-01-20' })).id, state = await page.context().storageState();
const b = await launch('chromium', { args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] }), camera = await b.newContext({ baseURL: `http://localhost:${port}`, locale: 'en-US', storageState: state, viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
await watchCalls(camera); await camera.addInitScript(() => {
  window.__codes = []; window.__pictures = 0;
  // The clock of the reader goes on with the pictures: a computer that stands still between two of them does not look like a label that was taken away
  const from = Date.now(), now = Date.now; Date.now = () => (window.__pictures ? from + 1e6 + 100 * window.__pictures : now());
  window.BarcodeDetector = class { static async getSupportedFormats() { return ['ean_13', 'code_128', 'qr_code']; } async detect() { window.__pictures++; return window.__codes.map((rawValue, i) => ({ rawValue, format: 'code_128', boundingBox: { x: 0, y: 60 * i, width: 200, height: 40 } })); } };
});
const c = watch(await camera.newPage()); await show(c, fourth); await c.click('#order-camera'); const isOn = () => c.evaluate(() => !!document.getElementById('order-video').srcObject);
ok(await until(() => c.evaluate(() => { const r = document.getElementById('order-video').getBoundingClientRect(), body = document.querySelector('#orderModal .modal-body').getBoundingClientRect(); return r.height > 50 && r.top >= body.top && r.bottom <= body.bottom + 1; })), 'the picture of the camera is in view');
const see = codes => c.evaluate(codes => { window.__codes = codes; }, codes);
// Twenty more pictures with the same labels, two seconds for the reader, and what they led to is booked
const calm = async () => { const until20 = 20 + await c.evaluate(() => window.__pictures); await until(() => c.evaluate(n => window.__pictures >= n, until20)); await c.evaluate(() => orderScan.settled()); await settled(c); };
await see(['ORD-CAB']); ok(await has('Order Cable ORD-CAB 1', c), 'the camera: the first label', await contents(c)); await calm(); ok((await contents(c)).includes('Order Cable ORD-CAB 1'), 'counts once while it is in the picture');
await see(['ORD-NUT']); ok(await has('Order Nuts ORD-NUT 1', c) && await isOn(), 'the second without opening it again', await contents(c)); await c.screenshot({ path: shots + 'camera.png' });
db('update CheckoutRecords set CheckedInAt=? where UnitId=? and CheckedInAt is null', '2026-12-01 00:00:00', unit('OS-1')); db('update InventoryItems set CheckedOutCount=CheckedOutCount-1 where Id=?', server);
await see(['ORD-SRV', 'OS-1', 'MAKER-77']); await until(async () => (await contents(c)).includes('Order Server') || await c.locator('#order-asked [data-must]').count() > 0); await calm(); if (await c.locator('#order-asked [data-must]').count()) await c.locator('#order-asked [data-choice]').first().click();
ok(await has('Order Server ORD-SRV 1', c) && (await contents(c)).includes('S/N OS-1') && !(await said(c)).includes('MAKER-77'), 'a box with the label of its item, its serial number and a code of its maker: the piece alone', `${await contents(c)} ${await said(c)}`);
await c.click('#order-close'); ok(await until(async () => !await isOn()), 'closed, the camera is off'); await b.close();

ok(errors.length === 0, 'no script errors', errors.join(' | ')); summary(); await browser.close();
