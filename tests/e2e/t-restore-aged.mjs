// t-restore-aged.mjs <port> [session|stay]: #61 in a fixed order. The admin restores a backup, and its answer gives this
// device a new sign-in. Then the answer to a request of another tab of the same browser arrives, sent with the cookie from
// before the restore. That sign-in is aged first (ageSession), up to past half its lifetime, where it is due for renewal.
// The admin must still be signed in afterwards: that answer must not delete or set the cookie (#61, fixed by #64; since
// #65 step 5 a renewal never writes one). Both kinds of sign-in if none is named.
import { execFileSync } from 'child_process'; import fs from 'node:fs';
import { open, ok, summary, signIn, dbFile, ageSession, sessionOf } from './lib.mjs';
const port = +process.argv[2], dir = new URL(`./.data/${port}/`, import.meta.url).pathname, base = `http://localhost:${port}`, file = dbFile(port);
const kinds = process.argv[3] ? [process.argv[3]] : ['session', 'stay'];
const said = c => c === undefined ? 'no cookie' : c === '' ? 'deletes the cookie' : 'sets a cookie';
{ const s = await open(port); await s.browser.close(); } // the test admin exists
const backup = dir + 'restore-aged.db';
execFileSync('python3', ['-c', 'import sqlite3,sys;s=sqlite3.connect(sys.argv[1]);d=sqlite3.connect(sys.argv[2]);s.backup(d);d.close()', file, backup]);
for (const kind of kinds) {
  const stay = kind === 'stay'; let { cookie: C } = await signIn(port, stay);
  for (const h of stay ? [0, 2, 24 * 16] : [0, 1, 3.9, 4.1, 6]) {
    let r = await fetch(base + '/Settings?tab=database', { headers: { cookie: `inv_session=${C}` }, redirect: 'manual' });
    if (r.status !== 200) { ok(false, `${kind}: signed in before the restore, ${h} h`, r.status); break; }
    const token = (await r.text()).match(/name="__RequestVerificationToken"[^>]*value="([^"]+)"/)[1];
    if (h) ageSession(file, C, h * 3600e3);
    const fd = new FormData(); fd.set('__RequestVerificationToken', token); fd.set('backupFile', new Blob([fs.readFileSync(backup)]), 'b.db');
    r = await fetch(base + '/Settings?handler=RestoreBackup', { method: 'POST', body: fd, headers: { cookie: `inv_session=${C}` }, redirect: 'manual' });
    const mine = sessionOf(r.headers.getSetCookie());
    // the other tab's request, with the cookie from before; the browser keeps the Set-Cookie that comes last
    const other = await fetch(base + '/api/metadata', { headers: { cookie: `inv_session=${C}` }, redirect: 'manual' }), o = sessionOf(other.headers.getSetCookie());
    const jar = o !== undefined ? o : mine ?? C;
    const after = await fetch(base + '/Inventory', { headers: { cookie: `inv_session=${jar}` }, redirect: 'manual' });
    ok(after.status === 200 && o === undefined && mine, `#61: ${kind}: restore, then the late answer to another tab with the cookie from before, ${h} h old: the admin stays signed in`,
      `restore ${r.status}, ${said(mine)}; other tab ${other.status}, ${said(o)}; then ${after.status} ${after.headers.get('location') || ''}`);
    if (mine) C = mine; // the next round goes on with the sign-in the restore gave
  }
}
summary();
