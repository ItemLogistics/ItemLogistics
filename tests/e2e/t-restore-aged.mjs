// t-restore-aged.mjs <port> [session|stay]: #61 in a fixed order. The admin restores a backup, and its answer gives this
// device a new cookie. Then the answer to a request of another tab of the same browser arrives, sent with the cookie from
// before the restore. That cookie is aged first (ticketforge), up to past half its lifetime, where the built-in sliding
// renewal sets in. The admin must still be signed in afterwards. Known issue #61, still open on master: that answer
// deletes the new cookie, so these checks fail until #61 is fixed. Both kinds of cookie if none is named.
import { execFileSync } from 'child_process'; import { homedir } from 'os'; import fs from 'node:fs';
import { open, ok, summary, ticketforge, signIn } from './lib.mjs';
const port = +process.argv[2], dir = new URL(`./.data/${port}/`, import.meta.url).pathname, base = `http://localhost:${port}`;
const kinds = process.argv[3] ? [process.argv[3]] : ['session', 'stay'];
const forge = (...a) => execFileSync(homedir() + '/.dotnet/dotnet', [ticketforge(), dir + 'keys', ...a]).toString().trim();
const authOf = r => { const s = r.headers.getSetCookie().find(s => s.startsWith('.AspNetCore.Cookies=')); return s === undefined ? undefined : /=([^;]*)/.exec(s)[1]; };
const said = c => c === undefined ? 'no cookie' : c === '' ? 'deletes the cookie' : 'sets a cookie';
{ const s = await open(port); await s.browser.close(); } // the test admin exists
const backup = dir + 'restore-aged.db';
execFileSync('python3', ['-c', 'import sqlite3,sys;s=sqlite3.connect(sys.argv[1]);d=sqlite3.connect(sys.argv[2]);s.backup(d);d.close()', dir + 'inventory-dev.db', backup]);
for (const kind of kinds) {
  const stay = kind === 'stay'; let { cookie: C, af } = await signIn(port, stay);
  for (const h of stay ? [0, 2, 24 * 16] : [0, 1, 3.9, 4.1, 6]) {
    let r = await fetch(base + '/Settings?tab=database', { headers: { cookie: `${af}; .AspNetCore.Cookies=${C}` }, redirect: 'manual' });
    if (r.status !== 200) { ok(false, `${kind}: signed in before the restore, ${h} h`, r.status); break; }
    const token = /name="__RequestVerificationToken"[^>]*value="([^"]+)"/.exec(await r.text())[1];
    const old = h ? forge('age', C, String(h)) : C;
    const fd = new FormData(); fd.set('__RequestVerificationToken', token); fd.set('backupFile', new Blob([fs.readFileSync(backup)]), 'b.db');
    r = await fetch(base + '/Settings?handler=RestoreBackup', { method: 'POST', body: fd, headers: { cookie: `${af}; .AspNetCore.Cookies=${old}` }, redirect: 'manual' });
    const mine = authOf(r);
    // the other tab's request, with the cookie from before; the browser keeps the Set-Cookie that comes last
    const other = await fetch(base + '/api/metadata', { headers: { cookie: `.AspNetCore.Cookies=${old}` }, redirect: 'manual' }), o = authOf(other);
    const jar = o !== undefined ? o : mine ?? old;
    const after = await fetch(base + '/Inventory', { headers: { cookie: `.AspNetCore.Cookies=${jar}` }, redirect: 'manual' });
    ok(after.status === 200, `#61 (known issue): ${kind}: restore, then the late answer to another tab with the cookie from before, ${h} h old: the admin stays signed in`,
      `restore ${r.status}, ${said(mine)}; other tab ${other.status}, ${said(o)}; then ${after.status} ${after.headers.get('location') || ''}`);
    if (mine) C = mine; // the next round goes on with the cookie the restore gave
  }
}
summary();
