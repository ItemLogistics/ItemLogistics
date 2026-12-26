// t-terminal.mjs <port>: the Terminal itself (#336), one step at a time as an admin: the steps + and - beside a quantity, matches while
// typing, a code with Enter, one that nobody has, the card of each kind with its numbers and warnings, handing out, bringing back, using and
// adding stock with the buttons off meanwhile and with the refusal of the server, the camera (on, off by hand, off after a code, missing, without HTTPS),
// a kit with missing parts (refused, or with what is there), the count when it comes back in both ways, "Next item", and light and
// dark. What is booked is read from the database.
import { DatabaseSync } from 'node:sqlite';
import { dbFile, holds, ok, open, settled, summary, until, watchCalls } from './lib.mjs';

const port = +process.argv[2];
const db = (sql, ...values) => { const d = new DatabaseSync(dbFile(port), { timeout: 20000 }); try { const s = d.prepare(sql); return /^select/i.test(sql) ? s.all(...values) : s.run(...values); } finally { d.close(); } };
const set = (key, value) => db("insert or replace into AppSettings(Key,Value,UpdatedAt) values(?,?,'2026-01-01 00:00:00')", key, value);
for (const key of ['module.kits.enabled', 'module.kits.reconcile', 'module.jobs.enabled', 'module.reports.enabled', 'module.maintenance.enabled']) set(key, 'true');
set('module.kits.reconcile.mode', 'used');

// A camera that shows what the test says (window.__camera): 'none', or the code in front of it, '' for no code
const onContext = async context => {
  await watchCalls(context); await holds(context);
  await context.addInitScript(() => {
    window.__camera = '';
    window.BarcodeDetector = class { static async getSupportedFormats() { return ['ean_13', 'code_128', 'qr_code']; } async detect() { return __camera ? [{ rawValue: __camera, format: 'code_128' }] : []; } };
    navigator.mediaDevices.getUserMedia = async () => {
      if (__camera === 'none') throw new Error('nothing connected');
      window.__started = (window.__started ?? 0) + 1;
      const canvas = document.createElement('canvas'), draw = canvas.getContext('2d'); canvas.width = canvas.height = 64;
      setInterval(() => { draw.fillStyle = `rgb(${Date.now() % 255},0,0)`; draw.fillRect(0, 0, 64, 64); }, 20);
      return window.__stream = canvas.captureStream(30);
    };
  });
};
const { browser, page } = await open(port, { locale: 'en-US', viewport: { width: 900, height: 1300 }, onContext });
const errors = []; page.on('pageerror', e => errors.push(e.message));
await page.goto('/Terminal');
const made = async (name, itemType, quantity, more = {}) => page.evaluate(async item => (await (await apiSend('/api/inventory/create', item)).json()).id, { name, itemType, quantity, minimumQuantity: 0, ...more });
const drill = await made('Term Drill <A>', 'Reusable', 3, { sku: 'TT-DRILL', minimumQuantity: 1 }), tape = await made('Term Tape', 'Consumable', 6, { sku: 'TT-TAPE', minimumQuantity: 5 });
const saw = await made('Term Saw', 'Reusable', 1, { sku: 'TT-SAW' }), kit = await made('Term Kit', 'Kit', 1, { sku: 'TT-KIT' });
db('update InventoryItems set ScanWarning=? where Id=?', 'Wear <gloves>', drill);
for (const [part, quantity] of [[drill, 1], [tape, 2]]) db('insert into KitComponents(KitItemId,ComponentItemId,Quantity) values(?,?,?)', kit, part, quantity);
ok(db('select count(*) n from KitComponents where KitItemId=?', kit)[0].n === 2, 'the items of this test are there');

const text = async id => (await page.locator(id).innerText()).replace(/\s+/g, ' ').trim(), shown = id => page.locator(id).isVisible(), value = id => page.inputValue(id);
const field = '#term-search-input', CARDS = ['#term-result', '#term-notfound', '#term-picker', '#term-location'];
const cards = async () => { const on = []; for (const id of CARDS) if (await shown(id)) on.push(id.slice(6)); return on.join(); };
const alert = async () => (await shown('#term-alert') ? `${await text('#term-alert')} [${(await page.getAttribute('#term-alert', 'class')).match(/alert-(\w+)$/)[1]}]` : '');
const scan = async code => { await page.fill(field, code); await page.press(field, 'Enter'); await settled(page); };
const press = async id => { await page.click(id); await settled(page); };
const is = (found, wanted, what) => ok(JSON.stringify(found) === JSON.stringify(wanted), what, found);
const stats = () => page.locator('#term-stats .term-stat').evaluateAll(all => all.map(one => [...one.children].map(line => line.textContent.trim()).join(' ')));
const stock = id => db('select Quantity q,CheckedOutCount o from InventoryItems where Id=?', id)[0], out = () => db('select * from CheckoutRecords where InventoryItemId=? and CheckedInAt is null', drill);
// Requests to this address wait until go(), then they are answered by the server or as said here
const hold = async (what, answer) => { let go; const gate = new Promise(done => { go = done; }), wait = async route => { await gate; await (answer ? route.fulfill(answer) : route.continue()); }; await page.route(what, wait); return { go, off: () => page.unroute(what, wait) }; };

// ── Search ──
await page.fill(field, 't'); is(await cards(), '', 'one letter finds nothing yet');
await page.fill(field, 'tt-t'); await page.locator('#term-picker-list button').first().waitFor(); await settled(page);
is([await cards(), await text('#term-picker-title'), await text('#term-picker-list')], ['picker', 'Select an item', 'Term Tape 6 avail'], 'matches while typing, none is opened');
await page.fill(field, 'T'); is(await cards(), '', 'down to one letter: they are gone');
await scan('Term'); ok((await page.locator('#term-picker-list button').count()) >= 4, 'Enter: several to choose from');
await press('#term-picker-list button:has-text("Term Drill <A>")'); is([await cards(), await text('#term-item-name')], ['result', 'Term Drill <A>'], 'one of them is chosen');
await scan('TT-NOBODY'); is([await cards(), await text('#term-notfound .fs-5')], ['notfound', 'No item found.'], 'a code nobody has');
await page.click('#term-notfound button'); is([await cards(), await value(field), await page.evaluate(() => document.activeElement.id)], ['', '', 'term-search-input'], '"Try again": all is empty, and the cursor is in the field');
await page.click('button[onclick="termSearch()"]'); is(await cards(), '', 'the button with an empty field does nothing');
await page.fill(field, 'TT-SAW'); await press('button[onclick="termSearch()"]'); is(await text('#term-item-name'), 'Term Saw', 'and with a code it searches');

// ── The card of each kind ──
await scan('TT-DRILL');
is([await stats(), await text('#term-item-meta'), await text('#term-warning'), await shown('#term-stock-badge'), await shown('#term-stock-warning'), await shown('#term-active')], [['3 Total', '3 Available', '0 Checked Out'], '· TT-DRILL', 'Wear <gloves>', false, false, false], 'a reusable item: numbers, its warning');
is([await shown('#term-reusable'), await shown('#term-consumable'), await shown('#term-kit')], [true, false, false], 'with what is for its kind only');
await scan('TT-TAPE');
is([await stats(), await shown('#term-warning'), await shown('#term-reusable'), await shown('#term-consumable'), await shown('#term-kit')], [['6 In Stock', '5 Min Qty'], false, false, true, false], 'a consumable');
await scan('TT-KIT');
is([await stats(), await shown('#term-reusable'), await shown('#term-consumable'), await shown('#term-kit'), await page.locator('#term-kit .border-bottom').allInnerTexts().then(all => all.map(one => one.replace(/\s+/g, ' ')))],
  [['3 Kits', '2 Items'], false, false, true, ['Term Drill <A> 1 needed · 3 avail', 'Term Tape 2 needed · 6 avail']], 'a kit with its members');

// ── The steps, and a reusable item out and back ──
await scan('TT-DRILL'); const step = async (id, by) => { await page.click(`button[onclick="termStep('${id}',${by})"]`); return value(`#${id}`); };
is([await step('term-co-qty', 1), await step('term-co-qty', 1), await step('term-co-qty', -1), await step('term-co-qty', -1), await step('term-co-qty', -1)], ['2', '3', '2', '1', '1'], '+ and -, never below 1');
await page.fill('#term-co-qty', ''); is(await step('term-co-qty', 1), '2', 'an empty field counts as 1');
await page.click('#term-checkout-btn'); is([await alert(), await page.evaluate(() => document.activeElement.id), out().length], ['Enter a borrower name first. [warning]', 'term-client-input', 0], 'nobody is named: it asks');
await page.fill('#term-client-input', ' Kim Bo '); await page.fill('#term-co-job', 'J-7'); let held = await hold('**/api/inventory/checkout');
await page.click('#term-checkout-btn'); ok(await page.isDisabled('#term-checkout-btn'), 'the button is off while it is booked'); held.go(); await settled(page); await held.off();
is([await alert(), out().map(r => [r.CheckedOutBy, r.Quantity, r.JobNumber]), await stats(), await value('#term-client-input'), await value('#term-co-qty'), await value('#term-co-job'), await page.isDisabled('#term-checkout-btn')],
  ['Checked out to Kim Bo. [success]', [['Kim Bo', 2, 'J-7']], ['3 Total', '1 Available', '2 Checked Out'], '', '1', '', false], 'two are out, and the form is empty again');
is(await page.locator('#term-active-list > div').innerText().then(one => one.replace(/\s+/g, ' ').replace(/ [A-Z][a-z]{2} \d+, \d{4}/, ' <day>')), 'Kim Bo×2 <day> Check In', 'who has them');
held = await hold('**/api/inventory/checkout', { status: 409, contentType: 'text/plain', body: 'Refused by the test.' }); held.go();
await page.fill('#term-client-input', 'Lee'); await press('#term-checkout-btn'); await held.off(); is([await alert(), await value('#term-client-input'), await page.isDisabled('#term-checkout-btn')], ['Refused by the test. [danger]', 'Lee', false], 'refused: said, and what was typed stays');
await press('#term-active-list button'); is([await alert(), out().length, await stats(), await shown('#term-active')], ['Checked in. [success]', 0, ['3 Total', '3 Available', '0 Checked Out'], false], 'all are back');

// ── Use and add, down to nothing ──
const used = () => db("select Quantity q,JobNumber j from StockMovements where InventoryItemId=? and ChangeType='Consume' order by Id desc limit 1", tape).map(m => [m.q, m.j]);
await scan('TT-TAPE'); await page.fill('#term-adjust-qty', '2'); await page.fill('#term-adjust-job', 'J-8'); await press('#term-consume-btn');
is([await alert(), stock(tape).q, await stats(), await text('#term-stock-badge'), await value('#term-adjust-qty')], ['Consumed 2 units. [success]', 4, ['4 In Stock', '5 Min Qty'], 'Low stock', '1'], 'two are used, and it is low');
is([used(), await value('#term-adjust-job')], [[[2, 'J-8']], ''], 'for the job that was typed, and its field is empty again');
await page.fill('#term-adjust-qty', '9'); await press('#term-consume-btn'); ok(/\[danger\]$/.test(await alert()) && stock(tape).q === 4, 'more than there is: refused with a sentence', await alert());
await page.fill('#term-adjust-qty', '4'); await press('#term-consume-btn');
is([stock(tape).q, await text('#term-stock-badge'), await text('#term-stock-warning'), await page.isDisabled('#term-consume-btn'), await page.isDisabled('#term-restock-btn')], [0, 'Out of stock', 'Out of stock - there is nothing left to use.', true, false], 'nothing is left: only adding is possible');

// ── A kit with missing parts ──
await scan('TT-KIT'); const go = '#term-kit .term-btn-lg', kitAlert = '#term-kit-alert', kits = () => db('select * from KitCheckouts where KitItemId=? order by Id desc', kit);
is([await stats(), await text('#term-stock-warning'), await page.isDisabled(go), await page.locator('#term-kit .text-danger').innerText()], [['0 Kits', '2 Items'], 'No complete kits available right now.', true, '2 needed · 0 avail'], 'a part is missing: none can go out');
await scan('TT-TAPE'); await page.fill('#term-adjust-qty', '3'); await press('#term-restock-btn'); is([await alert(), stock(tape).q], ['Restocked 3 units. [success]', 3], 'three are added');
await scan('TT-KIT'); await page.click(go); is([await text(kitAlert), await page.evaluate(() => document.activeElement.id)], ['Enter a borrower name first.', 'term-kit-by'], 'a kit asks for a name, too');
is([await step('term-kit-co-qty', 1), await step('term-kit-co-qty', 1), await step('term-kit-co-qty', -1)], ['2', '3', '2'], 'its steps');
const short = 'Some items are short: Term Tape: need 4, 3 avail'; await page.fill('#term-kit-by', 'Mo'); await page.fill('#term-kit-job', 'J-9'); await press(go);
is([await text(kitAlert), await page.locator(`${kitAlert} button`).count(), kits().length], [`${short} This kit must be complete.`, 0, 0], 'two are too many, and the kit must be complete');
db('update InventoryItems set AllowPartial=1 where Id=?', kit); await press(go); is([await text(kitAlert), kits().length], [`${short} Use what's available Cancel`, 0], 'it may go out with less: it asks');
await page.click(`${kitAlert} .btn-outline-secondary`); is([await shown(kitAlert), kits().length], [false, 0], '"Cancel": nothing is booked');
await press(go); await press('#term-kit-partial'); is([await alert(), kits().map(k => [k.CheckedOutBy, k.Quantity]), stock(tape).q, stock(drill).o], ['Kit checked out to Mo. [success]', [['Mo', 2]], 0, 2], '"Use what\'s available": it is out');
is([kits().map(k => k.JobNumber), out().map(r => [r.Quantity, r.JobNumber]), used()], [['J-9'], [[2, 'J-9']], [[3, 'J-9']]], 'for the job that was typed: the kit and each of its parts');
is(await page.locator('#term-kit .term-co-item').innerText().then(one => one.replace(/\s+/g, ' ')), 'Mo×2 Check In', 'and named');

// ── It comes back with a count ──
const back = '#term-kit .term-co-item button', modal = '#term-recon-modal', plus = `${modal} button[onclick="termReconStep(this,1)"]`, minus = `${modal} button[onclick="termReconStep(this,-1)"]`, count = `${modal} .term-recon-input`;
const opened = async () => { await page.click(back); await page.locator(`${modal}.show`).waitFor(); }, closed = () => page.locator(modal).waitFor({ state: 'detached' });
await opened(); is([await text(`${modal} .modal-title`), await text(`${modal} .modal-body > div .justify-content-between`), await value(count), await shown('#term-recon-skip')], ['How many did you use?', 'Term Tape 3 went out', '0', true], 'it asks what was used');
for (let i = 0; i < 4; i++) await page.click(plus); const most = await value(count); await page.click(minus); is([most, await value(count)], ['3', '2'], 'not more than went out');
for (let i = 0; i < 3; i++) await page.click(minus); is(await value(count), '0', 'and not less than nothing');
await page.click(`${modal} .btn-close`); await closed(); ok(kits()[0].CheckedInAt === null, 'closed: nothing is booked');
await opened(); await page.click(plus); await page.click('#term-recon-confirm'); await closed(); await settled(page);
is([await alert(), kits()[0].CheckedInAt !== null, stock(tape).q, stock(drill).o], ['Kit checked in. [success]', true, 2, 0], 'one was used, two are back');
set('module.kits.reconcile.mode', 'remain'); await scan('TT-KIT'); await page.fill('#term-kit-by', 'Mo'); await press(go); await opened();
is(await text(`${modal} .modal-title`), 'How many came back unused?', 'or what came back'); await page.fill(count, '1'); await page.click('#term-recon-confirm'); await closed(); await settled(page);
is([kits()[0].CheckedInAt !== null, stock(tape).q], [true, 1], 'one came back');

// ── The camera ──
const camera = () => page.evaluate(() => [getComputedStyle(document.getElementById('term-scan-wrap')).display !== 'none', document.getElementById('term-app').classList.contains('term-camera'), document.getElementById('term-scan-video').srcObject !== null, window.__stream?.getTracks().every(track => track.readyState === 'ended')]);
const running = () => until(() => page.evaluate(() => document.getElementById('term-scan-video').readyState >= 2)), OFF = [false, false, false, true];
await page.click('#term-scan-btn'); await running(); await page.click('#term-scan-btn'); is([await camera(), await page.evaluate(() => __started)], [[true, true, true, false], 1], 'the camera is on, once for two presses');
await page.click('#term-scan-stop'); is(await camera(), OFF, 'and off by its button');
await page.evaluate(() => { __camera = 'TT-DRILL'; }); await page.click('#term-scan-btn'); await until(async () => await text('#term-item-name') === 'Term Drill <A>'); await settled(page);
is([await camera(), await value(field)], [OFF, 'TT-DRILL'], 'a code is read: its item, and the camera is off');
await page.evaluate(() => { __camera = 'none'; }); await page.click('#term-scan-btn'); await page.locator('#term-alert').waitFor(); is([await alert(), await camera()], ['Camera unavailable: nothing connected [warning]', OFF], 'no camera: it says why');
await page.evaluate(() => Object.defineProperty(window, 'isSecureContext', { value: false, configurable: true })); await page.click('#term-scan-btn');
is([await alert(), await camera()], ['Camera needs HTTPS. Type the SKU instead. [warning]', OFF], 'and none without HTTPS');

// ── "Next item", light and dark ──
await page.click('#term-result button[onclick="termReset()"]'); is([await cards(), await alert(), await value(field), await page.evaluate(() => document.activeElement.id)], ['', '', '', 'term-search-input'], '"Next item": nothing is left of this one');
const theme = () => page.evaluate(() => [document.documentElement.getAttribute('data-bs-theme'), localStorage.getItem('it-theme'), document.getElementById('term-theme-icon').className]);
const seen = []; for (let i = 0; i < 2; i++) { await page.click('button[onclick="termToggleTheme()"]'); seen.push(await theme()); }
is(seen.sort(), [['dark', 'dark', 'bi bi-sun'], ['light', 'light', 'bi bi-moon']], 'light and dark, kept, each with its picture');
ok(saw > 0 && !errors.length, 'no script errors', errors.join(' | ')); await browser.close(); summary();
