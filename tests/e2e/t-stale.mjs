// t-stale.mjs <port>: a sign-in cookie that no longer counts (#61). After a new password, a suspension or a deleted
// account, the old cookie is sent to the sign-in on every request and the API answers 401; it never counts again (also
// not after a reactivation), and a new sign-in in the same browser replaces it. Signing out by hand deletes the cookie,
// and the admin is untouched by all of it.
// Known issue #61, still open on master: a request that the check rejects answers with a header that deletes the cookie
// of the whole browser, even one that a restore has just given it. The checks "#61 (known issue): ... not deleted" fail
// until #61 is fixed.
import { open, ok, summary, launch, PASS } from './lib.mjs'; import { DatabaseSync } from 'node:sqlite';
const port = +process.argv[2], base = `http://localhost:${port}`;
const dbFile = new URL(`./.data/${port}/inventory-dev.db`, import.meta.url).pathname;
const { browser: ab, page: admin } = await open(port);
const browser = await launch();
const post = async (handler, fields) => { await admin.goto('/Settings?tab=users'); return admin.evaluate(async ([h, f]) => {
  const body = new URLSearchParams({ ...f, __RequestVerificationToken: document.querySelector('input[name=__RequestVerificationToken]').value });
  return (await fetch('/Settings?handler=' + h, { method: 'POST', body })).status; }, [handler, fields]); };
const idOf = n => { const d = new DatabaseSync(dbFile, { readOnly: true, timeout: 20000 }); try { return d.prepare('select Id from Users where Username=?').get(n)?.Id; } finally { d.close(); } };
async function login(name, stay, password = PASS) {
  const ctx = await browser.newContext({ baseURL: base }); const page = await ctx.newPage();
  await page.goto('/Auth/Login'); await page.fill('#username', name); await page.fill('#password', password); if (stay) await page.check('#stay');
  await Promise.all([page.waitForURL(u => !u.pathname.startsWith('/Auth/')), page.click('#login-btn')]); return { ctx, page };
}
const jar = async ctx => (await ctx.cookies()).find(c => c.name === '.AspNetCore.Cookies');
const deletes = r => /\.AspNetCore\.Cookies=;/.test(r.headers()['set-cookie'] || '');
// One request with the cookie: sent to the sign-in? did the answer delete the cookie?
async function probe(ctx, path = '/') {
  const r = await ctx.request.get(path, { maxRedirects: 0 });
  return { status: r.status(), toLogin: r.status() === 302 && /\/Auth\/Login/.test(r.headers().location || ''), deletes: deletes(r) };
}

for (const u of ['sam', 'pat']) await post('AddUser', { 'Add.Username': u, 'Add.Password': PASS, 'Add.Role': '2', 'Add.FirstName': u });
const sam = idOf('sam'), pat = idOf('pat'); ok(sam && pat, 'users made', `${sam} ${pat}`);

for (const [what, stay, change, undo] of [
  ['new password', true, () => post('EditUser', { 'Edit.UserId': sam, 'Edit.FirstName': 'sam', 'Edit.Role': '2', 'Edit.IsActive': 'true', 'Edit.NewPassword': PASS }), null],
  ['suspension', false, () => post('ToggleSuspend', { userId: sam, suspend: 'true' }), () => post('ToggleSuspend', { userId: sam, suspend: 'false' })],
]) {
  const a = await login('sam', stay), b = await login('sam', stay);
  ok(!(await probe(a.ctx)).toLogin, `${what}: signed in before`);
  const old = (await jar(a.ctx)).value;
  await change();
  const p1 = await probe(a.ctx), p2 = await probe(a.ctx), api = await a.ctx.request.get('/api/metadata', { maxRedirects: 0 });
  ok(p1.toLogin && p2.toLogin, `${what}: the old cookie is sent to the sign-in on every request`, `${p1.status} ${p2.status}`);
  ok(api.status() === 401, `${what}: the API answers 401`, String(api.status()));
  ok(!p1.deletes && !p2.deletes && (await jar(a.ctx))?.value === old, `#61 (known issue): ${what}: its answers do not delete the cookie`,
    `deleted by the 1st answer: ${p1.deletes}, by the 2nd: ${p2.deletes}`);
  await a.page.goto('/Inventory'); ok(new URL(a.page.url()).pathname === '/Auth/Login', `${what}: a page leads to the sign-in`, a.page.url());
  if (undo) { await undo(); ok((await probe(a.ctx)).toLogin, `${what}: undone, the old cookie still does not count`); }
  await a.ctx.close();
  // a new sign-in in the same browser replaces it
  const c = await browser.newContext({ baseURL: base }); await c.addCookies(await b.ctx.cookies()); const cp = await c.newPage();
  await cp.goto('/Auth/Login'); await cp.fill('#username', 'sam'); await cp.fill('#password', PASS);
  await Promise.all([cp.waitForURL(u => !u.pathname.startsWith('/Auth/')), cp.click('#login-btn')]);
  ok(!(await probe(c)).toLogin && (await jar(c)).value !== old, `${what}: signing in again replaces the old cookie`);
  await c.close(); await b.ctx.close();
}

// Signing out by hand still deletes the cookie, and the cookie does not count afterwards.
{
  const s = await login('pat', true); const old = await s.ctx.cookies();
  await s.page.goto('/');
  const [r] = await Promise.all([s.page.waitForResponse(r => r.url().includes('/Auth/Logout')), s.page.evaluate(() => document.querySelector('form[action*="Logout"]').submit())]);
  const sc = (await r.allHeaders())['set-cookie'] || '';
  ok(/\.AspNetCore\.Cookies=;/.test(sc) && !(await jar(s.ctx)), 'signing out by hand deletes the cookie', sc.slice(0, 60));
  ok((await probe(s.ctx)).toLogin, 'signed out after it');
  // A copy of the cookie kept from before (as another tab would send it) still counts: signing out ends this browser's
  // cookie, not the account's other sign-ins; this was so before #61 as well.
  const copy = await browser.newContext({ baseURL: base }); await copy.addCookies(old);
  console.log('     a copy of the cookie from before signing out:', (await probe(copy)).status); await copy.close();
}

// A deleted account.
{
  const s = await login('pat', false);
  ok(await post('DeleteUser', { userId: pat }) < 400, 'pat deleted');
  const p1 = await probe(s.ctx), p2 = await probe(s.ctx);
  ok(p1.toLogin && p2.toLogin, 'deleted account: sent to the sign-in on every request', `${p1.status} ${p2.status}`);
  ok(!p1.deletes && !p2.deletes, '#61 (known issue): deleted account: its answers do not delete the cookie', `deleted by the 1st answer: ${p1.deletes}, by the 2nd: ${p2.deletes}`);
}
// The admin is untouched by all of it.
ok(!(await probe(admin.context())).toLogin, 'the admin is still signed in');
await browser.close(); await ab.close(); summary();
