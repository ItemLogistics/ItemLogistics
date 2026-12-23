// t-restore-upload.mjs <port> [room]: the restore form of Node's Settings page (#65 step 11): the question, the progress of the upload, a file of
// 100 MB on a slow line that is refused while it is still being sent, because another backup is being restored right now, then the
// restore itself. The text must be the server's own or "The upload was not complete. Nothing was changed.", never the one about a
// connection lost during the restore. "room": only a file of 1000 MB that is refused, as the data folder has less than the 4 GB
// it needs (t-restore-upload.sh starts the app so). While the page is still .NET's (server/forwarded-routes.json), whose form is
// sent as it is, there is nothing to test here; Node's must have the mark its script looks for.
import { open, ok, summary, dbFile, restoreFile } from './lib.mjs'; import { DatabaseSync } from 'node:sqlite'; import fs from 'node:fs';
const port = +process.argv[2], room = process.argv[3] === 'room', live = dbFile(port), dir = new URL(`./.data/${port}/`, import.meta.url).pathname;
const NOTHING = 'Die Datei wurde nicht vollständig übertragen. Es wurde nichts geändert.';
const LOST = 'Die Verbindung ist beim Einspielen';
const { browser, context, page } = await open(port, { locale: 'de-DE' });
const errs = [], asked = []; let answer = true; page.on('pageerror', e => errs.push(e.message));
page.on('dialog', d => { asked.push(d.message()); return answer ? d.accept() : d.dismiss(); });
await page.goto('/Settings?tab=database');
const node = JSON.parse(fs.readFileSync(new URL('../../server/forwarded-routes.json', import.meta.url), 'utf8')).some(r => r.pattern === '/Settings');
if (node && !await page.locator('form[data-max-bytes]').count()) { ok(false, 'the form of Node\'s page has its mark, data-max-bytes'); await browser.close(); summary(); process.exit(1); }
if (!node) {
  ok(await page.locator('form[action*="RestoreBackup"]').count() === 1, 'the page is still the one of the .NET app: nothing to test'); await browser.close(); summary(); process.exit();
}
const db = (sql, ...a) => { const d = new DatabaseSync(live, { timeout: 20000 }); try { return d.prepare(sql).all(...a); } finally { d.close(); } };
// Copies of the database: beside it, never in out-<port>, which the CI keeps, and gone on every way out
const small = dir + 'small.db', big = dir + 'big.db', tidy = () => { for (const f of [small, big]) fs.rmSync(f, { force: true }); }; tidy(); process.on('exit', tidy);
if (room) { fs.writeFileSync(big, ''); fs.truncateSync(big, 1000 * 1048576); } // takes no room itself
else { db('vacuum into ?', small); fs.copyFileSync(small, big); const d = new DatabaseSync(big); d.exec("update InventoryItems set Name='Big'; create table Filler(x); with recursive n(i) as (select 1 union all select i+1 from n where i<100) insert into Filler select randomblob(1050000) from n;"); d.close(); }
const note = page.locator('form[data-max-bytes] [role=status]'), text = () => note.innerText();
const settled = async (ms = 60000) => { await note.locator('xpath=self::*[contains(@class,"alert-danger")]').or(page.locator('.alert-danger.alert-dismissible')).first().waitFor({ timeout: ms });
  return (await page.locator('.alert-danger').first().innerText()).trim(); };
const send = async f => { await page.goto('/Settings?tab=database'); await page.setInputFiles('[name=backupFile]', f); await page.click('form[action*="RestoreBackup"] button[type=submit]'); };
const cdp = await context.newCDPSession(page); await cdp.send('Network.enable');
const line = bytes => cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: bytes });

if (room) {
  // An earlier restore may have left its .bak
  const own = live.replace(/[^/]*$/, ''), copies = () => fs.readdirSync(own).filter(f => f.includes('.bak')).map(f => f + fs.statSync(own + f).mtimeMs).join(), before = copies();
  const disk = fs.statfsSync(own); ok(disk.bavail * disk.bsize < 4 * 1000 * 1048576, 'the disk has less room than the file needs');
  await line(5e6); await send(big); const t = await settled();
  ok(t === NOTHING || /sind \d+ MB frei, nötig sind \d+ MB/.test(t), 'too little room: the text says that nothing was changed', t);
  ok(db('select count(*) n from InventoryItems')[0].n > 0 && copies() === before, 'the data is there, and no copy of it was made');
  await browser.close(); summary(); process.exit();
}
// Another restore, which waits for a lock this test holds
const names = () => db("select count(*) n from InventoryItems where Name='Big'")[0].n;
const other = new DatabaseSync(live, { timeout: 20000 }); other.exec('begin immediate');
const first = restoreFile(context, fs.readFileSync(small));
for (let i = 0; i < 400 && !fs.existsSync(live + '.bak.new'); i++) await new Promise(r => setTimeout(r, 50));
ok(fs.existsSync(live + '.bak.new'), 'another restore is under way');
await line(5e6); await send(big);
const busy = await settled();
ok(busy === NOTHING || busy === 'Gerade wird schon eine Sicherung eingespielt. Bitte erneut versuchen, wenn das fertig ist.', 'refused while 100 MB are being sent: the right one of the texts', busy);
ok(!busy.startsWith(LOST) && !names(), 'and nothing was changed');
other.exec('commit'); other.close();
const done = await first; ok(decodeURIComponent(done.location).startsWith('/Settings?tab=database&success='), 'the other restore ended well', done.location);

// The question answered with no: nothing is sent
answer = false; await send(small); await page.waitForTimeout(500);
ok(asked.length === 2 && asked.every(q => q.startsWith('Aktuelle Datenbank durch diese Sicherung ersetzen?')), 'the question comes first', asked.at(-1)); ok(!await note.innerText(), 'answered with no: nothing is sent'); answer = true;

// The restore itself: progress, then the text while the server works, then the page with the message; still signed in
const seen = new Set(); await page.exposeFunction('sawNote', t => seen.add(t));
await line(40e6); await page.goto('/Settings?tab=database');
await page.evaluate(() => new MutationObserver(() => window.sawNote(document.querySelector('form [role=status]').textContent)).observe(document.querySelector('form [role=status]'), { childList: true, characterData: true, subtree: true }));
await page.setInputFiles('[name=backupFile]', big);
await Promise.all([page.waitForURL(/success=/, { timeout: 150000 }), page.click('form[action*="RestoreBackup"] button[type=submit]')]);
const all = [...seen];
ok(all.filter(t => /^Wird übertragen: \d+ %$/.test(t)).length > 3 && all.some(t => t.startsWith('Die Sicherung wird geprüft')), 'the progress and the text while the server works', all.slice(-3).join(' | '));
ok((await page.locator('.alert-success').innerText()).startsWith('Datenbank wiederhergestellt') && names() > 0, 'restored, with the message');
await page.goto('/Inventory'); ok(new URL(page.url()).pathname === '/Inventory', 'still signed in');
ok(!fs.existsSync(live + '.bak.new') && !fs.readdirSync(live.replace(/[^/]*$/, '') + 'backups/transfer').length, 'no file of the transfers is left');
// No token, nothing stored
const r = await context.request.post('/Settings?handler=RestoreBackup', { headers: { 'Content-Type': 'application/octet-stream' }, data: fs.readFileSync(small), maxRedirects: 0 });
ok(r.status() === 400, 'without the token of the form: refused', r.status());
ok(!errs.length, 'no script errors', errs.join(' | ')); await browser.close(); summary();
