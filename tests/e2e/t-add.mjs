// t-add.mjs <port>: the "Add item" window can make a new category and has the scan button for the SKU; the new item is
// saved; the window can be opened with a name and a number; "More details" (#199) is closed at first, names what is in it, and
// opens by itself with the cursor in a field that is refused there; the valuation and forecast reports load.
import { open, ok, settled, summary, watchCalls, dbFile, until } from './lib.mjs'; import { DatabaseSync } from 'node:sqlite';
const port = +process.argv[2], { browser, page } = await open(port, { locale: 'de-DE', onContext: watchCalls });
const errs = []; page.on('pageerror', e => errs.push(e.message));
const row = name => { const db = new DatabaseSync(dbFile(port), { readOnly: true, timeout: 20000 });
  try { return db.prepare('select i.SKU sku, i.ExpiryDate expiry, c.Name category from InventoryItems i left join Categories c on c.Id=i.CategoryId where i.Name=?').get(name); } finally { db.close(); } };
const openAdd = async known => { await page.goto('/Inventory'); await page.evaluate(known => openAddItemModal(known), known); await page.locator('#addItemModal.show').waitFor();
  await page.waitForFunction(() => document.activeElement.id === 'add-name'); };
const focused = () => page.evaluate(() => document.activeElement.id), isOpen = () => page.evaluate(() => document.getElementById('add-more').open);
const save = () => Promise.all([page.waitForEvent('load'), page.click('#add-save-btn')]);

await openAdd();
await page.click('#add-new-cat-btn');
ok(await page.locator('#add-new-cat-form').isVisible(), 'new category form opens');
ok(await page.locator('#add-sku-scan-btn').isVisible(), 'scan button next to the SKU');
await page.fill('#add-new-cat-name', 'Testkategorie'); await page.click('#add-new-cat-save');
await page.locator('#add-new-cat-form').waitFor({ state: 'hidden' });
await page.fill('#add-name', 'Prüfartikel'); await save();
ok(row('Prüfartikel')?.category === 'Testkategorie', 'item saved with the new category', row('Prüfartikel'));

// Opened with what is known already, and without it empty again
await openAdd({ name: 'Bohrer <6 mm>', sku: 'BO-6' });
ok(await page.inputValue('#add-name') === 'Bohrer <6 mm>' && await page.inputValue('#add-sku') === 'BO-6', 'the window opens with a name and a number');
await save();
ok(row('Bohrer <6 mm>')?.sku === 'BO-6', 'and saves them', row('Bohrer <6 mm>'));
await openAdd();
ok(await page.inputValue('#add-name') === '' && await page.inputValue('#add-sku') === '', 'without them its fields are empty');

// "More details": closed, its fields named; those of another kind are not named
const names = () => page.locator('#add-more-names').innerText();
ok(!await isOpen() && !await page.locator('#add-expiry').isVisible() && (await names()).startsWith('Ablaufdatum, Schlagwörter'), '"More details" is closed and names its fields', await names());
await page.click('label[for=add-type-reusable]');
ok(!/Ablaufdatum/.test(await names()), 'a reusable item has no expiry date, so it is not named', await names());
await page.click('label[for=add-type-consumable]');

// A product from the lookup gives the item its name and is linked, which the window says (saved: t-lookup). One that was deleted
// since is refused, and the window opened again has none
await page.route('**/api/barcode-lookup*', r => r.fulfill({ json: r.request().url().includes('4006381333931') ? [{ id: 99999, source: 'openfoodfacts', name: 'Textmarker' }] : [] }));
const lookUp = async sku => { await page.fill('#add-sku', sku); await page.click('#addItemModal button[onclick^="openUpcLookup("]'); await page.locator('#upcLookupModal.show').waitFor(); await settled(page); };
const useFound = async () => { await page.locator('#upc-lookup-results button').click(); await page.locator('#upcLookupModal').waitFor({ state: 'hidden' }); };
const closeLookup = async () => { await page.click('#upcLookupModal .modal-header .btn-close'); await page.locator('#upcLookupModal').waitFor({ state: 'hidden' }); };
await lookUp('4006381333931'); await useFound();
ok(await page.inputValue('#add-name') === 'Textmarker' && /Produkt zugeordnet/.test(await page.innerText('#addItemModal')), 'a product looked up fills in the name, and the window says that it is linked');
await page.click('#add-save-btn'); await page.locator('#add-alert:not(.d-none)').waitFor();
ok((await page.innerText('#add-alert')).includes('Diese Produktdaten gibt es nicht mehr.') && !row('Textmarker'), 'a product that is gone is refused, nothing is saved', await page.innerText('#add-alert'));
await openAdd(); ok(!/Produkt zugeordnet/.test(await page.innerText('#addItemModal')) && await page.inputValue('#add-metadata-id') === '', 'the window opened again has no product');
// The same barcode looked up once more keeps the product; another barcode does not, also when nothing is found for it. It would
// be refused as above if it were still sent
await lookUp('4006381333931'); await useFound(); await lookUp('4006381333931'); await closeLookup();
ok(await page.locator('#add-match-badge').isVisible() && await page.inputValue('#add-metadata-id') === '99999', 'the same barcode looked up again keeps the product');
await lookUp('4006381333948'); ok(await page.locator('#upc-lookup-empty').isVisible(), 'nothing is found for another barcode'); await closeLookup();
ok(!await page.locator('#add-match-badge').isVisible() && await page.inputValue('#add-metadata-id') === '', 'the product of the first barcode is not kept for it');
await page.fill('#add-name', 'Radierer'); await save(); ok(row('Radierer')?.sku === '4006381333948', 'and the item is saved without that product', row('Radierer')); await openAdd();

// A date that is not complete, on a phone, with the place missing above it and "More details" closed again: opened, the cursor
// in the date and not in the place, the message beside it, nothing sent and nothing saved
await page.setViewportSize({ width: 390, height: 844 });
const seen = id => page.locator(id).evaluate(e => { const r = e.getBoundingClientRect(), b = e.closest('.modal-body').getBoundingClientRect(); return r.height > 0 && r.top >= b.top && r.bottom <= b.bottom; });
let sent = 0; page.on('request', r => { if (r.url().endsWith('/api/inventory/create')) sent++; });
await page.fill('#add-name', 'Kleber'); await page.click('#add-more > summary'); await page.focus('#add-expiry'); await page.keyboard.type('24');
await page.evaluate(() => { document.getElementById('add-location-required').click(); });
ok(await page.locator('#add-location').evaluate(e => !e.validity.valid), 'the place is missing too');
await page.click('#add-more > summary'); await page.click('#add-save-btn');
await page.locator('#add-expiry-error').waitFor();
ok(await page.innerText('#add-expiry-error') === 'Das Ablaufdatum ist kein gültiges Datum.', 'the window says what is wrong', await page.innerText('#add-expiry-error'));
ok(await isOpen() && await page.locator('#add-expiry').isVisible() && await focused() === 'add-expiry', 'the refused field under "More details" is seen and has the cursor', await focused());
ok(await until(async () => await seen('#add-expiry') && await seen('#add-expiry-error')), 'it and its message are in the part of the window that shows');
// A whole date that does not exist is refused in the same way. The browser's own language says whether the day or the month comes
// first in the field, not that of the page: a 2 typed first is the month in one and the day in the other.
await page.fill('#add-expiry', '2027-01-01'); await page.locator('#add-expiry').blur(); await page.focus('#add-expiry'); await page.keyboard.type('02');
const monthFirst = await page.inputValue('#add-expiry') === '2027-02-01';
await page.fill('#add-expiry', ''); await page.locator('#add-expiry').blur(); await page.focus('#add-expiry');
await page.keyboard.type(monthFirst ? '02312027' : '31022027'); await page.click('#add-save-btn');
ok(await page.locator('#add-expiry-error').isVisible() && await focused() === 'add-expiry', 'February 31 is refused');
ok(sent === 0 && !row('Kleber'), 'nothing was sent', sent);
await page.fill('#add-expiry', '2031-03-24');
ok(!await page.locator('#add-expiry-error').isVisible(), 'the message goes with a date that is right');
await page.evaluate(() => { document.getElementById('add-location-required').click(); }); await save();
ok(row('Kleber')?.expiry?.startsWith('2031-03-24'), 'with a whole date it is saved', row('Kleber'));

// The answer of the server refuses the place, which is not under "More details": it stays closed
await openAdd(); await page.fill('#add-name', 'Ohne Ort'); await page.evaluate(() => { document.getElementById('add-location-required').click(); });
await page.click('#add-save-btn'); await page.locator('#add-alert').waitFor(); await settled(page);
ok(await until(async () => await focused() === 'add-location') && !await isOpen() && !row('Ohne Ort'), 'a missing place has the cursor, and nothing opens for it', await focused());

for (const t of ['valuation', 'forecast']) {
  await page.goto('/Reports?tab=' + t); await settled(page);
  const failed = await page.getByText('konnte nicht geladen').count();
  ok(failed === 0, t + ' report loads', failed ? 'says it could not be loaded' : '');
}
ok(!errs.length, 'no script errors', errs.join(' | '));
await browser.close(); summary();
