// t-pwab.mjs <port>: #52 parts B and C in real browsers. Install entry, iOS dialog, http note, QR code,
// manifests per language, offline page, failed sends keep what was typed, downloads with the service worker.
import { open, openMenu, launch } from './lib.mjs';
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const pw = require('playwright-core');
const port = +process.argv[2];
const base = `http://localhost:${port}`;
const user = 'testadmin', pass = 'Local-Test-Only-42!';
let failures = 0;
const check = (ok, what, extra = '') => { console.log(`${ok ? '  ok' : 'FAIL'} ${what}${extra ? ' — ' + extra : ''}`); if (!ok) { failures++; process.exitCode = 1; } };
const errors = [];
const watch = page => page.on('pageerror', e => errors.push(`${page.url()}: ${e.message}`));
const NO_CONN_DE = 'Nicht gesendet: Es besteht keine Verbindung zum Server.';

async function signIn(context, at = base) {
  const page = await context.newPage(); watch(page);
  await page.goto(at + '/Auth/Login');
  await page.fill('#username', user); await page.fill('#password', pass);
  await Promise.all([page.waitForURL(u => !u.pathname.startsWith('/Auth/')), page.click('#login-btn')]);
  return page;
}
async function openMenuEntry(page) {
  await openMenu(page);
  return page.locator('#install-app-entry');
}
// A beforeinstallprompt as Chrome sends it, with a prompt that records being called.
const fakePrompt = () => {
  window.__prompted = 0;
  const e = new Event('beforeinstallprompt', { cancelable: true });
  e.prompt = () => { window.__prompted++; return Promise.resolve(); };
  e.userChoice = Promise.resolve({ outcome: 'accepted', platform: 'web' });
  window.dispatchEvent(e);
};
const visiblePart = page => page.evaluate(() => [...document.querySelectorAll('#installAppModal [data-install]')].filter(p => !p.hidden).map(p => p.dataset.install).join(','));
const qrDrawn = page => page.evaluate(() => {
  const c = document.getElementById('install-app-qr');
  const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
  let dark = 0; for (let i = 0; i < d.length; i += 4) if (d[i] < 100 && d[i + 3] > 0) dark++;
  return { dark, w: c.width, address: document.getElementById('install-app-address').textContent, here: location.origin + location.pathname + location.search };
});

// ── A: Chromium on a computer, English ─────────────────────────────────────────
{
  const { browser, context, page } = await open(port, { locale: 'en-US' }); watch(page);
  await page.goto('/Inventory');
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.reload();
  const sw = await page.evaluate(async () => {
    const keys = await caches.keys();
    const stored = keys.length ? (await (await caches.open(keys[0])).keys()).map(r => new URL(r.url).pathname) : [];
    return { controlled: !!navigator.serviceWorker.controller, script: navigator.serviceWorker.controller?.scriptURL, keys, stored };
  });
  check(sw.controlled && /\/sw\.js\?v=/.test(sw.script), 'service worker controls the page, with the version in its address', sw.script);
  check(sw.keys.length === 1 && /^inventory-store-/.test(sw.keys[0]) && JSON.stringify(sw.stored) === '["/Offline"]', 'one cache, named after the version, holding only the offline page', JSON.stringify(sw));

  const entry = await openMenuEntry(page);
  check(await entry.isVisible(), 'browser: "Install as app" is in the user menu');
  await entry.click();
  await page.locator('#installAppModal.show').waitFor();
  check(await visiblePart(page) === 'other', 'without an install prompt: the dialog points to the browser menu', await visiblePart(page));
  await page.waitForFunction(() => window.QRCode);
  await page.waitForTimeout(200);
  const qr = await qrDrawn(page);
  check(qr.dark > 500 && qr.address === qr.here, 'QR code of the current address is drawn', JSON.stringify(qr));
  await page.click('#installAppModal .btn-close'); await page.locator('#installAppModal.show').waitFor({ state: 'detached' }).catch(() => {});
  await page.waitForTimeout(400);

  // Chromium: the browser offers installing.
  await page.evaluate(fakePrompt);
  await (await openMenuEntry(page)).click();
  await page.locator('#installAppModal.show').waitFor();
  check(await visiblePart(page) === 'prompt' && await page.locator('#install-app-code').isVisible(), 'computer with an install prompt: Install button and the code for the phone');
  await page.click('#install-app-now');
  await page.waitForFunction(() => window.__prompted === 1);
  await page.locator('#installAppModal').waitFor({ state: 'hidden' });
  check(true, 'Install calls the browser prompt and closes the dialog once accepted');

  // Manifest, as the browser itself reads it: English, then German after the language switch.
  const cdp = await context.newCDPSession(page);
  const manifest = async () => { const m = await cdp.send('Page.getAppManifest'); return JSON.parse(m.data); };
  let m = await manifest();
  check(m.short_name === 'Inventory' && m.shortcuts.map(s => s.name).join() === 'Scan,Terminal,Inventory' && m.id === '/' && m.start_url === '/', 'manifest in English, shortcuts Scan, Terminal, Inventory', JSON.stringify([m.short_name, m.shortcuts.map(s => s.name + ' ' + s.url)]));
  await page.goto('/language/de?returnUrl=/Inventory');
  m = await manifest();
  check(m.short_name === 'Inventar' && m.shortcuts.map(s => s.name).join() === 'Scannen,Terminal,Inventar' && m.description.startsWith('Inventar führen') && m.id === '/' && m.scope === '/',
    'after choosing German the browser gets the German manifest (sent with the sign-in cookie), id and scope unchanged', JSON.stringify([m.short_name, m.shortcuts.map(s => s.name)]));
  check(m.shortcuts.map(s => s.url).join() === '/?scan=1,/Terminal,/Inventory', 'shortcuts open real pages', m.shortcuts.map(s => s.url).join());
  for (const s of m.shortcuts) {
    const r = await page.goto(s.url);
    check(r.status() === 200 && !page.url().includes('/Auth/'), `shortcut ${s.name} opens ${s.url}`);
    if (s.url === '/?scan=1') { await page.locator('#scannerModal.show').waitFor({ timeout: 5000 }).then(() => check(true, 'Scan shortcut opens the scanner'), () => check(false, 'Scan shortcut opens the scanner')); await page.keyboard.press('Escape'); }
  }
  await page.goto('/Terminal');
  const tm = await manifest();
  check(tm.name === 'ItemLogistics-Terminal' && tm.id === '/Terminal' && tm.start_url === '/Terminal', 'Terminal keeps its own manifest, in German', JSON.stringify([tm.name, tm.id]));

  // Downloads in a page the service worker controls.
  await page.goto('/Reports?tab=stock');
  const csvLink = page.locator('a[href*="handler=Export"]').first();
  const [csv] = await Promise.all([page.waitForEvent('download'), csvLink.click()]);
  check(/\.csv$/i.test(csv.suggestedFilename()), 'CSV download works with the service worker', csv.suggestedFilename());
  await page.goto('/Settings?tab=database');
  const [bak] = await Promise.all([page.waitForEvent('download'), page.click('a[href*="DownloadBackup"]')]);
  check(/\.(db|zip|bak|sqlite)/i.test(bak.suggestedFilename()), 'backup download works with the service worker', bak.suggestedFilename());
  check(await page.evaluate(() => !!navigator.serviceWorker.controller), 'downloads leave the service worker in place');

  // ── C: without a network ─────────────────────────────────────────────────
  await page.goto('/Inventory');
  await context.setOffline(true);
  await page.goto('/Clients').catch(() => {});
  const off = await page.evaluate(() => ({ url: location.pathname, h1: document.querySelector('main:not([hidden]) h1')?.textContent, lang: document.documentElement.lang }));
  check(off.url === '/Clients' && off.h1 === 'Keine Verbindung' && off.lang === 'de', 'offline: our own page, in the language of the app, at the address asked for', JSON.stringify(off));
  const reloaded = page.waitForURL('**/Clients', { waitUntil: 'load', timeout: 15000 }).then(() => page.waitForSelector('#topnav', { timeout: 15000 }));
  await context.setOffline(false);
  const t0 = Date.now();
  await reloaded.then(() => check(true, 'back online: the page loads by itself', `${Date.now() - t0} ms`), e => check(false, 'back online: the page loads by itself', e.message.split('\n')[0]));

  // Bookings without a connection: the modal of an item, as on every page but the inventory.
  await page.goto('/Clients');
  await page.evaluate(() => openItemModal(1));
  await page.locator('#co-by').waitFor({ state: 'visible' });
  await page.fill('#co-by', 'Erika Muster'); await page.fill('#co-qty', '2'); await page.fill('#co-notes', 'Für Halle 3');
  await context.setOffline(true);
  await page.click('#actions-reusable button:has-text("Ausleihen")');
  await page.locator('#modal-alert.alert-danger').waitFor();
  const kept = await page.evaluate(() => [document.getElementById('modal-alert').textContent, ['co-by', 'co-qty', 'co-notes'].map(id => document.getElementById(id).value)]);
  check(kept[0].startsWith(NO_CONN_DE) && kept[1].join('|') === 'Erika Muster|2|Für Halle 3', 'checkout without a connection: clear message, typed values stay', JSON.stringify(kept));
  await context.setOffline(false);
  const before = await page.evaluate(() => fetch('/api/inventory/status/1').then(r => r.json()).then(s => (s.activeCheckouts || []).length));
  const lost = await page.evaluate(() => performance.now()); await page.waitForFunction(at => performance.now() > at + 600, lost);    // sooner it is the second click of a double click
  await page.click('#actions-reusable button:has-text("Ausleihen")');
  await page.locator('#modal-alert.alert-success').waitFor();
  const after = await page.evaluate(() => fetch('/api/inventory/status/1').then(r => r.json()).then(s => (s.activeCheckouts || []).length));
  check(after === before + 1, 'sent again when back: booked exactly once', `${before} -> ${after}`);
  await page.keyboard.press('Escape');
  await page.locator('#itemDetailModal').waitFor({ state: 'hidden' });

  // Consume without a connection.
  await page.evaluate(() => openItemModal(33));
  await page.locator('#adjust-qty').waitFor({ state: 'visible' });
  await page.fill('#adjust-qty', '3'); await page.fill('#adjust-notes', 'Halle 3');
  await context.setOffline(true);
  await page.click('#adjust-form button[type=submit]');
  await page.locator('#modal-alert.alert-danger').waitFor();
  const kept2 = await page.evaluate(() => [document.getElementById('modal-alert').textContent, ['adjust-qty', 'adjust-notes'].map(id => document.getElementById(id).value)]);
  check(kept2[0].startsWith(NO_CONN_DE) && kept2[1].join('|') === '3|Halle 3', 'consume without a connection: clear message, typed values stay', JSON.stringify(kept2));
  await context.setOffline(false);
  await page.keyboard.press('Escape');

  // A form sent the classic way (page reload) stays on the page.
  await page.goto('/Settings?tab=general');
  const field = page.locator('form[action*="SaveGeneral"] select[name=timeZoneId]');
  await page.waitForFunction(() => document.querySelector('select[name=timeZoneId]').options.length > 5);
  const chosen = await field.evaluate(el => { el.selectedIndex = 5; return el.value; });
  await context.setOffline(true);
  const url = page.url();
  await field.evaluate(el => el.form.requestSubmit());
  await page.locator('#toast-container .toast').first().waitFor({ timeout: 5000 }).catch(() => {});
  const toast = await page.locator('#toast-container .toast').first().textContent().catch(() => '');
  await page.waitForTimeout(500);
  check(page.url() === url && toast.includes('Nicht gesendet') && await field.inputValue() === chosen && await page.locator('#topnav').count() === 1,
    'a classic form without a connection stays on the page, with a message, the choice kept', toast.trim());
  await context.setOffline(false);

  // The Terminal.
  await page.goto('/Terminal');
  await page.fill('#term-search-input', 'SFP-1G-LX'); await page.press('#term-search-input', 'Enter');
  await page.locator('#term-client-input').waitFor({ state: 'visible' });
  await page.fill('#term-client-input', 'Max Probe');
  await page.keyboard.press('Escape');
  await context.setOffline(true);
  await page.click('#term-checkout-btn');
  await page.locator('#term-alert.alert-danger').waitFor();
  const kept3 = await page.evaluate(() => [document.getElementById('term-alert').textContent, document.getElementById('term-client-input').value, document.getElementById('term-checkout-btn').disabled]);
  check(kept3[0].startsWith(NO_CONN_DE) && kept3[1] === 'Max Probe' && kept3[2] === false, 'Terminal checkout without a connection: clear message, name stays, button usable', JSON.stringify(kept3));
  await context.setOffline(false);
  await browser.close();
}

// ── Sign-in without a connection ───────────────────────────────────────────
{
  const browser = await launch();
  const context = await browser.newContext({ baseURL: base, locale: 'de-DE' });
  const page = await context.newPage(); watch(page);
  await page.goto('/Auth/Login');
  await page.fill('#username', user); await page.fill('#password', pass);
  await context.setOffline(true);
  await page.click('#login-btn');
  await page.locator('#login-error:not(.d-none)').waitFor();
  const r = await page.evaluate(() => [document.getElementById('login-error').textContent, document.getElementById('username').value, document.getElementById('password').value.length, document.getElementById('login-btn').disabled]);
  check(r[0].startsWith(NO_CONN_DE) && r[1] === 'testadmin' && r[2] === pass.length && r[3] === false, 'sign-in without a connection: clear message, typed values stay', JSON.stringify(r.slice(0, 2)));
  await context.setOffline(false);
  await Promise.all([page.waitForURL(u => !u.pathname.startsWith('/Auth/')), page.click('#login-btn')]);
  check(true, 'sign-in works once the connection is back');
  await browser.close();
}

// ── Standalone, Android, and plain http ────────────────────────────────────
{
  const browser = await launch('chromium', { args: [`--host-resolver-rules=MAP inventar.test 127.0.0.1`] });
  // Running as the installed app: the browser reports display-mode standalone.
  // Chromium has no emulation of display-mode, so the media query answers as in the installed app.
  const ctx = await browser.newContext({ baseURL: base });
  await ctx.addInitScript(() => {
    const real = window.matchMedia.bind(window);
    window.matchMedia = q => /display-mode:\s*standalone/.test(q) ? { matches: true, media: q, onchange: null, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} } : real(q);
  });
  const page = await signIn(ctx);
  const standalone = await page.evaluate(() => matchMedia('(display-mode: standalone)').matches);
  await openMenuEntry(page);
  check(standalone && await page.locator('#install-app-entry').isHidden(), 'installed app (display-mode standalone): no "Install as app"', `standalone=${standalone}`);
  await ctx.close();

  // Android phone with Chrome: installs right away, without the dialog.
  const android = await browser.newContext({ ...pw.devices['Pixel 7'], baseURL: base });
  const ap = await signIn(android);
  await ap.evaluate(fakePrompt);
  await (await openMenuEntry(ap)).click();
  await ap.waitForFunction(() => window.__prompted === 1);
  await ap.waitForTimeout(500);
  check(!(await ap.locator('#installAppModal.show').count()), 'Android with Chrome: "Install as app" asks the browser at once, no dialog');
  await android.close();

  // Plain http over the network: phones need https.
  const lan = await browser.newContext({ locale: 'de-DE' });
  const lp = await signIn(lan, `http://inventar.test:${port}`);
  const info = await lp.evaluate(() => ({ secure: isSecureContext, worker: 'serviceWorker' in navigator }));
  await (await openMenuEntry(lp)).click();
  await lp.locator('#installAppModal.show').waitFor();
  const part = await visiblePart(lp);
  const text = await lp.locator('#installAppModal [data-install=http]').textContent();
  const link = await lp.locator('#installAppModal [data-install=http] a').getAttribute('href');
  check(!info.secure && part === 'http' && text.includes('https://') && link === '/UserGuide#phone-app', 'plain http: the dialog says phones need https and links to the guide', JSON.stringify({ ...info, part, link }));
  // A phone cannot install from this address either, so there is no code for it (review finding).
  check(await lp.locator('#install-app-code').isHidden(), 'plain http: no QR code and no "install it there"');
  await lp.click(`#installAppModal a[href="/UserGuide#phone-app"]`);
  await lp.waitForURL('**/UserGuide#phone-app');
  const frame = lp.frameLocator('.user-guide-frame');
  await frame.locator('#phone-app h2').waitFor();
  const guide = await frame.locator('#phone-app').textContent();
  check(/Use it as an app on the phone or tablet/.test(guide) && /iOS 18/.test(guide) && /Android 14/.test(guide) && await lp.locator('.user-guide-frame').getAttribute('src') === '/guide/index.html#phone-app',
    'the link opens the guide section, with the supported versions');
  await lan.close();
  await browser.close();
}

check(errors.length === 0, 'no script errors', errors.slice(0, 5).join(' | '));
console.log(failures ? `${failures} FAILED` : 'all passed');
process.exit(failures ? 1 : 0);
