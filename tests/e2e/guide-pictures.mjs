// guide-pictures.mjs <port>: takes the pictures of the user guide and the README (#200) from the app guide-pictures.sh has started: each in
// English and German, light and dark. A picture is made as a person would make it: a page, a scan, a click. No booking is made, so
// every picture sees the same data. Fails with the name of the picture when one of its steps finds nothing.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, statSync } from 'node:fs';
import { readExpected, writeExpected } from '../contract/lib/cases.mjs';
import { open, out, settled, watchCalls } from './lib.mjs';
import { startClockAt } from './guide-clock.mjs';
import { german, tidy } from './guide-names.mjs';
import { scanKeys } from './keys.mjs';

const port = +process.argv[2], ROOT = new URL('../../', import.meta.url).pathname;
const GUIDE = ROOT + 'server/wwwroot/img/guide/', README = ROOT + 'docs/images/';
const DESK = { viewport: { width: 1024, height: 640 }, deviceScaleFactor: 1.5 };
// 1280 px: from 900 to 1199 the rows beside an open item show a state without its word. So high that the form for a
// checkout is seen down to its button, in German too, where the numbers and the loan above it need a row more
const WIDE = { viewport: { width: 1280, height: 1140 }, deviceScaleFactor: 1.15 };
// A tablet at the counter: the whole list of "Scan several" and the whole card of the Terminal fit on it
const TABLET = { viewport: { width: 768, height: 1024 }, deviceScaleFactor: 1.5 };
const PHONE = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true };
const visible = (page, selector) => page.locator(selector).filter({ visible: true }).first().waitFor();

/** The pictures: the size of the window, the steps, and the file of the README that shows the light English one. */
const PICTURES = {
  overview: { size: DESK, readme: 'dashboard', async steps(page) { await page.goto('/'); await visible(page, '#todo-list .il-job'); } },
  phone: { size: PHONE, readme: 'phone', async steps(page) { await page.goto('/'); await visible(page, '#todo-list .il-job'); } },
  inventory: { size: WIDE, readme: 'item-window', async steps(page) {
    await page.goto('/Inventory');
    const row = page.locator('.inventory-row', { hasText: 'AP-WIFI6' });
    await row.evaluate(e => e.scrollIntoView({ block: 'center' })); await row.click();
    await visible(page, '#modal-item-name'); await settled(page);
    const send = page.locator('#item-panel button', { hasText: /^\s*(Check Out|Ausleihen)\s*$/ }).filter({ visible: true }).last();
    if (!await send.evaluate(e => e.getBoundingClientRect().bottom <= e.closest('#item-panel').getBoundingClientRect().bottom)) throw new Error('the button of the form is cut off');
  } },
  desk: { size: DESK, async steps(page, lang) {
    await page.goto('/Clients');
    await page.click('#desk-q'); await page.keyboard.type(lang === 'de' ? 'kabel' : 'cable', { delay: 60 });
    await visible(page, '#desk-list [role=option]');
  } },
  several: { size: TABLET, async steps(page) {
    await page.goto('/'); await page.evaluate(() => scanSeveralNow()); await visible(page, '#scan-list-box');
    for (const code of ['DOCK-USBC', 'MON-27', 'CAM-CONF', 'PC-6A-1', 'PC-6A-1']) { await scanKeys(page, code); await settled(page); }
    await page.locator('#scan-list-box .position-relative > input[type=text]').fill('Muster');
    await page.locator('#scan-list-box').getByText('Muster GmbH').first().click();
    const send = page.locator('#scan-list-box [data-act=send]', { hasText: /5.*Muster GmbH/ });
    await send.waitFor(); await settled(page); await send.evaluate(e => { e.closest('.modal-body').scrollTop = 1e6; });
  } },
  client: { size: DESK, async steps(page) {
    await page.goto('/Clients'); await page.locator('[data-client-id]', { hasText: 'Muster GmbH' }).click();
    await visible(page, '.modal.show table tbody tr');
  } },
  labels: { size: DESK, async steps(page) {
    await page.goto('/Reports?tab=barcodes');
    await page.selectOption('#label-paper', 'a4'); await page.fill('#label-width', '60'); await page.fill('#label-height', '30'); await page.press('#label-height', 'Tab');
    await page.locator('.barcode-tick').nth(0).check(); await page.locator('.barcode-tick').nth(2).check();
    await visible(page, '.barcode-picture > *');
    // The labels follow a size a moment after it was typed
    await page.waitForFunction(() => [...document.querySelectorAll('.barcode-picture .print-label')].slice(0, 4).every(e => e.style.width === '60mm' && e.style.height === '30mm'));
  } },
  terminal: { size: TABLET, readme: 'terminal', async steps(page) {
    await page.goto('/terminal'); await scanKeys(page, 'AP-WIFI6');
    await visible(page, '#term-checkout-btn');
  } },
  reports: { size: WIDE, readme: 'reports', only: true, async steps(page) { await page.goto('/Reports'); await visible(page, 'table tbody tr'); } },
};

const LIMIT = 100 * 1024, all = [], raw = out(port);
/** The picture with at most 256 colours. From a lower quality on the green and the red of the states are no longer theirs. */
function write(png, to) {
  execFileSync('pngquant', ['--quality', '90-99', '--speed', '1', '--strip', '--force', '--output', to, png]);
  execFileSync('oxipng', ['-o4', '--quiet', to]);
  const bytes = statSync(to).size; all.push({ to, bytes });
  console.log(`${to.slice(ROOT.length).padEnd(60)} ${(bytes / 1024).toFixed(0).padStart(4)} KB${bytes > LIMIT ? '  MORE THAN 100 KB' : ''}`);
}

async function take(lang, theme, size) {
  const names = Object.keys(PICTURES).filter(name => PICTURES[name].size === size && (!PICTURES[name].only || (lang === 'en' && theme === 'light')));
  const { browser, context, page } = await open(port, { ...size, locale: lang === 'de' ? 'de-DE' : 'en-US', timezoneId: process.env.TZ, colorScheme: theme, reducedMotion: 'reduce',
    onContext: async context => { await context.addInitScript(startClockAt, process.env.GUIDE_NOW); await context.addInitScript(theme => localStorage.setItem('it-theme', theme), theme); await watchCalls(context); } });
  await page.goto(`/language/${lang}?returnUrl=%2F`);
  for (const name of names) {
    // A page of its own for each: nothing is left of the picture before
    const shot = await context.newPage(), errors = [];
    shot.on('pageerror', e => errors.push(e.message));
    try { await PICTURES[name].steps(shot, lang); } catch (e) { throw new Error(`${name}, ${lang}, ${theme}: ${e.message}`); }
    await settled(shot); await shot.mouse.move(0, 0); await shot.evaluate(() => document.fonts.ready);
    const is = await shot.evaluate(() => ({ lang: document.documentElement.lang, theme: document.documentElement.dataset.bsTheme }));
    if (is.lang !== lang || is.theme !== theme || errors.length) throw new Error(`${name}: ${lang}, ${theme} is ${is.lang}, ${is.theme} ${errors.join()}`);
    const png = `${raw}${name}-${lang}-${theme}.png`;
    await shot.screenshot({ path: png, animations: 'disabled', caret: 'hide' });
    if (!PICTURES[name].only) write(png, `${GUIDE}${name}-${lang}-${theme}.png`);
    if (PICTURES[name].readme && lang === 'en' && theme === 'light') write(png, `${README}${PICTURES[name].readme}.png`);
    await shot.close();
  }
  await browser.close();
}

mkdirSync(GUIDE, { recursive: true });
tidy(port);
for (const lang of ['en', 'de']) {
  if (lang === 'de') german(port);
  for (const theme of ['light', 'dark']) for (const size of [DESK, WIDE, TABLET, PHONE]) await take(lang, theme, size);
}
const guide = all.filter(({ to }) => to.startsWith(GUIDE)), sum = guide.reduce((n, { bytes }) => n + bytes, 0);
// The contract test compares the version of each file a page links
const versions = guide.map(({ to }) => [to.slice(to.indexOf('/img/')), createHash('sha256').update(readFileSync(to)).digest('base64url')]);
writeExpected('assets', Object.fromEntries(Object.entries({ ...readExpected('assets'), ...Object.fromEntries(versions) }).sort(([a], [b]) => (a < b ? -1 : 1))));
console.log(`${guide.length} pictures of the guide, ${(sum / 1024 / 1024).toFixed(2)} MB (at most 2.6)`);
if (sum > 2.6 * 1024 * 1024 || all.some(({ bytes }) => bytes > LIMIT)) process.exitCode = 1;
