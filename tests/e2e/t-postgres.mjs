// t-postgres.mjs <port>: what the pages show with a PostgreSQL database (#50) where a SQLite file has the backup and the restore; the tests of those
// are in sqlite-only.txt. The tab "Database" names the database and says who makes the backup, without a button, a form or their script, in both
// languages and on a phone. The old address of the download and a backup sent anyway change nothing and say the same, and the sign-in stays.
// App Info names the database, not a file.
import { dbFile, ok, open, out, restoreFile, summary, watchCalls } from './lib.mjs';
import { openDb, POSTGRES } from './db.mjs';
const port = +process.argv[2];
if (!POSTGRES) { console.log('FAIL this test is for DB=postgres'); process.exit(1); }
const SAYS = {
  'en-US': ['Database in use', 'on', 'The backup is made on the database server. It cannot be downloaded or restored here.', 'Certificates and keys are in the data folder of this server and need a backup of their own.'],
  'de-DE': ['Verwendete Datenbank', 'auf', 'Die Sicherung erfolgt auf dem Datenbankserver. Hier lässt sie sich weder herunterladen noch einspielen.', 'Zertifikate und Schlüssel liegen im Datenordner dieses Servers und brauchen eine eigene Sicherung.'],
};
const NAME = `app_${port}`, count = () => { const d = openDb(dbFile(port), { readOnly: true }); try { return d.prepare('select count(*) n from InventoryItems').get().n; } finally { d.close(); } };
const items = count();
for (const [locale, [title, on, notHere, files]] of Object.entries(SAYS)) for (const width of [1300, 390]) {
  const { browser, context, page } = await open(port, { locale, onContext: watchCalls, viewport: { width, height: 900 }, ...(width < 500 ? { hasTouch: true } : {}) });
  const errors = [], scripts = []; page.on('pageerror', e => errors.push(e.message)); page.on('request', r => { if (r.url().includes('settings-database')) scripts.push(r.url()); });
  const main = page.locator('#content-wrapper'), text = async () => (await main.innerText()).replace(/\s+/g, ' '), where = `${locale}, ${width} px`;
  await page.goto('/Settings?tab=database'); const said = await text();
  ok(said.includes(title) && said.includes(`PostgreSQL: ${NAME} ${on} `) && said.includes(notHere) && said.includes(files), `${where}: the tab names the database and says who makes the backup`, said);
  ok(await main.locator('a[href*=DownloadBackup], form[action*=Restore], input[type=file]').count() === 0 && !scripts.length, `${where}: no download, no form, no script of the restore`, scripts);
  ok(!said.includes('postgres://') && !said.includes('.db'), `${where}: neither an address with an account nor a file`);
  ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${where}: not wider than the window`); await page.screenshot({ path: `${out(port)}postgres-${locale}-${width}.png`, fullPage: true });
  if (width > 500) {
    await page.goto('/Settings?handler=DownloadBackup'); ok(new URL(page.url()).searchParams.get('tab') === 'database' && (await main.locator('.alert-danger').innerText()).includes(notHere), `${where}: the address of the download leads to the tab and says the same`, page.url());
    const { location } = await restoreFile(context, Buffer.from('SQLite format 3\0')), answer = new URL(location, page.url());
    ok(answer.searchParams.get('tab') === 'database' && SAYS['en-US'].includes(answer.searchParams.get('error')), `${where}: a backup sent anyway is refused with that text`, location);
    ok((await context.request.get('/', { maxRedirects: 0 })).status() === 200 && count() === items, `${where}: the sign-in and the data stay`);
    await page.goto('/Settings?tab=info'); const info = await text(); ok(info.includes(`PostgreSQL: ${NAME} (`) && !info.includes('inventory-dev.db'), `${where}: App Info names the database, not a file`, info.slice(0, 600));
  }
  ok(!errors.length, `${where}: no script error`, errors.join(' | ')); await browser.close();
}
summary();
