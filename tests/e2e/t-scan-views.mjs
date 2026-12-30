// t-scan-views.mjs <port>: the scan views (#462), in the scan window and on the Terminal. Off: nothing of them. On: the tiles, the bar, which view each
// way opens and what is remembered; Check Out: rows without a client, another client and its three answers, what is not in the list, the card over
// the list, a booking without an answer and after the module went off, two tabs. The view that cannot be left while rows wait or a code is looked
// up. A phone in German with a camera (its barcode detector is replaced): the camera in one tap, a box with two labels, the button in reach.
import { launch, ok, summary, until, settled, toasts, holds } from './lib.mjs';
import { asCamera, begin, card, flat, keep, kept, key, label, list, shown, shut } from './scan-view-pages.mjs';
const { base, errors, sent, db, turn, add, shelf, check, client, held, watching, watch, browser, page, post, lend, as, window_, terminal } = await begin(+process.argv[2]);
const drill = add('View Drill', 'VW-1', 40), saw = add('View Saw', 'VW-2', 40), gone = add('View Gone', 'VW-3', 1), box = add('View Box', 'VW-4', 5), one = add('View One', 'VW-6', 2); add('View Glue', 'VW-5', 90, 0);
await page.goto('/'); await lend(gone, 'Anna');
const piece = (await post('inventory/units/add', { itemId: box, serialNumber: 'VB-1' })).id; await post('inventory/units/add', { itemId: one, serialNumber: 'VO-1' });
await lend(box, 'Ben', { unitId: piece });

// ── Off, as in a new installation ──
const staff = await as('viewstaff');
for (const w of [window_(staff), terminal(staff)]) {
  await w.open(); ok(!await staff.locator('#scan-views, #scan-back').count() && await w.view() === null, `${w.name}: nothing of the views while their module is off`);
}
ok((await staff.request.get('/api/scan/views')).status() === 404, 'nor its route');
turn(true);
const viewer = await as('viewviewer'); await viewer.goto('/Inventory');
ok(!await viewer.locator('#scan-views').count() && (await viewer.request.get('/api/scan/views')).status() === 403, 'a Viewer has none, and gets 403'); await viewer.context().close();

for (const w of [window_(staff), terminal(staff)]) {
  const { p, name } = w, inWindow = name === 'window', title = async () => inWindow ? flat(await p.locator('#scanner-title').innerText()) : null;
  await p.goto('/Inventory'); await keep(p, null);

  // ── The tiles, and which view opens ──
  await w.open();
  ok(await w.view() === 'tiles' && (await p.locator('#scan-tiles [data-view]:not(.d-none)').allInnerTexts()).map(flat).join() === 'Check Out,Check In,Review,Everything' && !await list(w), `${name}: first the tiles, in their order, and no list`);
  if (inWindow) ok(await title() === 'What is next?', 'window: its title asks');
  await w.shot('tiles'); await w.tile('out').click();
  ok(await w.view() === 'out' && await list(w) && await w.bar('out').getAttribute('aria-pressed') === 'true' && await w.bar('everything').getAttribute('aria-pressed') === 'false', `${name}: a tile opens its view, and the bar says which`);
  ok(await w.field.evaluate(el => el === document.activeElement), `${name}: the cursor is in the scan field`);
  if (inWindow) ok(await title() === 'Check Out', 'window: the title is the name of the view');
  ok(!await p.locator('#scan-list-btn, #term-list-btn').filter({ visible: true }).count(), `${name}: no switch between one and several in it`);
  await w.open(); ok(await w.view() === 'out' && (await kept(p)).join() === 'out', `${name}: the next time it opens at once`);
  await w.bar('everything').click(); ok(await w.view() === 'everything' && (await kept(p)).join() === 'everything' && !await list(w), `${name}: "Everything" is one at a time at first, as ever`);
  await w.open(); ok(await w.view() === 'everything' && await list(w) === inWindow, `${name}: remembered too; "Scan several" is there with its button only`);
  if (inWindow) { await w.scan('VW-1'); await w.empty(); }
  await w.bar('out').click();
  if (inWindow) {
    // Any other way opens the window as ever, for this time only
    await shut(p); await shown(p, 'VW-1');
    ok(await card(p, 'View Drill') && await w.view() === 'everything' && await title() === 'Scan Item' && (await kept(p)).join() === 'out', 'window: with a code it is one item, and what is remembered stays');
    await shut(p); await shown(p, 'tap'); ok(await w.view() === 'out', 'window: "Scan" opens the view remembered');
  }

  // ── Check Out: rows without a client ──
  await w.scan('VW-1', 'VW-1', 'VW-5');
  ok((await w.rows()).length === 2 && await w.send.isDisabled() && flat(await w.send.innerText()) === 'Scan or enter who gets it', `${name}: items first, the button asks who gets them`, (await w.rows()).join(' | '));
  const asked = sent.length, out0 = held(drill); await w.field.press('Enter'); await settled(p); ok(sent.length === asked && held(drill) === out0, `${name}: Enter in the empty field books nothing`);
  // What does not fit is named and stays
  await w.scan('VW-3', 'NO-SUCH', 'VB-1', 'VO-1', 'VW-3');
  const lines = await w.lines();
  ok(lines.length === 3 && lines[0].startsWith('View Gone Only 0 available. Cannot check out 1.') && lines[1].startsWith('View Box (S/N VB-1)') && lines[2].startsWith('NO-SUCH No item found.'), `${name}: what is out and what nobody knows is not in the list, the same once`, lines.join(' | '));
  ok(await w.l.locator('[data-line="code NO-SUCH"] [data-line-open]').isDisabled() && lines[2].endsWith('No item found. Open Everything 3 scanned items are not booked yet. Book them or empty the list first.'), `${name}: "Open Everything" is off while rows wait, and says why`, lines[2]);
  ok(!await w.l.locator('[data-line-open="review"]').count(), `${name}: no button to a view there is not`);
  await w.scan(label(shelf)); ok(flat(await w.l.locator('[data-scan-note]').innerText()) === 'This location is not used in this view.' && (await w.lines()).length === 3, `${name}: the label of a shelf is only a note`);
  await w.bar('everything').click(); ok(await w.view() === 'out' && (await w.said()).startsWith('3 scanned items are not booked yet.') && (await w.rows()).length === 3, `${name}: the view stays while rows wait`, await w.said());
  await w.shot('list');

  // ── The card over the list ──
  await w.l.locator('[data-line-details]').first().click(); await settled(p);
  ok(await w.back.isVisible() && flat(await w.back.innerText()) === 'Back to Check Out' && !await list(w) && await p.locator(inWindow ? '#item-name' : '#term-item-name').innerText() === 'View Gone', `${name}: "Details" shows the card in its place`);
  await w.shot('card'); await w.back.click(); await settled(p); ok(await list(w) && (await w.rows()).length === 3 && (await w.lines()).length === 3, `${name}: back, and nothing is lost`);
  await w.l.locator('[data-line-details]').first().click(); await settled(p); await w.scan('VW-2'); ok(await list(w) && (await w.rows()).length === 4 && await w.back.isHidden(), `${name}: a scan closes the card and counts for the list`);
  // What becomes of a row's piece on its card shows in the row
  await w.l.locator('[data-i]', { hasText: 'VO-1' }).locator('[data-act=details]').click(); await settled(p);
  const unit = db("select Id from ItemUnits where SerialNumber='VO-1'")[0].Id;
  await lend(one, 'Clara', { unitId: unit }, p);
  await w.back.click(); await until(async () => (await w.lines()).length === 4);
  ok((await w.rows()).length === 3 && (await w.lines())[0].startsWith('View One (S/N VO-1)'), `${name}: a piece that went to somebody meanwhile is a line, no row`, (await w.lines()).join(' | '));
  const record = db('select Id from CheckoutRecords where UnitId=? and CheckedInAt is null', unit)[0].Id; await post('inventory/checkin', { recordId: record, notes: null });

  // ── Who gets it; another client while rows wait ──
  await w.scan('V-100'); ok(flat(await w.send.innerText()) === 'Check out 4 to Miller' && await w.ask.isHidden(), `${name}: a client for rows that had none is taken at once`, await w.send.innerText());
  const before = sent.length; await w.scan('V-200');
  ok(await w.ask.isVisible() && flat(await w.ask.innerText()) === '4 are for Miller. What about Huber? Check out 4 to Miller Check out to Huber instead Cancel' && await w.send.isDisabled(), `${name}: another one is asked about`, await w.ask.innerText());
  await w.shot('question'); await w.scan('VW-2'); await w.field.press('Enter'); await settled(p);
  ok((await w.rows()).length === 3 && sent.length === before && (await w.said()).endsWith('Not taken. Scan it again.'), `${name}: until it is answered no scan counts and Enter books nothing`, await w.said());
  await w.ask.locator('[data-ask=cancel]').click(); ok(await w.ask.isHidden() && await w.who.inputValue() === 'Miller', `${name}: "Cancel" changes nothing`);
  await w.scan('V-200'); await w.ask.locator('[data-ask=instead]').click(); ok(await w.who.inputValue() === 'Huber' && flat(await w.send.innerText()) === 'Check out 4 to Huber', `${name}: all of them for the other one`);
  await w.scan('V-100');
  // Refused: nothing else changes, and nobody is taken over
  await p.route('**/api/scan/move', route => route.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ error: 'Refused for the test.' }) }));
  await w.ask.locator('[data-ask=book]').click(); await settled(p); await p.unroute('**/api/scan/move');
  ok((await w.rows()).length === 3 && await w.who.inputValue() === 'Huber' && await w.ask.isHidden() && held(drill) === out0, `${name}: a refused booking leaves the rows with the first one`, await w.said());
  await w.scan('V-100'); const had = held(drill); await w.ask.locator('[data-ask=book]').click(); await settled(p); await until(async () => await w.who.inputValue() === 'Miller');
  const body = sent.at(-1); ok(body.view === 'out' && body.to === 'Huber' && body.clientId === client.Huber && body.rows.every(r => !r.recordId) && held(drill) !== had && held(drill).includes('Huber') && await w.who.inputValue() === 'Miller' && !(await w.rows()).length, `${name}: booked for the first, then the other one is chosen`, `${held(drill)}; ${JSON.stringify(body)}`);
  ok((await w.lines()).length === 4 && (await w.said()).endsWith('4 scans are not in the list.'), `${name}: what was not in the list is still named, also in the message`, await w.said());
  await w.shot('booked');

  // ── A line that was taken later, 20 more scans, the notes ──
  for (let i = 0; i < 20; i++) await w.scan('NIX-' + i);
  ok((await w.l.locator('[data-line]').count()) === 20 && await w.l.locator('[data-line-more]').isVisible() && flat(await w.l.locator('.scan-lines .badge').innerText()) === '24', `${name}: twenty lines, the rest with one tap`);
  await w.l.locator('[data-line-more]').click(); ok((await w.l.locator('[data-line]').count()) === 24, `${name}: all of them`);
  await w.scan('VO-1'); ok(!(await w.lines()).some(text => text.includes('VO-1')) && await w.l.locator('[data-i]', { hasText: 'VO-1' }).count() === 1, `${name}: taken after all, its line goes`, (await w.rows()).join());
  await w.empty(); await w.l.locator('[data-act=undo]').click(); ok((await w.rows()).length === 1, `${name}: an emptied list comes back`);
  await w.empty();

  // ── Nothing of a view stays in the next one ──
  await w.who.fill('Somebody'); await w.job.fill('J-77'); await w.bar('everything').click();
  if (!await list(w)) await p.locator(inWindow ? '#scan-list-btn' : '#term-list-btn').click();
  ok(await w.view() === 'everything' && (await w.who.inputValue()) !== 'Somebody' && await w.job.inputValue() === '' && await w.who.getAttribute('aria-label') === 'Where to', `${name}: a typed name and a job number do not go along`, await w.who.inputValue());
  await w.scan(label(shelf)); ok(flat(await w.l.innerText()).includes('View Shelf'), `${name}: a shelf in "Everything"`); await w.bar('out').click();
  ok(!flat(await w.l.innerText()).includes('View Shelf') && await w.who.isVisible() && await w.who.getAttribute('aria-label') === 'Client', `${name}: not in Check Out`);
  await w.bar('everything').click(); if (!await list(w)) await p.locator(inWindow ? '#scan-list-btn' : '#term-list-btn').click();
  await w.scan('VW-1'); await w.bar('out').click(); ok(await w.view() === 'everything' && (await w.said()).startsWith('1 scanned item is not booked yet.'), `${name}: rows of "Everything" keep it too`, await w.said());
  await w.empty(); await w.bar('out').click();

  // ── A code that is still looked up when the view changes ──
  let go; const held_ = new Promise(done => { go = done; }); await p.route('**/api/scan?code=VW-2*', async route => { await held_; await route.continue(); });
  await key(p, 'VW-2'); await w.bar('everything').click(); go(); await settled(p); await p.unroute('**/api/scan?code=VW-2*');
  ok(await w.view() === 'everything' && (await w.said()).includes('VW-2') && (await w.said()).includes('Scan it again.') && !(await w.rows()).length, `${name}: it is named and in neither list`, await w.said());
  await w.bar('out').click();

  // ── What the views can offer is never waited for ──
  await p.route('**/api/scan/views', () => { /* no answer */ }); await p.goto('/Inventory');
  if (inWindow) await shown(p, 'several'); else await p.goto('/Terminal'); await until(async () => await w.view() === 'out');
  await key(p, 'VW-2'); await w.l.locator('[data-i]').first().waitFor(); await w.who.fill('Slow'); await w.send.click(); await until(async () => !(await w.rows()).length);
  ok(held(saw).includes(`Slow ${inWindow ? 1 : 2}`), `${name}: it books without that answer`); await p.unrouteAll(); await holds(p.context());

  // ── A booking without an answer: the view comes back with it ──
  await w.open(); await w.scan('VW-1'); await w.who.fill('Lost' + name); await p.route('**/api/scan/move', async route => { await route.fetch(); await route.abort(); });
  await w.send.click(); await until(async () => flat(await w.send.innerText()) === 'Send again'); await p.unroute('**/api/scan/move');
  await keep(p, 'everything');
  await w.open(); ok(await w.view() === 'out' && flat(await w.send.innerText()) === 'Send again' && (await w.rows()).length === 1, `${name}: after a reload its view opens, whatever is remembered`, await w.view());
  await w.bar('everything').click(); ok(await w.view() === 'out', `${name}: and it stays while the booking is open`);
  turn(false); await w.open(); if (inWindow && !await list(w)) await p.locator('#scan-list-btn').click();
  ok(!await p.locator('#scan-views').count() && flat(await w.send.innerText()) === 'Send again', `${name}: with the module off meanwhile it is there too`);
  await w.send.click(); await settled(p); await until(async () => !(await w.rows()).length);
  ok(held(drill).split(', ').includes(`Lost${name} 1`) && sent.at(-1).view === 'out', `${name}: sent again it is booked once`, held(drill));
  ok(await w.who.getAttribute('aria-label') === 'Where to', `${name}: then the list is the one for everything`); turn(true);

  // ── Released after ten minutes ──
  const timed = await browser.newContext({ baseURL: base, locale: 'en-US', viewport: { width: 1300, height: 950 }, storageState: await p.context().storageState() }); await watching(timed);
  const late = watch(await timed.newPage()); await late.clock.install(); const v = inWindow ? window_(late) : terminal(late);
  const scan = async c => { await late.evaluate(() => document.activeElement?.blur()); await late.clock.runFor(300); await late.keyboard.type(c); await late.keyboard.press('Enter'); await late.clock.runFor(100); await settled(late); await late.clock.runFor(100); };
  await late.goto(inWindow ? '/Inventory' : '/Terminal'); if (inWindow) { await late.evaluate(() => scanSeveralNow()); await late.clock.runFor(1000); }
  await v.bar('out').click(); await late.clock.runFor(300); await scan('V-100'); await scan('VW-1'); await late.clock.runFor(10 * 60000 + 1000);
  ok(await v.send.isEnabled(), `${name}: ten minutes later the button is there`, await v.send.innerText()); await v.send.click(); await late.clock.runFor(300); await settled(late); ok((await v.rows()).length === 1, `${name}: but the client has to be chosen again`, await v.said());
  await scan('V-200'); ok(await v.ask.isVisible(), `${name}: another client is asked about all the same`); const first = held(drill); await v.ask.locator('[data-ask=book]').click(); await settled(late); await late.clock.runFor(300);
  await until(async () => await v.who.inputValue() === 'Huber'); ok(held(drill) !== first && sent.at(-1).to === 'Miller' && sent.at(-1).clientId === client.Miller && await v.who.inputValue() === 'Huber', `${name}: the answer that names the first one picks them again`, held(drill));
  await timed.close();
  await keep(p, 'out');
}

// ── Only the scan window: closing it, what other pages open, "Choose in the list", two tabs ──
const w = window_(staff); await w.open(); await w.scan('V-100', 'VW-1', 'NO-SUCH'); await toasts(staff); await shut(staff);
ok(await until(async () => (await toasts(staff)).some(text => text.startsWith('1 scan is not in the list.'))), 'closing the window names what is not in the list');
await shown(staff, 'VW-2'); ok(await card(staff, 'View Saw') && await w.view() === 'everything' && !await list(w), 'one item opens over rows that wait');
await keep(staff, 'everything');
await staff.locator('#scan-list-btn').click(); ok(await w.view() === 'out' && (await w.rows()).length === 1 && (await w.lines()).length === 1, '"Scan several" leads to the view of the rows that wait');
await shut(staff); await shown(staff, 'several'); ok(await w.view() === 'out' && (await w.rows()).length === 1, 'so does the button of the desk, also when another tab chose another view');
await w.send.click(); await settled(staff); ok(!(await w.rows()).length && held(drill).includes('Miller'), 'and they are booked', held(drill)); await w.empty();
// The label of a place after an item asks where it was; the way to the list is off while a view has rows
for (const who of ['Dora', 'Emil']) await lend(saw, who, {}, staff);
for (const waits of [true, false]) {
  await w.open(); if (await w.view() !== 'out') await w.bar('out').click(); if (waits) await w.scan('VW-1');
  await shut(staff); await shown(staff, 'VW-2'); ok(await card(staff, 'View Saw'), 'one item again'); await settled(staff); await w.scan(label(check)); const choose = staff.locator('#scannerModal [data-choose]');
  ok(await choose.isDisabled() === waits && flat(await choose.locator('..').innerText()).includes('1 scanned item is not booked yet.') === waits, `"Choose in the list" ${waits ? 'is off while rows of a view wait, and says why' : 'is there without them'}`);
  if (!waits) { await choose.click(); await settled(staff); ok(await w.view() === 'everything' && await list(w) && (await w.rows()).length === 1 && flat(await w.l.innerText()).includes('View Check'), 'and it leads to the list of "Everything"', await w.view()); await w.empty(); }
}
ok((await kept(staff)).join() === 'out', 'which is not remembered'); await shut(staff);
// By keyboard alone, and another account on this device begins with the tiles
await staff.goto('/?scan=1'); await staff.locator('#scannerModal.show').waitFor(); await until(async () => await w.view() === 'out'); await w.bar('everything').focus(); await staff.keyboard.press('Enter'); ok(await w.view() === 'everything', '"/?scan=1" opens the view remembered, and Enter on a button changes it');
const other = watch(await (await browser.newContext({ baseURL: base, locale: 'en-US', storageState: await page.context().storageState() })).newPage()); await other.goto('/Inventory');
await other.evaluate(state => { for (const [k, v] of state) localStorage.setItem(k, v); }, await staff.evaluate(() => Object.entries(localStorage))); await shown(other, 'several'); ok(await window_(other).view() === 'tiles', 'another account of this device is asked itself'); await other.context().close();

// ── A phone in German, dark, with a camera ──
const eye = await launch('chromium', { args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] }), phone = { viewport: { width: 360, height: 640 }, isMobile: true, hasTouch: true, locale: 'de-DE', colorScheme: 'dark' };
const cam = await as('viewstaff', phone, eye); await cam.addInitScript(() => localStorage.setItem('it-theme', 'dark')); await asCamera(cam.context());
const show = (...codes) => cam.evaluate(codes => { window.__show = () => codes; window.__seen = 0; }, codes), looked = n => until(() => cam.evaluate(n => __seen >= n, n)), reads = () => cam.evaluate(() => [...document.querySelectorAll('video')].some(v => v.srcObject));
// Out of the picture long enough to count again (GONE_MS in barcode-scanner.js)
const away = async () => { await show(); await looked(12); };
const wide = () => cam.evaluate(() => document.documentElement.scrollWidth);
for (const w of [window_(cam), terminal(cam)]) {
  const { name } = w, inWindow = name === 'window'; await cam.goto('/Inventory'); await keep(cam, null);
  ok(await cam.evaluate(() => document.documentElement.getAttribute('data-bs-theme')) === 'dark', `${name}, phone: in dark`);
  await w.open('tap'); ok(await w.view() === 'tiles' && !await reads() && (await cam.locator('#scan-tiles [data-view]:not(.d-none)').allInnerTexts()).map(flat).join() === 'Ausleihen,Zurückgeben,Prüfen,Alles', `${name}, phone: the tiles, without the camera`);
  ok(await cam.locator('#scan-tiles [data-view]').evaluateAll(all => all.filter(el => el.checkVisibility()).every(el => el.getBoundingClientRect().height >= 72 && el.scrollWidth <= el.clientWidth)) && await wide() === 360, `${name}, phone: large tiles, nothing cut off`); await w.shot('phone-tiles');
  await w.tile('out').tap(); ok(await until(reads), `${name}, phone: the tap on a tile starts the camera`);
  if (inWindow) ok(await cam.locator('.scan-now').isVisible() && flat(await cam.locator('#scan-now').innerText()) === 'Ausleihen', 'phone: one line names the view');
  // Held in front of the camera: one row, one line, no matter how long
  await show('VW-1'); await w.l.locator('[data-i]').first().waitFor(); await looked(12); await settled(cam); ok(await w.l.locator('[data-qty]').inputValue() === '1' && await reads(), `${name}, phone: one label counts once, and the camera goes on`);
  await show('VW-3'); await w.l.locator('[data-line]').first().waitFor(); await looked(15); await settled(cam); ok((await w.lines()).length === 1, `${name}, phone: what is out is one line, however long it is seen`, (await w.lines()).join(' | '));
  await show(label(shelf)); await looked(12); await settled(cam); ok((await w.lines()).length === 1, `${name}, phone: the label of a shelf beside it is none`);
  // A box with the label of the item and the number of its piece, which Ben has: one thing, no row for it
  for (const codes of [['VW-4', 'VB-1'], ['VB-1', 'VW-4']]) {
    await away(); await show(codes[0]); await looked(6); await settled(cam); await show(...codes); await looked(20); await settled(cam); await until(async () => (await w.lines()).some(text => text.includes('VB-1')));
    ok((await w.lines()).filter(text => text.includes('View Box')).length === 1 && !(await w.rows()).some(text => text.includes('View Box')), `${name}, phone: a box with two labels, ${codes[0]} first, is one line and no row`, [...await w.lines(), '/', ...await w.rows()].join(' | '));
    await w.l.locator('[data-line]', { hasText: 'VB-1' }).locator('[data-line-close]').tap();
  }
  await show('V-200'); await until(async () => flat(await w.send.innerText()) === '1 an Huber ausleihen'); await show(); await settled(cam);
  const place = await w.send.evaluate(el => { el.closest('.modal-body, body').scrollTo(0, 0); const r = el.getBoundingClientRect(); return [r.top, r.bottom, innerHeight]; }); ok(place[0] > 0 && place[1] <= place[2], `${name}, phone: the button that books is in reach without scrolling`, place.join());
  ok(await wide() === 360 && await w.l.locator('button').evaluateAll(all => all.filter(el => el.checkVisibility()).every(el => el.getBoundingClientRect().height >= 40)), `${name}, phone: it fits, and everything can be tapped`, [await wide(), ...await w.l.locator('button').evaluateAll(all => all.filter(el => el.checkVisibility()).map(el => `${el.dataset.act ?? el.className}: ${el.getBoundingClientRect().height}`))].join()); await w.shot('phone-list');
  await show('V-100'); await w.ask.waitFor(); await show(); ok(flat(await w.ask.innerText()).startsWith('1 ist für Huber. Wie geht es mit Miller weiter?'), `${name}, phone: the camera asks about another client too`, await w.ask.innerText()); await w.shot('phone-question');
  const free = await w.ask.locator('[data-ask=cancel]').evaluate(el => { el.scrollIntoView({ block: 'center' }); const r = el.getBoundingClientRect(); return el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)); }); ok(free, `${name}, phone: its answers are not covered`);
  await w.ask.locator('[data-ask=book]').tap(); await settled(cam); await until(async () => await w.who.inputValue() === 'Miller'); ok(!(await w.rows()).length && (await w.lines()).length === 1 && (await w.said()).endsWith('1 Scan ist nicht in der Liste.'), `${name}, phone: booked, the line stays`, await w.said());
  if (inWindow) { await cam.locator('[data-other]').tap(); ok(await w.view() === 'tiles' && !await reads(), 'phone: "Andere Ansicht" shows the tiles and stops the camera'); await shut(cam); }
}
await cam.goto('/Inventory'); await cam.getByRole('button', { name: 'Scannen' }).first().tap(); ok(await until(reads) && await window_(cam).view() === 'out', 'phone: with a view remembered one tap on "Scannen" opens it with the camera');
await eye.close();
ok(errors.length === 0, 'no script errors', errors.join(' | ')); summary(); await browser.close();
