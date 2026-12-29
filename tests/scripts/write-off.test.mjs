// Writing off what was never lost (#455, server/browser/write-off.ts): where the button is and for whom, what its box says, what it asks the server for,
// and the question which piece it is. What the server does with it: server/test/stock-write-off-direct.test.ts, the same in a browser: tests/e2e/t-write-off-direct.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { ITEM_WINDOW, load, run } from './script-page.mjs';
import { Element, fill } from './small-dom.mjs';

// What the small page does not know
for (const name of ['id', 'type', 'title', 'min', 'max', 'placeholder']) Object.defineProperty(Element.prototype, name, { get() { return this.getAttribute(name) ?? ''; }, set(value) { this.setAttribute(name, value); }, configurable: true });
Element.prototype.prepend = function (node) { this.append(node); this.nodes.unshift(this.nodes.pop()); };
Element.prototype.after = function (node) { const up = this.parentNode; up.append(node); up.nodes.pop(); up.nodes.splice(up.nodes.indexOf(this) + 1, 0, node); };
Element.prototype.before = function (node) { const up = this.parentNode; up.append(node); up.nodes.pop(); up.nodes.splice(up.nodes.indexOf(this), 0, node); };
const turn = async () => { for (let i = 0; i < 8; i++) await new Promise(setImmediate); };

const LOOK = { open: 'open', btn: 'btn', risk: 'risk', input: 'input' };
const out = (id, more = {}) => ({ id, checkedOutBy: 'In check: Returns', quantity: 1, checkedOutAt: '2026-12-10T08:00:00Z', checkedInAt: null, check: { id: 9, name: 'Returns' }, ...more });
const drill = (more = {}) => ({ id: 7, name: 'Drill', itemType: 1, quantity: 5, availableQuantity: 3, location: 'Shelf A', activeCheckouts: [], lostCheckouts: [], ...more });
const piece = (unit = {}, more = {}) => drill({ unit: { id: 1, serialNumber: 'FXC', state: 'free', location: 'Shelf A', maybeOut: false, record: null, history: [], ...unit }, ...more });

function open() {
    const page = load(['site.js', ...ITEM_WINDOW]), sent = [];
    const filled = (text, ...values) => text.replace(/\{(\d+)\}/g, (_, i) => values[i]);
    Object.assign(page, { Event, matchMedia: () => ({ matches: true }), navigator: { onLine: true }, sendScansTo() {}, keepCursor() {}, fmtUtc: at => at.slice(0, 10), t: filled, tn: (n, one, many, ...more) => filled(n === 1 ? one : many, n, ...more) });
    fill(page, '<div id="place"></div>');
    for (const name of ['location-card.js', 'parts-card.js', 'unit-card.js']) run(page, name);
    page.saidThere = () => null;    // it looks for what is checked, which this page does not know
    const place = page.document.getElementById('place'), on = { book: (url, body) => new Promise(answer => sent.push({ url, body: JSON.parse(JSON.stringify(body)), answer })) };
    const the = name => place.querySelector(`[data-write-off${name}]`);
    return {
        page, place, sent, the, says: () => place.querySelector('p').said,
        button(item, what) { const row = page.document.createElement('div'); place.replaceChildren(row); row.append(page.writeOffButton(item, what, LOOK, () => row, on)); the('').click(); },
        row(item) { place.replaceChildren(); const row = page.writeOffRow(item, LOOK, on); if (row) place.append(row); return row; },
        async answer(value) { sent.at(-1).answer(value); await turn(); },
        type(el, value, event = 'input') { el.value = value; el.tell(event); },
    };
}

test('on the card of a piece: free or in check with the button, out or in a machine with what has to happen first, else nothing', () => {
    const w = open();
    for (const [what, item, wanted] of [
        ['free', piece(), 'Write off'], ['in check', piece({ state: 'check', record: out(1) }), 'Write off'],
        ['out', piece({ state: 'out', record: out(1) }), 'It has to come back before it can be written off.'],
        ['in a machine', piece({ state: 'installed', record: out(1) }), 'It has to be taken out before it can be written off.'],
        ['lost: it is written off in the item view', piece({ state: 'lost', record: out(1) }), null], ['removed', piece({ state: 'removed' }), null],
        ['nothing available', piece({}, { availableQuantity: 0 }), null], ['certainly not on the shelf', piece({ maybeOut: true, canBe: { there: false, records: [1], lost: false } }), null],
    ]) assert.equal(w.row(item)?.said ?? null, wanted, what);
    // The card itself has it for Admin and Manager only, above the history
    const history = [out(5, { check: undefined, checkedOutBy: 'Anna', checkedInAt: '2026-12-12T08:00:00Z' })];
    const card = can => w.page.unitCard(piece({ history }), can, { btn: '', risk: '', off: LOOK }, { writeOff() {} });
    assert.deepEqual([{}, { book: true }].map(can => card(can).querySelector('[data-write-off-row]')), [null, null]);
    const kinds = card({ book: true, manage: true }).children.map(el => el.getAttribute('data-write-off-row') !== null ? 'off' : el.tag);
    assert.deepEqual(kinds.slice(-2), ['off', 'details']);
});

test('a free piece: the box says what happens, sends once, stays when it is refused, and closes by its button', async () => {
    const w = open();
    w.button(piece(), { unit: piece().unit });
    assert.equal(w.says(), 'Write off S/N FXC for good? The quantity goes from 5 to 4. This cannot be undone.');
    assert.equal(w.page.document.activeElement, w.the('-box'), 'no field has the cursor: the keys of a scanner would end up there');
    assert.deepEqual([w.place.querySelector('[type="number"]'), w.the('-which'), w.the('').getAttribute('aria-expanded')], [null, null, 'true']);
    w.place.querySelector('[type="text"]').value = '  motor burnt out ';
    w.the('-go').click(); w.the('-go').click();
    assert.deepEqual(w.sent.map(({ url, body }) => [url, body]), [['/api/inventory/writeoff/shelf', { unitId: 1, recordId: null, notes: 'motor burnt out' }]]);
    await w.answer(false);
    assert.ok(!w.the('-go').disabled);
    w.the('-no').click();
    assert.deepEqual([w.the('-box'), w.the('').getAttribute('aria-expanded'), w.page.document.activeElement === w.the('')], [null, 'false', true]);
    w.the('').click(); w.the('').click();
    assert.equal(w.the('-box'), null, 'the button that opened it closes it too');
    assert.equal(w.sent.length, 1);
});

test('a free piece that may be out without a number: where it was is asked in the box', () => {
    const w = open(), unit = { maybeOut: true, canBe: { there: true, records: [1], lost: false } };
    w.button(piece(unit), { unit: piece(unit).unit });
    const there = w.the('-box').querySelector('[data-there]');
    assert.ok(there);
    w.page.saidThere = box => { assert.ok(box.querySelector('[data-there]')); return 0; };
    w.the('-go').click();
    assert.deepEqual(w.sent[0].body, { unitId: 1, recordId: 0, notes: null });
});

test('pieces in check: how many, one at first and never more than the record has; the request says what the page showed there', async () => {
    const w = open(), other = out(2, { quantity: 2 }), elsewhere = out(3, { check: { id: 8, name: 'Bench' } }), numbered = out(4, { unit: { id: 5, serialNumber: 'FXD' } }), some = out(1, { quantity: 3 });
    const item = drill({ quantity: 9, activeCheckouts: [some, other, elsewhere, numbered, out(6, { unit: { id: 6, serialNumber: 'OLD', removed: true } })] });
    w.button(item, { record: some });
    const count = w.place.querySelector('[type="number"]');
    assert.equal(w.says(), 'Write off 1 piece for good? The quantity goes from 9 to 8. This cannot be undone.');
    w.type(count, '2');
    assert.equal(w.says(), 'Write off 2 pieces for good? The quantity goes from 9 to 7. This cannot be undone.');
    w.type(count, '7'); count.tell('change');
    assert.deepEqual([count.value, w.says()], ['3', 'Write off 3 pieces for good? The quantity goes from 9 to 6. This cannot be undone.']);
    w.type(count, ''); count.tell('change');
    assert.equal(count.value, '1');
    w.type(count, '2');
    w.the('-go').click();
    // 3 + 2 of the same place without a number, and one whose number was removed
    assert.deepEqual([w.sent[0].url, w.sent[0].body], ['/api/inventory/writeoff/check', { recordId: 1, quantity: 2, notes: null, unitId: null, placeId: 9, inCheck: 6 }]);
    // Nor what is set aside in a prepared order (#454), whose record has no place either, as one whose place is gone
    const gone = { check: { id: null, name: null } }, lone = out(1, gone), aside = out(2, { quantity: 2, check: { ...gone.check, order: { id: 12, name: 'Miller', location: null } } }), v = open();
    v.button(drill({ activeCheckouts: [lone, aside, out(3, { ...gone, quantity: 3 })] }), { record: lone });
    v.the('-go').click();
    assert.deepEqual([v.sent[0].body.placeId, v.sent[0].body.inCheck], [null, 4]);
    // The server asks which: a name is shown as it is written, and with it one piece leaves
    await w.answer({ error: 'What is written off may have a serial number.', ask: 'which', pieces: [{ id: 5, serialNumber: '<b>"x"' }] });
    const which = w.the('-which');
    assert.deepEqual([which.querySelectorAll('option').map(o => [o.getAttribute('value'), o.textContent]), w.the('-go').disabled], [[['', 'Which piece is it?'], ['5', 'S/N <b>"x"'], ['0', 'None of these, or not known']], true]);
    assert.match(w.says(), /This cannot be undone\. What is written off may have a serial number\.$/);
    // The one that is named leaves alone, and the reason for the question stays
    w.type(which, '5', 'change');
    assert.equal(w.says(), 'Write off 1 piece for good? The quantity goes from 9 to 8. This cannot be undone. What is written off may have a serial number.');
    assert.deepEqual([count.value, count.disabled, w.the('-go').disabled], ['1', true, false]);
    w.the('-go').click();
    assert.deepEqual(w.sent[1].body, { recordId: 1, quantity: 1, notes: null, unitId: 5, placeId: 9, inCheck: 6 });
    // One must be named now: there is no other answer
    await w.answer({ error: 'Say first which piece it is.', ask: 'which', pieces: [{ id: 5, serialNumber: 'A' }], must: true });
    assert.deepEqual(w.place.querySelectorAll('[data-write-off-which] option').map(o => o.getAttribute('value')), ['', '5']);
    assert.match(w.says(), /This cannot be undone\. Say first which piece it is\.$/, 'only what is asked now');
});

test('another quantity while the question is open: it was about the one that was sent, so it goes and the server is asked again', async () => {
    const w = open(), some = out(1, { quantity: 3 });
    w.button(drill({ activeCheckouts: [some] }), { record: some });
    const count = w.place.querySelector('[type="number"]'), pieces = [{ id: 5, serialNumber: 'A' }], sent = () => w.sent.at(-1).body;
    w.type(count, '3'); count.tell('change');
    w.the('-go').click();
    await w.answer({ error: 'Say first which piece it is.', ask: 'which', pieces, must: true });
    // The same quantity again is no other one
    count.tell('change');
    assert.deepEqual([w.the('-which') !== null, w.the('-go').disabled, count.disabled], [true, true, false]);
    w.type(count, '2');
    assert.deepEqual([w.the('-which'), w.the('-go').disabled, w.says()], [null, false, 'Write off 2 pieces for good? The quantity goes from 5 to 3. This cannot be undone.']);
    w.the('-go').click();
    assert.deepEqual([w.sent.length, sent().quantity, sent().unitId], [2, 2, null]);
    // For two there is the answer that three did not have; a choice made for them does not count for another quantity either
    await w.answer({ error: 'It may have a serial number.', ask: 'which', pieces });
    w.type(w.the('-which'), '0', 'change');
    assert.deepEqual([w.the('-go').disabled, count.value, count.disabled], [false, '2', false]);
    w.type(count, '1');
    assert.equal(w.the('-which'), null);
    w.the('-go').click();
    assert.deepEqual([sent().quantity, sent().unitId], [1, null]);
});

test('a piece with a number in check goes alone, and no check place any more is said as none', () => {
    const w = open(), record = out(4, { unit: { id: 5, serialNumber: 'FXD' }, check: { id: null, name: null } });
    w.button(drill({ activeCheckouts: [record, out(1, { check: { id: null, name: null } })] }), { record });
    assert.equal(w.says(), 'Write off S/N FXD for good? The quantity goes from 5 to 4. This cannot be undone.');
    w.the('-go').click();
    assert.deepEqual(w.sent[0].body, { recordId: 4, quantity: 1, notes: null, unitId: null, placeId: null, inCheck: 1 });
});

test('one box at a time', () => {
    const w = open(), first = w.page.document.createElement('div'), second = w.page.document.createElement('div');
    w.place.replaceChildren(first, second);
    for (const [row, id] of [[first, 1], [second, 2]]) row.append(w.page.writeOffButton(drill({ activeCheckouts: [out(1), out(2)] }), { record: out(id) }, LOOK, () => row, { book() {} }));
    for (const button of w.place.querySelectorAll('[data-write-off]')) button.click();
    assert.equal(w.place.querySelectorAll('[data-write-off-box]').length, 1);
    assert.deepEqual(w.place.querySelectorAll('[data-write-off]').map(button => button.getAttribute('aria-expanded')), ['false', 'true']);
});
