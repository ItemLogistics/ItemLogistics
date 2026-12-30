// t-scan-views-review.mjs <port>: the scan view Review (#462), in the scan window and on the Terminal: what is in check, by check place, and one decision about it.
// When it is offered; good, not good and partly good, with a machine and the parts in it; what a scan, a label and a name do; two people at once, a place that was deleted
// while the entry was open; an answer that was lost, a server that is busy and a second press; Undo; more than are shown; a hand scanner in the note; the module switched
// off meanwhile; the keyboard alone; a phone in German with a camera, light and dark. What the server refuses: server/test/scan-review.test.ts.
import { dbFile, launch, ok, summary, until, settled } from './lib.mjs'; import { insertMany, openDb } from './db.mjs';
import { scanKeys } from './keys.mjs';
import { asCamera, begin, flat, keep, kept, key, label, AT } from './scan-view-pages.mjs';
const { errors, db, turn, add, shelf, check, browser, page, post, lend, as, window_, terminal } = await begin(+process.argv[2]);
turn(true); turn(true, 'machines');
const laptop = add('Rev Laptop', 'RV-1', 12), cable = add('Rev Cable', 'RV-2', 60), ram = add('Rev RAM', 'RV-3', 20), glue = add('Rev Glue', 'RV-4', 9, 0);
await page.goto('/'); const pieces = {}; for (const n of [1, 2, 3, 4, 5]) pieces['RL-' + n] = (await post('inventory/units/add', { itemId: laptop, serialNumber: 'RL-' + n })).id;
let nr = 0; const move = (rows, more) => post('scan/move', { requestId: `rev-${++nr}`, rows: rows.map(row => ({ quantity: 1, recordId: null, moveAll: false, ...row })), locationId: null, check: null, to: null, clientId: null, jobNumber: null, ...more });
const chips = []; for (const n of [1, 2, 3]) chips.push((await post('inventory/units/add', { itemId: ram, serialNumber: 'RR-' + n })).id);
await move(chips.map(unitId => ({ itemId: ram, unitId })), { intoUnitId: pieces['RL-1'] });
const place = name => db('select Id from Locations where Name=?', name)[0]?.Id;
const places = (...names) => { db('delete from CheckPlaces'); for (const name of names) { if (!place(name)) db('insert into Locations (Name) values (?)', name); db('insert into CheckPlaces (LocationId) values (?)', place(name)); } };
const mark = (name, at = null) => { db('insert into Conditions (Name, LocationId) values (?, ?)', name, at); return db('select Id from Conditions where Name=?', name)[0].Id; };
places('View Check', 'Rev Bench'); const broken = mark('Rev Defective', place('Rev Bench')), worn = mark('Rev Worn');
const hold = (itemId, more = {}, at = check) => move([{ itemId, ...more }], { locationId: at, check: true });
const sets = (sn, conditionId) => post('inventory/units/condition', { id: pieces[sn], conditionId });
/** Where a piece is: "check View Check", "Kim" or "" for the shelf */
const at = sn => { const r = db('select r.CheckedOutBy w, c.CheckoutRecordId c, l.Name n from CheckoutRecords r left join CheckRecords c on c.CheckoutRecordId=r.Id left join Locations l on l.Id=c.LocationId where r.UnitId=? and r.CheckedInAt is null and r.IsLost=0', pieces[sn])[0]; return !r ? '' : r.c ? 'check ' + (r.n ?? '-') : r.w; };
const has = sn => db('select c.Name n from ItemUnits u left join Conditions c on c.Id=u.ConditionId where u.Id=?', pieces[sn])[0].n;
const parts = () => db('select count(*) n from CheckoutRecords where InstalledInUnitId=? and CheckedInAt is null', pieces['RL-1'])[0].n;
const cables = () => db('select sum(r.Quantity) q from CheckoutRecords r join CheckRecords c on c.CheckoutRecordId=r.Id where r.InventoryItemId=? and r.CheckedInAt is null', cable)[0].q ?? 0;
const back = async () => { for (const { Id } of db('select Id from CheckoutRecords where InventoryItemId in (?, ?) and CheckedInAt is null', laptop, cable)) await post('inventory/checkin', { recordId: Id, notes: null }); db('update ItemUnits set ConditionId=null'); };
/** It waits since so many days, as the return before it */
const older = (sn, days) => { const [now] = db('select Id, CheckedOutAt a from CheckoutRecords where UnitId=? and CheckedInAt is null', pieces[sn]), then = new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 19).replace('T', ' ');
  db('update CheckoutRecords set CheckedInAt=? where UnitId=? and CheckedInAt=?', then, pieces[sn], now.a); db('update CheckoutRecords set CheckedOutAt=? where Id=?', then, now.Id); };

/** What this test asks of the view. A press right after an entry changed is ignored for 0.7 s, as the second one of a double tap */
const review = w => { const box = w.p.locator('.scan-review'), entry = text => box.locator('[data-entry]', { hasText: text }).first(), calm = () => w.p.evaluate(() => new Promise(next => setTimeout(next, 720)));
  return { box, entry, calm, open: box.locator('[data-open]'), texts: async () => flat(await box.innerText()), names: async () => (await box.locator('.scan-review-name .fw-semibold').allInnerTexts()).map(flat), groups: async () => (await box.locator('.scan-review-place').allInnerTexts()).map(flat),
    now: async () => await box.locator('[data-open]').count() ? flat(await box.locator('.is-open .fw-semibold').first().innerText()) : null, note: box.locator('#scan-review-note'), choose: (kind, text) => box.locator(`[data-choose=${kind}]`, { hasText: text }).click(),
    press: async what => { await calm(); await box.locator(`[data-do=${what}]`).click(); await settled(w.p); }, tap: async text => { await calm(); await entry(text).locator('.scan-review-name').click(); await settled(w.p); } }; };
const enter = async w => { await w.p.goto('/Inventory'); await keep(w.p, 'review'); await w.open(); };

// ── When it is offered ──
const staff = await as('viewstaff');
for (const w of [window_(staff), terminal(staff)]) {
  // Its place is kept until the server has answered: only then it is there or gone
  const answered = () => until(() => w.tile('review').evaluate(el => !el.classList.contains('invisible'))), tiles = async () => { await staff.goto('/Inventory'); await keep(staff, null); await w.open(); ok(await answered(), `${w.name}: the tiles know whether Review is there`); return w.tile('review').isVisible(); };
  db('delete from CheckPlaces'); ok(!await tiles() && await w.tile('everything').isVisible(), `${w.name}: without a check place and with nothing in check there is no tile`);
  places('View Check'); ok(await tiles(), `${w.name}: with a check place there is one`);
  await hold(laptop, { unitId: pieces['RL-5'] }); db('delete from CheckPlaces'); ok(await tiles(), `${w.name}: also while something is in check and no check place is left`); await back(); ok(!await tiles(), `${w.name}: and none once it is released`);
  await staff.route('**/api/scan/views', route => route.fulfill({ status: 500 })); ok(await tiles(), `${w.name}: when the server does not say, it is offered`); await staff.unroute('**/api/scan/views'); places('View Check', 'Rev Bench');
}

for (const w of [window_(staff), terminal(staff)]) {
  const { p, name } = w, is = (cond, what, detail) => ok(cond, `${name}: ${what}`, detail), r = review(w);
  const answers = async (body, times = 1) => { const seen = []; let left = times; await p.route('**/api/scan/review', async route => { seen.push(route.request().postDataJSON()); if (left-- > 0) await body(route); else await route.continue(); }); return { seen, over: () => p.unroute('**/api/scan/review') }; };
  await back(); await lend(laptop, 'Kim', { unitId: pieces['RL-1'] }); await hold(laptop, { unitId: pieces['RL-1'], recordId: db('select Id from CheckoutRecords where UnitId=? and CheckedInAt is null', pieces['RL-1'])[0].Id });
  await hold(laptop, { unitId: pieces['RL-2'] }); await hold(laptop, { unitId: pieces['RL-3'] }, place('Rev Bench')); await sets('RL-3', broken); await hold(cable, { quantity: 8 }); older('RL-1', 9); older('RL-2', 2);
  await p.goto('/Inventory'); await keep(p, null); await w.open(); await w.tile('review').click(); await settled(p); await r.entry('RL-1').waitFor();

  // ── The worklist ──
  is(await w.view() === 'review' && !await w.send.isVisible() && (await kept(p)).join() === 'review', 'it opens without a list, and is remembered');
  is((await r.texts()).startsWith('11 in check') && (await r.groups()).join() === 'View Check 10', 'all pieces, by check place', `${(await r.texts()).slice(0, 40)}; ${await r.groups()}`);
  is((await r.names()).slice(0, 3).join() === 'Rev Laptop (S/N RL-1),Rev Laptop (S/N RL-2),Rev Cable', 'the oldest first', (await r.names()).join());
  is(/9 days/.test(await r.entry('RL-1').innerText()) && /3 parts inside/.test(await r.entry('RL-1').innerText()) && /8 pieces/.test(await r.entry('Rev Cable').innerText()), 'since when, with how many parts, how many');
  is(await r.box.locator('details').evaluate(el => !el.open) && /Set aside with a condition 1/.test(await r.texts()) && await r.now() === null, 'what lies where its condition is kept is folded, and nothing is open'); await w.shot('review-list');

  // ── A scan opens, and decides nothing ──
  await w.scan('RL-1'); is(await r.now() === 'Rev Laptop (S/N RL-1)' && at('RL-1') === 'check View Check' && await r.box.locator('[data-top]').count() === 1, 'a scan brings its entry to the top, opened');
  is(/In check: View Check · since .* Usual place: View Shelf Return from Kim/.test(flat(await r.open.innerText())), 'with its places and who had it', flat(await r.open.innerText())); await w.shot('review-open');
  await w.scan('RL-1'); is(await r.now() === 'Rev Laptop (S/N RL-1)' && at('RL-1') === 'check View Check', 'scanned again it is still only open');
  await r.press('ok'); is(at('RL-1') === '' && parts() === 3 && (await w.said()).includes('Rev Laptop (S/N RL-1): Back in stock.') && await r.now() === null, 'a machine goes back with the parts in it', `${at('RL-1')} ${parts()} ${await w.said()}`);
  is(!(await r.names()).join().includes('RL-1') && (await r.texts()).startsWith('10 in check'), 'and is gone from the worklist', (await r.texts()).slice(0, 40));
  await r.calm(); await p.getByRole('button', { name: 'Undo' }).first().click(); await settled(p); await r.entry('RL-1').waitFor(); is(at('RL-1') === 'check View Check' && parts() === 3, 'Undo puts it back into check, with its parts', `${at('RL-1')} ${parts()}`);

  // ── A second press right after a decision ──
  await w.scan('RL-2'); await r.calm(); await r.open.locator('[data-do=ok]').dblclick(); await settled(p); is(at('RL-2') === '' && at('RL-1') === 'check View Check' && cables() === 8, 'a double press books only the one that was open', `${at('RL-1')} ${cables()}`);
  await hold(laptop, { unitId: pieces['RL-2'] }); older('RL-2', 2);
  // The next scan comes at once: it opens, whatever still becomes of the decision
  await w.scan('RL-2'); await r.calm(); await r.open.locator('[data-do=ok]').click(); await scanKeys(p, 'RL-1'); await settled(p); await until(async () => at('RL-2') === '' && await r.now() === 'Rev Laptop (S/N RL-1)');
  is(at('RL-2') === '' && at('RL-1') === 'check View Check' && await r.now() === 'Rev Laptop (S/N RL-1)' && cables() === 8, 'a scan right after a decision decides nothing about the next one', `${at('RL-1')} ${await r.now()}`);
  await hold(laptop, { unitId: pieces['RL-2'] }); older('RL-2', 2);

  // ── Some of several ──
  await r.tap('Rev Cable'); is(flat(await r.open.innerText()).includes('of 8') && await r.open.locator('input[type=number]').inputValue() === '8', 'of several it begins with all');
  await r.open.locator('input[type=number]').fill('0'); await r.press('ok'); is(cables() === 8, 'none cannot be booked', await w.said());
  const free = () => db('select Quantity - CheckedOutCount n from InventoryItems where Id=?', cable)[0].n, was = free(), toasts = () => p.evaluate(() => { for (const el of document.querySelectorAll('#toast-container .toast')) el.remove(); });
  await hold(cable, { quantity: 2 }); await toasts(); await w.scan('RV-2'); await r.open.locator('input[type=number]').fill('9'); await r.press('ok'); is(cables() === 1 && free() === was + 7, 'nine of two returns go back', `${cables()} ${free()}`);
  await r.calm(); await p.getByRole('button', { name: 'Undo' }).first().click(); await settled(p); await until(() => cables() === 10); is(cables() === 10 && free() === was - 2 && await until(async () => (await r.entry('Rev Cable').innerText()).includes('10 pieces')), 'Undo puts all nine back into check', `${cables()} ${free()}`);
  await w.scan('RV-2'); await r.open.locator('input[type=number]').fill('2'); await r.press('ok'); await toasts();
  await r.open.locator('input[type=number]').fill('3'); await r.press('ok'); is(cables() === 5 && (await w.said()).includes('3 × Rev Cable: Back in stock.') && await r.now() === 'Rev Cable' && await r.open.locator('input[type=number]').inputValue() === '5', 'three of them go back, the rest stays open', `${cables()} ${await w.said()}`);

  // ── Not OK ──
  await w.scan('RL-2'); await r.press('bad'); is(flat(await r.open.innerText()).includes('Stays in check at View Check.'), 'it says that it stays', flat(await r.open.innerText()));
  await r.press('save'); is((await w.said()) === 'Choose a condition or a check place, or write a note.' && at('RL-2') === 'check View Check', 'nothing chosen is refused', await w.said());
  is(await r.note.isVisible(), 'and "Not OK" stays open');
  await r.choose('condition', 'Rev Defective'); is(flat(await r.open.innerText()).includes('Stays in check at Rev Bench.') && await r.box.locator('[data-choose=place][aria-pressed=true]').innerText() === 'Rev Bench', 'a condition brings the check place it is kept at');
  // The button that was pressed has the cursor, and the Enter of a hand scanner presses nothing
  const chosen = async () => (await r.box.locator('[data-choose][aria-pressed=true]').allInnerTexts()).map(flat).join(), refused = async () => { await scanKeys(p, 'RL-1'); await settled(p); return (await w.said()) === 'Save or cancel first. Scan it again.' && await r.now() === 'Rev Laptop (S/N RL-2)'; };
  is(await refused() && await chosen() === 'Rev Defective,Rev Bench', 'a hand scanner after a condition was chosen changes nothing', `${await chosen()} | ${await w.said()}`);
  await r.choose('place', 'View Check'); is(await refused() && await chosen() === 'Rev Defective,View Check', 'nor after a place was chosen', `${await chosen()} | ${await w.said()}`); await r.press('cancel'); await r.press('bad'); await r.choose('condition', 'Rev Defective');
  await r.choose('condition', 'Rev Worn'); is(flat(await r.open.innerText()).includes('Stays in check at View Check.'), 'one without a place leaves it where it is');
  await r.note.click(); await p.keyboard.type('Fan is loud', { delay: 60 }); await w.shot('review-bad');
  // A hand scanner with the cursor in the note
  await scanKeys(p, 'RL-1'); await settled(p);
  is(await r.note.inputValue() === 'Fan is loud' && await r.now() === 'Rev Laptop (S/N RL-2)' && (await w.said()).includes('Save or cancel first. Scan it again.'), 'a code typed into the note does not stay there, and the entry stays open', `${await r.note.inputValue()} | ${await w.said()}`);
  // A colleague writes a note meanwhile
  db("update CheckoutRecords set Notes='Dropped' where UnitId=? and CheckedInAt is null", pieces['RL-2']); await r.press('save');
  is((await w.said()) === 'This entry was changed in the meantime. Open it again.' && has('RL-2') === null && await r.note.inputValue() === 'Fan is loud' && await chosen() === 'Rev Worn,View Check' && flat(await r.open.innerText()).includes('Notes: Dropped'), 'refused, what was typed and chosen is still there, beside what is new', `${await w.said()} | ${await r.now()}`);
  await r.press('save'); is(at('RL-2') === 'check View Check' && has('RL-2') === 'Rev Worn' && (await w.said()).includes('Stays in check at View Check.') && await r.now() === null, 'saved, it stays in check', `${at('RL-2')} ${has('RL-2')} ${await w.said()}`);
  await toasts(); await w.scan('RL-2'); is(flat(await r.open.innerText()).includes('Notes: Dropped Fan is loud') && await r.open.locator('[data-do=remove]').innerText() === 'OK, remove "Rev Worn"' && await r.open.locator('[data-do=keep]').innerText() === 'OK, keep "Rev Worn"', 'its note is there, and its condition is asked about', flat(await r.open.innerText()));
  await r.press('remove'); is(at('RL-2') === '' && has('RL-2') === null && !await p.locator('#toast-container [data-undone]', { hasText: 'RL-2' }).count(), 'without its condition it cannot be undone', `${at('RL-2')} ${has('RL-2')}`);
  await w.scan('RL-3'); await r.press('keep'); is(at('RL-3') === '' && has('RL-3') === 'Rev Defective', 'with it, it keeps it');

  // ── What else can be scanned ──
  await lend(laptop, 'Kim', { unitId: pieces['RL-4'] }); await w.scan('RL-4'); is(/RL-4\) is not in check\..*Kim/.test(await w.said()) && at('RL-4') === 'Kim', 'what somebody has is not in check, and says who', await w.said());
  await p.locator('[data-do=in]').click(); await settled(p); is(await w.view() === 'in' && (await w.l.locator('[data-i]').allInnerTexts()).join().includes('RL-4'), 'its button leads to Check In, with it in the list', `${await w.view()} ${await w.rows()}`); await w.empty(); await w.bar('review').click(); await settled(p);
  await w.scan('RL-5'); is(/is not in check\. Usual place: View Shelf/.test(await w.said()), 'what is on the shelf says its place', await w.said()); await p.locator('[data-do=details]').click(); await settled(p); is(await w.back.isVisible() && !await r.box.isVisible(), 'its card lies over the view'); await w.back.click(); await settled(p); is(await r.box.isVisible() && await w.view() === 'review', 'and back');
  for (const [code, says] of [['V-100', 'Clients are not used in this view.'], [label(shelf), 'This location is not used in this view.'], ['NO-SUCH', 'No item found.']]) { await w.scan(code); is((await w.said()).includes(says) && await w.view() === 'review', `${code}: ${says}`, await w.said()); }
  await hold(laptop, { unitId: pieces['RL-3'] }, place('Rev Bench')); await db('update ItemUnits set ConditionId=null'); await w.scan(label(place('Rev Bench'))); is((await r.texts()).startsWith('Rev Bench: 1 in check') && (await r.names()).length === 1, 'the label of a check place shows only what is there', await r.texts());
  await w.scan(label(place('Rev Bench'))); is((await r.names()).length > 1, 'once more, all of it');
  await w.scan('RV-1'); is(await r.now() === null && await r.box.locator('[data-top] [data-entry]').count() === 2, 'the number of an item with several in check offers them', (await r.names()).join());

  // ── Somebody else, and a place that is gone ──
  await w.scan('RL-3'); await post('inventory/checkin', { recordId: db('select Id from CheckoutRecords where UnitId=? and CheckedInAt is null', pieces['RL-3'])[0].Id, notes: null }); await r.press('ok');
  is((await w.said()) === 'No longer in check.' && !(await r.names()).join().includes('RL-3'), 'released by somebody else meanwhile', await w.said());
  await w.scan('RL-1'); await sets('RL-1', worn); await r.press('ok'); is((await w.said()) === 'This entry was changed in the meantime. Open it again.' && at('RL-1') === 'check View Check', 'found broken by somebody else meanwhile', await w.said());
  await sets('RL-1', null); await w.scan('RL-1'); await hold(laptop, { unitId: pieces['RL-3'] }, place('Rev Bench')); await w.scan('RL-3'); db('delete from CheckPlaces where LocationId=?', place('Rev Bench')); db('update CheckRecords set LocationId=null where LocationId=?', place('Rev Bench')); db("delete from Locations where Name='Rev Bench'");
  await r.press('ok'); is((await w.said()).startsWith('This entry was changed') && flat(await r.open.innerText()).includes('In check: No check place'), 'its place was deleted: it is read again, and still open', `${await w.said()} ${flat(await r.open.innerText())}`);
  await w.scan('RL-3'); await r.press('ok'); is(at('RL-3') === '', 'and can be released'); places('View Check', 'Rev Bench'); db('update Conditions set LocationId=? where Id=?', place('Rev Bench'), broken);

  // ── No answer, and a server that is busy ──
  for (const [what, how] of [['a lost answer', async route => { await route.fetch(); await route.abort(); }], ['502', async route => { await route.fetch(); await route.fulfill({ status: 502 }); }], ['503', route => route.fulfill({ status: 503, contentType: 'application/json', body: '{"error":"The data is in use right now. Nothing was booked. Try again."}' })], ['504', async route => { await route.fetch(); await route.fulfill({ status: 504 }); }]]) {
    const before = cables(), was = await answers(how); await w.scan('RV-2'); await r.open.locator('input[type=number]').fill('1'); await r.press('ok'); await r.open.locator('[data-do=retry]').waitFor();
    is(await r.open.locator('button').count() === 1, `${what}: only the same decision can be sent again`, flat(await r.open.innerText())); if (what === '502') await w.shot('review-retry');
    await r.press('retry'); is(cables() === before - 1 && was.seen.length === 2 && JSON.stringify(was.seen[0]) === JSON.stringify(was.seen[1]) && (await w.said()).includes('Back in stock.'), `${what}: sent again it is booked once`, `${before} ${cables()} ${was.seen.length} ${await w.said()}`); await was.over();
  }
  // ── The worklist cannot be read ──
  await w.scan('RL-1'); await p.route('**/api/scan/waiting', route => route.fulfill({ status: 500 })); await w.bar('out').click(); await w.bar('review').click(); await settled(p); is(/What is shown here can be out of date\. ?Try again/.test(await r.texts()) && (await r.names()).length > 0, 'without an answer the old one is not shown as if it were that of now', (await r.texts()).slice(0, 160)); await w.shot('review-old');
  await p.unroute('**/api/scan/waiting'); await r.press('read'); is(!(await r.texts()).includes('out of date'), 'and it is asked again');

  // ── Its card, the keyboard, another view and back ──
  await w.scan('RL-1'); await r.press('bad'); await r.note.fill('Loose hinge'); await w.bar('out').click(); await settled(p); is(await w.view() === 'out' && !await r.box.isVisible(), 'another view can be opened'); await w.bar('review').click(); await settled(p); is(await r.note.inputValue() === 'Loose hinge', 'what was typed is still there');
  await r.tap('Rev Cable'); is((await w.said()) === 'Save or cancel first.' && await r.now() === 'Rev Laptop (S/N RL-1)', 'nothing else opens before', await w.said()); await r.press('cancel'); await r.press('more'); is(await w.back.isVisible(), 'More opens its card'); await w.back.click(); await settled(p);
  if (await r.now() === null) await r.tap('RL-1'); await r.calm(); await r.box.locator('.is-open .scan-review-name').focus(); await p.keyboard.press('Tab'); is(await p.evaluate(() => document.activeElement.dataset.do) === 'ok', 'by keyboard the decision comes next'); await p.keyboard.press('Enter'); await settled(p); await until(() => at('RL-1') === ''); is(at('RL-1') === '', 'and Enter makes it');
  await key(p, ''); is(cables() === 1, 'Enter with nothing scanned decides nothing');
  await hold(cable, { quantity: 7 });

  // ── From another view ──
  await hold(laptop, { unitId: pieces['RL-1'] }); await w.bar('in').click(); await w.scan('RL-1'); await w.l.locator('[data-line-open=review]').click(); await settled(p); is(await w.view() === 'review' && await until(async () => await r.now() === 'Rev Laptop (S/N RL-1)'), 'what is in check leads here from Check In, and is open', await r.now());
  is(await p.locator('#scan-bar button').evaluateAll(all => all.filter(el => el.checkVisibility()).every(el => el.scrollWidth <= el.clientWidth + 1)), 'the bar has room for every name');

  // ── Typed by name ──
  if (name === 'terminal') { await w.field.fill('rev cab'); await p.locator('#term-picker').waitFor(); is(await w.view() === 'review', 'typing a name stays in the view'); await p.locator('#term-picker-list button').first().click(); await settled(p); is(await r.now() === 'Rev Cable', 'and the choice opens it', await r.now()); }
  await lend(cable, 'Ada'); await w.field.fill(''); await w.scan('RV-4'); is((await w.said()).includes('is not in check'), 'a consumable is never in check', await w.said());
  turn(false); await w.scan('RV-2'); is((await w.said()).includes('This page is out of date. Reload it and try again.'), 'the module was switched off meanwhile', await w.said()); turn(true);
}

// ── More than are shown ──
{ const w = window_(staff); await back(); const many = add('Rev Many', 'RV-9', 600); { const d = openDb(dbFile(+process.argv[2])); try { insertMany(d, 'ItemUnits', ['InventoryItemId', 'SerialNumber', 'SerialKey', 'CreatedAt', 'LeftStock'], Array.from({ length: 520 }, (_, i) => [many, `RM-${i + 1}`, `RM-${i + 1}`, AT, 0])); } finally { d.close(); } }
  db(`insert into CheckoutRecords (InventoryItemId, UnitId, CheckedOutBy, Quantity, CheckedOutAt, IsLost) select InventoryItemId, Id, 'Kim', 1, case when SerialNumber = 'RM-520' then '2026-06-02 08:00:00' else '2026-06-01 08:00:00' end, 0 from ItemUnits where InventoryItemId=?`, many);
  db('insert into CheckRecords (CheckoutRecordId, LocationId) select Id, ? from CheckoutRecords where InventoryItemId=?', check, many); db('update InventoryItems set CheckedOutCount=520 where Id=?', many);
  const r = review(w); await enter(w); await r.entry('RM-1').waitFor(); ok((await r.texts()).startsWith('520 in check') && (await r.texts()).includes('Only the oldest 500 of 520 are shown.') && await r.entry('RM-520').count() === 0, 'more than are shown: the true number', (await r.texts()).slice(-80));
  await w.scan('RM-520'); ok(await r.now() === 'Rev Many (S/N RM-520)', 'a scan finds one that is not shown', await r.now()); await r.press('bad'); await r.note.fill('Scratched'); db("update CheckoutRecords set Notes='Dropped' where UnitId=(select Id from ItemUnits where SerialNumber='RM-520')"); await r.press('save');
  ok(await r.now() === 'Rev Many (S/N RM-520)' && await r.note.inputValue() === 'Scratched' && (await r.texts()).includes('Only the oldest 500 of 520 are shown.'), 'refused, it stays open with what was typed', `${await r.now()} ${await w.said()}`); await r.press('cancel'); await r.press('ok'); ok((await r.texts()).startsWith('519 in check'), 'and it can be released', (await r.texts()).slice(0, 30));
  db('delete from CheckRecords'); db('delete from CheckoutRecords where InventoryItemId=?', many); db('delete from ItemUnits where InventoryItemId=?', many); db('update InventoryItems set CheckedOutCount=0 where Id=?', many); }
await staff.context().close();

// ── A phone in German, with a camera ──
const eye = await launch('chromium', { args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });
for (const [theme, width] of [['light', 390], ['dark', 360]]) {
  const cam = await as('viewstaff', { viewport: { width, height: 740 }, isMobile: true, hasTouch: true, locale: 'de-DE' }, eye); await cam.addInitScript(theme => localStorage.setItem('it-theme', theme), theme); await asCamera(cam.context());
  const show = (...codes) => cam.evaluate(codes => { window.__show = () => codes; window.__seen = 0; }, codes), looked = n => until(() => cam.evaluate(n => __seen >= n, n)), reads = () => cam.evaluate(() => [...document.querySelectorAll('video')].some(v => v.srcObject));
  for (const w of [window_(cam), terminal(cam)]) {
    const { name } = w, is = (cond, what, detail) => ok(cond, `${name}, phone ${theme}: ${what}`, detail), r = review(w);
    db('delete from CheckPlaces'); await back(); places('View Check', 'Werkbank in der Prüfwerkstatt'); await hold(laptop, { unitId: pieces['RL-1'] }); await hold(laptop, { unitId: pieces['RL-2'] }, place('Werkbank in der Prüfwerkstatt')); await hold(cable, { quantity: 4 }); await sets('RL-2', worn); older('RL-1', 1);
    await cam.goto('/Inventory'); await keep(cam, null); await w.open('tap'); await w.tile('review').waitFor(); await w.shot(`review-phone-${theme}-tiles`); await w.tile('review').tap(); is(await until(reads), 'the tap on the tile starts the camera'); await r.entry('RL-1').waitFor(); await w.shot(`review-phone-${theme}`);
    is((await r.texts()).startsWith('6 in Prüfung') && /1 Tag/.test(await r.texts()) && /3 Teile eingebaut/.test(await r.texts()), 'in German', await r.texts());
    await show('RL-1'); await until(async () => await r.now() === 'Rev Laptop (S/N RL-1)'); is(!await reads(), 'a label opens its entry, and the camera stops');
    const start = cam.locator(name === 'window' ? '#scanBtn' : '#term-scan-btn'); is(await start.isVisible(), 'its button is there for the next label');
    for (const [code, says] of [['RL-5', 'ist nicht in Prüfung'], ['NO-SUCH', 'Kein Artikel gefunden.']]) { await show(); await start.tap(); await until(reads); await show(code); await until(async () => !await reads() && (await w.said()).includes(says)); is((await w.said()).includes(says) && await start.isVisible(), `also after ${code}, without a decision`, await w.said()); }
    for (const code of ['RL-2', 'RL-1']) { await show(); await start.tap(); await until(reads); await show(code); is(await until(async () => await r.now() === `Rev Laptop (S/N ${code})` && !await reads()), `${code} opens after the one before was left without a decision`, await r.now()); } await r.box.scrollIntoViewIfNeeded(); await w.shot(`review-phone-${theme}-open`);
    await r.calm(); await r.open.locator('[data-do=ok]').tap(); await settled(cam); is(at('RL-1') === '' && await until(reads), 'the decision starts it again'); await looked(12); await settled(cam); is(!(await w.said()).includes('nicht in Prüfung'), 'and it does not read the label again that still lies there', await w.said());
    await show('RL-2'); await until(async () => await r.now() === 'Rev Laptop (S/N RL-2)'); await r.calm(); await r.open.locator('[data-do=bad]').tap(); await w.shot(`review-phone-${theme}-bad`);
    is(await cam.evaluate(() => document.documentElement.scrollWidth) === width && await cam.locator('.scan-review button, .scan-review input, #scan-bar button').evaluateAll(all => all.filter(el => el.checkVisibility()).every(el => { const b = el.getBoundingClientRect(); return b.height >= 40 && b.left >= 0 && b.right <= innerWidth && el.scrollWidth <= el.clientWidth + 1; })), 'nothing is cut off, and everything can be tapped', (await cam.locator('.scan-review button, .scan-review input, #scan-bar button').evaluateAll(all => all.filter(el => el.checkVisibility()).map(el => `${el.textContent.slice(0, 20)}: ${Math.round(el.getBoundingClientRect().height)} ${el.scrollWidth}/${el.clientWidth}`))).join());
    await r.calm(); await r.open.locator('[data-do=cancel]').tap(); is(await r.open.locator('[data-do=remove]').innerText() === 'OK, „Rev Worn“ entfernen', 'its condition in German', await r.open.innerText()); await w.shot(`review-phone-${theme}-condition`);
  }
  await cam.context().close();
}
// Without HTTPS the scan window takes a photo of each label
{ const cam = await as('viewstaff', { viewport: { width: 390, height: 740 }, isMobile: true, hasTouch: true }, eye), w = window_(cam), r = review(w); await cam.addInitScript(() => { Object.defineProperty(window, 'isSecureContext', { value: false }); });
  await back(); await hold(laptop, { unitId: pieces['RL-1'] }); await hold(laptop, { unitId: pieces['RL-2'] }); await w.open(); await w.tile('review').tap(); await r.entry('RL-1').waitFor();
  const photo = async code => { await cam.evaluate(code => { BarcodeScanner.scanFromImageFile = async () => code; }, code); const [chooser] = await Promise.all([cam.waitForEvent('filechooser'), cam.locator('#scanBtn').tap()]); await chooser.setFiles({ name: 'label.png', mimeType: 'image/png', buffer: Buffer.from('x') }); await until(async () => await r.now() === `Rev Laptop (S/N ${code})`); await settled(cam); };
  await photo('RL-1'); await r.press('ok'); await photo('RL-2'); ok(at('RL-1') === '' && await r.now() === 'Rev Laptop (S/N RL-2)' && await cam.locator('#scanBtn').isVisible(), 'by photo one after the other, without leaving the view', `${at('RL-1')} ${await r.now()}`); await cam.context().close(); }
await eye.close();
ok(errors.length === 0, 'no script errors', errors.join(' | ')); summary(); await browser.close();
