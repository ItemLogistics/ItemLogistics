// t-restore-upload.mjs <port> [room|above|below|made]: the restore form of Node's Settings page (#65 step 11): the question, the progress of the upload, a file of
// 100 MB on a slow line that is refused while it is still being sent, because another backup is being restored right now, then the
// restore itself. The text must be the server's own, also when it closes the connection while the file is on its way. "The upload was not
// complete. Nothing was changed." is only for a connection that breaks. "room": a file of 1000 MB that is refused, as the data folder has
// less than the 4 GB it needs (t-restore-upload.sh starts the app so), then the same behind a proxy that says 502, a disk that gets full while a file is on its way, a connection
// that breaks, and the next try, which works. "above", "below": only the warning for a database
// of just above and just below three quarters of what can be restored here, which "made above" and "made below" make while the app is
// stopped, in name only: a file with a hole at its end. The form must have the mark its script looks for.
import { open, ok, summary, until, out, dbFile, restoreFile } from './lib.mjs'; import { DatabaseSync } from 'node:sqlite'; import fs from 'node:fs'; import net from 'node:net'; import http from 'node:http';
const port = +process.argv[2], mode = process.argv[3], room = mode === 'room', live = dbFile(port), dir = new URL(`./.data/${port}/`, import.meta.url).pathname;
const PAGES = 3 * 2 ** 30 / 4096; // of 4096 bytes, three quarters of 4096 MB
if (mode === 'made') {
  const d = new DatabaseSync(live); d.exec('pragma wal_checkpoint(truncate)'); ok(d.prepare('pragma page_size').get().page_size === 4096, 'pages of 4096 bytes'); d.close();
  // Room for what the app writes at its start
  const pages = PAGES + (process.argv[4] === 'above' ? 1 : -4000), fd = fs.openSync(live, 'r+'), head = Buffer.alloc(100); fs.readSync(fd, head, 0, 100, 0);
  // The number of pages, which counts while the two counters of the changes are the same
  head.writeUInt32BE(pages, 28); head.copy(head, 92, 24, 28); fs.writeSync(fd, head, 0, 100, 0); fs.ftruncateSync(fd, pages * 4096); fs.closeSync(fd); summary(); process.exit();
}
const NOTHING = 'Die Datei wurde nicht vollständig übertragen. Es wurde nichts geändert.';
const LOST = 'Die Verbindung ist beim Einspielen';
const { browser, context, page } = await open(port, { locale: 'de-DE' });
const errs = [], asked = []; let answer = true; page.on('pageerror', e => errs.push(e.message));
page.on('dialog', d => { asked.push(d.message()); return answer ? d.accept() : d.dismiss(); });
await page.goto('/Settings?tab=database');
if (!await page.locator('form[data-max-bytes]').count()) { ok(false, 'the form has its mark, data-max-bytes'); await browser.close(); summary(); process.exit(1); }
if (mode === 'above' || mode === 'below') {
  const warning = page.locator('[data-size-warning]'), n = await warning.count();
  ok(n === (mode === 'above' ? 1 : 0), `just ${mode} three quarters of the limit: ${n} warnings`);
  if (n) ok(/^Die Datenbank hat 307\d MB\. Eine Sicherung lässt sich hier bis 4096 MB einspielen\./.test((await warning.innerText()).trim())
    && (await warning.boundingBox()).y < (await page.locator('a[href*="DownloadBackup"]').boundingBox()).y, 'it names both sizes, above the download', await warning.innerText());
  await page.setViewportSize({ width: 390, height: 800 }); ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'nothing sticks out at 390px');
  ok(!errs.length, 'no script errors', errs.join(' | ')); await browser.close(); summary(); process.exit();
}
const db = (sql, ...a) => { const d = new DatabaseSync(live, { timeout: 20000 }); try { return d.prepare(sql).all(...a); } finally { d.close(); } };
// Copies of the database: beside it, never in out-<port>, which the CI keeps, and gone on every way out
const small = dir + 'small.db', big = dir + 'big.db', large = dir + 'large.db', tidy = () => { for (const f of [small, big, large]) fs.rmSync(f, { force: true }); }; tidy(); process.on('exit', tidy);
if (room) { fs.writeFileSync(big, ''); fs.truncateSync(big, 1000 * 1048576); } // takes no room itself
else { db('vacuum into ?', small); fs.copyFileSync(small, big); const d = new DatabaseSync(big); d.exec("update InventoryItems set Name='Big'; create table Filler(x); with recursive n(i) as (select 1 union all select i+1 from n where i<100) insert into Filler select randomblob(1050000) from n;"); d.close(); }
const note = page.locator('form[data-max-bytes] [role=status]'), text = () => note.innerText();
const settled = async (ms = 60000) => { await note.locator('xpath=self::*[contains(@class,"alert-danger")]').or(page.locator('.alert-danger.alert-dismissible')).first().waitFor({ timeout: ms });
  return (await page.locator('.alert-danger').first().innerText()).trim(); };
const send = async (f, at = '') => { await page.goto(at + '/Settings?tab=database'); await page.setInputFiles('[name=backupFile]', f); await page.click('form[action*="RestoreBackup"] button[type=submit]'); };
const cdp = await context.newCDPSession(page); await cdp.send('Network.enable');
const line = bytes => cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: bytes });

if (room) {
  // An earlier restore may have left its .bak
  const own = live.replace(/[^/]*$/, ''), copies = () => fs.readdirSync(own).filter(f => f.includes('.bak')).map(f => f + fs.statSync(own + f).mtimeMs).join(), before = copies();
  const disk = fs.statfsSync(own); ok(disk.bavail * disk.bsize < 4 * 1000 * 1048576, 'the disk has less room than the file needs');
  await line(5e6); await send(big); const t = await settled();
  const noRoom = /^Im Datenordner \/\S+ ist zu wenig Platz: (\d+) MB sind frei, (\d+) MB werden gebraucht\. Speicherplatz freigeben und erneut wiederherstellen\. Die Daten in Verwendung wurden nicht geändert\.$/;
  ok(noRoom.exec(t)?.[2] === '4016', 'too little room: the text says so, with the folder and the numbers', t); await page.screenshot({ path: out(port) + 'room.png' });
  const same = () => db('select count(*) n from InventoryItems')[0].n > 0 && copies() === before && !(fs.existsSync(own + 'backups/transfer') && fs.readdirSync(own + 'backups/transfer').length);
  ok(same(), 'the data is there, no copy of it was made, and nothing of the upload is left');
  // A reverse proxy to which the app closes the connection, and which says 502 for it: the same text
  const proxy = http.createServer((q, a) => { const lost = () => { q.unpipe(); q.resume(); if (!a.headersSent) a.writeHead(502).end(); };
    const p = http.request({ port, host: 'localhost', path: q.url, method: q.method, headers: q.headers }, r => { if (q.url.includes('handler=RestoreBackup&')) { r.resume(); return lost(); } a.writeHead(r.statusCode, r.rawHeaders); r.pipe(a); });
    p.on('error', lost); q.pipe(p); });
  await new Promise(done => proxy.listen(0, 'localhost', done)); const codes = [], code = r => { if (r.url().includes('handler=RestoreBackup&')) codes.push(r.status()); }; page.on('response', code);
  await line(-1); await send(big, `http://localhost:${proxy.address().port}`); const behind = await settled(); page.off('response', code); proxy.close(); proxy.closeAllConnections();
  ok(noRoom.test(behind) && codes.join() === '502', 'behind a proxy that says 502: the same text', `${behind} ${codes}`); ok(same(), 'and nothing was changed or left');
  // Room for the file when it begins, and none any more once a part of it is here: another file takes the rest of the small disk
  const disk2 = fs.statfsSync(own), size = Math.min(100 * 1048576, Math.floor(disk2.bavail * disk2.bsize / 8)); fs.truncateSync(big, size); db('vacuum into ?', small);
  const filler = own + 'filler'; process.on('exit', () => fs.rmSync(filler, { force: true }));
  const under = () => until(async () => /^Wird übertragen: ([1-9]|\d\d) %$/.test(await text()));
  await line(size / 10); await send(big); ok(await under(), 'a file is on its way', await text());
  { const fd = fs.openSync(filler, 'w'), piece = Buffer.alloc(1048576); try { for (;;) fs.writeSync(fd, piece); } catch (e) { ok(e.code === 'ENOSPC', 'the disk is full now', e.message); } finally { fs.closeSync(fd); } }
  const full = await settled(); fs.rmSync(filler); ok(noRoom.test(full), 'full on the way: the same text, not that the file did not arrive', full); ok(same(), 'and nothing was changed or left');
  // The connection breaks, in a relay before the app, also when the browser sends the file once more by itself; the question for an answer goes through
  let cut = false; const sockets = new Set(), relay = net.createServer(a => { const b = net.connect(port, 'localhost'); for (const s of [a, b]) { sockets.add(s); s.on('error', () => {}); }
    a.on('data', piece => { if (cut && piece.includes('handler=RestoreBackup&')) { a.destroy(); b.destroy(); } }); a.pipe(b).pipe(a); });
  await new Promise(done => relay.listen(0, 'localhost', done)); const asks = []; page.on('response', r => { if (r.url().includes('RestoreAnswer')) asks.push(r.status()); });
  await send(big, `http://localhost:${relay.address().port}`); ok(await under(), 'the next one is on its way', await text()); cut = true; for (const s of sockets) s.destroy();
  const broken = await settled(); ok(broken === NOTHING && asks.join() === '200', 'a connection that breaks: the file did not arrive', `${broken} ${asks}`); relay.close(); await line(-1); ok(await until(same), 'and nothing was changed or left');
  // With room it works
  await send(small); await page.waitForURL(/success=/, { timeout: 60000 }); ok((await page.locator('.alert-success').innerText()).startsWith('Datenbank wiederhergestellt'), 'with room again the restore works');
  ok(!errs.length, 'no script errors', errs.join(' | '));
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
ok(busy === 'Gerade wird schon eine Sicherung eingespielt. Bitte erneut versuchen, wenn das fertig ist.', 'refused while 100 MB are being sent: the text says why', busy);
ok(!busy.startsWith(LOST) && !names(), 'and nothing was changed');
other.exec('commit'); other.close();
const done = await first; ok(decodeURIComponent(done.location).startsWith('/Settings?tab=database&success='), 'the other restore ended well', done.location);

// One MB more than the limit: refused at once, without a request
const posts = []; page.on('request', q => { if (q.method() === 'POST') posts.push(q.url()); });
fs.writeFileSync(large, ''); fs.truncateSync(large, 4097 * 1048576); await send(large);
ok(await settled() === 'Die Datei ist größer als 4096 MB.' && !posts.length, 'a file of 4097 MB is too large and is not sent', posts.join()); fs.rmSync(large);

// The question answered with no: nothing is sent
answer = false; await send(small); await page.waitForTimeout(500);
ok(asked.length === 3 && asked.every(q => q.startsWith('Aktuelle Datenbank durch diese Sicherung ersetzen?')), 'the question comes first', asked.at(-1)); ok(!await note.innerText(), 'answered with no: nothing is sent'); answer = true;

// The restore itself: progress, then the text while the server works, then the page with the message; still signed in
const seen = new Set(); await page.exposeFunction('sawNote', t => seen.add(t));
await line(5e6); await page.goto('/Settings?tab=database');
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
