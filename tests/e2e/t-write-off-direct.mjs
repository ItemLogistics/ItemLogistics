// t-write-off-direct.mjs <port>: writing off what was never lost (#455), for Admin and Manager: a free piece and one in check on their cards in the scan
// window, some of the pieces in check in the view of the item, one on the Terminal; which piece it is when the server asks; pressed twice, and on an old
// card; what has to come back or be taken out first. Then the report, the files, the card of the piece, and that nobody is named. Staff and Viewers have
// no button. "Mark Lost" stays. Once in German, as wide as a phone.
import { open, ok, summary, until, settled, watchCalls, addUsers, signIn, apiPost, out, holds, dbFile } from './lib.mjs'; import { openDb } from './db.mjs';
const port = +process.argv[2], shots = out(port), flat = text => text.replace(/\s+/g, ' ').trim();
const db = (sql, ...a) => { const d = openDb(dbFile(port)); try { return d.prepare(sql).all(...a); } finally { d.close(); } };
const add = (name, sku, quantity) => {
  db(`insert into InventoryItems (Name, SKU, ItemType, Quantity, MinimumQuantity, CheckedOutCount, LostCount, OutForMaintenanceCount, Location, LocationRequired, IsPublic, IsMetadataMatched, CreatedByUserId, CreatedAt, UpdatedAt)
    values (?, ?, 1, ?, 0, 0, 0, 0, 'Off Shelf', 0, 0, 0, 1, '2026-01-01 00:00:00', '2026-01-01 00:00:00')`, name, sku, quantity);
  return db('select Id from InventoryItems where SKU=?', sku)[0].Id;
};
for (const name of ['Off Shelf', 'Off Returns']) db('insert into Locations (Name) values (?)', name);
const returns = db('select Id from Locations where Name=?', 'Off Returns')[0].Id; db('insert into CheckPlaces (LocationId) values (?)', returns);
const meter = add('Off Meter', 'OFF-1', 5), loose = add('Off Loose', 'OFF-2', 9), ask = add('Off Ask', 'OFF-3', 4), phone = add('Off Handmessgerät mit einem sehr langen Namen', 'OFF-4', 6);
const unitOf = serial => db('select Id from ItemUnits where SerialNumber=?', serial)[0].Id;
/** Quantity, out, lost. */
const counts = id => { const [r] = db('select Quantity q, CheckedOutCount c, LostCount l from InventoryItems where Id=?', id); return `${r.q} ${r.c} ${r.l}`; };
const gone = serial => { const [u] = db('select RetiredAt r, LeftStock l from ItemUnits where SerialNumber=?', serial); return u.r !== null && u.l === 1; };

const { browser, page } = await open(port, { locale: 'en-US', onContext: watchCalls }); await holds(page.context());
const errors = [], sent = [], watch = p => { p.on('pageerror', e => errors.push(e.message)); p.on('dialog', d => d.accept());
  p.on('request', r => { if (r.method() === 'POST' && r.url().includes('/writeoff/')) sent.push(r.postDataJSON()); }); return p; }; watch(page);
await addUsers(page, [['offmanager', 'Manager'], ['offstaff', 'Staff'], ['offviewer', 'Viewer']]);
const as = async (username, options = {}) => {
  const context = await browser.newContext({ baseURL: `http://localhost:${port}`, locale: 'en-US', ...options }); await watchCalls(context); await holds(context);
  await context.addCookies([{ name: 'inv_session', value: (await signIn(port, false, username)).cookie, url: `http://localhost:${port}` }]);
  return watch(await context.newPage());
};
await page.goto('/Inventory');
const post = async (what, url, body) => { const r = await apiPost(page, url, body); ok(r.ok(), what, r.ok() ? '' : await r.text()); };
for (const [item, serial] of [[meter, 'OM-1'], [meter, 'OM-2'], [meter, 'OM-3'], [meter, 'OM-4'], [ask, 'OA-1'], [phone, 'OP-1']]) await post(`${serial} is entered`, '/api/inventory/units/add', { itemId: item, serialNumber: serial });
let request = 0;
const check = (itemId, quantity, serial) => post(`${serial ?? quantity} into check`, '/api/scan/move', { requestId: `off-${++request}`, locationId: returns, check: true, rows: [{ itemId, quantity, ...(serial ? { unitId: unitOf(serial) } : {}), recordId: 0 }] });
await check(meter, 1, 'OM-2'); await check(loose, 5); await check(ask, 2); await check(phone, 3);
await post('Anna gets a piece', '/api/inventory/checkout', { itemId: meter, unitId: unitOf('OM-3'), checkedOutBy: 'Anna', quantity: 1 });

const shown = (p, id) => p.evaluate(id => new Promise(done => { document.getElementById(id).addEventListener('shown.bs.modal', () => done(), { once: true }); }), id);
const windowOf = (p, at = '#reusable-actions') => ({ card: p.locator(`${at} [data-unit]`), offer: p.locator(`${at} [data-write-off]`), box: p.locator(`${at} [data-write-off-box]`),
  open: async () => { await p.goto('/Inventory'); const there = shown(p, 'scannerModal'); await p.evaluate(() => openScannerModal()); await there; await settled(p); },
  scan: async code => { await p.evaluate(() => new Promise(next => setTimeout(next, 220))); await p.keyboard.type(code); await p.keyboard.press('Enter'); await settled(p); } });
const says = async place => ((await place.count()) ? flat(await place.first().innerText()) : '-'), w = windowOf(page);

// ── The scan window: a free piece ──
await w.open(); await w.scan('OM-1'); ok(await w.offer.count() === 1 && await w.box.count() === 0, 'a free piece: the button on its card', await says(w.card)); await page.screenshot({ path: shots + 'card.png' });
await w.offer.click(); ok((await says(w.box)).startsWith('Write off S/N OM-1 for good? The quantity goes from 5 to 4. This cannot be undone.') && sent.length === 0, 'it opens a box that says what happens', await says(w.box)); await page.screenshot({ path: shots + 'card-box.png' });
await w.box.locator('[data-write-off-no]').click(); ok(await w.box.count() === 0 && counts(meter) === '5 2 0', 'cancelled, nothing is written', counts(meter));
await w.offer.click(); await w.box.locator('[type=text]').fill('Burnt out, <b>gone</b>'); await w.box.locator('[data-write-off-go]').dblclick(); await settled(page);
ok(counts(meter) === '4 2 0' && gone('OM-1') && sent.length === 1, 'pressed twice it is written off once', `${counts(meter)} ${sent.length}`);
await w.scan('OM-1'); ok(await w.offer.count() === 0 && (await says(w.card)).includes('This number was removed from the item'), 'scanned again its card has nothing to press', await says(w.card));
await page.locator('#reusable-actions details summary').click(); ok((await says(w.card)).includes('Written off') && !(await says(w.card)).includes('lost'), 'and its history says it was written off, not lost', await says(w.card)); await page.screenshot({ path: shots + 'card-gone.png' });

// ── In check, and with somebody ──
await w.scan('OM-2'); await w.offer.click(); ok((await says(w.box)).startsWith('Write off S/N OM-2 for good? The quantity goes from 4 to 3.'), 'a piece in check', await says(w.box));
await w.box.locator('[data-write-off-go]').click(); await settled(page); ok(counts(meter) === '3 1 0' && gone('OM-2'), 'is written off from there', counts(meter));
await w.scan('OM-3'); ok(await w.offer.count() === 0 && (await says(w.card)).includes('It has to come back before it can be written off.'), 'a piece Anna has: said that it has to come back first', await says(w.card)); await page.screenshot({ path: shots + 'card-out.png' });

// ── Handed out elsewhere while the card is open ──
await w.scan('OM-4'); await w.offer.click(); await post('Ben gets it on another device', '/api/inventory/checkout', { itemId: meter, unitId: unitOf('OM-4'), checkedOutBy: 'Ben', quantity: 1 });
await w.box.locator('[data-write-off-go]').click(); await settled(page);
ok(counts(meter) === '3 2 0' && !gone('OM-4') && await until(async () => (await page.innerText('#scannerModal')).includes('S/N OM-4 is checked out to Ben. It has to come back before it can be written off.')), 'pressed on the old card it is refused, and says why', counts(meter)); await page.screenshot({ path: shots + 'refused.png' });

// ── The item in the scan window: some of the pieces in check, and which one it is ──
await w.scan('OFF-3'); const askRow = page.locator('#checkout-list [data-record]'), askBox = askRow.locator('[data-write-off-box]'); await askRow.locator('[data-write-off]').click();
await askBox.locator('[data-write-off-go]').click(); await settled(page); const which = askBox.locator('[data-write-off-which]');
ok(await until(async () => await which.count() === 1) && (await which.innerText()).includes('S/N OA-1') && await askBox.locator('[data-write-off-go]').isDisabled() && counts(ask) === '4 2 0', 'one with a number may be it: asked, and nothing is written', await says(askBox)); await page.screenshot({ path: shots + 'which.png' });
await which.selectOption('0'); await askBox.locator('[data-write-off-go]').click(); await settled(page); ok(counts(ask) === '3 1 0' && !gone('OA-1'), 'none of these: a piece without a number leaves', counts(ask));

// ── The view of the item ──
const manager = await as('offmanager'), view = async (p, id) => { await p.goto('/Inventory'); await p.evaluate(id => openItemModal(id), id); await settled(p); };
await view(manager, loose); const row = manager.locator('#active-checkouts-list [data-record]'), box = row.locator('[data-write-off-box]');
ok(await row.count() === 1 && (await says(row)).includes('Mark Lost') && await row.locator('[data-write-off]').count() === 1, 'the view of an item, for a Manager: "Mark Lost" as before, and "Write off"', await says(row)); await manager.screenshot({ path: shots + 'view.png' });
await row.locator('[data-write-off]').click(); await box.locator('[type=number]').fill('2'); ok((await says(box)).startsWith('Write off 2 pieces for good? The quantity goes from 9 to 7.'), 'how many of them', await says(box)); await manager.screenshot({ path: shots + 'view-box.png' });
await box.locator('[data-write-off-go]').click(); await settled(manager); ok(counts(loose) === '7 3 0' && await until(async () => (await says(row)).includes('3')), 'the others stay in check', `${counts(loose)} ${await says(row)}`);
await view(manager, ask); const piece = manager.locator('#serials-section [data-piece]', { hasText: 'OA-1' }); await piece.locator('[data-write-off]').click(); ok(await until(async () => (await says(piece)).includes('Write off S/N OA-1 for good?')), 'a free piece in the list of the numbers', await says(piece)); await manager.screenshot({ path: shots + 'view-piece.png' });

// ── Two devices at once ──
const both = await Promise.all([page, manager].map(p => apiPost(p, '/api/inventory/writeoff/check', { recordId: db('select Id from CheckoutRecords where InventoryItemId=? and CheckedInAt is null', loose)[0].Id, quantity: 1, placeId: returns, inCheck: 3 }).then(r => r.status())));
ok(both.sort().join() === '200,400' && counts(loose) === '6 2 0', 'the same press on two devices books once', `${both} ${counts(loose)}`);

// ── The Terminal ──
await manager.goto('/Terminal'); await until(() => manager.evaluate(() => document.activeElement?.id === 'term-search-input')); const t = windowOf(manager, '#term-active-list'); await t.scan('OFF-2');
await t.offer.click(); ok((await says(t.box)).startsWith('Write off 1 piece for good? The quantity goes from 6 to 5.'), 'the Terminal, for a Manager', await says(t.box)); await manager.screenshot({ path: shots + 'terminal.png' });
await t.box.locator('[data-write-off-go]').click(); await settled(manager); ok(counts(loose) === '5 1 0', 'books it', counts(loose));

// ── Staff and a Viewer ──
const staff = await as('offstaff'), s = windowOf(staff); await s.open(); await s.scan('OA-1'); ok(await s.card.count() === 1 && await s.offer.count() === 0, 'Staff have no button on the card', await says(s.card));
await staff.goto('/Terminal'); await until(() => staff.evaluate(() => document.activeElement?.id === 'term-search-input')); await windowOf(staff, '#term-active-list').scan('OFF-2'); ok(await staff.locator('#term-active-list [data-record]').count() === 1 && await staff.locator('[data-write-off]').count() === 0, 'nor on the Terminal');
await view(staff, loose); ok(await staff.locator('#active-checkouts-list [data-record]').count() === 1 && await staff.locator('[data-write-off]').count() === 0, 'nor in the view of an item');
ok((await apiPost(staff, '/api/inventory/writeoff/shelf', { unitId: unitOf('OA-1') })).status() === 403, 'and the server refuses them');
const viewer = await as('offviewer'), v = windowOf(viewer); await v.open(); await v.scan('OA-1'); ok(await v.card.count() === 1 && await v.offer.count() === 0, 'nor has a Viewer');

// ── The report, the files, and no name anywhere ──
await page.goto('/Reports?tab=lost'); ok(!(await page.innerText('.page-content')).includes('Off Meter'), 'nothing of it is in the lost list');
await page.goto('/Reports?tab=lost&show=writtenoff'); await settled(page); const rows = (await page.locator('#lost-table tbody tr').allInnerTexts()).map(flat).filter(text => text.includes('Off '));
ok(rows.length === 6 && rows.some(text => text.includes('S/N OM-1') && text.includes('On the shelf') && text.includes('Burnt out, <b>gone</b>') && text.includes('testadmin')) && rows.some(text => text.includes('S/N OM-2') && text.includes('Off Returns')), 'all six are in "Written off", with where they were', rows.join(' | ')); await page.screenshot({ path: shots + 'report.png' });
const file = async query => (await (await page.context().request.get(`/Reports?${query}`)).text()).split('\n').filter(line => line.includes(',OFF-'));
const lines = await file('handler=ExportLostCsv&show=writtenoff'); ok(lines.length === 6 && lines.every(line => /On the shelf|In check: Off Returns/.test(line)), 'and in its file', lines.join(' | '));
const loans = await file('handler=ExportCheckoutsCsv&show=All&from='); ok(loans.length === 5 && loans.filter(line => line.endsWith(',Off Returns')).length === 3 && !loans.some(line => line.includes('Written off')), 'the file of the checkouts has none of them, and says where the others are in check', loans.join(' | '));
await page.goto('/Reports?tab=activity'); await settled(page); const log = flat(await page.innerText('.page-content')); ok(/S\/N OM-1.{0,40}written off from the shelf/i.test(log) && !/OM-[12]\)?'? (was )?(marked )?(as )?lost/i.test(log), 'the activity log says from where', log.match(/[^.]{0,80}written off[^.]{0,60}/i)?.[0] ?? '');

// ── In German on a phone ──
const p = await as('offmanager', { locale: 'de-DE', viewport: { width: 390, height: 844 } });
const wide = at => p.evaluate(at => [...document.querySelectorAll(`${at}, ${at} *`)].filter(el => { const r = el.getBoundingClientRect(); return r.width > 0 && (r.left < 0 || r.right > innerWidth + 0.5); }).map(el => `${el.tagName} ${el.className}`).join(' | '), at);
const g = windowOf(p); await g.open(); await g.scan('OP-1'); await g.offer.click(); ok((await says(g.box)).includes('S/N OP-1') && await wide('#reusable-actions') === '', 'German on a phone: the card with its box', `${await says(g.box)} ${await wide('#reusable-actions')}`); await p.screenshot({ path: shots + 'phone-card-de.png' });
await g.scan('OFF-4'); await p.locator('#checkout-list [data-write-off]').click(); ok(await wide('#checkout-list') === '', 'the row in check', await wide('#checkout-list')); await p.screenshot({ path: shots + 'phone-row-de.png' });
await view(p, phone); const inView = p.locator('#active-checkouts-list [data-record]'); await inView.locator('[data-write-off]').click(); ok(await wide('#active-checkouts-list') === '', 'the view of the item', await wide('#active-checkouts-list')); await inView.scrollIntoViewIfNeeded(); await p.screenshot({ path: shots + 'phone-view-de.png' });
await p.locator('#serials-section [data-write-off]').click(); ok(await wide('#serials-section') === '' && await inView.locator('[data-write-off-box]').count() === 0, 'and a piece in it, one box at a time', await wide('#serials-section')); await p.locator('#serials-section').scrollIntoViewIfNeeded(); await p.screenshot({ path: shots + 'phone-piece-de.png' });
await p.goto('/Terminal'); await until(() => p.evaluate(() => document.readyState === 'complete')); const k = windowOf(p, '#term-active-list'); await k.scan('OFF-4'); await k.offer.click(); ok(await wide('#term-active-list') === '', 'the Terminal', await wide('#term-active-list')); await p.screenshot({ path: shots + 'phone-terminal-de.png' });
await k.box.locator('[data-write-off-go]').click(); await settled(p); const asks = k.box.locator('[data-write-off-which]'); ok(await until(async () => await asks.count() === 1) && await wide('#term-active-list') === '', 'with its question', await wide('#term-active-list')); await p.screenshot({ path: shots + 'phone-terminal-which-de.png' });
await asks.selectOption(String(unitOf('OP-1'))); await k.box.locator('[data-write-off-go]').click(); await settled(p); ok(counts(phone) === '5 2 0' && gone('OP-1'), 'and the piece that was named leaves', counts(phone));
await p.goto('/Reports?tab=lost&show=writtenoff'); ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth) && flat(await p.innerText('.page-content')).includes('Auf Lager'), 'German: the report'); await p.screenshot({ path: shots + 'phone-report-de.png' });

ok(errors.length === 0, 'no script errors', errors.join(' | ')); summary(); await browser.close();
