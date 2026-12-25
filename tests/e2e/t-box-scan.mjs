// t-box-scan.mjs <port>: a box is put on a shelf with two scans and one tap (#23), in the scan window and on the Terminal, as Staff, in
// German, on a phone: the label of the box, then that of the shelf. The items in it show the new shelf without being changed, one line in
// the log. When nothing is offered, what a card that is out of date says, box in box, labels faster than the answers, an empty "Scan
// several". A Viewer sees the boxes. The searches and the filter of Take Inventory find what is in a box by its shelf.
import { open, ok, summary, until, settled, watchCalls, addUsers, signIn, out, holds } from './lib.mjs'; import { DatabaseSync } from 'node:sqlite';
const port = +process.argv[2], shots = out(port), flat = text => text.replace(/\s+/g, ' ').trim();
const db = (sql, ...a) => { const d = new DatabaseSync(new URL(`./.data/${port}/inventory-dev.db`, import.meta.url).pathname, { timeout: 20000 });
  try { return d.prepare(sql).all(...a); } finally { d.close(); } };
const names = ['Scan Regal Nord', 'Scan Regal Süd', 'Scan Kiste 7 <b>', 'Scan Kiste 8', 'Scan Dose', 'Scan Zuhause'], [shelfA, shelfB, box7, box8, tin, home] = names;
for (const name of names) db('insert into Locations (Name) values (?)', name);
const loc = Object.fromEntries(names.map(name => [name, db('select Id from Locations where Name=?', name)[0].Id])), code = name => 'LOC' + String(loc[name]).padStart(5, '0');
const add = (name, sku, place) => { db(`insert into InventoryItems (Name, SKU, ItemType, Quantity, MinimumQuantity, CheckedOutCount, LostCount, OutForMaintenanceCount, Location, LocationRequired, IsPublic, IsMetadataMatched, CreatedByUserId, CreatedAt, UpdatedAt)
  values (?, ?, 1, 3, 0, 0, 0, 0, ?, 0, 0, 0, 1, '2026-01-01 00:00:00', '2026-01-01 00:00:00')`, name, sku, place); return db('select Id from InventoryItems where SKU=?', sku)[0].Id; };
add('Scan Bohrer', 'BXS-1', box7); const saw = add('Scan Säge', 'BXS-2', home); add('Scan Lampe', 'BXS-3', tin);
// One piece of the saw has its own shelf in the box
db("insert into ItemUnits (InventoryItemId, SerialNumber, SerialKey, LocationId, CreatedAt) values (?, 'BXS-SN', 'BXS-SN', ?, '2026-01-01 00:00:00')", saw, loc[box7]);
const stock = () => JSON.stringify([db("select * from InventoryItems where SKU like 'BXS-%' order by Id"), db('select * from ItemUnits order by Id')]), untouched = stock();
const isIn = name => db('select p.Name n from Locations l left join Locations p on p.Id=l.ParentId where l.Id=?', loc[name])[0].n;
const put = (name, into) => db('update Locations set ParentId=? where Id=?', into ? loc[into] : null, loc[name]);
const moves = () => db("select Details d from ActivityLogs where Action='LocationMoved' order by Id").map(r => r.d);

const { browser, page } = await open(port, { locale: 'en-US', onContext: watchCalls }); await holds(page.context());
const errors = [], watch = p => { p.on('pageerror', e => errors.push(e.message)); return p; }; watch(page);
await addUsers(page, [['boxstaff', 'Staff'], ['boxviewer', 'Viewer']]);
const as = async (username, options) => {
  const context = await browser.newContext({ baseURL: `http://localhost:${port}`, ...options }); await watchCalls(context); await holds(context);
  await context.addCookies([{ name: 'inv_session', value: (await signIn(port, false, username)).cookie, url: `http://localhost:${port}` }]);
  return watch(await context.newPage());
};
// A scanner with the cursor nowhere. Two scans are 200 ms apart, or the page takes them for one (sendScansTo, site.js)
const typed = async (p, c) => { await p.evaluate(() => { document.activeElement?.blur(); return new Promise(next => setTimeout(next, 220)); }); await p.keyboard.type(c); await p.keyboard.press('Enter'); };
const place = (p, name, card, said, list, open) => ({ p, name, open, card: p.locator(card), said: async () => flat(await p.locator(said).innerText()), list: p.locator(list),
  scan: async (...codes) => { for (const c of codes) { await typed(p, names.includes(c) ? code(c) : c); await settled(p); } },
  offer: p.locator(`${card} [data-move-box]`), says: async () => flat(await p.locator(card).innerText()), shot: (what, whole) => p.screenshot({ path: `${shots}${name}-${what}.png`, fullPage: !!whole }) });
const openWindow = p => p.evaluate(() => new Promise(shown => { document.getElementById('scannerModal').addEventListener('shown.bs.modal', () => shown(), { once: true }); openScannerModal(null); }));
const window_ = p => place(p, 'window', '#scan-location', '#scanner-action-alert', '#scan-list-btn', async () => { await p.goto('/Inventory'); await openWindow(p); });
const terminal = p => place(p, 'terminal', '#term-location-box', '#term-alert', '#term-list-btn', async () => { await p.goto('/Terminal'); await until(() => p.evaluate(() => document.activeElement?.id === 'term-search-input')); });
const phone = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, locale: 'de-DE' };
const staff = await as('boxstaff', phone);

for (const w of [window_(staff), terminal(staff)]) {
  const { p, name } = w, question = (box, n, shelf) => `${box} mit ${n} Artikeln nach ${shelf} umlagern?`, inWindow = name === 'window';
  for (const each of names) put(each, null);
  let logged = moves().length;
  await w.open(); await w.scan(box7);
  ok(!await w.offer.count() && (await w.says()).includes('Scan Bohrer') && (await w.says()).includes('BXS-SN'), `${name}: the label of a box alone offers nothing`, await w.says());
  // On a phone the camera stops after each label, and this button is the way back to it
  if (inWindow) { await p.locator('#scanner-result button[onclick="resetScanner()"]').click(); ok(await w.card.isHidden(), 'window: "Scan Another Item" between the two labels'); }
  await w.scan(shelfA);
  ok((await w.says()).includes(question(box7, 2, shelfA)) && await w.offer.innerText().then(flat) === `Nach ${shelfA} umlagern`, `${name}: then the label of the shelf: one question, one button`, await w.says());
  ok(await w.card.evaluate(el => { const r = el.getBoundingClientRect(); return el.scrollWidth <= el.clientWidth + 1 && r.left >= 0 && r.right <= 390; }) && !await w.card.locator('b').count(), `${name}: it fits on a phone, and a name is only text`);
  await w.shot('offer'); await w.offer.click(); await settled(p);
  ok(isIn(box7) === shelfA && await w.said() === `${box7} umgelagert nach ${shelfA}.`, `${name}: one tap and it is there`, await w.said());
  ok(!await w.offer.count() && (await w.says()).endsWith(`1 weiterer Lagerort hier: ${box7} 2 Artikel`) && !(await w.says()).includes('Nichts'), `${name}: the shelf lists the box, nothing more is offered`, await w.says());
  ok(stock() === untouched && moves().length === logged + 1 && moves().at(-1) === `Location '${box7}' with 2 items moved from 'none' to '${shelfA}'`, `${name}: no item is changed, one line in the log`, moves().at(-1));
  await w.scan(box8, shelfA);
  ok((await w.says()).includes(`${box8} nach ${shelfA} umlagern?`), `${name}: the next box for the same shelf right after`, await w.says());
  await w.offer.evaluate(button => { button.click(); button.click(); }); await settled(p);
  ok(isIn(box8) === shelfA && isIn(shelfA) === null && moves().length === logged + 2, `${name}: a double tap moves once`, moves().slice(logged));
  await w.shot('boxes');
  await w.scan(box7, shelfA);
  ok((await w.says()).includes(`${box7} ist schon hier.`) && !await w.offer.count(), `${name}: scanned again: it is here already`, await w.says());

  // A shelf and then a box on it: how both are looked at
  await w.scan(shelfA, box7);
  ok(!await w.offer.count() && !await w.card.locator('.alert').count() && (await w.says()).startsWith(`${box7} in ${shelfA} `), `${name}: a shelf and then its box: only where it is`, await w.says());
  await w.shot('box');
  await w.scan('BXS-1');
  ok(flat(await p.locator(inWindow ? '#item-meta' : '#term-item-meta').innerText()).startsWith(`${box7}, in ${shelfA}`), `${name}: the item in the box shows the new shelf`);
  // Not the box of before
  await w.scan('BXS-2', shelfB);
  ok(!await w.offer.count() && await w.card.locator('[data-move]').count() === 1, `${name}: after an item only the item is offered`, await w.says());
  await w.scan(box8, shelfB);
  ok(await w.card.locator('[data-move]').count() === 1 && await w.offer.count() === 1 && await w.card.evaluate(el => !!(el.querySelector('[data-move]').compareDocumentPosition(el.querySelector('[data-move-box]')) & 4)),
    `${name}: an item before both labels: its offer first, the one for the box below`, await w.says());
  await w.shot('both'); await w.offer.click(); await settled(p);
  ok(isIn(box8) === shelfB && stock() === untouched && await w.card.locator('[data-move]').count() === 1 && !await w.offer.count(), `${name}: the tap for the box leaves the item and its offer alone`, await w.says());

  // Somebody else moved the shelf meanwhile
  await w.scan('BXS-1', box7, shelfB); put(shelfB, box7); logged = moves().length;
  await w.offer.click(); await settled(p);
  ok(await w.said() === `„${box7}“ kann nicht nach „${shelfB}“ umgelagert werden, weil „${shelfB}“ in „${box7}“ liegt.` && isIn(box7) === shelfA && await w.offer.isEnabled() && moves().length === logged, `${name}: a card that is out of date: the tap says why not`, await w.said());
  put(shelfB, null);

  // Box in box, and the box opened by a tap
  await w.scan(tin, box7); await w.offer.click(); await settled(p); await w.scan(shelfA);
  ok(isIn(tin) === box7 && !await w.offer.count(), `${name}: a box goes into a box, and the tap ended the row of labels`, await w.says());
  await w.card.locator('[data-box]', { hasText: box7 }).click(); await settled(p);
  ok((await w.says()).startsWith(`${box7} in ${shelfA} `) && !await w.offer.count() && (await w.says()).endsWith(`1 weiterer Lagerort hier: ${tin} 1 Artikel`), `${name}: a tap opens the box, without an offer for the shelf`, await w.says());
  await w.scan(shelfB);
  ok((await w.says()).includes(question(box7, 3, shelfB)), `${name}: the opened box counts as scanned, with what is in its own box`, await w.says());

  // The second label before the answer to the first one
  await w.scan('BXS-1'); let free; const held = new Promise(resolve => { free = resolve; }), hold = async route => { await held; await route.continue(); }, first = url => url.pathname === '/api/scan' && url.searchParams.get('code') === code(box7);
  await p.route(first, hold); await typed(p, code(box7)); await typed(p, code(shelfB)); await settled(p, { except: code(box7) }); free(); await settled(p); await p.unroute(first, hold);
  ok((await w.says()).includes(question(box7, 3, shelfB)), `${name}: labels faster than the answers`, await w.says());

  // The next person at the same page, which is not loaded again: nothing was booked in the window
  await w.open(); await p.evaluate(() => { window.samePage = true; }); await w.scan(box7);
  if (inWindow) { await p.evaluate(() => new Promise(gone => { document.getElementById('scannerModal').addEventListener('hidden.bs.modal', () => gone(), { once: true }); bsModal.hide(); })); await openWindow(p); }
  else await p.locator('#term-notfound button[onclick="termReset()"]').evaluate(button => button.click());
  await w.scan(shelfB);
  ok(await p.evaluate(() => window.samePage) && await w.card.isVisible() && !await w.offer.count(), `${name}: ${inWindow ? 'closed and opened again' : 'reset'}: the box of before is forgotten`, await w.says());
  await w.scan(box7);
  if (inWindow) await p.evaluate(() => passOver('BXS-1'));    // a scan of the desk field that was only named
  else { await p.fill('#term-search-input', 'Scan Bohr'); await p.locator('#term-picker').waitFor(); }
  await w.scan(shelfB);
  ok(await w.card.isVisible() && !await w.offer.count(), `${name}: ${inWindow ? 'a scan that was only named' : 'a search by hand'} between the two labels: no offer`, await w.says());

  // The item is taken out of the box with the same card: the box has one less
  add('Scan Zange', 'BXS-4', box7);
  await w.scan('BXS-4', box7, shelfB);
  ok((await w.says()).includes(question(box7, 4, shelfB)), `${name}: the item before both labels counts while it is in the box`, await w.says());
  await w.card.locator('[data-move]').click(); await settled(p);
  ok((await w.says()).includes(question(box7, 3, shelfB)) && await w.offer.count() === 1, `${name}: moved with the first button, it no longer does`, await w.says());
  db("delete from InventoryItems where SKU='BXS-4'");

  // The offer is used while the label of the next box is looked up
  put(box8, null); await w.scan(box7, shelfB);
  { let go; const wait = new Promise(resolve => { go = resolve; }), late = async route => { await wait; await route.continue(); }, next = url => url.pathname === '/api/scan' && url.searchParams.get('code') === code(box8), offer = await w.offer.elementHandle();
    await p.route(next, late); await typed(p, code(box8)); await offer.evaluate(button => button.click()); await until(() => isIn(box7) === shelfB); go(); await settled(p); await p.unroute(next, late); }
  ok((await w.says()).startsWith(box8) && !await w.offer.count(), `${name}: the offer used while the next box is looked up: the shelf is not offered to that box`, await w.says());
  put(box7, shelfA); await w.scan('BXS-1', box7);
  // "Scan several" with nothing in it yet
  await w.list.click(); await w.scan(box7);
  const before = await p.locator(inWindow ? '#scanner-action-alert' : '#term-alert').isVisible();
  await w.scan(shelfB);
  ok(!before && await w.said() === `Um ${box7} selbst umzulagern, zuerst auf „Einzeln scannen“ tippen.`, `${name}: "Scan several" says how to move the box itself`, await w.said());
  await w.shot('several'); await w.scan(box8, shelfA);
  ok(!await p.locator(inWindow ? '#scanner-action-alert' : '#term-alert').isVisible(), `${name}: only once`);
  await w.list.click(); await w.scan(shelfB);
  ok(await w.card.isVisible() && !await w.offer.count(), `${name}: the labels of the list, and the box scanned before it, are no box and shelf`, await w.says());
}

// A Viewer looks at the boxes and moves nothing
{ const p = await as('boxviewer', { ...phone, locale: 'en-US' }), w = window_(p); await w.open(); await w.scan(box8, shelfA);
  ok(!await w.offer.count() && (await w.says()).endsWith(`1 other location here: ${box7} 3 items`), 'Viewer: the boxes are listed, nothing is offered', await w.says());
  await w.card.locator('[data-box]').click(); await settled(p); ok((await w.says()).startsWith(`${box7} on ${shelfA} `), 'Viewer: a box opens', await w.says()); }

// On a computer, in the dark
{ const p = await as('boxstaff', { viewport: { width: 1280, height: 800 }, colorScheme: 'dark', locale: 'de-DE' }); await p.addInitScript(() => localStorage.setItem('it-theme', 'dark'));
  for (const w of [window_(p), terminal(p)]) { await w.open(); await w.scan('BXS-2', box8, shelfA); ok(await w.offer.isVisible(), `${w.name}: on a computer`); await w.shot('wide'); await w.scan(shelfA, box7); await w.shot('wide-box'); } }

// Found by the shelf the box is on, after a move by the other one
const list = async q => { await page.goto('/Inventory?q=' + encodeURIComponent(q)); await settled(page); return (await page.locator('#inv-tbody tr[data-item-id]:visible .il-inv-title').allInnerTexts()).map(flat).sort().join(); };
const sheet = async shelf => { await page.goto('/Reports?tab=inventory'); await page.selectOption('#f-inv-location', shelf); return (await page.locator('#rinv-tbody tr:visible td:first-child').allInnerTexts()).map(flat).join(); };
const inBox = 'Scan Bohrer,Scan Lampe,Scan Säge';
for (const [from, to] of [[shelfA, shelfB], [shelfB, shelfA]]) {
  put(box7, from); put(box8, null);
  ok(await list(from) === inBox && await list(to) === '', `Inventory finds what is in the box by "${from}"`, await list(from));
  const rows = await sheet(from), choices = await page.locator('#f-inv-location option').allInnerTexts();
  ok(rows.split(',').sort().join() === inBox && !choices.includes(to), `Take Inventory: "${from}" lists it, also the piece with its own shelf there`, [rows, choices.filter(c => c.startsWith('Scan'))]);
}
await page.screenshot({ path: shots + 'sheet.png' });
await page.goto('/Inventory'); await settled(page); await page.fill('#desk-q', shelfB);
ok(await until(async () => (await page.locator('#inv-tbody tr[data-item-id]:visible').count()) === 3), 'the list finds it while it is typed');
ok(!errors.length, 'no script errors', errors.join(' | ')); summary(); await browser.close();
