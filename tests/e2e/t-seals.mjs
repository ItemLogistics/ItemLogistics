// t-seals.mjs <port>: seals on cases (#460). While the module is off nothing of them is there. In the scan window and on the Terminal, as Staff: sealing by typing and by a scan, "Check seal", "Open seal",
// "Wrong number", "Seal is intact after all"; the question at a return with one check place, two and five: yes, no with a note, "Cancel", yes undone and asked again; a case whose seal was opened while it was
// away; the label of a check place and of a shelf. The same in the view of an item, on the overview, and at the label of a shelf for a case in a case. "Open seal" beside each refusal, then the same button again.
// Scans, other people, phones and the rest: t-seals-more.mjs.
import { cases, flat, ok, question, settled, until } from './seal-pages.mjs'; import { out, summary, toasts } from './lib.mjs'; import { label } from './scan-view-pages.mjs'; import { scanKeys } from './keys.mjs';
const port = +process.argv[2], shots = out(port), c = await cases(port, { on: false });
const { db, turn, add, number, unit, put, seal, where, lend, install, place, shelf, check, box, errors, browser, page, post, as, window_, terminal } = c;
const record = serial => db('select Id from CheckoutRecords where UnitId=? and CheckedInAt is null', unit(serial))[0]?.Id;
const old = (serial, days = 90) => db("update CheckoutRecords set CheckedOutAt=? where Id=?", `${new Date(Date.now() - days * 864e5).toISOString().slice(0, 10)} 08:00:00`, record(serial));
const placesOf = names => db('select l.Name n from CheckPlaces p join Locations l on l.Id=p.LocationId').map(r => r.n).filter(n => !names.includes(n));
/** Only these check places */
const only = (...names) => { for (const n of placesOf(names)) db('delete from CheckPlaces where LocationId=(select Id from Locations where Name=?)', n); for (const n of names) if (!db('select 1 from CheckPlaces p join Locations l on l.Id=p.LocationId where l.Name=?', n).length) { if (db('select 1 from Locations where Name=?', n).length) db('insert into CheckPlaces (LocationId) select Id from Locations where Name=?', n); else place(n); } };

// ── Off ──
db("insert into Seals (UnitId, Number, NumberKey, SealedAt, SealedBy, LookedAt, LookedBy, TouchedAt) values (?, 'OFF-1', 'OFF-1', '2026-01-01 00:00:00', 'x', '2026-01-01 00:00:00', 'x', '2026-01-01 00:00:00')", unit('SC-8'));
{ const w = window_(page); await w.open(''); await lend('SC-8'); await w.scan('SC-8'); await page.locator('[data-unit]').waitFor();
  ok(await page.locator('[data-seal]').count() === 0 && await page.evaluate(() => typeof sealAsk + typeof unitSeal) === 'undefinedundefined', 'the module is off: the card says nothing about a seal, and its scripts are not there');
  await page.locator('[data-unit] [data-act=back]').click(); await settled(page); ok(where('SC-8') === 'shelf' && !await question(page).isOpen(), 'and a return asks nothing'); }
db('delete from Seals'); turn(true, 'seals'); await number(box, 'TC-1');

const staff = await as('viewstaff');
let n = 0;
for (const w of [window_(staff), terminal(staff)]) {
  const { p, name } = w, sn = name === 'window' ? 'SC-1' : 'TC-1', is = (cond, what, detail) => ok(cond, `${name}: ${what}`, detail), q = question(p), card = p.locator('[data-unit]'), its = card.locator('[data-seal]'), act = what => its.locator(`[data-do="${what}"]`);
  const line = async () => flat(await its.locator('.il-seal-line').innerText().catch(() => '')), acts = async () => (await its.locator('[data-do]').evaluateAll(all => all.map(el => el.dataset.do))).join(','), no = () => `${name[0]}-${++n}`.toUpperCase();
  const press = async what => { await act(what).click(); await settled(p); }, back = async () => { await card.locator('[data-act=back]').click(); await settled(p); };
  only('View Check'); await w.open(''); await w.scan(sn);

  // ── Sealing, and what can be done with it ──
  is(await acts() === 'put' && await line() === '', 'a case that never had one has only the button "Seal"', `${await acts()} ${await line()}`);
  await press('put'); const field = its.locator('input'); is(await field.evaluate(el => el === document.activeElement), 'the field has the cursor'); await w.shot('seal-field');
  await field.press('Enter'); is(seal(sn).split(' ')[1] !== 'on', 'an empty one is not sent');
  const first = no(); await field.pressSequentially(first, { delay: 60 }); await its.locator('[data-go]').click(); await settled(p);
  is(seal(sn) === `${first} on` && (await line()).startsWith(`Sealed: ${first}, since `) && (await line()).endsWith(', viewstaff') && await acts() === 'look,open,wrong,past', 'typed: it is sealed, and says since when and by whom', `${await line()} ${await acts()}`); await w.shot('sealed');
  await press('look'); is(await q.isOpen() && await q.answers() === 'yes,no,cancel', '"Check seal" asks', await q.answers()); await q.press('yes'); is(seal(sn) === `${first} on` && await until(async () => await acts() === 'look,open,past'), 'intact: it was looked at, and the number can no longer be a wrong one', await acts());
  await press('open'); is((await q.text()).startsWith('Open the seal? The number cannot be used again.'), '"Open seal" asks first', await q.text()); await q.press('cancel'); is(seal(sn) === `${first} on` && await until(() => act('open').evaluate(el => el === document.activeElement)), '"Cancel" leaves it, and the button has the cursor again');
  await press('open'); await q.press('open'); is(seal(sn) === `${first} Opened` && await until(async () => (await line()).startsWith(`Seal opened: ${first}, `)) && await acts() === 'put,past', 'opened: it says so, and a new one can go on', `${await line()} ${await acts()}`); await w.shot('opened');
  await press('put'); const second = no(); await w.scan(second); is(await field.inputValue() === second && seal(sn) === `${first} Opened` && await until(() => field.evaluate(el => el === document.activeElement)), 'a scan while the cursor is elsewhere goes into the field, and nothing is looked up', await field.inputValue()); await scanKeys(p, second); await settled(p); is(seal(sn) === `${second} on` && await until(async () => (await line()).startsWith(`Sealed: ${second}`)), 'one into the field is sent at once', `${seal(sn)} ${await w.said()}`);
  await press('wrong'); is(seal(sn) === `${first} Opened` && await until(() => field.isVisible()), '"Wrong number" takes it back, and the field is open for the right one', seal(sn)); const third = no(); await field.fill(first); await field.press('Enter'); await settled(p);
  is((await w.said()).includes(`${first} was used before.`) && seal(sn) === `${first} Opened`, 'a number that was used is refused', await w.said());
  await field.fill(third); await its.locator('[data-go]').click(); await settled(p); is(await until(async () => (await line()).startsWith(`Sealed: ${third}`)) && seal(sn) === `${third} on`, 'a new one is not', seal(sn));
  await press('past'); is(await until(async () => (await its.locator('[data-past] div').count()) === 2) && flat(await its.locator('[data-past]').innerText()).includes(`Seal opened: ${first}`), '"Earlier seals" lists them all', flat(await its.locator('[data-past]').innerText())); await w.shot('past');

  // ── The question at a return, with one check place ──
  await lend(sn); await w.scan(sn); is(await acts() === 'open,past', 'at a client it can only be opened', await acts()); await back();
  is(await q.isOpen() && (await q.text()).startsWith(`Is seal ${third} on it and intact? Another number on it counts as broken. Yes, intact: into stock No, broken (in check: View Check) Cancel Add a note`) && where(sn) === 'out Miller' && await q.box.evaluate(el => el === document.activeElement), 'a return asks, the box has the cursor, and nothing is booked', await q.text()); await w.shot('ask');
  await p.keyboard.press('Enter'); await settled(p); is(await q.isOpen() && where(sn) === 'out Miller', 'an Enter answers nothing');
  await q.press('cancel'); is(!await q.isOpen() && where(sn) === 'out Miller' && await card.locator('[data-act=back]').isEnabled() && await act('open').isEnabled(), '"Cancel" books nothing, and the buttons are there again');
  await back(); await q.press('yes'); is(where(sn) === 'shelf' && seal(sn) === `${third} on` && (await w.said()).includes('Seal Case (S/N ' + sn + '): seal intact, back in stock.'), 'yes: into stock', await w.said()); await w.shot('intact');
  const undo = p.locator('.toast [data-undo]:enabled').last();    // "Undo" counts from a moment after it came in
  is(await until(async () => { if (await undo.count()) await undo.click({ timeout: 2000 }).catch(() => {}); return where(sn) === 'out Miller'; }), 'a yes can be undone', where(sn)); await settled(p);
  await until(async () => await card.locator('[data-act=back]').count() === 1); await back(); is(await q.isOpen(), 'and the next return asks again'); await toasts(p);
  await q.press('note'); await q.box.locator('input').fill('Cable missing'); await q.press('no');
  is(where(sn) === 'check View Check (Cable missing)' && seal(sn) === `${third} Broken` && (await w.said()).includes('Seal Case (S/N ' + sn + '): seal broken, now in check: View Check.') && !(await toasts(p)).some(text => /Undo/.test(text)), 'no: in check with the note, and no "Undo"', `${where(sn)} ${await w.said()}`); await w.shot('broken');
  is(await acts() === 'put,after-all,past' && (await line()).startsWith(`Seal broken: ${third}, `), 'the card says that it is broken', `${await acts()} ${await line()}`);
  await press('after-all'); is(await until(async () => (await line()).startsWith(`Sealed: ${third}`)) && seal(sn) === `${third} on` && where(sn).startsWith('check'), '"Seal is intact after all": sealed again, and still in check', `${seal(sn)} ${where(sn)}`);
  await card.locator('[data-act=back]').click(); await settled(p); is(where(sn) === 'shelf' && !await q.isOpen(), 'released without a question: it is not a return', where(sn));

  // ── Two check places, and five ──
  only('View Check', 'View Bench'); await lend(sn); await w.scan(sn); await back(); is(await q.answers() === 'yes,no,cancel,note' && (await q.text()).includes('No, broken Cancel'), 'with two check places "No, broken" names none', await q.text());
  await q.press('no'); is(where(sn) === 'out Miller' && /place \d+,place \d+,cancel/.test(await q.answers()) && (await q.text()).includes('View Bench 0 in check'), 'and then asks for the place', `${await q.answers()} ${await q.text()}`); await w.shot('places');
  await q.press('', q.box.locator('[data-seal-answer^=place]', { hasText: 'View Bench' })); is(where(sn) === 'check View Bench' && seal(sn) === `${third} Broken`, 'the case is at the one that was chosen', where(sn));
  await press('put'); const fourth = no(); await field.fill(fourth); await field.press('Enter'); await settled(p); is(await until(() => seal(sn) === `${fourth} on`) && where(sn) === 'check View Bench', 'in check it gets a new seal', seal(sn)); await until(async () => (await line()).startsWith('Sealed')); await card.locator('[data-act=back]').click(); await settled(p);
  only('View Check', 'View Bench', 'View C3', 'View C4', 'View C5'); await lend(sn); await w.scan(sn); await back(); await q.press('no'); is(await q.box.locator('[data-seal-answer^=place]').count() === 4 && (await q.text()).includes('Show all 5'), 'of five places four are shown', await q.text()); await q.press('all'); is(await q.box.locator('[data-seal-answer^=place]').count() === 5, 'and then all'); await w.shot('five');
  await q.press('', q.box.locator('[data-seal-answer^=place]').last()); is(where(sn).startsWith('check '), 'booked there', where(sn)); only('View Check', 'View Bench');

  // ── Opened while it was away: into check, without the question whether it is intact ──
  await press('put'); await field.fill(no()); await field.press('Enter'); await settled(p); await until(async () => (await line()).startsWith('Sealed')); await card.locator('[data-act=back]').click(); await settled(p); await lend(sn); await w.scan(sn); await press('open'); await q.press('open'); await until(async () => (await line()).startsWith('Seal opened'));
  is(flat(await card.locator('[data-act=back]').innerText()) === 'Return, into check', 'the button says that it goes into check', await card.locator('[data-act=back]').innerText()); await back(); is(!/yes/.test(await q.answers()) && (await q.answers()).startsWith('place'), 'with two places only the place is asked for', await q.answers()); await q.press('cancel');
  only('View Check'); await back(); is(!await q.isOpen() && where(sn) === 'check View Check' && (await w.said()).includes('Seal Case (S/N ' + sn + '): In check: View Check'), 'with one it asks nothing', `${where(sn)} ${await w.said()}`);
  await press('put'); await field.fill(no()); await field.press('Enter'); await settled(p); await until(async () => (await line()).startsWith('Sealed')); await card.locator('[data-act=back]').click(); await settled(p);

  // ── The label of a check place, and of a shelf, after the case ──
  const offer = p.locator('[data-check-offer] [data-check]'), at = async (who, code) => { await lend(sn, who); await w.scan(sn, code); await offer.click(); await settled(p); };
  await at('Miller', label(check)); is(await q.answers() === 'yes,check,no,cancel' && (await q.text()).includes('Intact, but into check at View Check'), 'the label of a check place: a third answer', await q.text()); await w.shot('offer');
  await q.press('check'); is(where(sn) === 'check View Check' && seal(sn).endsWith(' on'), 'intact, but into check', `${where(sn)} ${seal(sn)}`); await w.scan(sn); await card.locator('[data-act=back]').click(); await settled(p);
  await at('Miller', label(check)); await q.press('yes'); is(where(sn) === 'shelf' && seal(sn).endsWith(' on'), 'intact, into stock, although the label is that of a check place', where(sn));
  await at('Miller', label(check)); await q.press('no'); is(where(sn) === 'check View Check' && seal(sn).endsWith(' Broken'), 'broken: there', where(sn));

  // ── "Open seal" beside a refusal, then the same button again ──
  if (name === 'window') { await install('CB-1', 'SC-2'); await install('CB-2', 'SC-2'); } await put('SC-2', no());
  await w.scan('CB-1'); await back(); is((await q.text()).startsWith('Seal Case (S/N SC-2) is sealed (') && await q.answers() === 'open,cancel', 'a part comes not out of a sealed case', await q.text()); await w.shot('refused'); await q.press('open'); is((await q.text()).startsWith('Open the seal?'), 'the seal is asked about', await q.text()); await q.press('open');
  is(seal('SC-2').endsWith(' Opened') && where('CB-1') === 'inside', 'opened, and the part is still inside', `${seal('SC-2')} ${where('CB-1')}`); await until(async () => await card.locator('[data-act=back]').count() === 1); await back(); is(where('CB-1') === 'shelf', 'the same button takes it out', where('CB-1'));
  await put('SC-2', no()); await w.scan('SC-2'); const into = card.locator('[data-into], button', { hasText: 'Install parts' }).last(); await into.click(); is(await q.isOpen() && (await q.text()).includes('is sealed ('), '"Install parts" in a sealed case asks for the seal first', await q.text()); await q.press('open'); await q.press('open'); is(seal('SC-2').endsWith(' Opened') && await until(() => p.locator('#scan-list, #term-list').first().isVisible()), 'and then goes on', seal('SC-2')); await w.shot('install');
  await install('CB-1', 'SC-2');
}

// ── The view of an item: rows, the question, and what can be taken back a minute after the message has gone ──
{ const q = question(page), its = serial => page.locator(`[data-piece="${unit(serial)}"] [data-seal]`), act = (serial, what) => its(serial).locator(`[data-do="${what}"]`), open = async () => { await page.goto(`/Inventory?open=${box}`); await page.locator('[data-piece]').first().waitFor(); await settled(page); }, unfold = async serial => { const s = its(serial).locator('summary'); if (!await its(serial).evaluate(el => el.open)) await s.click(); };
  const badge = serial => page.locator(`[data-piece="${unit(serial)}"] [data-seal-state]`).innerText().then(flat).catch(() => ''), alert = () => page.locator('#modal-alert').innerText().then(flat), back = serial => page.locator(`#active-checkouts-list [onclick^="handleCheckIn(${record(serial)},"]`);
  only('View Check'); await put('SC-3', 'I-1'); await lend('SC-3'); await open();
  ok(await badge('SC-3') === 'Sealed' && await badge('SC-4') === '' && await act('SC-4', 'put').isVisible() && flat(await its('SC-3').locator('summary').innerText()).startsWith('Sealed: I-1'), 'item: a sealed piece has a badge and a line to unfold, one that never had a seal only the button', await badge('SC-3')); await page.screenshot({ path: shots + 'item.png' });
  await back('SC-3').click(); await settled(page); ok(await q.isOpen() && (await q.text()).startsWith('Is seal I-1 on it and intact?') && await q.answers() === 'yes,no,cancel,note', 'item: a return asks', await q.text()); await page.screenshot({ path: shots + 'item-ask.png' });
  await q.press('cancel'); ok(where('SC-3') === 'out Miller' && await back('SC-3').isEnabled(), 'item: "Cancel" books nothing'); await page.locator(`#ci-notes-${record('SC-3')}`).fill('Lid is loose'); await back('SC-3').click(); await q.open(); ok(await q.box.locator('input').inputValue() === 'Lid is loose', 'item: the note that was typed is in the question');
  await q.press('no'); ok(where('SC-3') === 'check View Check (Lid is loose)' && seal('SC-3') === 'I-1 Broken' && (await alert()) === 'Seal Case (S/N SC-3): seal broken, now in check: View Check.' && await until(async () => await badge('SC-3') === 'Seal broken'), 'item: no', `${where('SC-3')} ${await alert()}`);
  { const past = new Date(Date.now() - 61e3).toISOString().replace('T', ' ').slice(0, 19); db("update Seals set EndedAt=? where Number='I-1'", past); db('update CheckoutRecords set CheckedOutAt=? where Id=?', past, record('SC-3')); } await open(); await unfold('SC-3'); await act('SC-3', 'after-all').click(); await settled(page); ok(await until(() => seal('SC-3') === 'I-1 on') && await until(async () => await badge('SC-3') === 'Sealed'), 'item: a minute later it is taken back', `${seal('SC-3')} ${await badge('SC-3')}`);
  await page.locator(`#active-checkouts-list [onclick^="handleCheckIn(${record('SC-3')},"]`).click(); await settled(page); ok(await until(() => where('SC-3') === 'shelf') && !await q.isOpen(), 'item: released without a question');
  await act('SC-4', 'put').click(); await its('SC-4').locator('input').fill('I-2'); await its('SC-4').locator('[data-go]').click(); await settled(page); ok(await until(async () => await badge('SC-4') === 'Sealed'), 'item: sealed in its row', await badge('SC-4')); await unfold('SC-4');
  await act('SC-4', 'wrong').click(); await settled(page); ok(seal('SC-4') === '' && await until(() => its('SC-4').locator('input').isVisible()), 'item: a wrong number is free again, and the field is open', seal('SC-4')); await its('SC-4').locator('input').fill('I-2'); await its('SC-4').locator('[data-go]').click(); await settled(page); ok(await until(() => seal('SC-4') === 'I-2 on'), 'item: and can be used', seal('SC-4')); await until(async () => await act('SC-4', 'look').count() === 1); await unfold('SC-4');
  await act('SC-4', 'look').click(); await q.press('yes'); await until(async () => await act('SC-4', 'wrong').count() === 0); await unfold('SC-4'); await act('SC-4', 'look').click(); await q.press('no'); ok(where('SC-4') === 'check View Check' && seal('SC-4') === 'I-2 Broken' && (await alert()).includes('seal broken, now in check: View Check.'), 'item: "Check seal" with no: into check', `${where('SC-4')} ${await alert()}`);
  await open(); await unfold('SC-3'); await act('SC-3', 'open').click(); await q.press('open'); ok(await until(async () => await badge('SC-3') === 'Seal opened') && seal('SC-3') === 'I-1 Opened', 'item: "Open seal"', `${await badge('SC-3')} ${seal('SC-3')}`); await page.screenshot({ path: shots + 'item-seals.png' });
  // A part of a sealed case, in the view of the part
  await put('SC-2', 'I-4'); await page.goto(`/Inventory?open=${c.cable}`); await page.locator('#active-checkouts-list button').first().waitFor(); await settled(page); const note = page.locator(`#ci-notes-${record('CB-1')}`); await note.fill('Worn'); const take = page.locator(`#active-checkouts-list [onclick^="handleCheckIn(${record('CB-1')},"]`); await take.click(); await settled(page);
  ok((await q.text()).startsWith('Seal Case (S/N SC-2) is sealed (I-4).'), 'item: a part of a sealed case', await q.text()); await q.press('open'); await q.press('open'); ok(await until(() => seal('SC-2') === 'I-4 Opened') && await until(async () => await take.isEnabled() && await note.inputValue() === 'Worn'), 'item: opened, and the note is still there', await note.inputValue()); await take.click(); await settled(page); ok(await until(() => where('CB-1') === 'shelf'), 'item: then it comes out', where('CB-1'));
}

// ── The overview ──
{ const q = question(page), row = serial => page.locator('li, .il-job', { has: page.locator(`[data-book="${record(serial)}"]`) }).last(), book = serial => page.locator(`[data-book="${record(serial)}"]`);
  await put('SC-5', 'D-1'); await put('SC-6', 'D-2'); for (const s of ['SC-5', 'SC-6']) { await lend(s, 'Huber'); old(s); } await page.goto('/'); await settled(page); const [five, six] = [record('SC-5'), record('SC-6')], button = id => page.locator(`[data-book="${id}"]`);
  await button(five).click(); await settled(page); ok(await q.isOpen() && (await q.text()).startsWith('Is seal D-1 on it and intact?') && where('SC-5') === 'out Huber', 'overview: a return asks', await q.text()); await page.screenshot({ path: shots + 'today-ask.png' });
  await q.press('cancel'); ok(where('SC-5') === 'out Huber' && await button(five).isEnabled(), 'overview: "Cancel"'); await button(five).click(); await q.press('yes'); ok(await until(() => where('SC-5') === 'shelf'), 'overview: yes', where('SC-5'));
  await button(six).click(); await q.press('no'); ok(await until(() => where('SC-6') === 'check View Check') && seal('SC-6') === 'D-2 Broken', 'overview: no', where('SC-6')); await page.goto('/'); await settled(page); ok(flat(await row('SC-6').innerText()).includes('Seal broken') && await book('SC-6').count() === 1, 'overview: what is in check says that its seal is broken', flat(await row('SC-6').innerText())); await page.screenshot({ path: shots + 'today-broken.png' });
}

// ── A sealed case in a bigger one, out of it by the label of a shelf ──
{ const w = window_(page), q = question(page); await put('SC-7', 'P-1'); const row = { itemId: box, quantity: 1, unitId: unit('SC-7') }; await post('scan/move', { requestId: 'case-in-case', intoUnitId: unit('SC-2'), rows: [row] }); ok(where('SC-7') === 'inside', 'a sealed case goes into an open one', where('SC-7'));
  await w.open(''); await w.scan('SC-7'); ok((await page.locator('[data-unit] [data-seal] [data-do]').evaluateAll(all => all.map(el => el.dataset.do))).join().startsWith('look,open'), 'inside a machine on the shelf its seal can be looked at'); await w.scan(label(shelf)); await page.locator('[data-parts-offer] [data-take]').click(); await settled(page);
  ok(await q.isOpen() && (await q.text()).startsWith('Is seal P-1 on it and intact?'), 'taken out by the label of a shelf: it asks', await q.text()); await q.press('no'); ok(where('SC-7') === 'check View Check' && seal('SC-7') === 'P-1 Broken', 'broken: into check, not onto that shelf', `${where('SC-7')} ${seal('SC-7')}`); }

ok(errors.length === 0, 'no script errors', errors.join('; '));
await browser.close(); summary();
