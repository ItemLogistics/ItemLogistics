// t-filter.mjs <port> [browser]: the action filter of the activity report is remembered for the tab (sessionStorage): after
// a link, the back button and a reload it is the same. A date range that does not offer the remembered action shows all
// actions. The filters belong to the tab that is shown: an address that names no tab shows the stock levels with their
// search, also after the back button, when the choice of the tab still says where the page went. A search
// without a hit says so and can be taken back: in the reports, the inventory, the clients and the vendors. In Chromium and
// Firefox, or only in the browser given.
import { DatabaseSync } from 'node:sqlite';
import { dbFile, open, ok, summary, until } from './lib.mjs';
const day = n => new Date(Date.now() - n * 864e5).toISOString().slice(0, 10);
for (const b of process.argv[3] ? [process.argv[3]] : ['chromium', 'firefox']) {
  const { browser, page } = await open(+process.argv[2], { browser: b, locale: 'de-DE' });
  const errs = []; page.on('pageerror', e => errs.push(e.message));
  // value of the action filter, the count line, the rows shown
  const st = () => page.evaluate(() => [document.getElementById('f-act-action').value, document.getElementById('f-act-count').textContent,
    [...document.querySelectorAll('#ract-tbody tr')].filter(r => r.style.display !== 'none').length]);
  // The same once the page has put the filter back; the check then says what the page shows
  const shows = want => until(async () => JSON.stringify(await st()) === JSON.stringify(want));
  await page.goto('/Reports?tab=activity');
  const opts = await page.$$eval('#f-act-action option', o => o.map(x => x.value));
  const start = await st(); ok(start[0] === '' && opts.includes('Login'), b + ': no filter at first, "Login" offered', start);
  await page.selectOption('#f-act-action', 'Login'); const set = await st();
  ok(set[0] === 'Login' && set[2] > 0 && set[2] < start[2] + 1 && set[1] !== start[1], b + ': filtered to Login', set);
  await page.goto('/Reports?tab=stock'); await page.goto('/Reports?tab=activity');
  ok(await shows(set), b + ': the same after a link', await st());
  await page.goto('/Reports?tab=stock'); await page.goBack();
  ok(await shows(set), b + ': the same after the back button', await st());
  await page.reload();
  ok(await shows(set), b + ': the same after a reload', await st());
  await page.goto(`/Reports?tab=activity&from=${day(6)}&to=${day(2)}`);
  const inRange = await page.$$eval('#f-act-action option', o => o.map(x => x.value)), wanted = inRange.includes('Login') ? 'Login' : '';
  ok(await until(async () => (await st())[0] === wanted), b + ': a range without the remembered action shows all', await st());

  // The search of the stock levels, as the page holds it and as it is kept
  const search = page.locator('#f-stock-q'), kept = () => page.evaluate(() => sessionStorage.getItem('report-filters-stock') ?? '');
  await page.setViewportSize({ width: 390, height: 800 });
  await page.goto('/Reports?tab=nope'); await search.fill('NB-14');
  ok(await until(async () => (await kept()).includes('NB-14')), b + ': a search under an unknown tab is kept for the stock levels', await kept());
  await page.goto('/Reports?tab=stock'); ok(await search.inputValue() === 'NB-14', b + ': and is there on the stock levels', await search.inputValue());
  await page.selectOption('.page-sidenav-select', '/Reports?tab=activity'); await page.waitForURL(/tab=activity/); await page.locator('#f-act-action').waitFor();
  await page.goBack(); await search.waitFor();
  ok(await until(async () => await search.inputValue() === 'NB-14'), b + ': the back button brings the stock levels with their search', await search.inputValue());
  await search.fill('MON-27');
  ok(await until(async () => (await kept()).includes('MON-27')), b + ': and a new search is kept for them', await kept());
  ok(!await page.evaluate(() => (sessionStorage.getItem('report-filters-activity') ?? '').includes('f-stock-q')), b + ': not for the tab left before');

  // A search or filter without a hit says so, with the way to take it back, in every list that has one
  await page.setViewportSize({ width: 1280, height: 800 });
  const NONE = 'Nichts passt zum Filter.', note = page.locator('.no-match');
  const left = rows => page.locator(rows).evaluateAll(all => all.filter(r => r.style.display !== 'none').length);
  // The Inventory page says it in its own words and with a link, which leaves the page only if the server narrowed the list
  const NO_ITEMS = 'Keine Artikel gefunden.', back = { name: 'Filter zurücksetzen' };
  // Types what no row has, then takes all filters back; more: another filter that is set as well, and how it looks when it is not
  const clears = async (what, path, field, rows, more, [says, role] = [NONE, 'button']) => {
    await page.goto(path); await page.locator(rows).first().waitFor({ state: 'attached' });
    const before = await left(rows);
    if (more) await more.set();
    await page.fill(field, 'zzz-nothing');
    ok(await until(async () => await note.count() === 1 && await left(rows) === 0) && (await note.innerText()).startsWith(says), `${b}: ${what}: a search without a hit says so`, before);
    await note.getByRole(role, back).click();
    ok(await until(async () => await left(rows) === before && await note.count() === 0) && before > 0 && await page.inputValue(field) === '' && (!more || await more.off()),
      `${b}: ${what}: taken back, every row is there again`, await left(rows));
    ok(await page.evaluate(id => '#' + document.activeElement.id === id, field), `${b}: ${what}: the cursor is in the search`);
  };
  await page.goto('/Inventory'); await page.evaluate(() => sessionStorage.clear());    // no filter of the checks before
  await clears('stock levels', '/Reports?tab=stock', '#f-stock-q', '#stock-tbody tr', { set: () => page.check('#f-stock-low'), off: async () => !await page.isChecked('#f-stock-low') });
  ok(!/zzz|true/.test(await kept()), b + ': and not kept for the next visit', await kept());
  await clears('take inventory', '/Reports?tab=inventory', '#f-inv-q', '#rinv-tbody tr');
  // A piece on a shelf of its own (#10): the filter by location finds its item there, and still where the item is
  {
    const store = new DatabaseSync(dbFile(+process.argv[2]), { timeout: 20000 }), item = store.prepare("select Id id, Location at from InventoryItems where SKU='TL-OPM'").get();
    const shelf = Number(store.prepare("insert into Locations (Name) values ('Own Shelf')").run().lastInsertRowid);
    store.prepare("insert into ItemUnits (InventoryItemId, SerialNumber, SerialKey, LocationId, CreatedAt) values (?, 'OWN-1', 'OWN-1', ?, '2026-01-01 00:00:00')").run(item.id, shelf);
    await page.goto('/Reports?tab=inventory');
    const row = page.locator('#rinv-tbody tr', { hasText: 'TL-OPM' }), all = await left('#rinv-tbody tr');
    ok((await row.innerText()).includes('Own Shelf: 1'), b + ': take inventory: the shelf of a single piece is named', await row.innerText());
    await page.selectOption('#f-inv-location', 'Own Shelf');
    ok(await until(async () => await left('#rinv-tbody tr') === 1) && await row.isVisible(), b + ': take inventory: and the filter by location finds the item there', await left('#rinv-tbody tr'));
    await page.selectOption('#f-inv-location', item.at);
    ok(await until(async () => await left('#rinv-tbody tr') > 1) && await row.isVisible() && await left('#rinv-tbody tr') < all, b + ': take inventory: and where the item is', await left('#rinv-tbody tr'));
    await page.selectOption('#f-inv-location', ''); await until(async () => await left('#rinv-tbody tr') === all);
    store.prepare('delete from ItemUnits where LocationId=?').run(shelf); store.prepare('delete from Locations where Id=?').run(shelf); store.close();
  }
  await clears('activity', '/Reports?tab=activity', '#f-act-q', '#ract-tbody tr', { set: () => page.selectOption('#f-act-action', 'Login'), off: async () => await page.inputValue('#f-act-action') === '' });
  await clears('labels', '/Reports?tab=barcodes', '#f-bc-q', '#barcode-grid .barcode-card');
  // A product code finds both of its forms, the 12 digits of a UPC-A and the 13 with a zero in front
  const store = new DatabaseSync(dbFile(+process.argv[2]), { timeout: 20000 }), item = store.prepare("select Id id, SKU sku, Name name from InventoryItems where SKU like 'NB-14%'").get();
  store.prepare('update InventoryItems set SKU=? where Id=?').run('036000291452', item.id);
  for (const [path, field, rows] of [['stock', '#f-stock-q', '#stock-tbody tr'], ['inventory', '#f-inv-q', '#rinv-tbody tr'], ['barcodes', '#f-bc-q', '#barcode-grid .barcode-card']]) {
    await page.goto('/Reports?tab=' + path); await page.fill(field, '0036000291452');
    ok(await until(async () => await left(rows) === 1) && await page.locator(rows, { hasText: item.name }).first().isVisible(), `${b}: ${path}: 13 digits find the code stored with 12`, await left(rows)); await page.fill(field, '');
  }
  store.prepare('update InventoryItems set SKU=? where Id=?').run(item.sku, item.id); store.close();
  await clears('inventory', '/Inventory', '#desk-q', '#inv-tbody tr', undefined, [NO_ITEMS, 'link']);
  // The search of the server, and one typed into a list the server has already narrowed
  for (const path of ['/Inventory', '/Clients']) {
    await page.goto(path + '?q=zzz-nothing');
    const main = await page.innerText('main');
    ok(main.includes(path === '/Inventory' ? NO_ITEMS : NONE) && !/Die Katze wartet|Keine Kunden/.test(main), `${b}: ${path}: the search of the server says it too`);
    await page.getByRole('link', back).click(); await page.waitForURL(u => u.pathname === path && u.search === '');
    ok(await page.locator('main tbody tr').count() > 0, `${b}: ${path}: and its link shows the list`);
  }
  const category = await page.goto('/Inventory').then(() => page.locator('select[name=category] option').nth(1).getAttribute('value'));
  await page.goto('/Inventory?category=' + category); await page.fill('#desk-q', 'zzz-nothing'); await note.getByRole('link', back).click();
  await page.waitForURL(u => u.pathname === '/Inventory' && u.search === ''); ok(await page.inputValue('#desk-q') === '', b + ': the category of the address is taken back too');
  // The vendors: none yet is no search without a hit; the search stays when the list is loaded again
  const vendors = '#vendors-tbody tr';
  await page.route('**/api/vendors', route => route.fulfill({ json: [] }));
  await page.goto('/Settings?tab=vendors'); await page.getByText('Noch keine Dienstleister.').waitFor(); await page.fill('#vendor-search', 'zzz-nothing');
  ok(await page.getByText('Noch keine Dienstleister.').isVisible() && await note.count() === 0, b + ': without a vendor a search changes nothing');
  await page.unroute('**/api/vendors');
  await clears('vendors', '/Settings?tab=vendors', '#vendor-search', vendors + '[data-search]');
  await page.fill('#vendor-search', 'zzz-nothing'); await note.waitFor(); await page.evaluate(() => loadVendors());
  ok(await until(async () => await page.locator(vendors + '[data-search]').count() > 0 && await left(vendors) === 0 && await note.count() === 1), b + ': a list loaded again keeps the search');
  ok(!errs.length, b + ': no script errors', errs.join(' | '));
  await browser.close();
}
summary();
