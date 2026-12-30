// The view Check In (#462) with the scripts of the views themselves: scan-switch.js, scan-lines.js, scan-in.js and scan-out.js around the list, on a page as in
// scan-page.mjs. What is on the shelf goes from its line into check once, however often it is pressed and scanned; when the check places are read and
// shown; a line says what is wrong in the view that is open; a box whose two labels a hand scanner reads. In the real page: tests/e2e/t-scan-views-in.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { element, whole } from './scan-page.mjs';

const SINCE = '2026-12-03T08:00:00Z', NO_ANSWER = 'No answer.', NO_CONNECTION = 'No connection.', KEPT = 'it-scan-open-1-a', [BENCH, SIDE] = [{ id: 9, name: 'Workbench', inCheck: 0 }, { id: 8, name: 'Bench 2', inCheck: 3 }];
const cable = (free = 5) => ({ id: 1, name: 'Cable', sku: 'CA', itemType: 1, quantity: 5, availableQuantity: free, location: 'Shelf A', activeCheckouts: [] });
const lent = (id, name) => ({ id, name, sku: name, itemType: 1, quantity: 9, availableQuantity: 8, location: 'Shelf A', activeCheckouts: [{ id: id * 10, checkedOutBy: 'Sam', quantity: 1, checkedOutAt: SINCE, jobNumber: null }] });
/** An item whose piece S5 Kim has, by its own label and by that of the piece. withoutNumber: how many others lie on the shelf without one */
const laptop = withoutNumber => {
    const unit = { id: 5, serialNumber: 'S5' }, record = { id: 50, checkedOutBy: 'Kim', quantity: 1, checkedOutAt: SINCE, jobNumber: null };
    const LAP = { id: 3, name: 'Laptop', sku: 'LAP', itemType: 1, quantity: 1 + withoutNumber, availableQuantity: withoutNumber, location: 'Shelf A', serials: { active: 1, withoutNumber, outWithout: 0 }, activeCheckouts: [{ ...record, unit }] };
    return { LAP, S5: { ...LAP, unit: { ...unit, state: 'out', location: 'Shelf A', record, history: [] } } };
};
const store = () => { const items = new Map(); return { getItem: key => items.get(key) ?? null, setItem: (key, value) => { items.set(key, String(value)); }, removeItem: key => { items.delete(key); }, get length() { return items.size; }, key: i => [...items.keys()][i] ?? null }; };
const json = (body, status = 200) => Promise.resolve({ ok: status === 200, status, json: () => Promise.resolve(body), text: () => Promise.resolve(JSON.stringify(body)) }), BOOKED = () => json({ rows: 1, kitsBack: [] });

/** places, returns: what the server says; places can be a function. moves: its answers to what is booked, one after the other */
function opened(codes, { places = [BENCH], returns = 'ask', moves = [], device = store() } = {}) {
    const sent = [], reads = [], at = {}, tile = (view, name) => Object.assign(element('button'), { own: name, dataset: { view } }), tiles = [tile('out', 'Check Out'), tile('in', 'Check In'), tile('everything', 'Everything')];
    const more = {
        localStorage: device, unitState: () => '', matchMedia: () => ({ matches: true }), showToast() {}, noConnection: () => NO_CONNECTION, noAnswer: () => NO_ANSWER, scrollTo() {},
        throwIfFailed: async r => { if (r.ok) return r; throw r.status === 403 ? 'You do not have permission to do that.' : `Something went wrong (${r.status}).`; },
        apiFetch: (url, options) => {
            if (!options?.body) { reads.push(url); return typeof places === 'function' ? places() : json({ places, returns }); }
            sent.push(JSON.parse(options.body));
            return moves.shift()();
        }
    };
    const root = element(), views = { root, card() {}, bring() {}, camera() {} };
    const byId = id => at[id] ??= root.appendChild(Object.assign(element(), id === 'scan-tiles' ? { querySelectorAll: () => tiles } : {}));
    const p = whole(codes, { statuses: id => Object.values(codes).find(item => item.id === id) ?? null, keep: KEPT, views, more: { ...more, byId } });
    const all = el => [el, ...el.children.flatMap(all)], by = (name, value) => all(p.box).filter(el => name in el.attributes && (value === undefined || el.attributes[name] === value));
    const next = () => new Promise(resolve => setTimeout(resolve, 5)), press = async el => { assert.ok(el && !el.disabled, 'it can be pressed'); el.listeners.click.forEach(listener => listener({ target: el })); await next(); };
    const { scans } = p, { list } = scans;
    return {
        ...p, list, sent, reads, next, press, views: scans.views, device,
        scan: async (...scanned) => { for (const code of scanned) scans.code(code); await scans.settled(); await next(); },
        /** The view is opened as with its tile */
        show: async view => { device.setItem('it-scan-view-', JSON.stringify({ view })); if (list.size() === 0) scans.views.open('several'); await next(); },
        /** Its button in the bar is pressed */
        bar: async view => { root.listeners.click.forEach(listener => listener({ target: { closest: () => ({ dataset: { view } }) } })); await next(); },
        lines: () => by('data-line').map(el => el.children[0].children[0].children.map(part => part.textContent).join(' ')),
        shelf: () => by('data-line-check')[0], chooser: () => by('data-in').map(el => el.attributes['data-in']), choose: key => press(by('data-in', key)[0]),
        says: () => p.button('send').textContent, isOff: () => p.button('send').disabled
    };
}

test('from the shelf into check: scanned again after a lost answer, it is the same request, and one piece', async () => {
    const t = opened({ CA: cable() }, { moves: [() => Promise.reject(NO_ANSWER), () => json({}, 503), () => json({}, 504), () => Promise.reject(NO_CONNECTION), BOOKED] });
    await t.show('in'); await t.scan('CA');
    for (let i = 0; i < 5; i++) {
        assert.equal(t.lines().length, 1);
        await t.press(t.shelf());
        if (i < 4) await t.scan('CA');
    }
    // Neither a busy database, a proxy that gave up nor a network that is gone says anything about the first press
    assert.deepEqual([t.sent.length, new Set(t.sent.map(body => body.requestId)).size, t.lines()], [5, 1, []]);
    assert.deepEqual([t.sent[0].rows[0].recordId, t.sent[0].locationId, t.messages.at(-1)], [0, 9, '1 item is in check at Workbench.']);
});

test('scanned while it is on its way: the button stays off, and the line goes with the answer', async () => {
    let answer;
    const t = opened({ CA: cable() }, { moves: [() => new Promise(resolve => { answer = () => resolve(BOOKED()); })] });
    await t.show('in'); await t.scan('CA'); await t.press(t.shelf());
    assert.equal(t.shelf().disabled, true);
    await t.scan('CA');
    assert.deepEqual([t.shelf().disabled, t.lines().length], [true, 1]);
    answer(); await t.next();
    assert.deepEqual([t.lines(), t.sent.length], [[], 1]);
});

test('refused or never sent, the next press is a new request; so it is once the piece was somewhere else', async () => {
    const codes = { CA: cable() }, t = opened(codes, { moves: [() => json({ row: 0, error: 'Not now.' }, 400), () => Promise.reject(NO_CONNECTION), () => Promise.reject(NO_ANSWER), () => Promise.reject(NO_ANSWER), BOOKED] }), ids = () => t.sent.map(body => body.requestId);
    await t.show('in'); await t.scan('CA');
    await t.press(t.shelf()); assert.equal(t.messages.at(-1), 'Not now.');
    await t.press(t.shelf()); await t.press(t.shelf());
    assert.equal(new Set(ids()).size, 3);
    // To another view and back: still the same
    await t.bar('out'); await t.bar('in'); await t.press(t.shelf()); assert.equal(ids()[3], ids()[2]);
    // It was booked, as the scan shows. What lies there later is another piece
    codes.CA = cable(0); await t.scan('CA'); assert.equal(t.shelf(), undefined);
    codes.CA = cable(1); await t.scan('CA'); await t.press(t.shelf());
    assert.deepEqual([ids()[4] === ids()[3], t.lines()], [false, []]);
});

test('a line on the shelf brings the buttons for the place, and says why it waits', async () => {
    const t = opened({ CA: cable() }, { places: [BENCH, SIDE] });
    await t.show('in');
    assert.deepEqual(t.chooser(), ['stock', 'check']);
    await t.scan('CA');
    assert.deepEqual(t.chooser(), ['stock', 'check', 'place 9', 'place 8']);
    assert.deepEqual([t.shelf().disabled, t.shelf().textContent], [true, 'From the shelf into checkChoose where the items go']);
    await t.choose('place 8');
    assert.deepEqual([t.shelf().disabled, t.shelf().textContent], [false, 'From the shelf into checkBench 2']);
});

test('a line says what is wrong in the view that is open, also while nobody is picked there', async () => {
    const t = opened({ CA: cable() });
    await t.show('in'); await t.scan('CA');
    assert.deepEqual(t.lines(), ['Cable Cable is not checked out.']);
    await t.bar('out');
    assert.deepEqual([t.list.view(), t.lines()], ['out', ['Cable Not taken. Scan it again.']]);
    await t.bar('in');
    assert.deepEqual(t.lines(), ['Cable Cable is not checked out.']);
});

test('without the places nothing is booked, whatever the rows say', async () => {
    let answer = () => Promise.reject('No connection to the server.');
    const t = opened({ A: lent(2, 'A') }, { places: () => answer() });
    await t.show('in'); await t.scan('A');
    assert.deepEqual([t.says(), t.isOff(), t.chooser()], ['Choose where the items go', true, ['again']]);
    // Its own switch, twice: into check, and back into stock
    t.click('check', 0); t.click('check', 0);
    assert.deepEqual([t.says(), t.list.isReady(), t.isOff()], ['1 back in stock', true, true], 'the row has its answer, but nobody knows the places');
    answer = () => json({ places: [BENCH], returns: 'ask' });
    await t.choose('again');
    assert.deepEqual([t.says(), t.isOff()], ['1 back in stock', false]);
});

test('a kept list that is shown without opening the view reads the places as well', async () => {
    const device = store(), before = opened({ A: lent(2, 'A') }, { device, moves: [() => Promise.reject(NO_ANSWER)] });
    await before.show('in'); await before.scan('A'); await before.choose('stock'); before.click('send'); await before.next();
    // The page is new, and its window is opened for one item: "Show open booking"
    const t = opened({ B: lent(4, 'B') }, { device, moves: [BOOKED] });
    if (t.scans.on()) t.scans.toggle();
    t.views.leave();
    assert.equal(t.reads.length, 0);
    t.scans.start(); await t.next();
    assert.deepEqual([t.list.view(), t.says(), t.reads.length], ['in', 'Send again', 1]);
    t.click('send'); await t.next();
    assert.equal(t.messages.at(-1), '1 back in stock.');
    await t.scan('B');
    assert.deepEqual([t.chooser(), t.says()], [['stock', 'check'], 'Choose where the items go']);
    await t.choose('check');
    assert.deepEqual([t.says(), t.isOff()], ['1 to check at Workbench', false]);
});

test('a hand scanner reads both labels of a box: one piece, in either order, and it can be booked', async () => {
    for (const withoutNumber of [0, 3]) for (const order of [['LAP', 'S5'], ['S5', 'LAP']]) for (const returns of ['ask', 'stock', 'check']) {
        const t = opened(laptop(withoutNumber), { returns, moves: [BOOKED] }), name = `${withoutNumber} without a number, ${order}, ${returns}`;
        await t.show('in'); await t.scan(...order);
        assert.ok(t.rows().some(text => text.includes('Less by 1: in the list by serial number.')), name);
        if (returns === 'ask') { assert.equal(t.says(), 'Choose where the items go', name); await t.choose('stock'); }
        assert.deepEqual([t.says(), t.isOff()], [returns === 'check' ? '1 to check at Workbench' : '1 back in stock', false], name);
        t.click('send'); await t.next();
        assert.deepEqual([t.sent[0].rows.map(row => row.unitId), t.list.size(), t.lines()], [[5], 0, []], name);
    }
    // The label of a second box: it waits for that number
    const t = opened(laptop(3), { returns: 'stock' });
    await t.show('in'); await t.scan('LAP', 'S5', 'LAP');
    assert.deepEqual([t.says(), t.isOff()], ['Scan the serial number', true]);
});
