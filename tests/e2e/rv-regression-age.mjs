// rv-regression-age.mjs <port> [session|stay]: ages a fresh sign-in cookie (ticketforge, with the app's keys in
// .data/<port>/keys) and checks the windows of SignInRules (#56). Both kinds if none is named.
// Without "Stay signed in": 8 hours, sliding; renewed once half of it is over: 1 h kept, 5 h and 7.9 h renewed, 9 h out.
// With it: 30 days from the last use, renewed after 1 hour: 0.5 h kept, 2 h and 20 days renewed, 31 days out.
// A renewed cookie is of the same kind and runs the whole time again from now.
import { execFileSync } from 'child_process';
import { homedir } from 'os';
import { open, ok, summary, ticketforge, launch, PASS } from './lib.mjs';
const port = +process.argv[2], keys = new URL(`./.data/${port}/keys`, import.meta.url).pathname;
const kinds = process.argv[3] ? [process.argv[3]] : ['session', 'stay'];
const forge = (...a) => execFileSync(homedir() + '/.dotnet/dotnet', [ticketforge(), keys, ...a]).toString().trim();
const show = c => { const l = forge('show', c).split('\n')[0]; const m = /issued=(\S+) expires=(\S+) persistent=(\S+)/.exec(l);
  return { issued: Date.parse(m[1]), expires: Date.parse(m[2]), persistent: m[3] === 'True', line: l }; };
{ const s = await open(port); await s.browser.close(); } // the test admin exists
const browser = await launch();
const H = 3600e3;
for (const kind of kinds) {
  const stay = kind === 'stay', life = stay ? 30 * 24 * H : 8 * H;
  const ctx = await browser.newContext({ baseURL: `http://localhost:${port}` }); const page = await ctx.newPage();
  await page.goto('/Auth/Login'); await page.fill('#username', 'testadmin'); await page.fill('#password', PASS);
  if (stay) await page.check('#stay');
  await Promise.all([page.waitForURL(u => !u.pathname.startsWith('/Auth/')), page.click('#login-btn')]);
  const c = (await ctx.cookies()).find(c => c.name === '.AspNetCore.Cookies'), fresh = show(c.value);
  ok(fresh.persistent === stay && Math.abs(fresh.expires - fresh.issued - life) < 60e3, `${kind}: fresh cookie lasts ${stay ? '30 days' : '8 hours'}`, fresh.line);
  // hours back, and what should happen: kept, renewed or out
  const cases = stay ? [[0.5, 'kept'], [2, 'renewed'], [24 * 20, 'renewed'], [24 * 31, 'out']] : [[1, 'kept'], [5, 'renewed'], [7.9, 'renewed'], [9, 'out']];
  for (const [h, want] of cases) {
    const aged = forge('age', c.value, String(h));
    const r = await fetch(`http://localhost:${port}/Inventory`, { headers: { cookie: `.AspNetCore.Cookies=${aged}` }, redirect: 'manual' });
    const nc = /\.AspNetCore\.Cookies=([^;]+)/.exec(r.headers.get('set-cookie') || '')?.[1];
    const renewed = nc ? show(nc) : null;
    const got = r.status === 302 && (r.headers.get('location') || '').includes('/Auth/Login') ? 'out'
      : r.status === 200 && !nc ? 'kept'
      : r.status === 200 && renewed && renewed.persistent === stay && Math.abs(renewed.expires - Date.now() - life) < 5 * 60e3 ? 'renewed' : 'other';
    ok(got === want, `${kind}: ${h} h old: ${want}`, `${r.status} ${r.headers.get('location') || ''} ${renewed ? renewed.line : ''}`);
  }
  await ctx.close();
}
await browser.close(); summary();
