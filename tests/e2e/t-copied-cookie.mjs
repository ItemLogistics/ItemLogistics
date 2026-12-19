// t-copied-cookie.mjs <port>: a copy of a sign-in ends with it (#63, #65 step 5). The sign-in is a row in the database
// behind the cookie inv_session, so a copy of the cookie in another browser is the same sign-in: signing out in the first
// browser signs the copy out at once, also when the copy renewed it before (a renewal writes no cookie, it moves the
// row's expiry). The same for an old cookie from before the update (made with the app's keys by ticketforge): swapped in
// one browser and copied, both with and without the swap, it ends with the sign-out of the first.
import { open, ok, summary, launch, ticketforge, dotnet, dbFile, session, ageSession, PASS } from './lib.mjs';
import { execFileSync } from 'child_process'; import { DatabaseSync } from 'node:sqlite';
const port = +process.argv[2], base = `http://localhost:${port}`, file = dbFile(port), keys = file.replace(/inventory-dev\.db$/, 'keys');
const H = 3600e3, D = 24 * H;
{ const s = await open(port); await s.browser.close(); } // the test admin exists
const browser = await launch();
const context = async (cookies = []) => { const c = await browser.newContext({ baseURL: base }); await c.addCookies(cookies); return c; };
const cookie = async (ctx, name = 'inv_session') => (await ctx.cookies()).find(c => c.name === name);
// Signed in: a page that needs it opens, not the sign-in page
const signedIn = async ctx => { const p = await ctx.newPage(); try { await p.goto('/Inventory'); return new URL(p.url()).pathname === '/Inventory'; } finally { await p.close(); } };
async function login(stay) {
  const ctx = await context(), page = await ctx.newPage();
  await page.goto('/Auth/Login'); await page.fill('#username', 'testadmin'); await page.fill('#password', PASS); if (stay) await page.check('#stay');
  await Promise.all([page.waitForURL(u => !u.pathname.startsWith('/Auth/')), page.click('#login-btn')]);
  return { ctx, page };
}
// Signing out with the button of the user menu (the form the page rendered, with its token)
async function signOut(page) {
  await page.goto('/Inventory');
  await Promise.all([page.waitForURL(/\/Auth\/Login/), page.locator('form[action*="Logout"]').first().evaluate(f => f.submit())]);
}

// 1. A "stay" sign-in copied into a second browser, signed out in the first
{
  const a = await login(true), b = await context(await a.ctx.cookies()), token = (await cookie(a.ctx)).value;
  ok(await signedIn(a.ctx) && await signedIn(b), 'stay: the original and its copy are both signed in');
  await signOut(a.page);
  ok(!(await cookie(a.ctx)), 'stay: the sign-out deletes the cookie in the first browser');
  ok(!(await signedIn(b)) && (await cookie(b))?.value === token, 'stay: the copy, still holding the cookie, is signed out at once');
  ok(session(file, token)?.EndedAt > 0, 'stay: the row is ended');
  await a.ctx.close(); await b.close();
}
// 2. The same after the copy renewed the sign-in: the row's expiry moved, no cookie was written, and it still ends
{
  const a = await login(true), b = await context(await a.ctx.cookies()), token = (await cookie(a.ctx)).value;
  ageSession(file, token, 2 * H); const aged = session(file, token).ExpiresAt;
  const r = await b.request.get('/Inventory', { maxRedirects: 0 }), row = session(file, token);
  ok(r.status() === 200 && !(r.headers()['set-cookie'] || '').includes('inv_session=') && row.ExpiresAt > aged + H && Math.abs(row.ExpiresAt - Date.now() - 30 * D) < 5 * 60e3,
    'stay, 2 hours old: the copy renews it (the row\'s expiry moves to 30 days from now, no cookie is written)', `${r.status()} ${((row.ExpiresAt - Date.now()) / D).toFixed(3)} days`);
  await signOut(a.page);
  ok(!(await signedIn(b)) && !(await signedIn(a.ctx)), 'stay, renewed by the copy: signing out in the first browser signs both out');
  await a.ctx.close(); await b.close();
}
// 3. An old cookie from before the update, swapped in the first browser and copied (with the inv_session it got, and as
// it was before the swap), signed out in the first
{
  const d = new DatabaseSync(file, { readOnly: true, timeout: 20000 }), u = d.prepare("SELECT * FROM Users WHERE Username = 'testadmin'").get(); d.close();
  const issued = Date.now() - 2 * D;
  const old = execFileSync(dotnet, [ticketforge(), keys, 'make', JSON.stringify({ userId: u.Id, username: u.Username, name: u.FirstName, role: 'Admin',
    stamp: u.SecurityStamp ?? '', createdAt: u.CreatedAt, persistent: true, issued, expires: issued + 30 * D })]).toString().trim();
  const oldCookie = { name: '.AspNetCore.Cookies', value: old, url: base, httpOnly: true, sameSite: 'Lax' };
  const a = await context([oldCookie]), pa = await a.newPage(), before = await context([oldCookie]);
  await pa.goto('/Inventory');
  const swapped = await cookie(a);
  ok(new URL(pa.url()).pathname === '/Inventory' && swapped && (await cookie(a, '.AspNetCore.Cookies'))?.value === old, 'old cookie: swapped in the first browser, the old cookie kept');
  const b = await context(await a.cookies());
  ok(await signedIn(b) && await signedIn(before), 'old cookie: a copy after the swap and a copy from before it are signed in');
  ok((await cookie(before))?.value === swapped.value, 'old cookie: the copy from before the swap receives the same inv_session');
  await signOut(pa);
  ok(!(await cookie(a)) && !(await cookie(a, '.AspNetCore.Cookies')), 'old cookie: the sign-out deletes inv_session and the old cookie in the first browser');
  ok(!(await signedIn(b)), 'old cookie: the copy made after the swap is signed out');
  ok(!(await signedIn(before)), 'old cookie: the copy made before the swap is signed out');
  const fresh = await context([oldCookie]);
  ok(!(await signedIn(fresh)) && !(await cookie(fresh)), 'old cookie: the old cookie alone, in yet another browser, is out and gets no inv_session');
  await a.close(); await b.close(); await before.close(); await fresh.close();
}
await browser.close(); summary();
