// t-scan-views-parts.mjs <port>: the scan view Parts (#462), in the scan window and on the Terminal, as Staff. Install: the device first, and parts first; what is a
// device by itself and "This is the device"; the question after a booking whether a piece is a part or the next device; the comes-back question; a client's machine;
// a loop, which the server refuses; a box whose two labels a hand scanner reads; the 10 minutes; "Install parts" on a card. Take Out: by a scan, from the list of a device and of a client's machine, a part of a part, a lost one, one of an
// item that is elsewhere as well, one that somebody else took out meanwhile. Software on the device. A lost answer. By keyboard alone. What it
// offers with Installed Parts or Software off, and with both off: t-scan-views-sides.mjs, with the phone. The views themselves: t-scan-views.mjs.
import { ok, summary, until, settled } from './lib.mjs';
import { begin, flat, keep, label } from './scan-view-pages.mjs';
import { partsData } from './scan-parts-data.mjs';
const all = await begin(+process.argv[2]), { errors, sent, db, turn, check, held, client, browser, lend, as, window_, terminal } = all;
turn(true); turn(true, 'machines'); turn(true, 'software');
const { server, unit, inside, install, takeOut, intoCheck, lose, clean, ask, ram, ssd, laptop, card: pci } = await partsData(all);

const staff = await as('viewstaff');
for (const w of [window_(staff), terminal(staff)]) {
  const { p, name } = w, is = (cond, what, detail) => ok(cond, `${name}: ${what}`, detail);
  const says = async () => flat(await w.send.innerText()), row = text => w.l.locator('[data-i]', { hasText: text }), line = text => w.l.locator('[data-line]', { hasText: text });
  const box = w.l.locator('.scan-device'), device = async () => await box.isVisible() ? flat(await box.locator('.scan-device-name, .text-muted').first().innerText()) : '', side = which => w.l.locator(`[data-side=${which}]`);
  const book = async () => { await w.send.click(); await settled(p); }, part = text => box.locator('.scan-part', { hasText: text }).locator('[data-part]'), parts = async () => (await box.locator('.scan-part > div').allInnerTexts()).map(flat);
  await clean(); ask(false); await p.goto('/Inventory'); await keep(p, null); await w.open();

  // ── Install, the device first ──
  is((await p.locator('#scan-tiles [data-view]').allInnerTexts()).map(flat).join() === `Check Out,Check In,Review,${name === 'window' ? 'Parts and software' : 'Parts'},Everything`, 'the tiles', (await p.locator('#scan-tiles [data-view]').allInnerTexts()).map(flat).join());
  await w.tile('parts').click(); await settled(p);
  is(await w.view() === 'install' && await side('install').getAttribute('aria-pressed') === 'true' && await says() === 'Scan the device' && await w.send.isDisabled() && !await w.who.isVisible() && await device() === '', 'it starts with Install and asks for the device', await says());
  await w.shot('parts-start'); await w.scan('PS-1');
  is(await device() === 'Server (S/N PS-1)' && await says() === 'Scan the first item' && !(await w.rows()).length, 'a device that can have software is one from the first scan', `${await device()} | ${await says()}`);
  await w.scan('PR-1', 'PV-SSD', 'PV-SSD', 'PV-PST');
  is((await w.rows()).length === 3 && await says() === 'Install 4 in Server (S/N PS-1)' && !await w.l.locator('[data-act=part], [data-act=into]').count(), 'parts, a quantity and a consumable go in without a question', `${await says()} ${(await w.rows()).join(' | ')}`);
  await w.shot('parts-rows'); await w.scan('PS-1'); is((await w.rows()).length === 3 && !(await w.lines()).length && await device() === 'Server (S/N PS-1)', 'the device again changes nothing');
  await w.scan('PS-2'); is((await w.rows()).length === 3 && flat(await line('PS-2').innerText()).includes('3 scanned items are not booked yet. Book them or empty the list first.'), 'another device waits for the booking', flat(await line('PS-2').innerText()));
  await side('takeout').click(); is(await w.view() === 'install' && (await w.said()).startsWith('3 scanned items are not booked yet.'), 'and so does the other side', await w.said());
  await book(); let body = sent.at(-1);
  is(inside('PS-1') === 'Paste 1, RAM PR-1, SSD 2' || inside('PS-1') === 'RAM PR-1, SSD 2', 'they are in it', inside('PS-1'));
  is(body.view === 'install' && body.intoUnitId === unit('PS-1') && !body.clientId && !body.to && body.locationId === null && !(await w.rows()).length && await device() === 'Server (S/N PS-1)' && await says() === 'Scan the first item', 'booked for this device, which stays', `${JSON.stringify(body)} ${await says()}`);

  // ── After a booking a piece can be the next device ──
  // Its box has the label with the SKU as well, and one laptop lies there without a number
  await w.scan('PV-LAP', 'PL-2'); const asked = row('PL-2');
  is(await w.send.isDisabled() && flat(await asked.innerText()).includes('Is this a part or the next device?') && flat(await asked.locator('[data-act=part]').innerText()) === 'Install Laptop (S/N PL-2) in Server (S/N PS-1)' && flat(await asked.locator('[data-act=into]').innerText()) === 'This is the device', 'a piece with a number that could be either is asked about', flat(await asked.innerText())); await w.shot('parts-next');
  await asked.locator('[data-act=into]').click(); await settled(p); is(await device() === 'Laptop (S/N PL-2)' && !(await w.rows()).length && !await line('Laptop').count() && !inside('PL-2'), '"This is the device": nothing went into the one before, and nothing of its box is a part', await device());
  await w.scan('PR-2', 'PR-3'); is(await says() === 'Install 2 in Laptop (S/N PL-2)' && !await w.l.locator('[data-act=part]').count(), 'what follows is a part', await says()); await book(); is(inside('PL-2') === 'RAM PR-2, RAM PR-3' && !inside('PS-1').includes('PR-2'), 'and goes into that one', inside('PL-2'));
  await w.scan('PR-4'); await row('PR-4').locator('[data-act=part]').click(); await w.scan('PR-5'); is(await says() === 'Install 2 in Laptop (S/N PL-2)' && !await w.l.locator('[data-act=part]').count(), 'one answer counts for those after it', await says()); await book();
  await w.scan('PV-SSD'); is(await says() === 'Install 1 in Laptop (S/N PL-2)', 'what has no number is no device and asks nothing', await says()); await w.empty();
  await w.scan('PV-SRV', 'PS-1'); is(await device() === 'Server (S/N PS-1)' && !(await w.rows()).length && !(await w.lines()).length, 'a clear device takes the place of the one that stayed, by both labels of its box', `${await device()} ${(await w.lines()).join()}`);
  await w.scan('PS-1', 'PV-SRV'); is(!(await w.rows()).length && !(await w.lines()).length, 'also when the one with the SKU comes last', (await w.lines()).join());
  await w.scan('PC-1', 'PR-6'); is(await says() === 'Install 2 in Server (S/N PS-1)' && !await w.l.locator('[data-act=part]').count(), 'into a device that was just scanned everything goes without a question', await says()); await w.empty();

  // ── Parts first, then the device ──
  await box.locator('[data-device-off]').click(); is(await says() === 'Scan the device' && await device() === '', 'the device is taken away by hand', await says());
  await w.scan('PR-6', 'PV-SSD'); is((await w.rows()).length === 2 && await says() === 'Scan the device' && await w.send.isDisabled() && await row('PR-6').locator('[data-act=into]').count() === 1 && !await row('SSD').locator('[data-act=into]').count(), 'parts can be scanned first', `${await says()} | ${flat(await row('PR-6').innerText())}`); await w.shot('parts-first');
  await w.scan('PL-3'); is((await w.rows()).length === 3, 'a laptop with nothing in it could be a part'); await row('PL-3').locator('[data-act=into]').click(); await settled(p);
  is(await device() === 'Laptop (S/N PL-3)' && (await w.rows()).length === 2 && await says() === 'Install 2 in Laptop (S/N PL-3)', 'until it is said that it is the device', `${await device()} | ${await says()}`); await book(); is(inside('PL-3') === 'RAM PR-6, SSD 1', 'they are in it', inside('PL-3'));

  // ── What is elsewhere, and what is no part ──
  await clean(); await lend(ssd, 'Ada', { quantity: 2 }); await lend(laptop, 'Kim', { unitId: unit('PL-4') }); await install('PL-1', [ram, 'PR-1']); await intoCheck(ram, 'PR-2'); await w.open();
  await w.scan('PS-1', 'PR-1', 'PL-4', 'PR-2', 'V-100', label(check), 'NO-SUCH');
  is((await w.rows()).length === 2 && flat(await row('PR-1').innerText()).includes('From Laptop (S/N PL-1) into this machine') && flat(await row('PL-4').innerText()).includes('Comes from Kim'), 'a part of another device and one on loan say where they come from', (await w.rows()).join(' | '));
  is(flat(await line('PR-2').innerText()).includes('S/N PR-2 is in check. Release it first.') && await line('PR-2').locator('[data-line-open="review"]').isDisabled() && flat(await line('NO-SUCH').innerText()).includes('No item found.') && flat(await w.l.locator('[data-scan-note]').innerText()) === 'This location is not used in this view.', 'what is in check stays there, its button leads to Review once nothing waits, and no other label is meant', (await w.lines()).join(' | ')); await w.shot('parts-lines');
  await book(); is(inside('PS-1') === 'Laptop PL-4, RAM PR-1' && inside('PL-1') === '', 'both are in the server now', inside('PS-1')); await w.empty();
  // What is in it already, and a device in a device
  await w.scan('PL-4'); is((await w.rows()).length === 0 && flat(await line('PL-4').innerText()).includes('is already installed in Server (S/N PS-1)'), 'what is in it already is a line', flat(await line('PL-4').innerText())); await w.empty();
  await install('PL-4', [ram, 'PR-3']); await w.scan('PL-4'); is(await device() === 'Laptop (S/N PL-4)', 'with a part in it the inner one is a device'); const wasIn = inside('PL-4');
  await w.scan('PS-1'); is(await device() === 'Server (S/N PS-1)', 'and so is the outer one'); await w.scan('PL-4'); await w.scan('PV-SSD'); await book(); is(inside('PL-4') === wasIn + ', SSD 1', 'a part of a part', inside('PL-4'));

  // A loop: somebody puts the laptop into the card while the card waits to go into the laptop. The server says no, and nothing is booked
  await clean(); await box.locator('[data-device-off]').click(); await w.scan('PL-2'); await row('PL-2').locator('[data-act=into]').click(); await w.scan('PR-5', 'PC-1'); is(await says() === 'Install 2 in Laptop (S/N PL-2)', 'a card and a RAM for a laptop', await says());
  await install('PC-1', [laptop, 'PL-2']); const before = sent.length, loop = 'Card (S/N PC-1) cannot be installed in Laptop (S/N PL-2), because Laptop (S/N PL-2) is inside Card (S/N PC-1).'; await book(); await until(async () => (await w.lines()).length === 1);
  is(sent.length === before + 1 && sent.at(-1).view === 'install' && sent.at(-1).intoUnitId === unit('PL-2') && inside('PL-2') === '' && inside('PC-1') === 'Laptop PL-2', 'the server refuses the loop, and none of it is booked', `${inside('PL-2')} | ${inside('PC-1')}`);
  is((await w.said()).includes(loop) && flat(await line('PC-1').innerText()).includes(loop) && (await w.rows()).length === 1 && await says() === 'Install 1 in Laptop (S/N PL-2)', 'it says why, and the other part still waits', `${await w.said()} | ${(await w.lines()).join()} | ${await says()}`); await w.empty(); await clean();

  // ── The question that is asked anew, and a client's machine ──
  ask(true); await w.scan('CM-9'); is((await device()).startsWith('Front Desk (S/N CM-9)'), "a client's machine is a device", await device());
  await w.scan('PR-5'); if (await row('PR-5').locator('[data-act=part]').count()) await row('PR-5').locator('[data-act=part]').click();
  const answers = w.l.locator('.il-answers'); is(await w.send.isDisabled() && flat(await answers.innerText()).startsWith('Do the parts stay there or come back?'), 'it asks whether the parts stay there', flat(await w.l.innerText())); await w.shot('parts-stays');
  await answers.getByText('Comes back').click(); await book(); is(inside('CM-9').includes('RAM PR-5') && db('select ComesBack c from CheckoutRecords where UnitId=? and CheckedInAt is null', unit('PR-5'))[0].c === 1, 'with the answer it is booked', inside('CM-9'));
  await w.scan('PV-SSD'); is(await w.send.isDisabled() && await answers.count() === 1, 'and for the next ones it is asked anew', await says()); await answers.getByText('Stays there').click(); await book();
  // The device that stayed goes to a client: scanned again it says so, and the parts are asked about
  await w.scan('PS-2', 'PV-SSD'); await book(); await lend(server, 'Miller', { unitId: unit('PS-2'), clientId: client.Miller }); await w.scan('PS-2', 'PV-SSD');
  is((await device()).includes('Miller') && await answers.isVisible() && await w.send.isDisabled(), 'a device that went to a client meanwhile', `${await device()} | ${await says()}`); await w.empty(); ask(false);

  // ── Take Out: what is in it, with a button for each ──
  await clean(); await lend(ssd, 'Ada', { quantity: 3 }); await install('PL-1', [pci, 'PC-1'], [ram, 'PR-1'], [ssd, 4]); await install('PC-1', [ram, 'PR-2']); await install('PL-2', [ssd, 2]); await lose('PL-1', ram, 'PR-4'); await w.open(); await side('takeout').click(); await settled(p);
  is(await w.view() === 'takeout' && !await box.isVisible() && !await w.job.isVisible() && await w.l.locator('.scan-in').count() === 1, 'the other side, with the question of Check In and no job number', flat(await w.l.innerText()));
  await w.scan('PL-1'); await part('RAM (S/N PR-1)').waitFor(); is((await parts()).join() === 'Card (S/N PC-1),RAM (S/N PR-2),RAM (S/N PR-1),RAM (S/N PR-4) Lost,SSD ×4' && await box.locator('[data-part]').count() === 4 && !(await w.rows()).length, 'a device shows what is in it, a lost part has no button', (await parts()).join()); await w.shot('parts-inside');
  await w.l.locator('[data-in=stock]').click(); await part('SSD').click(); await settled(p); await part('RAM (S/N PR-2)').click(); await settled(p);
  is(await says() === '5 back in stock' && await part('SSD').isDisabled() && await part('RAM (S/N PR-1)').isEnabled() && flat(await row('PR-2').innerText()).includes('Take out of Card (S/N PC-1)') && flat(await row('SSD').innerText()).includes('Take out of Laptop (S/N PL-1)'), 'a button puts it into the list, also a part of a part', `${await says()} | ${flat(await w.l.innerText())}`); await w.shot('parts-takeout');
  await row('SSD').locator('[data-qty]').fill('5'); await row('SSD').locator('[data-qty]').press('Tab'); is(await w.send.isDisabled(), 'never more than are in it', flat(await row('SSD').innerText())); await row('SSD').locator('[data-qty]').fill('3'); await row('SSD').locator('[data-qty]').press('Tab');
  await row('PR-2').locator('[data-act=check]').click(); is(await says() === '3 back in stock, 1 to check at View Check', 'a row of its own into check', await says());
  await book(); is(inside('PL-1') === 'Card PC-1, RAM PR-1, SSD 1' && inside('PC-1') === '' && inside('PL-2') === 'SSD 2' && held(ssd).includes('Ada 3'), 'only those are out, and what others have stays', `${inside('PL-1')} | ${held(ssd)}`);
  is(await until(async () => (await parts()).join() === 'Card (S/N PC-1),RAM (S/N PR-1),RAM (S/N PR-4) Lost,SSD') && await part('SSD').isEnabled(), 'the list says what is left', (await parts()).join());
  // By a scan: whose it is stands in the row, and two machines are asked about
  await w.scan('PR-1', 'PV-SSD'); is(flat(await row('PR-1').innerText()).includes('Take out of Laptop (S/N PL-1)') && await row('SSD').locator('[data-act=whose]').count() === 2 && !flat(await row('SSD').innerText()).includes('Ada'), 'scanned, one in two machines asks which', flat(await row('SSD').innerText()));
  await row('SSD').locator('[data-act=whose]', { hasText: 'PL-2' }).click(); await w.l.locator('[data-in=stock]').click(); await book(); is(inside('PL-2') === 'SSD 1' && inside('PL-1') === 'Card PC-1, SSD 1', 'and is booked from that one', `${inside('PL-2')} | ${inside('PL-1')}`);
  await w.scan('PR-1', 'PS-2', 'PV-PST'); is(flat(await line('PR-1').innerText()).includes('RAM (S/N PR-1) is not installed.') && flat(await line('PS-2').innerText()).includes('Nothing is installed in Server (S/N PS-2).') && flat(await line('Paste').innerText()).includes('Consumables are not returned here.'), 'what is in nothing, a device without parts and a consumable are lines', (await w.lines()).join(' | ')); await w.empty();
  // Somebody else takes it out meanwhile
  await install('PL-1', [ram, 'PR-7']); await w.scan('PL-1'); await part('PR-7').waitFor(); await takeOut('PR-7'); await part('PR-7').click(); await settled(p);
  is((await w.said()).includes('RAM (S/N PR-7) is not installed.') && !(await w.rows()).length && await until(async () => !(await parts()).join().includes('PR-7')), 'gone meanwhile: it says so and reads the list again', `${await w.said()} ${await parts()}`);

  // ── A client's machine: some that stay beside some that come back ──
  await install('CM-9', [ssd, 2]); ask(true); await install('CM-9', [ssd, 3], 'back'); ask(false); await w.scan('CM-9'); await part('SSD ×2').waitFor();
  is(await box.locator('[data-part]').count() === (await parts()).length && (await parts()).includes('SSD ×3 Expected back'), 'they are two lines', (await parts()).join()); await w.shot('parts-client');
  await part('SSD ×3').click(); await settled(p); is(await row('SSD').locator('[data-qty]').inputValue() === '3', 'and the button takes those of its line', await says());
  await w.l.locator('[data-in=stock]').click(); await book(); is(db('select sum(Quantity) n from CheckoutRecords where InstalledInClientMachineId is not null and CheckedInAt is null and InventoryItemId=? and ComesBack=1', ssd)[0].n === null && inside('CM-9').includes('SSD 2'), 'only they are out', inside('CM-9'));

  // ── From the other views ──
  await w.empty(); await w.bar('out').click(); await w.scan('PC-1'); is(flat(await line('PC-1').locator('[data-line-open=takeout]').innerText()) === 'Take Out', 'in Check Out a part offers to be taken out', flat(await line('PC-1').innerText())); await line('PC-1').locator('[data-line-open=takeout]').click(); await settled(p);
  is(await w.view() === 'takeout' && (await w.rows()).length === 1 && flat(await row('PC-1').innerText()).includes('Take out of Laptop (S/N PL-1)'), 'which opens the other side with it', flat(await w.l.innerText())); await w.empty();

  // One that was a row there until somebody installed it: the button brings its number
  await w.bar('out').click(); await w.who.fill('Kim'); await w.scan('PR-6'); is((await w.rows()).length === 1, 'a RAM for Kim', await says()); await install('PL-1', [ram, 'PR-6']); await book(); await line('PR-6').locator('[data-line-open=takeout]').click(); await settled(p);
  is(await until(async () => (await w.rows()).length === 1) && flat(await row('PR-6').innerText()).includes('Take out of Laptop (S/N PL-1)') && !(await w.lines()).length, 'a row that became a line is taken along as well', flat(await w.l.innerText())); await w.empty(); await takeOut('PR-6');

  // ── A lost answer: sent again it is booked once ──
  await side('install').click(); await w.scan('PS-1', 'PV-SSD', 'PV-SSD'); const had = inside('PS-1'); await p.route('**/api/scan/move', async route => { await route.fetch(); await route.abort(); }); await w.send.click(); await until(async () => await says() === 'Send again');
  await p.unroute('**/api/scan/move'); const lost = sent.at(-1).requestId; await w.scan('PR-8', 'PL-1'); is(await box.locator('[data-device-off]').click().then(() => device()) === 'Server (S/N PS-1)' && (await w.rows()).length === 1, 'while it is open nothing changes', await w.said());
  await w.open(); is(await w.view() === 'install' && await says() === 'Send again' && (await device()).startsWith('Server (S/N PS-1)'), 'after a reload it is there, with its device', `${await says()} | ${await device()}`);
  await p.route('**/api/scan/move', async route => { await route.fetch(); await route.fulfill({ status: 503, body: '' }); }); await w.send.click(); await settled(p); await p.unroute('**/api/scan/move'); await until(() => w.send.isEnabled()); await w.send.click(); await settled(p);
  is(sent.at(-1).requestId === lost && inside('PS-1') === [had, 'SSD 2'].filter(Boolean).join(', ') && !(await w.rows()).length, 'two parts went in once', inside('PS-1'));

  // ── "Install parts" on a card, the 10 minutes, and by keyboard alone ──
  await w.bar('everything').click(); await w.scan('PL-5'); const start = p.locator('[data-install], button', { hasText: /^\s*Install parts\s*$/ }).filter({ visible: true }).last(); await start.click(); await settled(p);
  is(await w.view() === 'install' && await device() === 'Laptop (S/N PL-5)', '"Install parts" on a card opens this view with that device', `${await w.view()} ${await device()}`); await w.scan('PR-8'); is(await says() === 'Install 1 in Laptop (S/N PL-5)', 'and what comes next goes into it', await says()); await book();
  await p.evaluate(() => { const now = Date.now; Date.now = () => now() + 601000; }); await w.scan('PV-SSD'); is(await says() === 'Scan the device' && await device() === '', 'after 10 minutes without a scan it is gone', await says()); await w.empty();
  await w.scan('PL-1'); await side('takeout').focus(); await p.keyboard.press('Enter'); await part('SSD').focus(); await p.keyboard.press('Enter'); await settled(p); is(await until(() => p.evaluate(() => !!document.activeElement?.closest('.scan-part, #modal-manual-sku, #term-search-input'))), 'by keyboard: the cursor goes on with the next part', await p.evaluate(() => document.activeElement?.outerHTML.slice(0, 120)));
  await w.l.locator('[data-in=stock]').focus(); await p.keyboard.press('Space'); await w.send.focus(); await p.keyboard.press('Enter'); await settled(p); is(!inside('PL-1').includes('SSD'), 'and it is out', inside('PL-1')); await w.empty();

  await w.shot('parts-end');
}
ok(errors.length === 0, 'no script errors', errors.join(' | ')); summary(); await browser.close();
