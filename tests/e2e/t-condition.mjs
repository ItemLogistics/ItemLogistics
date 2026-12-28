// t-condition.mjs <port>: the condition of a piece with a serial number (#455). While the list is empty nothing shows one; the list in the
// settings, with a name that is taken; set, changed and cleared on the card of the scan window, in the view of the item, in the edit window and,
// as Staff, on the Terminal, also when it is out; what is typed and the client scanned next, in both windows; a scan while the choice is open; what "Scan several" and the card of a location say;
// a Viewer sees it and changes nothing; the filter of the inventory, the report with its filter, print and file, and the lost list; renamed
// and deleted. The card, the window and the report once in German, as wide as a phone, with the longest name there can be.
// The colour: chosen in both windows of the settings, also with the keyboard, seen in the list, on the card, in the view and in the report, and taken back to that of the name.
import { open, ok, summary, until, settled, watchCalls, addUsers, signIn, apiPost, out, holds, dbFile } from './lib.mjs'; import { openDb } from './db.mjs'; import { readFileSync } from 'node:fs';
const port = +process.argv[2], shots = out(port), flat = text => text.replace(/\s+/g, ' ').trim();
const db = (sql, ...a) => { const d = openDb(dbFile(port)); try { return d.prepare(sql).all(...a); } finally { d.close(); } };
const add = (name, sku, quantity) => {
  db(`insert into InventoryItems (Name, SKU, ItemType, Quantity, MinimumQuantity, CheckedOutCount, LostCount, OutForMaintenanceCount, Location, LocationRequired, IsPublic, IsMetadataMatched, CreatedByUserId, CreatedAt, UpdatedAt)
    values (?, ?, 1, ?, 0, 0, 0, 0, 'Cond Shelf', 0, 0, 0, 1, '2026-01-01 00:00:00', '2026-01-01 00:00:00')`, name, sku, quantity);
  return db('select Id from InventoryItems where SKU=?', sku)[0].Id;
};
db("insert into Locations (Name) values ('Cond Shelf')");
const meter = add('Cond Meter', 'CND-1', 3), plain = add('Cond Plain', 'CND-2', 2);
const unitOf = serial => db('select Id from ItemUnits where SerialNumber=?', serial)[0].Id;
const stock = () => { const [r] = db('select Quantity q, CheckedOutCount o, LostCount l from InventoryItems where Id=?', meter); return `${r.q} ${r.o} ${r.l}`; };
const set = (key, value) => db("insert into AppSettings (Key, Value, UpdatedAt) values (?, ?, '2026-01-01 00:00:00') on conflict (Key) do update set Value=excluded.Value", key, value);
const kept = () => db('select u.SerialNumber s, c.Name n from ItemUnits u join Conditions c on c.Id=u.ConditionId order by u.SerialKey').map(r => `${r.s}=${r.n}`).join(' ');

const { browser, page } = await open(port, { locale: 'en-US', onContext: watchCalls }); await holds(page.context());
const errors = [], asked = [], sent = [], watch = p => { p.on('pageerror', e => errors.push(e.message)); p.on('dialog', d => { asked.push(d.message()); return d.accept(); });
  p.on('request', r => { if (r.method() === 'POST' && r.url().includes('/api/inventory/')) sent.push([new URL(r.url()).pathname, r.postDataJSON()]); }); return p; }; watch(page);
await addUsers(page, [['condstaff', 'Staff'], ['condviewer', 'Viewer']]);
const as = async (username, options = {}) => {
  const context = await browser.newContext({ baseURL: `http://localhost:${port}`, locale: 'en-US', ...options }); await watchCalls(context); await holds(context);
  await context.addCookies([{ name: 'inv_session', value: (await signIn(port, false, username)).cookie, url: `http://localhost:${port}` }]);
  return watch(await context.newPage());
};
await page.goto('/Inventory');
for (const [item, serial] of [[meter, 'CM-1'], [meter, 'CM-2'], [meter, 'CM-3'], [plain, 'CP-1']]) {
  const r = await apiPost(page, '/api/inventory/units/add', { itemId: item, serialNumber: serial }); ok(r.ok(), `${serial} is entered`, r.ok() ? '' : await r.text());
}

const shown = (p, id) => p.evaluate(id => new Promise(done => { document.getElementById(id).addEventListener('shown.bs.modal', () => done(), { once: true }); }), id);
const edit = p => ({ row: text => p.locator('#edit-units-block [data-piece]', { hasText: text }),
  open: async id => { await p.goto('/Inventory'); const there = shown(p, 'editItemModal'); await p.evaluate(id => openEditModal(id), id); await there; await p.locator('#edit-form').waitFor(); await settled(p); } });
const view = p => ({ row: text => p.locator('#serials-section [data-piece]', { hasText: text }), open: async id => { await p.goto('/Inventory'); await p.evaluate(id => openItemModal(id), id); await settled(p); } });
// The scan window: a code typed by a scanner, then the card of the piece
const windowOf = (p, where = '#reusable-actions') => ({ card: p.locator(`${where} [data-unit]`),
  open: async () => { await p.goto('/Inventory'); const there = shown(p, 'scannerModal'); await p.evaluate(() => openScannerModal()); await there; await settled(p); },
  scan: async code => { await p.evaluate(() => new Promise(next => setTimeout(next, 220))); await p.keyboard.type(code); await p.keyboard.press('Enter'); await settled(p); } });
// In a card or a row: its button, then the condition with that name
const choose = async (place, name) => { await place.locator('[data-set-condition]').click(); await place.page().locator('.il-conditions [data-set]', { hasText: name }).click(); await settled(place.page()); };
const names = async p => (await p.locator('.il-conditions [data-set]').allInnerTexts()).map(flat).join('|');
// The colours: how the pill in a place looks, and what a window of the settings has chosen
const RED = 'rgb(220, 53, 69) rgb(255, 255, 255)', YELLOW = 'rgb(255, 193, 7) rgb(33, 37, 41)', look = place => place.locator('.badge').first().evaluate(el => { const { backgroundColor, color } = getComputedStyle(el); return `${backgroundColor} ${color}`; });
const chosen = (p, form) => p.locator(`#${form}Swatches [aria-pressed=true]`).evaluateAll(all => all.map(b => b.title).join('|')), rowOf = (p, name) => p.locator('#conds-tbody tr', { hasText: name });
const change = async (p, name) => { await p.goto('/Settings?tab=conditions'); const there = shown(p, 'editConditionModal'); await p.click(`.js-edit-condition[data-name="${name}"]`); await there; };
const picture = async (p, name) => { await p.evaluate(() => Promise.all(document.getAnimations().map(a => a.finished.catch(() => 0)))); await p.screenshot({ path: shots + name + '.png' }); };    // once the window is there in full
const colours = () => db('select Name n, Color c from Conditions order by Id').map(r => `${r.n}=${r.c ?? ''}`).join(' ');
const chip = page.locator('.il-chip', { hasText: 'With a condition' }), e = edit(page), v = view(page), w = windowOf(page);
const save = button => Promise.all([page.waitForNavigation(), page.click(button)]);
const create = async (name, colour) => { await page.goto('/Settings?tab=conditions'); const there = shown(page, 'addConditionModal'); await page.click('[data-bs-target="#addConditionModal"]'); await there; await page.fill('#add-condition-name', name); if (colour) await page.click(`#addConditionSwatches [title="${colour}"]`); await save('#addConditionModal button[type=submit]'); await settled(page); };

// ── The list is empty, as in a new installation: nothing says anything of it ──
const none = async (p, what) => ok(await p.locator('[data-set-condition], [data-condition], [data-condition-row]').count() === 0, `empty list: ${what}`);
await w.open(); await w.scan('CM-1'); await none(page, 'the card in the scan window'); await v.open(meter); ok(await v.row('CM-1').count() === 1, 'the view lists the pieces'); await none(page, 'the view of the item');
await e.open(meter); ok(await e.row('CM-1').count() === 1, 'the edit window lists them'); await none(page, 'the edit window');
await page.goto('/Inventory'); ok(await page.locator('.il-chip').count() > 5 && await chip.count() === 0, 'empty list: no filter in the inventory');
await page.goto('/Reports'); ok(await page.locator('a[href*="tab=pieces"]').count() === 0, 'empty list: no report "Serial numbers"');

// ── The list in the settings ──
await page.goto('/Settings'); await save('a[href="/Settings?tab=conditions"]'); ok(flat(await page.innerText('.page-content')).includes('No conditions yet. Add one, such as "Broken" or "Test device"'), 'the tab says what to do'); await page.screenshot({ path: shots + 'settings-empty.png' });
await create('Broken'); await create('Test device'); ok((await page.locator('#conds-tbody tr').allInnerTexts()).map(flat).join('|') === 'Broken 0|Test device 0', 'two are added', (await page.locator('#conds-tbody tr').allInnerTexts()).map(flat).join('|'));
// The colour, first that of the name; with the mouse for a new one, with the keyboard for one that is there
const byName = await look(rowOf(page, 'Broken')); await change(page, 'Test device'); ok(await chosen(page, 'editCondition') === 'Automatic, from the name' && colours() === 'Broken= Test device=', 'a condition has the colour of its name at first', `${await chosen(page, 'editCondition')} ${colours()}`);
await page.locator('#editConditionSwatches [title="Orange"]').focus(); await page.keyboard.press('Shift+Tab'); await page.keyboard.press('Enter'); ok(await chosen(page, 'editCondition') === 'Yellow', 'the colours can be reached and chosen with the keyboard', await chosen(page, 'editCondition')); await picture(page, 'settings-colour');
await save('#editConditionModal button[type=submit]'); ok(colours() === 'Broken= Test device=#ffc107' && await look(rowOf(page, 'Test device')) === YELLOW && await look(rowOf(page, 'Broken')) === byName, 'the list has the colour that was chosen, with dark text, and the other one is as it was', `${colours()} ${await look(rowOf(page, 'Test device'))}`);
await create('Rotten', 'Red'); ok(colours().endsWith(' Rotten=#dc3545') && await look(rowOf(page, 'Rotten')) === RED, 'a new one is made with its colour', colours()); await save('form[data-name="Rotten"] button');
await change(page, 'Broken'); await page.click('#editConditionSwatches [title="Red"]'); await save('#editConditionModal button[type=submit]'); await change(page, 'Broken'); ok(await chosen(page, 'editCondition') === 'Red', 'the window shows what is stored', await chosen(page, 'editCondition')); await change(page, 'Test device'); ok(await chosen(page, 'editCondition') === 'Yellow', 'and of the next one its own', await chosen(page, 'editCondition'));
await create('BROKEN'); ok(flat(await page.innerText('body')).includes("A condition named 'BROKEN' already exists.") && db('select count(*) n from Conditions')[0].n === 2, 'a name that is taken is refused');

// ── Set, changed and cleared on the card of the scan window ──
await w.open(); await w.scan('CM-1'); ok(await w.card.locator('[data-condition]').count() === 0 && flat(await w.card.locator('[data-set-condition]').innerText()) === 'Set condition', 'the card has a button for it', flat(await w.card.innerText())); await page.screenshot({ path: shots + 'card.png' });
await w.card.locator('[data-set-condition]').click(); ok(await names(page) === 'Broken|Test device', 'it opens what there is to choose', await names(page)); await page.screenshot({ path: shots + 'card-open.png' });
sent.length = 0; await page.locator('.il-conditions [data-set]', { hasText: 'Broken' }).click(); await settled(page); const broken = db("select Id from Conditions where Name='Broken'")[0].Id;
ok(kept() === 'CM-1=Broken' && JSON.stringify(sent.filter(([path]) => path.includes('/units/'))) === JSON.stringify([['/api/inventory/units/condition', { id: unitOf('CM-1'), conditionId: broken }]]), 'one press: one request, and it is stored', `${kept()} ${JSON.stringify(sent)}`);
ok(await until(async () => await w.card.locator('[data-condition]').innerText() === 'Broken') && flat(await w.card.locator('[data-set-condition]').innerText()) === 'Change condition', 'the card shows it at once', flat(await w.card.innerText())); ok(await look(w.card.locator('[data-condition]')) === RED, 'in its colour', await look(w.card.locator('[data-condition]'))); await page.screenshot({ path: shots + 'card-set.png' });
await w.card.locator('[data-set-condition]').click(); ok(await names(page) === 'Broken|Test device|No condition' && await page.locator('.il-conditions [aria-pressed=true]').innerText() === 'Broken', 'open again: which it has, and a way to take it away', await names(page)); ok(await look(page.locator('.il-conditions [data-set]', { hasText: 'Test device' })) === YELLOW, 'what there is to choose is coloured too');
// A scan while the choice is open, with the cursor on a button of it: it is a scan, and no button is pressed
await page.locator('.il-conditions [data-set]', { hasText: 'Test device' }).focus(); sent.length = 0; await w.scan('CM-2');
ok(await until(async () => flat(await w.card.innerText()).startsWith('S/N CM-2')) && kept() === 'CM-1=Broken' && !sent.some(([path]) => path.includes('/units/')), 'a scan while the choice is open shows the other piece and changes nothing', `${flat(await w.card.innerText())} ${kept()}`);
await choose(w.card, 'Test device'); await choose(w.card, 'Broken'); ok(kept() === 'CM-1=Broken CM-2=Broken', 'changed', kept()); await choose(w.card, 'No condition'); ok(kept() === 'CM-1=Broken' && await until(async () => await w.card.locator('[data-condition]').count() === 0), 'and cleared', kept());
ok(stock() === '3 0 0', 'the stock is as before', stock());

// ── In the view of the item and in the edit window ──
await v.open(meter); ok(flat(await v.row('CM-1').innerText()).includes('On the shelf Broken'), 'the view shows it behind the state', flat(await v.row('CM-1').innerText())); ok(await look(v.row('CM-1').locator('[data-condition]')) === RED, 'and in its colour');
await choose(v.row('CM-2'), 'Test device'); ok(kept() === 'CM-1=Broken CM-2=Test device' && await until(async () => flat(await v.row('CM-2').innerText()).includes('Test device')), 'set in the view', kept()); await page.screenshot({ path: shots + 'view.png' });
await e.open(meter); await choose(e.row('CM-3'), 'Broken'); ok(kept() === 'CM-1=Broken CM-2=Test device CM-3=Broken' && await until(async () => flat(await e.row('CM-3').innerText()).includes('Broken')), 'set in the edit window, without its Save', kept()); ok(await look(e.row('CM-3').locator('[data-condition]')) === RED, 'there it has its colour at once'); await page.screenshot({ path: shots + 'edit.png' });
await choose(e.row('CM-3'), 'No condition'); ok(kept() === 'CM-1=Broken CM-2=Test device', 'and cleared there', kept());

// ── As Staff on the Terminal, also a piece that is out ──
const staff = await as('condstaff'), t = windowOf(staff, '#term-reusable'); await staff.goto('/Terminal'); await until(() => staff.evaluate(() => document.activeElement?.id === 'term-search-input'));
let r = await apiPost(page, '/api/inventory/checkout', { itemId: meter, unitId: unitOf('CM-1'), checkedOutBy: 'Anna', quantity: 1 }); ok(r.ok(), 'a piece with a condition can be handed out: it is only a hint', r.ok() ? '' : await r.text());
await t.scan('CM-1'); ok(await t.card.locator('[data-condition]').innerText() === 'Broken' && flat(await t.card.innerText()).includes('Anna'), 'the Terminal shows it, with who has the piece', flat(await t.card.innerText()));
await choose(t.card, 'Test device'); ok(kept() === 'CM-1=Test device CM-2=Test device' && stock() === '3 1 0' && await until(async () => await t.card.locator('[data-condition]').innerText() === 'Test device'), 'Staff change it while it is out', kept()); await staff.screenshot({ path: shots + 'terminal.png' });
await staff.goto('/Terminal'); await staff.click('#term-list-btn'); await t.scan('CM-1'); await t.scan('CP-1'); const listed = staff.locator('#term-list-box [data-i]');
ok(await listed.count() === 2 && (await listed.allInnerTexts()).map(flat).filter(text => text.includes('Condition: Test device')).length === 1, '"Scan several" says it in the row of the piece', (await listed.allInnerTexts()).map(flat).join(' | ')); ok(await look(listed.filter({ hasText: 'Test device' }).locator('[data-condition]')) === YELLOW, 'and in its colour'); await staff.screenshot({ path: shots + 'several.png' });

// ── It is no booking: what was typed stays, and the piece still waits for the client scanned next, in both windows ──
set('module.jobs.enabled', 'true');
const client = async (name, number) => { const r = await apiPost(page, '/api/clients/quick-create', { name }); ok(r.ok(), `the client ${name}`, r.ok() ? '' : await r.text()); const { id } = await r.json(); db('update Clients set Number=? where Id=?', number, id); return { id, number }; };
const [kim, lee] = [await client('Cond Kim', 'CK-9001'), await client('Cond Lee', 'CK-9002')], ROUTE = '**/api/inventory/units/condition', lent = () => db('select CheckedOutBy b, ClientId c, JobNumber j, UnitId u from CheckoutRecords where InventoryItemId=? and CheckedInAt is null', plain);
for (const [name, path, where, fields] of [['the scan window', '', '#reusable-actions', { who: '#checkout-client-input', job: '#action-job', go: '#btn-checkout', said: '#scanner-action-alert' }],
  ['the Terminal', '/Terminal', '#term-reusable', { who: '#term-client-input', job: '#term-co-job', go: '#term-checkout-btn', said: '#term-alert' }]]) {
  const p = await as('condstaff'), c = windowOf(p, where), shows = text => until(async () => await c.card.locator('[data-condition]').isVisible() && await c.card.locator('[data-condition]').innerText() === text, 15000);
  const typed = async () => [await p.inputValue(fields.who), await p.inputValue(fields.job)].join('|'), off = () => c.card.locator(':is([data-act], [data-set], [data-set-condition])').evaluateAll(all => all.length + ' ' + all.filter(b => b.disabled).length);
  // The next request for a condition waits until go() is called
  const hold = async answer => { let go; const wait = new Promise(done => { go = done; }), came = new Promise(done => { void p.route(ROUTE, async r => { done(); await wait; await (answer ? r.fulfill(answer) : r.continue()); }, { times: 1 }); }); return { go, came }; };
  if (path) { await p.goto(path); await until(() => p.evaluate(() => document.activeElement?.id === 'term-search-input')); } else await c.open();
  await c.scan('CP-1'); await p.fill(fields.who, 'Ben'); await p.fill(fields.job, 'J-77');
  let held = await hold(); await c.card.locator('[data-set-condition]').click(); const before = await off(); await p.locator('.il-conditions [data-set]', { hasText: 'Broken' }).click(); await held.came;
  ok(before.endsWith(' 0') && await off() === `${before.split(' ')[0]} ${before.split(' ')[0]}`, `${name}: no button of the card can be pressed while one is on its way`, `${before} -> ${await off()}`);
  held.go(); await settled(p); ok(await shows('Broken') && await typed() === 'Ben|J-77', `${name}: the condition is set, and what was typed is still there`, await typed());
  await c.scan(kim.number); ok(await shows('Broken') && (await typed()).endsWith('|J-77') && flat(await p.innerText(fields.go)) === 'Check out to Cond Kim', `${name}: the client scanned then gets this piece`, `${await typed()} ${flat(await p.innerText(fields.go))}`);
  // The client is scanned before the answer is here
  held = await hold(); await c.card.locator('[data-set-condition]').click(); await p.locator('.il-conditions [data-set]', { hasText: 'Test device' }).click(); await held.came;
  await p.evaluate(() => new Promise(next => setTimeout(next, 220))); await p.keyboard.type(lee.number); await p.keyboard.press('Enter'); await settled(p, { except: 'units/condition' }); held.go(); await settled(p);
  ok(await shows('Test device') && (await typed()).endsWith('|J-77') && flat(await p.innerText(fields.go)) === 'Check out to Cond Lee', `${name}: also when the client is faster, with the new condition`, `${flat(await c.card.innerText())} ${await typed()}`);
  // Refused: said, the buttons are there again, and nothing is lost
  held = await hold({ status: 400, contentType: 'text/plain', body: 'Not now.' }); held.go(); await choose(c.card, 'Broken');
  ok(flat(await p.innerText(fields.said)) === 'Not now.' && (await off()).endsWith(' 0') && await shows('Test device') && (await typed()).endsWith('|J-77'), `${name}: refused, it can be tried again`, `${flat(await p.innerText(fields.said))} ${await off()}`);
  await p.click(fields.go); await settled(p); const [record] = lent(); ok(record?.b === 'Cond Lee' && record.c === lee.id && record.j === 'J-77' && record.u === unitOf('CP-1'), `${name}: handed out with the job number`, JSON.stringify(record));
  // Once it is booked, nothing waits any more, also after a change of the condition
  await choose(c.card, 'No condition'); ok(!kept().includes('CP-1'), `${name}: cleared while it is out`, kept()); await c.scan(kim.number); ok(await c.card.isVisible() === false, `${name}: the next client is not for the piece that is out`);
  const r = await apiPost(page, '/api/inventory/checkin', { recordId: db('select Id from CheckoutRecords where InventoryItemId=? and CheckedInAt is null', plain)[0].Id }); ok(r.ok(), 'it is back', r.ok() ? '' : await r.text()); await p.context().close();
}

// The label of a location: the pieces that are kept there, each with its condition
db("insert into Locations (Name) values ('Cond Box')"); const place = db("select Id from Locations where Name='Cond Box'")[0].Id; db('update ItemUnits set LocationId=? where Id=?', place, unitOf('CM-2'));
await w.open(); await w.scan('LOC' + String(place).padStart(5, '0')); const kept2 = page.locator('#scan-location [data-piece]'); ok(await kept2.count() === 1 && flat(await kept2.innerText()).startsWith('Cond Meter S/N CM-2 Test device'), 'the card of a location says it at the piece', (await kept2.allInnerTexts()).map(flat).join(' | ')); ok(await look(kept2.locator('[data-condition]')) === YELLOW, 'and in its colour'); await page.screenshot({ path: shots + 'location.png' });

// ── A Viewer sees it and changes nothing ──
const viewer = await as('condviewer'), seen = view(viewer); await seen.open(meter); ok(flat(await seen.row('CM-1').innerText()).includes('Test device') && await viewer.locator('[data-set-condition]').count() === 0, 'a Viewer sees it and has no button', flat(await seen.row('CM-1').innerText()));
r = await apiPost(viewer, '/api/inventory/units/condition', { id: unitOf('CM-1'), conditionId: null }); ok(r.status() === 403 && kept().includes('CM-1='), 'and the server refuses it', String(r.status()));

// ── The filter of the inventory ──
await page.goto('/Inventory'); ok(flat(await chip.innerText()) === 'With a condition 1', 'the filter of the inventory counts one item', flat(await chip.innerText())); await Promise.all([page.waitForNavigation(), chip.click()]); await settled(page); const items = page.locator('#inv-tbody tr:visible'); ok(await until(async () => await items.count() === 1) && flat(await items.innerText()).includes('Cond Meter'), '"With a condition" leaves the items with such a piece', (await items.allInnerTexts()).map(flat).join(' | ')); await page.screenshot({ path: shots + 'inventory.png' });

// ── The report: a column, the filter, print and file; the lost list ──
const rows = p => p.locator('#rpc-tbody tr:visible').allInnerTexts().then(all => all.map(flat)), file = async p => { const [got] = await Promise.all([p.waitForEvent('download'), p.click('a[href*="handler=Export"]')]); return readFileSync(await got.path(), 'utf8').replace(/^\ufeff/, '').trimEnd().split('\n'); };
const filter = async (p, label) => { await p.selectOption('.il-rep-form select[name=condition]', { label }); await Promise.all([p.waitForNavigation(), p.click('.il-rep-form button[type=submit]')]); await settled(p); };
await page.goto('/Reports'); await save('.page-sidenav a[href="/Reports?tab=pieces"]'); await settled(page); ok(flat(await page.innerText('#pieces-table thead')) === 'Item SKU Serial number Location Status Condition With' && (await rows(page)).length === 4, 'the report is there now, with the column', flat(await page.innerText('#pieces-table thead')));
await filter(page, 'With a condition'); ok((await rows(page)).length === 2, 'its filter: with a condition', (await rows(page)).join(' | ')); await page.screenshot({ path: shots + 'report.png' });
await filter(page, 'Without a condition'); ok((await rows(page)).length === 2 && (await rows(page))[0].includes('CM-3') && (await rows(page))[1].includes('CP-1'), 'without one', (await rows(page)).join(' | '));
await filter(page, 'Test device'); ok((await rows(page)).length === 2 && (await rows(page))[0].includes('CM-1 Cond Shelf Checked out Test device Anna'), 'and with this one', (await rows(page)).join(' | ')); ok(await look(page.locator('#rpc-tbody tr:visible [data-condition]').first()) === YELLOW, 'the report has the colour');
await page.emulateMedia({ media: 'print' }); ok((await rows(page)).length === 2 && !await page.locator('.il-rep-form').isVisible(), 'printed are the same'); await page.emulateMedia({ media: null });
let lines = await file(page); ok(lines[0] === 'Item,SKU,SerialNumber,Location,Status,Person,Client,Machine,CheckPlace,Condition' && lines.length === 3 && lines[1] === 'Cond Meter,CND-1,CM-1,Cond Shelf,Checked out,Anna,,,,Test device', 'and so has the file, with the condition last', lines.join(' | '));
r = await apiPost(page, '/api/inventory/lost', { recordId: db('select Id from CheckoutRecords where UnitId=?', unitOf('CM-1'))[0].Id }); ok(r.ok(), 'the piece is lost', r.ok() ? '' : await r.text());
await page.goto('/Reports?tab=lost'); await settled(page); ok(flat(await page.locator('#rlost-tbody tr', { hasText: 'CM-1' }).innerText()).includes('Test device'), 'the lost list has it too', flat(await page.innerText('#rlost-tbody'))); const lost = page.locator('#rlost-tbody tr', { hasText: 'CM-1' }).locator('.il-condition'); ok(await look(lost) === YELLOW, 'and in its colour', await look(lost));
await page.emulateMedia({ media: 'print' }); ok(await lost.locator('.badge').evaluate(el => { const its = getComputedStyle(el), line = getComputedStyle(el.parentElement); return its.borderTopWidth === '0px' && its.backgroundColor === 'rgba(0, 0, 0, 0)' && its.font === line.font && its.color === line.color; }), 'on paper it is the word alone, as before'); await page.emulateMedia({ media: null }); await page.screenshot({ path: shots + 'lost.png' });
lines = await file(page); ok(lines[0].endsWith(',Condition') && lines[1].endsWith(',Test device'), 'and its file', lines.join(' | '));

// ── In German on a phone, with the longest name ──
const LONG = 'Zur Reparatur beim Hersteller <b>eingeschickt</b> und noch nicht zurück, siehe Donaudampfschifffahrt'; ok(LONG.length <= 100, 'a long name', String(LONG.length)); await create(LONG);
const german = await browser.newContext({ baseURL: `http://localhost:${port}`, locale: 'de-DE', viewport: { width: 390, height: 844 }, storageState: await page.context().storageState() }); await watchCalls(german); await holds(german); const p = watch(await german.newPage());
// Each window scrolls by itself, so the document says nothing of what is too wide in it: every part of it is looked at
const wide = where => p.evaluate(where => [...document.querySelectorAll(`${where}, ${where} *`)].filter(el => { const r = el.getBoundingClientRect(); return r.width > 0 && (r.left < 0 || r.right > innerWidth + 0.5); }).map(el => `${el.tagName} ${el.className}`).join(' | '), where);
const g = windowOf(p); await g.open(); await g.scan('CM-2'); await g.card.locator('[data-set-condition]').click(); ok(flat(await g.card.locator('[data-set-condition]').innerText()) === 'Zustand ändern' && await names(p) === `Broken|Test device|${LONG}|Kein Zustand`, 'German: what there is to choose, the name without markup', await names(p));
ok(await wide('#reusable-actions') === '', 'nothing of it is wider than the phone', await wide('#reusable-actions')); await p.screenshot({ path: shots + 'phone-open-de.png' });
await p.locator('.il-conditions [data-set]', { hasText: 'Reparatur' }).click(); await settled(p); ok(await until(async () => await g.card.locator('[data-condition]').innerText() === LONG) && await wide('#reusable-actions') === '', 'nor is the card with it', await wide('#reusable-actions')); await p.screenshot({ path: shots + 'phone-card-de.png' });
const d = edit(p); await d.open(meter); await d.row('CM-2').locator('[data-set-condition]').click(); ok(await wide('#edit-units-block') === '', 'nor the rows of the edit window', await wide('#edit-units-block')); await d.row('CM-2').scrollIntoViewIfNeeded(); await p.screenshot({ path: shots + 'phone-edit-de.png' });
await p.goto('/Reports?tab=pieces'); await filter(p, 'Mit Zustand'); ok((await rows(p)).some(text => text.includes(LONG)) && await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'German: the report, not wider than the phone', (await rows(p)).join(' | ')); await p.screenshot({ path: shots + 'phone-report-de.png', fullPage: true });
await p.goto('/Settings?tab=conditions'); ok(flat(await p.innerText('#conds-tbody')).includes(LONG) && await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'German: the tab, not wider than the phone'); ok(await wide('#conds-tbody') === '', 'and its buttons are there without scrolling', await wide('#conds-tbody')); await p.screenshot({ path: shots + 'phone-settings-de.png', fullPage: true });
const small = form => p.locator(`#${form}Swatches button`).evaluateAll(all => all.filter(b => { const r = b.getBoundingClientRect(); return r.width < 44 || r.height < 44; }).length); const opens = shown(p, 'addConditionModal'); await p.click('[data-bs-target="#addConditionModal"]'); await opens;
ok(await chosen(p, 'addCondition') === 'Automatisch, nach dem Namen' && (await p.locator('#addConditionSwatches button').evaluateAll(all => all.slice(1).map(b => b.title).join())) === 'Blau,Grün,Rot,Gelb,Orange,Violett,Pink,Hellblau,Türkis,Grau,Schwarz', 'German: the first choice and the names of the colours', await chosen(p, 'addCondition')); ok(await wide('#addConditionModal .modal-content') === '' && await small('addCondition') === 0, 'the window is not wider than the phone, and each colour can be hit with a finger', await wide('#addConditionModal .modal-content')); await picture(p, 'phone-add-de');
await change(p, LONG); await p.click('#editConditionSwatches [title="Türkis"]'); ok(await chosen(p, 'editCondition') === 'Türkis' && await wide('#editConditionModal .modal-content') === '' && await small('editCondition') === 0, 'nor is the one to change one', await wide('#editConditionModal .modal-content')); await picture(p, 'phone-change-de'); await Promise.all([p.waitForNavigation(), p.click('#editConditionModal button[type=submit]')]);
ok(await look(rowOf(p, LONG)) === 'rgb(32, 201, 151) rgb(33, 37, 41)', 'German: stored on the phone', await look(rowOf(p, LONG))); await g.open(); await g.scan('CM-2'); ok(await look(g.card.locator('[data-condition]')) === 'rgb(32, 201, 151) rgb(33, 37, 41)', 'and the card on the phone has it'); await p.screenshot({ path: shots + 'phone-card-colour-de.png' });

// ── Renamed and deleted ──
await page.goto('/Settings?tab=conditions'); const there = shown(page, 'editConditionModal'); await page.click('.js-edit-condition[data-name="Test device"]'); await there; ok(await page.inputValue('#editConditionName') === 'Test device', 'the window to rename one has its name'); await page.fill('#editConditionName', 'Demo'); await page.click('#editConditionSwatches [title="Automatic, from the name"]'); await save('#editConditionModal button[type=submit]'); ok(colours().includes('Demo= ') || colours().endsWith('Demo='), 'and back to the colour of its name', colours());
ok(kept().startsWith('CM-1=Demo'), 'renamed, also at its piece', kept()); // The lost one is written off: it has left the stock, but the report still shows its condition
r = await apiPost(page, '/api/inventory/writeoff', { recordId: db('select Id from CheckoutRecords where UnitId=? and IsLost=1', unitOf('CM-1'))[0].Id }); ok(r.ok(), 'the lost piece is written off', r.ok() ? '' : await r.text());
await page.goto('/Reports?tab=lost&show=writtenoff'); await settled(page); ok(flat(await page.locator('#rlost-tbody tr', { hasText: 'CM-1' }).innerText()).includes('Demo'), 'the written-off list has its condition', flat(await page.innerText('#rlost-tbody')));
await page.goto('/Settings?tab=conditions'); ok(flat(await page.locator('#conds-tbody tr', { hasText: 'Demo' }).innerText()) === 'Demo 0', 'the settings count what is there', flat(await page.innerText('#conds-tbody')));
page.removeAllListeners('dialog'); page.once('dialog', d => { asked.push(d.message()); return d.dismiss(); }); asked.length = 0; await page.click('form[data-name="Demo"] button'); page.on('dialog', d => { asked.push(d.message()); return d.accept(); });
ok(asked.join() === "Delete condition 'Demo'? 1 removed or written-off piece has it and loses it, also in the reports." && kept().includes('CM-1=Demo'), 'before it is deleted, it says that a written-off piece loses it', asked.join());
r = await apiPost(page, '/api/inventory/units/condition', { id: unitOf('CP-1'), conditionId: db("select Id from Conditions where Name='Demo'")[0].Id }); ok(r.ok(), 'one that is there gets it', r.ok() ? '' : await r.text()); await page.goto('/Settings?tab=conditions');
asked.length = 0; await save('form[data-name="Demo"] button'); ok(asked.join() === "Delete condition 'Demo'? 1 piece has it and will have no condition. Nothing else about it changes. 1 removed or written-off piece has it and loses it, also in the reports.", 'and how many have it', asked.join());
ok(!kept().includes('CM-1') && !kept().includes('CP-1') && db('select count(*) n from ItemUnits where InventoryItemId=?', meter)[0].n === 3, 'deleted: the piece stays, without a condition', kept());
for (const name of [LONG, 'Broken']) { await page.goto('/Settings?tab=conditions'); asked.length = 0; await save(`form[data-name="${name}"] button`); } ok(asked.join() === "Delete condition 'Broken'? No piece has it.", 'or that no piece has it', asked.join());
await w.open(); await w.scan('CM-2'); await none(page, 'again: the card is as at first'); await page.goto('/Reports'); ok(await page.locator('a[href*="tab=pieces"]').count() === 0, 'and the report is gone');
ok(errors.length === 0, 'no script errors', errors.join(' | ')); summary(); await browser.close();
