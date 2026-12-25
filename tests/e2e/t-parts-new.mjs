// t-parts-new.mjs <port>: a machine without an entry gets one in the same step (#11, modules/machines/js/machine-form.js), as Staff in
// German on a phone, in the scan window (light) and on the Terminal (dark). "Install parts" on the card of an item: a number that is there,
// a new one for a machine on the shelf and for one that is lent, with the questions answered in the page. An unknown number in "Where to"
// becomes a client's machine, also of a new client, and is found by its next scan; the same number at an own piece and at a client asks.
// An item with many pieces, a lost and a removed one, and one in check. "Add machine" in the window of a client. Nothing of it for a Viewer or while the module is off. The pictures show both sizes, themes and languages.
import { open, ok, summary, until, settled, watchCalls, watchToasts, toasts, addUsers, signIn, apiPost, out, holds } from './lib.mjs'; import { scanKeys } from './keys.mjs'; import { DatabaseSync } from 'node:sqlite';
const port = +process.argv[2], shots = out(port), AT = '2026-01-01 00:00:00', EAN = '4006381333931';
const db = (sql, ...a) => { const d = new DatabaseSync(new URL(`./.data/${port}/inventory-dev.db`, import.meta.url).pathname, { timeout: 20000 });
  try { return d.prepare(sql).all(...a); } finally { d.close(); } };
const flat = text => text.replace(/\s+/g, ' ').trim(), says = async el => flat(await el.innerText());
const module = value => db("insert or replace into AppSettings (Key, Value, UpdatedAt) values ('module.machines.enabled', ?, ?)", value, AT); module('true');
db("insert into Locations (Name) values ('Part Shelf')");
const add = (name, sku, quantity) => db(`insert into InventoryItems (Name, SKU, ItemType, Quantity, MinimumQuantity, CheckedOutCount, LostCount, OutForMaintenanceCount, Location, LocationRequired, IsPublic, IsMetadataMatched, CreatedByUserId, CreatedAt, UpdatedAt)
  values (?, ?, 1, ?, 0, 0, 0, 0, 'Part Shelf', 0, 0, 0, 1, ?, ?) returning Id`, name, sku, quantity, AT, AT)[0].Id;
const person = (first, last, number) => db('insert into Clients (FirstName, LastName, Number, CreatedAt, UpdatedAt) values (?, ?, ?, ?, ?) returning Id', first, last, number, AT, AT)[0].Id;
const ram = add('RAM 16 GB', 'NEW-RAM', 40), ada = person('Ada', 'Miller', 'CL-NEW'); person('Ben', 'Baker', 'CL-BEN');
const watching = async context => { await watchCalls(context); await watchToasts(context); };
const { browser, page } = await open(port, { locale: 'en-US', onContext: watching }); await holds(page.context());
// A question is asked in the page, never by the browser
const errors = [], watch = p => { p.on('pageerror', e => errors.push(e.message)); p.on('dialog', d => { if (d.type() !== 'beforeunload') errors.push('dialog ' + d.message()); d.accept(); }); return p; }; watch(page);
await addUsers(page, [['newstaff', 'Staff'], ['newviewer', 'Viewer']]);
const as = async (username, theme, options = {}) => {
  const context = await browser.newContext({ baseURL: `http://localhost:${port}`, locale: 'en-US', ...options }); await watching(context); await holds(context);
  await context.addInitScript(theme => localStorage.setItem('it-theme', theme), theme);
  await context.addCookies([{ name: 'inv_session', value: (await signIn(port, false, username)).cookie, url: `http://localhost:${port}` }]);
  return watch(await context.newPage());
};
const PHONE = { locale: 'de-DE', viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }, DESK = { viewport: { width: 1440, height: 900 } }, INTO = 'Teile einbauen';
const post = async (path, body) => { const r = await apiPost(page, '/api/' + path, body); if (!r.ok()) ok(false, path, await r.text()); return r.json().catch(() => null); };
const lend = (itemId, more = {}) => post('inventory/checkout', { itemId, unitId: null, checkedOutBy: 'Ada Miller', clientId: ada, quantity: 1, notes: null, jobNumber: null, ...more });
const numbers = id => db('select SerialNumber n from ItemUnits where InventoryItemId=? and RetiredAt is null order by Id', id).map(r => r.n).join(', ');
const stored = number => db(`select c.FirstName || ' ' || coalesce(c.LastName, '') || ': ' || m.Name t from ClientMachines m join Clients c on c.Id = m.ClientId where m.Number=? order by m.Id`, number).map(r => flat(r.t)).join(', ');
const held = who => db('select coalesce(sum(Quantity), 0) q from CheckoutRecords where InventoryItemId=? and CheckedOutBy=? and CheckedInAt is null', ram, who)[0].q;
// Nothing is wider than the page, and what is pressed is at least 44 pixels high
const fits = async (p, el, name) => { const small = await el.locator('button:visible, input:visible').evaluateAll(all => all.map(el => [el.textContent.trim() || el.id, Math.round(el.getBoundingClientRect().height)]).filter(([, height]) => height < 44));
  ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth) && small.length === 0, `${name} fits on a phone`, JSON.stringify(small)); };

const ways = (p, names) => { // Longer than between two keys of a scanner. A scan has fixed times (keys.mjs), so that no slow computer makes it one typed by hand
  const pause = () => p.evaluate(() => new Promise(next => setTimeout(next, 220))), box = p.locator(names.box), act = name => box.locator(`[data-act=${name}]`), who = box.getByRole('combobox', { name: 'Wohin' }), which = p.locator('[data-which]'), form = box.locator('.il-cl-machine-form');
  const w = { ...names, p, box, act, who, which, form, go: which.locator('[data-go]'), number: which.getByRole('textbox', { name: 'Serien- oder Inventarnummer' }), ask: which.locator('[role=status]'),
    key: async code => { await pause(); await scanKeys(p, code); await settled(p); },
    scan: async (...codes) => { for (const c of codes) { await p.evaluate(() => document.activeElement?.blur()); await w.key(c); } },
    into: async (text, byHand) => { await who.click(); if (byHand) await who.fill(''); await pause(); if (byHand) { await p.keyboard.type(text, { delay: 70 }); await p.keyboard.press('Enter'); } else await scanKeys(p, text); await settled(p); },
    target: async () => (await act('unplace').isVisible() ? flat(await box.locator('.alert-primary').innerText()) : (await who.inputValue()) || null),
    said: () => says(p.locator(names.alert)), send: async () => { await act('send').click(); await settled(p); },
    // The card of the item, and "Install parts" on it
    start: async sku => { await w.open(false); await w.scan(sku); await which.getByRole('button', { name: INTO }).click(); await settled(p); await which.getByText('Welches Gerät ist es?').waitFor(); },
    // The client in the form, chosen from what the field finds: filled at once, so that it searches only for the whole text
    client: async (text, row) => { await form.getByRole('combobox').click(); await form.getByRole('combobox').fill(''); await form.getByRole('combobox').fill(text); await form.locator(row).first().click(); await settled(p); },
    shot: name => p.screenshot({ path: `${shots}${names.name.replace(' ', '-')}-${name}.png` }) }; return w; };
const window_ = p => ways(p, { name: 'scan window', key_: 'W', box: '#scan-list-box', alert: '#scanner-action-alert', shelf: '#scan-location',
  open: async (several = true) => { await p.goto('/Inventory'); await p.evaluate(several => new Promise(shown => { document.getElementById('scannerModal').addEventListener('shown.bs.modal', () => shown(), { once: true }); openScannerModal(); if (several && !scans.on()) toggleScanList(); }), several); } });
const terminal = p => ways(p, { name: 'Terminal', key_: 'T', box: '#term-list-box', alert: '#term-alert', shelf: '#term-location-box',
  open: async (several = true) => { await p.goto('/Terminal'); await until(() => p.evaluate(() => document.activeElement?.id === 'term-search-input' || !!window.scans?.on())); if (several) { await p.click('#term-list-btn'); await settled(p); } } });

for (const w of [window_(await as('newstaff', 'light', PHONE)), terminal(await as('newstaff', 'dark', PHONE))]) {
  const { p, key_: k } = w, is = (cond, what, detail) => ok(cond, `${w.name}: ${what}`, detail), sku = `NEW-${k}`, name = `Laptop <${k}>`, laptop = add(name, sku, 6), L = n => `${name} (S/N ${k}-${n})`;

  // ── No number yet, on the shelf ──
  await w.start(sku); is(await w.number.evaluate(el => el === document.activeElement && el.inputMode === 'none') && await w.which.getByText('Ein anderes').count() === 1 && !await w.which.getByText('Ein anderes').isVisible(), 'the number can be scanned at once, without the keyboard of the screen; no piece to choose from');
  await fits(p, w.which, `${w.name}: the question which machine`); await p.keyboard.press('Enter'); await settled(p);
  is((await says(w.which)).includes('Die Nummer des Geräts eingeben oder scannen.') && numbers(laptop) === '', 'without a number it says what is missing', await says(w.which));
  await w.key(`${k}-1`); is(await w.target() === L(1) && numbers(laptop) === `${k}-1` && db('select Quantity q from InventoryItems where Id=?', laptop)[0].q === 6, 'one place it can be at: it has the number, is the target, and there are as many as before', `${await w.target()} | ${numbers(laptop)}`);
  await w.scan('NEW-RAM', 'NEW-RAM'); await w.send(); is(held(L(1)) === 2, 'the parts are in it', await w.said());

  // ── One is lent: where is this one? ──
  const loan = await lend(laptop); await w.start(sku);
  is((await says(w.which)).startsWith(`Welches Gerät ist es? S/N ${k}-1 Auf Lager Ein anderes Serien- oder Inventarnummer`), 'the numbered pieces, and below them another one', await says(w.which)); await w.shot('which');
  await w.key(`${k}-2`); is((await says(w.ask)).startsWith(`${k}-2 Wo ist dieses Gerät gerade? Es war auf Lager`) && (await says(w.ask)).includes('Das ist das Stück von Ada Miller') && numbers(laptop) === `${k}-1`, 'the question is in the page, and nothing is stored yet', await says(w.ask));
  is(await w.number.evaluate(el => el === document.activeElement), 'no answer has the cursor'); await p.keyboard.press('Enter'); await settled(p); is(numbers(laptop) === `${k}-1` && await w.ask.getByRole('button').count() === 2, 'a second Enter of the scanner answers nothing');
  await w.ask.scrollIntoViewIfNeeded(); await fits(p, w.which, `${w.name}: the question where it is`); await w.shot('where');
  await w.number.fill(`${k}-2x`); is(await w.ask.getByRole('button').count() === 0, 'typed anew: the question is gone'); await w.number.fill(`${k}-2`); await p.keyboard.press('Enter'); await settled(p);
  await w.ask.getByRole('button', { name: 'Das ist das Stück von Ada Miller' }).click(); await settled(p);
  is(await until(async () => await w.target() === `${L(2)} · Ada Miller`) && db('select u.SerialNumber n from CheckoutRecords r join ItemUnits u on u.Id=r.UnitId where r.Id=?', loan.id)[0]?.n === `${k}-2`, 'the lent one is the target, with who has it, and its loan has the number', await w.target());
  await w.scan('NEW-RAM'); await w.send(); is(held(L(2)) === 1, 'and it is filled where it is', await w.said());

  // ── The number of the product, then both questions ──
  await lend(laptop); await w.start(sku); await w.key(EAN); is((await says(w.ask)).includes('Diese Nummer ist vermutlich auf jedem Stück gleich.'), 'the number of the product asks first', await says(w.ask));
  await w.ask.getByRole('button', { name: 'Nicht hinzufügen' }).click(); is(await w.ask.innerText() === '' && !numbers(laptop).includes(EAN) && await w.number.evaluate(el => el === document.activeElement), 'not added: the next number can be scanned');
  await w.key(EAN); await w.ask.getByRole('button', { name: 'Trotzdem hinzufügen' }).click(); await settled(p); is((await says(w.ask)).includes('Wo ist dieses Gerät gerade?'), 'then the second question', await says(w.ask));
  await w.ask.getByRole('button', { name: 'Es war auf Lager' }).click(); await settled(p); is(await until(async () => await w.target() === `${name} (S/N ${EAN})`) && numbers(laptop) === `${k}-1, ${k}-2, ${EAN}`, 'both answers go with the same number', `${await w.target()} | ${numbers(laptop)}`);

  // ── One that has a number ──
  await w.start(sku); await w.which.locator('[data-piece]', { hasText: `S/N ${k}-1` }).click(); await settled(p); is(await w.target() === L(1), 'a piece with a number is chosen', await w.target());
  await w.start(sku); await w.key(`${k}-2`.toLowerCase()); is(await w.target() === `${L(2)} · Ada Miller`, 'and so it is by its number', await w.target());
  await w.start(sku); await w.key(sku); is((await says(w.which)).includes('Das ist die SKU des Artikels') && await w.number.inputValue() === sku, 'refused: the reason, and the number stays', await says(w.which));
  await w.which.getByRole('button', { name: 'Abbrechen' }).click(); is(await w.which.getByRole('button').count() === 1 && await w.which.getByRole('button', { name: INTO }).isVisible(), 'Cancel leaves the button');
  // Another item is on the card before the answer: the number is saved, and that item stays there
  const dock = add(`Dock ${k}`, sku + '-D', 1), card = p.locator(w.name === 'Terminal' ? '#term-item-name' : '#item-name'); await w.start(sku + '-D'); let go; const gate = new Promise(open => { go = open; });
  await p.route('**/api/machines/number', async r => { await gate; await r.continue(); }); await scanKeys(p, `${k}-D`);
  await p.evaluate(() => { document.activeElement.blur(); return new Promise(next => setTimeout(next, 220)); }); await scanKeys(p, 'NEW-RAM');
  await until(async () => await card.innerText() === 'RAM 16 GB'); await toasts(p); go(); await settled(p); await p.unroute('**/api/machines/number');
  is(numbers(dock) === `${k}-D` && (await toasts(p)).join().includes('Gespeichert.') && !await w.box.isVisible() && await card.innerText() === 'RAM 16 GB', 'an answer that comes when another item is shown says that it is saved, and opens nothing', numbers(dock));

  // ── Not in the inventory: an unknown number in "Where to" ──
  const pc = `PC-${k}`; await w.open(); await w.scan('NEW-RAM'); await w.into(pc); const field = label => w.form.getByRole('textbox', { name: label });
  is(await w.form.isVisible() && (await says(w.form)).startsWith('Diese Nummer ist nicht im Inventar. Ist es ein Kundengerät?') && await field('Nummer').inputValue() === pc && !await w.who.isVisible() && await w.act('send').isDisabled(), 'an unknown number asks whether it is a client\'s machine, and nothing can be booked meanwhile', await says(w.box));
  await w.form.scrollIntoViewIfNeeded(); await fits(p, w.form, `${w.name}: the form`); await w.shot('unknown');
  await w.form.getByRole('button', { name: 'Gerät hinzufügen' }).click(); is((await says(w.form)).includes('Zuerst Kunde wählen') && stored(pc) === '', 'a machine has a client', await says(w.form));
  await field('Name').fill('Büro-PC'); await w.client('Ada', '[data-index]'); await w.form.getByRole('button', { name: 'Gerät hinzufügen' }).click(); await settled(p);
  is(await w.target() === `Büro-PC (S/N ${pc}) · Ada Miller` && stored(pc) === 'Ada Miller: Büro-PC' && await w.form.count() === 0, 'saved once, it is the target', `${await w.target()} | ${stored(pc)}`);
  await w.send(); is(held(`Büro-PC (S/N ${pc})`) === 1, 'and the list goes into it', await w.said());
  await w.open(false); await w.scan(pc); is((await says(w.p.locator(w.shelf))).includes('RAM 16 GB'), 'its number scanned again finds it', await says(w.p.locator(w.shelf)));
  await w.open(); await w.into(pc, true); is(await w.target() === `Büro-PC (S/N ${pc}) · Ada Miller`, 'also typed into "Where to"', await w.target()); await w.act('unplace').click();

  // ── The button beside it, a new client, and a number that an own machine has too ──
  await w.box.getByRole('button', { name: 'Kundengerät' }).click(); is(!(await says(w.form)).includes('nicht im Inventar') && await field('Name').evaluate(el => el === document.activeElement), 'the button opens the form without a question', await says(w.form));
  await field('Name').fill('Empfang'); await field('Nummer').click(); await w.key(`${k}-1`); is(await field('Nummer').inputValue() === `${k}-1` && await w.form.isVisible(), 'a scan into the number stays there');
  await w.client(`Neu ${k}`, '[data-create]'); await w.form.getByRole('button', { name: 'Gerät hinzufügen' }).click(); await settled(p); is(await w.target() === `Empfang (S/N ${k}-1) · Neu ${k}` && stored(`${k}-1`) === `Neu ${k}: Empfang`, 'a client is made in the same step', `${await w.target()} | ${stored(`${k}-1`)}`);
  await w.act('unplace').click(); await w.into(`${k}-1`, true); is((await w.said()).startsWith(`${k}-1: Mehrere Treffer.`) && await w.target() === null, 'the same number at an own piece and at a client asks which one', `${await w.said()} | ${await w.target()}`);
  // Refused, then left
  await w.open(); await w.scan('CL-NEW'); await w.box.getByRole('button', { name: 'Kundengerät' }).click(); is(await w.form.getByRole('combobox').inputValue() === 'Ada Miller', 'the client picked before is in the form');
  await field('Name').fill('Zweiter PC'); await field('Nummer').fill(pc); await w.form.getByRole('button', { name: 'Gerät hinzufügen' }).click(); await settled(p); is((await says(w.form)).includes(`Ada Miller hat schon ein Gerät mit der Nummer ${pc}.`) && await field('Name').inputValue() === 'Zweiter PC', 'the same number twice at one client is refused with the reason', await says(w.form));
  await w.form.getByRole('button', { name: 'Abbrechen' }).click(); is(await w.target() === 'Ada Miller' && await w.who.isVisible(), 'Cancel leaves the client in "Where to"', await w.target());
  // The cursor is in the name: a customer number is a scan like any other, and the client in the form
  await w.box.getByRole('button', { name: 'Kundengerät' }).click(); await w.key('CL-BEN'); is(await w.form.getByRole('combobox').inputValue() === 'Ben Baker' && await field('Name').inputValue() === '', 'another client scanned while the form is open is the client in it', await w.form.getByRole('combobox').inputValue());
  await field('Name').fill('Bens PC'); await field('Nummer').fill(`BEN-${k}`); await w.form.getByRole('button', { name: 'Gerät hinzufügen' }).click(); await settled(p); is(stored(`BEN-${k}`) === 'Ben Baker: Bens PC' && await w.target() === `Bens PC (S/N BEN-${k}) · Ben Baker`, 'and the machine is theirs', `${stored(`BEN-${k}`)} | ${await w.target()}`);
  await w.open(); await w.into('Halle7', true); await w.form.getByRole('button', { name: 'Abbrechen' }).click(); is(await until(() => w.box.locator('[data-create]').isVisible()) && await w.who.inputValue() === 'Halle7', 'a name with a digit: after Cancel it can be made a client as before', await w.target());
}

// ── Many pieces, a lost, a removed and one in check ──
{ db("insert into Locations (Name) values ('Part Returns')"); const returns = db("select Id from Locations where Name='Part Returns'")[0].Id; db('insert into CheckPlaces (LocationId) values (?)', returns);
  const rack = add('Rack', 'NEW-R', 30), ids = []; for (let i = 1; i <= 23; i++) ids.push((await post('inventory/units/add', { itemId: rack, serialNumber: 'R-' + String(i).padStart(2, '0') })).id);
  await post('inventory/lost', { recordId: (await lend(rack, { unitId: ids[0] })).id, notes: null }); await post('inventory/units/remove', { id: ids[1], gone: false });
  await lend(rack); await post('scan/move', { requestId: crypto.randomUUID(), locationId: returns, rows: [{ itemId: rack, quantity: 1 }] });
  const w = window_(await as('newstaff', 'light', PHONE)), { p } = w, rows = w.which.locator('[data-piece]'), all = n => w.which.getByRole('button', { name: `Alle ${n} anzeigen` }); await w.start('NEW-R');
  ok(await rows.count() === 20 && await all(21).isVisible(), 'many pieces: 20 at first, and how many there are', await says(w.which));
  await all(21).click(); const list = await rows.allInnerTexts();
  ok(list.length === 21 && await rows.nth(20).evaluate(el => el === document.activeElement) && await all(21).count() === 0, 'then all, with the cursor on the first new one', String(list.length));
  ok(!list.some(text => /R-0[12]\b/.test(text)) && list.some(text => text.includes('R-23')), 'a lost and a removed one are no choice', list.map(flat).join(', '));
  await post('inventory/units/add', { itemId: rack, serialNumber: 'R-24' }); await w.number.fill('NEW-R'); await p.keyboard.press('Enter'); await settled(p);
  ok((await says(w.which)).includes('Das ist die SKU des Artikels') && await until(() => all(22).isVisible()), 'after a refusal the pieces are read again', await says(w.which));
  await w.number.fill('R-30'); await p.keyboard.press('Enter'); await settled(p); const choices = (await w.ask.getByRole('button').allInnerTexts()).map(flat);
  ok(choices.length === 2 && choices[0].startsWith('Es war auf Lager · Part Shelf') && choices[1] === 'Es war in Prüfung: Part Returns', 'the one in check is asked for as such', choices.join(' | '));
  await w.ask.getByRole('button', { name: 'Es war in Prüfung: Part Returns' }).click(); await settled(p);
  ok(await until(async () => (await w.target())?.startsWith('Rack (S/N R-30)')) && db('select count(*) n from CheckRecords c join CheckoutRecords r on r.Id=c.CheckoutRecordId join ItemUnits u on u.Id=r.UnitId where u.SerialNumber=? and r.CheckedInAt is null', 'R-30')[0].n === 1, 'it has the number and stays in check', await w.target());
  await p.context().close(); }

// ── The view of an item on a computer: its window and the panel beside the list ──
{ const tower = add('Tower', 'NEW-V', 2), p = await as('newstaff', 'dark', { ...DESK, locale: 'de-DE' }), w = window_(p), into = p.locator('#actions-reusable').getByRole('button', { name: INTO });
  const start = async path => { await p.goto(path); await p.evaluate(id => openItemModal(id), tower); await p.locator('#modal-item-name', { hasText: 'Tower' }).waitFor(); await settled(p); };
  const which = w.which.getByText('Welches Gerät ist es?');
  for (const [path, code, name] of [['/', 'V-1', 'window'], ['/Inventory', 'V-2', 'panel']]) {
    await start(path); ok(await into.count() === (code === 'V-1' ? 1 : 2), `${name} of an item: one button, and one beside each piece with a number`, String(await into.count()));
    await p.screenshot({ path: `${shots}item-${name}.png` }); await into.last().click(); await which.waitFor(); await settled(p);
    ok(await until(() => w.number.evaluate(el => el === document.activeElement)), `${name} of an item: it asks at once which machine it is`, await says(w.which));
    await w.key(code); ok(await until(async () => await w.target() === `Tower (S/N ${code})`) && numbers(tower).endsWith(code), `${name} of an item: the machine is the target`, `${await w.target()} | ${numbers(tower)}`); }
  await start('/'); ok(await into.count() === 2, 'every piece has a number: only the buttons beside them', String(await into.count()));
  await w.open(false); await w.scan('NEW-V');
  ok(!await which.isVisible(), 'a scan by itself asks nothing'); await p.context().close(); }

// ── "Add machine" in the window of a client ──
const view = async (p, id) => { await p.goto('/Clients?open=' + id); await p.locator('#clientViewModal.show').waitFor(); await settled(p); return p.locator('#client-machines'); };
const empty = person('Cleo', 'Clear', 'CL-NEW-2');
for (const [size, theme, options, text] of [['phone', 'light', PHONE, { add: 'Gerät hinzufügen', heading: 'Geräte', name: 'Name', number: 'Nummer', none: 'Einen Namen', saved: 'Gespeichert.', inside: 'Nichts eingebaut.' }], ['computer', 'dark', DESK, { add: 'Add machine', heading: 'Machines', name: 'Name', number: 'Number', none: 'Enter a name', saved: 'Saved.', inside: 'Nothing is installed.' }]]) {
  const p = await as('newstaff', theme, options), box = await view(p, empty), button = box.getByRole('button', { name: text.add }), code = 'CW-' + size, is = (cond, what, detail) => ok(cond, `client, ${size}: ${what}`, detail);
  is(flat(await box.locator('h3').innerText()) === text.heading && await button.isVisible(), 'the section has the button, also without a machine', await says(box));
  await button.click(); is(await box.getByRole('combobox').count() === 0 && await box.getByRole('textbox', { name: text.name }).evaluate(el => el === document.activeElement), 'name and number, the client is known');
  await box.getByRole('textbox', { name: text.number }).fill(code); await p.keyboard.press('Enter'); await button.click(); await settled(p); is((await says(box)).includes(text.none) && stored(code) === '', 'without a name it is refused, and an Enter sends nothing', await says(box));
  if (size === 'phone') await fits(p, box, 'client: the form'); await p.screenshot({ path: `${shots}client-${size}.png` });
  await box.getByRole('textbox', { name: text.name }).fill('Server'); await toasts(p); await button.click(); await settled(p);
  is(stored(code) === 'Cleo Clear: Server' && (await says(box)).includes(`Server S/N ${code} ${text.inside}`) && (await toasts(p)).join().includes(text.saved), 'saved: it is in the section', `${await says(box)}`);
  is(await until(() => button.evaluate(el => el === document.activeElement)), 'and the cursor is on the button for the next one');
  await button.click(); await box.locator('[data-no]').click(); is(await box.locator('.il-cl-machine-form').count() === 0 && await button.isVisible(), 'Cancel'); await p.context().close();
}
// A form that is open stays while another machine is saved
await view(page, empty); { const box = page.locator('#client-machines'); await box.getByRole('button', { name: 'Add machine' }).click(); await box.locator('[data-add]').getByRole('textbox', { name: 'Name' }).fill('Half typed');
  await box.locator('[data-act=edit]').first().click(); await settled(page); await box.locator('[data-machine] .il-cl-machine-form [data-go]').click(); await settled(page);
  ok(await box.locator('[data-add]').getByRole('textbox', { name: 'Name' }).inputValue() === 'Half typed', 'client: what is typed for a new machine stays while another one is saved'); }

// ── Nothing of it for a Viewer and while the module is off ──
const nothing = async (p, who, items) => {
  const box = await view(p, ada); ok(await box.locator('[data-add]').count() === 0, `${who}: no "Add machine" in the window of a client`);
  if (items) { await view(p, person('Off', who, null)); ok(await p.locator('#client-machines').count() === 0, `${who}: no section for a client without a machine`); }
  const w = window_(p); await w.open(false); await w.scan('NEW-W'); ok(await p.locator('#item-name').isVisible() && await w.which.count() === 0, `${who}: no button on the card of an item`); };
await nothing(await as('newviewer', 'light'), 'Viewer', true);
module('false');
{ const p = await as('newstaff', 'light', PHONE); await nothing(p, 'off', true);
  for (const w of [window_(p), terminal(p)]) { await w.open(); ok(await w.box.locator('[data-new-machine]').count() === 0 && await w.box.locator('.form-label.mt-2').count() === 1, `${w.name}, off: "Where to" is as it was`);
    await w.into('PC-99'); ok((await w.said()) === 'PC-99: Kein Artikel gefunden.' && await w.form.count() === 0, `${w.name}, off: an unknown number is not found`, await w.said()); } }
ok(errors.length === 0, 'no error in any page and no question of the browser', errors.join(' | '));
summary(); await browser.close();
