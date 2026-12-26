// t-parts-back.mjs <port>: "Stays there" or "Comes back" (#11). An admin switches the question on; Staff in German on a phone, in the scan window
// (light) and on the Terminal (dark), put parts into a client's machine and into a lent one: asked once for three parts, with nothing chosen and
// the button off until something is; not in the house, not for what is used up. Then the part, the machine, the window of the client and the report
// say what is expected back, and taking one out takes the right one. The machine at home, the part is simply installed. Switched off nobody is
// asked, and what is known stays. The pictures show both sizes, themes and languages.
import { open, ok, summary, until, settled, watchCalls, watchToasts, addUsers, signIn, apiPost, out, holds } from './lib.mjs'; import { scanKeys } from './keys.mjs'; import { DatabaseSync } from 'node:sqlite';
const port = +process.argv[2], shots = out(port), AT = '2026-01-01 00:00:00';
const db = (sql, ...a) => { const d = new DatabaseSync(new URL(`./.data/${port}/inventory-dev.db`, import.meta.url).pathname, { timeout: 20000 });
  try { return d.prepare(sql).all(...a); } finally { d.close(); } };
const flat = text => text.replace(/\s+/g, ' ').trim(), says = async el => flat(await el.innerText());
db("insert or replace into AppSettings (Key, Value, UpdatedAt) values ('module.machines.enabled', 'true', ?)", AT);
const add = (name, sku, quantity, type = 1) => db(`insert into InventoryItems (Name, SKU, ItemType, Quantity, MinimumQuantity, CheckedOutCount, LostCount, OutForMaintenanceCount, LocationRequired, IsPublic, IsMetadataMatched, CreatedByUserId, CreatedAt, UpdatedAt)
  values (?, ?, ?, ?, 0, 0, 0, 0, 0, 0, 0, 1, ?, ?) returning Id`, name, sku, type, quantity, AT, AT)[0].Id;
const laptop = add('Laptop <T14>', 'BCK-1', 2), ram = add('RAM 16 GB', 'BCK-2', 12), ssd = add('SSD', 'BCK-3', 2), paste = add('Paste', 'BCK-4', 9, 0);
const ada = db("insert into Clients (FirstName, LastName, CreatedAt, UpdatedAt) values ('Ada', 'Miller', ?, ?) returning Id", AT, AT)[0].Id;
const watching = async context => { await watchCalls(context); await watchToasts(context); };
const { browser, page } = await open(port, { locale: 'en-US', onContext: watching }); await holds(page.context());
const errors = [], sent = [], watch = p => { p.on('pageerror', e => errors.push(e.message)); p.on('dialog', d => d.accept());
  p.on('request', r => { if (r.method() === 'POST' && r.url().endsWith('/api/scan/move')) sent.push(r.postDataJSON()); }); return p; }; watch(page);
await addUsers(page, [['bckstaff', 'Staff'], ['bckviewer', 'Viewer']]);
const as = async (username, theme, options = {}) => {
  const context = await browser.newContext({ baseURL: `http://localhost:${port}`, locale: 'en-US', ...options }); await watching(context); await holds(context);
  await context.addInitScript(theme => localStorage.setItem('it-theme', theme), theme);
  await context.addCookies([{ name: 'inv_session', value: (await signIn(port, false, username)).cookie, url: `http://localhost:${port}` }]);
  return watch(await context.newPage());
};
const PHONE = { locale: 'de-DE', viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true };
const post = async (path, body) => { const r = await apiPost(page, '/api/' + path, body); if (!r.ok()) ok(false, path, await r.text()); return r.json().catch(() => null); };
await page.goto('/Inventory');
const number = async (itemId, serialNumber) => (await post('inventory/units/add', { itemId, serialNumber })).id;
const l1 = await number(laptop, 'LAP-1'); await number(laptop, 'LAP-2'); await number(ssd, 'SSD-1');
const pc = await post('machines/client/add', { clientId: ada, name: 'Office PC', number: 'PC-1' }), PC = 'Office PC (S/N PC-1)', L = 'Laptop <T14> (S/N LAP-1)';
// The open parts of an item: quantity and what was said of them
const kept = id => db('select Quantity q, ComesBack c from CheckoutRecords where InventoryItemId=? and CheckedInAt is null order by Id', id).map(r => `${r.q}:${r.c}`).join(' ');
const empty = async () => { for (const { Id } of db('select Id from CheckoutRecords where CheckedInAt is null and IsLost=0 and InventoryItemId in (?, ?, ?) order by Id desc', laptop, ram, ssd)) await post('inventory/checkin', { recordId: Id, notes: null }); };

// ── The switch, in the settings of the module ──
await page.goto('/Settings?tab=modules&section=machines'); const ask = page.getByLabel('Ask whether parts stay or come back');
ok(await ask.isVisible() && !await ask.isChecked(), 'the module has a screen with the switch, and it is off'); await page.screenshot({ path: `${shots}settings.png` });
const save = async on => { await page.goto('/Settings?tab=modules&section=machines'); await ask.setChecked(on); await Promise.all([page.waitForURL(/success=/), page.locator('form[action*="SaveModule"] button[type=submit]').click()]); };
await save(true); ok(await ask.isChecked() && db("select Value v from AppSettings where Key='module.machines.ask'")[0].v === 'true', 'switched on it is saved');

const ways = (p, names) => { // Longer than between two keys of a scanner
  const pause = () => p.evaluate(() => new Promise(next => setTimeout(next, 220))), box = p.locator(names.box), act = name => box.locator(`[data-act=${name}]`), who = box.getByRole('combobox'); const w = { ...names, p, box, act,
  card: p.locator(names.card), row: text => box.locator('[data-i]', { hasText: text }), question: box.getByRole('radiogroup', { name: 'Bleiben die Teile dort oder kommen sie zurück?' }),
  // As a scanner types it, with the times of its keys (keys.mjs): one by one, a busy computer puts more than 50 ms between them
  scan: async (...codes) => { for (const c of codes) { await p.evaluate(() => document.activeElement?.blur()); await pause(); await scanKeys(p, c); await settled(p); } },
  into: async text => { await who.click(); await pause(); await scanKeys(p, text); await settled(p); },
  answer: text => w.question.getByRole('radio', { name: text }), send: async () => { await act('send').click(); await settled(p); }, said: () => says(p.locator(names.alert)),
  // Nothing is wider than the page, and what is pressed is at least 44 pixels high
  fits: async (name, el) => { const small = await el.locator('button:visible, label:visible').evaluateAll(els => els.map(el => [el.textContent.trim(), Math.round(el.getBoundingClientRect().height)]).filter(([, height]) => height < 44));
    ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth) && small.length === 0, `${names.name}: ${name} fits on a phone`, JSON.stringify(small)); await p.screenshot({ path: `${shots}${names.name.replace(' ', '-')}-${name.replaceAll(' ', '-')}.png` }); } }; return w; };
const window_ = p => ways(p, { name: 'scan window', box: '#scan-list-box', alert: '#scanner-action-alert', card: '#reusable-actions [data-unit]', rows: '#checkout-list',
  open: async (several = true) => { await p.goto('/Inventory'); await p.evaluate(several => new Promise(shown => { document.getElementById('scannerModal').addEventListener('shown.bs.modal', () => shown(), { once: true }); openScannerModal(); if (several && !scans.on()) toggleScanList(); }), several); } });
const terminal = p => ways(p, { name: 'Terminal', box: '#term-list-box', alert: '#term-alert', card: '#term-reusable [data-unit]', rows: '#term-active-list',
  open: async (several = true) => { await p.goto('/Terminal'); await until(() => p.evaluate(() => document.activeElement?.id === 'term-search-input' || !!window.scans?.on())); if (several) { await p.click('#term-list-btn'); await settled(p); } } });

for (const w of [window_(await as('bckstaff', 'light', PHONE)), terminal(await as('bckstaff', 'dark', PHONE))]) {
  const is = (cond, what, detail) => ok(cond, `${w.name}: ${what}`, detail), { p } = w; await empty();
  // ── A client's machine: once for three parts ──
  await w.open(); await w.into('PC-1'); is(await w.question.count() === 0 || await w.question.isHidden(), 'no part yet: no question');
  await w.scan('BCK-4'); is(await w.question.isHidden() && await w.act('send').isEnabled(), 'nor for what is used up');
  await w.scan('BCK-2', 'BCK-2', 'SSD-1');
  is(await w.question.count() === 1 && await w.question.isVisible() && await w.question.getByRole('radio', { checked: true }).count() === 0 && await w.act('send').isDisabled(), 'three parts: asked once, nothing is chosen, the button is off');
  is((await w.question.boundingBox()).y < (await w.act('send').boundingBox()).y, 'the question is above the button'); await w.act('send').scrollIntoViewIfNeeded(); await w.fits('question', w.question);
  await w.answer('Kommt zurück').check(); is(await w.act('send').isEnabled(), 'answered: it can be booked'); sent.length = 0; await w.send();
  is(await until(() => kept(ram) === '2:1' && kept(ssd) === '1:1') && sent.length === 1 && sent[0].comesBack === true, 'one booking for all of them', `${kept(ram)} | ${kept(ssd)} | ${await w.said()}`);
  await w.open(); await w.into('PC-1'); await w.scan('BCK-2'); is(await w.question.getByRole('radio', { checked: true }).count() === 0, 'the next list asks anew'); await w.answer('Bleibt dort').check(); await w.send();
  is(await until(() => kept(ram) === '2:1 1:0'), 'and one stays there', kept(ram));
  // ── What the part says, and taking out the right one ──
  await w.open(false); await w.scan('SSD-1'); is((await says(w.card)).includes(`Eingebaut in ${PC}, bei Kunde Ada Miller · Wird zurückerwartet`), 'the part says where it is and that it is expected back', await says(w.card)); await w.fits('card', w.card);
  await w.scan('BCK-2'); const rows = p.locator(w.rows); await rows.getByText('Wird zurückerwartet').first().waitFor();
  is((await says(rows)).match(/Wird zurückerwartet/g).length === 1, 'of two in one machine only the one that comes back says so', await says(rows));
  // ── A machine that is lent, and the same at home ──
  await w.open(); await w.into('LAP-1'); await w.scan('BCK-2'); is(await w.question.isHidden() && await w.act('send').isEnabled(), 'in the house nobody is asked');
  const loan = await post('inventory/checkout', { itemId: laptop, unitId: l1, checkedOutBy: 'Ada Miller', clientId: ada, quantity: 1, notes: null, jobNumber: null });
  sent.length = 0; await w.send(); is(await until(() => w.question.isVisible()) && (await w.said()).includes('Bleiben die Teile dort oder kommen sie zurück?') && await w.act('send').isDisabled() && kept(ram) === '2:1 1:0', 'lent while the list was open: nothing is booked, and it asks now', await w.said());
  await w.answer('Kommt zurück').check(); await w.send(); is(await until(() => kept(ram) === '2:1 1:0 1:1') && !('comesBack' in sent[0]) && sent[1]?.comesBack === true, 'with the answer it goes in', kept(ram));
  await w.open(false); await w.scan('LAP-1'); is((await says(w.card)).includes('RAM 16 GB Wird zurückerwartet'), 'the machine lists it with the mark', await says(w.card)); await w.fits('machine', w.card);
  await post('inventory/checkin', { recordId: loan.id, notes: null }); await w.scan('LAP-1'); is((await says(w.card)).includes('RAM 16 GB') && !(await says(w.card)).includes('Wird zurückerwartet'), 'back in the house it is simply installed', await says(w.card));
}

// ── The report and the window of the client ──
const staff = await as('bckviewer', 'dark', PHONE);
for (const [p, lang, name] of [[page, 'en', 'computer'], [staff, 'de', 'phone']]) {
  const back = lang === 'de' ? 'Wird zurückerwartet' : 'Expected back';
  await p.goto('/Reports?tab=checkout'); const show = p.locator('#co-show'); await show.selectOption({ label: back }); await Promise.all([p.waitForURL(/show=ExpectedBack/), show.locator('xpath=ancestor::form').locator('button[type=submit]').click()]); await p.locator('#rco-tbody tr').first().waitFor();
  const rows = (await p.locator('#rco-tbody tr').allInnerTexts()).map(flat); ok(rows.length === 2 && rows.every(row => row.includes(PC) && row.includes(back)) && rows.some(row => row.includes('SSD')) && rows.some(row => row.includes('RAM')), `${name}: the report lists what is expected back, not what stays`, rows.join(' | '));
  ok(name === 'computer' || await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${name}: the report fits`); await p.screenshot({ path: `${shots}report-${name}.png` });
  await p.goto('/Clients?open=' + ada); await p.locator('#clientViewModal.show').waitFor(); const machine = p.locator(`#client-machines [data-machine="${pc.id}"]`); await machine.waitFor(); const text = await says(machine);
  ok(text.includes(`RAM 16 GB ×2 ${back}`) && text.includes('RAM 16 GB ×2') && text.split(back).length === 3, `${name}: the client's machine marks them`, text); await machine.scrollIntoViewIfNeeded(); await p.screenshot({ path: `${shots}client-${name}.png` });
}
// Taken out it leaves the list; the one that stays is still there
const [first] = db('select Id from CheckoutRecords where InventoryItemId=? and CheckedInAt is null and ComesBack=1 and InstalledInClientMachineId=?', ram, pc.id); await post('inventory/checkin', { recordId: first.Id, notes: null });
await page.goto('/Reports?tab=checkout&show=ExpectedBack'); ok(!(await says(page.locator('#rco-tbody'))).includes('RAM') && kept(ram).startsWith('1:0'), 'taken out it is gone from the list, and what stays is still in', `${await says(page.locator('#rco-tbody'))} | ${kept(ram)}`);

// ── One item twice in one machine: wherever a piece is chosen or gets its number, the one that comes back says so ──
{ const dock = add('Dock', 'BCK-5', 4), into = (quantity, comesBack) => post('scan/move', { requestId: `back-${comesBack}`, rows: [{ itemId: dock, quantity, recordId: null, moveAll: false }], locationId: null, check: null, to: null, clientId: null, jobNumber: null, intoClientMachineId: pc.id, comesBack });
  await into(1, false); await into(1, true); const w = window_(await as('bckstaff', 'light', PHONE)), { p } = w, from = `Das ist das Stück von ${PC}`;
  await w.open(false); await w.scan('BCK-5'); const which = p.locator('[data-which]'), ask = which.locator('[role=status]'), field = which.getByRole('textbox', { name: 'Serien- oder Inventarnummer' });
  await which.getByRole('button', { name: 'Teile einbauen' }).click(); await field.fill('D-9'); await field.press('Enter'); await settled(p);
  const choices = (await ask.getByRole('button').allInnerTexts()).map(flat); ok(choices.length === 3 && choices[1] === from && choices[2] === `${from} · Wird zurückerwartet`, 'a machine gets its number: the choices tell the two apart', choices.join(' | ')); await ask.scrollIntoViewIfNeeded(); await p.screenshot({ path: `${shots}where.png` });
  await number(dock, 'D-1'); await w.open(false); await w.scan('D-1'); const ones = (await w.card.locator('[data-one]').allInnerTexts()).map(flat);
  ok(ones.length === 2 && ones[0].startsWith(from) && !ones[0].includes('Wird zurückerwartet') && ones[1].startsWith(`${from} · Wird zurückerwartet`), 'so does the card of a free piece', ones.join(' | '));
  await page.goto('/Inventory'); await page.evaluate(id => new Promise(done => { document.getElementById('editItemModal').addEventListener('shown.bs.modal', () => done(), { once: true }); openEditModal(id); }), dock); await page.locator('#edit-serial').fill('D-2'); await page.locator('#edit-serial').press('Enter'); await settled(page);
  const offers = page.locator('#edit-serials [data-offers] button'); await offers.first().waitFor(); const said = (await offers.allInnerTexts()).map(flat).join('|'); ok(said === `It was on the shelf|This is the one from ${PC}|This is the one from ${PC} · Expected back`, 'and the edit window for a new number', said);
}

// ── Switched off again ──
await save(false); const late = window_(await as('bckstaff', 'dark', PHONE)); await late.open(); await late.into('PC-1'); await late.scan('BCK-2'); ok(await late.question.isHidden() && await late.act('send').isEnabled(), 'off: nobody is asked'); await late.send();
ok(await until(() => kept(ram).endsWith(':null')), 'and nothing is stored about it', kept(ram)); await page.goto('/Reports?tab=checkout'); ok(await page.locator('#co-show option[value=ExpectedBack]').count() === 1, 'what is expected back is still offered');
ok(errors.length === 0, 'no error in any page', errors.join(' | '));
summary(); await browser.close();
