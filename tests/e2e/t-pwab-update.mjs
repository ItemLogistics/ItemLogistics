// t-pwab-update.mjs <port> <phase> <profile>: the service worker across updates, in one browser profile.
//   old      the previous release: its service worker and its cache of scripts
//   v1, v2   this change with two versions: each update brings a new cache and deletes every older one
import { launchPersistent } from './lib.mjs';
const [port, phase, profile] = [+process.argv[2], process.argv[3], process.argv[4]];
const base = `http://localhost:${port}`, user = 'testadmin', pass = 'Local-Test-Only-42!';
let failures = 0;
const check = (ok, what, extra = '') => { console.log(`${ok ? '  ok' : 'FAIL'} ${phase}: ${what}${extra ? ' — ' + extra : ''}`); if (!ok) { failures++; process.exitCode = 1; } };
const context = await launchPersistent(profile, { baseURL: base });
const page = context.pages()[0] || await context.newPage();
const errors = []; page.on('pageerror', e => errors.push(e.message));
await page.goto('/Auth/Login');
if (page.url().includes('/Auth/Setup')) {
  for (const [f, v] of Object.entries({ FirstName: 'Test', LastName: 'Admin', Username: user, Email: 'admin@example.test', Password: pass, ConfirmPassword: pass }))
    await page.fill(`[name="Input.${f}"]`, v);
  await Promise.all([page.waitForNavigation(), page.locator('[name="Input.ConfirmPassword"]').press('Enter')]);
}
if (page.url().includes('/Auth/Login')) {
  await page.fill('#username', user); await page.fill('#password', pass);
  await Promise.all([page.waitForURL(u => !u.pathname.startsWith('/Auth/')), page.click('#login-btn')]);
}
const state = () => page.evaluate(async () => {
  const keys = await caches.keys();
  const reg = await navigator.serviceWorker.getRegistration();
  return { keys, active: reg?.active?.scriptURL, controller: navigator.serviceWorker.controller?.scriptURL, version: document.querySelector('script[data-sw]')?.dataset.sw };
});
await page.goto('/');
await page.evaluate(() => navigator.serviceWorker.ready);
for (const p of ['/Inventory', '/Clients', '/']) { await page.goto(p); await page.waitForLoadState('networkidle'); }
let s = await state();
if (phase === 'old') {
  check(/\/sw\.js$/.test(s.active) && s.keys.includes('inventory-store-static-v1'), 'the previous release runs its own service worker with its cache of scripts', JSON.stringify(s));
} else {
  // The page asks for /sw.js?v=<new version>: the browser installs it, and its activation deletes the rest.
  await page.waitForFunction(v => navigator.serviceWorker.controller?.scriptURL.endsWith(v), s.version, { timeout: 15000 }).catch(() => {});
  await page.waitForFunction(async () => (await caches.keys()).length === 1, null, { timeout: 15000 }).catch(() => {});
  s = await state();
  const expected = 'inventory-store-' + decodeURIComponent(s.version.split('v=')[1]);
  check(s.controller && s.controller.endsWith(s.version) && JSON.stringify(s.keys) === JSON.stringify([expected]),
    'the new version controls the page, its cache is the only one left', JSON.stringify(s));
  const stored = await page.evaluate(async k => (await (await caches.open(k)).keys()).map(r => new URL(r.url).pathname), expected);
  check(JSON.stringify(stored) === '["/Offline"]', 'the new cache holds only the offline page, no scripts', JSON.stringify(stored));
  // Scripts come from the server: the page has the scripts of this version.
  const scripts = await page.evaluate(() => typeof window.noConnection === 'function' && typeof window.installApp === 'function');
  check(scripts, 'the page runs the scripts of the new version');
  await context.setOffline(true);
  await page.goto('/Inventory').catch(() => {});
  const off = await page.evaluate(() => [document.querySelector('main:not([hidden]) h1')?.textContent, localStorage.getItem('it-lang')]);
  check(off[0] === { en: 'No connection', de: 'Keine Verbindung' }[off[1]], 'offline page from the new cache, in the language of the app', off.join(' / '));
  await context.setOffline(false);
}
check(errors.length === 0, 'no script errors', errors.slice(0, 3).join(' | '));
await context.close();
process.exit(failures ? 1 : 0);
