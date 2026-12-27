// t-add-window.mjs <port>: the window "Add item" on one page from one item to the next (#336): the fields of each kind, a new
// category with its colour, the safety data looked up for it, what is refused and what is sent, and that nothing of one item is
// left in the window for the next. The answers of PubChem are made up here. t-add has the fields under "More details" that are
// refused and the product of a barcode, t-add-fields the tags and the camera.
import { DatabaseSync } from 'node:sqlite';
import { dbFile, holds, ok, open, settled, summary, toasts, until, watchCalls, watchToasts } from './lib.mjs';
const port = +process.argv[2];
const db = (sql, ...values) => { const d = new DatabaseSync(dbFile(port), { timeout: 20000 }); try { return d.prepare(sql).all(...values).map(r => ({ ...r })); } finally { d.close(); } };
for (const name of ['sds', 'numbers']) db('INSERT OR REPLACE INTO AppSettings (Key, Value, UpdatedAt) VALUES (?, ?, ?)', `module.${name}.enabled`, 'true', '2026-01-01 00:00:00');
db("INSERT INTO NumberTemplates (Kind, Prefix, NextNumber, Digits) VALUES (1, 'OWN-', 7, 3)");
db("INSERT INTO Categories (Name, Color, LocationRequired) VALUES ('Chemicals', '#ffc107', 1)");
const { browser, page } = await open(port, { locale: 'en-US', serviceWorkers: 'block', onContext: async c => { await watchCalls(c); await watchToasts(c); await holds(c); } }), errors = []; page.on('pageerror', e => errors.push(e.message));
const same = (is, want, what) => ok(JSON.stringify(is) === JSON.stringify(want), what, is);
const seen = id => page.locator('#' + id).isVisible(), value = id => page.inputValue('#' + id), cursor = () => page.evaluate(() => document.activeElement.id);
const openAdd = async known => { await page.evaluate(known => openAddItemModal(known), known); await page.locator('#addItemModal.show').waitFor(); await page.waitForFunction(() => document.activeElement.id === 'add-name'); };
const closeAdd = async () => { await page.click('#addItemModal .modal-footer [data-bs-dismiss]'); await page.waitForFunction(() => !document.body.classList.contains('modal-open')); };
const kind = async name => { await page.click(`label[for=add-type-${name}]`); return [await page.innerText('#add-quantity-label'), ...await Promise.all(['add-quantity', 'add-expiry', 'add-kit-allow-partial', 'add-location-required'].map(seen)), await page.innerText('#add-more-names')]; };
// The next request to an address is answered (or let through) only when the function this gives is called
const hold = async (url, reply = r => r.continue()) => { let go; const held = new Promise(r => { go = r; }); await page.route(url, async r => { await held; await reply(r); }, { times: 1 }); return go; };
const sent = []; page.on('request', r => { if (r.method() === 'POST' && /inventory\/create|sds\/lookup/.test(r.url())) sent.push(r.url().endsWith('/create') ? r.postDataJSON() : new URL(r.url()).search); });

// ── The fields of each kind ──
await page.goto('/Inventory'); await openAdd(); await page.click('#add-more > summary');
const names = 'Tags, Scan Warning, Description, Safety Data Sheet';
same(await kind('consumable'), ['In Stock *', true, true, false, true, `Expiry Date, ${names}, Location required`], 'a consumable: stock and expiry date');
same(await kind('reusable'), ['Total Quantity *', true, false, false, true, `${names}, Location required`], 'a reusable: the total, no expiry date');
same(await kind('kit'), ['In Stock *', false, false, true, false, names], 'a kit: no stock, no date and no place it must have, but whether it may go out with parts missing');

// ── A new category ──
const swatches = page.locator('#add-new-cat-swatches button'), black = () => swatches.evaluateAll(all => all.filter(b => getComputedStyle(b).borderTopColor === 'rgb(0, 0, 0)').map(b => b.dataset.color));
const category = () => page.locator('#add-category').evaluate(e => e.selectedOptions[0].text), refused = () => page.innerText('#add-new-cat-error');
await page.click('label[for=add-type-consumable]');
await page.click('#add-new-cat-btn'); ok(await seen('add-new-cat-form') && await cursor() === 'add-new-cat-name', 'the form for a category opens with the cursor in the name');
same([await swatches.count(), await swatches.evaluateAll(all => all.map(b => b.dataset.color).slice(0, 3)), await black()], [12, ['', '#0d6efd', '#198754'], []], 'no colour and eleven others, none chosen');
await page.click('#add-new-cat-save'); same(await refused(), 'Name is required.', 'without a name it says so');
await page.fill('#add-new-cat-name', ' Chemicals '); await page.keyboard.press('Enter'); await settled(page); same([await refused(), await seen('add-new-cat-form'), await page.isEnabled('#add-new-cat-save')], ["A category named 'Chemicals' already exists.", true, true], 'one that is there: the reason, and it can be sent again');
await swatches.nth(3).click(); same(await black(), ['#dc3545'], 'a colour is marked'); await swatches.nth(0).click(); same([await black(), await value('add-new-cat-color')], [[''], ''], 'and only one, also no colour'); await swatches.nth(2).click();
await page.click('#add-new-cat-btn'); ok(!await seen('add-new-cat-form'), 'its button closes the form'); await page.click('#add-new-cat-btn'); same([await value('add-new-cat-name'), await value('add-new-cat-color')], [' Chemicals ', '#198754'], 'and opens it with what was typed');
await page.click('#add-new-cat-cancel'); await page.click('#add-new-cat-btn'); same([await value('add-new-cat-name'), await value('add-new-cat-color'), await seen('add-new-cat-error'), await black()], ['', '', false, []], '"Cancel" empties it, and no colour is marked any more');
await swatches.nth(2).click(); await page.fill('#add-new-cat-name', 'Glue & <Tape>'); await page.route('**/api/inventory/categories', r => r.abort(), { times: 1 }); await page.focus('#add-new-cat-name'); await page.keyboard.press('Enter');
await page.locator('#add-new-cat-error').waitFor(); ok(/No answer from the server/.test(await refused()), 'no answer: it says so', await refused());
await page.focus('#add-new-cat-name'); await page.keyboard.press('Enter'); await page.locator('#add-new-cat-form').waitFor({ state: 'hidden' });
same([await category(), db("SELECT Color c FROM Categories WHERE Name = 'Glue & <Tape>'")], ['Glue & <Tape>', [{ c: '#198754' }]], 'the second try makes it with its colour, and it is chosen');
await page.click('#add-new-cat-btn'); same([await value('add-new-cat-name'), await value('add-new-cat-color'), await seen('add-new-cat-error'), await black()], ['', '', false, []], 'the form is empty for the next one'); await swatches.nth(4).click(); await page.click('#add-new-cat-btn');
ok(!await seen('add-location-star'), 'its items need no location'); await page.selectOption('#add-category', { label: 'Chemicals' }); ok(await seen('add-location-star'), 'those of another one do'); await kind('kit'); ok(!await seen('add-location-star'), 'but no kit');

// The answer comes when the window is there for the next item
for (const [name, reply, there] of [['Late', undefined, 1], ['Later', r => r.fulfill({ status: 400, contentType: 'text/plain', body: 'No.' }), 0]]) {
  await closeAdd(); await openAdd(); await page.click('#add-new-cat-btn'); const go = await hold('**/api/inventory/categories', reply), answered = page.waitForResponse('**/api/inventory/categories');
  await page.fill('#add-new-cat-name', name); await page.click('#add-new-cat-save'); await closeAdd(); await openAdd(); await page.click('#add-new-cat-btn'); await page.fill('#add-new-cat-name', 'Being typed');
  ok(await page.isEnabled('#add-new-cat-save'), 'a category sent for the item before does not keep the button'); go(); await answered; await settled(page);
  same([await category(), await page.locator('#add-category option', { hasText: name }).count(), await value('add-new-cat-name'), await seen('add-new-cat-form'), await seen('add-new-cat-error')], ['— None —', there, 'Being typed', true, false],
    there ? 'made late it can be chosen, but is not, and what is typed stays' : 'refused late nothing is said of it');
}
await page.click('#add-new-cat-cancel'); await page.click('#add-more > summary');

// ── The safety data ──
const HOSTILE = '<b title="x">Q\'s</b> & Co', sheet = { id: 0, inventoryItemId: 0, source: 'pubchem', chemicalName: HOSTILE, cid: '1', casNumber: '67-64-1', signalWord: 'Danger', pictograms: null, hazardStatements: null, precautionaryStatements: null, sdsUrl: null, fetchedAt: '2026-01-01T00:00:00Z' };
let answer; await page.route('**/api/sds/lookup*', r => answer(r));
const json = body => r => r.fulfill({ json: body }), status = () => page.innerText('#add-sds-status'), sheets = () => page.innerText('#add-sds-result');
const lookUp = async reply => { answer = reply; await page.click('#add-sds-lookup-btn'); await page.waitForFunction(() => !document.getElementById('add-sds-lookup-btn').disabled); return (await status()).replace(/\s+/g, ' ').trim(); };
await page.click('label[for=add-type-consumable]');
same([await lookUp(), sent.length], ['Enter a chemical name first.', 0], 'without a name nothing is asked');
await page.fill('#add-name', ' Acetone '); let go; const late = new Promise(r => { go = r; });
answer = async r => { await late; await r.fulfill({ json: { success: true, sheets: [sheet, { ...sheet, casNumber: '7732-18-5' }] } }); };
await page.click('#add-sds-lookup-btn'); same([await status(), await value('add-sds-name'), await page.isDisabled('#add-sds-lookup-btn')], ['Searching PubChem…', 'Acetone', true], 'the name of the item is taken, and its button waits');
go(); await until(async () => /Found/.test(await status())); same([(await status()).trim(), sent.at(-1)], ['Found. Will attach when you save.', '?itemId=0&name=Acetone'], 'found, and nothing is saved for it yet');
const both = await sheets(); ok(['67-64-1', '7732-18-5', HOSTILE].every(text => both.includes(text)) && await page.locator('#add-sds-result b').count() === 0, 'every sheet is shown, markup as text', both);
const unknown = await lookUp(json({ success: false, error: 'Nothing like it.', suggestions: [HOSTILE, 'Hexane'] }));
same([unknown.startsWith('Nothing like it. Did you mean: '), await page.locator('#add-sds-status button').allInnerTexts(), await sheets()], [true, [HOSTILE, 'Hexane'], ''], 'not found: the reason and similar names, and the sheets of before are gone');
answer = json({ success: true, sheets: [sheet] }); await page.locator('#add-sds-status button').first().click(); await until(async () => /Found/.test(await status()));
same([await value('add-sds-name'), new URLSearchParams(sent.at(-1)).get('name')], [HOSTILE, HOSTILE], 'a click on one looks that one up');
same(await lookUp(json({ success: false, suggestions: [] })), 'No data found. Try a chemical name rather than a brand or product name.', 'no reason and no names: a hint');
for (const error of ['This source is switched off.', 'Lookup failed: no connection.']) same(await lookUp(json({ success: false, error })), error, 'no hint where the name was not the problem');
same(await lookUp(r => r.fulfill({ status: 404 })), 'Lookup failed.', 'the module was switched off meanwhile'); same(await lookUp(r => r.abort()), 'Network error.', 'no answer');
await lookUp(json({ success: true, sheets: [sheet] }));

// ── Refused ──
const alert = async () => [(await page.locator('#add-alert').getAttribute('class')).replace(/^alert alert-(\S+) .*$/, '$1'), await page.innerText('#add-alert')];
sent.length = 0; await page.fill('#add-name', '  '); await page.click('#add-save-btn'); same([await alert(), await cursor()], [['warning', 'Name is required.'], 'add-name'], 'no name: said, with the cursor there');
await page.fill('#add-name', ' Filled '); await page.focus('#add-quantity'); await page.keyboard.press('Control+a'); await page.keyboard.type('1e'); await page.click('#add-save-btn');
same([await alert(), await cursor(), await page.isEnabled('#add-save-btn')], [['danger', 'Enter the quantity as a whole number.'], 'add-quantity', true], 'no whole number: said, with the cursor there');
await page.fill('#add-quantity', '12'); await page.fill('#add-min-quantity', '3'); await page.selectOption('#add-category', { label: 'Chemicals' }); await page.click('#add-save-btn'); await until(async () => sent.length > 0); await settled(page);
same([(await alert())[0], await until(async () => await cursor() === 'add-location'), await page.isEnabled('#add-save-btn')], ['danger', true, true], 'the server refuses it without a location: said, with the cursor there, and it can be sent again');

// ── What is sent, and what is left for the next item ──
// Every field but the safety data; the switch of a kit stays on under another kind
const fillAll = async () => {
  await kind('kit'); await page.check('#add-kit-allow-partial'); await kind('consumable');
  for (const [id, text] of Object.entries({ name: ' Filled ', quantity: '12', 'min-quantity': '3', location: ' Shelf 9 ', sku: ' FILL-1 ', expiry: '2031-03-24', 'scan-warning': ' Gloves ', description: ' Two lines\nof text ' })) await page.fill('#add-' + id, text);
  await page.selectOption('#add-category', { label: 'Chemicals' }); await page.check('#add-location-required'); for (const tag of ['red', 'blue']) { await page.locator('#add-tags input').fill(tag); await page.keyboard.press('Enter'); }
};
await fillAll(); await page.evaluate(() => { document.getElementById('add-metadata-id').value = '99999'; document.getElementById('add-match-badge').classList.remove('d-none'); }); await page.click('#add-new-cat-btn');
const inWindow = () => page.evaluate(() => { const at = id => document.getElementById(id), shown = id => !at(id).classList.contains('d-none');
  return { ...Object.fromEntries(['name', 'sku', 'quantity', 'min-quantity', 'location', 'expiry', 'scan-warning', 'description', 'metadata-id', 'category', 'sds-name'].map(id => [id, at('add-' + id).value])),
    kind: document.querySelector('[name=add-item-type]:checked').value, required: at('add-location-required').checked, partial: at('add-kit-allow-partial').checked, half: at('add-expiry').validity.badInput, tags: document.querySelectorAll('#add-tags .tag-input-pills > *').length, sds: at('add-sds-status').innerText + at('add-sds-result').innerText,
    shown: ['alert', 'match-badge', 'expiry-error', 'new-cat-form', 'location-star', 'kit-options', 'own-number'].filter(id => shown('add-' + id)), more: at('add-more').open, save: !at('add-save-btn').disabled }; });
const before = await inWindow(), EMPTY = { name: '', sku: '', quantity: '0', 'min-quantity': '0', location: '', expiry: '', 'scan-warning': '', description: '', 'metadata-id': '', category: '', 'sds-name': '', kind: 'Consumable', required: false, partial: false, half: false, tags: 0, sds: '', shown: [], more: false, save: true };
same(Object.keys(EMPTY).filter(name => !['kind', 'half', 'save'].includes(name) && JSON.stringify(before[name]) === JSON.stringify(EMPTY[name])), [], 'everything in the window is filled in'); same(before.shown, ['alert', 'match-badge', 'new-cat-form', 'location-star'], 'and what is only shown at times is there');
await page.click('label[for=add-type-kit]'); await closeAdd(); await openAdd({ name: 'Next', sku: 'N-1' });
same(await inWindow(), { ...EMPTY, name: 'Next', sku: 'N-1' }, 'opened for the next item it has only what is known of that one');
await page.click('#add-new-cat-btn'); same([await value('add-new-cat-color'), await black()], ['', []], 'also no colour for a category'); await page.click('#add-new-cat-btn');
// The answer for the item before comes when the window is there for the next one
let answerNow; const held = new Promise(r => { answerNow = r; }); answer = async r => { await held; await r.fulfill({ json: { success: true, sheets: [sheet] } }); }; const answered = page.waitForResponse('**/api/sds/lookup*');
await page.click('#add-more > summary'); await page.fill('#add-sds-name', 'Acetone'); await page.click('#add-sds-lookup-btn'); await closeAdd(); await openAdd({ name: 'Next', sku: 'N-1' }); await page.click('#add-more > summary');
ok(await page.isEnabled('#add-sds-lookup-btn'), 'the lookup of the item before does not keep the button'); answerNow(); await answered; await settled(page); same([await status(), await sheets(), await value('add-sds-name')], ['', '', ''], 'and its late answer is not shown for this one');
sent.length = 0; await page.fill('#add-name', 'Plain'); await Promise.all([page.waitForEvent('load'), page.evaluate(() => { saveAddItem(); saveAddItem(); })]);
const PLAIN = { name: 'Plain', quantity: 0, minimumQuantity: 0, itemType: 'Consumable', sku: 'N-1', selectedMetadataId: null, location: '', locationRequired: false, categoryId: null, expiryDate: '', scanWarning: '', description: '', tags: '', allowPartial: false, numberTemplateId: null };
same(sent, [PLAIN], 'sent once, with nothing of the one before, and no safety data');
ok(await until(async () => (await toasts(page)).includes('Item added.')), 'the page says so once it is loaded again');

await openAdd(); await page.click('#add-more > summary'); await fillAll();
await page.fill('#add-sds-name', 'Acetone'); await lookUp(json({ success: true, sheets: [sheet] })); sent.length = 0;
const categoryId = db("SELECT Id id FROM Categories WHERE Name = 'Chemicals'")[0].id; await Promise.all([page.waitForEvent('load'), page.click('#add-save-btn')]);
const [{ id }] = db("SELECT Id id FROM InventoryItems WHERE Name = 'Filled'");
same(sent, [{ ...PLAIN, name: 'Filled', quantity: 12, minimumQuantity: 3, sku: 'FILL-1', location: 'Shelf 9', locationRequired: true, categoryId, expiryDate: '2031-03-24', scanWarning: 'Gloves', description: 'Two lines\nof text', tags: 'red,blue', allowPartial: true }, `?itemId=${id}&name=Acetone`],
  'every field is sent without the blanks around it, then the safety data for the new item');
await openAdd(); await page.click('label[for=add-type-kit]'); await page.fill('#add-name', 'Bag'); await page.click('#add-kit-allow-partial'); const partial = await page.isChecked('#add-kit-allow-partial'); sent.length = 0;
await Promise.all([page.waitForEvent('load'), page.click('#add-save-btn')]); same(sent, [{ ...PLAIN, name: 'Bag', itemType: 'Kit', quantity: null, sku: '', allowPartial: partial }], 'a kit is sent without a quantity');

// ── The safety data while the item is being saved ──
const newest = name => db('SELECT Id id FROM InventoryItems WHERE Name = ?', name)[0].id;
await openAdd({ name: 'Reopened' }); await page.click('#add-more > summary'); await page.fill('#add-sds-name', 'Acetone'); await lookUp(json({ success: true, sheets: [sheet] })); sent.length = 0;
let save = await hold('**/api/inventory/create'); await page.click('#add-save-btn'); await closeAdd(); await openAdd({ name: 'Next' }); ok(!await page.isEnabled('#add-save-btn'), 'the next item waits until the one before is saved');
await page.click('#add-more > summary'); await page.fill('#add-description', 'Typed meanwhile'); await toasts(page); save(); await until(() => page.isEnabled('#add-save-btn')); await settled(page); same(sent, [{ ...PLAIN, name: 'Reopened', sku: '' }, `?itemId=${newest('Reopened')}&name=Acetone`], 'opened again while an item is saved: that one still gets its safety data');
same([await value('add-name'), await value('add-description'), await seen('add-alert'), await toasts(page)], ['Next', 'Typed meanwhile', false, ['Reopened: Item added.']], 'what is typed for the next item stays, and a message names the one that was saved');
await Promise.all([page.waitForEvent('load'), page.click('#addItemModal .modal-footer [data-bs-dismiss]')]); ok(await page.locator('.inventory-row', { hasText: 'Reopened' }).count() === 1, 'closed, the list has it');
// Refused then: said with its name, and the window of the next one says nothing
await openAdd({ name: 'Refused' }); save = await hold('**/api/inventory/create', r => r.fulfill({ status: 400, contentType: 'text/plain', body: 'No.' })); await page.click('#add-save-btn'); await closeAdd(); await openAdd({ name: 'Next' }); await toasts(page); save(); await until(() => page.isEnabled('#add-save-btn')); await settled(page);
same([await value('add-name'), await seen('add-alert'), await toasts(page)], ['Next', false, ['Refused: No.']], 'a refusal of the item before is said with its name');
// Closed while the next one is sent, with a list that is behind already: the page waits for the answer before it is loaded again, and then says it
save = await hold('**/api/inventory/create'); await page.click('#add-save-btn'); await closeAdd(); await openAdd({ name: 'Third' }); save(); await until(() => page.isEnabled('#add-save-btn')); await settled(page);
save = await hold('**/api/inventory/create', r => r.fulfill({ status: 400, contentType: 'text/plain', body: 'No.' })); await page.click('#add-save-btn'); let isLoaded = false; page.once('load', () => { isLoaded = true; }); await closeAdd(); const early = isLoaded;
await Promise.all([page.waitForEvent('load'), save()]); same([early, await until(async () => (await toasts(page)).includes('Third: No.'))], [false, true], 'closed while the next one is sent, its answer is not lost'); await openAdd({ name: 'Last' }); sent.length = 0;
await Promise.all([page.waitForEvent('load'), page.click('#add-save-btn')]); same(sent, [{ ...PLAIN, name: 'Last', sku: '' }], 'and the next one can be saved');
await openAdd({ name: 'Meanwhile' }); await page.click('#add-more > summary'); await page.fill('#add-sds-name', 'Acetone'); let find; const finding = new Promise(r => { find = r; });
answer = async r => { await finding; await r.fulfill({ json: { success: true, sheets: [sheet] } }); }; sent.length = 0; await page.click('#add-sds-lookup-btn'); await until(() => sent.length > 0); sent.length = 0; save = await hold('**/api/inventory/create'); await page.click('#add-save-btn');
find(); await until(async () => /Found/.test(await status())); await Promise.all([page.waitForEvent('load'), save()]);
same(sent, [{ ...PLAIN, name: 'Meanwhile', sku: '' }, `?itemId=${newest('Meanwhile')}&name=Acetone`], 'found only while the item is saved: it gets them too');

// ── The lists cannot be loaded ──
for (const [what, reply] of [['an error of the server', r => r.fulfill({ status: 500 })], ['no answer', r => r.abort()]]) {
  await page.route('**/api/inventory/form-data', reply, { times: 1 }); await openAdd();
  same(await alert(), ['warning', 'Could not load categories. You can still save the item.'], `${what}: the window opens and says so`);
  await closeAdd(); await openAdd(); ok(!await seen('add-alert') && await page.locator('#add-category option').count() > 3, 'opened again it has them, without the message'); await closeAdd();
}
// Nothing of the item before stays then either: a date that is not complete, an own number, a category, tags
await openAdd(); await page.click('#add-more > summary'); await fillAll(); await page.fill('#add-sku', ''); await page.click('#add-own-number [data-own=on]'); ok(await page.getAttribute('#add-sku', 'placeholder') === 'OWN-007', 'an own number is chosen');
await page.fill('#add-expiry', ''); await page.locator('#add-expiry').blur(); await page.focus('#add-expiry'); await page.keyboard.type('02'); await page.click('#add-save-btn');
same([await page.innerText('#add-expiry-error'), (await inWindow()).half], ['The expiry date is not a valid date.', true], 'half a date is refused');
await closeAdd(); await page.route('**/api/inventory/form-data', r => r.abort(), { times: 1 }); await openAdd();
same([await inWindow(), await page.getAttribute('#add-sku', 'placeholder')], [{ ...EMPTY, shown: ['alert'] }, 'Scan or type'], 'without the lists the next item has nothing of it');
await page.fill('#add-sku', 'x'); await page.fill('#add-sku', ''); ok(!await seen('add-own-number'), 'and is offered no own number'); await page.fill('#add-name', 'After it'); sent.length = 0;
await Promise.all([page.waitForEvent('load'), page.click('#add-save-btn')]); same(sent, [{ ...PLAIN, name: 'After it', sku: '' }], 'nor is anything of it sent');

await page.route('**/api/inventory/form-data', r => r.abort(), { times: 1 }); await page.reload(); await openAdd(); await page.fill('#add-name', 'Without lists');
await page.click('#add-more > summary'); await page.locator('#add-tags input').fill('loose'); await page.keyboard.press('Enter');
await page.click('#add-new-cat-btn'); same(await swatches.count(), 12, 'the colours for a new category are there without them'); await page.click('#add-new-cat-btn');
sent.length = 0; await Promise.all([page.waitForEvent('load'), page.click('#add-save-btn')]); same(sent, [{ ...PLAIN, name: 'Without lists', sku: '', tags: 'loose' }], 'and an item is saved without them, also with a tag');
ok(!errors.length, 'no script errors', errors.join(' | '));
await browser.close(); summary();
