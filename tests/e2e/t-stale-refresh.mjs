// t-stale-refresh.mjs <port> [session|stay]: a sign-in cookie that no longer counts (its stamp is changed in the
// database, as a new password does), sent at ages up to nearly its whole lifetime (ticketforge moves it back). Every
// answer sends it to the sign-in (the API: 401). No answer sets it again: once half of a cookie's time is over, the
// built-in sliding renewal would otherwise give the rejected cookie a new lifetime on every request, and it would never
// run out. Known issue #61, still open on master: the answers delete the cookie, so "#61 (known issue): ... no answer
// deletes the cookie" fails until #61 is fixed. Both kinds of cookie if none is named.
import { execFileSync } from 'child_process'; import { homedir } from 'os';
import { open, ok, summary, ticketforge, signIn } from './lib.mjs';
const port = +process.argv[2], dir = new URL(`./.data/${port}/`, import.meta.url).pathname, base = `http://localhost:${port}`;
const kinds = process.argv[3] ? [process.argv[3]] : ['session', 'stay'];
const forge = (...a) => execFileSync(homedir() + '/.dotnet/dotnet', [ticketforge(), dir + 'keys', ...a]).toString().trim();
const newStamp = () => execFileSync('python3', ['-c', "import sqlite3,sys;d=sqlite3.connect(sys.argv[1]);d.execute(\"UPDATE Users SET SecurityStamp='STALE'||hex(randomblob(8)) WHERE Username='testadmin'\");d.commit()", dir + 'inventory-dev.db']);
// One request with the cookie: its status, sent to the sign-in?, and what its answer does to the cookie.
const hit = async (cookie, path) => {
  const r = await fetch(base + path, { headers: { cookie: `.AspNetCore.Cookies=${cookie}` }, redirect: 'manual' });
  const sc = r.headers.getSetCookie().find(s => s.startsWith('.AspNetCore.Cookies='));
  return { status: r.status, toLogin: r.status === 302 && /\/Auth\/Login/.test(r.headers.get('location') || ''), set: sc === undefined ? undefined : /=([^;]*)/.exec(sc)[1] };
};
{ const s = await open(port); await s.browser.close(); } // the test admin exists
for (const kind of kinds) {
  const stay = kind === 'stay', { cookie } = await signIn(port, stay);
  newStamp();
  const counts = [], setAgain = [], deleted = [];
  for (const h of stay ? [0, 2, 24 * 16, 24 * 29] : [0, 1, 3.9, 4.1, 5, 7.9]) {
    const aged = h ? forge('age', cookie, String(h)) : cookie;
    for (const path of ['/Inventory', '/api/metadata', '/Auth/Login']) {
      const x = await hit(aged, path);
      const refused = path === '/Inventory' ? x.toLogin : path === '/api/metadata' ? x.status === 401 : x.status === 200;
      if (!refused) counts.push(`${h} h ${path}: ${x.status}`);
      let what = x.set === undefined ? 'nothing' : x.set === '' ? 'deletes it' : 'sets it again';
      if (x.set) { // the cookie that was set again must not count either
        setAgain.push(`${h} h ${path}`); const y = await hit(x.set, '/Inventory'); what += `, and that one gets ${y.status}`;
        if (!y.toLogin) counts.push(`${h} h ${path}: the cookie set again gets ${y.status}`);
      }
      if (x.set === '') deleted.push(`${h} h ${path}`);
      console.log(`     ${kind}, ${h} h old, ${path}: ${x.status}; the answer ${what}`);
    }
  }
  ok(!counts.length, `${kind}: the old cookie counts nowhere, at no age`, counts.join(', '));
  ok(!setAgain.length, `${kind}: no answer sets the old cookie again, also past half its lifetime`, setAgain.join(', '));
  ok(!deleted.length, `#61 (known issue): ${kind}: no answer deletes the cookie`, deleted.join(', '));
}
summary();
