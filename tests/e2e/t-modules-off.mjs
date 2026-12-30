// t-modules-off.mjs <port>: the scripts of the pages with every module off (#65 step 15a, #49). As admin, on a desktop: the
// dashboard, the scan window with a known and an unknown code and its form for a new item, the inventory with its add
// window, the item and the edit window of a consumable, a tool and a kit, the clients with the view, the edit and the add
// window, the page and the window of the prepared orders, those of the contracts, of which the client has one, the Terminal with the same three items, every tab of the settings, the account and the public page. No script may
// fail, no window may show a message instead of its content (the windows catch their own errors), and none may ask for an
// address that is not there: a route of a module that is off answers 404. The Reports page is off as well (404).
// The same tour with every module on comes first and has to meet an address of each of them, so that it is known to reach
// their scripts. Not of reports and labels: their scripts are on the Reports page only, which is not there while reports is
// off. Nor of the audit history and the additional number, whose addresses are asked only with a click, nor of installed parts (#11): their one script is only there while they are on. So labels is switched off alone as well: the Barcode Sheet and every link to it are gone, the other reports stay.
// A control of a module that is off must not be there either: found by the function in its onclick, onchange or oninput, not
// when a script binds it with addEventListener. With kits off a kit that is out can still come back, and its edit window saves
// the rest of the kit; both are done at the end.
// A module missing from the settings is off or on as its default, so all twenty-two are written, and put back at the end.
import { open, ok, summary, dbFile, settled, until, watchCalls } from './lib.mjs';
import { openDb, sealLicenceKey } from './db.mjs';

const port = +process.argv[2];
const db = (sql, ...args) => {
  const d = openDb(dbFile(port));
  try { return d.prepare(sql).all(...args); } finally { d.close(); }
};
const MODULES = ['sds', 'cost', 'forecast', 'webhooks', 'api', 'kits', 'jobs', 'orders', 'services', 'software', 'numbers', 'asset-number', 'maintenance', 'email', 'lookup', 'reports', 'labels', 'search', 'audit', 'machines', 'seals', 'scan-views'];
const KEYS = [...MODULES.map(m => `module.${m}.enabled`), 'module.kits.reconcile'];
const before = KEYS.map(k => [k, db('select Value from AppSettings where Key=?', k)[0]]);
const set = (key, value) => db("insert or replace into AppSettings(Key,Value,UpdatedAt) values(?,?,'2026-01-01 00:00:00')", key, value);

// Every address of the app that is asked for, with its answer, and every script error, by the step the tour is on
const base = `http://localhost:${port}`;
let at = '', asked = [], errors = [];
const { browser, page } = await open(port, { locale: 'en-US', viewport: { width: 1300, height: 950 }, onContext: async context => {
  await watchCalls(context);
  context.on('response', r => { if (r.url().startsWith(base)) asked.push({ at, path: r.url().slice(base.length), status: r.status(), method: r.request().method() }); });
  context.on('page', p => p.on('pageerror', e => errors.push(`${at}: ${e.message}`)));
} });

const itemOf = type => db('select Id id, Name name, SKU sku from InventoryItems where ItemType=? and SKU is not null order by Id limit 1', type)[0];
const items = [['consumable', itemOf(0)], ['tool', itemOf(1)], ['kit', itemOf(2)]];
const client = db('select Id id, FirstName first, LastName last from Clients where Id in (select ClientId from CheckoutRecords where JobNumber is not null) order by Id limit 1')[0];
db("insert into ClientServices (ClientId, Name, CreatedAt, UpdatedAt) values (?, 'Off or on', '2026-01-01 00:00:00', '2026-01-01 00:00:00')", client.id); const entry = db('select max(Id) id from ClientServices')[0].id;
db("insert into SoftwareEntries (Name, Seats, LicenceKey, CreatedAt, UpdatedAt) values ('Off or on', 1, ?, '2026-01-01 00:00:00', '2026-01-01 00:00:00')", sealLicenceKey(port, 'KEY-1')); const licence = db('select max(Id) id from SoftwareEntries')[0].id;
const TABS = ['account', 'general', 'users', 'network', 'certificates', 'publicview', 'database', 'notifications', 'modules', 'categories', 'tags', 'conditions', 'locations',
  'numbers', 'vendors', 'info', ...MODULES.map(m => 'modules&section=' + m)].map(t => '/Settings?tab=' + t);

// The functions of a module's controls, told by their names, each with the first step that shows it. What is on a tab of a
// window counts as shown when the tab can be chosen. What is there with all modules on and gone with all off has to match,
// so a name the pattern does not know is reported. (lookupById opens an item in the scan window: no module.)
const MODULE_CONTROL = /kit|recon|sds|cost|valuation|forecast|webhook|apikey|job|template|maint|vendor|mail|upc|lookup(?!ById)|metadata|^md[A-Z]|openOrder|audit|checkHistory/i;
let controls = new Map();
const done = async () => {
  await settled(page);
  const names = await page.evaluate(() => {
    const there = el => {
      const pane = el.closest('.tab-pane:not(.active)'), hidden = el.closest('.d-none');
      return pane ? !(hidden && pane.contains(hidden)) && !!document.querySelector(`[data-bs-target="#${pane.id}"]`)?.checkVisibility() : el.checkVisibility();
    };
    return ['onclick', 'onchange', 'oninput'].flatMap(on => [...document.querySelectorAll(`[${on}]`)].filter(there)
      .flatMap(el => el.getAttribute(on).match(/[\w.]+(?=\()/g) ?? []));
  });
  for (const name of names) if (!controls.has(name)) controls.set(name, at);
};
const go = async path => { at = path; await page.goto(path); await done(); };
const shown = async (what, selector) => ok(await page.locator(selector).first().waitFor({ state: 'visible', timeout: 60000 }).then(() => true, () => false), `${at}: ${what}`);

// Once a window is loaded: its content is there, and no message of an error
const loaded = async (content, message) => ok(await page.locator(content).first().isVisible() && !await page.locator(message).isVisible(),
  `${at}: its content, no message`, (await page.locator(message).allTextContents()).join());

async function tour(on) {
  await go('/');
  at = 'desk field'; await page.fill('#desk-q', items[0][1].name); await shown('shows hits', '#desk-list li'); await done(); await page.keyboard.press('Escape');
  at = 'scan window'; await page.evaluate(() => openScannerModal()); await shown('opens', '#scannerModal.show');
  for (const [what, item] of items) {
    at = `scan window, ${what}`; await page.fill('#modal-manual-sku', item.sku); await page.press('#modal-manual-sku', 'Enter');
    await page.locator('#item-name', { hasText: item.name }).waitFor({ timeout: 60000 }).catch(() => ok(false, `${at}: shows the item`)); await done();
    await loaded('#scanner-result', '#scanner-action-alert');
  }
  at = 'scan window, unknown code'; await page.fill('#modal-manual-sku', 'NO-SUCH-CODE'); await page.press('#modal-manual-sku', 'Enter');
  await shown('nothing found', '#not-found'); await done();
  at = 'scan window, new item'; await page.click('#not-found button[onclick="showQuickAddForm()"]'); await shown('opens', '#quick-add-form'); await done();
  await go('/Inventory');
  if (on) {
    at = 'product data'; await page.click('button[onclick="openMetadataExplorer()"]'); await shown('opens', '#metadataExplorerModal.show'); await done();
    await go('/Inventory');
  }
  at = 'add window'; await page.locator('button[onclick="openAddItemModal()"]').first().click(); await shown('opens', '#addItemModal.show'); await done();
  await loaded('#add-form', '#add-alert');
  if (on) {    // no barcode a service knows: nothing is asked online, and the tests have no way out anyway
    at = 'product lookup'; await page.fill('#add-sku', 'NO-SUCH-CODE'); await page.click('#addItemModal button[onclick^="openUpcLookup("]'); await shown('opens', '#upcLookupModal.show'); await done();
  }
  for (const [what, item] of items) {
    await go('/Inventory?open=' + item.id); at = `item window, ${what}`;
    ok(await page.locator('#item-panel #modal-item-name', { hasText: item.name }).waitFor({ timeout: 60000 }).then(() => true, () => false), `${at}: shows the item`);
    await done(); await loaded('#modal-content', '#modal-alert');
    if (on && what === 'kit') {    // asks what to count; closed again, nothing is booked
      at = 'kit check-in'; await page.locator('button[onclick^="handleKitCheckin("]').first().click(); await shown('asks for the count', '#kit-recon-modal.show'); await done();
    }
    await go('/Inventory'); at = `edit window, ${what}`; await page.evaluate(id => openEditModal(id), item.id); await shown('opens', '#editItemModal.show'); await done();
    await loaded('#edit-form', '#edit-alert');
  }
  await go('/Clients?open=' + client.id); at = 'client';
  await shown('shows the client', '#view-avatar');
  ok((await page.locator('#view-title').innerText()).includes(`${client.first} ${client.last ?? ''}`.trim()), `${at}: the name`);
  await loaded('#client-history tbody tr', '#view-modal-body p.text-danger');
  at = 'edit client'; await page.click('#view-edit-btn'); await shown('opens', '#edit-firstname'); await done();
  ok(await page.inputValue('#edit-firstname') === client.first, `${at}: shows the client`); await loaded('#edit-firstname', '#client-edit-alert');
  await go('/Clients'); at = 'new client'; await page.locator('button[onclick="openClientEdit(null)"]').first().click(); await shown('opens', '#edit-firstname'); await done();
  await loaded('#edit-firstname', '#client-edit-alert');
  await go('/Orders'); if (on) { at = 'new prepared order'; await page.click('button[onclick="openOrder(null)"]'); await shown('opens', '#order-form'); await done(); }
  if (on) { await go('/Services?open=' + entry); await shown('opens', '#service-facts dl'); await loaded('#service-facts dl', '#service-alert'); await go('/Services?add=1'); await shown('opens', '#service-name'); }
  if (on) { await go('/Software?open=' + licence); await shown('opens', '#software-facts dl'); await loaded('#software-facts dl', '#software-alert'); await go('/Software?add=licence'); await shown('opens', '#software-name'); }
  await go('/Terminal');
  for (const [what, item] of items) {
    at = `Terminal, ${what}`; await page.fill('#term-search-input', item.sku); await page.press('#term-search-input', 'Enter');
    await page.getByText(item.name).filter({ visible: true }).first().waitFor({ timeout: 60000 }).catch(() => ok(false, `${at}: shows the item`)); await done();
    await loaded('#term-result', '#term-alert');
  }
  for (const path of [...TABS, '/Account', '/Public']) await go(path);
}

const OWN = /^\/(?:api\/)?(Reports|label-sizes|sds|cost|forecast|webhooks|apikeys|inventory\/kit|jobs|orders|services|software|seals|clients\/\d+\/services|number-templates|vendors|inventory\/maintenance|mail|barcode-lookup|metadata|search\/(?:items|past)|scan\/views)\b/;
const run = async on => {
  for (const m of MODULES) set(`module.${m}.enabled`, String(on));
  asked = []; errors = []; controls = new Map();
  await tour(on);
  await settled(page);
  return { asked, errors: [...new Set(errors)], controls };
};
// With kits off a kit that is out can still come back
const BACK = ['handleKitCheckin', 'termKitCheckin'];
// With all modules off: saves the kit in its edit window, which shows nothing of what is in it, and checks one in
async function useKit({ id }) {
  const kit = () => db('select MinimumQuantity least, AllowPartial partial from InventoryItems where Id=?', id)[0];
  const members = () => JSON.stringify(db('select * from KitComponents where KitItemId=? order by Id', id));
  const out = () => db('select Id id from KitCheckouts where KitItemId=? and CheckedInAt is null and IsLost=0 order by Id', id).map(k => k.id);
  const held = members(), first = out()[0], count = out().length;
  for (const partial of [1, 0]) {
    db('update InventoryItems set AllowPartial=? where Id=?', partial, id);
    await go('/Inventory'); at = 'edit window, kits off'; await page.evaluate(i => openEditModal(i), id); await shown('its content', '#edit-form');
    await page.fill('#edit-min-quantity', String(7 + partial)); await page.click('#edit-save-btn');
    ok(await until(() => kit().least === 7 + partial) && kit().partial === partial && members() === held, `${at}: saves the kit, and what is in it stays (${partial})`, JSON.stringify(kit()));
    await settled(page);
  }
  await go('/Inventory?open=' + id); at = 'item window, kits off'; await shown('its content', '#modal-content');
  await page.locator(`button[onclick="handleKitCheckin(${first})"]`).click();
  ok(await until(() => out().length === count - 1) && !out().includes(first), `${at}: a kit that is out comes back`, out().join());
  await shown('says so', '#modal-alert.alert-success');
}
const list = answers => [...new Set(answers.map(r => `${r.at}: ${r.method} ${r.path} ${r.status}`))];
set('module.kits.reconcile', 'true');
try {
  const on = await run(true);
  const reached = new Set(on.asked.map(r => r.path.match(OWN)?.[1]).filter(Boolean));
  ok(on.errors.length === 0, 'all on: no script error', on.errors.join(' | '));
  ok(['sds', 'cost', 'forecast', 'jobs', 'inventory/maintenance', 'number-templates', 'webhooks', 'apikeys', 'mail', 'vendors',
    'inventory/kit', 'barcode-lookup', 'metadata', 'search/past'].every(m => reached.has(m)),
    'all on: the tour reaches the scripts of the modules', [...reached].join());
  const off = await run(false);
  ok(await page.evaluate(() => !Object.values(window.modules ?? {}).includes(true)), 'all off: the pages say so');
  ok(off.asked.length > 100, 'all off: the tour ran', off.asked.length + ' answers');
  ok(off.errors.length === 0, 'all off: no script error', off.errors.join(' | '));
  const own = off.asked.filter(r => OWN.test(r.path)), bad = off.asked.filter(r => r.status >= 400);
  ok(own.length === 0, 'all off: no script asks for an address of a module', list(own).join(' | '));
  ok(bad.length === 0, 'all off: every address asked for is there', list(bad).join(' | '));
  for (const name of ['install', 'machine-form', 'order-scan', 'services', 'client-services', 'software', 'software-form', 'unit-seal', 'seal-ask', 'scan-seal', 'scan-switch']) { const has = run => run.asked.filter(r => r.path.startsWith(`/js/${name}.js`)).length;
    ok(has(on) > 0 && has(off) === 0, `the script of a module is there with all on, and not with all off: ${name}`, `${has(on)}, ${has(off)}`); }
  if (own.length || bad.length) console.log(list([...own, ...bad]).map(l => '     ' + l).join('\n'));
  const gone = [...on.controls].filter(([name]) => !off.controls.has(name));
  ok(gone.some(([name]) => name === 'renderJobHistory') && gone.some(([name]) => name === 'lookupQaBarcode') && gone.some(([name]) => name === 'loadValuation'),
    'all on: the job list, the lookup of a new item and the valuation are there, all off: gone');
  const unknown = gone.filter(([name]) => !MODULE_CONTROL.test(name));
  ok(unknown.length === 0, 'every control that goes with the modules is known as one', unknown.map(([name, at]) => `${at}: ${name}`).join(' | '));
  const left = [...off.controls].filter(([name]) => MODULE_CONTROL.test(name) && !BACK.includes(name));
  ok(left.length === 0, 'all off: no control of a module', left.map(([name, at]) => `${at}: ${name}`).join(' | '));
  asked = []; await useKit(items[2][1]);
  const refused = list(asked.filter(r => r.status >= 400)); ok(refused.length === 0, 'all off: none of it is refused', refused.join(' | '));
  ok((await page.request.get('/Reports')).status() === 404, 'all off: the Reports page is not there'); ok((await page.request.get('/Services')).status() === 404, 'nor is that of the contracts'); ok((await page.request.get('/Software')).status() === 404, 'nor is that of the software');
  await go('/'); ok(await page.locator('a[href^="/Reports"]').count() === 0, 'all off: no link leads to it');

  // Only labels off, then on again; an address of the sheet that was kept opens the first report
  const sheet = '/Reports?tab=barcodes&show=locations';
  for (const m of MODULES) set(`module.${m}.enabled`, String(m !== 'labels'));
  errors = [];
  for (const there of [false, true]) {
    const name = there ? 'labels on again' : 'labels off';
    if (there) set('module.labels.enabled', 'true');
    await go('/Settings?tab=locations');
    ok(await page.locator('#locs-tbody tr').count() > 0 && (await page.locator('#locs-tbody a[href*="tab=barcodes"] .bi-printer').count() > 0) === there, `${name}: the printer icon of the locations`);
    await go(sheet);
    ok(await page.locator('#stock-tbody').count() === (there ? 0 : 1) && await page.locator('#label-paper').count() === (there ? 1 : 0), `${name}: the address of the sheet`);
    ok(await page.locator('a[href*="tab=barcodes"], option[value*="tab=barcodes"]').count() > 0 === there && await page.locator('.page-sidenav a[href="/Reports?tab=expiry"]').count() === 1, `${name}: the reports in the navigation`);
  }
  ok(errors.length === 0, 'labels off and on: no script error', errors.join(' | '));
} finally {
  for (const [key, row] of before) row ? set(key, row.Value) : db('delete from AppSettings where Key=?', key);
}
await browser.close(); summary();
