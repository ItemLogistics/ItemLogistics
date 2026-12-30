// t-scan-views-in.mjs <port>: the scan view Check In (#462), in the scan window and on the Terminal. The setting what happens to returned items, in its form. The chooser with no
// check place, one, several and more than four; which answer a row gets and its own switch; the label of a check place; a machine that comes back with its parts; what is not
// checked out and goes from the shelf into check; the two labels of a box; whose it was; what changed between the scan and the booking; whoever is picked and a job number; a mixed list without an answer;
// check places that cannot be read. By keyboard alone. A phone in German with a camera, light and dark. The views themselves: t-scan-views.mjs.
import { launch, ok, out as folder, summary, until, settled, toasts } from './lib.mjs';
import { asCamera, begin, flat, keep, label, shown, AT } from './scan-view-pages.mjs';
const { errors, sent, db, turn, add, shelf, check, client, held, browser, page, post, lend, as, window_, terminal, base } = await begin(+process.argv[2]);
turn(true); turn(true, 'machines');
const setting = value => db('insert or replace into AppSettings (Key, Value, UpdatedAt) values (?, ?, ?)', 'module.scan-views.returns', value, AT);
const laptop = add('In Laptop', 'IN-1', 12), cable = add('In Cable', 'IN-2', 60), ram = add('In RAM', 'IN-3', 20), dock = add('In Dock', 'IN-4', 20); add('In Glue', 'IN-5', 9, 0);
await page.goto('/'); const unit = async (itemId, serialNumber) => (await post('inventory/units/add', { itemId, serialNumber })).id;
const pieces = {}; for (const n of [1, 2, 3, 4, 5, 6]) pieces['IL-' + n] = await unit(laptop, 'IL-' + n);
const chips = []; for (const n of [1, 2, 3]) chips.push(await unit(ram, 'IR-' + n));
await post('scan/move', { requestId: 'in-parts', rows: chips.map(unitId => ({ itemId: ram, quantity: 1, recordId: null, moveAll: false, unitId })), locationId: null, check: null, to: null, clientId: null, jobNumber: null, intoUnitId: pieces['IL-1'] });

/** Which check places there are now: the first of these names is that of begin(). */
const places = async (...names) => { db('delete from CheckPlaces'); for (const name of names) { if (!db('select 1 from Locations where Name=?', name).length) db('insert into Locations (Name) values (?)', name); db('insert into CheckPlaces (LocationId) select Id from Locations where Name=?', name); } };
const placeId = name => db('select Id from Locations where Name=?', name)[0].Id;
/** Where a piece is: "Kim", "check View Check" or "" for the shelf */
const at = sn => { const r = db('select r.CheckedOutBy w, c.CheckoutRecordId c, l.Name n from CheckoutRecords r left join CheckRecords c on c.CheckoutRecordId=r.Id left join Locations l on l.Id=c.LocationId where r.UnitId=? and r.CheckedInAt is null and r.IsLost=0', pieces[sn])[0]; return !r ? '' : r.c ? 'check ' + r.n : r.w; };
const parts = () => db('select count(*) n from CheckoutRecords where InstalledInUnitId=? and CheckedInAt is null', pieces['IL-1'])[0].n;
/** All pieces and cables are on the shelf again, and these are with somebody */
const back = async () => { for (const { Id } of db('select Id from CheckoutRecords where InventoryItemId in (?, ?, ?) and CheckedInAt is null', laptop, cable, dock)) await post('inventory/checkin', { recordId: Id, notes: null }); };
const out = async (who, ...numbers) => { for (const sn of numbers) await lend(laptop, who, { unitId: pieces[sn] }); };

// ── The setting ──
await page.goto('/Settings?tab=modules&section=scan-views'); const form = page.locator('form', { has: page.locator('input[name=key][value=scan-views]') });
ok(await form.locator('[name=returns]:checked').inputValue() === 'ask' && (await form.locator('label:has(+ [name=returns]), [name=returns] + label').allInnerTexts()).map(flat).join() === 'Ask each time,Back in stock,Needs a check', 'the setting asks at first');
await form.locator('[name=returns][value=stock]').check(); await form.locator('button[type=submit]').click(); await page.locator('.alert-success, .toast').first().waitFor();
ok((await (await page.request.get('/api/scan/views')).json()).returns === 'stock', 'saved, the views know it'); await page.screenshot({ path: `${folder(process.argv[2])}in-setting.png` });

const staff = await as('viewstaff');
for (const w of [window_(staff), terminal(staff)]) {
  const { p, name } = w, inWindow = name === 'window', is = (cond, what, detail) => ok(cond, `${name}: ${what}`, detail);
  const says = async () => flat(await w.send.innerText()), box = w.l.locator('.scan-in'), choose = key => box.locator(`[data-in="${key}"]`), pressed = async key => await choose(key).getAttribute('aria-pressed') === 'true';
  const row = text => w.l.locator('[data-i]', { hasText: text }), check_ = text => row(text).locator('[data-act=check]'), line = text => w.l.locator('[data-line]', { hasText: text });
  const book = async () => { await w.send.click(); await settled(p); };
  await back(); await places('View Check'); setting('ask'); await out('Kim', 'IL-1', 'IL-2', 'IL-3'); await lend(cable, 'Ada', { quantity: 5 }); await lend(cable, 'Ben', { quantity: 2 });
  await p.goto('/Inventory'); await keep(p, null); await w.open();

  // ── It asks, and with one check place never for the place ──
  await w.tile('in').click(); await choose('stock').waitFor();
  is(await w.view() === 'in' && !await pressed('stock') && !await pressed('check') && !await box.locator('.scan-in-places').count() && flat(await choose('check').innerText()) === 'Needs a check View Check', 'nothing is chosen, and the only place is named, not asked for', flat(await box.innerText()));
  is(!await w.who.isVisible() && !await w.job.isVisible() && await w.send.isDisabled(), 'no "Where to", no job number');
  await w.scan('IL-1', 'IL-2');
  const kim = flat(await row('IL-1').locator('.text-muted[data-held]').innerText());
  is(/^Return from Kim · since .*20\d\d/.test(kim) && await says() === 'Choose where the items go' && await w.send.isDisabled(), 'each row says who had it and since when, and the button asks', `${kim}; ${await says()}`);
  await w.shot('in-asks');
  await choose('stock').click(); is(await says() === '2 back in stock' && await pressed('stock') && await w.send.isEnabled(), 'the first choice counts for the rows that were there', await says());
  await choose('check').click(); await w.scan('IL-3'); is(await says() === '2 back in stock, 1 to check at View Check', 'a later one only for later rows', await says());
  await check_('IL-2').click(); is(await says() === '1 back in stock, 2 to check at View Check' && await check_('IL-2').getAttribute('aria-pressed') === 'true', 'the switch of a row changes that row', await says());
  await w.shot('in-mixed'); await book();
  let body = sent.at(-1); is(!(await w.rows()).length && (await w.said()).startsWith('1 back in stock, 2 to check at View Check') && body.view === 'in' && body.locationId === check && body.rows.map(r => !!r.toStock).join() === 'true,false,false' && body.rows.every(r => r.recordId > 0), 'booked, both numbers are said', `${await w.said()} ${JSON.stringify(body)}`);
  is(at('IL-1') === '' && at('IL-2') === 'check View Check' && at('IL-3') === 'check View Check' && parts() === 3, 'each is where its row said, and the machine kept its three parts', [at('IL-1'), at('IL-2'), at('IL-3'), parts()].join());
  is(!await pressed('stock') && !await pressed('check'), 'the next list asks again');
  await out('Kim', 'IL-1'); await w.scan('IL-1'); await choose('check').click(); await book(); is(at('IL-1') === 'check View Check' && parts() === 3, 'also into check it comes with them', `${at('IL-1')} ${parts()}`);

  // ── Scanned again: it is in check, and what is on the shelf was not checked out ──
  await w.scan('IL-1', 'IL-4', 'IN-5', 'IN-3', 'V-100', label(shelf), 'NO-SUCH');
  is(!(await w.rows()).filter(text => !text.startsWith('In RAM')).length && flat(await line('IL-1').innerText()).startsWith('In Laptop (S/N IL-1) S/N IL-1 is in check. Release it first.') && await line('IL-1').locator('[data-line-open=review]').count() === 1, 'what is in check stays there, and has the way to Review', (await w.lines()).join(' | '));
  is(flat(await line('In Glue').innerText()).includes('Consumables are not returned here.') && flat(await line('NO-SUCH').innerText()).includes('No item found.') && flat(await w.l.locator('[data-scan-note]').innerText()) === 'This location is not used in this view.', 'consumables, unknown codes and other labels are none of it', (await w.lines()).join(' | '));
  await w.empty(); await w.scan('IL-4');
  is(flat(await line('IL-4').innerText()).startsWith('In Laptop (S/N IL-4) In Laptop (S/N IL-4) is not checked out. From the shelf into check View Check'), 'what is on the shelf can go from there into check', flat(await line('IL-4').innerText())); await w.shot('in-shelf');
  await line('IL-4').locator('[data-line-check]').click(); await settled(p); await until(async () => !await line('IL-4').count());
  body = sent.at(-1); is(at('IL-4') === 'check View Check' && !body.view && body.rows[0].recordId === 0 && (await w.said()).startsWith('1 item is in check at View Check.'), 'it is, and its line goes', `${at('IL-4')} ${await w.said()} ${JSON.stringify(body)}`);
  await p.route('**/api/scan/move', async route => { await route.fetch(); await route.abort(); }); await w.scan('IL-5'); await line('IL-5').locator('[data-line-check]').click(); await settled(p); await p.unroute('**/api/scan/move');
  const lost = sent.at(-1).requestId, inCheck = () => db('select count(*) n from CheckRecords')[0].n, had = inCheck(); is(await line('IL-5').count() === 1, 'without an answer its line stays'); await line('IL-5').locator('[data-line-check]').click(); await settled(p); await until(async () => !await line('IL-5').count());
  is(sent.at(-1).requestId === lost && inCheck() === had, 'and pressed again it is booked once');
  // Of an item without numbers a second one could be booked: scanned again in between it is still the same request, also after a proxy that gave up
  const loose = () => db('select coalesce(sum(r.Quantity), 0) n from CheckRecords c join CheckoutRecords r on r.Id=c.CheckoutRecordId where r.InventoryItemId=? and r.CheckedInAt is null', dock)[0].n, before = loose(), from = sent.length;
  await w.scan('IN-4'); for (const end of [route => route.abort(), route => route.fulfill({ status: 504, body: '' })]) { await p.route('**/api/scan/move', async route => { await route.fetch(); await end(route); }); await line('In Dock').locator('[data-line-check]').click(); await settled(p); await until(async () => await line('In Dock').locator('[data-line-check]').isEnabled()); await p.unroute('**/api/scan/move'); await w.scan('IN-4'); }
  await line('In Dock').locator('[data-line-check]').click(); await settled(p); await until(async () => !await line('In Dock').count());
  is(loose() === before + 1 && sent.length === from + 3 && new Set(sent.slice(from).map(r => r.requestId)).size === 1, 'nor does a scan in between book a second one', `${before} ${loose()} ${sent.slice(from).map(r => r.requestId).join()}`);

  // ── A box with the label of the item and the number of its piece, read by a hand scanner ──
  for (const codes of [['IN-1', 'IL-2'], ['IL-2', 'IN-1']]) {
    await back(); await out('Kim', 'IL-2'); await w.scan(...codes); await choose('stock').click();
    is(await says() === '1 back in stock' && await w.send.isEnabled() && (await w.l.locator('[data-less]').allInnerTexts()).join() === 'In Laptop: Less by 1: in the list by serial number.', `${codes[0]} first: both labels are one piece`, `${await says()} | ${(await w.rows()).join(' | ')}`);
    await w.shot('in-labels'); await book(); is(at('IL-2') === '' && !(await w.rows()).length && (await w.said()).startsWith('1 back in stock.'), 'and it is booked', `${at('IL-2')} ${await w.said()}`);
  }

  // ── Whose it was ──
  await lend(cable, 'Ada', { quantity: 5 }); await lend(cable, 'Ben', { quantity: 2 });
  await w.scan('IN-2', 'IN-2'); is(flat(await row('In Cable').innerText()).includes('Several people have it. Whose is it?') && (await row('In Cable').locator('[data-act=whose]').allInnerTexts()).map(flat).map(text => text.split(' ')[0]).join() === 'Ben,Ada', 'several people: it asks whose it was, and only them', flat(await row('In Cable').innerText()));
  await choose('stock').click(); await row('In Cable').locator('[data-act=whose]', { hasText: 'Ada' }).click(); is(await says() === '2 back in stock' && await w.send.isEnabled(), 'answered, it can be booked', await says());
  await row('In Cable').locator('[data-qty]').fill('6'); await row('In Cable').locator('[data-qty]').press('Tab'); is(await w.send.isDisabled() && flat(await row('In Cable').innerText()).includes('Ada has only 5 of them.'), 'never more than somebody has', flat(await row('In Cable').innerText()));
  await row('In Cable').locator('[data-qty]').fill('4'); await row('In Cable').locator('[data-qty]').press('Tab'); await book(); is(held(cable) === 'Ada 1, Ben 2', 'booked from that person', held(cable));

  // ── The setting preselects: the label of a check place takes what was scanned before ──
  await back(); setting('stock'); await out('Kim', 'IL-1', 'IL-2', 'IL-3', 'IL-4'); await w.open(); await until(() => pressed('stock'));
  await w.scan('IL-1', 'IL-2', 'IL-3'); is(await says() === '3 back in stock', 'as the setting says', await says());
  await w.scan(label(check)); is(await says() === '3 to check at View Check' && await pressed('check'), 'the label of a check place counts for all of them', await says());
  await w.empty(); await w.open(); await until(() => pressed('stock')); await w.scan('IL-1', 'IL-2', 'IL-3'); await choose('stock').click(); await w.scan(label(check), 'IL-4');
  is(await says() === '3 back in stock, 1 to check at View Check', 'after a press on "Back in stock" only for what comes later', await says()); await book();
  is(at('IL-1') + at('IL-2') + at('IL-3') === '' && at('IL-4') === 'check View Check' && await pressed('stock'), 'so it is booked, and the next list begins as the setting says', at('IL-4'));
  setting('check'); await w.open(); await until(() => pressed('check')); await out('Kim', 'IL-1'); await w.scan('IL-1'); is(await says() === '1 to check at View Check', 'the setting "Needs a check"', await says()); await w.empty();

  // ── Several check places: how full each is, the one used last, more than four ──
  setting('ask'); await places('View Check', 'Bench B', 'Bench C'); await w.open(); await choose('check').click();
  is(['IL-1', 'IL-2', 'IL-3', 'IL-4', 'IL-5', 'IL-6'].filter(sn => at(sn).startsWith('check')).join() === 'IL-4' && (await box.locator('.scan-in-places button').allInnerTexts()).map(flat).join() === 'Bench B 0 in check,Bench C 0 in check,View Check 1 in check', 'each place says how many are in check there', (await box.locator('.scan-in-places button').allInnerTexts()).map(flat).join());
  // The place that was scanned above is the one used last
  is(await pressed(`place ${check}`), 'the one used last is chosen'); await w.scan('IL-1'); await choose(`place ${placeId('Bench B')}`).click(); is(await says() === '1 to check at Bench B', 'another one counts for the whole list', await says());
  await w.shot('in-places'); await book(); is(at('IL-1') === 'check Bench B', 'and is booked', at('IL-1')); await choose('check').click(); await until(async () => flat(await choose(`place ${placeId('Bench B')}`).innerText()).endsWith('1 in check')); is(await pressed(`place ${placeId('Bench B')}`), 'its number goes up, and it is chosen the next time');
  // Deleted since: the others are asked about, a line on the shelf waits for a place as well
  await places('View Check', 'Bench C'); await w.open(); await out('Kim', 'IL-2'); await w.scan('IL-2', 'IL-6'); is(await line('IL-6').locator('[data-line-check]').isDisabled() && flat(await line('IL-6').locator('[data-line-check]').innerText()) === 'From the shelf into check Choose where the items go', 'the place used last is no check place any more: nothing is chosen', flat(await line('IL-6').innerText())); is(await box.locator('.scan-in-places button').count() === 2, 'the line alone brings the places to choose from'); await w.shot('in-line-place');
  await choose('check').click(); is(await says() === 'Choose where the items go' && await w.send.isDisabled(), 'and the button asks', await says());
  await choose(`place ${placeId('Bench C')}`).click(); is(await says() === '1 to check at Bench C' && await line('IL-6').locator('[data-line-check]').isEnabled(), 'until one is', await says());
  // One that was made a check place since the page asked
  await places('View Check', 'Bench C', 'Bench D'); await w.scan(label(placeId('Bench D'))); is(await says() === '1 to check at Bench D' && await until(async () => await choose(`place ${placeId('Bench D')}`).count() === 1), 'the label of a new one counts at once', await says());
  // Switched off between the scan and the booking
  await places('View Check', 'Bench C'); await book(); is((await w.said()).includes("'Bench D' is no longer a check place.") && at('IL-2') === 'Kim' && (await w.rows()).length === 1, 'one that is none any more is refused', await w.said());
  await until(async () => await says() === 'Choose where the items go'); is(!await choose(`place ${placeId('Bench D')}`).count(), 'and the places are read again', await says()); await choose(`place ${check}`).click(); await book(); is(at('IL-2') === 'check View Check', 'then it is booked at another one', at('IL-2')); await w.empty();
  // More than four: one button opens them all. A scanner after the mouse is a scan, not a press
  await places('View Check', 'Bench A', 'Bench B', 'Bench C', 'Bench D', 'Bench E'); await out('Kim', 'IL-3', 'IL-5'); await w.open(); await w.scan('IL-3'); await choose('check').click();
  is(await box.locator('.scan-in-places button').count() === 1 && await choose('places').getAttribute('aria-expanded') === 'false', 'more than four are behind one button', flat(await box.innerText())); await choose('places').click(); is(await box.locator('.scan-in-places button').count() === 7, 'which shows them all'); await w.shot('in-many');
  await choose(`place ${placeId('Bench E')}`).click(); await p.evaluate(() => new Promise(next => setTimeout(next, 220))); await p.keyboard.type('IL-5'); await p.keyboard.press('Enter'); await settled(p);
  is(await says() === '2 to check at Bench E' && (await w.rows()).length === 2 && flat(await choose('places').innerText()) === 'Bench E' && await choose('places').getAttribute('aria-expanded') === 'false', 'after the mouse a scan counts, and the place stays', `${await says()} ${flat(await box.innerText())}`); await w.empty();

  // ── No check place: nothing to choose ──
  await places(); await w.open(); await w.scan('IL-3', 'IL-6'); await until(async () => await says() === '1 back in stock');
  is(!await box.isVisible() && !await row('IL-3').locator('[data-act=check]').count() && !await line('IL-6').locator('[data-line-check]').count() && await says() === '1 back in stock', 'without a check place it goes back, and nothing asks', await says()); await w.shot('in-none'); await book(); is(at('IL-3') === '' && sent.at(-1).locationId === null, 'and it is there'); await w.empty();

  // ── Between the scan and the booking: returned, handed to somebody else, put into check ──
  await places('View Check'); await w.open(); const settle = async () => { await until(async () => (await w.rows()).length === 1); await settled(p); };
  for (const [what, change, says_] of [
    ['returned meanwhile', async record => post('inventory/checkin', { recordId: record, notes: null }), 'is not checked out.'],
    ['put into check meanwhile', async () => post('scan/move', { requestId: `race-${name}`, rows: [{ itemId: laptop, quantity: 1, recordId: null, moveAll: false, unitId: pieces['IL-3'] }], locationId: check, check: true, to: null, clientId: null, jobNumber: null }), 'is in check.']]) {
    await back(); await out('Kim', 'IL-3', 'IL-4'); await w.scan('IL-3', 'IL-4'); await choose('stock').click(); await change(db('select Id from CheckoutRecords where UnitId=? and CheckedInAt is null', pieces['IL-3'])[0].Id); const was = at('IL-3'); await book(); await settle();
    is(at('IL-4') === 'Kim' && at('IL-3') === was && (await line('IL-3').innerText()).includes(says_), `${what}: nothing is booked, and it is a line`, `${await w.said()} | ${(await w.lines()).join(' | ')}`); await book(); is(at('IL-4') === '' && !(await w.rows()).length, 'the other one can be', at('IL-4')); await w.empty();
  }
  await back(); await out('Kim', 'IL-3', 'IL-4'); await w.scan('IL-3', 'IL-4'); await choose('stock').click(); await post('inventory/checkin', { recordId: db('select Id from CheckoutRecords where UnitId=? and CheckedInAt is null', pieces['IL-3'])[0].Id, notes: null }); await out('Zoe', 'IL-3'); await book();
  is(at('IL-3') === 'Zoe' && at('IL-4') === 'Kim' && await until(async () => (await row('IL-3').innerText()).includes('Return from Zoe')), 'handed to somebody else meanwhile: nothing is booked, and the row says who has it now', `${await w.said()} | ${flat(await row('IL-3').innerText())}`); await w.empty();

  // ── Whoever is picked stays picked, and a job number does not get in ──
  turn(true, 'jobs'); await w.open(); await w.bar('out').click(); await w.scan('V-100'); await w.job.fill('J-55'); await w.bar('in').click(); await w.scan('IL-4'); await choose('stock').click(); await w.scan('V-200');
  is(flat(await w.l.locator('[data-scan-note]').innerText()) === 'Clients are not used in this view.' && await says() === '1 back in stock', 'a client number is only a note', await says());
  await p.evaluate(({ Huber }) => scans.client({ id: Huber, displayName: 'Huber', number: 'V-200' }), client); is(await says() === '1 back in stock', 'nor does one picked meanwhile', await says());
  await book(); body = sent.at(-1); is(at('IL-4') === '' && body.to === null && body.clientId === null && body.jobNumber === null, 'nothing of the client is booked', JSON.stringify(body));
  await w.bar('out').click(); is(await w.who.inputValue() === 'Miller' && await w.job.inputValue() === '', 'in Check Out the client is there again', await w.who.inputValue());
  // From Check Out: what is still with somebody comes back with one press, and lines say what is wrong in the view that is open
  await w.scan('IL-3', 'IN-5'); await line('IL-3').locator('[data-line-open=in]').waitFor(); is(await line('IL-3').locator('[data-line-open=in]').isDisabled(), '"Open Check In" waits for the rows'); await w.l.locator('[data-act=remove]').click(); await line('IL-3').locator('[data-line-open=in]').click(); await settled(p);
  is(await w.view() === 'in' && (await w.rows()).join().includes('In Laptop') && !(await w.lines()).length, 'then it takes the scan along', [...await w.rows(), '/', ...await w.lines()].join(' | ')); await w.empty();
  await w.scan('IL-6'); await w.bar('out').click(); is(flat(await line('IL-6').innerText()).includes('Not taken. Scan it again.') && !await line('IL-6').locator('[data-line-check]').count(), 'a line says it anew in another view', flat(await line('IL-6').innerText())); await w.empty();

  // ── The check places cannot be read, or come late ──
  await p.route('**/api/scan/views', route => route.abort()); await p.goto('/Inventory'); await keep(p, 'in'); if (inWindow) await shown(p, 'several'); else await p.goto('/Terminal'); await choose('again').waitFor(); await w.scan('IL-3');
  is(await w.view() === 'in' && (await w.rows()).length === 1 && await w.send.isDisabled() && flat(await box.innerText()) === 'No connection to the server. Try again', 'without the places it says so, and books nothing', flat(await box.innerText())); await w.shot('in-failed');
  await check_('IL-3').click(); await check_('IL-3').click(); is(await says() === '1 back in stock' && await w.send.isDisabled(), 'not even when the row has its answer', await says());
  await p.unroute('**/api/scan/views'); await choose('again').click(); await choose('stock').click(); is(await says() === '1 back in stock' && await w.send.isEnabled(), '"Try again" reads them', await says());

  // ── A mixed list without an answer ──
  await out('Kim', 'IL-5'); await w.scan('IL-5'); await check_('IL-5').click(); await p.route('**/api/scan/move', async route => { await route.fetch(); await route.abort(); }); await w.send.click(); await until(async () => await says() === 'Send again'); await p.unroute('**/api/scan/move');
  await w.open(); is(await w.view() === 'in' && await says() === 'Send again' && (await w.l.locator('[data-act=check]').evaluateAll(all => all.map(el => el.getAttribute('aria-pressed')))).join() === 'true,false' && await choose('stock').isDisabled(), 'after a reload it is there as it was, and cannot be changed');
  await w.send.click(); await settled(p); is((await w.said()).startsWith('1 back in stock, 1 to check at View Check') && at('IL-3') === '' && at('IL-5') === 'check View Check', 'sent again it is booked once, and both numbers are said', await w.said());

  // ── By keyboard alone ──
  await out('Kim', 'IL-3'); await w.scan('IL-3'); await choose('check').focus(); await p.keyboard.press('Enter'); is(await says() === '1 to check at View Check' && await choose('check').evaluate(el => el === document.activeElement), 'by keyboard: Enter chooses, and the cursor stays', await says());
  await p.keyboard.press('Shift+Tab'); await p.keyboard.press('Space'); await check_('IL-3').focus(); await p.keyboard.press('Space'); is(await says() === '1 back in stock', 'so does Space on the switch of a row', await says()); await w.send.focus(); await p.keyboard.press('Enter'); await settled(p); is(at('IL-3') === '', 'and on the button that books');
  turn(false); await w.open(); is(!await p.locator('#scan-views, .scan-in').count(), 'with the module off nothing of it is there'); turn(true); turn(false, 'jobs');
  // The module goes while the page is open: the list can still be booked. A page that asks for the places says that it is out of date
  await w.open(); await out('Kim', 'IL-3'); await w.scan('IL-3'); await choose('stock').click(); turn(false); await book(); is(at('IL-3') === '', 'switched off while a list waits it is booked all the same'); turn(true);
  const OLD = 'This page is out of date. Reload it and try again.'; await places('View Check', 'Bench B'); await w.open(); await out('Kim', 'IL-3'); await w.scan('IL-3'); await choose('stock').click(); await toasts(p); turn(false); await book();
  is(at('IL-3') === '' && await until(async () => (await toasts(p)).some(text => text.includes(OLD))), 'with several places, which are read again after it, the page says that it is out of date'); turn(true);
  await p.route('**/api/scan/views', route => route.abort()); await p.goto('/Inventory'); await keep(p, 'in'); if (inWindow) await shown(p, 'several'); else await p.goto('/Terminal'); await choose('again').waitFor(); await p.unroute('**/api/scan/views'); turn(false); await choose('again').click();
  is(await until(async () => flat(await box.innerText()) === OLD + ' Try again') && await w.send.isDisabled(), 'so does the chooser when it does not know the places yet', flat(await box.innerText())); turn(true);
}
await staff.context().close();

// ── A phone in German, with a camera ──
const eye = await launch('chromium', { args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });
for (const [theme, width] of [['light', 390], ['dark', 360]]) {
  const cam = await as('viewstaff', { viewport: { width, height: 740 }, isMobile: true, hasTouch: true, locale: 'de-DE' }, eye); await cam.addInitScript(theme => localStorage.setItem('it-theme', theme), theme); await asCamera(cam.context());
  const show = (...codes) => cam.evaluate(codes => { window.__show = () => codes; window.__seen = 0; }, codes), looked = n => until(() => cam.evaluate(n => __seen >= n, n)), reads = () => cam.evaluate(() => [...document.querySelectorAll('video')].some(v => v.srcObject));
  for (const w of [window_(cam), terminal(cam)]) {
    const { name } = w, is = (cond, what, detail) => ok(cond, `${name}, phone ${theme}: ${what}`, detail), says = async () => flat(await w.send.innerText()), box = w.l.locator('.scan-in');
    await back(); await places('View Check', 'Bench B', 'Bench C', 'Werkbank in der Prüfwerkstatt'); await out('Kim', 'IL-1', 'IL-2'); await cam.goto('/Inventory'); await keep(cam, null); await w.open('tap');
    is((await cam.locator('#scan-tiles [data-view]').allInnerTexts()).join() === 'Ausleihen,Zurückgeben,Prüfen,Teile,Alles', 'the tiles'); await w.shot(`in-phone-${theme}-tiles`); await w.tile('in').tap(); is(await until(reads), 'the tap on the tile starts the camera');
    // A box with both labels, beside others of its item without a number on the shelf: one thing in either order, wherever its piece is
    await post('scan/move', { requestId: `box-${name}-${theme}`, rows: [{ itemId: laptop, quantity: 1, recordId: null, moveAll: false, unitId: pieces['IL-5'] }], locationId: check, check: true, to: null, clientId: null, jobNumber: null });
    for (const [where, sku, sn, isRow] of [['in check', 'IN-1', 'IL-5'], ['installed', 'IN-3', 'IR-1'], ['with somebody', 'IN-1', 'IL-1', true]]) for (const codes of [[sku, sn], [sn, sku]]) {
      await show(codes[0]); await looked(6); await show(...codes); await looked(20); await settled(cam); await until(async () => [...await w.rows(), ...await w.lines()].join().includes(sn) || isRow && flat((await w.l.locator('[data-i]').allInnerTexts()).join()).includes(sn));
      const rows = (await w.l.locator('[data-i]').allInnerTexts()).map(flat), lines = await w.lines(), [one, none] = isRow ? [rows, lines] : [lines, rows];
      is(one.length === 1 && one[0].includes(sn) && !none.length, `a box with two labels, its piece ${where}, ${codes[0]} first: one ${isRow ? 'row' : 'line'}`, [...rows, '/', ...lines].join(' | '));
      await show(); await settled(cam); if (isRow && codes[0] === sn) continue;
      await looked(30); if (isRow) await w.l.locator('[data-act=remove]').tap(); else await w.l.locator('[data-line-close]').tap();
    }
    await show('IL-2'); await until(async () => (await w.rows()).length === 2); await show(label(check)); await until(async () => await says() === '2 in Prüfung: View Check'); await looked(12); await show('IL-6'); await w.l.locator('[data-line-check]').waitFor(); is(await box.locator('[data-in=check]').getAttribute('aria-pressed') === 'true', 'the camera reads the label of a check place', await says()); await show(); await settled(cam);
    is(await cam.evaluate(() => document.documentElement.scrollWidth) === width && await cam.locator('#scan-bar button, #scan-list button, #term-list button').evaluateAll(all => all.filter(el => el.checkVisibility()).every(el => el.getBoundingClientRect().height >= 40 && el.scrollWidth <= el.clientWidth + 1 && [...el.children].every(part => { const inner = part.getBoundingClientRect(), outer = el.getBoundingClientRect(); return inner.left >= outer.left && inner.right <= outer.right; }))), 'nothing is cut off, and everything can be tapped', (await cam.locator('#scan-bar button, #scan-list button, #term-list button').evaluateAll(all => all.filter(el => el.checkVisibility()).map(el => `${el.dataset.view ?? el.dataset.act ?? el.dataset.in}: ${el.getBoundingClientRect().height} ${el.scrollWidth}/${el.clientWidth}`))).join());
    const bench = box.locator('.scan-in-places button', { hasText: 'Werkbank' }); await bench.tap(); is(await says() === '2 in Prüfung: Werkbank in der Prüfwerkstatt' && await w.send.evaluate(el => el.scrollWidth <= el.clientWidth + 1 && el.getBoundingClientRect().right <= innerWidth), 'nor a long name on the button that books', await says()); await w.shot(`in-phone-${theme}-long`); await box.locator('.scan-in-places button', { hasText: 'View Check' }).tap();
    await box.scrollIntoViewIfNeeded(); await w.shot(`in-phone-${theme}`); const place = await w.send.evaluate(el => { const r = el.getBoundingClientRect(); return [r.top, r.bottom, innerHeight]; }); is(place[0] > 0 && place[1] <= place[2], 'the button that books is in reach', place.join());
    await w.l.locator('[data-act=check]').first().tap(); await w.send.scrollIntoViewIfNeeded(); await w.shot(`in-phone-${theme}-rows`); await w.l.locator('[data-line-check]').scrollIntoViewIfNeeded(); await w.l.evaluate(el => el.querySelector('[data-line-check]').scrollIntoView({ block: 'center' })); await w.shot(`in-phone-${theme}-line`); await w.send.tap(); await settled(cam); is((await w.said()).startsWith('1 zurück ins Lager, 1 in Prüfung: View Check'), 'booked', await w.said()); await w.empty();
  }
  await cam.context().close();
}
await eye.close();
// The setting in German, on a phone
const boss = await browser.newContext({ baseURL: base, locale: 'de-DE', viewport: { width: 390, height: 740 }, storageState: await page.context().storageState() }), narrow = await boss.newPage(); await narrow.addInitScript(() => localStorage.setItem('it-theme', 'dark')); await narrow.goto('/Settings?tab=modules&section=scan-views');
ok(flat(await narrow.locator('form', { has: narrow.locator('input[name=key][value=scan-views]') }).innerText()).includes('Was mit zurückgegebenen Artikeln geschieht') && await narrow.evaluate(() => document.documentElement.scrollWidth) === 390, 'the setting in German'); await narrow.screenshot({ path: `${folder(process.argv[2])}in-setting-de.png` }); await boss.close();
ok(errors.length === 0, 'no script errors', errors.join(' | ')); summary(); await browser.close();
