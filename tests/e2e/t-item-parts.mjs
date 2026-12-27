// t-item-parts.mjs <port>: the item window and the edit window with the parts of the modules (#65 step 15j, #49). With all
// modules on, with all off, and with each of kits, sds, cost, maintenance, jobs and audit alone, a tool, a consumable and a kit are
// opened in both, the item window as the panel beside the list of the inventory and as the window over another page: the page loads the scripts of the modules that are on and no other, each window shows their tabs and no
// other, no script fails and nothing asks for a module that is off. What a part does is done once while its module is alone
// (a sheet shown, a cost and a schedule saved, a tool away for maintenance and back, with a vendor that is only typed refused, a kit out and marked lost, the jobs of an
// item filtered, the history of an item read when its tab is opened), and in every state an item and a kit are saved and a kit that is out comes back. A Viewer opens the three in
// the item window with all modules on and with kits alone: shown, without a control. The jobs of an item name a part in a machine as
// installed, in German. What is booked is read from the database.
import { open, ok, summary, dbFile, settled, until, watchCalls, addUsers, PASS } from './lib.mjs';
import { DatabaseSync } from 'node:sqlite';

const port = +process.argv[2];
const db = (sql, ...args) => {
  const d = new DatabaseSync(dbFile(port), { timeout: 20000 });
  try { return d.prepare(sql).all(...args); } finally { d.close(); }
};
const PARTS = ['kits', 'sds', 'cost', 'maintenance', 'jobs', 'audit'];
const OTHERS = ['forecast', 'webhooks', 'api', 'numbers', 'email', 'lookup', 'reports', 'labels', 'search'];
const setModules = on => { for (const m of [...PARTS, ...OTHERS]) db("insert or replace into AppSettings(Key,Value,UpdatedAt) values(?,?,'2026-01-01 00:00:00')", `module.${m}.enabled`, String(on.includes(m))); };

// The addresses only one of the modules answers; the count at the check-in of a kit answers in any case
const OWN = /^\/api\/(?:(sds|cost|jobs|vendors)\b|inventory\/(maintenance|kit)\/(?!checkin|reconcile\/meta)|inventory\/item\/\d+\/(audit)$)/;
const OWNER = { vendors: 'maintenance', kit: 'kits' };
let asked = [], errors = [];
const { browser, page } = await open(port, { locale: 'en-US', viewport: { width: 1300, height: 950 }, onContext: async context => {
  await watchCalls(context);
  context.on('response', r => { const url = new URL(r.url()); if (url.pathname.startsWith('/api/') && !r.headers()['x-by']) asked.push({ path: url.pathname, status: r.status() }); });
  context.on('page', p => p.on('pageerror', e => errors.push(e.message)));
} });

const of = sku => db('select Id id, Name name from InventoryItems where SKU=?', sku)[0];
const tool = of('TL-OPM'), consumable = db('select Id id, Name name from InventoryItems where ItemType=0 order by Id limit 1')[0], kit = of('KIT-WORK');
db("update InventoryItems set AllowPartial=1, Quantity=0 where Id=?", kit.id);
for (const { id } of [tool, consumable, kit]) db("insert into SafetyDataSheets(InventoryItemId,Source,ChemicalName,SignalWord,Pictograms,HazardStatements,FetchedAt) values(?,'PubChem','Acetone','Danger','Flammable','H225','2026-01-01 00:00:00')", id);
for (const { id } of [tool, consumable, kit]) db("insert or replace into ItemCosts(InventoryItemId,UnitCost,UpdatedAt) values(?,'12.50','2026-01-01 00:00:00')", id);
db("insert into CheckoutRecords(InventoryItemId,Quantity,CheckedOutBy,CheckedOutAt,CheckedInAt,IsLost,JobNumber) values(?,1,'Sam','2026-01-02 10:00:00','2026-01-03 10:00:00',0,'J-15')", tool.id);
// And one of a piece whose serial number was removed since (#10)
const piece = db("insert into ItemUnits(InventoryItemId,SerialNumber,SerialKey,CreatedAt,RetiredAt) values(?,'PC-<b>7','PC-<B>7','2026-01-01 00:00:00','2026-01-05 10:00:00') returning Id id", tool.id)[0].id;
db("insert into CheckoutRecords(InventoryItemId,Quantity,CheckedOutBy,CheckedOutAt,CheckedInAt,IsLost,JobNumber,UnitId) values(?,1,'Alex','2026-01-03 10:00:00','2026-01-04 10:00:00',0,'J-16',?)", tool.id, piece);
// A kit without anything in it that is out, one for each state
const putOut = () => { db("insert into KitCheckouts(KitItemId,CheckedOutBy,Quantity,CheckedOutAt,IsLost,NeedsReconciliation) values(?,'Kim',1,'2026-01-02 10:00:00',0,0)", kit.id); return db('select max(Id) id from KitCheckouts')[0].id; };
const kitOut = id => db('select CheckedInAt back, IsLost lost from KitCheckouts where Id=?', id)[0];

const tabs = win => page.evaluate(win => [...document.querySelectorAll(`#${win} [data-bs-toggle=tab]`)].filter(b => b.checkVisibility()).map(b => b.id.match(/tab-(\w+)-btn/)[1]).join(), win);
const start = async path => { await page.goto(path); await settled(page); };
// The view of an item: in the panel beside the list, or in the window over every other page
let frame = 'item-panel';
const view = async item => {
  if (frame === 'item-panel') await start('/Inventory?open=' + item.id); else { await start('/Clients'); await page.evaluate(id => { openItemModal(id); }, item.id); }
  await page.locator('#modal-content').waitFor(); await settled(page); return page.locator('#' + frame);
};
const edit = async item => { await start('/Inventory'); await page.evaluate(id => { openEditModal(id); }, item.id); await page.locator('#edit-form').waitFor(); await settled(page); return page.locator('#editItemModal'); };
const tab = async (win, name) => { await win.locator(`[data-bs-toggle=tab][id$="-tab-${name}-btn"]`).click(); await win.locator(`.tab-pane.active[id$="-pane-${name}"]`).waitFor(); };

// What each part does, while it is the only module that is on
const WORK = {
  async sds(at) {
    const win = await view(tool); await tab(win, 'safety'); await win.locator('button[onclick="viewSds()"]').click();
    ok(await page.locator('#sdsInfoModal.show #sds-info-body', { hasText: 'Acetone' }).waitFor({ timeout: 60000 }).then(() => true, () => false), `${at}: the sheet is shown`);
    const form = await edit(tool); await tab(form, 'safety');
    ok((await form.locator('#edit-sds-result').innerText()).includes('H225') && await form.locator('#edit-sds-name').inputValue() === tool.name, `${at}: the edit window has the sheet`);
    await start('/Inventory'); ok(await page.evaluate(() => typeof sdsCardHtml === 'function'), `${at}: the window for a new item has what it uses of this part`);
  },
  async cost(at) {
    db("update ItemCosts set UnitCost='12.50' where InventoryItemId=?", tool.id);
    const form = await edit(tool); await tab(form, 'cost'); ok(await form.locator('#edit-cost-unit').inputValue() === '12.5', `${at}: the cost is in the form`, await form.locator('#edit-cost-unit').inputValue());
    await form.locator('#edit-cost-unit').fill('34,50'); await form.locator('#edit-cost-save-btn').click();
    ok(await until(() => Number(db('select UnitCost c from ItemCosts where InventoryItemId=?', tool.id)[0].c) === 34.5), `${at}: a cost is saved`);
    const win = await view(tool); await tab(win, 'cost'); ok((await win.locator('#modal-cost-unit').innerText()).includes('34.50'), `${at}: and shown`, await win.locator('#modal-cost-unit').innerText());
  },
  async maintenance(at) {
    const form = await edit(tool); await tab(form, 'maintenance'); await form.locator('#edit-maint-interval').fill('7'); await form.locator('#edit-maint-save-btn').click();
    ok(await until(() => db('select IntervalValue v from MaintenanceSchedules where InventoryItemId=?', tool.id)[0].v === 7), `${at}: a schedule is saved`);
    const away = () => db('select OutForMaintenanceCount n from InventoryItems where Id=?', tool.id)[0].n;
    const visits = () => db('select v.Name vendor from MaintenanceVisits r left join Vendors v on v.Id=r.VendorId where r.InventoryItemId=? order by r.Id desc', tool.id);
    const win = await view(tool); await tab(win, 'maintenance'); const send = win.locator('button[onclick="handleMaintenanceOut()"]'), vendor = win.locator('#maint-vendor-input'), before = visits().length;
    // A vendor that is only typed: nothing is booked, and the list, closed since, is there again to choose or create it
    const name = `Fixers ${at}`, list = win.locator('#maint-vendor-dd'), create = list.locator('.client-row', { hasText: `Create "${name}"` });
    await vendor.fill(name); await create.waitFor(); await page.evaluate(() => { hideMaintVendorDd(); }); await send.click();
    ok(await win.locator('#modal-alert', { hasText: 'This vendor is not chosen yet.' }).waitFor({ timeout: 60000 }).then(() => true, () => false), `${at}: a vendor that is only typed is asked for`);
    ok(await create.waitFor({ timeout: 60000 }).then(() => true, () => false) && await vendor.evaluate(e => e === document.activeElement), `${at}: the list opens again, the cursor is in the field`);
    await settled(page); ok(away() === 0 && visits().length === before && await vendor.inputValue() === name, `${at}: and nothing is booked, the name stays`);
    // The server refuses to create it: the window says why, and the field keeps what was typed
    await page.route('**/api/vendors/quick-create', route => route.fulfill({ status: 400, contentType: 'text/plain', headers: { 'X-By': 'test' }, body: 'Refused by the test.' })); await create.click();
    ok(await win.locator('#modal-alert', { hasText: 'Refused by the test.' }).waitFor({ timeout: 60000 }).then(() => true, () => false) && await vendor.inputValue() === name && !await win.locator('#maint-vendor-id').inputValue(), `${at}: a vendor that cannot be created is said, the name stays`);
    await page.unroute('**/api/vendors/quick-create'); await vendor.fill(name); await create.waitFor();
    // Typed again, and created in the list that is still open while the new search is under way: its late answer does not open the list again
    await page.evaluate(() => { const send = window.fetch; window.fetch = function (url) { const go = () => send.apply(window, arguments); if (!String(url).startsWith('/api/vendors/search')) return go();
      window.fetch = send; return new Promise(r => { window.answerSearch = r; }).then(go).then(r => { const json = r.json; r.json = () => { const body = json.call(r); body.then(() => setTimeout(() => { window.searchAnswered = true; })); return body; }; return r; }); }; });
    await vendor.fill(name); await page.waitForFunction(() => !!window.answerSearch); await create.click(); await until(() => win.locator('#maint-vendor-id').inputValue());
    await page.evaluate(() => { answerSearch(); }); await page.waitForFunction(() => window.searchAnswered);
    ok(!await list.isVisible() && await vendor.inputValue() === name, `${at}: the list stays closed once the vendor is there`); await settled(page);
    const refused = await page.evaluate(() => performance.now()); await page.waitForFunction(at => performance.now() > at + 600, refused); await send.click();    // sooner it can be the second click of a double click
    ok(await until(() => away() === 1) && visits()[0].vendor === name, `${at}: once created, the tool goes to it`, visits()[0]);
    await win.locator('#modal-maintenance-banner', { hasText: 'Out for maintenance.' }).waitFor(); await tab(win, 'maintenance'); await win.locator('button[onclick="handleMaintenanceReturn()"]').click(); await until(() => away() === 0);
    await settled(page); await send.waitFor(); ok(await vendor.inputValue() === '', `${at}: the next form is empty`); await send.click();    // without a vendor, as ever
    ok(await until(() => away() === 1) && await win.locator('#modal-maintenance-banner', { hasText: 'Out for maintenance.' }).waitFor({ timeout: 60000 }).then(() => true, () => false), `${at}: a tool is away, the window says so`);
    await tab(win, 'maintenance'); await win.locator('button[onclick="handleMaintenanceReturn()"]').click(); ok(await until(() => away() === 0), `${at}: and back`);
    await settled(page);
  },
  async jobs(at) {
    const win = await view(tool); await tab(win, 'jobs'); const rows = win.locator('#jobs-list tbody tr'); await rows.first().waitFor();
    await win.locator('#jobs-summary button', { hasText: 'J-15' }).click(); ok(await rows.count() === 1 && (await rows.first().innerText()).includes('Sam') && !(await rows.first().innerText()).includes('S/N'), `${at}: the jobs of the item, filtered`);
    await win.locator('#jobs-filter').fill('pc-<b>7'); ok(await until(async () => await rows.count() === 1) && /Alex\s+S\/N PC-<b>7/.test(await rows.first().innerText()), `${at}: the serial number of a piece is shown, and found`, await rows.allInnerTexts());
  },
  async audit(at) {
    const last = () => asked.filter(({ path }) => path.endsWith('/audit'));
    const win = await view(tool); ok(last().length === 0, `${at}: the history is not read with the item`, last()); await tab(win, 'audit'); await settled(page);
    const own = db("select count(*) n from AuditEntries where EntityType='InventoryItem' and EntityId=?", tool.id)[0].n;
    ok(await until(async () => await win.locator('#audit-list .il-out').count() === Math.min(own, 50) || own === 0 && await win.locator('#audit-list', { hasText: 'Nothing recorded yet.' }).count() === 1) && last().length === 1, `${at}: but when its tab is opened`, [own, last()]);
    ok(await win.locator('#audit-report').count() === 0, `${at}: no way to the report while the reports are off`);
    const other = await view(kit); await tab(other, 'audit'); await settled(page); ok(last().at(-1).path === `/api/inventory/item/${kit.id}/audit`, `${at}: a kit has its own`, last());
  },
  async kits(at) {
    const out = () => db('select Id id from KitCheckouts where KitItemId=? and CheckedInAt is null and IsLost=0 order by Id desc', kit.id).map(k => k.id), before = out();
    const win = await view(kit); await win.locator('#kit-co-by').fill('Sam'); await win.locator('#kit-co-form button[type=submit]').click();
    ok(await until(() => out().length === before.length + 1), `${at}: a kit goes out`); const lose = win.locator(`button[onclick="handleKitLost(${out()[0]})"]`), asked = [];
    page.once('dialog', d => { asked.push(d.message()); return d.dismiss(); }); await lose.click(); await settled(page); ok(asked.join() === 'Mark this item as lost?' && out().length === before.length + 1, `${at}: "Mark Lost" asks first, and "Cancel" books nothing`, asked);
    page.once('dialog', d => d.accept()); await lose.click();
    ok(await until(() => out().length === before.length), `${at}: and is marked lost`); await settled(page);
    const form = await edit(kit); ok(await form.locator('#edit-kit-members > div').count() === 4, `${at}: the edit window shows what is in the kit`);
  },
};

for (const [name, on] of [['all on', [...PARTS, ...OTHERS]], ['all off', []], ...PARTS.map(m => [`${m} alone`, [m]])]) for (const [where, id] of [['beside the list', 'item-panel'], ['window', 'itemDetailModal']]) {
  const at = `${name}, ${where}`; frame = id; setModules(on); asked = []; errors = [];
  const has = m => on.includes(m), names = list => list.filter(Boolean).join();
  for (const [item, type] of [[tool, 'tool'], [consumable, 'consumable'], [kit, 'kit']]) {
    let win = await view(item);
    ok(await win.locator('#modal-item-name').innerText() === item.name && !await win.locator('#modal-alert').isVisible(), `${at}, ${type}: the item window shows it, no message`);
    let shown = await tabs(frame);
    ok(shown === names(['general', 'details', has('sds') && 'safety', has('cost') && 'cost', has('maintenance') && type === 'tool' && 'maintenance', has('jobs') && type !== 'kit' && 'jobs', has('audit') && 'audit']), `${at}, ${type}: its tabs are those of the modules that are on`, shown);
    if (type === 'kit') ok(await win.locator('#kit-co-by').count() === +has('kits') && await win.locator('button[onclick^="handleKitLost("]').count() > 0 === has('kits') && await win.locator('#kit-co-job').count() === +(has('kits') && has('jobs')),
      `${at}, kit: can be checked out and marked lost only while kits is on`);
    if (type === 'tool') {
      const parts = await page.evaluate(() => [[...document.scripts].map(s => s.src.match(/\/js\/item-([\w-]+)\.js/)?.[1]).filter(name => name && !['level', 'panel'].includes(name)).join(), itemParts.map(p => p.module).join()]);
      ok(parts[0] === names([...PARTS.filter(has), 'units']) && parts[1] === parts[0], `${at}: the scripts of the modules that are on, no other`, parts.join(' | '));    // the serial numbers belong to no module
    }
    win = await edit(item); shown = await tabs('editItemModal');
    ok(shown === names(['general', 'details', has('sds') && 'safety', has('cost') && 'cost', has('maintenance') && type === 'tool' && 'maintenance']) && !await win.locator('#edit-alert').isVisible(), `${at}, ${type}: the tabs of the edit window`, shown);
    ok(await win.locator('#edit-kit-search').isVisible() === (type === 'kit' && has('kits')), `${at}, ${type}: what is in a kit can be changed only while kits is on`);
    // Saved with another minimum: "Allow partial" of the kit and everything else stays
    if (type === 'tool') continue;
    const row = () => db('select Quantity q, MinimumQuantity least, AllowPartial partial from InventoryItems where Id=?', item.id)[0], before = row();
    await win.locator('#edit-min-quantity').fill(String(before.least + 1)); await win.locator('#edit-save-btn').click();
    ok(await until(() => row().least === before.least + 1) && row().q === before.q && row().partial === before.partial, `${at}, ${type}: is saved`, JSON.stringify(row())); await settled(page);
  }
  const away = putOut(), win = await view(kit); await win.locator(`button[onclick="handleKitCheckin(${away})"]`).click();
  ok(await until(() => kitOut(away).back !== null) && !kitOut(away).lost && await win.locator('#modal-alert.alert-success').waitFor({ timeout: 60000 }).then(() => true, () => false), `${at}: a kit that is out comes back`);
  await settled(page);
  if (on.length === 1) await WORK[on[0]](at);
  const strange = asked.filter(({ path }) => { const m = path.match(OWN), key = m && (m[1] ?? m[2] ?? m[3]); return key && !has(OWNER[key] ?? key); }), bad = asked.filter(r => r.status >= 400);
  ok(asked.length > 10 && strange.length === 0, `${at}: nothing asks for a module that is off`, strange.map(r => r.path).join());
  ok(bad.length === 0, `${at}: every address asked for answers`, bad.map(r => r.path + ' ' + r.status).join());
  ok(errors.length === 0, `${at}: no script error`, errors.join(' | '));
}

// A piece of the tool that is in a machine for a job (#11), in German: the state and the machine by its name of today
setModules(['jobs']);
const machine = db("insert into ItemUnits(InventoryItemId,SerialNumber,SerialKey,CreatedAt) values(?,'M-<b>1','M-<B>1','2026-01-01 00:00:00') returning Id id", consumable.id)[0].id;
db("insert into CheckoutRecords(InventoryItemId,Quantity,CheckedOutBy,CheckedOutAt,IsLost,JobNumber,InstalledInUnitId) values(?,1,'Old name','2026-01-04 10:00:00',0,'J-17',?)", tool.id, machine);
const german = await browser.newContext({ baseURL: `http://localhost:${port}`, locale: 'de-DE', storageState: await page.context().storageState() }), inGerman = await german.newPage();
await inGerman.goto('/Inventory?open=' + tool.id); await inGerman.locator('#item-panel:not(.is-empty) #modal-content').waitFor(); await settled(inGerman);
await inGerman.locator('#item-panel [data-bs-toggle=tab][id$="-tab-jobs-btn"]').click(); const installed = inGerman.locator('#jobs-list tbody tr', { hasText: 'J-17' }); await installed.waitFor();
const cells = (await installed.locator('td').allInnerTexts()).map(text => text.trim());
ok(cells[3] === 'Eingebaut' && cells[2] === `${consumable.name} (S/N M-<b>1)`, 'in German: a part in a machine is installed, with its machine', cells);
await german.close();

// A Viewer has no fields to book with, so a part must not reach for them
ok((await addUsers(page, [['vic', 'Viewer']]))[0].includes('success='), 'a Viewer is there');
const context = await browser.newContext({ baseURL: `http://localhost:${port}`, locale: 'en-US' }); await watchCalls(context);
const viewer = await context.newPage(); viewer.on('pageerror', e => errors.push(e.message)); await viewer.goto('/Auth/Login'); errors = [];
await viewer.locator('input[type=text],input:not([type])').first().fill('vic'); await viewer.locator('input[type=password]').first().fill(PASS);
await Promise.all([viewer.waitForNavigation(), viewer.locator('input[type=password]').first().press('Enter')]);
putOut();
for (const [at, on] of [['all on', [...PARTS, ...OTHERS]], ['kits alone', ['kits']]]) {
  setModules(on);
  for (const [item, type] of [[tool, 'tool'], [consumable, 'consumable'], [kit, 'kit']]) {
    await viewer.goto('/Inventory?open=' + item.id); await viewer.locator('#item-panel:not(.is-empty) #modal-content').waitFor(); await settled(viewer);
    ok(await viewer.locator('#modal-content').isVisible() && await viewer.locator('#modal-item-name').innerText() === item.name && !await viewer.locator('#modal-alert').isVisible(), `${at}, ${type}: a Viewer sees it, no message`);
    if (type === 'kit') ok((await viewer.locator('#actions-kit').innerText()).includes('Kim') && await viewer.locator('#actions-kit').locator('button, input').count() === 0, `${at}, kit: a Viewer sees who has one, without a control`);
  }
}
ok(errors.length === 0, 'a Viewer: no script error', errors.join(' | '));
await browser.close(); summary();
