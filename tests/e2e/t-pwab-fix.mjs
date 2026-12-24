// t-pwab-fix.mjs <port> [masterPort]: the review findings of #52 B-D, checked in Chromium.
// Download loop of the offline page, Terminal sizes (against master), landscape menu, touch sizes of the top
// links and switches, the dashboard SKU hint, the install dialog over http, classic forms with the server down.
// ONLY=1,3 runs some parts.
import { open, openMenu, launch, out } from './lib.mjs';
import { execFileSync } from 'child_process';
const H = new URL('.', import.meta.url).pathname.replace(/\/$/, '');
import { readFileSync } from 'fs';
// the worktree the app runs from (app.sh started it there)
const WT = process.env.WT || readFileSync(`${H}/.data/wt-${+process.argv[2]}`, 'utf8').trim();
const [port, masterPort] = [+process.argv[2], +process.argv[3] || 0];
const app = (...args) => execFileSync(`${H}/app.sh`, args.map(String), { stdio: 'ignore' });
let failures = 0;
const check = (ok, what, extra = '') => { console.log(`${ok ? '  ok' : 'FAIL'} ${what}${extra ? ' — ' + extra : ''}`); if (!ok) { failures++; process.exitCode = 1; } };
const errors = [];
const watch = page => page.on('pageerror', e => errors.push(`${page.url()}: ${e.message}`));
// Playwright's Chromium sometimes leaves the first page of a context without touch: a second page has it.
async function touch(p, ctx) {
  for (let i = 0; i < 8; i++) {
    const c = await open(p, { hasTouch: true, isMobile: false, locale: 'de-DE', ...ctx });
    const page = await c.context.newPage(); await c.page.close(); c.page = page;
    await page.goto('/favicon.svg');
    if (await page.evaluate(() => matchMedia('(pointer: coarse)').matches)) return c;
    await c.browser.close();
  }
  throw new Error('no pointer: coarse');
}
const only = process.env.ONLY ? process.env.ONLY.split(',') : null;
const part = n => !only || only.includes(String(n));

// ── 1. Download loop ──────────────────────────────────────────────────────────
if (part(1)) {
  const { browser, context, page } = await open(port, { locale: 'de-DE', acceptDownloads: true }); watch(page);
  await page.goto('/Reports?tab=stock'); await page.evaluate(() => navigator.serviceWorker.ready); await page.reload();
  let downloads = []; page.on('download', d => downloads.push(d.suggestedFilename()));
  const link = page.locator('a[href*="handler=Export"]').first();
  const offlineH1 = () => page.evaluate(() => document.querySelector('main[lang]:not([hidden]) h1')?.textContent || null).catch(() => 'n/a');

  // a) The reviewer's steps: the export link clicked without a network, then back online for 17 s.
  await context.setOffline(true);
  await link.click().catch(() => {});
  await page.waitForTimeout(1500);
  const shown = await offlineH1();
  check(shown !== 'Keine Verbindung', 'offline export link: never answered with the offline page', `h1 ${shown}, url ${page.url()}`);
  await context.setOffline(false);
  await page.waitForTimeout(17000);
  // Chrome's own error page loads the address once when the network is back, also without a service worker
  // and on master (dbg-dl.mjs): one download, not one every 5 s as before.
  check(downloads.length <= 1, 'back online for 17 s: the file at most once (the error page of the browser), no loop', JSON.stringify(downloads));

  // The backup the same way.
  await page.goto('/Settings?tab=database'); downloads = [];
  await context.setOffline(true);
  await page.locator('a[href*="DownloadBackup"]').first().click().catch(() => {});
  await page.waitForTimeout(1500);
  const shownB = await offlineH1();
  await context.setOffline(false);
  await page.waitForTimeout(12000);
  check(shownB !== 'Keine Verbindung' && downloads.length <= 1, 'offline backup link: no offline page, back online at most one backup (the error page of the browser), no loop', `h1 ${shownB}, downloads ${JSON.stringify(downloads)}`);

  // b) Offline page at a real page: reloads once when the server is back.
  await page.goto('/Inventory');
  await context.setOffline(true);
  await page.goto('/Clients').catch(() => {});
  const h1 = await offlineH1();
  const loaded = page.waitForSelector('#topnav', { timeout: 15000 });
  await context.setOffline(false);
  await loaded.then(() => check(h1 === 'Keine Verbindung' && new URL(page.url()).pathname === '/Clients', 'offline page at a page: back by itself'),
    e => check(false, 'offline page at a page: back by itself', e.message.split('\n')[0]));
  await browser.close();
}
if (part(1)) {
  // c) Should the offline page ever stand at a file's address: it loads it once, then offers the start page.
  // Without the service worker, the first request for the export address gets the offline page from the
  // server; every later one goes to the server and is the file.
  const { browser, context, page } = await open(port, { locale: 'de-DE', acceptDownloads: true, serviceWorkers: 'block' }); watch(page);
  const offline = await (await page.request.get('/Offline')).text();
  let first = true, asked = 0;
  await context.route(u => u.search.includes('handler=ExportCsv'), route => {
    asked++;
    if (first) { first = false; return route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: offline }); }
    return route.continue();
  });
  const downloads = []; page.on('download', d => downloads.push(d.suggestedFilename()));
  await page.goto('/Reports?handler=ExportCsv');
  await page.waitForTimeout(16000);
  const state = await page.evaluate(() => ({ back: document.querySelector('main[lang]:not([hidden]) [data-state=back]:not([hidden]) h1')?.textContent,
    link: document.querySelector('main[lang]:not([hidden]) [data-state=back] a')?.getAttribute('href') }));
  check(asked === 2 && downloads.length === 1 && state.back === 'Die Verbindung ist wieder da.' && state.link === '/',
    'offline page at a file address: loads it once, then "The connection is back." with the start page', JSON.stringify({ asked, downloads, ...state }));
  await page.click('main[lang]:not([hidden]) [data-state=back] a');
  await page.waitForSelector('#topnav');
  check(new URL(page.url()).pathname === '/', 'the link opens the start page');
  await browser.close();
}

// ── 2. Terminal sizes, against master ─────────────────────────────────────────
async function terminal(p, w, h) {
  const { browser, page } = await touch(p, { viewport: { width: w, height: h } });
  await page.goto('/Terminal'); await page.waitForTimeout(500);
  await page.fill('#term-search-input', 'Cable'); await page.keyboard.press('Enter'); await page.waitForTimeout(1200);
  const m = await page.evaluate(() => {
    const size = e => { const b = e.getBoundingClientRect(), s = getComputedStyle(e); return `${Math.round(b.width)}x${Math.round(b.height)} ${s.fontSize} min ${s.minHeight}`; };
    const list = [...document.querySelectorAll('#term-app .term-btn, #term-app .term-step-btn, #term-app input, #term-app .term-step-input')].filter(e => e.offsetParent)
      .map(e => `${(e.id || e.getAttribute('title') || e.className).slice(0, 30)}: ${size(e)}`);
    const co = document.getElementById('term-checkout-btn'), st = document.querySelector('.term-step-input'), sb = document.querySelector('.term-step-btn');
    list.push(`#term-checkout-btn min ${getComputedStyle(co).minHeight} ${getComputedStyle(co).fontSize}`);
    if (st) list.push(`.term-step-input ${getComputedStyle(st).fontSize} ${getComputedStyle(st).height}`);
    if (sb) list.push(`.term-step-btn min ${getComputedStyle(sb).minHeight} ${getComputedStyle(sb).minWidth}`);
    return list;
  });
  await browser.close();
  return m;
}
if (masterPort && part(2)) {
  for (const [w, h] of [[390, 844], [1024, 768]]) {
    const now = await terminal(port, w, h), before = await terminal(masterPort, w, h);
    const diff = now.map((x, i) => [x, before[i]]).filter(([a, b]) => a !== b);
    check(diff.length === 0 && now.length === before.length, `Terminal at ${w} px with touch: every button and field as on master (${now.length} measured)`,
      diff.length ? diff.slice(0, 6).map(([a, b]) => `${a} (master ${b})`).join(' | ') : now.join(' | '));
  }
}

// ── 3. Menu on a phone held sideways ──────────────────────────────────────────
if (part(3)) for (const [w, h] of [[667, 375], [740, 360]]) {
  const { browser, page } = await touch(port, { viewport: { width: w, height: h } }); watch(page);
  await page.goto('/Inventory');
  await openMenu(page);
  const r = await page.locator('#menuModal .modal-body').evaluate(n => ({ scroll: n.scrollHeight, client: n.clientHeight, overflow: getComputedStyle(n).overflowY }));
  await page.mouse.move(w / 2, h / 2); await page.mouse.wheel(0, 800); await page.waitForTimeout(400);
  const last = await page.evaluate(() => { const as = [...document.querySelectorAll('#menuModal .modal-body :is(a, button)')].filter(a => a.offsetParent); const b = as[as.length - 1].getBoundingClientRect(); return { text: as[as.length - 1].textContent.trim(), top: Math.round(b.top), bottom: Math.round(b.bottom) }; });
  check(r.overflow === 'auto' && last.bottom <= h && last.top >= 0, `${w}x${h}: the open menu scrolls, its last entry can be reached`, JSON.stringify({ ...r, last }));
  await page.screenshot({ path: `${out(port)}fix-menu-${w}x${h}.png` });
  await browser.close();
}

// ── 4. Touch sizes on tablets, desktop unchanged ──────────────────────────────
if (part(4)) for (const w of [768, 1024, 1180]) {
  const { browser, page } = await touch(port, { viewport: { width: w, height: 900 } }); watch(page);
  await page.goto('/Inventory');
  // Up to 899 px the phone bar has the links, from 900 px the desk its two lines
  const links = await page.evaluate(() => [...document.querySelectorAll('.topnav-link, .phone-bar-item')].filter(e => e.offsetParent).map(e => Math.round(e.getBoundingClientRect().height)));
  const nav = await page.evaluate(() => Math.round(document.getElementById('topnav').getBoundingClientRect().height));
  await page.goto('/Settings?tab=general');
  const sw = await page.evaluate(() => [...document.querySelectorAll('.form-switch .form-check-input')].filter(e => e.offsetParent).map(e => { const b = e.getBoundingClientRect(); return `${e.id}:${Math.round(b.width)}x${Math.round(b.height)}`; }));
  const swOk = sw.length > 0 && sw.every(s => { const [x, y] = s.split(':')[1].split('x').map(Number); return x >= 44 && y >= 24; });
  check(links.length > 0 && links.every(x => x >= 44) && nav === (w < 900 ? 70 : 124), `${w} px, touch: the links of the frame at least 44 px high, the desk as high as it is meant to be`, `${links.join(',')} desk ${nav}`);
  check(swOk, `${w} px, touch: switches large enough for a finger`, sw.slice(0, 4).join(' '));
  if (w === 768) await page.screenshot({ path: `${out(port)}fix-switches-768.png` });
  await browser.close();
}
if (masterPort && part(4)) {
  const look = async p => {
    const { browser, page } = await open(p, { viewport: { width: 1280, height: 900 }, locale: 'de-DE' });
    await page.goto('/Inventory');
    const links = await page.evaluate(() => [...document.querySelectorAll('.topnav-link')].map(e => { const b = e.getBoundingClientRect(); return `${Math.round(b.width)}x${Math.round(b.height)}`; }).join(','));
    await page.goto('/Settings?tab=general');
    const sw = await page.evaluate(() => [...document.querySelectorAll('.form-switch .form-check-input')].filter(e => e.offsetParent).map(e => { const b = e.getBoundingClientRect(); return `${Math.round(b.width)}x${Math.round(b.height)}`; }).join(','));
    await page.goto('/');
    const sku = await page.evaluate(() => { const b = document.getElementById('quick-sku').parentElement.getBoundingClientRect(); return `${Math.round(b.width)}x${Math.round(b.height)} ${getComputedStyle(document.getElementById('quick-sku')).fontSize}`; });
    await browser.close();
    return { links, sw, sku };
  };
  const now = await look(port), before = await look(masterPort);
  check(JSON.stringify(now) === JSON.stringify(before), 'desktop with a mouse (1280 px): top links, switches and SKU field as on master', JSON.stringify({ now, before }));
}

// ── 5. Dashboard SKU field: the whole hint is visible ─────────────────────────
if (part(5)) {
  for (const w of [390, 768, 1024]) {
    const { browser, page } = await touch(port, { viewport: { width: w, height: 900 } });
    await page.goto('/');
    const m = await page.evaluate(() => {
      const f = document.getElementById('quick-sku'), s = getComputedStyle(f);
      const ctx = document.createElement('canvas').getContext('2d'); ctx.font = `${s.fontWeight} ${s.fontSize} ${s.fontFamily}`;
      const text = Math.ceil(ctx.measureText(f.placeholder).width);
      const room = Math.floor(f.clientWidth - parseFloat(s.paddingLeft) - parseFloat(s.paddingRight));
      return { text, room, font: s.fontSize, placeholder: f.placeholder, page: document.documentElement.scrollWidth <= innerWidth };
    });
    check(m.text <= m.room && m.page, `${w} px, touch: the SKU hint "${m.placeholder}" is whole`, JSON.stringify(m));
    await page.screenshot({ path: `${out(port)}fix-sku-${w}.png`, clip: { x: 0, y: 40, width: w, height: 120 } });
    await browser.close();
  }
  const { browser, page } = await touch(port, { viewport: { width: 360, height: 780 } });
  await page.goto('/');
  const fits = await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth && document.getElementById('quick-sku').parentElement.getBoundingClientRect().right <= innerWidth);
  check(fits, '360 px, touch: the SKU field fits the screen');
  await browser.close();
}

// ── 6. Install dialog over plain http ─────────────────────────────────────────
if (part(6)) {
  const browser = await launch('chromium', { args: ['--host-resolver-rules=MAP inventar.test 127.0.0.1'] });
  const ctx = await browser.newContext({ locale: 'de-DE' });
  const page = await ctx.newPage(); watch(page);
  await page.goto(`http://inventar.test:${port}/Auth/Login`);
  await page.fill('#username', 'testadmin'); await page.fill('#password', 'Local-Test-Only-42!');
  await Promise.all([page.waitForURL(u => !u.pathname.startsWith('/Auth/')), page.click('#login-btn')]);
  await openMenu(page); await page.click('#install-app-entry button');
  await page.locator('#installAppModal.show').waitFor(); await page.waitForTimeout(300);
  const d = await page.evaluate(() => ({ code: !document.getElementById('install-app-code').hidden, http: !document.querySelector('[data-install=http]').hidden,
    text: document.querySelector('#installAppModal .modal-body').innerText }));
  check(d.http && !d.code && !/scannen|install it there/i.test(d.text), 'plain http on a computer: only the https note, no QR code, no "install there"', JSON.stringify(d));
  await page.screenshot({ path: `${out(port)}fix-install-http.png` });
  await browser.close();
}

// ── 7. Classic form while the server is down but the device is online ─────────
if (part(7)) {
  const { browser, page } = await open(port, { locale: 'de-DE' }); watch(page);
  await page.goto('/Settings?tab=general'); await page.evaluate(() => navigator.serviceWorker.ready);
  const field = page.locator('select[name=timeZoneId]');
  await page.waitForFunction(() => document.querySelector('select[name=timeZoneId]')?.options.length > 5);
  const old = await field.inputValue();
  const chosen = await field.evaluate(el => { el.selectedIndex = el.selectedIndex === 5 ? 6 : 5; return el.value; });
  app('stop', port);
  const url = page.url();
  const online = await page.evaluate(() => navigator.onLine);
  await field.evaluate(el => el.form.requestSubmit());
  await page.locator('#toast-container .toast').first().waitFor({ timeout: 8000 }).catch(() => {});
  const toast = (await page.locator('#toast-container .toast').first().textContent().catch(() => '')).trim();
  check(online && page.url() === url && toast.startsWith('Nicht gesendet') && await field.inputValue() === chosen && await page.locator('#topnav').count() === 1,
    'server down, device online: the form stays, with the message, the choice kept', `${online} ${toast}`);
  await page.screenshot({ path: `${out(port)}fix-server-down-form.png` });

  app('start', WT, port);
  // A double submit: the form goes once.
  const posts = []; page.on('request', r => { if (r.method() === 'POST' && r.url().includes('/Settings')) posts.push(r.url()); });
  await Promise.all([page.waitForNavigation(), field.evaluate(el => { el.form.requestSubmit(); el.form.requestSubmit(); })]);
  await page.waitForTimeout(1000);
  await page.goto('/Settings?tab=general');
  await page.waitForFunction(() => document.querySelector('select[name=timeZoneId]')?.options.length > 5);
  check(posts.length === 1 && await field.inputValue() === chosen, 'server back: a double submit sends the form once, and it is saved', `${posts.length} POST, ${await field.inputValue()}`);
  await field.evaluate((el, v) => { el.value = v; }, old);
  await Promise.all([page.waitForNavigation(), field.evaluate(el => el.form.requestSubmit())]);

  // A form with confirm(): asked once; Cancel sends nothing, OK sends it once.
  await page.goto('/Settings?tab=tags');
  const del = page.locator('form[onsubmit*="confirm"] button[type=submit]').first();
  let dialogs = 0, accept = false; page.on('dialog', d => { dialogs++; accept ? d.accept() : d.dismiss(); });
  if (await del.count()) {
    const n = posts.length, rows = await page.locator('form[onsubmit*="confirm"]').count();
    await del.click(); await page.waitForTimeout(1500);
    check(dialogs === 1 && posts.length === n, 'confirm() answered with Cancel: asked once, nothing sent', `${dialogs} dialogs, ${posts.length - n} POST`);
    accept = true; dialogs = 0;
    await Promise.all([page.waitForNavigation(), del.click()]);
    await page.waitForTimeout(500);
    const after = await page.locator('form[onsubmit*="confirm"]').count();
    check(dialogs === 1 && posts.length === n + 1 && after === rows - 1, 'confirm() answered with OK: asked once, sent once', `${dialogs} dialogs, ${posts.length - n} POST, ${rows} -> ${after} rows`);
  } else check(false, 'a form with confirm() on the tags tab');
  await browser.close();
}

check(errors.length === 0, 'no script errors', errors.slice(0, 5).join(' | '));
console.log(failures ? `${failures} FAILED` : 'all passed');
process.exit(failures ? 1 : 0);
