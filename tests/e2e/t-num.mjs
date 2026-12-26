// node t-num.mjs <port> <locale>: number templates (#35) on a fresh demo database, every "Done when" point.
import { open, out, watchCalls, watchToasts, toasts, settled, until } from './lib.mjs'; import { DatabaseSync } from 'node:sqlite';
const port = +process.argv[2], locale = process.argv[3] || 'de-DE', de = locale.startsWith('de');
const dir = new URL(`./.data/${port}/`, import.meta.url).pathname, shots = out(port) + `shots-${locale}/`;
import { mkdirSync, writeFileSync } from 'node:fs'; mkdirSync(shots, { recursive: true });
let bad = 0; const ok = (c, m, x = '') => { console.log(c ? '  ok ' : 'FAIL ', m, x); if (!c) { bad++; process.exitCode = 1; } };
const db = (sql, ...a) => { const d = new DatabaseSync(dir + 'inventory-dev.db', { timeout: 20000 }); try { return d.prepare(sql).all(...a); } finally { d.close(); } };
const L = (en, ger) => de ? ger : en;
const errs = [];
// Answers this test asks for on purpose, to show that they are refused
const probe = /\/api\/number-templates$|handler=AddNumberTemplate|quick-create/;
const watch = (page, who) => { page.on('pageerror', e => errs.push(who + ': ' + e.message)); page.on('console', m => { if (m.type() === 'error' && !probe.test(m.location().url)) errs.push(who + ': ' + m.text() + ' ' + m.location().url); }); page.on('dialog', d => d.accept()); };
// Every page here counts its calls and keeps its messages, which go by themselves
const onContext = async c => { await watchCalls(c); await watchToasts(c); };
let { browser, page } = await open(port, { locale, onContext }); watch(page, 'admin');
const shown = (id, p = page) => p.locator(id + '.show').waitFor(), said = async () => (await toasts(page)).join(' ');
const clientNo = n => db('select Number from Clients where FirstName=?', n)[0]?.Number;
const sku = n => db('select SKU from InventoryItems where Name=? order by Id desc', n)[0]?.SKU;
const tplNext = () => db('select Prefix, NextNumber, Digits from NumberTemplates order by Kind, Id').map(t => t.Prefix + String(t.NextNumber).padStart(t.Digits, '0'));
const status = (p, url) => p.evaluate(async u => (await fetch(u)).status, url);

// ── Module off: nothing visible ────────────────────────────────────────────
async function nothingVisible(p, label) {
  await p.goto('/Settings?tab=categories');
  ok(!(await p.locator('.page-sidenav').innerText()).includes(L('Number Templates', 'Nummernvorlagen')), label + ': no tab in the side menu');
  ok(await p.locator('#addCatNumberTemplate, #editCatNumberTemplate').count() === 0, label + ': no template in the category windows');
  await p.goto('/Settings?tab=numbers'); ok(await p.locator('#addNumberTemplateModal').count() === 0, label + ': tab address shows nothing');
  ok(await status(p, '/api/number-templates') === 404, label + ': list answers 404');
  await p.goto('/Clients'); await p.evaluate(() => openClientEdit(null)); await shown('#clientEditModal', p); await settled(p);
  ok(!await p.locator('#edit-number-template').isVisible(), label + ': no template choice for a new client');
  ok(await p.locator('#client-csv-numbers').count() === 0, label + ': no tick box in the client import');
  await p.keyboard.press('Escape');
  await p.goto('/Inventory'); await p.evaluate(() => openAddItemModal()); await shown('#addItemModal', p); await settled(p);
  ok(!await p.locator('#add-own-number').isVisible() && await p.locator('#add-own-number button').count() === 0, label + ': no own number button');
  ok(await p.locator('#import-give-numbers').count() === 0, label + ': no tick box in the item import');
  ok(await p.locator('script[src*="own-number.js"]').count() === 0, label + ': script not loaded');
  await p.keyboard.press('Escape');
}
await nothingVisible(page, 'off');

// ── Switch it on (Admin) ───────────────────────────────────────────────────
await page.goto('/Settings?tab=modules');
const card = page.locator('li.il-mod', { hasText: L('Number Templates', 'Nummernvorlagen') });
ok(await card.count() === 1, 'module listed', await card.innerText().catch(() => ''));
await Promise.all([page.waitForNavigation(), card.locator('input[role=switch]').check()]);
ok(db("select Value from AppSettings where Key='module.numbers.enabled'")[0]?.Value === 'true', 'module on');

// ── Templates ─────────────────────────────────────────────────────────────
await page.goto('/Settings?tab=numbers'); await page.screenshot({ path: shots + 'empty.png' });
async function addTemplate(kind, next) {
  await page.click('button[data-bs-target="#addNumberTemplateModal"]'); await shown('#addNumberTemplateModal');
  await page.check(kind === 'Client' ? '#add-template-client' : '#add-template-item');
  await page.fill('#add-template-next', next);
  await Promise.all([page.waitForNavigation(), page.press('#add-template-next', 'Enter')]);
  return (await page.locator('.alert').first().innerText()).trim();
}
ok((await addTemplate('Client', 'X-1')).includes('X-1'), 'client template X-1 added');
ok((await addTemplate('Client', 'ABC-12')).includes('ABC-12'), 'client template ABC-12 added');
ok((await addTemplate('Item', 'H20-1')).includes('H20-1'), 'item template H20-1 added');
ok((await addTemplate('Item', 'T-0099')).includes('T-0099'), 'item template T-0099 added');
const dup = await addTemplate('Item', 'x-5'); ok(dup.includes('X-1') && (await page.locator('.alert-danger').count()) === 1, 'same prefix refused across kinds', dup);
const noNum = await addTemplate('Client', 'ABC'); ok(await page.locator('.alert-danger').count() === 1, 'template without a number refused', noNum);
ok(db('select count(*) n from NumberTemplates')[0].n === 4, 'four templates');
await page.screenshot({ path: shots + 'templates.png' });

// ── Categories pick a template ────────────────────────────────────────────
await page.goto('/Settings?tab=categories');
await page.click('button[data-bs-target="#addCategoryModal"]'); await shown('#addCategoryModal');
await page.fill('#addCategoryModal input[name=name]', 'Drinkable');
await page.selectOption('#addCatNumberTemplate', { label: 'H20-1' });
await Promise.all([page.waitForNavigation(), page.click('#addCategoryModal button[type=submit]')]);
const drinkable = db("select Id, NumberTemplateId from Categories where Name='Drinkable'")[0];
ok(drinkable && drinkable.NumberTemplateId === db("select Id from NumberTemplates where Prefix='H20-'")[0].Id, 'new category gets H20');
await page.locator('tr', { hasText: 'Tools' }).locator('button.js-edit-category').click(); await shown('#editCategoryModal');
ok(await page.inputValue('#editCatNumberTemplate') === '', 'edit window shows no template yet');
await page.selectOption('#editCatNumberTemplate', { label: 'T-0099' });
await Promise.all([page.waitForNavigation(), page.click('#editCategoryModal button[type=submit]')]);
ok(db("select NumberTemplateId t from Categories where Name='Tools'")[0].t === db("select Id from NumberTemplates where Prefix='T-'")[0].Id, 'Tools gets T-0099');
ok((await page.locator('tr', { hasText: 'Drinkable' }).innerText()).includes('H20-1'), 'category list names the template');
await page.screenshot({ path: shots + 'categories.png' });

// ── Clients ───────────────────────────────────────────────────────────────
async function addClient(name, { typed, template } = {}) {
  await page.goto('/Clients'); await page.evaluate(() => openClientEdit(null));
  await page.waitForSelector('#edit-number-template:not(.d-none)');
  const offered = { options: await page.locator('#edit-number-template option').allInnerTexts(), placeholder: await page.getAttribute('#edit-number', 'placeholder') };
  await page.fill('#edit-firstname', name);
  if (template) await page.selectOption('#edit-number-template', { label: template });
  if (typed) await page.fill('#edit-number', typed);
  offered.disabled = await page.isDisabled('#edit-number-template');
  if (!offered.shot) { await page.screenshot({ path: shots + 'client-' + name + '.png' }); }
  await Promise.all([page.waitForNavigation(), page.click('#btn-save-client')]);
  offered.toast = await said();
  return offered;
}
let o = await addClient('Anna');
ok(o.options.join('|') === ['X-1', 'ABC-12', L('No number', 'Keine Nummer')].join('|') && o.placeholder === 'X-1', 'new client is offered X-1', JSON.stringify(o));
ok(clientNo('Anna') === 'X-1' && o.toast.includes('X-1'), 'Anna gets X-1, message names it', o.toast);
o = await addClient('Ben'); ok(clientNo('Ben') === 'X-2' && o.placeholder === 'X-2', 'Ben gets X-2');
o = await addClient('Carla', { template: 'ABC-12' }); ok(clientNo('Carla') === 'ABC-12', 'Carla chooses ABC-12');
o = await addClient('Dora'); ok(clientNo('Dora') === 'X-3', 'X counts on its own: X-3');
o = await addClient('Emil', { typed: 'x-4' }); ok(clientNo('Emil') === 'x-4' && o.disabled && !o.toast.includes(L('number', 'Nummer')), 'typed number comes first', o.toast);
o = await addClient('Fritz'); ok(o.placeholder === 'X-5' && clientNo('Fritz') === 'X-5', 'number typed by hand is skipped (x-4)');
o = await addClient('Gina', { template: L('No number', 'Keine Nummer') }); ok(clientNo('Gina') === undefined || clientNo('Gina') === null, 'No number gives none');
// an existing client is not offered a number
await page.goto('/Clients'); const anyId = db("select Id from Clients where FirstName='Gina'")[0].Id;
await page.evaluate(id => openClientEdit(id), anyId); await shown('#clientEditModal'); await settled(page); ok(!await page.locator('#edit-number-template').isVisible(), 'editing a client offers no template');
await page.keyboard.press('Escape');

// out-of-date offer: the form is open, somebody else takes X-6, saving gives X-7
await page.goto('/Clients'); await page.evaluate(() => openClientEdit(null)); await page.waitForSelector('#edit-number-template:not(.d-none)');
const stale = await page.getAttribute('#edit-number', 'placeholder');
const other = await browser.newContext({ baseURL: `http://localhost:${port}`, locale }); const p2 = await other.newPage(); watch(p2, 'second');
await p2.goto('/Auth/Login'); await p2.locator('input[type=text],input:not([type])').first().fill('testadmin'); await p2.locator('input[type=password]').first().fill('Local-Test-Only-42!');
await Promise.all([p2.waitForNavigation(), p2.locator('input[type=password]').first().press('Enter')]);
const xId = db("select Id from NumberTemplates where Prefix='X-'")[0].Id;
const second = await p2.evaluate(async id => (await (await apiFetch('/api/clients', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' }, body: JSON.stringify({ firstName: 'Other', numberTemplateId: id }) })).json()).number, xId);
await page.fill('#edit-firstname', 'Hanna'); await Promise.all([page.waitForNavigation(), page.click('#btn-save-client')]);
ok(stale === 'X-6' && second === 'X-6' && clientNo('Hanna') === 'X-7', 'an offer out of date does no harm', `${stale} ${second} ${clientNo('Hanna')}`);
ok((await said()).includes('X-7'), 'message shows the real number');

// two people save at the same time
const both = await Promise.all([page, p2].map((p, k) => p.evaluate(async ([id, k]) => Promise.all(Array.from({ length: 8 }, (_, i) =>
  apiFetch('/api/clients', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' }, body: JSON.stringify({ firstName: `Par ${k}-${i}`, numberTemplateId: id }) })
    .then(r => r.json()).then(c => c.number))), [xId, k])));
const all = both.flat(); ok(all.length === 16 && new Set(all).size === 16 && all.every(n => /^X-\d+$/.test(n)), 'two people at the same time: 16 different numbers', all.join(','));
await other.close();

// ── Items ─────────────────────────────────────────────────────────────────
async function openAdd() { await page.goto('/Inventory'); await page.evaluate(() => openAddItemModal()); await page.waitForSelector('#add-own-number:not(.d-none)'); }
async function saveAdd() { await Promise.all([page.waitForNavigation(), page.click('#add-save-btn')]); return said(); }
const ownBtn = '#add-own-number [data-own=on]', ownSel = '#add-own-number select';
await openAdd();
ok((await page.innerText(ownBtn)).includes(L('Own number', 'Eigene Nummer')), 'button "Own number"');
await page.selectOption('#add-category', { label: 'Drinkable' }); await page.click(ownBtn);
ok(await page.locator(ownSel + ' option:checked').innerText() === 'H20-1' && await page.getAttribute('#add-sku', 'placeholder') === 'H20-1', 'category template selected: H20-1');
await page.screenshot({ path: shots + 'item-own.png' });
await page.selectOption('#add-category', { label: 'Tools' });
ok(await page.locator(ownSel + ' option:checked').innerText() === 'T-0099', 'changing the category changes the offer');
await page.fill('#add-sku', '4006381333931'); ok(!await page.locator('#add-own-number').isVisible(), 'typing a number hides the offer');
await page.selectOption('#add-category', { label: 'Drinkable' }); ok(await page.inputValue('#add-sku') === '4006381333931', 'category change never touches a typed number');
await page.fill('#add-sku', ''); ok(await page.locator(ownBtn).isVisible(), 'empty field offers again');
await page.click(ownBtn); await page.fill('#add-name', 'Water');
let toast = await saveAdd(); ok(sku('Water') === 'H20-1' && toast.includes('H20-1'), 'consumable gets H20-1, message names it', toast);
for (const [type, name, expect] of [['reusable', 'Kettle', 'H20-2'], ['kit', 'Picnic kit', 'H20-3']]) {
  await openAdd(); await page.fill('#add-name', name); await page.click('label[for=add-type-' + type + ']');
  await page.selectOption('#add-category', { label: 'Drinkable' }); await page.click(ownBtn);
  if (type === 'reusable') await page.fill('#add-location', 'Shelf 1');
  await saveAdd(); ok(sku(name) === expect, `${type} gets ${expect}`, sku(name));
}
await openAdd(); await page.fill('#add-name', 'Screwdriver'); await page.selectOption('#add-category', { label: 'Tools' }); await page.click(ownBtn); await page.fill('#add-location', 'Shelf 1');
await saveAdd(); ok(sku('Screwdriver') === 'T-0099', 'leading zeros: T-0099');
await openAdd(); await page.fill('#add-name', 'Hammer'); await page.selectOption('#add-category', { label: 'Tools' }); await page.click(ownBtn); await page.fill('#add-location', 'Shelf 1');
await saveAdd(); ok(sku('Hammer') === 'T-0100', 'then T-0100');
await openAdd(); await page.fill('#add-name', 'Juice'); await page.selectOption('#add-category', { label: 'Drinkable' }); await page.fill('#add-sku', 'h20-4');
await saveAdd(); ok(sku('Juice') === 'h20-4', 'typed SKU kept');
await openAdd(); await page.fill('#add-name', 'Lemonade'); await page.selectOption('#add-category', { label: 'Drinkable' }); await page.click(ownBtn);
await saveAdd(); ok(sku('Lemonade') === 'H20-5', 'SKU typed by hand skipped (h20-4)');
await openAdd(); await page.fill('#add-name', 'Plain'); await saveAdd(); ok(sku('Plain') == null, 'without the button no number');

// edit: an item without a SKU gets one, an item with one is not offered any
const plain = db("select Id from InventoryItems where Name='Plain'")[0].Id;
await page.goto('/Inventory'); await page.evaluate(id => openEditModal(id), plain); await page.waitForSelector('#edit-form:not(.d-none)');
await page.click('#edit-tab-details-btn').catch(() => {}); await page.waitForSelector('#edit-own-number:not(.d-none)');
await page.click('#edit-own-number [data-own=on]');
ok(await page.locator('#edit-own-number select option:checked').innerText() === 'H20-6', 'edit offers H20-6 (no category: first template)');
await page.screenshot({ path: shots + 'edit-own.png' });
await page.click('#edit-save-btn'); await until(() => sku('Plain')); await settled(page); toast = await said();
ok(sku('Plain') === 'H20-6' && toast.includes('H20-6'), 'edit gives H20-6 and says so', toast);
const water = db("select Id from InventoryItems where Name='Water'")[0].Id;
await page.goto('/Inventory'); await page.evaluate(id => openEditModal(id), water); await page.waitForSelector('#edit-form:not(.d-none)'); await settled(page);
ok(await page.locator('#edit-own-number button').count() === 0 && !await page.locator('#edit-own-number').isVisible(), 'an item with a SKU is not offered a number');
await page.keyboard.press('Escape');

// ── Imports ───────────────────────────────────────────────────────────────
writeFileSync(shots + 'clients.csv', 'Name,Number\nImpOne,\nImpTwo,X-90\nImpThree,\n');
await page.goto('/Clients'); await page.click('button[data-bs-target="#clientImportModal"]'); await shown('#clientImportModal');
ok(!await page.isChecked('#client-csv-numbers'), 'client import: tick box off at first');
await page.setInputFiles('#client-csv', shots + 'clients.csv'); await page.check('#client-csv-numbers'); await page.selectOption('#client-csv-template', { index: 0 });
await Promise.all([page.waitForNavigation(), page.click('#clientImportModal button[type=submit]')]);
ok(/^X-\d+$/.test(clientNo('ImpOne') ?? '') && clientNo('ImpTwo') === 'X-90' && /^X-\d+$/.test(clientNo('ImpThree') ?? '') && clientNo('ImpOne') !== clientNo('ImpThree'), 'client import gives numbers', `${clientNo('ImpOne')} ${clientNo('ImpTwo')} ${clientNo('ImpThree')}`);
writeFileSync(shots + 'items.csv', 'Type,Name,Quantity,MinimumQuantity,SKU,Location,Category\nConsumable,Soda,1,0,,Shelf 1,Drinkable\nConsumable,Tonic,1,0,,Shelf 1,Network\n');
await page.goto('/Inventory'); await page.click('[data-bs-target="#importModal"]'); await shown('#importModal');
ok(!await page.isChecked('#import-give-numbers'), 'item import: tick box off at first');
await page.setInputFiles('#importModal input[type=file]', shots + 'items.csv'); await page.check('#import-give-numbers');
await Promise.all([page.waitForNavigation(), page.click('#importModal button[type=submit]')]);
ok(sku('Soda') === 'H20-7' && sku('Tonic') == null, 'item import uses the template of the category', `${sku('Soda')} ${sku('Tonic')}`);

// ── Roles ─────────────────────────────────────────────────────────────────
await browser.close();
const roleNames = { 1: 'Manager', 2: 'Viewer', 3: 'Staff' };
for (const role of [1, 2, 3]) {
  db(`update Users set Role=${role} where Username='testadmin'`);
  const x = await open(port, { locale, onContext }); watch(x.page, roleNames[role]); const p = x.page;
  await p.goto('/');
  const api = await status(p, '/api/number-templates');
  const post = await p.evaluate(async () => {
    const token = document.getElementById('af-token')?.value ?? '';
    const r = await fetch('/Settings?handler=AddNumberTemplate', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ kind: 'Client', next: 'R-1', __RequestVerificationToken: token }) });
    return r.status + ' ' + r.url.replace(location.origin, '');
  });
  const quick = await p.evaluate(async () => { const r = await fetch('/api/clients/quick-create', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' }, body: JSON.stringify({ name: 'Quick ' + Math.random().toString(36).slice(2, 7) }) }); return r.ok ? (await r.json()).number : r.status; });
  if (role === 1) {
    ok(api === 200, 'Manager: list 200');
    await p.goto('/Settings?tab=numbers'); ok(await p.locator('#addNumberTemplateModal').count() === 1 && (await p.locator('.page-sidenav').innerText()).includes(L('Number Templates', 'Nummernvorlagen')), 'Manager: opens the tab');
    await p.locator('tr[data-template="ABC-13"] button[onclick^=openEditNumberTemplate]').click(); await shown('#editNumberTemplateModal', p);
    await p.fill('#edit-template-next', 'ABC-500'); await Promise.all([p.waitForNavigation(), p.click('#editNumberTemplateModal button[type=submit]')]);
    ok(db("select NextNumber n from NumberTemplates where Prefix='ABC-'")[0].n === 500, 'Manager: changes a template');
    ok(db("select count(*) n from NumberTemplates where Prefix='R-'")[0].n === 1, 'Manager: adds a template (R-1)', post);
    await p.goto('/Settings?tab=modules'); ok(await p.locator('input[role=switch]').count() === 0, 'Manager: cannot switch modules');
    ok(quick === null || quick === undefined, 'Manager: quick-create with two client templates gives no number', String(quick));
    await p.goto('/Settings?tab=numbers');
    for (const prefix of ['ABC-500', 'R-1']) { await Promise.all([p.waitForNavigation(), p.locator(`tr[data-template="${prefix}"] form button`).click()]); }
    ok(db("select count(*) n from NumberTemplates where Kind=0")[0].n === 1, 'Manager: deletes templates; one for clients left');
  } else {
    ok(api === 403, `${roleNames[role]}: list refused`, api);
    ok(!post.includes('tab=numbers') && db("select count(*) n from NumberTemplates where Prefix='R-'")[0].n === 0, `${roleNames[role]}: adding refused`, post);
    if (role === 2) { await p.goto('/Settings?tab=numbers'); ok(await p.locator('#addNumberTemplateModal').count() === 0 && !(await p.locator('body').innerText()).includes(L('Number Templates', 'Nummernvorlagen')), 'Viewer: sees no tab'); }
    if (role === 3) ok(/^X-\d+$/.test(quick ?? ''), 'Staff: quick-create on the Terminal uses the only template', quick);
    if (role === 3) { await p.goto('/Terminal'); await settled(p); ok(await p.locator('#term-search-input').isVisible(), 'Staff: Terminal works with the module on'); }
  }
  await x.browser.close();
}
db("update Users set Role=0 where Username='testadmin'");

// ── Delete a template, then switch the module off ─────────────────────────
({ browser, page } = await open(port, { locale, onContext })); watch(page, 'admin2');
await page.goto('/Settings?tab=numbers');
await Promise.all([page.waitForNavigation(), page.locator('tr[data-template^="H20-"] form button').click()]);
ok(db("select NumberTemplateId t from Categories where Name='Drinkable'")[0].t === null && sku('Water') === 'H20-1', 'deleting keeps the numbers, the category loses only its template');
await page.goto('/Settings?tab=modules');
await Promise.all([page.waitForNavigation(), page.locator('li.il-mod', { hasText: L('Number Templates', 'Nummernvorlagen') }).locator('input[role=switch]').uncheck()]);
await nothingVisible(page, 'off again');
ok(clientNo('Anna') === 'X-1' && sku('Kettle') === 'H20-2', 'numbers given before stay');
await page.goto('/Clients'); ok((await page.locator('body').innerText()).includes('X-1'), 'client list still shows X-1');
await browser.close();

ok(errs.length === 0, 'no script errors', errs.join(' | '));
console.log(bad ? bad + ' FAILED' : 'all ok');
