// t-keys.mjs <port>: the keys and the client who is kept (#199, U7). A whole booking without the mouse: scan, F2, a number, Enter;
// the label of the next item right after it books nothing twice. F4 on a piece in check, on a kit that is out, and on a consumable,
// which Enter then fills up, for Staff not. F2 and F4 mean the row with the cursor on the overview. F8 with a code and with a name,
// on the inventory and from another page. A key held down books once; with Ctrl, over another window and without an item the keys
// stay with the browser. The client is kept over two items, a kit and a consumable, on the next page too, set in the desk and let go
// of in the scan window, also one scanned while an item is open; a name typed by hand wins; after 10 minutes nothing is booked; signing out and another account forget the
// client. A client scanned while nothing of the open item is left is in its form once a piece came back; F2 while a scan is still being
// looked up is for what that shows; a list begun in the scan window keeps its "Where to". The bar names what the role can do; a Viewer has neither keys nor a client.
import { open, ok, summary, addUsers, openMenu, watchCalls, settled, until, dbFile, out, PASS, holds } from './lib.mjs'; import { DatabaseSync } from 'node:sqlite';
import { scanKeys, sendKeys } from './keys.mjs';
const port = +process.argv[2], O = out(port), DAY = 864e5;
const db = (sql, ...values) => { const d = new DatabaseSync(dbFile(port), { timeout: 20000 }); try { const q = d.prepare(sql); return /^\s*select/i.test(sql) ? q.all(...values) : Number(q.run(...values).lastInsertRowid); } finally { d.close(); } };
const stamp = ms => new Date(ms).toISOString().replace('T', ' ').replace('Z', ''), ago = days => stamp(Date.now() - days * DAY - 36e5);

// Only the rows of this test on the overview
for (const table of ['CheckRecords', 'CheckoutRecords', 'KitConsumableAllocations', 'KitCheckouts', 'MaintenanceVisits', 'MaintenanceSchedules']) db(`delete from ${table}`);
db('update InventoryItems set CheckedOutCount=0, LostCount=0, OutForMaintenanceCount=0 where ItemType=1'); db('update InventoryItems set MinimumQuantity=0, ExpiryDate=null');
db("update AppSettings set Value='true' where Key='module.kits.enabled'");
const item = (Name, SKU, ItemType, Quantity, more = {}) => {
  const row = { Name, SKU, ItemType, Quantity, Location: 'Key Shelf', LocationRequired: 0, MinimumQuantity: 0, IsPublic: 0, IsMetadataMatched: 0, CreatedAt: ago(0), UpdatedAt: ago(0), CreatedByUserId: 1,
    ...(ItemType === 1 ? { CheckedOutCount: 0, LostCount: 0, OutForMaintenanceCount: 0 } : {}), ...(ItemType === 2 ? { AllowPartial: 0 } : {}), ...more };
  return db(`insert into InventoryItems (${Object.keys(row)}) values (${Object.keys(row).map(() => '?')})`, ...Object.values(row));
};
const lend = (id, days, { by = 'Anna Weber', kit = null } = {}) => {
  db('update InventoryItems set CheckedOutCount=CheckedOutCount+1 where Id=?', id);
  return db('insert into CheckoutRecords (InventoryItemId,CheckedOutBy,Quantity,CheckedOutAt,IsLost,KitCheckoutId) values (?,?,1,?,0,?)', id, by, ago(days), kit);
};
const drill = item('Key Drill', 'KEY-1', 1, 9), saw = item('Key Saw', 'KEY-2', 1, 9), glue = item('Key Glue', 'KEY-3', 0, 20), tape = item('Key Tape', 'KEY-4', 0, 1, { MinimumQuantity: 6 });
const lamp = item('Key Lamp', 'KEY-5', 1, 9), late = [lend(lamp, 40), lend(lamp, 39)];
const meter = item('Key Meter', 'KEY-6', 1, 2), checked = lend(meter, 3, { by: 'In check: Key Returns' });
db('insert into CheckRecords (CheckoutRecordId,LocationId) values (?,?)', checked, db("insert into Locations (Name) values ('Key Returns')"));
const kit = item('Key Kit', 'KEY-7', 2, 0), part = item('Key Part', 'KEY-8', 1, 9);
db('insert into KitComponents (KitItemId,ComponentItemId,Quantity) values (?,?,1)', kit, part);
const kitOut = db("insert into KitCheckouts (KitItemId,CheckedOutBy,Quantity,CheckedOutAt,IsLost,NeedsReconciliation) values (?,'Anna Weber',1,?,0,0)", kit, ago(38)); lend(part, 38, { kit: kitOut });
const sole = item('Key Last', 'KEY-9', 1, 1); lend(sole, 3);
const client = db("select Id id, trim(FirstName || ' ' || coalesce(LastName, '')) name from Clients order by Id limit 1")[0]; db("update Clients set Number='A-100' where Id=?", client.id);
const other = db("select Id id, trim(FirstName || ' ' || coalesce(LastName, '')) name from Clients order by Id limit 1 offset 1")[0]; db("update Clients set Number='B-200' where Id=?", other.id);

const outOf = id => db('select Id id, CheckedOutBy who, ClientId client, Quantity q from CheckoutRecords where InventoryItemId=? and CheckedInAt is null order by Id', id);
const stock = id => db('select Quantity q from InventoryItems where Id=?', id)[0].q, isBack = id => db('select CheckedInAt back from CheckoutRecords where Id=?', id)[0].back !== null;
const lastUse = () => db('select InventoryItemId item, ClientId client, Quantity q from StockMovements order by Id desc limit 1')[0];

const { browser, page } = await open(port, { locale: 'en-US', viewport: { width: 1360, height: 900 }, onContext: watchCalls }); await holds(page.context());
const errors = [], watch = p => { p.on('pageerror', e => errors.push(`${p.url()}: ${e.message}`)); return p; }; watch(page);
// Which of the keys the page took from the browser
const keysTaken = p => p.addInitScript(() => addEventListener('keydown', e => { if (/^F\d/.test(e.key)) (window.__keys ??= []).push(e.defaultPrevented); })); await keysTaken(page);
const taken = async (p, key) => { await p.evaluate(() => { window.__keys = []; }); await p.keyboard.press(key); return (await p.evaluate(() => window.__keys)).join(); };
ok((await addUsers(page, [['sam', 'Staff'], ['vera', 'Viewer']])).every(said => said.includes('success=')), 'Staff and a Viewer are there');

const helpers = p => ({
  at: async url => { await p.goto(url); await settled(p); await p.evaluate(() => document.activeElement?.blur()); },
  // The item is shown, in its window or beside the list, and what follows from that is done
  view: async name => { const is = await until(() => p.evaluate(name => document.getElementById('modal-item-name')?.textContent === name && !document.getElementById('modal-content').classList.contains('d-none')
    && (itemView.inPanel || _detailModal._isShown && !_detailModal._isTransitioning), name)); await settled(p); return is; },
  cursor: id => until(() => p.evaluate(id => document.activeElement?.id === id || document.activeElement?.getAttribute('onclick')?.startsWith(id), id)),
  bar: async () => (await p.locator('#key-bar').innerText()).replace(/\s+/g, ' ').trim(),
  says: text => until(async () => (await p.locator('#key-bar').innerText()).replace(/\s+/g, ' ').includes(text)),
  kept: async () => (await p.locator('#desk-for').innerText()).replace(/\s+/g, ' ').trim(),
  borrower: () => p.evaluate(() => { const by = ['co', 'kit-co'].map(kind => document.getElementById(kind + '-by')).find(field => field?.checkVisibility()); return [by?.value, by?.parentElement.querySelector('[type=hidden]').value]; }),
  // Closes the window of an item. After a booking the page is loaded anew then
  close: async () => {
    const isBooked = await p.evaluate(() => _needsReload), hide = () => p.evaluate(() => _detailModal.hide());
    if (isBooked) await Promise.all([p.waitForEvent('load'), hide()]); else { await hide(); await until(() => p.evaluate(() => _currentItemId === null)); }
    await settled(p);
  },
});
// Typed by a person, who takes 400 ms to Enter: right after a character it would be that of a scanner
const type = async (p, text) => { const t = Date.now() + 400; await sendKeys(p, [...[...text].map((key, i) => [key, t + 90 * i]), ['Enter', t + 90 * text.length + 400]]); };
const { at, view, cursor, bar, says, kept, borrower, close } = helpers(page);

// ── A whole booking: the item, F2, the customer number, F2, a number, Enter ──
await at('/'); ok(await taken(page, 'F2') === 'false' && await taken(page, 'F4') === 'false', 'without an item F2 and F4 do nothing and stay with the browser');
ok(await says('F8 Add Item') && !(await bar()).includes('F2'), 'nor does the bar name them', await bar());
await scanKeys(page, 'KEY-1'); await view('Key Drill'); ok(await taken(page, 'F2') === 'true' && await cursor('co-by'), 'scan, F2: the cursor is at the borrower');
await type(page, 'A-100'); await until(async () => (await borrower())[1] === String(client.id)); await page.keyboard.press('F2'); ok(await cursor('co-qty'), 'with a client chosen F2 leads to the quantity');
await type(page, '2'); ok(await until(() => outOf(drill).length === 1), 'a number and Enter: booked'); await settled(page);
ok(outOf(drill)[0].client === client.id && outOf(drill)[0].q === 2, 'two pieces for the client', outOf(drill));
ok(await kept() === '' && (await borrower())[0] === '', 'a client chosen in a form is for that form only');
await page.keyboard.press('F4'); ok(await cursor('handleCheckIn(') && !isBack(outOf(drill)[0].id), 'F4: the cursor is on the first return, nothing is booked');
await page.keyboard.press('F2'); ok(await cursor('co-by') && outOf(drill).length === 1, 'nor by F2');

// ── Kept over two items, a kit and a consumable ──
await close(); await scanKeys(page, 'A-100'); ok(await until(async () => (await kept()).includes(client.name)) && !await page.locator('.modal.show').count(), 'a customer number without an item: the client is kept', await kept());
await page.screenshot({ path: O + 'keys-overview.png' });
await scanKeys(page, 'KEY-1'); await view('Key Drill'); ok((await borrower()).join() === `${client.name},${client.id}`, 'the form of the next item is for the client', await borrower());
await page.keyboard.press('F2'); await cursor('co-qty'); const t = Date.now() + 400, last = outOf(drill).length;
await sendKeys(page, [['3', t], ['Enter', t + 400], ...[...'KEY-2', 'Enter'].map((key, i) => [key, t + 550 + 8 * i])]);    // the next label 150 ms after the Enter that books
ok(await view('Key Saw') && outOf(drill).length === last + 1 && outOf(drill).at(-1).q === 3 && outOf(drill).at(-1).client === client.id && outOf(saw).length === 0, 'the label scanned right after the booking shows its item and books nothing', [outOf(drill), outOf(saw)]);
ok((await borrower())[1] === String(client.id), 'the second item is for the same client'); await page.keyboard.press('F2'); await cursor('co-qty'); await type(page, '1');
ok(await until(() => outOf(saw).length === 1) && outOf(saw)[0].client === client.id, 'and booked for the client'); await settled(page); ok((await borrower())[1] === String(client.id), 'so is the next one of it');
await at('/Inventory'); ok((await kept()).includes(client.name) && (await kept()).includes('A-100'), 'the client is kept on the next page');
await scanKeys(page, 'KEY-7'); await view('Key Kit'); ok((await borrower()).join() === `${client.name},${client.id}`, 'a kit is for the client too');
ok(await says('F2 Check Out') && await says('F4 Check In') && await says('Enter Show wide'), 'the bar names what can be done with it', await bar());
await page.keyboard.press('F2'); ok(await cursor('kit-co-qty'), 'F2 in a kit'); await type(page, '1');
ok(await until(() => db('select ClientId client from KitCheckouts where KitItemId=? order by Id desc limit 1', kit)[0].client === client.id), 'the kit is booked for the client'); await settled(page);
await page.keyboard.press('F4'); ok(await cursor('handleKitCheckin('), 'F4 in a kit');
await scanKeys(page, 'KEY-3'); await view('Key Glue'); ok((await page.innerText('#adjust-for')).includes(client.name) && await says('F2 Use up') && await says('F4 Refill'), 'a consumable is used for the client', await bar());
await page.keyboard.press('F2'); await cursor('adjust-qty'); ok(await says('Enter Use up'), 'the bar says what Enter does there', await bar()); await type(page, '4');
ok(await until(() => stock(glue) === 16) && lastUse().client === client.id, 'used up for the client', lastUse()); await settled(page);

// ── F4 on a consumable: Enter fills it up, until the cursor leaves the form ──
await page.keyboard.press('F4'); await cursor('adjust-qty'); const filled = () => page.locator('#adjust-form .il-btn-go').innerText();
ok(await says('Enter Refill') && (await filled()).trim() === 'Refill', 'F4: "Refill" is the button Enter presses', await bar()); await page.screenshot({ path: O + 'keys-refill.png' });
await type(page, '5'); ok(await until(() => stock(glue) === 21), 'Enter fills it up', stock(glue)); await settled(page);
await page.keyboard.press('F2'); ok((await filled()).trim() === 'Consume stock', 'F2: Enter uses it up again'); await type(page, '1'); ok(await until(() => stock(glue) === 20), 'which it does', stock(glue)); await settled(page);
await page.keyboard.press('F4'); await cursor('adjust-qty'); await scanKeys(page, 'KEY-4'); await view('Key Tape'); ok(await until(async () => (await filled()).trim() === 'Consume stock'), 'with the next item it is over');

// ── A name typed by hand wins; the scan window shows and lets go of the same client ──
await scanKeys(page, 'KEY-1'); await view('Key Drill'); await page.fill('#co-by', 'By Hand');
await page.evaluate(() => openScannerModal()); await page.waitForFunction(() => bootstrap.Modal.getInstance('#scannerModal')?._isShown && !bootstrap.Modal.getInstance('#scannerModal')._isTransitioning);
ok((await page.innerText('#scan-for')).includes(client.name), 'the scan window shows the client who is kept'); await page.click('#scan-for button');
ok(await kept() === '', 'let go of there, the client is gone from the desk'); await page.evaluate(() => bootstrap.Modal.getInstance('#scannerModal').hide()); await until(async () => !await page.locator('.modal.show, .modal-backdrop').count());
ok((await borrower()).join() === 'By Hand,', 'the name typed by hand stays in the form', await borrower()); await page.fill('#co-by', '');
await scanKeys(page, 'KEY-2'); await view('Key Saw'); ok((await borrower()).join() === ',', 'the next item is for nobody', await borrower());

// ── There is one client: a number scanned into an open form takes the place of the one who is kept ──
await at('/Inventory'); await scanKeys(page, 'A-100'); await until(async () => (await kept()).includes(client.name)); await scanKeys(page, 'KEY-2'); await view('Key Saw'); await scanKeys(page, 'B-200');
ok(await until(async () => (await kept()).includes(other.name)) && (await borrower())[1] === String(other.id), 'another number: the form and the desk show the other client', [await kept(), await borrower()]);
await page.click('#desk-for button'); ok((await borrower()).join() === ',' && await kept() === '', 'the cross in the desk empties the form as well');

// ── A client scanned while an item is open goes into its form and is kept for the next ones (#200): beside the list, in the window, with the camera, on a phone ──
const uses = () => page.innerText('#adjust-for'), isFor = who => until(async () => (await kept()).includes(who.name)), letGo = async () => { await page.click('#desk-for button'); return await kept() === ''; };
const isIn = async who => (await borrower()).join() === `${who.name},${who.id}`, lent = id => outOf(id).at(-1)?.client;
const bookOne = async id => { const had = outOf(id).length; await page.keyboard.press('F2'); await cursor('co-qty'); await type(page, '1'); await until(() => outOf(id).length === had + 1); await settled(page); return lent(id); };
await at('/Inventory'); await scanKeys(page, 'KEY-1'); await view('Key Drill'); const none = await kept() === '' && (await borrower()).join() === ','; const beforeScan = outOf(drill).length; await scanKeys(page, 'A-100');
ok(none && await isFor(client) && await isIn(client) && outOf(drill).length === beforeScan, 'beside the list: the open item is for the client scanned, who is kept; nothing is booked', [await kept(), await borrower()]); await page.screenshot({ path: O + 'keys-kept-panel.png' });
ok(await bookOne(drill) === client.id && await isIn(client), 'booked, and the next one of it is for the same client'); await scanKeys(page, 'KEY-2'); await view('Key Saw'); ok(await isIn(client) && await bookOne(saw) === client.id, 'the second item is booked for that client without another scan', outOf(saw));
ok(await letGo() && (await borrower()).join() === ',', 'let go of: the form is empty as well'); await scanKeys(page, 'KEY-5'); await view('Key Lamp'); ok((await borrower()).join() === ',', 'and the next item is for nobody', await borrower());
// A name typed there gives way to the scan, as before; one typed after it is for this item only
await page.fill('#co-by', 'By Hand'); await page.focus('#co-by'); await scanKeys(page, 'B-200'); ok(await isFor(other) && await isIn(other), 'scanned into the field with a name in it: the form shows whom the item is for, and the client is kept', await borrower());
await page.fill('#co-by', 'By Hand'); ok((await kept()).includes(other.name) && (await borrower()).join() === 'By Hand,', 'a name typed after it changes this item only', [await kept(), await borrower()]); await page.fill('#co-by', '');
await scanKeys(page, 'KEY-1'); await view('Key Drill'); ok(await isIn(other), 'the next one is for the client kept', await borrower()); await letGo();
const zoe = { name: 'Zoe Quill', id: db("insert into Clients (FirstName,LastName,CreatedAt,UpdatedAt) values ('Zoe','Quill',?,?)", ago(0), ago(0)) };    // like no item, so that the list has no row for it. Typed with keys: without one the desk takes an Enter right after a scan for the scanner's second
await page.click('#desk-q'); await page.keyboard.type(zoe.name, { delay: 60 }); await page.keyboard.press('Enter'); await page.locator('#desk-list li', { hasText: zoe.name }).click(); ok(await isFor(zoe) && await isIn(zoe), 'chosen among the hits of the field at the top: the same', [await kept(), await borrower()]); await letGo();
await scanKeys(page, 'KEY-3'); await view('Key Glue'); await scanKeys(page, 'A-100'); ok(await isFor(client) && (await uses()).includes(client.name), 'a consumable beside the list', await uses()); await scanKeys(page, 'KEY-7'); await view('Key Kit'); ok(await isIn(client), 'and the kit after it'); await letGo();
// The window over the overview
await at('/'); await scanKeys(page, 'KEY-7'); await view('Key Kit'); await scanKeys(page, 'B-200'); ok(await isFor(other) && await isIn(other), 'in the window: a kit', await borrower()); await scanKeys(page, 'KEY-1'); await view('Key Drill'); ok(await isIn(other), 'and the item after it'); await page.screenshot({ path: O + 'keys-kept-window.png' });
await close(); ok((await kept()).includes(other.name) && await letGo(), 'the window closed, the bar shows the client and lets go'); await scanKeys(page, 'KEY-3'); await view('Key Glue'); ok(!(await uses()).includes(other.name), 'the next item is for nobody', await uses());
await scanKeys(page, 'A-100'); ok(await isFor(client) && (await uses()).includes(client.name), 'in the window: a consumable', await uses()); await scanKeys(page, 'KEY-2'); await view('Key Saw'); ok(await isIn(client), 'and the item after it'); await close(); await letGo();
// The camera, on a computer and on a phone with the item in place of the list
for (const [width, height, code, who, button] of [[1360, 900, 'A-100', client, '.desk-btn[onclick="quickScan()"]'], [390, 844, 'B-200', other, '.phone-bar-scan']]) {
  await page.setViewportSize({ width, height }); await at('/Inventory'); await scanKeys(page, 'KEY-1'); await view('Key Drill');
  await page.evaluate(code => { Object.defineProperty(window, 'isSecureContext', { value: true }); BarcodeScanner.scanFromVideo = (video, on) => { setTimeout(() => on.onResult(code)); return { stop() {} }; }; }, code);
  await page.click(button); await until(() => page.evaluate(() => { const w = bootstrap.Modal.getInstance('#scannerModal'); return !!w && w._isShown && !w._isTransitioning; })); await page.click('#scanBtn');
  ok(await until(async () => (await page.innerText('#scan-for')).includes(who.name)), `${width}: read by the camera, the scan window shows the client`); await page.evaluate(() => bootstrap.Modal.getInstance('#scannerModal').hide()); await until(async () => !await page.locator('#scannerModal.show, .modal-backdrop').count());
  ok((await kept()).includes(who.name) && await isIn(who), `${width}: the open item is for the client, who is kept`, [await kept(), await borrower()]); await scanKeys(page, 'KEY-2'); await view('Key Saw'); ok(await isIn(who), `${width}: so is the next item`); await page.screenshot({ path: O + `keys-kept-${width}.png` });
  ok(await letGo() && (await borrower()).join() === ',' && await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), `${width}: let go of, and the page is not wider than the screen`);
}
await page.setViewportSize({ width: 1360, height: 900 }); await at('/Inventory');

// ── Nothing of the item is left, and another client is scanned: its form is for that one once a piece came back ──
await scanKeys(page, 'A-100'); await until(async () => (await kept()).includes(client.name)); await scanKeys(page, 'KEY-9'); await view('Key Last'); await scanKeys(page, 'B-200'); await until(async () => (await kept()).includes(other.name));
await page.keyboard.press('F4'); await cursor('handleCheckIn('); await sendKeys(page, [['Enter', Date.now() + 400]]); await until(() => outOf(sole).length === 0); await settled(page);
ok((await borrower()).join() === `${other.name},${other.id}` && (await kept()).includes(other.name), 'the form and the desk show the same client', [await borrower(), await kept()]);
await page.keyboard.press('F2'); await cursor('co-qty'); await type(page, '1'); ok(await until(() => outOf(sole).length === 1) && outOf(sole)[0].client === other.id, 'and the piece is booked for that one', outOf(sole)); await settled(page);

// ── F2 while a scan is still being looked up is for the item that comes, not for the one before it ──
const slowly = async code => {    // the scan, whose answer waits for go()
  const url = u => u.pathname === '/api/scan' && u.searchParams.get('code') === code; let go, isHeld = false; const gate = new Promise(done => { go = done; });
  await page.route(url, async route => { isHeld = true; await gate; await route.continue(); }); await scanKeys(page, code); await until(() => isHeld); return { go };
};
await scanKeys(page, 'KEY-1'); await view('Key Drill'); await page.keyboard.press('F2'); await cursor('co-qty'); const drills = outOf(drill).length;
let wait = await slowly('KEY-2'); await page.keyboard.press('F2'); ok(await page.evaluate(() => document.activeElement.id === 'item-panel'), 'the cursor leaves the form of the item before'); wait.go();
ok(await view('Key Saw') && await cursor('co-qty'), 'and is in the form of the next one once that is there');
await scanKeys(page, 'KEY-1'); await view('Key Drill'); await page.keyboard.press('F2'); await cursor('co-qty'); wait = await slowly('KEY-2'); await page.keyboard.press('F2'); await sendKeys(page, [['2', Date.now() + 400]]); wait.go();
ok(await until(async () => (await page.innerText('body')).includes('KEY-2: Not taken. Scan it again.')), 'a number typed too early: the scan is named'); await settled(page);
ok(outOf(drill).length === drills && await page.evaluate(() => !document.activeElement.closest('form.il-book')) && await page.inputValue('#co-qty') === '1', 'and nothing is booked or typed for the item before');

// Without an answer, or with several matches, the key is dropped too: the item before keeps its form without the cursor, and the desk says what is wrong
for (const [answer, said] of [[route => route.abort(), 'No connection to the server.'], [async route => { const saw = await (await route.fetch()).json(); await route.fulfill({ json: { ...saw, items: [saw.items[0], { ...saw.items[0], id: lamp, name: 'Twin Saw' }] } }); }, 'Twin Saw']]) {
  await scanKeys(page, 'KEY-1'); await view('Key Drill'); const url = u => u.pathname === '/api/scan' && u.searchParams.get('code') === 'KEY-2'; let go; const gate = new Promise(done => { go = done; });
  await page.route(url, async route => { await gate; await answer(route); }); await scanKeys(page, 'KEY-2'); await page.keyboard.press('F2'); go();
  ok(await until(() => page.getByText(said).filter({ visible: true }).count()), `${said}: said in the desk`); await settled(page); await page.waitForTimeout(300);
  ok(await page.evaluate(() => !document.activeElement.closest('form.il-book')) && await page.getByText(said).filter({ visible: true }).count() > 0, `${said}: it stays, and no form of the item before has the cursor`, await page.evaluate(() => document.activeElement.id));
  await page.unroute(url); await page.keyboard.press('Escape'); await page.fill('#desk-q', '');
}

// ── A list begun in the scan window keeps its "Where to", also when that is nobody; an empty one is for the client who is kept ──
const where = () => page.inputValue('#scan-list-box input[aria-label="Where to"]'), windowIs = shown => until(() => page.evaluate(shown => { const w = bootstrap.Modal.getInstance('#scannerModal'); return !!w && w._isShown === shown && !w._isTransitioning && (shown || !document.querySelector('.modal-backdrop')); }, shown));
const openList = async () => { await page.evaluate(() => scanSeveralNow()); await windowIs(true); }, closeList = async () => { await page.evaluate(() => bootstrap.Modal.getInstance('#scannerModal').hide()); await windowIs(false); };
await at('/Inventory'); await page.click('#desk-for button'); await openList(); await scanKeys(page, 'KEY-5'); await page.locator('#scan-list-box', { hasText: 'Key Lamp' }).waitFor(); await settled(page); await closeList();
await scanKeys(page, 'B-200'); await until(async () => (await kept()).includes(other.name)); await openList(); ok(await where() === '', 'the rows are still a return, not for the client scanned in the desk', await where());
await page.click('#scan-list-box [data-act=clear]'); await closeList(); await scanKeys(page, 'A-100'); await until(async () => (await kept()).includes(client.name)); await openList(); ok(await where() === client.name, 'an empty list is for the client', await where()); await closeList();

// ── 10 minutes without a scan ──
for (const [sku, name, field, count] of [['KEY-2', 'Key Saw', 'co-qty', () => outOf(saw).length], ['KEY-7', 'Key Kit', 'kit-co-qty', () => db('select count(*) n from KitCheckouts')[0].n], ['KEY-3', 'Key Glue', 'adjust-qty', () => stock(glue)]]) {
  await at('/Inventory'); await scanKeys(page, 'A-100'); await until(async () => (await kept()).includes(client.name)); await scanKeys(page, sku); await view(name); await page.keyboard.press('F2'); await cursor(field);
  const before = count(); await page.evaluate(() => { const now = Date.now.bind(Date); Date.now = () => now() + 11 * 60000; }); await type(page, '1');
  ok(await until(async () => (await page.innerText('#modal-alert')).includes('Nothing was booked.')) && await kept() === '' && count() === before, `${name}: after 10 minutes the client is released and nothing is booked`, await page.innerText('#modal-alert'));
}
// A kit that is short asked, and the client is released before somebody goes on
db('update InventoryItems set AllowPartial=1 where Id=?', kit); db('update KitComponents set Quantity=20 where KitItemId=?', kit);
await at('/Inventory'); await scanKeys(page, 'A-100'); await until(async () => (await kept()).includes(client.name)); await scanKeys(page, 'KEY-7'); await view('Key Kit'); await page.keyboard.press('F2'); await cursor('kit-co-qty'); await type(page, '1'); await page.locator('#kit-partial-go').waitFor();
{ const kits = db('select count(*) n from KitCheckouts')[0].n; await page.evaluate(() => { const now = Date.now.bind(Date); Date.now = () => now() + 11 * 60000; }); await page.click('#kit-partial-go');
  ok(await until(async () => (await page.innerText('#modal-alert')).includes('Nothing was booked.')) && await kept() === '' && db('select count(*) n from KitCheckouts')[0].n === kits, 'a kit that is short is not booked for a client who was released', await page.innerText('#modal-alert')); }
db('update KitComponents set Quantity=1 where KitItemId=?', kit);
const key = await page.locator('#desk-for').getAttribute('data-keep'), keys = () => page.evaluate(() => Object.keys(sessionStorage).filter(key => key.startsWith('it-client-')).join());
await page.evaluate(([key, id]) => sessionStorage.setItem(key, JSON.stringify({ id, displayName: 'Too Old', at: Date.now() - 22 * 60000 })), [key, client.id]); await at('/'); ok(await kept() === '', 'nor is the client there on a page opened later', await kept());

// ── Another account, and signing out ──
await page.evaluate(id => sessionStorage.setItem('it-client-4711', JSON.stringify({ id, displayName: 'Not Mine', at: Date.now() })), client.id); await at('/'); ok(await kept() === '' && await keys() === '', 'the client of another account is forgotten', await keys());
await scanKeys(page, 'A-100'); await until(async () => (await kept()).includes(client.name)); ok(await keys() === key, 'the client is kept for this account', await keys());
await openMenu(page); await Promise.all([page.waitForURL('**/Auth/Login**'), page.click('#user-menu form button')]); ok(await keys() === '', 'signing out forgets the client', await keys());
await page.fill('input[type=text],input:not([type])', 'testadmin'); await page.fill('input[type=password]', PASS); await Promise.all([page.waitForURL(url => !url.pathname.startsWith('/Auth')), page.press('input[type=password]', 'Enter')]);
await at('/'); ok(await kept() === '', 'and the same account finds none');

// ── The rows of the overview ──
const row = name => page.locator('.il-job').filter({ has: page.locator('.il-open b', { hasText: new RegExp(`^${name}$`) }) }), on = name => row(name).first().locator('button.il-open').focus();
await on('Key Meter'); ok(await says('F4 OK, back to stock') && await says('F2 Check Out'), 'the bar speaks of the row with the cursor', await bar());
await page.keyboard.press('F4'); ok(await until(() => page.evaluate(id => document.activeElement.dataset.book === String(id), checked)) && !isBack(checked), 'F4 leads to its own button'); await sendKeys(page, [['Enter', Date.now() + 400]]);
ok(await until(() => isBack(checked)), 'Enter releases the piece from check'); await settled(page);
await on('Key Lamp'); await page.keyboard.press('F2'); ok(await view('Key Lamp') && await cursor('co-by'), 'F2 opens the item with the cursor in the form'); await close();
await on('Key Kit'); ok(await says('F4 Check In'), 'a kit that is out', await bar()); await page.keyboard.press('F4'); ok(await view('Key Kit') && await cursor('handleKitCheckin('), 'F4 opens it with the cursor on its return'); await close();
await on('Key Tape'); await page.keyboard.press('F4'); ok(await view('Key Tape') && await cursor('adjust-qty') && await until(async () => (await filled()).trim() === 'Refill'), 'F4 on what is low opens it to be filled up');
await type(page, '9'); ok(await until(() => stock(tape) === 10), 'and Enter does so', stock(tape)); await settled(page);

// ── A key held down; keys that are not for the page ──
await at('/Inventory'); await scanKeys(page, 'KEY-5'); await view('Key Lamp'); await page.keyboard.press('F4'); await cursor('handleCheckIn(');
const cdp = await page.context().newCDPSession(page), pressed = Date.now() + 400, enter = { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 };
for (let i = 0; i < 4; i++) await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', text: '\r', unmodifiedText: '\r', autoRepeat: i > 0, timestamp: (pressed + 30 * i) / 1000, ...enter });
await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', timestamp: (pressed + 150) / 1000, ...enter });
ok(await until(() => late.some(isBack)), 'Enter held down returns'); await settled(page); ok(late.filter(isBack).length === 1, 'one of the two pieces only', outOf(lamp));
ok(await taken(page, 'Control+F2') === 'false' && await taken(page, 'Alt+F4') === 'false' && await taken(page, 'F6') === 'false', 'with Ctrl or Alt, and F6, stay with the browser');
await page.keyboard.press('F8'); await page.locator('#addItemModal.show').waitFor(); await until(() => page.evaluate(() => document.activeElement.id === 'add-name'));
ok(await taken(page, 'F2') === 'false' && await taken(page, 'F4') === 'false' && await taken(page, 'F8') === 'false' && await page.inputValue('#add-name') === '' && await page.inputValue('#add-sku') === '', 'nor are they caught over another window');

// ── F8: a code becomes the SKU, words the name ──
const added = async () => { await page.locator('#addItemModal.show').waitFor(); return [await page.inputValue('#add-sku'), await page.inputValue('#add-name')].join('|'); };
await at('/Inventory'); await scanKeys(page, 'NEW-4711'); await until(async () => (await page.innerText('#desk-hits')).includes('No item found')); await page.keyboard.press('F8'); ok(await added() === 'NEW-4711|', 'the unknown code is the SKU', await added());
await at('/Inventory'); await page.fill('#desk-q', 'blue lamp'); await page.keyboard.press('F8'); ok(await added() === '|blue lamp', 'what was typed is the name', await added());
await at('/'); await scanKeys(page, 'NEWCODE'); await until(async () => (await page.innerText('#desk-hits')).includes('No item found')); await Promise.all([page.waitForURL('**/Inventory'), page.keyboard.press('F8')]);
ok(await added() === 'NEWCODE|' && new URL(page.url()).search === '', 'from another page as well, and the address forgets it', [await added(), page.url()]); await settled(page);
await page.fill('#add-name', 'Key New'); await Promise.all([page.waitForEvent('load'), page.click('#add-save-btn')]); await settled(page);
ok(db("select SKU s from InventoryItems where Name='Key New'")[0]?.s === 'NEWCODE' && !await page.locator('.modal.show').count(), 'saved, the page is loaded anew without the window');
await at('/'); await scanKeys(page, 'KEY-1'); await view('Key Drill'); await scanKeys(page, 'NEW-4712'); await until(async () => (await page.innerText('#modal-alert')).includes('No item found')); await Promise.all([page.waitForURL('**/Inventory'), page.keyboard.press('F8')]);
ok(await added() === 'NEW-4712|', 'also a code scanned while the window of an item was open', await added()); await settled(page);
await at('/Clients'); await page.fill('#desk-q', 'red lamp'); await Promise.all([page.waitForURL('**/Inventory'), page.keyboard.press('F8')]); ok(await added() === '|red lamp', 'with a name from the clients', await added());

// ── Staff and a Viewer ──
const as = async who => {
  const context = await browser.newContext({ baseURL: `http://localhost:${port}`, locale: 'en-US', viewport: { width: 1360, height: 900 } }); await watchCalls(context); await holds(context);
  const p = watch(await context.newPage()); await keysTaken(p); await p.goto('/Auth/Login'); await p.fill('input[type=text],input:not([type])', who); await p.fill('input[type=password]', PASS);
  await Promise.all([p.waitForURL(url => !url.pathname.startsWith('/Auth')), p.press('input[type=password]', 'Enter')]); return p;
};
const sam = await as('sam'), staff = helpers(sam); await staff.at('/Inventory'); await scanKeys(sam, 'KEY-3'); await staff.view('Key Glue');
ok(await staff.says('F2 Use up') && !/F4|F8/.test(await staff.bar()), 'Staff uses up, but neither fills up nor adds', await staff.bar());
ok(await taken(sam, 'F4') === 'false' && await taken(sam, 'F8') === 'false' && !await sam.locator('.modal.show').count(), 'and the keys do nothing');
const had = stock(glue); await sam.keyboard.press('F2'); await staff.cursor('adjust-qty'); await type(sam, '2'); ok(await until(() => stock(glue) === had - 2), 'F2, a number, Enter: used up', stock(glue)); await settled(sam);
await scanKeys(sam, 'KEY-5'); await staff.view('Key Lamp'); await sam.keyboard.press('F4'); ok(await staff.cursor('handleCheckIn('), 'F4 leads to the return');
const vera = await as('vera'), viewer = helpers(vera); await viewer.at('/Inventory'); await scanKeys(vera, 'KEY-5'); await viewer.view('Key Lamp');
ok(!/F\d/.test(await viewer.bar()) && (await viewer.bar()).includes('Enter Show wide') && !await vera.locator('#desk-for').count(), 'a Viewer has only the keys of the list, and nobody is kept', await viewer.bar());
ok(await taken(vera, 'F2') === 'false' && await taken(vera, 'F4') === 'false' && await taken(vera, 'F8') === 'false', 'F2, F4 and F8 stay with the browser');

// ── The bar: its buttons do the same; none on a phone and on other pages ──
await at('/Inventory'); await scanKeys(page, 'KEY-2'); await view('Key Saw'); await until(() => bar().then(text => text.includes('F2'))); await page.click('#key-bar [data-key=F2]'); ok(await cursor('co-by'), 'the button F2 of the bar moves the cursor');
await page.evaluate(() => itemView.wide()); ok(await says('Esc Back to the list') && !(await bar()).includes('Choose'), 'the item is shown wide', await bar()); await page.click('#key-bar [data-key=Esc]'); ok(await says('Choose'), 'the button Esc leads back to the list', await bar());
await page.setViewportSize({ width: 899, height: 900 }); ok(!await page.locator('#key-bar').isVisible(), 'a phone has no bar'); await page.setViewportSize({ width: 1360, height: 900 });
await at('/Clients'); ok(!await page.locator('#key-bar').count(), 'nor have the clients');
ok(errors.length === 0, 'no script errors', errors.join(' | ')); await browser.close(); summary();
