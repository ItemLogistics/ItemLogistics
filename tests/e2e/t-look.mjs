// t-look.mjs <port>: what the look of the pages (#199) promises beyond the colours server/test/brand.test.ts measures, in the
// light and in the dark theme: the ring around the entries of the user menu, the row of a suspended user, the stock number
// that shows a booking also while the stock is low, that the box to tick on a barcode card covers no name on a phone,
// the size and the middle of the buttons and fields with a finger on the pages with one sheet, and that nothing moves for
// whoever wants no movement.
import { open, ok, addUsers, settled, summary, watchCalls, dbFile } from './lib.mjs';
import { DatabaseSync } from 'node:sqlite';
const port = +process.argv[2];

// The contrast of a colour of an element with the ground behind it
const measure = () => {
  const parse = c => { const m = c.match(/[\d.]+/g).map(Number); return [...m.slice(0, 3), m[3] ?? 1]; };
  const lum = c => { const [r, g, b] = c.map(v => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4)); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  window.groundOf = e => { for (let p = e; p; p = p.parentElement) { const c = parse(getComputedStyle(p).backgroundColor); if (c[3] === 1) return c; } return [255, 255, 255, 1]; };
  window.contrast = (e, name) => { const [x, y] = [lum(parse(getComputedStyle(e)[name])), lum(window.groundOf(e))].sort((a, b) => b - a); return +((x + 0.05) / (y + 0.05)).toFixed(2); };
};
const errs = [];
let added = false;
for (const theme of ['light', 'dark']) {
  const { browser, page } = await open(port, { viewport: { width: 1360, height: 900 }, onContext: async c => {
    await watchCalls(c); await c.addInitScript(measure); await c.addInitScript(t => localStorage.setItem('it-theme', t), theme);
  } });
  page.on('pageerror', e => errs.push(e.message)); page.on('dialog', d => d.accept());

  await page.goto('/');
  ok(await page.evaluate(() => document.documentElement.dataset.bsTheme) === theme, `${theme}: the theme is on`);
  await page.locator('#topnav .dropdown-toggle').focus(); await page.keyboard.press('Enter');
  await page.locator('#topnav .dropdown-menu.show').waitFor();
  for (const n of [1, 2]) {
    await page.keyboard.press('ArrowDown');
    const ring = await page.evaluate(() => { const e = document.activeElement, s = getComputedStyle(e);
      return { on: e.innerText.trim(), item: e.matches('#topnav .dropdown-item'), width: s.outlineWidth, contrast: window.contrast(e, 'outlineColor') }; });
    ok(ring.item && ring.width === '3px' && ring.contrast >= 3, `${theme}: entry ${n} of the user menu has a ring that is seen`, ring);
  }

  if (!added) { ok((await addUsers(page, [['gesperrt', 'Staff']]))[0].includes('success'), 'a user is added'); added = true;
    await page.goto('/Settings?tab=users');
    await Promise.all([page.waitForNavigation(), page.locator('.js-suspend-user[data-name="gesperrt"] button').click()]); }
  await page.goto('/Settings?tab=users');
  const row = await page.locator('tr:has(.js-suspend-user[data-name="gesperrt"][data-active="false"])').evaluate(tr =>
    [...tr.querySelectorAll('td, td *:not(option)')].filter(e => e.checkVisibility() && (e.matches('.btn, .badge, i') || [...e.childNodes].some(c => c.nodeType === 3 && c.data.trim())))
      .map(e => ({ what: e.className || e.tagName, contrast: window.contrast(e, 'color') })));
  ok(row.length >= 8 && row.every(e => e.contrast >= 4.5), `${theme}: the row of a suspended user can be read, its buttons too`, row.sort((a, b) => a.contrast - b.contrast).slice(0, 3));

  // The animation stands still at its first frame, and the page notes how the number looks when it starts
  const db = new DatabaseSync(dbFile(port), { readOnly: true });
  const low = db.prepare("SELECT Id FROM InventoryItems WHERE Name = 'Patch Cable Cat6A 3 m' AND Quantity < MinimumQuantity").get(); db.close();
  await page.goto('/Inventory?open=' + low.Id); await page.locator('#itemDetailModal.show').waitFor(); await settled(page);
  await page.addStyleTag({ content: '.stat-flash-up, .stat-flash-down { animation-play-state: paused !important; }' });
  await page.evaluate(() => { const e = document.getElementById('modal-stat-qty'); window.flashes = [];
    new MutationObserver(() => { const way = /stat-flash-(up|down)/.exec(e.className)?.[1]; if (!way) return; const s = getComputedStyle(e);
      window.flashes.push({ way, low: e.matches('.text-warning, .text-danger'), ground: s.backgroundColor, contrast: window.contrast(e, 'webkitTextFillColor') }); }).observe(e, { attributeFilter: ['class'] }); });
  for (const [way, button] of [['down', 'handleConsume()'], ['up', 'handleRestock()']]) {
    await page.locator(`#itemDetailModal button[onclick="${button}"]`).click();
    await page.waitForFunction(way => window.flashes.some(f => f.way === way), way);
    const f = await page.evaluate(way => window.flashes.find(f => f.way === way), way);
    ok(f.low && !/, 0\)$/.test(f.ground) && f.contrast >= 4.5, `${theme}: a low stock number shows that it went ${way}`, f);
  }
  await browser.close();
}

{
  const { browser, page } = await open(port, { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, onContext: watchCalls });
  page.on('pageerror', e => errs.push(e.message));
  await page.goto('/Reports?tab=barcodes'); await settled(page);
  // The letters themselves, not the box around them, which is as wide as the card
  const cards = await page.evaluate(async () => { await document.fonts.ready;
    return [...document.querySelectorAll('.barcode-card')].filter(c => c.checkVisibility()).map(c => {
      const name = c.querySelector('.barcode-name'), t = c.querySelector('.barcode-tick').getBoundingClientRect(), range = document.createRange(); range.selectNodeContents(name);
      return { name: name.textContent, under: [...range.getClientRects()].some(r => r.left < t.right && r.right > t.left && r.top < t.bottom && r.bottom > t.top) }; }); });
  const under = cards.filter(c => c.under).map(c => c.name);
  ok(cards.length > 10 && !under.length, 'phone: the box to tick covers no name on a barcode card', { cards: cards.length, under });
  await page.emulateMedia({ media: 'print' });
  ok(await page.locator('.barcode-name').first().evaluate(e => getComputedStyle(e).paddingLeft) === '0px', 'on paper, where the box is not, the name has the whole width');
  await browser.close();
}

// With a finger, on the pages before the sign-in and those with one message: buttons and fields are at least 44px high, buttons
// also as wide, and the text of a button is in its middle. An empty line of phone.css pushed it aside once.
{
  const { browser, context, base } = await open(port);
  // Playwright's Chromium sometimes leaves a page without touch, and the rules under test do not apply: then another one
  const finger = async storageState => { for (let i = 0; i < 20; i++) {
    const c = await browser.newContext({ baseURL: base, viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, locale: 'de-DE', storageState }), p = await c.newPage();
    p.on('pageerror', e => errs.push(e.message)); await p.goto('/favicon.svg');
    if (await p.evaluate(() => matchMedia('(pointer: coarse)').matches)) return p;
    await c.close(); } throw new Error('no pointer: coarse'); };
  const page = await finger(await context.storageState()), visitor = await finger();
  const look = page => page.evaluate(async () => { await document.fonts.ready;
    return [...document.querySelectorAll('main :is(button, .btn, .button, .form-control, .form-select)')].filter(e => e.checkVisibility()).map(e => {
      const box = e.getBoundingClientRect(), range = document.createRange(); range.selectNodeContents(e); const text = range.getBoundingClientRect(), button = !e.matches('.form-control, .form-select');
      return { what: e.id || e.innerText.trim(), main: e.matches('.il-btn-go, .button, main[lang] button'), high: box.height, wide: box.width,
        aside: button ? Math.abs(text.left + text.right - box.left - box.right) / 2 : 0, out: button ? Math.max(0, box.left - text.left, text.right - box.right) : 0 }; }); });
  const wrong = b => b.high < 43.9 || b.wide < 43.9 || b.aside > 1 || b.out > 0;
  const check = async (page, path, least) => { await page.goto(path); const found = await look(page);
    if (!await page.evaluate(() => matchMedia('(pointer: coarse)').matches)) throw new Error(`no pointer: coarse on ${path}`);
    ok(found.length >= least && found.some(b => b.main) && !found.some(wrong), `phone: size and middle of the buttons and fields of ${path}`, found.filter(wrong).length ? found.filter(wrong) : found.map(b => b.what)); };
  await check(page, '/no/such/page', 1);
  await check(page, '/Error', 1);
  await check(visitor, '/Auth/Login', 4);
  await check(visitor, '/Auth/ResetPassword?token=x', 3);
  await check(visitor, '/Offline', 1);
  await check(visitor, '/Error', 1);
  ok(await visitor.locator('main .il-gate-name').innerText() === 'ItemLogistics' && !await visitor.locator('main .brand-mark').count(), 'the error page without a sign-in has the name of the app, and no cat');
  // The same buttons in a row that is too narrow for them: each keeps the width of its text
  await visitor.evaluate(() => { document.querySelector('main').innerHTML = '<div style="display:flex;gap:8px;width:200px">'
    + '<button class="btn il-btn il-btn-go">Ausgabe bestätigen</button><button class="btn il-btn">Zurücksetzen</button><button class="btn il-btn il-btn-sq"><i class="bi bi-trash"></i></button><button class="btn il-btn"><i class="bi bi-x"></i></button></div>'; });
  const row = await look(visitor);
  ok(row.length === 4 && !row.some(wrong), 'phone: in a row that is too narrow a button is no narrower than its text, or than 44px', row);
  await browser.close();
}

const { browser, page } = await open(port, { reducedMotion: 'reduce' });
await page.goto('/Inventory');
const moving = () => page.evaluate(() => { const box = document.createElement('div');
  box.innerHTML = '<i class="bi bi-arrow-repeat spin"></i><div class="skeleton-block">x</div><b class="stat-flash-up">1</b><span class="spinner-border"></span>';
  document.body.append(box); const names = document.getAnimations().map(a => a.animationName ?? a.transitionProperty); box.remove(); return names; });
const none = await moving(); ok(!none.length, 'without movement: no icon turns, nothing shimmers or flashes', none);
await page.emulateMedia({ reducedMotion: 'no-preference' });
const some = await moving(); ok(some.length === 4, 'else they do', some);
await browser.close();
ok(!errs.length, 'no script errors', errs.join(' | ')); summary();
