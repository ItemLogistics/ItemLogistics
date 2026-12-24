// t-printrep-gh.mjs <port>: reports print without the surrounding page (#3): a print title, no navigation, only the rows
// the filter shows (stock filtered to consumables, with the filter named), every row in the other reports. On A4
// upright, in English and in German, no table is wider than the sheet and its letters have the size for paper, not that of a
// phone, which is as narrow. PDFs in .data/out-<port>/print-reports/.
import { open, ok, settled, summary, watchCalls, out as outDir } from './lib.mjs'; import { mkdirSync } from 'node:fs';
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
for (const locale of ['en-US', 'de-DE']) {
  // 210 mm less two margins of 10 mm
  const a4 = await open(+process.argv[2], { locale, onContext: watchCalls, viewport: { width: 718, height: 1000 } });
  for (const tab of ['stock', 'inventory', 'activity', 'checkout', 'expiry', 'lost', 'barcodes']) {
    await a4.page.goto('/Reports?tab=' + tab); await settled(a4.page);
    await a4.page.emulateMedia({ media: 'print' });
    const r = await a4.page.evaluate(async () => {
      await document.fonts.ready;
      const seen = [...document.querySelectorAll('.page-content :is(td, th, .small, small, .il-st, .il-boxed, .barcode-card *)')].filter(e => e.innerText?.trim() && e.checkVisibility() && e.closest('table, .barcode-card'));
      const sheet = document.querySelector('.page-content').getBoundingClientRect().right;
      const marks = [...document.querySelectorAll('.page-content table .bi')].filter(e => e.checkVisibility()).length;
      return { marks, largest: Math.max(...seen.map(e => parseFloat(getComputedStyle(e).fontSize))), over: Math.max(...seen.map(e => e.getBoundingClientRect().right)) - sheet };
    });
    ok(r.largest <= 12 && r.over <= 1 && r.marks === 0, `${tab} on A4 upright, ${locale}: small letters, nothing over the edge, no icon of the screen`, r);
    await a4.page.emulateMedia({ media: 'screen' });
  }
  await a4.browser.close();
}
// The list of the reports beside the page, up to 899 px a select in its place; on a phone nothing is wider than the screen and
// what is used with a finger is large enough
{
  const { browser: b, page: p } = await open(+process.argv[2], { locale: 'de-DE', viewport: { width: 900, height: 800 } }); p.on('pageerror', e => errs.push(e.message));
  const place = async () => p.evaluate(() => ['.page-sidenav', '.page-sidenav-select'].map(s => document.querySelector(s).checkVisibility()).join());
  await p.goto('/Reports?tab=stock'); const wide = await place(); await p.setViewportSize({ width: 899, height: 800 });
  ok(wide === 'true,false' && await place() === 'false,true', 'the list of the reports at 900 px, the select at 899 px', [wide, await place()]);
  await p.setViewportSize({ width: 360, height: 740 });
  for (const tab of await p.locator('.page-sidenav-select option').evaluateAll(all => all.map(o => o.value))) {
    await p.goto(tab); await settled(p);
    const r = await p.evaluate(() => ({
      // The page scrolls in #content-wrapper, so a report that is too wide never widens the document
      wide: Math.max(...[document.documentElement, document.getElementById('content-wrapper')].map(e => e.scrollWidth - e.clientWidth)),
      small: [...document.querySelectorAll('main :is(.btn:not(.btn-link), .form-control, .form-select, .il-chip)')].filter(e => e.checkVisibility() && e.getBoundingClientRect().height < 43.5).map(e => e.id || e.className),
    }));
    ok(r.wide <= 0 && !r.small.length, `${tab} at 360 px: as wide as the screen, 44 px for a finger`, r);
  }
  await b.close();
}
ok(!errs.length, 'no script errors', errs.join(' | '));
await browser.close(); summary();
