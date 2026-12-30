// Pieces with a serial number in "Scan several" (#10): what a row about a piece will do, a row by SKU beside such pieces,
// and the list with both. Run with: node --test tests/scripts/*.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { plain, whole } from './scan-page.mjs';
import { webText } from './script-page.mjs';

const page = { console, navigator: { languages: ['en'] }, document: { documentElement: { lang: 'en' } } };
page.window = page;
vm.createContext(page);
for (const name of ['i18n.js', 'location-card.js', 'scan-pieces.js', 'scan-machines.js', 'scan-list-core.js'])
    vm.runInContext(webText(`js/${name}`), page);
const { meaning, request, buttonText, count } = page.scanListCore, { same, title, lower } = page.scanPieces;

const returns = { place: { id: 9, name: 'Returns', check: true } }, second = { place: { id: 10, name: 'Second', check: true } };
const shelfA = { place: { id: 1, name: 'Shelf A' } }, shelfB = { place: { id: 2, name: 'Shelf B' } }, kim = { person: 'Kim', clientId: null };
const out = (id, checkedOutBy, more = {}) => ({ id, checkedOutBy, quantity: 1, checkedOutAt: `2026-12-${10 + id}T08:00:00Z`, jobNumber: null, ...more });
const inCheck = (id, more = {}) => out(id, 'In check: x', { check: { id: 9, name: 'Returns' }, ...more });
const drill = (more = {}) => ({ id: 7, name: 'Drill', sku: 'DRL', itemType: 1, quantity: 5, availableQuantity: 5, location: 'Shelf A', activeCheckouts: [], serials: { active: 3, withoutNumber: 2, outWithout: 0 }, ...more });
const piece = (unit = {}, item = {}) => drill({ unit: { id: 1, serialNumber: 'FXC', state: 'free', location: 'Shelf A', ownLocation: false, maybeOut: false, record: null, history: [], ...unit }, ...item });
const row = (item, quantity = 1, more = {}) => ({ item, quantity, recordId: null, ...more });
const says = (item, target, more) => { const m = meaning(row(item, 1, more), target); return m.problem || m.text; };
const refusedFor = (item, texts) => [kim, null, shelfB, returns].forEach((target, i) => assert.equal(says(item, target), Array.isArray(texts) ? texts[i] : texts));

test('a free piece: to a person, into check, onto a shelf for it alone; nowhere to go is a question', () => {
    refusedFor(piece(), ['Check out to Kim', 'Not checked out. Scan a shelf or enter who gets it.', 'Moves 1 piece', 'From the shelf into check']);
    assert.equal(meaning(row(piece()), null).question, true);
    assert.equal(says(piece(), shelfA), 'Drill (S/N FXC) is already here.');
    assert.equal(says(piece({ location: 'Shelf B', ownLocation: true }), shelfA), 'Moves 1 piece', 'its own place counts, not that of the item');
    // All were taken by count, or are in maintenance
    const none = outWithout => piece({}, { availableQuantity: 0, serials: { active: 3, withoutNumber: 0, outWithout } });
    assert.equal(says(none(2), kim), 'S/N FXC cannot be handed out: nothing of Drill is available. Return the piece first.');
    for (const target of [kim, returns]) assert.equal(says(none(0), target), 'S/N FXC cannot be handed out: nothing of Drill is available.');
    assert.equal(says(none(0), shelfB), 'Moves 1 piece');
});

test('a piece that is out, in check, lost or removed', () => {
    const lent = piece({ state: 'out', record: out(1, 'Anna') });
    refusedFor(lent, ['S/N FXC is already checked out to Anna.', 'Return from Anna', 'Return from Anna. Usual place becomes Shelf B', 'Return from Anna, then into check']);
    assert.equal(says(lent, shelfA), 'Return from Anna');
    const held = piece({ state: 'check', record: inCheck(1) });
    refusedFor(held, ['S/N FXC is in check. Release it first.', 'Check finished. Usual place stays Shelf A', 'Check finished. Usual place becomes Shelf B', 'Drill (S/N FXC) is already in check at Returns.']);
    assert.equal(says(held, second), 'Put into check');
    assert.equal(says(piece({ state: 'check', location: null, record: inCheck(1) }), null), 'OK, back to stock');
    refusedFor(piece({ state: 'lost', record: out(1, 'Anna', { isLost: true }) }), 'S/N FXC is marked as lost. Mark it as found first.');
    refusedFor(piece({ state: 'removed', location: null }, { serials: undefined }), 'S/N FXC was removed from this item.');
});

test('others are out without a number: asked only if the piece may be one of them, else it was on the shelf', () => {
    const others = [inCheck(3), inCheck(2), out(1, 'Anna', { quantity: 2 })], item = { activeCheckouts: others, serials: { active: 3, withoutNumber: 1, outWithout: 4 } };
    const may = (records, there = true) => ({ maybeOut: true, canBe: { there, records, lost: false } });
    const asked = meaning(row(piece(may([1, 2, 3]), item)), shelfB);
    assert.deepEqual([asked.problem, asked.question, asked.record], ['Some pieces of Drill are out without a serial number. Choose where S/N FXC was.', true, null]);
    assert.deepEqual(plain(asked.ask.map(g => [g.id, g.label, g.quantity])), [[2, 'It was in check at Returns', 1], [1, 'This is the one from Anna', 1], [0, 'It was on the shelf', 1]]);
    const chosen = (recordId, target = shelfB) => says(piece(may([1, 2, 3]), item), target, { recordId });
    assert.deepEqual([chosen(1), chosen(2), chosen(3), chosen(0)], ['Return from Anna. Usual place becomes Shelf B', ...Array(2).fill('Check finished. Usual place becomes Shelf B'), 'Moves 1 piece']);
    assert.deepEqual([chosen(1, returns), chosen(2, returns), chosen(0, returns)], ['Return from Anna, then into check', 'Drill (S/N FXC) is already in check at Returns.', 'From the shelf into check']);
    // Not in question: the shelf is chosen, the others stay as buttons
    const sure = meaning(row(piece({}, item)), returns);
    assert.deepEqual([sure.text, sure.record.id, sure.ask.length], ['From the shelf into check', 0, 3]);
    // The only place is taken, of several it asks
    const gone = records => meaning(row(piece(may(records.map(r => r.id), false), { availableQuantity: 0, activeCheckouts: records, serials: { active: 3, withoutNumber: 0, outWithout: 2 } })), null);
    assert.deepEqual([gone([out(1, 'Anna')]).text, gone([out(1, 'Anna')]).ask, gone([out(1, 'Anna'), out(2, 'Ben')]).question], ['Return from Anna', null, true]);
    // Ben's is about a piece whose number was removed: like one without (openGroups in server/src/stock/groups.ts)
    const old = [out(2, 'Ben', { unit: { id: 9, serialNumber: 'OLD', removed: true } })], drills = { activeCheckouts: old, serials: { active: 3, withoutNumber: 1, outWithout: 1 } };
    assert.deepEqual([says(drill(drills), shelfB), says(drill(drills), null)], ['Return from Ben. Usual place stays Shelf A', 'Return from Ben']);
    assert.deepEqual(plain(meaning(row(piece(may([2]), drills)), null).ask.map(g => g.id)), [2, 0]);
    // One that came back since the loan began is not that one; a checkout of another piece is never a choice
    const back = meaning(row(piece({ ...may([4]), history: [{ checkedInAt: '2026-12-12T08:00:00Z' }] }, { ...item, activeCheckouts: [out(4, 'Ben'), out(1, 'Anna'), out(5, 'Cem', { unit: { id: 2, serialNumber: 'B' } })] })), null);
    assert.deepEqual(plain(back.ask.map(g => g.id)), [4, 0]);
});

test('a row by SKU: only what has no number, on the shelf and out; else it asks for the serial number', () => {
    const numbered = [out(2, 'Ben', { unit: { id: 2, serialNumber: 'B' } }), inCheck(3, { unit: { id: 3, serialNumber: 'C' } })];
    const item = (withoutNumber, more = {}) => drill({ availableQuantity: 3, activeCheckouts: numbered, serials: { active: 3, withoutNumber, outWithout: 0 }, ...more });
    const EVERY = 'Every available piece of Drill has a serial number. Scan the serial number.', ONLY = 'Only pieces of Drill with a serial number are out. Scan the serial number.';
    refusedFor(item(0), [EVERY, ONLY, ONLY, EVERY]);
    refusedFor(item(1), ['Check out to Kim', 'Not checked out. Scan a shelf or enter who gets it.', 'Moves all 5', 'From the shelf into check']);
    for (const target of [kim, returns]) assert.equal(meaning(row(item(1), 2), target).problem, 'Only 1 available without a serial number. Scan the serial numbers of the others.');
    assert.equal(meaning(row(item(1), 4), kim).problem, 'Only 3 available. Cannot check out 4.');
    assert.equal(says(item(0, { activeCheckouts: [], availableQuantity: 5 }), shelfB), 'Moves all 5', 'nothing is out: the place of the item');
    assert.equal(buttonText([row(item(0))], kim), 'Scan the serial number');
    assert.equal(buttonText([row(item(1))], kim), 'Check out 1 to Kim');
    // Anna's have no number: she is the only one meant, and in check at one place only those without a number are one entry
    const mixed = item(0, { activeCheckouts: [inCheck(5), ...numbered, inCheck(4)] });
    const back = meaning(row(mixed, 2), null);
    assert.deepEqual([back.text, back.problem, back.ask, back.record.id, back.record.quantity], ['Check finished. Usual place stays Shelf A', undefined, null, 4, 2]);
    assert.equal(says(mixed, returns), 'Drill is already in check at Returns.');
    assert.equal(says(mixed, second), 'Put into check');
});

test('the request: unitId only for a piece, 0 for the shelf when it was chosen, and nothing new for any other row', () => {
    const others = { activeCheckouts: [out(1, 'Anna')] };
    const rows = [row(piece({}, others), 1, { recordId: 0 }), row(piece({ id: 2, state: 'out', record: out(8, 'Ben') })), row(drill(others), 1), row({ id: 8, name: 'Screws', itemType: 0, quantity: 9, location: null }, 3)];
    assert.deepEqual(plain(request('r', rows, shelfB, null).rows), [{ itemId: 7, quantity: 1, recordId: 0, moveAll: false, unitId: 1 }, { itemId: 7, quantity: 1, recordId: 8, moveAll: false, unitId: 2 },
        { itemId: 7, quantity: 1, recordId: 1, moveAll: false }, { itemId: 8, quantity: 1, recordId: null, moveAll: false }]);
    for (const target of [shelfB, returns]) assert.equal(request('r', [row(piece({}, others))], target, null).rows[0].recordId, null, 'nobody chose it, so the server says where it was');
    assert.deepEqual(plain(request('r', rows.slice(0, 1), kim, null).rows), [{ itemId: 7, quantity: 1, recordId: null, moveAll: false, unitId: 1 }]);
    assert.equal(title(piece()), 'Drill (S/N FXC)');
    assert.deepEqual([same(row(piece()), piece()), same(row(piece()), piece({ id: 2 })), same(row(piece()), drill()), same(row(drill()), drill())], [true, false, false, true]);
});

test('a row by SKU is lowered by the pieces in the list as far as it is short, and gets it back', () => {
    const item = drill({ serials: { active: 3, withoutNumber: 1, outWithout: 1 } }), rows = [row(item, 4), row(piece()), row(piece({ id: 2 })), row(piece({ id: 3 }, { id: 99 }))];
    const after = target => { lower(rows, target); return [rows[0].quantity, rows[0].less]; };
    assert.deepEqual([after(null), after(null), after(kim), after(shelfB)], [[2, 2], [2, 2], [2, 2], [2, 2]]);
    rows[0].quantity = 0; rows[0].less = 3;
    assert.deepEqual([after(null), after(kim)], [[2, 1], [1, 2]]);
    rows.splice(1, 2);    // the pieces are taken out of the list again
    assert.deepEqual(after(kim), [3, 0]);
    const plainRow = row({ id: 7, itemType: 1, availableQuantity: 1 }, 5);
    lower([plainRow, row(piece())], kim);
    assert.deepEqual(plainRow, { item: plainRow.item, quantity: 5, recordId: null }, 'an item without numbers is left as it is');
    assert.equal(count([{ ...row(item, 0), less: 1 }, row(piece())], shelfB), 1);
});

// A row that is only a line under its pieces asks for nothing: it once kept the button off, as its own piece had not been scanned
test('a box with both labels comes back, or goes anywhere else, wherever its piece is and whatever else is out', () => {
    const machine = { machine: { key: 'c1', text: 'Server 1', clientItemId: 1 } }, lent = { state: 'out', record: out(1, 'Anna') };
    const buttons = [[null, 'Return 1'], [shelfB, 'Put 1 on Shelf B'], [returns, 'Put 1 into check at Returns']];
    for (const [where, item, unit] of [
        ['none on the shelf', { availableQuantity: 0, activeCheckouts: [out(1, 'Anna', { unit: { id: 1, serialNumber: 'FXC' } })], serials: { active: 1, withoutNumber: 0, outWithout: 0 } }, lent],
        ['others with a number on the shelf', { availableQuantity: 2, activeCheckouts: [out(1, 'Anna', { unit: { id: 1, serialNumber: 'FXC' } })], serials: { active: 3, withoutNumber: 0, outWithout: 0 } }, lent],
        ['its piece in check', { availableQuantity: 0, activeCheckouts: [inCheck(1, { unit: { id: 1, serialNumber: 'FXC' } })], serials: { active: 1, withoutNumber: 0, outWithout: 0 } }, { state: 'check', record: inCheck(1) }]
    ]) for (const isFirst of [true, false]) for (const [target, text] of buttons) {
        if (unit.state === 'check' && target === returns) continue;    // it is there already, and says so
        const rows = [row(drill(item)), row(piece(unit, item))];
        if (!isFirst) rows.reverse();
        lower(rows, target);
        const label = rows.find(r => !r.item.unit);
        assert.deepEqual([label.quantity, label.less], [0, 1], where);
        assert.deepEqual([rows.map(r => meaning(r, target).problem || '').join(''), buttonText(rows, target)], ['', text], `${where}, ${JSON.stringify(target)}`);
        // A second label is a second box, and still waits for its number
        const more = [row(drill(item), 2), row(piece(unit, item))];
        lower(more, target);
        assert.ok(meaning(more[0], target).problem || meaning(more[0], target).kind === 'move', `${where}: a second label is not forgotten`);
    }
    // What is in check at that place already is not what the label means; what is in check elsewhere can be
    const both = { availableQuantity: 0, activeCheckouts: [out(1, 'Anna', { unit: { id: 1, serialNumber: 'FXC' } }), inCheck(2)], serials: { active: 1, withoutNumber: 0, outWithout: 1 } };
    for (const [target, quantity, text] of [[returns, 0, 'Put 1 into check at Returns'], [second, 1, 'Put 2 into check at Second'], [null, 1, 'Return 2'], [shelfB, 1, 'Put 2 on Shelf B']]) {
        const list = [row(drill(both)), row(piece(lent, both))];
        lower(list, target);
        assert.deepEqual([list[0].quantity, buttonText(list, target), list.some(r => meaning(r, target).problem)], [quantity, text, false], JSON.stringify(target));
    }
    const rows = [row(drill({ availableQuantity: 1, serials: { active: 1, withoutNumber: 0, outWithout: 0 } })), row(piece({}, { availableQuantity: 1, serials: { active: 1, withoutNumber: 0, outWithout: 0 } }))];
    lower(rows, machine);
    assert.equal(rows[0].quantity, 0);
    assert.ok(!meaning(rows[0], machine).problem, 'into a machine');
});

// The list itself: DRL is the label of the item, FXC and B are stickers of its pieces
const box = (withoutNumber = 0, outWithout = 0, more = {}) => {
    const item = { availableQuantity: 5, serials: { active: 3, withoutNumber, outWithout }, ...more };
    return { DRL: drill(item), FXC: piece({}, item), B: piece({ id: 2, serialNumber: 'B' }, item), 'K-1': { id: 5, displayName: 'Muster GmbH' }, LOC00002: { id: 2, name: 'Shelf B', contents: [] } };
};
const scan = async (t, ...codes) => { for (const code of codes) t.scans.code(code); await t.scans.settled(); };
const shown = t => t.rows().map(text => text.replace(/×.*|−\+$/, '').replace(/^(\w+)S\/N (\w+) · DRL · Shelf A.*/, '$1 $2'));

test('a box with both labels: SKU, serial number, then the client; the client first; the serial number first', async () => {
    for (const codes of [['DRL', 'FXC', 'K-1'], ['K-1', 'DRL', 'FXC'], ['FXC', 'DRL', 'K-1'], ['K-1', 'FXC', 'DRL']]) {
        const t = whole(box());
        await scan(t, ...codes);
        assert.deepEqual(shown(t).sort(), ['Drill FXC', 'Drill: Less by 1: in the list by serial number.'], codes.join());
        assert.equal(t.button('send').disabled, false);
        assert.ok(t.button('send').textContent.includes('Check out 1 to Muster GmbH'));
    }
    // Two were out without a number, so only the client makes it short
    const t = whole(box(0, 2));
    await scan(t, 'DRL', 'FXC');
    assert.deepEqual(shown(t).map(text => text.slice(0, 9)), ['Drill FXC', 'DrillDRL ']);
    await scan(t, 'K-1');
    assert.deepEqual(shown(t), ['Drill FXC', 'Drill: Less by 1: in the list by serial number.']);
    // The piece goes from the list: the scan of the SKU is there again and asks for its number
    t.click('remove', 1);
    assert.equal(t.rows().length, 1);
    assert.ok(t.rows()[0].includes('Every available piece of Drill has a serial number.'));
    assert.deepEqual([t.button('send').disabled, t.button('send').textContent], [true, 'Scan the serial number']);
});

test('two boxes: the second SKU waits for its serial number, and each one scanned takes one off', async () => {
    const t = whole(box());
    await scan(t, 'K-1', 'DRL', 'FXC', 'DRL');
    assert.equal(t.button('send').textContent, 'Scan the serial number');
    assert.ok(t.rows()[0].includes('Less by 1: in the list by serial number.'), t.rows()[0]);
    await scan(t, 'B');
    assert.deepEqual(shown(t), ['Drill B', 'Drill: Less by 2: in the list by serial number.', 'Drill FXC']);
    assert.ok(t.button('send').textContent.includes('Check out 2 to Muster GmbH'));
});

// A quantity typed into row i
const type = (t, i, value) => t.box.listeners.change.forEach(listener => listener({ target: { value, matches: s => s === '[data-qty]', hasAttribute: () => false, closest: () => ({ dataset: { i } }) } }));

test('a quantity set by hand is what counts: nothing taken off before is given back', async () => {
    const five = async () => { const t = whole(box(3)); await scan(t, ...Array(5).fill('DRL'), 'FXC', 'B', 'K-1'); return t; };
    const sends = (t, n, less) => { assert.ok(t.button('send').textContent.includes(`Check out ${n} to Muster GmbH`), t.button('send').textContent); assert.equal(t.rows().some(text => text.includes('Less by')), less); };
    const t = await five();
    sends(t, 5, true);
    t.click('minus', 0);
    sends(t, 4, false);
    t.click('minus', 0);
    sends(t, 3, false);
    // More than there are: the pieces in the list are among them
    t.click('plus', 0); t.click('plus', 0); t.click('plus', 0);
    sends(t, 5, true);
    for (const [value, n, less] of [['1', 3, false], ['3', 5, false], ['4', 5, true], ['2', 4, false]]) { type(t, 0, value); sends(t, n, less); }
    // Typed and not confirmed: taken by the next scan, and by a new "Where to"
    const typed = await five(), core = typed.page.scanListCore, row = { quantity: 3, less: 2 };
    core.setQuantity(row, '3');
    assert.deepEqual(row, { quantity: 3, less: 2, typed: null }, 'left as it is');
    core.setQuantity(row, '1');
    assert.deepEqual(row, { quantity: 1, less: 0, typed: null });
    type(typed, 0, '1');
    await scan(typed, 'DRL');
    sends(typed, 4, false);
    // No number: nothing can be sent until there is one, typed or from a button
    const none = await five(), state = () => [none.button('send').disabled, none.rows().filter(text => text.includes('Enter the quantity as a whole number.')).length];
    for (const put of [() => type(none, 0, '2'), () => none.click('minus', 0), () => none.click('plus', 0)]) {
        type(none, 0, ''); assert.deepEqual(state(), [true, 1]);
        put(); assert.deepEqual(state(), [false, 0]);
    }
    // Its only piece is then in the list by serial number: the row is a line without a field and holds nothing up. Without that piece it asks again
    const line = whole(box(0));
    await scan(line, 'K-1', 'DRL');
    type(line, 0, '');
    await scan(line, 'FXC');
    assert.ok(line.rows().some(text => text.includes('Drill: Less by 1: in the list by serial number.')), line.rows().join('|'));
    assert.deepEqual([line.button('send').textContent.includes('Check out 1 to Muster GmbH'), line.button('send').disabled], [true, false]);
    line.click('remove', 1);
    assert.deepEqual([line.button('send').disabled, line.rows().filter(text => text.includes('Enter the quantity as a whole number.')).length], [true, 1]);
});

// The camera and the list together: [ms since the picture before, codes of the picture], each read four times, or what is done between
async function filmed(withoutNumber, where, ...takes) {
    const clock = { now: 1e12 }, t = whole(box(withoutNumber), { more: { Date: { now: () => clock.now, parse: Date.parse } } });
    vm.runInContext(webText('js/barcode-scanner.js'), t.page);
    const seen = t.page.BarcodeScanner.sightings();
    await scan(t, where);
    for (const step of takes) {
        if (typeof step === 'function') { await step(t); continue; }
        const [after, texts, times = 4] = step;
        for (let i = 0; i < times; i++) {
            clock.now += i ? 100 : after;
            seen.seen(texts, clock.now).forEach(text => t.scans.camera(text, seen.beside(text), seen.near(), 'code_128', seen.counted(seen.beside(text))));
            await t.scans.settled();
        }
    }
    return [shown(t).map(text => text.slice(0, 9)), t.button('send').textContent.trim()];
}
test('the camera reads both labels of a box: the list has only the piece, and keeps the label of another box', async () => {
    const OUT = n => `Check out ${n} to Muster GmbH`;
    for (const takes of [[[100, ['DRL', 'FXC']]], [[100, ['DRL']], [100, ['FXC']]], [[100, ['FXC']], [100, ['DRL']]]])
        assert.deepEqual(await filmed(3, 'K-1', ...takes), [['Drill FXC'], OUT(1)]);
    assert.deepEqual(await filmed(3, 'K-1', [100, ['DRL']], [1500, ['DRL']], [100, ['FXC']]), [['Drill FXC', 'DrillDRL '], OUT(2)]);
    // Onto a shelf a scan of the label adds nothing, so nothing is taken back but the scan itself
    assert.deepEqual(await filmed(3, 'LOC00002', [100, ['DRL']], [1500, ['DRL']], [100, ['FXC']]), [['Drill FXC', 'DrillDRL '], 'Put 2 on Shelf B']);
    assert.deepEqual(await filmed(3, 'LOC00002', [100, ['DRL']], [100, ['FXC']]), [['Drill FXC'], 'Put 1 on Shelf B']);
    // What a scan added counts, not what the row did before: two boxes for a shelf, then the third one for a client
    const toClient = async t => { t.click('unplace'); await scan(t, 'K-1'); };
    assert.deepEqual(await filmed(6, 'LOC00002', [100, ['DRL']], [1500, ['DRL']], toClient, [1500, ['DRL']], [100, ['FXC']]), [['Drill FXC', 'DrillDRL '], OUT(2)]);
    assert.deepEqual(await filmed(6, 'LOC00002', [100, ['DRL']], [1500, ['DRL']], async t => { await toClient(t); type(t, 0, '2'); }, [1500, ['DRL']], [100, ['FXC']]), [['Drill FXC', 'DrillDRL '], OUT(3)]);
    // The first of two boxes for a shelf turns out to be the piece: the other one keeps the row
    assert.deepEqual(await filmed(6, 'LOC00002', [100, ['DRL']], [100, ['FXC']], [1500, ['DRL']]), [['DrillDRL ', 'Drill FXC'], 'Put 2 on Shelf B']);
});

test('the same serial number again: shown and named, and counted once', async () => {
    const t = whole(box());
    await scan(t, 'FXC', 'B', 'FXC');
    assert.deepEqual(shown(t), ['Drill FXC', 'Drill B']);
    assert.deepEqual([t.messages.at(-1), t.played], ['S/N FXC is already in the list.', ['ok', 'ok', 'ok']]);
    assert.equal(t.button('remove').attributes['aria-label'], 'Remove Drill (S/N FXC) from the list');
    await scan(t, 'NONE', 'FXC');
    assert.ok(t.alertBox.textContent.includes('NONE: No item found.') && t.alertBox.textContent.includes('S/N FXC is already in the list.'), t.alertBox.textContent);
});

test('an open booking with a piece is discarded: its status is read with the piece, and the next request still has its unitId', async () => {
    const kept = new Map(), sent = [];
    const localStorage = { getItem: key => kept.get(key) ?? null, setItem: (key, value) => kept.set(key, value), removeItem: key => kept.delete(key), get length() { return kept.size; }, key: i => [...kept.keys()][i] ?? null };
    let answer = () => Promise.reject('No answer.');
    for (const gone of [false, true]) {
        sent.length = 0;
        answer = () => Promise.reject('No answer.');
        const known = box(), t = whole(known, { statuses: (id, unit) => gone ? null : unit ? known.FXC : known.DRL, more: { localStorage, encodeURIComponent, noConnection: () => 'No network.',
            throwIfFailed: r => r, apiFetch: (url, options) => { if (!options.body) return Promise.resolve({ ok: true, json: async () => ({ booked: false }) }); sent.push(JSON.parse(options.body)); return answer(); } } });
        await scan(t, 'K-1', 'FXC', 'DRL');
        t.click('send');
        await new Promise(resolve => setTimeout(resolve, 20));
        assert.equal(t.button('send').textContent, 'Send again');
        assert.deepEqual(sent[0].rows, [{ itemId: 7, quantity: 1, recordId: null, moveAll: false, unitId: 1 }], 'only the piece');
        t.asked.length = 0;
        t.click('discard');
        await new Promise(resolve => setTimeout(resolve, 20));
        assert.deepEqual(plain(t.asked), [[7, 1]]);
        answer = async () => ({ ok: true, json: async () => ({ rows: 1, kitsBack: [] }) });
        t.click('send');
        await new Promise(resolve => setTimeout(resolve, 20));
        assert.deepEqual(sent[1].rows, sent[0].rows, gone ? 'an empty answer: it is still the piece' : 'read again');
        assert.notEqual(sent[1].requestId, sent[0].requestId);
        assert.equal(t.rows().length, 0);
    }
});
