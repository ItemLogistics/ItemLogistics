// t-pwab-shots.mjs <port> <outDir> [nophone]: #52 part D. Phones and tablets: screenshots at 360, 390, 507, 768, 1024
// and 1180 px; no page wider than the screen at any of them; fields with at least 16 px and touch targets of at
// least 44 px at 390; no script errors. "nophone" removes phone.css first, to measure the state before.
import { open, out as outDir } from './lib.mjs'; import { mkdirSync } from 'fs';
const [port, out, mode] = [+process.argv[2], process.argv[3] || outDir(process.argv[2]) + 'shots', process.argv[4]];
mkdirSync(out, { recursive: true });
let failures = 0;
const check = (ok, what, extra = '') => { console.log(`${ok ? '  ok' : 'FAIL'} ${what}${extra ? ' — ' + extra : ''}`); if (!ok) { failures++; process.exitCode = 1; } };
const pages = ['/', '/Inventory', '/Clients', '/Terminal', '/Public', '/UserGuide', '/Inventory/Edit?id=1', '/Inventory/Edit',
  ...['stock', 'checkout', 'activity', 'inventory', 'expiry', 'lost', 'kits', 'reconcile', 'maintenance', 'jobs', 'valuation', 'forecast', 'barcodes'].map(t => '/Reports?tab=' + t),
  ...['account', 'general', 'users', 'network', 'publicview', 'database', 'notifications', 'modules', 'categories', 'tags', 'locations', 'vendors'].map(t => '/Settings?tab=' + t),
  '/Offline'];
const shotPages = ['/', '/Inventory', '/Clients', '/Terminal', '/Reports?tab=stock', '/Settings?tab=general', '/Offline'];
const sizes = [[360, 780], [390, 844], [507, 900], [768, 1024], [1024, 768], [1180, 820]];
const errors = [];
const measure = () => {
  const d = document.documentElement, vw = innerWidth;
  const wide = [d, document.getElementById('content-wrapper'), document.getElementById('topnav')].filter(Boolean)
    .filter(e => e.scrollWidth > e.clientWidth + 1).map(e => `${e.id || e.tagName}:${e.scrollWidth}>${e.clientWidth}`);
  // Visible controls that reach past the right edge of the screen, outside of boxes that scroll on their own.
  const scrolls = e => { for (let p = e.parentElement; p; p = p.parentElement) { const o = getComputedStyle(p).overflowX; if ((o === 'auto' || o === 'scroll') && p.id !== 'content-wrapper') return true; } return false; };
  const cut = [...document.querySelectorAll('button, a.btn, input:not([type=hidden]), select, textarea, .card, h1, .topnav-btn')]
    .filter(e => e.offsetParent && !e.closest('.modal:not(.show), .dropdown-menu:not(.show), [hidden]'))
    .filter(e => { const b = e.getBoundingClientRect(); return b.width > 0 && (b.right > vw + 1 || b.left < -1) && !scrolls(e); })
    .map(e => (e.id || e.className || e.tagName).toString().slice(0, 40));
  const fields = [...document.querySelectorAll('input:not([type=checkbox]):not([type=radio]):not([type=hidden]):not([type=range]):not([type=color]), select, textarea')]
    .filter(e => e.offsetParent && parseFloat(getComputedStyle(e).fontSize) < 16).map(e => `${e.id || e.name}:${getComputedStyle(e).fontSize}`);
  const small = [...document.querySelectorAll('.btn:not(.btn-link), .topnav-btn, #topnav-toggle, .dropdown-toggle, .page-link, .nav-link, .btn-close, #mobile-nav a')]
    .filter(e => e.offsetParent && !e.disabled && !e.classList.contains('disabled') && !e.closest('.modal:not(.show), .dropdown-menu:not(.show), #mobile-nav:not(.open)'))
    .filter(e => { const b = e.getBoundingClientRect(); return b.width > 0 && (b.height < 43.5 || b.width < 43.5); })
    .map(e => `${(e.id || e.getAttribute('title') || e.textContent.trim() || e.className).toString().slice(0, 24)}:${Math.round(e.getBoundingClientRect().width)}x${Math.round(e.getBoundingClientRect().height)}`);
  // Boxes that scroll sideways on their own, such as wide tables: allowed, listed for the report.
  const boxes = [...document.querySelectorAll('.table-responsive, [style*="overflow-x"]')].filter(e => e.offsetParent && e.scrollWidth > e.clientWidth + 1)
    .map(e => `${e.id || e.querySelector('[id]')?.id || e.className}:${e.scrollWidth}>${e.clientWidth}`);
  const toggle = document.getElementById('topnav-toggle');
  return { wide, cut, fields, small, boxes, menu: toggle ? getComputedStyle(toggle).display !== 'none' : null };
};

for (const [w, h] of sizes) {
  const { browser, context } = await open(port, { locale: 'de-DE', timezoneId: 'Europe/Berlin', viewport: { width: w, height: h }, isMobile: true, hasTouch: true, deviceScaleFactor: 1 });
  const page = await context.newPage(); page.on('pageerror', e => errors.push(`${w} ${page.url()}: ${e.message}`));
  const bad = [], fieldsSmall = [], targets = new Map(), scrollers = new Set();
  for (const p of [...pages, '__login']) {
    let r;
    if (p === '__login') { await context.clearCookies(); r = await page.goto('/Auth/Login'); }
    else r = await page.goto(p).catch(() => null);
    if (!r || r.status() !== 200) { bad.push(`${p}: status ${r && r.status()}`); continue; }
    await page.waitForLoadState('networkidle').catch(() => {});
    if (mode === 'nophone') await page.evaluate(() => document.querySelector('link[href*="phone.css"]')?.remove());
    await page.waitForTimeout(300);
    const m = await page.evaluate(measure);
    if (m.wide.length || m.cut.length) bad.push(`${p}: ${[...m.wide, ...m.cut.map(c => 'cut ' + c)].join(', ')}`);
    if (m.menu !== null && m.menu !== (w < 768)) bad.push(`${p}: menu button ${m.menu ? 'shown' : 'hidden'}`);
    for (const b of m.boxes) scrollers.add(`${p} ${b}`);
    if (m.fields.length) fieldsSmall.push(`${p}: ${m.fields.join(', ')}`);
    for (const s of m.small) targets.set(s.split(':')[0], (targets.get(s.split(':')[0]) || []).concat(p + ' ' + s.split(':')[1]));
    const name = p === '__login' ? '/Auth/Login' : p;
    if (shotPages.includes(name) || name === '/Auth/Login') {
      await page.screenshot({ path: `${out}/${w}${name.replace(/[^\w=.-]+/g, '_')}.png` });
      if (name === '/' && w <= 507) {   // the menu of the phone, opened
        await page.click('#topnav-toggle'); await page.waitForTimeout(200);
        await page.screenshot({ path: `${out}/${w}_menu.png` });
        await page.click('#topnav-toggle');
      }
    }
  }
  check(bad.length === 0, `${w} px: no page wider than the screen, nothing cut off (${pages.length + 1} pages)`, bad.slice(0, 8).join(' | '));
  if (scrollers.size) console.log(`  info ${w} px: scroll sideways inside their own box: ${[...scrollers].join(' | ')}`);
  if (w === 390 || w === 360) check(fieldsSmall.length === 0, `${w} px: every field at least 16 px`, fieldsSmall.slice(0, 5).join(' | '));
  if (w === 390 || w === 768) {
    const list = [...targets.entries()].map(([k, v]) => `${k} ${v[0]} (${v.length}x)`);
    check(list.length === 0, `${w} px, touch: buttons and links at least 44 px`, list.slice(0, 15).join(' | '));
  }
  await browser.close();
}
check(errors.length === 0, 'no script errors', [...new Set(errors)].slice(0, 5).join(' | '));
process.exit(failures ? 1 : 0);
