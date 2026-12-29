// t-service-checkout.mjs <port>: a checkout says what it belongs to of what is agreed with its client (#461). The choice below the client in every form that hands something out: the
// item window, a kit there, the scan window, "Scan several", the Terminal, a kit there, and the hand over of a prepared order. It is hidden without an entry, gone with another client, kept
// for the client that is kept until that one is released by hand or after 10 minutes; a scan is never swallowed by it, two arrow keys and Tab go on to the next field, and a list that
// cannot be read holds nothing back. A list kept without an answer goes out with its choice after the entry has ended. Then what is out already: "Assign entry" at a checkout and at a
// kit, "Assign checkouts" for a renewal, and "Out under it". Viewer, Staff and Manager. In German on a phone, upright and sideways. The page itself: t-services.mjs.
import { open, ok, summary, until, settled, watchCalls, holds, signIn, addUsers, apiPost, out, dbFile } from './lib.mjs';
import { scanKeys as typeCode } from './keys.mjs';
import { openDb } from './db.mjs';

const port = +process.argv[2], shots = out(port), flat = text => text.replace(/\s+/g, ' ').trim();
// Every scan here comes as from a real scanner, with Shift before each capital letter
const scanKeys = (page, code) => typeCode(page, code, 4, true);
const db = (sql, ...a) => { const d = openDb(dbFile(port)); try { return d.prepare(sql).all(...a); } finally { d.close(); } };
const set = (key, value) => { db('delete from AppSettings where Key=?', key); db("insert into AppSettings (Key, Value, UpdatedAt) values (?, ?, '2026-01-01 00:00:00')", key, value); };
const add = (name, sku, type, quantity) => {
  db(`insert into InventoryItems (Name, SKU, ItemType, Quantity, MinimumQuantity, CheckedOutCount, LostCount, OutForMaintenanceCount, Location, LocationRequired, IsPublic, IsMetadataMatched, CreatedByUserId, CreatedAt, UpdatedAt)
    values (?, ?, ?, ?, 0, 0, 0, 0, 'Shelf', 0, 0, 0, 1, '2026-01-01 00:00:00', '2026-01-01 00:00:00')`, name, sku, type, quantity);
  return db('select Id from InventoryItems where SKU=?', sku)[0].Id;
};
const drill = add('Srv Drill', 'SVC-DRILL', 1, 90), saw = add('Srv Saw', 'SVC-SAW', 1, 90), glue = add('Srv Glue', 'SVC-GLUE', 0, 90), kit = add('Srv Kit', 'SVC-KIT', 2, 1);
for (const part of [drill, glue]) db('insert into KitComponents (KitItemId, ComponentItemId, Quantity) values (?, ?, 1)', kit, part);
for (const key of ['services', 'orders', 'kits', 'jobs']) set(`module.${key}.enabled`, 'true');
/** The newest checkout: what, whose and under which entry. */
const last = () => db('select InventoryItemId i, ClientId c, ServiceId s, CheckedOutBy b from CheckoutRecords order by Id desc limit 1')[0] ?? {}, count = () => db('select count(*) as n from CheckoutRecords')[0].n;
const lastKit = () => db('select ClientId c, ServiceId s from KitCheckouts order by Id desc limit 1')[0] ?? {};

const VIEW = { width: 1280, height: 900 }, { browser, page, context } = await open(port, { locale: 'en-US', onContext: watchCalls, viewport: VIEW }); await holds(context);
const errors = [], watch = p => { p.on('pageerror', e => errors.push(e.message)); return p; }; watch(page);
await page.goto('/');
const post = async (what, url, body) => { const r = await apiPost(page, url, body), text = await r.text(); if (!r.ok()) ok(false, what, text); return text ? JSON.parse(text) : null; };
const clientOf = async (firstName, lastName, number) => { await post(firstName, '/api/clients', { firstName, lastName }); const { Id } = db('select max(Id) as Id from Clients')[0]; db('update Clients set Number=? where Id=?', number, Id); return Id; };
const miller = await clientOf('Svenja', 'Miller', 'SVK-1'), roth = await clientOf('Svenja', 'Roth', 'SVK-2'), plain = await clientOf('Svenja', 'Plain', 'SVK-3');
const entry = async (clientId, name, more = {}) => (await post(name, '/api/services/add', { clientId, name, ...more })).id;
const updates = await entry(miller, 'Updates'), odd = await entry(miller, '=1+1 <b>Nr; "x"</b>'), old = await entry(miller, 'Old one', { endsOn: '2025-12-31' }), care = await entry(roth, 'Care');

/** The choice with this id: shown or not, its options, what is chosen, and choosing by mouse. */
const pick = (id, p = page) => {
  const select = p.locator(`#${id}`);
  return {
    select, isShown: () => select.isVisible(), shown: () => until(() => select.isVisible()), gone: () => until(async () => !await select.isVisible()),
    options: () => select.locator('option').allTextContents(), value: () => select.inputValue(), isAt: value => until(async () => await select.inputValue() === String(value || '')),
    // As a hand does it: a press on the select, then the choice of the browser's list, which no test can click
    async choose(value) { await select.scrollIntoViewIfNeeded(); await select.dispatchEvent('pointerdown'); await select.selectOption(String(value || '')); },
  };
};
const at = (p = page) => p.evaluate(() => document.activeElement.id || document.activeElement.tagName), says = (text, p = page) => until(async () => (await p.innerText('body')).includes(text));
const booked = async (before, what, wanted) => { await until(() => count() > before); const { i, c, s } = last(); ok(count() > before && i === wanted[0] && c === wanted[1] && s === wanted[2], what, JSON.stringify(last())); };

// ── The item window ──
const openItem = async (id, p = page) => { await p.evaluate(id => openItemModal(id), id); await p.waitForFunction(id => _currentItemData?.id === id, id); await settled(p); };
const typeClient = async (name, field = 'co-by', list = 'co-client-dd', p = page) => { await p.fill(`#${field}`, ''); await p.locator(`#${field}`).pressSequentially(name); await p.locator(`#${list} .client-row`, { hasText: name }).first().click(); await settled(p); };
const go = async (address, p = page) => { await p.goto(address); await settled(p); };
await go('/Inventory'); await openItem(drill); const co = pick('co-service');
ok(!await co.isShown(), 'nobody is chosen yet: there is no choice');
await typeClient('Svenja Plain'); ok(!await co.isShown(), 'nor for a client without an entry');
await typeClient('Svenja Miller'); await co.shown(); ok(JSON.stringify(await co.options()) === JSON.stringify(['No entry', '=1+1 <b>Nr; "x"</b>', 'Updates']) && await co.value() === '', 'for one with entries: those that have not ended, as text, and none is chosen', JSON.stringify(await co.options()));
ok(await page.locator('label[for=co-service]').innerText() === 'Contract', 'it has the name of the module'); await page.screenshot({ path: shots + 'item.png' });
await co.choose(updates); ok(await at() === 'BODY' || await at() !== 'co-service', 'chosen with the mouse: the cursor leaves it', await at());
await typeClient('Svenja Roth'); await until(async () => (await co.options()).includes('Care')); ok(await co.value() === '' && !(await co.options()).includes('Updates'), 'another client: the choice is gone', JSON.stringify(await co.options()));
await typeClient('Svenja Miller'); await until(async () => (await co.options()).includes('Updates')); ok(await co.value() === '', 'and does not come back');
let n = count(); await page.click('#co-form button[type=submit]'); await booked(n, 'nothing is chosen: booked without one', [drill, miller, null]); await settled(page); ok(!await co.isShown(), 'after the booking the form is empty again');
await typeClient('Svenja Miller'); await co.shown(); await co.choose(updates); n = count(); await page.click('#co-form button[type=submit]'); await booked(n, 'chosen: the checkout has it', [drill, miller, updates]); await settled(page);
const line = () => page.locator('#active-checkouts-list .il-out, .il-out'); ok(await says('Contract: Updates'), 'and its row says so', flat(await line().first().innerText())); await page.screenshot({ path: shots + 'item-row.png' });
// With the keyboard: two arrow keys, then Tab
await typeClient('Svenja Miller'); await co.shown(); await co.select.focus(); await page.keyboard.press('ArrowDown'); await page.keyboard.press('ArrowDown'); ok(await co.value() === String(updates) && await at() === 'co-service', 'two arrow keys: the second one is chosen, and the cursor stays', `${await co.value()} ${await at()}`);
await page.keyboard.press('Tab'); ok(await at() === 'co-qty', 'Tab goes on to the next field', await at());
// Its list cannot be read
await page.route('**/api/clients/*/services', route => route.abort()); await typeClient('Svenja Roth'); ok(await co.gone(), 'the list cannot be read: there is no choice'); n = count(); await page.click('#co-form button[type=submit]'); await booked(n, 'and the checkout goes on', [drill, roth, null]); await settled(page); await page.unroute('**/api/clients/*/services');

// ── A client that is kept: chosen once for everything that follows ──
const bar = (p = page) => p.locator('#desk-for').innerText().then(flat);
await go('/Inventory'); await scanKeys(page, 'SVK-1'); await until(async () => (await bar()).includes('Svenja Miller')); await openItem(drill); await co.shown(); await co.choose(updates);
await scanKeys(page, 'SVC-SAW'); await until(async () => (await page.innerText('#modal-item-name')).includes('Srv Saw')); await settled(page); ok(await co.isAt(updates), 'a scan right after the choice opens the next item, with the same choice', await co.value());
n = count(); await page.click('#co-form button[type=submit]'); await booked(n, 'booked with it', [saw, miller, updates]); await settled(page); await scanKeys(page, 'SVC-DRILL'); await page.waitForFunction(id => _currentItemData?.id === id, drill); await settled(page); await co.shown(); n = count(); await page.click('#co-form button[type=submit]'); await booked(n, 'and so is the next one, chosen once', [drill, miller, updates]); await settled(page);
await page.reload(); await settled(page); await openItem(saw); ok(await co.shown() && await co.isAt(updates), 'the page is loaded again: still chosen', await co.value());
const more = await entry(miller, 'Added meanwhile'); await scanKeys(page, 'SVK-1'); ok(await until(async () => (await co.options()).includes('Added meanwhile')) && await co.value() === String(updates), 'one that was added meanwhile is offered once the client is scanned again, and the choice stays', JSON.stringify(await co.options()));
// A scan into the select, typed as a scanner does: not a letter of it chooses, and the item opens
const isOpen = name => until(async () => (await page.innerText('#modal-item-name')).includes(name));
n = count(); await co.select.focus(); await scanKeys(page, 'SVC-DRILL'); ok(await isOpen('Srv Drill'), 'a scan typed into the choice opens its item', await page.innerText('#modal-item-name')); await settled(page); ok(await co.isAt(updates) && count() === n, 'the choice is as it was, and nothing is booked', `${await co.value()} ${count() - n}`);
// The kit in the item window
await openItem(kit); const kco = pick('kit-co-service'); ok(await kco.shown() && await kco.isAt(updates), 'a kit has the choice of the client who is kept', await kco.value()); await page.screenshot({ path: shots + 'kit.png' });
n = count(); await kco.select.focus(); await scanKeys(page, 'SVC-SAW'); ok(await isOpen('Srv Saw') && await co.isAt(updates) && count() === n, 'a scan typed into the choice of the kit opens its item too', await co.value()); await openItem(kit); await kco.shown();
n = count(); await page.click('#kit-co-form button[type=submit]'); await until(() => count() > n); await settled(page); ok(lastKit().s === updates && last().s === updates, 'it and its member have the entry', JSON.stringify([lastKit(), last()])); ok(await says('Contract: Updates'), 'and the row of the kit says so');
await kco.choose(odd); const [first] = db('select Id from KitCheckouts order by Id desc limit 1'); await kco.select.evaluate(e => e.blur()); await page.evaluate(id => handleKitCheckin(id), first.Id); await until(() => db('select CheckedInAt t from KitCheckouts where Id=?', first.Id)[0].t !== null); await settled(page); ok(await kco.isAt(odd), 'another copy comes back after the choice: it stays', await kco.value());
await openItem(drill); ok(await co.isAt(odd), 'the choice is one for all forms', await co.value());
await page.locator('#desk-for button').first().evaluate(b => b.click()); await settled(page); ok(await co.gone(), 'the client is let go of: so is the choice'); await scanKeys(page, 'SVK-1'); await co.shown(); ok(await co.value() === '', 'and it is not there when the client comes again', await co.value());

// For a client in the form alone: a scan typed into the field of the borrower gives back the client and the choice
await page.evaluate(() => keptClient.set(null)); await openItem(drill); await typeClient('Svenja Miller'); await co.shown(); await co.choose(updates); await page.focus('#co-by'); await scanKeys(page, 'SVC-DRILL'); await settled(page);
ok(await co.shown() && await co.isAt(updates) && await page.inputValue('#co-by') === 'Svenja Miller', 'a scan typed into the borrower: the client is back, and so is the choice', `${await page.inputValue('#co-by')} ${await co.value()}`); n = count(); await page.click('#co-form button[type=submit]'); await booked(n, 'and it is booked with it', [drill, miller, updates]); await settled(page);

// ── The scan window ──
const scanWindow = async (p = page) => { await go('/', p); await p.evaluate(() => { onbeforeunload = null; openScannerModal(null); }); await p.locator('#scannerModal.show').waitFor(); await settled(p); };
const act = pick('checkout-service'), scanned = async (code, p = page) => { await scanKeys(p, code); await settled(p); };
if (await page.locator('#desk-for button').count()) await page.evaluate(() => keptClient.set(null));
await scanWindow(); await scanned('SVK-1'); await scanned('SVC-DRILL'); ok(await act.shown() && await act.value() === '', 'scan window: the client first, then the item: there is the choice'); await page.screenshot({ path: shots + 'scan.png' });
await act.choose(updates); ok(await at() === 'modal-manual-sku', 'chosen: the cursor is in the scan field', await at()); await scanned('SVC-SAW'); ok(await until(async () => (await page.innerText('#scannerModal')).includes('Srv Saw')) && await act.isAt(updates), 'and the scan after it is taken, with the choice', await act.value());
n = count(); await page.click('#btn-checkout'); await booked(n, 'booked with it', [saw, miller, updates]); await settled(page); await scanned('SVC-DRILL'); ok(await act.isAt(updates), 'the next one too'); n = count(); await page.click('#btn-checkout'); await booked(n, 'chosen once, both have it', [drill, miller, updates]); await settled(page);
await scanned('SVC-SAW'); await act.shown(); await act.select.focus(); n = count(); await scanned('SVC-DRILL'); ok(await until(async () => (await page.innerText('#scannerModal')).includes('Srv Drill')) && await act.isAt(updates) && count() === n, 'a scan typed into the choice is looked up as any other, and the choice is as it was', await act.value());
await scanned('SVC-GLUE'); ok(!await act.isShown(), 'what is used up has none'); await scanned('SVK-2'); await scanned('SVC-DRILL'); ok(await until(async () => (await act.options()).includes('Care')) && await act.value() === '', 'the next client: nothing is chosen', JSON.stringify(await act.options()));

// ── Scan several, in the scan window ──
const several = pick('scan-list-service'), who = p => p.locator('#scan-list-box .position-relative > input[type=text]'), rowsOf = p => p.locator(':is(#scan-list-box, #term-list-box) [data-i]').count();
await page.evaluate(() => keptClient.set(null)); await scanWindow(); await page.click('#scan-list-btn'); await settled(page); ok(!await several.isShown(), 'Scan several: without a target there is no choice');
await scanned('SVC-DRILL'); await scanned('SVK-1'); ok(await several.shown(), 'for the client there is'); await several.choose(updates); await scanned('SVC-SAW'); ok(await until(async () => await rowsOf(page) === 2) && await several.isAt(updates), 'the scan after the choice is in the list', `${await rowsOf(page)} ${await several.value()}`); await page.screenshot({ path: shots + 'several.png' });
n = count(); await page.click('#scan-list-box [data-act=send]'); await until(() => count() === n + 2); await settled(page); ok(db('select ServiceId s from CheckoutRecords order by Id desc limit 2').every(r => r.s === updates), 'both checkouts have it', JSON.stringify(last()));
ok(await several.isAt(updates) || !await several.isShown(), 'the next list begins with the choice of the client kept, or without a client', await several.value());
// The answer is lost, the entry ends, and the list is sent again from this device: with its choice
if (!await several.isShown()) await scanned('SVK-1');
await scanned('SVC-DRILL'); await several.shown(); await several.choose(odd);
await page.route('**/api/scan/move', async route => route.abort(), { times: 1 }); n = count(); await page.click('#scan-list-box [data-act=send]'); await until(async () => (await page.innerText('#scan-list-box')).includes('Discard')); await settled(page);
ok(count() === n && await several.select.isDisabled(), 'the list got no answer: its choice is locked'); await page.reload(); await settled(page); await post('it ends', '/api/services/change', { id: odd, name: '=1+1 <b>Nr; "x"</b>', endsOn: '2025-12-31' });
await page.evaluate(() => openScannerModal(null)); await page.locator('#scannerModal.show').waitFor(); await settled(page); if (!await page.locator('#scan-list-box').isVisible()) await page.click('#scan-list-btn'); await settled(page);
ok(await several.shown() && await several.isAt(odd), 'loaded again, after the entry has ended: the list is there with its choice', `${await several.value()} ${JSON.stringify(await several.options())}`); await page.screenshot({ path: shots + 'several-again.png' });
await page.click('#scan-list-box [data-act=send]'); await booked(n, 'sent again it is booked with it', [drill, miller, odd]); await settled(page);

// ── The Terminal ──
const term = pick('term-service'), termKit = pick('term-kit-service'), termBar = (p = page) => p.locator('#term-for').innerText().then(flat);
const terminal = async (p = page) => { await go('/Terminal', p); await p.locator('#term-search-input').waitFor(); };
await terminal(); await scanned('SVC-DRILL'); ok(!await term.isShown(), 'Terminal: nobody is chosen'); await scanned('SVK-1'); ok(await until(async () => (await termBar()).includes('Svenja Miller')) && await term.shown() && await term.value() === '', 'the item first, then the client: there is the choice'); await page.screenshot({ path: shots + 'terminal.png' });
await term.choose(updates); ok(await at() === 'term-search-input', 'chosen: the cursor is in the scan field', await at()); await scanned('SVC-SAW'); ok(await until(async () => (await page.innerText('#term-item-name')) === 'Srv Saw') && await term.isAt(updates), 'and the scan after it is taken, with the choice', await term.value());
n = count(); await page.click('#term-checkout-btn'); await booked(n, 'booked with it', [saw, miller, updates]); await settled(page); await scanned('SVC-DRILL'); n = count(); await page.click('#term-checkout-btn'); await booked(n, 'and the next item too, chosen once', [drill, miller, updates]); await settled(page);
await scanned('SVC-SAW'); await term.select.focus(); n = count(); await scanned('SVC-DRILL'); ok(await until(async () => (await page.innerText('#term-item-name')) === 'Srv Drill') && await term.isAt(updates) && count() === n, 'a scan typed into the choice is looked up, and the choice is as it was', `${await page.innerText('#term-item-name')} ${await term.value()}`);
await term.select.focus(); await page.keyboard.press('ArrowUp'); await page.keyboard.press('ArrowUp'); ok(await at() === 'term-service', 'with the keyboard the cursor stays'); await page.keyboard.press('Tab'); ok(await at() !== 'term-service', 'and Tab goes on', await at()); await term.choose(updates);
await scanned('SVC-KIT'); ok(await termKit.shown() && await termKit.isAt(updates), 'a kit has it as well', await termKit.value()); await page.screenshot({ path: shots + 'terminal-kit.png' }); n = count(); await page.locator('#term-kit .term-btn-lg').click(); await until(() => count() > n); await settled(page); ok(lastKit().s === updates && lastKit().c === miller, 'and goes out with it', JSON.stringify(lastKit()));
await scanned('SVK-2'); await scanned('SVC-DRILL'); ok(await until(async () => (await term.options()).includes('Care')) && await term.value() === '', 'the next client: nothing is chosen'); await page.click('#term-for button'); ok(await term.gone(), 'let go of: no choice');
// For a client in the field of one item: it stays when the card is read again, as after a booking without an answer, and goes with that field
await scanned('SVC-SAW'); await typeClient('Svenja Miller', 'term-client-input', 'term-client-dd'); await term.shown(); await term.choose(updates); n = count(); await page.route('**/api/inventory/checkout', route => route.abort(), { times: 1 }); await page.click('#term-checkout-btn'); await says('No answer'); await settled(page);
ok(count() === n && await term.shown() && await term.isAt(updates) && await page.inputValue('#term-client-input') === 'Svenja Miller', 'no answer: the card is read again, with the client and the choice', `${await page.inputValue('#term-client-input')} ${await term.value()}`); await page.click('#term-checkout-btn'); await booked(n, 'and pressed again it is booked with it', [saw, miller, updates]); await settled(page);
await scanned('SVC-DRILL'); await typeClient('Svenja Miller', 'term-client-input', 'term-client-dd'); await term.shown(); await term.choose(updates); n = count(); await page.click('#term-checkout-btn'); await booked(n, 'a client in the field of one item', [drill, miller, updates]); await settled(page); await scanned('SVC-DRILL'); ok(!await term.isShown(), 'after it nothing is left of either');
await page.click('#term-list-btn'); await settled(page); await scanned('SVC-SAW'); await scanned('SVK-1'); await several.shown(); await several.choose(updates); await scanned('SVC-DRILL'); ok(await until(async () => await rowsOf(page) === 2) && await several.isAt(updates), 'Scan several there: the scan after the choice is in the list', String(await rowsOf(page)));
n = count(); await page.click('#scan-list-box [data-act=send], #term-list-box [data-act=send]'); await until(() => count() === n + 2); await settled(page); ok(last().s === updates, 'and is booked with it', JSON.stringify(last()));

// ── After 10 minutes the client is released, and the choice with it ──
{
  const timed = await browser.newContext({ baseURL: `http://localhost:${port}`, locale: 'en-US', viewport: VIEW, storageState: await context.storageState() }); await watchCalls(timed); const p = watch(await timed.newPage()); await p.clock.install(); await p.goto('/Terminal');
  const enter = async code => { await p.fill('#term-search-input', code); await p.press('#term-search-input', 'Enter'); await p.clock.runFor(100); await settled(p); }, choice = pick('term-service', p); await enter('SVK-1'); await enter('SVC-DRILL'); await choice.shown(); await choice.choose(updates);
  await p.clock.runFor(9 * 60000); await enter('SVC-SAW'); ok(await choice.isAt(updates), 'after 9 minutes it is still chosen'); await p.clock.runFor(10 * 60000 + 1000); ok(await choice.gone() && !(await termBar(p)).includes('Miller'), 'after 10 without a scan the client is released, and the choice is gone');
  await enter('SVK-1'); await enter('SVC-SAW'); ok(await choice.shown() && await choice.value() === '', 'the same client again: nothing is chosen', await choice.value()); await timed.close();
}

// ── The hand over of a prepared order ──
const order = (await post('an order', '/api/orders', { requestId: 'svc-1', clientId: miller, reviewOn: '2099-01-01' }))?.id; await post('three drills', `/api/orders/${order}/add`, { requestId: 'svc-2', itemId: drill, quantity: 3 });
if (await page.evaluate(() => typeof keptClient !== 'undefined')) await page.evaluate(() => keptClient.set(null)); await go(`/Orders?open=${order}`); await page.evaluate(() => keptClient.set(null)); await page.locator('#order-hand').waitFor(); const step = page.locator('#order-step'), hand = pick('order-service'), begin = async () => { await page.click('#order-hand'); await step.locator('h3').waitFor(); await settled(page); };
await begin(); ok(await hand.shown() && await hand.value() === '', 'the hand over has the choice of the client of the order'); await hand.choose(updates); await step.locator('[data-line] [type=number]').fill('1'); await page.screenshot({ path: shots + 'hand-over.png' });
n = count(); await page.click('#order-do'); await until(() => db('select count(*) as n from CheckoutRecords where ServiceId=? and ClientId=? and InventoryItemId=?', updates, miller, drill)[0].n > 0 && count() > n); await settled(page); ok(last().s === updates, 'one of three is handed over with it', JSON.stringify(last()));
// Booked, but the answer is lost: the choice is locked, and pressed again it is the same booking
const handed = () => db('select coalesce(sum(Quantity), 0) as n from CheckoutRecords where ClientId=? and InventoryItemId=?', miller, drill)[0].n, loseAnswer = () => page.route(`**/api/orders/${order}/handover`, async r => { await r.fetch(); await r.abort(); }, { times: 1 });
const more2 = (await post('two more drills', `/api/orders/${order}/add`, { requestId: 'svc-3', itemId: drill, quantity: 2 })) !== null; await go(`/Orders?open=${order}`); await page.locator('#order-hand').waitFor(); const sum = handed(), reading = new RegExp(`/api/orders/${order}$`);
await begin(); await hand.shown(); await hand.select.focus(); await scanKeys(page, 'SVC-DRILL'); await says('Not taken.'); ok(await says('Not taken.') && await hand.value() === '' && handed() === sum, 'a scan typed into the choice there is refused as in the whole step, and chooses nothing', await hand.value());
await step.locator('[data-line] [type=number]').fill('1'); await loseAnswer(); await page.click('#order-do'); await says('No answer'); await settled(page); ok(more2 && handed() === sum + 1 && await step.isVisible() && await hand.select.isDisabled(), 'one is handed over and the answer is lost: the step stays, and its choice is locked', `${handed() - sum} ${await hand.select.isDisabled()}`);
await page.click('#order-do'); await step.waitFor({ state: 'hidden' }); await settled(page); ok(handed() === sum + 1, 'pressed again: booked once', String(handed() - sum));
// The same, and the order cannot be read before the step begins again: with another choice it is still the same booking
await begin(); await step.locator('[data-line] [type=number]').fill('1'); await loseAnswer(); await page.click('#order-do'); await says('No answer'); await settled(page); const twice = handed();
await page.evaluate(([path, lines, body]) => orderSend(path, { lines, ...body }), [`/${order}/handover`, [{ itemId: drill, unitId: null, quantity: 1 }], { clientId: miller, forName: 'Svenja Miller', jobNumber: null, serviceId: updates }]); ok(twice === sum + 2 && handed() === twice, 'sent again with another choice: still booked once', `${twice - sum} ${handed() - sum}`);
await go(`/Orders?open=${order}`); await page.locator('#order-hand').waitFor();
await begin(); ok(await hand.shown() && await hand.value() === '', 'the next hand over begins without a choice', await hand.value()); await page.click('#order-do'); await until(async () => (await page.innerText('#order-state')).includes('Handed over')); ok(db("select ServiceId s from CheckoutRecords where InventoryItemId=? and CheckedInAt is null order by Id desc limit 1", drill)[0].s === null, 'and the rest has none');

// ── What is out already ──
const under = id => db('select count(*) as n from CheckoutRecords where ServiceId=?', id)[0].n, renewal = await entry(miller, 'Renewal');
await go('/Inventory'); await openItem(drill); const outRow = page.locator('.il-out', { hasText: 'Svenja Miller' }).first(); await outRow.locator('.il-out-assign').click(); const box = outRow.locator('[data-assign]'); await box.waitFor(); await settled(page); await outRow.scrollIntoViewIfNeeded(); await page.screenshot({ path: shots + 'assign.png' });
n = under(renewal); await box.locator('select').focus(); await scanKeys(page, 'SVC-SAW'); ok(await isOpen('Srv Saw') && under(renewal) === n, 'a scan typed into the choice there opens its item and assigns nothing'); await go('/Inventory'); await openItem(drill); await outRow.locator('.il-out-assign').click(); await box.waitFor(); await settled(page);
const all = await box.locator('option').allTextContents(); ok(all[0] === 'No entry' && all.includes('Renewal') && all.includes('Updates'), 'Assign entry: the entries of the client and none', JSON.stringify(all)); const wasUnder = under(renewal); await box.locator('select').selectOption({ label: 'Renewal' }); await box.locator('button', { hasText: 'Save' }).click(); await until(() => under(renewal) === wasUnder + 1); await settled(page);
ok(await says('Contract: Renewal') && await box.count() === 0, 'saved: its row says so'); n = count();
const since = () => JSON.stringify(db('select Id, CheckedOutAt, Quantity, CheckedInAt from CheckoutRecords order by Id')); const before = since();
await page.locator('.il-out', { hasText: 'Contract: Renewal' }).first().locator('.il-out-assign').click(); await box.first().waitFor().catch(() => {}); await page.locator('[data-assign] select').selectOption(''); await page.locator('[data-assign] button', { hasText: 'Save' }).click(); await until(() => under(renewal) === wasUnder); ok(under(renewal) === wasUnder && since() === before, 'and taken away again: nothing came back for it'); await settled(page);
await openItem(kit); const kitRow = page.locator('.il-out', { has: page.locator('.il-out-assign') }).first(); await kitRow.locator('.il-out-assign').click(); await page.locator('[data-assign] select').waitFor(); await page.locator('[data-assign] select').selectOption({ label: 'Renewal' }); await page.locator('[data-assign] button', { hasText: 'Save' }).click();
ok(await until(() => lastKit().s === renewal), 'a kit too', JSON.stringify(lastKit())); ok(db('select ServiceId s from CheckoutRecords where KitCheckoutId=(select max(Id) from KitCheckouts)').every(r => r.s === renewal), 'with its member');
// The window of the renewal: everything of the client goes there in one booking
const view = page.locator('#serviceViewModal'), openEntry = async (id, p = page) => { await go(`/Services?open=${id}`, p); await p.locator('#serviceViewModal.show #service-out h3').waitFor(); await settled(p); };
await openEntry(renewal); ok(flat(await page.innerText('#service-out')).startsWith('Out under it Show in the report Srv Kit Kit · x1 · Svenja Miller'), 'Out under it: the kit is one line', flat(await page.innerText('#service-out')).slice(0, 200)); await view.locator('button', { hasText: 'Assign checkouts' }).click();
const ticks = view.locator('#service-out [type=checkbox]'), many = await ticks.count(); ok(many > 3 && flat(await page.innerText('#service-out')).includes('Contract: Updates'), 'Assign checkouts: what else is out with the client, with the entry it has now', String(many)); for (let i = 0; i < many; i++) await ticks.nth(i).check(); await page.screenshot({ path: shots + 'assign-many.png' });
await page.focus('#service-out [type=checkbox]'); await scanned('SVC-DRILL'); ok(await ticks.first().isChecked() && await view.isVisible(), 'a scan there changes no tick');
await view.locator('#service-out button', { hasText: 'Save' }).click(); await until(async () => !await ticks.count()); await settled(page); ok(db('select count(*) as n from CheckoutRecords where ClientId=? and CheckedInAt is null and IsLost=0 and (ServiceId is null or ServiceId<>?)', miller, renewal)[0].n === 0 && since() === before, 'all of it is under the renewal, and nothing came back for it'); await page.screenshot({ path: shots + 'under.png' });
const lost = db('select Id from CheckoutRecords where ServiceId=? and KitCheckoutId is null and CheckedInAt is null order by Id limit 1', renewal)[0].Id; await post('one is lost', `/api/inventory/lost`, { recordId: lost, checkoutRecordId: lost }); await openEntry(renewal); ok(/Lost/.test(await page.innerText('#service-out')), 'what was lost is there as well, and says so', flat(await page.innerText('#service-out')).slice(-160));
await view.locator('#service-out [data-item]').first().click(); await page.waitForFunction(() => _currentItemData !== null); await settled(page); ok(await until(async () => await page.locator('.modal.show').count() === 1) && /Srv/.test(await page.innerText('#modal-item-name')), 'a line leads to its item', `${await page.innerText('#modal-item-name')} ${await page.evaluate(() => [...document.querySelectorAll('.modal.show')].map(e => e.id).join())}`);
await go('/Services'); const listed = (await page.locator('#services-list tr.il-line', { hasText: 'Renewal' }).innerText()); ok(/\d+/.test(listed) && /1 lost/.test(listed), 'the list says how many', flat(listed)); await page.screenshot({ path: shots + 'list.png' });
await go(`/Clients?open=${miller}`); await until(async () => (await page.innerText('#clientViewModal')).includes('Contract: Renewal')); ok((await page.innerText('#clientViewModal')).includes('Contract: Renewal'), 'the history of the client says it at each checkout'); await settled(page); await page.screenshot({ path: shots + 'client.png' });

// The overview, for a checkout of today and for one that is overdue
db("update CheckoutRecords set CheckedOutAt='2026-01-02 08:00:00' where Id=(select max(Id) from CheckoutRecords where ServiceId=? and KitCheckoutId is null and CheckedInAt is null and IsLost=0)", renewal); await go('/');
for (const [where, what] of [['#todo-list .il-job', 'what is overdue'], ['#co-rows .il-line', 'what else is out']]) { const said = await page.locator(where, { hasText: 'Svenja Miller' }).allTextContents(); ok(said.some(text => flat(text).includes('Contract: Renewal')), `the overview says it at ${what}`, flat(said.join(' | ')).slice(0, 200)); }
await page.screenshot({ path: shots + 'overview.png', fullPage: true });

// ── The roles ──
ok((await addUsers(page, [['svcstaff', 'Staff'], ['svcview', 'Viewer'], ['svcmgr', 'Manager']])).every(m => m.includes('success')), 'three more accounts');
for (const [name, may] of [['svcstaff', true], ['svcview', false], ['svcmgr', true]]) {
  const { cookie } = await signIn(port, false, name), own = await browser.newContext({ baseURL: `http://localhost:${port}`, locale: 'en-US', viewport: VIEW }); await watchCalls(own); await own.addCookies([{ name: 'inv_session', value: cookie, url: `http://localhost:${port}` }]); const p = watch(await own.newPage());
  await openEntry(renewal, p); const offers = await p.locator('#service-out button', { hasText: 'Assign checkouts' }).count(); await openItem(drill, p).catch(() => {});
  ok((await p.innerText('#service-out')).includes('Srv ') && offers === 0, `${name} sees what is out under it`); await openEntry(updates, p); ok(await p.locator('#service-out button', { hasText: 'Assign checkouts' }).count() === (may ? 1 : 0), `${name} ${may ? 'may' : 'may not'} assign checkouts`);
  await go('/Inventory', p); await openItem(drill, p); ok((await p.innerText('body')).includes('Contract: Renewal') && (await p.locator('.il-out-assign').count() > 0) === may, `${name}: the row of a checkout says it, ${may ? 'with' : 'without'} "Assign entry"`, String(await p.locator('.il-out-assign').count()));
  const r = await apiPost(p, '/api/services/assign', { serviceId: renewal, rows: [{ recordId: db('select Id from CheckoutRecords where ServiceId=? and CheckedInAt is null and IsLost=0 limit 1', renewal)[0].Id, kitCheckoutId: null }] }); ok(r.ok() === may, `${name}: the server says the same`, String(r.status())); await own.close();
}

// ── In German on a phone, with a name of 40 characters ──
set('module.services.name', 'Wartungsverträge <b>Süd</b> & Co. 2026/27'.slice(0, 40).padEnd(40, 'x'));
const german = await browser.newContext({ baseURL: `http://localhost:${port}`, locale: 'de-DE', viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, storageState: await context.storageState() }); await watchCalls(german); const p = watch(await german.newPage());
/** What is wider than the phone, and what is too low for a finger. */
const over = where => p.evaluate(where => [...document.querySelectorAll(`${where}, ${where} *`)].filter(el => { const r = el.getBoundingClientRect(); return r.width > 0 && (r.left < -0.5 || r.right > innerWidth + 0.5) && getComputedStyle(el).visibility !== 'hidden'; }).map(el => `${el.tagName}.${el.className}`).slice(0, 5), where);
const low = where => p.evaluate(where => [...document.querySelectorAll(`${where} :is(button, input:not([type=checkbox]), select)`)].filter(el => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && r.height < 43.5 && !el.parentElement.querySelector('[data-step]'); }).map(el => `${el.id || el.className} ${el.getBoundingClientRect().height}`), where);
const looks = async (where, name) => { ok((await over(where)).length === 0 && (await low(where)).length === 0, `${name}: nothing is wider than the phone or too low for a finger`, `${await over(where)} | ${await low(where)}`); await p.screenshot({ path: `${shots}${name}.png` }); };
const typeAt = async (code) => { await scanKeys(p, code); await settled(p); };
await go('/', p); await p.evaluate(id => openItemModal(id), drill); await p.waitForFunction(() => _currentItemData !== null); await settled(p); await typeClient('Svenja Miller', 'co-by', 'co-client-dd', p); const de = pick('co-service', p); await de.shown(); await de.select.scrollIntoViewIfNeeded(); ok((await de.options())[0] === 'Kein Eintrag', 'German', JSON.stringify(await de.options())); await looks('#co-form', 'phone-item-de');
await de.choose(updates); ok(await at(p) !== 'co-service', 'chosen with a finger: the cursor leaves it', await at(p)); await p.locator('.il-out-assign').first().click(); await p.locator('[data-assign] select').waitFor(); await settled(p); await p.locator('[data-assign]').scrollIntoViewIfNeeded(); await looks('.il-out', 'phone-assign-de');
await go('/', p); await p.evaluate(() => openScannerModal(null)); await p.locator('#scannerModal.show').waitFor(); await settled(p); await p.evaluate(() => document.activeElement.blur()); await typeAt('SVK-1'); await typeAt('SVC-DRILL'); const da = pick('checkout-service', p); await da.shown(); await da.select.scrollIntoViewIfNeeded(); await looks('#reusable-actions .il-book', 'phone-scan-de');
await da.choose(updates); ok(await at(p) !== 'checkout-service', 'chosen in the scan window: no field opens its keyboard', await at(p)); await typeAt('SVC-SAW'); ok(await until(async () => (await p.innerText('#scannerModal')).includes('Srv Saw')) && await da.isAt(updates), 'and the scan after it is taken');
await terminal(p); await p.evaluate(() => document.activeElement.blur()); await typeAt('SVK-1'); await typeAt('SVC-DRILL'); const dt = pick('term-service', p); await dt.shown(); await dt.select.scrollIntoViewIfNeeded(); await looks('#term-checkout-box', 'phone-terminal-de'); await dt.choose(updates); await typeAt('SVC-SAW'); ok(await until(async () => (await p.innerText('#term-item-name')) === 'Srv Saw') && await dt.isAt(updates), 'the Terminal takes the scan after a choice too');
await p.setViewportSize({ width: 844, height: 390 }); await dt.select.scrollIntoViewIfNeeded(); await looks('#term-checkout-box', 'phone-sideways-de'); await p.setViewportSize({ width: 390, height: 844 });
await openEntry(updates, p); await p.locator('#service-out button', { hasText: 'Ausleihen zuordnen' }).click(); await p.locator('#service-out').scrollIntoViewIfNeeded(); await looks('#serviceViewModal .modal-content', 'phone-window-de'); await go('/Services?show=all', p); await looks('#services-list', 'phone-list-de');

ok(errors.length === 0, 'no script failed', errors.join(' | '));
summary(); await browser.close();
