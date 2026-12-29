// t-boxes.mjs <port>: a location in another one (#23), a box on a shelf, in Settings > Locations: the window offers what fits, the
// items of the box show the new shelf without being changed, circles are refused with their text, and a shelf is deleted with
// its boxes only after a question that counts them. The question also counts the open prepared orders (#454) that stand there.
import { open, ok, summary, watchCalls, settled, out, WAIT_MS } from './lib.mjs'; import { openDb } from './db.mjs';
const port = +process.argv[2], shots = out(port);
const db = (sql, ...a) => { const d = openDb(new URL(`./.data/${port}/inventory-dev.db`, import.meta.url).pathname);
  try { return d.prepare(sql).all(...a); } finally { d.close(); } };
const names = ['Box Workshop', 'Box Shelf A', 'Box 7', 'Box 7 <b>Small</b>', 'Box Returns'], [workshop, shelf, box, small, returns] = names;
for (const name of names) db('insert into Locations (Name) values (?)', name);
const loc = name => db('select Id from Locations where Name=?', name)[0]?.Id;
db('insert into CheckPlaces (LocationId) values (?)', loc(returns));
db(`insert into InventoryItems (Name, SKU, ItemType, Quantity, MinimumQuantity, CheckedOutCount, LostCount, OutForMaintenanceCount, Location, LocationRequired, IsPublic, IsMetadataMatched, CreatedByUserId, CreatedAt, UpdatedAt)
  values ('Box Drill', 'BOX-1', 1, 3, 0, 0, 0, 0, ?, 0, 0, 0, 1, '2026-01-01 00:00:00', '2026-01-01 00:00:00')`, box);
const item = () => JSON.stringify(db("select * from InventoryItems where SKU='BOX-1'")[0]), untouched = item();
const isIn = name => db('select p.Name n from Locations l left join Locations p on p.Id=l.ParentId where l.Name=?', name)[0]?.n;

const { browser, context, page } = await open(port, { locale: 'en-US', onContext: watchCalls });
const errors = [], asked = []; let accept = true;
const watch = p => { p.on('pageerror', e => errors.push(e.message)); p.on('dialog', d => { asked.push(d.message()); return accept ? d.accept() : d.dismiss(); }); return p; }; watch(page);
// The list with every location on one page
const list = async p => { await p.goto('/Settings?tab=locations'); await p.evaluate(() => pgSz('locs-pg', 100)); };
const row = (p, name) => p.locator('#locs-tbody tr', { has: p.locator(`[data-check-place="${loc(name)}"]`) });
const submit = (p, button) => Promise.all([p.waitForNavigation(), button.click()]);
const message = p => p.locator('main .alert').first().innerText();
const putWindow = async (p, name) => { await row(p, name).locator('button[data-above]').click(); await p.locator('#putLocationModal.show').waitFor({ timeout: WAIT_MS }); };
const put = async (p, name, into) => { await putWindow(p, name); await p.selectOption('#putLocParent', { label: into }); await submit(p, p.locator('#putLocationModal button[type=submit]')); };
const offered = async p => (await p.locator('#putLocParent option').allInnerTexts()).filter(o => o.startsWith('Not') || names.includes(o)).join();
const chosen = p => p.locator('#putLocParent option:checked').innerText();
const closed = async p => { await p.locator('#putLocationModal .btn-close').click(); await p.locator('#putLocationModal').waitFor({ state: 'hidden' }); };

// A page of somebody else, opened before anything is in another location
const old = watch(await context.newPage()); await list(old);

await list(page);
await putWindow(page, box);
ok(await page.inputValue('#putLocName') === box && await chosen(page) === 'Not in another location', 'the window names the location, which is in no other one');
ok(await offered(page) === ['Not in another location', small, shelf, workshop].join(), 'it offers the others by name, without itself and the check place', await offered(page));
await page.screenshot({ path: shots + 'window.png' }); await closed(page);
await put(page, box, shelf);
ok(isIn(box) === shelf && (await message(page)).includes(`${box} moved to ${shelf}.`), 'Box 7 is on Shelf A', await message(page));
await list(page); await put(page, small, box); await list(page); await put(page, shelf, workshop); await list(page);
const says = async (p, name) => (await row(p, name).locator('small').allInnerTexts()).join(' | ');
ok(await says(page, small) === `on ${box}, on ${shelf}, on ${workshop}` && await says(page, shelf) === `on ${workshop} | 1 other location here`, 'the list says where each one is and what is in it', [await says(page, small), await says(page, shelf)]);
ok(!await page.locator('#locs-tbody b').count(), 'a name is only text');
await page.screenshot({ path: shots + 'list.png', fullPage: true });
await putWindow(page, shelf);
ok(await offered(page) === ['Not in another location', workshop].join() && await chosen(page) === workshop, 'the window leaves out what is in the box on the shelf, too, and the present place is chosen', await offered(page));
await closed(page);

// The item in the box
await page.goto('/Inventory?q=BOX-1'); await settled(page);
const place = `${box}, on ${shelf}, on ${workshop}`;
ok((await page.locator('tr[data-item-id]', { hasText: 'Box Drill' }).innerText()).replace(/\s+/g, ' ').includes(place), 'the item shows the box and the places above it');
ok(item() === untouched, 'the item itself is not changed', item());

// Circles
const circle = `'${shelf}' cannot be put into '${box}', because '${box}' is inside '${shelf}'.`;
await put(old, shelf, box);
ok((await message(old)).includes(circle) && isIn(shelf) === workshop, 'a page opened before: the shelf is not put into its box', await message(old));
await list(page); await row(page, shelf).locator('button[onclick^=openRename]').click(); await page.locator('#renameLocationModal.show').waitFor({ timeout: WAIT_MS });
await page.fill('#renameLocTo', box); ok(await page.innerText('#renameLocSubmit') === 'Merge', 'the name of the box puts both together');
await submit(page, page.locator('#renameLocSubmit'));
ok((await message(page)).includes(`'${shelf}' and '${box}' cannot be put together, because '${box}' is inside '${shelf}'.`) && loc(shelf) && loc(box), 'the shelf is not put together with its box', await message(page));

// Deleting the shelf
await list(page); accept = false; asked.length = 0;
const remove = p => row(p, shelf).locator('form button[type=submit]');
// A form that goes out marks itself at once (server/browser/pwa.ts) and is sent when /health has answered, so the database alone says nothing yet
const sent = []; page.on('request', r => { if (r.method() === 'POST') sent.push(r.url()); });
await remove(page).click();
const onItsWay = await row(page, shelf).locator('form').evaluate(f => !!f.pwaBusy); if (!onItsWay) await settled(page);
ok(asked.join() === `Delete location '${shelf}'? 1 location in it is then nowhere. Its printed label stops working.`, 'the question counts the locations in it', asked.join());
ok(!onItsWay && !sent.length && loc(shelf) && isIn(box) === shelf, 'Cancel keeps it: no form is sent', [onItsWay, sent]);
accept = true; await submit(page, remove(page));
ok(!loc(shelf) && isIn(box) === null && isIn(small) === box && item() === untouched, 'OK leaves the box in no other location, with everything in it', await message(page));

// Taken out by hand
await list(page); await put(page, small, 'Not in another location');
ok(isIn(small) === null && (await message(page)).includes(`'${small}' is no longer in another location.`), 'a box is taken out', await message(page));

// Prepared orders that stand in the workshop, one of them ended
for (const ended of [null, null, '2026-12-01 08:00:00']) db("insert into PreparedOrders (ForName, LocationId, ReviewOn, CreatedAt, CreatedBy, EndedAt) values ('Miller', ?, '2099-01-01', '2026-12-01 08:00:00', 'x', ?)", loc(workshop), ended);
await list(page); accept = false; asked.length = 0;
await row(page, workshop).locator('form button[type=submit]').click(); if (!await row(page, workshop).locator('form').evaluate(f => !!f.pwaBusy)) await settled(page);
ok(asked.join() === `Delete location '${workshop}'? 2 open prepared orders there then have no location. Its printed label stops working.` && loc(workshop), 'the question counts the open prepared orders there', asked.join());
accept = true; await submit(page, row(page, workshop).locator('form button[type=submit]'));
ok(!loc(workshop) && db('select LocationId from PreparedOrders where LocationId is not null').length === 0, 'the orders then stand nowhere', await message(page));

// On a phone, in German, on a shelf with a long name in one word
const long = 'Box ' + 'Lagerplatz'.repeat(9); db('insert into Locations (Name) values (?)', long);
db('update Locations set ParentId=? where Id=?', loc(long), loc(box));
const phone = await browser.newContext({ baseURL: `http://localhost:${port}`, storageState: await context.storageState(), viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, locale: 'de-DE' });
await watchCalls(phone); const hand = watch(await phone.newPage()); await list(hand);
ok(await says(hand, box) === `in ${long}`, 'German: where it is', await says(hand, box));
// Measured against the 390 px: with isMobile the page itself grows with what is too wide, and a window never widens it
const outside = (p, selector) => p.locator(selector).evaluateAll(all => all.filter(e => e.checkVisibility()).map(e => [e, e.getBoundingClientRect()])
  .filter(([, r]) => !r.width || r.left < 0 || r.right > 390).map(([e, r]) => `${e.tagName} ${e.id || e.title || e.className} ${Math.round(r.left)}-${Math.round(r.right)}`));
const rows = await outside(hand, '#locs-tbody :is(tr, td, small, button, a, input[type=checkbox])'), first = row(hand, long);
ok(!rows.length && await first.locator('.il-set-acts :is(button, a)').filter({ visible: true }).count() === 5 && await first.locator('small', { hasText: '1 weiterer Lagerort hier' }).isVisible(),
  'phone: a row has its five buttons and the number of locations in it, without scrolling sideways', rows);
await hand.screenshot({ path: shots + 'phone.png' });
await putWindow(hand, box); await hand.screenshot({ path: shots + 'phone-window.png' });
const parts = await outside(hand, '#putLocationModal :is(.modal-content, .modal-title, .modal-body, .modal-footer, label, .form-control, .form-select, button)');
ok(!parts.length && await hand.locator('#putLocationModal .modal-content').isVisible() && await chosen(hand) === long, 'phone: the window fits, the present place is chosen', parts);
await hand.selectOption('#putLocParent', ''); await submit(hand, hand.locator('#putLocationModal button[type=submit]'));
ok(isIn(box) === null && (await message(hand)).includes(`„${box}“ liegt in keinem anderen Lagerort mehr.`), 'phone: taken out', await message(hand));

const log = db("select Details d from ActivityLogs where Action='LocationMoved' order by Id").map(r => r.d);
ok(log.length === 5 && log[0] === `Location '${box}' with 1 item moved from 'none' to '${shelf}'`, 'one line of the log for each move, none for a refusal', log);
ok(!errors.length, 'no script errors', errors.join(' | ')); summary(); await browser.close();
