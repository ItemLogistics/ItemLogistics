// t-seals-ways.mjs <port>: seals on cases (#460), the ways a case comes back that t-seals.mjs leaves out, in the scan window and on the Terminal. The button that puts a piece where its condition is kept,
// with "Intact, but into check"; a case that was opened while it was away, by that button, by the label of a shelf and in a list: the message says that it went into check. "Open seal" beside the refusal of a part
// taken out by the label of a shelf or by its number, and of "Mark Lost", also in the view of an item. Where a free case was, asked at "Seal" and "Check seal". The badges and the hint about an old number where pieces
// are chosen and in the rows of the lists. The time after which an answer counts. A return whose answer got lost, or that somebody else booked: the page says where the case is, and a second click releases nothing.
import { cases, flat, ok, question, settled, until } from './seal-pages.mjs'; import { out, summary } from './lib.mjs'; import { keep, label } from './scan-view-pages.mjs'; import { clickAt } from './keys.mjs';
const port = +process.argv[2], shots = out(port), c = await cases(port), { db, turn, add, unit, number, put, seal, where, lend, install, shelf, check, box, loose, errors, browser, page, post, as, window_, terminal } = c;
const sealId = no => db('select Id from Seals where Number=?', no)[0].Id, openSeal = no => post('seals/open', { sealId: sealId(no) }), record = serial => db('select Id from CheckoutRecords where UnitId=? and CheckedInAt is null', unit(serial))[0]?.Id;
/** Back on the shelf from the check it is in */
const release = serial => post('inventory/checkin', { recordId: record(serial), notes: null });
db("insert into Conditions (Name, LocationId) values ('To shelf', ?)", shelf); db("insert into Conditions (Name, LocationId) values ('To check', ?)", check);
const kept = (serial, name) => db('update ItemUnits set ConditionId=(select Id from Conditions where Name=?) where Id=?', name, unit(serial));
const staff = await as('viewstaff'); let n = 0; const no = () => `W-${++n}`;

for (const w of [window_(staff), terminal(staff)]) {
  const { p, name } = w, is = (cond, what, detail) => ok(cond, `${name}: ${what}`, detail), q = question(p), card = p.locator('[data-unit]'), offer = card.locator('[data-put]'), back = card.locator('[data-act=back]'), press = async el => { await el.click(); await settled(p); };
  const text = async () => flat(await card.innerText().catch(() => '')), IN = serial => `Seal Case (S/N ${serial}): In check: View Check`, act = what => card.locator(`[data-seal] [data-do="${what}"]`);
  const middle = async el => { const b = await el.boundingBox(); return [b.x + b.width / 2, b.y + b.height / 2]; };
  await w.open('');

  // ── Where its condition is kept ──
  await put('SC-1', no()); kept('SC-1', 'To check'); await lend('SC-1'); await w.scan('SC-1'); await press(offer);
  is(await q.answers() === 'yes,check,no,cancel' && where('SC-1') === 'out Miller', 'the button to the check place of its condition asks, with a third answer', await q.text().catch(() => '-')); await w.shot('put');
  await q.press('check'); is(where('SC-1') === 'check View Check' && seal('SC-1').endsWith(' on'), 'intact, but into check', `${where('SC-1')} ${seal('SC-1')}`); await release('SC-1');
  kept('SC-1', 'To shelf'); await lend('SC-1'); await openSeal(`W-${n}`); await w.scan('SC-1'); is(flat(await offer.innerText()).endsWith('Return, into check'), 'opened while it was away: the button to a shelf says that it goes into check', flat(await offer.innerText())); await w.shot('put-opened');
  await press(offer); is(!await q.isOpen() && where('SC-1') === 'check View Check' && (await w.said()).startsWith(IN('SC-1')) && !(await w.said()).includes('put on'), 'and so does the message', `${where('SC-1')} ${await w.said()}`); await w.shot('put-opened-said'); await release('SC-1');
  await put('SC-1', no()); await lend('SC-1'); await openSeal(`W-${n}`); await w.scan('SC-1'); const click = Date.now(); await clickAt(p, await middle(offer), click); await settled(p); await until(async () => flat(await offer.innerText()).includes('Check finished'));
  await clickAt(p, await middle(offer), click + 500, 2); await settled(p); is(where('SC-1') === 'check View Check', 'the second click of a double click on that button does not release it', where('SC-1')); await clickAt(p, await middle(offer), click + 2000); await settled(p); is(await until(() => where('SC-1') === 'shelf'), 'a later one does', where('SC-1')); kept('SC-1', null);

  // ── The label of a shelf, after a case that was opened inside another one, and after a part of a sealed one ──
  await put('SC-7', no()); await install('SC-7', 'SC-2'); await openSeal(`W-${n}`); await w.scan('SC-7', label(shelf)); const take = p.locator('[data-parts-offer] [data-take]'); is(flat(await take.innerText()) === 'Take out of Seal Case (S/N SC-2), then into check', 'opened inside another one: the button on a shelf says that it goes into check', flat(await take.innerText())); await press(take);
  is(!await q.isOpen() && where('SC-7') === 'check View Check' && (await w.said()).startsWith(IN('SC-7')), 'taken out by the label of a shelf: the message says that it is in check', `${where('SC-7')} ${await w.said()}`); await release('SC-7');
  await install('CB-1', 'SC-2'); await put('SC-2', no()); await w.scan('CB-1', label(shelf)); await press(take); is((await q.text()).startsWith(`Seal Case (S/N SC-2) is sealed (W-${n}). Open the seal first.`) && await q.answers() === 'open,cancel', 'a part of a sealed case by the label of a shelf: "Open seal" beside the refusal', await q.text()); await w.shot('take-refused');
  await q.press('open'); await q.press('open'); is(seal('SC-2').endsWith(' Opened') && where('CB-1') === 'inside', 'opened, and nothing is booked', `${seal('SC-2')} ${where('CB-1')}`); await until(() => take.isEnabled()); await press(take); is(where('CB-1') === 'shelf', 'the same button takes it out', where('CB-1'));

  // ── Some of the parts without a number ──
  await post('scan/move', { requestId: `loose-${n}`, intoUnitId: unit('SC-2'), rows: [{ itemId: loose, quantity: 2 }] }); await put('SC-2', no()); const inside = () => db('select sum(Quantity) q from CheckoutRecords where InventoryItemId=? and CheckedInAt is null', loose)[0].q ?? 0;
  await w.scan('SEAL-LOOSE'); await press(p.locator('[onclick*="heckin("]').first()); const some = p.locator('.il-take [data-take]'); await press(some); is((await q.text()).startsWith('Seal Case (S/N SC-2) is sealed (') && Number(inside()) === 2, 'one of two parts out of a sealed case: refused, with "Open seal"', await q.text());
  await q.press('open'); await q.press('open'); is(seal('SC-2').endsWith(' Opened') && Number(inside()) === 2, 'opened'); await until(async () => !await q.isOpen()); if (!await some.isVisible()) await press(p.locator('[onclick*="heckin("]').first()); await press(some); is(Number(inside()) === 1, 'and then one comes out', inside());
  await post('inventory/checkin', { recordId: db('select Id from CheckoutRecords where InventoryItemId=? and CheckedInAt is null', loose)[0].Id, notes: null });

  // ── Where a free case was: one is out without a number since before it got its own ──
  const crate = add(`Seal Crate ${name}`, `CRATE-${name}`, 2), sn = `CR-${name}`; await number(crate, sn);
  await post('inventory/checkout', { itemId: crate, checkedOutBy: 'Huber', clientId: null, quantity: 1, notes: null, jobNumber: null }); db("update CheckoutRecords set CheckedOutAt='2026-01-02 08:00:00' where InventoryItemId=?", crate); await w.scan(sn);
  const first = no(), field = card.locator('[data-seal] input[type=text]'); await press(act('put')); await field.fill(first); await press(card.locator('[data-seal] [data-go]')); is(await q.answers() === 'shelf,cancel' && seal(sn) === '', '"Seal" asks where it was', `${await q.isOpen() ? await q.text() : ''} ${await w.said()}`); await w.shot('where');
  await q.press('shelf'); is(seal(sn) === `${first} on`, '"It was on the shelf": sealed', seal(sn)); await until(() => act('look').isVisible());
  await press(act('look')); if (/shelf/.test(await q.answers())) await q.press('shelf'); is(await q.answers() === 'yes,no,cancel', '"Check seal" asks for both', await q.answers()); await q.press('yes'); await until(async () => !await q.isOpen()); is(db('select LookedAt l, SealedAt s from Seals where Number=?', first).every(r => r.l > r.s), 'and it was looked at');
  await openSeal(first); await w.scan(sn); const box_ = card.locator('[data-there]'); await box_.check(); await press(act('put')); await field.fill(no()); await press(card.locator('[data-seal] [data-go]')); is(!await q.isOpen() && seal(sn) === `W-${n} on`, 'the card says already that it was on the shelf: nothing is asked', seal(sn));

  // ── Badges and the hint where pieces are chosen ──
  await put('SC-4', no()); const ended = `W-${n}`; await openSeal(ended); add(`Seal Twin ${name}`, ended, 1); await w.scan(ended); const pick = p.locator(name === 'window' ? '#search-results-list button' : '#term-picker-list button', { hasText: 'SC-4' });
  is(await pick.locator('[data-seal-state=broken]').innerText().then(flat) === 'Seal opened' && flat(await pick.innerText()).includes(`${ended}: This seal number is no longer valid.`), 'to choose from: the badge, and that the number is an old one', flat(await pick.innerText())); await w.shot('pick');
  await press(pick); is(await until(async () => (await text()).includes(`${ended}: This seal number is no longer valid.`)), 'and on the card of the one that was chosen', await text());

  // ── The second scan of the same seal: valid again ──
  await put('SC-6', no()); const again = `W-${n}`; await lend('SC-6'); await post('inventory/checkin', { recordId: record('SC-6'), notes: null, sealId: sealId(again), sealIntact: false }); await w.scan(again); is((await text()).includes(`${again}: This seal number is no longer valid.`), 'a broken seal: its number is no longer valid', await text());
  await press(act('after-all')); is(await until(async () => (await text()).includes(`Sealed: ${again}`)) && !(await text()).includes('no longer valid'), '"Seal is intact after all": and not a word of that any more', await text()); await w.shot('after-all'); await release('SC-6'); await openSeal(again);

  // ── An answer counts from 0.7 s after the question came ──
  await p.evaluate(() => { window.__asked = 0; new MutationObserver(() => { const box = document.querySelector('[data-seal-ask]'); if (!box) window.__asked = 0; else if (!window.__asked) window.__asked = performance.timeOrigin + performance.now(); }).observe(document.body, { childList: true, subtree: true }); });
  await put('SC-5', no()); await lend('SC-5'); await w.scan('SC-5'); await press(back); await q.open(); const yes = await middle(q.box.locator('[data-seal-answer=yes]')), asked = await p.evaluate(() => window.__asked);
  for (const ms of [150, 600]) { await clickAt(p, yes, asked + ms); await settled(p); is(await q.isOpen() && where('SC-5') === 'out Miller', `a click ${ms} ms after the question came answers nothing`, where('SC-5')); }
  await clickAt(p, yes, asked + 800); await settled(p); is(await until(() => where('SC-5') === 'shelf'), 'one after 800 ms does', where('SC-5'));

  // ── Somebody else was faster, and an answer that got lost ──
  await lend('SC-5'); await w.scan('SC-5'); await post('inventory/checkin', { recordId: record('SC-5'), notes: null, sealId: sealId(seal('SC-5').split(' ')[0]), sealIntact: false }); const start = Date.now(); await clickAt(p, await middle(back), start); await settled(p);
  is((await w.said()).startsWith('This item is already checked in.') && await until(async () => (await text()).includes('In check: View Check')) && flat(await back.innerText()) === 'OK, back to stock', 'a colleague has returned it as broken: refused, and the card says where it is', `${await w.said()} ${await text()}`); await w.shot('faster');
  await clickAt(p, await middle(back), start + 500, 2); await settled(p); is(where('SC-5') === 'check View Check', 'the second click of a double click does not release it', where('SC-5')); await clickAt(p, await middle(back), start + 2000); await settled(p); is(await until(() => where('SC-5') === 'shelf'), 'a later one does', where('SC-5'));
  await put('SC-5', no()); await lend('SC-5'); await w.scan('SC-5'); await press(back); await q.open(); await p.route('**/api/inventory/checkin', async route => { await route.fetch(); await route.abort(); }); await q.press('no'); await p.unroute('**/api/inventory/checkin');
  is((await w.said()).startsWith('No answer from the server.') && where('SC-5') === 'check View Check' && await until(async () => (await text()).includes('In check: View Check')), 'the answer got lost: the card says that it is in check', `${await w.said()} ${await text()}`); await release('SC-5');

  // ── The lists: badge and hint of a row, and what the message says of an opened case ──
  await put('SC-3', no()); const before = `W-${n}`; await openSeal(before); await put('SC-3', no()); await put('SC-8', no()); await lend('SC-8'); await openSeal(`W-${n}`);
  await w.open(); if (name === 'terminal') { await p.locator('#term-list-btn').click(); await settled(p); } const row = serial => w.l.locator('[data-i]', { hasText: serial });
  await w.scan(before, 'SC-4', 'CB-2'); const badge = serial => row(serial).locator('[data-seal-state]').innerText({ timeout: 2000 }).then(flat).catch(() => '');
  is(await badge('SC-3') === 'Sealed' && flat(await row('SC-3').innerText()).includes(`${before}: This seal number is no longer valid.`), 'Scan several: the number of an old seal is named in the row', flat(await row('SC-3').innerText()));
  is(await badge('SC-4') === 'Seal opened' && !(await row('SC-4').innerText()).includes('no longer valid') && await row('CB-2').count() === 1 && await row('CB-2').locator('[data-seal-state]').count() === 0, 'an opened case has its badge, a piece that was never sealed none', await badge('SC-4')); await w.shot('list');
  await w.scan('SC-3'); is(!(await row('SC-3').innerText()).includes('no longer valid'), 'scanned by its serial number the row is an ordinary one again'); await w.empty();
  await w.scan('SC-8'); if (await w.l.locator('[data-to=back]').count()) await w.l.locator('[data-to=back]').click(); await w.send.click(); await settled(p); is(where('SC-8') === 'check View Check' && (await w.said()).startsWith('1 to check at View Check.') && !(await w.said()).includes('returned'), 'a case that was opened on its loan, returned in the list: its row says that it goes into check, and the message counts it there', `${where('SC-8')} ${await w.said()}`); await w.shot('list-said'); await release('SC-8');

  turn(true); await p.goto('/Inventory'); await keep(p, null); await w.open(); await w.tile('out').click(); await settled(p); await w.scan('SC-4', before); is(await w.view() === 'out' && await badge('SC-4') === 'Seal opened' && flat(await row('SC-3').innerText()).includes(`${before}: This seal number is no longer valid.`), 'Check Out: the badge of an opened case, and the old number', `${await w.view()} ${await badge('SC-4')} ${(await w.rows()).join()}`); await w.shot('check-out'); await w.empty(); turn(false);
  await openSeal(seal('SC-3').split(' ')[0]);
}

// ── "Mark Lost" for a part of a sealed case, by an Administrator: on the card, and in the view of the part ──
{ const w = window_(page), q = question(page), no_ = no(); await install('CB-3', 'SC-2'); await put('SC-2', no_); await w.open(''); await w.scan('CB-3'); const lost = page.locator('[data-unit] [data-act=lost]'); await lost.click(); await settled(page); const isLost = () => Number(db('select IsLost l from CheckoutRecords where UnitId=? order by Id desc', unit('CB-3'))[0].l) === 1;
  ok((await q.text()).startsWith(`Seal Case (S/N SC-2) is sealed (${no_}).`) && await q.answers() === 'open,cancel' && !isLost(), '"Mark Lost" on the card of a part: "Open seal" beside the refusal', await q.text()); await w.shot('lost'); await q.press('cancel'); ok(seal('SC-2') === `${no_} on` && await lost.isEnabled(), '"Cancel" leaves both');
  await page.goto(`/Inventory?open=${c.cable}`); const mark = page.locator(`#active-checkouts-list [onclick^="handleMarkLost(${record('CB-3')}"]`); await mark.waitFor(); await settled(page); await mark.click(); await settled(page); ok((await q.text()).startsWith('Seal Case (S/N SC-2) is sealed ('), 'the same in the view of the part', await q.text()); await page.screenshot({ path: shots + 'item-lost.png' });
  await q.press('open'); await q.press('open'); ok(seal('SC-2') === `${no_} Opened` && !isLost() && await until(() => mark.isEnabled()), 'opened, and not lost yet', seal('SC-2')); await settled(page); await mark.click(); await settled(page); ok(await until(isLost), 'the same button marks it'); }

// ── The view of an item: a return somebody else booked, one without an answer, and an old number that is valid again ──
{ const q = question(page), alert = () => page.locator('#modal-alert').innerText().then(flat), list = page.locator('#active-checkouts-list'), back = () => list.locator(`[onclick^="handleCheckIn(${record('SC-5')},"]`), its = () => list.innerText().then(flat), no_ = no();
  await put('SC-5', no_); await lend('SC-5'); await page.goto(`/Inventory?open=${box}`); await back().waitFor(); await settled(page); const button = list.locator(`[onclick^="handleCheckIn(${record('SC-5')},"]`), note = page.locator(`#ci-notes-${record('SC-5')}`); await note.fill('Lid');
  await post('inventory/checkin', { recordId: record('SC-5'), notes: null, sealId: sealId(no_), sealIntact: false }); await button.click(); await settled(page); ok(await alert() === 'This item is already checked in.' && await until(async () => (await its()).includes('In check: View Check')) && where('SC-5') === 'check View Check', 'item: a colleague was faster, and the list says where the case is', `${await alert()} ${await its()}`); await page.screenshot({ path: shots + 'item-faster.png' });
  await release('SC-5'); const next = no(); await put('SC-5', next); await lend('SC-5'); await page.reload(); await back().waitFor(); await settled(page); await back().click(); await q.open(); await page.route('**/api/inventory/checkin', async route => { await route.fetch(); await route.abort(); }); await q.press('no'); await page.unroute('**/api/inventory/checkin');
  ok((await alert()).startsWith('No answer from the server.') && await until(async () => (await its()).includes('In check: View Check')), 'item: the answer got lost, and the list says where the case is', `${await alert()} ${await its()}`);
  await page.goto('/'); await settled(page); await page.locator('#desk-q').fill(next); await page.keyboard.press('Enter'); await settled(page); const piece = page.locator(`[data-piece="${unit('SC-5')}"]`); await piece.waitFor(); await settled(page); if (!await piece.locator('[data-seal]').evaluate(el => el.open)) await piece.locator('summary').click();
  ok(flat(await piece.innerText()).includes(`${next}: This seal number is no longer valid.`), 'item: the number of a broken seal is an old one', flat(await piece.innerText())); await piece.locator('[data-do=after-all]').click(); await settled(page); ok(await until(async () => flat(await piece.innerText()).includes(`Sealed: ${next}`)) && !(await piece.innerText()).includes('no longer valid'), 'item: "Seal is intact after all", and not a word of that any more', flat(await piece.innerText())); }

ok(errors.length === 0, 'no script errors', errors.join('; '));
await browser.close(); summary();
