// What the rows of "Scan several" say they will do, run with: node --test tests/scripts/*.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

// A device's storage, as the browser has it
function storage(full = false) {
    const items = new Map();
    return {
        items,
        getItem: key => items.has(key) ? items.get(key) : null,
        setItem: (key, value) => { if (full) throw new Error('QuotaExceededError'); items.set(key, String(value)); },
        removeItem: key => items.delete(key),
        get length() { return items.size; },
        key: i => [...items.keys()][i] ?? null
    };
}

function load(localStorage = storage()) {
    const page = { console, localStorage, navigator: { languages: ['en'] }, document: { addEventListener() {}, documentElement: { lang: 'en' } } };
    page.window = page;
    vm.createContext(page);
    for (const name of ['i18n.js', 'scan-list-core.js', 'scan-list.js'])
        vm.runInContext(readFileSync(new URL(`../../src/InventoryStore.App/wwwroot/js/${name}`, import.meta.url), 'utf8'), page);
    return page.scanList;
}

// Only the parts without a page
function loadCore(page) {
    Object.assign(page, { console, navigator: { languages: ['en'] }, document: { documentElement: { lang: 'en' } } });
    page.window = page;
    vm.createContext(page);
    for (const name of ['i18n.js', 'scan-list-core.js'])
        vm.runInContext(readFileSync(new URL(`../../src/InventoryStore.App/wwwroot/js/${name}`, import.meta.url), 'utf8'), page);
    return page.scanListCore;
}

const { meaning, buttonText, MAX } = load();
const anna = { id: 1, checkedOutBy: 'Anna', quantity: 3 }, ben = { id: 2, checkedOutBy: 'Ben', quantity: 1 };
const drill = (more = {}) => ({ id: 7, name: 'Drill', itemType: 1, quantity: 10, availableQuantity: 7, location: 'Shelf A', activeCheckouts: [anna], ...more });
const screws = { id: 8, name: 'Screws', itemType: 0, quantity: 20, location: 'Shelf A' };
const shelfB = { place: { id: 2, name: 'Shelf B' } }, toAnna = { person: 'Anna', clientId: null };
const row = (item, quantity = 1, more = {}) => ({ item, quantity, ...more });

test('to a person: reusables go out, consumables are used up', () => {
    assert.equal(meaning(row(drill(), 2), toAnna).text, 'Check out to Anna');
    assert.equal(meaning(row(screws, 2), toAnna).text, 'Used up for Anna');
    assert.equal(meaning(row(drill(), 8), toAnna).problem, 'Only 7 available. Cannot check out 8.');
    assert.equal(meaning(row(screws, 21), toAnna).problem, 'Only 20 in stock. Cannot consume 21.');
});

test('10 on Shelf A, 3 with Anna, one scanned onto Shelf B: it comes back and the others stay on Shelf A', () => {
    const m = meaning(row(drill()), shelfB);
    assert.equal(m.kind, 'return');
    assert.equal(m.text, 'Return from Anna. Usual place stays Shelf A');
    assert.equal(m.canMoveAll, true);
    assert.equal(meaning(row(drill(), 1, { moveAll: true }), shelfB).text, 'Return from Anna. All pieces move to Shelf B');
    // Nothing in stock, nothing keeps its place
    assert.equal(meaning(row(drill({ availableQuantity: 0 })), shelfB).text, 'Return from Anna. Usual place becomes Shelf B');
    assert.equal(meaning(row(drill()), { place: { id: 1, name: 'Shelf A' } }).text, 'Return from Anna');
});

test('what is out comes back without a place, and only as many as the person has', () => {
    assert.equal(meaning(row(drill(), 3), null).text, 'Return from Anna');
    assert.equal(meaning(row(drill(), 4), null).problem, 'Anna has only 3 of them.');
    assert.equal(meaning(row(drill({ activeCheckouts: [] })), null).problem, 'Not checked out. Scan a shelf or enter who gets it.');
    assert.equal(meaning(row(screws), null).kind, 'missing');
});

test('several people have it: the row asks whose it is', () => {
    const item = drill({ activeCheckouts: [anna, ben] });
    const asked = meaning(row(item), null);
    assert.equal(asked.problem, 'Several people have it. Whose is it?');
    assert.deepEqual(asked.ask.map(r => r.id), [1, 2]);

    const chosen = meaning(row(item, 1, { recordId: 2 }), null);
    assert.equal(chosen.problem, undefined);
    assert.equal(chosen.text, 'Return from Ben');
});

test('nothing out and a shelf: all pieces move', () => {
    assert.equal(meaning(row(drill({ activeCheckouts: [] })), shelfB).text, 'Moves all 10');
    assert.equal(meaning(row(screws), shelfB).text, 'Moves all 20');
    assert.equal(meaning(row(drill({ quantity: 1, activeCheckouts: [] })), shelfB).text, 'Moves 1 piece');
    assert.equal(meaning(row(screws), { place: { id: 1, name: 'Shelf A' } }).text, 'Screws is already here.');
});

test('kits are refused with a hint to open them', () => {
    assert.equal(meaning(row({ id: 9, name: 'Install kit', itemType: 2 }), toAnna).problem,
        'Install kit is a kit. Open the kit to check it out or return it.');
});

test('the button says what will happen', () => {
    const five = [row(drill(), 3), row(screws, 2)];
    assert.equal(buttonText(five, toAnna), 'Check out 5 to Anna');
    assert.equal(buttonText([row(drill({ activeCheckouts: [] })), row(screws)], shelfB), 'Put 2 on Shelf B');
    assert.equal(buttonText([row(drill(), 3), row(drill({ id: 9 }), 2)], null), 'Return 5');
    assert.equal(buttonText([], null), 'Scan the first item');
    assert.equal(MAX, 200);
});

test('rows that are not out and nowhere to go ask for a target instead of saying "Return"', () => {
    const notOut = row(drill({ activeCheckouts: [] }));
    assert.equal(buttonText([notOut], null), 'Scan a shelf or enter who gets it');
    assert.equal(buttonText([row(drill(), 2), notOut, row(screws)], null), 'Scan a shelf or enter who gets it');
    assert.equal(buttonText([row(drill(), 2), notOut], toAnna), 'Check out 3 to Anna');
});

test('what is already on the shelf is not counted as a move', () => {
    const shelfA = { place: { id: 1, name: 'Shelf A' } };
    const hammer = { id: 10, name: 'Hammer', itemType: 1, quantity: 2, availableQuantity: 2, location: 'Shelf C', activeCheckouts: [] };
    assert.equal(meaning(row(screws), shelfA).here, true);
    assert.equal(buttonText([row(screws), row(hammer)], shelfA), 'Put 1 on Shelf A');
    assert.equal(buttonText([row(screws)], shelfA), 'Put 0 on Shelf A');
});

test('open bookings are kept on the device per account, one per request id, and only its own is forgotten', () => {
    const device = storage();
    const { keeping } = loadCore({ localStorage: device });
    const day = 864e5, now = Date.UTC(2026, 11, 15);
    const booking = (id, at = now - day) => ({ at, n: 2, target: toAnna, body: { requestId: id, rows: [{ itemId: 7, quantity: 2 }] }, rows: [row(drill(), 2)] });
    const opened = key => keeping.open(key, now);

    assert.equal(keeping.save('it-scan-open-1-a', booking('a')), true);
    assert.equal(opened('it-scan-open-1-a').booking.body.requestId, 'a');
    assert.equal(opened('it-scan-open-1-a').more, 0);
    // Another account, also one with the same id made at another moment, sees nothing
    assert.equal(opened('it-scan-open-2-a').booking, null);
    assert.equal(opened('it-scan-open-1-b').booking, null);
    assert.equal(keeping.has('it-scan-open-1-a', 'a'), true);

    // A second tab keeps its own besides the first; the oldest opens first, and says how many more wait
    keeping.save('it-scan-open-1-a', booking('b', now - 2 * day));
    keeping.save('it-scan-open-1-a', booking('a'));    // sent again: in place of itself, not twice
    assert.equal(opened('it-scan-open-1-a').booking.body.requestId, 'b');
    assert.equal(opened('it-scan-open-1-a').more, 1);
    keeping.forget('it-scan-open-1-a', 'b');
    assert.equal(opened('it-scan-open-1-a').booking.body.requestId, 'a');
    assert.equal(keeping.has('it-scan-open-1-a', 'b'), false);
    keeping.forget('it-scan-open-1-a', 'a');
    assert.equal(opened('it-scan-open-1-a').booking, null);
    assert.equal(device.items.size, 0);

    // Signing out forgets all of the account, not those of another
    keeping.save('it-scan-open-1-a', booking('a'));
    keeping.save('it-scan-open-1-a', booking('b'));
    keeping.save('it-scan-open-2-a', booking('c'));
    keeping.forgetAll('it-scan-open-1-a');
    assert.equal(opened('it-scan-open-1-a').booking, null);
    assert.equal(opened('it-scan-open-2-a').booking.body.requestId, 'c');

    // Broken or foreign values are ignored; one kept by an earlier build (a single booking) still opens
    device.setItem('it-scan-open-3-a', '{not json');
    assert.equal(opened('it-scan-open-3-a').booking, null);
    device.setItem('it-scan-open-3-a', '[{"body":{}},null,3]');
    assert.equal(opened('it-scan-open-3-a').booking, null);
    device.setItem('it-scan-open-3-a', JSON.stringify(booking('d')));
    assert.equal(opened('it-scan-open-3-a').booking.body.requestId, 'd');
});

test('a kept booking older than 30 days is removed and reported, not sent again; another account\'s is removed unseen', () => {
    const device = storage();
    const { keeping, DAYS } = loadCore({ localStorage: device });
    const now = Date.UTC(2026, 11, 15), old = { at: now - DAYS * 864e5 - 1, n: 1, target: null, body: { requestId: 'x' }, rows: [row(screws)] };
    const fresh = { ...old, at: now - 29 * 864e5, body: { requestId: 'y' } };
    assert.equal(DAYS, 30);
    keeping.save('it-scan-open-1-a', old);
    keeping.save('it-scan-open-1-a', fresh);
    keeping.save('it-scan-open-2-a', old);
    keeping.save('it-scan-open-2-a', { ...fresh, body: { requestId: 'z' } });
    device.setItem('unrelated', 'stays');

    const opened = keeping.open('it-scan-open-1-a', now);
    assert.deepEqual([...opened.old.map(b => b.body.requestId)], ['x']);
    assert.equal(opened.booking.body.requestId, 'y');
    assert.equal(opened.more, 0);
    assert.equal(keeping.open('it-scan-open-1-a', now).old.length, 0);
    // The other account's old one is gone, its fresh one stays, and nothing of it was shown here
    assert.deepEqual(JSON.parse(device.getItem('it-scan-open-2-a')).map(b => b.body.requestId), ['z']);
    keeping.open('it-scan-open-1-a', now + 2 * 864e5);
    assert.equal(device.getItem('it-scan-open-2-a'), null);
    assert.equal(device.getItem('it-scan-open-1-a'), null);
    assert.equal(device.getItem('unrelated'), 'stays');
});

test('a device that keeps nothing (full, private window) says so', () => {
    const { keeping } = loadCore({ localStorage: storage(true) });
    assert.equal(keeping.save('it-scan-open-1-a', { at: 1, body: { requestId: 'a' }, rows: [] }), false);
    assert.equal(keeping.open('it-scan-open-1-a', 1).booking, null);
    assert.equal(loadCore({}).keeping.save('it-scan-open-1-a', { at: 1, body: { requestId: 'a' }, rows: [] }), false);    // no storage at all
    assert.equal(loadCore({}).keeping.open('it-scan-open-1-a', 1).booking, null);
});

test('what became of a booking is told to the other tabs through the key of the account, and then only the others stay', () => {
    const device = storage(), writes = [];
    const setItem = device.setItem, removeItem = device.removeItem;
    // What another tab sees: the storage event carries each new value of the key
    device.setItem = (key, value) => { writes.push([key, value]); setItem(key, value); };
    device.removeItem = key => { writes.push([key, null]); removeItem(key); };
    const { keeping } = loadCore({ localStorage: device });
    const booking = id => ({ at: 1, n: 1, target: toAnna, body: { requestId: id, rows: [] }, rows: [row(drill())] });
    keeping.save('it-scan-open-1-a', booking('a'));
    keeping.save('it-scan-open-1-a', booking('b'));
    assert.equal(keeping.size('it-scan-open-1-a'), 2);

    writes.length = 0;
    keeping.forget('it-scan-open-1-a', 'a', 'booked');
    assert.equal(writes.length, 2);
    assert.deepEqual({ ...keeping.heard(writes[0][1], 'a') }, { news: 'booked', requestId: 'a', reason: null });
    assert.equal(keeping.heard(writes[0][1], 'b'), null);
    assert.equal(keeping.heard(writes[1][1], 'a'), null);
    // The news is never a booking to reopen
    assert.equal(keeping.size('it-scan-open-1-a'), 1);
    assert.equal(keeping.open('it-scan-open-1-a', 2).booking.body.requestId, 'b');

    writes.length = 0;
    keeping.forget('it-scan-open-1-a', 'b', 'refused', 'Only 0 available.');
    assert.equal(keeping.heard(writes[0][1], 'b').reason, 'Only 0 available.');
    assert.deepEqual(writes[1], ['it-scan-open-1-a', null]);
    assert.equal(keeping.size('it-scan-open-1-a'), 0);
    // Without news (signed out, no answer) nothing is told; broken values tell nothing
    keeping.save('it-scan-open-1-a', booking('c'));
    writes.length = 0;
    keeping.forget('it-scan-open-1-a', 'c');
    assert.deepEqual(writes, [['it-scan-open-1-a', null]]);
    assert.equal(keeping.heard(null, 'c'), null);
    assert.equal(keeping.heard('{not json', 'c'), null);
});

test('the request sends a move as one piece, and the Terminal says what waits when it opens', () => {
    const { request, openText } = loadCore({ localStorage: storage() });
    const body = request('r1', [row(drill(), 2), row(screws, 3)], shelfB, 'J-1');
    assert.deepEqual(JSON.parse(JSON.stringify(body)), { requestId: 'r1', rows: [{ itemId: 7, quantity: 2, recordId: 1, moveAll: false }, { itemId: 8, quantity: 1, recordId: null, moveAll: false }],
        locationId: 2, to: null, clientId: null, jobNumber: 'J-1' });
    assert.equal(openText({ old: [], more: 0 }), null);
    assert.equal(openText({ old: [], more: 2 }).text.startsWith('2 more open bookings are waiting'), true);
    const said = openText({ old: [{ rows: [row(screws)] }], more: 0 });
    assert.equal(said.warning, true);
    assert.equal(said.text, 'An open booking older than 30 days was removed from this device: Screws. Check whether it was saved.');
});

test('a quantity typed into a row and not confirmed counts before the rows are drawn again, without a scan typed into it', () => {
    const page = {}, { settle } = loadCore(page);
    const rows = [row(screws), row(drill())], box = { contains: field => field.inBox };
    const field = (value, i, more = {}) => ({ value, inBox: true, attributes: { ...more }, blurred: false,
        matches: selector => selector === '[data-qty]', closest: () => ({ dataset: { i: String(i) } }),
        hasAttribute(name) { return name in this.attributes; }, getAttribute(name) { return this.attributes[name]; },
        setAttribute(name, value) { this.attributes[name] = value; }, blur() { this.blurred = true; } });
    const typing = (f, locked = false) => { page.document.activeElement = f; settle(box, rows, locked); };
    const a = field('3', 1);
    typing(a);
    assert.deepEqual([rows[1].quantity, a.blurred, 'data-settled' in a.attributes], [3, true, true]);
    typing(field('12', 0, { 'data-scan-before': '5' }));
    assert.equal(rows[0].quantity, 5, 'the half code of a scan is not part of it');
    typing(field('', 0));
    assert.equal(rows[0].quantity, 1, 'emptied: at least 1');
    typing(field('9', 0), true);
    assert.equal(rows[0].quantity, 1, 'not while the list is locked');
    const elsewhere = field('7', 1);
    elsewhere.inBox = false;
    typing(elsewhere);
    assert.deepEqual([rows[1].quantity, elsewhere.blurred], [3, false]);
});
