// t-filter.mjs <port>: the action filter of the activity report is remembered for the tab (sessionStorage): after a link,
// the back button and a reload it is the same. A date range that does not offer the remembered action shows all actions.
import { open, ok, summary } from './lib.mjs';
const day = n => new Date(Date.now() - n * 864e5).toISOString().slice(0, 10);
for (const b of ['chromium', 'firefox']) {
  const { browser, page } = await open(+process.argv[2], { browser: b, locale: 'de-DE' });
  const errs = []; page.on('pageerror', e => errs.push(e.message));
  // value of the action filter, the count line, the rows shown
  const st = () => page.evaluate(() => [document.getElementById('f-act-action').value, document.getElementById('f-act-count').textContent,
    [...document.querySelectorAll('#ract-tbody tr')].filter(r => r.style.display !== 'none').length]);
  await page.goto('/Reports?tab=activity');
  const opts = await page.$$eval('#f-act-action option', o => o.map(x => x.value));
  const start = await st(); ok(start[0] === '' && opts.includes('Login'), b + ': no filter at first, "Login" offered', start);
  await page.selectOption('#f-act-action', 'Login'); const set = await st();
  ok(set[0] === 'Login' && set[2] > 0 && set[2] < start[2] + 1 && set[1] !== start[1], b + ': filtered to Login', set);
  await page.goto('/Reports?tab=stock'); await page.goto('/Reports?tab=activity'); await page.waitForTimeout(300);
  ok(JSON.stringify(await st()) === JSON.stringify(set), b + ': the same after a link', await st());
  await page.goto('/Reports?tab=stock'); await page.goBack(); await page.waitForTimeout(300);
  ok(JSON.stringify(await st()) === JSON.stringify(set), b + ': the same after the back button', await st());
  await page.reload(); await page.waitForTimeout(300);
  ok(JSON.stringify(await st()) === JSON.stringify(set), b + ': the same after a reload', await st());
  await page.goto(`/Reports?tab=activity&from=${day(6)}&to=${day(2)}`); await page.waitForTimeout(300);
  const inRange = await page.$$eval('#f-act-action option', o => o.map(x => x.value)), range = await st();
  ok(range[0] === (inRange.includes('Login') ? 'Login' : ''), b + ': a range without the remembered action shows all', range);
  ok(!errs.length, b + ': no script errors', errs.join(' | '));
  await browser.close();
}
summary();
