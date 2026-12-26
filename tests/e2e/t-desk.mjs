// t-desk.mjs <port>: the desk field (#199): one field to scan and search on every page. A scan on the overview, the clients and the
// settings opens its item in the window of an item, and the next one changes the item there; one that comes while the scan window opens or
// is open goes there, one into an ordinary field stays there.
// Codes of several items, of a client, a location, a location that is gone and nobody's; the second Enter of a scanner; two scans or
// two searches whose first answer comes late; a scan while the scan window closes, while one window follows another
// or while a menu is open; a slow answer while somebody types elsewhere; a piece of an item; hits by keyboard, mouse and finger; Tab and
// Space; what a Viewer sees; a phone.
import { scanKeys, sendKeys, hold, db, ntfy } from './n7/common.mjs';
import { holds, open, ok, settled, summary, until, watchCalls, WAIT_MS } from './lib.mjs';
const port = +process.argv[2], errs = [];
const role = r => db(`update Users set Role=${r} where Username='testadmin'`);
const start = async ctx => { const s = await open(port, { locale: 'en-US', viewport: { width: 1360, height: 900 }, onContext: watchCalls, ...ctx }); await holds(s.page.context()); s.page.setDefaultTimeout(WAIT_MS); s.page.on('pageerror', e => errs.push(`${s.page.url()}: ${e.message}`)); return s; };
const label = db("select Id from Locations where Name='Shelf A1'")[0].Id, LOC = 'LOC' + String(label).padStart(5, '0');
const client = db("select trim(FirstName||' '||coalesce(LastName,'')) n from Clients where Id=1")[0].n;
db("update InventoryItems set SKU='TWICE' where SKU in ('NB-14','NB-15-WS')");
// SN-SAME is the SKU of the dock and the number of a piece of the monitor
db("update InventoryItems set SKU='SN-SAME' where SKU='DOCK-USBC'");
db("insert into ItemUnits(InventoryItemId,SerialNumber,SerialKey,CreatedAt) select Id,'SN-SAME','SN-SAME','2026-01-01 00:00:00' from InventoryItems where SKU='MON-27'");
const piece = db("select Id from ItemUnits where SerialNumber='SN-SAME'")[0].Id;
const scanWindow = '#scannerModal.show', Q = '#desk-q';
const helpers = p => ({
  // On `url`, everything loaded, the cursor in no field
  at: async url => { const cursor = await helpers(p).load(url); await p.evaluate(() => document.activeElement?.blur()); return cursor; },
  // The same, and which field the page itself gave the cursor to, '' for none
  load: async url => { await p.goto(url); await settled(p); return p.evaluate(() => { const e = document.activeElement; return e && e.matches('input, select, textarea') ? e.id || e.name || e.tagName : ''; }); },
  value: () => p.inputValue(Q), hits: () => p.locator('#desk-hits').isVisible(),
  rows: () => p.locator('#desk-list b').allInnerTexts(), note: async () => (await p.locator('#desk-note').innerText()).trim(),
  chosen: () => p.evaluate(() => { const row = document.getElementById(document.getElementById('desk-q').getAttribute('aria-activedescendant')); return row && row.getAttribute('aria-selected') === 'true' ? +row.dataset.hit : null; }),
  picked: () => p.evaluate(() => { const f = document.getElementById('desk-q'); return document.activeElement === f && f.selectionStart === 0 && f.selectionEnd === f.value.length; }),
  item: name => until(async () => await p.locator(scanWindow).count() && await p.innerText('#item-name') === name),
  // In the window of an item
  view: name => until(async () => await p.locator('#itemDetailModal.show').count() && await p.innerText('#modal-item-name') === name),
  // When it never comes, the test ends here and says what the page shows instead
  shown: () => p.waitForFunction(() => _detailModal._isShown && !_detailModal._isTransitioning, null, { timeout: WAIT_MS }).catch(async e => {
    ok(false, 'the window of the item is open', await p.evaluate(() => ({ calls: [...__calls.values()], desk: document.getElementById('desk-q').value, note: document.getElementById('desk-note').innerText, toasts: document.getElementById('toast-container').innerText,
      windows: [...document.querySelectorAll('.modal.show')].map(w => w.id), shown: _detailModal._isShown, moving: _detailModal._isTransitioning }))); throw e; }),
  shows: text => until(async () => await p.locator('#desk-hits').isVisible() && (await p.innerText('#desk-hits')).includes(text)),
  opened: () => p.waitForFunction(() => { const m = bootstrap.Modal.getInstance(document.getElementById('scannerModal')); return m && m._isShown && !m._isTransitioning; }, null, { timeout: WAIT_MS }),
});

// ── The desk, as Admin ──
role(0);
{
  const { browser, page: p } = await start(), { at, value, hits, rows, note, chosen, picked, item, view, shown, shows, opened } = helpers(p);
  for (const url of ['/', '/Clients', '/Settings?tab=general']) {
    const cursor = await at(url);
    ok(cursor === '', `${url}: no field takes the cursor by itself`, cursor);
    await scanKeys(p, 'SFP-1G-LX');
    ok(await view('SFP 1G LX') && await value() === '' && !await hits() && !await p.locator(scanWindow).count(), `${url}: a scan opens its item in its window`, await value());
  }
  await shown(); await scanKeys(p, 'SFP-10G-SR');
  ok(await view('SFP+ 10G SR') && await value() === '' && !await p.locator(scanWindow).count(), 'the next scan changes the item in it', await value());
  await at('/'); await p.evaluate(() => openScannerModal(null)); await opened(); await p.evaluate(() => document.activeElement.blur()); await scanKeys(p, 'SFP-10G-SR');
  ok(await item('SFP+ 10G SR') && await value() === '', 'a scan while the scan window is open goes there', await value());

  await at('/'); await p.evaluate(() => openScannerModal(null)); await scanKeys(p, 'SFP-1G-LX');
  ok(await item('SFP 1G LX') && await value() === '', 'a scan while the scan window is still opening goes there', await value());

  // The answer comes while the window is still closing: the item is shown once it is closed. The cursor was in it.
  await at('/'); await p.evaluate(() => openScannerModal('SFP-1G-LX')); await item('SFP 1G LX'); await opened(); await p.locator('#modal-manual-sku').focus();
  await p.evaluate(() => bootstrap.Modal.getInstance(document.getElementById('scannerModal')).hide()); await scanKeys(p, 'SFP-10G-SR');
  ok(await view('SFP+ 10G SR') && await value() === '', 'a scan right after the scan window was closed opens its item', await value());

  // The page is loaded anew after a booking, but not over the scan that came while the window closed
  await at('/'); await p.evaluate(() => openScannerModal('SFP-1G-LX')); await item('SFP 1G LX'); await opened();
  await p.evaluate(() => { window.notLoadedAnew = true; _scannerDidAction = true; bootstrap.Modal.getInstance(document.getElementById('scannerModal')).hide(); }); await scanKeys(p, 'SFP-10G-SR');
  ok(await view('SFP+ 10G SR') && await p.evaluate(() => window.notLoadedAnew === true), 'after a booking the next scan opens before the page is loaded anew'); await shown();
  await Promise.all([p.waitForEvent('load', { timeout: WAIT_MS }), p.evaluate(() => _detailModal.hide())]);
  ok(await p.evaluate(() => !window.notLoadedAnew), 'and the page is loaded anew once the window is closed after that');

  // The same after a booking in the window of an item
  await at('/Clients'); await p.evaluate(() => { openItemModal(1); }); await shown(); await settled(p);
  await p.evaluate(() => { window.notLoadedAnew = true; _needsReload = true; document.getElementById('itemDetailModal').addEventListener('hidden.bs.modal', () => { window.itemClosed = true; }); _detailModal.hide(); }); await scanKeys(p, 'SFP-10G-SR');
  const seen = await view('SFP+ 10G SR'); await until(() => p.evaluate(() => window.itemClosed || !window.notLoadedAnew)); await settled(p);
  ok(seen && await view('SFP+ 10G SR') && await value() === '' && await p.evaluate(() => window.notLoadedAnew === true), 'after a booking in the window of an item, a scan made while it closes opens before the page is loaded anew'); await shown();
  await Promise.all([p.waitForEvent('load', { timeout: WAIT_MS }), p.evaluate(() => _detailModal.hide())]);
  ok(await until(async () => (await p.locator('.toast').allInnerTexts()).join().includes('Changes saved.')) && await p.evaluate(() => !window.notLoadedAnew), 'and the page is loaded anew after that and says what was saved');

  await at('/Inventory'); await p.evaluate(() => { openEditModal(1); }); await p.locator('#editItemModal.show').waitFor(); await settled(p);
  await scanKeys(p, 'SFP-10G-SR'); await settled(p);
  ok(await value() === '' && !await p.locator(scanWindow).count() && !await p.locator('#item-panel:not(.is-empty)').count(), 'a scan over another window does not reach the desk field');

  // A scan while one window follows another: over the edit window nothing opens, and the scan is named; the one of an item takes it.
  // On a slow computer the edit window may be there by then, or just coming in (__isLate): a scan over an open window is not named, as above
  const windows = () => p.evaluate(() => [...document.querySelectorAll('.modal.show')].map(w => w.id).join());
  const still = id => p.waitForFunction(id => { const m = bootstrap.Modal.getInstance(document.getElementById(id)); return m && m._isShown && !m._isTransitioning; }, id, { timeout: WAIT_MS });
  for (const ms of [20, 120, 250]) {
    await at('/Clients'); await p.evaluate(() => { openItemModal(1); }); await still('itemDetailModal'); await settled(p);
    for (const [button, next] of [['btn-switch-edit', 'editItemModal'], ['edit-save-btn', 'itemDetailModal']]) {
      await p.evaluate(() => document.getElementById('toast-container').replaceChildren());
      await until(() => p.locator('#' + button).isEnabled()); await p.evaluate(id => { window.__left = new Promise(done => document.addEventListener('hide.bs.modal', () => done(), { once: true })); document.getElementById(id).click(); }, button);
      await p.evaluate(([ms, id]) => __left.then(() => new Promise(done => setTimeout(done, ms))).then(() => { window.__isLate = null; window.addEventListener('keydown', () => { window.__isLate = document.getElementById(id).classList.contains('show'); }, { once: true, capture: true }); }), [ms, next]); await scanKeys(p, 'SFP-10G-SR'); await still(next); await settled(p);
      if (next === 'itemDetailModal') { ok(await view('SFP+ 10G SR') && await windows() === next, `a scan ${ms} ms after the edit window began to close: its item is shown`, await windows()); continue; }
      ok(await until(async () => await p.evaluate(() => __isLate) || await p.locator('.toast', { hasText: 'SFP-10G-SR: Not taken. Scan it again.' }).count()) && await windows() === next, `a scan ${ms} ms after one window began to give way to the next (${next}): named, and no second window`, [await windows(), await p.locator('.toast').allInnerTexts()]);
    }
  }

  // Somebody types in another field before the answer is here: the cursor stays there, and the code comes back into the desk field
  for (const [code, count] of [['TWICE', 2], ['PC-6A', 0]]) {
    await at('/Clients'); const slow = await hold(p, new RegExp('/api/scan\\?code=' + code)); await scanKeys(p, code); await slow.come;
    const other = p.locator('main input[name=q]').first(); await other.focus(); await p.keyboard.type('fi'); slow.go(); await until(async () => count ? (await rows()).length === count : (await rows()).length > 1); await p.keyboard.type('lter');
    ok(await other.inputValue() === 'filter' && await value() === code, `${code}: its hits do not take the cursor out of the field somebody types in`, [await other.inputValue(), await value()]); await slow.off();
  }

  await at('/Clients'); const own = p.locator('main input[name=q]').first(); await own.focus();
  const t0 = Date.now(); await sendKeys(p, [...'SFP-1G-LX'].map((c, i) => [c, t0 + 8 * i]));
  ok(await own.inputValue() === 'SFP-1G-LX' && await value() === '', 'a scan into an ordinary field stays there', [await own.inputValue(), await value()]);

  // ── Space, Enter and other keys that are not for the field ──
  await at('/'); await p.locator('#todo button.il-open').first().focus(); await p.keyboard.press('Space');
  ok(await until(() => p.locator('#itemDetailModal.show').count()) && await value() === '', 'Space presses the button with the cursor');
  await at('/'); await p.locator(Q).focus(); await p.keyboard.press('Tab');
  const reached = await p.evaluate(() => document.activeElement.getAttribute('onclick')); await p.keyboard.press('Space');
  ok(reached === 'quickScan()' && await until(() => p.locator(scanWindow).count()), 'Tab leads from the field to its camera button, Space presses it', reached);
  await at('/'); await p.click('button[onclick="scanSeveralNow()"]');
  ok(await until(() => p.locator(scanWindow).count()) && await p.evaluate(() => listOn()), '"Scan several" opens the scan window with its list');
  await at('/'); await p.keyboard.press('Control+b'); await p.keyboard.press('F2');
  ok(await value() === '', 'keys with Ctrl and those that type nothing stay out of the field', await value());
  await p.keyboard.press('x'); ok(await value() === 'x', 'a key that types something goes into the field', await value());

  await at('/'); await p.locator('.topnav-btn[data-bs-toggle=dropdown]').first().click(); await until(() => p.locator('.dropdown-menu.show').count()); await p.keyboard.press('x');
  ok(await value() === '', 'keys while a menu is open stay out of the field', await value());

  // ── What a code can stand for ──
  await at('/Clients'); await scanKeys(p, 'K-100');
  const kept = () => until(async () => (await p.innerText('#desk-for')).includes(client));
  ok(await kept() && !await p.locator(scanWindow).count(), 'the client of a customer number is kept, which the desk shows; no window opens');
  await p.click('#desk-for button'); ok(await p.innerText('#desk-for') === '', 'the cross lets go of the client');
  await at('/'); await scanKeys(p, LOC);
  ok(await until(async () => await p.locator(scanWindow).count() && (await p.innerText('#scan-location')).includes('Shelf A1')), 'the label of a location opens its card');
  await at('/'); await scanKeys(p, 'LOC99999');
  ok(await shows('This location no longer exists.') && await value() === 'LOC99999' && await picked() && !await p.locator('#desk-note button').count() && !await p.locator(scanWindow).count(),
    'the label of a location that is gone: named, the code stays selected, no item is made of it', await note());

  // Every message from here on, also one that has gone again
  const toasts = () => p.evaluate(() => { window.__toasts = []; new MutationObserver(all => all.forEach(m => m.addedNodes.forEach(n => __toasts.push(n.textContent)))).observe(document.getElementById('toast-container'), { childList: true }); });
  const twoEnters = async code => { const t = Date.now(), keys = [...code, 'Enter'].map((c, i) => [c, t + 8 * i]); await sendKeys(p, [...keys, ['Enter', keys.at(-1)[1] + 120]]); };
  await at('/'); await toasts(); await p.evaluate(() => { window.__opened = 0; const open = openItemModal; openItemModal = id => { __opened++; return open(id); }; });
  await twoEnters('SFP-1G-LX'); await view('SFP 1G LX'); await shown(); await settled(p);
  ok(await p.evaluate(() => __opened) === 1, 'the second Enter of a scanner does not open the item again', await p.evaluate(() => __opened));
  await at('/'); await toasts(); await twoEnters('TWICE');
  ok(await until(async () => (await rows()).length === 2) && await chosen() === 0 && !await p.locator(scanWindow).count() && !await p.evaluate(() => __toasts.length),
    'a code of two items: both as hits, the first chosen, and the second Enter of the scanner opens and says nothing', [await rows(), await p.evaluate(() => __toasts)]);
  await p.waitForTimeout(400); await p.keyboard.press('Enter');
  ok(await view('Laptop 14 inch'), 'Enter after that opens the first');

  await at('/'); await scanKeys(p, 'XX-99');
  ok(await shows('No item found: XX-99') && await value() === 'XX-99' && await picked(), 'an unknown code is named and stays in the field, selected', await note());
  // As a screen reader finds it: said once, not a second time in the hits
  ok((await p.locator('.desk-field').ariaSnapshot()).split('No item found: XX-99').length === 2 && await p.locator('#desk-said').innerText() === 'No item found: XX-99', 'and the message stands once', await p.locator('.desk-field').ariaSnapshot());
  await scanKeys(p, 'XX-55'); ok(await shows('No item found: XX-55') && await value() === 'XX-55', 'the next scan replaces it', await value());
  await p.click('#desk-note button');
  ok(await until(async () => await p.locator('#quick-add-form').isVisible() && await p.inputValue('#qa-sku') === 'XX-55' && await p.evaluate(() => document.activeElement.id === 'qa-name')),
    '"Add Item" opens the short form with the code as the SKU and the cursor in the name', await p.inputValue('#qa-sku'));

  // One after the other on the same page, so that nothing of the text before stays in the form
  const adds = async (key, text) => { await until(() => p.locator('.modal.show, .modal-backdrop').count().then(n => n === 0)); await p.locator(Q).fill(text); await shows('No item found: ' + text); await p.click('#desk-note button'); await opened();
    await until(async () => await p.inputValue(key) === text && await p.evaluate(() => document.activeElement.id === 'qa-name'));
    const form = await p.evaluate(() => [...['qa-name', 'qa-sku', 'modal-manual-sku'].map(id => document.getElementById(id).value), currentScannedSku, ...['scanner-idle', 'scanner-result', 'quick-add-form'].map(id => document.getElementById(id).checkVisibility())]);
    await p.keyboard.press('Escape'); return form.join('|'); };
  await at('/'); const forms = [await adds('#qa-name', 'grey xylophone'), await adds('#qa-sku', 'XY-7'), await adds('#qa-name', 'red xylophone')];
  ok(forms.join() === 'grey xylophone||grey xylophone||false|true|true,|XY-7|XY-7|XY-7|false|true|true,red xylophone||red xylophone||false|true|true', 'words become the name of the new item, a code its SKU, each without the one before', forms);

  await at('/'); await scanKeys(p, 'PC-6A');
  ok(await shows('No item found: PC-6A') && (await rows()).length > 1 && !await p.locator(scanWindow).count(), 'an unknown code that is part of others: said so, and the others as hits', await note());
  await p.click('#desk-note button');
  ok(await until(async () => await p.locator('#quick-add-form').isVisible() && await p.inputValue('#qa-sku') === 'PC-6A'), 'it can be added as well');
  await at('/'); await p.locator(Q).fill('PC-6A-1'); await until(async () => await hits() && (await rows()).length);
  ok(!await p.locator('#desk-note button').count(), 'typed: no "Add Item" for a SKU that an item has', await note());

  // The two forms of a product code are one code while it is typed too (#10)
  db("update InventoryItems set SKU='036000291452' where SKU='SFP-1G-LX'");
  await at('/'); await p.locator(Q).fill('0036000291452');
  ok(await until(async () => (await rows()).join() === 'SFP 1G LX') && !(await note()).includes('No item found') && !await p.locator('#desk-note button').count(), 'a UPC-A typed as its EAN-13 finds its item, and offers no second one', await note());
  db("update InventoryItems set SKU='SFP-1G-LX' where SKU='036000291452'");

  // A code that is the SKU of one item and the number of a piece of another: the chosen piece is asked for as that piece (#10)
  const choose = async where => { const choice = p.locator(where, { hasText: 'Monitor 27 inch' }); await choice.waitFor(); await choice.click(); }, asks = () => p.waitForRequest(/\/api\/inventory\/status\//);
  await at('/'); await p.evaluate(() => openScannerModal(null)); await opened(); await scanKeys(p, 'SN-SAME'); let asked = asks(); await choose('#search-results-list button');
  ok((await asked).url().endsWith(`?unit=${piece}`) && await item('Monitor 27 inch'), 'a scanned piece chosen in the window opens as that piece', (await asked).url());
  await at('/'); await scanKeys(p, 'SN-SAME'); await choose('#desk-list li'); const its = await view('Monitor 27 inch'); await shown(); await settled(p); asked = asks(); await scanKeys(p, LOC);
  ok(its && (await asked).url().endsWith(`?unit=${piece}`) && await until(() => p.locator('#scan-location .alert').count()), 'one chosen in the desk is shown, and the label scanned after it is for that piece', (await asked).url());

  // ── Typing ──
  await at('/'); await p.locator(Q).fill('cable');
  ok(await until(async () => (await rows()).length === 7) && (await rows())[0] === 'Cable Tester' && await chosen() === 0 && (await note()).includes('2 more hits'), 'seven hits, the best first, and how many more there are', [await rows(), await note()]);
  const third = (await rows())[2];
  await p.keyboard.press('ArrowUp'); const last = await chosen(); for (let i = 0; i < 3; i++) await p.keyboard.press('ArrowDown');
  ok(last === 6 && await chosen() === 2 && await p.evaluate(() => document.activeElement.id === 'desk-q'), 'the arrows choose, the cursor stays in the field', [last, await chosen()]);
  await p.keyboard.press('Escape'); const closed = !await hits() && await value() === 'cable'; await p.keyboard.press('Escape');
  ok(closed && await value() === '', 'Escape closes the hits, a second one empties the field', await value());
  await p.locator(Q).fill('cable'); await until(async () => (await rows()).length === 7 && await hits()); for (let i = 0; i < 2; i++) await p.keyboard.press('ArrowDown'); await p.keyboard.press('Enter');
  ok(await view(third) && await value() === '', 'Enter opens the chosen hit', third);
  await at('/'); await p.locator(Q).fill('cable'); await until(async () => (await rows()).length === 7); await p.locator('#desk-list li').nth(2).click();
  ok(await view(third), 'a click opens a hit');
  await at('/'); await p.locator(Q).fill('cable'); await p.keyboard.press('Enter');
  ok(await until(async () => (await rows()).length === 7) && !(await note()).includes('No item found') && await p.locator('#desk-note button').count() === 1, 'words ended with Enter before their hits are there: the hits, and not that there are none', await note());
  await at('/'); await p.locator(Q).fill(client); await shows(client); await p.locator('#desk-list li', { hasText: client }).click();
  ok(await kept() && !await p.locator(scanWindow).count() && await value() === '', 'a client among the hits is kept'); await p.click('#desk-for button');
  await at('/'); await p.locator(Q).fill('cable'); await shows('Show all hits'); await Promise.all([p.waitForURL('**/Inventory?q=cable'), p.click('#desk-note a')]);
  ok(true, '"Show all hits" leads to the inventory');
  // 10 items and 5 clients of one word: 5 and 2 are shown, and both lists can be reached
  await p.route(/\/api\/inventory\/search\?q=many/, r => r.fulfill({ json: Array.from({ length: 10 }, (_, i) => ({ id: i + 1, name: 'many ' + i, sku: 'M-' + i, itemType: 0, availableQuantity: 1 })) }));
  await p.route(/\/api\/clients\/search\?q=many/, r => r.fulfill({ json: Array.from({ length: 5 }, (_, i) => ({ id: i + 1, displayName: 'many c' + i })) }));
  await at('/'); await p.locator(Q).fill('many'); await shows('8 more hits');
  ok((await rows()).length === 7 && (await p.locator('#desk-note a').evaluateAll(all => all.map(a => a.getAttribute('href')).join())) === '/Inventory?q=many,/Clients?q=many', 'items and clients beyond the hits shown are counted, with a link to each', await note());
  await at('/'); await p.locator(Q).fill('cable'); await shows('Cable Tester'); await p.mouse.click(700, 700);
  ok(await until(async () => !await hits()) && await value() === 'cable', 'a click beside them closes the hits');
  await at('/'); await p.locator(Q).fill('<b>x</b>'); await shows('No item found: <b>x</b>');
  ok(!await p.locator('#desk-note b').count(), 'what was typed is shown as text');

  // ── Late answers ──
  await at('/'); let late = await hold(p, /\/api\/inventory\/search\?q=cable/);
  await p.locator(Q).fill('cable'); await late.come; await p.locator(Q).fill('fiber'); await shows('Fiber');
  const now = await rows(); late.go(); await settled(p);
  ok(now.length && (await rows()).join() === now.join(), 'two searches, the first answer late: the hits of the second stay', await rows());
  await late.off();

  await at('/'); await toasts(); late = await hold(p, /\/api\/scan\?code=XX-77/);
  await scanKeys(p, 'XX-77'); await late.come; await scanKeys(p, 'SFP-1G-LX'); late.go();
  ok(await view('SFP 1G LX') && await until(() => p.evaluate(() => __toasts.join().includes('XX-77'))), 'two scans, the first answer late and unknown: it is named, the second opens');
  await late.off();
  await at('/'); late = await hold(p, /\/api\/scan\?code=SFP-1G-LX/);
  await scanKeys(p, 'SFP-1G-LX'); await late.come; await scanKeys(p, 'SFP-10G-SR'); late.go();
  ok(await view('SFP+ 10G SR') && await value() === '', 'two known scans, the first answer late: both in their order, the second is shown', await p.innerText('#modal-item-name'));
  await late.off();
  await at('/'); late = await hold(p, /\/api\/scan\?code=SFP-1G-LX/);
  await toasts(); await scanKeys(p, 'SFP-1G-LX'); await late.come; await p.waitForTimeout(250); await p.keyboard.press('f'); await p.keyboard.press('i'); late.go(); await settled(p);
  ok(await until(async () => await hits() && (await rows()).length) && await value() === 'fi' && !await p.locator(scanWindow).count() && await until(() => p.evaluate(() => __toasts.join().includes('SFP-1G-LX: Not taken. Scan it again.'))),
    'typed on after a scan without an answer: only what is typed counts, and the scan is named', await value());
  await late.off();
  await at('/'); late = await hold(p, /\/api\/scan\?code=SFP-10G-SR/);
  await scanKeys(p, 'SFP-10G-SR'); await late.come; await p.evaluate(() => openScannerModal(null)); await opened(); await scanKeys(p, 'SFP-1G-LX'); await item('SFP 1G LX'); late.go();
  ok(await until(async () => (await p.innerText('#scanner-missed')).includes('SFP-10G-SR: Not taken. Scan it again.')) && await p.innerText('#item-name') === 'SFP 1G LX' && await p.inputValue('#modal-manual-sku') === 'SFP-1G-LX',
    'a late answer to a scan of the desk leaves the item scanned in the window meanwhile, and is named', [await p.innerText('#item-name'), await p.inputValue('#modal-manual-sku')]);
  await late.off();
  const place = () => until(async () => (await p.innerText('#scan-location')).includes('Shelf A1')), offer = () => p.locator('#scan-location .alert').count(), card = () => p.locator('#reusable-actions, #consumable-actions').filter({ visible: true }).count();
  // Three scans before the first is answered: the scan window opens for it, a label. What it says about a lost one stays when the next one comes
  const NO = 'No connection to the server.', missed = async () => await p.locator('#scanner-missed').isVisible() ? (await p.innerText('#scanner-missed')).trim().split('\n') : [];
  const three = async (second, third, codes = [LOC, 'MON-27', 'SFP-10G-SR']) => {
    await at('/'); const held = []; for (const [i, code] of codes.entries()) held.push(await hold(p, new RegExp('/api/scan\\?code=' + code), [undefined, second, third][i]));
    for (const [i, code] of codes.entries()) { await scanKeys(p, code); await held[i].come; }
    held[0].go(); if (codes[0] === LOC) { await place(); await opened(); } else { await view('SFP 1G LX'); await shown(); await toasts(); } held[1].go(); held[2].go(); return () => Promise.all(held.map(h => h.off()));
  };
  let off = await three(r => r.abort()); ok(await item('SFP+ 10G SR') && (await missed()).join() === `MON-27: ${NO}`, 'a scan of the desk without an answer stays named in the window when the next one is shown', await missed());
  await off(); await scanKeys(p, 'MON-27'); ok(await item('Monitor 27 inch') && !(await missed()).length, 'scanned again, its line is gone', await missed());
  off = await three(r => r.abort()); await item('SFP+ 10G SR'); await p.click('#scanner-result button[onclick="resetScanner()"]');
  ok(!await p.locator('#scanner-result').isVisible() && (await missed()).join() === `MON-27: ${NO}`, '"Scan Another Item" leaves its line', await missed()); await off();
  // A label or a customer number is for the item scanned right before it, not for one before a lost scan
  const named = line => until(() => p.evaluate(line => __toasts.join().includes(line), line));
  await at('/'); await scanKeys(p, 'SFP-1G-LX'); await view('SFP 1G LX'); await shown(); await scanKeys(p, LOC); ok(await place() && await until(async () => await offer() === 1) && !await p.locator('#itemDetailModal.show').count(), 'the label of a location after an item: its card is about that item too');
  for (const [code, then, why] of [['XX-88', undefined, 'No item found: XX-88'], ['MON-27', r => r.abort(), `MON-27: ${NO}`]]) {
    off = await three(then, undefined, ['SFP-1G-LX', code, LOC]); ok(await place() && !await offer() && await named(why), `the same with ${code} lost in between: the card is about no item`); await off();
    off = await three(then, undefined, ['SFP-1G-LX', code, 'K-100']); const his = await kept(); await settled(p);
    ok(his && !await card() && await p.inputValue('#co-by') === '' && await named(why), `nor is the item before it checked out to the client scanned after ${code}, who is kept for the next one`); await p.locator('#desk-for button').dispatchEvent('click'); await off();
  }
  off = await three(r => r.abort(), r => r.abort()); ok(await until(async () => (await missed()).join() === `MON-27: ${NO},SFP-10G-SR: ${NO}`) && await place(), 'two of them: both are named', await missed());
  await off(); await p.evaluate(() => bootstrap.Modal.getInstance(document.getElementById('scannerModal')).hide()); await until(async () => !await p.locator('#scannerModal').isVisible());
  await p.evaluate(() => openScannerModal(null)); await opened(); ok(!(await missed()).length, 'the window opened anew names none of before', await missed());

  // The window of the scan before was closed after a booking, and only then comes the answer
  await at('/'); late = await hold(p, new RegExp('/api/scan\\?code=' + LOC)); const lost = await hold(p, /\/api\/scan\?code=MON-27/, r => r.abort());
  await scanKeys(p, LOC); await late.come; await scanKeys(p, 'MON-27'); await lost.come; late.go(); await place(); await opened();
  await p.evaluate(() => { window.notLoadedAnew = true; _scannerDidAction = true; bootstrap.Modal.getInstance(document.getElementById('scannerModal')).hide(); }); await until(async () => !await p.locator('#scannerModal').isVisible()); lost.go();
  ok(await until(async () => await value() === 'MON-27' && (await note()) === NO) && await picked(), 'a scan lost after that window was closed: its code is back in the field, with the reason', [await value(), await note()]);
  await p.waitForTimeout(600); ok(await p.evaluate(() => window.notLoadedAnew === true) && await value() === 'MON-27', 'and the page is not loaded anew over it');
  await late.off(); await lost.off();
  await p.route('**/api/scan?*', r => r.abort()); await at('/'); await scanKeys(p, 'SFP-1G-LX');
  ok(await until(async () => await hits() && (await note()).length > 0 && !(await note()).includes('Searching')) && await value() === 'SFP-1G-LX', 'no answer from the server: a message, the text stays', await note());
  await browser.close();
}

// ── A Viewer finds and opens, and has nothing to book with ──
role(2);
{
  const { browser, page: p } = await start(), { at, item, view, shows, opened } = helpers(p);
  const booking = () => p.evaluate(() => [...document.querySelectorAll('#itemDetailModal :is(button, input, select)')].filter(e => e.checkVisibility() && e.closest('#view-pane-general')).map(e => e.id || e.textContent.trim()));
  await at('/');
  ok(!await p.locator('button[onclick="scanSeveralNow()"]').count(), 'Viewer: no "Scan several"');
  for (const [sku, name] of [['PC-6A-1', 'Patch Cable Cat6A 1 m'], ['MON-27', 'Monitor 27 inch']]) {
    await at('/'); await scanKeys(p, sku); const there = await view(name); await settled(p);
    ok(there && !(await booking()).length, `Viewer: ${sku} opens, with nothing to book it`, await booking());
  }
  await at('/'); await scanKeys(p, 'XX-99');
  ok(await shows('No item found: XX-99') && !await p.locator('#desk-note button').count(), 'Viewer: an unknown code, no "Add Item"');
  await at('/'); await Promise.all([p.waitForURL('**/Clients?open=1'), scanKeys(p, 'K-100')]);
  ok(await until(() => p.locator('#clientViewModal.show').count()), 'Viewer: a customer number opens the client');
  await at('/'); await p.evaluate(() => openScannerModal('PC-6A-1')); await item('Patch Cable Cat6A 1 m'); await opened(); await Promise.all([p.waitForURL('**/Clients?open=1'), scanKeys(p, 'K-100')]);
  ok(await until(() => p.locator('#clientViewModal.show').count()), 'Viewer: also one scanned into the open scan window');
  await browser.close();
}

// ── A phone ──
role(3);
{
  const { browser, page: p } = await start({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, locale: 'de-DE' }), { at, load, value, rows, shows, view, note } = helpers(p);
  const field = () => p.evaluate(() => { const f = document.getElementById('desk-q'); return [document.activeElement === f, f.getAttribute('inputmode')].join(); });
  for (const url of ['/', '/Inventory', '/Clients']) { const cursor = await load(url); ok(cursor === '', `phone: ${url} does not open the keyboard`, cursor); }
  await at('/');
  await scanKeys(p, 'XX-99'); await shows('Kein Artikel gefunden: XX-99');
  ok(await field() === 'true,none' && !await p.locator('#desk-note button').count(), 'phone: a scan does not open the keyboard, Staff has no "Add Item"', await field());
  await p.locator(Q).tap(); ok(await field() === 'true,', 'phone: a tap into the field does', await field());
  await p.locator(Q).fill('cable'); await until(async () => (await rows()).length === 7);
  const m = await p.evaluate(() => { const box = document.getElementById('desk-hits').getBoundingClientRect(), row = document.querySelector('.desk-hit').getBoundingClientRect();
    return { left: box.left, right: box.right, row: row.height, wide: document.documentElement.scrollWidth, names: [...document.querySelectorAll('.desk-hit')].every(e => e.scrollWidth <= e.clientWidth + 1) }; });
  ok(m.left >= 0 && m.right <= 390 && m.row >= 44 && m.wide <= 390 && m.names && (await note()).includes('2 weitere Treffer'), 'phone: the hits stand in the screen, each as high as a finger needs', [m, await note()]);
  const name = (await rows())[1]; await p.locator('#desk-list li').nth(1).tap(); ok(await view(name) && await value() === '', 'phone: a tap opens a hit', name);
  await browser.close();
}
role(0); ntfy.close();
ok(!errs.length, 'no script errors', errs.join(' | ')); summary();
