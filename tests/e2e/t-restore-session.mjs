// t-restore-session.mjs <port> <user>: a session sign-in stays a session sign-in across a restore.
import { launch } from './lib.mjs';
const [port, user] = [+process.argv[2], process.argv[3] || 'testadmin']; const PASS = 'Local-Test-Only-42!';
const browser = await launch();
const ctx = await browser.newContext({ baseURL: `http://localhost:${port}` }); const page = await ctx.newPage();
await page.goto('/Auth/Login'); await page.fill('#username', user); await page.fill('#password', PASS);
await Promise.all([page.waitForURL(u => !u.pathname.startsWith('/Auth/')), page.click('#login-btn')]);
const bytes = Buffer.from(await (await ctx.request.get('/Settings?handler=DownloadBackup')).body());
await page.goto('/Settings?tab=database');
const r = await page.evaluate(async b64 => { const fd = new FormData(); fd.append('backupFile', new Blob([Uint8Array.from(atob(b64), c => c.charCodeAt(0))]), 'b.db');
  fd.append('__RequestVerificationToken', document.querySelector('input[name=__RequestVerificationToken]').value);
  const r = await fetch('/Settings?handler=RestoreBackup', { method: 'POST', body: fd }); return new URL(r.url).pathname + new URL(r.url).search; }, bytes.toString('base64'));
const c = (await ctx.cookies()).find(c => c.name === '.AspNetCore.Cookies');
const ok = r.startsWith('/Settings?tab=database') && c && c.expires === -1 && (await ctx.request.get('/', { maxRedirects: 0 })).status() === 200;
console.log(`${ok ? 'PASS' : 'FAIL'} session sign-in across a restore: ${decodeURIComponent(r).slice(0, 40)}…, cookie expires=${c?.expires}`);
await browser.close(); process.exit(ok ? 0 : 1);
