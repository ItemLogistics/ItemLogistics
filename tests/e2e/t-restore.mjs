// t-restore.mjs <port>: restoring backups while the app is in use (#39): 15 restores under load, the .bak, a text file
// and a damaged file refused, a 200 MB backup. Last, load through the admin's own cookie (#61). The admin who restores
// stays signed in through every restore: a restore that signs this device out is counted (and signed in again, so that
// the rest still runs).
import { open, ok, summary, apiPost, until, PASS } from './lib.mjs'; import { DatabaseSync } from 'node:sqlite'; import fs from 'node:fs';
const port = +process.argv[2]; const dir = new URL(`./.data/${port}/`, import.meta.url).pathname, live = dir + 'inventory-dev.db';
const { browser, context, page } = await open(port, { locale: 'de-DE', acceptDownloads: true });
const errs = []; page.on('pageerror', e => errs.push(e.message)); const asked = new Set(); page.on('dialog', d => { asked.add(d.message()); return d.accept(); });
const q = (f, sql, ...a) => { const d = new DatabaseSync(f, { readOnly: true, timeout: 20000 }); try { return d.prepare(sql).all(...a); } finally { d.close(); } };
const run = (f, sql) => { const d = new DatabaseSync(f, { timeout: 20000 }); d.exec(sql); d.close(); };
const backup = async name => {
  await page.goto('/Settings?tab=database');
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('a[href*="DownloadBackup"]')]);
  const f = dir + name; await dl.saveAs(f); return f;
};
const signedOutBy = [];
// The page goes on with the answer, or stays and says why nothing was restored (server/browser/settings-database.ts)
const stays = async () => { const why = page.locator('form[data-max-bytes] [role=status].alert-danger'); await why.waitFor({ timeout: 150000 }); throw new Error('the page stays: ' + await why.innerText()); };
const restore = async f => {
  await page.goto('/Settings?tab=database'); await page.setInputFiles('[name=backupFile]', f); const t = Date.now();
  await Promise.all([Promise.race([page.waitForNavigation({ timeout: 150000 }), stays()]), page.click('form[action*="RestoreBackup"] button[type=submit]')]);
  const done = { ms: Date.now() - t, text: (await page.locator('.alert:visible').first().innerText().catch(() => page.url()))?.trim() };
  if (new URL(page.url()).pathname === '/Auth/Login') {
    signedOutBy.push(done.text);
    await page.fill('#username', 'testadmin'); await page.fill('#password', PASS);
    await Promise.all([page.waitForURL(u => !u.pathname.startsWith('/Auth/')), page.click('#login-btn')]);
  }
  return done;
};
const item = q(live, 'select Id from InventoryItems where ItemType=0 order by Quantity desc limit 1')[0].Id;
const tally = codes => s => { codes[s] = (codes[s] || 0) + 1; };

// Load from other programs through API keys, one per loop: each key may send 600 requests at once, then 20 a second
// (#65 step 7h), and a 429 is load that never reaches the database. The keys are made before the backup, so every restore
// has them; their requests carry no sign-in of a person, so a restore does not end them. A loop that has used up most of
// the 600 slows down to 18 a second, or slow restores beside fast changes would end in 429.
run(live, "insert or replace into AppSettings(Key,Value,UpdatedAt) values('module.api.enabled','true','2026-01-01 00:00:00')");
await page.goto('/Inventory');
const keys = [];
for (let i = 0; i < 4; i++) keys.push((await (await apiPost(page, '/api/apikeys', { name: 'restore load ' + i })).json()).key);
const b = await backup('b.db'); const n = q(b, 'select count(*) n from InventoryItems')[0].n;
ok(n > 10, 'backup holds the live data', n + ' items');
run(b, "update InventoryItems set Name='R-'||Name; insert or replace into AppSettings(Key,Value,UpdatedAt) values('general.timezone','Asia/Tokyo','2026-01-01 00:00:00')");
let stop = false; const codes = {};
const apiLoad = async (_, i) => {
  const start = Date.now(); let sent = 0;
  while (!stop) for (const p of ['restock', 'consume']) {
    while (sent > 500 + (Date.now() - start) * 0.018) await new Promise(r => setTimeout(r, 50));
    sent++;
    const s = await fetch(`http://127.0.0.1:${port}/api/v1/consumables/${item}/${p}`, { method: 'POST',
      headers: { 'X-Api-Key': keys[i], 'Content-Type': 'application/json' }, body: JSON.stringify({ quantity: 1 }) }).then(r => r.status, () => 'err');
    tally(codes)(s);
  }
};
let loops = Array.from({ length: 4 }, apiLoad);
let good = 0, max = 0, last;
for (let i = 0; i < 15; i++) {
  // Changes go in between two restores, however slow they are
  const changed = codes[200] || 0; await until(() => (codes[200] || 0) >= changed + 8);
  run(live, "update InventoryItems set Name='old'"); last = await restore(b); max = Math.max(max, last.ms);
  const names = q(live, "select count(*) n from InventoryItems where Name not like 'R-%'")[0].n, chk = q(live, 'pragma integrity_check')[0].integrity_check;
  if (!names && chk === 'ok') good++; else console.log('     round', i, names, chk, last.text);
}
stop = true; await Promise.all(loops);
ok(good === 15, '15 restores under load intact', good + ', slowest ' + max + ' ms, changes ' + JSON.stringify(codes));
ok((codes[200] || 0) > 100 && !codes[401] && !codes[429], 'the load went on through every restore', JSON.stringify(codes));
console.log('     message:', last.text);
ok(await page.evaluate(() => document.documentElement.outerHTML.includes('Asia/Tokyo')), 'time zone of the backup is used at once');
ok(q(live + '.bak', 'pragma integrity_check')[0].integrity_check === 'ok', '.bak is intact');
ok(q(live + '.bak', "select count(*) n from InventoryItems where Name='old'")[0].n > 0, '.bak has the previous data');
// A text file and a damaged copy of the backup are refused with the message for it, and nothing changes.
const refused = 'Diese Datei ist keine unbeschädigte Sicherung von ItemLogistics. Es wurde nichts geändert.';
const restored = () => q(live, "select count(*) n from InventoryItems where Name like 'R-%'")[0].n;
const txt = dir + 'x.db'; fs.writeFileSync(txt, 'Name;Menge'); let r = await restore(txt);
ok(r.text === refused && restored() === n, 'a text file is refused, nothing changed', r.text);
fs.copyFileSync(b, txt); const fd = fs.openSync(txt, 'r+'); fs.writeSync(fd, Buffer.alloc(40000, 0xAB), 0, 40000, 40960); fs.closeSync(fd);
r = await restore(txt);
ok(r.text === refused && restored() === n, 'a damaged backup is refused, nothing changed', r.text);
run(b, 'create table Filler(x); with recursive n(i) as (select 1 union all select i+1 from n where i<200) insert into Filler select randomblob(1000000) from n;');
console.log('     big file MB', (fs.statSync(b).size / 1e6).toFixed(0));
try {
  r = await restore(b); console.log('     big:', r.ms, 'ms', r.text);
  ok(q(live, "select count(*) n from sqlite_master where name='Filler'")[0].n === 1, 'big backup restored');
} catch (e) { ok(false, 'big backup', e.message.split('\n')[0]); }
ok(asked.size === 1 && [...asked][0].endsWith(' Der Server behält die vorherigen Daten bis zur nächsten Wiederherstellung als inventory.db.bak.') && fs.existsSync(dir + 'inventory-dev.db.bak'),
  'the question before a restore names the copy the server keeps, and it is there', [...asked].join(' | '));
ok(!errs.length, 'no script errors', errs.join());

// #61 ("Restoring a backup can sign out the admin who restores it"): other tabs of the same browser load the app through
// the admin's own cookie while the admin restores. A request that left with the cookie from before the restore is
// rejected (that is right), and its answer must leave the browser's new cookie alone. With the loops this depends on
// timing, so each round also sends one such late request on purpose. It runs last, as it used to end the admin's sign-in.
run(b, 'drop table Filler; vacuum');
await page.goto('/Inventory');
// The token of the page's sign-in, which a restore replaces (#65 step 5): taken again from each page signedOut() opens
const tokenOfPage = () => page.evaluate(() => document.querySelector('#af-token,[name=__RequestVerificationToken]').value);
let token = await tokenOfPage();
const cookieCodes = {}; stop = false;
const cookieLoad = async () => {
  while (!stop) for (const p of ['restock', 'consume']) {
    const res = await context.request.post('/api/inventory/' + p, { headers: { RequestVerificationToken: token }, data: { itemId: item, quantity: 1 },
      maxRedirects: 0 }).catch(() => null);
    tally(cookieCodes)(res ? res.status() : 'err');
  }
};
loops = Array.from({ length: 4 }, cookieLoad);
const signedOut = async () => { await page.goto('/Settings?tab=database'); const out = new URL(page.url()).pathname.startsWith('/Auth/'); if (!out) token = await tokenOfPage(); return out; };
let rounds = 0, why = '';
try {
  for (let i = 0; i < 3 && !why; i++) {
    if (await signedOut()) { why = 'signed out before restore ' + (i + 1); break; }
    const before = (await context.cookies()).find(c => c.name === 'inv_session')?.value;
    await restore(b); rounds++; token = await tokenOfPage();
    const late = await context.request.get('/api/inventory/form-data', { headers: { Cookie: 'inv_session=' + before }, maxRedirects: 0 });
    tally(cookieCodes)('late ' + late.status());
    await page.waitForTimeout(1500); // the requests of the loops that left with the old cookie come back
    if (await signedOut()) why = 'signed out after restore ' + (i + 1);
  }
} catch (e) { why = 'error after ' + rounds + ' restores: ' + e.message.split('\n')[0]; }
stop = true; await Promise.all(loops);
ok(!why, '#61: the admin who restores stays signed in while other tabs of the same browser are busy',
  (why || rounds + ' restores, still signed in') + ', requests ' + JSON.stringify(cookieCodes));
ok(!signedOutBy.length, 'the admin who restores stays signed in through every restore', signedOutBy.length + ' times: ' + signedOutBy[0]);
await browser.close(); summary();
