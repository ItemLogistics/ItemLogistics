// t-restore-signin.mjs <port>: sign-ins across a restore (#52 part A, review fixes).
//   1. id reuse: a removed account's lasting cookie must not count for a new admin that gets the same id
//   2. the admin who restores stays signed in with the same kind of cookie
//   3. a backup without the restoring admin: sent to the login page with a message
import { launch, session } from './lib.mjs';
import { DatabaseSync } from 'node:sqlite';
import { writeFileSync, readFileSync } from 'fs';
const port = +process.argv[2];
const H = new URL('.', import.meta.url).pathname.replace(/\/$/, '');
const PASS = 'Local-Test-Only-42!';
const base = `http://localhost:${port}`;
const dbFile = `${H}/.data/${port}/inventory-dev.db`;
let failures = 0;
const check = (ok, what, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${what}${extra ? ' — ' + extra : ''}`); if (!ok) { failures++; process.exitCode = 1; } };
const browser = await launch();
const idOf = n => { const d = new DatabaseSync(dbFile, { readOnly: true }); const r = d.prepare('select Id from Users where Username=?').get(n); d.close(); return r?.Id; };
const cookieOf = async ctx => (await ctx.cookies()).find(c => c.name === 'inv_session');
const toLogin = r => r.status() === 302 && /\/Auth\/Login/.test(r.headers().location || '');
const signedIn = async ctx => { const r = await ctx.request.get('/', { maxRedirects: 0 }); return r.status() < 400 && !toLogin(r); };

async function login(name, stay, password = PASS) {
  const ctx = await browser.newContext({ baseURL: base });
  const page = await ctx.newPage();
  await page.goto('/Auth/Login');
  await page.fill('#username', name); await page.fill('#password', password);
  if (stay) await page.check('#stay');
  await Promise.all([page.waitForURL(u => !u.pathname.startsWith('/Auth/')), page.click('#login-btn')]);
  return { ctx, page };
}
async function post(page, handler, fields, tab = 'users') {
  await page.goto('/Settings?tab=' + tab);
  return page.evaluate(async ([h, f]) => {
    const body = new URLSearchParams({ ...f, __RequestVerificationToken: document.querySelector('input[name=__RequestVerificationToken]').value });
    const r = await fetch('/Settings?handler=' + h, { method: 'POST', body });
    return decodeURIComponent(new URL(r.url).pathname + new URL(r.url).search);
  }, [handler, fields]);
}
async function restore(page, bytes) {
  await page.goto('/Settings?tab=database');
  return page.evaluate(async b64 => {
    const data = Uint8Array.from(atob(b64), c => c.charCodeAt(0));
    const fd = new FormData();
    fd.append('backupFile', new Blob([data]), 'b.db');
    fd.append('__RequestVerificationToken', document.querySelector('input[name=__RequestVerificationToken]').value);
    const r = await fetch('/Settings?handler=RestoreBackup', { method: 'POST', body: fd });
    return decodeURIComponent(new URL(r.url).pathname + new URL(r.url).search);
  }, bytes.toString('base64'));
}
const download = async ctx => Buffer.from(await (await ctx.request.get('/Settings?handler=DownloadBackup')).body());

// 1. id reuse
const admin = await login('testadmin', true);
const b1 = await download(admin.ctx);
check(b1.length > 10000, 'backup downloaded', `${b1.length} bytes`);
await post(admin.page, 'AddUser', { 'Add.Username': 'intern', 'Add.Password': PASS, 'Add.Role': '3', 'Add.FirstName': 'Intern' });
const internId = idOf('intern');
const intern = await login('intern', true);
const internCookie = await cookieOf(intern.ctx);
const before = await intern.ctx.request.get('/Settings?handler=DownloadBackup', { maxRedirects: 0 });
check(before.status() !== 200, 'intern (Staff) cannot download the database', `status ${before.status()}`);

const r1 = await restore(admin.page, b1);
check(r1.startsWith('/Settings?tab=database&success='), '2. restore by the admin: back on the database tab with the success message', r1);
check(await signedIn(admin.ctx), '2. the admin stays signed in after the restore');
const ac = await cookieOf(admin.ctx);
const acDays = (ac.expires - Date.now() / 1000) / 86400;
const acRow = session(dbFile, ac.value);
check(ac.expires > 0 && Math.abs(acDays - 400) < 0.01 && acRow?.Persistent === 1 && Math.abs(acRow.ExpiresAt - Date.now() - 30 * 864e5) < 5 * 60e3,
  '2. ... and keeps a lasting sign-in (a new cookie of 400 days, 30 days on the server)', `${acDays.toFixed(4)} days`);
check(!(await signedIn(intern.ctx)), '1. the removed intern is signed out');

await post(admin.page, 'AddUser', { 'Add.Username': 'boss', 'Add.Password': PASS, 'Add.Role': '0', 'Add.FirstName': 'Boss' });
const bossId = idOf('boss');
check(bossId === internId, '1. the new admin got the removed intern\'s id', `intern ${internId}, boss ${bossId}`);
const stolen = await browser.newContext({ baseURL: base });
await stolen.addCookies([internCookie]);
const after = await stolen.request.get('/Settings?handler=DownloadBackup', { maxRedirects: 0 });
check(after.status() !== 200, '1. the intern\'s old cookie does not get the new admin\'s rights', `DownloadBackup status ${after.status()} ${after.headers().location || ''}`);
check(!(await signedIn(stolen)), '1. ... and is not signed in at all');

// 3. a backup without the restoring admin
await post(admin.page, 'AddUser', { 'Add.Username': 'admin2', 'Add.Password': PASS, 'Add.Role': '0', 'Add.FirstName': 'Second' });
const b2file = `${H}/.data/restore-signin-${port}.db`;
writeFileSync(b2file, await download(admin.ctx));
const d = new DatabaseSync(b2file);
d.prepare('PRAGMA foreign_keys=OFF').run();
d.prepare("DELETE FROM Users WHERE Username='testadmin'").run();
d.close();
const other = await login('testadmin', false);
const r3 = await restore(admin.page, readFileSync(b2file));
check(r3.startsWith('/Auth/Login'), '3. restore of data without this admin: sent to the login page', r3);
await admin.page.goto(r3);
const shown = (await admin.page.locator('.alert-success').allInnerTexts()).join(' ');
check(/wiederhergestellt|restored/.test(shown) && /Passwort|password/.test(shown), '3. the login page says why', JSON.stringify(shown));
check(!(await signedIn(admin.ctx)), '3. this device is signed out');
check(!(await signedIn(other.ctx)), '3. the admin\'s other device is signed out too');
const a2 = await login('admin2', false);
check(await signedIn(a2.ctx), '3. the admin of the restored data signs in with its password');

await browser.close();
console.log(failures ? `${failures} FAILED` : 'all passed');
process.exit(failures ? 1 : 0);
