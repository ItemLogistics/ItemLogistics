// "Scan several" with machines (#11): what a row says it will do when its item has pieces in machines or the list goes into one, by the
// table that the server is held against as well (server/test/scan-machines.test.ts). Run with: node --test tests/scripts/*.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { plain, scanned, several, whole } from './scan-page.mjs';

// Each entry: the item (type: 1 reusable; shelf: how many are there; out: who has how many without a serial number, Bea hers with a kit; numbers:
// the row is not about one piece, but this many pieces with a serial number are there; piece: the row is about one piece
// with a serial number, where it is, whether it may be one of those out without one, whether the target is inside it, and how many others are on
// the shelf) and the quantity of the row; then for each target what the row says, or why it is held back (no), where its pieces come from ('?': the
// server knows) and the choices.
const page = { console, navigator: { languages: ['en'] }, document: { documentElement: { lang: 'en' } } };
page.window = page;
vm.createContext(page);
for (const name of ['i18n.js', 'location-card.js', 'parts-card.js', 'unit-card.js', 'scan-pieces.js', 'scan-machines.js', 'scan-list-core.js'])
    vm.runInContext(readFileSync(new URL(`../../server/wwwroot/js/${name}`, import.meta.url), 'utf8'), page);
const core = page.scanListCore, table = JSON.parse(readFileSync(new URL('../fixtures/scan-machines.json', import.meta.url), 'utf8'));

// The holders of the table. Tower and Laptop are in the house, PC and NAS are machines of the client Ada Miller: what is in these stays
const HOLDERS = {
    Tower: { installed: { unitId: 21, itemId: 91, machine: 'Tower (S/N T1)', in: [], state: 'free', location: 'Shelf A', stays: false } },
    Laptop: { installed: { unitId: 22, itemId: 92, machine: 'Laptop (S/N L1)', in: [], state: 'free', location: 'Shelf A', stays: false } },
    PC: { installed: { clientMachineId: 1, machine: 'PC (S/N P1)', in: [], state: 'out', holder: 'Ada Miller', client: { id: 4, name: 'Ada Miller' }, stays: true } },
    NAS: { installed: { clientMachineId: 2, machine: 'NAS (S/N N1)', in: [], state: 'out', holder: 'Ada Miller', client: { id: 4, name: 'Ada Miller' }, stays: true } },
    Returns: { check: { id: 9, name: 'Returns' } }, Sam: {}, Ben: {}, Bea: {}
};
const TARGETS = { machine: { machine: { unitId: 21, text: 'Tower (S/N T1)', itemId: 91, client: null } }, place: { place: { id: 2, name: 'Shelf B', check: false } },
    check: { place: { id: 9, name: 'Returns', check: true } }, person: { person: 'Kim', clientId: null }, none: null };
let ids = 100;
const record = (who, quantity, more = {}) => ({ id: ++ids, checkedOutBy: HOLDERS[who].installed ? HOLDERS[who].installed.machine : who, quantity, checkedOutAt: '2026-12-01T08:00:00Z', jobNumber: null, isLost: false, ...HOLDERS[who], ...more });
// The status of an item as the server answers it
function status({ type = 1, shelf, out = {}, piece = null, numbers = null }) {
    const active = Object.entries(out).map(([who, quantity]) => record(who, quantity)), without = active.reduce((sum, r) => sum + r.quantity, 0);
    const item = { id: 7, name: 'RAM', sku: 'RAM', itemType: type, location: 'Shelf A', activeCheckouts: active, lostCheckouts: [], outForMaintenanceCount: 0 };
    if (piece) {
        const unit = { id: 1, serialNumber: 'R1', state: 'free', location: 'Shelf A', ownLocation: false, maybeOut: !!piece.maybe, record: null, history: [] };
        if (piece.holds) unit.inside = [{ itemId: 90, name: 'Adapter', unitId: 20, quantity: 1, inside: [{ itemId: 91, name: 'Tower', unitId: 21, quantity: 1 }] }];
        if (piece.at === 'lost') Object.assign(unit, { state: 'lost', record: record('Sam', 1, { isLost: true }) });
        else if (piece.at !== 'shelf') {
            unit.record = record(piece.at, 1, { unit: { id: 1, serialNumber: 'R1' } });
            unit.state = unit.record.installed ? 'installed' : unit.record.check ? 'check' : 'out';
            active.push(unit.record);
        }
        item.unit = unit;
        const others = piece.others || 0;
        item.serials = { active: 1 + others, withoutNumber: Math.max(0, shelf - others - (unit.record ? 0 : 1)), outWithout: without };
    }
    if (numbers) {
        const { shelf: free = 0, ...held } = numbers;
        for (const [who, quantity] of Object.entries(held)) for (let i = 0; i < quantity; i++) active.push(record(who, 1, { unit: { id: ++ids, serialNumber: 'N' + ids } }));
        item.serials = { active: Object.values(numbers).reduce((sum, n) => sum + n, 0), withoutNumber: shelf - free, outWithout: without };
    }
    const checkedOutCount = active.reduce((sum, r) => sum + r.quantity, 0), sum = name => active.filter(r => r[name]).reduce((all, r) => all + r.quantity, 0);
    Object.assign(item, { quantity: shelf + checkedOutCount, availableQuantity: shelf, checkedOutCount });
    if (sum('check')) item.inCheck = sum('check');
    if (sum('installed')) item.installed = sum('installed');
    return item;
}
const row = (item, quantity = 1, more = {}) => ({ item, quantity, recordId: null, ...more });
const nameOf = r => r.id === 0 ? 'shelf' : r.installed ? r.installed.machine.split(' ')[0] : r.check ? 'Returns' : r.checkedOutBy;
const stateOf = entry => JSON.stringify(Object.fromEntries(Object.entries(entry).filter(([name]) => !(name in TARGETS))));

test('what every row says, by the table the server is held against', () => {
    for (const entry of table) for (const [name, target] of Object.entries(TARGETS)) {
        const item = status(entry), m = core.meaning(row(item, entry.quantity), target), says = entry[name], state = `${stateOf(entry)} to ${name}`;
        assert.equal(m.problem || m.text, says.no ?? says.says, state);
        assert.equal(m.ask ? m.ask.map(nameOf).join(' ') : undefined, says.ask, state);
        if (says.from) assert.equal(m.record ? nameOf(m.record) : '?', says.from, state);
        // A piece nobody was asked about: the server says whether it is from the shelf, as the page does not know what a kit took
        if (entry.piece && name === 'machine' && ['?', 'shelf'].includes(says.from)) assert.equal(core.request('r', [row(item)], target, null).rows[0].recordId, null, state);
        // Any of the choices is taken, and named in the request
        for (const choice of m.ask ?? []) {
            const chosen = row(item, 1, { recordId: choice.id }), then = core.meaning(chosen, target), sent = plain(core.request('r', [chosen], target, null)).rows[0];
            assert.deepEqual([then.record && then.record.id, sent.recordId], [choice.id, choice.id], `${state}, ${nameOf(choice)}`);
        }
    }
    for (const stays of [0, 1, 2]) for (const name of Object.keys(TARGETS))
        assert.ok(table.some(entry => !entry.piece && ['PC', 'NAS'].filter(who => entry.out?.[who]).length === stays && entry[name].says), `${stays} that stay, ${name}`);
});

test('a group: the records of one machine that are alike, its oldest names it; what comes back is another', () => {
    const at = (id, stays, more = {}) => record('PC', 1, { id, checkedOutAt: `2026-12-${10 + id}T08:00:00Z`, installed: { ...HOLDERS.PC.installed, stays }, ...more });
    const item = { ...status({ shelf: 0 }), activeCheckouts: [at(6, true, { unit: { id: 5, serialNumber: 'R5', removed: true } }), at(5, false), at(4, true, { unit: { id: 4, serialNumber: 'R4' } }), at(3, true), at(2, false), at(1, true)], installed: 6, quantity: 6 };
    assert.deepEqual(plain(core.groupsOf(item).map(g => [g.id, g.ids, g.quantity, g.checkedOutBy])), [[1, [6, 3, 1], 3, 'Installed in PC (S/N P1), with client Ada Miller'], [2, [5, 2], 2, 'Installed in PC (S/N P1), with client Ada Miller']]);
    // Not chosen: those that come back. A record of the others names its group, and no more than that has
    const back = core.meaning(row(item), null);
    assert.deepEqual([back.text, back.record.id, back.ask.length], ['Take out of PC (S/N P1)', 2, 2]);
    assert.equal(core.meaning(row(item, 1, { recordId: 3 }), null).record.id, 1);
    assert.equal(core.meaning(row(item, 4, { recordId: 3 }), null).problem, 'Only 3 installed in PC (S/N P1).');
    // A client's machine and one of the house with the same Id are two
    const twins = { ...item, activeCheckouts: [record('PC', 1), record('Laptop', 1, { installed: { ...HOLDERS.Laptop.installed, unitId: 1 } })] };
    assert.equal(core.groupsOf(twins).length, 2);
});

const T = TARGETS.machine;
test('the button, the message and the request of a list into a machine; every other request is as before', () => {
    const rows = [row(status({ shelf: 7, out: { Sam: 1 } }), 2), row(status({ shelf: 0, piece: { at: 'Laptop' } })), row(status({ type: 0, shelf: 5 }), 3)];
    assert.equal(core.buttonText(rows, T), 'Install 6 in Tower (S/N T1)');
    assert.deepEqual([1, 6].map(n => core.doneText(n, T)), ['1 part installed in Tower (S/N T1).', '6 parts installed in Tower (S/N T1).']);
    const sent = plain(core.request('r', rows, T, 'J-1')), nothing = { locationId: null, check: null, to: null, clientId: null };
    assert.deepEqual(sent, { requestId: 'r', rows: [{ itemId: 7, quantity: 2, recordId: 0, moveAll: false }, { itemId: 7, quantity: 1, recordId: rows[1].item.unit.record.id, moveAll: false, unitId: 1 },
        { itemId: 7, quantity: 3, recordId: null, moveAll: false }], ...nothing, jobNumber: 'J-1', intoUnitId: 21 });
    const clients = { machine: { clientMachineId: 1, text: 'PC (S/N P1)', itemId: null, client: { id: 4, name: 'Ada Miller' } } };
    const into = plain(core.request('r', rows, clients, null));
    assert.deepEqual([into.intoClientMachineId, 'intoUnitId' in into, into.clientId], [1, false, null]);
    for (const target of [null, TARGETS.place, TARGETS.check, TARGETS.person]) assert.deepEqual(Object.keys(core.request('r', rows.slice(0, 1), target, null)), ['requestId', 'rows', 'locationId', 'check', 'to', 'clientId', 'jobNumber']);
    assert.deepEqual([page.scanMachines.title(T.machine), page.scanMachines.title(clients.machine)], ['Tower (S/N T1)', 'PC (S/N P1) · Ada Miller']);
    // A piece that is the machine itself; one in a client's machine with the Id of the target
    const own = status({ shelf: 1, piece: { at: 'shelf' } });
    own.unit.id = 21;
    assert.equal(core.meaning(row(own), T).problem, 'RAM (S/N R1) cannot be installed in itself.');
    assert.equal(core.meaning(row(status({ shelf: 0, piece: { at: 'PC' } })), { machine: { unitId: 1, text: 'Hub (S/N H1)' } }).problem, 'RAM (S/N R1) cannot be installed in itself.');
    assert.equal(core.meaning(row(status({ shelf: 0, out: { PC: 1 } }), 1, { recordId: 0 }), { machine: { unitId: 1, text: 'Hub (S/N H1)' } }).question, true);
});

test('whether a free piece is on the shelf for certain: only by the numbers, as the page does not know what a kit took', () => {
    const maybe = (more = {}, unit = {}) => { const item = status({ shelf: 1, out: { Sam: 1 }, piece: { at: 'shelf', maybe: true, others: 1 } }); Object.assign(item.unit, unit); return Object.assign(item, more); };
    const says = item => core.meaning(row(item), T).text, OPEN = 'It was on the shelf or is the one from Sam';
    assert.equal(says(maybe()), OPEN);
    assert.equal(core.request('r', [row(maybe())], T, null).rows[0].recordId, null, 'the server says which');
    assert.equal(says(maybe({ outForMaintenanceCount: 1 })), 'From the shelf', 'one is in maintenance, so both can be there');
    assert.equal(says(maybe({}, { maybeOut: false })), OPEN, 'Sam may have it from a kit, which takes pieces by count');
    assert.equal(says(maybe({ lostCheckouts: [record('Ben', 1)] }, { maybeOut: false })), OPEN);
    assert.equal(says(maybe({ lostCheckouts: [record('Ben', 1, { unit: { id: 9, serialNumber: 'R9' } })] }, { maybeOut: true })), 'From the shelf', 'the other one is lost');
    // One of several: said to be from the shelf, as the server books it from there or asks. A piece that may be out since before it had its number: asked at once
    const two = { activeCheckouts: [record('Sam', 1), record('Ben', 1)] }, one = core.meaning(row(maybe(two, { maybeOut: false })), T);
    assert.deepEqual([one.text, one.problem, one.record, one.ask.length], ['From the shelf', null, null, 3]);
    assert.equal(core.meaning(row(maybe(two)), T).question, true);
    // Two free pieces in one list and only one there: neither is certain, whatever is in maintenance. One of them has been chosen: sent so
    const list = [1, 2].map(id => row(maybe({ outForMaintenanceCount: 1 }, { id, serialNumber: 'R' + id })));
    page.scanPieces.lower(list, T);
    assert.deepEqual(list.map(r => core.meaning(r, T).text), [OPEN, OPEN]);
    list[0].recordId = 0;
    assert.deepEqual(plain(core.request('r', list, T, null).rows.map(r => r.recordId)), [0, null]);
    list.pop();
    list[0].recordId = null;
    page.scanPieces.lower(list, T);
    assert.equal(core.meaning(list[0], T).text, 'From the shelf', 'alone there is room for it');
    assert.equal(says(maybe({}, { history: [{ checkedInAt: '2026-12-02T08:00:00Z' }] })), 'From the shelf', 'it came back since');
});

test('a row by SKU beside the pieces of its item: neither what stays with a client nor what is in the machine already counts', () => {
    const { lower } = page.scanPieces, both = (out, target, more = {}) => {
        const item = status({ shelf: 1, out, piece: { at: 'shelf' } }), { unit, ...sku } = item, rows = [row(sku, 1, more), row(item)];
        lower(rows, target);
        return rows[0].quantity;
    };
    assert.deepEqual([both({ Sam: 1 }, null), both({ Laptop: 1 }, null), both({ PC: 1 }, null), both({ PC: 1, Sam: 1 }, TARGETS.place)], [1, 1, 0, 1]);
    assert.deepEqual([both({ Tower: 1 }, T), both({ Laptop: 1 }, T), both({ PC: 1 }, T)], [0, 1, 0]);
    const sku = status({ shelf: 1, out: { PC: 1 }, piece: { at: 'shelf' } });
    const rows = [row({ ...sku, unit: undefined }, 1, { recordId: sku.activeCheckouts[0].id }), row(sku)];
    lower(rows, null);
    assert.equal(rows[0].quantity, 1, 'chosen: it is meant');
});

test('more of what a row says: all pieces move, whose machine a numbered piece may be in, and a number that was removed', () => {
    const { place } = TARGETS, all = core.meaning(row(status({ shelf: 2, out: { Laptop: 1 } }), 1, { moveAll: true }), place);
    assert.deepEqual([all.text, all.canMoveAll], ['Take out of Laptop (S/N L1). Usual place: Shelf B', true]);
    const asked = core.meaning(row(status({ shelf: 1, out: { PC: 1, Sam: 1, Returns: 1 }, piece: { at: 'shelf', maybe: true } })), null);
    assert.deepEqual(plain(asked.ask.map(choice => choice.label)), ['This is the one from PC (S/N P1)', 'This is the one from Sam', 'It was in check at Returns', 'It was on the shelf']);
    const removed = status({ shelf: 1, piece: { at: 'shelf' } });
    removed.unit.state = 'removed';
    for (const target of Object.values(TARGETS)) assert.deepEqual([core.meaning(row(removed), target).problem, core.meaning(row(removed), target).kind], ['S/N R1 was removed from this item.', 'refused']);
});

// The page itself. Nothing on it makes a machine the target yet, so a booking kept on the device does
const store = () => { const items = new Map(); return { getItem: key => items.get(key) ?? null, setItem: (key, value) => { items.set(key, String(value)); }, removeItem: key => { items.delete(key); }, get length() { return items.size; }, key: i => [...items.keys()][i] ?? null }; };
function reopened(answers) {
    const device = store(), item = status({ shelf: 7, out: { Laptop: 1 } }), sent = [], target = { machine: { ...T.machine, client: { id: 4, name: 'Ada Miller' } } }, rows = [row(item, 2, { recordId: 0, moveAll: false })];
    const opened = whole({ RAM: item, 'PC-1': { machine: { id: 1, name: 'Office PC', number: 'PC-1' } }, LOC00002: { id: 2, name: 'Shelf B', contents: [] } }, { statuses: () => item, keep: 'it-scan-open-1-a', more: {
        localStorage: device, unitState: () => '', apiFetch: (url, options) => { sent.push([url, options.body ? JSON.parse(options.body) : null]); return answers.shift()(); }, throwIfFailed: r => r, noConnection: () => 'No connection.' } });
    const kept = () => JSON.parse(device.getItem('it-scan-open-1-a'));
    device.setItem('it-scan-open-1-a', JSON.stringify([{ at: Date.now(), n: 2, target, body: opened.page.scanListCore.request('list-1', rows, target, null), rows }]));
    opened.scans.start();
    return { ...opened, sent, kept, next: () => new Promise(resolve => setTimeout(resolve, 5)) };
}
const json = (body, status = 200) => () => Promise.resolve({ ok: status === 200, status, json: () => Promise.resolve(body), text: () => Promise.resolve(JSON.stringify(body)) });
const shown = (t, text) => t.box.children.some(el => !el.classes.has('d-none') && el.textContent === text);

test('an open booking into a machine is kept, sent again as it was, and discarded', async () => {
    const t = reopened([() => Promise.reject('No answer.'), json({ rows: 1, kitsBack: [] })]), was = t.kept();
    assert.equal(shown(t, 'Tower (S/N T1) · Ada Miller'), true, 'the machine is where the list goes');
    assert.equal(t.button('send').textContent, 'Send again');
    t.click('send'); await t.next();
    assert.deepEqual(t.kept(), was, 'without an answer it stays');
    t.click('send'); await t.next();
    assert.deepEqual(t.sent.map(([url, body]) => [url, body.requestId, body.intoUnitId, body.rows[0].recordId]), Array(2).fill(['/api/scan/move', 'list-1', 21, 0]));
    assert.deepEqual([t.kept(), t.messages.at(-1), t.rows()], [null, '2 parts installed in Tower (S/N T1).', []]);
    assert.equal(shown(t, 'Tower (S/N T1) · Ada Miller'), false, 'the next list goes elsewhere');

    const d = reopened([json({ booked: false, result: null }), json({ row: 0, error: 'Only 7 available. Cannot check out 8.' }, 400)]);
    d.click('discard'); await d.next();
    assert.deepEqual([d.kept(), d.messages.at(-1), d.sent[0][0]], [null, 'Not saved. The list can be changed again.', '/api/scan/move/list-1']);
    // The machine is still where it goes: another scan is one more part, and 0 stays the answer to where they come from
    d.scans.code('RAM'); await d.scans.settled();
    assert.match(d.rows()[0], /^RAM.*From the shelf/);
    assert.equal(d.button('send').textContent, 'Install 3 in Tower (S/N T1)');
    d.click('send'); await d.next();
    assert.deepEqual([d.sent[1][1].rows[0].quantity, d.sent[1][1].rows[0].recordId, d.sent[1][1].intoUnitId, d.sent[1][1].requestId === 'list-1'], [3, 0, 21, false]);
    assert.match(d.rows()[0], /Only 7 available\. Cannot check out 8\./);
    // A shelf scanned then is where it goes, and what is on the shelf is still meant
    d.scans.code('LOC00002'); await d.scans.settled();
    assert.equal(shown(d, 'Shelf B'), true);
    assert.match(d.rows()[0], /Moves all 7/);
    d.click('unplace');
    assert.match(d.rows()[0], /Only 1 installed in Laptop \(S\/N L1\)\./, 'without a place the shelf is no choice, so the one that comes back is meant');
});

test("the number of a client's machine is no row: said with what to do, and the picker goes", async () => {
    const t = reopened([json({ booked: false, result: null })]);
    t.click('discard'); await t.next();
    const rows = t.rows().length;
    t.scans.code('PC-1'); await t.scans.settled();
    assert.equal(t.messages.at(-1), "Office PC (S/N PC-1) is a client's machine and cannot be in the list. To see what is inside, tap “One at a time” and scan it again.");
    assert.deepEqual([t.rows().length, t.played.at(-1), t.alertBox.className, t.cleared], [rows, 'bad', 'alert-warning', [t.messages.length]]);
    // Its first key came slowly, with the cursor in a field: the server knows this number too, and the key leaves the field
    for (const [field, was] of [[t.job, 'J-7'], [t.who, '']]) {
        field.value = was;
        t.messages.length = 0;
        t.type(field, scanned('PC-1', [60])); await t.scans.settled();
        assert.match(t.messages.join(), /^Office PC \(S\/N PC-1\) is a client's machine/);
        assert.deepEqual([field.value, t.rows().length], [was, rows]);
    }
});

test("the camera knows the number of a client's machine: the maker's code beside it is no lost box", async () => {
    const EAN = '4006381333931', { scans, alertBox } = several({ answers: { 'PC-1': Promise.resolve({ machine: { id: 1, name: 'Office PC', number: 'PC-1' } }), [EAN]: Promise.resolve([]) } });
    scans.camera('PC-1', ['PC-1']);
    scans.camera(EAN, [EAN, 'PC-1'], undefined, 'ean_13');
    await scans.settled();
    assert.match(alertBox.textContent, new RegExp(`${EAN}: Unknown maker's code, not counted\\.`));
    assert.doesNotMatch(alertBox.textContent, /No item found/);
});
