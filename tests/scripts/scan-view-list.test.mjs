// The list of "Scan several" while it is for the scan view Check Out (#462): what it asks, sends and refuses, a row that does not fit any more, and a
// booking that was kept on the device and comes back on a page without the views. scan-list.js, scan-sending.js, scan-several.js with a page as in
// scan-page.mjs; the tiles, the bar, the lines and the question are in the real page only: tests/e2e/t-scan-views.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { plain, whole } from './scan-page.mjs';

const store = () => { const items = new Map(); return { getItem: key => items.get(key) ?? null, setItem: (key, value) => { items.set(key, String(value)); }, removeItem: key => { items.delete(key); }, get length() { return items.size; }, key: i => [...items.keys()][i] ?? null }; };
const json = (body, status = 200) => () => Promise.resolve({ ok: status === 200, status, json: () => Promise.resolve(body), text: () => Promise.resolve(JSON.stringify(body)) });
const drill = (free, out = []) => ({ id: 7, name: 'Drill', sku: 'D-1', itemType: 1, quantity: 9, availableQuantity: free, location: 'Shelf A', activeCheckouts: out }), KEPT = 'it-scan-open-1-a';
const MILLER = { id: 4, displayName: 'Miller', number: 'K-4' };

function opened(answers, { views = true, kept = false, now = drill(5), install = false } = {}) {
    const device = store(), sent = [], body = view => ({ requestId: 'list-1', to: 'Miller', clientId: 4, locationId: null, check: null, jobNumber: null, rows: [{ itemId: 7, quantity: 2, recordId: null, moveAll: false }], view });
    const p = whole({ 'D-1': drill(5), 'K-4': MILLER, LOC00002: { id: 2, name: 'Shelf B', contents: [] } }, { statuses: () => now, keep: KEPT, install, more: {
        localStorage: device, unitState: () => '', apiFetch: (url, options) => { sent.push(options.body ? JSON.parse(options.body) : null); return answers.shift()(); }, throwIfFailed: r => r, noConnection: () => 'No connection.',
        ...views && { scanSwitch: () => assert.fail('no view of a page that has no place for them') } } });
    const parts = [...p.box.children];    // before anything is shown again
    if (kept === 'machine') device.setItem(KEPT, JSON.stringify([{ at: Date.now(), n: 2, target: { machine: { unitId: 3, itemId: 9, text: 'Tower', client: null, asks: true } }, body: { ...body(), to: null, clientId: null }, rows: [{ item: drill(5), quantity: 2, recordId: null, moveAll: false }] }]));
    else if (kept) device.setItem(KEPT, JSON.stringify([{ at: Date.now(), n: 2, target: { person: 'Miller', clientId: 4 }, body: body('out'), rows: [{ item: drill(5), quantity: 2, recordId: null, moveAll: false }] }]));
    p.scans.start();
    return { ...p, parts, list: p.scans.list, sent, kept: () => JSON.parse(device.getItem(KEPT) ?? 'null'), label: () => p.who.attributes['aria-label'], next: () => new Promise(resolve => setTimeout(resolve, 5)) };
}

test('the list of Check Out: who gets it comes first, no place is taken, and what is sent names the view', async () => {
    const t = opened([json({ rows: 1, kitsBack: [] })]), order = () => { const at = el => t.box.children.findIndex(child => child === el || child.children.includes(el)); return at(t.who) < at(t.button('clear')); };
    assert.deepEqual([t.list.view(), t.label(), order()], [null, 'Where to', false]);
    t.list.begin('out');
    assert.deepEqual([t.list.view(), t.label(), order(), t.button('send').textContent, t.button('send').disabled], ['out', 'Client', true, 'Scan or enter who gets it', true]);
    assert.equal(t.list.setPlace({ id: 2, name: 'Shelf B' }), false);
    assert.equal(t.list.setMachine({ name: 'Tower', unitId: 3 }), false);
    assert.equal(t.list.target(), null);
    t.list.add(drill(5)); t.list.add(drill(5));
    assert.deepEqual([t.list.count(), t.list.isReady(), t.button('send').disabled, t.button('send').textContent], [2, false, true, 'Scan or enter who gets it']);
    // Another view only for an empty list
    t.list.begin(null);
    assert.equal(t.list.view(), 'out');
    t.list.setClient(MILLER);
    assert.deepEqual([t.list.isReady(), t.button('send').disabled, t.button('send').textContent], [true, false, 'Check out 2 to Miller']);
    t.click('send'); await t.next();
    assert.deepEqual([t.sent[0].view, t.sent[0].to, t.sent[0].clientId, t.sent[0].locationId, plain(t.sent[0].rows).length], ['out', 'Miller', 4, null, 1]);
    assert.deepEqual([t.list.size(), t.list.view()], [0, 'out'], 'the next list is for the same view');
    // Emptied and changed: nothing of the one before comes along
    t.job.value = 'J-1'; t.list.setClient(MILLER); t.list.add(drill(5)); t.click('clear'); t.list.begin(null);
    assert.deepEqual([t.list.view(), t.label(), order(), t.who.value, t.job.value, t.list.target()], [null, 'Where to', false, '', '', null]);
    assert.ok(t.box.children.every(el => el.textContent !== 'The list was emptied.Undo' || el.classes.has('d-none')), 'the rows of another view are not brought back');
});

test('a booking kept on the device comes back with its view, also on a page without the views, and then ends it', async () => {
    const t = opened([() => Promise.reject('No answer.'), json({ rows: 1, kitsBack: [] })], { views: false, kept: true }), was = t.kept();
    assert.deepEqual([t.list.view(), t.label(), t.button('send').textContent, t.who.value], ['out', 'Client', 'Send again', 'Miller']);
    t.click('send'); await t.next();
    assert.deepEqual(t.kept(), was);
    t.click('send'); await t.next();
    assert.deepEqual(t.sent, [was[0].body, was[0].body], 'the same request, byte for byte');
    assert.deepEqual([t.kept(), t.list.size(), t.list.view(), t.label()], [null, 0, null, 'Where to']);
    const other = opened([json({ rows: 1, kitsBack: [] })], { kept: true });
    other.click('send'); await other.next();
    assert.deepEqual([other.list.size(), other.list.view()], [0, 'out'], 'a page with them keeps it');
});

test('discarded, its rows can be changed; refused, what is wrong is said', async () => {
    const t = opened([json({ booked: false, result: null }), json({ row: 0, error: 'Only 1 available. Cannot check out 2.' }, 400)], { views: false, kept: true, now: drill(1) });
    t.click('discard'); await t.next();
    assert.deepEqual([t.kept(), t.list.locked(), t.list.view(), t.list.size()], [null, '', 'out', 1]);
    assert.match(t.rows()[0], /Only 1 available/);
    assert.equal(t.button('send').disabled, true);
    t.click('minus', 0);
    assert.equal(t.button('send').disabled, false);
    t.click('send'); await t.next();
    assert.deepEqual([t.sent[1].view, t.sent[1].requestId === 'list-1'], ['out', false]);
    assert.match(t.messages.at(-1), /Only 1 available/);
    t.click('clear'); t.list.add(drill(5));
    assert.equal(t.list.view(), null, 'emptied by hand and scanned again: the list for everything');
});

test('"Where to" stays right after the list, above whatever else stands before the button', () => {
    const question = t => t.parts.findIndex(el => el.textContent.startsWith('Do the parts stay there')), elements = all => all.filter(el => el.tag !== '#text'), same = t => { const now = elements(t.box.children), was = elements(t.parts); return now.length === was.length && now.every((el, i) => el === was[i]); };
    const shown = opened([], { views: false, kept: 'machine', install: true });
    assert.equal(shown.list.target().machine.text, 'Tower');
    assert.ok(question(shown) > 0 && shown.parts[question(shown) + 1] === shown.button('send'));
    assert.ok(same(shown), 'a booking that is shown again moves nothing on a page without the views');
    const t = opened([], { install: true });
    t.list.begin('out'); assert.equal(same(t), false);
    t.list.begin(null); assert.ok(same(t), 'nor is anything elsewhere after Check Out');
});

test('what does not fit any more when it is scanned again leaves the list, only that', () => {
    const t = opened([]), piece = { ...drill(5), unit: { id: 3, serialNumber: 'S-3', state: 'free' } };
    t.list.begin('out'); t.list.setClient(MILLER); t.list.add(drill(5)); t.list.add(piece);
    assert.equal(t.list.size(), 2);
    t.list.without({ ...piece, unit: { ...piece.unit, id: 4 } });
    assert.equal(t.list.size(), 2, 'another piece');
    t.list.without(piece);
    assert.deepEqual([t.list.size(), t.button('send').textContent], [1, 'Check out 1 to Miller']);
    t.list.without(drill(0));
    assert.deepEqual([t.list.size(), t.button('send').disabled], [0, true]);
});
