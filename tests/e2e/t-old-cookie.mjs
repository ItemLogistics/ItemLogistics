// t-old-cookie.mjs <port>: the sign-in cookie of releases before #65 step 5, .AspNetCore.Cookies, with the server without .NET
// in front (APP_FRONT=node, #65 step 13b). It is no sign-in there: a browser that has only that one gets the sign-in page and
// keeps the cookie, which counts again after a rollback, and no row in Sessions is made. A new sign-in and a sign-out delete
// it with all its chunks. Real old cookies are tried by the container tests n1-update and n1-keep-data (docs/linux-tests.md).
import { open, ok, summary, launch, dbFile, session, PASS } from './lib.mjs';
import { execFileSync } from 'child_process'; import { randomBytes } from 'crypto'; import { readFileSync } from 'fs'; import { DatabaseSync } from 'node:sqlite';
const port = +process.argv[2], H = new URL('.', import.meta.url).pathname, base = `http://localhost:${port}`, file = dbFile(port), OLD = '.AspNetCore.Cookies';
execFileSync(H + 'app.sh', ['start', readFileSync(H + `.data/wt-${port}`, 'utf8').trim(), String(port)], { env: { ...process.env, APP_FRONT: 'node' } });
{ const s = await open(port); await s.browser.close(); } // the test admin exists
const rows = () => { const d = new DatabaseSync(file, { readOnly: true, timeout: 20000 }); try { return d.prepare('SELECT count(*) n FROM Sessions').get().n; } finally { d.close(); } };
const browser = await launch();
// As .NET wrote it: base64url, and a long one in chunks
const value = () => 'CfDJ8' + randomBytes(300).toString('base64url');
const whole = [[OLD, value()]], chunked = [[OLD, 'chunks-2'], [OLD + 'C1', value()], [OLD + 'C2', value()]];
const add = (c, pairs) => c.addCookies(pairs.map(([name, v]) => ({ name, value: v, url: base, httpOnly: true, sameSite: 'Lax' })));
const names = async c => (await c.cookies()).map(x => x.name).filter(n => n.startsWith(OLD) || n === 'inv_session').sort().join(' ');
const token = async c => (await c.cookies()).find(x => x.name === 'inv_session')?.value;

for (const [what, pairs] of [['in one piece', whole], ['in chunks', chunked]]) {
  const c = await browser.newContext({ baseURL: base, locale: 'en-US' }), page = await c.newPage(); await add(c, pairs);
  const all = pairs.map(p => p[0]).join(' '), before = rows();
  await page.goto('/Inventory');
  ok(new URL(page.url()).pathname === '/Auth/Login', `${what}: the old cookie alone gets the sign-in page`, page.url());
  const api = await c.request.get('/api/vendors', { maxRedirects: 0 });
  ok(api.status() === 401, `${what}: and 401 from the API`, String(api.status()));
  const kept = (await c.cookies()).filter(x => x.name.startsWith(OLD)).map(x => [x.name, x.value]);
  ok(await names(c) === all && JSON.stringify(kept.sort()) === JSON.stringify([...pairs].sort()), `${what}: it is kept as it was, and there is no inv_session`, await names(c));
  ok(rows() === before, `${what}: no row in Sessions was made of it`);

  await page.fill('#username', 'testadmin'); await page.fill('#password', PASS);
  await Promise.all([page.waitForURL(u => !u.pathname.startsWith('/Auth/')), page.click('#login-btn')]);
  ok(await names(c) === 'inv_session', `${what}: a new sign-in deletes it`, await names(c));

  // The old cookie comes back, as from a browser that kept it beside the new one
  await add(c, pairs); const t = await token(c);
  await page.goto('/Inventory');
  ok(new URL(page.url()).pathname === '/Inventory' && await names(c) === `${all} inv_session`, `${what}: beside a sign-in of today it changes nothing`, `${page.url()} ${await names(c)}`);
  await Promise.all([page.waitForURL(/\/Auth\/Login/), page.locator('form[action*="Logout"]').first().evaluate(f => f.submit())]);
  ok(await names(c) === '', `${what}: the sign-out deletes both`, await names(c));
  ok(session(file, t)?.EndedAt > 0, `${what}: and the sign-in has ended`);
  await c.close();
}
await browser.close(); summary();
