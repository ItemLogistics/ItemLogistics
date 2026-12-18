// t-bridge.mjs <port>: the sign-in cookies from before the update (#65 step 5c). An old .AspNetCore.Cookies sign-in, made
// here with the app's keys (ticketforge make, the claims SignInCookie wrote), is swapped on its first use for the session
// derived from its value (inv_session = base64url(SHA-256("inv_session from " + value))): once, in the request that
// brings it, whatever that request is, and only while the ticket's own times allow it. The bridge closes for tickets
// issued after signin.bridge-until (the first sign-in under this release, written by demo.sh's; moved here to half an
// hour ago, as if the update had been then). Without a grace period a page rendered before the update cannot post.
import { open, ok, summary, launch, addUsers, ticketforge, dotnet, dbFile, session, sessionId, sessionOf, signIn, ageSession, PASS } from './lib.mjs';
import { execFileSync } from 'child_process'; import { createHash } from 'crypto'; import { readFileSync } from 'fs'; import { DatabaseSync } from 'node:sqlite';
const port = +process.argv[2], base = `http://localhost:${port}`, file = dbFile(port), keys = file.replace(/inventory-dev\.db$/, 'keys');
const H = 3600e3, D = 24 * H, OLD = '.AspNetCore.Cookies';
const db = (sql, ...a) => { const d = new DatabaseSync(file, { timeout: 20000 }); try { return d.prepare(sql).all(...a); } finally { d.close(); } };
const derived = value => createHash('sha256').update('inv_session from ' + value, 'utf8').digest('base64url');
const tokenOf = html => html.match(/name="__RequestVerificationToken"[^>]*value="([^"]+)"/)[1];
const { browser: ab, page: admin } = await open(port);
const made = await addUsers(admin, [['alice', 'Manager']]); ok(made[0].includes('success='), 'user alice made', made[0]);
await ab.close();
const user = name => db('SELECT * FROM Users WHERE Username = ?', name)[0];

// An old cookie as the app wrote it before the update: kind stay (30 days) or session (8 hours), issued that long ago
let n = 0;
function forge(name, { stay = true, ago = H, life = stay ? 30 * D : 8 * H, stamp } = {}) {
  const u = user(name), issued = Date.now() - ago - n++; // n: never twice the same value
  return execFileSync(dotnet, [ticketforge(), keys, 'make', JSON.stringify({ userId: u.Id, username: u.Username, name: u.FirstName, role: ['Admin', 'Manager', 'Viewer', 'Staff'][u.Role],
    stamp: stamp ?? u.SecurityStamp ?? '', createdAt: u.CreatedAt, persistent: stay, issued, expires: issued + life })]).toString().trim();
}
// The old cookie in chunks, as ChunkingCookieManager wrote a long one: name=chunks-3, nameC1 … nameC3
const chunked = value => { const k = Math.ceil(value.length / 3); return [[OLD, 'chunks-3'], ...[0, 1, 2].map(i => [`${OLD}C${i + 1}`, value.slice(i * k, (i + 1) * k)])]; };
const header = pairs => pairs.map(([k, v]) => `${k}=${v}`).join('; ');
const get = async (cookie, path = '/Inventory') => {
  const r = await fetch(base + path, { headers: { cookie }, redirect: 'manual' });
  return { status: r.status, out: r.status === 302 && /\/Auth\/Login/.test(r.headers.get('location') || ''), set: r.headers.getSetCookie(), r };
};
const browser = await launch();
const contextWith = async pairs => { const c = await browser.newContext({ baseURL: base, locale: 'en-US' }); await c.addCookies(pairs.map(([name, value]) => ({ name, value, url: base, httpOnly: true, sameSite: 'Lax' }))); return c; };
const jar = async ctx => Object.fromEntries((await ctx.cookies()).map(c => [c.name, c]));

// The window: written by the first sign-in (demo.sh), then moved back as if the update had been half an hour ago
const until = db("SELECT Value FROM NodeState WHERE Key = 'signin.bridge-until'")[0]?.Value;
ok(until && +until <= Date.now(), 'signin.bridge-until was written by the first sign-in under this release', until);
db("UPDATE NodeState SET Value = ? WHERE Key = 'signin.bridge-until'", String(Date.now() - H / 2));

// 1. "Stay" 20 days old: swapped, inv_session for 400 days, the old cookie kept, the remaining time renewed to 30 days
{
  const old = forge('testadmin', { ago: 20 * D }), ctx = await contextWith([[OLD, old]]), page = await ctx.newPage();
  await page.goto('/Inventory'); const j = await jar(ctx), row = j.inv_session && session(file, j.inv_session.value);
  const days = j.inv_session ? (j.inv_session.expires - Date.now() / 1000) / 86400 : 0;
  ok(new URL(page.url()).pathname === '/Inventory', 'stay, 20 days: signed in', page.url());
  ok(j.inv_session?.value === derived(old) && Math.abs(days - 400) < 0.01 && j[OLD]?.value === old,
    'stay, 20 days: swapped for the derived inv_session of 400 days, the old cookie kept', `${days.toFixed(3)} days`);
  ok(row?.Bridged === 1 && row.Persistent === 1 && Math.abs(row.ExpiresAt - Date.now() - 30 * D) < 5 * 60e3, 'stay, 20 days: a bridged lasting row, renewed to 30 days at once',
    row && `${((row.ExpiresAt - Date.now()) / D).toFixed(3)} days`);
  const again = await get(header([[OLD, old], ['inv_session', j.inv_session.value]]));
  ok(again.status === 200 && !again.set.length, 'stay, 20 days: the next request sets no cookie', again.set.join(' | '));
  await ctx.close();
}
// 2. Without "stay", 1 hour old: a browser-session inv_session, the 7 hours left
{
  const old = forge('testadmin', { stay: false }), ctx = await contextWith([[OLD, old]]), page = await ctx.newPage();
  await page.goto('/Inventory'); const j = await jar(ctx), row = j.inv_session && session(file, j.inv_session.value);
  ok(new URL(page.url()).pathname === '/Inventory' && j.inv_session?.value === derived(old) && j.inv_session.expires === -1,
    'session, 1 hour: swapped for a browser-session inv_session', `${page.url()} expires ${j.inv_session?.expires}`);
  ok(row?.Persistent === 0 && Math.abs(row.ExpiresAt - Date.now() - 7 * H) < 5 * 60e3, 'session, 1 hour: the row keeps the 7 hours left', row && `${((row.ExpiresAt - Date.now()) / H).toFixed(3)} h`);
  await ctx.close();
}
// 3. Refused: no inv_session, no row, sent to the sign-in
const refused = async (what, old) => {
  const x = await get(header([[OLD, old]]));
  ok(x.out && sessionOf(x.set) === undefined && !session(file, derived(old)), `${what}: out, no inv_session, no row`, `${x.status} ${x.set.join(' | ')}`);
};
await refused('stay, 31 days', forge('testadmin', { ago: 31 * D }));
await refused('an old stamp', forge('testadmin', { stamp: 'A-STAMP-FROM-BEFORE' }));
await refused('a ticket of a 1-year lifetime', forge('testadmin', { life: 365 * D }));
await refused('a ticket issued after the bridge window began', forge('testadmin', { stay: false, ago: 5 * 60e3 }));
{ const x = await get(header([[OLD, forge('testadmin', { stay: false, ago: 40 * 60e3 })]]));
  ok(x.status === 200 && sessionOf(x.set), 'a ticket issued just before the window began: swapped', x.status); }
// 4. In chunks: swapped for the token of the whole value
{
  const old = forge('testadmin', { ago: 2 * D }), x = await get(header(chunked(old)));
  ok(x.status === 200 && sessionOf(x.set) === derived(old), 'in chunks: swapped for the token derived from the chunks joined', `${x.status} ${x.set.join(' | ')}`);
}
// 5. Ten first requests at once: one token, every answer carries it, one row
{
  const old = forge('testadmin', { ago: 3 * D }), t0 = Date.now();
  const all = await Promise.all(Array.from({ length: 10 }, (_, i) => get(header([[OLD, old]]), i % 2 ? '/Inventory' : '/api/metadata')));
  const tokens = new Set(all.map(x => sessionOf(x.set)));
  ok(all.every(x => x.status === 200) && tokens.size === 1 && tokens.has(derived(old)), '10 first requests at once: all signed in, all receive the same derived token',
    all.map(x => x.status).join() + ' ' + [...tokens].map(t => t?.slice(0, 6)).join());
  const rows = db('SELECT Id FROM Sessions WHERE Bridged = 1 AND CreatedAt >= ?', t0);
  ok(rows.length === 1 && rows[0].Id === sessionId(derived(old)), '10 first requests at once: one row', rows.length);
}
// 6. Node away: 503 with Retry-After for a sign-in that needs it, and nobody is signed out
{
  const { cookie } = await signIn(port, true), old = forge('testadmin', { ago: 4 * D });
  const node = execFileSync('pgrep', ['-P', readFileSync(new URL(`./.data/pid-${port}`, import.meta.url), 'utf8').trim(), 'node']).toString().trim().split('\n')[0];
  process.kill(+node, 'SIGSTOP');
  let a, b;
  try { a = await get(`inv_session=${cookie}`); b = await get(header([[OLD, old]])); } finally { process.kill(+node, 'SIGCONT'); }
  ok(a.status === 503 && a.r.headers.get('retry-after') === '5' && !a.set.length, 'Node stopped: a signed-in page answers 503 with Retry-After: 5, no cookie touched',
    `${a.status} retry-after ${a.r.headers.get('retry-after')} ${a.set.join(' | ')}`);
  ok(b.status === 503 && !b.set.length, 'Node stopped: an old cookie gets 503 too, nothing swapped', `${b.status} ${b.set.join(' | ')}`);
  const c = await get(`inv_session=${cookie}`), d = await get(header([[OLD, old]]));
  ok(c.status === 200 && d.status === 200 && sessionOf(d.set) === derived(old), 'Node back: both still signed in, the old cookie swapped now', `${c.status} ${d.status}`);
}
// 7. A route Node answers (forwarded): the first request receives inv_session as well
{
  const old = forge('testadmin', { ago: 5 * D }), x = await get(header([[OLD, old]]), '/language/de?returnUrl=%2F');
  ok(x.status === 302 && sessionOf(x.set) === derived(old) && x.set.some(c => c.startsWith('.AspNetCore.Culture=')),
    '/language/de as the first request: its answer swaps the old cookie too', x.set.join(' | ').slice(0, 200));
}
// 8. Sign-out as the first request after the update, old cookie only (in chunks): the page is rendered from it (that
// request swaps it, so its form token belongs to the derived session) and its sign-out form is posted with it.
{
  const old = forge('testadmin', { ago: 6 * D }), pairs = chunked(old);
  const page = await get(header(pairs)), html = await page.r.text();
  ok(page.status === 200 && sessionOf(page.set) === derived(old), 'old cookie alone: the page that renders the sign-out form swaps it', page.status);
  const r = await fetch(base + '/Auth/Logout', { method: 'POST', body: new URLSearchParams({ __RequestVerificationToken: tokenOf(html) }), headers: { cookie: header(pairs) }, redirect: 'manual' });
  const deleted = r.headers.getSetCookie().filter(c => /=; expires=Thu, 01 Jan 1970/.test(c)).map(c => c.split('=')[0]).sort();
  ok(r.status === 302 && r.headers.get('location') === '/Auth/Login' && sessionOf(r.headers.getSetCookie()) === '',
    'old cookie alone: its form token works, the sign-out sends to the sign-in', `${r.status} ${r.headers.get('location')}`);
  ok(JSON.stringify(deleted) === JSON.stringify([OLD, `${OLD}C1`, `${OLD}C2`, `${OLD}C3`, 'inv_session'].sort()), 'old cookie alone: the sign-out deletes inv_session, the old cookie and its chunks', deleted.join());
  ok(session(file, derived(old))?.EndedAt > 0, 'old cookie alone: the derived row is ended');
  const copy = await contextWith(pairs), cp = await copy.newPage(); await cp.goto('/Inventory');
  ok(new URL(cp.url()).pathname === '/Auth/Login' && !(await jar(copy)).inv_session, 'a copy of the old cookie in another browser is out', cp.url());
  await copy.close();
}
// The same in a browser: the first page after the update, then its sign-out button
{
  const old = forge('testadmin', { ago: 7 * D }), ctx = await contextWith(chunked(old)), page = await ctx.newPage();
  await page.goto('/Inventory');
  await Promise.all([page.waitForURL(/\/Auth\/Login/), page.locator('form[action*="Logout"]').first().evaluate(f => f.submit())]);
  const left = Object.keys(await jar(ctx)).filter(k => k === 'inv_session' || k.startsWith(OLD));
  ok(!left.length && session(file, derived(old))?.EndedAt > 0, 'browser: signed out, no inv_session, no old cookie or chunk left, the row ended', left.join());
  await page.goto('/Inventory'); ok(new URL(page.url()).pathname === '/Auth/Login', 'browser: and stays signed out', page.url());
  await ctx.close();
}
// 9. A sign-in in a browser that holds an old cookie of another account. Swapped in the request that renders the form
// (its token belongs to that sign-in): the new sign-in ends it and deletes the old cookie.
{
  const old = forge('alice', { ago: 2 * D }), page = await get(header([[OLD, old]]), '/Inventory');
  const body = new URLSearchParams({ username: 'testadmin', password: PASS, __RequestVerificationToken: tokenOf(await page.r.text()) });
  const r = await fetch(base + '/Auth/Login', { method: 'POST', body, headers: { cookie: header([[OLD, old]]) }, redirect: 'manual' });
  const mine = sessionOf(r.headers.getSetCookie()), row = mine && session(file, mine);
  ok(r.status === 200 && row?.UserId === user('testadmin').Id && r.headers.getSetCookie().some(c => c.startsWith(`${OLD}=;`)),
    'another account\'s old cookie: signed in as the new account only, the old cookie deleted', `${r.status} ${r.headers.getSetCookie().join(' | ').slice(0, 200)}`);
  ok(session(file, derived(old))?.EndedAt > 0, 'another account\'s old cookie: its derived session is ended');
  ageSession(file, mine, 9 * H);
  const after = await get(header([['inv_session', mine], [OLD, old]]));
  ok(after.out && sessionOf(after.set) === undefined, 'the new sign-in run out: not signed in, also not as the old account (even with its old cookie still sent)', after.status);
}
// The same through the sign-in page, for an old cookie of another account that no longer counts (another stamp)
{
  const old = forge('alice', { ago: D, stamp: 'NOT-ALICE-ANY-MORE' }), ctx = await contextWith([[OLD, old]]), page = await ctx.newPage();
  await page.goto('/Auth/Login'); await page.fill('#username', 'testadmin'); await page.fill('#password', PASS);
  await Promise.all([page.waitForURL(u => !u.pathname.startsWith('/Auth/')), page.click('#login-btn')]);
  const j = await jar(ctx), row = j.inv_session && session(file, j.inv_session.value);
  ok(row?.UserId === user('testadmin').Id && !j[OLD], 'sign-in page with another account\'s stale old cookie: signed in as the new account, the old cookie deleted', Object.keys(j).join());
  await ctx.close();
}
// 10. No grace (owner decision 12c): a page open over the update carries an old antiforgery token (ASP.NET's, here a
// stand-in of its shape). Its post (with the old cookie only, which that request swaps) gets 400 with no body; this
// release's script then says to reload the page. (A page rendered by the release before has that release's script,
// which shows its own "Something went wrong (400)." instead: checked by hand, not here.)
{
  db("INSERT OR REPLACE INTO AppSettings(Key, Value, UpdatedAt) VALUES('module.api.enabled', 'true', '2026-01-01 00:00:00')");
  const old = forge('testadmin', { ago: 8 * D }), ctx = await contextWith([[OLD, old]]), page = await ctx.newPage();
  await page.goto('/Inventory'); await ctx.clearCookies({ name: 'inv_session' });
  await page.evaluate(() => { for (const e of document.querySelectorAll('#af-token, input[name="__RequestVerificationToken"]')) e.value = 'CfDJ8' + 'A'.repeat(150); });
  const post = () => page.evaluate(async () => {
    const r = await fetch('/api/apikeys', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'bridge' }) });
    const body = await r.clone().text();
    return { status: r.status, body, message: await Promise.resolve(r).then(throwIfFailed).then(() => 'ok', e => String(e)) };
  });
  const before = await post();
  ok(before.status === 400 && before.body === '' && before.message === 'This page is out of date. Reload it and try again.',
    'a page from before the update: its post gets 400 with no body, and the message to reload', JSON.stringify(before));
  ok((await jar(ctx)).inv_session?.value === derived(old), 'a page from before the update: that request swapped the old cookie');
  await page.reload(); const after = await post();
  ok(after.status === 200 && after.message === 'ok', 'reloaded: the same post goes through', JSON.stringify(after).slice(0, 120));
  await ctx.close();
}
await browser.close(); summary();
