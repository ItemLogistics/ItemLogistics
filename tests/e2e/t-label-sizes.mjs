// t-label-sizes.mjs <port>: the shared label sizes of the Barcode Sheet (#14), in Chromium. An Admin makes sizes in the
// window and says which labels use which; the select, the buttons with their numbers, the search and the remembered
// choice; a size changed by a Manager meanwhile; a renamed and a removed size; a Viewer; the labels of locations; a
// sign-in that ended while the window was open; the module switched off meanwhile; German; a phone.
import { DatabaseSync } from 'node:sqlite';
import { addUsers, apiPost, dbFile, ok, open, out, sessionId, signIn, summary } from './lib.mjs';

const port = +process.argv[2], SHEET = '/Reports?tab=barcodes';
function db(sql, ...values) {
  const d = new DatabaseSync(dbFile(port), { timeout: 20000 });
  try { return d.prepare(sql).all(...values); } finally { d.close(); }
}
const count = (sql, ...values) => db(`SELECT count(*) AS n FROM ${sql}`, ...values)[0].n;
const HOSTILE = `<b>"&'`;
const [first, second] = db(`SELECT c.Id AS id, c.Name AS name, count(*) AS n FROM InventoryItems i JOIN Categories c ON c.Id = i.CategoryId
  WHERE i.SKU IS NOT NULL GROUP BY c.Id ORDER BY n DESC, c.Id LIMIT 2`);
const items = count('InventoryItems WHERE SKU IS NOT NULL'), locations = count('Locations');
const errors = [];
const watch = page => page.on('pageerror', error => errors.push(error.message));

const { browser, page } = await open(port, { locale: 'en-US' });
watch(page);
const added = await addUsers(page, [['mia', 'Manager'], ['vic', 'Viewer']]);
ok(added.every(message => message.includes('success')), 'a Manager and a Viewer', added.join(' '));

async function as(username, options = {}) {
  const other = await browser.newContext({ baseURL: `http://localhost:${port}`, ...options });
  const { cookie } = await signIn(port, false, username);
  await other.addCookies([{ name: 'inv_session', value: cookie, domain: 'localhost', path: '/' }]);
  const tab = await other.newPage();
  watch(tab);
  return { page: tab, cookie, close: () => other.close() };
}
const row = (p, index) => p.locator('.label-sizes-row').nth(index).locator('input');
async function fill(p, index, name, width, height) {
  for (const [at, value] of [name, width, height].entries()) await row(p, index).nth(at).fill(String(value));
}
const use = (p, id) => p.locator(`#labelSizesModal select[data-use="${id}"]`);
async function edit(p) { await p.click('#label-sizes-edit'); await p.waitForSelector('#labelSizesModal.show'); }
const save = p => p.click('#label-sizes-save');
const saved = p => Promise.all([p.waitForEvent('load'), save(p)]);
const failed = async p => { await p.waitForSelector('#label-sizes-error:not(.d-none)'); return p.innerText('#label-sizes-error'); };
const group = (p, name) => p.locator('#label-groups button', { hasText: name });
const ticked = p => p.locator('.barcode-card.ticked').count();
const pressed = p => p.locator('#label-groups button[aria-pressed="true"]').allInnerTexts();
const groups = async p => (await p.locator('#label-groups > :visible').allInnerTexts()).filter(Boolean).join(' | ');
const fields = async p => [await p.inputValue('#label-width'), await p.inputValue('#label-height')].join(' x ');

// Nothing saved: the sheet as before, with the button for the window
await page.goto(SHEET);
ok(!await page.isVisible('#label-sizes-edit'), 'the list has no size to edit');
await page.selectOption('#label-paper', 'printer');
ok(!await page.locator('#label-format, #label-groups').count() && await page.isVisible('#label-sizes-edit'), 'no sizes: no select, no buttons');

await page.focus('#label-sizes-edit');
await page.keyboard.press('Enter');
await page.keyboard.press('Enter');
await page.waitForSelector('#labelSizesModal.show');
ok(await page.locator('#labelSizesModal').count() === 1 && await page.locator('.modal-backdrop').count() === 1, 'Enter pressed twice opens one window');
await page.click('#label-sizes-add');
await fill(page, 0, HOSTILE, '', 29);
await save(page);
ok(await failed(page) === `The width and height of '${HOSTILE}' must be 15 to 200 mm.`, 'the server says what is wrong');
ok(await row(page, 0).nth(0).inputValue() === HOSTILE && await page.isEnabled('#label-sizes-save'), 'what was typed stays');
await fill(page, 0, HOSTILE, 62.5, 29);
await page.click('#label-sizes-add');
await fill(page, 1, 'Box', 100, 60);
await use(page, first.id).selectOption({ label: HOSTILE });
await use(page, second.id).selectOption({ label: 'Box' });
await use(page, 'locations').selectOption({ label: 'Box' });
await page.screenshot({ path: out(port) + 'label-sizes-window.png' });
await saved(page);
ok(await page.locator('#label-format option').allInnerTexts().then(texts => texts.join('|')) === `Own size|${HOSTILE} (62.5 × 29 mm)|Box (100 × 60 mm)`, 'both sizes in the select');
const all = `${HOSTILE} (62.5 × 29 mm): ${first.n} | Box (100 × 60 mm): ${second.n} | Without a size: ${items - first.n - second.n}`;
ok(await groups(page) === all, 'the number of labels of each size', await groups(page));
ok(await fields(page) === '62 x 29' && await page.inputValue('#label-format') === '', 'nothing is chosen by itself');

// The buttons
await group(page, HOSTILE).click();
ok(await ticked(page) === first.n && await fields(page) === '62.5 x 29', 'a click ticks the labels of the size and sets it', `${await ticked(page)} ${await fields(page)}`);
ok(await groups(page) === all && (await pressed(page)).join() === `${HOSTILE} (62.5 × 29 mm): ${first.n}`, 'the numbers stay, the button is marked');
ok(await group(page, HOSTILE).evaluate(button => button === document.activeElement), 'the button keeps the focus');
await group(page, 'Box').click();
ok(await ticked(page) === second.n && await page.locator('.barcode-card.ticked:not([data-size="Box"])').count() === 0
  && (await pressed(page)).join() === `Box (100 × 60 mm): ${second.n}`, 'the other size ticks only its own');
await page.locator('.barcode-card.ticked').first().click();
ok(!(await pressed(page)).length, 'a card unticked by hand: no button is marked');
const sku = await page.locator('.barcode-card[data-size="Box"]').first().getAttribute('data-sku-val');
await page.fill('#f-bc-q', sku);
await page.waitForFunction(n => document.querySelectorAll('.barcode-card:not([style*="none"])').length < n, items);
const found = await page.locator('.barcode-card[data-size="Box"]:visible').count();
await group(page, 'Box').click();
ok(found > 0 && await ticked(page) === found && (await groups(page)).includes(`Box (100 × 60 mm): ${found}`), 'a search narrows the number and the ticks', await groups(page));
await page.fill('#f-bc-q', '');
await page.waitForFunction(n => document.querySelectorAll('.barcode-card:not([style*="none"])').length === n, items);
ok(await groups(page) === all && (await pressed(page)).length === (found < second.n ? 0 : 1), 'without the search the numbers are back');

// The select, a size of one's own, and what is remembered
await page.selectOption('#label-format', HOSTILE);
ok(await fields(page) === '62.5 x 29', 'the select sets both fields');
await page.fill('#label-width', '70');
ok(await page.inputValue('#label-format') === '' && await fields(page) === '70 x 29', 'another width: own size');
await page.waitForFunction(() => JSON.parse(localStorage.getItem('label-print')).width === 70);
await page.reload();
ok(await page.inputValue('#label-format') === '' && await fields(page) === '70 x 29', 'the own size is remembered');
await page.selectOption('#label-format', 'Box');
await page.reload();
ok(await page.inputValue('#label-format') === 'Box' && await fields(page) === '100 x 60', 'the shared size is remembered');
await page.selectOption('#label-paper', 'list');
ok(!await page.isVisible('#label-groups') && !await page.isVisible('#label-format'), 'the list has no sizes');
await page.selectOption('#label-paper', 'printer');

// A Manager changes a size while the Admin has the window open
await edit(page);
const mia = await as('mia');
await mia.page.goto(SHEET);
await mia.page.selectOption('#label-paper', 'printer');
await edit(mia.page);
await fill(mia.page, 1, 'Crate', 110, 70);
await saved(mia.page);
ok(await group(mia.page, 'Crate').innerText() === `Crate (110 × 70 mm): ${second.n}`, 'a Manager renames a size, its labels stay with it');
await mia.close();
await fill(page, 0, 'Late', 50, 20);
await save(page);
ok(await failed(page) === 'The label sizes were changed in the meantime. Reload the page and try again.', 'the older window is refused');
await page.click('#labelSizesModal .btn-close');
await page.waitForSelector('#labelSizesModal', { state: 'detached' });
await edit(page);
ok(await row(page, 0).nth(0).inputValue() === HOSTILE, 'closing the window drops what was typed');
db("UPDATE AppSettings SET Value = replace(Value, '\"Crate\",\"width\":110', '\"Crate\",\"width\":120') WHERE Key = 'labels.sizes'");
await page.evaluate(() => localStorage.setItem('label-print', '{"paper":"printer","code":"qr","format":"Crate","width":110,"height":70}'));
await page.reload();
ok(await page.inputValue('#label-format') === 'Crate' && await fields(page) === '120 x 70', 'a changed size counts on every computer', await fields(page));

// A shared size wider than A4 allows: the size error, and no button marked beside it
const crateWidth = (from, to) => db(`UPDATE AppSettings SET Value = replace(Value, '"Crate","width":${from}', '"Crate","width":${to}') WHERE Key = 'labels.sizes'`);
crateWidth(120, 200);
await page.reload();
await group(page, 'Crate').click();
ok((await pressed(page)).join() === `Crate (200 × 70 mm): ${second.n}` && await page.isEnabled('#print-report'), 'a wide size on the label printer');
const refused = async () => (await page.innerText('#label-size-error')).startsWith('The width must be 15 to 193 mm')
  && await page.isDisabled('#print-report') && !(await pressed(page)).length && await page.inputValue('#label-format') === 'Crate';
await page.selectOption('#label-paper', 'a4');
ok(await refused(), 'too wide for A4: the size error, no printing, no button is marked', (await pressed(page)).join());
await group(page, 'Crate').click();
ok(await refused() && await ticked(page) === second.n, 'nor after a click on its button', (await pressed(page)).join());
await page.selectOption('#label-paper', 'printer');
ok((await pressed(page)).length === 1 && await page.isEnabled('#print-report'), 'back on the label printer it is marked again');
crateWidth(200, 120);

// A Viewer chooses, but does not edit
const vic = await as('vic', { locale: 'de-DE' });
await vic.page.goto(SHEET);
await vic.page.selectOption('#label-paper', 'printer');
ok(!await vic.page.locator('#label-sizes-edit, #label-sizes').count() && await vic.page.locator('#label-format option').count() === 3, 'a Viewer has the select, no button');
ok((await vic.page.innerText('#label-groups')).includes(`Ohne Größe: ${items - first.n - second.n}`), 'German', await groups(vic.page));
ok((await apiPost(vic.page, '/api/label-sizes', { rev: '', sizes: [] })).status() === 403, 'a Viewer is refused by the route');
await vic.close();

// Labels of locations
await page.goto(`${SHEET}&show=locations&pick=${db('SELECT Id FROM Locations ORDER BY Id LIMIT 1')[0].Id}`);
ok(await groups(page) === `Crate (120 × 70 mm): ${locations}` && await ticked(page) === 1 && !(await pressed(page)).length, 'locations: one size, one card ticked', await groups(page));

// The sign-in ends while the window is open; German; a phone
const late = await as('mia', { locale: 'de-DE', viewport: { width: 390, height: 800 } });
await late.page.goto(SHEET);
await late.page.selectOption('#label-paper', 'printer');
const fits = () => late.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth
  && [...document.querySelectorAll('#labelSizesModal .modal-body')].every(body => body.scrollWidth <= body.clientWidth));
ok(await fits(), 'the sheet fits on a phone');
await edit(late.page);
ok(await late.page.innerText('#labelSizesTitle') === 'Etikettengrößen' && await fits(), 'the window fits on a phone, in German');
await late.page.screenshot({ path: out(port) + 'label-sizes-phone.png' });
await fill(late.page, 0, 'Neu', 40, 20);
db('DELETE FROM Sessions WHERE Id = ?', sessionId(late.cookie));
await save(late.page);
const text = await failed(late.page);
ok(text.startsWith('Die Anmeldung ist abgelaufen') && await late.page.locator('#label-sizes-error a[href^="/Auth/Login"]').count() === 1, 'signed out: the text with the way back in', text);
ok(await row(late.page, 0).nth(0).inputValue() === 'Neu' && await late.page.isEnabled('#label-sizes-save'), 'the input is still there, Save can be used again');
await late.close();

// The Labels module is switched off while the window is open: nothing is saved, and the sizes are there again afterwards
await page.goto(SHEET);
const [kept] = db("SELECT Value FROM AppSettings WHERE Key = 'labels.sizes'");
const labels = value => db("INSERT OR REPLACE INTO AppSettings (Key, Value, UpdatedAt) VALUES ('module.labels.enabled', ?, '2026-01-01 00:00:00')", value);
await edit(page);
await fill(page, 0, 'Late', 50, 20);
labels('false');
await save(page);
ok(await failed(page) === 'Something went wrong (404).', 'module off: a save is refused', await failed(page));
await page.goto(SHEET);
ok(await page.locator('#stock-tbody').count() === 1 && !await page.locator('#label-paper, #label-sizes').count(), 'module off: the address opens the first report');
labels('true');
await page.goto(SHEET);
ok(db("SELECT Value FROM AppSettings WHERE Key = 'labels.sizes'")[0].Value === kept.Value && await page.locator('#label-format option').count() === 3, 'on again: the saved sizes are there');

// A removed size leaves its labels without one
await page.goto(SHEET);
await page.selectOption('#label-format', 'Crate');
await edit(page);
await page.locator('.label-sizes-row').nth(1).locator('button').click();
ok(await use(page, second.id).inputValue() === '' && await use(page, 'locations').inputValue() === '', 'removing a size clears its uses');
await saved(page);
ok(await page.locator('#label-format option').count() === 2 && await page.inputValue('#label-format') === '' && await fields(page) === '120 x 70', 'the removed size is gone, its numbers stay as an own size');
ok(!errors.length, 'no script errors', errors.join(' | '));
await browser.close();
summary();
