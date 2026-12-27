// t-serial-card.mjs <port>: one piece with a serial number (#10) on its card in the scan window and on the Terminal, and in the view of
// its item: where it is, who has it and who had it; the one from Anna back with one scan and one tap, and undone; lost, found and which
// piece it was; handed out from the list of the item; the label of the item asks for the number, by hand and with a camera (its barcode
// detector is replaced); a serial number in the mode "Name"; what a booking says stays, so nothing moves under the finger; the label of a shelf with single pieces; Staff, Viewer, German, a phone.
import { open, launch, ok, summary, until, settled, watchCalls, watchToasts, addUsers, signIn, apiPost, out, holds } from './lib.mjs'; import { DatabaseSync } from 'node:sqlite';
const port = +process.argv[2], shots = out(port);
const db = (sql, ...a) => { const d = new DatabaseSync(new URL(`./.data/${port}/inventory-dev.db`, import.meta.url).pathname, { timeout: 20000 });
  try { return d.prepare(sql).all(...a); } finally { d.close(); } };
const code = id => 'LOC' + String(id).padStart(5, '0'), flat = text => text.replace(/\s+/g, ' ').trim();
for (const name of ['Returns', 'Home Shelf', 'Own Shelf']) db('insert into Locations (Name) values (?)', name);
const [returns, own, home] = ['Returns', 'Own Shelf', 'Home Shelf'].map(name => db('select Id from Locations where Name=?', name)[0].Id);
db('insert into CheckPlaces (LocationId) values (?)', returns);
const add = (name, sku, quantity) => {
  db(`insert into InventoryItems (Name, SKU, ItemType, Quantity, MinimumQuantity, CheckedOutCount, LostCount, OutForMaintenanceCount, Location, LocationRequired, IsPublic, IsMetadataMatched, CreatedByUserId, CreatedAt, UpdatedAt)
    values (?, ?, 1, ?, 0, 0, 0, 0, 'Home Shelf', 0, 0, 0, 1, '2026-01-01 00:00:00', '2026-01-01 00:00:00')`, name, sku, quantity);
  return db('select Id from InventoryItems where SKU=?', sku)[0].Id;
};
const drill = add('Card Drill', 'CRD-1', 3), saw = add('Card Saw', 'CRD-2', 2), lamp = add('Card Lamp', 'CRD-3', 60), plain = add('Card Plain', 'CRD-4', 2), vise = add('Card Vise', 'CRD-5', 2), clamp = add('Card Clamp', 'CRD-6', 9);
const watching = async context => { await watchCalls(context); await watchToasts(context); };
const { browser, page } = await open(port, { locale: 'en-US', onContext: watching }); await holds(page.context());
const errors = [], sent = [], read = [], watch = p => { p.on('pageerror', e => errors.push(e.message)); p.on('dialog', d => d.accept());
  p.on('request', r => { if (r.method() === 'GET') read.push(new URL(r.url()).pathname); else if (r.method() === 'POST' && r.url().includes('/api/inventory/')) sent.push([r.url().split('/api/inventory/')[1], r.postDataJSON()]); }); return p; }; watch(page);
await addUsers(page, [['cardstaff', 'Staff'], ['cardviewer', 'Viewer']]);
const as = async (username, options = {}, by = browser) => {
  const context = await by.newContext({ baseURL: `http://localhost:${port}`, locale: 'en-US', ...options }); await watching(context); await holds(context);
  await context.addCookies([{ name: 'inv_session', value: (await signIn(port, false, username)).cookie, url: `http://localhost:${port}` }]);
  return watch(await context.newPage());
};
const post = async (action, body) => { const r = await apiPost(page, '/api/inventory/' + action, body); if (!r.ok()) ok(false, action, await r.text()); return r.json().catch(() => null); };
const number = async (item, serialNumber) => (await post('units/add', { itemId: item, serialNumber })).id;
const lend = (itemId, checkedOutBy, more = {}) => post('checkout', { itemId, checkedOutBy, clientId: null, quantity: 1, notes: null, jobNumber: null, ...more });
// What is not back: "Anna 1", "lost Ben 1 SW-X", in check "@Returns 1 DR-A"
const held = id => db(`select r.CheckedOutBy w, r.Quantity q, r.IsLost l, u.SerialNumber s, p.Name n from CheckoutRecords r left join ItemUnits u on u.Id=r.UnitId left join CheckRecords m on m.CheckoutRecordId=r.Id
  left join Locations p on p.Id=m.LocationId where r.InventoryItemId=? and (r.CheckedInAt is null or r.IsLost=1)`, id).map(r => `${r.l ? 'lost ' : ''}${r.n ? '@' + r.n : r.w} ${r.q}${r.s ? ' ' + r.s : ''}`).sort().join(', ');

// Lent before the numbers, so each of the two may be one that Anna has
await page.goto('/Inventory');
await lend(drill, 'Anna', { quantity: 2 }); db("update CheckoutRecords set CheckedOutAt='2026-01-02 08:00:00' where InventoryItemId=?", drill);
const a = await number(drill, 'DR-A'), b = await number(drill, 'DR-B'); await number(drill, 'DR-C');
const x = await number(saw, 'SW-X'); await number(saw, 'SW-Y');
db('update ItemUnits set LocationId=? where Id=?', own, x);

// The two places with a card, with a scanner and the cursor nowhere. Two scans are 200 ms apart, or the page takes them for one (sendScansTo, site.js)
const scanner = p => async (...codes) => { for (const c of codes) { await p.evaluate(() => { document.activeElement?.blur(); return new Promise(next => setTimeout(next, 220)); }); await p.keyboard.type(c); await p.keyboard.press('Enter'); await settled(p); } };
const window_ = p => ({ name: 'scan window', p, scan: scanner(p), card: p.locator('#reusable-actions [data-unit]'), form: p.locator('#reusable-actions > .il-book'), need: p.locator('#reusable-actions [data-need]'), field: '#modal-manual-sku', name_: '#checkout-client-input', go: '#btn-checkout', qty: '#action-qty',
  shelf: p.locator('#scan-location'), said: '#scanner-action-alert', open: async () => { await p.goto('/Inventory'); await p.evaluate(() => new Promise(shown => { document.getElementById('scannerModal').addEventListener('shown.bs.modal', () => shown(), { once: true }); openScannerModal(); })); } });
const terminal = p => ({ name: 'Terminal', p, scan: scanner(p), card: p.locator('#term-reusable [data-unit]'), form: p.locator('#term-checkout-box'), need: p.locator('#term-reusable [data-need]'), field: '#term-search-input', name_: '#term-client-input', go: '#term-checkout-btn', qty: '#term-co-qty',
  shelf: p.locator('#term-location-box'), said: '#term-alert', open: async () => { await p.goto('/Terminal'); await until(() => p.evaluate(() => document.activeElement?.id === 'term-search-input')); } });    // its autofocus can come after the load
// How many pieces somebody has, on however many checkouts
const has = (id, who) => held(id).split(', ').filter(r => r.startsWith(who + ' ')).reduce((n, r) => n + +r.split(' ')[1], 0);
const says = async w => flat(await w.card.innerText()), press = async (w, act, nth = 0) => { await w.card.locator(`[data-act=${act}]`).nth(nth).click(); await settled(w.p); };
// "Undo" in the message counts only once the click that booked is over: pressed until the record is open again
const undo = async (p, name, isOpen) => { const id = await p.locator('#toast-container .toast[data-undone]', { hasText: name }).last().getAttribute('data-undone'), button = p.locator(`#toast-container [data-undone="${id}"] [data-undo]:enabled`);
  await until(async () => { if (await button.count()) await button.click({ timeout: 2000 }).catch(() => {}); return isOpen(); }); await settled(p); };
const staff = await as('cardstaff');

for (const [w, serial, unit] of [[window_(staff), 'DR-A', a], [terminal(staff), 'DR-B', b]]) {
  await w.open(); await w.scan(serial);
  let text = await says(w);
  ok(text.startsWith(`S/N ${serial} Maybe on the shelf Home Shelf`) && text.includes('This is the one from Anna') && await w.form.isVisible(), `${w.name}: a free piece, its place, and Anna's may be this one`, text);
  ok(await w.p.locator(w.qty).isHidden() && await w.p.locator(w.qty).isDisabled() && await w.p.inputValue(w.qty) === '1', `${w.name}: one piece is one, no quantity is asked for`);
  await w.p.screenshot({ path: `${shots}${w.name.replace(' ', '-')}-free.png` });
  const before = held(drill); sent.length = 0; await press(w, 'link-back');
  ok(before !== held(drill) && JSON.stringify(sent[0]) === JSON.stringify(['checkin', { recordId: sent[0][1].recordId, notes: null, unitId: unit }]), `${w.name}: Staff take Anna's back with one scan and one tap`, `${before} -> ${held(drill)}`);
  text = await says(w); const past = flat(await w.card.locator('details').textContent());
  ok(past.startsWith('Checkout History (1)Anna ') && !text.includes('the one from'), `${w.name}: Anna is in the history now, and it is no longer asked`, `${text} | ${past}`);
  // Undone, nothing says any more that it was Anna's: it can be the one from somebody else, or hers again
  const had = has(drill, 'Anna') + 1; sent.length = 0; await undo(w.p, `S/N ${serial}`, () => has(drill, 'Anna') === had);
  ok(!held(drill).includes(serial) && sent[0][1].unlink === true && await until(async () => (await says(w)).startsWith(`S/N ${serial} Maybe on the shelf`)) && (await says(w)).includes('This is the one from Anna') && await w.card.locator('details').count() === 0,
    `${w.name}: undone, Anna has a piece again and nobody this one`, `${held(drill)} | ${await says(w)}`);
  ok(!await w.p.locator(w.said).isVisible(), `${w.name}: and it is no longer said that it is back`, await w.p.innerText(w.said));
  await press(w, 'link-back'); ok(has(drill, 'Anna') === had - 1, `${w.name}: and it can come back from her again`, held(drill));
  // Undone while the next item is on the card: what is typed there stays
  await w.scan('CRD-4'); await w.p.fill(w.name_, 'Ben'); await undo(w.p, `S/N ${serial}`, () => has(drill, 'Anna') === had);
  ok(await w.p.inputValue(w.name_) === 'Ben', `${w.name}: undone from the card of the next item, what is typed there stays`);
  await w.scan(serial); await press(w, 'link-back');
  // To somebody, and what was typed is not for the next piece
  await w.p.fill(w.name_, 'Ben'); await w.scan('CRD-4');
  ok(await w.p.inputValue(w.name_) === '' && await w.p.locator(w.qty).isVisible() && !await w.p.locator(w.qty).isDisabled() && await w.card.count() === 0, `${w.name}: another item has its own card and an empty form`);
  await w.scan(serial); await w.p.fill(w.name_, 'Ben'); await w.scan('DR-C');
  ok(await w.p.inputValue(w.name_) === '' && (await says(w)).startsWith('S/N DR-C'), `${w.name}: another piece of the item, the form is empty again`, await says(w));
  await w.scan(serial); await w.p.fill(w.name_, 'Ben'); sent.length = 0; await w.p.click(w.go); await settled(w.p);
  ok(await until(() => held(drill).includes(`Ben 1 ${serial}`)) && sent[0][1].unitId === unit && sent[0][1].quantity === 1, `${w.name}: handed out as this piece`, held(drill));
  text = await says(w); ok(text.startsWith(`S/N ${serial} Checked Out Home Shelf Ben`) && !await w.form.isVisible(), `${w.name}: who has it, and no form`, text);
  await w.p.screenshot({ path: `${shots}${w.name.replace(' ', '-')}-out.png` });
  await press(w, 'back'); ok(!held(drill).includes(serial), `${w.name}: back from its own record`, held(drill));
  await undo(w.p, `S/N ${serial}`, () => held(drill).includes(serial));
  ok(held(drill).includes(`Ben 1 ${serial}`) && await until(async () => (await says(w)).includes('Checked Out')), `${w.name}: undone, Ben has this piece again`, `${held(drill)} | ${await says(w)}`);
  await press(w, 'back');
}

// Sam took one before the numbers, so each may be his (#11): a hand-out asks and books nothing until it is said that the piece was on the shelf
const fan = add('Card Fan', 'CRD-7', 5), ASK = n => `Some pieces of Card Fan are out without a serial number. Choose where S/N ${n} was.`, there = w => w.card.locator('[data-there]');
await lend(fan, 'Sam'); db("update CheckoutRecords set CheckedOutAt='2026-01-02 08:00:00' where InventoryItemId=?", fan);
for (const n of ['FN-1', 'FN-2', 'FN-3']) await number(fan, n);
for (const [w, serial] of [[window_(staff), 'FN-1'], [terminal(staff), 'FN-2']]) {
  await w.open(); await w.scan(serial); const text = await says(w);
  ok(text.startsWith(`S/N ${serial} Maybe on the shelf Home Shelf ${ASK(serial)} It was on the shelf This is the one from Sam`), `${w.name}: it may be the one Sam has: said and asked`, text);
  await w.p.fill(w.name_, 'Ben'); await w.p.click(w.go); await settled(w.p);
  ok(await until(async () => flat(await w.p.innerText(w.said)) === ASK(serial)) && !held(fan).includes(serial), `${w.name}: handed out without an answer: the question, and nothing is booked`, `${flat(await w.p.innerText(w.said))} | ${held(fan)}`);
  await there(w).check(); sent.length = 0; await w.p.screenshot({ path: `${shots}${w.name.replace(' ', '-')}-asked.png` }); await w.p.click(w.go); await settled(w.p);
  ok(await until(() => held(fan).includes(`Ben 1 ${serial}`)) && sent[0][1].recordId === 0 && held(fan).includes('Sam 1'), `${w.name}: said to be from the shelf: Ben has it, and Sam still has his`, held(fan));
  await press(w, 'back'); ok((await says(w)).startsWith(`S/N ${serial} On the shelf`) && await there(w).count() === 0, `${w.name}: it came back, so nothing is asked any more`, await says(w));
  // The label of a shelf says neither that the next one is there nor moves it: the list asks
  await w.scan('FN-3', code(own)); const offer = w.shelf.locator('[data-check-offer]'); await offer.waitFor();
  ok(flat(await offer.innerText()) === `Card Fan (S/N FN-3) ${ASK('FN-3')} Choose in the list` && await w.shelf.locator('[data-move]').count() === 0, `${w.name}: the label of a shelf asks for a piece that may be Sam's`, flat(await offer.innerText()));
}
// The same in the view of the item
await page.goto('/Inventory'); await page.evaluate(id => openItemModal(id), fan); await settled(page);
{ const one = page.locator('#serials-section [data-piece]', { hasText: 'FN-3' }), alert = page.locator('#modal-alert');
  ok(flat(await one.innerText()) === 'S/N FN-3 Maybe on the shelf Home Shelf Check Out', 'the view of the item says it too', flat(await one.innerText()));
  await one.locator('[data-choose]').click(); await page.fill('#co-by', 'Ben'); await page.click('#co-form [type=submit]'); await settled(page);
  ok(await until(async () => flat(await alert.innerText()) === ASK('FN-3')) && !held(fan).includes('Ben'), 'and asks for it', `${flat(await alert.innerText())} | ${held(fan)}`);
  await page.locator('#co-piece [data-there]').check(); await page.screenshot({ path: shots + 'item-asked.png' }); await page.click('#co-form [type=submit]'); await settled(page);
  ok(await until(() => held(fan) === 'Ben 1 FN-3, Sam 1'), 'answered: it is booked', held(fan)); }

// The other one is on the shelf, so this is the one Sam took: said, and there is no form that could only be refused
const hub = add('Card Hub', 'CRD-8', 2); await lend(hub, 'Sam'); db("update CheckoutRecords set CheckedOutAt='2026-01-02 08:00:00' where InventoryItemId=?", hub);
await number(hub, 'HB-1'); await lend(hub, 'Kim', { unitId: await number(hub, 'HB-2'), recordId: 0 }); await post('checkin', { recordId: db("select Id from CheckoutRecords where InventoryItemId=? and CheckedOutBy='Kim'", hub)[0].Id });
for (const w of [window_(staff), terminal(staff)]) {
  await w.open(); await w.scan('HB-1'); const text = await says(w);
  ok(text.startsWith('S/N HB-1 Not on the shelf Home Shelf S/N HB-1 is already checked out to Sam. This is the one from Sam') && await w.form.isHidden(), `${w.name}: only Sam can have it: who has it, and nothing is asked or handed out`, text);
  await w.scan('HB-2'); ok((await says(w)).startsWith('S/N HB-2 On the shelf') && await w.form.isVisible(), `${w.name}: the other one can be handed out`, await says(w));
}

// In check, and lost: Staff read who has to find it, an admin does and takes it back
const staffWindow = window_(staff), admin = terminal(page), adminWindow = window_(page);
{ const r = await apiPost(page, '/api/scan/move', { requestId: crypto.randomUUID(), locationId: returns, rows: [{ itemId: saw, quantity: 1, unitId: x }] }); ok(r.ok(), 'into check', r.ok() ? '' : await r.text()); }
await staffWindow.open(); await staffWindow.scan('SW-X');
ok((await says(staffWindow)).startsWith('S/N SW-X In check Own Shelf In check: Returns'), 'in check: where', await says(staffWindow));
await press(staffWindow, 'back'); ok(held(saw) === '', 'released', held(saw));
// The same with the labels: of the piece, then of the check place or of a shelf
for (const w of [terminal(staff), staffWindow]) {
  const offer = w.shelf.locator('[data-check-offer]');
  await w.open(); await w.scan('SW-X', code(returns)); await offer.waitFor();
  ok(flat(await offer.innerText()).startsWith('Card Saw (S/N SW-X)'), `${w.name}: a piece, then a check place: offered for this piece`, flat(await offer.innerText()));
  await offer.locator('[data-check]').click(); await settled(w.p); ok(await until(() => held(saw) === '@Returns 1 SW-X'), `${w.name}: into check as this piece`, held(saw));
  await w.scan('SW-Y', code(home)); await w.shelf.locator('[data-heading]').waitFor(); ok(await offer.count() === 0, `${w.name}: another piece of the item is in check, not this one: nothing to release`);
  await w.scan('SW-X', code(own)); await offer.waitFor(); await offer.locator('[data-check]').click(); await settled(w.p);
  ok(await until(() => held(saw) === ''), `${w.name}: the piece in check, then its shelf: released`, held(saw));
}
const lost = await lend(saw, 'Cem', { unitId: x }); await post('lost', { recordId: lost.id, notes: null });
await staffWindow.scan('SW-X');
ok(/Lost Own Shelf Cem lost \w+ \d.*An admin or manager has to mark it as found\./.test(await says(staffWindow)) && await staffWindow.card.locator('[data-act]').count() === 0 && !await staffWindow.form.isVisible(), 'lost: Staff read who had it and who has to find it', await says(staffWindow));
for (const w of [admin, adminWindow]) {
  await w.open(); await w.scan('SW-X'); await press(w, 'found');
  ok(await until(async () => (await says(w)).includes('Checked Out')) && held(saw) === 'Cem 1 SW-X', `${w.name}: found, Cem has it again`, held(saw));
  await press(w, 'back'); ok(held(saw) === '', `${w.name}: and it is back`, held(saw));
  await lend(saw, 'Cem', { unitId: x }).then(r => post('lost', { recordId: r.id, notes: null }));
}
await post('found', { recordId: db('select Id from CheckoutRecords where IsLost=1 and UnitId=?', x)[0].Id, notes: null }); await staffWindow.scan('SW-X'); await press(staffWindow, 'back');

// Lost without a number: this is the one
const dora = db("select Id, Quantity q from CheckoutRecords where InventoryItemId=? and CheckedInAt is null", drill);
ok(dora.length === 0, 'everything of the drill is back', held(drill));
await post('units/remove', { id: a, gone: false }); const gone = await lend(drill, 'Dora'); await post('lost', { recordId: gone.id, notes: null }); const again = await number(drill, 'DR-A');
ok(again === a, 'the number is back on its piece');
await admin.open(); await admin.scan('DR-A');
ok((await says(admin)).includes('This is one of the lost pieces Dora'), 'a lost checkout without a number may be this piece', await says(admin));
await press(admin, 'link'); ok(held(drill) === 'lost Dora 1 DR-A' && (await says(admin)).startsWith('S/N DR-A Lost'), 'linked: the piece is lost', `${held(drill)} | ${await says(admin)}`);
await press(admin, 'found'); await press(admin, 'back'); ok(held(drill) === '', 'found and back', held(drill));

// A number that was removed
await post('units/remove', { id: b, gone: false }); await staffWindow.scan('DR-B');
ok((await says(staffWindow)).startsWith('S/N DR-B This number was removed from the item. Checkout History') && !await staffWindow.form.isVisible(), 'a removed number: said, with its history', await says(staffWindow));
await number(drill, 'DR-B');

// The label of the item: every piece on the shelf has a number, so the next scan is one
for (const w of [staffWindow, terminal(staff)]) {
  await w.open(); await w.scan('CRD-2');
  ok(flat(await w.need.innerText()) === 'Every available piece of Card Saw has a serial number. Scan the serial number.' && !await w.form.isVisible() && await w.p.evaluate(f => document.activeElement === document.querySelector(f), w.field), `${w.name}: the label asks for the number, the cursor waits for it`);
  await w.p.keyboard.type('SW-Y'); await w.p.keyboard.press('Enter'); await settled(w.p);
  ok((await says(w)).startsWith('S/N SW-Y On the shelf') && await w.need.count() === 0, `${w.name}: and has it`, await says(w));
  await w.scan('CRD-4'); ok(await w.need.count() === 0 && await w.form.isVisible(), `${w.name}: an item without numbers as before`);
  // Chosen and not scanned, so the cursor is not there yet
  await w.p.evaluate(() => document.activeElement?.blur()); await w.p.evaluate(id => (window.termPick || lookupById)(id), saw); await w.need.waitFor(); await settled(w.p);
  ok(await w.p.evaluate(f => document.activeElement === document.querySelector(f), w.field), `${w.name}: the item chosen from a list, the cursor goes to the field for the number`);
}
// The mode "Name"
await staffWindow.open(); await staff.locator('label[for=modal-search-name]').click(); await staffWindow.scan('SW-X');
ok((await says(staffWindow)).startsWith('S/N SW-X'), 'a serial number scanned in the mode "Name"', await says(staffWindow));

// A shelf: one piece has its place there, its item another
for (const w of [staffWindow, terminal(staff)]) {
  await w.open(); await w.scan(code(own));
  const text = flat(await w.shelf.innerText());
  ok(text.includes('Single pieces here: Card Saw S/N SW-X') && !text.includes('Nothing has its place'), `${w.name}: the label of a shelf with only single pieces`, text);
  await w.p.screenshot({ path: `${shots}${w.name.replace(' ', '-')}-shelf.png` });
  await w.shelf.locator('[data-piece]').click(); await settled(w.p); ok((await says(w)).startsWith('S/N SW-X On the shelf Own Shelf'), `${w.name}: one opens as that piece`, await says(w));
  // From the piece to a shelf: it alone moves
  await w.scan('SW-Y', code(own)); await w.shelf.locator('[data-move]').click(); await settled(w.p);
  ok(await until(() => db('select count(*) n from ItemUnits where LocationId=?', own)[0].n === 2) && db('select Location l from InventoryItems where Id=?', saw)[0].l === 'Home Shelf', `${w.name}: the scanned piece moved alone`);
  db("update ItemUnits set LocationId=null where SerialNumber='SW-Y'");
}

// ── The view of the item ──
const list = page.locator('#serials-section'), serialRow = text => list.locator('[data-piece]', { hasText: text });
const item = async id => { await page.goto('/Inventory'); await page.evaluate(id => openItemModal(id), id); await settled(page); };
read.length = 0; await item(plain); ok(!await list.isVisible() && read.includes('/api/inventory/item/' + plain) && !read.some(url => url.startsWith('/api/inventory/units/')), 'an item without numbers has no list');
await lend(drill, 'Eva', { unitId: b }); await item(drill); await list.waitFor();
ok(flat(await serialRow('DR-B').innerText()) === 'S/N DR-B Checked Out Eva Home Shelf' && flat(await serialRow('DR-A').innerText()) === 'S/N DR-A On the shelf Home Shelf Check Out', 'where each piece is and who has it', flat(await list.innerText()));
ok(flat(await page.locator('#active-checkouts-list').innerText()).includes('Eva S/N DR-B'), 'the checkout names its piece', flat(await page.locator('#active-checkouts-list').innerText()));
const submit = page.locator('#co-form [type=submit]');
ok(await submit.isDisabled() && flat(await page.innerText('#co-choose')) === 'Choose a serial number from the list.', 'no piece chosen: the form waits for one');
await serialRow('DR-A').locator('[data-choose]').click();
ok(await page.inputValue('#co-serial') === 'S/N DR-A' && await page.locator('#co-qty').isDisabled() && await submit.isEnabled() && await page.evaluate(() => document.activeElement.id === 'co-by'), 'chosen: it is in the form, one piece');
await page.screenshot({ path: shots + 'item-chosen.png' });
await page.locator('#co-piece button').click(); ok(await page.locator('#co-piece').count() === 0 && await submit.isDisabled(), 'let go of again');
await serialRow('DR-A').locator('[data-choose]').click(); await page.fill('#co-by', 'Fay'); sent.length = 0; await submit.click(); await settled(page);
ok(held(drill) === 'Eva 1 DR-B, Fay 1 DR-A' && sent[0][1].unitId === a, 'handed out from the view of the item', held(drill));
ok(await page.locator('#co-piece').count() === 0 && flat(await serialRow('DR-A').innerText()).includes('Fay'), 'the form is empty, the list says who has it', flat(await serialRow('DR-A').innerText()));
await page.locator('#active-checkouts-list .il-out', { hasText: 'DR-A' }).locator('.il-btn').click(); await settled(page); await undo(page, 'S/N DR-A', () => held(drill).includes('Fay'));
ok(held(drill) === 'Eva 1 DR-B, Fay 1 DR-A', 'the return of a piece is undone from here too', held(drill));

// Lost without a number, every piece has one: which one it was, then it can be written off
await post('units/remove', { id: x, gone: false }); const nameless = await lend(saw, 'Gus'); await post('lost', { recordId: nameless.id, notes: null }); await number(saw, 'SW-X');
await item(saw); const ask = page.locator(`#link-unit-${nameless.id}`); await ask.waitFor();
ok(await ask.locator('..').locator('button').isDisabled(), 'which piece was lost: nothing chosen yet');
await staff.goto('/Inventory'); await staff.evaluate(id => openItemModal(id), saw); await staff.locator('#serials-section [data-piece]').first().waitFor(); await settled(staff);
ok(flat(await staff.locator('#lost-checkouts-list').innerText()).includes('Gus') && await staff.locator('[data-link]').count() === 0, 'Staff read who lost it and are not asked which piece it was');
await ask.selectOption({ label: 'S/N SW-X' }); await page.screenshot({ path: shots + 'item-lost.png' }); await ask.locator('..').locator('button').click(); await settled(page);
ok(held(saw) === 'lost Gus 1 SW-X' && await ask.count() === 0 && flat(await page.locator('#lost-checkouts-list').innerText()).includes('S/N SW-X'), 'the lost checkout has its number', held(saw));
await page.locator('#lost-checkouts-list .il-link-risk').click(); await settled(page);
ok(db('select Quantity q from InventoryItems where Id=?', saw)[0].q === 1, 'and is written off');

// Written off without saying which one it was: the box asks. Nothing chosen books nothing, neither do the keys of a scanner
const jig = add('Card Jig', 'CRD-JIG', 3), box = page.locator('[data-which]'), whichOne = box.locator('select'), goOn = box.locator('button').first(), jigs = () => db("select i.Quantity || ' ' || i.LostCount || ' ' || (select group_concat(SerialNumber) from (select SerialNumber from ItemUnits where InventoryItemId=i.Id and RetiredAt is null order by SerialNumber)) s from InventoryItems i where Id=?", jig)[0].s;
await number(jig, 'JG-A'); await number(jig, 'JG-B'); const loan = await lend(jig, 'Ivy', { quantity: 1 }); await post('lost', { recordId: loan.id, notes: null });
// A click within half a second of the one before, at the same place or for the same record, counts as a double click (TWICE in inventory-book.js)
const notTwice = async () => { const pressed = await page.evaluate(() => performance.now()); await page.waitForFunction(pressed => performance.now() - pressed > 600, pressed); };
const writeOff = page.locator('#lost-checkouts-list .il-link-risk'), rowAsk = page.locator(`#link-unit-${loan.id}`); await item(jig); await rowAsk.waitFor(); await writeOff.click(); await box.waitFor(); await settled(page);
ok(flat(await box.innerText()).startsWith('The lost piece may have a serial number. Say first which one it was.') && (await whichOne.locator('option').allInnerTexts()).join() === 'Which piece is it?,S/N JG-A,S/N JG-B,None of these, or not known', 'the write-off asks which piece it was', flat(await box.innerText()));
ok(await box.evaluate(e => e === document.activeElement) && !await rowAsk.isVisible() && await goOn.isDisabled() && jigs() === '3 1 JG-A,JG-B', 'the box has the focus, the list of the row is hidden, nothing is booked', jigs());
await page.keyboard.type('JG-B', { delay: 5 }); await page.keyboard.press('Enter'); ok(await until(async () => await page.inputValue('#co-serial').catch(() => '') === 'S/N JG-B') && jigs() === '3 1 JG-A,JG-B', 'a scan while it asks is no answer: it goes to the desk as ever, and nothing is booked', jigs()); await settled(page);
await item(jig); await rowAsk.waitFor(); await writeOff.click(); await box.waitFor(); await notTwice(); await box.locator('button', { hasText: 'Cancel' }).click(); ok(await box.count() === 0 && await rowAsk.isVisible() && await writeOff.evaluate(e => e === document.activeElement) && jigs() === '3 1 JG-A,JG-B', 'Cancel: as before, with the focus on "Write off"', jigs());
const size = page.viewportSize(); await page.setViewportSize({ width: 360, height: 740 }); await item(jig); await writeOff.click(); await box.waitFor(); await settled(page); await page.screenshot({ path: shots + 'item-writeoff-phone.png' });
ok(await box.evaluate(e => e.clientWidth > 200 && e.scrollWidth <= e.clientWidth && document.documentElement.scrollWidth <= innerWidth && [...e.querySelectorAll('select, button')].every(one => { const r = one.getBoundingClientRect(); return r.width > 0 && r.left >= 0 && r.right <= innerWidth; })), 'on a phone the box has room for all of it');
await page.setViewportSize(size); await item(jig); await writeOff.click(); await box.waitFor(); await whichOne.selectOption({ label: 'S/N JG-A' }); await box.screenshot({ path: shots + 'item-writeoff.png' });
await notTwice(); await goOn.click(); await settled(page);
ok(jigs() === '2 0 JG-B' && await box.count() === 0 && flat(await page.innerText('#modal-alert')) === 'Written off.', 'the piece that is chosen is written off, the other one stays', jigs());

// Many: 50, then all. At the desk a scanned piece stands first and is in the form
for (let i = 1; i <= 52; i++) db("insert into ItemUnits (InventoryItemId, SerialNumber, SerialKey, CreatedAt) values (?, ?, ?, '2026-01-01 00:00:00')", lamp, `LP-${100 + i}`, `LP-${100 + i}`);
await lend(lamp, 'Hal', { quantity: 2 });
await item(lamp); await list.waitFor();
ok(await list.locator('[data-piece]').count() === 50 && flat(await list.locator('[data-without]').innerText()) === '2 pieces are out without a serial number.', '50 of many, and what is out without a number');
await list.locator('[data-all]').click(); ok(await list.locator('[data-piece]').count() === 52 && await list.locator('[data-all]').count() === 0, 'then all of them');
ok(await submit.isEnabled(), 'others without a number are there: none has to be chosen');
await page.goto('/Inventory'); await scanner(page)('LP-152'); await list.waitFor(); await settled(page);
ok(flat(await list.locator('[data-piece]').first().innerText()).startsWith('S/N LP-152') && await page.inputValue('#co-serial') === 'S/N LP-152', 'scanned at the desk: first in the list and in the form', flat(await list.locator('[data-piece]').first().innerText()));

// The list cannot be read: the scanned piece is in the form all the same, and no other one goes out in its place
const lampPiece = n => db('select Id from ItemUnits where SerialNumber=?', `LP-${n}`)[0].Id, desk = scanner(page);
await page.route('**/api/inventory/units/*', r => r.abort()); await desk('LP-151'); await list.locator('.text-danger').waitFor();
ok(await page.inputValue('#co-serial') === 'S/N LP-151' && await submit.isEnabled(), 'the list cannot be read: the scanned piece is in the form');
await page.unroute('**/api/inventory/units/*');
await page.fill('#co-by', 'Ida'); await submit.click(); await settled(page); ok(await until(() => held(lamp).includes('Ida 1 LP-151')), 'and is handed out as this piece', held(lamp));
await list.locator('[data-piece]').first().waitFor(); await settled(page); ok(flat(await page.innerText('#modal-alert')) === 'Checked out successfully.', 'the list is there after the booking: it is no news that the piece is out', flat(await page.innerText('#modal-alert')));
// The item cannot be read again: the piece scanned last is in the form, not the one before
await page.goto('/Inventory'); await desk('LP-150'); await list.locator('[data-piece]').first().waitFor(); await page.route('**/api/inventory/item/*', r => r.abort()); await desk('LP-149'); await page.locator('#modal-alert', { hasText: 'Failed to load item details.' }).waitFor();
ok(await page.inputValue('#co-serial') === 'S/N LP-149', 'the item cannot be read again: the form has the piece that was scanned last', await page.inputValue('#co-serial')); await page.unroute('**/api/inventory/item/*'); await page.goto('/Inventory');
// One is in the form and another one is scanned, which is out: neither goes out by mistake
await desk('LP-150'); await list.locator('[data-piece]').first().waitFor(); ok(await page.inputValue('#co-serial') === 'S/N LP-150', 'the next piece is in the form');
await desk('LP-151');
ok(await until(async () => await page.locator('#co-piece').count() === 0) && flat(await page.innerText('#modal-alert')) === 'S/N LP-151 is already checked out to Ida.' && flat(await list.locator('[data-piece]').first().innerText()).startsWith('S/N LP-151'), 'one that is out is scanned: the form lets go of the other one and says why', flat(await page.innerText('#modal-alert')));
await desk('LP-150'); ok(await until(async () => !await page.locator('#modal-alert').isVisible()) && await page.inputValue('#co-serial') === 'S/N LP-150', 'a free one again: in the form, and nothing more is said');
await lend(lamp, 'Jo', { unitId: lampPiece(150) }); await page.evaluate(() => refreshModal()); await settled(page);
ok(await until(async () => await page.locator('#co-piece').count() === 0), 'somebody else took it meanwhile: the form lets go of it');
// One of two lost ones gets its number: the question for the other one stays, and is nothing that was typed
const two = await lend(lamp, 'Kim', { quantity: 2 }); await post('lost', { recordId: two.id, notes: null }); await page.evaluate(() => refreshModal());
const other = page.locator(`#link-unit-${two.id}`); await other.waitFor(); await other.selectOption({ label: 'S/N LP-149' }); await other.locator('..').locator('button').click(); await settled(page);
ok(await until(() => held(lamp).includes('lost Kim 1 LP-149')) && await other.inputValue() === '', 'one of two lost pieces has its number, the other one is still asked for', held(lamp));
await desk('CRD-4'); ok(await until(async () => await page.innerText('#modal-item-name') === 'Card Plain') && !await page.locator('#item-typed').isVisible(), 'saved, so the next item opens without a question');

// F2 for one piece and the client who is kept (#199): there is nothing to count, so the cursor is on the button, and Enter books this piece
const kept = db("select Id id, trim(FirstName || ' ' || coalesce(LastName, '')) name from Clients order by Id limit 1")[0]; db("update Clients set Number='SC-1' where Id=?", kept.id);
await page.goto('/Inventory'); await desk('SC-1'); await until(async () => (await page.innerText('#desk-for')).includes(kept.name)); await desk('DR-C'); await until(async () => await page.locator('#co-serial').count() === 1 && await page.inputValue('#co-by') === kept.name); await settled(page);
await page.keyboard.press('F2'); ok(await until(() => page.evaluate(() => document.activeElement.matches('#co-form [type=submit]'))), 'F2 for one piece: the cursor is on the button');
await page.waitForTimeout(400); await page.keyboard.press('Enter'); ok(await until(() => held(drill).includes(`${kept.name} 1 DR-C`)), 'and Enter hands it out to the client who is kept', held(drill)); await settled(page);
await post('checkin', { recordId: db('select Id from CheckoutRecords where InventoryItemId=? and CheckedInAt is null and ClientId=?', drill, kept.id)[0].Id, notes: null });

// A Viewer reads all of it and books nothing
const viewer = await as('cardviewer'), v = window_(viewer); await v.open(); await v.scan('DR-B');
ok((await says(v)).startsWith('S/N DR-B Checked Out Home Shelf Eva') && await v.card.locator('button').count() === 0 && !await v.form.isVisible(), 'a Viewer: who has it, no buttons', await says(v));
await v.scan('DR-C'); ok((await says(v)).startsWith('S/N DR-C On the shelf') && await v.card.locator('button').count() === 0 && !await v.form.isVisible(), 'a Viewer: a free piece', await says(v));
await viewer.goto('/Inventory'); await viewer.evaluate(id => openItemModal(id), drill); await viewer.locator('#serials-section').waitFor(); await settled(viewer);
ok(await viewer.locator('#serials-section [data-piece]').count() === 3 && await viewer.locator('#serials-section button').count() === 0, 'a Viewer: the list without buttons');

// German, on a phone: no keyboard opens for the number, a scan is taken anyway
const phone = await as('cardstaff', { locale: 'de-DE', viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
await number(plain, 'PL-1'); await number(plain, 'PL-2');
await page.goto('/Inventory'); await desk('CRD-4'); await page.locator('#co-choose').waitFor(); await settled(page); await page.keyboard.press('F2');
ok(await until(() => page.evaluate(() => document.activeElement.matches('#serials-section [data-choose]'))), 'F2 while the form waits for a number: the cursor is on the first piece of the list');
for (const [w, choose] of [[window_(phone), id => lookupById(id)], [terminal(phone), id => termPick(id)]]) {
  await w.open(); await phone.evaluate(() => document.activeElement?.blur()); await phone.evaluate(choose, plain); await settled(phone);
  ok(flat(await w.need.innerText()).startsWith('Alle verfügbaren Stücke von Card Plain haben eine Seriennummer.'), `${w.name}: German, the number is asked for`, await w.need.innerText());
  ok(await phone.evaluate(() => !document.activeElement?.matches('input, textarea')), `${w.name}: no field has the cursor, so no keyboard opens`);
  await phone.keyboard.type('DR-B'); await phone.keyboard.press('Enter'); await settled(phone);
  ok((await says(w)).startsWith('S/N DR-B Ausgeliehen Home Shelf Eva') && (await says(w)).includes('Zurückgeben'), `${w.name}: German, the scan is taken`, await says(w));
  ok(await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${w.name}: nothing is wider than the phone`);
  await phone.screenshot({ path: `${shots}${w.name.replace(' ', '-')}-phone-de.png` });
}
await phone.goto('/Inventory'); await phone.evaluate(id => openItemModal(id), drill); await phone.locator('#serials-section').waitFor(); await settled(phone);
ok(flat(await phone.innerText('#serials-section')).startsWith('Seriennummern S/N') && await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'German: the list of the item', flat(await phone.innerText('#serials-section')));
await phone.locator('#serials-section').scrollIntoViewIfNeeded(); await phone.screenshot({ path: shots + 'item-phone-de.png' });

// The camera reads the label of the item and stops: it goes on by itself, past that label, until it reads the number
const eye = await launch('chromium', { args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] }), cam = await as('cardstaff', { viewport: { width: 900, height: 1200 } }, eye);
await cam.addInitScript(() => { window.__show = []; window.__seen = 0;
  window.BarcodeDetector = class { static async getSupportedFormats() { return ['code_128']; } async detect() { window.__seen++; return __show.map(rawValue => ({ rawValue, format: 'code_128' })); } }; });
await number(vise, 'VS-1');
for (const [w, start, on] of [[window_(cam), () => cam.click('#scanBtn'), '#scanner-active'], [terminal(cam), () => cam.evaluate(() => termStartScan()), '#term-scan-wrap']]) {
  // One piece without a number is left: an ordinary card. Handed out, the card asks for a number, but nobody has scanned the label again
  await w.open(); await start(); await cam.evaluate(() => { window.__show = ['CRD-5']; }); await w.form.waitFor(); await settled(cam);
  await cam.fill(w.name_, 'Lea'); await cam.click(w.go); await w.need.waitFor(); await settled(cam);
  ok(held(vise) === 'Lea 1' && !await cam.locator(on).isVisible(), `${w.name}: the last one without a number is handed out, and the camera stays off`, held(vise));
  await post('checkin', { recordId: db('select Id from CheckoutRecords where InventoryItemId=? and CheckedInAt is null', vise)[0].Id, notes: null });
  await w.open(); await start(); await cam.evaluate(() => { window.__show = ['CRD-4']; }); await w.need.waitFor(); await settled(cam);
  await cam.locator(on).waitFor(); const seen = await cam.evaluate(() => window.__seen); await cam.waitForFunction(n => window.__seen > n + 6, seen);
  ok(await w.need.isVisible() && await cam.locator(on).isVisible(), `${w.name}: the camera is on again and goes past the label it has read`);
  await cam.evaluate(() => { window.__show = ['CRD-4', 'PL-2']; }); await w.card.waitFor(); await settled(cam);
  ok((await says(w)).startsWith('S/N PL-2 On the shelf') && !await cam.locator(on).isVisible(), `${w.name}: the number beside it is taken, and the camera stops`, await says(w));
}
// What a booking says stays until the next scan. It went by itself after 3 seconds, the card moved up, and a tap on "Check In" hit nothing
const calm = await as('cardstaff'); await calm.clock.install();
for (const w of [window_(calm), terminal(calm)]) {
  await w.open(); await w.scan('CRD-6'); await calm.fill(w.name_, 'Kim'); await calm.click(w.go); await calm.locator(w.said + '.alert-success').waitFor(); await settled(calm);
  const top = () => calm.locator(w.go).evaluate(e => e.getBoundingClientRect().top), before = await top(); await calm.clock.fastForward(20000); await settled(calm);
  ok(await calm.locator(w.said).isVisible() && await top() === before, `${w.name}: what a booking says stays, and no button moves`, `${before} -> ${await top()}`);
  await w.scan('CRD-4'); ok(!await calm.locator(w.said).isVisible(), `${w.name}: gone with the next scan`, await calm.innerText(w.said));
}
ok(held(clamp) === 'Kim 1, Kim 1' || held(clamp) === 'Kim 2', 'both are booked', held(clamp));
// The view of an item does the same; the label scanned again takes the message away, or it would seem to be about the piece in the hand now
await calm.goto('/Inventory'); await calm.evaluate(id => openItemModal(id), clamp); await calm.locator('#modal-content').waitFor(); await settled(calm);
const go = calm.locator('#co-form [type=submit]'), goTop = () => go.evaluate(e => e.getBoundingClientRect().top), booked = calm.locator('#modal-alert.alert-success');
await calm.fill('#co-by', 'Lou'); await go.click(); await booked.waitFor(); await settled(calm); const at = await goTop(); await calm.clock.fastForward(20000); await settled(calm);
ok(await booked.isVisible() && await goTop() === at && held(clamp).includes('Lou 1'), 'item view: what a booking says stays, and no button moves', `${at} -> ${await goTop()}`);
await calm.evaluate(id => openItemModal(id), clamp); await settled(calm); ok(!await calm.locator('#modal-alert').isVisible(), 'item view: gone when the label is scanned again');
ok(db(`select i.Id from InventoryItems i where i.ItemType=1 and i.CheckedOutCount<>(select coalesce(sum(r.Quantity),0) from CheckoutRecords r where r.InventoryItemId=i.Id and r.CheckedInAt is null and r.IsLost=0)`).length === 0, 'the counters are those of the records');
ok(errors.length === 0, 'no script error', errors.join(' | '));
summary(); await eye.close(); await browser.close();
