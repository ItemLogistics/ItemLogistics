// t-errs.mjs <port>: a tour of the app as Admin, Manager, Viewer and Staff, on a desktop and on a phone (Pixel 7 in
// Chromium): the sign-in, every page and settings tab the role can reach, the item window and the scan window, then a
// sample of the changing actions the role may do, by real clicks (#47, #65 step 5d). Fails on any script error, and on
// any answer 400 of the app from the sign-in on (a changing request without the token of its sign-in, or with a wrong
// one, answers 400; the sign-in form POST carries the anonymous token inv_csrf).
// The actions: the language switch (all), a check-out and check-in in the item window (Admin, Manager), a booking in
// the Terminal's list, checked in again afterwards (Admin, Manager, Staff), saving the time zone as it is (Admin), a new
// tag (Admin, Manager), a password change with a wrong current password (Viewer), and signing out (all). The names of
// the bookings and tags carry the time of the run, so the test can run again on the same data.
// The setting that shows Reports > Kit Reconciliation is on during the test (kits is on in the demo data), so that its
// tab is on the tour, and is put back at the end.
// As Admin on the desktop also the searches of the two label sheets (Reports > Barcodes), each remembered on its own.
// There too the window of a kit to reconcile: signed out it leads to the sign-in, any other failure says that the kit could
// not be loaded.
// Console errors are listed for information; the failed load of /Activity (404) is expected.
import { open, openMenu, ok, summary, dbFile, session, apiPost, WAIT_MS } from './lib.mjs';
import { DatabaseSync } from 'node:sqlite';
import { createRequire } from 'node:module';
const { devices } = createRequire(import.meta.url)('playwright-core');

const port = +process.argv[2];
const db = (sql, ...args) => {
  const d = new DatabaseSync(dbFile(port), { timeout: 20000 });
  try { return d.prepare(sql).all(...args); } finally { d.close(); }
};
// The check-outs of "who" that are still out, and those checked in again
const outRecords = who => db('select Id from CheckoutRecords where CheckedOutBy=? and CheckedInAt is null', who).map(r => r.Id);
const stillOut = who => db('select count(*) n from CheckoutRecords where CheckedOutBy=? and CheckedInAt is null', who)[0].n;
const checkedIn = who => db('select count(*) n from CheckoutRecords where CheckedOutBy=? and CheckedInAt is not null', who)[0].n;

const settingsTabs = ['account', 'general', 'users', 'network', 'certificates', 'publicview', 'database', 'notifications', 'modules',
  'categories', 'tags', 'locations', 'vendors', 'about', 'security', 'api'].map(t => '/Settings?tab=' + t);
const reportTabs = ['stock', 'checkout', 'lost', 'inventory', 'kits', 'reconcile', 'expiry', 'barcodes', 'activity', 'valuation',
  'forecast', 'maintenance', 'jobs'].map(t => '/Reports?tab=' + t);
const urls = ['/', '/Inventory', '/Inventory?open=1', '/Clients', '/Clients?open=1', '/Terminal', '/public', '/Activity',
  '/Reports', '/Reports?tab=barcodes&show=locations', ...reportTabs, ...settingsTabs];

const roles = [[0, 'Admin'], [1, 'Manager'], [2, 'Viewer'], [3, 'Staff']];
const views = {
  desktop: { locale: 'de-DE' },
  phone: { ...devices['Pixel 7'], locale: 'de-DE' },
};
const mayBook = role => role !== 'Viewer';             // BOOK_LIST_ROLES in server/src/pages/layout/flags.ts
const mayWrite = role => role === 'Admin' || role === 'Manager';

// watch(w, context, base, label): collects the script errors of every page of the browser context and every answer 400
// of the app to any request of it, into w. Called by open() before the sign-in page is loaded, so the sign-in is watched
// too. "at" is the step the tour is on, for the report.
function watch(w, context, base, label) {
  context.on('page', page => {
    page.on('pageerror', e => {
      const k = w.at + ' ' + e.message + ' @ ' + ((e.stack || '').split('\n')[1] || '').trim();
      if (!w.seen.has(k)) { w.seen.add(k); w.errors++; console.log('    ', label, k); }
    });
    page.on('console', m => {
      if (m.type() !== 'error' || /ERR_(PROXY|TUNNEL|INTERNET|CONNECTION)/.test(m.text())) return;
      const k = w.at + ' console: ' + m.text() + ' ' + m.location().url;
      if (!w.seen.has(k)) { w.seen.add(k); console.log('     console', label, k); }
    });
  });
  context.on('response', r => {
    if (r.status() !== 400 || new URL(r.url()).origin !== base) return;
    const q = r.request(), line = `${q.method()} ${r.url().slice(base.length)} at ${w.at}`;
    w.bad.push(r.text().then(b => line + (b ? ': ' + b.slice(0, 120) : ' (no body)'), () => line));
  });
}

// visible(page, selector): the first element of the selector that is shown, or null.
async function visible(page, selector) {
  const l = page.locator(selector).filter({ visible: true }).first();
  return await l.count() ? l : null;
}

// In the user menu, or the menu of the phone bar, if it is not shown on the page itself (the Terminal shows both on the page).
async function inUserMenu(page, selector) {
  let l = await visible(page, selector);
  if (!l && await page.locator('#user-menu').count()) { await openMenu(page); l = await visible(page, selector); }
  return l;
}

async function tour(page, w) {
  const done = new Set(); w.reconcile = false;
  for (const u of urls) {
    w.at = u; await page.goto(u).catch(() => {});
    const p = page.url().replace(/^https?:\/\/[^/]+/, ''); done.add(p); await page.waitForTimeout(250);
    if (p === '/Reports?tab=reconcile') w.reconcile = await page.evaluate(() => typeof openReconcile === 'function');
    if (p.startsWith('/Inventory') && !u.includes('open')) {
      await page.evaluate(() => typeof openItemModal === 'function' && openItemModal(2)).catch(() => {}); await page.waitForTimeout(500);
    }
  }
  await page.goto('/Inventory'); w.at = 'scan window';
  await page.evaluate(() => window.openScannerModal && openScannerModal()).catch(() => {}); await page.waitForTimeout(500);
  return done.size;
}

// The searches of the item labels and of the location labels: neither fills the field of the other sheet, and each is
// there again when its sheet opens the next time. Returns what the field held on each visit.
async function labelSearches(page) {
  const field = page.locator('#f-bc-q'), held = [];
  const visit = async (sheet, search) => {
    await page.goto('/Reports?tab=barcodes' + sheet); held.push(await field.inputValue());
    if (!search) return;
    await field.fill(search);      // remembered a moment after the last key
    await page.waitForFunction(s => Object.values(sessionStorage).some(v => v.includes(s)), search, { timeout: WAIT_MS });
  };
  await visit('', 'NB-14'); await visit('&show=locations', 'Workb'); await visit(''); await visit('&show=locations');
  return held;
}

// The window of a kit that waits for its count, a kit of its own added for it: what it shows as it should be, signed out,
// and when the server answers with an error. That answer is set in the page: the service worker may ask in the page's place,
// and page.route does not see its requests.
async function reconcileWindow(page) {
  const [kit, part] = ['KIT-WORK', 'PC-6A-3'].map(sku => db('select Id from InventoryItems where SKU=?', sku)[0].Id);
  const [{ Id: id }] = db(`insert into KitCheckouts(KitItemId,CheckedOutBy,Quantity,CheckedOutAt,CheckedInAt,IsLost,NeedsReconciliation)
    values(?,'Errs',1,'2026-01-01 00:00:00','2026-01-02 00:00:00',0,1) returning Id`, kit);
  db('insert into KitConsumableAllocations(KitCheckoutId,ConsumableItemId,AllocatedQuantity,UsedQuantity) values(?,?,2,0)', id, part);
  const error = page.locator('#rec-error');
  const click = () => page.click(`button[onclick="openReconcile(${id})"]`);
  const failed = async () => {
    await error.waitFor({ state: 'visible' });
    return [await error.evaluate(e => e.firstChild.textContent), await error.locator('a').evaluateAll(links => links.map(a => a.getAttribute('href')).join())];
  };
  try {
    await page.goto('/Reports?tab=reconcile'); await click(); await page.locator('#rec-lines .rec-input').waitFor({ state: 'visible' });
    const lines = await page.locator('#rec-lines .rec-input').count();
    await page.reload(); const cookies = await page.context().cookies();
    await page.context().clearCookies(); await click();
    const out = await failed(); await page.context().addCookies(cookies);
    await page.reload(); await page.evaluate(() => { window.fetch = async () => new Response('no kit', { status: 500 }); }); await click();
    return { lines, out, broken: await failed() };
  } finally {
    db('delete from KitConsumableAllocations where KitCheckoutId=?', id); db('delete from KitCheckouts where Id=?', id);
  }
}

// The language link of the page or the user menu, to English and back to German: a GET that sets the language cookie.
async function switchLanguage(page, code) {
  const link = await inUserMenu(page, `a[hreflang=${code}]`);
  if (!link) return 'no link';
  await Promise.all([page.waitForNavigation(), link.click()]);
  return page.evaluate(() => document.documentElement.lang);
}

// The item window of SFP-1G-LX: check one out to "who", then check it in again. Returns how many records of "who" were
// checked out by the first click and checked in by the second.
async function checkOutAndIn(page, who) {
  const itemId = db("select Id from InventoryItems where SKU='SFP-1G-LX'")[0].Id, [out0, in0] = [stillOut(who), checkedIn(who)];
  await page.goto('/Inventory'); await page.waitForTimeout(500);
  await page.evaluate(id => openItemModal(id), itemId); await page.locator('#co-by').waitFor({ state: 'visible' });
  await page.fill('#co-by', who); await page.click('#co-form button[type=submit]');
  const row = page.locator('#active-checkouts-list .il-out', { hasText: who });
  await row.waitFor({ timeout: WAIT_MS }).catch(() => {});
  const out = stillOut(who) - out0;
  if (await row.count()) { await row.locator('button[onclick^="handleCheckIn"]').click(); await row.waitFor({ state: 'detached', timeout: WAIT_MS }).catch(() => {}); }
  const back = checkedIn(who) - in0;
  await page.keyboard.press('Escape');
  return { out, back };
}

// The Terminal's list: SFP-10G-SR typed into the search field, booked out to "who", then checked in again through the
// Terminal's API with the page's token, so no unit stays out. Returns how many records of "who" it checked out and how
// many are still out at the end.
async function bookOnTerminal(page, who) {
  const before = stillOut(who);
  await page.goto('/Terminal'); await page.click('#term-list-btn');
  await page.fill('#term-search-input', 'SFP-10G-SR'); await page.press('#term-search-input', 'Enter');
  await page.locator('#term-list-box [data-i]').first().waitFor({ timeout: WAIT_MS });
  await page.fill('#term-list-box .position-relative > input[type=text]', who);
  await page.locator('#term-list-box .client-list').waitFor(); // its matches, which go when the cursor leaves the field
  await page.evaluate(() => document.activeElement.blur());
  await page.click('#term-list-box [data-act=send]');
  await page.waitForFunction(() => document.querySelectorAll('#term-list-box [data-i]').length === 0, null, { timeout: WAIT_MS }).catch(() => {});
  const booked = stillOut(who) - before, back = [];
  for (const recordId of outRecords(who)) back.push((await apiPost(page, '/api/inventory/checkin', { recordId, notes: null })).status());
  return { booked, back, left: stillOut(who) };
}

// Submits a form of a settings tab by its button and returns the message in the address it leads to.
async function submit(page, button) {
  const failed = await Promise.all([page.waitForNavigation(), page.click(button)]).then(() => '', e => e.message.split('\n')[0]);
  if (failed) return 'failed: ' + failed;
  const q = new URL(page.url()).searchParams;
  return q.has('success') ? 'success' : q.has('error') ? 'error: ' + q.get('error') : 'none';
}

async function saveTimeZone(page) {
  await page.goto('/Settings?tab=general');
  return submit(page, 'form[action*="handler=SaveGeneral"] button[type=submit]');
}

// A new tag through the form of the tags tab. Returns how many tags of that name it added (the name is unique per run).
async function addTag(page, name) {
  name += ' ' + Date.now();
  await page.goto('/Settings?tab=tags');
  await page.click('[data-bs-target="#addTagModal"]'); await page.locator('#addTagModal input[name=name]').waitFor({ state: 'visible' });
  await page.fill('#addTagModal input[name=name]', name);
  await submit(page, '#addTagModal button[type=submit]');
  return db('select count(*) n from Tags where Name=?', name)[0].n;
}

async function wrongPassword(page) {
  await page.goto('/Settings?tab=account');
  await page.fill('input[name=CurrentPassword]', 'Not-The-Password-1');
  await page.fill('input[name=NewPassword]', 'Another-Password-1'); await page.fill('input[name=ConfirmPassword]', 'Another-Password-1');
  return submit(page, 'form[action*="handler=ChangePassword"] button[type=submit]');
}

// Signs out with the button of the page (the Terminal) or of the user menu. Returns where the browser lands and
// whether the sign-in's row has ended.
async function signOut(page, from) {
  await page.goto(from); await page.waitForTimeout(500);
  const token = (await page.context().cookies()).find(c => c.name === 'inv_session')?.value;
  const button = await inUserMenu(page, 'form[action$="/Auth/Logout"] button[type=submit]');
  if (!button) return { at: 'no button' };
  await Promise.all([page.waitForNavigation(), button.click()]);
  return { at: new URL(page.url()).pathname, ended: !!(token && session(dbFile(port), token)?.EndedAt) };
}

// The changing actions the role may do, each checked by what it changed.
async function actions(page, w, label, name, who) {
  const home = name === 'Staff' ? '/Terminal' : '/';
  w.at = 'language'; await page.goto(home);
  const en = await switchLanguage(page, 'en'), de = await switchLanguage(page, 'de');
  ok(en === 'en' && de === 'de', `${label}: the language switch`, `${en}, ${de}`);
  if (mayWrite(name)) {
    w.at = 'item window';
    const r = await checkOutAndIn(page, who);
    ok(r.out === 1 && r.back === 1, `${label}: checked out and in again in the item window`, r);
  }
  if (mayBook(name)) {
    w.at = 'Terminal';
    const r = await bookOnTerminal(page, who + ' T');
    ok(r.booked === 1, `${label}: booked out in the Terminal's list`, r);
    ok(r.left === 0 && r.back.every(s => s === 200), `${label}: the booking checked in again`, r);
  }
  if (name === 'Admin') {
    w.at = 'time zone';
    ok(await saveTimeZone(page) === 'success', `${label}: the time zone saved as it is`);
  }
  if (mayWrite(name)) {
    w.at = 'new tag';
    ok(await addTag(page, who) === 1, `${label}: a new tag`);
  }
  if (name === 'Viewer') {
    w.at = 'password';
    const m = await wrongPassword(page);
    ok(m.startsWith('error'), `${label}: a wrong current password is refused with a message`, m);
  }
  w.at = 'sign-out';
  const s = await signOut(page, home);
  ok(s.at === '/Auth/Login' && s.ended, `${label}: signed out, the sign-in ended`, s);
}

const stamp = Date.now();
async function run(view, role, name) {
  const label = `${name} (${view})`, who = `Errs ${name} ${view} ${stamp}`;
  db('update Users set Role=? where Username=?', role, 'testadmin');
  const w = { at: 'sign-in', errors: 0, bad: [], seen: new Set() };
  let pages = 0, browser;    // taken from the context, so that it is closed even when the sign-in fails
  try {
    const { page } = await open(port, { ...views[view], onContext: c => { browser = c.browser(); watch(w, c, `http://localhost:${port}`, label); } });
    pages = await tour(page, w);
    console.log('     ', label, pages, 'different pages');
    ok(w.reconcile === (name !== 'Staff'), `${label}: the tab of kits to reconcile ${name === 'Staff' ? 'is not reached' : 'opens'}`);
    if (name === 'Admin' && view === 'desktop') {
      w.at = 'label searches';
      const held = await labelSearches(page);
      ok(held.join() === ',,NB-14,Workb', `${label}: item labels and location labels remember a search of their own`, held);
      w.at = 'the kit to reconcile';
      const kit = await reconcileWindow(page);
      ok(kit.lines === 1, `${label}: the window of a kit to reconcile lists what went out`, kit.lines);
      ok(kit.out[0].startsWith('Die Anmeldung ist abgelaufen.') && kit.out[1] === '/Auth/Login?ReturnUrl=%2FReports%3Ftab%3Dreconcile', `${label}: signed out it leads to the sign-in`, kit.out);
      ok(kit.broken.join() === 'Das Kit konnte nicht geladen werden.,', `${label}: another failure says that the kit could not be loaded`, kit.broken);
    }
    await actions(page, w, label, name, who);
  } catch (e) {
    ok(false, `${label}: the tour went through`, `at ${w.at}: ${e.message.split('\n')[0]}`);
  } finally {
    await browser?.close();
  }
  const bad = await Promise.all(w.bad);
  for (const b of bad) console.log('     400', label, b);
  ok(!w.errors, `no script errors as ${label}`, `${w.errors} errors on ${pages} pages`);
  ok(!bad.length, `no answer 400 as ${label}`, bad.join(' | '));
}

const RECONCILE = 'module.kits.reconcile', reconcile = db('select Value from AppSettings where Key=?', RECONCILE)[0]?.Value;
const setReconcile = value => value === undefined ? db('delete from AppSettings where Key=?', RECONCILE)
  : db("insert or replace into AppSettings(Key,Value,UpdatedAt) values(?,?,'2026-01-01 00:00:00')", RECONCILE, value);
try {
  setReconcile('true');
  for (const view of Object.keys(views)) for (const [role, name] of roles) await run(view, role, name);
} finally {
  db('update Users set Role=0 where Username=?', 'testadmin');
  setReconcile(reconcile);
}
summary();
