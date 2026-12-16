// t-a17.mjs <port> <step>: #52 on Android 17 (inv-test-37) in Chrome as shipped in the image. Helpers in a17lib.mjs.
import { adb, ui, shot, sleep, check, info, connect, pageAt, appPage, top, H } from './a17lib.mjs';
import { execFileSync } from 'child_process';
const [port, step] = [+process.argv[2], process.argv[3]];
const base = `http://localhost:${port}`;
const WT = process.env.WT || new URL('../..', import.meta.url).pathname.replace(/\/$/, '');
let failures = 0; const ck = (ok, w, e) => { check(ok, `${step}: ${w}`, e); if (!ok) { failures++; process.exitCode = 1; } };

if (step === 'signin') {
  // 1. Sign in with "Stay signed in", the service worker runs, "Install as app" opens Chrome's install dialog.
  const { browser, ctx } = await connect();
  const page = await pageAt(ctx, u => u.includes(`:${port}/`));
  for (const other of ctx.pages()) if (other !== page) await other.close().catch(() => {});
  await page.goto(base + '/Auth/Login');
  await page.fill('#username', 'testadmin'); await page.fill('#password', 'Local-Test-Only-42!');
  await page.check('#stay');
  shot('10-login-filled');
  await Promise.all([page.waitForURL(u => !u.pathname.startsWith('/Auth/')), page.click('#login-btn')]);
  const cookies = await ctx.cookies(base);
  const auth = cookies.filter(c => c.expires > 0 && /auth|identity|inventory|AspNetCore.Cookies/i.test(c.name)).map(c => `${c.name} expires ${new Date(c.expires * 1000).toISOString()}`);
  ck(auth.length > 0, 'signed in, "Stay signed in" makes a persistent cookie', auth.join('; ') || JSON.stringify(cookies.map(c => [c.name, c.expires])));
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.reload();
  const sw = await page.evaluate(async () => ({ secure: isSecureContext, ctrl: navigator.serviceWorker.controller?.scriptURL, keys: await caches.keys(), ua: navigator.userAgent }));
  ck(sw.secure && /sw\.js\?v=/.test(sw.ctrl || '') && sw.keys.length === 1, 'secure context over adb reverse, the service worker controls the page', JSON.stringify(sw));
  await page.waitForTimeout(3000);
  await page.click('button[title="User menu"], button[title="Benutzermenü"]');
  const entry = page.locator('#install-app-entry');
  ck(await entry.isVisible(), 'user menu shows "Install as app"', (await entry.textContent()).trim());
  shot('11-user-menu');
  await page.click('#install-app-entry button');
  await sleep(2500);
  const dialog = ui('list');
  shot('12-install-dialog');
  const modal = await page.locator('#installAppModal.show').count();
  ck(/Install/.test(dialog) && !modal, 'the entry opens Chrome\'s own install dialog (no page dialog)', dialog.split('\n').join(' | '));
  await browser.close().catch(() => {});
}
if (step === 'open') {
  // 3. Tap the icon: standalone window, start page, theme colour; what kind of install it is.
  const pkgs = adb('shell', 'pm', 'list', 'packages').split('\n').filter(l => /webapk/.test(l)).map(l => l.trim());
  info(`WebAPK packages: ${pkgs.join() || 'none'}`);
  adb('shell', 'input', 'keyevent', 'KEYCODE_HOME'); await sleep(1500);
  // Chrome pins the icon on the second home page when the first row is taken.
  let home = ui('list'), line;
  for (let i = 0; i < 3 && !(line = home.split('\n').find(l => /^\('(Inventory|Inventar)'/.test(l))); i++) {
    adb('shell', 'input', 'swipe', '900', '1200', '100', '1200', '300'); await sleep(1500); home = ui('list');
  }
  ck(!!line, 'icon on the home screen, named by the manifest short_name', line);
  shot(`${process.argv[4] || '30'}-home`);
  ui('tap', '^(Inventory|Inventar)$'); await sleep(5000);
  shot(`${process.argv[4] || '30'}-app-open`);
  const act = top();
  const { browser, ctx } = await connect();
  const page = await appPage(ctx);
  const app = page && await page.evaluate(() => ({ url: location.pathname + location.search, standalone: matchMedia('(display-mode: standalone)').matches,
    theme: document.querySelector('meta[name=theme-color]')?.content, title: document.title, entryHidden: document.getElementById('install-app-entry')?.hidden,
    lang: document.documentElement.lang, w: innerWidth, h: innerHeight }));
  ck(!!page && app.standalone && /WebappActivity|WebApkActivity/.test(act), 'the icon opens the app standalone (no browser bar)', JSON.stringify(app) + ' ' + act.split(' ').slice(-2).join(' '));
  ck(app?.url === '/' && /Dashboard/.test(app?.title || ''), 'start page is the dashboard, signed in', app?.url + ' ' + app?.title);
  ck(app?.entryHidden === true, 'the installed app does not offer "Install as app"');
  if (page) {
    const cdp = await ctx.newCDPSession(page);
    const m = await cdp.send('Page.getAppManifest').catch(e => ({ errors: [e.message] }));
    const parsed = m.data ? JSON.parse(m.data) : {};
    info(`manifest as Chrome sees it: url=${m.url} errors=${JSON.stringify(m.errors)} short_name=${parsed.short_name} shortcuts=${(parsed.shortcuts || []).map(s => s.name + ' ' + s.url).join(', ')}`);
    const ie = await cdp.send('Page.getInstallabilityErrors').catch(e => ({ installabilityErrors: [e.message] }));
    info(`installability errors: ${JSON.stringify(ie.installabilityErrors)}`);
  }
  await browser.close().catch(() => {});
}

if (step === 'shortcuts') {
  // 4. The manifest shortcut targets, opened in the installed app window.
  const { browser, ctx } = await connect();
  const page = await appPage(ctx);
  const m = await page.evaluate(async () => (await (await fetch(document.querySelector('link[rel=manifest]').href)).json()).shortcuts.map(s => [s.name, s.url]));
  for (const [name, url] of m) {
    await page.goto(base + url); await page.waitForLoadState('load'); await sleep(1500);
    const r = await page.evaluate(() => ({ path: location.pathname + location.search, h1: document.querySelector('main h1, h1')?.textContent.trim(),
      scanner: !!document.querySelector('#scannerModal.show') }));
    shot(`40-shortcut-${name.replace(/\W+/g, '')}`);
    ck(r.path === url, `shortcut ${name} (${url}) opens its page in the app`, JSON.stringify(r));
  }
  await page.goto(base + '/');
  await browser.close().catch(() => {});
}
// Open the installed app from its icon, after closing Chrome (and with it the app) completely.
async function openFromIcon(tag) {
  adb('shell', 'am', 'force-stop', 'com.android.chrome'); await sleep(1000);
  adb('shell', 'input', 'keyevent', 'KEYCODE_HOME'); await sleep(1500);
  let home = ui('list');
  for (let i = 0; i < 3 && !/^\('(Inventory|Inventar)'/m.test(home); i++) { adb('shell', 'input', 'swipe', '900', '1200', '100', '1200', '300'); await sleep(1500); home = ui('list'); }
  ui('tap', '^(Inventory|Inventar)$'); await sleep(6000);
  const { browser, ctx } = await connect();
  const page = await appPage(ctx);
  return { browser, ctx, page };
}
const airplane = on => { adb('shell', 'cmd', 'connectivity', 'airplane-mode', on ? 'enable' : 'disable'); };
const reverse = on => { if (on) adb('reverse', `tcp:${port}`, `tcp:${port}`); else try { adb('reverse', '--remove', `tcp:${port}`); } catch {} };
const NOT_SENT = { en: 'Not sent: there is no connection to the server.', de: 'Nicht gesendet: Es besteht keine Verbindung zum Server.' };
const NO_CONN = { en: 'No connection', de: 'Keine Verbindung' };

if (step === 'offline') {
  // 5. lang = en|de: the language the app is used in (switched with /language/<code> beforehand).
  const lang = process.argv[4] || 'en', tag = lang === 'de' ? '6' : '5';
  // a) Airplane mode alone: navigator.onLine is false, but localhost runs through the adb tunnel, not the network.
  airplane(true); await sleep(2500);
  let { browser, ctx, page } = await openFromIcon();
  let r = await page.evaluate(() => ({ onLine: navigator.onLine, url: location.pathname, h1: document.querySelector('main:not([hidden]) h1, h1')?.textContent.trim() }));
  info(`airplane mode only (adb reverse still up): ${JSON.stringify(r)} airplane_mode_on=${adb('shell', 'settings', 'get', 'global', 'airplane_mode_on').trim()}`);
  // Submit guard in airplane mode (navigator.onLine false): a classic form and a form sent by script.
  await page.goto(base + '/Settings?tab=general');
  await page.waitForFunction(() => document.querySelector('select[name=timeZoneId]')?.options.length > 5);
  const field = page.locator('form[action*="SaveGeneral"] select[name=timeZoneId]');
  const chosen = await field.evaluate(el => { el.selectedIndex = 5; return el.value; });
  const url0 = page.url();
  await field.evaluate(el => el.form.requestSubmit());
  await page.locator('#toast-container .toast').first().waitFor({ timeout: 6000 }).catch(() => {});
  let toast = (await page.locator('#toast-container .toast').first().textContent().catch(() => '')).trim();
  shot(`${tag}0-guard-airplane-form`);
  ck(page.url() === url0 && toast.includes(NOT_SENT[lang]) && await field.inputValue() === chosen, `airplane mode: a classic form is held back, message in ${lang}, choice kept`, toast);
  await page.goto(base + '/Inventory');
  await page.evaluate(() => openItemModal(1));
  await page.locator('#co-by').waitFor({ state: 'visible' });
  await page.fill('#co-by', 'Erika Muster'); await page.fill('#co-qty', '2');
  const btn = page.locator('#actions-reusable button[onclick="handleCheckOut()"]');
  await btn.click();
  await page.locator('#modal-alert.alert-danger').waitFor({ timeout: 6000 }).catch(() => {});
  const kept = await page.evaluate(() => [document.getElementById('modal-alert')?.textContent.trim(), ['co-by', 'co-qty'].map(id => document.getElementById(id).value)]);
  shot(`${tag}1-guard-airplane-checkout`);
  ck((kept[0] || '').startsWith(NOT_SENT[lang]) && kept[1].join('|') === 'Erika Muster|2', `airplane mode: checkout in the item dialog is held back, message in ${lang}, typed values kept`, JSON.stringify(kept));
  await browser.close().catch(() => {});

  // b) Server out of reach as well (the adb tunnel removed): the app opens on the offline page.
  reverse(false); await sleep(500);
  ({ browser, ctx, page } = await openFromIcon());
  r = await page.evaluate(() => ({ url: location.pathname, h1: document.querySelector('main:not([hidden]) h1')?.textContent, lang: document.documentElement.lang, standalone: matchMedia('(display-mode: standalone)').matches }));
  shot(`${tag}2-offline-page`);
  ck(r.url === '/' && r.h1 === NO_CONN[lang] && r.lang === lang, `offline: the app opens on its own offline page, in ${lang}`, JSON.stringify(r));
  await page.goto(base + '/Clients').catch(() => {});
  await sleep(1000);
  r = await page.evaluate(() => ({ url: location.pathname, h1: document.querySelector('main:not([hidden]) h1')?.textContent }));
  ck(r.url === '/Clients' && r.h1 === NO_CONN[lang], 'offline: another page asked for shows the offline page at its own address', JSON.stringify(r));
  // c) Back online: the page goes on by itself.
  reverse(true); airplane(false);
  const t0 = Date.now();
  const back = await page.waitForSelector('#topnav', { timeout: 30000 }).then(() => true, () => false);
  r = await page.evaluate(() => ({ url: location.pathname, h1: document.querySelector('main h1, h1')?.textContent.trim() })).catch(() => ({}));
  shot(`${tag}3-back-online`);
  ck(back && r.url === '/Clients', 'back online: the app recovers by itself, on the page asked for', `${Date.now() - t0} ms ${JSON.stringify(r)}`);
  // d) Network on, server stopped: the guard asks the server first and holds the form back. (Removing the adb
  //    tunnel is no good here: connections already open through it keep working.)
  await page.goto(base + '/Settings?tab=general');
  await page.waitForFunction(() => document.querySelector('select[name=timeZoneId]')?.options.length > 5);
  const f2 = page.locator('form[action*="SaveGeneral"] select[name=timeZoneId]');
  const c2 = await f2.evaluate(el => { el.selectedIndex = (el.selectedIndex + 3) % el.options.length; return el.value; });
  execFileSync(H + '/app.sh', ['stop', String(port)]);
  const u2 = page.url();
  await f2.evaluate(el => el.form.requestSubmit());
  await page.locator('#toast-container .toast').first().waitFor({ timeout: 8000 }).catch(() => {});
  toast = (await page.locator('#toast-container .toast').first().textContent().catch(() => '')).trim();
  shot(`${tag}4-guard-server-gone`);
  ck(page.url() === u2 && toast.includes(NOT_SENT[lang]) && await f2.inputValue() === c2, `server stopped (network on): the form is held back, message in ${lang}`, toast);
  execFileSync(H + '/app.sh', ['start', WT, String(port)], { stdio: 'ignore' });
  const tz = execFileSync('python3', ['-c', "import sqlite3,sys;print(sqlite3.connect(sys.argv[1]).execute(\"select Value from AppSettings where Key='general.timezone'\").fetchone())", `${H}/.data/${port}/inventory-dev.db`]).toString().trim();
  ck(!tz.includes(c2), 'the held-back form was not saved', `stored: ${tz}, held back: ${c2}`);
  await browser.close().catch(() => {});
}
if (step === 'signedin') {
  // 6. After <what> (argument): open the app from its icon, Chrome closed before; still signed in?
  const what = process.argv[4] || 'closing the app';
  const { browser, ctx, page } = await openFromIcon();
  const r = await page.evaluate(async () => ({ url: location.pathname, h1: document.querySelector('h1')?.textContent.trim(), nav: !!document.getElementById('topnav'),
    api: (await fetch('/api/inventory/status/1', { credentials: 'include', redirect: 'manual' })).status }));
  const c = (await ctx.cookies(base)).find(c => c.name === '.AspNetCore.Cookies');
  shot(`70-signedin-${what.replace(/\W+/g, '-')}`);
  ck(!r.url.startsWith('/Auth') && r.nav && r.api === 200, `still signed in after ${what}`, JSON.stringify(r) + ` cookie expires ${c ? new Date(c.expires * 1000).toISOString() : 'none'}`);
  await browser.close().catch(() => {});
}
if (step === 'layout') {
  // 7. orientation = portrait|landscape: no sideways scrolling on the main pages, the menu scrolls, Terminal buttons usable.
  const orient = process.argv[4] || 'portrait', tag = orient === 'landscape' ? 'L' : 'P';
  // The installed app asks for FULL_SENSOR (manifest orientation "any"), so the rotation lock does not apply:
  // the virtual device is turned with the emulator console, like a phone in the hand.
  adb('shell', 'wm', 'user-rotation', 'free');
  const rot = () => +(adb('shell', 'dumpsys', 'window', 'displays').match(/mRotation=ROTATION_(\d+)/) || [0, 0])[1];
  for (let i = 0; i < 4 && ((rot() % 180 === 90) !== (orient === 'landscape')); i++) { adb('emu', 'rotate'); await sleep(2500); }
  info(`display rotation ${rot()}°`);
  const { browser, ctx } = await connect();
  const page = await appPage(ctx);
  const overflow = () => page.evaluate(() => {
    const w = document.documentElement.clientWidth, se = document.scrollingElement;
    const wide = [...document.querySelectorAll('body *')].filter(e => { const r = e.getBoundingClientRect(); return r.width && r.right > w + 1 && getComputedStyle(e).position !== 'fixed' && !e.closest('.modal:not(.show), [hidden], .d-none, .table-responsive, .overflow-auto, .overflow-x-auto'); })
      .slice(0, 4).map(e => `${e.tagName.toLowerCase()}${e.id ? '#' + e.id : ''}.${[...e.classList].slice(0, 2).join('.')} right=${Math.round(e.getBoundingClientRect().right)}`);
    // The page itself, and the scroll areas inside it (#content-wrapper scrolls in this layout).
    const scrollers = [se, document.getElementById('content-wrapper'), document.querySelector('main')].filter(Boolean).map(e => [e.id || e.tagName, e.scrollWidth, e.clientWidth]);
    return { w, h: innerHeight, scrollers, sideways: scrollers.some(([, sw, cw]) => sw > cw + 1), wide };
  });
  const pages = [['Dashboard', '/'], ['Items', '/Inventory'], ['Terminal', '/Terminal'], ['Checkouts', '/Reports?tab=checkout'], ['Clients', '/Clients'], ['Settings', '/Settings']];
  for (const [name, path] of pages) {
    await page.goto(base + path); await page.waitForLoadState('load'); await sleep(1200);
    const o = await overflow();
    shot(`8${tag}-${name}`);
    ck(!o.sideways, `${orient} ${o.w}x${o.h}: ${name} (${path}) has no sideways scrolling`, JSON.stringify(o.scrollers) + (o.wide.length ? ' wider: ' + o.wide.join('; ') : ''));
  }
  // The menu.
  await page.goto(base + '/'); await sleep(800);
  if (await page.locator('#topnav-toggle').isVisible()) {
    await page.click('#topnav-toggle'); await sleep(600);
    const m = await page.evaluate(() => { const n = document.getElementById('mobile-nav'); const links = [...n.querySelectorAll('a, button')].filter(a => a.offsetParent);
      return { open: n.classList.contains('open'), sh: n.scrollHeight, ch: n.clientHeight, oy: getComputedStyle(n).overflowY, vh: innerHeight, bottom: Math.round(n.getBoundingClientRect().bottom), last: links.at(-1)?.textContent.trim() }; });
    shot(`8${tag}-menu-top`);
    // Swipe the menu up with a real touch and see that the last entry comes into view.
    const [W, Hh] = adb('shell', 'wm', 'size').match(/(\d+)x(\d+)/).slice(1).map(Number);
    const [sw, sh] = orient === 'landscape' ? [Math.max(W, Hh), Math.min(W, Hh)] : [Math.min(W, Hh), Math.max(W, Hh)];
    adb('shell', 'input', 'swipe', String(sw / 2), String(Math.round(sh * 0.85)), String(sw / 2), String(Math.round(sh * 0.3)), '400'); await sleep(800);
    const after = await page.evaluate(() => { const n = document.getElementById('mobile-nav'); const links = [...n.querySelectorAll('a, button')].filter(a => a.offsetParent); const r = links.at(-1).getBoundingClientRect();
      return { scrollTop: Math.round(n.scrollTop), lastVisible: r.bottom <= innerHeight && r.top >= 0, lastBottom: Math.round(r.bottom) }; });
    shot(`8${tag}-menu-scrolled`);
    const needs = m.sh > m.ch + 1;
    ck(m.open && m.bottom <= m.vh + 1 && (!needs || (m.oy === 'auto' && after.lastVisible)), `${orient}: the menu fits or scrolls, its last entry reachable by swiping`, JSON.stringify({ ...m, ...after }));
    await page.click('#topnav-toggle').catch(() => {});
  } else info(`${orient}: no menu button (wide layout)`);
  // Terminal: every visible button inside the screen, big enough, and the one hit at its centre.
  await page.goto(base + '/Terminal'); await sleep(1500);
  const t = await page.evaluate(() => [...document.querySelectorAll('button, a.btn, input')].filter(b => b.offsetParent && getComputedStyle(b).visibility !== 'hidden').map(b => {
    const r = b.getBoundingClientRect(); const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
    return { link: b.classList.contains('btn-link'), b: (b.title || b.textContent || b.placeholder || b.id).trim().slice(0, 18), w: Math.round(r.width), h: Math.round(r.height), inside: r.left >= 0 && r.right <= innerWidth + 1, hit: !!hit && (hit === b || b.contains(hit)) || r.bottom > innerHeight }; }));
  const bad = t.filter(x => !x.inside || (!x.link && (x.h < 44 || x.w < 44)) || !x.hit);
  const small = t.filter(x => x.link && x.h < 44); if (small.length) info(`${orient}: text links below 44 px on the Terminal: ${JSON.stringify(small)}`);
  ck(bad.length === 0, `${orient}: Terminal controls inside the screen, at least 44 px, not covered`, bad.length ? JSON.stringify(bad) : t.map(x => `${x.b} ${x.w}x${x.h}`).join(', '));
  // A real tap: search for an item with the on-screen Search button.
  await page.fill('#term-search-input', 'SFP-1G-LX');
  const sb = await page.locator('button[onclick="termSearch()"]').boundingBox();
  const dpr = await page.evaluate(() => devicePixelRatio);
  const vv = await page.evaluate(() => ({ top: screen.height - innerHeight }));
  // Screen coordinates: the app window starts below the status bar.
  const sbH = 0;
  const tapped = ui('tap', '^(Suche|Search|\uf52a)$');
  info(`${orient}: ${tapped}`);
  await sleep(2000);
  const found = await page.evaluate(() => ({ client: !!document.getElementById('term-client-input')?.offsetParent, checkout: (() => { const b = document.getElementById('term-checkout-btn'); if (!b || !b.offsetParent) return null; const r = b.getBoundingClientRect(); return [Math.round(r.width), Math.round(r.height)]; })() }));
  shot(`8${tag}-terminal-item`);
  ck(found.client, `${orient}: a real tap on the Terminal's Search button finds the item, the checkout form appears`, JSON.stringify(found) + ` status bar ${sbH}px dpr ${dpr}`);
  await browser.close().catch(() => {});
}
process.exit(failures ? 1 : 0);
