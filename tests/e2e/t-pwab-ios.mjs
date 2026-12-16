// t-pwab-ios.mjs <port> <shotDir>: "Install as app" on iPhone and iPad, in WebKit with the device profiles.
// WebKit needs the libraries of Ubuntu: run it in the Playwright image, see run-pwab-ios.sh.
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const pw = require('playwright-core');
const [port, shots] = [+process.argv[2], process.argv[3] || new URL('./.data/ios', import.meta.url).pathname];
const base = `http://localhost:${port}`;
let failures = 0;
const check = (ok, what, extra = '') => { console.log(`${ok ? '  ok' : 'FAIL'} ${what}${extra ? ' — ' + extra : ''}`); if (!ok) { failures++; process.exitCode = 1; } };
const errors = [];
async function signIn(context) {
  const page = await context.newPage();
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(base + '/Auth/Login');
  await page.fill('#username', 'testadmin'); await page.fill('#password', 'Local-Test-Only-42!');
  await Promise.all([page.waitForURL(u => !u.pathname.startsWith('/Auth/')), page.click('#login-btn')]);
  return page;
}
const openMenu = page => page.click('button[title="User menu"], button[title="Benutzermenü"]');

// iPadOS Safari asks for desktop pages by default: a Mac user agent, but a touch screen.
const ipadDesktop = { ...pw.devices['iPad Pro 11'], isMobile: false,
  userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15' };
for (const [device, locale] of [['iPhone 13', 'de-DE'], ['iPad (gen 7)', 'de-DE'], ['iPhone SE', 'en-US'], ['iPad desktop mode', 'en-US']]) {
  const browser = await pw.webkit.launch({ headless: true });
  const context = await browser.newContext({ ...(pw.devices[device] || ipadDesktop), locale });
  // Safari on an iPad reports 5 touch points; Playwright's WebKit on Linux reports 0 even with touch.
  if (!pw.devices[device]) await context.addInitScript(() => Object.defineProperty(Navigator.prototype, 'maxTouchPoints', { get: () => 5 }));
  const page = await signIn(context);
  await openMenu(page);
  const entry = page.locator('#install-app-entry');
  check(await entry.isVisible(), `${device}: "Install as app" in the user menu`);
  await entry.click();
  await page.locator('#installAppModal.show').waitFor();
  await page.waitForTimeout(400);
  const part = await page.evaluate(() => [...document.querySelectorAll('#installAppModal [data-install]')].filter(p => !p.hidden).map(p => p.dataset.install).join());
  const steps = (await page.locator('#installAppModal .install-steps li').allTextContents()).map(s => s.trim().replace(/\s+/g, ' '));
  const icons = await page.locator('#installAppModal .install-steps i').evaluateAll(l => l.map(i => i.className));
  const [share, add] = locale === 'de-DE' ? [/Teilen/, /Zum Home-Bildschirm/] : [/Share/, /Add to Home Screen/];
  check(part === 'ios' && steps.length === 2 && share.test(steps[0]) && add.test(steps[1]) && icons.join() === 'bi bi-box-arrow-up,bi bi-plus-square',
    `${device} (WebKit, ${locale}): the two steps Share and Add to Home Screen, with pictures`, JSON.stringify({ part, steps }));
  const iconBox = await page.locator('.install-step-icon').first().boundingBox();
  check(iconBox && iconBox.width >= 40, `${device}: the pictures are drawn`, JSON.stringify(iconBox));
  check(await page.locator('#install-app-code').isHidden(), `${device}: no QR code on the device itself`);
  await page.screenshot({ path: `${shots}/ios-dialog-${device.replace(/\W+/g, '')}-${locale}.png` });
  await browser.close();
}

{
  // Started from the home screen, Safari sets navigator.standalone.
  const browser = await pw.webkit.launch({ headless: true });
  const context = await browser.newContext({ ...pw.devices['iPhone 13'] });
  await context.addInitScript(() => Object.defineProperty(Navigator.prototype, 'standalone', { get: () => true }));
  const page = await signIn(context);
  await openMenu(page);
  check(await page.evaluate(() => navigator.standalone) === true && await page.locator('#install-app-entry').isHidden(), 'iPhone started from the home screen (navigator.standalone): no "Install as app"');
  await browser.close();
}

check(errors.length === 0, 'no script errors in WebKit', errors.slice(0, 5).join(' | '));
process.exit(failures ? 1 : 0);
