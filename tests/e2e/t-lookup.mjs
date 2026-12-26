// t-lookup.mjs <port>: the barcode lookup in the browser, answered by Node (#65 step 7f), against the fake upstream of
// the contract's phase L (tests/contract/lib/upstream.mjs; the app is started again with it as its https proxy and its
// CA, app.sh APP_HTTPS_PROXY and APP_CA_FILE): the product modal finds a book, the new item is linked to it and shows its details, also without a picture, and of three lookups in a row it keeps
// the third's answer when the first two answer or fail last; a source that hangs is given up within
// the budget (closed by 10.5 s), a barcode source and PubChem each; the explorer refreshes a row from its own source only and deletes a linked row;
// the switches on the screens of the two modules (Settings > Modules) turn a source off, which the rows of the card
// "Connections to the internet" (Settings > General) and the refresh then say, in English and German (with PubChem off the
// safety data lookup asks nobody and the Edit view keeps the item's sheet); the Edit view attaches a safety data sheet from PubChem, answered by Node since 7g, and keeps it when a later lookup finds nothing;
// without a network the product modal (a barcode asked nowhere before), the refresh and the safety data lookup say so
// in both, and a saved sheet is still attached; Clear
// deletes the saved lookups, on the screen of either module while the other one is off; a GET to either lookup route
// answers 405. At the end the server's log file and its output must not hold a looked-up barcode or chemical name (6.3 of the step 7 brief: no query string is logged). Nothing
// leaves the machine: the upstream answers on 127.0.0.1 from fixture files.
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { makeCa, startUpstream } from '../contract/lib/upstream.mjs';
import { steadyClock } from '../contract/lib/steady-clock.mjs';
import { dbFile, open, ok, out, summary, until, WAIT_MS } from './lib.mjs';

const port = +process.argv[2];
const H = new URL('.', import.meta.url).pathname, wt = join(H, '../..'), shots = out(port);
const db = (sql, ...a) => {
  const d = new DatabaseSync(dbFile(port), { timeout: 20000 });
  try { return d.prepare(sql).all(...a); } finally { d.close(); }
};
const ISBN = '9780000000002', UPC = '4000000000024', REFRESH = '4000000000079', HANGS = '4000000000116', GONE = '4000000000123';
// Asked only without a network, so no miss of it is saved
const OFFLINE_UPC = '4000000000130';
// No source knows it: the third of three lookups in a row
const MISS = '4000000000147';
const HANGS_SDS = 'Hexane', UNKNOWN_SDS = 'Pool Bleach';

// The fake upstream, and the app again with it (the data of demo.sh is kept)
const caDir = join(H, `.data/upstream-${port}`);
rmSync(caDir, { recursive: true, force: true });
const { ca, cert, key } = makeCa(caDir);
const up = await startUpstream({ cert, key, hang: [`api.upcitemdb.com /prod/trial/lookup?upc=${HANGS}`,
  `pubchem.ncbi.nlm.nih.gov /rest/pug/compound/name/${HANGS_SDS}/cids/JSON`] });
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
  .waitFor().then(() => true, () => false);

// ask(p, path, click): a click that makes one call to path, and what is known of its time: asked, just before the click
// (performance.now()); took, from the request sent to the answer received, as the browser timed it on the wall clock,
// without the click or the browser's work around it; steady, the same without the time the computer stood still.
const clock = await steadyClock();
const ask = async (p, path, click) => {
  const calls = r => r.url().includes(path);
  const sent = p.waitForRequest(calls, { timeout: WAIT_MS }).then(() => clock.watch());
  const answer = p.waitForResponse(calls, { timeout: WAIT_MS });
  const asked = performance.now();
  await click();
  const watch = await sent, res = await answer, steady = Math.round(watch().steady);
  const { requestStart, responseStart } = res.request().timing();
  const took = requestStart >= 0 && responseStart >= 0 ? Math.round(responseStart - requestStart) : null;
  return { status: res.status(), asked, took, steady };
};
// gaveUp(call): the hanging source of this call, once the app closed its connection: { after, steady }, after counted on
// the wall clock from the call's asked. The budget is a timer of the app and runs on the wall clock, so "not before its
// 10 s" is checked there; "within 10.5 s" where a computer that stands still does not count.
const gaveUp = async call => {
  const all = [];
  await until(() => all.push(...up.dropped()));
  return all.map(({ at, steady }) => ({ after: Math.round(at - call.asked), steady }));
};
const inBudget = list => list.length === 1 && list[0].after >= 9500 && list[0].steady <= 10500;
const inTime = call => call.took !== null && call.took >= 9500 && call.steady <= 12000;
// The product modal: the barcode goes to the three sources at once, Open Library finds it
const lookUp = async (barcode, p = page) => {
  await p.evaluate(() => openAddItemModal());
  await p.fill('#add-sku', barcode);
  const call = await ask(p, '/api/barcode-lookup', () => p.locator('#addItemModal button[onclick^="openUpcLookup"]').click());
  await p.locator('#upc-lookup-spinner.d-none').waitFor({ state: 'attached' });
  return call;
};
await page.goto('/Inventory');
const isbn = await lookUp(ISBN);
const book = page.locator('#upc-lookup-results .card', { hasText: 'The Contract Handbook' });
ok(isbn.status === 200 && await book.count() === 1, 'modal: the book is found', isbn);
ok((await book.innerText()).includes('Open Library'), 'modal: its source is named');
ok(hosts() === 'api.upcitemdb.com,openlibrary.org,world.openfoodfacts.org', 'modal: the three sources are asked');
await page.screenshot({ path: shots + 'lookup-modal.png' });
// "Use This" links the product, not only its name: the new item has its picture and "Product Details" at once
const badge = page.locator('#add-match-badge');
ok(!await badge.isVisible(), 'add: no product is matched yet');
await book.getByRole('button', { name: 'Use This' }).click();
await badge.waitFor();
await page.locator('#upcLookupModal').waitFor({ state: 'hidden' });
ok(await page.inputValue('#add-name') === 'The Contract Handbook', 'add: the name is filled in');
await Promise.all([page.waitForEvent('load'), page.click('#add-save-btn')]);
const [made] = db(`SELECT i.Id id, i.IsMetadataMatched matched, p.Barcode barcode, p.Id product FROM InventoryItems i
  LEFT JOIN ProductMetadata p ON p.Id = i.SelectedMetadataId WHERE i.SKU = ?`, ISBN);
ok(made?.barcode === ISBN && made.matched === 1, 'add: the new item is linked to the product', made);
const details = page.locator('#item-product'), picture = page.locator('#modal-image-col');
const viewMade = async () => { await page.goto('/Inventory?open=' + made.id); await page.locator('#item-panel #modal-content').waitFor(); };
await viewMade();
ok(await details.isVisible() && await picture.isVisible(), 'add: the item has the picture and the details');
await details.click();
await page.locator('#metadataInfoModal.show').waitFor();
ok(await page.innerText('#metadata-info-description') === 'How to record what a server does.', 'add: the details are those of the product');
// Any one of the brand, the category and the description is enough for the details, a picture is not needed
for (const [column, shows] of [['Brand', true], ['Category', true], ['Description', true], [null, false]]) {
  db('UPDATE ProductMetadata SET ImageUrl = NULL, Brand = ?, Category = ?, Description = ? WHERE Id = ?',
    ...['Brand', 'Category', 'Description'].map(name => (name === column ? 'Only this' : null)), made.product);
  await viewMade();
  ok(await details.isVisible() === shows && !await picture.isVisible(), `details: ${column ?? 'nothing'} known, no picture`);
}
// The next new item starts without a product
await page.evaluate(() => openAddItemModal());
await page.locator('#addItemModal.show').waitFor();
ok(!await badge.isVisible() && await page.inputValue('#add-metadata-id') === '', 'add: the window opened again has no product');

// Three lookups in a row, the first two answered last: the browser holds the first two calls, then answers the first
// with a product of its own and lets the second fail (route.abort, as a dropped connection). Both late answers are
// dropped, so the modal and "Use This" keep the third's answer (nothing found), no error alert shows and the spinner
// is off. A browser of its own without the service worker: page.route does not see the calls of a page the service
// worker controls, which it does once it has started
const two = await open(port, { locale: 'en-US', serviceWorkers: 'block' });
const sp = two.page;
await sp.goto('/Inventory');
const LOOKUP_ROUTE = '**/api/barcode-lookup*';
const LATE = 'Late Answer Product';
const routed = [];
let release;
const held = new Promise(r => { release = r; });
await sp.route(LOOKUP_ROUTE, async route => {
  const url = route.request().url();
  const which = url.includes(`barcode=${ISBN}`) ? 'first' : url.includes(`barcode=${UPC}`) ? 'second'
    : url.includes(`barcode=${MISS}`) ? 'third' : 'other';
  routed.push(which);
  if (which !== 'first' && which !== 'second') return route.continue();
  await held;
  if (which === 'first') await route.fulfill({ json: [{ id: 0, name: LATE, source: 'openlibrary' }] });
  else await route.abort('connectionreset');
});
const lookUpIn = b => sp.evaluate(v => {
  document.getElementById('add-sku').value = v;
  document.querySelector('#addItemModal button[onclick^="openUpcLookup"]').click();
}, b);
await sp.evaluate(() => openAddItemModal());
await sp.fill('#add-sku', ISBN);
await sp.locator('#addItemModal button[onclick^="openUpcLookup"]').click();
await lookUpIn(UPC);
const third = sp.waitForResponse(r => r.url().includes(`barcode=${MISS}`), { timeout: 60000 }).then(() => true, () => false);
await lookUpIn(MISS);
const answered = await third;
const shown = await sp.locator('#upc-lookup-empty:not(.d-none)').waitFor({ state: 'attached' })
  .then(() => true, () => false);
const late = sp.waitForResponse(r => r.url().includes(`barcode=${ISBN}`), { timeout: 60000 }).then(() => true, () => false);
const failed = sp.waitForEvent('requestfailed', { predicate: r => r.url().includes(`barcode=${UPC}`), timeout: 60000 })
  .then(() => true, () => false);
release();
const lateCame = await late, failCame = await failed;
// The late answers' callbacks run in the page shortly after the response or the failure: half a second gives them
// time to change the modal, as they would without the check of the lookup's number
await sp.waitForTimeout(500);
const after = await sp.evaluate(() => ({
  name: (applyUpcMatch(0), document.getElementById('add-name').value), cards: document.querySelectorAll('#upc-lookup-results .card').length,
  alerts: document.querySelectorAll('#upc-lookup-results .alert').length,
  empty: !document.getElementById('upc-lookup-empty').classList.contains('d-none'),
  spinner: !document.getElementById('upc-lookup-spinner').classList.contains('d-none'),
}));
ok(answered && shown && lateCame && failCame && after.name === '' && after.cards === 0 && after.alerts === 0
  && after.empty && !after.spinner,
  'three lookups: the late answer and the late failure of the first two are dropped, the third one\'s answer stays',
  { routed, answered, shown, lateCame, failCame, ...after });
await two.browser.close();
up.take();

// A source that hangs: the others answer, the lookup gives up within its budget of 10 s. The fake source measures when
// Node closes its connection (the budget's own time, 10.5 s at most); the browser's time adds the write, which other
// workers of ci.sh competing for the CPU can stretch, so it only has to stay within the 12 s of the whole request
// (writeLeft in modules/lookup/barcode.ts)
await page.goto('/Inventory');
const hung = await lookUp(HANGS);
let dropped = await gaveUp(hung);
ok(inBudget(dropped), 'hang: the source is given up within 10.5 s', dropped);
ok(hung.status === 200 && inTime(hung), 'hang: answered within 12 s', hung);
ok(await page.locator('#upc-lookup-empty:not(.d-none)').count() === 1, 'hang: nothing found is shown');
ok(hosts() === 'api.upcitemdb.com,world.openfoodfacts.org', 'hang: both barcode sources were asked');

// The explorer: refresh asks the row's own source only; delete unlinks the item
const explorer = async p => {
  await p.goto('/Inventory');
  await p.evaluate(() => openMetadataExplorer());
  await p.locator('#md-explorer-table-wrap:not(.d-none)').waitFor();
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
ok(await remove.getAttribute('aria-label') === 'Confirm', 'delete: the first press is announced as a question');
ok(await until(async () => await remove.getAttribute('aria-label') === 'Delete'), 'delete: without a second one it is the button of before');
await remove.click();
await remove.click();
ok(await toast(page, 'Deleted. Unlinked from 1 item.'), 'delete: the linked item is named');
const [item] = db('SELECT SelectedMetadataId, IsMetadataMatched FROM InventoryItems WHERE Id = ?', itemId);
ok(item.SelectedMetadataId === null && item.IsMetadataMatched === 0, 'delete: the item is unlinked', item);
ok(db('SELECT 1 FROM ProductMetadata WHERE Id = ?', goneId).length === 0, 'delete: the row is gone');

// The switches: a form on the screen of each module, each service with its host and redirect domain; the rows of the card
// "Connections to the internet" follow them and lead there (the sds module on for its row and for the PubChem check)
const sds = db("SELECT Value FROM AppSettings WHERE Key = 'module.sds.enabled'")[0]?.Value ?? null;
db("INSERT OR REPLACE INTO AppSettings (Key, Value, UpdatedAt) VALUES ('module.sds.enabled', 'true', '2026-01-01 00:00:00')");
const BARCODE = ['openlibrary', 'upcitemdb', 'openfoodfacts'];
const screen = module => page.goto(`/Settings?tab=modules&section=${module}`);
const sw = name => page.locator(`#${name === 'pubchem' ? 'sds' : 'lookup'}-${name}`);
const checked = names => Promise.all(names.map(name => sw(name).isChecked())).then(c => c.join());
const save = () => Promise.all([page.waitForNavigation(), page.click('form[action$="handler=SaveModule"] button[type=submit]')]);
const said = () => page.locator('.alert-dismissible').allInnerTexts().then(all => all.map(x => x.trim()).join('|'));
const card = page.locator('.il-sheet', { has: page.locator('h2', { hasText: 'Connections to the internet' }) });
const badges = async () => {
  await page.goto('/Settings?tab=general');
  const rows = await card.locator('li').evaluateAll(all => all.map(li => [li.querySelector('small').textContent, li.querySelector('.il-st').textContent.trim()]));
  return ['Open Library', 'UPC Item DB', 'Open Food Facts', 'picture servers', 'PubChem'].map(s => rows.find(([servers]) => servers === s)?.[1]).join();
};
ok(await badges() === 'On,On,On,On,On', 'card: every service and the pictures on', await badges());
await card.locator('li', { hasText: 'UPC Item DB' }).locator('a').click();
await sw('upcitemdb').waitFor();
ok(page.url().endsWith('/Settings?tab=modules&section=lookup'), 'card: the name leads to the screen of the module', page.url());
const hosts1 = await page.locator('main').innerText();
ok(['openlibrary.org', 'api.upcitemdb.com', '*.upcitemdb.com', 'world.openfoodfacts.org'].every(h => hosts1.includes(h)), 'switches: the hosts are named');
ok(await checked(BARCODE) === 'true,true,true' && await page.locator('#lookup-all-off').count() === 0, 'switches: every barcode service is on by default');
await screen('sds');
const hosts2 = await page.locator('main').innerText();
ok(await checked(['pubchem']) === 'true' && ['pubchem.ncbi.nlm.nih.gov', '*.ncbi.nlm.nih.gov'].every(h => hosts2.includes(h)), 'switches: PubChem is on, its hosts are named');
await sw('pubchem').uncheck(); await save();
ok(await said() === 'Settings saved.' && await checked(['pubchem']) === 'false', 'switches: PubChem is saved as off', await said());
await screen('lookup');
for (const s of BARCODE) await sw(s).uncheck();
await save();
ok(await said() === 'Settings saved.' && await checked(BARCODE) === 'false,false,false' && await page.locator('#lookup-all-off').isVisible(),
  'switches: the barcode services are saved as off, which is noted', await said());
ok(await badges() === 'Off,Off,Off,On,Off', 'card: every service off, stored pictures still load', await badges());
// PubChem off: the safety data lookup asks nobody
up.take();
const sheet = await page.evaluate(() => fetch('/api/sds/lookup?itemId=0&name=Acetone', { method: 'POST' }).then(r => r.json()));
ok(JSON.stringify(sheet) === '{"success":false,"error":"This source is switched off.","suggestions":[]}' && hosts() === '',
  'PubChem off: the safety data lookup asks nobody', sheet);
// ... and the item's Edit view keeps the sheet it has and gives no hint about the chemical name
db("INSERT INTO SafetyDataSheets (InventoryItemId, Source, ChemicalName, FetchedAt) VALUES (?, 'pubchem', 'Stored Acetone', "
  + "'2026-01-01 00:00:00')", itemId);
await page.goto('/Inventory');
await page.evaluate(id => openEditModal(id), itemId);
await page.click('#edit-tab-safety-btn');
await page.locator('#edit-sds-result', { hasText: 'Stored Acetone' }).waitFor();
await page.click('#edit-sds-lookup-btn');
await page.locator('#edit-sds-status', { hasText: 'This source is switched off.' }).waitFor();
const editSds = { status: await page.innerText('#edit-sds-status'), sheets: await page.innerText('#edit-sds-result') };
ok(!editSds.status.includes('Try a chemical name') && editSds.sheets.includes('Stored Acetone') && hosts() === '',
  'PubChem off: the Edit view keeps the attached sheet', editSds);
db('DELETE FROM SafetyDataSheets WHERE InventoryItemId = ? AND ChemicalName = ?', itemId, 'Stored Acetone');
await screen('sds'); await sw('pubchem').check(); await save();
await screen('lookup'); await sw('openlibrary').check(); await sw('openfoodfacts').check(); await save();
ok(await checked(BARCODE) === 'true,false,true' && await page.locator('#lookup-all-off').count() === 0, 'switches: two are on again');
await page.screenshot({ path: shots + 'lookup-screen.png', fullPage: true });
ok(db("SELECT Value FROM AppSettings WHERE Key = 'privacy.lookup.upcitemdb'")[0]?.Value === 'false', 'switches: the switch is stored');
ok(await badges() === 'On,Off,On,On,On', 'card: the rows follow each service', await badges());
await card.screenshot({ path: shots + 'lookup-card.png' });

// The safety data sheet in the item's Edit view: the name to PubChem, then GHS and CAS; attached and saved for later
let sdsCall; // the last one, as ask gives it
const sdsLookup = async (p, name, text) => {
  await p.goto('/Inventory');
  await p.evaluate(id => openEditModal(id), itemId);
  await p.click('#edit-tab-safety-btn');
  await p.fill('#edit-sds-name', name);
  sdsCall = await ask(p, '/api/sds/lookup', () => p.click('#edit-sds-lookup-btn'));
  return p.locator('#edit-sds-status', { hasText: text }).waitFor().then(() => true, () => false);
};
up.take();
ok(await sdsLookup(page, 'Acetone', 'Safety data attached.'), 'sds: the sheet is attached');
ok((await page.innerText('#edit-sds-result')).includes('67-64-1'), 'sds: its CAS number is shown');
ok(hosts() === 'pubchem.ncbi.nlm.nih.gov,pubchem.ncbi.nlm.nih.gov,pubchem.ncbi.nlm.nih.gov', 'sds: the name, GHS and CAS asked');
const attached = db('SELECT ChemicalName, Cid, CasNumber FROM SafetyDataSheets WHERE InventoryItemId = ?', itemId);
ok(attached.length === 1 && attached[0].Cid === '180' && attached[0].CasNumber === '67-64-1', 'sds: one sheet stored', attached);
ok(db("SELECT Outcome FROM LookupCache WHERE Service = 'pubchem' AND Query = 'acetone'")[0]?.Outcome === 'found', 'sds: the sheet is saved');
await page.locator('#edit-sds-result').screenshot({ path: shots + 'lookup-sds.png' });
// Nothing found: said, with similar names, and the sheet the item has stays, stored and shown
ok(await sdsLookup(page, UNKNOWN_SDS, 'No exact chemical match') && await page.locator('#edit-sds-status button').count() === 3,
  'sds not found: said, with similar names');
ok((await page.innerText('#edit-sds-result')).includes('67-64-1')
  && db('SELECT Cid FROM SafetyDataSheets WHERE InventoryItemId = ?', itemId)[0]?.Cid === '180', 'sds not found: the attached sheet stays on the screen');
up.take();
// PubChem hangs: given up within the budget (as the barcode source above), said as no connection, the sheet kept
const sdsHangSaid = await sdsLookup(page, HANGS_SDS, 'Lookup failed: no connection.');
dropped = await gaveUp(sdsCall);
ok(inBudget(dropped), 'sds hang: PubChem is given up within 10.5 s', dropped);
ok(sdsHangSaid && inTime(sdsCall), 'sds hang: no connection, answered within 12 s', sdsCall);
ok(hosts() === 'pubchem.ncbi.nlm.nih.gov' && (await page.innerText('#edit-sds-result')).includes('67-64-1')
  && db('SELECT Cid FROM SafetyDataSheets WHERE InventoryItemId = ?', itemId)[0]?.Cid === '180',
  'sds hang: only the name was asked, the attached sheet is kept');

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
await screen('lookup');
await sw('upcitemdb').check();
await save();
await up.close();
// The product modal: both barcode sources are refused at once (the proxy is gone), so it says so and shows no empty state
for (const [p, text, lang] of [[page, 'Lookup failed: no connection.', 'en'], [de.page, 'Suche fehlgeschlagen: keine Verbindung.', 'de']]) {
  await p.goto('/Inventory');
  const offline = await lookUp(OFFLINE_UPC, p);
  const alert = p.locator('#upc-lookup-results .alert-warning');
  ok(offline.status === 200 && await alert.count() === 1 && (await alert.innerText()).trim() === text,
    `offline: the product modal says so (${lang})`, { ...offline, alert: await alert.allInnerTexts() });
  ok(await p.locator('#upc-lookup-empty:not(.d-none)').count() === 0, `offline: no empty state (${lang})`);
  if (lang === 'en') {
    await p.locator('#upcLookupModal.show').waitFor();
    await p.waitForTimeout(400);
    await p.screenshot({ path: shots + 'lookup-offline.png' });
  }
  await p.keyboard.press('Escape');
}
ok(db('SELECT 1 FROM LookupCache WHERE Query = ?', OFFLINE_UPC).length === 0, 'offline: nothing saved for the barcode');
for (const [p, text, lang] of [[page, 'Lookup failed: no connection.', 'en'], [de.page, 'Suche fehlgeschlagen: keine Verbindung.', 'de']]) {
  await explorer(p);
  await refresh(p, REFRESH);
  ok(await toast(p, text), `offline: the refresh says so (${lang})`);
  ok(await sdsLookup(p, `Xylene ${lang}`, text), `offline: the safety data lookup says so (${lang})`);
}
// The sheet saved while online is attached without a network (read before the down state); the name as typed
ok(await sdsLookup(page, 'acetone', 'Safety data attached.'), 'offline: the saved sheet is attached');
ok(db('SELECT ChemicalName FROM SafetyDataSheets WHERE InventoryItemId = ?', itemId)[0]?.ChemicalName === 'acetone',
  'offline: stored with the name as typed');
// PubChem switched off, in German
db("INSERT OR REPLACE INTO AppSettings (Key, Value, UpdatedAt) VALUES ('privacy.lookup.pubchem', 'false', '2026-01-01 00:00:00')");
ok(await sdsLookup(de.page, 'Aceton', 'Diese Quelle ist ausgeschaltet.'), 'off: the safety data lookup says so (de)');
db("UPDATE AppSettings SET Value = 'true' WHERE Key = 'privacy.lookup.pubchem'");

// Clear: what the lookups saved (the misses of the sources and the PubChem sheet) is deleted and counted, on the screen of
// either module, also while the other one is off
const clear = async module => {
  await screen(module);
  await page.click('#saved-lookups-clear');
  return page.locator('#saved-lookups-alert.alert-success').innerText({ timeout: 10000 }).then(x => x.trim(), e => e.message.split('\n')[0]);
};
const setModule = (module, on) => db("INSERT OR REPLACE INTO AppSettings (Key, Value, UpdatedAt) VALUES (?, ?, '2026-01-01 00:00:00')", `module.${module}.enabled`, String(on));
const left = () => db('SELECT COUNT(*) AS n FROM LookupCache')[0].n;
const saved = left();
ok(saved >= 3, 'clear: the misses and the sheet were saved', saved);
setModule('sds', false);
const cleared = await clear('lookup');
ok(cleared === `Saved lookups cleared: ${saved}.` && left() === 0, 'clear: the count is shown, nothing is left', cleared);
db("INSERT INTO LookupCache VALUES ('pubchem', 'left', 1, 'miss', NULL, '2026-01-01 00:00:00', '2099-01-01 00:00:00')");
setModule('sds', true); setModule('lookup', false);
const refusal = await page.evaluate(() => apiSend('/api/lookup/cache/clear', {}).then(r => r.status, String));
ok(left() === 1, 'clear: refused through the module that is off', refusal);
const clearedSds = await clear('sds');
ok(clearedSds === 'Saved lookups cleared: 1.' && left() === 0, 'clear: with the lookup module off, on the screen of the safety data sheets', clearedSds);
await page.goto('/Settings?tab=general');
await card.locator('li', { hasText: 'Open Library' }).locator('a').click(); await page.waitForURL('**/Settings?tab=modules');
ok(await page.locator('form input[name=key][value=lookup]').count() === 1, 'card: the name of a module that is off leads to the list of the modules');
db("DELETE FROM AppSettings WHERE Key = 'module.lookup.enabled'");
db(sds === null ? "DELETE FROM AppSettings WHERE Key = 'module.sds.enabled'"
  : "UPDATE AppSettings SET Value = ? WHERE Key = 'module.sds.enabled'", ...(sds === null ? [] : [sds]));

// A page from before the move to POST gets 405
for (const path of [`/api/barcode-lookup?barcode=${UPC}`, '/api/sds/lookup?itemId=1&name=Acetone']) {
  const res = await page.request.get(path);
  ok(res.status() === 405, `GET ${path.split('?')[0]}: 405`, res.status());
}
ok(errors.length === 0, 'no page errors', errors);
await de.browser.close();
await browser.close();

// The server's log: neither its output nor its log file holds a barcode that was looked up
const files = dir => readdirSync(dir).flatMap(f => statSync(join(dir, f)).isDirectory() ? files(join(dir, f)) : [join(dir, f)]);
const logs = [join(H, `.data/log-${port}`), ...files(join(H, `.data/${port}/logs`))];
const leaked = logs.filter(f => [ISBN, UPC, REFRESH, HANGS, GONE, OFFLINE_UPC, MISS, HANGS_SDS, UNKNOWN_SDS, 'Acetone', 'acetone', 'Xylene', 'Aceton']
  .some(b => readFileSync(f, 'utf8').includes(b)));
ok(logs.length >= 2 && leaked.length === 0, 'logs: no barcode or chemical name in the server\'s log', { logs: logs.length, leaked });
rmSync(caDir, { recursive: true, force: true });
summary();
