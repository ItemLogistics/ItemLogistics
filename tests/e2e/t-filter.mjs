// t-filter.mjs <port> [browser]: the action filter of the activity report is remembered for the tab (sessionStorage): after
// a link, the back button and a reload it is the same. A date range that does not offer the remembered action shows all
// actions. The filters belong to the tab that is shown: an address that names no tab shows the stock levels with their
// search, also after the back button, when the choice of the tab still says where the page went. In Chromium and Firefox,
// or only in the browser given.
import { open, ok, summary, until } from './lib.mjs';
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
  ok(!errs.length, b + ': no script errors', errs.join(' | '));
  await browser.close();
}
summary();
