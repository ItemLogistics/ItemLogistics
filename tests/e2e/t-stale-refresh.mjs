// t-stale-refresh.mjs <port> [session|stay]: a sign-in that no longer counts (its stamp is changed in the database, as a
// new password does), sent at ages up to nearly its whole lifetime (ageSession moves its row back). Every answer sends it
// to the sign-in (the API: 401). No answer sets the cookie again, and the row is never renewed: a renewal of a rejected
// sign-in would give it a new lifetime on every request, and it would never run out. No answer deletes the cookie either
// (#61). Both kinds of sign-in if none is named.
import { execFileSync } from 'child_process';
import { open, ok, summary, signIn, dbFile, session, ageSession } from './lib.mjs';
const port = +process.argv[2], file = dbFile(port), base = `http://localhost:${port}`;
const kinds = process.argv[3] ? [process.argv[3]] : ['session', 'stay'];
const newStamp = () => execFileSync('python3', ['-c', "import sqlite3,sys;d=sqlite3.connect(sys.argv[1]);d.execute(\"UPDATE Users SET SecurityStamp='STALE'||hex(randomblob(8)) WHERE Username='testadmin'\");d.commit()", file]);
// One request with the cookie: its status, sent to the sign-in?, and what its answer does to the cookie.
const hit = async (cookie, path) => {
  const r = await fetch(base + path, { headers: { cookie: `inv_session=${cookie}` }, redirect: 'manual' });
  const sc = r.headers.getSetCookie().find(s => s.startsWith('inv_session='));
  return { status: r.status, toLogin: r.status === 302 && /\/Auth\/Login/.test(r.headers.get('location') || ''), set: sc?.match(/=([^;]*)/)[1] };
};
{ const s = await open(port); await s.browser.close(); } // the test admin exists
for (const kind of kinds) {
  const stay = kind === 'stay', { cookie } = await signIn(port, stay);
  newStamp();
  const counts = [], setAgain = [], deleted = [], renewed = [];
  let back = 0;
  for (const h of stay ? [0, 2, 24 * 16, 24 * 29] : [0, 1, 3.9, 4.1, 5, 7.9]) {
    ageSession(file, cookie, (h - back) * 3600e3); back = h;
    for (const path of ['/Inventory', '/api/metadata', '/Auth/Login']) {
      const before = session(file, cookie), x = await hit(cookie, path), after = session(file, cookie);
      const refused = path === '/Inventory' ? x.toLogin : path === '/api/metadata' ? x.status === 401 : x.status === 200;
      if (!refused) counts.push(`${h} h ${path}: ${x.status}`);
      if (after.ExpiresAt !== before.ExpiresAt || after.RenewedAt !== before.RenewedAt) renewed.push(`${h} h ${path}`);
      if (x.set) setAgain.push(`${h} h ${path}`);
      if (x.set === '') deleted.push(`${h} h ${path}`);
      console.log(`     ${kind}, ${h} h old, ${path}: ${x.status}; the answer ${x.set === undefined ? 'leaves the cookie' : x.set === '' ? 'deletes it' : 'sets it again'}`);
    }
  }
  ok(!counts.length, `${kind}: the old sign-in counts nowhere, at no age`, counts.join(', '));
  ok(!setAgain.length && !renewed.length, `${kind}: no answer sets the cookie again or renews the row, also past half its lifetime`, [...setAgain, ...renewed].join(', '));
  ok(!deleted.length, `#61: ${kind}: no answer deletes the cookie`, deleted.join(', '));
}
summary();
