// t-shell.mjs <port>: the frame of the pages (the layout) as Admin, Manager, Viewer and Staff, and for a visitor who is
// not signed in (#65 step 8). Per role: every page the role reaches opens without a script error or a console error;
// the language switch from a page of the frame, a Razor page and the user guide that Node renders (#65 step 8f), comes
// back to the same address; the page has the app's name, the mark and icons that answer;
// the guide's frame shows its #phone-app part, every request it makes under /guide/ answers
// 200 (none fails without an answer), and no request leaves the app's address (Node serves the guide's files since 8f);
// the theme from the toggle is kept over a reload; the install window opens from the user menu; the scan window and the
// item window open from the dashboard, and the scan window opens by itself on /?scan=1 (the app's scan shortcut); there
// is no update link; the page values the scripts read (APP_TZ, canManage, modules, costCurrency) are those of the role
// and the stored settings on /Inventory, and only APP_TZ is set on /Public; Admin and Manager add a client with the
// frame's token and delete it again; at the end a sign-out with a wrong token gets 400 and one with the frame's token
// signs out. Not signed in: the sign-in, reset-password, public and offline pages open without errors; the
// forgot-password address leads to the sign-in page while email is off; the sign-in page keeps its address over the
// language switch both ways and sets the chosen theme; the sign-in and public pages set only APP_TZ. Fails on any
// answer 400 of the app as well, but the one asked for. Last, as Admin with the Reports module switched off on the Settings page
// (#65 step 9): no link to the reports in the frame, on the dashboard, beside a location or in the maintenance settings, their
// page and files an empty 404 to a script; opened in the browser, that page and an address without a page show the page "not found" (#170), also
// through the service worker; not signed in the browser shows its own error page. Switched on again, all of it is back. The settings
// and items it changes are put back at the end.
import { open, launch, ok, openMenu, out, summary, dbFile, WAIT_MS } from './lib.mjs';
import { DatabaseSync } from 'node:sqlite';

const port = +process.argv[2], base = `http://localhost:${port}`;
const db = (sql, ...args) => {
  const d = new DatabaseSync(dbFile(port), { timeout: 20000 });
  try { return d.prepare(sql).all(...args); } finally { d.close(); }
};
// The public page on with every item on it, and a currency that only comes through as it is when the page writes it as
// JSON; the stored settings and the items that were not public come back at the end
const CURRENCY = 'CHF <&+"\'>', stored = key => db('select Value from AppSettings where Key=?', key)[0]?.Value;
const setting = (key, value) => value === undefined ? db('delete from AppSettings where Key=?', key)
  : db("insert or replace into AppSettings(Key,Value,UpdatedAt) values(?,?,'2026-01-01 00:00:00')", key, value);
const old = { public: stored('public.view.enabled'), currency: stored('module.cost.currency'),
  hidden: db('select Id from InventoryItems where IsPublic=0').map(r => r.Id) };
setting('public.view.enabled', 'true'); db('update InventoryItems set IsPublic=1');
setting('module.cost.currency', CURRENCY);
const MODULES = { sds: false, cost: false, forecast: false, webhooks: false, api: false, kits: false, jobs: false, numbers: false,
  maintenance: false, email: false, lookup: true, reports: true, labels: true, search: true };      // the key and the default of each module (ModuleRegistry)

// Script errors, console errors (but the blocked way out of the test browser, and the refusal a step asks for while
// w.refused holds its status) and answers 400 of every page of a context
function watch(context, w) {
  context.on('page', page => {
    page.on('pageerror', e => w.errors.push(`${w.at}: ${e.message}`));
    page.on('console', m => {
      if (m.type() !== 'error' || /ERR_(PROXY|TUNNEL|INTERNET|CONNECTION)/.test(m.text())) return;
      if (!(w.refused && m.text().includes(`status of ${w.refused}`))) w.errors.push(`${w.at}: console: ${m.text()}`);
    });
  });
  context.on('response', r => {
    if (r.status() === 400 && r.url().startsWith(base) && w.refused !== 400) w.errors.push(`${w.at}: 400 ${r.request().method()} ${r.url()}`);
  });
}

// The values of the page that the scripts read (the app-config block, set by app-config.js)
const pageValues = page => page.evaluate(() => ({ tz: window.APP_TZ, canManage: window.canManage, modules: window.modules,
  currency: window.costCurrency, signedInOnly: ['canManage', 'modules', 'costCurrency'].filter(k => k in window) }));
// The stored display time zone, and the modules that are on, as the app reads them (ModuleSwitch.IsOn)
const storedZone = () => db("select Value from AppSettings where Key='general.timezone'")[0]?.Value ?? '';
const storedModules = () => Object.fromEntries(Object.entries(MODULES).map(([key, onByDefault]) => {
  const stored = db('select Value from AppSettings where Key=?', `module.${key}.enabled`)[0]?.Value;
  return [key, onByDefault ? stored !== 'false' : stored === 'true'];
}));

// Opens each address and returns those that did not answer 200 at that address
async function tour(page, w, urls) {
  const wrong = [];
  for (const u of urls) {
    w.at = u;
    const r = await page.goto(u);
    await page.waitForLoadState('load'); await page.waitForTimeout(300);
    const at = new URL(page.url()); if (r?.status() !== 200 || at.pathname + at.search + at.hash !== u) wrong.push(`${u}: ${r?.status()} ${at.pathname}`);
  }
  return wrong;
}

const shown = (page, selector) => page.locator(selector).waitFor({ state: 'visible', timeout: WAIT_MS }).then(() => true, () => false);

// The language link of the page or of the user menu; returns the address and the language it leads to
async function switchLanguage(page, code) {
  if (!await page.locator(`a[hreflang=${code}]`).first().isVisible() && await page.locator('header .dropdown-toggle').count())
    await openMenu(page);
  await Promise.all([page.waitForNavigation(), page.locator(`a[hreflang=${code}]`).filter({ visible: true }).first().click()]);
  const at = new URL(page.url());
  return { address: at.pathname + at.search, lang: await page.evaluate(() => document.documentElement.lang) };
}

async function signedIn(role, name) {
  const w = { at: 'sign-in', errors: [] };
  db("update Users set Role=? where Username='testadmin'", role);
  let browser;
  try {
    const opened = await open(port, { locale: 'de-DE', onContext: c => watch(c, w) }); browser = opened.browser;
    const { page } = opened;
    const writes = name === 'Admin' || name === 'Manager';
    const urls = ['/', '/Inventory', '/Clients', '/UserGuide', '/Public', '/?scan=1',
      ...(name === 'Staff' ? [] : ['/Reports', '/Settings']), ...(name === 'Viewer' ? [] : ['/Terminal'])];
    const wrong = await tour(page, w, urls);
    ok(!wrong.length, `${name}: every page opens`, wrong.join(' | '));
    // The name and the mark, and the icons of the tab and of the home screen by their versioned addresses
    await page.goto('/');
    const brand = await page.evaluate(async () => ({ title: document.title, bar: document.querySelector('.topnav-brand').innerText.trim(),
      mark: document.querySelector('.topnav-brand svg').getBoundingClientRect().width,
      icons: await Promise.all([...document.querySelectorAll('link[rel~=icon], link[rel=apple-touch-icon]')].map(async l => {
        const r = await fetch(l.href); return `${r.status} ${r.headers.get('content-type')} ${l.getAttribute('href').replace(/=.+/, '')}`; })) }));
    ok(brand.title.endsWith('ItemLogistics') && brand.bar === 'ItemLogistics' && brand.mark === 42 && brand.icons.length === 3
      && brand.icons.every(i => /^200 image\/\S+ \/\S+\?v$/.test(i)), `${name}: the name, the mark and the icons`, brand);

    w.at = 'page values'; await page.goto('/Inventory');
    const values = await pageValues(page), zone = storedZone(), modules = storedModules();
    ok(values.tz === zone && values.canManage === writes && values.currency === CURRENCY
      && JSON.stringify(values.modules) === JSON.stringify(modules),
      `${name}: the page values are the role's and the stored settings`, { values, zone, modules });
    await page.goto('/Public');
    const pub = await pageValues(page);
    ok(pub.tz === zone && !pub.signedInOnly.length, `${name}: the public page sets only the time zone`, pub);

    w.at = 'user guide'; await page.goto('/UserGuide#phone-app');
    ok((await page.getAttribute('.user-guide-frame', 'src')).endsWith('/guide/index.html#phone-app'), `${name}: a link to a part of the guide opens it`);
    // The first visit's frame settles first, so none of its requests is cut off by the next visit and counted there.
    // A request that fails without an answer (a reset connection) gets requestfailed and no response: it counts too
    await page.waitForLoadState('networkidle').catch(() => {});
    const asked = [], answered = [], failed = [];
    const onRequest = r => asked.push(r.url()), onResponse = r => answered.push({ url: r.url(), status: r.status() });
    const onFailed = r => failed.push({ url: r.url(), error: r.failure()?.errorText ?? 'failed' });
    page.on('request', onRequest); page.on('response', onResponse); page.on('requestfailed', onFailed);
    await page.goto('/UserGuide');
    const part = await page.frameLocator('.user-guide-frame').locator('#phone-app').waitFor({ state: 'attached', timeout: WAIT_MS }).then(() => true, () => false);
    await page.waitForLoadState('networkidle').catch(() => {});
    page.off('request', onRequest); page.off('response', onResponse); page.off('requestfailed', onFailed);
    const inGuide = u => new URL(u).pathname.startsWith('/guide/');
    const guideAsked = asked.filter(inGuide), files = answered.filter(a => inGuide(a.url));
    const away = asked.filter(u => !u.startsWith(`${base}/`)), lost = failed.filter(f => inGuide(f.url));
    ok(part && files.length >= 5 && files.length === guideAsked.length && files.every(a => a.status === 200) && !lost.length && !away.length,
      `${name}: the guide's frame shows #phone-app, every file it asks of the app answers 200, nothing from elsewhere`,
      { part, files: files.filter(a => a.status !== 200).concat(files.length < 5 ? files : []), asked: guideAsked.length, lost, away });
    w.at = 'public'; await page.goto('/Public');
    ok(/\d/.test(await page.innerText('#pub-range')), `${name}: the public page shows its range`, await page.innerText('#pub-range'));
    w.at = 'dashboard'; await page.goto('/');
    ok(await page.waitForFunction(() => ['avail-results', 'avail-empty'].some(id => !document.getElementById(id).classList.contains('d-none')),
      null, { timeout: WAIT_MS }).then(() => true, () => false), `${name}: the dashboard loads the items to check out`);
    ok(!await page.locator(':is(#topnav, #menuModal) a[target=_blank]').count(), `${name}: no update link`);
    await page.locator('#topnav [onclick^="quickScan"], #phone-bar [onclick^="quickScan"]').filter({ visible: true }).first().click();
    ok(await shown(page, '#scannerModal'), `${name}: the scan window opens from the dashboard`);
    w.at = 'scan shortcut'; await page.goto('/?scan=1');
    ok(await shown(page, '#scannerModal'), `${name}: the scan window opens by itself on /?scan=1`);
    await page.goto('/');
    const item = page.locator('button[onclick^="openItemModal("], tr[onclick^="openItemModal("]').filter({ visible: true }).first();
    if (await item.count()) await item.click(); else await page.evaluate(() => openItemModal(1));
    ok(await shown(page, '#itemDetailModal'), `${name}: the item window opens from the dashboard`);

    w.at = 'theme'; await page.goto('/Inventory');
    const before = await page.evaluate(() => document.documentElement.getAttribute('data-bs-theme') || 'light');
    await openMenu(page); await page.click('#theme-toggle'); await page.reload();
    const after = await page.evaluate(() => document.documentElement.getAttribute('data-bs-theme'));
    ok(after === (before === 'dark' ? 'light' : 'dark'), `${name}: the theme is kept over a reload`, `${before} -> ${after}`);
    await openMenu(page); await page.click('#theme-toggle');

    w.at = 'install'; await openMenu(page); await page.click('#install-app-entry button');
    ok(await shown(page, '#installAppModal'), `${name}: the install window opens from the user menu`);

    w.at = 'language'; await page.goto('/Clients?q=zz');
    const en = await switchLanguage(page, 'en'), de = await switchLanguage(page, 'de');
    ok(en.address === '/Clients?q=zz' && en.lang === 'en' && de.address === '/Clients?q=zz' && de.lang === 'de',
      `${name}: the language switch comes back to the same address`, [en, de]);
    await page.goto('/UserGuide?q=zz');
    const guideEn = await switchLanguage(page, 'en'), guideDe = await switchLanguage(page, 'de');
    ok(guideEn.address === '/UserGuide?q=zz' && guideEn.lang === 'en' && guideDe.address === '/UserGuide?q=zz' && guideDe.lang === 'de',
      `${name}: the language switch from a page Node renders comes back to the same address`, [guideEn, guideDe]);

    w.at = 'clients'; const first = `Shell ${name} ${Date.now()}`;
    if (writes) {
      await page.goto('/Clients'); await page.evaluate(() => openClientEdit(null)); await page.fill('#edit-firstname', first);
      await Promise.all([page.waitForNavigation(), page.click('#btn-save-client')]);
      const id = db('select Id from Clients where FirstName=?', first)[0]?.Id;
      ok(id !== undefined, `${name}: a client added with the token of the frame`);
      if (id !== undefined) {
        await page.evaluate(([id, first]) => confirmDeleteClient(id, first), [id, first]); await page.waitForTimeout(400);
        await Promise.all([page.waitForEvent('load'), page.click('button[onclick="deleteClient()"]')]);    // not the new address before it, which counts as a navigation too
        ok(!db('select Id from Clients where Id=?', id).length, `${name}: the client deleted again`);
      }
    }

    // A route every role may use: a wrong token is refused before anything, the frame's token signs out
    w.at = 'sign-out'; await page.goto('/Inventory'); w.refused = 400;     // the browser logs the refusal it asked for
    const signOut = token => page.evaluate(token => fetch('/Auth/Logout', { method: 'POST', body: '',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', RequestVerificationToken: token ?? document.getElementById('af-token').value } })
      .then(r => ({ status: r.status, path: new URL(r.url).pathname })), token);
    const refused = await signOut('A'.repeat(86));
    w.refused = false;
    const stays = new URL((await page.goto('/Inventory')).url()).pathname;
    ok(refused.status === 400 && stays === '/Inventory', `${name}: a sign-out with a wrong token is refused`, { refused, stays });
    const out = await signOut(null), gone = new URL((await page.goto('/Inventory')).url()).pathname;
    ok(out.status === 200 && out.path === '/Auth/Login' && gone === '/Auth/Login', `${name}: the frame's token signs out`, { out, gone });
  } catch (e) {
    ok(false, `${name}: the run went through`, `at ${w.at}: ${e.message.split('\n')[0]}`);
  } finally {
    await browser?.close();
  }
  ok(!w.errors.length, `${name}: no script errors, console errors or answers 400`, w.errors.join(' | '));
}

// The switch of a module on Settings > Modules, as an Admin uses it; true once it is stored
async function toggleReports(page, on) {
  await page.goto('/Settings?tab=modules');
  const form = page.locator('form[action="/Settings?handler=ToggleModule"]').filter({ has: page.locator('input[value="reports"]') });
  await Promise.all([page.waitForNavigation(), form.locator('input[type=checkbox], button').first().click()]);
  return storedModules().reports === on;
}

// The page "not found" in the frame, in German: an address without a page, and the Reports page while its module is off
async function notFound(page, w) {
  w.refused = 404;     // the browser logs each page that answers 404
  const seen = async url => { w.at = url; const answer = await page.goto(url); return { status: answer.status(), menu: await page.locator('#topnav a[href="/Inventory"]').count() > 0,
    text: await page.innerText('#page-not-found'), title: await page.title(), cat: await page.locator('#page-not-found .brand-mark').count(), modules: await page.locator('#page-not-found a[href="/Settings?tab=modules"]').count() }; };
  const none = await seen('/gibt/es/nicht?a=1');
  ok(none.status === 404 && none.menu && none.title.startsWith('Seite nicht gefunden') && none.title.endsWith('ItemLogistics')
    && none.text.includes('Unter dieser Adresse gibt es keine Seite.') && none.text.includes('Hier ist nur die Katze.') && none.cat === 1 && !none.modules,
    'not found: a page of our own with the menu, in German', none);
  await page.screenshot({ path: `${out(port)}not-found.png` });
  const en = await switchLanguage(page, 'en'), title = await page.title(), de = await switchLanguage(page, 'de');
  ok(en.address === '/gibt/es/nicht?a=1' && en.lang === 'en' && title.startsWith('Page not found') && de.address === en.address && de.lang === 'de',
    'not found: the language switch comes back to the address', [en, title, de]);
  // A reload goes through the service worker, which has taken over the page by then
  await page.waitForFunction(() => navigator.serviceWorker.controller); await page.reload();
  ok(await page.locator('#page-not-found').count() === 1, 'not found: the same page through the service worker');
  const off = await seen('/Reports?tab=activity');
  ok(off.status === 404 && off.menu && off.text.includes('Das Modul „Berichte“ ist deaktiviert.') && !off.text.includes('Katze') && off.modules === 1, 'reports off: its page says that the module is off', off);
  await page.screenshot({ path: `${out(port)}module-off.png` });
  await Promise.all([page.waitForNavigation(), page.click('#page-not-found a[href="/Settings?tab=modules"]')]);
  ok(await page.locator('form[action="/Settings?handler=ToggleModule"]').count() > 0, 'reports off: the link leads to the modules');
  await page.goto('/gibt/es/nicht'); await Promise.all([page.waitForNavigation(), page.click('#page-not-found a[href="/"]')]);
  ok(new URL(page.url()).pathname === '/', 'not found: the button leads to the dashboard');
  w.refused = false;
}

async function reportsOff() {
  const w = { at: 'sign-in', errors: [] }, old = stored('module.reports.enabled');
  let browser;
  // The links to the reports a page shows, and what the page and one of its files answer
  const links = async (page, url) => { w.at = url; await page.goto(url); return page.locator('a[href^="/Reports"]').count(); };
  const answers = page => page.evaluate(() => Promise.all(['/Reports', '/Reports?tab=activity', '/reports/index', '/Reports?handler=ExportCsv']
    .map(u => fetch(u).then(async r => `${r.status} ${(await r.text()).length > 0}`))));
  const PAGES = ['/', '/Inventory', '/Settings?tab=locations', '/Settings?tab=modules&section=maintenance'];
  const counts = async page => { const all = []; for (const u of PAGES) all.push(await links(page, u)); return all; };
  const place = db("insert into Locations(Name) values('Shell place') returning Id")[0].Id, maintenance = stored('module.maintenance.enabled');
  try {
    setting('module.maintenance.enabled', 'true');
    const opened = await open(port, { locale: 'de-DE', onContext: c => watch(c, w) }); browser = opened.browser;
    const { page } = opened;
    const places = db('select count(*) as n from Locations')[0].n, on = [6, 2, 2 + places, 3];
    const before = await counts(page);
    ok(JSON.stringify(before) === JSON.stringify(on), 'reports on: the links to them are there', { before, on });
    ok(await toggleReports(page, false), 'reports: switched off on the Settings page');
    const without = await counts(page);
    ok(without.every(n => n === 0), 'reports off: no page links to them', without);
    await page.goto('/');
    ok(await page.locator('.il-sums > *').count() === 4 && await page.locator('.il-sums a[href^="/Inventory?state="]').count() === 2, 'reports off: the figures of the dashboard stay, their links lead to the inventory');
    await page.goto('/Settings?tab=locations');
    ok(await page.locator('#locs-tbody tr').count() === places, 'reports off: the locations are still listed');
    w.at = 'reports off'; w.refused = 404;     // the browser logs the refusals it asked for
    const off = await answers(page);
    w.refused = false;
    ok(off.every(a => a === '404 false'), 'reports off: the page and its files are an empty 404 to a script', off);
    await notFound(page, w);
    ok(await toggleReports(page, true), 'reports: switched on again');
    const after = await counts(page), back = await answers(page);
    ok(JSON.stringify(after) === JSON.stringify(on) && back.every(a => a === '200 true'), 'reports on again: the links, the page and its files are back', { after, back });
  } catch (e) {
    ok(false, 'reports off: the run went through', `at ${w.at}: ${e.message.split('\n')[0]}`);
  } finally {
    await browser?.close();
    setting('module.reports.enabled', old); setting('module.maintenance.enabled', maintenance); db('delete from Locations where Id=?', place);
  }
  ok(!w.errors.length, 'reports off: no script errors, console errors or answers 400', w.errors.join(' | '));
}

async function anonymous() {
  const w = { at: 'start', errors: [] };
  const browser = await launch();
  try {
    const context = await browser.newContext({ baseURL: base, locale: 'de-DE' }); watch(context, w);
    const page = await context.newPage();
    const wrong = await tour(page, w, ['/Auth/Login', '/Auth/ResetPassword', '/Public', '/Offline']);
    ok(!wrong.length, 'not signed in: every page opens', wrong.join(' | '));
    w.at = 'forgot'; const forgot = await page.goto('/Auth/ForgotPassword');
    ok(forgot?.status() === 200 && new URL(page.url()).pathname === '/Auth/Login',
      'not signed in: the forgot-password address leads to the sign-in page while email is off', page.url());

    w.at = 'language'; await page.goto('/Auth/Login?ReturnUrl=%2FClients');
    const en = await switchLanguage(page, 'en'), de = await switchLanguage(page, 'de');
    ok(en.address === '/Auth/Login?ReturnUrl=%2FClients' && en.lang === 'en' &&
      de.address === '/Auth/Login?ReturnUrl=%2FClients' && de.lang === 'de',
      'not signed in: the language switch comes back to the sign-in page', [en, de]);

    w.at = 'theme'; await page.evaluate(() => localStorage.setItem('it-theme', 'dark')); await page.reload();
    ok(await page.evaluate(() => document.documentElement.getAttribute('data-bs-theme')) === 'dark', 'not signed in: the chosen theme is set');

    w.at = 'page values';
    for (const u of ['/Auth/Login', '/Public']) {
      await page.goto(u); const values = await pageValues(page), zone = storedZone();
      ok(values.tz === zone && !values.signedInOnly.length, `not signed in: ${u} sets only the time zone`, { values, zone });
    }
    // The last step: the console message comes after goto has failed, so it stays expected until the browser is closed
    w.at = 'not found'; w.refused = 404;
    const own = await page.goto('/gibt/es/nicht').then(async () => (await page.content()).length, e => e.message);
    ok(String(own).includes('ERR_HTTP_RESPONSE_CODE_FAILURE'), 'not signed in: an address without a page tells nothing, the browser shows its own page', own);
  } catch (e) {
    ok(false, 'not signed in: the run went through', `at ${w.at}: ${e.message.split('\n')[0]}`);
  } finally {
    await browser.close();
  }
  ok(!w.errors.length, 'not signed in: no script errors, console errors or answers 400', w.errors.join(' | '));
}

try {
  await anonymous();
  for (const [role, name] of [[0, 'Admin'], [1, 'Manager'], [2, 'Viewer'], [3, 'Staff']]) await signedIn(role, name);
  db("update Users set Role=0 where Username='testadmin'");
  await reportsOff();
} finally {
  db("update Users set Role=0 where Username='testadmin'");
  setting('public.view.enabled', old.public); setting('module.cost.currency', old.currency);
  db('update InventoryItems set IsPublic=0 where Id in (select value from json_each(?))', JSON.stringify(old.hidden));
}
summary();
