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
    for (const name of ['location-card.js', 'parts-card.js', 'unit-card.js', 'item-units.js']) run(page, name);
    ready.forEach(work => work());
    const the = text => vm.runInContext(text, page), byId = id => page.document.getElementById(id);
    the('_canBook = _canWrite = true; showEditType = showEditStock = () => {}');    // the other fields of the edit window are not on this page
    return { page, the, byId, press: selector => page.body.querySelector(selector).click(),
        none: () => assert.equal(asked.length, sent, 'nothing is asked for'),
        async view(item) { page.shown = item; the('_currentItemId = shown.id'); the('itemParts.find(part => part.module === "units").view(shown)'); await turn(); },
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

    await w.edit(glue); w.none();
    assert.ok(w.byId('edit-units-block').classList.contains('d-none'));
    field.value = 'E'; field.tell('keydown', { key: 'Enter' }); await turn(); w.none();
});
