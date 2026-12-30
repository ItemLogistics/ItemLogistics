// t-seals-more.mjs <port>: seals on cases (#460), the rest beside t-seals.mjs. Scans of a seal number: the current one, one of before, an unknown one, one of a removed piece, one that is an SKU as well. A hand scanner while
// the question is open, on the overview, in the view of an item, in the scan window and on the Terminal, and the camera in the last two: no scan answers. A double click. A colleague who was faster. A page of before the
// module was on. "Scan several" on such a page. An opened case can be lent. A Viewer. The line in a Kit. By keyboard alone. Phones of 390 and 360 pixels in German, light and dark.
import { cases, flat, ok, question, settled, until } from './seal-pages.mjs'; import { asCamera } from './scan-view-pages.mjs'; import { apiPost, launch, out, summary } from './lib.mjs'; import { scanKeys } from './keys.mjs';
const port = +process.argv[2], shots = out(port), c = await cases(port, { on: false });
const { db, turn, add, unit, put, seal, where, lend, box, errors, browser, page, post, as, window_, terminal } = c;
const card = p => p.locator('[data-unit]'), its = p => p.locator('[data-unit] [data-seal]'), line = async p => flat(await its(p).locator('.il-seal-line').innerText().catch(() => ''));
const back = async p => { await card(p).locator('[data-act=back]').click(); await settled(p); };

// ── A page that was opened before the module was on ──
turn(true, 'seals'); await put('SC-1', 'B-1'); turn(false, 'seals'); const before = window_(await as('viewstaff')); await before.open(''); await lend('SC-1'); await before.scan('SC-1'); await card(before.p).waitFor();
turn(true, 'seals'); await back(before.p);
ok(where('SC-1') === 'out Miller' && (await before.said()).includes('Seal Case (S/N SC-1) is sealed. Is the seal intact? Reload this page to answer.'), 'a page of before the module was on: it says what to do, and books nothing', await before.said()); await before.p.close();

// ── Scans of seal numbers ──
const staff = await as('viewstaff');
await put('SC-2', 'OLD-2'); await post('seals/open', { sealId: db("select Id from Seals where Number='OLD-2'")[0].Id }); await put('SC-2', 'NEW-2'); await put('SC-8', 'GONE-8'); await post('inventory/units/remove', { id: unit('SC-8'), gone: false });
await put('SC-7', 'BOTH-7'); add('Seal Twin', 'BOTH-7', 1);
for (const w of [window_(staff), terminal(staff)]) { const { p, name } = w; await w.open('');
  await w.scan('new-2'); ok(await until(async () => (await line(p)).startsWith('Sealed: NEW-2')) && !flat(await card(p).innerText()).includes('no longer valid'), `${name}: the number of a seal finds its case, in small letters too`, await line(p));
  await w.scan('OLD-2'); ok(await until(async () => flat(await card(p).innerText()).includes('OLD-2: This seal number is no longer valid.')) && (await line(p)).startsWith('Sealed: NEW-2'), `${name}: one of before finds it, and says so`, flat(await card(p).innerText())); await w.shot('old-number');
  await w.scan('SC-2'); ok(await until(async () => !flat(await card(p).innerText()).includes('no longer valid')), `${name}: the case itself does not`);
  await w.scan('GONE-8'); ok(await until(async () => /GONE-8: This seal number is no longer valid/.test(flat(await p.locator('body').innerText()))), `${name}: of a removed piece`, await w.said()); await w.shot('removed');
  await w.scan('BOTH-7'); ok(await until(async () => /Seal Twin/.test(flat(await p.locator('body').innerText()))) && /Seal Case/.test(flat(await p.locator('body').innerText())), `${name}: a number that is an SKU as well: both are there to choose from`); await w.shot('both');
  await w.scan('NIX-1'); ok(await until(async () => !await its(p).isVisible().catch(() => false)), `${name}: an unknown one finds nothing`); }
await staff.goto('/'); await settled(staff); await staff.locator('#desk-q').fill('NEW-2'); await staff.keyboard.press('Enter'); await settled(staff); ok(await until(async () => /Sealed: NEW-2/.test(flat(await staff.locator('.modal.show, #item-panel').first().innerText().catch(() => '')))), 'the field at the top finds the case too'); await staff.screenshot({ path: shots + 'desk.png' });

// ── A hand scanner while the question is open, and a double click ──
await lend('SC-2');
for (const w of [window_(staff), terminal(staff)]) { const { p, name } = w, q = question(p); await w.open(''); await w.scan('SC-2'); await back(p); await q.open();
  await w.scan('SC-3'); ok(await q.isOpen() && (await q.says()) === 'SC-3: Answer the question about the seal first.' && where('SC-2') === 'out Miller', `${name}: another scan is named, and answers nothing`, await q.says()); await w.shot('scan-while-asked');
  await w.scan('new-2'); ok(await q.isOpen() && await q.says() === 'This is the right seal number.' && where('SC-2') === 'out Miller', `${name}: the label of this seal is the right one, and still no answer`, await q.says());
  await scanKeys(p, 'SC-3'); await settled(p); ok(await q.isOpen() && where('SC-2') === 'out Miller', `${name}: one while the box has the cursor`);
  await q.press('note'); await q.box.locator('input').fill('dent'); await scanKeys(p, 'SC-3'); await settled(p); ok(await q.box.locator('input').inputValue() === 'dent' && await q.isOpen() && where('SC-2') === 'out Miller', `${name}: a scan into the note writes nothing there`, await q.box.locator('input').inputValue()); await q.press('cancel'); }
{ const q = question(staff); await staff.goto(`/Inventory?open=${box}`); await staff.locator('[data-piece]').first().waitFor(); await settled(staff); await staff.locator('#active-checkouts-list button[onclick^=handleCheckIn]').first().click(); await q.open();
  await scanKeys(staff, 'SC-3'); await settled(staff); ok(await q.isOpen() && (await q.says()).startsWith('SC-3: Answer') && where('SC-1') === 'out Miller', 'item: a scan answers nothing', await q.says()); await q.press('cancel');
  db("update CheckoutRecords set CheckedOutAt='2026-01-02 08:00:00' where UnitId=? and CheckedInAt is null", unit('SC-2')); await staff.goto('/'); await settled(staff); const todo = staff.locator('[data-book]').first(); await todo.click(); await q.open(); const asked = await q.text();
  await scanKeys(staff, 'SC-3'); await settled(staff); ok(await q.isOpen() && (await q.says()).startsWith('SC-3: Answer') && where('SC-2') === 'out Miller', 'overview: a scan answers nothing', `${asked} ${await q.says()}`); await q.press('cancel');
  const sent = []; staff.on('request', r => { if (r.url().endsWith('/checkin')) sent.push(r.postDataJSON()); }); const w = window_(staff); await w.open(''); await w.scan('SC-2'); await card(staff).locator('[data-act=back]').dblclick(); await settled(staff);
  ok(await q.isOpen() && where('SC-2') === 'out Miller' && sent.length === 1, 'a double click on the button gives no answer', `${sent.length}`); await until(async () => { await q.box.locator('[data-seal-answer=yes]').dblclick({ timeout: 2000 }).catch(() => {}); return !await q.isOpen(); }); await settled(staff);
  ok(await until(() => where('SC-2') === 'shelf') && sent.filter(b => 'sealIntact' in b).length === 1 && db("select count(*) n from ActivityLogs where Action='CheckedIn' and Details like '%SC-2%'")[0].n <= 1, 'one on an answer books once', JSON.stringify(sent)); }

// ── A colleague was faster ──
{ await lend('SC-2'); const w = window_(staff), q = question(staff); await w.open(''); await w.scan('SC-2'); await back(staff); await q.open(); await post('seals/open', { sealId: db("select Id from Seals where Number='NEW-2'")[0].Id }); await q.press('yes');
  ok(where('SC-2') === 'out Miller' && (await w.said()).startsWith('The seal of Seal Case (S/N SC-2) was changed in the meantime. Scan it again.'), 'the seal was opened meanwhile: nothing is booked, and the text says so', `${where('SC-2')} ${await w.said()} ${await q.isOpen() ? await q.text() : ''}`); await w.shot('colleague'); if (await q.isOpen()) await q.press('cancel');
  await w.scan('SC-2'); ok(flat(await card(staff).locator('[data-act=back]').innerText()) === 'Return, into check', 'the next scan says where it goes'); await back(staff); ok(where('SC-2') === 'check View Check', 'and it does', where('SC-2')); }

// ── "Scan several" on a page that was opened before the module was on: a sealed case is refused with a readable text (with it: t-seals-lists.mjs) ──
for (const w of [window_(staff), terminal(staff)]) { const { p, name } = w; turn(false, 'seals'); await w.open(); if (name === 'terminal') { await p.locator('#term-list-btn').click(); await settled(p); } turn(true, 'seals'); await w.scan('SC-1'); if (await w.l.locator('[data-to=back]').count()) await w.l.locator('[data-to=back]').click(); const rows = (await w.rows()).length; await w.send.click(); await settled(p);
  ok(rows === 1 && where('SC-1') === 'out Miller' && /Seal Case \(S\/N SC-1\) is sealed\. Return it on its own/.test(flat(await w.l.innerText())) && !await question(p).isOpen(), `${name}: a list refuses a sealed case, and says why`, flat(await w.l.innerText()).slice(0, 400)); await w.shot('list-refused'); await w.empty(); }

// ── An opened case can be lent (the badges: t-seals-ways.mjs) ──
{ await put('SC-4', 'P-4'); await post('seals/open', { sealId: db("select Id from Seals where Number='P-4'")[0].Id }); await put('SC-5', 'P-5'); const w = window_(staff); await w.open(''); await w.scan('SC-4'); ok((await line(staff)).startsWith('Seal opened: P-4') && flat(await card(staff).innerText()).includes('On the shelf'), 'an opened case is on the shelf', flat(await card(staff).innerText()));
  await lend('SC-4', 'Huber'); ok(where('SC-4') === 'out Huber', 'and can be lent', where('SC-4')); }

// ── A Viewer ──
{ const viewer = await as('viewviewer'); await viewer.goto(`/Inventory?open=${box}`); await viewer.locator('[data-piece]').first().waitFor(); await settled(viewer); const piece = viewer.locator(`[data-piece="${unit('SC-5')}"]`);
  ok(flat(await piece.innerText()).includes('Sealed') && await viewer.locator('[data-seal] [data-do], [data-seal] button').count() === 0, 'a Viewer sees the seal and has no buttons', flat(await piece.innerText())); await viewer.screenshot({ path: shots + 'viewer.png' });
  const id = db("select Id from Seals where Number='P-5'")[0].Id, codes = []; for (const [path, body] of [['put', { requestId: 'v-1', unitId: unit('SC-6'), number: 'V-1', recordId: null }], ['look', { requestId: 'v-2', sealId: id, isIntact: true }], ['open', { sealId: id }], ['after-all', { sealId: id }], ['wrong-number', { sealId: id }]]) codes.push((await apiPost(viewer, `/api/seals/${path}`, body)).status());
  ok(codes.join() === '403,403,403,403,403' && seal('SC-5') === 'P-5 on', 'and the server lets nothing through', codes.join()); }

// ── The line in a Kit ──
{ const kit = add('Seal Kit', 'SEAL-KIT', 0, 2), look = async () => { await page.goto(`/Inventory?open=${kit}`); await page.locator('#modal-content').waitFor(); await settled(page); return page.locator('[data-seal-hint]').count(); };
  ok(await look() === 1 && await page.locator('[data-seal-hint] a').getAttribute('href') === '/UserGuide#seals', 'a Kit says that a case that is sealed is something else'); await page.locator('[data-seal-hint]').scrollIntoViewIfNeeded(); await page.screenshot({ path: shots + 'kit.png' });
  await page.goto('/UserGuide#seals'); ok(await page.locator('#seals').count() === 1, 'and the guide has the section'); await page.locator('#seals').scrollIntoViewIfNeeded(); await page.screenshot({ path: shots + 'guide.png' });
  turn(false, 'seals'); ok(await look() === 0, 'not while the module is off'); turn(true, 'seals'); }

// ── By keyboard alone ──
for (const w of [window_(staff), terminal(staff)]) { const { p, name } = w, q = question(p), focused = () => p.evaluate(() => document.activeElement.dataset.sealAnswer ?? document.activeElement.dataset.do ?? document.activeElement.dataset.act ?? document.activeElement.tagName);
  await w.open(''); await w.scan('SC-1'); await card(p).locator('[data-act=back]').focus(); await p.keyboard.press('Enter'); await settled(p); await q.open(); const way = []; for (let i = 0; i < 4; i++) { await p.keyboard.press('Tab'); way.push(await focused()); }
  ok(way.join() === 'yes,no,cancel,note', `${name}: Tab goes through the answers`, way.join()); await p.keyboard.press('Shift+Tab'); await p.keyboard.press('Enter'); await settled(p); ok(!await q.isOpen() && await until(async () => await focused() === 'back') && where('SC-1') === 'out Miller', `${name}: "Cancel" by Enter, and the cursor is where it was`, await focused());
  await p.keyboard.press('Enter'); await settled(p); await q.open(); await p.keyboard.press('Tab'); await p.keyboard.press('Enter'); await settled(p); ok(await until(() => where('SC-1') === 'shelf'), `${name}: yes by keyboard`, where('SC-1')); await lend('SC-1'); }

// ── Phones in German, with a camera ──
const eye = await launch('chromium', { args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] }); let no = 0;
for (const [theme, width] of [['light', 390], ['dark', 360]]) {
  const p = await as('viewstaff', { viewport: { width, height: 780 }, isMobile: true, hasTouch: true, locale: 'de-DE' }, eye); await p.addInitScript(theme => localStorage.setItem('it-theme', theme), theme); await asCamera(p.context());
  const show = code => p.evaluate(code => { window.__show = () => code ? [code] : []; window.__seen = 0; }, code), fits = () => p.evaluate(() => [document.documentElement, ...document.querySelectorAll('.modal.show, .modal.show .modal-body')].every(el => el.scrollWidth <= el.clientWidth) && [...document.querySelectorAll('[data-seal-ask]')].every(el => { const a = el.getBoundingClientRect(), b = el.closest('[data-unit], .il-out, .term-co-item').getBoundingClientRect(); return a.left >= b.left && a.right <= b.right; }));
  for (const [w, start] of [[window_(p), () => p.evaluate(() => document.getElementById('scanBtn').click())], [terminal(p), () => p.evaluate(() => termStartScan())]]) { const { name } = w, q = question(p), is = (cond, what, detail) => ok(cond, `${name}, phone ${width} ${theme}: ${what}`, detail);
    await w.open(''); await w.scan('SC-1'); is(/^Versiegelt: B-1, seit /.test(await line(p)) && await fits(), 'the line is German, and nothing is wider than the phone', await line(p)); await w.shot(`phone-${theme}`);
    await back(p); is((await q.text()).startsWith('Ist Siegel B-1 dran und heil?') && await fits() && !/\b(Yes|No|Cancel|Is|Seal)\b/.test(await q.text()), 'the question', await q.text()); await w.shot(`phone-${theme}-ask`);
    await start(); await show('SC-3'); is(await until(async () => (await q.says()).startsWith('SC-3: ')) && await q.isOpen() && where('SC-1') === 'out Miller', 'the camera reads another code: named, and no answer', await q.says()); await show(''); await p.evaluate(name => name === 'terminal' ? termStopScan() : document.getElementById('stopScanBtn')?.click(), name); await q.press('cancel');
    await w.scan('SC-6'); await its(p).locator('[data-do=put], [data-do=open]').first().click(); if (await q.isOpen()) { await q.press('open'); await until(async () => (await line(p)).startsWith('Siegel geöffnet')); await its(p).locator('[data-do=put]').click(); }
    const code = `CAM-${++no}`; await start(); await show(code); is(await until(async () => await its(p).locator('input').inputValue() === code) && seal('SC-6') !== `${code} on`, 'the camera fills the field for the number, and nothing is looked up', await its(p).locator('input').inputValue()); await show(''); await w.shot(`phone-${theme}-put`);
    await its(p).locator('[data-go]').click(); await settled(p); is(await until(() => seal('SC-6') === `${code} on`), '"Seal" sends it', seal('SC-6')); }
  await p.goto(`/Inventory?open=${box}`); await p.locator('[data-piece]').first().waitFor(); await settled(p); const piece = p.locator(`[data-piece="${unit('SC-6')}"]`); await piece.locator('summary').click(); await piece.scrollIntoViewIfNeeded(); ok(await fits() && flat(await piece.innerText()).includes('Siegel prüfen'), `item, phone ${width} ${theme}: German, and it fits`, flat(await piece.innerText())); await p.screenshot({ path: `${shots}item-phone-${theme}.png` });
}
ok(errors.length === 0, 'no script errors', errors.join('; '));
await browser.close(); await eye.close(); summary();
