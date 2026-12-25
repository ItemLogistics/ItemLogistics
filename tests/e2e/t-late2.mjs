// t-late2.mjs <port> [case ...]: picking the client first (#51), in English, second round: failed and unknown scans, a
// booking whose answer comes while the next item is typed (what was typed stays), a client looked up while the button is
// pressed (booked for that client), a customer number that is also an SKU, a scan into a quantity field (not added to the
// quantity), double presses (booked once), a client let go of while a scanned one is on its way (8t, 8w, 8l: not picked;
// 8lc, 8li: also when the client still shown in "Where to" was let go of in the desk while the window was closed, or by the 10 minutes;
// 8le: also when "Where to" is emptied or typed in and keeps the cursor, and the note goes when that client is picked;
// 8ls: a scanner that types into "Where to" is no change by hand, and a name typed where no client was is not "removed").
// Clients by number: A-100 Muster GmbH, B-200 Beispiel AG, 7 Praxis Dr. Probe, Z-900 Stadtwerke Demo.
import { open, ok, summary, holds, until } from './lib.mjs'; import { scanKeys } from './keys.mjs'; import { DatabaseSync } from 'node:sqlite';
const port = +process.argv[2]; const F = new URL(`./.data/${port}/inventory-dev.db`, import.meta.url).pathname;
const run = (sql, ...a) => { const d = new DatabaseSync(F, { timeout: 20000 }); try { return d.prepare(sql).all(...a); } finally { d.close(); } };
for (const [id, nr] of [[1, 'A-100'], [2, 'B-200'], [3, '7'], [4, 'Z-900']]) run('update Clients set Number=? where Id=?', nr, id);
run('update InventoryItems set AllowPartial=1 where Id in (49,50)');
run('update InventoryItems set CheckedOutCount=0,LostCount=0,Quantity=40 where ItemType=1'); run('update InventoryItems set Quantity=900 where ItemType=0');
const { browser, context } = await open(port, { locale: 'en-US' }); await holds(context); const only = process.argv.slice(3);
const itemId = sku => run('select Id from InventoryItems where SKU=?', sku)[0].Id;
let page; const w = ms => page.waitForTimeout(ms);
const delay = (pat, ms, fail) => page.route(pat, async r => {
  await new Promise(d => setTimeout(d, ms)); if (fail) await r.abort().catch(() => {}); else await r.continue().catch(() => {}); });
const sc = id => async (c, ms = 700) => { await page.fill(id, c); await page.press(id, 'Enter'); await w(ms); };
const S = sc('#term-search-input'), W = sc('#modal-manual-sku');
const T = async s => (await page.locator(s).count()) ? ((await page.locator(s).isVisible() ? '' : '[hidden] ') + (await page.locator(s).innerText()).replace(/\s+/g, ' ').trim()) : '(none)';
const V = async s => await page.locator(s).count() ? await page.inputValue(s) : '-';
const term = async () => ({ bar: await T('#term-for'), card: await page.locator('#term-result').isVisible(), name: (await page.locator('#term-item-name').textContent()).trim(),
  alert: await T('#term-alert'), qty: await V('#term-co-qty'), job: await V('#term-co-job') });
const win = async () => ({ bar: await T('#scan-for'), card: await page.locator('#scanner-result').isVisible(), name: (await page.locator('#item-name').textContent()).trim(),
  alert: (await page.locator('#scanner-missed').filter({ visible: true }).allInnerTexts()).concat(await T('#scanner-action-alert')).join(' '), qty: await V('#action-qty'), notes: await V('#action-notes'), job: await V('#action-job') });
const free = s => s.bar.includes('Pick a client first');
const isFor = (s, nr) => s.bar.startsWith('For:') && s.bar.endsWith(nr);
const lastC = () => run('select Id,InventoryItemId i,ClientId c,CheckedOutBy b,Quantity q,JobNumber j from CheckoutRecords order by Id desc limit 1')[0];
const lastM = () => run('select Id,InventoryItemId i,ClientId c,Quantity q,ChangeType t from StockMovements order by Id desc limit 1')[0];
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const t = async (n, url, f) => {
  if (only.length && !only.includes(n)) return;
  page = await context.newPage(); const errs = []; page.on('pageerror', e => errs.push(e.message)); console.log('== ' + n);
  try { await page.goto(url); await w(400); await f(); } catch (e) { ok(false, n + ': ran through', e.message.split('\n')[0]); }
  if (errs.length) ok(false, n + ': no script errors', errs.join(' | '));
  await page.close();
};
const openW = async () => { await page.evaluate(() => openScannerModal()); await w(700); };
const btn = '#term-checkout-btn';

await t('1w', '/Inventory', async () => {
  await openW(); await W('A-100'); await delay('**/api/scan?code=B-200', 600, true); await W('B-200', 50); await W('MON-27', 1300);
  const s = await win(); ok(isFor(s, 'A-100') && s.name === 'Monitor 27 inch' && s.alert.includes('B-200'), '1w: a failed client scan is named, A-100 stays', s.alert);
  await page.click('#btn-checkout'); await w(700); const c = lastC();
  ok(c.i === itemId('MON-27') && c.c === 1, '1w: and the checkout goes to A-100', JSON.stringify(c));
});
await t('1u', '/Inventory', async () => {
  await openW(); await W('A-100'); await delay('**/api/scan?code=B-2OO', 600); await W('B-2OO', 50); await W('MON-27', 1300);
  const s = await win(); ok(isFor(s, 'A-100') && s.name === 'Monitor 27 inch' && s.alert.includes('B-2OO'), '1u: an unknown code is named, A-100 stays', s.alert);
});
await t('1t', '/Terminal', async () => {
  await S('A-100'); await delay('**/api/scan?code=B-200', 600, true); await S('B-200', 50); await S('MON-27', 1300);
  const s = await term(); ok(isFor(s, 'A-100') && s.name === 'Monitor 27 inch' && s.alert.includes('B-200'), '1t: Terminal: a failed client scan is named, A-100 stays', s.alert);
});
await t('2', '/Inventory', async () => {
  await openW(); await W('A-100'); await W('SSD-480-SATA'); await page.fill('#action-qty', '99'); await delay('**/api/inventory/checkout', 1200);
  const c = lastC(); await page.click('#btn-checkout'); await w(50); await W('B-200', 1700);
  const s = await win(); ok(same(c, lastC()) && isFor(s, 'B-200') && s.alert.includes('99'), '2: 99 refused late: nothing booked, the reason shown, B-200 stays', s.alert);
});
await t('2q', '/Inventory', async () => {
  await openW(); await W('NEU-' + Date.now() % 100000); await page.evaluate(() => showQuickAddForm()); await page.fill('#qa-name', 'Neu ' + Date.now() % 100000);
  await delay('**/quick-add', 1000); await page.click('#btn-quick-add'); await w(50); await W('B-200', 1800);
  const s = await win(); ok(isFor(s, 'B-200') && s.alert.includes('added'), '2q: quick add answered late: B-200 scanned meanwhile stays', s.alert);
});
await t('3t', '/Terminal', async () => {
  await S('MON-27'); await S('LOC00001'); await page.locator('#term-location .btn-primary').click(); await w(900);
  let s = await term(); ok(s.alert.includes('moved to Cabinet C1') && run("select Location l from InventoryItems where SKU='MON-27'")[0].l === 'Cabinet C1', '3t: shelf scanned: moved', s.alert);
  await S('B-200'); s = await term(); ok(isFor(s, 'B-200'), '3t: then a client', s.bar);
});
await t('3w', '/Inventory', async () => {
  await openW(); await W('DOCK-USBC'); await W('LOC00002'); await page.locator('#scan-location .il-btn-go').click(); await w(900); await W('B-200');
  const s = await win(); ok(isFor(s, 'B-200') && run("select Location l from InventoryItems where SKU='DOCK-USBC'")[0].l === 'Cabinet C2', '3w: scan window: moved, then a client', s.bar);
});
for (const [n, url, field, press, enter] of [['4t', '/Terminal', '#term-client-input', btn, true], ['4w', '/Inventory', '#checkout-client-input', '#btn-checkout', true],
  ['4z', '/Terminal', '#term-client-input', btn, false]]) await t(n, url, async () => {
  if (url === '/Inventory') { await openW(); await W('SSD-480-SATA'); } else await S('SSD-480-SATA');
  if (enter) await delay('**/api/clients/search**', 900);
  await page.fill(field, 'A-100'); if (enter) { await page.press(field, 'Enter'); await w(100); }
  const c0 = lastC(); await page.click(press); await w(1500); const c = lastC();
  ok(c.Id !== c0.Id && c.i === itemId('SSD-480-SATA') && c.c === 1, n + ': customer number typed' + (enter ? ', its lookup slow' : ', no Enter') + ', button pressed: booked for A-100', JSON.stringify(c));
});
await t('5w', '/Inventory', async () => {
  await openW(); await W('A-100'); await W('SSD-480-SATA'); await delay('**/api/inventory/checkout', 1000); await page.click('#btn-checkout'); await w(30);
  await W('MON-27', 400); await page.fill('#action-qty', '5'); await page.fill('#action-notes', 'note MON'); await w(1500);
  let s = await win(); ok(s.name === 'Monitor 27 inch' && s.qty === '5' && s.notes === 'note MON' && s.alert.includes('Checked out'), '5w: the answer for the item before keeps what was typed for the next', JSON.stringify(s));
  if (await page.locator('#action-job').count()) await page.fill('#action-job', 'J-1');
  await W('B-200'); s = await win(); ok(isFor(s, 'B-200') && s.qty === '5' && s.notes === 'note MON', '5w: and so does picking another client', JSON.stringify(s));
});
await t('5t', '/Terminal', async () => {
  await S('A-100'); await S('SSD-480-SATA'); await delay('**/api/inventory/checkout', 800); await page.click(btn); await w(30); await S('MON-27', 1600);
  await page.fill('#term-co-qty', '6'); await page.fill('#term-co-job', 'J-2'); await S('B-200');
  const s = await term(); ok(isFor(s, 'B-200') && s.name === 'Monitor 27 inch' && s.qty === '6' && s.job === 'J-2', '5t: Terminal: quantity and job stay when another client is picked', JSON.stringify(s));
});
await t('6', '/Terminal', async () => {
  await S('A-100'); await S('KIT-WORK'); await page.click('#term-kit .term-btn-lg'); await w(900); await delay('**/kit/reconcile/meta/**', 900);
  await page.locator('#term-kit .btn-success').first().click(); await w(30); await S('MON-27', 300); await page.fill('#term-co-qty', '4'); await w(1600);
  const s = await term(); ok(s.alert.includes('Kit checked in') && s.name === 'Monitor 27 inch' && s.qty === '4', '6: kit check-in answered late: the next item keeps its 4', JSON.stringify(s));
  if (await page.locator('#term-recon-skip').count()) { await page.click('#term-recon-skip'); await w(900); }
});
await t('7', '/Inventory', async () => {
  await openW(); await W('NEW-' + Date.now() % 100000); await page.evaluate(() => showQuickAddForm()); await page.fill('#qa-name', 'Fresh ' + Date.now() % 100000);
  await delay('**/quick-add', 600); await page.click('#btn-quick-add'); await delay('**/api/scan?code=MON-27', 1200); await W('MON-27', 900); await w(900);
  let s = await win(); ok(s.name === 'Monitor 27 inch', '7: quick add answered before the slow scan: the scanned item is shown', s.name);
  await page.fill('#action-qty', '3'); await W('B-200'); s = await win(); ok(isFor(s, 'B-200') && s.qty === '3', '7: then a client: quantity stays', JSON.stringify(s));
});
run("update Clients set Number='MON-27' where Id=4");
for (const [n, url] of [['9t', '/Terminal'], ['9w', '/Inventory']]) await t(n, url, async () => {
  const X = url === '/Inventory' ? W : S; if (url === '/Inventory') await openW();
  await X('A-100'); await delay('**/api/scan?code=MON-27', 700); await X('MON-27', 50); await X('SSD-480-SATA', 1300);
  const s = url === '/Inventory' ? await win() : await term();
  ok(isFor(s, 'A-100') && s.name === 'SSD 480 GB SATA' && s.alert.includes('MON-27') && s.alert.includes('Several matches'), n + ': a code that is a customer number and an SKU: asked to scan again, nothing picked', s.alert);
});
run("update Clients set Number='Z-900' where Id=4");
for (const [n, url] of [['10t', '/Terminal'], ['10w', '/Inventory']]) await t(n, url, async () => {
  const X = url === '/Inventory' ? W : S; if (url === '/Inventory') await openW();
  await X('SSD-480-SATA'); await page.fill(url === '/Inventory' ? '#action-qty' : '#term-co-qty', '5');
  await delay('**/api/scan?code=A-100', 100, true); await X('A-100'); let s = url === '/Inventory' ? await win() : await term();
  ok(free(s) && s.alert.includes('No connection'), n + ': the client scan fails: said, no client', s.alert);
  await page.unroute('**/api/scan?code=A-100'); await X('A-100'); s = url === '/Inventory' ? await win() : await term();
  ok(isFor(s, 'A-100') && s.card && s.name === 'SSD 480 GB SATA' && s.qty === '5', n + ': scanned again: the client, the item still there with 5', JSON.stringify(s));
});
await t('11', '/Terminal', async () => {
  await S('A-100'); await S('CT-200'); await page.fill('#term-adjust-qty', '2'); await page.click('#term-adjust-qty'); await page.keyboard.press('End');
  await page.keyboard.type('A-100'); await page.keyboard.press('Enter'); await w(500);
  const q = await V('#term-adjust-qty'), s = await term(); ok(q === '2' && isFor(s, 'A-100'), '11: a customer number scanned into the quantity is not added to it', q);
  const m = lastM(); await page.click('#term-consume-btn'); await w(700); const m2 = lastM();
  ok(m2.Id !== m.Id && m2.t === 'Consume' && m2.q === 2 && m2.c === 1, '11: then used: 2, for A-100', JSON.stringify(m2));
});
for (const [n, url] of [['12t', '/Terminal'], ['12w', '/Inventory']]) await t(n, url, async () => {
  const X = url === '/Inventory' ? W : S; if (url === '/Inventory') await openW();
  await X('A-100'); await X('SSD-480-SATA'); await delay('**/api/inventory/checkout', 1000); await page.click(url === '/Inventory' ? '#btn-checkout' : btn); await w(30);
  await X('MON-27', 400);
  if (url === '/Inventory') { await page.fill('#action-qty', '5'); await page.evaluate(() => { const e = document.getElementById('action-job'); if (e) e.value = 'J-9'; }); }
  else { await page.fill('#term-co-qty', '5'); await page.fill('#term-co-job', 'J-MON'); }
  await w(1500); const s = url === '/Inventory' ? await win() : await term();
  ok(s.alert.includes('Checked out to Muster GmbH') && s.qty === '5' && s.job === (url === '/Inventory' ? 'J-9' : 'J-MON'), n + ': the answer for the item before keeps quantity and job of the next', JSON.stringify(s));
});
await t('13', '/Terminal', async () => {
  const k = () => run('select count(*) n from KitCheckouts')[0].n, q = () => run("select Quantity q from InventoryItems where SKU='CT-200'")[0].q;
  await S('A-100'); await S('KIT-WORK'); let a = k(); await page.dblclick('#term-kit .term-btn-lg'); await w(1200);
  ok(k() - a === 1, '13: kit, double press: booked once', k() - a);
  await page.fill('#term-kit-co-qty', '90'); await page.click('#term-kit .term-btn-lg'); await w(700); a = k();
  if (ok(await page.locator('#term-kit-partial').isVisible(), '13: not enough: "check out what there is" offered')) {
    await page.dblclick('#term-kit-partial'); await w(1200); ok(k() - a === 1, '13: offer, double press: booked once', k() - a); }
  await S('CT-200'); await page.fill('#term-adjust-qty', '3'); a = q(); await page.dblclick('#term-consume-btn'); await w(1200);
  ok(a - q() === 3, '13: use 3, double press: used once', a - q());
});
await t('4i', '/Inventory', async () => {
  await page.evaluate(() => openItemModal(15)); await w(900); await delay('**/api/clients/search**', 900);
  await page.fill('#co-by', 'A-100'); await page.press('#co-by', 'Enter'); await w(80); const c0 = lastC();
  await page.evaluate(() => document.querySelector('#co-form button[type=submit]').click());
  await w(1500); const c = lastC();
  ok(c.Id !== c0.Id && c.i === 15 && c.c === 1, '4i: item window: customer number typed, its lookup slow, button pressed: booked for A-100', JSON.stringify(c));
});
await t('8h', '/Terminal', async () => {
  await S('SSD-480-SATA'); await delay('**/api/scan?code=B-200', 1500); await S('B-200', 100);
  await page.click('#term-for button'); await page.fill('#term-for input', 'A-100'); await page.press('#term-for input', 'Enter'); await w(400); await w(1600);
  const s = await term(); ok(isFor(s, 'A-100'), '8h: client picked by hand while a scanned one was on its way: the one by hand stays', s.bar);
});
// #51, decided: the client let go of (×) while a scanned customer number is on its way: the late answer is dropped and
// named, on the Terminal and in the scan window, one at a time and in the list. A client picked by hand meanwhile wins.
const NOTE = 'B-200: ignored, the client was removed.';
await t('8t', '/Terminal', async () => {
  await S('A-100'); await S('SSD-480-SATA'); await delay('**/api/scan?code=B-200', 900); await S('B-200', 200);
  await page.click('#term-for button'); await w(1500);
  const s = await term(); ok(free(s) && s.alert === NOTE, '8t: Terminal: released while B-200 was on its way: not picked again, named', JSON.stringify(s));
  ok(s.name === 'SSD 480 GB SATA' && await page.locator('#term-client-input').isVisible(), '8t: the item stays on its card, which asks for a borrower', s.name);
  const c0 = lastC(); await page.fill('#term-client-input', 'Eva'); await page.click(btn); await w(900); const c = lastC();
  ok(c.Id !== c0.Id && c.i === itemId('SSD-480-SATA') && c.c === null && c.b === 'Eva', '8t: booked for the name typed, not for B-200', JSON.stringify(c));
});
await t('8w', '/Inventory', async () => {
  await openW(); await W('A-100'); await W('SSD-480-SATA'); await delay('**/api/scan?code=B-200', 900); await W('B-200', 200);
  await page.click('#scan-for button'); await w(1500);
  const s = await win(); ok(free(s) && s.alert === NOTE, '8w: scan window: released while B-200 was on its way: not picked again, named', JSON.stringify(s));
  ok(await page.locator('#checkout-client-input').isVisible(), '8w: the card asks for a borrower');
  const c0 = lastC(); await page.fill('#checkout-client-input', 'Eva'); await page.click('#btn-checkout'); await w(900); const c = lastC();
  ok(c.Id !== c0.Id && c.i === itemId('SSD-480-SATA') && c.c === null && c.b === 'Eva', '8w: booked for the name typed, not for B-200', JSON.stringify(c));
});
await t('8hw', '/Inventory', async () => {
  await openW(); await W('SSD-480-SATA'); await delay('**/api/scan?code=B-200', 1500); await W('B-200', 100);
  await page.click('#scan-for button'); await page.fill('#scan-for input', 'A-100'); await page.press('#scan-for input', 'Enter'); await w(2000);
  const s = await win(); ok(isFor(s, 'A-100') && !s.alert.includes('B-200'), '8hw: scan window: client picked by hand while a scanned one was on its way: the one by hand stays', JSON.stringify(s));
});
for (const [n, url] of [['8lt', '/Terminal'], ['8lw', '/Inventory']]) await t(n, url, async () => {
  const T8 = url === '/Terminal', box = T8 ? '#term-list-box' : '#scan-list-box', scan = T8 ? S : W, alert = T8 ? '#term-alert' : '#scanner-action-alert';
  const who = box + ' input[aria-label="Where to"]', send = async () => (await page.locator(box + ' [data-act=send]').innerText()).trim();
  if (!T8) await openW();
  await page.click(T8 ? '#term-list-btn' : '#scan-list-btn'); await w(300);
  await scan('A-100'); await scan('SSD-480-SATA'); await delay('**/api/scan?code=B-200', 900); await scan('B-200', 200);
  await page.fill(who, ''); await page.locator(who).blur(); await w(1500);
  let a = await T(alert), v = await V(who);
  ok(v === '' && a.includes(NOTE) && !(await send()).includes('Beispiel'), `${n}: list: "Where to" emptied while B-200 was on its way: not picked again, named`, `who "${v}" | ${a} | ${await send()}`);
  const before = a; await scan('B-200', 200);
  await page.fill(who, 'Z-900'); await page.press(who, 'Enter'); await w(1800);
  a = await T(alert); v = await V(who);
  ok(v === 'Stadtwerke Demo' && a === before && (await send()).includes('Stadtwerke Demo'), `${n}: list: a client picked by hand meanwhile stays, the late answer goes without a word`, `who "${v}" | ${a} | ${await send()}`);
  await scan('B-200', 1800); v = await V(who);
  ok(v === 'Beispiel AG', `${n}: list: scanned again, it is picked`, v);
});
// The list's client let go of in the desk while the scan window is closed (it stays in "Where to") or released after 10 minutes without a scan, then
// "Where to" emptied while B-200 is on its way: dropped and named all the same, as with the window left open (8lw)
for (const [n, url] of [['8lc', '/Inventory'], ['8li', '/Inventory'], ['8li', '/Terminal']]) await t(n, url, async () => {
  const T8 = url === '/Terminal', box = T8 ? '#term-list-box' : '#scan-list-box', scan = T8 ? S : W, alert = T8 ? '#term-alert' : '#scanner-action-alert';
  const who = box + ' input[aria-label="Where to"]', send = async () => (await page.locator(box + ' [data-act=send]').innerText()).trim();
  if (n === '8li') { await page.clock.install(); await page.reload(); await w(600); }
  if (!T8) await openW();
  await page.click(T8 ? '#term-list-btn' : '#scan-list-btn'); await w(300);
  await scan('A-100'); await scan('SSD-480-SATA');
  if (n === '8lc') { await page.click('#scannerModal .btn-close'); await w(700); await page.click('#desk-for button'); await w(300); await openW(); }
  else { await page.clock.fastForward('10:30'); await w(300); }
  let v = await V(who); ok(v === 'Muster GmbH', `${n} ${T8 ? 'Terminal' : 'window'}: "Where to" still shows the client released`, v);
  await delay('**/api/scan?code=B-200', 900); await scan('B-200', 200);
  await page.fill(who, ''); await page.locator(who).blur(); await w(1500);
  const a = await T(alert); v = await V(who);
  ok(v === '' && a.includes(NOTE) && !(await send()).includes('Beispiel'), `${n} ${T8 ? 'Terminal' : 'window'}: "Where to" emptied while B-200 was on its way: not picked again, named`, `who "${v}" | ${a} | ${await send()}`);
});
// "Where to" emptied or typed in, the cursor still in it, while B-200 is on its way: the answer does not overwrite it
// (#8 round 5). The name typed is booked; B-200 scanned again picks the client and its notes go.
for (const [n, url] of [['8le', '/Terminal'], ['8le', '/Inventory']]) await t(n, url, async () => {
  const T8 = url === '/Terminal', box = T8 ? '#term-list-box' : '#scan-list-box', scan = T8 ? S : W, alert = T8 ? '#term-alert' : '#scanner-action-alert';
  const who = box + ' input[aria-label="Where to"]', send = async () => (await page.locator(box + ' [data-act=send]').innerText()).trim(), wh = T8 ? 'Terminal' : 'window';
  if (!T8) await openW();
  await page.click(T8 ? '#term-list-btn' : '#scan-list-btn'); await w(300);
  await scan('A-100'); await scan('SSD-480-SATA'); await delay('**/api/scan?code=B-200', 900); await scan('B-200', 200);
  await page.click(who); await page.keyboard.press('Control+A'); await page.keyboard.press('Backspace'); await w(1300);
  let a = await T(alert), v = await V(who);
  ok(v === '' && a.includes(NOTE), `${n} ${wh}: emptied, the cursor still in "Where to": B-200 not filled in, named`, `who "${v}" | ${a}`);
  await page.keyboard.type('Eva', { delay: 60 }); await page.locator(who).blur(); await w(300);
  const c0 = lastC(); await page.locator(box + ' [data-act=send]').click(); await w(1200); const c = lastC();
  ok(c.Id !== c0.Id && c.c === null && c.b === 'Eva', `${n} ${wh}: booked for the name typed, not for B-200`, JSON.stringify(c));
  await scan('SSD-480-SATA'); await scan('B-200', 50); await page.click(who); await page.keyboard.type('Ev', { delay: 300 }); await w(900);
  a = await T(alert); v = await V(who);
  ok(v === 'Ev' && a.includes('B-200: ignored, “Where to” was changed meanwhile.') && (await send()).includes('to Ev'), `${n} ${wh}: typed in while B-200 is on its way: what is typed stays, named`, `who "${v}" | ${a} | ${await send()}`);
  await page.unroute('**/api/scan?code=B-200'); await scan('B-200', 900); a = await T(alert); v = await V(who);
  ok(v === 'Beispiel AG' && (a.startsWith('[hidden]') || !a.includes('B-200: ignored')), `${n} ${wh}: B-200 scanned again: picked, its note goes`, `who "${v}" | ${a}`);
});
// A scanner types a code into "Where to" while B-200 is on its way: the field gets back what it had and B-200 still picks
// its client (#8 round 6). Typed by hand where no client was: named as changed, not as removed.
for (const [n, url] of [['8ls', '/Terminal'], ['8ls', '/Inventory']]) await t(n, url, async () => {
  const T8 = url === '/Terminal', box = T8 ? '#term-list-box' : '#scan-list-box', scan = T8 ? S : W, alert = T8 ? '#term-alert' : '#scanner-action-alert';
  const who = box + ' input[aria-label="Where to"]', wh = T8 ? 'Terminal' : 'window';
  const typeIn = async code => { await page.click(who); await scanKeys(page, code); };
  // B-200 is on its way until answer() lets it through
  let go; const sent = async () => { go = null; await scan('B-200', 0); await until(() => go); await w(150); }, answer = async () => { go(); await w(900); };
  if (!T8) await openW();
  await page.click(T8 ? '#term-list-btn' : '#scan-list-btn'); await w(300);
  await scan('A-100'); await scan('SSD-480-SATA'); await page.route('**/api/scan?code=B-200', async route => { await new Promise(done => { go = done; }); await route.continue().catch(() => {}); }); await sent();
  await typeIn('HDD-4TB'); await w(300); await answer();
  let a = await T(alert), v = await V(who);
  ok(v === 'Beispiel AG' && !a.includes('ignored'), `${n} ${wh}: a scanner typed into "Where to" while B-200 was on its way: B-200 picks its client`, `who "${v}" | ${a}`);
  const c0 = lastC(); await page.locator(box + ' [data-act=send]').click(); await w(1200);
  const booked = run('select ClientId c, i.SKU s from CheckoutRecords r join InventoryItems i on i.Id=r.InventoryItemId where r.Id>? order by r.Id', c0.Id);
  ok(booked.length === 2 && booked.every(r => r.c === 2) && booked.some(r => r.s === 'HDD-4TB'), `${n} ${wh}: both items booked for Beispiel AG`, JSON.stringify(booked));
  await page.locator(box + ' [data-act=clear]').click().catch(() => {}); await page.fill(who, ''); await page.locator(who).blur(); await w(300);
  await scan('SSD-480-SATA'); await sent(); await typeIn('A-100'); await w(300); await answer();
  a = await T(alert); v = await V(who);
  ok(v === 'Muster GmbH' && !a.includes('ignored'), `${n} ${wh}: a customer number scanned into "Where to" after B-200: the last one counts, nothing named`, `who "${v}" | ${a}`);
  await page.fill(who, ''); await page.locator(who).blur(); await w(300);
  await sent(); await page.click(who); await page.keyboard.type('E', { delay: 50 }); await page.keyboard.press('Backspace'); await w(300); await answer();
  a = await T(alert); v = await V(who);
  ok(v === '' && a.includes('B-200: ignored, “Where to” was changed meanwhile.') && !a.includes('removed'), `${n} ${wh}: typed and erased where no client was: named as changed, not as removed`, `who "${v}" | ${a}`);
  await page.unroute('**/api/scan?code=B-200');
});
await t('11b', '/Terminal', async () => {
  await S('A-100'); await S('SSD-480-SATA'); await page.click('#term-co-qty'); await page.keyboard.press('Control+A'); await page.keyboard.type('12', { delay: 150 });
  await w(400); await scanKeys(page, 'B-200'); await w(800);
  let s = await term(); ok(isFor(s, 'B-200') && s.qty === '12', '11b: 12 typed, then a customer number scanned into the quantity: client picked, quantity 12', JSON.stringify(s));
  await page.click('#term-co-qty'); await page.keyboard.press('Control+A'); await page.keyboard.type('125', { delay: 120 }); await page.keyboard.press('Enter'); await w(500);
  s = await term(); ok(s.qty === '125', '11b: typed by hand: 125', s.qty);
});
await browser.close(); summary();
