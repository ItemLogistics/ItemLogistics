// t-parts-install.mjs <port>: "Install parts" (#11, modules/machines/js/install.ts), as Staff in German on a phone, in the scan window (light)
// and on the Terminal (dark): a machine becomes the target from its card, from its row in the list, from the list of pieces in the view of
// its item, and by its number typed or scanned into "Where to"; three parts go in with one confirmation and both sides say so; a client's
// machine; one number for two machines; a machine in a machine and the circle that is refused; the machine is lent and the part is with the
// client; what stays with a client stays there when its item moves to another shelf. What is no machine is what it was before: a name, a
// customer number, a scan over a typed name. No button for a Viewer, on a lost piece and while a booking waits. Then the module is switched
// off with parts inside: they are seen and come out, and nothing offers to put any in. The pictures show both sizes, themes and languages.
import { open, ok, summary, until, settled, watchCalls, watchToasts, addUsers, signIn, apiPost, out, holds } from './lib.mjs'; import { scanKeys } from './keys.mjs'; import { DatabaseSync } from 'node:sqlite';
const port = +process.argv[2], shots = out(port), AT = '2026-01-01 00:00:00';
const db = (sql, ...a) => { const d = new DatabaseSync(new URL(`./.data/${port}/inventory-dev.db`, import.meta.url).pathname, { timeout: 20000 });
  try { return d.prepare(sql).all(...a); } finally { d.close(); } };
const flat = text => text.replace(/\s+/g, ' ').trim(), says = async el => flat(await el.innerText()), code = id => 'LOC' + String(id).padStart(5, '0');
const module = value => db("insert or replace into AppSettings (Key, Value, UpdatedAt) values ('module.machines.enabled', ?, ?)", value, AT); module('true');
for (const name of ['Part Shelf', 'Other Shelf']) db('insert into Locations (Name) values (?)', name);
const other = db("select Id from Locations where Name='Other Shelf'")[0].Id;
const add = (name, sku, quantity) => db(`insert into InventoryItems (Name, SKU, ItemType, Quantity, MinimumQuantity, CheckedOutCount, LostCount, OutForMaintenanceCount, Location, LocationRequired, IsPublic, IsMetadataMatched, CreatedByUserId, CreatedAt, UpdatedAt)
  values (?, ?, 1, ?, 0, 0, 0, 0, 'Part Shelf', 0, 0, 0, 1, ?, ?) returning Id`, name, sku, quantity, AT, AT)[0].Id;
const person = (first, last, number) => db('insert into Clients (FirstName, LastName, Number, CreatedAt, UpdatedAt) values (?, ?, ?, ?, ?) returning Id', first, last, number, AT, AT)[0].Id;
const laptop = add('Laptop <T14>', 'INS-1', 3), dock = add('Dock', 'INS-2', 1), ram = add('RAM 16 GB', 'INS-3', 12), ssd = add('SSD', 'INS-4', 2);
const ada = person('Ada', 'Miller', 'CL-INS'), bo = person('Bo', 'Berg', 'CL-INS-2');
const watching = async context => { await watchCalls(context); await watchToasts(context); };
const { browser, page } = await open(port, { locale: 'en-US', onContext: watching }); await holds(page.context());
const errors = [], sent = [], watch = p => { p.on('pageerror', e => errors.push(e.message)); p.on('dialog', d => d.accept());
  p.on('request', r => { if (r.method() === 'POST' && r.url().endsWith('/api/scan/move')) sent.push(r.postDataJSON()); }); return p; }; watch(page);
await addUsers(page, [['insstaff', 'Staff'], ['insviewer', 'Viewer']]);
const as = async (username, theme, options = {}) => {
  const context = await browser.newContext({ baseURL: `http://localhost:${port}`, locale: 'en-US', ...options }); await watching(context); await holds(context);
  await context.addInitScript(theme => localStorage.setItem('it-theme', theme), theme);
  await context.addCookies([{ name: 'inv_session', value: (await signIn(port, false, username)).cookie, url: `http://localhost:${port}` }]);
  return watch(await context.newPage());
};
const PHONE = { locale: 'de-DE', viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true };
const post = async (path, body) => { const r = await apiPost(page, '/api/' + path, body); if (!r.ok()) ok(false, path, await r.text()); return r.json().catch(() => null); };
await page.goto('/Inventory');
const number = async (itemId, serialNumber) => (await post('inventory/units/add', { itemId, serialNumber })).id;
const l1 = await number(laptop, 'LAP-1'), l3 = await number(laptop, 'LAP-3'); await number(laptop, 'LAP-2'); const d1 = await number(dock, 'DOCK-1'), s1 = await number(ssd, 'SSD-1');
await post('machines/client/add', { clientId: ada, name: 'Office PC', number: 'PC-1' });
for (const [clientId, name] of [[ada, 'Office NAS'], [bo, 'Branch NAS']]) await post('machines/client/add', { clientId, name, number: 'NAS-7' });
await post('inventory/lost', { recordId: (await post('inventory/checkout', { itemId: laptop, unitId: l3, checkedOutBy: 'Kim', clientId: null, quantity: 1, notes: null, jobNumber: null })).id, notes: null });
// Who or what has an item now: "Laptop <T14> (S/N LAP-1) 2"
const held = id => db('select CheckedOutBy w, sum(Quantity) q from CheckoutRecords where InventoryItemId=? and CheckedInAt is null group by 1 order by 1', id).map(r => `${r.w} ${r.q}`).join(', ');
const empty = async () => { for (const { Id } of db('select Id from CheckoutRecords where CheckedInAt is null and IsLost=0 and InventoryItemId in (?, ?, ?, ?) order by Id desc', laptop, dock, ram, ssd)) await post('inventory/checkin', { recordId: Id, notes: null }); };
const L = 'Laptop <T14> (S/N LAP-1)', L2 = 'Laptop <T14> (S/N LAP-2)', D = 'Dock (S/N DOCK-1)', PC = 'Office PC (S/N PC-1)', INTO = 'Teile einbauen';

const ways = (p, names) => { // Longer than between two keys of a scanner
  const pause = () => p.evaluate(() => new Promise(next => setTimeout(next, 220))), box = p.locator(names.box), act = name => box.locator(`[data-act=${name}]`), who = box.getByRole('combobox'); const w = { ...names, p, box, act, who,
  card: p.locator(names.card), shelf: p.locator(names.shelf), row: text => box.locator('[data-i]', { hasText: text }),
  scan: async (...codes) => { for (const c of codes) { await p.evaluate(() => document.activeElement?.blur()); await pause(); await p.keyboard.type(c); await p.keyboard.press('Enter'); await settled(p); } },
  // As a scanner types it into "Where to", with the times of its keys (keys.mjs): one by one, a busy computer puts more than 50 ms between
  // them, and the page takes them as typed by hand, which they are not. Or by hand, one key after the other
  into: async (text, byHand) => { await who.click(); if (byHand) await who.fill(''); await pause(); if (byHand) { await p.keyboard.type(text, { delay: 70 }); await p.keyboard.press('Enter'); } else await scanKeys(p, text); await settled(p); },
  target: async () => (await act('unplace').isVisible() ? flat(await box.locator('.alert-primary').innerText()) : (await who.inputValue()) || null),
  button: () => says(act('send')), send: async () => { await act('send').click(); await settled(p); }, said: () => says(p.locator(names.alert)),
  shot: async name => { await p.screenshot({ path: `${shots}${names.name.replace(' ', '-')}-${name}.png` }); },
  // Nothing is wider than the page, and what is pressed is at least 44 pixels high
  fits: async (name, el = box) => { const small = await el.locator('button:visible').evaluateAll(els => els.map(el => [el.textContent.trim(), Math.round(el.getBoundingClientRect().height)]).filter(([, height]) => height < 44));
    ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth) && small.length === 0, `${names.name}: ${name} fits on a phone`, JSON.stringify(small)); await w.shot(name.replaceAll(' ', '-')); } }; return w; };
const window_ = p => ways(p, { name: 'scan window', box: '#scan-list-box', alert: '#scanner-action-alert', card: '#reusable-actions [data-unit]', shelf: '#scan-location', picker: '#search-results-picker',
  open: async (several = true) => { await p.goto('/Inventory'); await p.evaluate(several => new Promise(shown => { document.getElementById('scannerModal').addEventListener('shown.bs.modal', () => shown(), { once: true }); openScannerModal(); if (several && !scans.on()) toggleScanList(); }), several); } });
const terminal = p => ways(p, { name: 'Terminal', box: '#term-list-box', alert: '#term-alert', card: '#term-reusable [data-unit]', shelf: '#term-location-box', picker: '#term-picker',
  open: async (several = true) => { await p.goto('/Terminal'); await until(() => p.evaluate(() => document.activeElement?.id === 'term-search-input' || !!window.scans?.on())); if (several) { await p.click('#term-list-btn'); await settled(p); } } });

for (const w of [window_(await as('insstaff', 'light', PHONE)), terminal(await as('insstaff', 'dark', PHONE))]) {
  const is = (cond, what, detail) => ok(cond, `${w.name}: ${what}`, detail), { p } = w; await empty();
  // ── From the card of the machine: three parts, one confirmation ──
  await w.open(false); await w.scan('LAP-1'); const button = w.card.getByRole('button', { name: INTO }); await button.waitFor(); await button.scrollIntoViewIfNeeded(); await w.fits('card', w.card);
  await button.click(); is(await w.box.isVisible() && await w.target() === L, 'the button on its card opens the list with the machine as target', await w.target());
  await w.scan('INS-3', 'INS-3', 'SSD-1'); is(await w.button() === `3 in ${L} einbauen` && await w.box.locator('[data-act=into]').count() === 0, 'what is scanned then are its parts', await w.button());
  await w.act('send').scrollIntoViewIfNeeded(); await w.fits('three parts'); sent.length = 0; await w.send();
  is(await until(() => held(ram) === L + ' 2' && held(ssd) === L + ' 1') && sent.length === 1 && sent[0].intoUnitId === l1 && await w.said() === `3 Teile in ${L} eingebaut.` && await w.target() === null, 'three parts with one confirmation, and the next list goes elsewhere', `${held(ram)} | ${held(ssd)} | ${await w.said()}`);
  await w.open(false); await w.scan('LAP-1'); is((await says(w.card)).includes('Eingebaute Teile RAM 16 GB ×2 SSD S/N SSD-1') || (await says(w.card)).includes('Eingebaute Teile SSD S/N SSD-1 RAM 16 GB ×2'), 'the machine lists them', await says(w.card));
  await w.scan('SSD-1'); is((await says(w.card)).includes(`Eingebaut in ${L}, Part Shelf`), 'and the part names its machine', await says(w.card));

  // ── "Where to": the number of a client's machine, by hand and by a scan ──
  await w.open(); await w.into('PC-1', true); is(await w.target() === `${PC} · Ada Miller`, "typed by hand: the client's machine and whose it is", await w.target());
  await w.scan('INS-3'); is(await w.button() === `1 in ${PC} einbauen`, 'the button names it', await w.button()); await w.fits('client machine'); await w.send();
  is(await until(() => held(ram) === `${L} 2, ${PC} 1`), 'the part is in it', held(ram));
  await w.open(); await w.into('LAP-2'); is(await w.target() === L2 && await w.box.locator('[data-i]').count() === 0, 'scanned into the field: the target, not a row', await w.target());
  await w.act('unplace').click(); await w.scan('LAP-2'); is(await w.row('S/N LAP-2').count() === 1 && await w.target() === null, 'scanned anywhere else it is a row', await w.target());
  await w.fits('row'); await w.scan('INS-3'); await w.row('S/N LAP-2').getByRole('button', { name: INTO }).click();
  is(await w.target() === L2 && await w.row('S/N LAP-2').count() === 0 && await w.button() === `1 in ${L2} einbauen`, 'the button on its row: the row is the target, the others stay', await w.button());
  await w.act('clear').click(); await w.act('unplace').click();
  // Two clients have a machine with this number
  await w.into('NAS-7', true); is((await w.said()).startsWith('NAS-7: Mehrere Treffer.') && !(await w.said()).includes('scannen'), 'typed by hand, one is to be chosen, not to be scanned again', await w.said()); await p.locator(w.picker).getByRole('button', { name: 'Branch NAS' }).click(); await settled(p); is(await w.target() === 'Branch NAS (S/N NAS-7) · Bo Berg', 'one number for two machines: the chosen one', await w.target()); await w.act('unplace').click();
  await w.into('LAP-3', true); is((await w.said()).includes('S/N LAP-3 ist als verloren gemeldet') && await w.target() === null, 'a lost one says so', await w.said());
  // Everything else is what it was
  await w.into('CL-INS', true); is(await w.target() === 'Ada Miller', 'a customer number typed there is the client', await w.target());
  await w.who.click(); await w.who.fill(''); await p.keyboard.type('Ada', { delay: 70 }); await w.box.locator('[data-index]').first().waitFor(); await p.keyboard.press('ArrowDown'); await p.keyboard.press('Enter'); await settled(p);
  is(await w.target() === 'Ada Miller', 'a client marked with the arrow keys is taken by Enter', await w.target());
  await w.into('Kim', true); is(await until(() => w.box.locator('[data-create]').isVisible()) && await w.target() === 'Kim', 'a name is looked for among the clients', await w.target());
  await w.into('LAP-2'); is(await w.target() === 'Kim' && await w.row('S/N LAP-2').count() === 1, 'a scan after a name typed by hand is a row for that person', await w.target());

  // ── A slow answer: neither booked on a person of that name, nor is the next scan the machine ──
  await w.open(); await w.scan('INS-3'); const before = held(ram); let go; const gate = new Promise(open => { go = open; });
  await p.route('**/api/scan?code=PC-1', async r => { await gate; await r.continue(); }); sent.length = 0;
  await w.who.click(); await p.keyboard.type('PC-1', { delay: 70 }); await p.keyboard.press('Enter'); await w.act('send').click(); is((await w.said()).includes('Es wurde nichts gebucht') && sent.length === 0, 'the number is still being looked up: nothing is booked', await w.said());
  await w.who.click(); await p.evaluate(() => new Promise(next => setTimeout(next, 220))); await scanKeys(p, 'SSD-1'); go(); await settled(p); await p.unroute('**/api/scan?code=PC-1');
  is(await w.target() === `${PC} · Ada Miller` && await w.row('S/N SSD-1').count() === 1 && await w.button() === `2 in ${PC} einbauen` && held(ram) === before, 'then it is the target, and what was scanned meanwhile a part', `${await w.target()} | ${await w.button()}`);
  await w.act('clear').click(); await w.act('unplace').click();

  // ── A machine in a machine, and the circle ──
  await w.open(); await w.into('LAP-1'); await w.scan('DOCK-1'); await w.send(); is(await until(() => held(dock) === L + ' 1'), 'a machine goes into a machine', held(dock));
  await w.open(false); await w.scan('DOCK-1'); await w.card.getByRole('button', { name: INTO }).click(); await w.scan('LAP-1');
  is(await says(w.row('S/N LAP-1').locator('[data-meaning]')) === `${L} kann nicht in ${D} eingebaut werden, weil ${D} in ${L} eingebaut ist.` && await w.act('send').isDisabled(), 'but not into one that is inside it', await says(w.row('S/N LAP-1'))); await w.fits('circle');

  // ── The machine is lent, and a part that stays ──
  const loan = await post('inventory/checkout', { itemId: laptop, unitId: l1, checkedOutBy: 'Ada Miller', clientId: ada, quantity: 1, notes: null, jobNumber: null });
  await w.open(false); await w.scan('SSD-1'); is((await says(w.card)).includes(`Eingebaut in ${L}, bei Kunde Ada Miller`), 'the machine is lent: its part is with the client', await says(w.card));
  await w.scan('LAP-1'); await w.card.getByRole('button', { name: INTO }).click(); is(await w.target() === `${L} · Ada Miller`, 'and it is filled where it is', await w.target());
  await post('inventory/checkin', { recordId: loan.id, notes: null }); for (const { Id } of db('select Id from CheckoutRecords where CheckedInAt is null and InstalledInUnitId=? and InventoryItemId=?', l1, ram)) await post('inventory/checkin', { recordId: Id, notes: null });
  await w.open(); await w.scan('INS-3', code(other)); is((await says(w.row('INS-3').locator('[data-meaning]')))=== 'Alle 11 werden umgelagert', 'a part stays with the client: its item moves to another shelf', await says(w.row('INS-3'))); await w.send();
  is(await until(() => db('select Location l from InventoryItems where Id=?', ram)[0].l === 'Other Shelf') && held(ram) === PC + ' 1', 'and it is still in the machine', held(ram)); db("update InventoryItems set Location='Part Shelf' where Id=?", ram);

  // ── Not where nothing can be put in ──
  await w.open(false); await w.scan('LAP-3'); is(await w.card.isVisible() && await p.getByRole('button', { name: INTO }).count() === 0, 'a lost piece has no button', await says(w.card));
  await w.scan('PC-1'); await w.shelf.locator('[data-machine]').waitFor(); is(await w.shelf.getByRole('button', { name: INTO }).isVisible(), "the card of a client's machine has it"); await w.fits('client card', w.shelf);
  await w.shelf.getByRole('button', { name: INTO }).click(); is(await w.target() === `${PC} · Ada Miller`, 'and it is the target', await w.target());
  await w.scan('INS-3'); await p.route('**/api/scan/move', r => r.abort('connectionreset')); await w.send(); is(await w.button() === 'Erneut senden' && await w.box.locator('[data-act=into]').count() === 0, 'a booking without an answer');
  await w.open(false); await p.evaluate(() => { if (scans.on()) scans.toggle(); }); await w.scan('LAP-1'); is(await w.card.isVisible() && await p.getByRole('button', { name: INTO }).count() === 0, 'while it waits no card has the button');
  await p.unroute('**/api/scan/move'); await w.open(false); await w.act('send').click(); await settled(p); is(await until(() => held(ram) === PC + ' 2') && await w.said() === `1 Teil in ${PC} eingebaut.`, 'sent again: it is installed', held(ram));
}

// ── The list of pieces in the view of the item, on a phone, and beside the list on a computer ──
const view = async (p, id) => { await p.goto('/Inventory'); await p.evaluate(id => openItemModal(id), id); await settled(p); await p.locator('#serials-section [data-piece]').first().waitFor(); };
const piece = (p, text) => p.locator('#serials-section [data-piece]', { hasText: text });
for (const [size, theme, options] of [['phone', 'dark', PHONE], ['phone', 'light', PHONE], ['computer', 'light', { viewport: { width: 1440, height: 900 } }], ['computer', 'dark', { viewport: { width: 1440, height: 900 } }]]) {
  const p = await as('insstaff', theme, options), text = options.locale ? INTO : 'Install parts'; await view(p, laptop);
  const button = piece(p, 'S/N LAP-1').getByRole('button', { name: text }); ok(await button.isVisible() && await piece(p, 'S/N LAP-3').getByRole('button', { name: text }).count() === 0, `${size}, ${theme}: each piece that is there has the button, the lost one has none`, await says(p.locator('#serials-section')));
  ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth) && (size === 'computer' || (await button.boundingBox()).height >= 44), `${size}, ${theme}: the pieces fit`); await button.scrollIntoViewIfNeeded(); await p.screenshot({ path: `${shots}${size}-${theme}-pieces.png` });
  await button.click(); const w = window_(p); await p.locator('#scannerModal.show').waitFor(); ok(await until(async () => await w.target() === L), `${size}, ${theme}: it opens the scan window with that machine`, await w.target());
  await w.scan('INS-3'); await p.screenshot({ path: `${shots}${size}-${theme}-list.png` });
  if (size === 'computer') { const t = terminal(p); await t.open(); await t.into('LAP-1'); await t.scan('INS-3', 'DOCK-1'); await p.screenshot({ path: `${shots}${size}-${theme}-terminal.png` }); }
  await p.context().close();
}
const viewer = await as('insviewer', 'light'); await view(viewer, laptop); ok(await viewer.getByRole('button', { name: 'Install parts' }).count() === 0, 'a Viewer has no button in the view of the item');
{ const w = window_(viewer); await w.open(false); await w.scan('LAP-1'); ok(await w.card.isVisible() && await w.card.locator('[data-into]').count() === 0, 'nor on the card', await says(w.card)); await w.scan('PC-1'); await w.shelf.locator('[data-machine]').waitFor(); ok(await w.shelf.locator('[data-into]').count() === 0, "nor on a client's machine"); }

// ── Switched off with parts inside ──
await empty(); const install = (itemId, quantity, into) => post('scan/move', { requestId: crypto.randomUUID(), rows: [{ itemId, quantity }], ...into }); await install(ram, 2, { intoUnitId: l1 });
const staff = await as('insstaff', 'light', PHONE), late = window_(staff); await late.open(); await late.into('LAP-1'); await late.scan('INS-3');
module('false'); await late.send(); ok(await until(async () => (await late.said()).includes('Der Einbau von Teilen ist ausgeschaltet.')) && held(ram) === L + ' 2', 'switched off while a list is open: refused with the reason, nothing is booked', await late.said()); await late.shot('off');
for (const w of [window_(staff), terminal(staff)]) {
  await w.open(false); await w.scan('LAP-1'); ok((await says(w.card)).includes('Eingebaute Teile RAM 16 GB') && await staff.getByRole('button', { name: INTO }).count() === 0, `${w.name}, off: what is inside is seen, and nothing offers to put more in`, await says(w.card));
  await w.open(); await w.scan('LAP-1'); ok(await w.row('S/N LAP-1').count() === 1 && await w.act('into').count() === 0, `${w.name}, off: a machine is a row like any piece`); await w.act('clear').click();
  await w.into('LAP-1'); ok(await w.row('S/N LAP-1').count() === 1 && await w.target() === null, `${w.name}, off: also scanned into "Where to"`, await w.target());
  await w.open(false); await w.scan('INS-3'); const rows = staff.locator(w.name === 'Terminal' ? '#term-active-list' : '#checkout-list'), left = held(ram); await rows.getByRole('button', { name: 'Ausbauen' }).first().click();
  const take = rows.locator('[data-take]'); if (left.endsWith(' 2')) await take.click(); await settled(staff);
  ok(await until(() => held(ram) !== left), `${w.name}, off: "Take Out" works`, `${left} | ${held(ram)}`);
}
ok(errors.length === 0, 'no error in any page', errors.join(' | '));
summary(); await browser.close();
