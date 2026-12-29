// What is set aside in a prepared order (#454) in the browser: every card says in which order it is and links to it, none has a button that books it, and
// "Scan several" refuses it with the words of the server while the other pieces of the item work. What the server says: server/test/orders-readers.test.ts.
// Run with: node --test tests/scripts/*.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { plain } from './scan-page.mjs';
import { ITEM_WINDOW, load, run } from './script-page.mjs';

const text = markup => markup.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
const element = () => ({ innerHTML: '', dataset: {}, style: {}, attributes: {}, classList: { add() {}, remove() {}, toggle() {}, contains: () => false }, setAttribute(name, value) { this.attributes[name] = value; }, addEventListener() {},
    before() {}, append() {}, prepend() {}, after() {}, appendChild() {}, querySelectorAll: () => [], querySelector: () => element() });
const elements = { 'active-checkouts-list': element(), 'edit-type-display': element(), 'edit-quantity-help': element(), 'modal-cost-line': element() };
const page = load(['site.js', ...ITEM_WINDOW, 'location-card.js', 'parts-card.js', 'box-card.js', 'unit-card.js', 'scan-pieces.js', 'scan-machines.js', 'scan-list-core.js'], {}, elements);
page.t = (words, ...values) => words.replace(/\{(\d+)\}/g, (_, i) => values[i]);
page.tn = (n, one, many, ...more) => page.t(n === 1 ? one : many, n, ...more);
page.fmtUtc = at => at.slice(0, 10);
page.document.createElement = element;
page.document.createTextNode = words => words;

const ORDER = { id: 12, name: 'Miller <b>', location: 'Table 4' }, OTHER = { id: 13, name: 'Roth', location: null };
const out = (id, checkedOutBy, more = {}) => ({ id, checkedOutBy, quantity: 1, checkedOutAt: `2026-12-${10 + id}T08:00:00Z`, checkedInAt: null, jobNumber: null, ...more });
const aside = (id, order = ORDER, more = {}) => out(id, `Prepared order ${order.id}`, { check: { id: null, name: null, order }, ...more });
const inCheck = (id, more = {}) => out(id, 'In check: Returns', { check: { id: 9, name: 'Returns' }, ...more });
const drill = (more = {}) => ({ id: 7, name: 'Drill', sku: 'DRL', itemType: 1, quantity: 5, availableQuantity: 3, checkedOutCount: 0, outForMaintenanceCount: 0, lostCount: 0, minimumQuantity: 0, location: 'Shelf A', activeCheckouts: [], lostCheckouts: [],
    serials: { active: 1, withoutNumber: 4, outWithout: 0 }, ...more });
const piece = (unit = {}, more = {}) => drill({ unit: { id: 1, serialNumber: 'FXC', state: 'free', location: 'Shelf A', ownLocation: false, maybeOut: false, record: null, history: [], ...unit }, ...more });
const held = piece({ state: 'check', record: aside(1) }), manager = { book: true, manage: true };
const LOOK = { btn: 'go', set: 'set', off: { open: 'open', btn: 'go', risk: 'risk', input: 'i' }, risk: 'risk', title: 't', move: 'm', row: 'r' };
const card = (item, can = manager) => page.unitCard(item, can, LOOK, { back() {}, found() {}, link() {} });

test('who has it: the order, whom it is for and where that stands; a record that is over keeps its number', () => {
    assert.deepEqual([aside(1), aside(1, OTHER), out(1, 'Prepared order 12', { check: { id: null, name: null } }), inCheck(1), out(1, 'In check: Gone', { check: { id: null, name: null } })].map(page.holderText),
        ['In prepared order 12 for Miller <b>, Table 4', 'In prepared order 13 for Roth', 'Prepared order 12', 'In check: Returns', 'In check']);
    // Somebody who was called so before there were any: no record in check, so it stays what was typed
    assert.equal(page.holderText(out(1, 'Prepared order 12')), 'Prepared order 12');
});

test('the numbers: set aside is neither out nor in check, and a part of its own in the bar', () => {
    const item = drill({ quantity: 10, availableQuantity: 3, checkedOutCount: 7, inCheck: 1, installed: 2, prepared: 3 });
    assert.equal(page.outCount(item), 1);
    assert.ok(text(page.checkLine(item)).includes('Set aside: 3'));
    assert.deepEqual(plain(page.levelParts(item).parts.filter(([, n]) => n > 0)), [['on', 3], ['out', 1], ['check', 1], ['aside', 3], ['inst', 2]].toSorted((a, b) => order(item, a) - order(item, b)));
    const without = page.checkLine(drill({ checkedOutCount: 1, inCheck: 1 }));
    assert.ok(!without.includes('Set aside') && !page.levelHtml(drill({ quantity: 3 })).includes('aside'));
    // A consumable has no records: one line for each order
    const glue = drill({ itemType: 0, setAside: [{ order: ORDER, quantity: 5 }, { order: OTHER, quantity: 2 }] }), lines = page.asideLines(glue, 'go');
    assert.equal(page.asideCount(glue), 7);
    assert.equal(text(lines), 'Set aside: 5 in prepared order 12 for Miller &lt;b&gt; Open prepared order Set aside: 2 in prepared order 13 for Roth Open prepared order');
    assert.deepEqual([page.asideCount(drill()), page.asideLines(drill(), 'go')], [0, '']);
});
const order = (item, [name]) => page.levelParts(item).parts.findIndex(p => p[0] === name);

test('the card of a piece: where it is and the way there, and no button that books it, for any role', () => {
    for (const can of [{}, { book: true }, manager]) {
        const { innerHTML } = card(held, can);
        assert.ok(innerHTML.includes('href="/Orders?open=12"') && text(innerHTML).includes('In prepared order 12 for Miller &lt;b&gt;, Table 4'), innerHTML);
        assert.ok(!innerHTML.includes('data-act=') && !innerHTML.includes('Miller <b>'), innerHTML);
        // Neither the word nor the look of a piece in check
        assert.match(innerHTML, /data-state="aside">Prepared</);
    }
    assert.match(card(piece({ state: 'check', record: inCheck(1) })).innerHTML, /data-state="check">In check</);
    assert.deepEqual([held.unit, { state: 'check', record: inCheck(1) }].map(page.unitState), ['Prepared', 'In check']);
    assert.ok(!card(piece()).innerHTML.includes('/Orders'));
    assert.equal(page.writeOffRow(held, LOOK.off, {}), null);
    assert.equal(page.putOffer(piece({ state: 'check', record: aside(1) }, { condition: { id: 3, name: 'Broken' }, conditions: [{ id: 3, name: 'Broken', place: { id: 9, name: 'Returns', check: true } }] }), 'look', { put() {}, scans: null }), null);
});

test('the item window: a row says its order, with a link where the others have buttons', () => {
    vm.runInContext('_canWrite = true; _canBook = true', page);
    page.buildActiveCheckouts([aside(1), out(2, 'Kim')]);
    const { innerHTML } = elements['active-checkouts-list'], [first, second] = innerHTML.split('Kim');
    assert.ok(first.includes('/Orders?open=12') && !first.includes('handleCheckIn(1') && !first.includes('handleMarkLost(1') && !first.includes('<b>Miller'), first);
    assert.ok(second.includes('handleCheckIn(2') && !second.includes('/Orders'), second);
});

test('the label of a location: its orders below the rest, also with nothing else there and at a check place; "Move to" not for a piece set aside', () => {
    const shelf = (more, item = null) => { const box = element(); page.showLocationCard(box, { id: 4, name: 'Shelf A', canMove: true, contents: [], ...more }, item, LOOK, { open() {}, moved() {}, failed() {} }); return box.innerHTML; };
    const orders = [{ id: 12, name: 'Miller <b>', pieces: 9, reviewOn: '2027-01-20' }, { id: 13, name: 'Roth', pieces: 1, reviewOn: '2027-02-01' }];
    const both = 'Prepared orders here: Prepared order 12 Miller &lt;b&gt; 9 pieces Review on Jan 20, 2027 Prepared order 13 Roth 1 piece Review on Feb 1, 2027';
    assert.equal(text(shelf({ orders })), `Shelf A ${both}`);
    assert.equal(text(shelf({ orders, check: true })), `Shelf A Check place ${both}`);
    assert.ok(text(shelf({ orders, contents: [{ id: 1, name: 'Saw', location: 'Shelf A', availableQuantity: 2 }] })).endsWith(`Saw 2 avail ${both}`));
    assert.deepEqual([shelf({ orders }).match(/href="[^"]*"/g), text(shelf({})), text(shelf({ check: true }))], [['href="/Orders?open=12"', 'href="/Orders?open=13"'], 'Shelf A Nothing has its place here.', 'Shelf A Check place Nothing is in check here.']);
    assert.ok(text(shelf({}, piece({ location: 'Shelf B' }))).includes('Move') && !text(shelf({}, piece({ state: 'check', location: 'Shelf B', record: aside(1) }))).includes('Move'));
});

const { meaning } = page.scanListCore, REFUSED = 'belongs to prepared order 12. Open it to book it.';
const TARGETS = { person: { person: 'Kim', clientId: null }, none: null, shelf: { place: { id: 2, name: 'Shelf B' } }, check: { place: { id: 9, name: 'Returns', check: true } }, machine: { machine: { unitId: 21, text: 'Tower (S/N T1)', itemId: 91, client: null } } };
const says = (item, target, more = {}) => { const m = meaning({ item, quantity: 1, recordId: null, ...more }, TARGETS[target]); return m.problem || m.text; };

test('"Scan several": a piece set aside is refused for every target', () => {
    for (const target of Object.keys(TARGETS)) assert.equal(says(held, target), `Drill (S/N FXC) ${REFUSED}`, target);
});

test('"Scan several": a row by SKU means the pieces that are not set aside, and says the order when no other is left', () => {
    const rest = drill({ quantity: 5, availableQuantity: 2, checkedOutCount: 3, prepared: 2, activeCheckouts: [out(3, 'Anna'), aside(1, ORDER, { quantity: 2 })], serials: undefined });
    assert.deepEqual(['person', 'none', 'shelf', 'machine'].map(target => says(rest, target)), ['Check out to Kim', 'Return from Anna', 'Return from Anna. Usual place stays Shelf A', 'From the shelf']);
    const none = drill({ quantity: 2, availableQuantity: 0, checkedOutCount: 2, prepared: 2, activeCheckouts: [aside(1), aside(2)], serials: undefined });
    for (const target of ['none', 'shelf', 'check', 'machine']) assert.equal(says(none, target), `Drill ${REFUSED}`, target);
    assert.equal(says(none, 'person'), 'Only 0 available. Cannot check out 1.');
});

// A piece with a number that was set aside without it (canBe, unit-places.ts of the server): it may be one of those of an order. GONE: in check where the location was deleted
const GONE = { check: { id: null, name: null } }, may = (there, records, more = {}) => piece({ maybeOut: true, canBe: { there, records: records.map(r => r.id), lost: false } }, { activeCheckouts: records, serials: { active: 1, withoutNumber: 1, outWithout: records.length }, ...more });

test('the card of a piece that may be set aside: each order once with the way there, and a button only for what is not in one', () => {
    const { innerHTML } = card(may(true, [aside(1), aside(2), aside(3, OTHER), out(4, 'In check: Gone', GONE)])), rows = innerHTML.split('<div data-one>').slice(1);
    assert.deepEqual(rows.map(row => text(row).replace(/ Write off$/, '')), ['In prepared order 12 for Miller &lt;b&gt;, Table 4 Open prepared order', 'In prepared order 13 for Roth Open prepared order', 'It was in check at - 2026-12-14 OK, back to stock']);
    assert.deepEqual(rows.map(row => [/href="([^"]*)"/.exec(row)?.[1] ?? null, row.includes('data-act="link-back"')]), [['/Orders?open=12', false], ['/Orders?open=13', false], [null, true]]);
    // Nothing is left: it is in the order for certain, or it may be with Anna, who can return it
    const says = records => /data-problem>([^<]*)</.exec(card(may(false, records, { availableQuantity: 0 })).innerHTML)[1];
    assert.deepEqual([says([aside(1), aside(2)]), says([aside(1), out(2, 'Anna')])], [`Drill (S/N FXC) ${REFUSED}`, 'S/N FXC cannot be handed out: nothing of Drill is available. Return the piece first.']);
});

test('"Scan several": a piece that can only be set aside is refused by its order, also with nothing of the item on the shelf', () => {
    for (const availableQuantity of [3, 0]) for (const target of Object.keys(TARGETS)) assert.equal(says(may(false, [aside(1), aside(2)], { availableQuantity }), target), `Drill (S/N FXC) ${REFUSED}`, `${target}, ${availableQuantity} there`);
    // With Anna or in an order: which is not known, as on the server
    for (const records of [[aside(1), out(2, 'Anna')], [aside(1), aside(2, OTHER)]]) assert.match(says(may(false, records, { availableQuantity: 0 }), 'person'), /Return the piece first\.$/);
    assert.match(page.scanPieces.notThere(piece({}, { availableQuantity: 0, serials: { active: 1, withoutNumber: 0, outWithout: 0 } })), /nothing of Drill is available\.$/);
});

test('"Scan several": a piece that may be set aside: the order is an answer, which is refused, and the shelf is another', () => {
    const item = may(true, [aside(1), aside(2)]), ask = (target, more) => meaning({ item, quantity: 1, recordId: null, ...more }, TARGETS[target]);
    for (const target of Object.keys(TARGETS)) {
        const open = ask(target), chosen = ask(target, { recordId: 1 });
        assert.deepEqual([open.question, plain(open.ask.map(g => [g.id, g.label]))], [true, [[1, 'This is the one from Prepared order 12'], [0, 'It was on the shelf']]], target);
        assert.deepEqual([chosen.problem, chosen.record.id, chosen.ask.length], [`Drill (S/N FXC) ${REFUSED}`, 1, 2], target);
        assert.ok(!String(ask(target, { recordId: 0 }).problem).includes('prepared order'), target);
        assert.equal(ask(target, { told: true }).text, 'It was on the shelf or is the one from Prepared order 12', target);
    }
});

test('"Scan several": what is set aside and what is in check where the location is gone are not the same, though neither has a place', () => {
    const item = drill({ availableQuantity: 0, checkedOutCount: 3, prepared: 2, inCheck: 1, serials: undefined, activeCheckouts: [aside(1, ORDER, { quantity: 2 }), out(2, 'In check: Gone', GONE)] });
    const ask = quantity => meaning({ item, quantity, recordId: null }, null);
    assert.deepEqual(plain(page.scanListCore.groupsOf(item).map(g => [g.id, g.quantity, g.check.order?.id ?? null])), [[1, 2, 12], [2, 1, null]]);
    assert.deepEqual([ask(1).record.id, ask(1).problem ?? null, ask(2).problem], [2, null, 'Only 1 in check at -.']);
});

test('"Scan several": the label of the item beside a piece of it: what is set aside is not meant by it', () => {
    const more = { prepared: 2, activeCheckouts: [aside(1, ORDER, { quantity: 2 })], serials: { active: 1, withoutNumber: 1, outWithout: 2 } };
    const rows = [{ item: drill(more), quantity: 2, recordId: null }, { item: piece({}, more), quantity: 1, recordId: null }];
    page.scanPieces.lower(rows, null);
    assert.deepEqual([rows[0].quantity, rows[0].less], [1, 1]);
});

test('the edit window: how much is set aside below the quantity, and why the item cannot be converted', () => {
    vm.runInContext('_canWrite = true', page);
    const type = elements['edit-type-display'], help = elements['edit-quantity-help'], show = item => { page.showEditType(item); page.showEditStock(item); return [text(type.innerHTML), help.textContent, type.innerHTML.includes('id="convert-type-btn"')]; };
    const drills = { itemType: 'Reusable', checkedOutCount: 3, lostCount: 0, availableQuantity: 2 }, glue = { itemType: 'Consumable', checkedOutCount: 0, lostCount: 0, availableQuantity: 5 };
    assert.deepEqual(show({ ...drills, prepared: 3 }), ['Reusable Convert to Consumable — check in all units first (Set aside: 3)', '0 checked out · 0 lost · 2 available · Set aside: 3', false]);
    assert.deepEqual(show({ ...glue, setAside: [{ order: ORDER, quantity: 5 }, { order: OTHER, quantity: 2 }] }), ['Consumable Cannot convert: prepared order 12 has pieces of it. Put them back first.', 'Set aside: 7', false]);
    assert.deepEqual([show({ ...drills, checkedOutCount: 0 }), show(glue)], [['Reusable Convert to Consumable', '0 checked out · 0 lost · 2 available', true], ['Consumable Convert to Reusable', '', true]]);
});

test('the costs of an item: what orders hold of a consumable counts, as in the valuation; pieces set aside are in the quantity already', async () => {
    run(page, 'item-cost.js');
    page.fetch = async () => new Response('{"unitCost":2}');
    vm.runInContext('_currentItemId = 7', page);
    const line = async item => { await vm.runInContext('showItemCost', page)({ id: 7, ...item }); return elements['modal-cost-line'].textContent; }, setAside = [{ order: ORDER, quantity: 4 }, { order: OTHER, quantity: 1 }];
    assert.deepEqual([await line({ quantity: 7, setAside }), await line({ quantity: 0, setAside }), await line({ quantity: 7, prepared: 3 })], ['$24.00', '$10.00', '$14.00']);
});
