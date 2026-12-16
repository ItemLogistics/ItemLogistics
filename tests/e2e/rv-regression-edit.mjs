// rv-regression-edit.mjs <port>: changes of a user and the sign-ins they end (#56). The admin changes the own name: this
// device stays signed in (and lasting), another device of the admin too. The admin makes the manager a Viewer: the
// manager's sign-in ends; signed in again, the manager is a Viewer. Makes its user rv-mgr itself.
import { open, ok, summary, addUsers, PASS } from './lib.mjs'; import { DatabaseSync } from 'node:sqlite';
const port = +process.argv[2];
const db = new DatabaseSync(new URL(`./.data/${port}/inventory-dev.db`, import.meta.url).pathname, { readOnly: true, timeout: 20000 });
const id = n => db.prepare('select Id from Users where Username=?').get(n).Id;
const { browser, page: setup } = await open(port);
const made = await addUsers(setup, [['rv-mgr', 'Manager']]); ok(made[0].includes('success='), 'user rv-mgr made', made[0]);
await setup.context().close();
async function login(n, stay) {
  const ctx = await browser.newContext({ baseURL: `http://localhost:${port}` }); const p = await ctx.newPage();
  await p.goto('/Auth/Login'); await p.fill('#username', n); await p.fill('#password', PASS); if (stay) await p.check('#stay');
  await Promise.all([p.waitForURL(u => !u.pathname.startsWith('/Auth/')), p.click('#login-btn')]); return { ctx, p };
}
const signed = async ctx => (await ctx.request.get('/', { maxRedirects: 0 })).status() === 200;
const lasting = async ctx => (await ctx.cookies()).find(c => c.name === '.AspNetCore.Cookies')?.expires !== -1;
async function post(p, handler, fields) {
  await p.goto('/Settings?tab=users');
  return p.evaluate(async ([h, f]) => {
    const body = new URLSearchParams({ ...f, __RequestVerificationToken: document.querySelector('input[name=__RequestVerificationToken]').value });
    const r = await fetch('/Settings?handler=' + h, { method: 'POST', body }); return decodeURIComponent(new URL(r.url).search);
  }, [handler, fields]);
}
const a = await login('testadmin', true), a2 = await login('testadmin', false), m = await login('rv-mgr', true);
let r = await post(a.p, 'EditUser', { 'edit.UserId': id('testadmin'), 'edit.FirstName': 'Test2', 'edit.LastName': 'Admin', 'edit.Email': 'admin@example.test',
  'edit.Role': 'Admin', 'edit.IsActive': 'true' });
ok(r.includes('success='), 'admin changes the own name', r);
ok(await signed(a.ctx) && await lasting(a.ctx), 'this device stays signed in, still lasting');
ok(await signed(a2.ctx), 'the other device of the admin stays signed in (a new name ends no sign-in)');
r = await post(a.p, 'EditUser', { 'edit.UserId': id('rv-mgr'), 'edit.FirstName': 'rv-mgr', 'edit.Role': 'Viewer', 'edit.IsActive': 'true' });
ok(r.includes('success='), 'admin makes the manager a Viewer', r);
ok(!await signed(m.ctx), 'the manager\'s device is signed out');
const m2 = await login('rv-mgr', false); await m2.p.goto('/Terminal');
ok(new URL(m2.p.url()).pathname === '/', 'signed in again: a Viewer now, the Terminal sends to the start page', m2.p.url());
r = await post(a.p, 'EditUser', { 'edit.UserId': id('rv-mgr'), 'edit.FirstName': 'rv-mgr', 'edit.Role': 'Manager', 'edit.IsActive': 'true' });
ok(r.includes('success='), 'role given back', r);
db.close(); await browser.close(); summary();
