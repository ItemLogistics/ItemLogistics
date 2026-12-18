// rv-regression-age.mjs <port> [session|stay]: ages a fresh sign-in (its row in the table Sessions, ageSession) and checks
// the windows of the sign-in rules (#56, kept by Node since #65 step 5: server/src/signin/rules.ts). Both kinds if none is named.
// Without "Stay signed in": 8 hours, sliding; renewed once half of it is over: 1 h kept, 5 h and 7.9 h renewed, 9 h out.
// With it: 30 days from the last use, renewed after 1 hour: 0.5 h kept, 2 h and 20 days renewed, 31 days out.
// Renewed means the row runs the whole time again from now; the cookie never changes (the server alone decides how long a
// sign-in counts): a browser-session cookie without "stay", 400 days with it.
import { ok, summary, launch, PASS, open, dbFile, session, ageSession, signIn } from './lib.mjs';
const port = +process.argv[2], file = dbFile(port);
const kinds = process.argv[3] ? [process.argv[3]] : ['session', 'stay'];
{ const s = await open(port); await s.browser.close(); } // the test admin exists
const browser = await launch();
const H = 3600e3;
for (const kind of kinds) {
  const stay = kind === 'stay', life = stay ? 30 * 24 * H : 8 * H;
  const ctx = await browser.newContext({ baseURL: `http://localhost:${port}` }); const page = await ctx.newPage();
  await page.goto('/Auth/Login'); await page.fill('#username', 'testadmin'); await page.fill('#password', PASS);
  if (stay) await page.check('#stay');
  await Promise.all([page.waitForURL(u => !u.pathname.startsWith('/Auth/')), page.click('#login-btn')]);
  const c = (await ctx.cookies()).find(c => c.name === 'inv_session'), fresh = c && session(file, c.value);
  const days = c ? (c.expires - Date.now() / 1000) / 86400 : null;
  ok(stay ? Math.abs(days - 400) < 0.01 : c?.expires === -1, `${kind}: the cookie ${stay ? 'lasts 400 days' : 'ends with the browser session'}`, c && `expires ${c.expires}`);
  ok(fresh && fresh.Persistent === (stay ? 1 : 0) && fresh.ExpiresAt - fresh.RenewedAt === life,
    `${kind}: the fresh sign-in lasts ${stay ? '30 days' : '8 hours'}`, fresh && `${(fresh.ExpiresAt - fresh.RenewedAt) / H} h`);
  await ctx.close();
  // hours back, and what should happen: kept, renewed or out; each on a fresh sign-in
  const cases = stay ? [[0.5, 'kept'], [2, 'renewed'], [24 * 20, 'renewed'], [24 * 31, 'out']] : [[1, 'kept'], [5, 'renewed'], [7.9, 'renewed'], [9, 'out']];
  for (const [h, want] of cases) {
    const { cookie } = await signIn(port, stay);
    ageSession(file, cookie, h * H); const aged = session(file, cookie);
    const r = await fetch(`http://localhost:${port}/Inventory`, { headers: { cookie: `inv_session=${cookie}` }, redirect: 'manual' });
    const row = session(file, cookie), set = r.headers.getSetCookie().filter(s => s.startsWith('inv_session='));
    const got = r.status === 302 && (r.headers.get('location') || '').includes('/Auth/Login') ? 'out'
      : r.status === 200 && row.ExpiresAt === aged.ExpiresAt && row.RenewedAt === aged.RenewedAt ? 'kept'
      : r.status === 200 && Math.abs(row.ExpiresAt - Date.now() - life) < 5 * 60e3 && Math.abs(row.RenewedAt - Date.now()) < 5 * 60e3 ? 'renewed' : 'other';
    ok(got === want && !set.length, `${kind}: ${h} h old: ${want}, no cookie written`,
      `${r.status} ${r.headers.get('location') || ''} expires in ${((row.ExpiresAt - Date.now()) / H).toFixed(2)} h ${set.join(' ')}`);
  }
}
await browser.close(); summary();
