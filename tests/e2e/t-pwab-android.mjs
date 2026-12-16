// t-pwab-android.mjs <port> <step> [worktree]: #52 in Chrome of the Android emulator (inv-test-34), driven over the DevTools
// socket (adb forward tcp:6740 localabstract:chrome_devtools_remote) and uiautomator (pwab/ui.py).
//   browser    sign in, service worker, "Install as app" opens Chrome's install dialog
//   app        the installed app: standalone, no entry, manifest shortcuts, offline page, back online
import { createRequire } from 'module'; import { execFileSync } from 'child_process';
const require = createRequire(import.meta.url);
const pw = require('playwright-core');
const [port, step] = [+process.argv[2], process.argv[3]];
const P = new URL('./android', import.meta.url).pathname;
const adb = (...a) => execFileSync(P + '/adb', a).toString();
const ui = (...a) => { try { return execFileSync('python3', ['-I', P + '/ui.py', ...a]).toString().trim(); } catch (e) { return e.stdout.toString().trim(); } };
const sleep = ms => new Promise(r => setTimeout(r, ms));
let failures = 0;
const check = (ok, what, extra = '') => { console.log(`${ok ? '  ok' : 'FAIL'} android ${step}: ${what}${extra ? ' — ' + extra : ''}`); if (!ok) { failures++; process.exitCode = 1; } };
const connect = async () => {
  const browser = await pw.chromium.connectOverCDP('http://localhost:6740');
  return { browser, ctx: browser.contexts()[0] };
};
// The tab on the screen: the newest one with the app.
const pageAt = async (ctx, test, ms = 20000) => {
  for (let t = 0; t < ms; t += 500) {
    const p = ctx.pages().filter(p => test(p.url())).pop();
    if (p) { await p.bringToFront().catch(() => {}); return p; }
    await sleep(500);
  }
  return null;
};

if (step === 'browser') {
  adb('shell', 'am', 'start', '-a', 'android.intent.action.VIEW', '-d', `http://localhost:${port}/Auth/Login`, 'com.android.chrome');
  await sleep(4000); ui('tap', '^No thanks$');
  const { browser, ctx } = await connect();
  // One tab only, the one just opened.
  const page = await pageAt(ctx, u => u.includes(`:${port}/`));
  for (const other of ctx.pages()) if (other !== page) await other.close().catch(() => {});
  await page.goto(`http://localhost:${port}/`);
  if (page.url().includes('/Auth/Login')) {
    await page.fill('#username', 'testadmin'); await page.fill('#password', 'Local-Test-Only-42!');
    await Promise.all([page.waitForURL(u => !u.pathname.startsWith('/Auth/')), page.click('#login-btn')]);
  }
  await page.evaluate(() => navigator.serviceWorker.ready);
  const sw = await page.evaluate(async () => ({ secure: isSecureContext, ctrl: navigator.serviceWorker.controller?.scriptURL, keys: await caches.keys(), ua: navigator.userAgent.match(/Android [\d.]+|Chrome\/[\d.]+/g).join(' ') }));
  check(sw.secure && /sw\.js\?v=/.test(sw.ctrl || '') && sw.keys.length === 1, 'localhost through adb reverse is secure, the service worker runs', JSON.stringify(sw));
  // Chrome decides by itself whether the page can be installed, and then sends beforeinstallprompt.
  await page.reload(); await page.waitForTimeout(3000);
  await page.click('button[title="User menu"], button[title="Benutzermenü"]');
  check(await page.locator('#install-app-entry').isVisible(), 'in the browser: "Install as app" in the user menu');
  await page.click('#install-app-entry button');
  await sleep(2500);
  const dialog = ui('list');
  ui('shot', P + '/android-install-dialog.png');
  const modal = await page.locator('#installAppModal.show').count();
  check(/Install/.test(dialog) && !modal, 'the entry opens Chrome\'s own install dialog, no dialog of the page', dialog.split('\n').filter(l => /Install|Add|Cancel/i.test(l)).join(' | '));
  const tapped = ui('tap', '^Install$');
  check(/tapped/.test(tapped), 'Install tapped in Chrome\'s dialog', tapped);
  await browser.close().catch(() => {});
}

if (step === 'app') {
  // Installed: a WebAPK when Google's server makes one, else Chrome pins a home-screen icon that opens the same
  // standalone window (WebappActivity). Manifest shortcuts exist only for a WebAPK.
  const pkgs = adb('shell', 'pm', 'list', 'packages').split('\n').filter(l => /webapk/.test(l)).map(l => l.replace('package:', '').trim());
  console.log(`  info android app: WebAPK: ${pkgs.join() || 'none (Chrome pinned a home-screen icon instead)'}`);
  adb('shell', 'input', 'keyevent', 'KEYCODE_HOME'); await sleep(1500);
  const home = ui('list');
  check(/'Inventory'/.test(home), 'the app has its icon on the home screen, named after the manifest', home.split('\n').filter(l => /Inventory|Inventar/.test(l)).join());
  // Long press on the icon: the shortcuts, if Android offers them for this kind of install.
  const icon = home.split('\n').find(l => /'Inventory'/.test(l)).match(/(\d+), (\d+)\)$/);
  adb('shell', 'input', 'swipe', icon[1], icon[2], icon[1], icon[2], '1500'); await sleep(1500);
  const menu = ui('list');
  ui('shot', P + '/android-longpress.png');
  console.log(`  info android app: long press offers: ${menu.split('\n').map(l => l.match(/^\('([^']*)'/)?.[1]).filter(Boolean).join(', ')}`);
  adb('shell', 'input', 'keyevent', 'KEYCODE_BACK'); await sleep(800);
  ui('tap', '^Inventory$'); await sleep(5000);
  ui('shot', P + '/android-app.png');
  const activity = adb('shell', 'dumpsys', 'activity', 'activities').split('\n').find(l => /topResumedActivity/.test(l)) || '';
  const { browser, ctx } = await connect();
  let page = null;
  for (const p of ctx.pages()) if (await p.evaluate(() => matchMedia('(display-mode: standalone)').matches).catch(() => false)) page = p;
  const app = page && await page.evaluate(() => ({ url: location.pathname, entryHidden: document.getElementById('install-app-entry')?.hidden }));
  check(page && app.entryHidden === true && /WebappActivity|WebApkActivity|webapk/.test(activity), 'the icon opens the app standalone, without the browser bar, and it offers no "Install as app"', JSON.stringify(app) + ' ' + activity.trim().split(' ').pop());
  // The server out of reach (stopped): our page, then back by itself once it runs again.
  const H = new URL('.', import.meta.url).pathname.replace(/\/$/, ''), wt = process.argv[4];
  execFileSync(H + '/app.sh', ['stop', String(port)]);
  await page.goto(`http://localhost:${port}/Inventory`).catch(() => {});
  await sleep(1500);
  const off = await page.evaluate(() => ({ url: location.pathname, h1: document.querySelector('main:not([hidden]) h1')?.textContent }));
  ui('shot', P + '/android-offline.png');
  check(off.url === '/Inventory' && /No connection|Keine Verbindung/.test(off.h1 || ''), 'server out of reach: our own offline page in the app', JSON.stringify(off));
  execFileSync(H + '/app.sh', ['start', wt, String(port)]);
  const t0 = Date.now();
  const back = await page.waitForSelector('#topnav', { timeout: 20000 }).then(() => true, () => false);
  check(back, 'server back: the app continues by itself', `${Date.now() - t0} ms`);
  await browser.close().catch(() => {});
}
process.exit(failures ? 1 : 0);
