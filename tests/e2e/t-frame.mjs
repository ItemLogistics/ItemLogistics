// t-frame.mjs <port>: the frame around every page (#199): the desk on a wide screen, the phone bar and its menu up to 899 px.
// Per role every link and entry is found and leads to its page on both, nothing scrolls sideways at 360 px in either language, and
// signing out works from both. Then as Admin: the theme and "Install as app" from the menu, the first stop of the Tab key, Escape, a
// screen that is turned while a menu is open, both sides of the width where the frame changes, a message above the bar, the end of a long page above it, a phone on its side
// (the desk scrolls away, the bar and the side navigation stay, the notice of a new version and the desk field between the
// rounded sides of a large phone fit), and paper without either.
import { open, ok, openMenu, settled, summary, dbFile, watchCalls, WAIT_MS } from './lib.mjs';
import { DatabaseSync } from 'node:sqlite';
const port = +process.argv[2];
const setRole = role => { const d = new DatabaseSync(dbFile(port), { timeout: 20000 }); try { d.prepare("update Users set Role=? where Username='testadmin'").run(role); } finally { d.close(); } };
const WIDE = { width: 1360, height: 900 }, PHONE = { width: 390, height: 844 };
const phone = { viewport: PHONE, isMobile: true, hasTouch: true };
const PLACES = {
  '/Reports': ['#topnav-links', '#menuModal'], '/Settings': ['#topnav-links', '#menuModal'], '/Terminal': ['.desk-tools', '#menuModal'],
  '/UserGuide': ['.desk-tools', '#menuModal'], '/': ['#topnav-links', '#phone-bar'], '/Inventory': ['#topnav-links', '#phone-bar'],
  '/Clients': ['#topnav-links', '#phone-bar'], '/Account': ['#user-menu', '#menuModal #user-menu'], '/language/de': ['#user-menu', '#menuModal #user-menu'],
};
const errs = [], watch = page => page.on('pageerror', e => errs.push(`${page.url()}: ${e.message}`));
const path = page => new URL(page.url()).pathname;
const wider = page => page.evaluate(() => [document.documentElement, ...['app-wrapper', 'topnav', 'content-wrapper', 'phone-bar'].map(id => document.getElementById(id))]
  .filter(e => e.scrollWidth > e.clientWidth + 1).map(e => `${e.id || e.tagName} ${e.scrollWidth}>${e.clientWidth}`));
const shown = (page, selector) => page.locator(selector).first().waitFor({ state: 'visible', timeout: WAIT_MS }).then(() => true, () => false);

for (const [role, name] of [[0, 'Admin'], [1, 'Manager'], [2, 'Viewer'], [3, 'Staff']]) {
  setRole(role);
  const may = href => !(['/Reports', '/Settings'].includes(href) && name === 'Staff') && !(href === '/Terminal' && !['Admin', 'Manager'].includes(name));
  for (const [i, size] of [{ viewport: WIDE }, phone].entries()) {
    const what = `${name}, ${i ? 'phone' : 'desk'}`, { browser, page } = await open(port, { locale: 'en-US', onContext: watchCalls, ...size }); watch(page);
    try {
      const wrong = [];
      for (const [href, places] of Object.entries(PLACES)) {
        await page.goto('/Clients');
        if (/user-menu|menuModal/.test(places[i])) await openMenu(page);
        const link = page.locator(`${places[i]} a[href^="${href}"]`).filter({ visible: true }).and(page.locator(href.length > 1 && href.startsWith('/language') ? 'a' : `a[href="${href}"]`));
        if (!may(href)) { if (await page.locator(`a[href="${href}"]`).count()) wrong.push(`${href} is there`); continue; }
        if (await link.count() !== 1) { wrong.push(`${href}: ${await link.count()} links`); continue; }
        await Promise.all([page.waitForNavigation(), link.click()]);
        const at = path(page), want = href.startsWith('/language') ? '/Clients' : href;
        if (at !== want) wrong.push(`${href} led to ${at}`);
        if (href.startsWith('/language')) {
          if (await page.evaluate(() => document.documentElement.lang) !== 'de') wrong.push('the language did not change');
          await page.goto('/language/en?returnUrl=%2FClients');
        }
      }
      ok(!wrong.length, `${what}: each page and entry is found and opens`, wrong.join(' | '));
      await page.goto('/Clients');
      await page.locator(i ? '#phone-bar .phone-bar-scan' : '#topnav [onclick="quickScan()"]').click();
      ok(await shown(page, '#scannerModal.show'), `${what}: the scan button opens the scan window`);
      if (i) {
        await page.setViewportSize({ width: 360, height: 640 });
        const over = [];
        // German has the longer words; a list that is loaded later counts too
        for (const lang of ['de', 'en']) {
          await page.goto(`/language/${lang}?returnUrl=%2FClients`);
          for (const url of ['/', '/Inventory', '/Clients', '/Account', ...(name === 'Staff' ? [] : ['/Reports', '/Settings'])]) {
            await page.goto(url); await settled(page); over.push(...(await wider(page)).map(w => `${lang} ${url}: ${w}`));
          }
          await openMenu(page); over.push(...(await wider(page)).map(w => `${lang} menu: ${w}`));
        }
        ok(!over.length, `${what}: nothing scrolls sideways at 360 px`, over.join(' | '));
      }
      await page.goto('/Clients'); await openMenu(page);
      await Promise.all([page.waitForURL('**/Auth/Login*', { timeout: WAIT_MS }), page.locator('#user-menu form[action="/Auth/Logout"] button').click()]);
      await page.goto('/Clients');
      ok(path(page) === '/Auth/Login', `${what}: signed out from the menu`, path(page));
    } catch (e) { ok(false, `${what}: the run went through`, e.message.split('\n')[0]); } finally { await browser.close(); }
  }
}
setRole(0);

// ── The desk, with the keyboard ──
{
  const { browser, page } = await open(port, { locale: 'en-US', viewport: WIDE }); watch(page);
  await page.goto('/Inventory');
  await page.keyboard.press('Tab');
  const first = await page.evaluate(() => ({ href: document.activeElement.getAttribute('href'), clip: getComputedStyle(document.activeElement).clipPath }));
  await page.keyboard.press('Enter');
  const skipped = await page.evaluate(() => document.activeElement.id);
  await page.keyboard.press('Tab');
  ok(first.href === '#main' && first.clip === 'none' && skipped === 'main' && await page.evaluate(() => !!document.activeElement.closest('main')),
    'the first stop of the Tab key is seen and leads into the content', { first, skipped });
  const desk = await page.evaluate(() => ({ height: document.getElementById('topnav').offsetHeight, bar: document.getElementById('phone-bar').checkVisibility(), name: document.querySelector('.topnav-brand').innerText.trim(),
    current: [...document.querySelectorAll('[aria-current=page]')].filter(e => e.checkVisibility()).map(e => e.getAttribute('href')) }));
  ok(desk.height === 122 && !desk.bar && desk.name === 'ItemLogistics' && desk.current.join() === '/Inventory', 'the desk has two lines, the name and the open page marked, and there is no phone bar', desk);

  // The window gets narrow while the user menu is open, and wide again while the menu of the phone is
  await openMenu(page); await page.setViewportSize(PHONE);
  await page.waitForFunction(() => document.querySelector('#menu-account #user-menu') && !document.querySelector('.dropdown-menu.show'));
  await openMenu(page);
  ok(await page.locator('#menuModal #theme-toggle').isVisible() && await page.locator('#user-menu').count() === 1, 'the window gets narrow: the entries are in the menu of the phone');
  await page.setViewportSize(WIDE);
  await page.locator('#menuModal').waitFor({ state: 'hidden' }); await page.locator('.modal-backdrop').waitFor({ state: 'detached' });
  await openMenu(page);
  ok(await page.locator('#topnav #user-menu.show #theme-toggle').isVisible(), 'the window gets wide: the menu is closed, the entries are in the user menu');
  // css/frame.css and js/phone-bar.js each have the width: the entries are where the button is on both sides of it
  for (const width of [899, 900]) {
    await page.setViewportSize({ width, height: 900 }); await page.goto('/Inventory'); await openMenu(page).catch(() => {});
    const at = await page.evaluate(() => ({ out: document.querySelector('#user-menu form[action="/Auth/Logout"] button').checkVisibility(), bar: document.getElementById('phone-bar').checkVisibility(), desk: document.querySelector('.desk-tools').checkVisibility() }));
    ok(at.out && at.bar === width < 900 && at.desk === !at.bar, `${width} px: ${width < 900 ? 'the phone bar' : 'the desk'} has the menu, with signing out`, at);
  }
  await page.setViewportSize(WIDE);
  await page.goto('/Reports?tab=stock'); await page.emulateMedia({ media: 'print' });
  const paper = await page.evaluate(() => ({ seen: ['#topnav', '#phone-bar', '.skip-link', '#menuModal', '#toast-container'].filter(s => document.querySelector(s).checkVisibility()), height: document.getElementById('app-wrapper').offsetHeight, page: document.querySelector('main').offsetHeight }));
  ok(!paper.seen.length && paper.height >= paper.page && paper.page > WIDE.height, 'on paper: no desk and no bar, and the whole page', paper);
  await browser.close();
}

// ── The phone ──
{
  const { browser, page } = await open(port, { locale: 'en-US', ...phone }); watch(page);
  await page.goto('/Inventory');
  const theme = () => page.evaluate(() => document.documentElement.getAttribute('data-bs-theme') || 'light'), before = await theme();
  await openMenu(page); await page.locator('#theme-toggle').click();
  ok(await theme() !== before, 'phone: the theme changes from the menu');
  await page.locator('#theme-toggle').click();
  await page.keyboard.press('ArrowDown');     // Bootstrap must not take the list for an open dropdown
  await page.keyboard.press('Escape'); await page.locator('#menuModal').waitFor({ state: 'hidden' });
  ok(await page.waitForFunction(() => document.activeElement.dataset.bsTarget === '#menuModal', null, { timeout: WAIT_MS }).then(() => true, () => false), 'phone: Escape closes the menu, the cursor is on its button again');
  await openMenu(page); await page.locator('#install-app-entry button').click();
  ok(await shown(page, '#installAppModal.show') && await page.locator('#menuModal').waitFor({ state: 'hidden' }).then(() => true, () => false), 'phone: "Install as app" opens its window in place of the menu');

  for (const [w, h] of [[390, 844], [667, 375]]) {
    await page.setViewportSize({ width: w, height: h }); await page.goto('/Reports?tab=stock');
    const m = await page.evaluate(async () => {
      const box = e => e.getBoundingClientRect(), bar = document.getElementById('phone-bar'), desk = document.getElementById('topnav'), main = document.querySelector('main');
      showToast('x'); const toast = box(document.querySelector('#toast-container .toast')).bottom, top = box(bar).top;
      const at = main.getBoundingClientRect().bottom;
      for (const e of [document.getElementById('content-wrapper'), document.getElementById('app-wrapper')]) e.scrollTop = 1e6;
      return { long: at > innerHeight, toast, top, bar: box(bar), end: box(main).bottom, desk: box(desk).bottom, high: innerHeight };
    });
    ok(m.long && m.end <= m.bar.top + 1 && Math.abs(m.bar.bottom - m.high) <= 1, `${w}x${h}: the end of a long page stands above the bar`, m);
    ok(m.toast <= m.top, `${w}x${h}: a message stands above the bar`, m);
    ok(h > 480 ? m.desk > 0 : m.desk <= 0, `${w}x${h}: the desk ${h > 480 ? 'stays' : 'has scrolled away with the page'}`, m.desk);
  }
  await browser.close();
}
{
  const { browser, page } = await open(port, { locale: 'de-DE', viewport: { width: 915, height: 412 } }); watch(page);
  await page.goto('/Inventory');
  const line = await page.evaluate(() => ({ height: document.getElementById('topnav').offsetHeight, links: [...document.querySelectorAll('.topnav-link')].filter(e => e.checkVisibility()).length, bar: document.getElementById('phone-bar').checkVisibility() }));
  ok(line.height <= 60 && line.links === 5 && !line.bar && !(await wider(page)).length, 'a large phone on its side: the desk is one line, in German too', [line, await wider(page)]);
  // The notice of a new version as nav.ts writes it, in the narrowest window that has the desk
  await page.setViewportSize({ width: 900, height: 412 });
  const scan = await page.evaluate(() => {
    document.querySelector('.desk-tools').insertAdjacentHTML('afterbegin', '<a href="#" class="topnav-btn topnav-update"><i class="bi bi-arrow-up-circle-fill"></i> <span>v26.1224.0900-il</span></a>');
    const box = s => document.querySelector(s).getBoundingClientRect();
    return { input: box('#desk-q').width, button: box('#topnav [onclick="quickScan()"]').right, field: box('.desk-field').right, notice: document.querySelector('.topnav-update').getBoundingClientRect().left };
  });
  ok(scan.input >= 60 && scan.button <= scan.field && scan.field <= scan.notice, 'a low window with a notice of a new version: the desk field still has room', scan);
  await page.goto('/Reports?tab=stock');
  const side = await page.evaluate(() => { for (const id of ['content-wrapper', 'app-wrapper']) document.getElementById(id).scrollTop = 300; return { top: document.querySelector('.page-sidenav').getBoundingClientRect().top, desk: document.getElementById('topnav').getBoundingClientRect().bottom }; });
  ok(side.top >= 0 && side.desk <= 0, 'a low window: the desk scrolls away, the side navigation of a page stays', side);
  await browser.close();
}
// A large iPhone on its side: wider than 899 px, but its rounded sides take 47 to 62 px each
for (const [width, side] of [[926, 47], [956, 62]]) {
  // Playwright's Chromium sometimes leaves a page without touch, and the rules for a finger do not apply: then another one
  let browser, page;
  for (let i = 0; i < 20; i++) {
    ({ browser, page } = await open(port, { locale: 'de-DE', viewport: { width, height: 440 }, isMobile: true, hasTouch: true }));
    if (await page.evaluate(() => matchMedia('(pointer: coarse)').matches)) break;
    await browser.close(); browser = null;
  }
  if (!browser) throw new Error('no pointer: coarse');
  watch(page);
  await (await page.context().newCDPSession(page)).send('Emulation.setSafeAreaInsetsOverride', { insets: { left: side, right: side } });
  await page.goto('/Inventory'); await settled(page);
  const m = await page.evaluate(() => {
    const box = e => e.getBoundingClientRect(), field = document.getElementById('desk-q'), s = getComputedStyle(field);
    const ink = document.createElement('canvas').getContext('2d'); ink.font = `${s.fontWeight} ${s.fontSize} ${s.fontFamily}`;
    return { inset: parseFloat(getComputedStyle(document.getElementById('topnav')).paddingLeft), high: document.getElementById('topnav').offsetHeight, input: box(field).width, words: ink.measureText(field.placeholder).width,
      field: box(document.querySelector('.desk-field')).right, camera: box(document.querySelector('#topnav [onclick="quickScan()"]')).right, tools: box(document.querySelector('.desk-tools')).left,
      small: [...document.querySelectorAll('#topnav :is(a, button):not(.topnav-brand)')].filter(e => e.checkVisibility() && (box(e).height < 43.5 || box(e).width < 43.5)).map(e => e.title || e.textContent.trim()) };
  });
  ok(m.inset >= side && m.high <= 60 && m.input >= m.words && m.camera <= m.field && m.field <= m.tools && !m.small.length && !(await wider(page)).length,
    `${width} px with ${side} px at each side: the desk field fits, its words are whole, every button is as large as a finger needs`, [m, await wider(page)]);
  await browser.close();
}
ok(!errs.length, 'no script errors', errs.join(' | ')); summary();
