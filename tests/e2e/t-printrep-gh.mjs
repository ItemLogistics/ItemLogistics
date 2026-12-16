// t-printrep-gh.mjs <port>: reports print without the surrounding page (#3): a print title, no navigation, only the rows
// the filter shows (stock filtered to consumables, with the filter named), every row in the other reports. PDFs in
// .data/out-<port>/print-reports/.
import { open, ok, summary, out as outDir } from './lib.mjs'; import { mkdirSync } from 'node:fs';
const { browser, page } = await open(+process.argv[2]);
const out = outDir(process.argv[2]) + 'print-reports/'; mkdirSync(out, { recursive: true });
const errs = []; page.on('pageerror', e => errs.push(e.message));
for (const tab of ['stock', 'inventory', 'activity', 'barcodes', 'checkout']) {
  await page.goto('/Reports?tab=' + tab);
  if (tab === 'stock') { await page.selectOption('#f-stock-type', 'Consumable'); }
  await page.evaluate(() => window.dispatchEvent(new Event('beforeprint')));
  await page.emulateMedia({ media: 'print' });
  const info = await page.evaluate(() => ({
    title: document.querySelector('.print-title')?.innerText,
    filter: document.getElementById('print-filter')?.textContent,
    nav: getComputedStyle(document.getElementById('topnav') || document.body).display,
    rows: document.querySelectorAll('.page-content tbody[id] tr').length,
    visible: Array.from(document.querySelectorAll('.page-content tbody[id] tr, .barcode-card')).filter(r => getComputedStyle(r).display !== 'none').length,
  }));
  await page.pdf({ path: out + tab + '.pdf', format: 'A4' });
  const rows = tab === 'stock' ? info.visible > 0 && info.visible < info.rows && !!info.filter : tab === 'barcodes' ? info.visible > 0 : info.visible === info.rows && info.rows > 0;
  ok(!!info.title && info.nav === 'none' && rows, tab + ': print title, no navigation, ' + (tab === 'stock' ? 'only the filtered rows, filter named' : 'all rows'), JSON.stringify(info));
  await page.emulateMedia({ media: 'screen' });
  await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
}
ok(!errs.length, 'no script errors', errs.join(' | '));
await browser.close(); summary();
