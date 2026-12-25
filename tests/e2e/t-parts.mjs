// t-parts.mjs <port>: parts in machines (#11), put in through the route. The part shows its machine and the machine its parts: in the view of
// an item, the scan window, on the Terminal and from the desk field; Staff take 2 of 4 out, and of two records in one machine each row takes
// its own; a piece in a machine is not handed out; the number of a client's machine opens its card; a part and then a shelf takes it out onto
// that shelf; the edit window names what is installed; without it nothing says so; Viewer, German, a phone.
import { open, ok, summary, until, settled, watchCalls, watchToasts, addUsers, signIn, apiPost, out, holds } from './lib.mjs'; import { DatabaseSync } from 'node:sqlite';
const port = +process.argv[2], shots = out(port);
const db = (sql, ...a) => { const d = new DatabaseSync(new URL(`./.data/${port}/inventory-dev.db`, import.meta.url).pathname, { timeout: 20000 });
  try { return d.prepare(sql).all(...a); } finally { d.close(); } };
const code = id => 'LOC' + String(id).padStart(5, '0'), flat = text => text.replace(/\s+/g, ' ').trim();
for (const name of ['Part Shelf', 'Other Shelf']) db('insert into Locations (Name) values (?)', name);
const [home, other] = ['Part Shelf', 'Other Shelf'].map(name => db('select Id from Locations where Name=?', name)[0].Id);
const add = (name, sku, quantity) => {
  db(`insert into InventoryItems (Name, SKU, ItemType, Quantity, MinimumQuantity, CheckedOutCount, LostCount, OutForMaintenanceCount, Location, LocationRequired, IsPublic, IsMetadataMatched, CreatedByUserId, CreatedAt, UpdatedAt)
    values (?, ?, 1, ?, 0, 0, 0, 0, 'Part Shelf', 0, 0, 0, 1, '2026-01-01 00:00:00', '2026-01-01 00:00:00')`, name, sku, quantity);
  return db('select Id from InventoryItems where SKU=?', sku)[0].Id;
};
const laptop = add('Laptop <T14>', 'PRT-1', 3), ram = add('RAM 16 GB', 'PRT-2', 12), adapter = add('Adapter', 'PRT-3', 1), ssd = add('SSD', 'PRT-4', 2), fan = add('Fan', 'PRT-5', 4);
const watching = async context => { await watchCalls(context); await watchToasts(context); };
const { browser, page } = await open(port, { locale: 'en-US', onContext: watching }); await holds(page.context());
const errors = [], sent = [], watch = p => { p.on('pageerror', e => errors.push(e.message)); p.on('dialog', d => d.accept());
  p.on('request', r => { if (r.method() === 'POST' && /\/api\/(inventory|scan)\//.test(r.url())) sent.push([new URL(r.url()).pathname.slice(5), r.postDataJSON()]); }); return p; }; watch(page);
await addUsers(page, [['partstaff', 'Staff'], ['partviewer', 'Viewer']]);
const as = async (username, options = {}) => {
  const context = await browser.newContext({ baseURL: `http://localhost:${port}`, locale: 'en-US', ...options }); await watching(context); await holds(context);
  await context.addCookies([{ name: 'inv_session', value: (await signIn(port, false, username)).cookie, url: `http://localhost:${port}` }]);
  return watch(await context.newPage());
};
// Parts go in only while the module is on. It is off for everything else here: what is installed is seen and comes out without it (t-parts-install.mjs has the rest)
const module = value => db("insert or replace into AppSettings (Key, Value, UpdatedAt) values ('module.machines.enabled', ?, '2026-01-01 00:00:00')", value);
const post = async (path, body) => { module('true'); const r = await apiPost(page, '/api/' + path, body); module('false'); if (!r.ok()) ok(false, path, await r.text()); return r.json().catch(() => null); };
const number = async (itemId, serialNumber) => (await post('inventory/units/add', { itemId, serialNumber })).id;
const lend = (itemId, checkedOutBy, more = {}) => post('inventory/checkout', { itemId, checkedOutBy, clientId: null, quantity: 1, notes: null, jobNumber: null, ...more });
// Into a piece, or into a client's machine; the Id of the record. A day later than the one before, so that the older one is known
let day = 0;
const install = async (itemId, quantity, into, unitId) => {
  await post('scan/move', { requestId: crypto.randomUUID(), rows: [{ itemId, quantity, ...(unitId ? { unitId } : {}) }], ...into });
  const { Id } = db('select max(Id) Id from CheckoutRecords where InventoryItemId=?', itemId)[0];
  db('update CheckoutRecords set CheckedOutAt=? where Id=?', `2026-01-${String(++day).padStart(2, '0')} 08:00:00`, Id);
  return Id;
};
// What is in machines now: { record: quantity }, and what is available
const inside = itemId => Object.fromEntries(db('select Id, Quantity q from CheckoutRecords where InventoryItemId=? and CheckedInAt is null and (InstalledInUnitId is not null or InstalledInClientMachineId is not null)', itemId).map(r => [r.Id, r.q]));
const total = itemId => Object.values(inside(itemId)).reduce((sum, n) => sum + n, 0);

await page.goto('/Inventory');
const l1 = await number(laptop, 'L1'), l2 = await number(laptop, 'L2'); const a1 = await number(adapter, 'A1'), s1 = await number(ssd, 'S1'); await number(fan, 'F1');
const client = db("insert into Clients (FirstName, LastName, Number, CreatedAt, UpdatedAt) values ('Ada', 'Miller', 'CL-PARTS', '2026-01-01 00:00:00', '2026-01-01 00:00:00') returning Id")[0].Id;
const pc = await post('machines/client/add', { clientId: client, name: 'Office PC', number: 'PC-1' });

// ── Before anything is installed ──
const view = (p, id) => (async () => { await p.goto('/Inventory'); await p.evaluate(id => openItemModal(id), id); await settled(p); await p.locator('#modal-stat-qty').waitFor(); })();
const figure = (p, name) => p.locator(`#stat-${name}-col`), list = p => p.locator('#active-checkouts-list'), rowOf = (p, id) => p.locator(`[data-record="${id}"]`);
await lend(ram, 'Anna'); await view(page, ram);
ok(await figure(page, 'inst').isHidden() && !/nstalled/.test(await page.locator('#modal-content').innerText()), 'nothing is installed: nothing says so');

const r1 = await install(ram, 2, { intoUnitId: l1 }), r2 = await install(ram, 2, { intoUnitId: l1 }), r3 = await install(ram, 4, { intoUnitId: l2 }), r4 = await install(ram, 1, { intoClientMachineId: pc.id });
await install(ssd, 1, { intoUnitId: a1 }, s1); const ra = await install(adapter, 1, { intoUnitId: l1 }, a1);
const T = '(S/N L1)', where = 'Installed in Laptop <T14> (S/N L1), Part Shelf';

// ── The view of the item ──
const staff = await as('partstaff');
await view(page, ram);
ok(await page.innerText('#modal-stat-inst') === '9' && await page.innerText('#modal-stat-out') === '1' && await page.innerText('#modal-stat-available') === '2', 'the figures: 9 installed, 1 out, 2 available', flat(await page.innerText('#modal-stats')));
ok(await page.locator('#modal-level .il-level-inst').count() === 9 && await page.locator('#modal-level .il-level-out').count() === 1, 'and the bar has them as a part of its own');
{ const text = flat(await list(page).innerText()), [people, machines] = text.split(' Installed Installed ');
  ok(people.startsWith('Anna x1') && machines?.startsWith('in Office PC (S/N PC-1)') && machines.includes(where + ' x2'), 'people first, then the machines under a heading of their own', text);
  ok(text.includes('Installed in Office PC (S/N PC-1), with client Ada Miller x1'), "the machine of a client, and whose it is", text); }
await page.locator('#modal-stats').scrollIntoViewIfNeeded(); await page.screenshot({ path: shots + 'item.png' });
const showAll = async p => { const more = list(p).locator('[data-installed] > button.btn-link'); if (await more.count()) await more.click(); };
// Of two records in one machine each row takes out its own; the quantity is asked for, 1 to that of the row
await view(staff, ram); await showAll(staff);
ok(await rowOf(staff, r2).getByRole('button', { name: 'Mark Lost' }).count() === 0, 'Staff do not mark it lost');
await rowOf(staff, r2).getByRole('button', { name: 'Take Out' }).click();
const ask = rowOf(staff, r2).locator('.il-take'), asked = ask.locator('input');
ok(await asked.inputValue() === '1' && await asked.getAttribute('max') === '2', 'it asks how many, at most those of this record');
await staff.screenshot({ path: shots + 'item-ask.png' });
sent.length = 0; await asked.fill('2'); await ask.locator('[data-take]').click(); await settled(staff);
ok(await until(() => !(r2 in inside(ram))) && inside(ram)[r1] === 2 && sent[0][0] === 'scan/move' && sent[0][1].rows[0].recordId === r2, 'Staff take the second record out, the first stays', JSON.stringify([inside(ram), sent[0]]));
ok(await until(async () => await staff.innerText('#modal-stat-inst') === '7') && flat(await staff.innerText('#modal-alert')) === 'Taken out.', 'said, and the figure is new', flat(await staff.innerText('#modal-alert')));
// A single one comes out with one tap, with the note beside it
await showAll(staff); await staff.fill('#ci-notes-' + r4, 'worn'); sent.length = 0; await rowOf(staff, r4).getByRole('button', { name: 'Take Out' }).click(); await settled(staff);
ok(await until(() => !(r4 in inside(ram))) && JSON.stringify(sent[0]) === JSON.stringify(['inventory/checkin', { recordId: r4, notes: 'worn' }]) && db('select Notes n from CheckoutRecords where Id=?', r4)[0].n === 'worn', 'one piece: one tap', JSON.stringify(sent[0]));
// F4 leads to the button
await staff.keyboard.press('F4'); ok(await until(() => staff.evaluate(() => document.activeElement?.textContent.trim() === 'Check In')), 'F4: first what somebody has');

// The machine lists its parts at any depth, and each opens
await view(page, laptop);
const pieces = page.locator('#serials-section'), piece = text => pieces.locator('[data-piece]', { hasText: text });
await piece('S/N L1').waitFor(); ok(await piece('S/N L1').locator('[data-parts]').innerText() === '3 parts', 'the filled piece says how many parts it has', flat(await pieces.innerText()));
await piece('S/N L1').locator('[data-parts]').click(); await pieces.locator('.il-inside').waitFor();
ok(flat(await pieces.locator('.il-inside').innerText()) === 'Adapter S/N A1 SSD S/N S1 RAM 16 GB ×2' && await pieces.locator('.il-inside ul ul').innerText() !== '', 'the parts, and the part in a part below it', flat(await pieces.locator('.il-inside').innerText()));
await page.screenshot({ path: shots + 'machine.png' });
await pieces.locator('.il-inside [data-part]', { hasText: 'SSD' }).click(); await settled(page); await piece('S/N S1').waitFor();
ok(flat(await piece('S/N S1').innerText()) === 'S/N S1 Installed Installed in Adapter (S/N A1), in Laptop <T14> (S/N L1), Part Shelf Usual place: Part Shelf', 'the part opens: its machine and the one around that, then its usual place', flat(await piece('S/N S1').innerText()));
ok(flat(await page.innerText('#modal-alert')) === 'S/N S1 is installed in Adapter (S/N A1). Take it out first.', 'and why it is not handed out', flat(await page.innerText('#modal-alert')));
// The edit window
await page.goto('/Inventory'); await page.evaluate(id => openEditModal(id), ram); await settled(page);
ok(await until(async () => (await page.innerText('#edit-quantity-help')).endsWith('Installed: 6')) && flat(await page.innerText('#editItemModal')).includes('Installed: 6)'), 'the edit window names them below the quantity and as a reason against another type', await page.innerText('#edit-quantity-help'));

// ── The scan window and the Terminal ──
const scanner = p => async (...codes) => { for (const c of codes) { await p.evaluate(() => { document.activeElement?.blur(); return new Promise(next => setTimeout(next, 220)); }); await p.keyboard.type(c); await p.keyboard.press('Enter'); await settled(p); } };
const window_ = p => ({ name: 'scan window', p, scan: scanner(p), card: p.locator('#reusable-actions [data-unit]'), form: p.locator('#reusable-actions > .il-book'), rows: p.locator('#checkout-list'), numbers: p.locator('#item-stats'), title: p.locator('#item-name'),
  shelf: p.locator('#scan-location'), said: () => settled(p, { text: '#scanner-action-alert' }), open: async () => { await p.goto('/Inventory'); await p.evaluate(() => new Promise(shown => { document.getElementById('scannerModal').addEventListener('shown.bs.modal', () => shown(), { once: true }); openScannerModal(); })); } });
const terminal = p => ({ name: 'Terminal', p, scan: scanner(p), card: p.locator('#term-reusable [data-unit]'), form: p.locator('#term-checkout-box'), rows: p.locator('#term-active-list'), numbers: p.locator('#term-stats'), title: p.locator('#term-item-name'),
  shelf: p.locator('#term-location-box'), said: () => settled(p, { text: '#term-alert' }), open: async () => { await p.goto('/Terminal'); await until(() => p.evaluate(() => document.activeElement?.id === 'term-search-input')); } });    // its autofocus can come after the load
const says = async el => flat(await el.innerText());
for (const w of [window_(staff), terminal(staff)]) {
  const shot = name => w.p.screenshot({ path: `${shots}${w.name.replace(' ', '-')}-${name}.png` }), had = inside(ram)[r3];
  await w.open(); await w.scan('PRT-2');
  ok((await says(w.numbers)).endsWith(`Installed: ${total(ram)}`), `${w.name}: the numbers name what is installed`, await says(w.numbers));
  const row = w.rows.locator(`[data-record="${r3}"]`);
  ok((await says(w.rows)).startsWith('Anna') && (await says(row)).startsWith('Installed in Laptop <T14> (S/N L2), Part Shelf'), `${w.name}: people first, then the machine`, await says(w.rows));
  await row.getByRole('button', { name: 'Take Out' }).click(); await shot('ask'); await row.locator('.il-take input').fill('2'); await row.locator('[data-take]').click(); const took = flat(await w.said());
  ok(await until(() => inside(ram)[r3] === had - 2 || had === 2 && !(r3 in inside(ram))) && inside(ram)[r1] === 2 && took === 'Taken out.', `${w.name}: Staff take 2 of ${had} out`, JSON.stringify([inside(ram), took]));
  if (had === 4) {
    ok(await until(async () => await row.locator('.il-take').count() === 0) && / [x×]2( |$)/.test(await says(row)), `${w.name}: the row has the rest`, await says(row));
    await w.scan('L2'); ok((await says(w.card)).endsWith('Installed parts RAM 16 GB ×2'), `${w.name}: and so has the machine`, await says(w.card));
    const records = db('select CheckedInAt is null isOpen, sum(Quantity) q from CheckoutRecords where InstalledInUnitId=? group by 1 order by 1', l2).map(r => [r.isOpen, r.q]);
    ok(JSON.stringify(records) === '[[0,2],[1,2]]', `${w.name}: of the 4 put in, 2 are out and 2 are in`, JSON.stringify(records));
  }

  // A filled piece, and a part in a part
  await w.scan('L1');
  ok((await says(w.card)).startsWith('S/N L1 On the shelf Part Shelf') && (await says(w.card)).endsWith('Installed parts Adapter S/N A1 SSD S/N S1 RAM 16 GB ×2') && await w.form.isVisible(), `${w.name}: the machine lists its parts, and can be handed out`, await says(w.card));
  await shot('machine'); await w.card.locator('[data-part]', { hasText: 'SSD' }).click(); await settled(w.p);
  const text = await says(w.card);
  ok(text.startsWith('S/N S1 Installed Installed in Adapter (S/N A1), in Laptop <T14> (S/N L1), Part Shelf') && text.includes('Take Out Usual place: Part Shelf S/N S1 is installed in Adapter (S/N A1). Take it out first.') && !await w.form.isVisible(), `${w.name}: the part, its usual place, and that it is not handed out`, text);
  await shot('part');
  await w.card.locator('[data-act=back]').click(); const back = flat(await w.said());
  ok(await until(async () => (await says(w.card)).startsWith('S/N S1 On the shelf')) && total(ssd) === 0 && back === 'Taken out.' && await w.p.locator('#toast-container [data-undo]').count() === 0, `${w.name}: out with one tap, and no undo for it`, back + ' | ' + await says(w.card));

  // The number of a client's machine: nothing is booked on it, its client and its parts open
  await install(ram, 1, { intoClientMachineId: pc.id }); await w.scan('PC-1'); await w.shelf.locator('[data-machine]').waitFor();
  ok(await says(w.shelf) === "Office PC Client's machine · S/N PC-1 Ada Miller Installed parts RAM 16 GB" && await w.shelf.locator('a').getAttribute('href') === '/Clients?open=' + client, `${w.name}: a client's machine`, await says(w.shelf));
  await shot('client'); await w.shelf.locator('[data-part]').click(); await settled(w.p); ok(await says(w.title) === 'RAM 16 GB', `${w.name}: its part opens`);

  // A part and then a shelf: out of a machine onto it, or only the pieces on the shelf move
  await w.scan('PRT-2', code(other)); const offer = w.shelf.locator('[data-parts-offer]'); await offer.waitFor();
  const buttons = await offer.locator('[data-take]').allInnerTexts();
  ok(buttons.includes('Take out of Laptop <T14> (S/N L1)') && buttons.includes('Take out of Office PC (S/N PC-1)') && await w.shelf.locator('[data-move]').isVisible(), `${w.name}: each machine beside "Move to"`, buttons.join(' | '));
  await shot('shelf'); const rows = total(ram); sent.length = 0; await offer.locator('[data-take]', { hasText: 'Office PC' }).click(); await settled(w.p);
  ok(await until(() => total(ram) === rows - 1) && inside(ram)[r1] === 2 && sent[0][1].locationId === other, `${w.name}: out of the one that was chosen`, JSON.stringify(inside(ram)));
  // "Move to" is only the usual place, there and back
  for (const [id, name] of [[other, 'Other Shelf'], [home, 'Part Shelf']]) {
    const before = JSON.stringify(inside(ram)); await w.scan('PRT-2', code(id)); await offer.waitFor();
    ok((await says(w.shelf)).includes('What is checked out or installed stays where it is.'), `${w.name}: said before "Move to"`, await says(w.shelf));
    await w.shelf.locator('[data-move]').click(); const moved = flat(await w.said());
    ok(moved === `RAM 16 GB moved to ${name}.` && db('select Location l from InventoryItems where Id=?', ram)[0].l === name && JSON.stringify(inside(ram)) === before, `${w.name}: "Move to" leaves the machines as they are`, moved + before + JSON.stringify(inside(ram)));
  }
  await install(ssd, 1, { intoUnitId: a1 }, s1);
  await w.scan('S1', code(home)); await offer.waitFor();
  ok(!(await says(w.shelf)).includes('already here') && await says(offer.locator('[data-take]')) === 'Take out of Adapter (S/N A1)', `${w.name}: a piece whose usual place this is comes out onto it`, await says(w.shelf));
}
// Enter in the search field once more: the card is still there while its code is looked up, and what is pressed on it is booked and said. A lookup by name finds the machine too
{ const t = terminal(staff), record = (await lend(fan, 'Bea')).id, row = t.rows.locator('.term-co-item', { hasText: 'Bea' }); await t.open(); await t.scan('PRT-5'); let go; const held = new Promise(next => { go = next; });
  await staff.route(/\/api\/scan\?code=PRT-5/, async route => { await held; await route.continue(); }); const asked = staff.waitForRequest(/\/api\/scan\?code=PRT-5/);
  await staff.press('#term-search-input', 'Enter'); await asked; await row.getByRole('button', { name: 'Check In' }).click();
  ok(await until(() => db('select CheckedInAt a from CheckoutRecords where Id=?', record)[0].a !== null) && await until(async () => await staff.locator('#term-alert').isVisible() && await says(staff.locator('#term-alert')) === 'Checked in.'), 'Terminal: "Check In" while a code is looked up', await says(staff.locator('#term-alert')));
  go(); await settled(staff); await staff.unrouteAll(); ok(await says(t.title) === 'Fan' && await row.count() === 0, 'and the answer has the card without it');
  const w = window_(staff); await w.open(); await staff.evaluate(() => { document.getElementById('modal-search-name').checked = true; }); await w.scan('PC-1');
  ok(await w.shelf.locator('[data-machine]').isVisible(), "scan window, search by name: the number of a client's machine", await says(staff.locator('#scannerModal'))); }
// With the machine it is in lent and lost, the part says so
await lend(laptop, 'Ada Miller', { unitId: l1, clientId: client });
await staff.goto('/Terminal'); const t = terminal(staff); await t.open(); await t.scan('S1');
ok((await says(t.card)).includes('in Laptop <T14> (S/N L1), with client Ada Miller'), 'the machine was lent: the part is with the client', await says(t.card));
const machine = db('select Id from CheckoutRecords where UnitId=? and CheckedInAt is null', l1)[0].Id; await post('inventory/lost', { recordId: machine, notes: null }); await t.scan('S1');
ok((await says(t.card)).includes('in Laptop <T14> (S/N L1) (lost)'), 'the machine is lost: said beside the part', await says(t.card)); await post('inventory/found', { recordId: machine, notes: null }); await post('inventory/checkin', { recordId: machine, notes: null });
await post('inventory/lost', { recordId: ra, notes: null }); await t.scan('L1');
ok(/Adapter S\/N A1 Lost SSD S\/N S1/.test(await says(t.card)), 'a lost part is still listed in its machine', await says(t.card));
await t.scan('A1'); ok((await says(t.card)).includes('Last installed in Laptop <T14> (S/N L1)'), 'and says where it was last', await says(t.card)); await post('inventory/found', { recordId: ra, notes: null });

// ── The desk field ──
await install(ram, 1, { intoClientMachineId: pc.id });
for (const p of [staff, page]) {
  await p.goto('/'); await scanner(p)('PC-1'); await p.locator('#scan-location [data-machine]').waitFor();
  ok((await says(p.locator('#scan-location'))).startsWith("Office PC Client's machine"), `the desk field opens the same card`, await says(p.locator('#scan-location')));
}
// Two clients have a machine with this number: one is chosen
await post('machines/client/add', { clientId: db("insert into Clients (FirstName, LastName, Number, CreatedAt, UpdatedAt) values ('Bo', 'Berg', 'CL-PARTS-2', '2026-01-01 00:00:00', '2026-01-01 00:00:00') returning Id")[0].Id, name: 'Home PC', number: 'PC-1' });
await page.goto('/'); await scanner(page)('PC-1'); const hits = page.locator('#desk-list .desk-hit'); await until(() => hits.count().then(n => n === 2));
ok(flat((await hits.allInnerTexts()).join(' ')).includes('Office PC') && (await hits.first().innerText()).includes('1 part'), 'two machines with one number are hits', flat((await hits.allInnerTexts()).join(' | ')));
await hits.filter({ hasText: 'Home PC' }).click(); await page.locator('#scan-location [data-machine]').waitFor();
ok(await says(page.locator('#scan-location')) === "Home PC Client's machine · S/N PC-1 Bo Berg Installed parts 0 parts", 'the chosen one opens, an empty one says so', await says(page.locator('#scan-location')));
const picks = window_(staff); await picks.open(); await picks.scan('PC-1'); await staff.locator('#search-results-list button', { hasText: 'Office PC' }).click(); await picks.shelf.locator('[data-machine]').waitFor();
ok((await says(picks.shelf)).startsWith('Office PC'), 'and one of them in the list of the scan window');
await terminal(staff).open(); await scanner(staff)('PC-1'); await staff.locator('#term-picker-list button', { hasText: 'Home PC' }).click(); await staff.locator('#term-location-box [data-machine]').waitFor();
ok((await says(staff.locator('#term-location-box'))).startsWith('Home PC'), 'and on the Terminal');

// ── A Viewer reads both sides and books nothing ──
const viewer = await as('partviewer'); await view(viewer, ram);
ok((await says(list(viewer))).includes(where) && await list(viewer).locator('button:not(.btn-link)').count() === 0, 'a Viewer reads where the parts are', await says(list(viewer)));
{ const w = window_(viewer); await w.open(); await w.scan('S1');
  ok((await says(w.card)).startsWith('S/N S1 Installed') && await w.card.locator('button').count() === 0, 'in the scan window too, without a button', await says(w.card));
  await w.scan('PRT-2'); ok(await w.rows.locator('[data-record] button').count() === 0, 'nor beside a machine', await says(w.rows)); await w.scan('L1'); ok(await w.card.locator('[data-part]').count() === 3, 'the parts of a machine open for a Viewer'); }

// ── German, on a phone, light and dark: nothing is wider than the page, and what is pressed is at least 44 pixels high ──
for (const theme of ['light', 'dark']) {
  const phone = await as('partstaff', { locale: 'de-DE', viewport: { width: 390, height: 800 }, hasTouch: true, isMobile: true });
  await phone.context().addInitScript(theme => localStorage.setItem('it-theme', theme), theme);
  const fits = async (name, box) => { const small = await box.locator('button:visible, a:visible, input:visible').evaluateAll(els => els.map(el => [el.textContent.trim() || el.type, Math.round(el.getBoundingClientRect().height)]).filter(([, height]) => height < 44));
    ok(await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth) && small.length === 0, `${theme}, 390 px: ${name}`, JSON.stringify(small)); await phone.screenshot({ path: `${shots}phone-${theme}-${name}.png` }); };
  await view(phone, ram); await showAll(phone); await rowOf(phone, r1).getByRole('button', { name: 'Ausbauen' }).click(); await rowOf(phone, r1).scrollIntoViewIfNeeded();
  ok((await says(rowOf(phone, r1))).startsWith('Eingebaut in Laptop <T14> (S/N L1), Part Shelf x2'), 'German: where the part is', await says(rowOf(phone, r1))); await fits('item', list(phone));
  await view(phone, laptop); await phone.locator('#serials-section [data-parts]').first().click(); await phone.locator('.il-inside').waitFor(); await phone.locator('.il-inside').scrollIntoViewIfNeeded(); await fits('machine', phone.locator('.il-inside'));
  for (const w of [window_(phone), terminal(phone)]) {
    await w.open(); await w.scan('S1'); ok((await says(w.card)).includes('Ausbauen Fester Platz: Part Shelf'), `German: ${w.name}`, await says(w.card)); await w.card.scrollIntoViewIfNeeded(); await fits(w.name.replace(' ', '-') + '-part', w.card);
    await w.scan('L1'); ok((await says(w.card)).includes('Eingebaute Teile Adapter'), `German: ${w.name}, the parts`); await w.card.locator('[data-parts]').scrollIntoViewIfNeeded(); await fits(w.name.replace(' ', '-') + '-parts', w.card.locator('[data-parts]'));
    await w.scan('PRT-2', code(other)); await w.shelf.locator('[data-parts-offer]').waitFor(); await fits(w.name.replace(' ', '-') + '-shelf', w.shelf);
    await w.scan('PRT-2'); await rowOf(phone, r1).getByRole('button', { name: 'Ausbauen' }).click(); await rowOf(phone, r1).scrollIntoViewIfNeeded(); await fits(w.name.replace(' ', '-') + '-ask', rowOf(phone, r1));
  }
  await phone.context().close();
}
ok(errors.length === 0, 'no error in any page', errors.join(' | '));
summary(); await browser.close();
