// t-prepared.mjs <port>: what is set aside in a prepared order (#454) wherever stock is shown. The orders are written into the database (t-orders
// makes them on their page): a numbered piece and two others of an item with one with Kim and one in check, and some of a consumable that expires. The Inventory page with its chip, the
// view of both items, the scan window, the Terminal, "Scan several", the label of the location and the reports say in which order they are and link to it, and
// nothing there books them. What is not set aside works as ever. Once in German, as wide as a phone.
import { open, ok, summary, until, settled, watchCalls, signIn, apiPost, out, holds, dbFile } from './lib.mjs'; import { openDb } from './db.mjs';
const port = +process.argv[2], shots = out(port), flat = text => text.replace(/\s+/g, ' ').trim();
const db = (sql, ...a) => { const d = openDb(dbFile(port)); try { return d.prepare(sql).all(...a); } finally { d.close(); } };
const add = (name, sku, type, quantity) => {
  db(`insert into InventoryItems (Name, SKU, ItemType, Quantity, MinimumQuantity, CheckedOutCount, LostCount, OutForMaintenanceCount, Location, LocationRequired, IsPublic, IsMetadataMatched, CreatedByUserId, CreatedAt, UpdatedAt)
    values (?, ?, ?, ?, 0, 0, 0, 0, 'Prep Shelf', 0, 0, 0, 1, '2026-01-01 00:00:00', '2026-01-01 00:00:00')`, name, sku, type, quantity);
  return db('select Id from InventoryItems where SKU=?', sku)[0].Id;
};
const place = name => { db('insert into Locations (Name) values (?)', name); return db('select Id from Locations where Name=?', name)[0].Id; };
place('Prep Shelf'); const table = place('Prep Table with a rather long name'), returns = place('Prep Returns'); db('insert into CheckPlaces (LocationId) values (?)', returns);
const drill = add('Prep Drill', 'PRE-1', 1, 8), glue = add('Prep Glue', 'PRE-2', 0, 5), all = add('Prep Saw', 'PRE-3', 1, 1);
db('update InventoryItems set ExpiryDate=? where Id=?', new Date(Date.now() + 5 * 864e5).toISOString().slice(0, 10), glue);

const { browser, page } = await open(port, { locale: 'en-US', onContext: watchCalls }); await holds(page.context());
const errors = [], watch = p => { p.on('pageerror', e => errors.push(e.message)); return p; }; watch(page);
await page.goto('/Inventory');
const chip = p => p.locator('a[href*="state=aside"]');
ok(await chip(page).count() === 0 && !(await page.content()).includes('Prepared'), 'without an order the Inventory page has nothing of it');
const post = async (what, url, body) => { const r = await apiPost(page, url, body); ok(r.ok(), what, r.ok() ? '' : await r.text()); };
await post('PD-1 is entered', '/api/inventory/units/add', { itemId: drill, serialNumber: 'PD-1' }); await post('PD-2 is entered', '/api/inventory/units/add', { itemId: drill, serialNumber: 'PD-2' });
await post('Kim gets one', '/api/inventory/checkout', { itemId: drill, checkedOutBy: 'Kim', quantity: 1 });
await post('one is in check', '/api/scan/move', { requestId: 'prep-1', locationId: returns, check: true, rows: [{ itemId: drill, quantity: 1, recordId: 0 }] });
const unit = db('select Id from ItemUnits where SerialNumber=?', 'PD-1')[0].Id, HOUR_AGO = new Date(Date.now() - 36e5).toISOString().slice(0, 19).replace('T', ' ');
const order = (name, location) => {
  db(`insert into PreparedOrders (ForName, LocationId, ReviewOn, CreatedAt, CreatedBy) values (?, ?, '2027-01-20', ?, 'testadmin')`, name, location, HOUR_AGO);
  return db('select max(Id) as Id from PreparedOrders')[0].Id;
};
/** As the server does it: a record in check without a place, which says its order. */
const aside = (id, item, quantity, unitId = null) => {
  db(`insert into CheckoutRecords (InventoryItemId, Quantity, CheckedOutBy, CheckedOutAt, IsLost, UnitId) values (?, ?, ?, ?, 0, ?)`, item, quantity, `Prepared order ${id}`, HOUR_AGO, unitId);
  const [{ Id: record }] = db('select max(Id) as Id from CheckoutRecords'); db('insert into CheckRecords (CheckoutRecordId, LocationId) values (?, null)', record); db('insert into PreparedRecords (CheckoutRecordId, OrderId) values (?, ?)', record, id);
  db('update InventoryItems set CheckedOutCount = CheckedOutCount + ? where Id = ?', quantity, item);
};
const miller = order('Miller <b>&</b> Söhne', table), roth = order('Roth', null);
aside(miller, drill, 1, unit); aside(miller, drill, 2); aside(roth, all, 1);
for (const [id, quantity] of [[miller, 3], [roth, 2]]) db('insert into PreparedConsumables (OrderId, InventoryItemId, Quantity) values (?, ?, ?)', id, glue, quantity);
db('update InventoryItems set Quantity = 0 where Id = ?', glue);
const FOR = `In prepared order ${miller} for Miller <b>&</b> Söhne, Prep Table with a rather long name`, way = (at, id) => at.locator(`a[href="/Orders?open=${id}"]`), REFUSED = `belongs to prepared order ${miller}. Open it to book it.`;
const says = async at => ((await at.count()) ? flat(await at.first().innerText()) : '-');

// ── The Inventory page and the view of an item ──
await page.goto('/Inventory'); ok(await chip(page).count() > 0, 'now it has a chip for them'); await page.goto('/Inventory?state=aside'); await settled(page); const names = flat(await page.innerText('#inv-tbody'));
ok(['Prep Drill', 'Prep Glue', 'Prep Saw'].every(name => names.includes(name)) && await page.locator('#inv-tbody tr').count() === 3, 'the chip lists what has something set aside, consumables too', names); await page.screenshot({ path: shots + 'inventory.png' });
const view = async (p, id) => { await p.goto('/Inventory'); await p.evaluate(id => openItemModal(id), id); await settled(p); };
await view(page, drill); const rows = page.locator('#active-checkouts-list .il-out'), mine = rows.filter({ hasText: FOR });
ok(await rows.count() === 4 && await mine.count() === 2 && await way(mine, miller).count() === 2 && await mine.locator('button').count() === 0, 'the view: two rows of the order, each with the way there and no button', (await rows.allInnerTexts()).map(flat).join(' | '));
ok(await rows.filter({ hasText: 'Kim' }).locator('button').count() > 0 && await page.innerText('#modal-stat-aside') === '3', 'the row of Kim has its buttons, and the number is there', await says(page.locator('#modal-stats'))); await page.screenshot({ path: shots + 'view.png' });
const numbered = page.locator('#serials-section [data-piece]', { hasText: 'PD-1' }); ok((await says(numbered)).includes(FOR) && await numbered.locator('[data-write-off]').count() === 0, 'and the list of the numbers says it of PD-1', await says(numbered));
await view(page, glue); const lines = page.locator('#modal-aside [data-aside]'); ok(await lines.count() === 2 && (await says(lines)).includes(`Set aside: 3 in prepared order ${miller} for Miller <b>&</b> Söhne`) && await way(lines, roth).count() === 1, 'a consumable has a line for each order', await says(page.locator('#modal-aside'))); await page.screenshot({ path: shots + 'view-glue.png' });
await view(page, all); ok(await page.locator('#modal-aside').count() === 0 && (await says(page.locator('#active-checkouts-list'))).includes(`In prepared order ${roth} for Roth`), 'the next item has no lines of the last one');
await view(page, glue); await page.evaluate(id => openEditModal(id), glue); await settled(page); const type = page.locator('#edit-type-display');
ok((await says(type)).includes(`Cannot convert: prepared order ${miller} has pieces of it. Put them back first.`) && await type.locator('button').count() === 0 && await says(page.locator('#edit-quantity-help')) === 'Set aside: 5', 'the edit window: it cannot be converted, and how much is set aside', `${await says(type)} ${await says(page.locator('#edit-quantity-help'))}`);

// ── The scan window ──
const shown = (p, id) => p.evaluate(id => new Promise(done => { document.getElementById(id).addEventListener('shown.bs.modal', () => done(), { once: true }); }), id);
const typed = async (p, code) => { await p.evaluate(() => new Promise(next => setTimeout(next, 220))); await p.keyboard.type(code); await p.keyboard.press('Enter'); await settled(p); };
// The rows of an order have no button, and the one in check beside them has that to write it off
const bare = async (rows, id) => { const its = rows.filter({ has: way(page, id) }); return await its.count() === 2 && await its.locator('button').count() === 0 && await rows.filter({ hasText: 'In check: Prep Returns' }).locator('[data-write-off]').count() === 1; };
const isAside = async card => await card.locator('[data-state]').getAttribute('data-state') === 'aside' && await says(card.locator('[data-state]')) === 'Prepared';
const label = `LOC${String(table).padStart(5, '0')}`, openScan = async p => { await p.goto('/Inventory'); const there = shown(p, 'scannerModal'); await p.evaluate(() => openScannerModal()); await there; await settled(p); };
await openScan(page); await typed(page, 'PD-1'); const card = page.locator('#reusable-actions [data-unit]');
ok((await says(card)).includes(FOR) && await isAside(card) && await way(card, miller).count() === 1 && await card.locator('button').count() === 0, 'the card of the piece: its order, and nothing to press but the way there', await says(card)); await page.screenshot({ path: shots + 'card.png' });
await typed(page, 'PD-2'); const one = card.locator('[data-one]').filter({ hasText: FOR }); ok(await one.count() === 1 && await way(one, miller).count() === 1 && await one.locator('button').count() === 0, 'a piece that may be one of the others there: the way to the order, and no return', await says(card));
await typed(page, 'PRE-1'); const held = page.locator('#checkout-list .il-out'); ok(await held.count() === 4 && await way(held, miller).count() === 2 && await held.filter({ hasText: 'Kim' }).locator('button').count() > 0 && await bare(held, miller), 'the item: its rows, and none of the order can be booked', (await held.allInnerTexts()).map(flat).join(' | '));
await typed(page, 'PRE-2'); ok(await page.locator('#scannerModal [data-aside]').count() === 2, 'the consumable'); await typed(page, label); const orders = page.locator('#scannerModal [data-orders] a');
ok(await orders.count() === 1 && flat(await orders.innerText()) === `Prepared order ${miller} Miller <b>&</b> Söhne 6 pieces Review on Jan 20, 2027` && await orders.getAttribute('href') === `/Orders?open=${miller}`, 'the label of the location lists the order that stands there', await says(orders)); await page.screenshot({ path: shots + 'label.png' });

// ── The Terminal, and "Scan several" there ──
const ready = p => until(() => p.evaluate(() => document.activeElement?.id === 'term-search-input')), active = p => p.locator('#term-active-list');
await page.goto('/Terminal'); await ready(page); await typed(page, 'PD-1'); const own = page.locator('#term-reusable [data-unit]'); ok((await says(own)).includes(FOR) && await isAside(own) && await way(own, miller).count() === 1 && await own.locator('button').count() === 0, 'the Terminal: the card of the piece', await says(own)); await page.screenshot({ path: shots + 'terminal.png' });
await typed(page, 'PRE-1'); const shownThere = await says(active(page)); ok(['Kim', 'In check: Prep Returns', FOR].every(text => shownThere.includes(text)) && await way(active(page), miller).count() === 2 && await bare(active(page).locator('.term-co-item'), miller), 'and of the item, whose rows of the order cannot be booked', shownThere);
await typed(page, 'PRE-2'); const stats = page.locator('#term-stats [data-aside]'); ok(await stats.count() === 2 && (await says(stats)).includes(`Set aside: 3 in prepared order ${miller} for Miller <b>&</b> Söhne`) && await way(stats, roth).count() === 1, 'the consumable there', await says(page.locator('#term-stats')));
await page.goto('/Terminal'); await page.click('#term-list-btn'); await settled(page); const list = page.locator('#term-list-box'); await typed(page, 'PD-1');
ok(await until(async () => (await list.innerText()).includes(`Prep Drill (S/N PD-1) ${REFUSED}`)), 'in a list the row of the piece is refused', flat(await list.innerText()));
await typed(page, 'PD-2'); await list.locator('[data-act=whose]', { hasText: 'It was on the shelf' }).click(); await typed(page, `LOC${String(returns).padStart(5, '0')}`); ok(await until(async () => (await list.innerText()).includes('From the shelf into check')) && (await list.innerText()).includes(REFUSED), 'and the one beside it works', flat(await list.innerText())); await page.screenshot({ path: shots + 'list.png' });

// ── The reports ──
const report = async (p, query) => { await p.goto(`/Reports?${query}`); await settled(p); return flat(await p.innerText('.page-content')); };
const standing = await report(page, 'tab=checkout&show=Prepared'); ok(standing.includes('Prep Drill') && standing.includes('Prep Saw') && standing.includes(`Prepared order ${miller}`) && !(await page.innerText('#checkout-table')).includes('Kim'), 'the report of what is out has a list of them', standing); await page.screenshot({ path: shots + 'report.png' });
const expiry = await report(page, 'tab=expiry'); ok(expiry.includes('Prep Glue') && expiry.includes('Set aside: 5'), 'the glue expires, although all of it is set aside', expiry);
await page.goto('/'); await settled(page); ok(flat(await page.innerText('main')).includes('Prep Glue'), 'on the overview too');

// ── In German on a phone ──
const context = await browser.newContext({ baseURL: `http://localhost:${port}`, locale: 'de-DE', viewport: { width: 390, height: 844 } }); await watchCalls(context); await holds(context);
await context.addCookies([{ name: 'inv_session', value: (await signIn(port)).cookie, url: `http://localhost:${port}` }]); const p = watch(await context.newPage());
const wide = at => p.evaluate(at => [...document.querySelectorAll(`${at}, ${at} *`)].filter(el => { const r = el.getBoundingClientRect(); return r.width > 0 && (r.left < 0 || r.right > innerWidth + 0.5); }).map(el => `${el.tagName} ${el.className}`).join(' | '), at);
const DE = `In Bereitstellung ${miller} für Miller <b>&</b> Söhne, Prep Table with a rather long name`;
await view(p, drill); ok((await says(p.locator('#active-checkouts-list'))).includes(DE) && await wide('#active-checkouts-list') === '' && await wide('#modal-stats') === '', 'German on a phone: the view of an item', `${await says(p.locator('#active-checkouts-list'))} ${await wide('#active-checkouts-list')} ${await wide('#modal-stats')}`); await p.screenshot({ path: shots + 'phone-view-de.png' });
await view(p, glue); ok((await says(p.locator('#modal-aside'))).includes(`Bereitgelegt: 3 in Bereitstellung ${miller}`) && await wide('#modal-aside') === '', 'of a consumable', `${await says(p.locator('#modal-aside'))} ${await wide('#modal-aside')}`); await p.screenshot({ path: shots + 'phone-glue-de.png' });
await openScan(p); await typed(p, 'PD-1'); ok((await says(p.locator('#reusable-actions [data-unit]'))).includes(DE) && await wide('#reusable-actions') === '', 'the card of the piece', await wide('#reusable-actions')); await p.screenshot({ path: shots + 'phone-card-de.png' });
await typed(p, label); ok((await says(p.locator('#scannerModal [data-orders]'))).includes(`Bereitstellung ${miller}`) && await wide('#scannerModal [data-orders]') === '', 'the label', `${await says(p.locator('#scannerModal [data-orders]'))} ${await wide('#scannerModal [data-orders]')}`); await p.screenshot({ path: shots + 'phone-label-de.png' });
await p.goto('/Terminal'); await until(() => p.evaluate(() => document.readyState === 'complete')); await typed(p, 'PRE-1'); ok((await says(active(p))).includes(DE) && await wide('#term-active-list') === '', 'the Terminal', await wide('#term-active-list')); await p.screenshot({ path: shots + 'phone-terminal-de.png' });
await p.goto('/Inventory?state=aside'); ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth) && flat(await p.innerText('main')).includes('Bereitgelegt'), 'the Inventory page'); await p.screenshot({ path: shots + 'phone-inventory-de.png' });

ok(errors.length === 0, 'no script errors', errors.join(' | ')); summary(); await browser.close();
