// t-renew-late.mjs <port> [session|stay]: a cookie that still counts and is due for renewal, on a request that is
// checked before a restore and answered after it (#61). The request is held open by sending its body slowly: the
// sign-in check runs when the headers arrive, the answer starts once the body is complete. Its renewal must not bring
// back the old stamp over the cookie the restore gave this device. Then the same around a sign-out in another tab:
// that is issue #63, still open, so it is only printed. Both kinds of cookie if none is named.
import { execFileSync } from 'child_process'; import { homedir } from 'os'; import fs from 'fs'; import http from 'http';
import { open, ok, summary, ticketforge } from './lib.mjs';
const port = +process.argv[2], dir = new URL(`./.data/${port}/`, import.meta.url).pathname;
const kinds = process.argv[3] ? [process.argv[3]] : ['session', 'stay'];
const forge = (...a) => execFileSync(homedir() + '/.dotnet/dotnet', [ticketforge(), dir + 'keys', ...a]).toString().trim();
const base = `http://localhost:${port}`;
const sc = r => r.headers.getSetCookie();
const authOf = list => { const s = list.find(s => s.startsWith('.AspNetCore.Cookies=')); return s === undefined ? undefined : /=([^;]*)/.exec(s)[1]; };
const show = c => { try { return forge('show', c).split('\n').filter(l => /issued|stamp/.test(l)).join(' '); } catch { return '(unreadable)'; } };
const tokenOf = html => /name="__RequestVerificationToken"[^>]*value="([^"]+)"/.exec(html)[1];
let r = await fetch(base + '/Auth/Login'); let html = await r.text();
const af = sc(r).map(c => c.split(';')[0]).join('; ');
const signIn = async stay => {
  html = await (await fetch(base + '/Auth/Login', { headers: { cookie: af } })).text(); // a fresh form token
  const body = new URLSearchParams({ username: 'testadmin', password: 'Local-Test-Only-42!', __RequestVerificationToken: tokenOf(html) });
  if (stay) body.set('stay', 'true');
  const x = await fetch(base + '/Auth/Login', { method: 'POST', body, headers: { cookie: af }, redirect: 'manual' });
  return authOf(sc(x));
};
// A request whose body arrives only when release() is called; resolves to its answer's Set-Cookie list
const held = cookie => {
  let release; const answer = new Promise((resolve, reject) => {
    const req = http.request(base + '/Settings?handler=ChangePassword', { method: 'POST', headers: {
      cookie: `${af}; .AspNetCore.Cookies=${cookie}`, 'content-type': 'application/x-www-form-urlencoded', 'content-length': 11 } },
    res => { res.resume(); res.on('end', () => resolve({ status: res.statusCode, cookies: res.headers['set-cookie'] || [] })); });
    req.on('error', reject); req.flushHeaders(); req.write('a=1&');
    release = () => req.end('b=22&c'); // 4 + 7 bytes
  });
  return { answer, release: () => release() };
};
const signedIn = async c => (await fetch(base + '/Inventory', { headers: { cookie: `.AspNetCore.Cookies=${c}` }, redirect: 'manual' })).status === 200;

{ const s = await open(port); await s.browser.close(); } // the test admin exists
for (const kind of kinds) {
  const stay = kind === 'stay', age = stay ? 2 : 5;
  // 1. restore
  const backupFile = dir + 'rb-late.db';
  execFileSync('python3', ['-c', 'import sqlite3,sys;s=sqlite3.connect(sys.argv[1]);d=sqlite3.connect(sys.argv[2]);s.backup(d);d.close()', dir + 'inventory-dev.db', backupFile]);
  for (let round = 0; round < 3; round++) {
    const C = forge('age', await signIn(stay), String(age)); // due for renewal, still counts
    const other = held(C);
    await new Promise(r => setTimeout(r, 300)); // the other tab's request has been checked
    r = await fetch(base + '/Settings?tab=database', { headers: { cookie: `${af}; .AspNetCore.Cookies=${C}` }, redirect: 'manual' });
    let jar = authOf(sc(r)) || C; html = await r.text();
    const fd = new FormData(); fd.set('__RequestVerificationToken', tokenOf(html)); fd.set('backupFile', new Blob([fs.readFileSync(backupFile)]), 'b.db');
    r = await fetch(base + '/Settings?handler=RestoreBackup', { method: 'POST', body: fd, headers: { cookie: `${af}; .AspNetCore.Cookies=${jar}` }, redirect: 'manual' });
    jar = authOf(sc(r)) ?? jar;
    const restored = `${r.status} ${r.headers.get('location')}`;
    other.release();
    const late = await other.answer; const o = authOf(late.cookies);
    if (o !== undefined) jar = o; // the browser keeps the later Set-Cookie
    const still = await signedIn(jar);
    console.log(`     restore ${round} (${stay ? 'stay' : 'session'}, ${age} h): restore -> ${restored}; late answer ${late.status}, set-cookie ${o === undefined ? '(none)' : o === '' ? '(delete)' : show(o)}`);
    ok(still, `${kind}: restore ${round}: a renewal checked before the restore and answered after it leaves the admin signed in`);
    html = await (await fetch(base + '/Auth/Login', { headers: { cookie: af } })).text();
  }

  // 2. sign-out in another tab: #63, printed only
  {
    const C = forge('age', await signIn(stay), String(age));
    const other = held(C);
    await new Promise(r => setTimeout(r, 300));
    r = await fetch(base + '/Inventory', { headers: { cookie: `${af}; .AspNetCore.Cookies=${C}` } });
    html = await r.text();
    r = await fetch(base + '/Auth/Logout', { method: 'POST', body: new URLSearchParams({ __RequestVerificationToken: tokenOf(html) }),
      headers: { cookie: `${af}; .AspNetCore.Cookies=${C}` }, redirect: 'manual' });
    let jar = authOf(sc(r)); const out = `${r.status} set-cookie ${jar === '' ? '(delete)' : jar === undefined ? '(none)' : '(other)'}`;
    other.release();
    const late = await other.answer; const o = authOf(late.cookies);
    if (o !== undefined) jar = o;
    console.log(`     sign-out: logout -> ${out}; late answer ${late.status}, set-cookie ${o === undefined ? '(none)' : show(o)}; afterwards ${jar && await signedIn(jar) ? 'SIGNED IN AGAIN' : 'signed out'}`);
  }
}
summary();
