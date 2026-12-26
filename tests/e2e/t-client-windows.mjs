// t-client-windows.mjs <port>: the windows of the Clients page, one client after the other on the same page (#336), for what t-clients
// leaves out. A client with everything: how its details, links and checkouts are written, and the buttons that choose the checkouts of
// one state. Then one with nothing but a name: nothing of the first may stay. The form filled, and then empty for a new client; what it
// sends; what is said for every way the server can refuse; the number a template gave. A refused delete, and the question for the next.
import { open, ok, summary, until, settled, watchCalls, watchToasts, toasts, holds, WAIT_MS } from './lib.mjs'; import { isDeepStrictEqual } from 'node:util';
const port = +process.argv[2];
const { browser, page } = await open(port, { locale: 'en-US', viewport: { width: 1360, height: 900 }, serviceWorkers: 'block', onContext: async c => { await watchCalls(c); await watchToasts(c); } }); await holds(page.context());
const errors = []; page.on('pageerror', e => errors.push(e.message));
const same = (is, should, what) => ok(isDeepStrictEqual(is, should), what, isDeepStrictEqual(is, should) ? '' : JSON.stringify(is));
const text = id => page.locator(id).evaluate(el => el.textContent.trim()), cursor = () => page.evaluate(() => document.activeElement.id);

// ── The list: the initials of a name ──
await page.goto('/Clients');
const make = body => page.evaluate(async body => (await (await apiSend('/api/clients', body)).json()).id, body);
const full = await make({ firstName: 'win anna', lastName: 'maria berg' }), bare = await make({ firstName: 'Win-Solo' });
await page.goto('/Clients?q=win');
same(await page.locator('#clients-tbody tr').evaluateAll(all => all.map(tr => [tr.querySelector('b').textContent, tr.querySelector('.client-list-avatar').textContent])),
  [['Win-Solo', 'W'], ['win anna maria berg', 'WB']], 'the initials: of the first and the last word, of a single one its first letter');

// ── What the server says about the two is given here ──
const row = (id, itemName, standing, more = {}) => ({ id, inventoryItemId: 1, itemName, itemLocation: null, sku: null, kitName: null, checkedOutBy: 'x', clientId: full, clientName: null, quantity: 1, checkedOutAt: '2026-03-0' + id + 'T12:00:00Z',
  checkedInAt: null, writtenOffAt: null, writtenOffBy: null, jobNumber: null, notes: null, standing, daysOut: 0, endedAt: null, isOverdue: false, ...more });
const answers = {
  [full]: { id: full, displayName: 'Anna <b>Berg</b>', firstName: 'Anna', lastName: '<b>Berg</b>', phone: '+49 30 1234', number: 'K-<7>', email: 'a&b@example.test', dateOfBirth: '1980-01-31', address: 'Main St 1 & 2', notes: 'Rings <twice>', createdAt: '', updatedAt: '' },
  [bare]: { id: bare, displayName: 'Solo', firstName: 'Solo', lastName: null, phone: null, number: null, email: null, dateOfBirth: null, address: null, notes: null, createdAt: '', updatedAt: '' },
};
const histories = { [bare]: [], [full]: [row(1, 'Drill <1>', 'Checked out', { quantity: 3, jobNumber: 'J<1>', kitName: 'Set & Co', serialNumber: 'FX<C>' }), row(2, 'Saw', 'Returned', { endedAt: '2026-03-12T12:00:00Z' }), row(3, 'Rope', 'Lost', { endedAt: '2026-03-13T12:00:00Z' }),
  row(4, 'Lamp', 'Written off', { endedAt: '2026-03-14T12:00:00Z', writtenOffBy: 'Pat <P>' }), row(5, 'Tape', 'Used', { endedAt: '2026-03-15T12:00:00Z' })] };
let refuse = null; const sent = [];
await page.route(/\/api\/clients(\/\d+)?$/, async r => {
  const id = +new URL(r.request().url()).pathname.split('/')[3], method = r.request().method();
  if (method !== 'GET') sent.push([method, id || null, r.request().postDataJSON()]);
  if (refuse === 'no answer') return r.abort();
  if (refuse) return r.fulfill(refuse);
  return method === 'GET' ? r.fulfill({ json: answers[id] }) : r.fulfill({ status: 200, json: { id: 1, number: 'K-0042' } });
});
let brokenHistory = false;
await page.route(/\/api\/clients\/\d+\/history$/, r => (brokenHistory ? r.abort() : r.fulfill({ json: histories[+new URL(r.request().url()).pathname.split('/')[3]] })));

// ── The window of a client ──
const view = page.locator('#clientViewModal'), box = page.locator('#view-modal-body');
const closed = async win => { await until(() => win.evaluate(el => bootstrap.Modal.getInstance(el)?._isTransitioning === false)); await page.keyboard.press('Escape'); await win.waitFor({ state: 'hidden' }); await until(() => page.locator('.modal-backdrop').count().then(n => n === 0)); };
const see = async id => { await page.evaluate(id => openClientView(id), id); await view.waitFor(); await settled(page); };
const details = () => box.locator('dl > *').evaluateAll(all => { const out = []; for (const el of all) if (el.tagName === 'DT') out.push([el.textContent]); else out.at(-1).push(el.textContent); return out; });
const links = () => box.locator('dl a').evaluateAll(all => all.map(a => [a.getAttribute('href'), a.target, a.rel]));
const states = () => box.locator('[data-show]').evaluateAll(all => all.map(b => b.textContent + (b.getAttribute('aria-pressed') === 'true' ? ' *' : '')));
const rows = () => box.locator('#client-history tbody tr').evaluateAll(all => all.map(tr => [...tr.cells].map(td => td.innerText.replace(/\s*\n\s*/g, ' | ').trim())));
await see(full);
same([await text('#view-title'), await text('#view-avatar'), await page.locator('#view-avatar').isVisible()], ['Anna <b>Berg</b>', 'A<', true], 'the head has the name as text, and its initials');
const DETAILS = [['Customer number', 'K-<7>'], ['Phone', '+49 30 1234'], ['Email', 'a&b@example.test'], ['Address', 'Main St 1 & 2'], ['Date of Birth', 'January 31, 1980'], ['Notes', 'Rings <twice>']];
same(await details(), DETAILS, 'every detail in its order, markup as text');
const withMap = await page.evaluate(() => JSON.parse(document.getElementById('clients-page').textContent).mapLinks);
const LINKS = [['tel:+49301234', '', ''], ['mailto:a&b@example.test', '', '']], MAP = ['https://maps.google.com/?q=Main%20St%201%20%26%202', '_blank', 'noopener'];
same(await links(), withMap ? [...LINKS, MAP] : LINKS, 'the phone and the mail address are links' + (withMap ? ', the address one to the map' : ''));
same(await states(), ['Everything 5 *', 'Checked out 1', 'Returned 1', 'Lost 1', 'Written off 1', 'Used 1'], 'a button for each state with its number');
const ROWS = [['Drill <1> | S/N FX<C> | Job J<1>, Kit: Set & Co', '3', 'Mar 1, 2026', 'Checked out'], ['Saw', '1', 'Mar 2, 2026', 'Returned | Mar 12, 2026'], ['Rope', '1', 'Mar 3, 2026', 'Lost | Mar 13, 2026'],
  ['Lamp', '1', 'Mar 4, 2026', 'Written off | Mar 14, 2026, Pat <P>'], ['Tape', '1', 'Mar 5, 2026', 'Used']];
same(await rows(), ROWS, 'each checkout with its serial number, job and kit, and how it ended');
same(await box.locator('.il-st').evaluateAll(all => all.map(el => [el.classList.contains('il-st-bad'), el.querySelector('i').className])),
  [[false, 'bi bi-box-arrow-up-right'], [false, 'bi bi-check-circle'], [true, 'bi bi-x-circle'], [false, 'bi bi-slash-circle'], [false, 'bi bi-box-arrow-down']], 'and the sign of its state');
const file = () => box.locator('#client-history a').getAttribute('href');
same(await file(), `/api/clients/${full}/history.csv?show=All`, 'the export has them all');
await box.locator('[data-show=Lost]').click();
same([await rows(), await states(), await file(), await page.evaluate(() => document.activeElement.dataset.show)],
  [[ROWS[2]], ['Everything 5', 'Checked out 1', 'Returned 1', 'Lost 1 *', 'Written off 1', 'Used 1'], `/api/clients/${full}/history.csv?show=Lost`, 'Lost'], 'a state chosen: its rows, its export, and the cursor stays on it');
await box.locator('[data-show=WrittenOff]').click(); same(await rows(), [ROWS[3]], 'and the next one');

// On the same page one with nothing
await closed(view); await see(bare);
same([await text('#view-title'), await text('#view-avatar'), await details(), await box.locator('#client-history').count(), await box.locator('a').count()], ['Solo', 'S', [], 0, 0], 'a client with nothing but a name: nothing of the one before stays');
await closed(view); histories[bare] = [row(2, 'Saw', 'Returned', { endedAt: '2026-03-12T12:00:00Z' })]; await see(bare);
same(await states(), ['Everything 1 *', 'Checked out 0', 'Returned 1', 'Lost 0'], 'nothing written off or used: no button for it, and all are shown first again');
await box.locator('[data-show=Out]').click(); same([await rows(), await box.locator('#client-history p').innerText()], [[], 'Nothing here.'], 'a state without a checkout says so');
await closed(view); brokenHistory = true; await see(full); brokenHistory = false;
same([await details(), await box.locator('#client-history').count()], [DETAILS, 0], 'checkouts that cannot be read are left out, the client is shown');
await closed(view); refuse = { status: 404, body: '' }; await see(bare);
same([await box.innerText(), await text('#view-title'), await page.locator('#view-avatar').isVisible(), await page.isDisabled('#view-edit-btn'), await page.isDisabled('#view-delete-btn')], ['Failed to load client.', 'Client', false, true, true], 'one that cannot be read: said so, no name of the one before, and nothing can be done with it');
refuse = null; await closed(view); await see(full);
same([await text('#view-title'), await page.isDisabled('#view-edit-btn'), await page.isDisabled('#view-delete-btn')], ['Anna <b>Berg</b>', false, false], 'the next one can be changed and deleted');

// ── The form ──
const form = page.locator('#clientEditModal'), FIELDS = ['firstname', 'lastname', 'number', 'phone', 'email', 'address', 'dob', 'notes'];
const values = () => page.evaluate(names => names.map(name => document.getElementById('edit-' + name).value), FIELDS);
const fill = all => page.evaluate(([names, all]) => names.forEach((name, i) => { document.getElementById('edit-' + name).value = all[i]; }), [FIELDS, all]);
const said = async () => (await page.locator('#client-edit-alert').isVisible() ? text('#client-edit-alert') : null), missing = () => page.locator('#edit-firstname-err').isVisible();
await page.click('#view-edit-btn'); await form.waitFor(); await settled(page);
same([await text('#edit-modal-title'), await values(), await page.isDisabled('#btn-save-client')], ['Edit Client', ['Anna', '<b>Berg</b>', 'K-<7>', '+49 30 1234', 'a&b@example.test', 'Main St 1 & 2', '1980-01-31', 'Rings <twice>'], false], '"Edit" fills the form with what is stored');
await page.fill('#edit-firstname', '  '); await page.click('#btn-save-client');
same([await missing(), await cursor(), sent.length], [true, 'edit-firstname', 0], 'without a first name it says so and sends nothing');
await fill([' Anne ', ' Hill ', ' K-8 ', ' 55 ', ' x@example.test ', ' Road 2 ', '1981-02-03', ' Two \n lines ']);
const save = async (answer = null) => { refuse = answer; const before = sent.length; await page.click('#btn-save-client'); await until(() => sent.length > before); await settled(page); await until(() => page.isEnabled('#btn-save-client')); refuse = null; return said(); };
const NO = body => ({ status: 400, contentType: 'application/json', body: JSON.stringify(body) });
same(await save(NO({ error: 'The number <K-8> is taken.' })), 'The number <K-8> is taken.', 'a refusal is said with the words of the server');
same([sent.at(-1), await missing()], [['PUT', full, { firstName: 'Anne', lastName: 'Hill', phone: '55', email: 'x@example.test', dateOfBirth: '1981-02-03', number: 'K-8', address: 'Road 2', notes: 'Two \n lines', numberTemplateId: null }], false], 'every field is sent without the blanks around it');
same([await save(NO({ title: 'One field is wrong.' })), await save(NO({})), await save({ status: 500, body: '<html>' }), await save({ status: 403, body: '' }), await save({ status: 404, body: '' }), await save('no answer')],
  ['One field is wrong.', 'Server error 400', 'Server error 500', 'You do not have permission to perform this action.', 'Client not found.', await page.evaluate(() => noAnswer())], 'and each other way to fail has its sentence');
same((await values())[0], ' Anne ', 'what was typed stays');

// On the same page the form for a new one
await closed(form); await page.click('button[onclick="openClientEdit(null)"]'); await form.waitFor(); await settled(page);
same([await text('#edit-modal-title'), await values(), await said(), await missing(), await page.isDisabled('#btn-save-client')], ['Add Client', FIELDS.map(() => ''), null, false, false], '"Add Client" after that: empty, without the message, ready to save');
await page.fill('#edit-firstname', 'New');
same([await save(NO({ error: 'No.' })), sent.at(-1)], ['No.', ['POST', null, { firstName: 'New', lastName: null, phone: null, email: null, dateOfBirth: null, number: null, address: null, notes: null, numberTemplateId: null }]], 'a new one is posted, with null for what is empty');
same([await save({ status: 200, body: '<html>' }), await page.isEnabled('#btn-save-client'), (await values())[0]], [await page.evaluate(() => noAnswer()), true, 'New'],
  'saved, but the answer cannot be read: it says that it may have been saved, not that it failed');
const saves = async () => { await toasts(page); await Promise.all([page.waitForEvent('load', { timeout: WAIT_MS }), page.click('#btn-save-client')]); let all = []; await until(async () => (all = [...all, ...await toasts(page)]).length > 0); return all; };
same(await saves(), ['Client added with the number K-0042.'], 'the number a template gave is said after the page was loaded again');
await page.evaluate(() => openClientEdit(null)); await form.waitFor(); await settled(page); await fill(['New', '', 'K-0042', '', '', '', '', '']);
same(await saves(), ['Client added.'], 'one that was typed is not');
await page.evaluate(id => openClientEdit(id), bare); await form.waitFor(); await settled(page);
same(await values(), ['Solo', '', '', '', '', '', '', ''], 'one with nothing but a name'); same(await saves(), ['Client saved.'], 'is saved');

// ── The question before a delete ──
const question = page.locator('#clientDeleteModal'), warned = async () => (await page.locator('#client-delete-alert').isVisible() ? text('#client-delete-alert') : null);
const ask = async (id, name) => { await see(id); await page.click('#view-delete-btn'); await question.waitFor(); return [await text('#delete-client-name'), await warned()].join(name); };
const NONE = await page.evaluate(() => noAnswer());
ok(await ask(full, ' ? ') === 'Anna <b>Berg</b> ? ', 'the question names the client');
const remove = async answer => { refuse = answer; const before = sent.length; await page.click('#btn-delete-client'); await until(() => sent.length > before); await settled(page); await until(() => page.isEnabled('#btn-delete-client')); refuse = null; return [await warned(), await cursor()]; };
same(await remove({ status: 409, json: { error: 'Still has <items>.' } }), ['Still has <items>.', 'btn-delete-client'], 'a refusal stands there, the cursor on the button again');
same([await remove({ status: 403, body: '' }), await remove('no answer')], [['You do not have permission to do that.', 'btn-delete-client'], [NONE, 'btn-delete-client']], 'also without the right, and without an answer');
await closed(question); ok(await ask(bare, ' ? ') === 'Solo ? ', 'the question for the next one is without that message');
await toasts(page); await Promise.all([page.waitForEvent('load', { timeout: WAIT_MS }), page.click('#btn-delete-client')]); let last = [];
await until(async () => (last = [...last, ...await toasts(page)]).length > 0); same([last, sent.at(-1)], [['Client deleted.'], ['DELETE', bare, null]], 'and its delete is said');

// ── A site whose addresses do or do not lead to a map ──
await page.route('**/Clients?map', async r => { const answer = await r.fetch({ url: r.request().url().replace('?map', '') }); await r.fulfill({ response: answer, body: (await answer.text()).replace(`"mapLinks":${withMap}`, `"mapLinks":${!withMap}`) }); });
await page.goto('/Clients?map'); await see(full); same(await links(), withMap ? LINKS : [...LINKS, MAP], 'the address leads to the map only where the site allows it');
ok(!errors.length, 'no script errors', errors.join(' | '));
await browser.close(); summary();
