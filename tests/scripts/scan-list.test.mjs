// What the rows of "Scan several" say they will do, run with: node --test tests/scripts/*.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { noQuantity, piecesFrom, webText } from './script-page.mjs';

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
    for (const name of ['i18n.js', 'location-card.js', 'parts-card.js', 'scan-pieces.js', 'scan-machines.js', 'scan-list-core.js', 'scan-sending.js', 'scan-list.js'])
        vm.runInContext(webText(`js/${name}`), page);
    return page.scanList;
}

// Only the parts without a page
function loadCore(page) {
    Object.assign(page, { console, piecesFrom, noQuantity, navigator: { languages: ['en'] }, document: { documentElement: { lang: 'en' } } });
    page.window = page;
    vm.createContext(page);
    for (const name of ['i18n.js', 'scan-pieces.js', 'scan-machines.js', 'scan-list-core.js'])
        vm.runInContext(webText(`js/${name}`), page);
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
    assert.deepEqual([...asked.ask.map(r => r.id)], [1, 2]);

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
        locationId: 2, check: false, to: null, clientId: null, jobNumber: 'J-1' });
    assert.equal(request('r2', [], toAnna, null).check, null);
    assert.equal(openText({ old: [], more: 0 }), null);
    assert.equal(openText({ old: [], more: 2 }).text.startsWith('2 more open bookings are waiting'), true);
    const said = openText({ old: [{ rows: [row(screws)] }], more: 0 });
    assert.equal(said.warning, true);
    assert.equal(said.text, 'An open booking older than 30 days was removed from this device: Screws. Check whether it was saved.');
});

test('a quantity typed into a row and not confirmed counts before the rows are drawn again, without a scan typed into it', () => {
    const page = {}, { settle, setQuantity, meaning } = loadCore(page);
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
    assert.deepEqual([rows[0].quantity, rows[0].typed], [5, ''], 'emptied: no other number in its place');
    const says = target => { const m = meaning(rows[0], target); return [m.problem, !!m.question]; };
    assert.deepEqual(says({ person: 'Anna' }), ['Enter the quantity as a whole number.', false], 'and the row says so');
    assert.equal(says({ place: { id: 1, name: 'Shelf 1' } })[0], undefined, 'not where all of them move: no quantity is asked for');
    for (const typed of ['0', '2.5', '-3', '1e2']) { setQuantity(rows[0], typed); assert.deepEqual([rows[0].quantity, rows[0].typed], [5, typed]); }
    setQuantity(rows[0], ' 4 '); assert.deepEqual([rows[0].quantity, rows[0].typed, says({ person: 'Anna' })[0]], [4, null, null], 'until there is one');
    typing(field('9', 0), true);
    assert.equal(rows[0].quantity, 4, 'not while the list is locked');
    const elsewhere = field('7', 1);
    elsewhere.inBox = false;
    typing(elsewhere);
    assert.deepEqual([rows[1].quantity, elsewhere.blurred], [3, false]);
});

const returns = { place: { id: 9, name: 'Returns', check: true } };
const held = (id, quantity = 1, place = { id: 9, name: 'Returns' }) => ({ id, checkedOutBy: 'In check: x', quantity, checkedOutAt: `2026-12-0${id}T08:00:00Z`, check: place });

test('onto a check place: the one person first with the shelf as the other choice, the shelf alone, several people', () => {
    const one = meaning(row(drill()), returns);
    assert.deepEqual([one.text, one.problem, one.record.id, [...one.ask.map(r => r.id)]], ['Return from Anna, then into check', null, 1, [1, 0]]);
    const shelf = meaning(row(drill(), 2, { recordId: 0 }), returns);
    assert.deepEqual([shelf.text, shelf.record.quantity], ['From the shelf into check', 7]);
    const none = meaning(row(drill({ activeCheckouts: [] })), returns);
    assert.deepEqual([none.text, none.ask], ['From the shelf into check', null]);
    assert.equal(meaning(row(drill({ activeCheckouts: [] }), 8), returns).problem, 'Only 7 available. Cannot check out 8.');
    assert.equal(meaning(row(drill(), 4), returns).problem, 'Anna has only 3 of them.');
    const both = meaning(row(drill({ availableQuantity: 0, activeCheckouts: [anna, ben] })), returns);
    assert.deepEqual([both.problem, both.question, both.record], ['Several people have it. Whose is it?', true, null]);
    assert.equal(meaning(row(drill({ activeCheckouts: [anna, ben] })), returns).problem, 'Which pieces are meant?', 'the shelf is a choice too');
    assert.equal(meaning(row(screws), returns).problem, 'Screws is a consumable. Only reusable items can go into check.');
    const full = drill({ availableQuantity: 0, activeCheckouts: [held(3)] });
    assert.equal(meaning(row(full), returns).problem, 'Drill is already in check at Returns.');
});

test('pieces in check: one entry for each place, released onto a shelf, and moved to another check place', () => {
    const item = drill({ availableQuantity: 7, activeCheckouts: [held(5), held(4), held(3)] });    // the newest first, as the status has them
    const back = meaning(row(item, 3), null);
    assert.deepEqual([back.text, back.problem, back.ask, back.record.id, back.record.checkedOutBy], ['Check finished. Usual place stays Shelf A', undefined, null, 3, 'In check: Returns']);
    assert.equal(meaning(row(item, 4), null).problem, 'Only 3 in check at Returns.');
    assert.equal(meaning(row(item), shelfB).text, 'Check finished. Usual place stays Shelf A');
    assert.equal(meaning(row(item), shelfB).canMoveAll, true);
    assert.equal(meaning(row(item, 1, { moveAll: true }), shelfB).text, 'Check finished. Usual place becomes Shelf B');
    assert.equal(meaning(row(drill({ location: null, activeCheckouts: [held(3)] })), shelfB).text, 'Check finished. Usual place becomes Shelf B');
    const mixed = drill({ activeCheckouts: [held(4), anna, held(3)] });
    assert.deepEqual([meaning(row(mixed), null).problem, meaning(row(mixed), null).ask.length], ['Which pieces are meant?', 2]);
    assert.equal(meaning(row(mixed, 1, { recordId: 4 }), null).record.id, 3, 'any record of the entry names it');
    assert.equal(meaning(row(mixed), null).ask[0].checkedOutAt, '2026-12-03T08:00:00Z', 'with the date of the oldest');
    const at = (id, checkedOutAt) => ({ ...held(3), id, checkedOutAt });
    const oldest = (...records) => meaning(row(drill({ activeCheckouts: records })), null).record.id;
    assert.equal(oldest(at(8, '2026-12-03T08:00:00.5Z'), at(9, '2026-12-03T08:00:00Z')), 9, 'by the time, not by the text or the id');
    assert.equal(oldest(at(9, '2026-12-03T08:00:00Z'), at(8, '2026-12-03T08:00:00Z')), 8, 'parts of one record: the first');
    const second = { place: { id: 10, name: 'Second', check: true } };
    assert.equal(meaning(row(item), second).question, true, 'in check and on the shelf: nothing is guessed');
    assert.equal(meaning(row(item, 1, { recordId: 3 }), second).text, 'Put into check');
    assert.equal(meaning(row(drill({ activeCheckouts: [held(3, 1, { id: null, name: null })] })), null).record.checkedOutBy, 'In check');
});

// A page with location-card.js, and elements with what the offer of the card uses of them
function cardPage() {
    const element = tag => ({ tag, attributes: {}, children: [], handlers: {}, disabled: false,
        get value() { return this.typed ?? this.attributes.value; }, set value(text) { this.typed = text; },
        setAttribute(name, value) { this.attributes[name] = value; }, appendChild(child) { this.children.push(child); },
        addEventListener(name, handler) { this.handlers[name] = handler; } });
    const page = { console, piecesFrom, noQuantity, navigator: { languages: ['en'] },
        document: { documentElement: { lang: 'en' }, createElement: element, createTextNode: text => ({ text, children: [], attributes: {} }) } };
    page.window = page;
    vm.createContext(page);
    for (const name of ['i18n.js', 'location-card.js', 'parts-card.js', 'scan-pieces.js', 'scan-machines.js', 'scan-list-core.js', 'write-off.js'])
        vm.runInContext(webText(`js/${name}`), page);
    return page;
}
const inside = (node, name) => name in node.attributes ? node : node.children.reduce((found, child) => found ?? inside(child, name), null);

test('which checkout is meant: each says what it belongs to of what is agreed with the client (#461), of an item and of a piece with a serial number', () => {
    const page = cardPage(), textOf = node => node.text ?? node.children.map(textOf).join('');
    vm.runInContext(webText('js/unit-card.js'), page);
    Object.assign(page, { fmtUtc: at => at.slice(0, 10), serviceNames: { one: 'Contract' } });
    const open = [{ ...anna, jobNumber: 'J1', service: { id: 3, name: 'SLA <b>' } }, ben], about = { id: 1, serialNumber: 'FXC', state: 'free', location: 'Shelf A', maybeOut: true, record: null, history: [], canBe: { there: true, records: [anna.id, ben.id], lost: false } };
    for (const [more, name] of [[{}, 'Anna'], [{ unit: about, serials: { active: 1, withoutNumber: 1, outWithout: 4 } }, 'This is the one from Anna']]) {
        const asked = page.scanListCore.meaning(row(drill({ activeCheckouts: open, ...more })), null), said = page.scanListCore.choices(asked, { btn: 'b' }).children.map(textOf);
        assert.ok(said.some(text => text.startsWith(name) && text.endsWith(' · J1 · Contract: SLA <b>')), said.join(' | '));
        assert.equal(said.filter(text => text.includes('Contract')).length, 1, 'one without an entry says nothing');
    }
});

test('the button of the card: a second tap after a lost answer is the same request, another quantity a new one', async () => {
    const page = cardPage(), sent = [], said = [];
    let answer = () => Promise.reject('No connection.');
    page.apiSend = (url, body) => { sent.push(JSON.parse(JSON.stringify({ url, ...body }))); return answer(); };
    const offer = page.checkOffer({ id: 9, name: 'Returns', check: true }, drill(), { move: 'btn' },
        { moved: message => said.push(`moved: ${message}`), failed: message => said.push(`failed: ${message}`) });
    const field = inside(offer, 'data-check-qty'), button = inside(offer, 'data-check');
    const tap = async () => { button.handlers.click(); assert.deepEqual([button.disabled, field.disabled], [true, true]); await new Promise(setImmediate); };
    const type = value => { field.value = value; field.handlers.change(); };
    await tap();
    assert.deepEqual([button.disabled, field.disabled], [false, false], 'it can be tapped again');
    await tap();
    type('3');
    await tap();
    type('99');
    assert.equal(field.value, '3', 'at most what the person has');
    for (const typed of ['', '0', '1.5']) { type(typed); button.handlers.click(); assert.deepEqual([said.pop(), field.value, button.disabled], ['failed: Enter the quantity as a whole number.', typed, false]); }
    type('99');
    answer = () => Promise.resolve({});
    await tap();
    assert.deepEqual(sent.map(({ url, locationId, check, rows }) => [url, locationId, check, rows.length, rows[0].quantity, rows[0].recordId]),
        [1, 1, 3, 3].map(quantity => ['/api/scan/move', 9, true, 1, quantity, 1]));
    const ids = sent.map(body => body.requestId);
    assert.equal(ids[1], ids[0]);
    assert.equal(new Set([ids[0], ids[2], ids[3]]).size, 3);
    assert.deepEqual(said, [...Array(3).fill('failed: No connection.'), 'moved: 3 items are in check at Returns.']);
});

test('the button, the message and the request for a check place; 0 is sent as it is', () => {
    const { scanListCore: core } = cardPage();
    assert.equal(buttonText([row(drill(), 2)], returns), 'Put 2 into check at Returns');
    assert.deepEqual([1, 2].map(n => core.doneText(n, returns)), ['1 item is in check at Returns.', '2 items are in check at Returns.']);
    const sent = core.request('x', [row(drill(), 2, { recordId: 0 }), row(drill())], returns, null);
    assert.deepEqual([sent.locationId, sent.check, sent.rows.map(r => [r.quantity, r.recordId])], [9, true, [[2, 0], [1, 1]]]);
});
