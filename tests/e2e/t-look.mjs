// t-look.mjs <port>: what the look of the pages (#199) promises beyond the colours server/test/brand.test.ts measures, in the
// light and in the dark theme: the ring around the entries of the user menu, the row of a suspended user, the stock number
// that shows a booking also while the stock is low, the stock bar and the states of the Terminal, that its choice between items is no wider than a phone, that the box to tick on a barcode card covers no name on a phone,
// the size and the middle of the buttons and fields with a finger on the pages with one sheet, the public page in a frame of
// another site, and that nothing moves for whoever wants no movement.
import { open, ok, addUsers, apiPost, settled, summary, watchCalls, dbFile, out } from './lib.mjs';
import { createServer } from 'node:http';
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
  const { browser, page } = await open(port, { locale: 'en-US', viewport: { width: 1360, height: 900 }, onContext: async c => {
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
  await page.goto('/Inventory?open=' + low.Id); await page.locator('#modal-content').waitFor(); await settled(page);
  await page.addStyleTag({ content: '.stat-flash-up, .stat-flash-down { animation-play-state: paused !important; }' });
  await page.evaluate(() => { const e = document.getElementById('modal-stat-qty'); window.flashes = [];
    new MutationObserver(() => { const way = /stat-flash-(up|down)/.exec(e.className)?.[1]; if (!way) return; const s = getComputedStyle(e);
      window.flashes.push({ way, low: e.matches('.text-warning, .text-danger'), ground: s.backgroundColor, contrast: window.contrast(e, 'webkitTextFillColor') }); }).observe(e, { attributeFilter: ['class'] }); });
  for (const [way, button] of [['down', '#adjust-form button[type=submit]'], ['up', 'button[onclick="handleRestock()"]']]) {
    await page.locator('#item-panel ' + button).click();
    await page.waitForFunction(way => window.flashes.some(f => f.way === way), way);
    const f = await page.evaluate(way => window.flashes.find(f => f.way === way), way);
    ok(f.low && !/, 0\)$/.test(f.ground) && f.contrast >= 4.5, `${theme}: a low stock number shows that it went ${way}`, f);
  }

  // The Terminal: the stock bar with a box for each piece and its patterns at the figures (the one for "In check" is drawn by
  // terminal.css itself). Only what is drawn counts: shown, with a size and a ground. One item low and one with nothing left, and
  // the card of one piece. Every text and icon is read, a state has an icon and a word, and nothing is smaller than it was
  if (theme === 'light') {
    const make = async (path, body) => (await apiPost(page, '/api/inventory/' + path, body)).json();
    const { id } = await make('create', { name: 'Look Drill', sku: 'LOOK-D', quantity: 10, minimumQuantity: 9, itemType: 'Reusable' });
    await make('create', { name: 'Look Glue', sku: 'LOOK-G', quantity: 0, minimumQuantity: 0, itemType: 'Consumable' });
    await make('checkout', { itemId: id, checkedOutBy: 'Anna', quantity: 3 });
    const lost = await make('checkout', { itemId: id, checkedOutBy: 'Ben', quantity: 1 }); await apiPost(page, '/api/inventory/lost', { recordId: lost.id });
    const back = await make('checkout', { itemId: id, checkedOutBy: 'Carl', quantity: 1 });
    await make('units/add', { itemId: id, serialNumber: 'LOOK-1' });
    const edit = new DatabaseSync(dbFile(port), { timeout: 20000 }); edit.prepare('UPDATE InventoryItems SET OutForMaintenanceCount = 1 WHERE Id = ?').run(id);
    const place = Number(edit.prepare("INSERT INTO Locations (Name) VALUES ('Look Returns')").run().lastInsertRowid); edit.prepare('INSERT INTO CheckPlaces (LocationId) VALUES (?)').run(place); edit.close();
    ok((await apiPost(page, '/api/scan/move', { requestId: 'look-1', rows: [{ itemId: id, quantity: 1, recordId: back.id, moveAll: false }], locationId: place, to: null, clientId: null, jobNumber: null })).ok(), 'one piece is in check');
  }
  await page.goto('/Terminal');
  if (theme === 'light') {
    // A title alone does not name them: the character of the icon font counts as their text, and the title is only a description
    const named = await Promise.all(['Toggle theme', 'Scan with camera', 'Search', 'Log out'].map(name => page.getByRole('button', { name, exact: true }).count()));
    ok(named.join() === '1,1,1,1' && await page.getByRole('link', { name: 'Go to main app', exact: true }).count() === 1, 'the buttons of the Terminal that are only an icon have a name', named);
  }
  const card = async code => { await page.fill('#term-search-input', code); await page.press('#term-search-input', 'Enter'); await settled(page);
    return page.evaluate(async () => { await document.fonts.ready; const icon = e => !!e && getComputedStyle(e, '::before').fontFamily === 'bootstrap-icons' && getComputedStyle(e, '::before').content.length > 2;
      const texts = [...document.querySelectorAll('#term-app *')].filter(e => e.checkVisibility() && !e.closest('button:disabled') && (e.matches('i.bi') || [...e.childNodes].some(c => c.nodeType === 3 && c.data.trim())));
      const high = e => Math.round(e.getBoundingClientRect().height), shown = sel => [...document.querySelectorAll(sel)].filter(e => e.checkVisibility());
      // The pattern of an element, or of what stands before it; '' when nothing is to be seen
      const pattern = (e, before) => { const s = getComputedStyle(e, before), ground = [s.backgroundColor, s.backgroundImage, s.boxShadow];
        return e.checkVisibility() && s.display !== 'none' && s.content !== 'none' && parseFloat(s.width) > 0 && parseFloat(s.height) > 0 && ground.join() !== 'rgba(0, 0, 0, 0),none,none' ? ground.join() : ''; };
      const boxes = {}, figures = {}, inBar = {}, atFigure = {}, name = i => i.className.split('il-level-')[1], number = e => +e.innerText.match(/\d+/)[0];
      for (const i of document.querySelectorAll('#term-stats .il-level > i')) if (pattern(i)) { boxes[name(i)] = (boxes[name(i)] ?? 0) + 1; inBar[name(i)] = pattern(i); }
      for (const i of document.querySelectorAll('#term-stats .il-sw')) if (pattern(i)) { figures[name(i)] = number(i.parentElement); atFigure[name(i)] = pattern(i); }
      const check = document.querySelector('#term-stats [data-in-check]'); if (check && pattern(check, '::before')) { figures.check = number(check); atFigure.check = pattern(check, '::before'); }
      const least = document.querySelector('#term-stats .il-level-least'), kinds = Object.keys(inBar);
      const badge = document.getElementById('term-stock-badge'), piece = document.querySelector('#term-reusable [data-state]');
      return { boxes, figures, line: !!least && !!pattern(least), otherwise: kinds.filter(k => atFigure[k] !== inBar[k]), alike: kinds.length - new Set(Object.values(inBar)).size,
        badge: icon(badge) && badge.checkVisibility() ? badge.innerText : '', piece: icon(piece) ? piece.innerText : '',
        faint: texts.map(e => ({ what: e.id || e.innerText || e.className, contrast: window.contrast(e, 'color') })).filter(e => e.contrast < 4.5),
        small: [...shown('#term-app .term-btn').filter(e => high(e) < 64), ...shown('#term-app :is(.term-btn-lg, .term-step-btn, .term-step-input)').filter(e => high(e) < 84)].map(e => e.id || e.className) }; }); };
  const has = { on: 4, out: 3, check: 1, maint: 1, lost: 1 };
  const same = (a, b) => Object.keys(b).every(k => a[k] === b[k]) && Object.keys(a).length === Object.keys(b).length;
  const all = await card('LOOK-D'), one = await card('LOOK-1'), none = await card('LOOK-G');
  ok(same(all.boxes, has) && all.line && same(all.figures, { ...has, min: 9 }), `${theme}: the Terminal shows a box in the stock bar for each piece, and a pattern at each figure`, all);
  ok(!all.otherwise.length && !all.alike, `${theme}: the pattern at a figure is that of its boxes, and each is another one`, { otherwise: all.otherwise, alike: all.alike });
  ok(all.badge && one.piece && none.badge && none.badge !== all.badge && !Object.keys(none.boxes).length, `${theme}: there a state has an icon and a word, and a consumable no bar`, { low: all.badge, piece: one.piece, none: none.badge });
  ok([all, one, none].every(c => !c.faint.length && !c.small.length), `${theme}: every text of the Terminal can be read, its buttons are 64 and 84px high`, [all, one, none].map(c => [c.faint, c.small]));
  await browser.close();
}

{
  const { browser, page } = await open(port, { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, onContext: watchCalls });
  page.on('pageerror', e => errs.push(e.message));
  // The choice between several items on the Terminal: a long name, the number of a piece, the stock and the place in one row
  const make = async (path, body) => (await apiPost(page, '/api/inventory/' + path, body)).json();
  for (const [i, name] of ['Pick Fiber Patch Cable LC-LC OM4 Duplex 2 m, Aqua', 'Pick ' + 'Werkzeugkoffer'.repeat(4)].entries()) {
    const { id } = await make('create', { name, sku: 'PICK-' + i, quantity: 3, minimumQuantity: 0, itemType: 'Reusable', location: 'Storage Room, Cabinet C3, upper shelf', tags: 'fragile,long lead time,spare' });
    await make('units/add', { itemId: id, serialNumber: 'PICK-SERIAL-NUMBER-2026-000' + i });
  }
  await page.goto('/Terminal');
  for (const text of ['Pick', 'PICK-SERIAL-NUMBER']) {
    await page.fill('#term-search-input', text); await page.press('#term-search-input', 'Enter'); await page.locator('#term-picker-list .term-btn').nth(1).waitFor(); await settled(page);
    const wide = await page.evaluate(() => { const card = document.getElementById('term-picker').getBoundingClientRect(); return { page: document.documentElement.scrollWidth - innerWidth, over: [...document.querySelectorAll('#term-picker-list .term-btn, #term-picker-list .term-btn *')]
      .filter(e => e.getBoundingClientRect().right > (e.matches('.term-btn') ? card : e.closest('.term-btn').getBoundingClientRect()).right).map(e => e.innerText), low: [...document.querySelectorAll('#term-picker-list .term-btn')].filter(e => e.offsetHeight < 64).length }; });
    ok(wide.page <= 0 && !wide.over.length && !wide.low, `phone: the choice between several items on the Terminal is no wider than the page (${text})`, wide);
  }
  await page.screenshot({ path: out(port) + 'terminal-choice.png' });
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

  // The public page as another site shows it (127.0.0.1 is another site than localhost), on a phone whose visitor has the dark
  // theme: light, its states with an icon and words that can be read, and a pager for a finger
  const db = new DatabaseSync(dbFile(port), { timeout: 20000 });
  db.exec("insert or replace into AppSettings(Key, Value, UpdatedAt) values ('public.view.enabled', 'true', '2026-01-01 00:00:00'); update InventoryItems set IsPublic = 1;"
    + 'update InventoryItems set Quantity = 0 where Id = (select min(Id) from InventoryItems where ItemType = 0)'); db.close();
  const site = createServer((_, res) => res.setHeader('Content-Type', 'text/html').end(`<!DOCTYPE html><meta name="viewport" content="width=device-width"><body style="margin:0"><iframe src="${base}/Public" style="border:0;width:100%;height:800px"></iframe>`));
  await new Promise(done => site.listen(0, '127.0.0.1', done));
  await visitor.context().addInitScript(measure);
  await visitor.evaluate(() => localStorage.setItem('it-theme', 'dark')); await visitor.emulateMedia({ colorScheme: 'dark' });
  await visitor.goto(`http://127.0.0.1:${site.address().port}/`);
  const frame = visitor.frames().find(f => f.url() === `${base}/Public`);
  ok(!!frame, 'the public page opens in a frame of another site', visitor.frames().map(f => f.url()));
  await frame.locator('#pub-range').filter({ hasText: /\d/ }).waitFor();
  const shown = await frame.evaluate(async () => { await document.fonts.ready;
    const texts = [...document.body.querySelectorAll('*')].filter(e => e.checkVisibility() && !e.closest('svg, option') && !e.matches('button:disabled') && (e.matches('i') || [...e.childNodes].some(c => c.nodeType === 3 && c.data.trim())));
    return { ground: getComputedStyle(document.body).backgroundColor, font: document.fonts.check('15px Inter') && [...document.fonts].some(f => f.family === 'Inter' && f.status === 'loaded'),
      aside: document.documentElement.scrollWidth - innerWidth, links: document.querySelectorAll('a[hreflang]').length,
      faint: texts.map(e => ({ what: e.className || e.innerText, contrast: window.contrast(e, 'color') })).filter(e => e.contrast < 4.5),
      small: [...document.querySelectorAll('.pub-pager :is(select, button)')].map(e => e.getBoundingClientRect()).filter(b => b.width < 43.9 || b.height < 43.9).length,
      states: Object.fromEntries(['ok', 'low', 'zero'].map(s => { const all = [...document.querySelectorAll('.qty-' + s)];
        return [s, all.length && all.every(e => getComputedStyle(e.querySelector('i'), '::before').content.length > 2 && e.innerText.trim()) ? all[0].innerText.replace(/\s+/g, ' ') : null]; })) }; });
  ok(shown.ground === 'rgb(244, 246, 249)' && shown.font && !shown.links, 'there it is light, in its own letters and without the links to other languages', shown);
  ok(!shown.faint.length && !shown.small && shown.aside <= 0, 'its texts and icons have a contrast of 4.5, its pager is at least 44px high and wide, and nothing is cut off at the side', shown);
  ok(/^\d+ .+/.test(shown.states.ok) && shown.states.low?.endsWith('Knapp') && /^0 /.test(shown.states.zero), 'every state has its icon and its words', shown.states);
  await frame.locator('#pub-size').selectOption('5');
  const names = () => frame.locator('.item-name').evaluateAll(all => all.filter(e => e.checkVisibility()).map(e => e.textContent));
  const first = await names(); await frame.locator('#pub-next').click(); const second = await names();
  ok(first.length === 5 && second.length === 5 && !second.some(n => first.includes(n)), 'its pager goes on to the next items', { first, second });
  site.close(); await browser.close();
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
