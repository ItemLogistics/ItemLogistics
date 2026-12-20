// t-lookup.mjs <port>: the barcode lookup in the browser, answered by Node (#65 step 7f), against the fake upstream of
// the contract's phase L (tests/contract/lib/upstream.mjs; the app is started again with it as its https proxy and its
// CA, app.sh APP_HTTPS_PROXY and APP_CA_FILE): the product modal finds a book; a source that hangs is given up within
// the budget (closed by 10.5 s); the explorer refreshes a row from its own source only and deletes a linked row;
// the switches of the card "Connections to the internet" (Settings > General) turn a source off, which the card's rows
// and the refresh then say, in English and German (with PubChem off the safety data lookup asks nobody and the Edit
// view keeps the item's sheet); without a network the refresh says so in both; Clear deletes the saved lookups; a GET
// to either lookup route answers 405. At the end .NET's log file and its output must not hold a looked-up barcode
// (6.3 of the step 7 brief: the forwarder logs no query string). Nothing leaves the machine: the upstream answers on
// 127.0.0.1 from fixture files.
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { makeCa, startUpstream } from '../contract/lib/upstream.mjs';
import { dbFile, open, ok, out, summary } from './lib.mjs';

const port = +process.argv[2];
const H = new URL('.', import.meta.url).pathname, wt = join(H, '../..'), shots = out(port);
const db = (sql, ...a) => {
  const d = new DatabaseSync(dbFile(port), { timeout: 20000 });
  try { return d.prepare(sql).all(...a); } finally { d.close(); }
};
const ISBN = '9780000000002', UPC = '4000000000024', REFRESH = '4000000000079', HANGS = '4000000000116', GONE = '4000000000123';

// The fake upstream, and the app again with it (the data of demo.sh is kept)
const caDir = join(H, `.data/upstream-${port}`);
rmSync(caDir, { recursive: true, force: true });
const { ca, cert, key } = makeCa(caDir);
const up = await startUpstream({ cert, key, hang: [`api.upcitemdb.com /prod/trial/lookup?upc=${HANGS}`] });
const app = (...args) => execFileSync(join(H, 'app.sh'), args, {
  stdio: 'ignore', env: { ...process.env, APP_HTTPS_PROXY: `http://127.0.0.1:${up.port}`, APP_CA_FILE: ca },
});
app('stop', String(port));
app('start', wt, String(port));
const hosts = () => up.take().map(r => r.host).sort().join(',');

// A row to refresh (its source has a newer answer) and one to delete, linked to an item
db("INSERT INTO ProductMetadata (Barcode, Source, Name, FetchedAt) VALUES (?, 'upcitemdb', 'Old Online Name', '2026-01-01 00:00:00')", REFRESH);
db("INSERT INTO ProductMetadata (Barcode, Source, Name, FetchedAt) VALUES (?, 'openfoodfacts', 'Gone Cocoa', '2026-01-01 00:00:00')", GONE);
const [{ Id: goneId }] = db('SELECT Id FROM ProductMetadata WHERE Barcode = ?', GONE);
const [{ Id: itemId }] = db('SELECT Id FROM InventoryItems ORDER BY Id LIMIT 1');
db('UPDATE InventoryItems SET SelectedMetadataId = ?, IsMetadataMatched = 1 WHERE Id = ?', goneId, itemId);

const { browser, page } = await open(port, { locale: 'en-US' });
const errors = [];
page.on('pageerror', e => errors.push(e.message));
const toast = (p, text) => p.locator('#toast-container .toast-body', { hasText: text }).first()
  .waitFor({ timeout: 15000 }).then(() => true, () => false);

// The product modal: the barcode goes to the three sources at once, Open Library finds it
const lookUp = async barcode => {
  await page.evaluate(() => openAddItemModal());
  await page.fill('#add-sku', barcode);
  const answer = page.waitForResponse(r => r.url().includes('/api/barcode-lookup'), { timeout: 20000 });
  await page.locator('#addItemModal button[onclick^="openUpcLookup"]').click();
  const res = await answer;
  // The server's time only (request sent to answer received), not the click or the browser's work around it
  const { requestStart, responseStart } = res.request().timing();
  const took = requestStart >= 0 && responseStart >= 0 ? Math.round(responseStart - requestStart) : null;
  await page.locator('#upc-lookup-spinner.d-none').waitFor({ state: 'attached', timeout: 5000 });
  return { status: res.status(), took };
};
await page.goto('/Inventory');
const isbn = await lookUp(ISBN);
const book = page.locator('#upc-lookup-results .card', { hasText: 'The Contract Handbook' });
ok(isbn.status === 200 && await book.count() === 1, 'modal: the book is found', isbn);
ok((await book.innerText()).includes('Open Library'), 'modal: its source is named');
ok(hosts() === 'api.upcitemdb.com,openlibrary.org,world.openfoodfacts.org', 'modal: the three sources are asked');
await page.screenshot({ path: shots + 'lookup-modal.png' });
await page.keyboard.press('Escape');

// A source that hangs: the others answer, the lookup gives up within its budget of 10 s. The fake source measures when
// Node closes its connection (the budget's own time, 10.5 s at most); the browser's time adds the forwarding and the
// write, which other shards of ci.sh competing for the CPU can stretch, so it only has to stay well below the 15 s
// after which .NET's forwarder would give up
await page.goto('/Inventory');
const hung = await lookUp(HANGS);
let dropped = up.dropped();
for (let i = 0; i < 20 && dropped.length === 0; i++) await new Promise(r => setTimeout(r, 100)).then(() => { dropped = up.dropped(); });
ok(dropped.length === 1 && dropped[0] >= 9000 && dropped[0] <= 10500, 'hang: the source is given up within 10.5 s', dropped);
ok(hung.status === 200 && hung.took !== null && hung.took >= 9500 && hung.took <= 12000, 'hang: answered well before 15 s', hung);
ok(await page.locator('#upc-lookup-empty:not(.d-none)').count() === 1, 'hang: nothing found is shown');
ok(hosts() === 'api.upcitemdb.com,world.openfoodfacts.org', 'hang: both barcode sources were asked');

// The explorer: refresh asks the row's own source only; delete unlinks the item
const explorer = async p => {
  await p.goto('/Inventory');
  await p.evaluate(() => openMetadataExplorer());
  await p.locator('#md-explorer-table-wrap:not(.d-none)').waitFor({ timeout: 10000 });
};
const row = (p, barcode) => p.locator('#md-explorer-tbody tr', { hasText: barcode });
const refresh = async (p, barcode) => {
  up.take();
  await row(p, barcode).locator('button[onclick="mdRefresh(this)"]').click();
};
await explorer(page);
await refresh(page, REFRESH);
ok(await toast(page, 'Metadata refreshed.'), 'refresh: done');
ok((await row(page, REFRESH).innerText()).includes('New Online Name'), 'refresh: the row shows the new name');
ok(hosts() === 'api.upcitemdb.com', 'refresh: only the source of the row is asked');
const remove = row(page, GONE).locator('button[onclick="mdDelete(this)"]');
await remove.click();
await remove.click();
ok(await toast(page, 'Deleted. Unlinked from 1 item.'), 'delete: the linked item is named');
const [item] = db('SELECT SelectedMetadataId, IsMetadataMatched FROM InventoryItems WHERE Id = ?', itemId);
ok(item.SelectedMetadataId === null && item.IsMetadataMatched === 0, 'delete: the item is unlinked', item);
ok(db('SELECT 1 FROM ProductMetadata WHERE Id = ?', goneId).length === 0, 'delete: the row is gone');

// The card: four switches, each with its host and redirect domain; the rows' badges follow them (the sds module on
// for its row and for the PubChem check)
const sds = db("SELECT Value FROM AppSettings WHERE Key = 'module.sds.enabled'")[0]?.Value ?? null;
db("INSERT OR REPLACE INTO AppSettings (Key, Value, UpdatedAt) VALUES ('module.sds.enabled', 'true', '2026-01-01 00:00:00')");
// An error message of an earlier form post still in the address: Save shows its own message instead
const OLD_ERROR = 'Please choose a valid time zone.';
await page.goto(`/Settings?tab=general&error=${encodeURIComponent(OLD_ERROR)}`);
const sw = name => page.locator(`#lookup-source-${name}`);
const badges = () => Promise.all(['Online Product Lookup', 'Product pictures', 'Safety Data Sheets'].map(name =>
  page.locator('.card', { has: page.locator('.card-header', { hasText: 'Connections to the internet' }) })
    .locator('li', { hasText: name }).locator('.badge').innerText())).then(b => b.join(','));
const save = async () => {
  await Promise.all([page.waitForNavigation({ timeout: 10000 }), page.click('#lookup-sources-save')]);
  await sw('upcitemdb').waitFor({ timeout: 10000 });
};
await sw('upcitemdb').waitFor({ timeout: 10000 });
const card = await page.locator('#lookup-sources').innerText();
ok(['openlibrary.org', 'api.upcitemdb.com', 'world.openfoodfacts.org', 'pubchem.ncbi.nlm.nih.gov', '*.ncbi.nlm.nih.gov']
  .every(h => card.includes(h)), 'card: the hosts are named');
ok((await Promise.all(['openlibrary', 'upcitemdb', 'openfoodfacts', 'pubchem'].map(s => sw(s).isChecked()))).every(Boolean),
  'card: every service is on by default');
ok(await badges() === 'On,On,On', 'card: lookup, pictures and safety data rows on', await badges());
for (const s of ['openlibrary', 'upcitemdb', 'openfoodfacts', 'pubchem']) await sw(s).uncheck();
ok(await page.locator('#lookup-sources-all-off:not(.d-none)').count() === 1, 'card: all barcode services off is noted');
await save();
const banners = await page.locator('.alert-dismissible').allInnerTexts();
ok(banners.length === 1 && banners[0].includes('Lookup services saved.') && !banners.join().includes(OLD_ERROR),
  'card: Save confirms itself, the earlier error is gone', banners);
ok(await badges() === 'Off,On,Off', 'card: every service off, the lookup and safety data rows say Off, stored pictures still load',
  await badges());
// PubChem off: the safety data lookup (still .NET's until 7g) asks nobody
up.take();
const sheet = await page.evaluate(() => fetch('/api/sds/lookup?itemId=0&name=Acetone', { method: 'POST' }).then(r => r.json()));
ok(JSON.stringify(sheet) === '{"success":false,"error":"This source is switched off.","suggestions":[]}' && hosts() === '',
  'card: PubChem off, the safety data lookup asks nobody', sheet);
// ... and the item's Edit view keeps the sheet it has and gives no hint about the chemical name
db("INSERT INTO SafetyDataSheets (InventoryItemId, Source, ChemicalName, FetchedAt) VALUES (?, 'pubchem', 'Stored Acetone', "
  + "'2026-01-01 00:00:00')", itemId);
await page.goto('/Inventory');
await page.evaluate(id => openEditModal(id), itemId);
await page.click('#edit-tab-safety-btn');
await page.locator('#edit-sds-result', { hasText: 'Stored Acetone' }).waitFor({ timeout: 10000 });
await page.click('#edit-sds-lookup-btn');
await page.locator('#edit-sds-status', { hasText: 'This source is switched off.' }).waitFor({ timeout: 10000 });
const editSds = { status: await page.innerText('#edit-sds-status'), sheets: await page.innerText('#edit-sds-result') };
ok(!editSds.status.includes('Try a chemical name') && editSds.sheets.includes('Stored Acetone') && hosts() === '',
  'card: PubChem off, the Edit view keeps the attached sheet', editSds);
db('DELETE FROM SafetyDataSheets WHERE InventoryItemId = ? AND ChemicalName = ?', itemId, 'Stored Acetone');
await page.goto('/Settings?tab=general');
await sw('upcitemdb').waitFor({ timeout: 10000 });
for (const s of ['openlibrary', 'openfoodfacts', 'pubchem']) await sw(s).check();
await save();
ok(!await sw('upcitemdb').isChecked() && await sw('openlibrary').isChecked(), 'card: saved and shown after the reload');
ok(await badges() === 'On,On,On', 'card: one barcode service and PubChem on, the rows say On again', await badges());
db(sds === null ? "DELETE FROM AppSettings WHERE Key = 'module.sds.enabled'"
  : "UPDATE AppSettings SET Value = ? WHERE Key = 'module.sds.enabled'", ...(sds === null ? [] : [sds]));
ok(db("SELECT Value FROM AppSettings WHERE Key = 'privacy.lookup.upcitemdb'")[0]?.Value === 'false', 'card: the switch is stored');
await page.locator('#lookup-sources').screenshot({ path: shots + 'lookup-card.png' });

// Switched off: the lookup leaves the source out, the refresh says so (English and German)
await page.goto('/Inventory');
up.take();
await lookUp(UPC);
ok(hosts() === 'world.openfoodfacts.org', 'off: the lookup does not ask UPC Item DB');
await page.keyboard.press('Escape');
const de = await open(port, { locale: 'de-DE' });
de.page.on('pageerror', e => errors.push(e.message));
for (const [p, text, lang] of [[page, 'This source is switched off.', 'en'], [de.page, 'Diese Quelle ist ausgeschaltet.', 'de']]) {
  await explorer(p);
  await refresh(p, REFRESH);
  ok(await toast(p, text), `off: the refresh says so (${lang})`);
  ok(hosts() === '', `off: nothing is asked (${lang})`);
}

// Without a network (the upstream gone): the refresh says so, in English and German
await page.goto('/Settings?tab=general');
await sw('upcitemdb').waitFor({ timeout: 10000 });
await sw('upcitemdb').check();
await Promise.all([page.waitForNavigation({ timeout: 10000 }), page.click('#lookup-sources-save')]);
await up.close();
for (const [p, text, lang] of [[page, 'Lookup failed: no connection.', 'en'], [de.page, 'Suche fehlgeschlagen: keine Verbindung.', 'de']]) {
  await explorer(p);
  await refresh(p, REFRESH);
  ok(await toast(p, text), `offline: the refresh says so (${lang})`);
}

// Clear: what the lookups saved (the misses of the sources) is deleted and counted
const saved = db('SELECT COUNT(*) AS n FROM LookupCache')[0].n;
ok(saved >= 3, 'clear: the misses were saved', saved);
await page.goto('/Settings?tab=general');
await page.locator('#lookup-sources-clear').click();
const cleared = await page.locator('#lookup-sources-alert.alert-success').waitFor({ timeout: 10000 }).then(() => true, () => false);
ok(cleared && (await page.textContent('#lookup-sources-alert')).includes(`Saved lookups cleared: ${saved}.`), 'clear: the count is shown',
  await page.textContent('#lookup-sources-alert'));
ok(db('SELECT COUNT(*) AS n FROM LookupCache')[0].n === 0, 'clear: nothing is left');

// A page from before the move to POST gets 405
for (const path of [`/api/barcode-lookup?barcode=${UPC}`, '/api/sds/lookup?itemId=1&name=Acetone']) {
  const res = await page.request.get(path);
  ok(res.status() === 405, `GET ${path.split('?')[0]}: 405`, res.status());
}
ok(errors.length === 0, 'no page errors', errors);
await de.browser.close();
await browser.close();

// .NET's log: neither its output nor its log file holds a barcode that was looked up
const files = dir => readdirSync(dir).flatMap(f => statSync(join(dir, f)).isDirectory() ? files(join(dir, f)) : [join(dir, f)]);
const logs = [join(H, `.data/log-${port}`), ...files(join(H, `.data/${port}/logs`))];
const leaked = logs.filter(f => [ISBN, UPC, REFRESH, HANGS, GONE].some(b => readFileSync(f, 'utf8').includes(b)));
ok(logs.length >= 2 && leaked.length === 0, 'logs: no barcode in .NET\'s log', { logs: logs.length, leaked });
rmSync(caDir, { recursive: true, force: true });
summary();
