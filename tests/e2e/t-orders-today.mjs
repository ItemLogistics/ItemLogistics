// t-orders-today.mjs <port>: the prepared orders (#454) on the overview and in the window of a client. With the module off and no order nothing is new. The chips above
// "To do today" show one kind of it, chosen by the address; a return in a filtered list, one that fails and one whose answer is on its way while a chip has the cursor keep
// the filter. A row leads to the window of its order. An overdue order keeps the chips while the module is off, until it is cancelled. The window of a client has none,
// or its two that wait, for a Viewer too, and says so when they cannot be read; each state, the places around a location and a job number only with the module. In German as wide as a phone and dark.
import { open, ok, summary, until, settled, watchCalls, signIn, addUsers, apiPost, out, holds, dbFile } from './lib.mjs'; import { openDb } from './db.mjs';
const port = +process.argv[2], shots = out(port), flat = text => text.replace(/\s+/g, ' ').trim();
const db = (sql, ...a) => { const d = openDb(dbFile(port)); try { return d.prepare(sql).all(...a); } finally { d.close(); } };
const ago = days => new Date(Date.now() - days * 864e5 - 36e5).toISOString().slice(0, 19).replace('T', ' ');
const add = (name, type, quantity) => {
  db(`insert into InventoryItems (Name, ItemType, Quantity, MinimumQuantity, CheckedOutCount, LostCount, OutForMaintenanceCount, LocationRequired, IsPublic, IsMetadataMatched, CreatedByUserId, CreatedAt, UpdatedAt)
    values (?, ?, ?, 0, 0, 0, 0, 0, 0, 0, 1, '2026-01-01 00:00:00', '2026-01-01 00:00:00')`, name, type, quantity);
  return db('select Id from InventoryItems where Name=?', name)[0].Id;
};
const setting = (key, value) => { db('delete from AppSettings where Key=?', key); db("insert into AppSettings (Key, Value, UpdatedAt) values (?, ?, '2026-01-01 00:00:00')", key, value); }, module = on => setting('module.orders.enabled', String(on));
setting('module.maintenance.enabled', 'true'); setting('module.jobs.enabled', 'true');
db('delete from CheckoutRecords'); db('delete from KitCheckouts'); db('delete from MaintenanceSchedules'); db('update InventoryItems set CheckedOutCount=0, LostCount=0, MinimumQuantity=0, ExpiryDate=null');    // only what this test makes
const lend = (name, days) => {
  const id = add(name, 1, 3); db('update InventoryItems set CheckedOutCount=1 where Id=?', id);
  db("insert into CheckoutRecords (InventoryItemId, CheckedOutBy, Quantity, CheckedOutAt, IsLost) values (?, 'Anna Weber', 1, ?, 0)", id, ago(days)); return db('select max(Id) as Id from CheckoutRecords')[0].Id;
};
lend('Due Lamp', 30); const taken = lend('Due Rope', 29); lend('Due Tent', 28);
const lift = add('Due Lift', 1, 1); db("insert into MaintenanceSchedules (InventoryItemId, LastMaintainedDate, IntervalValue, IntervalUnit, UpdatedAt) values (?, '2025-01-05', 1, 1, '2025-01-05 00:00:00')", lift);
const cable = add('Due Cable', 1, 20), nuts = add('Due Nuts', 0, 50); db("insert into Locations (Name) values ('Due Table')"); const table = db("select Id from Locations where Name='Due Table'")[0].Id;

const { browser, page } = await open(port, { locale: 'en-US', viewport: { width: 1360, height: 900 }, onContext: watchCalls }); await holds(page.context());
const errors = [], asked = [], watch = p => { p.on('pageerror', e => errors.push(e.message)); p.on('request', r => { if (r.url().includes('/api/orders')) asked.push(new URL(r.url()).search); }); return p; }; watch(page);
const post = async (what, url, body) => { const r = await apiPost(page, url, body); ok(r.ok(), what, r.ok() ? '' : await r.text()); return r.ok() ? await r.json().catch(() => null) : null; };
const go = async (address, p = page) => { await p.goto(address); await settled(p); };
const groups = (p = page) => p.locator('#todo-list .il-grp').evaluateAll(all => all.map(g => `${g.querySelector('h2').textContent} ${g.querySelector('.il-cnt').textContent}`));
const chips = (p = page) => p.locator('#todo-list .il-chip').evaluateAll(all => all.map(c => (c.getAttribute('aria-current') === 'page' ? '*' : '') + c.textContent));
const names = () => page.locator('#todo-list .il-open b').allTextContents(), row = name => page.locator('.il-job').filter({ has: page.locator('.il-open b', { hasText: new RegExp(`^${name}$`) }) });
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b), figures = () => page.locator('.il-sums').innerText().then(flat), CHIPS = ['All', 'Maintenance', 'Checkout time overdue', 'Overdue prepared orders'];
const chosen = name => CHIPS.map(c => (c === name ? `*${c}` : c)), list = async () => flat(await page.innerText('#todo-list')), chip = name => page.locator('.il-chip', { hasText: new RegExp(`^${name}$`) });
const client = async (firstName, lastName) => { await post(`${firstName} is a client`, '/api/clients', { firstName, lastName }); return db('select max(Id) as Id from Clients')[0].Id; };
const miller = await client('Orla', 'Miller'), roth = await client('Orla', 'Roth');
const openClient = async (id, p = page) => { await p.goto(`/Clients?open=${id}`); await p.locator('#clientViewModal.show dl').waitFor({ state: 'attached' }); await settled(p); };

// ── The module off and no order ──
await go('/'); ok(same(await groups(), ['Overdue 3', 'Maintenance due 1']) && await page.locator('.il-chip').count() === 0 && !(await figures()).includes('Set aside'), 'nothing is new on the overview', await list());
const before = flat(await page.innerText('main')); await go('/?todo=orders'); ok(same(await groups(), ['Overdue 3', 'Maintenance due 1']) && flat(await page.innerText('main')) === before, 'and the address changes nothing', await list());
await openClient(miller); ok(await page.locator('#client-orders').count() === 0 && asked.length === 0, 'nor in the window of a client, which asks for none', asked.join(' '));

// ── The module on, no order yet ──
module(true); await go('/'); ok(same(await chips(), chosen('All')) && same(await groups(), ['Checkout time overdue 3', 'Maintenance due 1']), 'switched on there are the chips, and the group has the name of its chip', `${await chips()} | ${await groups()}`);
await openClient(miller); ok(await page.locator('#client-orders').count() === 0 && same(asked, [`?client=${miller}`]), 'a client without an order has no section', asked.join(' '));
await go('/'); await chip('Overdue prepared orders').click(); await page.waitForURL('**/?todo=orders'); await settled(page);
ok((await list()).endsWith('Nothing matches the filter. All') && same(await chips(), chosen('Overdue prepared orders')), 'a kind without a row says so', await list());
await page.locator('.il-none a').click(); await page.waitForURL(url => url.search === ''); ok(same(await chips(), chosen('All')), 'with the way back to all');

// ── Three orders: overdue, due today, later. Two of them are for Miller ──
const today = await page.getAttribute('#day', 'datetime'), day = ahead => new Date(Date.parse(today) + ahead * 864e5).toISOString().slice(0, 10); let requests = 0;
const order = async (name, clientId, ahead, more = {}) => (await post(`an order for ${name}`, '/api/orders', { requestId: `today-${++requests}`, forName: name, clientId, reviewOn: day(ahead), ...more })).id;
const aside = (id, itemId, quantity) => post(`${quantity} set aside`, `/api/orders/${id}/add`, { requestId: `today-${++requests}`, itemId, quantity });
const past = await order('Orla Miller', miller, -3, { jobNumber: 'J-77', locationId: table }), due = await order('Festival <b>Süd</b>', null, 0), later = await order('Orla Miller', miller, 5);
await aside(past, cable, 2); await aside(past, nuts, 3); await aside(later, cable, 1);
await go('/'); ok(same(await groups(), ['Checkout time overdue 3', 'Overdue prepared orders 2', 'Maintenance due 1']), 'the group stands between the others', `${await groups()}`);
const rows = page.locator('.il-job').filter({ has: page.locator('a.il-open') }), texts = (await rows.allInnerTexts()).map(flat);
ok(texts.length === 2 && texts[0].endsWith(`Overdue Orla Miller Prepared order ${past} · 5 pieces · Due Table · Job J-77 Open prepared order`) && texts[1].endsWith(`Review today Festival <b>Süd</b> Prepared order ${due} · 0 pieces Open prepared order`), 'a row: its day, for whom, and what is in it', texts.join(' | '));
ok((await figures()).endsWith('3 Checked Out Set aside: 6'), 'what is set aside stands below the figure and is not in it', await figures()); await page.screenshot({ path: shots + 'all.png', fullPage: true });
await page.locator('button.il-open', { hasText: 'Due Tent' }).focus(); await page.keyboard.press('ArrowDown'); ok(await page.evaluate(() => document.activeElement.getAttribute('href')) === `/Orders?open=${past}`, 'the arrow keys reach it');
await page.keyboard.press('Enter'); await page.locator('#orderModal.show').waitFor(); ok(flat(await page.innerText('#order-title')) === `Prepared order ${past}`, 'Enter opens its window');
await go('/'); const beside = await rows.nth(1).locator('.il-much').boundingBox(); await page.mouse.click(beside.x + beside.width / 2, beside.y + beside.height / 2); await page.locator('#orderModal.show').waitFor(); ok(flat(await page.innerText('#order-title')) === `Prepared order ${due}`, 'a click on the row beside the link too');
await go('/'); await page.getByRole('link', { name: 'Open prepared order: Orla Miller', exact: true }).click(); await page.locator('#orderModal.show').waitFor(); ok(page.url().includes('/Orders'), 'and its button');

// ── One kind ──
const all = await (async () => { await go('/'); return [await figures(), flat(await page.innerText('[data-fresh=side]'))]; })();
for (const [name, address, only] of [['Maintenance', 'maintenance', ['Maintenance due 1']], ['Checkout time overdue', 'checkouts', ['Checkout time overdue 3']], ['Overdue prepared orders', 'orders', ['Overdue prepared orders 2']]]) {
  await chip(name).click(); await page.waitForURL(`**/?todo=${address}`); await settled(page);
  ok(same(await chips(), chosen(name)) && same(await groups(), only) && same([await figures(), flat(await page.innerText('[data-fresh=side]'))], all), `"${name}" shows only its group, and the rest of the page is the same`, `${await groups()}`);
}
await page.screenshot({ path: shots + 'orders.png', fullPage: true });
await page.goBack(); await settled(page); ok(same(await groups(), ['Checkout time overdue 3']), 'back leads to the one before'); await go('/?todo=other'); ok(same(await chips(), chosen('All')), 'an address with anything else is all of it');

// ── Bookings in a filtered list ──
const checkIn = name => row(name).getByRole('button', { name: `Check In: ${name}`, exact: true });
await go('/?todo=checkouts'); await checkIn('Due Lamp').click(); await until(async () => (await row('Due Lamp').innerText()).includes('Checked in.')); await settled(page);
ok(same(await groups(), ['Checkout time overdue 2']) && same(await chips(), chosen('Checkout time overdue')) && (await figures()).includes('2 Checked Out'), 'a return: its row stays, the numbers follow', `${await groups()} ${await figures()}`);
await post('somebody else was faster', '/api/inventory/checkin', { recordId: taken }); await checkIn('Due Rope').click(); await until(async () => await row('Due Rope').count() === 0); await settled(page);
ok(same(await groups(), ['Checkout time overdue 1']) && same(await names(), ['Due Tent']) && same(await chips(), chosen('Checkout time overdue')) && page.url().endsWith('/?todo=checkouts'), 'a return that fails: the list is drawn anew and still shows one kind', `${await groups()} | ${await names()}`);
let let_go; const held = new Promise(done => { let_go = done; }); await page.route('**/api/inventory/checkin', async route => { await held; await route.abort(); });
await until(async () => { await checkIn('Due Tent').click(); return await checkIn('Due Tent').isDisabled(); }); await chip('Maintenance').focus(); let_go(); await row('Due Tent').locator('.il-wrong').waitFor(); await settled(page);
ok(await page.evaluate(() => document.activeElement.textContent) === 'Maintenance' && same(await names(), ['Due Tent']), 'one without an answer: the row says so, and the chip keeps the cursor', await list()); await page.unroute('**/api/inventory/checkin');

// ── The window of a client ──
await openClient(miller); const mine = page.locator('#client-orders'), said = (await mine.locator('[data-order]').allInnerTexts()).map(flat);
ok(said.length === 2 && said[0].startsWith(`Prepared order ${past} 5 pieces · Review on `) && said[0].endsWith('· Due Table · Job J-77 Overdue In preparation') && said[1].startsWith(`Prepared order ${later} 1 piece · Review on `) && said[1].endsWith('In preparation'), 'both that wait, the earlier one first', said.join(' | '));
await page.screenshot({ path: shots + 'client.png' }); await mine.locator('a').first().click(); await page.locator('#orderModal.show').waitFor(); ok(flat(await page.innerText('#order-title')) === `Prepared order ${past}`, 'and the way to it');
await openClient(roth); ok(await mine.count() === 0, 'another client has none'); await page.route('**/api/orders?client=*', route => route.abort()); await openClient(miller);
ok(await page.locator('#view-modal-body [role=alert]').count() === 1 && await page.locator('#view-modal-body dl').count() === 1, 'when they cannot be read the window says so and shows the rest', flat(await page.innerText('#view-modal-body'))); await page.unroute('**/api/orders?client=*');
await addUsers(page, [['duevera', 'Viewer']]);
const contextOf = async (user, more) => { const c = await browser.newContext({ baseURL: `http://localhost:${port}`, ...more }); await watchCalls(c); await c.addCookies([{ name: 'inv_session', value: (await signIn(port, false, user)).cookie, url: `http://localhost:${port}` }]); return watch(await c.newPage()); };
const viewer = await contextOf('duevera', { locale: 'en-US' }); await openClient(miller, viewer); ok(await viewer.locator('#client-orders a').count() === 2, 'a Viewer sees them');
await go('/?todo=orders', viewer); ok(same(await groups(viewer), ['Overdue prepared orders 2']) && await viewer.locator('.il-act a').count() === 2 && await viewer.locator('.il-act button').count() === 0, 'and the rows, each with the way to the order');

// Each state: due today with nothing in it, and ready, in a box on a shelf
const vogt = await client('Ida', 'Vogt'); db("insert into Locations (Name) values ('Due Shelf')"); db("insert into Locations (Name, ParentId) select 'Due Box', Id from Locations where Name='Due Shelf'"); const box = db("select Id from Locations where Name='Due Box'")[0].Id;
const nothing = await order('Ida Vogt', vogt, 0), ready = await order('Ida Vogt', vogt, 4, { jobNumber: 'J-78', locationId: box }); await aside(ready, cable, 4); await post('it is ready', `/api/orders/${ready}/ready`, { ready: true });
const states = async () => { await openClient(vogt); return (await mine.locator('[data-order]').allInnerTexts()).map(text => flat(text).replace(/Review on \w+ \d+, \d+/, 'Review on ...')); };
const first = `Prepared order ${nothing} 0 pieces · Review on ... Review today Nothing set aside yet`, second = `Prepared order ${ready} 4 pieces · Review on ... · Due Box, on Due Shelf`; let now = await states();
ok(same(now, [first, `${second} · Job J-78 Ready to hand over`]), 'due today and empty, and one that is ready, with every place it is in', now.join(' | ')); await page.screenshot({ path: shots + 'client-states.png' });
setting('module.jobs.enabled', 'false'); now = await states(); ok(same(now, [first, `${second} Ready to hand over`]), 'without the jobs there is no job number', now.join(' | ')); setting('module.jobs.enabled', 'true');

// ── German on a phone ──
const wide = (p, at) => p.evaluate(at => [...document.querySelectorAll(`${at}, ${at} *`)].filter(el => { const r = el.getBoundingClientRect(); return r.width > 0 && !el.closest('.il-chips') && (r.left < 0 || r.right > innerWidth + 0.5 || el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).display !== 'inline'); }).map(el => `${el.tagName} ${el.className} ${el.textContent.slice(0, 30)}`).join(' | '), at);
for (const scheme of ['light', 'dark']) {
  const p = await contextOf('testadmin', { locale: 'de-DE', viewport: { width: 390, height: 844 }, colorScheme: scheme, hasTouch: true });
  await p.addInitScript(look => localStorage.setItem('it-theme', look), scheme); await go('/', p); const shown = flat(await p.innerText('#todo-list'));
  ok(['Überfällige Bereitstellungen', 'Wiedervorlage heute', `Bereitstellung ${past}`, 'Bereitstellung öffnen', 'Ausleihzeit überschritten'].every(text => shown.includes(text)) && await wide(p, '#todo') === '' && await wide(p, '.il-sums') === '', `${scheme}: the overview`, `${shown} ${await wide(p, '#todo')} ${await wide(p, '.il-sums')}`);
  ok(await p.evaluate(() => document.documentElement.scrollWidth - innerWidth) <= 0, `${scheme}: nothing is wider than the screen`); await p.screenshot({ path: `${shots}phone-${scheme}.png`, fullPage: true });
  await go('/?todo=orders', p); const at = await p.locator('.il-chip[aria-current]').boundingBox(); ok(at.x >= 0 && at.x + at.width <= 390 && at.height >= 44, `${scheme}: the chosen chip is in sight, and wide enough for a finger`, JSON.stringify(at)); await p.screenshot({ path: `${shots}phone-orders-${scheme}.png`, fullPage: true });
  await openClient(miller, p); ok(flat(await p.innerText('#client-orders')).includes('Bereitstellungen') && await wide(p, '#client-orders') === '' && (await p.locator('#client-orders a').first().boundingBox()).height >= 44, `${scheme}: the window of the client`, `${flat(await p.innerText('#client-orders'))} ${await wide(p, '#client-orders')}`);
  await p.locator('#client-orders').scrollIntoViewIfNeeded(); await p.screenshot({ path: `${shots}phone-client-${scheme}.png` });
  await openClient(vogt, p); const said = flat(await p.innerText('#client-orders')); ok(['Wiedervorlage heute', 'Due Box, in Due Shelf'].every(text => said.includes(text)) && await wide(p, '#client-orders') === '', `${scheme}: and each state in it`, `${said} ${await wide(p, '#client-orders')}`);
  await p.locator('#client-orders').scrollIntoViewIfNeeded(); await p.screenshot({ path: `${shots}phone-client-states-${scheme}.png` }); await p.context().close();
}
await post('Vogt needs nothing any more', `/api/orders/${nothing}/cancel`, { requestId: 'today-c3', lines: [] }); await post('and gives back what was ready', `/api/orders/${ready}/cancel`, { requestId: 'today-c4', lines: [{ itemId: cable, unitId: null, quantity: 4 }] });

// ── Off again, until the last overdue one is over ──
module(false); await go('/'); ok(same(await chips(), chosen('All')) && (await groups()).includes('Overdue prepared orders 2'), 'switched off the chips stay as long as one is overdue', `${await groups()}`);
await openClient(miller); ok(await mine.locator('[data-order]').count() === 2, 'and the client still has them');
const lines = [{ itemId: cable, unitId: null, quantity: 2 }, { itemId: nuts, unitId: null, quantity: 3 }];
await post('one is cancelled', `/api/orders/${past}/cancel`, { requestId: 'today-c1', lines }); await post('the other as well', `/api/orders/${due}/cancel`, { requestId: 'today-c2', lines: [] });
await go('/?todo=orders'); ok(await page.locator('.il-chip').count() === 0 && same(await groups(), ['Overdue 1', 'Maintenance due 1']) && (await figures()).endsWith('Set aside: 1'), 'then the list is as before, and the line counts what still waits', `${await groups()} ${await figures()}`);
await post('the last one is handed over', `/api/orders/${later}/handover`, { requestId: 'today-h1', lines: [{ itemId: cable, unitId: null, quantity: 1 }], clientId: miller, forName: 'Orla Miller' });
asked.length = 0; await openClient(miller); ok(await mine.count() === 0 && asked.length === 0 && flat(await page.innerText('#client-history')).includes('Due Cable'), 'handed over it is an ordinary checkout of the client');
ok(errors.length === 0, 'no error in the pages', errors.join(' | '));
await browser.close(); summary();
