// t-add.mjs <port>: the "Add item" window can make a new category and has the scan button for the SKU; the new item is
// saved; the valuation and forecast reports load.
import { open, ok, summary } from './lib.mjs'; import { DatabaseSync } from 'node:sqlite';
const { browser, page } = await open(+process.argv[2], { locale: 'de-DE' });
const errs = []; page.on('pageerror', e => errs.push(e.message));
await page.goto('/Inventory'); await page.evaluate(() => openAddItemModal()); await page.waitForTimeout(700);
await page.click('#add-new-cat-btn');
ok(await page.locator('#add-new-cat-form').isVisible(), 'new category form opens');
ok(await page.locator('#add-sku-scan-btn').isVisible(), 'scan button next to the SKU');
await page.fill('#add-new-cat-name', 'Testkategorie'); await page.click('#add-new-cat-save'); await page.waitForTimeout(700);
await page.fill('#add-name', 'Prüfartikel'); await Promise.all([page.waitForNavigation(), page.click('#add-save-btn')]);
const db = new DatabaseSync(new URL(`./.data/${+process.argv[2]}/inventory-dev.db`, import.meta.url).pathname, { readOnly: true, timeout: 20000 });
const row = db.prepare("select c.Name c from InventoryItems i left join Categories c on c.Id=i.CategoryId where i.Name='Prüfartikel'").get(); db.close();
ok(row?.c === 'Testkategorie', 'item saved with the new category', row);
for (const t of ['valuation', 'forecast']) {
  await page.goto('/Reports?tab=' + t); await page.waitForTimeout(600);
  const failed = await page.getByText('konnte nicht geladen').count();
  ok(failed === 0, t + ' report loads', failed ? 'says it could not be loaded' : '');
}
ok(!errs.length, 'no script errors', errs.join(' | '));
await browser.close(); summary();
