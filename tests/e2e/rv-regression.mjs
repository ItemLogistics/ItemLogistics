// rv-regression.mjs <port>: sign-in per role (#56): where each role lands and which pages it may open, the cookie inv_session
// with and without "Stay signed in" (#65 step 5: a browser-session cookie, or 400 days), no script or console errors, the label of the checkbox in English and German.
import { open, ok, summary, addUsers, PASS } from './lib.mjs';
const port = +process.argv[2];
const { browser, page: admin } = await open(port);
const base = `http://localhost:${port}`;
const made = await addUsers(admin, [['rv-mgr', 'Manager'], ['rv-view', 'Viewer'], ['rv-staff', 'Staff']]);
ok(made.every(m => m.includes('success=')), 'users made for Manager, Viewer and Staff', made.join(' | '));

async function login(name, { stay = false, returnUrl = '', locale = 'en-US' } = {}) {
  const ctx = await browser.newContext({ baseURL: base, locale });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push('pageerror ' + page.url() + ': ' + e.message));
  page.on('console', m => m.type() === 'error' && errors.push('console ' + page.url() + ': ' + m.text()));
  await page.goto('/Auth/Login' + (returnUrl ? '?returnUrl=' + encodeURIComponent(returnUrl) : ''));
  const label = await page.locator('label[for=stay]').count() ? await page.locator('label[for=stay]').innerText() : '(no checkbox)';
  const checked = await page.locator('#stay').count() ? await page.locator('#stay').isChecked() : null;
  await page.fill('#username', name);
  await page.fill('#password', PASS);
  if (stay) await page.check('#stay');
  const resp = page.waitForResponse(r => r.url().includes('/Auth/Login') && r.request().method() === 'POST');
  await page.click('#login-btn');
  const r = await resp;
  const setCookie = (await r.allHeaders())['set-cookie'] || '';
  await page.waitForURL(u => !u.pathname.startsWith('/Auth/'));
  return { ctx, page, errors, label, checked, setCookie, landed: new URL(page.url()).pathname };
}
const pages = ['/', '/Inventory', '/Clients', '/Terminal', '/Reports', '/Reports?tab=checkout', '/Reports?tab=stock', '/Settings?tab=account', '/Settings?tab=users', '/UserGuide', '/Public'];
// where a page that the role may not open sends it
const elsewhere = { 'rv-view': { '/Terminal': '/' }, 'rv-staff': { '/Reports': '/Terminal', '/Settings': '/Terminal' } };
for (const [n, stay] of [['testadmin', false], ['rv-mgr', false], ['rv-view', false], ['rv-staff', false], ['rv-staff', true]]) {
  const s = await login(n, { stay }), who = `${n}${stay ? ' (stay)' : ''}`;
  const cookie = (await s.ctx.cookies()).find(c => c.name === 'inv_session');
  const wrong = [];
  for (const u of pages) {
    const r = await s.page.goto(u); await s.page.waitForTimeout(300);
    const path = u.split('?')[0], want = elsewhere[n]?.[path] ?? path, got = new URL(s.page.url()).pathname;
    if (got !== want || (r && r.status() !== 200)) wrong.push(`${u}->${got} ${r?.status()}`);
  }
  ok(s.landed === (n === 'rv-staff' ? '/Terminal' : '/'), who + ': lands on ' + (n === 'rv-staff' ? 'the Terminal' : 'the start page'), s.landed);
  ok(s.checked === false && s.label === 'Stay signed in on this device', who + ': "Stay signed in" is offered and off at first', s.label);
  ok(!wrong.length, who + ': every page opens, or sends to where the role belongs', wrong.join(' | '));
  const days = cookie ? (cookie.expires - Date.now() / 1000) / 86400 : null;
  ok(stay ? days > 399 && days < 401 : cookie?.expires === -1, who + (stay ? ': lasting cookie for 400 days' : ': session cookie'), cookie?.expires);
  ok(/httponly/i.test(s.setCookie) && /samesite=lax/i.test(s.setCookie), who + ': cookie httponly, samesite=lax', s.setCookie.replace(/=[^;]{20,}/, '=<…>'));
  if (n !== 'rv-staff') { await s.page.goto('/Reports?tab=nope'); const title = await s.page.title(); ok(title.startsWith('Stock Levels Report'), who + ': an unknown report tab is the stock report', title); }
  ok(!s.errors.length, who + ': no script or console errors', s.errors.slice(0, 6).join(' | '));
  await s.ctx.close();
}
// German label
const de = await browser.newContext({ baseURL: base, locale: 'de-DE' });
const dp = await de.newPage(); await dp.goto('/Auth/Login');
const deLabel = await dp.locator('label[for=stay]').innerText().catch(() => '(none)'), lang = await dp.evaluate(() => document.documentElement.lang);
ok(deLabel === 'Auf diesem Gerät angemeldet bleiben' && lang === 'de', 'German: the label, and html lang de', deLabel + ' | ' + lang);
await browser.close(); summary();
