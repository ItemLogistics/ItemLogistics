// The serial numbers of an item in its view and in the edit window (#10, server/browser/item-units.ts): what the buttons ask the
// server for, by the ids the page itself wrote, and that nothing of an item stays when the next one has none. The page is a small one
// (small-dom.mjs), the server is the test. The list is in item-window-scripts.test.mjs, the same in a browser in tests/e2e/t-serial.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { ITEM_WINDOW, load, run } from './script-page.mjs';
import { Element, fill } from './small-dom.mjs';

// What the small page does not know
Object.defineProperty(Element.prototype, 'id', { get() { return this.getAttribute('id') ?? ''; }, set(id) { this.setAttribute('id', id); }, configurable: true });
Element.prototype.prepend = function (node) { this.append(node); this.nodes.unshift(this.nodes.pop()); };
Element.prototype.after = function (node) { const up = this.parentNode; up.append(node); up.nodes.pop(); up.nodes.splice(up.nodes.indexOf(this) + 1, 0, node); };
Element.prototype.dispatchEvent = function ({ type }) { this.tell(type); };
Element.prototype.select = function () { this.focus(); };

const PAGE = `<div id="modal-alert" class="alert d-none"></div><div id="serials-section" class="d-none"></div>
    <form id="co-form"><div id="co-row"><button type="button">-</button><input id="co-qty" value="3"></div><input id="co-by"><button type="submit">Check Out</button></form>
    <div id="lost-checkouts-list"><div class="il-out"><input id="found-notes-31"></div></div>
    <div id="editItemModal"><div id="edit-alert" class="alert d-none"></div><input id="edit-quantity" value="5"><div id="edit-units-block" class="d-none"><input id="edit-serial"><button id="edit-serial-add">Add</button>
    <div id="edit-serial-ask"></div><div id="edit-serial-refused"></div><div id="edit-serials"></div></div></div>`;
const turn = async () => { for (let i = 0; i < 8; i++) await new Promise(setImmediate); };

function open() {
    const page = load(['site.js', ...ITEM_WINDOW]), asked = [], ready = []; let sent = 0;
    Object.assign(page, { Event, matchMedia: () => ({ matches: true }), navigator: { onLine: true }, sendScansTo() {}, keepCursor() {}, showToast() {}, refreshModal: async () => {}, bootstrap: { Modal: class { show() {} hide() {} } },
        t: (text, ...values) => text.replace(/\{(\d+)\}/g, (_, i) => values[i]), tn: (n, one, many) => (n === 1 ? one : many).replace('{0}', n),
        fetch: (url, options = {}) => new Promise(done => asked.push({ call: [options.method ?? 'GET', url, options.body && JSON.parse(options.body)], done })) });
    fill(page, PAGE);
    page.document.addEventListener = (name, work) => { if (name === 'DOMContentLoaded') ready.push(work); };
    for (const name of ['tag-input.js', 'location-card.js', 'parts-card.js', 'unit-card.js', 'item-units.js']) run(page, name);
    ready.forEach(work => work());
    const the = text => vm.runInContext(text, page), byId = id => page.document.getElementById(id);
    the('_canBook = _canWrite = true; showEditType = showEditStock = () => {}');    // the other fields of the edit window are not on this page
    return { page, the, byId, press: selector => page.body.querySelector(selector).click(),
        none: () => assert.equal(asked.length, sent, 'nothing is asked for'),
        // The next request that has no answer yet, and how many there are
        asked() { const request = asked[sent++]; assert.ok(request, 'a request is on its way'); return request; }, waiting: () => asked.length - sent,
        async view(item) { page.shown = item; the('_currentItemId = shown.id; _currentItemData = shown'); the('itemParts.find(part => part.module === "units").view(shown)'); await turn(); },
        async edit(item) { page.edited = item; the('_editItem = edited; itemParts.find(part => part.module === "units").edit(edited)'); await turn(); },
        async answer(body) { const request = asked[sent++]; assert.ok(request, 'a request is on its way'); request.done(new Response(JSON.stringify(body))); await turn(); return request.call; } };
}
const serials = { active: 2, withoutNumber: 0, outWithout: 0 };
const piece = (id, serialNumber, more = {}) => ({ id, serialNumber, state: 'free', location: 'Shelf A', record: null, ...more });
const drill = { id: 7, name: 'Drill', itemType: 'Reusable', quantity: 5, availableQuantity: 4, location: 'Shelf A', serials, activeCheckouts: [], lostCheckouts: [{ id: 31, quantity: 1 }] };
const glue = { id: 8, name: 'Glue', itemType: 'Consumable', quantity: 5, availableQuantity: 5, location: null, activeCheckouts: [], lostCheckouts: [] };

test('the view: the piece that is chosen, what is in it and which one was lost go to the server by their ids, and nothing stays for the next item', async () => {
    const w = open();
    await w.view(drill);
    assert.deepEqual(await w.answer({ quantity: 5, withoutNumber: 0, outWithout: 0, pieces: [piece(41, 'A'), piece(42, 'B', { parts: 2 })] }), ['GET', '/api/inventory/units/7', undefined]);

    w.press('[data-choose="42"]');
    assert.deepEqual(['co-serial', 'co-unit', 'co-qty'].map(id => w.byId(id).value), ['S/N B', '42', '1']);
    assert.deepEqual([w.byId('co-qty').disabled, w.page.document.activeElement.id], [true, 'co-by']);

    w.press('[data-parts="42"]');
    const held = { ...drill, unit: { ...piece(42, 'B'), history: [], inside: [{ itemId: 9, name: 'Battery', quantity: 2 }] } };
    assert.deepEqual(await w.answer(held), ['GET', '/api/inventory/status/7?unit=42', undefined]);
    assert.equal(w.page.body.querySelector('.il-inside').said, 'Battery×2');

    const ask = w.page.body.querySelector('#lost-checkouts-list [data-link="31"]'), pick = w.byId('link-unit-31');
    assert.equal(ask.querySelector('button').getAttribute('disabled'), '', 'nothing is chosen yet');
    pick.value = '41'; pick.tell('change'); ask.querySelector('button').click(); await turn();
    assert.deepEqual(await w.answer({}), ['POST', '/api/inventory/units/link', { id: 41, recordId: 31 }]);

    await w.view(glue); w.none();
    assert.deepEqual([w.byId('serials-section').innerHTML, w.byId('serials-section').className, w.byId('co-piece'), w.byId('co-qty').disabled], ['', 'd-none', null, false]);
});

test('the edit window: the field and the list listen once the page is there, and an item without numbers has neither', async () => {
    const w = open(), field = w.byId('edit-serial'), list = w.byId('edit-serials');
    await w.edit(drill);
    assert.deepEqual(await w.answer({ quantity: 5, withoutNumber: 0, outWithout: 0, pieces: [piece(41, 'A'), piece(42, 'B')] }), ['GET', '/api/inventory/units/7', undefined]);

    field.value = ' C '; field.tell('keydown', { key: 'Enter' }); await turn();
    assert.deepEqual([await w.answer({ id: 43, serialNumber: 'C', quantity: 5, active: 3 }), field.value], [['POST', '/api/inventory/units/add', { itemId: 7, serialNumber: 'C' }], '']);
    field.value = 'D'; w.press('#edit-serial-add'); await turn();
    assert.deepEqual((await w.answer({ id: 44, serialNumber: 'D', quantity: 5, active: 4 }))[2], { itemId: 7, serialNumber: 'D' });
    assert.deepEqual(list.querySelectorAll('[data-piece]').map(row => row.dataset.piece), ['44', '43', '41', '42'], 'the newest first');

    // A press in the list finds its piece
    list.tell('click', { target: list.querySelector('[data-piece="41"]').querySelector('[data-act=remove]') });
    list.tell('click', { target: list.querySelector('[data-act=only]') }); await turn();
    assert.deepEqual((await w.answer({ quantity: 5, active: 3 })).slice(1), ['/api/inventory/units/remove', { id: 41, gone: false }]);
    assert.deepEqual(list.querySelectorAll('[data-piece]').map(row => row.dataset.piece), ['44', '43', '42']);

    // One that is back has the additional number it kept (#457): in its row and in the field, so that nobody clears it unseen
    w.page.assetNumberName = 'Inventory number';
    field.value = 'A'; field.tell('keydown', { key: 'Enter' }); await turn();
    await w.answer({ id: 41, serialNumber: 'A', assetNumber: 'INV-1', quantity: 5, active: 4, restored: true });
    const back = list.querySelector('[data-piece="41"]');
    assert.match(back.innerHTML, /INV-1/);
    list.tell('click', { target: back.querySelector('[data-act=asset]') });
    assert.equal(w.byId('edit-serial-rename').value, 'INV-1');

    // Without a condition in the answers there is none to set (#455)
    assert.equal(list.querySelector('[data-set-condition]'), null);

    await w.edit(glue); w.none();
    assert.ok(w.byId('edit-units-block').classList.contains('d-none'));
    field.value = 'E'; field.tell('keydown', { key: 'Enter' }); await turn(); w.none();
});

const BROKEN = { id: 1, name: 'Broken' }, DEVICE = { id: 2, name: 'Test device' }, conditions = [BROKEN, DEVICE];
const choices = row => row.parentNode.querySelectorAll('.il-conditions [data-set]').map(button => [button.said, button.getAttribute('aria-pressed')]);

test('the condition of a piece in the view: its buttons open below the row, and one of them asks the server for its piece (#455)', async () => {
    const w = open(), said = [];
    w.page.showAlert = (id, text, type) => said.push([text, type]);
    await w.view(drill);
    await w.answer({ quantity: 5, withoutNumber: 0, outWithout: 0, conditions, pieces: [piece(41, 'A', { condition: BROKEN }), piece(42, 'B', { state: 'out', record: null, condition: null })] });
    const row = id => w.byId('serials-section').querySelector(`[data-piece="${id}"]`), button = id => row(id).querySelector('[data-set-condition]');
    assert.deepEqual([row(41).querySelector('[data-condition]').said, row(42).querySelector('[data-condition]')], ['Broken', null]);
    assert.deepEqual([41, 42].map(id => button(id).getAttribute('aria-label')), ['Change condition: S/N A', 'Set condition: S/N B']);
    button(41).click(); button(42).click();
    assert.deepEqual([choices(button(41).closest('.il-out').querySelector('.il-out-say')), button(42).getAttribute('aria-expanded')],
        [[['Broken', 'true'], ['Test device', 'false'], ['No condition', 'false']], 'true']);
    assert.deepEqual(row(42).querySelectorAll('[data-set]').map(b => b.said), ['Broken', 'Test device'], 'nothing to take away');
    // The one it has only closes the row
    const press = async (id, nth) => { const box = row(id).querySelector('.il-conditions'); box.tell('click', { target: box.querySelectorAll('[data-set]')[nth] }); await turn(); };
    await press(41, 0); w.none();
    assert.deepEqual([row(41).querySelector('.il-conditions'), button(41).getAttribute('aria-expanded')], [null, 'false']);
    button(41).click(); await press(41, 2);
    assert.deepEqual(await w.answer({ id: 41, condition: null }), ['POST', '/api/inventory/units/condition', { id: 41, conditionId: null }]);
    await press(42, 1);
    assert.deepEqual((await w.answer({ id: 42, condition: DEVICE }))[2], { id: 42, conditionId: 2 });
    // Who books nothing sees it and has no button
    w.the('_canBook = false');
    await w.view(drill);
    await w.answer({ quantity: 5, withoutNumber: 0, outWithout: 0, conditions, pieces: [piece(41, 'A', { condition: BROKEN })] });
    assert.deepEqual([row(41).querySelector('[data-condition]').said, button(41)], ['Broken', null]);
});

test('a condition with a standard location, chosen in the view: its row then offers to put the piece there, and no other row does (#455)', async () => {
    const w = open(), said = [], section = w.byId('serials-section');
    for (const name of ['scan-pieces.js', 'scan-machines.js', 'scan-list-core.js']) run(w.page, name);
    w.page.tn = (n, one, many, ...values) => w.page.t(n === 1 ? one : many, n, ...values);
    w.page.showAlert = (id, text, type) => said.push([text, type]);
    const KEPT = [{ ...BROKEN, place: { id: 9, name: 'Returns', check: true } }, DEVICE], list = (...pieces) => ({ quantity: 5, withoutNumber: 0, outWithout: 0, conditions: KEPT, pieces });
    const row = id => section.querySelector(`[data-piece="${id}"]`), puts = () => section.querySelectorAll('[data-put]').map(b => [b.closest('[data-piece]').dataset.piece, b.said]);
    await w.view(drill);
    await w.answer(list(piece(41, 'A', { condition: BROKEN }), piece(42, 'B', { condition: null })));
    assert.deepEqual(puts(), [], 'not before somebody chose one here');
    row(42).querySelector('[data-set-condition]').click();
    const box = row(42).querySelector('.il-conditions');
    box.tell('click', { target: box.querySelectorAll('[data-set]')[0] }); await turn();
    assert.deepEqual((await w.answer({ id: 42, condition: BROKEN }))[2], { id: 42, conditionId: 1 });
    await w.view(drill);
    await w.answer(list(piece(41, 'A', { condition: BROKEN }), piece(42, 'B', { condition: BROKEN })));
    assert.deepEqual(puts(), [['42', 'Put at ReturnsFrom the shelf into check']]);
    section.querySelector('[data-put]').click(); await turn();
    const [method, url, body] = await w.answer({});
    assert.deepEqual([method, url, body.rows, body.locationId, body.check], ['POST', '/api/scan/move', [{ itemId: 7, quantity: 1, recordId: 0, moveAll: false, unitId: 42 }], 9, true]);
    assert.deepEqual(said.at(-1), ['1 item is in check at Returns.', 'success']);
});

test('what is proposed after a condition was chosen in the view is proposed once: not again after a booking of the piece, not when the condition was refused, not when the item is opened anew (#455)', async () => {
    const w = open(), section = w.byId('serials-section');
    for (const name of ['scan-pieces.js', 'scan-machines.js', 'scan-list-core.js']) run(w.page, name);
    let now = 5000;    // each press is one of its own, not the second of a double click
    Object.assign(w.page, { showAlert() {}, performance: { now: () => now } });
    const RETURNS = { id: 9, name: 'Returns', check: true }, conditions = [{ ...BROKEN, place: RETURNS }, { ...DEVICE, place: RETURNS }];
    const show = async (more = {}) => { await w.view(drill); await w.answer({ quantity: 5, withoutNumber: 0, outWithout: 0, conditions, pieces: [piece(41, 'A', { condition: null, ...more })] }); return section.querySelectorAll('[data-put]').length; };
    const choose = async (nth, response) => {
        now += 5000;
        section.querySelector('[data-set-condition]').click();
        const box = section.querySelector('.il-conditions'); box.tell('click', { target: box.querySelectorAll('[data-set]')[nth] }); await turn();
        w.asked().done(response ?? Response.json({})); await turn();
    };
    const record = (id, more) => ({ id, checkedOutBy: 'Anna', quantity: 1, checkedOutAt: '2026-12-01T08:00:00Z', checkedInAt: null, ...more });
    for (const [what, away] of [['in check', { state: 'check', record: record(3, { check: RETURNS }) }], ['with somebody', { state: 'out', record: record(4) }], ['on another shelf', { location: 'Shelf C' }], ['with another condition', { condition: DEVICE }]]) {
        assert.equal(await show(), 0, what);
        await choose(0);
        assert.deepEqual([await show(), await show({ condition: BROKEN }), await show({ condition: BROKEN })], [0, 1, 1], `${what}: once it is stored, also when the list is drawn anew`);
        assert.equal(await show({ condition: BROKEN, ...away }), 0, what);
        assert.equal(await show({ condition: BROKEN }), 0, `${what}, and back again`);
    }
    // Refused: also not when somebody else sets it later
    await show();
    await choose(0, new Response('This condition no longer exists.', { status: 400 }));
    assert.deepEqual([await show(), await show({ condition: BROKEN })], [0, 0]);
    // The item is closed and opened again
    await show();
    await choose(0);
    assert.equal(await show({ condition: BROKEN }), 1);
    w.the('setText = showBars = () => {}; emptyView("Drill")');    // its name and the bars are not on this page
    assert.equal(await show({ condition: BROKEN }), 0);
});

test('the condition of a piece in the edit window: set in its row, kept open when the list is drawn anew, and there for the first number of an item (#455)', async () => {
    const w = open(), field = w.byId('edit-serial'), list = w.byId('edit-serials'), row = id => list.querySelector(`[data-piece="${id}"]`), button = id => row(id).querySelector('[data-set-condition]');
    const press = async (id, nth) => { const box = row(id).querySelector('.il-conditions'); box.tell('click', { target: box.querySelectorAll('[data-set]')[nth] }); await turn(); };
    await w.edit({ ...drill, serials: undefined }); w.none();
    field.value = 'A'; field.tell('keydown', { key: 'Enter' }); await turn();
    await w.answer({ id: 41, serialNumber: 'A', condition: null, quantity: 5, active: 1 });
    // What a piece can get is read now, as the item had none before
    assert.deepEqual(await w.answer({ quantity: 5, withoutNumber: 4, outWithout: 0, conditions, pieces: [piece(41, 'A', { condition: null })] }), ['GET', '/api/inventory/units/7', undefined]);
    button(41).click();
    field.value = 'B'; field.tell('keydown', { key: 'Enter' }); await turn();
    await w.answer({ id: 42, serialNumber: 'B', condition: null, quantity: 5, active: 2 }); w.none();
    assert.ok(row(41).querySelector('.il-conditions'), 'still open');
    await press(41, 1);
    await press(41, 1);
    assert.deepEqual(await w.answer({ id: 41, condition: DEVICE }), ['POST', '/api/inventory/units/condition', { id: 41, conditionId: 2 }]); w.none();
    assert.deepEqual([row(41).querySelector('[data-condition]').said, row(41).querySelector('.il-conditions'), row(42).querySelector('[data-condition]')], ['Test device', null, null]);
    // Refused: the reason stays at the piece, and the list is read again
    button(42).click(); await press(42, 0);
    w.asked().done(new Response('This condition no longer exists.', { status: 400 })); await turn();
    await w.answer({ quantity: 5, withoutNumber: 3, outWithout: 0, conditions: [DEVICE], pieces: [piece(41, 'A', { condition: DEVICE }), piece(42, 'B', { condition: null })] });
    assert.equal(row(42).querySelector('[data-said]').said, 'This condition no longer exists.');
    // Not while its number is typed: the row has a field then
    list.tell('click', { target: row(41).querySelector('[data-act=rename]') });
    assert.deepEqual([button(41), button(42) !== null], [null, true]);
});

test('the condition in the edit window while requests wait: the last choice counts, also the one the piece had before (#455)', async () => {
    const w = open(), field = w.byId('edit-serial'), list = w.byId('edit-serials'), row = id => list.querySelector(`[data-piece="${id}"]`);
    const press = async (id, nth) => {
        if (!row(id).querySelector('.il-conditions')) row(id).querySelector('[data-set-condition]').click();
        const box = row(id).querySelector('.il-conditions'); box.tell('click', { target: box.querySelectorAll('[data-set]')[nth] }); await turn();
    };
    const set = async (id, condition) => assert.deepEqual(await w.answer({ id, condition }), ['POST', '/api/inventory/units/condition', { id, conditionId: condition && condition.id }]);
    await w.edit(drill);
    await w.answer({ quantity: 5, withoutNumber: 3, outWithout: 0, conditions, pieces: [piece(41, 'A', { condition: BROKEN }), piece(42, 'B', { condition: null })] });
    // Another one before the first answer
    await press(42, 0); await press(42, 1);
    await set(42, BROKEN); await set(42, DEVICE); w.none();
    assert.equal(row(42).querySelector('[data-condition]').said, 'Test device');
    // Behind a question of the server: changed and taken back, and the same twice
    field.value = 'C'; field.tell('keydown', { key: 'Enter' }); await turn();
    w.asked().done(Response.json({ error: 'More numbers than pieces.', ask: 'quantity' }, { status: 409 })); await turn();
    await press(41, 1); await press(41, 0); await press(41, 0);
    await press(42, 0); await press(42, 1); await press(42, 0); w.none();
    w.press('[data-no]'); await turn();
    await set(41, DEVICE); await set(41, BROKEN); await set(42, BROKEN); await set(42, DEVICE); await set(42, BROKEN); w.none();
    assert.deepEqual([41, 42].map(id => row(id).querySelector('[data-condition]').said), ['Broken', 'Broken']);
});

test('the condition of a piece without one while requests wait: the box shows what was chosen and offers "No condition" again (#455)', async () => {
    const w = open(), field = w.byId('edit-serial'), row = () => w.byId('edit-serials').querySelector('[data-piece="42"]');
    const choices = () => row().querySelectorAll('[data-set]').map(one => [one.said, one.getAttribute('aria-pressed')]);
    const press = async nth => { row().querySelector('.il-conditions').tell('click', { target: row().querySelectorAll('[data-set]')[nth] }); await turn(); };
    await w.edit(drill);
    await w.answer({ quantity: 5, withoutNumber: 4, outWithout: 0, conditions, pieces: [piece(42, 'B', { condition: null })] });
    field.value = 'C'; field.tell('keydown', { key: 'Enter' }); await turn();
    w.asked().done(Response.json({ error: 'More numbers than pieces.', ask: 'quantity' }, { status: 409 })); await turn();
    row().querySelector('[data-set-condition]').click();
    assert.deepEqual(choices(), [['Broken', 'false'], ['Test device', 'false']]);
    await press(0);
    assert.deepEqual(choices(), [['Broken', 'true'], ['Test device', 'false'], ['No condition', 'false']]);
    await press(2);
    assert.deepEqual(choices(), [['Broken', 'false'], ['Test device', 'false']]);
    w.none();
    w.press('[data-no]'); await turn();
    for (const condition of [BROKEN, null]) assert.deepEqual(await w.answer({ id: 42, condition }), ['POST', '/api/inventory/units/condition', { id: 42, conditionId: condition && condition.id }]);
    w.none();
    assert.equal(row().querySelector('[data-condition]'), null);
    // Nothing waits: the answer closes the box
    row().querySelector('[data-set-condition]').click();
    await press(0);
    await w.answer({ id: 42, condition: BROKEN });
    assert.deepEqual([row().querySelector('.il-conditions'), row().querySelector('[data-set-condition]').getAttribute('aria-expanded')], [null, 'false']);
});

test('a write-off that asks: the box below the row, one answer for each piece, and nothing is booked without one', async () => {
    const w = open(), asked = []; let now = 5000, says = true;
    Object.assign(w.page, { performance: { now: () => now }, confirm: text => { asked.push(text); return says; },
        tn: (n, one, many, ...values) => (n === 1 ? one : many).replace(/\{(\d)\}/g, (_, i) => [n, ...values][i]) });
    const row = w.byId('found-notes-31').parentElement, box = () => row.querySelector('[data-which="31"]'), pick = () => w.byId('which-31');
    const options = () => pick().querySelectorAll('option').map(one => [one.getAttribute('value'), one.said]), choose = value => { pick().value = value; pick().tell('change'); };
    const press = async work => { now += 5000; work(); await turn(); }, button = i => box().querySelectorAll('button')[i];
    const question = more => Response.json({ error: 'Which <b>one</b>?', ask: 'which', pieces: [{ id: 41, serialNumber: 'A' }, { id: 42, serialNumber: 'B<i>' }], ...more }, { status: 409 });
    const reply = async (response, sent = w.asked()) => { sent.done(response); await turn(); return sent.call; };
    row.write('<button class="il-link-risk">Write off</button>');
    await w.view({ ...drill, quantity: 9, lostCheckouts: [{ id: 31, quantity: 3 }] });

    // Asked. The list of the pieces comes after that: the select of the row is there, but its class hides it (item.css)
    const list = w.asked();
    w.byId('found-notes-31').value = 'river';
    await press(() => w.the('handleWriteOff(31, 3)'));
    assert.deepEqual(await reply(question()), ['POST', '/api/inventory/writeoff', { recordId: 31, notes: 'river' }]);
    await reply(new Response(JSON.stringify({ quantity: 9, withoutNumber: 7, outWithout: 0, pieces: [piece(41, 'A'), piece(42, 'B<i>')] })), list);
    assert.ok(row.querySelector('[data-link="31"]') !== null && row.classList.contains('is-asked'));
    assert.deepEqual([w.byId('which-31-says').said, options()], ['Which <b>one</b>?', [['', 'Which piece is it?'], ['41', 'S/N A'], ['42', 'S/N B<i>'], ['0', 'None of these, or not known']]]);
    // The keys of a scanner choose nothing: the box has the cursor, not its list
    assert.deepEqual([w.page.document.activeElement === box(), box().tabIndex, box().getAttribute('role'), box().getAttribute('aria-labelledby')], [true, -1, 'group', 'which-31-says']);
    assert.deepEqual([button(0).getAttribute('disabled') !== null, w.byId('found-notes-31').value], [true, 'river'], 'nothing chosen: no booking, and the note stays');

    // Cancel: as before, with the cursor on "Write off"
    await press(() => button(1).click());
    assert.deepEqual([box(), row.classList.contains('is-asked'), w.page.document.activeElement.className], [null, false, 'il-link-risk']);

    // A piece that is chosen in the row already is chosen in the box, too. Of three only that one leaves: that is asked once more
    w.byId('link-unit-31').value = '42';
    await press(() => w.the('handleWriteOff(31, 3)'));
    await reply(question());
    assert.equal(pick().value, '42');
    choose('41'); asked.length = 0; says = false;
    await press(() => button(0).click());
    assert.deepEqual([asked, w.waiting()], [['Write off 1 lost piece for good? The quantity goes from 9 to 8.'], 0]);
    says = true;
    await press(() => button(0).click());
    // Asked again, as the pieces changed meanwhile: a new box in place of the old one, and now one of them must be named
    assert.deepEqual((await reply(question({ must: true })))[2], { recordId: 31, notes: 'river', unitId: 41 });
    assert.deepEqual([row.querySelectorAll('[data-which]').length, options().map(([value]) => value)], [1, ['', '41', '42']]);

    // Not known: no second question about the quantity, and the note is used up
    await press(() => button(1).click());
    await press(() => w.the('handleWriteOff(31, 3)'));
    await reply(question());
    choose('0'); asked.length = 0;
    await press(() => button(0).click());
    assert.deepEqual((await reply(new Response('{}')))[2], { recordId: 31, notes: 'river', unitId: 0 });
    assert.deepEqual([asked, w.byId('found-notes-31').value, w.byId('modal-alert').said], [[], '', 'Written off.']);
});

test('a write-off that asks while another item is open: its sentence is said, and no box appears there', async () => {
    const w = open(), toasts = [];
    Object.assign(w.page, { confirm: () => true, showToast: (text, type) => toasts.push([text, type]) });
    await w.view({ ...drill, serials: undefined });
    w.the('handleWriteOff(31, 1)'); await turn();
    w.the('_currentItemId = 8');
    const { done } = w.asked();
    done(Response.json({ error: 'Which one?', ask: 'which', pieces: [{ id: 41, serialNumber: 'A' }] }, { status: 409 })); await turn();
    assert.deepEqual([toasts, w.page.body.querySelector('[data-which]')], [[['Drill: Which one?', 'danger']], null]);
});

test('a write-off that is refused with 409 and no question: what it says stands in the window, without a box', async () => {
    const w = open();
    Object.assign(w.page, { confirm: () => true });
    await w.view({ ...drill, serials: undefined });
    w.the('handleWriteOff(31, 1)'); await turn();
    w.asked().done(new Response('Held back.', { status: 409 })); await turn();
    assert.deepEqual([w.byId('modal-alert').said, w.page.body.querySelector('[data-which]')], ['Held back.', null]);
});
