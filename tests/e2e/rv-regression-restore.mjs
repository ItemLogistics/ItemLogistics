// rv-regression-restore.mjs <port>: backup, then the admin changes the own password, then restores the backup (#56): the
// admin stays signed in through both, and the next page is the database tab with the success message.
import { open, ok, summary } from './lib.mjs';
import { writeFileSync } from 'fs';
const port = +process.argv[2];
const PASS = 'Local-Test-Only-42!', NEW = 'Another-Pass-77!';
const { browser, context, page } = await open(port);
const base = `http://localhost:${port}`;
const signedIn = async ctx => { const r = await ctx.request.get('/', { maxRedirects: 0 }); return r.status() === 200; };

async function post(page, handler, fields, tab) {
  await page.goto('/Settings?tab=' + tab);
  return page.evaluate(async ([handler, fields]) => {
    const body = new URLSearchParams({ ...fields, __RequestVerificationToken: document.querySelector('input[name=__RequestVerificationToken]').value });
    const r = await fetch('/Settings?handler=' + handler, { method: 'POST', body });
    return r.status + ' ' + decodeURIComponent(new URL(r.url).pathname + new URL(r.url).search);
  }, [handler, fields]);
}
// 1. backup
const b = await context.request.get('/Settings?handler=DownloadBackup');
const file = new URL(`./.data/regression-backup-${port}.db`, import.meta.url).pathname;
writeFileSync(file, await b.body());
ok(b.status() === 200 && (await b.body()).length > 100000, 'backup downloaded', b.status() + ' ' + (await b.body()).length);
// 2. admin changes own password on this device
const changed = await post(page, 'ChangePassword', { currentPassword: PASS, newPassword: NEW, confirmPassword: NEW }, 'account');
ok(changed.includes('success='), 'admin changes the own password', changed);
ok(await signedIn(context), 'admin still signed in after the own change');
// 3. restore the backup (made before the change) on this device
await page.goto('/Settings?tab=database');
const r = await page.evaluate(async b64 => {
  const bytes = Uint8Array.from(atob(b64), c => c.charCodeAt(0));
  const fd = new FormData();
  fd.append('backupFile', new Blob([bytes]), 'b.db');
  fd.append('__RequestVerificationToken', document.querySelector('input[name=__RequestVerificationToken]').value);
  const r = await fetch('/Settings?handler=RestoreBackup', { method: 'POST', body: fd });
  return r.status + ' ' + decodeURIComponent(new URL(r.url).pathname + new URL(r.url).search);
}, (await b.body()).toString('base64'));
ok(r.startsWith('200 /Settings?tab=database&success='), 'restore: back on the database tab with the success message', r);
ok(await signedIn(context), 'admin still signed in after the restore');
await page.goto('/Settings?tab=database');
ok(new URL(page.url()).pathname === '/Settings', 'the next page opens, no sign-in page', new URL(page.url()).pathname + new URL(page.url()).search);
await browser.close(); summary();
