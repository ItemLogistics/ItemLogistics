// t-late.mjs <port> [case ...]: picking the client first (#51), in German, with answers of the server that come late, fail,
// or come after the user went on: a late answer never books for or shows another client or item than the one the user
// sees, the client is released after 10 minutes without a scan, what was scanned or typed for the next item stays.
// Clients by number: A-100 Muster GmbH, B-200 Beispiel AG, 100 Praxis Dr. Probe, Z-900 Stadtwerke Demo.
import { open, ok, summary, holds } from './lib.mjs'; import { DatabaseSync } from 'node:sqlite';
const port = +process.argv[2]; const F = new URL(`./.data/${port}/inventory-dev.db`, import.meta.url).pathname;
const run = (sql, ...a) => { const d = new DatabaseSync(F, { timeout: 20000 }); try { return d.prepare(sql).all(...a); } finally { d.close(); } };
for (const [id, nr] of [[1, 'A-100'], [2, 'B-200'], [3, '100'], [4, 'Z-900']]) run('update Clients set Number=? where Id=?', nr, id);
run('update InventoryItems set AllowPartial=1 where Id in (49,50)');
run('update InventoryItems set CheckedOutCount=0,LostCount=0,Quantity=40 where ItemType=1'); run('update InventoryItems set Quantity=900 where ItemType=0');
const { browser, context } = await open(port, { locale: 'de-DE' }); await holds(context);
const only = process.argv.slice(3);
const itemId = sku => run('select Id from InventoryItems where SKU=?', sku)[0].Id;
let page; const w = ms => page.waitForTimeout(ms);
const delay = async (pat, ms, fail) => page.route(pat, async r => {
  await new Promise(d => setTimeout(d, ms)); if (fail) await r.abort().catch(() => {}); else await r.continue().catch(() => {}); });
const S = async (c, ms = 700) => { await page.fill('#term-search-input', c); await page.press('#term-search-input', 'Enter'); await w(ms); };
const W = async (c, ms = 700) => { await page.fill('#modal-manual-sku', c); await page.press('#modal-manual-sku', 'Enter'); await w(ms); };
// text of an element, "[hidden] " in front if it is not shown
const T = async s => (await page.locator(s).count()) ? ((await page.locator(s).isVisible() ? '' : '[hidden] ') + (await page.locator(s).innerText()).replace(/\s+/g, ' ').trim()) : '(none)';
const shown = s => !s.startsWith('[hidden]') && s !== '(none)' && s !== '';
// what the Terminal and the scan window show
const term = async () => ({ bar: await T('#term-for'), card: await page.locator('#term-result').isVisible(), name: (await page.locator('#term-item-name').textContent()).trim(),
  alert: await T('#term-alert'), input: await page.inputValue('#term-client-input'), qty: await page.inputValue('#term-co-qty') });
const win = async () => ({ bar: await T('#scan-for'), card: await page.locator('#scanner-result').isVisible(), name: (await page.locator('#item-name').textContent()).trim(),
  alert: await T('#scanner-action-alert'), qty: await page.inputValue('#action-qty'), notes: await page.inputValue('#action-notes') });
const free = s => s.bar.includes('Zuerst Kunde wählen');
const isFor = (s, nr) => s.bar.startsWith('Für:') && s.bar.endsWith(nr);
const lastK = () => run('select Id,ClientId,CheckedOutBy,Quantity from KitCheckouts order by Id desc limit 1')[0];
const lastC = () => run('select Id,InventoryItemId i,ClientId c,CheckedOutBy,Quantity q,JobNumber j from CheckoutRecords order by Id desc limit 1')[0];
const lastM = () => run('select Id,InventoryItemId i,ClientId c,Quantity q,ChangeType t,JobNumber j from StockMovements order by Id desc limit 1')[0];
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const t = async (n, url, f) => {
  if (only.length && !only.includes(n)) return;
  page = await context.newPage(); const errs = []; page.on('pageerror', e => errs.push(e.message)); console.log('== ' + n);
  try { await page.goto(url); await w(400); await f(); } catch (e) { ok(false, n + ': ran through', e.message.split('\n')[0]); }
  if (errs.length) ok(false, n + ': no script errors', errs.join(' | '));
  await page.close();
};
const openW = async () => { await page.evaluate(() => openScannerModal()); await w(700); };
const later = () => page.evaluate(() => { const n = Date.now.bind(Date); Date.now = () => n() + 11 * 60000; });

await t('1a', '/Terminal', async () => {
  await S('A-100'); await S('KIT-WORK'); await page.fill('#term-kit-co-qty', '90'); await page.locator('#term-kit .term-btn-lg').click(); await w(700);
  ok(await page.locator('#term-kit-partial').isVisible(), '1a: not enough for 90 kits: "check out what there is" is offered', await T('#term-kit-alert'));
  const k = lastK();
  await page.click('#term-for button'); await page.click('#term-for button'); await page.fill('#term-for input', 'B-200'); await page.press('#term-for input', 'Enter'); await w(500);
  const s = await term();
  ok(isFor(s, 'B-200') && !await page.locator('#term-kit-partial').isVisible() && same(k, lastK()), '1a: another client picked: the offer for the first is gone, nothing booked', s.bar);
});
await t('1b', '/Terminal', async () => {
  await S('A-100'); await S('KIT-FIBER'); await page.fill('#term-kit-co-qty', '60'); const k = lastK();
  await delay('**/kit/checkout', 1500); await page.locator('#term-kit .term-btn-lg').click(); await w(100); await S('Z-900', 600); await w(1500);
  const s = await term();
  ok(isFor(s, 'Z-900') && s.alert.includes('Fiber Installation Kit') && same(k, lastK()), '1b: the late refusal names the kit, nothing booked, the new client stays', s.alert);
});
await t('2a', '/Inventory', async () => {
  await openW(); await delay('**/api/clients/search**', 1800); await page.click('#scan-for button'); await page.fill('#scan-for input', 'A-100'); await page.press('#scan-for input', 'Enter');
  await w(100); await page.locator('#scannerModal .modal-header .btn-close').click(); await w(2300); await openW();
  const s = await win(); ok(free(s), '2a: window closed before the client was found: no client when it opens again', s.bar);
});
await t('2b', '/Terminal', async () => {
  await delay('**/api/clients/search**', 1800); await page.click('#term-for button'); await page.fill('#term-for input', 'A-100'); await page.press('#term-for input', 'Enter');
  await S('B-200', 500); await S('MON-27', 500); await w(1500);
  const s = await term(); ok(isFor(s, 'B-200') && s.card && s.name === 'Monitor 27 inch', '2b: the late answer for A-100 does not replace B-200 scanned after it', s.bar);
});
await t('2c', '/Terminal', async () => {
  await delay('**/api/clients/quick-create', 1800); await page.click('#term-for button'); await page.fill('#term-for input', 'Neuer Mann'); await w(700);
  await page.locator('#term-for [data-create]').click(); await S('B-200', 500); await w(1800);
  const s = await term(); ok(isFor(s, 'B-200'), '2c: a client created late does not replace B-200 scanned after it', s.bar);
});
await t('2d', '/Terminal', async () => {
  await delay('**/api/clients/search**', 1200); await page.click('#term-for button'); await page.fill('#term-for input', 'A-100'); await page.press('#term-for input', 'Enter');
  await page.click('#term-for button'); await w(1500);
  const s = await term(); ok(free(s), '2d: search cancelled: its late answer picks nobody', s.bar);
});
await t('3t', '/Terminal', async () => {
  await S('A-100'); await S('CT-200'); await later(); await page.fill('#term-adjust-qty', '4'); const m = lastM();
  await page.click('#term-consume-btn'); await w(700);
  const s = await term(); ok(free(s) && s.alert.includes('10 Minuten') && same(m, lastM()), '3t: 10 minutes without a scan: client released, nothing used', s.alert);
});
await t('3w', '/Inventory', async () => {
  await openW(); await W('A-100'); await W('CT-200'); await later(); await page.fill('#consume-qty', '4'); const m = lastM();
  await page.click('#btn-consume'); await w(700);
  const s = await win(); ok(free(s) && s.alert.includes('10 Minuten') && same(m, lastM()), '3w: scan window, 10 minutes: client released, nothing used', s.alert);
});
await t('3c', '/Terminal', async () => {
  await S('A-100'); await S('SSD-480-SATA'); await later(); const c = lastC(); await page.click('#term-checkout-btn'); await w(700);
  const s = await term(); ok(free(s) && same(c, lastC()), '3c: 10 minutes, checkout: client released, nothing checked out', s.alert);
});
await t('4t', '/Terminal', async () => {
  await S('A-100'); await S('HDD-12TB-SAS'); await page.fill('#term-co-qty', '2'); await page.fill('#term-co-job', 'JOB-A');
  await delay('**/api/inventory/checkout', 1200); await page.click('#term-checkout-btn'); await w(50); await S('B-200', 600); await w(1500);
  const s = await term(), c = lastC();
  ok(c.i === itemId('HDD-12TB-SAS') && c.c === 1 && c.q === 2 && c.j === 'JOB-A' && isFor(s, 'B-200'), '4t: booked for A-100 as pressed, with its job; B-200 scanned meanwhile stays picked', JSON.stringify(c));
});
await t('4w', '/Inventory', async () => {
  await openW(); await W('A-100'); await W('SSD-480-SATA'); await page.fill('#action-qty', '2'); await page.fill('#action-notes', 'for A');
  await delay('**/api/inventory/checkout', 1200); await page.click('#btn-checkout'); await w(50); await W('Z-900', 600); await w(1500);
  const s = await win(), c = lastC();
  ok(c.i === itemId('SSD-480-SATA') && c.c === 1 && c.q === 2 && isFor(s, 'Z-900'), '4w: scan window: booked for A-100 as pressed; Z-900 stays picked', JSON.stringify(c));
});
await t('5', '/Inventory', async () => {
  await openW(); await page.click('label[for=modal-search-name]'); await W('B-200');
  let s = await win(); ok(isFor(s, 'B-200'), '5: searching by name: a customer number still picks the client', s.bar);
  await W('SFP-1G-LX'); s = await win(); ok(s.card && s.name === 'SFP 1G LX', '5: searching by name: an SKU still finds the item', s.name);
});
await t('6a', '/Terminal', async () => {
  await delay('**/api/scan?code=MON-27', 300); await S('MON-27', 50); await S('A-100', 900);
  const s = await term(); ok(isFor(s, 'A-100') && s.card && s.name === 'Monitor 27 inch', '6a: item answer after the client scanned behind it: both kept', s.bar + ' / ' + s.name);
});
await t('6b', '/Terminal', async () => {
  await S('MON-27'); await delay('**/api/scan?code=A-100', 200); await S('A-100', 50); await S('A-100', 900);
  const s = await term(); ok(isFor(s, 'A-100') && s.card && s.name === 'Monitor 27 inch', '6b: the client scanned twice, the first answer late: item kept', s.bar + ' / ' + s.name);
});
await t('6a-w', '/Inventory', async () => {
  await openW(); await delay('**/api/scan?code=MON-27', 300); await W('MON-27', 50); await W('A-100', 900);
  const s = await win(); ok(isFor(s, 'A-100') && s.card && s.name === 'Monitor 27 inch', '6a-w: scan window: item and client both kept', s.bar + ' / ' + s.name);
});
await t('7', '/Terminal', async () => {
  await S('A-100'); await delay('**/api/scan?code=B-200', 500, true); await S('B-200', 50); await S('MON-27', 1200);
  const s = await term(); ok(isFor(s, 'A-100') && s.name === 'Monitor 27 inch' && s.alert.includes('B-200'), '7: a scan that failed is named, the client stays', s.alert);
});
await t('7u', '/Terminal', async () => {
  await S('A-100'); await delay('**/api/scan?code=XX-200', 500); await S('XX-200', 50); await S('MON-27', 1200);
  const s = await term(); ok(isFor(s, 'A-100') && s.name === 'Monitor 27 inch' && s.alert.includes('XX-200'), '7u: an unknown code is named, the client stays', s.alert);
});
await t('8t', '/Terminal', async () => {
  await S('MON-27'); await delay('**/api/clients/search**', 1000); await page.fill('#term-client-input', 'A-100'); await page.press('#term-client-input', 'Enter');
  await S('HDD-4TB', 600); await w(900);
  const s = await term(); ok(free(s) && s.name === 'HDD 4 TB SATA' && s.input === '', '8t: a client typed for the item before: its late answer lands neither on the next item nor in the bar', JSON.stringify(s));
});
await t('8i', '/Inventory', async () => {
  await page.evaluate(() => { openItemModal(23); }); await w(800); await delay('**/api/clients/search**', 1000);
  await page.fill('#co-by', 'A-100'); await page.press('#co-by', 'Enter'); await page.evaluate(() => { openItemModal(12); }); await page.click('#item-discard'); await w(1600);
  const v = [await page.inputValue('#co-by'), await page.inputValue('#co-client-id')];
  ok(v[0] === '' && v[1] === '', '8i: item window: the late client of item 23 does not land on item 12', v);
});
for (const [n, typed] of [['9', true], ['9ok', false]]) await t(n, '/Terminal', async () => {
  await S('SSD-480-SATA'); await page.fill('#term-co-qty', '2');
  if (typed) { await page.click('#term-search-input'); await page.fill('#term-search-input', ''); for (const c of '100') { await page.keyboard.type(c); await w(400); }
    await page.keyboard.press('Enter'); await w(800); } else await S('100');
  const s = await term(); ok(isFor(s, '100') && s.card && s.name === 'SSD 480 GB SATA' && s.qty === '2', n + ': customer number "100" ' + (typed ? 'typed by hand' : 'scanned') + ': client picked, item and quantity stay', s.bar);
});
await t('10', '/Inventory', async () => {
  const name = 'Neu ' + Date.now() % 100000;
  await openW(); await W('NEU-' + Date.now() % 100000); await page.evaluate(() => showQuickAddForm()); await page.fill('#qa-name', name); await page.click('#btn-quick-add'); await w(900);
  let s = await win(); ok(s.card && s.name === name && s.alert.includes('hinzugefügt'), '10: quick add: the new item is shown', s.alert);
  await W('Z-900'); s = await win(); ok(isFor(s, 'Z-900') && s.card && s.name === name, '10: then a client: the new item stays', s.bar);
});
await t('11', '/Terminal', async () => {
  await S('A-100'); await S('CT-200'); await page.fill('#term-adjust-job', 'JJ-1'); await page.click('#term-consume-btn'); await w(700);
  const m = lastM(); ok(m.t === 'Consume' && m.c === 1 && m.j === 'JJ-1', '11: used for A-100, with the job', JSON.stringify(m));
  for (const q of ['A-100', 'Muster']) { await page.goto('/Reports?tab=jobs&client=' + q); ok((await page.content()).includes('JJ-1'), '11: jobs report for client ' + q + ' names the job'); }
  for (const u of ['/Reports?tab=checkout&client=A-100', '/Reports?tab=checkout&client=Muster', '/Reports?tab=checkout&q=A-100']) {
    await page.goto(u);
    console.log('     ', u, 'rows', await page.locator('tbody tr').count(), await page.locator('form input[type=search],form input[type=text]').evaluateAll(a => a.map(x => x.name + '=' + x.value)));
  }
});
await t('12', '/Terminal', async () => {
  await S('CT-200'); await page.fill('#term-adjust-job', 'JOB-X'); await S('CN-M6');
  ok((await page.locator('#term-item-name').textContent()).trim() === 'Cage Nut Set M6', '12: the next item is shown');
  console.log('      job field for the next item:', JSON.stringify(await page.inputValue('#term-adjust-job')));
});
await t('4x', '/Terminal', async () => {
  await S('HDD-4TB'); await page.fill('#term-client-input', 'Eva'); const c = lastC(); await delay('**/api/inventory/checkout', 1000);
  await page.click('#term-checkout-btn'); await w(50); await S('SRV-1U-X2', 1600);
  let s = await term(); const b = lastC();
  ok(b.i === itemId('HDD-4TB') && b.CheckedOutBy === 'Eva' && b.Id !== c.Id && s.card && s.name === 'Server 1U Dual Xeon' && s.alert.includes('Eva'),
    '4x: item 1 booked for Eva while item 2 was scanned: item 2 stays open, the answer is shown', s.alert);
  await S('B-200'); s = await term(); ok(isFor(s, 'B-200') && s.card && s.name === 'Server 1U Dual Xeon', '4x: then a client: item 2 is still there', s.bar);
});
await t('4f', '/Terminal', async () => {
  await S('HDD-4TB'); await page.fill('#term-client-input', 'Eva'); await page.fill('#term-co-qty', '999'); const c = lastC(); await page.click('#term-checkout-btn'); await w(600);
  let s = await term(); ok(s.alert.includes('999') && same(c, lastC()), '4f: 999 refused with the reason', s.alert);
  await S('B-200'); s = await term(); ok(isFor(s, 'B-200') && s.card && s.name === 'HDD 4 TB SATA' && s.qty === '999', '4f: then a client: the item not booked stays, with 999', JSON.stringify(s));
});
await t('4k', '/Terminal', async () => {
  await S('A-100'); await S('KIT-WORK'); await page.fill('#term-kit-co-qty', '70'); await page.locator('#term-kit .term-btn-lg').click(); await w(700); await S('B-200');
  const s = await term(), qty = await page.inputValue('#term-kit-co-qty');
  ok(isFor(s, 'B-200') && s.card && s.name === 'Workplace Kit' && qty === '70', '4k: kit refused, then another client: the kit stays, with 70', s.bar + ' qty ' + qty);
});
await t('6q', '/Terminal', async () => {
  await S('SSD-480-SATA'); await page.fill('#term-co-qty', '5'); await delay('**/api/scan?code=MON-27', 300); await S('MON-27', 50); await S('A-100', 900);
  const s = await term(); ok(s.name === 'Monitor 27 inch' && s.qty === '1', '6q: the next item starts with quantity 1, not the 5 of the item before', s.qty);
});
await t('6s', '/Terminal', async () => {
  await S('SSD-480-SATA'); await delay('**/api/scan?code=MON-27', 600); await S('MON-27', 50); await page.evaluate(() => termReset()); await w(900); await S('A-100');
  const s = await term(); ok(!s.card && isFor(s, 'A-100'), '6s: reset while an item was on its way: no card comes back', JSON.stringify(s));
});
await t('6n', '/Terminal', async () => {
  await S('SSD-480-SATA'); await S('GIBTSNICHT'); await S('A-100');
  const s = await term(); ok(!s.card && isFor(s, 'A-100'), '6n: after "not found" the item before does not come back', JSON.stringify(s));
});
await t('4b', '/Terminal', async () => {
  await S('A-100'); await S('MON-27'); await page.click('#term-checkout-btn'); await w(700); const c = lastC(); await S('B-200');
  const s = await term(); ok(c.i === itemId('MON-27') && c.c === 1 && !s.card && isFor(s, 'B-200'), '4b: booked for A-100, then B-200: the booked item does not come back', JSON.stringify(c));
});
await t('13', '/Terminal', async () => {
  await S('MON-27'); await page.fill('#term-co-qty', '3'); await S('LOC00001'); await S('A-100');
  const s = await term(); ok(isFor(s, 'A-100') && s.card && s.name === 'Monitor 27 inch' && s.qty === '3', '13: item, shelf, client: the card stays with 3', JSON.stringify(s));
});
await browser.close(); summary();
