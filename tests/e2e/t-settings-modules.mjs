// t-settings-modules.mjs <port>: what the screens of six modules in the Settings say and send beyond t-settings and t-apikeys (#336):
// Vendors, Public API, Webhooks, the safety data sheets, the valuation and the forecast. For each the list on the same page with
// rows, empty, not loaded and with rows again; then what is added, changed and deleted, what the requests carry, each way they can be
// refused, and what a window keeps of the one before (nothing).
import { createServer } from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { dbFile, holds, ok, open, settled, summary, toasts, until, watchCalls, watchToasts, WAIT_MS } from './lib.mjs';

const port = +process.argv[2];
const db = (sql, ...a) => { const d = new DatabaseSync(dbFile(port), { timeout: 20000 }); try { return d.prepare(sql).all(...a); } finally { d.close(); } };
for (const m of ['sds', 'cost', 'forecast', 'webhooks', 'api', 'maintenance']) db("insert or replace into AppSettings(Key,Value,UpdatedAt) values(?,'true','2026-01-01 00:00:00')", `module.${m}.enabled`);

// It takes the webhook that is really sent
const taker = createServer((q, a) => { q.resume(); a.statusCode = 202; a.end(); }); await new Promise(r => taker.listen(0, '127.0.0.1', r));
const TAKER = `http://127.0.0.1:${taker.address().port}`;

const { browser, context, page } = await open(port, { locale: 'en-US', timezoneId: 'UTC', onContext: async c => { await watchCalls(c); await watchToasts(c); } }); await holds(context);
const errors = [], asked = []; let accept = true, typed;
page.on('pageerror', e => errors.push(`${page.url()} ${e.message}`));
page.on('dialog', d => { asked.push(d.message()); return accept ? d.accept(d.type() === 'prompt' ? typed : undefined) : d.dismiss(); });
const same = (found, wanted, what) => ok(JSON.stringify(found) === JSON.stringify(wanted), what, JSON.stringify(found) === JSON.stringify(wanted) ? '' : JSON.stringify(found));
const tidy = text => text.replace(/\s+/g, ' ').trim();
const text = async sel => tidy(await page.locator(sel).textContent());
const shown = sel => page.locator(sel).isVisible();
const cells = id => page.evaluate(id => [...document.getElementById(id).rows].map(row => [...row.cells].map(cell => cell.textContent.replace(/\s+/g, ' ').trim())), id);
const json = (body, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) });
const once = (address, answer) => page.route(address, r => (answer === null ? r.abort('connectionrefused') : r.fulfill(answer)), { times: 1 });
// What a click sends besides loading a list: method, address, whether the token is with it, and the body
const sent = async (click) => {
  const seen = [], note = r => { if (r.method() !== 'GET' && r.url().includes('/api/')) seen.push([r.method(), new URL(r.url()).pathname, !!r.headers().requestverificationtoken, r.postDataJSON()]); };
  page.on('request', note); await click(); await settled(page); page.off('request', note);
  if (seen.length !== 1) ok(false, 'one request for one click', JSON.stringify(seen)); return seen[0];
};
const nothing = async click => { let n = 0; const count = r => { if (r.method() !== 'GET') n++; }; page.on('request', count); await click(); await settled(page); page.off('request', count); return n === 0; };
const said = () => asked.splice(0).join(' | ');
// A change of a row that did not work: refused by the server, whose reason is said, and without an answer; what is said each time
const REFUSALS = [[json({ error: 'Not <now>.' }, 409), 'Not <now>.'], [{ status: 500, body: '' }, 'Something went wrong (500).'], [null, 'No answer from the server. It may have been saved. Check before trying again.']];
const time = (at, how) => page.evaluate(([at, how]) => fmtUtc(at, how), [at, how]);
const ODD = 'A <b>&"\'', LATE = '2026-03-04T05:06:07Z';

// The lists of the five module screens are alike: rows, nothing, no answer or a refusal, and rows again, each with the button that loads them
async function list({ section, id, load, reads, rows, empty, none, failed, wanted }) {
  const states = async () => [await shown(`#${id}-error`), await shown(`#${id}-empty`), (await cells(id === 'sds-table' ? 'sds-table-tbody' : `${id}-tbody`)).length].join();
  const again = async answer => { await once(reads, answer); await page.click(`button[onclick="${load}()"]`); await settled(page); };
  const drawn = async what => { same(await cells(`${id}-tbody`), wanted, `${section}: ${what}`); };
  await once(reads, json(rows)); await page.goto(`/Settings?tab=modules&section=${section}`); await settled(page);
  await drawn('the list, everything only text'); same(await states(), `false,false,${wanted.length}`, `${section}: and no message beside it`);
  ok(await page.locator(`#${id}-tbody b`).count() === 0, `${section}: no markup of a name in it`);
  await again(json(empty)); same(await states(), 'false,true,0', `${section}: an empty list says so`); same(await text(`#${id}-empty`), none, `${section}: ${none}`);
  for (const answer of [null, json({ error: 'x' }, 500), { status: 200, body: '<html>' }]) {
    await again(answer); same([await states(), await text(`#${id}-error`)], ['true,false,0', failed], `${section}: ${failed} (${answer ? answer.status : 'no answer'})`);
  }
  await again(json(rows)); await drawn('and the rows are back'); same(await states(), `false,false,${wanted.length}`, `${section}: without the message`);
}

// ── Vendors ──
const VENDORS = '**/api/vendors', alert = '#vendor-edit-alert', required = '#vendor-name-err', FIELDS = ['name', 'phone', 'email', 'address', 'notes'];
const vendor = name => db('select * from Vendors where Name=?', name)[0], row = name => page.locator('#vendors-tbody tr', { has: page.locator('td', { hasText: name }) });
const opened = id => page.locator(`#${id}.show`).waitFor({ timeout: WAIT_MS }), closed = id => until(async () => !await shown(`#${id}`));
const shut = async id => { await page.locator(`#${id} .btn-close`).click(); await closed(id); };
const add = async () => { await page.click('button[onclick="openVendorEdit(null)"]'); await opened('vendorEditModal'); };
const edit = async name => { await row(name).locator('button[onclick^=openVendorEdit]').click(); await opened('vendorEditModal'); await settled(page); };
const form = () => page.evaluate(names => names.map(name => document.getElementById(`vendor-${name}`).value), FIELDS);
const fill = async values => { for (const [i, name] of FIELDS.entries()) await page.fill(`#vendor-${name}`, values[i]); };
const save = () => page.click('#vendor-save-btn');
// The list as the page loads it, and loaded again on the page that is open, as after each save
const vendors = async answer => { await once(VENDORS, answer); await page.goto('/Settings?tab=vendors'); await settled(page); };
const vendorsAgain = async answer => { await once(VENDORS, answer); await page.evaluate(() => loadVendors()); };
const one = (id, name, more = {}) => ({ id, name, phone: null, email: null, address: null, notes: null, createdAt: LATE, updatedAt: LATE, ...more });

await vendors(json([])); same(await cells('vendors-tbody'), [['No vendors yet.']], 'vendors: an empty list says so');
await page.fill('#vendor-search', 'zz'); same([await cells('vendors-tbody'), await page.locator('.no-match').count()], [[['No vendors yet.']], 0], 'vendors: also with a search');
for (const answer of [null, { status: 500, body: 'no' }, json({ error: 'x' }, 500)]) { await vendors(answer); same(await cells('vendors-tbody'), [['Failed to load vendors.']], `vendors: a list that did not come (${answer ? answer.status + answer.body : 'no answer'})`); }
await vendors(json([one(7, ODD, { phone: '1<i>2', email: 'a&b@example.test' }), one(8, 'Bare')]));
same(await cells('vendors-tbody'), [[ODD, '1<i>2', 'a&b@example.test', ''], ['Bare', '—', '—', '']], 'vendors: the rows, everything only text');
same(await page.evaluate(() => [...document.querySelectorAll('#vendors-tbody tr:first-child button')].map(b => [b.title, b.getAttribute('onclick')])), [['Edit', 'openVendorEdit(7)'], ['Delete', 'confirmDeleteVendor(7, this.dataset.name)']], 'vendors: and their buttons');
const visible = () => page.evaluate(() => [...document.querySelectorAll('#vendors-tbody tr')].filter(r => r.checkVisibility()).map(r => r.cells[0].textContent).join());
for (const [q, found] of [['BARE', 'Bare'], [' 1<I> ', ODD], ['b@EXAMPLE', ODD], ['', `${ODD},Bare`]]) { await page.fill('#vendor-search', q); same(await visible(), found, `vendors: the search for "${q}"`); }
await page.fill('#vendor-search', 'zz'); same([await visible(), await page.locator('.no-match').count()], ['', 1], 'vendors: a search without a result says so');
await page.click('.no-match button'); same([await visible(), await page.locator('.no-match').count(), await page.evaluate(() => document.activeElement.id)], [`${ODD},Bare`, 0, 'vendor-search'], 'vendors: and its button shows them all again');

// Added: checked, sent, and what is said when it is refused
const listed = await cells('vendors-tbody'), some = json([one(7, ODD, { phone: '1<i>2', email: 'a&b@example.test' }), one(8, 'Bare')]);
for (const [answer, says] of [[json([]), 'No vendors yet.'], [null, 'Failed to load vendors.'], [{ status: 500, body: 'no' }, 'Failed to load vendors.'], [json({ error: 'x' }, 500), 'Failed to load vendors.']]) {
  await vendorsAgain(answer); same(await cells('vendors-tbody'), [[says]], `vendors: on the same page the rows go, ${says} (${answer ? answer.status + answer.body : 'no answer'})`);
  await vendorsAgain(some); same(await cells('vendors-tbody'), listed, 'vendors: and they are back');
}
await page.goto('/Settings?tab=vendors'); await settled(page); await add();
same([await text('#vendor-edit-title'), await form(), await shown(alert), await shown(required)], ['Add Vendor', ['', '', '', '', ''], false, false], 'a new vendor: an empty form');
await page.fill('#vendor-name', '  '); ok(await nothing(save) && await shown(required) && await page.evaluate(() => document.activeElement.id) === 'vendor-name', 'without a name nothing is sent, and the field is marked');
await fill([` ${ODD} `, ' 030 1 ', '', '  ', ' two\nlines ']); let go; const wait = new Promise(r => { go = r; });
await page.route(VENDORS, async r => { await wait; await r.fulfill({ status: 403, body: '' }); }, { times: 1 });
await save(); same([await page.isDisabled('#vendor-save-btn'), await shown(required)], [true, false], 'while it is sent the button waits'); go(); await settled(page);
const refused = async () => [await text(alert), await page.getAttribute(alert, 'class'), await page.isEnabled('#vendor-save-btn'), await page.inputValue('#vendor-phone')];
same(await refused(), ['You do not have permission to do that.', 'alert alert-danger', true, ' 030 1 '], 'refused: it says why, and the form keeps what was typed');
for (const [answer, why] of [[{ status: 500, body: '' }, 'Server error 500'], [null, 'Failed to save.']]) { await once(VENDORS, answer); await sent(save); same((await refused())[0], why, `refused: ${why}`); }
await shut('vendorEditModal'); await add(); same([await form(), await shown(alert)], [['', '', '', '', ''], false], 'opened again, form and message are empty');
await page.fill('#vendor-search', 'only this'); await fill([` ${ODD} `, ' 030 1 ', '', '  ', ' two\nlines ']);
same(await sent(save), ['POST', '/api/vendors', true, { name: ODD, phone: '030 1', email: null, address: null, notes: 'two\nlines' }], 'a vendor is sent without blanks around, an empty field as none');
ok(await closed('vendorEditModal') && vendor(ODD)?.Notes === 'two\nlines', 'it is saved and the window closes'); same(await toasts(page), ['Vendor added.'], 'Vendor added.');
same([await visible(), await page.locator('.no-match').count()], ['', 1], 'the search is still there for the new list'); await page.fill('#vendor-search', '');

// Changed, and what the window keeps of another one
await edit(ODD); same([await text('#vendor-edit-title'), await form()], ['Edit Vendor', [ODD, '030 1', '', '', 'two\nlines']], 'a vendor to change: all its values');
await page.fill('#vendor-name', ''); await save(); ok(await shown(required), 'without a name it is not saved'); await shut('vendorEditModal');
await add(); same([await text('#vendor-edit-title'), await form(), await shown(required)], ['Add Vendor', ['', '', '', '', ''], false], 'after it a new one is empty'); await page.fill('#vendor-name', 'Bare'); await sent(save); await closed('vendorEditModal');
await edit(ODD); await shut('vendorEditModal'); await edit('Bare'); same(await form(), ['Bare', '', '', '', ''], 'from one with values to one without');
await fill(['Bare', '', 'b@example.test', 'Street 1', '']); const { Id: bare } = vendor('Bare');
same(await sent(save), ['PUT', `/api/vendors/${bare}`, true, { name: 'Bare', phone: null, email: 'b@example.test', address: 'Street 1', notes: null }], 'a change is sent for this one');
ok(await closed('vendorEditModal') && vendor('Bare').Address === 'Street 1' && vendor(ODD).Phone === '030 1', 'and saved for no other'); same(await toasts(page), ['Vendor added.', 'Vendor saved.'], 'Vendor saved.');
// The answer for the one before comes late: the window has the next one meanwhile
let late; const held = new Promise(r => { late = r; }), first = `**/api/vendors/${vendor(ODD).Id}`;
await page.route(first, async r => { await held; await r.continue(); }, { times: 1 });
await row(ODD).locator('button[onclick^=openVendorEdit]').click(); await opened('vendorEditModal'); await shut('vendorEditModal'); await add(); late(); await settled(page);
same(await form(), ['', '', '', '', ''], 'a late answer for the one before is not put into a new one'); await shut('vendorEditModal');
// Saving writes every field, so nothing is saved before the values are there, and never when they did not come
const press = () => page.evaluate(() => document.getElementById('vendor-save-btn').click()), canSave = () => page.isEnabled('#vendor-save-btn'), stored = JSON.stringify(vendor(ODD));
let come; const slow = new Promise(r => { come = r; }); await page.route(first, async r => { await slow; await r.continue(); }, { times: 1 });
await row(ODD).locator('button[onclick^=openVendorEdit]').click(); await opened('vendorEditModal'); await page.fill('#vendor-name', 'Renamed');
same([await canSave(), await shown(alert)], [false, false], 'while the values load, Save waits'); await press(); come(); await settled(page);
same([await form(), await canSave(), JSON.stringify(vendor(ODD)) === stored], [[ODD, '030 1', '', '', 'two\nlines'], true, true], 'they came: they are in the form, Save is free, nothing was saved before'); await shut('vendorEditModal');
for (const answer of [null, { status: 404, body: '' }, json({ error: 'x' }, 500), { status: 200, body: '<html>' }]) {
  await once(first, answer); await edit(ODD); await page.fill('#vendor-name', 'Renamed');
  same([await text(alert), await page.getAttribute(alert, 'class'), await canSave(), await nothing(press), JSON.stringify(vendor(ODD)) === stored], ['Failed to load vendors.', 'alert alert-danger', false, true, true], `values that did not come: it says so and cannot be saved (${answer ? answer.status : 'no answer'})`);
  await shut('vendorEditModal');
}
// The answer to a save comes when the window has another vendor, whose values still load. The route that holds these has no
// limit: with none left, once the save is answered, the browser would let them go
for (const [answer, says] of [[{ status: 500, body: '' }, 'Server error 500'], [{ status: 200, body: '' }, 'Vendor saved.']]) {
  let answered, values; const saving = new Promise(r => { answered = r; }), loading = new Promise(r => { values = r; });
  await edit('Bare'); await page.route(`**/api/vendors/${bare}`, async r => { await saving; await r.fulfill(answer); }, { times: 1 }); await save(); await shut('vendorEditModal');
  await page.route(first, async r => { await loading; await r.continue(); }); await row(ODD).locator('button[onclick^=openVendorEdit]').click(); await opened('vendorEditModal');
  answered(); ok(await until(async () => (await toasts(page)).at(-1) === says), `a save answered late says so beside the window: ${says}`);
  same([await canSave(), await shown(alert), await shown('#vendorEditModal')], [false, false, true], 'and leaves the window of the next vendor alone'); values(); await settled(page); await page.unroute(first);
  same([await form(), await canSave()], [[ODD, '030 1', '', '', 'two\nlines'], true], 'which gets its own values'); await shut('vendorEditModal');
}
await add(); same([await form(), await shown(alert), await canSave()], [['', '', '', '', ''], false, true], 'after it a new one is empty and can be saved'); await shut('vendorEditModal');

// Deleted
const ask = async name => { await row(name).locator('button[onclick^=confirmDelete]').click(); await opened('vendorDeleteModal'); }, really = () => page.click('button[onclick="deleteVendor()"]');
await ask(ODD); same(await text('#vendorDeleteModal .modal-body'), `Delete ${ODD}? This cannot be undone.`, 'deleting asks first, with the name'); await shut('vendorDeleteModal'); ok(!!vendor(ODD), 'closed, it stays');
await ask(ODD); for (const [answer, why] of [[{ status: 500, body: '' }, 'Delete failed.'], [null, 'No answer from the server. It may have been saved. Check before trying again.']]) {
  await once(first, answer); await sent(really); same([await toasts(page), await shown('#vendorDeleteModal'), !!vendor(ODD)], [[why], true, true], `not deleted: ${why}`);
}
const { Id: gone } = vendor(ODD); same(await sent(really), ['DELETE', `/api/vendors/${gone}`, true, null], 'deleted');
ok(await closed('vendorDeleteModal') && !vendor(ODD) && !!vendor('Bare') && await row(ODD).count() === 0, 'this one, and it is gone from the list'); same(await toasts(page), ['Vendor deleted.'], 'Vendor deleted.');
// Deleted by somebody else while its window is open
await edit('Bare'); db('delete from Vendors where Id=?', bare); await sent(save); same((await refused())[0], 'Server error 404', 'one that is gone meanwhile cannot be saved'); await page.goto('about:blank');

// ── Public API ──
const KEYS = '**/api/apikeys', key = (id, name, more = {}) => ({ id, name, prefix: 'inv_ab<1', enabled: true, createdAt: LATE, lastUsedAt: null, rotatedAt: null, graceActive: false, graceExpiresAt: null, ...more });
const day = await (async () => { await page.goto('/Settings?tab=modules&section=api'); await settled(page); return time(LATE, 'date'); })(), full = await time(LATE, 'datetime');
const code = 'inv_ab<1…';
await list({ section: 'api', id: 'ak', load: 'loadApiKeys', reads: KEYS, empty: [], none: 'No keys yet.', failed: 'Could not load keys.',
  rows: [key(5, ODD, { lastUsedAt: LATE, rotatedAt: LATE, graceActive: true, graceExpiresAt: LATE }), key(6, 'Off', { enabled: false })],
  wanted: [[`${ODD}${code}Rotated ${day}Created: ${day}Last used: ${full}`, `${code}Rotated ${day}`, day, full, `Active Old key valid until ${full}`, ''], [`Off${code}Created: ${day}Last used: never`, code, day, 'never', 'Disabled', '']] });
same(await page.evaluate(() => [...document.querySelectorAll('#ak-tbody tr')].map(r => [...r.querySelectorAll('.il-st, .il-set-acts button')].map(e => [e.className.replace(/btn|il-btn(-quiet|-sq)?|\s+/g, ' ').replace(/\s+/g, ' ').trim(), e.title, e.getAttribute('onclick'), e.querySelector('i').className]))),
  [[['il-st il-st-ok', '', null, 'bi bi-check-circle'], ['il-st il-st-warn', 'The previous key still works until this time', null, 'bi bi-clock-history'], ['', 'Rotate: issue a new key', 'rotateApiKey(5)', 'bi bi-arrow-repeat'], ['', 'Disable', 'setApiKeyEnabled(5,false)', 'bi bi-pause-circle'], ['-risk', 'Delete', 'deleteApiKey(5)', 'bi bi-trash']],
    [['il-st', '', null, 'bi bi-pause-circle'], ['', 'Rotate: issue a new key', 'rotateApiKey(6)', 'bi bi-arrow-repeat'], ['', 'Enable', 'setApiKeyEnabled(6,true)', 'bi bi-play-circle'], ['-risk', 'Delete', 'deleteApiKey(6)', 'bi bi-trash']]], 'api: the states and buttons of a key');
await page.goto('/Settings?tab=modules&section=api'); await settled(page); const status = '#ak-add-status', make = () => page.click('button[onclick="createApiKey()"]');
same(await text('#ak-base'), `http://localhost:${port}/api/v1`, 'api: the base address');
await page.fill('#ak-name', '  '); ok(await nothing(make), 'api: a key without a name is not sent'); same([await text(status), await page.locator(`${status} .text-danger`).count()], ['Enter a name.', 1], 'api: Enter a name.');
await page.fill('#ak-name', ' Scale <b> ');
for (const [answer, why] of [[json({ error: 'No <b>way</b>.' }, 400), 'No <b>way</b>.'], [{ status: 500, body: 'no' }, 'Create failed.'], [null, 'Network error.']]) {
  await once(KEYS, answer); await sent(make); same([await text(status), await shown('#ak-reveal'), await page.inputValue('#ak-name')], [why, false, ' Scale <b> '], `api: refused, ${why}`);
}
same(await sent(make), ['POST', '/api/apikeys', true, { name: 'Scale <b>' }], 'api: a key is sent with its name');
const reveal = () => Promise.all(['title', 'note'].map(part => text(`#ak-reveal-${part}`))), shownKey = () => page.inputValue('#ak-reveal-key'), one1 = await shownKey();
same([await reveal(), await text(status), await page.inputValue('#ak-name'), /^inv_/.test(one1), (await cells('ak-tbody')).length], [['New key created: Scale <b>', ''], '', '', true, 1], 'api: the new key is shown, the form is empty, the list has it');
// Copied: with the clipboard, without its consent, and where a page has none
await context.grantPermissions(['clipboard-read', 'clipboard-write']); const copy = async () => { await page.click('button[onclick="copyApiKey()"]'); await until(async () => await text('#ak-copy-label') === 'Copied'); return text('#ak-copy-label'); };
ok(await copy() === 'Copied' && await page.evaluate(() => navigator.clipboard.readText()) === one1, 'api: the key is copied, and the button says so');
const { Id: scale } = db("select Id from ApiKeys where Name='Scale <b>'")[0], rotate = () => page.click(`button[onclick="rotateApiKey(${scale})"]`), rotates = `**/api/apikeys/${scale}/rotate`;
accept = false; ok(await nothing(rotate), 'api: Cancel does not rotate a key'); same(said(), 'Rotate this key?\n\nA new key will be issued. How many hours should the OLD key keep working so you can switch over? Enter 0 to cut it off immediately.', 'api: it asks for the hours');
accept = true; for (typed of ['abc', '-1']) { ok(await nothing(rotate), `api: "${typed}" hours are not sent`); same(said().split(' | ').at(-1), 'Enter a whole number of hours, 0 or more.', 'api: and it says what is wrong'); }
typed = '3'; for (const [answer, why] of [[json({ error: 'Key not <b>.' }, 404), 'Key not <b>.'], [{ status: 500, body: 'no' }, 'Rotate failed.'], [null, 'Network error.']]) {
  await once(rotates, answer); await sent(rotate); same([said().split(' | ').at(-1), await shownKey() === one1], [why, true], `api: not rotated, ${why}`);
}
same(await sent(rotate), ['POST', `/api/apikeys/${scale}/rotate`, true, { graceHours: 3 }], 'api: rotated with 3 hours'); const two = await shownKey();
ok(two !== one1 && /^The old key keeps working until .+\.$/.test((await reveal())[1]) && await text('#ak-copy-label') === 'Copy', 'api: another key, until when the old one works, and it is not copied yet', (await reveal()).join(' | '));
await page.evaluate(() => { window.commands = []; document.execCommand = c => { window.commands.push(c + getSelection()); return true; }; navigator.clipboard.writeText = () => Promise.reject(new Error('no')); });
ok(await copy() === 'Copied', 'api: copied without the consent of the browser'); same(await page.evaluate(() => window.commands.length), 1, 'api: by the command of old');
typed = '0'; await sent(rotate); same(await reveal(), ['Key rotated', 'The old key stopped working immediately.'], 'api: with 0 hours the old key ends at once'); said();
await page.evaluate(() => { for (const [of, name, value] of [[navigator, 'clipboard', undefined], [window, 'isSecureContext', false]]) Object.defineProperty(of, name, { value }); }); await copy(); same(await page.evaluate(() => window.commands.length), 2, 'api: and on a page without a clipboard');
const turn = on => page.click(`button[onclick="setApiKeyEnabled(${scale},${on})"]`), state = () => db('select Enabled from ApiKeys where Id=?', scale)[0]?.Enabled;
for (const [answer, why] of REFUSALS) { await once(`**/api/apikeys/${scale}/enabled`, answer); await sent(() => turn(false)); same([state(), (await cells('ak-tbody'))[0][4].startsWith('Active'), await text('#ak-error')], [1, true, why], 'api: a key that could not be paused stays active, and it says why'); }
same([await sent(() => turn(false)), state(), (await cells('ak-tbody'))[0][4]], [['POST', `/api/apikeys/${scale}/enabled`, true, { enabled: false }], 0, 'Disabled'], 'api: a key is paused'); ok(!await shown('#ak-error'), 'api: and the message of before is gone');
same([(await sent(() => turn(true)))[3], state()], [{ enabled: true }, 1], 'api: and works again');
const drop = () => page.click(`button[onclick="deleteApiKey(${scale})"]`); accept = false; ok(await nothing(drop) && state() === 1, 'api: Cancel does not delete'); same(said(), 'Delete this key? Anything using it will stop working.', 'api: deleting asks first');
accept = true; for (const [answer, why] of REFUSALS) { await once(`**/api/apikeys/${scale}/delete`, answer); await sent(drop); same([state(), (await cells('ak-tbody')).length, await text('#ak-error')], [1, 1, why], 'api: a key that could not be deleted stays, and it says why'); }
same([(await sent(drop)).slice(0, 3), state(), await shown('#ak-empty')], [['POST', `/api/apikeys/${scale}/delete`, true], undefined, true], 'api: deleted, and the list is empty'); said();

// ── Webhooks ──
const HOOKS = '**/api/webhooks', hook = (id, more) => ({ id, url: `https://example.test/${ODD}`, events: 'item.lost,item.<i>', enabled: true, lastStatus: null, lastSentAt: null, signed: false, ...more });
await list({ section: 'webhooks', id: 'wh', load: 'loadWebhooks', reads: HOOKS, empty: [], none: 'No endpoints yet.', failed: 'Could not load endpoints.',
  rows: [hook(5, { signed: true, lastStatus: '200' }), hook(6, { lastStatus: 'error', events: 'all' }), hook(7)],
  wanted: [[`https://example.test/${ODD}item.lost, item.<i>Signed`, 'item.lost, item.<i>', '', '200', ''], [`https://example.test/${ODD}allSigned: no`, 'all', 'no', 'error', ''], [`https://example.test/${ODD}item.lost, item.<i>Signed: no`, 'item.lost, item.<i>', 'no', 'never', '']] });
same(await page.evaluate(() => [...document.querySelectorAll('#wh-tbody tr:first-child :is([role=img], button)')].map(e => [e.ariaLabel ?? e.title, e.getAttribute('onclick')])), [['Signed', null], ['Edit', 'editWebhook(5)'], ['Disable', 'setWebhookEnabled(5,false)'], ['Send test', 'testWebhook(5)'], ['Delete', 'deleteWebhook(5)']], 'webhooks: the mark and the buttons');
await page.goto('/Settings?tab=modules&section=webhooks'); await settled(page); const addHook = () => page.click('button[onclick="saveWebhook()"]'), hookSaid = () => text('#wh-add-status');
ok(await nothing(addHook), 'webhooks: without an address nothing is sent'); same(await hookSaid(), 'Enter a URL.', 'webhooks: Enter a URL.');
await page.fill('#wh-url', ` ${TAKER}/hook `); const ticks = page.locator('.wh-event'), all = await ticks.count(); for (let i = 0; i < all; i++) await ticks.nth(i).uncheck();
ok(await nothing(addHook), 'webhooks: without an event nothing is sent'); same(await hookSaid(), 'Pick at least one event.', 'webhooks: Pick at least one event.');
await ticks.nth(0).check(); await ticks.nth(2).check(); await page.fill('#wh-secret', ' s3cret ');
for (const [answer, why] of [[json({ error: 'No <b>.' }, 400), 'No <b>.'], [{ status: 503, body: '' }, 'Add failed.'], [null, 'Network error.']]) { await once(HOOKS, answer); await sent(addHook); same([await hookSaid(), await page.inputValue('#wh-secret')], [why, ' s3cret '], `webhooks: refused, ${why}`); }
same(await sent(addHook), ['POST', '/api/webhooks', true, { url: `${TAKER}/hook`, secret: 's3cret', events: 'item.checkout,item.lost' }], 'webhooks: one is sent with its events');
same([await hookSaid(), await page.inputValue('#wh-url'), await page.inputValue('#wh-secret'), (await cells('wh-tbody'))[0].slice(1, 4)], ['', '', '', ['item.checkout, item.lost', '', 'never']], 'webhooks: it is in the list, and the form is empty');
await page.fill('#wh-url', 'not an address'); await sent(addHook); same(await hookSaid(), 'A valid absolute URL is required.', 'webhooks: an address the server refuses, with its reason');
await page.fill('#wh-url', 'ftp://example.test/x'); await sent(addHook); same(await hookSaid(), 'The URL must start with http:// or https://.', 'webhooks: and one that is no web address');
await page.fill('#wh-url', 'http://127.0.0.1:9/two'); same((await sent(addHook))[3].secret, null, 'webhooks: without a secret'); same((await cells('wh-tbody')).map(r => r[2]), ['', 'no'], 'webhooks: that one is not signed');
const { Id: hookId } = db("select Id from WebhookEndpoints where Url like '%/hook'")[0], test = () => page.click(`button[onclick="testWebhook(${hookId})"]`), left = () => db('select count(*) n from WebhookEndpoints')[0].n; said();
for (const [answer, why] of [[json({ ok: true, status: 204, error: null }), 'Sent: HTTP 204'], [json({ ok: false, status: 0, error: 'No <b>' }), 'Failed: No <b>'], [json({ ok: false, status: 500, error: null }), 'Failed: HTTP 500'], [{ status: 502, body: 'no' }, 'Network error.'], [null, 'Network error.']]) {
  await once(`**/api/webhooks/${hookId}/test`, answer); await sent(test); same(said(), why, `webhooks: the test, ${why}`);
}
same((await sent(test)).slice(0, 3), ['POST', `/api/webhooks/${hookId}/test`, true], 'webhooks: a test that is really sent'); same([said(), (await cells('wh-tbody'))[0][3]], ['Sent: HTTP 202', '202'], 'webhooks: it says what came back, and so does the list');
// Changed in the form that adds, which has then what the endpoint has, but never its secret
const hookRow = id => db('select Url, Events, Secret, Enabled from WebhookEndpoints where Id=?', id)[0], pencil = id => page.click(`button[onclick="editWebhook(${id})"]`), EVENTS = await ticks.evaluateAll(boxes => boxes.map(box => box.value));
const ticked = () => ticks.evaluateAll(boxes => boxes.filter(box => box.checked).map(box => box.value).join()), focused = () => page.evaluate(() => document.activeElement.id || document.activeElement.getAttribute('onclick'));
const hookForm = async () => [await text('#wh-title'), await text('#wh-save-text'), await page.inputValue('#wh-url'), await page.inputValue('#wh-secret'), await page.getAttribute('#wh-secret', 'placeholder'), await shown('#wh-unsign-row'), await shown('#wh-cancel')];
const ADDING = ['Add endpoint', 'Add', '', '', 'Leave blank for unsigned', false, false], saving = body => ['POST', `/api/webhooks/${hookId}`, true, body], TOLD = 'item.checkout,item.lost';
await ticks.nth(1).check(); const kept = await ticked(); await pencil(hookId);
same([await hookForm(), await ticked(), await focused()], [['Edit endpoint', 'Save', `${TAKER}/hook`, '', 'Leave blank to keep current', true, true], TOLD, 'wh-url'], 'webhooks: the pencil puts it into the form, without its secret');
await page.fill('#wh-url', 'http://127.0.0.1:9/no'); ok(await nothing(() => page.click('#wh-cancel')), 'webhooks: Cancel sends nothing');
same([await hookForm(), await ticked(), await focused(), hookRow(hookId).Url], [ADDING, kept, `editWebhook(${hookId})`, `${TAKER}/hook`], 'webhooks: Cancel: the form adds again, with its ticks, and the pencil has the focus');
await pencil(hookId); for (const [answer, why] of [[json({ error: 'No <b>.' }, 400), 'No <b>.'], [{ status: 503, body: '' }, 'Save failed.'], [null, 'Network error.']]) { await once(`**/api/webhooks/${hookId}`, answer); await sent(addHook); same([await hookSaid(), await text('#wh-title')], [why, 'Edit endpoint'], `webhooks: not changed, ${why}`); }
await page.fill('#wh-url', 'ftp://example.test/x'); await sent(addHook); same([await hookSaid(), hookRow(hookId).Url], ['The URL must start with http:// or https://.', `${TAKER}/hook`], 'webhooks: nor to an address that is none of the web');
await page.fill('#wh-url', `${TAKER}/hook`); same(await sent(addHook), saving({ url: `${TAKER}/hook`, secret: null, events: TOLD }), 'webhooks: saved with an empty field for the secret');
same([hookRow(hookId).Secret, await hookSaid(), await hookForm(), await ticked(), await focused(), (await cells('wh-tbody'))[0][3]], ['s3cret', 'Saved.', ADDING, kept, `editWebhook(${hookId})`, '202'], 'webhooks: which is kept, and so is the last status; the form adds again');
await pencil(hookId); same(await hookSaid(), '', 'webhooks: "Saved." is gone with the next one'); await page.fill('#wh-url', `${TAKER}/hook2`); await page.fill('#wh-secret', ' new '); await sent(addHook);
same([hookRow(hookId), (await cells('wh-tbody'))[0][3]], [{ Url: `${TAKER}/hook2`, Events: TOLD, Secret: 'new', Enabled: 1 }, 'never'], 'webhooks: another address and another secret: nothing was sent there yet');
await pencil(hookId); await page.fill('#wh-secret', 'typed'); await page.check('#wh-unsign'); same([await page.inputValue('#wh-secret'), await page.isDisabled('#wh-secret')], ['', true], 'webhooks: without a signature there is no secret to type');
same([(await sent(addHook))[3].secret, hookRow(hookId).Secret, (await cells('wh-tbody'))[0][2]], ['', null, 'no'], 'webhooks: and it is removed'); await pencil(hookId); same((await hookForm()).slice(3, 6), ['', 'Leave blank for unsigned', false], 'webhooks: nothing to remove any more'); await page.click('#wh-cancel');
// All events stay all of them, also those of a later release; what has no box here, as its module is off, stays
const events = async told => { db('update WebhookEndpoints set Events=? where Id=?', told, hookId); await page.reload(); await settled(page); await pencil(hookId); };
await events('all'); same([await ticked(), (await sent(addHook))[3].events], [EVENTS.join(), 'all'], 'webhooks: all stays all'); await pencil(hookId); await ticks.nth(0).uncheck(); same((await sent(addHook))[3].events, EVENTS.slice(1).join(), 'webhooks: without one it is a list');
await events(' Item.Lost, some.thing '); same([await ticked(), (await sent(addHook))[3].events], ['item.lost', 'item.lost,some.thing'], 'webhooks: an event without a box stays');
// Switched off and on: off asks first, as what waits is lost
const turnHook = isOn => page.click(`button[onclick="setWebhookEnabled(${hookId},${isOn})"]`), looks = () => page.evaluate(() => { const [row] = document.getElementById('wh-tbody').rows; return [row.className, row.cells[0].textContent.includes('Disabled')]; });
accept = false; ok(await nothing(() => turnHook(false)) && hookRow(hookId).Enabled === 1, 'webhooks: Cancel does not switch off'); same(said(), 'Disable this endpoint? Messages still waiting for it are dropped.', 'webhooks: switching off asks first'); accept = true;
for (const [answer, why] of REFUSALS) { await once(`**/api/webhooks/${hookId}`, answer); await sent(() => turnHook(false)); same([hookRow(hookId).Enabled, await looks(), await text('#wh-error')], [1, ['', false], why], 'webhooks: one that could not be switched off stays on, and it says why'); }
same([await sent(() => turnHook(false)), hookRow(hookId).Enabled, await looks()], [saving({ enabled: false }), 0, ['il-set-off', true]], 'webhooks: switched off, and the list shows it'); said();
await sent(test); same(said(), 'Sent: HTTP 202', 'webhooks: a test message goes also to one that is off');
same([(await sent(() => turnHook(true)))[3], said(), hookRow(hookId).Enabled, await looks()], [{ enabled: true }, '', 1, ['', false]], 'webhooks: on again, without a question');
// Deleted elsewhere while it is in the form: the form adds again
await pencil(hookId); await page.route(HOOKS, r => (r.request().method() === 'GET' ? r.fulfill(json([])) : r.fallback())); await page.evaluate(() => loadWebhooks()); await settled(page); same(await hookForm(), ADDING, 'webhooks: one that is gone leaves the form'); await page.unroute(HOOKS); await page.reload(); await settled(page);
const dropHook = () => page.click(`button[onclick="deleteWebhook(${hookId})"]`); accept = false; ok(await nothing(dropHook) && left() === 2, 'webhooks: Cancel does not delete'); same(said(), 'Delete this endpoint?', 'webhooks: deleting asks first'); accept = true;
for (const [answer, why] of REFUSALS) { await once(`**/api/webhooks/${hookId}/delete`, answer); await sent(dropHook); same([left(), (await cells('wh-tbody')).length, await text('#wh-error')], [2, 2, why], 'webhooks: one that could not be deleted stays, and it says why'); }
same([(await sent(dropHook)).slice(0, 3), left(), (await cells('wh-tbody'))[0][0].startsWith('http://127.0.0.1:9/two')], [['POST', `/api/webhooks/${hookId}/delete`, true], 1, true], 'webhooks: deleted, the other one stays'); said();

// ── Safety data sheets ──
const sheet = (id, more) => ({ id, inventoryItemId: 1, itemName: ODD, source: 'pubchem', chemicalName: 'Acetone <i>', cid: null, casNumber: null, signalWord: null, pictograms: null, hazardStatements: null, precautionaryStatements: null, sdsUrl: null, fetchedAt: '2026-03-04T12:00:00Z', ...more });
await list({ section: 'sds', id: 'sds-table', load: 'loadSdsTable', reads: '**/api/sds', empty: [], none: "No safety data sheets yet. Attach one from an item's edit panel.", failed: 'Could not load safety data sheets.',
  rows: [sheet(5, { casNumber: '67-64-1', signalWord: 'Danger', hazardStatements: 'H225 <b>\nH319', sdsUrl: 'https://example.test/"x"' }), sheet(6)],
  wanted: [[ODD, 'Acetone <i> CAS: 67-64-1Signal: Dangerpubchem3/4/2026', '67-64-1', 'Danger', 'H225 <b>H319', 'pubchem', '3/4/2026', ''], [ODD, 'Acetone <i>CAS: —Signal: —pubchem3/4/2026', '—', '—', '—', 'pubchem', '3/4/2026', '']] });
same(await page.evaluate(() => { const a = document.querySelectorAll('#sds-table-tbody a'); return [a.length, a[0].getAttribute('href'), a[0].target, a[0].title, document.querySelectorAll('#sds-table-tbody br').length]; }), [1, 'https://example.test/"x"', '_blank', 'Open in PubChem', 1], 'sds: the link, and a line for each hazard');
const item = db('select Id from InventoryItems order by Id limit 1')[0].Id; for (const name of ['One', 'Two']) db("insert into SafetyDataSheets(InventoryItemId,Source,ChemicalName,FetchedAt) values(?,'pubchem',?,'2026-03-04 00:00:00')", item, name);
await page.goto('/Settings?tab=modules&section=sds'); await settled(page); const sheets = () => db('select ChemicalName n from SafetyDataSheets').map(r => r.n).join(), { Id: sheetId } = db("select Id from SafetyDataSheets where ChemicalName='One'")[0], dropSheet = () => page.click(`button[onclick="deleteSds(${sheetId})"]`);
accept = false; ok(await nothing(dropSheet) && sheets() === 'One,Two', 'sds: Cancel does not delete'); same(said(), 'Remove this safety data sheet?', 'sds: deleting asks first'); accept = true;
for (const [answer, why] of REFUSALS) { await once(`**/api/sds/${sheetId}/delete`, answer); await sent(dropSheet); same([sheets(), (await cells('sds-table-tbody')).length, await text('#sds-table-error')], ['One,Two', 2, why], 'sds: one that could not be deleted stays, and it says why'); }
same([(await sent(dropSheet)).slice(0, 3), sheets(), (await cells('sds-table-tbody')).length], [['POST', `/api/sds/${sheetId}/delete`, true], 'Two', 1], 'sds: deleted, the other one stays');

// ── The valuation: its sums stay while the list is empty, and go when it did not load ──
const VALUE = '**/api/cost/valuation', sums = (more = {}) => ({ currency: '<b>', totalValue: 12345.678, totalBookValue: 0, itemsCosted: 2, byCategory: [], items: [], ...more });
const valued = (id, more) => ({ id, name: ODD, quantity: 3, unitCost: 1.5, lineValue: 4.5, bookValue: 1234.5, purchaseDate: null, usefulLifeMonths: null, category: 'Tools & <i>', ...more });
await list({ section: 'cost', id: 'val', load: 'loadValuation', reads: VALUE, empty: sums(), none: "No item costs recorded yet. Add a unit cost on an item's edit panel.", failed: 'Could not load valuation.',
  rows: sums({ items: [valued(5), valued(6, { name: 'Free', unitCost: 0, lineValue: 0, bookValue: 0 })] }),
  wanted: [[`${ODD}Tools & <i>Unit Cost: <b>1.50`, 'Tools & <i>', '3', '<b>1.50', '<b>4.50', '<b>1,234.50'], ['FreeTools & <i>Unit Cost: <b>0.00', 'Tools & <i>', '3', '<b>0.00', '<b>0.00', '<b>0.00']] });
const summed = 'Total value<b>12,345.68Book value (after depreciation)<b>0.00Items costed2', value = async answer => { await once(VALUE, answer); await page.click('button[onclick="loadValuation()"]'); await settled(page); return text('#val-summary'); };
same([await value(json(sums())), await value(null), await value(json(sums({ currency: '' })))], [summed, '', summed.replaceAll('<b>', '$')], 'cost: the sums, none without an answer, and in $ without a currency');

// ── The forecast: two weeks or less are marked ──
const lasts = (id, daysRemaining, avgDailyUse) => ({ id, name: ODD, quantity: 1500, avgDailyUse, daysRemaining, runOutDate: '2026-03-04T12:00:00Z' });
await list({ section: 'forecast', id: 'fc', load: 'loadForecast', reads: '**/api/forecast', empty: [], none: 'No consumption recorded yet in this window.', failed: 'Could not load forecast.',
  rows: [lasts(5, 0, 1234.567), lasts(6, 14, 0.5), lasts(7, 14.4, 1), lasts(8, 1500.6, 0.001)],
  wanted: [[ODD, '1500', '1234.57', '0', '3/4/2026'], [ODD, '1500', '0.50', '14', '3/4/2026'], [ODD, '1500', '1.00', '14', '3/4/2026'], [ODD, '1500', '0.00', '1501', '3/4/2026']] });
same(await page.evaluate(() => [...document.querySelectorAll('#fc-tbody tr')].map(r => r.querySelectorAll('.il-st-bad .bi-exclamation-triangle').length)), [1, 1, 0, 0], 'forecast: up to 14 days are marked, not more');

ok(!errors.length, 'no script error', errors.join(' | ')); taker.close(); await browser.close(); summary();
