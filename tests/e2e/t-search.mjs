// t-search.mjs <port>: the full-text search (#237) in the browser: several words in any order in the desk field, on the Inventory
// page, in the scan window by name and on the Terminal, with each word marked; the filter of the Inventory page finds what its search finds, and the
// rows that hold the text; similar words, which are named as such and which Enter does not open by itself; closed checkouts and the
// activity log in groups of their own below the items; a scanned code is compared as a whole all the same; and with the module off
// everything is as before.
import { scanKeys, db, hold, setting } from './n7/common.mjs';
import { open, ok, settled, summary, until, watchCalls, WAIT_MS } from './lib.mjs';
const port = +process.argv[2], errs = [], Q = '#desk-q', scanWindow = '#scannerModal.show', name = '#item-name';
const role = r => db(`update Users set Role=${r} where Username='testadmin'`);
const start = async ctx => { const s = await open(port, { locale: 'en-US', viewport: { width: 1360, height: 900 }, onContext: watchCalls, ...ctx }); s.page.setDefaultTimeout(WAIT_MS); s.page.on('pageerror', e => errs.push(`${s.page.url()}: ${e.message}`)); return s; };
const helpers = p => ({
  at: async url => { await p.goto(url); await settled(p); await p.evaluate(() => document.activeElement?.blur()); },
  type: async (text, shows) => { await p.locator(Q).fill(''); await p.locator(Q).fill(text); await settled(p); return until(async () => await p.locator('#desk-hits').isVisible() && (await p.innerText('#desk-hits')).includes(shows)); },
  rows: () => p.locator('#desk-list b').allInnerTexts(), note: async () => (await p.locator('#desk-note').innerText()).trim(),
  marks: () => p.locator('#desk-list li').first().locator('b mark').allInnerTexts(),
  past: () => p.locator('.desk-past').evaluateAll(all => all.map(g => [g.getAttribute('aria-label'), g.querySelectorAll('.desk-past-hit').length])),
  item: text => until(async () => await p.locator(scanWindow).count() && await p.innerText(name) === text),
  // The view of an item, in its window or beside the list
  view: text => until(async () => await p.locator('#modal-item-name').isVisible() && await p.innerText('#modal-item-name') === text),
  live: async text => { await p.fill(Q, text); return until(async () => { const all = await p.locator('#inv-tbody tr').evaluateAll(rows => rows.filter(r => r.checkVisibility()).map(r => r.querySelector('.il-inv-title').innerText.trim())); return all.length === 1 && all[0]; }, 5000); },
});
const last = db("select r.Id, i.Name item from CheckoutRecords r join InventoryItems i on i.Id=r.InventoryItemId where r.CheckedInAt is not null and r.IsLost=0 and r.ClientId is null and r.WrittenOffAt is null order by r.Id desc limit 1")[0];
db("update CheckoutRecords set Notes='Rückgabe mit Kratzer' where Id=?", last.Id);
db("insert into ActivityLogs(UserId,Username,Action,EntityType,EntityId,Details,Timestamp) values(1,'testadmin','Updated','Item',1,'Kratzer entfernt','2026-01-05 08:00:00')");
db(`insert into ActivityLogs(UserId,Username,Action,EntityType,EntityId,Details,Timestamp) values(1,'testadmin','CheckOut','Item',1,'''Max'' checked out 2x ''Zebrabohrer <b>5"''','2099-01-05 08:00:00')`);

const piece = { no: 'QX-4711-Z', item: 'Cable Tester' };
db("insert into ItemUnits(InventoryItemId,SerialNumber,SerialKey,CreatedAt) select Id,?,?,'2026-01-05 08:00:00' from InventoryItems where Name=?", piece.no, piece.no, piece.item);

role(0);
{
  const { browser, page: p } = await start(), { at, type, rows, note, marks, past, item, view, live } = helpers(p);
  // A search begins the index if nothing did, and until it is there the search of before answers
  await at('/'); ok(await until(async () => { await type('tester cable', ''); return (await rows())[0] === 'Cable Tester'; }), 'the words in another order find the item', await rows());
  ok((await marks()).join() === 'Cable,Tester', 'each word is marked', await marks());
  ok(await type('remote coax', 'Cable Tester') && await type('TOOLS testér', 'Cable Tester'), 'words of the description, the category and the name, with an accent and in capitals');
  await p.locator(Q).press('Enter'); ok(await view('Cable Tester'), 'Enter opens the first hit');

  // ── Similar words ──
  await at('/'); ok(await type('cabel testre', 'Cable Tester') && (await note()).startsWith('Nothing found for "cabel testre". These items have similar words.'),
    'a typing mistake: similar items, named as such', await note());
  ok(!await p.locator('#desk-list [aria-selected=true]').count(), 'none of them is chosen');
  await p.locator(Q).press('Enter'); await settled(p);
  ok(!await p.locator(scanWindow).count() && await until(async () => (await rows()).includes('Cable Tester')), 'Enter opens none of them by itself, they stay', await rows());
  const first = (await rows())[0]; await p.waitForTimeout(400); await p.keyboard.press('ArrowDown'); await p.keyboard.press('Enter');
  ok(await view(first), 'chosen with the arrows Enter opens it', first);
  await at('/'); await scanKeys(p, 'TL-CABEL'); await settled(p);
  ok(!await p.locator(scanWindow).count() && !(await rows()).length && (await note()).startsWith('No item found: TL-CABEL'), 'a scanned code is compared as a whole: one nobody has shows nothing similar', await note());

  // ── Checkouts that ended, and the log ──
  await at('/'); await type('kratzer', 'No item found: kratzer'); ok(!(await past()).length, 'both are off: neither is shown', await past());
  setting('module.search.closed', 'true'); setting('module.search.log', 'true');
  await at('/'); ok(await until(async () => { await type('kratzer', 'No item found: kratzer'); return (await past()).length === 2; }), 'on: both in groups of their own, also when no item is found', await past());
  ok(JSON.stringify(await past()) === '[["Closed checkouts",1],["Activity log",1]]' && !(await rows()).length, 'none of them is among the items', await past());
  await p.locator('.desk-past button').click(); ok(await view(last.item), 'a closed checkout opens its item', last.item);
  await at('/'); await type('kratzer', 'Kratzer entfernt'); await Promise.all([p.waitForURL('**/Reports?tab=activity&from=2026-01-05&to=2026-01-05'), p.locator('.desk-past a').click()]); await settled(p);
  ok((await p.innerText('main')).includes('Kratzer entfernt'), 'an entry of the log opens the report of its day');

  // ── An entry of the log in the language of the page, found by its words in both ──
  const line = { de: '„Max“ hat 2x „Zebrabohrer <b>5"“ ausgeliehen', en: `'Max' checked out 2x 'Zebrabohrer <b>5"'` };
  for (const lang of ['de', 'en']) {
    await p.goto(`/language/${lang}?returnUrl=%2F`); await at('/');
    ok((await p.innerText('main')).includes(line[lang]), `${lang}: the dashboard shows the entry`, line[lang]);
    for (const words of ['zebrabohrer ausgeliehen', 'zebrabohrer checked out']) ok(await type(words, line[lang]), `${lang}: "${words}" finds the entry`, await p.innerText('#desk-hits'));
    await at('/Reports?tab=activity&from=2099-01-05&to=2099-01-05'); ok((await p.locator('#ract-tbody tr').first().innerText()).includes(line[lang]), `${lang}: so does the report`, await p.innerText('#ract-tbody'));
    const lines = () => p.locator('#ract-tbody tr').evaluateAll(rows => rows.filter(row => row.checkVisibility()).length);
    await p.fill('#f-act-q', lang === 'de' ? 'ausgeliehen' : 'checked out'); ok(await until(async () => await lines() === 1), `${lang}: its search box knows the words of the page`, await lines());
  }

  // ── The Inventory page and the scan window ──
  await at('/Inventory'); ok(await live('tools testér') === 'Cable Tester', 'the filter of the Inventory page: each word somewhere in the row', await live('tools testér'));
  const filter = () => p.locator('#inv-similar').allInnerTexts(), nothing = () => p.locator('.il-inv > .no-match').count();
  ok(await live('remote coax') === 'Cable Tester' && !(await filter()).length, 'words of the description, which the row does not show', await live('remote coax'));
  await p.fill(Q, 'cabel testre'); ok(await until(async () => (await filter()).join().startsWith('Nothing found for "cabel testre".')) && await until(async () => await live('cabel testre') === 'Cable Tester'), 'a typing mistake: similar items, named as such', await filter());
  await p.fill(Q, 'xylophon'); ok(await until(nothing) && !(await filter()).length, 'nothing at all: it says so');
  await p.fill(Q, ''); ok(await until(async () => !await nothing() && await p.locator('#inv-tbody tr').evaluateAll(rows => rows.filter(r => r.checkVisibility()).length) > 1), 'empty again: every item');
  setting('module.search.serials', 'false'); await at('/Inventory');
  ok(await live(piece.no) === piece.item && !(await filter()).length, 'a serial number the search does not look into: the row that holds it stays, without a word of similar ones', [piece, await live(piece.no), await filter()]);
  await at('/Inventory?q=' + encodeURIComponent(piece.no)); ok((await p.locator('#inv-tbody .il-inv-title').allInnerTexts()).join().trim() === piece.item && !(await filter()).length, 'and the same after Enter');
  setting('module.search.serials', 'true');
  await at('/Inventory?q=remote%20coax'); ok(await live('remote coa') === 'Cable Tester', 'typing on after a search leaves the row it found');
  await at('/Inventory?q=remote%20coax'); ok(await p.locator('#inv-tbody tr').count() === 1 && !await p.locator('#inv-similar').count(), 'its search on the server: the same words');
  await at('/Inventory?q=cabel%20testre'); ok((await p.innerText('#inv-similar')).includes('similar words') && (await p.innerText('#inv-tbody')).includes('Cable Tester'), 'and similar ones, named as such');
  await at('/'); await p.evaluate(() => openScannerModal(null)); await p.locator(scanWindow).waitFor(); await p.locator('label[for=modal-search-name]').click();
  await p.fill('#modal-manual-sku', 'tester cable'); await p.press('#modal-manual-sku', 'Enter'); ok(await item('Cable Tester'), 'the scan window by name finds the same words', await p.innerText(name));
  await p.fill('#modal-manual-sku', 'cabel testre'); await p.press('#modal-manual-sku', 'Enter');
  ok(await until(async () => (await p.innerText('#scannerModal')).includes('These items have similar words.')) && await p.locator('#search-results-list button', { hasText: 'Cable Tester' }).count() === 1, 'similar ones only as a choice');
  await p.click('#scan-list-btn'); await p.fill('#modal-manual-sku', 'cabel testre'); await p.press('#modal-manual-sku', 'Enter');
  ok(await until(async () => await p.locator('#search-results-picker').isVisible() && await p.innerText(name) === 'Nothing found for "cabel testre". These items have similar words.'), 'with "Scan several" on it names the text as well', await p.innerText(name));
  await p.click('#scan-list-btn');
  // Typed, a word of the description is searched; the same from a scanner is a code, and no item has it
  await p.fill('#modal-manual-sku', 'coax'); await p.press('#modal-manual-sku', 'Enter'); const typed = await item('Cable Tester');
  await p.evaluate(() => document.activeElement.blur()); await scanKeys(p, 'testre'); await settled(p);
  ok(typed && await until(async () => (await p.innerText('#scanner-result')).includes('No item found.')) && !(await p.innerText('#scannerModal')).includes('similar words'), 'a scanned code is compared as a whole there too', await p.innerText('#scanner-result'));
  ok((await p.innerText('#scanner-result')).match(/not found|no item found/gi).length === 1, 'and the window says only once that nothing was found', await p.innerText('#scanner-result'));
  await p.route('**/api/inventory/search?q=cable&limit=50', async r => { const hit = (await (await r.fetch()).json())[0]; await r.fulfill({ json: Array.from({ length: 50 }, () => hit) }); });
  await p.fill('#modal-manual-sku', 'cable'); await p.press('#modal-manual-sku', 'Enter');
  ok(await until(async () => (await p.innerText('#search-results-list')).includes('These are the first 50 hits. More words narrow the search down.')), 'the window says when there can be more hits than it shows');

  // ── The Terminal: what is typed finds the same, a scanned code is compared as a whole ──
  const T = '#term-search-input', shownAt = id => p.locator(id).isVisible(), title = () => p.innerText('#term-picker-title'), picks = () => p.locator('#term-picker-list button .fw-semibold').allInnerTexts();
  const enter = async text => { await p.fill(T, text); await p.press(T, 'Enter'); await settled(p); }, card = async text => await shownAt('#term-result') && await p.innerText('#term-item-name') === text;
  await at('/Terminal'); await enter('tester cable'); ok(await until(() => card('Cable Tester')), 'Terminal: the words in another order find the item');
  await at('/Terminal'); await p.fill(T, 'coax remote'); ok(await until(async () => await shownAt('#term-picker') && (await picks()).join() === 'Cable Tester') && await title() === 'Select an item', 'Terminal: so does the list while typing', await picks());
  await enter('cabel testre'); ok(await until(async () => (await picks()).includes('Cable Tester')) && await title() === 'Nothing found for "cabel testre". These items have similar words.' && !await shownAt('#term-result'), 'Terminal: similar ones only as a choice, named as such', await title());
  await enter('TL-CABLE'); ok(await until(() => card('Cable Tester')), 'Terminal: a typed SKU opens its item');
  // The next label is scanned before the answer is here: nothing matches what was typed, so there is nothing to scan again
  const late = await hold(p, '**/api/inventory/search?q=cabel*'); await at('/Terminal'); await p.fill(T, 'cabel testre'); await p.press(T, 'Enter'); await late.come; await p.evaluate(() => document.activeElement?.blur()); await scanKeys(p, 'TL-CABLE');
  await until(() => card('Cable Tester')); late.go(); ok(await until(async () => (await p.innerText('#term-alert')).includes('cabel testre: No item found.')) && await card('Cable Tester'), 'Terminal: a late answer with similar ones only says that nothing was found', await p.innerText('#term-alert'));
  const asks = []; p.on('request', r => { if (r.url().includes('/api/inventory/search')) asks.push(new URL(r.url()).search); });
  for (const code of ['testre', 'TL-CABEL']) {
    await at('/Terminal'); asks.length = 0; await scanKeys(p, code); await settled(p);
    ok(await until(() => shownAt('#term-notfound')) && !await shownAt('#term-picker') && asks.join() === '?q=' + code, `Terminal: ${code} from a scanner is compared as a whole, and nobody has it`, asks);
  }
  await p.locator('#term-notfound button').click(); await scanKeys(p, 'TL-CABLE'); ok(await until(() => card('Cable Tester')), 'Terminal: a scanned SKU opens its item');
  await p.click('#term-list-btn'); await scanKeys(p, 'testre'); await settled(p);
  ok(await until(async () => (await p.innerText('#term-alert')).includes('testre: No item found.')) && !await shownAt('#term-picker'), 'Terminal, "Scan several": the scan is compared as a whole too', await p.innerText('#term-alert'));
  await enter('cabel testre'); ok(await until(async () => (await p.innerText('#term-alert')).includes('cabel testre: No item found.')) && (await title()).includes('similar words') && (await picks()).includes('Cable Tester')
    && !(await p.innerText('#term-alert')).includes('Several matches'), 'Terminal, "Scan several": only similar ones: the message says that nothing was found, as their title does', await p.innerText('#term-alert'));
  await enter('tester cable'); ok(await until(async () => (await p.innerText('#term-list-box')).includes('Cable Tester')), 'Terminal, "Scan several": typed words find the item');
  await p.locator('#term-list-box [data-act=clear]').click(); await p.click('#term-list-btn');
  // The camera, replaced by one that has read this text: its code counts as a whole, also with the space and the line break around it,
  // which the field does not keep
  for (const code of [' tester cable\n', 'TL-CABEL ']) {
    await at('/Terminal'); asks.length = 0;
    await p.evaluate(code => { BarcodeScanner.scanFromVideo = (video, on) => { setTimeout(() => on.onResult(code)); return { stop() {} }; }; }, code);
    await p.click('#term-scan-btn'); ok(await until(() => shownAt('#term-notfound')) && !await shownAt('#term-picker') && !await shownAt('#term-result') && asks.length === 1 && !asks[0].includes('limit'),
      `Terminal: ${JSON.stringify(code)} from the camera is compared as a whole, and nobody has it`, asks);
  }

  // ── A phone: nothing runs over ──
  await p.setViewportSize({ width: 390, height: 800 }); await at('/'); await type('kratzer', 'Kratzer entfernt');
  ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth && document.getElementById('desk-hits').getBoundingClientRect().right <= innerWidth), 'on a phone the groups fit');
  await p.screenshot({ path: new URL(`./.data/out-${port}/search-phone.png`, import.meta.url).pathname }); await p.setViewportSize({ width: 1360, height: 900 });

  // ── Off ──
  setting('module.search.enabled', 'false'); await at('/'); const asked = []; p.on('request', r => asked.push(r.url()));
  ok(await type('tester cable', 'No item found: tester cable') && await type('cable tester', 'Cable Tester'), 'off: the text as a whole, as before', await rows());
  ok(!await p.evaluate(() => 'searchText' in window) && !asked.some(u => u.includes('/api/search/')), 'off: no script of it and no question for it');
  await at('/Terminal'); await enter('tester cable'); ok(await until(() => shownAt('#term-notfound')), 'off: the Terminal looks for the text as a whole'); await enter('cable tester'); ok(await until(() => card('Cable Tester')), 'off: and finds it so');
  await at('/Inventory'); await p.fill(Q, 'tools tester'); ok(await until(() => p.locator('.il-inv > .no-match').count()), 'off: the filter of the Inventory page as before');
  const upc = '036000291452'; db("update InventoryItems set SKU=? where Name='Cable Tester'", upc); await at('/Inventory');
  ok(await live('0' + upc) === 'Cable Tester' && !await p.locator('.il-inv > .no-match').count(), 'off: the filter finds a UPC-A by its EAN-13', await live('0' + upc));
  await p.press(Q, 'Enter'); ok(await view('Cable Tester'), 'and so does Enter');
  await at('/Inventory?q=0' + upc); ok((await p.locator('#inv-tbody .il-inv-title').allInnerTexts()).join().trim() === 'Cable Tester', 'and the search of the server');
  setting('module.search.enabled', 'true');
  await browser.close();
}

// ── Staff may not open the reports ──
role(3);
{
  const { browser, page: p } = await start(), { at, type, past } = helpers(p);
  await at('/'); await type('kratzer', 'No item found: kratzer'); ok(!(await past()).length, 'Staff: no entry of the log, and no closed checkout without a client', await past());
  await browser.close();
}
role(0);
ok(!errs.length, 'no script error', errs.join(' | '));
summary(); process.exit();
