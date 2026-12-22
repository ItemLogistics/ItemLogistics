// t-renew-late.mjs <port> [session|stay]: sign-ins due for renewal on requests that are checked before a restore or a
// sign-out and answered after it. A request is held open by sending its body slowly: the sign-in check (and with it the
// renewal, which moves only the row in the database) runs when the headers arrive, the answer starts once the body is
// complete. Both kinds of sign-in if none is named.
// 1. #61: the admin restores a backup on device A while another tab of A and another device B are busy with renewals:
//    A stays signed in with the sign-in the restore gave it, B is signed out (the restore ends every other sign-in).
// 2. #63: a sign-out in tab A while tab B of the same browser fires 20 requests due for renewal: neither tab is signed in
//    afterwards, and no answer sets the cookie again.
import { execFileSync } from 'child_process'; import fs from 'fs'; import http from 'http';
import { open, ok, summary, signIn, dbFile, session, ageSession, sessionOf, until } from './lib.mjs';
const port = +process.argv[2], dir = new URL(`./.data/${port}/`, import.meta.url).pathname, file = dbFile(port);
const kinds = process.argv[3] ? [process.argv[3]] : ['session', 'stay'];
const base = `http://localhost:${port}`;
const tokenOf = html => html.match(/name="__RequestVerificationToken"[^>]*value="([^"]+)"/)[1];
// A request whose body arrives only when release() is called; resolves to its status and Set-Cookie list
const held = cookie => {
  let release; const answer = new Promise((resolve, reject) => {
    const req = http.request(base + '/Settings?handler=ChangePassword', { method: 'POST', headers: {
      cookie: `inv_session=${cookie}`, 'content-type': 'application/x-www-form-urlencoded', 'content-length': 11 } },
    res => { res.resume(); res.on('end', () => resolve({ status: res.statusCode, cookies: res.headers['set-cookie'] || [] })); });
    req.on('error', reject); req.flushHeaders(); req.write('a=1&');
    release = () => req.end('b=22&c'); // 4 + 7 bytes
  });
  return { answer, release: () => release() };
};
const get = (cookie, path = '/api/metadata') => fetch(base + path, { headers: { cookie: `inv_session=${cookie}` }, redirect: 'manual' })
  .then(r => ({ status: r.status, cookies: r.headers.getSetCookie() }));
const signedIn = async c => (await fetch(base + '/Inventory', { headers: { cookie: `inv_session=${c}` }, redirect: 'manual' })).status === 200;
const pause = ms => new Promise(r => setTimeout(r, ms));
const fresh = t => Math.abs(session(file, t).RenewedAt - Date.now()) < 60e3; // just renewed
const setsCookie = answers => answers.filter(a => sessionOf(a.cookies) !== undefined).length;

{ const s = await open(port); await s.browser.close(); } // the test admin exists
for (const kind of kinds) {
  const stay = kind === 'stay', age = (stay ? 2 : 5) * 3600e3; // due for renewal, still counts
  const due = async () => { const { cookie } = await signIn(port, stay); ageSession(file, cookie, age); return cookie; };
  // 1. restore
  const backupFile = dir + 'rb-late.db';
  execFileSync('python3', ['-c', 'import sqlite3,sys;s=sqlite3.connect(sys.argv[1]);d=sqlite3.connect(sys.argv[2]);s.backup(d);d.close()', file, backupFile]);
  for (let round = 0; round < 3; round++) {
    const A = await due(), B = await due();
    const tabA = held(A), deviceB = held(B);
    const renewed = await until(() => [A, B].every(fresh)); // both have been checked
    let r = await fetch(base + '/Settings?tab=database', { headers: { cookie: `inv_session=${A}` }, redirect: 'manual' });
    const fd = new FormData(); fd.set('__RequestVerificationToken', tokenOf(await r.text())); fd.set('backupFile', new Blob([fs.readFileSync(backupFile)]), 'b.db');
    // device B goes on renewing while the restore runs
    let restoring = true; const busy = (async () => { const all = []; while (restoring) all.push(await get(B)); return all; })();
    r = await fetch(base + '/Settings?handler=RestoreBackup', { method: 'POST', body: fd, headers: { cookie: `inv_session=${A}` }, redirect: 'manual' });
    restoring = false; const during = await busy;
    const mine = sessionOf(r.headers.getSetCookie()), restored = `${r.status} ${r.headers.get('location')}`;
    tabA.release(); deviceB.release();
    const late = [await tabA.answer, await deviceB.answer];
    console.log(`     restore ${round} (${kind}, due: ${renewed ? 'renewed at the check' : 'NOT renewed'}): restore -> ${restored}; late answers ${late.map(a => a.status).join(' ')}; device B meanwhile ${during.map(a => a.status).join(' ')}`);
    ok(renewed && mine && !setsCookie([...late, ...during]), `${kind}: restore ${round}: the renewals checked before it write no cookie, the restore gives A a new sign-in`);
    ok(await signedIn(mine) && !(await signedIn(A)), `${kind}: restore ${round}: the restoring device is signed in with it (its cookie from before is not)`);
    ok(!(await signedIn(B)), `${kind}: restore ${round}: the other device is signed out`);
  }

  // 2. sign-out in tab A while tab B fires 20 requests due for renewal: 10 checked before the sign-out and answered after
  // it, 10 sent at the same time as the sign-out
  {
    // The page for the token renews the row, so it is aged after it: the held requests are due again and renew it
    const C = await due(), html = await (await fetch(base + '/Inventory', { headers: { cookie: `inv_session=${C}` } })).text();
    ageSession(file, C, age);
    const slow = Array.from({ length: 10 }, () => held(C));
    const renewed = await until(() => fresh(C));
    await pause(300); // one of the 10 renewed it, the others are checked in this time
    ageSession(file, C, age); // and the requests sent at the same time as the sign-out are due too
    const out = fetch(base + '/Auth/Logout', { method: 'POST', body: new URLSearchParams({ __RequestVerificationToken: tokenOf(html) }),
      headers: { cookie: `inv_session=${C}` }, redirect: 'manual' });
    const quick = await Promise.all(Array.from({ length: 10 }, (_, i) => get(C, i % 2 ? '/Inventory' : '/api/metadata')));
    const r = await out; const outSet = r.headers.getSetCookie();
    slow.forEach(s => s.release()); const late = await Promise.all(slow.map(s => s.answer));
    console.log(`     sign-out (${kind}): ${r.status} ${r.headers.get('location')}; at the same time ${quick.map(a => a.status).join(' ')}; late answers ${late.map(a => a.status).join(' ')}`);
    ok(renewed, `#63: ${kind}: the held requests were due and renewed the sign-in before the sign-out`);
    ok(r.status === 302 && sessionOf(outSet) === '' && session(file, C).EndedAt > 0, `#63: ${kind}: the sign-out deletes tab A's cookie and ends the sign-in`);
    ok(!setsCookie([...quick, ...late]), `#63: ${kind}: none of tab B's 20 answers sets the cookie again`);
    ok(!(await signedIn(C)), `#63: ${kind}: tab B, still holding the cookie, is signed out; tab A has none`);
  }
}
summary();
