// t-parts-client.mjs <port>: the machines in the window of a client (#11), with parts put in through the route: the client's own, then own
// ones on loan with parts inside, which move in and out of the section as they are lent and returned; a part and a lent machine open; a
// machine is changed, given to another client, deleted, and a refusal says why, also that of deleting the client; without a machine there
// is no section; Viewer and Staff read; German, a phone, light and dark.
import { open, ok, summary, until, settled, watchCalls, watchToasts, toasts, addUsers, signIn, apiPost, out, holds } from './lib.mjs'; import { DatabaseSync } from 'node:sqlite';
const port = +process.argv[2], shots = out(port);
const db = (sql, ...a) => { const d = new DatabaseSync(new URL(`./.data/${port}/inventory-dev.db`, import.meta.url).pathname, { timeout: 20000 });
  try { return d.prepare(sql).all(...a); } finally { d.close(); } };
const flat = text => text.replace(/\s+/g, ' ').trim(), AT = '2026-01-01 00:00:00';
const add = (name, sku, quantity) => db(`insert into InventoryItems (Name, SKU, ItemType, Quantity, MinimumQuantity, CheckedOutCount, LostCount, OutForMaintenanceCount, LocationRequired, IsPublic, IsMetadataMatched, CreatedByUserId, CreatedAt, UpdatedAt)
    values (?, ?, 1, ?, 0, 0, 0, 0, 0, 0, 0, 1, ?, ?) returning Id`, name, sku, quantity, AT, AT)[0].Id;
const person = (first, last) => db('insert into Clients (FirstName, LastName, CreatedAt, UpdatedAt) values (?, ?, ?, ?) returning Id', first, last, AT, AT)[0].Id;
const laptop = add('Laptop <T14>', 'PCL-1', 2), ram = add('RAM 16 GB', 'PCL-2', 12), ssd = add('SSD', 'PCL-3', 1), adapter = add('Adapter', 'PCL-4', 1);
const ada = person('Ada', 'Miller'), bo = person('Bo', 'Berg'), cleo = person('Cleo', 'Clear');
const watching = async context => { await watchCalls(context); await watchToasts(context); };
const { browser, page } = await open(port, { locale: 'en-US', onContext: watching }); await holds(page.context());
const errors = [], watch = p => { p.on('pageerror', e => errors.push(e.message)); p.on('dialog', d => { errors.push('dialog ' + d.message()); d.accept(); }); return p; }; watch(page);
await addUsers(page, [['pclstaff', 'Staff'], ['pclviewer', 'Viewer'], ['pclmanager', 'Manager']]);
const as = async (username, options = {}) => {
  const context = await browser.newContext({ baseURL: `http://localhost:${port}`, locale: 'en-US', ...options }); await watching(context); await holds(context);
  await context.addCookies([{ name: 'inv_session', value: (await signIn(port, false, username)).cookie, url: `http://localhost:${port}` }]);
  return watch(await context.newPage());
};
// Parts go in only while the module is on. It is off for everything else here: what is installed is seen and comes out without it (t-parts-install.mjs has the rest)
const module = value => db("insert or replace into AppSettings (Key, Value, UpdatedAt) values ('module.machines.enabled', ?, '2026-01-01 00:00:00')", value);
const post = async (path, body) => { module('true'); const r = await apiPost(page, '/api/' + path, body); module('false'); if (!r.ok()) ok(false, path, await r.text()); return r.json().catch(() => null); };
const install = (itemId, quantity, into, unitId) => post('scan/move', { requestId: crypto.randomUUID(), rows: [{ itemId, quantity, ...(unitId ? { unitId } : {}) }], ...into });
const number = async (itemId, serialNumber) => (await post('inventory/units/add', { itemId, serialNumber })).id;
const openOf = unitId => db('select Id from CheckoutRecords where UnitId=? and CheckedInAt is null', unitId)[0].Id;

const box = p => p.locator('#client-machines'), names = async p => (await box(p).locator('.il-cl-machine-head > div').allInnerTexts()).map(flat), says = async el => flat(await el.innerText());
const view = async (p, id) => { await p.goto('/Clients?open=' + id); await p.locator('#view-modal-body dl').waitFor({ state: 'attached' }); await settled(p); await p.locator('#clientViewModal.show').waitFor(); };
const machine = (p, id) => box(p).locator(`[data-machine="${id}"]`);

// ── Without a machine ──
await page.goto('/Clients'); const l1 = await number(laptop, 'L1'), a1 = await number(adapter, 'A1'), s1 = await number(ssd, 'S1');
await view(page, ada); ok(await box(page).count() === 0 && !/Machine/.test(await page.innerText('#clientViewModal')), 'no machine: no section');
await post('inventory/checkout', { itemId: laptop, unitId: l1, checkedOutBy: 'Ada Miller', clientId: ada, quantity: 1, notes: null, jobNumber: null });
await view(page, ada); ok(await box(page).count() === 0 && await page.locator('#client-history tbody tr').count() === 1, 'a loan without parts is only in the history');

// ── The client's own, then those on loan ──
const pc = (await post('machines/client/add', { clientId: ada, name: 'Office <PC>', number: 'PC-1' })).id, old = (await post('machines/client/add', { clientId: ada, name: 'Old PC', number: 'PC-0' })).id;
await install(ssd, 1, { intoUnitId: a1 }, s1); await install(adapter, 1, { intoClientMachineId: pc }, a1); await install(ram, 2, { intoClientMachineId: pc }); await install(ram, 4, { intoUnitId: l1 });
await view(page, ada);
ok(await says(box(page)) === 'Machines Office <PC> S/N PC-1 Adapter S/N A1 SSD S/N S1 RAM 16 GB ×2 Old PC S/N PC-0 Nothing is installed. On loan to this client Laptop <T14> S/N L1 RAM 16 GB ×4', 'the own machines with their parts, then the lent one', await says(box(page)));
ok(await page.evaluate(() => { const [dl, machines, history] = ['#view-modal-body dl', '#client-machines', '#client-history'].map(s => document.querySelector(s)); return dl.nextElementSibling === machines && machines.nextElementSibling === history; }), 'between the contact data and the history');
ok(await page.locator('#client-history tbody tr').count() === 1, 'the history has only what the client borrowed');
await page.screenshot({ path: shots + 'window.png' });
await box(page).locator('[data-part]', { hasText: 'SSD' }).click(); await page.locator('#itemDetailModal.show').waitFor(); await settled(page);
ok(await until(async () => (await page.innerText('#modal-item-name')) === 'SSD') && (await says(page.locator('#serials-section'))).includes('in Office <PC> (S/N PC-1), with client Ada Miller') && await until(async () => await page.locator('#clientViewModal.show').count() === 0), 'a part opens in the view of its item, in the place of the window', await says(page.locator('#serials-section')));
await view(page, ada); await box(page).locator('[data-open]').click(); await page.locator('#itemDetailModal.show').waitFor(); await settled(page);
ok(await until(async () => (await page.innerText('#modal-item-name')) === 'Laptop <T14>') && (await says(page.locator('#serials-section'))).includes('S/N L1'), 'and so does the lent machine');
await post('inventory/checkin', { recordId: openOf(l1), notes: null }); await view(page, ada);
ok(JSON.stringify(await names(page)) === '["Office <PC> S/N PC-1","Old PC S/N PC-0"]' && !(await says(box(page))).includes('On loan'), 'returned: it is out of the section, with its parts', await says(box(page)));
await post('inventory/checkout', { itemId: laptop, unitId: l1, checkedOutBy: 'Bo Berg', clientId: bo, quantity: 1, notes: null, jobNumber: null }); await view(page, bo);
ok(await says(box(page)) === 'Machines On loan to this client Laptop <T14> S/N L1 RAM 16 GB ×4' && await box(page).locator('[data-act]').count() === 0, 'lent to another client: it is there, and has no button of a client\'s machine', await says(box(page)));

// ── Changed, as a Manager ──
const boss = await as('pclmanager'); await view(boss, ada);
const edit = id => machine(boss, id).locator('[data-act=edit]').click(), field = (id, name) => boss.locator(`#client-machine-${id}-${name}`), stored = id => Object.values(db('select ClientId, Name, Number from ClientMachines where Id=?', id)[0] ?? {}).join('|');
const save = async id => { await machine(boss, id).locator('[data-go]').click(); await settled(boss); }, focused = () => boss.evaluate(() => document.activeElement?.getAttribute('aria-label'));
await edit(old); ok(await field(old, 'name').inputValue() === 'Old PC' && await field(old, 'number').inputValue() === 'PC-0' && await field(old, 'client').inputValue() === 'Ada Miller', 'the form has what is stored');
await boss.screenshot({ path: shots + 'edit.png' });
await machine(boss, old).locator('[data-no]').click(); ok(await focused() === 'Edit machine: Old PC' && await box(boss).locator('input').count() === 0, 'Cancel: the cursor is on the button again', await focused());
await edit(old); await field(old, 'name').fill('Old <b>PC'); await field(old, 'number').click(); await boss.keyboard.type('pc-1'); await boss.keyboard.press('Enter');
ok(await field(old, 'number').inputValue() === 'pc-1' && stored(old) === `${ada}|Old PC|PC-0`, 'a scan takes the place of the number, and its Enter saves nothing', stored(old));
await save(old); ok(await says(machine(boss, old).locator('[role=alert]')) === 'Ada Miller already has a machine with the number PC-1.' && await field(old, 'name').inputValue() === 'Old <b>PC', 'a refusal says why and keeps what was typed', await says(machine(boss, old)));
await field(old, 'number').fill('PC-2'); await toasts(boss); await save(old); await until(async () => (await names(boss)).includes('Old <b>PC S/N PC-2'));
ok(stored(old) === `${ada}|Old <b>PC|PC-2` && (await toasts(boss)).some(text => String(text.text ?? text).includes('Saved.')) && await until(async () => await focused() === 'Edit machine: Old <b>PC'), 'saved, said, and the cursor is on its button', stored(old));
// To another client: a typed name alone is none
await edit(pc); await field(pc, 'client').fill('Bo'); await machine(boss, pc).locator('[role=option]', { hasText: 'Bo Berg' }).waitFor(); await field(pc, 'client').press('Escape'); await save(pc);
ok(await says(machine(boss, pc).locator('[role=alert]')) === 'Pick a client first' && stored(pc).startsWith(ada + '|'), 'a typed name is no client yet', await says(machine(boss, pc)));
await field(pc, 'client').press('ArrowDown'); await machine(boss, pc).locator('[role=option]', { hasText: 'Bo Berg' }).waitFor(); await field(pc, 'client').press('ArrowDown'); await field(pc, 'client').press('Enter'); await save(pc);
ok(await until(async () => JSON.stringify(await names(boss)) === '["Old <b>PC S/N PC-2"]') && stored(pc) === `${bo}|Office <PC>|PC-1`, 'given to another client: it is no longer here', stored(pc));
ok(await until(() => boss.evaluate(() => document.activeElement?.id === 'clientViewModal')), 'the cursor stays in the window');
await view(boss, bo); ok((await says(box(boss))).startsWith('Machines Office <PC> S/N PC-1 Adapter S/N A1 SSD'), 'but there, with its parts', await says(box(boss)));

// Two forms at once: the first one is saved, the second keeps what was typed and the cursor
await view(boss, ada); const third = (await post('machines/client/add', { clientId: ada, name: 'Third PC', number: 'PC-3' })).id; await view(boss, ada);
await edit(old); await field(old, 'name').waitFor(); await edit(third); await field(third, 'name').fill('Third and'); await field(old, 'name').fill('Zuse');
let answer; await boss.route('**/api/machines/client/change', async r => { await new Promise(next => { answer = next; }); await r.continue(); });
await machine(boss, old).locator('[data-go]').click(); await until(() => answer); await field(third, 'name').click(); await boss.keyboard.press('End'); await boss.keyboard.type(' more'); answer(); await settled(boss); await boss.unrouteAll();
await until(async () => (await names(boss)).includes('Zuse S/N PC-2')); await boss.keyboard.type(' text');
ok(await field(third, 'name').inputValue() === 'Third and more text' && await machine(boss, old).locator('input').count() === 0 && await box(boss).locator('h3').count() === 1, 'the form of another machine stays, with what was typed and the cursor', (await names(boss)).join());
await save(third); ok(stored(third) === `${ada}|Third and more text|PC-3` && await until(async () => JSON.stringify((await names(boss)).sort()) === '["Third and more text S/N PC-3","Zuse S/N PC-2"]'), 'and is saved after it', (await names(boss)).join());
// Changed by somebody else while the window is open: the form has what is stored now
await post('machines/client/change', { id: third, clientId: bo, name: 'Third PC', number: 'PC-33' }); await edit(third); await field(third, 'name').fill('Fourth PC');
ok(await field(third, 'number').inputValue() === 'PC-33' && await field(third, 'client').inputValue() === 'Bo Berg', 'the form has the number and the client of now, not those of the window'); await save(third);
ok(await until(async () => JSON.stringify(await names(boss)) === '["Zuse S/N PC-2"]') && stored(third) === `${bo}|Fourth PC|PC-33`, 'so changing the name undoes nothing', stored(third));
await view(boss, bo); await post('machines/client/delete', { id: third }); await toasts(boss); await edit(third);
ok(await until(async () => (await toasts(boss)).some(text => String(text.text ?? text).includes('This machine no longer exists.'))) && await box(boss).locator('input').count() === 0 && await machine(boss, third).locator('[data-act=edit]').isEnabled(), 'one that is gone: said, without a form');

// ── Deleted ──
await view(boss, bo);
const remove = async id => { await machine(boss, id).locator('[data-act=delete]').click(); return says(machine(boss, id).locator('.il-cl-question')); };
ok(await remove(pc) === 'Delete the machine Office <PC>?', 'it asks, in its place'); await boss.screenshot({ path: shots + 'delete.png' }); await save(pc);
ok(await says(machine(boss, pc).locator('[role=alert]')) === '3 parts are still installed in Office <PC> (S/N PC-1). Take them out first.' && stored(pc) !== '', 'a filled one stays, with the reason', await says(machine(boss, pc)));
await view(boss, ada); await remove(old); await save(old); ok(await until(async () => await box(boss).locator('*').count() === 0) && stored(old) === '', 'an empty one goes, and with the last one the section');
// The client: the text of the server is in the window that asks
const removeClient = async id => { await view(boss, id); await boss.click('#view-delete-btn'); await boss.locator('#clientDeleteModal.show').waitFor(); await boss.click('#btn-delete-client'); await settled(boss); };
const kept = id => db('select count(*) n from Clients where Id=?', id)[0].n === 1, said = () => says(boss.locator('#client-delete-alert'));
await removeClient(bo); ok(await said() === '3 parts are still installed in Office <PC> (S/N PC-1). Take them out first.' && kept(bo), 'a client whose machine is filled is not deleted, and the window says which', await said());
await boss.screenshot({ path: shots + 'client-refused.png' });
for (const { Id, u } of db('select Id, UnitId u from CheckoutRecords where InstalledInClientMachineId=? and CheckedInAt is null', pc)) await post('inventory/checkin', { recordId: Id, notes: u ? null : 'out' });
await removeClient(bo); ok(await said() === 'This client cannot be deleted: Laptop <T14> (S/N L1) is on loan to the client and has parts inside. Check it in first.' && kept(bo), 'nor one with a filled machine on loan', await said());

// ── A late answer, and one that does not come ──
const ownPc = (await post('machines/client/add', { clientId: ada, name: 'New PC', number: 'PC-9' })).id; await view(page, ada);
let go; await page.route('**/api/machines/client/change', async r => { await new Promise(next => { go = next; }); await r.continue(); });
await machine(page, ownPc).locator('[data-act=edit]').click(); await machine(page, ownPc).locator('[data-go]').click(); await until(() => go);
ok(await machine(page, ownPc).locator('[data-go]').isDisabled(), 'while it is sent nothing is sent twice');
await page.evaluate(id => openClientView(id), bo); await until(async () => (await page.innerText('#view-title')) === 'Bo Berg'); go(); await settled(page);
ok((await names(page)).join() === 'Office <PC> S/N PC-1,Laptop <T14> S/N L1', 'the answer for the client before changes nothing in the window of this one', (await names(page)).join());
await page.route('**/api/clients/*/machines', r => r.abort()); await view(page, ada);
ok(await says(box(page)) === 'No connection to the server.' && await page.innerText('#view-title') === 'Ada Miller', 'machines that cannot be read: said, and the client is there', await says(box(page))); await page.unrouteAll();

// ── Who only reads ──
for (const who of ['pclviewer', 'pclstaff']) {
  const p = await as(who); await view(p, bo);
  ok((await names(p)).length === 2 && await box(p).locator('[data-act]').count() === 0, `${who}: reads the machines, without a button that changes one`, (await names(p)).join());
  await box(p).locator('[data-part]').first().click(); ok(await until(async () => (await p.innerText('#modal-item-name')) === 'RAM 16 GB'), `${who}: a part opens`);
}

// ── German, light and dark, on a phone and on a computer: nothing is wider than the window, and what is pressed is at least 44 pixels high on a phone ──
await install(ram, 1, { intoClientMachineId: ownPc }); await install(adapter, 1, { intoClientMachineId: ownPc }, a1);
for (const [name, options] of [['phone', { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }], ['desk', { viewport: { width: 1360, height: 900 } }]]) for (const theme of ['light', 'dark']) for (const locale of ['de-DE', 'en-US']) {
  const p = await as('pclmanager', { ...options, locale }); await p.context().addInitScript(theme => localStorage.setItem('it-theme', theme), theme); await p.emulateMedia({ reducedMotion: 'reduce' });
  const german = locale === 'de-DE', shot = async what => {
    const small = name === 'desk' ? [] : await box(p).locator('button:visible, input:visible').evaluateAll(els => els.map(el => [el.textContent.trim() || el.title || el.id, el.getBoundingClientRect().height]).filter(([, height]) => height < 43.9));
    ok(small.length === 0 && await p.locator('#clientViewModal .modal-body').evaluate(el => el.scrollWidth <= el.clientWidth), `${name}, ${theme}, ${locale}: ${what} fits`, JSON.stringify(small));
    await p.screenshot({ path: `${shots}${name}-${theme}-${locale.slice(0, 2)}-${what}.png` });
  };
  await view(p, bo); ok((await says(box(p))).includes(german ? 'An diesen Kunden ausgeliehen Laptop' : 'On loan to this client Laptop'), `${name}, ${theme}, ${locale}: on loan`, await says(box(p))); await shot('lent');
  await view(p, ada); ok((await says(box(p))).startsWith(german ? 'Geräte New PC' : 'Machines New PC'), `${name}, ${theme}, ${locale}: the machines`); await shot('own');
  await machine(p, ownPc).locator('[data-act=edit]').click(); await box(p).locator('label').first().waitFor(); ok(flat((await box(p).locator('label').allInnerTexts()).join(' ')) === (german ? 'Name Nummer Kunde' : 'Name Number Client'), `${name}, ${theme}, ${locale}: the form`); await shot('edit');
  await machine(p, ownPc).locator('[data-no]').click(); await machine(p, ownPc).locator('[data-act=delete]').click(); await machine(p, ownPc).locator('[data-go]').click(); await settled(p);
  ok(await says(machine(p, ownPc).locator('[role=alert]')) === (german ? 'In New PC (S/N PC-9) sind noch 2 Teile eingebaut. Diese zuerst ausbauen.' : '2 parts are still installed in New PC (S/N PC-9). Take them out first.'), `${name}, ${theme}, ${locale}: the reason`, await says(machine(p, ownPc))); await shot('refused');
  await p.context().close();
}
ok(errors.length === 0, 'no error in any page', errors.join(' | '));
summary(); await browser.close();
