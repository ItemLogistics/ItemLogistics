// t-check.mjs <port>: the check place (#9) from the switch in Settings to the release, in English and German. A location becomes a
// check place after its item got another place; two of three pieces come back into check from the list of the Terminal, one of five
// from the card; the item window, the dashboard and the report say "In check"; one piece is released with the button, one by
// scanning a shelf; with two holders the card leads into the list, which asks whose piece it is. A viewer sees it and may do nothing.
import { open, ok, summary, until, settled, watchCalls, addUsers, apiPost, out, PASS } from './lib.mjs'; import { DatabaseSync } from 'node:sqlite';
const port = +process.argv[2], shots = out(port), base = `http://localhost:${port}`;
const db = (sql, ...a) => { const d = new DatabaseSync(new URL(`./.data/${port}/inventory-dev.db`, import.meta.url).pathname, { timeout: 20000 });
  try { return d.prepare(sql).all(...a); } finally { d.close(); } };
const code = id => 'LOC' + String(id).padStart(5, '0');
for (const name of ['Returns', 'Check Shelf', 'Other Shelf']) db('insert into Locations (Name) values (?)', name);
const loc = name => db('select Id from Locations where Name=?', name)[0].Id;
const [returns, shelf, other] = ['Returns', 'Check Shelf', 'Other Shelf'].map(loc);
const add = (name, sku, quantity, place) => {
  db(`insert into InventoryItems (Name, SKU, ItemType, Quantity, MinimumQuantity, CheckedOutCount, LostCount, OutForMaintenanceCount, Location, LocationRequired, IsPublic, IsMetadataMatched, CreatedByUserId, CreatedAt, UpdatedAt)
    values (?, ?, 1, ?, 0, 0, 0, 0, ?, 0, 0, 0, 1, '2026-01-01 00:00:00', '2026-01-01 00:00:00')`, name, sku, quantity, place);
  return db('select Id from InventoryItems where SKU=?', sku)[0].Id;
};
const drill = add('Check Drill', 'CHK-1', 3, 'Check Shelf'), saw = add('Check Saw', 'CHK-2', 5, 'Check Shelf'), lamp = add('Check Lamp', 'CHK-3', 4, 'Check Shelf');
const level = add('Check Level', 'CHK-4', 1, 'Returns');
const place = id => db('select Location l from InventoryItems where Id=?', id)[0].l;
// What is out: "Anna 1", or "@Returns 2" while it is in check there
const held = id => db(`select r.CheckedOutBy w, sum(r.Quantity) q, l.Name n, m.CheckoutRecordId c from CheckoutRecords r left join CheckRecords m on m.CheckoutRecordId=r.Id
  left join Locations l on l.Id=m.LocationId where r.InventoryItemId=? and r.CheckedInAt is null group by r.CheckedOutBy order by r.CheckedOutBy`, id)
  .map(r => `${r.c === null ? r.w : '@' + r.n} ${r.q}`).join(', ');

const { browser, page } = await open(port, { locale: 'en-US', onContext: watchCalls });
const errors = [], watch = p => { p.on('pageerror', e => errors.push(e.message)); return p; }; watch(page);
ok((await addUsers(page, [['vic', 'Viewer']]))[0].includes('success='), 'a viewer is there');
const signed = async (name, locale) => {
  const context = await browser.newContext({ baseURL: base, locale }); await watchCalls(context);
  const p = watch(await context.newPage()); await p.goto('/Auth/Login');
  await p.locator('input[type=text],input:not([type])').first().fill(name); await p.locator('input[type=password]').first().fill(PASS);
  await Promise.all([p.waitForNavigation(), p.locator('input[type=password]').first().press('Enter')]);
  return p;
};

// Settings: the switch
await page.goto('/Settings?tab=locations');
const toggle = id => page.locator(`[data-check-place="${id}"]`);
const row = page.locator('#locs-tbody tr').filter({ has: toggle(returns) });
ok((await row.locator('td').nth(1).innerText()).trim() === '1', 'the item with its place there is counted');
await toggle(returns).click(); await page.locator('#checkPlaceModal.show').waitFor();
ok((await page.innerText('#check-place-items')).trim() === 'Check Level', 'the window names the item that needs another place', await page.innerText('#check-place-why'));
await page.locator('#checkPlaceModal .btn-close').click(); await page.locator('#checkPlaceModal').waitFor({ state: 'hidden' });
ok(!await toggle(returns).isChecked() && !db('select * from CheckPlaces').length, 'closed: it stays an ordinary location');
await toggle(returns).click(); await page.locator('#checkPlaceModal.show').waitFor();
await page.selectOption('#check-place-to', { label: 'Check Shelf' }); await page.screenshot({ path: shots + 'switch.png' });
await Promise.all([page.waitForNavigation(), page.click('#check-place-save')]);
ok(await toggle(returns).isChecked() && place(level) === 'Check Shelf', 'a check place now, its item has the new place', place(level));

// Terminal
for (const [item, who, quantity] of [[drill, 'Anna', 2], [saw, 'Anna', 5], [lamp, 'Anna', 1], [lamp, 'Ben', 1]])
  ok((await apiPost(page, '/api/inventory/checkout', { itemId: item, checkedOutBy: who, clientId: null, quantity, notes: null, jobNumber: null })).ok(), `lent to ${who}`);
const scan = async (p, text) => { await p.fill('#term-search-input', text); await p.press('#term-search-input', 'Enter'); await settled(p); };
await page.goto('/Terminal');
await scan(page, code(returns)); ok((await page.innerText('#term-location-box')).includes('Nothing is in check here.'), 'the empty check place');
await scan(page, 'CHK-2'); await scan(page, code(returns));
const offer = page.locator('[data-check-offer]');
ok((await offer.innerText()).includes('Return from Anna, then into check') && !await page.locator('[data-move]').count(), 'the card names what it does', await offer.innerText());
ok(await page.inputValue('[data-check-qty]') === '1', 'one of her five pieces unless the number is changed');
await page.screenshot({ path: shots + 'card.png' });
await page.click('[data-check]'); await settled(page);
ok(await until(() => held(saw) === 'Anna 4, @Returns 1'), 'one is in check, four stay on loan', held(saw));
ok((await page.innerText('#term-alert')).includes('1 item is in check at Returns.'), 'said so', await page.innerText('#term-alert'));
ok((await page.innerText('#term-location-box')).includes('1 item is in check here:'), 'the list of the place is fresh');
// A scanner in "Scan several"
await page.click('#term-list-btn');
const type = async text => { await page.evaluate(() => document.activeElement?.blur()); await page.keyboard.type(text); await page.keyboard.press('Enter'); await settled(page); };
await type('CHK-1'); await type('CHK-1'); await type(code(returns));
const box = page.locator('#term-list-box');
ok((await box.locator('[data-meaning]').innerText()) === 'Return from Anna, then into check', 'the list says it too');
ok((await box.locator('[data-act=whose]').allInnerTexts()).some(t => t.includes('From the shelf into check')), 'the shelf is the other choice');
// The shelf chosen is forgotten when the list goes somewhere else in between
const says = text => box.locator('[data-meaning]', { hasText: text }).waitFor();
await box.locator('[data-act=whose]', { hasText: 'From the shelf into check' }).click(); await says('Only 1 available. Cannot check out 2.');
await box.locator('[data-act=unplace]').click(); await says('Return from Anna'); await type(code(returns)); await says('Return from Anna, then into check');
ok(await box.locator('[data-act=whose][aria-pressed=true]').innerText().then(t => t.includes('Anna')), 'another target in between: Anna is meant again, not the shelf');
ok((await box.locator('[data-act=send]').innerText()).trim() === 'Put 2 into check at Returns', 'the button', await box.locator('[data-act=send]').innerText());
await box.locator('[data-act=send]').click(); await settled(page);
ok(await until(() => held(drill) === '@Returns 2'), 'both are in check, the loan is over', held(drill));
// Two people have one each: the card leads into the list
await page.click('#term-list-btn');
await scan(page, 'CHK-3'); await scan(page, code(returns));
ok(await offer.locator('[data-check]').count() === 0, 'two holders: no button that would guess', await offer.innerText());
await page.click('[data-choose]'); await settled(page);
await box.locator('[data-act=whose]').first().waitFor();
ok((await box.locator('[data-meaning]').innerText()) === 'Which pieces are meant?', 'the list asks');
await box.locator('[data-act=whose]', { hasText: 'Ben' }).click(); await page.screenshot({ path: shots + 'list.png' });
await box.locator('[data-act=send]').click(); await settled(page);
ok(await until(() => held(lamp) === 'Anna 1, @Returns 1'), 'the chosen one is in check', held(lamp));
await page.click('#term-list-btn');

// What the pages say
await page.goto('/'); ok((await page.locator('.il-sums a', { hasText: 'Checked Out' }).innerText()).includes('In check: 4'), 'dashboard');
ok(!(await page.locator('#todo ul').filter({ has: page.locator('[data-note]') }).allInnerTexts()).join().includes('In check') && !(await page.locator('#co-rows').innerText()).includes('In check') && await page.locator('#todo [data-check]').count() > 0, 'the dashboard lists people only among the checkouts, and what is in check in a group of its own');
await page.goto('/Reports?tab=checkout');
const reported = page.locator('#checkout-table tr', { hasText: 'Check Drill' });
ok((await reported.innerText()).includes('In check: Returns') && (await reported.locator('td').last().innerText()).trim() === '-', 'the report: in check, no days', await reported.innerText());
const lent = db(`select sum(r.Quantity) q, count(*) n from CheckoutRecords r where r.CheckedInAt is null and r.IsLost = 0 and r.Id not in (select CheckoutRecordId from CheckRecords)`)[0];
const headline = (await page.innerText('main')).replace(/\s+/g, ' ');
ok(headline.includes(`${lent.q} pieces currently checked out (checkouts: ${lent.n}). In check: 4`), 'the headline counts people and check places apart', JSON.stringify(lent));
const file = await (await page.request.get('/Reports?handler=ExportCheckoutsCsv&tab=checkout')).text();
ok(/^,,Check Drill,CHK-1,2,In check,/m.test(file), 'the file: nobody has it', file.split('\n').find(l => l.includes('CHK-1')));
for (const tab of ['stock', 'inventory']) {
  await page.goto('/Reports?tab=' + tab); const line = (await page.locator('main tbody tr', { hasText: 'Check Drill' }).innerText()).replace(/\s+/g, ' ');
  ok(/ 3 1 In check: 2 - - /.test(line + ' '), tab + ': in check, not out', line);
}
await page.goto('/Inventory?q=CHK-1'); ok(/ In check\s*$/.test((await page.locator('#inv-tbody tr').innerText()).replace(/\s+/g, ' ')), 'the item list', await page.locator('#inv-tbody tr').innerText());
const openItem = async (p, id) => { await p.goto('/Inventory?open=' + id); await p.locator('#modal-content').waitFor(); await settled(p); };
await openItem(page, drill);
ok((await page.locator('#stat-check-col').innerText()).split(/\s*\n\s*/).join(': ') === 'In check: 2' && await page.innerText('#modal-stat-out') === '0' && await page.innerText('#modal-stat-available') === '1',
  'the item window: in check, not out, not available');
await page.screenshot({ path: shots + 'item.png' });
await page.click('#btn-switch-edit'); await page.locator('#edit-quantity-help').waitFor(); await settled(page);
ok((await page.innerText('#edit-quantity-help')) === '0 checked out · 0 lost · 1 available · In check: 2' && (await page.innerText('#edit-type-display')).includes('(In check: 2)'),
  'the edit view has the same numbers', await page.innerText('#edit-quantity-help'));

// German, and the release with the button of one hand-in
const german = await signed('testadmin', 'de-DE');
await openItem(german, saw);
const entry = german.locator('#active-checkouts-list > div', { hasText: 'In Prüfung: Returns' });
ok(await entry.count() === 1 && (await german.locator('#stat-check-col').innerText()).split(/\s*\n\s*/).join(': ') === 'In Prüfung: 1', 'German: the item window');
await german.screenshot({ path: shots + 'item-de.png' });
await entry.getByRole('button', { name: 'OK, zurück ins Lager' }).click(); const said = await settled(german, { text: '#modal-alert' });
ok(await until(() => held(saw) === 'Anna 4') && said.includes('Wieder auf Lager.'), 'released with the button', said);
await german.goto('/Reports?tab=checkout');
ok((await german.locator('#checkout-table tr', { hasText: 'Check Drill' }).innerText()).includes('In Prüfung: Returns') && (await german.innerText('main')).includes('In Prüfung: 3'), 'German: the report');
await german.goto('/Terminal'); await scan(german, code(returns));
ok((await german.innerText('#term-location-box')).includes('2 Artikel sind hier in Prüfung:') && (await german.innerText('#term-location-box')).includes('Prüfplatz'), 'German: the card of the check place');
await scan(german, 'CHK-1'); ok((await german.innerText('#term-stats')).includes('In Prüfung: 2'), 'German: the Terminal');
// Released by a scan of a shelf: the usual place stays
await scan(german, code(other));
ok((await german.innerText('[data-check]')).trim() === 'Prüfung beendet. Der feste Platz bleibt Check Shelf', 'German: a shelf offers the release', await german.innerText('[data-check]'));
await german.click('[data-check]'); await settled(german);
ok(await until(() => held(drill) === '@Returns 1') && place(drill) === 'Check Shelf', 'one is back in stock, its place is the same', held(drill));
const told = db("select Payload p from Notifications where Kind='notice' and Name in ('checkin','batch','checkout')").map(r => JSON.parse(r.p)).flatMap(p => p.pushes ?? [p]);
ok(told.filter(p => p.check === 'Returns').length === 3 && told.filter(p => p.out === false || p.check).length === 3, 'one message for each return into check, none for a release', told.length);

// The scan window, and an ordinary location again
await page.goto('/Inventory'); await page.evaluate(() => openScannerModal()); await page.locator('#modal-manual-sku').waitFor();
const scanWindow = async (p, text) => { await p.fill('#modal-manual-sku', text); await p.press('#modal-manual-sku', 'Enter'); await settled(p); };
await scanWindow(page, 'CHK-1'); ok((await page.innerText('#item-stats')).includes('In check: 1') && (await page.innerText('#checkout-list')).includes('In check: Returns'), 'the scan window');
add('Check Clamp', 'CHK-5', 1, 'Returns');    // as an older release can have left it
await page.goto('/Settings?tab=locations'); ok((await row.locator('td').nth(1).innerText()).trim() === '1', 'an item with its place at a check place is counted, so it is noticed');
await toggle(returns).click(); await settled(page);
ok(await toggle(returns).isChecked() && (await page.innerText('#check-place-note')).includes("Items are still in check at 'Returns'. Release them first."), 'not switched off while something is in check');

// A viewer sees it and must not
const viewer = await signed('vic', 'en-US');
await openItem(viewer, drill);
ok((await viewer.innerText('#active-checkouts-list')).includes('In check: Returns') && !await viewer.locator('#active-checkouts-list button').count(), 'viewer: what is in check, without a button');
await viewer.goto('/'); ok((await viewer.locator('.il-sums a', { hasText: 'Checked Out' }).innerText()).includes('In check: 2'), 'viewer: the dashboard');
const before = held(drill), record = db('select r.Id from CheckoutRecords r join CheckRecords m on m.CheckoutRecordId=r.Id where r.CheckedInAt is null and r.InventoryItemId=?', drill)[0].Id;
const list = { requestId: 'viewer-1', rows: [{ itemId: drill, quantity: 1, recordId: null, moveAll: false }], locationId: shelf, to: null, clientId: null, jobNumber: null };
ok((await apiPost(viewer, '/api/scan/move', list)).status() === 403 && (await apiPost(viewer, '/api/scan/move', { ...list, requestId: 'viewer-2', locationId: returns })).status() === 403, 'viewer: no list');
ok((await apiPost(viewer, '/api/inventory/checkin', { recordId: record, notes: null })).status() === 403 && held(drill) === before, 'viewer: no release');
const refused = await viewer.evaluate(async id => { const r = await fetch('/Settings?handler=SetCheckPlace', { method: 'POST', body: new URLSearchParams({ id, on: 'false' }) }); return r.status; }, String(returns));
ok(refused === 403 && db('select * from CheckPlaces').length === 1, 'viewer: no switch', refused);
const sees = await viewer.evaluate(async c => (await (await fetch('/api/scan?code=' + c)).json()).location, code(returns));
ok(sees.check === true && sees.canMove === false && sees.contents.length === 2, 'viewer: the label says what is there, and that nothing may be moved');
ok(errors.length === 0, 'no script errors', errors.join(' | ')); summary(); await browser.close();
