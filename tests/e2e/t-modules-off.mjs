// t-modules-off.mjs <port>: the scripts of the pages with every module off (#65 step 15a, #49). As admin, on a desktop: the
// dashboard, the scan window with a known and an unknown code and its form for a new item, the inventory with its add
// window, the item and the edit window of a consumable, a tool and a kit, the clients with the view, the edit and the add
// window, the Terminal with the same three items, every tab of the settings, the account and the public page. No script may
// fail, no window may show a message instead of its content (the windows catch their own errors), and none may ask for an
// address that is not there: a route of a module that is off answers 404. The Reports page is off as well (404).
// The same tour with every module on comes first and has to meet an address of each of them, so that it is known to reach
// their scripts. Not of reports: its scripts are on its own page only, which is not there while it is off.
// A control of a module that is off must not be there either: found by the function in its onclick, onchange or oninput, not
// when a script binds it with addEventListener. The ones of the kits that still are, in the item and the edit window, are in
// KNOWN with the request each sends.
// A module missing from the settings is off or on as its default, so all twelve are written, and put back at the end.
import { open, ok, summary, dbFile, settled, watchCalls } from './lib.mjs';
import { DatabaseSync } from 'node:sqlite';

const port = +process.argv[2];
const db = (sql, ...args) => {
  const d = new DatabaseSync(dbFile(port), { timeout: 20000 });
  try { return d.prepare(sql).all(...args); } finally { d.close(); }
};
const MODULES = ['sds', 'cost', 'forecast', 'webhooks', 'api', 'kits', 'jobs', 'numbers', 'maintenance', 'email', 'lookup', 'reports'];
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
const TABS = ['account', 'general', 'users', 'network', 'publicview', 'database', 'notifications', 'modules', 'categories', 'tags', 'locations',
  'numbers', 'vendors', 'info', ...MODULES.map(m => 'modules&section=' + m)].map(t => '/Settings?tab=' + t);

// The functions of a module's controls, told by their names, each with the first step that shows it. What is on a tab of a
// window counts as shown when the tab can be chosen. What is there with all modules on and gone with all off has to match,
// so a name the pattern does not know is reported. (lookupById opens an item in the scan window: no module.)
const MODULE_CONTROL = /kit|recon|sds|cost|valuation|forecast|webhook|apikey|job|template|maint|vendor|mail|upc|lookup(?!ById)|metadata|^md[A-Z]/i;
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
    ok(await page.locator('#itemDetailModal.show #modal-item-name', { hasText: item.name }).waitFor({ timeout: 60000 }).then(() => true, () => false), `${at}: shows the item`);
    await done(); await loaded('#modal-content', '#modal-alert');
    if (on && what === 'kit') {    // asks what to count; closed again, nothing is booked
      at = 'kit check-in'; await page.locator('button[onclick^="handleKitCheckin("]').first().click(); await shown('asks for the count', '#kit-recon-modal.show'); await done();
    }
    await go('/Inventory'); at = `edit window, ${what}`; await page.evaluate(id => openEditModal(id), item.id); await shown('opens', '#editItemModal.show'); await done();
    await loaded('#edit-form', '#edit-alert');
  }
  await go('/Clients?open=' + client.id); at = 'client';
  await shown('shows the client', '#view-modal-body .contact-card-hero-name');
  ok((await page.locator('#view-modal-body').innerText()).includes(`${client.first} ${client.last ?? ''}`.trim()), `${at}: the name`);
  await loaded('#client-history tbody tr', '#view-modal-body p.text-danger');
  at = 'edit client'; await page.click('#view-edit-btn'); await shown('opens', '#edit-firstname'); await done();
  ok(await page.inputValue('#edit-firstname') === client.first, `${at}: shows the client`); await loaded('#edit-firstname', '#clientEditModal #edit-alert');
  await go('/Clients'); at = 'new client'; await page.locator('button[onclick="openClientEdit(null)"]').first().click(); await shown('opens', '#edit-firstname'); await done();
  await loaded('#edit-firstname', '#clientEditModal #edit-alert');
  await go('/Terminal');
  for (const [what, item] of items) {
    at = `Terminal, ${what}`; await page.fill('#term-search-input', item.sku); await page.press('#term-search-input', 'Enter');
    await page.getByText(item.name).filter({ visible: true }).first().waitFor({ timeout: 60000 }).catch(() => ok(false, `${at}: shows the item`)); await done();
    await loaded('#term-result', '#term-alert');
  }
  for (const path of [...TABS, '/Account', '/Public']) await go(path);
}

const OWN = /^\/(?:api\/)?(Reports|label-sizes|sds|cost|forecast|webhooks|apikeys|inventory\/kit|jobs|number-templates|vendors|inventory\/maintenance|mail|barcode-lookup|metadata)\b/;
const run = async on => {
  for (const m of MODULES) set(`module.${m}.enabled`, String(on));
  asked = []; errors = []; controls = new Map();
  await tour(on);
  await settled(page);
  return { asked, errors: [...new Set(errors)], controls };
};
// With kits off a kit that is out can still come back. The other controls of the kits are of no use then, as each request
// is refused, but the two windows show them all the same: known, not repaired here. One that goes must leave this list too.
const BACK = ['handleKitCheckin', 'termKitCheckin'];
const KNOWN = {
  controls: ['handleKitCheckout', 'handleKitLost', 'changeKitMemberQty', 'removeKitMember', 'onKitSearchInput'],
  asked: ['Check Out: POST /api/inventory/kit/checkout 404', 'Mark Lost: POST /api/inventory/kit/lost 404',
    ...['quantity', 'unlink', 'link'].flatMap((path, i) => [`${['Per kit', 'Remove', 'Add'][i]}: POST /api/inventory/kit/${path} 404`,
      `${['Per kit', 'Remove', 'Add'][i]}: GET /api/inventory/kit/{id}/components 404`])],
};
// Uses each of them, as far as it is there; what it asked for
async function useKitControls(kit) {
  const found = [];
  const use = async (what, selector, act) => {
    const control = page.locator(selector).filter({ visible: true }).first();
    if (!await control.count()) return;
    at = what; asked = []; await act(control); await settled(page);
    found.push(...list(asked.filter(r => OWN.test(r.path))).map(line => line.replace(/\/\d+\//, '/{id}/')));
  };
  await go('/Inventory?open=' + kit.id); await shown('its content', '#modal-content');
  await use('Check Out', 'button[onclick="handleKitCheckout()"]', async button => { await page.fill('#kit-co-by', 'Sam'); await button.click(); });
  await use('Mark Lost', 'button[onclick^="handleKitLost("]', button => button.click());
  await go('/Inventory'); await page.evaluate(id => openEditModal(id), kit.id); await shown('its content', '#edit-form');
  await use('Per kit', 'input[onchange^="changeKitMemberQty("]', async input => { await input.fill('2'); await input.press('Tab'); });
  await use('Remove', 'button[onclick^="removeKitMember("]', button => button.click());
  await use('Add', '#edit-kit-search', async input => {
    await input.fill(items[0][1].name); await page.locator('#edit-kit-dd > div').first().waitFor(); await page.locator('#edit-kit-dd > div').first().dispatchEvent('mousedown');
  });
  return found;
}
const same = (a, b) => JSON.stringify([...a].sort()) === JSON.stringify([...b].sort());
const list = answers => [...new Set(answers.map(r => `${r.at}: ${r.method} ${r.path} ${r.status}`))];
set('module.kits.reconcile', 'true');
try {
  const on = await run(true);
  const reached = new Set(on.asked.map(r => r.path.match(OWN)?.[1]).filter(Boolean));
  ok(on.errors.length === 0, 'all on: no script error', on.errors.join(' | '));
  ok(['sds', 'cost', 'forecast', 'jobs', 'inventory/maintenance', 'number-templates', 'webhooks', 'apikeys', 'mail', 'vendors',
    'inventory/kit', 'barcode-lookup', 'metadata'].every(m => reached.has(m)),
    'all on: the tour reaches the scripts of the modules', [...reached].join());
  const off = await run(false);
  ok(await page.evaluate(() => !Object.values(window.modules ?? {}).includes(true)), 'all off: the pages say so');
  ok(off.asked.length > 100, 'all off: the tour ran', off.asked.length + ' answers');
  ok(off.errors.length === 0, 'all off: no script error', off.errors.join(' | '));
  const own = off.asked.filter(r => OWN.test(r.path)), bad = off.asked.filter(r => r.status >= 400);
  ok(own.length === 0, 'all off: no script asks for an address of a module', list(own).join(' | '));
  ok(bad.length === 0, 'all off: every address asked for is there', list(bad).join(' | '));
  if (own.length || bad.length) console.log(list([...own, ...bad]).map(l => '     ' + l).join('\n'));
  const gone = [...on.controls].filter(([name]) => !off.controls.has(name));
  ok(gone.some(([name]) => name === 'renderJobHistory') && gone.some(([name]) => name === 'lookupQaBarcode') && gone.some(([name]) => name === 'loadValuation'),
    'all on: the job list, the lookup of a new item and the valuation are there, all off: gone');
  const unknown = gone.filter(([name]) => !MODULE_CONTROL.test(name));
  ok(unknown.length === 0, 'every control that goes with the modules is known as one', unknown.map(([name, at]) => `${at}: ${name}`).join(' | '));
  const left = [...off.controls].filter(([name]) => MODULE_CONTROL.test(name) && !BACK.includes(name));
  ok(same(left.map(([name]) => name), KNOWN.controls), 'all off: no control of a module, but the known ones of the kits', left.map(([name, at]) => `${at}: ${name}`).join(' | '));
  const refused = await useKitControls(items[2][1]);
  ok(same(refused, KNOWN.asked), 'all off: these are refused, as known', refused.join(' | '));
  ok((await page.request.get('/Reports')).status() === 404, 'all off: the Reports page is not there');
  await go('/'); ok(await page.locator('a[href^="/Reports"]').count() === 0, 'all off: no link leads to it');
} finally {
  for (const [key, row] of before) row ? set(key, row.Value) : db('delete from AppSettings where Key=?', key);
}
await browser.close(); summary();
