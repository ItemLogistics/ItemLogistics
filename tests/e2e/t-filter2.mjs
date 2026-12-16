// t-filter2.mjs <port>: the activity report's action filter with dates in the address: the back button shows the last
// choice (not an older one the browser kept); a range without entries and one without the remembered action still work.
import { open, ok, summary } from './lib.mjs';
const day = n => new Date(Date.now() - n * 864e5).toISOString().slice(0, 10);
for (const b of ['chromium', 'firefox']) {
  const { browser, page } = await open(+process.argv[2], { browser: b, locale: 'de-DE' });
  const errs = []; page.on('pageerror', e => errs.push(e.message));
  const st = () => page.evaluate(() => { const s = document.getElementById('f-act-action'); return [s.value, s.selectedIndex, document.getElementById('f-act-count').textContent]; });
  await page.goto('/Reports?tab=activity');
  const opts = await page.$$eval('#f-act-action option', o => o.map(x => x.value)); console.log('     ', b, opts.join());
  await page.selectOption('#f-act-action', 'Login');
  await page.goto('/Reports?tab=stock'); await page.goto(`/Reports?tab=activity&from=${day(400)}`);
  await page.selectOption('#f-act-action', opts[1]); const second = await st();
  ok(second[0] === opts[1] && second[1] === 1, b + ': second choice made', second);
  await page.goto('/Reports?tab=stock'); await page.goBack(); await page.goBack(); await page.goBack(); await page.waitForTimeout(500);
  const back = await st();
  ok(new URL(page.url()).search === '?tab=activity' && back[0] === opts[1] && back[1] === 1, b + ': back three times: the last choice, not an older one', page.url() + ' ' + back);
  await page.selectOption('#f-act-action', 'Login');
  const r = await page.goto('/Reports?tab=activity&from=2000-01-01&to=2000-01-02');
  ok(r.status() === 200, b + ': a range without entries opens', r.status() + ', action list shown: ' + await page.locator('#f-act-action').count());
  await page.goto(`/Reports?tab=activity&from=${day(15)}&to=${day(4)}`);
  const inRange = await page.$$eval('#f-act-action option', o => o.map(x => x.value)), range = await st();
  ok(range[0] === (inRange.includes('Login') ? 'Login' : ''), b + ': a range that does not offer the remembered action shows all', range);
  ok(!errs.length, b + ': no script errors', errs.join(' | '));
  await browser.close();
}
summary();
