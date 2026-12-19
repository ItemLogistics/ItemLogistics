// t-stay.mjs <port> <phase>: "Stay signed in" (#52 part A). Phases share state in stay-<port>.json:
//   setup   users, sign-ins with and without "stay", checks a), b)
// The sign-in is the cookie inv_session and its row in the table Sessions (#65 step 5): the cookie of a lasting sign-in
// is set once for 400 days, the server alone keeps the 30 days (renewed on use) and the 8 hours without "stay".
//   after   (after a restart of the app) both sign-ins still count, c)
//   revoke  new password / suspension / role change / admin reset on the server end sign-ins, d)
//   roles   all four roles reach their pages without script errors, e)
import { open, launch, session, ageSession } from './lib.mjs';
import { execFileSync } from 'child_process';
import { readFileSync, writeFileSync, existsSync } from 'fs';
const H = new URL('.', import.meta.url).pathname.replace(/\/$/, '');
const [port, phase, dataArg] = [+process.argv[2], process.argv[3], process.argv[4]];
if (!phase) {
  // No phase given (as suite.sh runs it): all of them, with a restart of the app between setup and after.
  const { readlinkSync, rmSync } = await import('fs');
  const wt = readlinkSync(`/proc/${readFileSync(`${H}/.data/pid-${port}`, 'utf8').trim()}/cwd`).replace(/\/src\/InventoryStore\.App$/, '');
  rmSync(`${H}/.data/stay-${port}.json`, { force: true });
  let rc = 0;
  for (const ph of ['setup', 'after', 'revoke', 'roles']) {
    if (ph === 'after') { execFileSync(`${H}/app.sh`, ['stop', String(port)], { stdio: 'ignore' }); execFileSync(`${H}/app.sh`, ['start', wt, String(port)], { stdio: 'ignore' }); }
    try { execFileSync(process.execPath, [new URL(import.meta.url).pathname, String(port), ph], { stdio: 'inherit' }); } catch { rc = 1; }
  }
  process.exit(rc);
}
const data = dataArg || `${H}/.data/${port}`;
const base = `http://localhost:${port}`, PASS = 'Local-Test-Only-42!';
const stateFile = `${H}/.data/stay-${port}.json`;
const state = existsSync(stateFile) ? JSON.parse(readFileSync(stateFile)) : {};
const dbf = `${data}/${existsSync(`${data}/inventory-dev.db`) ? 'inventory-dev.db' : 'inventory.db'}`;
let failures = 0;
const check = (ok, what, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${what}${extra ? ' — ' + extra : ''}`); if (!ok) { failures++; process.exitCode = 1; } };
const browser = await launch();

const cookieOf = async ctx => (await ctx.cookies()).find(c => c.name === 'inv_session');
async function login(name, stay, password = PASS) {
  const ctx = await browser.newContext({ baseURL: base });
  const page = await ctx.newPage();
  await page.goto('/Auth/Login');
  await page.fill('#username', name);
  await page.fill('#password', password);
  if (stay) await page.check('#stay');
  const answer = page.waitForResponse(r => r.url().includes('/Auth/Login') && r.request().method() === 'POST');
  await page.click('#login-btn');
  if ((await answer).ok()) await page.waitForURL(u => !u.pathname.startsWith('/Auth/'));
  else await page.locator('#login-error:not(.d-none)').waitFor();
  return { ctx, page };
}
// Signed in when an authenticated page answers without sending to the login page.
const toLogin = r => r.status() === 302 && /\/Auth\/Login/.test(r.headers().location || '');
async function signedIn(ctx) {
  const r = await ctx.request.get('/', { maxRedirects: 0 });
  return r.status() < 400 && !toLogin(r);
}
async function withCookies(cookies) {
  const ctx = await browser.newContext({ baseURL: base });
  await ctx.addCookies(cookies);
  return ctx;
}
async function settingsPost(page, handler, fields, tab = 'users') {
  await page.goto('/Settings?tab=' + tab);
  return page.evaluate(async ([handler, fields]) => {
    const body = new URLSearchParams({ ...fields, __RequestVerificationToken: document.querySelector('input[name=__RequestVerificationToken]').value });
    const r = await fetch('/Settings?handler=' + handler, { method: 'POST', body, redirect: 'follow' });
    return r.url + ' ' + r.status;
  }, [handler, fields]);
}
const now = () => Date.now() / 1000;

if (phase === 'setup') {
  const { browser: b0, page } = await open(port);
  for (const [u, role] of [['mgr', 1], ['vic', 2], ['sam', 3], ['pat', 2], ['ola', 2]])
    await settingsPost(page, 'AddUser', { 'Add.Username': u, 'Add.Password': PASS, 'Add.Role': String(role), 'Add.FirstName': u.toUpperCase() });
  await b0.close();
  const { DatabaseSync } = await import('node:sqlite');
  const d = new DatabaseSync(dbf, { readOnly: true });
  state.ids = Object.fromEntries(d.prepare('select Username u, Id i from Users').all().map(r => [r.u, r.i])); d.close();
  check(Object.keys(state.ids).length >= 6, 'users created', JSON.stringify(state.ids));

  // a) without "stay": a session cookie, as before
  const plain = await login('vic', false);
  const c1 = await cookieOf(plain.ctx);
  check(c1 && c1.expires === -1, 'a) unchecked: session cookie', `expires=${c1?.expires}`);
  const r1 = session(dbf, c1.value);
  check(r1?.Persistent === 0, 'a) the sign-in is not lasting on the server either');
  const hours = (r1.ExpiresAt - r1.RenewedAt) / 3.6e6;
  check(Math.abs(hours - 8) < 0.01, 'a) the sign-in lasts 8 h, sliding', `${hours} h`);
  check(await page_has_checkbox(plain.page), 'login page shows the checkbox, unticked by default');

  // b) with "stay": a cookie of 400 days, a sign-in of 30 days on the server
  const stay = await login('pat', true);
  const c2 = await cookieOf(stay.ctx);
  const days = (c2.expires - now()) / 86400;
  check(c2.expires > 0 && Math.abs(days - 400) < 0.01, 'b) checked: persistent cookie of 400 days', `${days.toFixed(4)} days`);
  const r2 = session(dbf, c2.value), sd = new DatabaseSync(dbf, { readOnly: true }), patStamp = sd.prepare("select SecurityStamp s from Users where Username='pat'").get().s; sd.close();
  check(r2?.Persistent === 1 && Math.abs(r2.ExpiresAt - Date.now() - 30 * 864e5) < 60e3 && r2.Stamp === patStamp, 'b) the sign-in lasts 30 days on the server and carries the stamp',
    r2 && `${((r2.ExpiresAt - Date.now()) / 864e5).toFixed(4)} days`);
  // a fresh cookie is not renewed on every request
  const r0 = await stay.ctx.request.get('/', { maxRedirects: 0 });
  check(!(r0.headers()['set-cookie'] || '').includes('inv_session='), 'b) a fresh lasting sign-in is not rewritten on each request');
  // renewed on use: the same sign-in last used 3 days ago is renewed to 30 days from now, on the server only
  ageSession(dbf, c2.value, 72 * 3600e3);
  const r = await stay.ctx.request.get('/', { maxRedirects: 0 });
  const set = r.headers()['set-cookie'] || '', renewed = session(dbf, c2.value);
  const rdays = (renewed.ExpiresAt - Date.now()) / 864e5;
  check(!toLogin(r) && !set.includes('inv_session=') && Math.abs(rdays - 30) < 0.01,
    'b) used after 3 days: renewed to 30 days from now, the cookie not written again', `status ${r.status()}, ${rdays.toFixed(4)} days, was 27`);
  check(renewed.Persistent === 1 && (await cookieOf(stay.ctx)).expires === c2.expires, 'b) the renewed sign-in still lasts, its cookie unchanged');
  // an expired lasting sign-in (unused for 31 days) is not accepted
  const deadLogin = await login('pat', true);
  ageSession(dbf, (await cookieOf(deadLogin.ctx)).value, 31 * 864e5);
  check(!(await signedIn(deadLogin.ctx)), 'b) a sign-in unused for 31 days has ended');
  await deadLogin.ctx.close();
  state.plain = await plain.ctx.cookies(); state.stay = await stay.ctx.cookies();
  writeFileSync(stateFile, JSON.stringify(state));
}

async function page_has_checkbox(page) {
  const ctx = await browser.newContext({ baseURL: base, locale: 'en-US' }); const p = await ctx.newPage(); await p.goto('/Auth/Login');
  const de = await browser.newContext({ baseURL: base, locale: 'de-DE' }); const q = await de.newPage(); await q.goto('/Auth/Login');
  const label = (await p.locator('label[for=stay]').innerText()).trim(), checked = await p.isChecked('#stay');
  const deLabel = (await q.locator('label[for=stay]').innerText()).trim();
  console.log('   label:', JSON.stringify(label), '/ de:', JSON.stringify(deLabel));
  await ctx.close(); await de.close();
  return label === 'Stay signed in on this device' && !checked;
}

if (phase === 'after') {
  // c) after a restart on the same data folder
  check(await signedIn(await withCookies(state.plain)), 'c) after restart: sign-in without "stay" (browser still open) counts');
  check(await signedIn(await withCookies(state.stay)), 'c) after restart: lasting sign-in counts');
}

if (phase === 'revoke') {
  const admin = await login('testadmin', true);
  const id = n => state.ids[n];
  // own new password: this device stays, the other one is signed out
  const vicA = await login('vic', true), vicB = await login('vic', false);
  const res = await settingsPost(vicB.page, 'ChangePassword', { CurrentPassword: PASS, NewPassword: PASS + 'x', ConfirmPassword: PASS + 'x' }, 'account');
  check(res.includes('success') || res.includes('tab=account'), 'd) own password changed', res);
  check(await signedIn(vicB.ctx), 'd) own new password: the device used stays signed in');
  const c = await cookieOf(vicB.ctx);
  check(c.expires === -1, 'd) ... and keeps its kind of cookie (session)');
  const vicA2 = await vicA.ctx.request.get('/', { maxRedirects: 0 });
  check(toLogin(vicA2), 'd) own new password: the other device is signed out on its next request', vicA2.headers().location);
  check(!(await signedIn(vicA.ctx)), 'd) ... and stays signed out');
  // the same for an own lasting sign-in: renewed as lasting
  const olaA = await login('ola', true), olaB = await login('ola', true);
  await settingsPost(olaB.page, 'ChangePassword', { CurrentPassword: PASS, NewPassword: PASS + 'y', ConfirmPassword: PASS + 'y' }, 'account');
  const oc = await cookieOf(olaB.ctx);
  const orow = session(dbf, oc.value);
  check(await signedIn(olaB.ctx) && Math.abs((oc.expires - now()) / 86400 - 400) < 0.01 && orow?.Persistent === 1 && Math.abs(orow.ExpiresAt - Date.now() - 30 * 864e5) < 60e3,
    'd) own new password with "stay": stays signed in, lasting (cookie of 400 days, 30 days on the server)');
  check(!(await signedIn(olaA.ctx)), 'd) ... other lasting device signed out');

  // a password set by an admin
  const patD = await withCookies(state.stay);
  check(await signedIn(patD), 'd) pat signed in (from setup, survived the restart)');
  await settingsPost(admin.page, 'EditUser', { 'Edit.UserId': id('pat'), 'Edit.FirstName': 'PAT', 'Edit.Role': '2', 'Edit.IsActive': 'true', 'Edit.NewPassword': PASS + 'z' });
  check(!(await signedIn(patD)), 'd) password set by an admin: signed out');
  check(await signedIn(admin.ctx), 'd) ... the admin who did it stays signed in');

  // a new name only: stays signed in, the name shown follows
  const mgr = await login('mgr', true);
  await settingsPost(admin.page, 'EditUser', { 'Edit.UserId': id('mgr'), 'Edit.FirstName': 'Maria', 'Edit.Role': '1', 'Edit.IsActive': 'true' });
  await mgr.page.goto('/');
  check(await signedIn(mgr.ctx) && (await mgr.page.content()).includes('Maria'), 'd) new name only: still signed in, new name shown');

  // suspension
  await settingsPost(admin.page, 'ToggleSuspend', { userId: id('mgr'), suspend: 'true' });
  check(!(await signedIn(mgr.ctx)), 'd) suspended: signed out on the next request');
  const again = await login('mgr', true);
  check(!(await signedIn(again.ctx)), 'd) suspended: cannot sign in');
  await settingsPost(admin.page, 'ToggleSuspend', { userId: id('mgr'), suspend: 'false' });
  check(!(await signedIn(mgr.ctx)), 'd) reactivated: the old sign-in does not come back');

  // role change: Staff -> Manager
  const sam = await login('sam', true);
  const before = await sam.ctx.request.get('/Reports', { maxRedirects: 0 });
  await settingsPost(admin.page, 'EditUser', { 'Edit.UserId': id('sam'), 'Edit.FirstName': 'SAM', 'Edit.Role': '1', 'Edit.IsActive': 'true' });
  check(!(await signedIn(sam.ctx)), 'd) role changed: signed out on the next request', `Reports before: ${before.status()}`);
  const sam2 = await login('sam', true);
  const after = await sam2.ctx.request.get('/Reports', { maxRedirects: 0 });
  check(before.status() !== 200 && after.status() === 200, 'd) role takes effect after signing in again', `Reports ${before.status()} -> ${after.status()}`);
  await settingsPost(admin.page, 'EditUser', { 'Edit.UserId': id('sam'), 'Edit.FirstName': 'SAM', 'Edit.Role': '3', 'Edit.IsActive': 'true' });

  // the reset of reset-admin-password.sh, through the local API
  const secret = readFileSync(`${data}/local-api.key`, 'utf8').trim();
  const reset = await fetch(`${base}/api/local/reset-admin`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Local-Secret': secret }, body: JSON.stringify({ newPassword: PASS }) });
  check(reset.status === 200, 'd) server reset of the admin password', String(reset.status));
  check(!(await signedIn(admin.ctx)), 'd) server reset: the admin is signed out everywhere');
  check(await signedIn((await login('testadmin', false)).ctx), 'd) ... and signs in with the new password');
  // put the passwords back for later phases
  const a2 = await login('testadmin', false);
  for (const n of ['vic', 'ola', 'pat']) await settingsPost(a2.page, 'EditUser', { 'Edit.UserId': id(n), 'Edit.FirstName': n.toUpperCase(), 'Edit.Role': '2', 'Edit.IsActive': 'true', 'Edit.NewPassword': PASS });
  await settingsPost(a2.page, 'EditUser', { 'Edit.UserId': id('mgr'), 'Edit.FirstName': 'Maria', 'Edit.Role': '1', 'Edit.IsActive': 'true' });
}

if (phase === 'roles') {
  const pages = ['/', '/Inventory', '/Clients', '/Terminal', '/Reports', '/Reports?tab=checkouts', '/Settings?tab=account', '/Settings?tab=users', '/UserGuide', '/Public'];
  for (const [n, stay] of [['testadmin', true], ['mgr', true], ['vic', false], ['sam', true]]) {
    const { ctx, page } = await login(n, stay);
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    page.on('console', m => m.type() === 'error' && errors.push('console: ' + m.text()));
    const seen = [];
    for (const u of pages) {
      const r = await page.goto(u); await page.waitForTimeout(250);
      seen.push(`${u}→${new URL(page.url()).pathname}${r.status() === 200 ? '' : ' ' + r.status()}`);
    }
    const out = seen.filter(s => s.includes('/Auth/Login'));
    check(errors.length === 0 && await signedIn(ctx), `e) ${n}: pages without script errors, still signed in`,
      (errors.slice(0, 3).join(' | ') || 'no errors') + `; sent to login: ${out.length ? out.join(', ') : 'none'}`);
    await ctx.close();
  }
}

await browser.close();
console.log(failures ? `${failures} FAILED` : 'all passed');
process.exit(failures ? 1 : 0);
