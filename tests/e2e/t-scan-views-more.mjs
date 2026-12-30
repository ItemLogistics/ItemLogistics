// t-scan-views-more.mjs <port>: the scan views (#462) beside other ways to work, in the scan window and on the Terminal, with "Installed Parts" and "Contracts" on. A client
// chosen by hand while rows wait; what does not fit any more when it is scanned again; a code with only similar names, scanned and typed; a full list; the card of a client's
// machine; a line read again after its card. Typing in the search field of the Terminal. A machine and a contract, each before a change of view. The scan window closed and opened
// again: whom it is for, its title, a booking still on its way, and the page that is not loaded again under a line. Ten minutes later, each answer. A phone: another client and
// a refusal by camera, a code with similar names, the button above the keyboard. The views themselves: t-scan-views.mjs.
import { launch, ok, summary, until, settled } from './lib.mjs';
import { asCamera, begin, card, flat, keep, kept, label, list, shown, shut } from './scan-view-pages.mjs';
const { base, errors, sent, db, turn, add, shelf, client, held, watching, watch, browser, page, post, lend, as, window_, terminal } = await begin(+process.argv[2]);
for (const module of ['scan-views', 'machines', 'services']) turn(true, module);
const drill = add('More Drill', 'MW-1', 90), saw = add('More Saw', 'MW-2', 90), laptop = add('More Laptop', 'MW-3', 4), lone = add('More Lone', 'MW-4', 9); add('Gyroscope', 'MW-5', 9);
await page.goto('/'); const unit = async (itemId, serialNumber) => (await post('inventory/units/add', { itemId, serialNumber })).id, one = await unit(laptop, 'ML-1'), two = await unit(laptop, 'ML-2'); await unit(laptop, 'ML-3');
await post('machines/client/add', { clientId: client.Miller, name: 'Office PC', number: 'PC-1' }); const entry = (await post('services/add', { clientId: client.Miller, name: 'Updates' })).id;
/** What is out of an item comes back. */
const back = async (...items) => { for (const itemId of items) for (const { Id } of db('select Id from CheckoutRecords where InventoryItemId=? and CheckedInAt is null', itemId)) await post('inventory/checkin', { recordId: Id, notes: null }); };
/** The first page of an account asks which view; from then on it is this one. */
const remember = async (w, view) => { await w.open(); if (await w.view() === 'tiles') await w.tile(view).click(); await keep(w.p, view); await w.open(); };
const says = async w => flat(await w.send.innerText()), place = w => w.l.locator('.alert-primary').innerText().then(flat);

const staff = await as('viewstaff');
for (const w of [window_(staff), terminal(staff)]) {
  const { p, name } = w, inWindow = name === 'window', is = (cond, what, detail) => ok(cond, `${name}: ${what}`, detail), title = async () => flat(await p.locator('#scanner-title').innerText());
  const picker = p.locator(inWindow ? '#search-results-picker' : '#term-picker'), several = async () => { if (!await list(w)) await p.locator(inWindow ? '#scan-list-btn' : '#term-list-btn').click(); };
  await back(laptop, lone); await remember(w, 'out');

  // ── A client chosen by hand is no accident: no question ──
  await w.scan('V-100', 'MW-1', 'MW-2'); await w.who.click(); await w.who.fill('Hub'); await w.l.locator('.client-row', { hasText: 'Huber' }).first().click(); await settled(p);
  is(await w.ask.isHidden() && await says(w) === 'Check out 2 to Huber' && await w.send.isEnabled(), 'a client chosen by hand counts at once, also while rows wait for another one', await says(w));

  // ── Scanned again after somebody else took it: a line, and its row is gone ──
  await w.scan('ML-1'); is((await w.rows()).length === 3, 'a piece that is there is a row', (await w.rows()).join(' | '));
  await lend(laptop, 'Clara', { unitId: one }); await w.scan('ML-1');
  is((await w.rows()).length === 2 && !(await w.rows()).join().includes('ML-1') && (await w.lines()).length === 1 && (await w.lines())[0].includes('Clara'), 'scanned again after somebody took it, it is a line and no row', [...await w.rows(), '/', ...await w.lines()].join(' | '));
  is(await says(w) === 'Check out 2 to Huber' && await w.send.isEnabled(), 'and the others can be booked', await says(w));
  await w.scan('MW-4'); await lend(lone, 'Clara', { quantity: 9 }); await w.scan('MW-4');
  is((await w.rows()).length === 2 && (await w.lines())[0].startsWith('More Lone Only 0 available.'), 'so is one without a number of which nothing is left', [...await w.rows(), '/', ...await w.lines()].join(' | '));

  // ── A line is read again after its card ──
  const line = w.l.locator('[data-line]', { hasText: 'ML-1' }); await line.locator('[data-line-details]').click(); await settled(p); await back(laptop); await w.back.click();
  is(await until(async () => flat(await line.innerText()).includes('Not taken. Scan it again.')) && (await w.rows()).length === 2, 'after its card a line says that it would fit now, and is no row by itself', flat(await line.innerText()));
  await w.scan('ML-1'); is(!await line.count() && (await w.rows()).length === 3, 'scanned, it is one');
  await back(lone); await w.empty();

  // ── Only similar names: unknown for a scan, a choice for who typed it ──
  await w.scan('GYRO-SCOEP'); is((await w.lines()).length === 1 && (await w.lines())[0].startsWith('GYRO-SCOEP No item found.') && !await picker.isVisible(), 'a scanned code nobody has is a line, although there are similar names', (await w.lines()).join(' | '));
  await w.empty(); if (inWindow) await p.locator('label[for=modal-search-name]').click(); await w.field.click(); await p.keyboard.type('gyrosocpe', { delay: 70 }); await p.evaluate(() => new Promise(next => setTimeout(next, 100))); await p.keyboard.press('Enter'); await settled(p);
  is(await picker.isVisible() && (await picker.innerText()).includes('Gyroscope') && !(await w.lines()).length, 'typed by hand the similar ones are to choose from');
  await picker.getByRole('button', { name: 'Gyroscope' }).click(); await settled(p); is((await w.rows()).join().includes('Gyroscope') && await w.view() === 'out', 'and the chosen one is a row', (await w.rows()).join(' | ')); await w.empty(); if (inWindow) await p.locator('label[for=modal-search-sku]').click();

  // ── A client's machine: its card over the list ──
  await w.scan('MW-1', 'PC-1'); is((await w.lines())[0].startsWith('Office PC (S/N PC-1)') && (await w.rows()).length === 1, "a client's machine is a line", (await w.lines()).join(' | '));
  await w.l.locator('[data-line-details]').first().click(); await settled(p); is(await w.back.isVisible() && !await list(w) && flat(await p.locator(inWindow ? '#scannerModal .modal-body' : '#term-app').innerText()).includes('Office PC'), 'and "Details" shows its card'); await w.shot('machine');
  await w.back.click(); await settled(p); is(await list(w) && (await w.rows()).length === 1 && (await w.lines()).length === 1, 'the way back'); await w.empty();

  // ── The list is full ──
  await w.scan('MW-1'); await p.evaluate(async id => { const item = await itemStatus(id); for (let n = 1e6; scans.list.size() < 200; n++) scans.list.add({ ...item, id: n }); }, drill);
  await w.scan('MW-2'); is(await p.evaluate(() => scans.list.size()) === 200 && (await w.lines())[0]?.startsWith('More Saw At most 200 items fit in one list.'), 'the 201st is a line', (await w.lines()).join(' | ')); await w.empty(); await p.evaluate(() => scans.list.begin('out'));

  // ── Typing in the search field of the Terminal: matches over the list, and nothing of the view goes ──
  if (!inWindow) {
    await w.open(); if (await p.evaluate(() => !!scans.list.target())) { await w.who.fill(''); await w.who.blur(); }
    await w.who.fill('Somebody'); await w.job.fill('J-9'); await w.field.click(); await p.keyboard.type('more dr', { delay: 70 }); await picker.waitFor(); await settled(p);
    is(await w.view() === 'out' && await list(w) && await w.who.inputValue() === 'Somebody' && await w.job.inputValue() === 'J-9', 'typed by hand, the matches come and the view stays, with whom it is for and the job number', [await w.view(), await w.who.inputValue(), await w.job.inputValue()].join()); await w.shot('typed');
    await picker.getByRole('button', { name: 'More Drill' }).click(); await settled(p); is(await says(w) === 'Check out 1 to Somebody' && await w.view() === 'out', 'the match that is chosen is a row', await says(w));
    await w.l.locator('[data-act=details]').click(); await settled(p); await w.field.fill(''); await w.field.click(); await p.keyboard.type('more s', { delay: 70 }); await picker.waitFor(); is(await w.back.isHidden() && await list(w) && await w.view() === 'out', 'the card over the list goes as with a scan');
    await picker.getByRole('button', { name: 'More Saw' }).click(); await settled(p); is((await w.rows()).length === 2, 'and what is chosen then is a row as well', (await w.rows()).join(' | '));
    await w.l.locator('[data-act=details]').first().click(); await settled(p); await p.locator('[onclick="termReset()"]').filter({ visible: true }).click(); await settled(p); is(await w.back.isHidden() && await list(w) && (await w.rows()).length === 2 && await w.send.isVisible(), '"Next item" on that card brings the list back, with its rows', (await w.rows()).join(' | ')); await w.empty();
    await w.open();
  }

  // ── "Install parts" from Check Out, and the machine it leaves behind ──
  const into = async () => { if (inWindow) { await shut(p); await shown(p, 'ML-2'); await settled(p); } else await w.bar('everything').click().then(() => w.scan('ML-2')); await p.locator(inWindow ? '#reusable-actions [data-into]' : '#term-reusable [data-into]').click(); await settled(p); };
  if (inWindow) { await w.scan('MW-1'); await into(); is((await w.said()).startsWith('1 scanned item is not booked yet.') && !await list(w) && (await kept(p)).join() === 'out', '"Install parts" waits for the rows of Check Out, and says so', await w.said()); await shut(p); await shown(p, 'several'); await w.empty(); }
  await into(); is(await w.view() === 'install' && await list(w) && flat(await w.l.locator('.scan-device').innerText()).includes('ML-2') && !(await kept(p)).includes('parts'), '"Install parts" opens the view Parts with that machine, for this time', `${await w.view()} ${await kept(p)}`);
  await w.bar('out').click(); is(await w.view() === 'out' && !await w.l.locator('.alert-primary, .scan-device').filter({ visible: true }).count() && await w.who.isVisible(), 'the machine does not go along into Check Out');
  await w.who.fill('Paula'); await w.scan('MW-1'); await w.send.click(); await settled(p); const body = sent.at(-1);
  is(body.view === 'out' && body.to === 'Paula' && !body.intoUnitId && !body.locationId && !(await w.rows()).length, 'nor into its booking', JSON.stringify(body));

  // ── A contract: with its client only ──
  const service = p.locator('#scan-list-service'); await w.scan('V-100', 'MW-1'); await service.waitFor(); await service.selectOption(String(entry)); await w.send.click(); await settled(p); is(sent.at(-1).serviceId === entry && sent.at(-1).clientId === client.Miller, 'a contract is booked with its client', JSON.stringify(sent.at(-1)));
  await w.bar('everything').click(); await several(); await w.scan('MW-1'); const unplace = w.l.locator('[data-act=unplace]'); await w.who.fill(''); await w.who.blur(); await w.scan(label(shelf)); await unplace.waitFor();
  is(!await service.isVisible(), 'for a shelf in "Everything" there is none'); await w.empty(); await w.bar('out').click();
  await w.scan('V-200', 'MW-1'); is(!await service.isVisible(), 'nor for another client in Check Out'); await w.send.click(); await settled(p); is(sent.at(-1).clientId === client.Huber && !sent.at(-1).serviceId, 'and none is sent', JSON.stringify(sent.at(-1)));

  // ── Released after ten minutes: the same client, and the other answers ──
  const timed = await browser.newContext({ baseURL: base, locale: 'en-US', viewport: { width: 1300, height: 950 }, storageState: await p.context().storageState() }); await watching(timed);
  const late = watch(await timed.newPage()); await late.clock.install(); const v = inWindow ? window_(late) : terminal(late), wait = 10 * 60000 + 1000;
  const scan = async c => { await late.evaluate(() => document.activeElement?.blur()); await late.clock.runFor(300); await late.keyboard.type(c); await late.keyboard.press('Enter'); await late.clock.runFor(100); await settled(late); await late.clock.runFor(100); };
  const press = async what => { await what.click(); await late.clock.runFor(300); await settled(late); await late.clock.runFor(300); };
  await late.goto(inWindow ? '/Inventory' : '/Terminal'); if (inWindow) { await late.evaluate(() => scanSeveralNow()); await late.clock.runFor(1000); } await until(async () => await v.view() === 'out');
  await scan('V-100'); await scan('MW-1'); await late.clock.runFor(wait); await scan('V-100'); is(await v.ask.isHidden() && await says(v) === 'Check out 1 to Miller', 'ten minutes later the same client needs no question', await says(v));
  let count = sent.length; await press(v.send); is(sent.length === count + 1 && sent.at(-1).clientId === client.Miller && !(await v.rows()).length, 'and is booked');
  await scan('V-100'); await scan('MW-1'); await late.clock.runFor(wait); await scan('V-200'); await press(v.ask.locator('[data-ask=cancel]')); count = sent.length; await press(v.send);
  is(sent.length === count && (await v.rows()).length === 1 && await v.who.inputValue() === 'Miller', '"Cancel" leaves the one released: nothing is booked on them', await v.said());
  await scan('V-200'); await press(v.ask.locator('[data-ask=instead]')); is(await says(v) === 'Check out 1 to Huber', '"instead" takes the other one', await says(v)); await press(v.send);
  is(sent.length === count + 1 && sent.at(-1).clientId === client.Huber && !(await v.rows()).length, 'who is not released: it is booked', JSON.stringify(sent.at(-1))); await timed.close();

  if (!inWindow) continue;
  // ── Opened in another way: "Add Item", one item after "Everything" ──
  await keep(p, 'out'); await p.goto('/Inventory'); await shown(p, null); is(await w.view() === 'everything' && !await list(w) && await title() === 'Scan Item' && (await kept(p)).join() === 'out', '"Add Item" is the window as ever, for this time', await w.view());
  await keep(p, 'everything'); await p.goto('/Inventory'); await shown(p, 'tap'); is(await title() === 'Everything', 'the title is that of the view'); await w.scan('MW-1'); is(await title() === 'Everything', 'also after a scan in it');
  await shut(p); await shown(p, 'MW-1'); is(await card(p, 'More Drill') && await title() === 'Scan Item', 'one item after it has the title of the page again', await title());

  // ── Closed and opened again without rows: for whom it is ──
  await keep(p, 'out'); await p.goto('/Inventory'); await shown(p, 'several'); await w.scan('V-100'); await w.job.fill('J-5'); await shut(p); await shown(p, 'several');
  is(await w.view() === 'out' && await w.who.inputValue() === 'Miller' && await w.job.inputValue() === 'J-5', 'opened again it is for the client that is kept, with the job number', await w.who.inputValue());
  await shut(p); await p.evaluate(id => keptClient.set({ id, displayName: 'Huber', number: 'V-200' }, true), client.Huber); await shown(p, 'several'); is(await w.who.inputValue() === 'Huber', 'or for the one picked in the desk meanwhile', await w.who.inputValue());
  await shut(p); await p.evaluate(() => keptClient.set(null, true)); await shown(p, 'several'); is(await w.who.inputValue() === '', 'and for nobody once that one was let go of', await w.who.inputValue());

  // ── A line keeps the page after a booking ──
  await w.scan('V-100', 'MW-1', 'NO-SUCH'); await p.evaluate(() => { window.__same = true; }); await w.send.click(); await settled(p); await shut(p);
  await shown(p, 'several'); is(await p.evaluate(() => window.__same === true), 'booked and closed with a line, the page is not loaded again'); is((await w.lines()).length === 1 && await w.who.inputValue() === 'Miller', 'and the line is there again', (await w.lines()).join(' | '));
  await w.empty(); await p.evaluate(() => bootstrap.Modal.getInstance('#scannerModal').hide()); is(await until(() => p.evaluate(() => window.__same !== true).catch(() => false)), 'without it the page is'); await p.waitForLoadState(); await settled(p);

  // ── Closed while a booking is on its way: afterwards the list is that of "Everything" ──
  await shown(p, 'several'); await w.scan('MW-1'); let go; const gate = new Promise(done => { go = done; }); await p.route('**/api/scan/move', async route => { await gate; await route.continue(); });
  await w.send.click(); await shut(p); await shown(p, 'MW-2'); is(await card(p, 'More Saw') && await w.view() === 'everything', 'one item while a booking is on its way'); go(); await settled(p); await until(() => p.evaluate(() => scans.list.size() === 0 && !scans.list.locked())); await p.unroute('**/api/scan/move');
  await p.locator('#scan-list-btn').click(); is(await w.view() === 'everything' && await w.who.getAttribute('aria-label') === 'Where to' && await p.evaluate(() => scans.list.view()) === null, 'then "Scan several" is the list for everything', await w.view());
  await w.scan(label(shelf)); is((await place(w)).includes('View Shelf'), 'which takes a shelf');
}

// ── A phone in German with a camera ──
const eye = await launch('chromium', { args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] }), cam = await as('viewstaff', { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, locale: 'de-DE' }, eye); await asCamera(cam.context());
const show = (...codes) => cam.evaluate(codes => { window.__show = () => codes; window.__seen = 0; }, codes), looked = n => until(() => cam.evaluate(n => __seen >= n, n));
for (const w of [window_(cam), terminal(cam)]) {
  const is = (cond, what, detail) => ok(cond, `${w.name}, phone: ${what}`, detail); await cam.goto('/Inventory'); await keep(cam, null); await w.open('tap'); await w.tile('out').tap(); is(await until(() => cam.evaluate(() => [...document.querySelectorAll('video')].some(v => v.srcObject))), 'the camera is on', await cam.evaluate(() => `fine pointer: ${matchMedia('(pointer: fine)').matches}`));
  await show('GYRO-SCOEP'); await until(async () => (await w.lines()).length > 0); await looked(12); await settled(cam);
  is((await w.lines()).length === 1 && (await w.lines())[0].startsWith('GYRO-SCOEP Kein Artikel gefunden.') && !await cam.locator('#search-results-picker, #term-picker').filter({ visible: true }).count(), 'a code with only similar names is a line for the camera too', (await w.lines()).join(' | '));
  await show('V-200'); await until(async () => await w.who.inputValue() === 'Huber'); await show('MW-1'); await w.l.locator('[data-i]').first().waitFor(); await show('V-100'); await w.ask.waitFor(); await show(); await w.ask.locator('[data-ask=instead]').tap(); await settled(cam);
  is(await says(w) === '1 an Miller ausleihen', 'another client by camera: all for that one', await says(w));
  await looked(12); await show('V-200'); await w.ask.waitFor(); await show(); await cam.route('**/api/scan/move', route => route.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ error: 'Refused for the test.' }) }));
  const before = held(drill); await w.ask.locator('[data-ask=book]').tap(); await settled(cam); await cam.unroute('**/api/scan/move'); is((await w.rows()).length === 1 && await w.who.inputValue() === 'Miller' && await w.ask.isHidden() && await w.send.isEnabled() && held(drill) === before, 'a refused booking changes nothing, and can be sent again', await w.said());
  // The keyboard takes the lower part of the screen; two fingers make the page larger, which is no keyboard
  const above = () => cam.evaluate(() => getComputedStyle(document.querySelector('[data-scan-view]')).getPropertyValue('--scan-keyboard')), size = height => cam.evaluate(height => { if (height) Object.defineProperty(visualViewport, 'height', { configurable: true, value: height }); else delete visualViewport.height; visualViewport.dispatchEvent(new Event('resize')); }, height);
  await size(480); await w.who.evaluate(el => el.scrollIntoView({ block: 'start' })); const [field, top, foot] = [(await w.who.boundingBox()), await w.send.boundingBox()].flatMap((r, i) => (i ? [r.y, r.y + r.height] : [r.y + r.height]));
  is(await above() === '364px' && field <= top && foot <= 480, 'with the keyboard open the button that books stands above it, and below the field for the client', [await above(), field, top, foot].join()); await w.shot('phone-keyboard'); await size(null);
  const cdp = await cam.context().newCDPSession(cam); await cdp.send('Emulation.setPageScaleFactor', { pageScaleFactor: 2 }); await until(() => cam.evaluate(() => visualViewport.scale > 1.9)); await size(null); is(parseInt(await above()) <= 1, 'made larger with two fingers it stays where it is', await above()); await cdp.send('Emulation.setPageScaleFactor', { pageScaleFactor: 1 });
  await w.empty(); await w.bar('everything').evaluate(el => el.click());
}
await eye.close();
ok(errors.length === 0, 'no script errors', errors.join(' | ')); summary(); await browser.close();
