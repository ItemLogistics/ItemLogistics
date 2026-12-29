// t-condition-place.mjs <port>: the standard location of a condition (#455), from the settings to the report. It is chosen in the settings; the card of the
// scan window and that of the Terminal then have a button that puts the piece there, into check or onto a shelf, also from whoever has it, and the view of
// the item has one once a condition was chosen in it; any other label still works; what is not certain is asked in "Scan several"; a Viewer has none. The
// overview leaves out what is in check where its condition is kept and says so in one line, with the way to the report. The location is renamed, put
// together with another one and deleted. Once in German, as wide as a phone.
import { open, ok, summary, until, settled, watchCalls, addUsers, signIn, apiPost, out, holds, dbFile } from './lib.mjs'; import { openDb } from './db.mjs';
const port = +process.argv[2], shots = out(port), flat = text => text.replace(/\s+/g, ' ').trim();
const db = (sql, ...a) => { const d = openDb(dbFile(port)); try { return d.prepare(sql).all(...a); } finally { d.close(); } };
const placeId = name => db('select Id from Locations where Name=?', name)[0]?.Id, label = id => 'LOC' + String(id).padStart(5, '0');
const add = (name, sku, quantity) => {
  db(`insert into InventoryItems (Name, SKU, ItemType, Quantity, MinimumQuantity, CheckedOutCount, LostCount, OutForMaintenanceCount, Location, LocationRequired, IsPublic, IsMetadataMatched, CreatedByUserId, CreatedAt, UpdatedAt)
    values (?, ?, 1, ?, 0, 0, 0, 0, 'Cond Shelf', 0, 0, 0, 1, '2026-01-01 00:00:00', '2026-01-01 00:00:00')`, name, sku, quantity);
  return db('select Id from InventoryItems where SKU=?', sku)[0].Id;
};
for (const name of ['Cond Shelf', 'Cond Bench', 'Cond Returns', 'Cond Repair', 'Cond Other']) db('insert into Locations (Name) values (?)', name);
for (const name of ['Cond Bench', 'Cond Returns']) db('insert into CheckPlaces (LocationId) values (?)', placeId(name));
const meter = add('Cond Meter', 'CND-1', 5), loose = add('Cond Loose', 'CND-2', 3);
const unitOf = serial => db('select Id from ItemUnits where SerialNumber=?', serial)[0].Id;
/** Where a piece is: in check there, with somebody, or on its own shelf ("item": where its item is). */
const where = serial => {
  const [open] = db('select r.CheckedOutBy b, k.CheckoutRecordId c, l.Name p from CheckoutRecords r left join CheckRecords k on k.CheckoutRecordId=r.Id left join Locations l on l.Id=k.LocationId where r.UnitId=? and r.CheckedInAt is null', unitOf(serial));
  const [shelf] = db('select l.Name n from ItemUnits u left join Locations l on l.Id=u.LocationId where u.Id=?', unitOf(serial));
  return open ? (open.c ? `check ${open.p}` : `out ${open.b}`) : `shelf ${shelf.n ?? 'item'}`;
};
const setTo = (serial, name) => db('update ItemUnits set ConditionId=(select Id from Conditions where Name=?) where Id=?', name, unitOf(serial));

const { browser, page } = await open(port, { locale: 'en-US', onContext: watchCalls }); await holds(page.context());
const errors = [], asked = [], sent = [], watch = p => { p.on('pageerror', e => errors.push(e.message)); p.on('dialog', d => { asked.push(d.message()); return d.accept(); });
  p.on('request', r => { if (r.method() === 'POST' && r.url().includes('/api/scan/move')) sent.push(r.postDataJSON()); }); return p; }; watch(page);
await addUsers(page, [['placestaff', 'Staff'], ['placeviewer', 'Viewer']]);
const as = async (username, options = {}) => {
  const context = await browser.newContext({ baseURL: `http://localhost:${port}`, locale: 'en-US', ...options }); await watchCalls(context); await holds(context);
  await context.addCookies([{ name: 'inv_session', value: (await signIn(port, false, username)).cookie, url: `http://localhost:${port}` }]);
  return watch(await context.newPage());
};
await page.goto('/Inventory');
for (const [item, serial] of [[meter, 'PM-1'], [meter, 'PM-2'], [meter, 'PM-3'], [meter, 'PM-4']]) { const r = await apiPost(page, '/api/inventory/units/add', { itemId: item, serialNumber: serial }); ok(r.ok(), `${serial} is entered`, r.ok() ? '' : await r.text()); }

const shown = (p, id) => p.evaluate(id => new Promise(done => { document.getElementById(id).addEventListener('shown.bs.modal', () => done(), { once: true }); }), id);
const windowOf = (p, at = '#reusable-actions') => ({ card: p.locator(`${at} [data-unit]`), put: p.locator(`${at} [data-put]`),
  open: async () => { await p.goto('/Inventory'); const there = shown(p, 'scannerModal'); await p.evaluate(() => openScannerModal()); await there; await settled(p); },
  scan: async code => { await p.evaluate(() => new Promise(next => setTimeout(next, 220))); await p.keyboard.type(code); await p.keyboard.press('Enter'); await settled(p); } });
const choose = async (place, name) => { await place.locator('[data-set-condition]').click(); await place.page().locator('.il-conditions [data-set]', { hasText: name }).click(); await settled(place.page()); };
const says = async button => ((await button.count()) ? flat(await button.innerText()) : '-');
const save = button => Promise.all([page.waitForNavigation(), page.click(button)]);
const w = windowOf(page);

// ── Settings: with a location, with none, and changed ──
await page.goto('/Settings?tab=conditions');
const create = async (name, place) => { const there = shown(page, 'addConditionModal'); await page.click('[data-bs-target="#addConditionModal"]'); await there; await page.fill('#add-condition-name', name); if (place) await page.selectOption('#add-condition-place', { label: place }); if (name === 'Broken') await page.screenshot({ path: shots + 'settings-add.png' }); await save('#addConditionModal button[type=submit]'); await settled(page); };
const edit = async (name, place) => { await page.goto('/Settings?tab=conditions'); const there = shown(page, 'editConditionModal'); await page.click(`.js-edit-condition[data-name="${name}"]`); await there; const had = await page.locator('#editConditionPlace option:checked').innerText(); await page.selectOption('#editConditionPlace', { label: place }); await save('#editConditionModal button[type=submit]'); return flat(had); };
await create('Broken', 'Cond Bench (Check place)'); await create('Loan only');
const list = async () => (await page.locator('#conds-tbody tr').allInnerTexts()).map(flat).join('|');
ok(await list() === 'Broken Standard location: Cond Bench (Check place) 0|Loan only 0', 'the list says where each is kept', await list());
ok(await edit('Loan only', 'Cond Repair') === 'No standard location' && await list() === 'Broken Standard location: Cond Bench (Check place) 0|Loan only Standard location: Cond Repair 0', 'and it can be chosen later', await list()); await page.screenshot({ path: shots + 'settings.png' });

// ── The scan window: chosen, offered, booked ──
await w.open(); await w.scan('PM-1'); ok(await says(w.put) === '-', 'a piece without a condition has no button');
await choose(w.card, 'Broken'); ok(await until(async () => await says(w.put) === 'Put at Cond Bench From the shelf into check'), 'right after a condition was chosen it is there, and says what happens', await says(w.put)); await page.screenshot({ path: shots + 'card.png' });
ok(where('PM-1') === 'shelf item' && sent.length === 0, 'nothing is booked by that', where('PM-1'));
await w.put.click(); await settled(page); ok(where('PM-1') === 'check Cond Bench' && sent.length === 1, 'one press puts it into check', `${where('PM-1')} ${sent.length}`);
ok(await until(async () => await says(w.put) === '-' && flat(await w.card.innerText()).includes('In check')), 'there, the card has no button any more', flat(await w.card.innerText())); await page.screenshot({ path: shots + 'card-there.png' });
await w.scan('PM-1'); ok(await w.card.isVisible() && await says(w.put) === '-', 'nor when it is scanned again');

// Any other label works as ever
setTo('PM-2', 'Broken'); await w.scan('PM-2'); ok(await says(w.put) === 'Put at Cond Bench From the shelf into check', 'a scan of a piece with a condition offers it', await says(w.put));
await w.scan(label(placeId('Cond Other'))); const move = page.locator('#scan-location [data-move]'); ok(await move.count() === 1, 'the label of another shelf is still an answer', flat(await page.innerText('#scan-location')));
await move.click(); await settled(page); ok(where('PM-2') === 'shelf Cond Other', 'and moves the piece there', where('PM-2'));

// ── Staff on the Terminal: from whoever has it, onto a shelf, a double press ──
let r = await apiPost(page, '/api/inventory/checkout', { itemId: meter, unitId: unitOf('PM-2'), checkedOutBy: 'Anna', quantity: 1 }); ok(r.ok(), 'Anna gets the piece', r.ok() ? '' : await r.text());
const staff = await as('placestaff'), t = windowOf(staff, '#term-reusable'); await staff.goto('/Terminal'); await until(() => staff.evaluate(() => document.activeElement?.id === 'term-search-input'));
await t.scan('PM-2'); ok(await says(t.put) === 'Put at Cond Bench Return from Anna, then into check', 'Terminal: the button says that the loan ends', await says(t.put)); await staff.screenshot({ path: shots + 'terminal.png' });
sent.length = 0; await t.put.dblclick(); await settled(staff); ok(where('PM-2') === 'check Cond Bench' && new Set(sent.map(b => b.requestId)).size === 1 && db('select count(*) n from CheckoutRecords where UnitId=?', unitOf('PM-2'))[0].n === 2, 'pressed twice it is booked once', `${where('PM-2')} ${sent.length}`);
await t.scan('PM-3'); await choose(t.card, 'Loan only'); ok(await until(async () => await says(t.put) === 'Put at Cond Repair Usual place: Cond Repair'), 'Terminal: an ordinary shelf becomes its usual place', await says(t.put));
await t.put.click(); await settled(staff); ok(where('PM-3') === 'shelf Cond Repair', 'and it is', where('PM-3'));
await t.scan('PM-2'); await choose(t.card, 'Loan only'); ok(await until(async () => await says(t.put) === 'Put at Cond Repair Check finished. Usual place becomes Cond Repair'), 'Terminal: out of check onto the shelf', await says(t.put));
await t.put.click(); await settled(staff); ok(where('PM-2') === 'shelf Cond Repair' && await until(async () => await says(t.put) === '-'), 'released and there', where('PM-2'));

// ── Not certain where it was: asked in the list ──
r = await apiPost(page, '/api/inventory/checkout', { itemId: loose, checkedOutBy: 'Ben', quantity: 1 }); ok(r.ok(), 'one is out without a number', r.ok() ? '' : await r.text());
r = await apiPost(page, '/api/inventory/units/add', { itemId: loose, serialNumber: 'PL-1' }); ok(r.ok(), 'and a number is entered after that', r.ok() ? '' : await r.text()); setTo('PL-1', 'Broken');
await w.open(); await w.scan('PL-1'); ok(await says(w.put) === 'Put at Cond Bench Choose in the list', 'not certain: it leads to the list', await says(w.put)); await page.screenshot({ path: shots + 'unsure.png' });
sent.length = 0; await w.put.click(); await settled(page); const listed = page.locator('#scan-list-box [data-i]'); ok(await until(async () => await listed.count() === 1) && flat(await listed.innerText()).includes('It was on the shelf') && flat(await listed.innerText()).includes('This is the one from Ben') && sent.length === 0, 'which asks where it was', (await listed.allInnerTexts()).map(flat).join(' | ')); await page.screenshot({ path: shots + 'unsure-list.png' });

// ── In the view of the item: once a condition was chosen in it ──
const row = (p, text) => p.locator('#serials-section [data-piece]', { hasText: text });
await page.goto('/Inventory'); await page.evaluate(id => openItemModal(id), meter); await settled(page); ok(await page.locator('#serials-section [data-put]').count() === 0, 'the view of an item offers nothing by itself');
await choose(row(page, 'PM-4'), 'Broken'); ok(await until(async () => await says(row(page, 'PM-4').locator('[data-put]')) === 'Put at Cond Bench From the shelf into check'), 'it does in the row where one was chosen', await says(row(page, 'PM-4').locator('[data-put]'))); await page.screenshot({ path: shots + 'view.png' });
await row(page, 'PM-4').locator('[data-put]').click(); await settled(page); ok(where('PM-4') === 'check Cond Bench' && await until(async () => await page.locator('#serials-section [data-put]').count() === 0), 'and books it', where('PM-4'));

// Not once more after the next booking, nor when the item is opened again
const openOf = serial => db('select Id from CheckoutRecords where UnitId=? and CheckedInAt is null', unitOf(serial))[0]?.Id, view = async id => { await page.evaluate(id => openItemModal(id), id); await settled(page); };
await page.locator('#active-checkouts-list button', { hasText: 'OK, back to stock' }).first().waitFor(); await page.evaluate(id => handleCheckIn(id, true), openOf('PM-4')); await settled(page);
ok(where('PM-4') === 'shelf item' && await until(async () => flat(await row(page, 'PM-4').innerText()).includes('On the shelf')) && await row(page, 'PM-4').locator('[data-put]').count() === 0, 'released in the same view, it is not offered again', `${where('PM-4')} ${flat(await row(page, 'PM-4').innerText())}`);
await choose(row(page, 'PM-4'), 'Loan only'); await choose(row(page, 'PM-4'), 'Broken'); ok(await until(async () => await row(page, 'PM-4').locator('[data-put]').count() === 1), 'chosen again it is');
await view(loose); await view(meter); ok(await until(async () => await row(page, 'PM-4').count() === 1) && await page.locator('#serials-section [data-put]').count() === 0, 'nor after the item was left and opened again');

// ── Handed out elsewhere while the card is open: the button ends no loan it does not name ──
await w.open(); await w.scan('PM-4'); ok(await says(w.put) === 'Put at Cond Bench From the shelf into check', 'the card has it on the shelf', await says(w.put));
r = await apiPost(page, '/api/inventory/checkout', { itemId: meter, unitId: unitOf('PM-4'), checkedOutBy: 'Anna', quantity: 1 }); ok(r.ok(), 'then Anna gets it on another device', r.ok() ? '' : await r.text());
await w.put.click(); await settled(page); ok(where('PM-4') === 'out Anna' && await until(async () => (await page.innerText('#scannerModal')).includes('S/N PM-4 is already checked out to Anna.')), 'pressed on the old card it is refused, and says why', where('PM-4')); await page.screenshot({ path: shots + 'refused.png' });
await w.scan('PM-4'); ok(await says(w.put) === 'Put at Cond Bench Return from Anna, then into check', 'scanned again the button says that the loan ends', await says(w.put)); await w.put.click(); await settled(page); ok(where('PM-4') === 'check Cond Bench', 'and it does', where('PM-4'));

// ── A Viewer ──
const viewer = await as('placeviewer'), v = windowOf(viewer); setTo('PM-3', 'Broken'); await v.open(); await v.scan('PM-3'); ok(flat(await v.card.innerText()).includes('Broken') && await says(v.put) === '-', 'a Viewer has no button', flat(await v.card.innerText()));

// ── The overview and the report ──
const group = p => p.locator('#todo-list [data-check], .il-todo .il-job', { hasText: 'Cond Meter' }), quiet = p => p.locator('[data-settled]');
await page.goto('/'); ok(await says(quiet(page)) === '2 pieces are in check at the standard location of their condition. View report' && await group(page).count() === 0, 'the overview: only a line for what is where it belongs', `${await says(quiet(page))} ${await group(page).count()}`); await page.screenshot({ path: shots + 'overview.png' });
ok(flat(await page.innerText('.il-sums')).includes('In check: 2'), 'the figure has them still', flat(await page.innerText('.il-sums')));
r = await apiPost(page, '/api/inventory/units/condition', { id: unitOf('PM-4'), conditionId: null }); ok(r.ok(), 'one loses its condition', r.ok() ? '' : await r.text());
await page.goto('/'); ok(await group(page).count() === 1 && (await says(quiet(page))).startsWith('1 piece is'), 'without its condition it is there to be checked', `${await group(page).count()} ${await says(quiet(page))}`); await page.screenshot({ path: shots + 'overview-group.png' });
await Promise.all([page.waitForNavigation(), quiet(page).locator('a').click()]); await settled(page); const reported = (await page.locator('#rpc-tbody tr:visible').allInnerTexts()).map(flat); ok(reported.length === 4 && reported.some(text => text.includes('PM-1') && text.includes('Broken')) && !reported.some(text => text.includes('PM-4')), 'the line leads to the report of the pieces with a condition', reported.join(' | '));

// ── The location renamed, put together with another one, deleted ──
const locations = async () => { await page.goto('/Settings?tab=locations'); await settled(page); };
const rename = async (from, to) => { await locations(); const there = shown(page, 'renameLocationModal'); await page.click(`button[data-name="${from}"][onclick^="openRename"]`); await there; await page.fill('#renameLocTo', to); await save('#renameLocSubmit'); };
await rename('Cond Repair', 'Cond Workshop'); await page.goto('/Settings?tab=conditions'); ok((await list()).includes('Loan only Standard location: Cond Workshop'), 'renamed: it stays', await list());
await rename('Cond Workshop', 'Cond Other'); await page.goto('/Settings?tab=conditions'); ok((await list()).includes('Loan only Standard location: Cond Other') && placeId('Cond Workshop') === undefined, 'put together: it goes along', await list());
asked.length = 0; await locations(); await save('form[data-name="Cond Other"] button'); ok(asked.at(-1)?.includes("Conditions that lose their standard location: 'Loan only'.") && placeId('Cond Other') === undefined, 'before it is deleted, the question names the condition', asked.join(' | '));
await page.goto('/Settings?tab=conditions'); ok(!(await list()).includes('Loan only Standard'), 'which has none then', await list());
setTo('PM-2', 'Loan only'); await w.open(); await w.scan('PM-2'); ok(await w.card.isVisible() && await says(w.put) === '-', 'and the card has no button', await says(w.put));

// ── In German on a phone, with long names ──
const LONG = 'Regal für defekte Geräte im Donaudampfschifffahrtsgesellschaftskeller'; db('insert into Locations (Name) values (?)', LONG); await edit('Loan only', LONG);
const german = await browser.newContext({ baseURL: `http://localhost:${port}`, locale: 'de-DE', viewport: { width: 390, height: 844 }, storageState: await page.context().storageState() }); await watchCalls(german); await holds(german); const p = watch(await german.newPage());
const wide = at => p.evaluate(at => [...document.querySelectorAll(`${at}, ${at} *`)].filter(el => { const r = el.getBoundingClientRect(); return r.width > 0 && (r.left < 0 || r.right > innerWidth + 0.5); }).map(el => `${el.tagName} ${el.className}`).join(' | '), at);
r = await apiPost(page, '/api/inventory/checkout', { itemId: meter, unitId: unitOf('PM-2'), checkedOutBy: 'Anna Berger', quantity: 1 }); ok(r.ok(), 'out again', r.ok() ? '' : await r.text());
const g = windowOf(p); await g.open(); await g.scan('PM-2'); ok(await says(g.put) === `Ablegen in ${LONG} Rückgabe von Anna Berger. Der feste Platz wird ${LONG}` && await wide('#reusable-actions') === '', 'German on a phone: the button, not wider than the page', `${await says(g.put)} ${await wide('#reusable-actions')}`); await p.screenshot({ path: shots + 'phone-card-de.png' });
await g.put.click(); await settled(p); ok(where('PM-2') === `shelf ${LONG}`, 'and it books', where('PM-2'));
await p.goto('/Terminal'); await until(() => p.evaluate(() => document.readyState === 'complete')); setTo('PM-4', 'Loan only'); const k = windowOf(p, '#term-reusable'); await k.scan('PM-4'); ok((await says(k.put)).startsWith(`Ablegen in ${LONG}`) && await wide('#term-reusable') === '', 'nor is it on the Terminal', `${await says(k.put)} ${await wide('#term-reusable')}`); await p.screenshot({ path: shots + 'phone-terminal-de.png' });
await p.goto('/'); ok(await says(quiet(p)) === '1 Stück ist am Standard-Lagerort seines Zustands in Prüfung. Bericht anzeigen' && await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'German: the line of the overview', await says(quiet(p))); await quiet(p).scrollIntoViewIfNeeded(); await p.screenshot({ path: shots + 'phone-overview-de.png' });
await p.goto('/Settings?tab=conditions'); ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth) && await wide('#conds-tbody') === '', 'German: the tab, with its buttons', await wide('#conds-tbody')); await p.screenshot({ path: shots + 'phone-settings-de.png', fullPage: true });
{ const there = shown(p, 'editConditionModal'); await p.click('.js-edit-condition[data-name="Loan only"]'); await there; ok(await wide('#editConditionModal') === '', 'and its window', await wide('#editConditionModal')); await p.screenshot({ path: shots + 'phone-edit-de.png' }); }

ok(errors.length === 0, 'no script errors', errors.join(' | ')); summary(); await browser.close();
