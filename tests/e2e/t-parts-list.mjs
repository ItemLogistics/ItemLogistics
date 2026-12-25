// t-parts-list.mjs <port>: parts in machines (#11) in "Scan several", in the scan window and on the Terminal. A part comes out of a machine of
// the house unasked, one that stays with a client only when it is chosen, and the pieces on the shelf are a choice beside it; the number of a
// client's machine is no row. A booking kept on the device goes into a machine (t-parts-install.mjs has the ways a page makes one the target): the machine is shown, it
// is sent again and stays without an answer, discarded it can be changed and goes on into the machine. Then a phone in German, light and dark.
import { open, ok, summary, until, settled, watchCalls, addUsers, signIn, apiPost, out, holds } from './lib.mjs'; import { DatabaseSync } from 'node:sqlite';
const port = +process.argv[2], shots = out(port);
const db = (sql, ...a) => { const d = new DatabaseSync(new URL(`./.data/${port}/inventory-dev.db`, import.meta.url).pathname, { timeout: 20000 });
  try { return d.prepare(sql).all(...a); } finally { d.close(); } };
const code = id => 'LOC' + String(id).padStart(5, '0'), flat = text => text.replace(/\s+/g, ' ').trim();
for (const name of ['Part Shelf', 'Other Shelf', 'Returns']) db('insert into Locations (Name) values (?)', name);
const [other, returns] = ['Other Shelf', 'Returns'].map(name => db('select Id from Locations where Name=?', name)[0].Id);
db('insert into CheckPlaces (LocationId) values (?)', returns);
const add = (name, sku, quantity) => {
  db(`insert into InventoryItems (Name, SKU, ItemType, Quantity, MinimumQuantity, CheckedOutCount, LostCount, OutForMaintenanceCount, Location, LocationRequired, IsPublic, IsMetadataMatched, CreatedByUserId, CreatedAt, UpdatedAt)
    values (?, ?, 1, ?, 0, 0, 0, 0, 'Part Shelf', 0, 0, 0, 1, '2026-01-01 00:00:00', '2026-01-01 00:00:00')`, name, sku, quantity);
  return db('select Id from InventoryItems where SKU=?', sku)[0].Id;
};
const laptop = add('Laptop T14', 'LST-1', 1), tower = add('Tower', 'LST-2', 1), ram = add('RAM 16 GB', 'LST-3', 12), ssd = add('SSD', 'LST-4', 2);
db("insert or replace into AppSettings (Key, Value, UpdatedAt) values ('module.machines.enabled', 'true', '2026-01-01 00:00:00')");
const { browser, page } = await open(port, { locale: 'en-US', onContext: watchCalls }); await holds(page.context());
const errors = [], sent = [], watch = p => { p.on('pageerror', e => errors.push(e.message)); p.on('dialog', d => d.accept());
  p.on('request', r => { if (r.method() === 'POST' && r.url().endsWith('/api/scan/move')) sent.push(r.postDataJSON()); }); return p; }; watch(page);
await addUsers(page, [['liststaff', 'Staff']]);
const as = async (options = {}) => {
  const context = await browser.newContext({ baseURL: `http://localhost:${port}`, locale: 'en-US', ...options }); await watchCalls(context); await holds(context);
  await context.addCookies([{ name: 'inv_session', value: (await signIn(port, false, 'liststaff')).cookie, url: `http://localhost:${port}` }]);
  return watch(await context.newPage());
};
const post = async (path, body) => { const r = await apiPost(page, '/api/' + path, body); if (!r.ok()) ok(false, path, await r.text()); return r.json().catch(() => null); };
const install = (itemId, quantity, into, unitId) => post('scan/move', { requestId: crypto.randomUUID(), rows: [{ itemId, quantity, ...(unitId ? { unitId } : {}) }], ...into });
await page.goto('/Inventory');
const number = async (itemId, serialNumber) => (await post('inventory/units/add', { itemId, serialNumber })).id;
const l1 = await number(laptop, 'L1'), t1 = await number(tower, 'T1'), s1 = await number(ssd, 'S1');
const client = db("insert into Clients (FirstName, LastName, Number, CreatedAt, UpdatedAt) values ('Ada', 'Miller', 'CL-LIST', '2026-01-01 00:00:00', '2026-01-01 00:00:00') returning Id")[0].Id;
const pc = await post('machines/client/add', { clientId: client, name: 'Office PC', number: 'PC-1' });
// Another client has a machine with the same number as one of Ada Miller's
const second = db("insert into Clients (FirstName, LastName, Number, CreatedAt, UpdatedAt) values ('Ben', 'Berg', 'CL-LIST-2', '2026-01-01 00:00:00', '2026-01-01 00:00:00') returning Id")[0].Id;
for (const [clientId, name] of [[client, 'Office NAS'], [second, 'Branch NAS']]) await post('machines/client/add', { clientId, name, number: 'NAS-7' });
// What is in which machine now: "Laptop T14 (S/N L1) 2"
const held = id => db('select CheckedOutBy w, sum(Quantity) q from CheckoutRecords where InventoryItemId=? and CheckedInAt is null group by 1 order by 1', id).map(r => `${r.w} ${r.q}`).join(', ');
const L = 'Laptop T14 (S/N L1)', T = 'Tower (S/N T1)', PC = 'Office PC (S/N PC-1)';

const list = (p, root, alert, show) => { const box = p.locator(root), act = name => box.locator(`[data-act=${name}]`); return { p, box, act, open: show,
  scan: async (...codes) => { for (const c of codes) { await p.evaluate(() => document.activeElement?.blur()); await p.keyboard.type(c); await p.keyboard.press('Enter'); await settled(p); } },
  row: text => box.locator('[data-i]', { hasText: text }), rows: async () => flat((await box.locator('[data-i]').allInnerTexts()).join(' | ')),
  says: async text => flat(await box.locator('[data-i]', { hasText: text }).locator('[data-meaning]').innerText()),
  choices: async () => (await act('whose').allInnerTexts()).map(text => flat(text).replace(/( ×\d+) .*$/, '$1')), choose: text => act('whose').filter({ hasText: text }).click(),
  button: async () => flat(await act('send').innerText()), fits: () => act('whose').evaluateAll(els => els.every(el => el.scrollWidth <= el.clientWidth + 1 && el.getBoundingClientRect().right <= el.closest('[data-i]').getBoundingClientRect().right)), send: async () => { await act('send').click(); await settled(p); }, said: async () => flat(await p.locator(alert).innerText()) }; };
const window_ = p => ({ name: 'scan window', ...list(p, '#scan-list-box', '#scanner-action-alert', async () => { await p.goto('/Inventory'); await p.evaluate(() => { openScannerModal(); toggleScanList(); }); await p.locator('#scan-list').waitFor(); }) });
const terminal = p => ({ name: 'Terminal', ...list(p, '#term-list-box', '#term-alert', async () => { await p.goto('/Terminal'); await p.click('#term-list-btn'); await settled(p); }) });

// ── Out of machines ──
const staff = await as();
for (const w of [window_(staff), terminal(staff)]) {
  const shot = name => staff.screenshot({ path: `${shots}${w.name.replace(' ', '-')}-${name}.png` });
  await install(ram, 2, { intoUnitId: l1 }); await install(ram, 1, { intoClientMachineId: pc.id }); await install(ssd, 1, { intoUnitId: t1 }, s1);
  await w.open(); await w.scan('LST-3', 'S1');
  ok(await w.says('LST-3') === 'Take out of ' + L && await w.says('S/N S1') === 'Take out of ' + T && await w.button() === 'Return 2', `${w.name}: a part comes out of the machine it is in`, await w.rows());
  ok((await w.choices()).sort().join('|') === `Installed in ${L}, Part Shelf ×2|Installed in ${PC}, with client Ada Miller ×1`, `${w.name}: what is with the client is a choice beside it`, (await w.choices()).join('|'));
  await shot('return'); await w.scan(code(other));
  ok(await w.says('LST-3') === `Take out of ${L}. Usual place: Part Shelf` && await w.says('S/N S1') === `Take out of ${T}. Usual place: Other Shelf` && (await w.choices()).at(-1).startsWith('The pieces on the shelf ×'), `${w.name}: onto a shelf, and only the pieces on the shelf`, await w.rows());
  ok(await w.fits(), `${w.name}: the choices stay inside their row`); await shot('shelf'); await w.choose('The pieces on the shelf'); ok((await w.says('LST-3')).startsWith('Moves all'), `${w.name}: they move, what is installed stays`, await w.says('LST-3'));
  await w.act('unplace').click(); await w.scan(code(returns)); ok(await w.says('LST-3') === `Take out of ${L}, then into check`, `${w.name}: into check`, await w.says('LST-3'));
  await w.act('unplace').click(); await w.choose('Office PC'); ok(await w.says('LST-3') === 'Take out of ' + PC, `${w.name}: chosen, it comes out of the client's machine`, await w.says('LST-3'));
  const rows = await w.rows(); await w.scan('PC-1');
  ok(await w.said() === "Office PC (S/N PC-1) is a client's machine and cannot be in the list. To see what is inside, tap “One at a time” and scan it again." && await w.rows() === rows, `${w.name}: the number of a client's machine is no row`, await w.said());
  await shot('client');
  // Two clients have a machine with this number: the one chosen gets the same answer, the choice goes, and the list stays on
  const picker = staff.locator(w.name === 'Terminal' ? '#term-picker' : '#search-results-picker'); await w.scan('NAS-7'); await picker.getByRole('button', { name: 'Branch NAS' }).click(); await settled(staff);
  ok((await w.said()).endsWith("Branch NAS (S/N NAS-7) is a client's machine and cannot be in the list. To see what is inside, tap “One at a time” and scan it again.") && !await picker.isVisible() && await w.box.isVisible() && await w.rows() === rows, `${w.name}: chosen among two of the same number, it is no row either`, await w.said());
  await w.send(); ok(await until(() => held(ram) === L + ' 2' && held(ssd) === ''), `${w.name}: that one, and the numbered one`, `${held(ram)} | ${held(ssd)}`);
  await w.scan('LST-3', 'LST-3'); await w.send(); ok(await until(() => held(ram) === ''), `${w.name}: the two out of the laptop`, held(ram));
}
// Nothing but what stays with a client: the row asks
await install(ram, 12, { intoClientMachineId: pc.id }); const w = terminal(staff); await w.open(); await w.scan('LST-3');
ok(await w.act('send').isDisabled() && (await w.rows()).includes('Which pieces are meant?') && (await w.choices()).length === 1, 'only with a client: it asks', await w.rows());
await w.choose('Office PC'); await w.row('LST-3').locator('[data-qty]').fill('12'); await w.row('LST-3').locator('[data-qty]').press('Tab'); await w.send(); ok(await until(() => held(ram) === ''), 'and all 12 come out');

// ── Into a machine: a booking kept on this device ──
const keep = async (t, quantity) => { await t.open(); await t.p.evaluate(async ({ ram, l1, laptop, client, quantity, L }) => {
  const item = await itemStatus(ram), rows = [{ item, quantity, recordId: null, moveAll: false }], target = { machine: { unitId: l1, text: L, itemId: laptop, client: { id: client, name: 'Ada Miller' } } };
  localStorage.setItem(document.getElementById('term-list-box').dataset.keep, JSON.stringify([{ at: Date.now(), n: quantity, target, rows, body: scanListCore.request(crypto.randomUUID(), rows, target, null) }]));
}, { ram, l1, laptop, client, quantity, L }); await t.p.goto('/Terminal'); await t.act('discard').waitFor(); await settled(t.p); };
await keep(w, 2); sent.length = 0;
ok((await w.box.innerText()).includes(L + ' · Ada Miller') && await w.box.locator('.alert .bi-pc-display').isVisible() && await w.says('LST-3') === 'From the shelf' && await w.button() === 'Send again', 'the open booking: the machine and what goes in', flat(await w.box.innerText()));
await staff.route('**/api/scan/move', r => r.abort('connectionreset')); await w.send(); ok(await w.button() === 'Send again' && held(ram) === '', 'no answer: it stays open');
await staff.screenshot({ path: shots + 'open.png' }); await staff.unroute('**/api/scan/move'); await staff.reload(); await w.act('discard').waitFor(); await w.send();
ok(await until(() => held(ram) === L + ' 2') && await w.said() === `2 parts installed in ${L}.` && sent[0].requestId === sent[1].requestId && sent[1].intoUnitId === l1, 'sent again: they are installed', await w.said());
ok(!(await w.box.innerText()).includes(L) && await staff.evaluate(() => !localStorage.getItem(document.getElementById('term-list-box').dataset.keep)), 'the next list goes elsewhere, nothing is kept');
await keep(w, 1); await w.act('discard').click(); await settled(staff);
ok(await until(async () => await w.button() === `Install 1 in ${L}`) && held(ram) === L + ' 2', 'discarded: nothing was booked, the list can be changed', await w.button());
await w.scan('S1', 'LST-3', 'L1');
ok(await w.says('S/N L1') === L + ' cannot be installed in itself.' && await w.says('S/N S1') === 'From the shelf' && await w.act('send').isDisabled(), 'the machine itself is refused and holds the list back', await w.rows()); await staff.screenshot({ path: shots + 'into.png' });
await w.row('S/N L1').locator('[data-act=remove]').click(); await w.send(); ok(await until(() => held(ram) === L + ' 4' && held(ssd) === L + ' 1'), 'scanned on: all go into the machine', `${held(ram)} | ${held(ssd)}`);

// ── German, on a phone and on a computer, light and dark: nothing is wider than the page, and on the phone what is pressed is at least 44 pixels high ──
await install(ram, 1, { intoClientMachineId: pc.id }); await install(ram, 1, { intoUnitId: t1 });
for (const [theme, size] of ['light', 'dark'].flatMap(theme => [[theme, 'phone'], [theme, 'computer']])) {
  const touch = size === 'phone', phone = await as({ locale: 'de-DE', viewport: touch ? { width: 390, height: 844 } : { width: 1440, height: 900 }, hasTouch: touch, isMobile: touch });
  await phone.context().addInitScript(theme => localStorage.setItem('it-theme', theme), theme);
  const fits = async (name, v) => { const small = await v.box.locator('button:visible').evaluateAll(els => els.map(el => [el.textContent.trim(), Math.round(el.getBoundingClientRect().height)]).filter(([, height]) => height < 44));
    ok(await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth) && await v.fits() && (!touch || small.length === 0) && await phone.locator('html').getAttribute('data-bs-theme') === theme, `${theme}, ${size}: ${name}`, JSON.stringify(small)); await phone.screenshot({ path: `${shots}${size}-${theme}-${name}.png` }); };
  for (const v of [window_(phone), terminal(phone)]) {
    const name = v.name.replace(' ', '-'); await v.open(); await v.scan('LST-3', 'S1');
    ok(await v.says('S/N S1') === `Aus ${L} ausbauen` && (await v.rows()).includes('Welche Stücke sind gemeint?'), `German: ${v.name}`, await v.rows()); await fits(name + '-return', v);
    await v.scan(code(other)); ok((await v.choices()).at(-1).startsWith('Die Stücke auf Lager'), `German: ${v.name}, a shelf`, (await v.choices()).join('|')); await v.act('whose').last().scrollIntoViewIfNeeded(); await fits(name + '-shelf', v);
    await v.scan('PC-1'); ok((await v.said()).startsWith('Office PC (S/N PC-1) ist ein Kundengerät und kann nicht in die Liste.'), `German: ${v.name}, a client's machine`, await v.said()); await phone.screenshot({ path: `${shots}${size}-${theme}-${name}-client.png` });
  }
  const t = terminal(phone); await keep(t, 2); await t.act('discard').click(); await settled(phone); await until(async () => await t.button() === `2 in ${L} einbauen`);
  ok(await t.says('LST-3') === 'Aus dem Lager' && await t.button() === `2 in ${L} einbauen`, 'German: into the machine', await t.rows()); await t.box.scrollIntoViewIfNeeded(); await fits('into', t);
  await t.choose('Tower'); ok(await t.p.locator('[data-i]').innerText().then(text => text.includes('In Tower (S/N T1)')), 'German: more than are there', await t.rows());
  await t.act('minus').click(); ok(await t.says('LST-3') === `Aus ${T} in dieses Gerät`, 'German: from another machine', await t.says('LST-3')); await fits('into-other', t);
  await phone.context().close();
}
ok(errors.length === 0, 'no error in any page', errors.join(' | '));
summary(); await browser.close();
