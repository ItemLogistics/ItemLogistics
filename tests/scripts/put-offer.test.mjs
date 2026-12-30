// The button that puts a piece where its condition is kept (#455, putOffer in server/browser/location-card.ts): for each state of a piece and each kind
// of location what it says and what it asks the server for, and when there is none. What the server books then, also when the piece went somewhere else in the
// meantime: server/test/condition-place.test.ts and stock-unit-move.test.ts, and a browser with the server in tests/e2e/t-condition-place.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { load, plain } from './scan-page.mjs';

const page = load(['location-card.js', 'scan-pieces.js', 'scan-machines.js', 'scan-list-core.js'], { crypto: globalThis.crypto, findLocation: async code => ({ asked: code }) });
const RETURNS = { id: 9, name: 'Returns', check: true }, SHELF = { id: 4, name: 'Shelf B' };
const out = (id, by, more = {}) => ({ id, checkedOutBy: by, quantity: 1, checkedOutAt: `2026-12-${10 + id}T08:00:00Z`, checkedInAt: null, ...more });
const checked = (id, place) => out(id, `In check: ${place.name}`, { check: { id: place.id, name: place.name } });
const drill = (unit, more = {}) => ({ id: 7, name: 'Drill', itemType: 1, quantity: 5, availableQuantity: 3, location: 'Shelf A', activeCheckouts: [], lostCheckouts: [], serials: { active: 3, withoutNumber: 0, outWithout: 0 }, ...more,
    unit: { id: 1, serialNumber: 'FXC', state: 'free', location: 'Shelf A', record: null, history: [], ...unit } });

/** The button for a piece with a condition that has this location: what it says, and what a press sends. */
function offer(place, unit, more = {}, scans = null) {
    const booked = [], item = drill({ condition: { id: 3, name: 'Broken' }, conditions: [{ id: 2, name: 'Other', place: { id: 77, name: 'Elsewhere' } }, { id: 3, name: 'Broken', ...(place && { place }) }], ...unit }, more);
    const button = page.putOffer(item, 'look', { put: (url, body, said) => booked.push([plain(body), said, url]), scans });
    if (!button) return null;
    const press = () => button.listeners.click.forEach(listener => listener());
    press();
    const [first] = booked, [lead, does] = button.children[0].children.map(line => line.textContent);
    return { lead, does, kind: button.attributes['data-put'], button, press, booked, sent: first && [first[0].rows, first[0].locationId, first[0].check, first[0].to], said: first?.[1], url: first?.[2] };
}
const rows = recordId => [{ itemId: 7, quantity: 1, recordId, moveAll: false, unitId: 1 }];

test('a check place takes the piece into check: from the shelf, from who has it, from another check place', () => {
    const cases = [
        ['on the shelf', {}, 'From the shelf into check', 0],    // said, so that a loan that began since is not ended
        ['with somebody', { state: 'out', record: out(1, 'Anna') }, 'Return from Anna, then into check', 1],
        ['in check at another place', { state: 'check', record: checked(2, { id: 8, name: 'Bench' }) }, 'Put into check', 2],
    ];
    for (const [what, unit, does, record] of cases) {
        const o = offer(RETURNS, unit);
        assert.deepEqual([o.lead, o.does, o.kind, o.url, o.sent, o.said], ['Put at Returns', does, 'book', '/api/scan/move', [rows(record), 9, true, null], '1 item is in check at Returns.'], what);
    }
});

test('any other location becomes its shelf, and what is out or in check comes back onto it', () => {
    // On the shelf: what "Move to" on the label asks for, which never ends a loan
    for (const unit of [{}, { location: null }]) {
        const o = offer(SHELF, unit), [[body]] = o.booked;
        assert.deepEqual([o.lead, o.does, o.kind, o.url, body, o.said], ['Put at Shelf B', 'Usual place: Shelf B', 'book', '/api/inventory/move', { itemId: 7, locationId: 4, unitId: 1 }, 'Drill (S/N FXC): Usual place: Shelf B']);
    }
    const cases = [
        ['with somebody', { state: 'out', record: out(1, 'Anna') }, 'Return from Anna. Usual place becomes Shelf B', 1],
        ['with somebody, its shelf already', { state: 'out', location: 'Shelf B', record: out(1, 'Anna') }, 'Return from Anna', 1],
        ['in check', { state: 'check', record: checked(2, RETURNS) }, 'Check finished. Usual place becomes Shelf B', 2],
        ['in check, its shelf already', { state: 'check', location: 'Shelf B', record: checked(2, RETURNS) }, 'Check finished. Usual place stays Shelf B', 2],
    ];
    for (const [what, unit, does, record] of cases) {
        const o = offer(SHELF, unit);
        assert.deepEqual([o.lead, o.does, o.url, o.sent, o.said], ['Put at Shelf B', does, '/api/scan/move', [rows(record), 4, false, null], '1 item put on Shelf B.'], what);
    }
});

test('its seal was opened while somebody had it (#460): it goes into check, and the button says so', () => {
    const lent = { state: 'out', record: out(1, 'Anna'), seal: { id: 1, number: 'A-1', state: 'broken', outcome: 'Opened', mustCheck: true } };
    assert.deepEqual([offer(SHELF, lent).does, offer(RETURNS, lent).does], ['Return, into check', 'Return from Anna, then into check']);
    assert.equal(offer(SHELF, { ...lent, seal: { ...lent.seal, mustCheck: undefined } }).does, 'Return from Anna. Usual place becomes Shelf B');
});

test('none: no condition, no location, the piece is there, or it is lost, installed or removed', () => {
    const none = [
        ['no condition', RETURNS, { condition: null }], ['a condition that is gone', RETURNS, { condition: { id: 99, name: 'Gone' } }], ['no list with the answer', RETURNS, { conditions: undefined }],
        ['a condition without a location, or whose location is gone', null, {}],
        ['on that shelf', SHELF, { location: 'Shelf B' }], ['in check there', RETURNS, { state: 'check', record: checked(2, RETURNS) }],
        ...[RETURNS, SHELF].flatMap(place => [['lost', place, { state: 'lost', record: out(1, 'Anna', { isLost: true }) }], ['installed', place, { state: 'installed', record: out(1, 'PC', { installed: { clientMachineId: 1, machine: 'PC' } }) }], ['removed', place, { state: 'removed' }]]),
    ];
    for (const [what, place, unit] of none) assert.equal(offer(place, unit), null, what);
    // Nothing is on the shelf, so a check place cannot get it from there: the server would refuse it
    assert.equal(offer(RETURNS, {}, { availableQuantity: 0, serials: { active: 3, withoutNumber: 0, outWithout: 0 } }), null);
});

test('where it was is not certain: asked in "Scan several", with the label of the location; without that list there is none', async () => {
    const anna = { activeCheckouts: [out(1, 'Anna')] }, unsure = { canBe: { there: true, records: [1], lost: false } }, taken = [];
    let on = false;
    const scans = { on: () => on, toggle: () => { on = true; }, take: (what, name, how) => taken.push([what, name, plain(how)]) };
    for (const [place, unit] of [[RETURNS, unsure], [SHELF, { ...unsure, location: 'Shelf B' }]]) {
        taken.length = 0;
        const o = offer(place, unit, anna, scans);
        assert.deepEqual([o.lead, o.does, o.kind, o.booked, on], [`Put at ${place.name}`, 'Choose in the list', 'ask', [], true]);
        assert.deepEqual([taken.map(([, name, how]) => [name, how]), (await taken[0][0]).id, await taken[1][0]], [[['Drill (S/N FXC)', { chosen: true }], [place.name, { chosen: true }]], 7, { asked: `LOC0000${place.id}` }]);
        assert.equal(offer(place, unit, anna), null);
    }
    // It can only be with Anna: nothing to ask
    const sure = offer(RETURNS, { canBe: { there: false, records: [1], lost: false } }, anna);
    assert.deepEqual([sure.does, sure.sent[0]], ['Return from Anna, then into check', rows(1)]);
});

test('pressed again after an answer that did not arrive, it is the same booking; a card that is drawn anew asks for a new one', () => {
    const o = offer(RETURNS, {});
    o.press();
    assert.equal(o.booked[0][0].requestId, o.booked[1][0].requestId);
    assert.notEqual(offer(RETURNS, {}).booked[0][0].requestId, o.booked[0][0].requestId);
});
