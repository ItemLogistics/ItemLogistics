// The list of "Scan several" while it is for the scan view Check In (#462): which answer a row has, back in stock or into check, the check place, whoever is
// picked meanwhile, and a mixed list that was kept on the device. scan-list.js, scan-sending.js, scan-several.js with a page as in scan-page.mjs; its
// chooser: scan-view-switch.test.mjs, and in the real page tests/e2e/t-scan-views-in.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { plain, whole } from './scan-page.mjs';

const store = () => { const items = new Map(); return { getItem: key => items.get(key) ?? null, setItem: (key, value) => { items.set(key, String(value)); }, removeItem: key => { items.delete(key); }, get length() { return items.size; }, key: i => [...items.keys()][i] ?? null }; };
const json = (body, status = 200) => () => Promise.resolve({ ok: status === 200, status, json: () => Promise.resolve(body), text: () => Promise.resolve(JSON.stringify(body)) });
const lent = (id, name, quantity = 3) => ({ id, name, sku: name, itemType: 1, quantity: 9, availableQuantity: 9 - quantity, location: 'Shelf A', activeCheckouts: quantity ? [{ id: id * 10, checkedOutBy: 'Sam', quantity, checkedOutAt: '2026-12-03T08:00:00Z', jobNumber: null }] : [] });
const [A, B, C, D] = ['A', 'B', 'C', 'D'].map((name, i) => lent(i + 1, name)), KEPT = 'it-scan-open-1-a', MILLER = { id: 4, displayName: 'Miller', number: 'K-4' };
const bench = { place: { id: 9, name: 'Workbench', check: true } }, other = { place: { id: 8, name: 'Bench 2', check: true } };

/** start: where an empty list goes, by the setting and the check places */
function opened({ start = () => bench, answers = [], device = store(), views = true, statuses = () => null } = {}) {
    const sent = [], outdated = [];
    const p = whole({ 'K-4': MILLER }, { statuses, keep: KEPT, views, more: {
        localStorage: device, unitState: () => '', apiFetch: (url, options) => { sent.push(options.body ? JSON.parse(options.body) : null); return answers.shift()(); }, throwIfFailed: r => r, noConnection: () => 'No connection.',
        ...views && { scanSwitch: () => ({ start, outdated: () => outdated.push(1), drawn() {}, isHeld: () => false, unfit: () => false, done: text => text, booked() {}, failed() {}, listed() {}, holds: () => '', scanned() {} }) } } }), { list } = p.scans;
    const all = el => [el, ...el.children.flatMap(all)], checks = () => all(p.box).filter(el => el.attributes['data-act'] === 'check').map(el => el.attributes['aria-pressed'] === 'true').reverse();
    return { ...p, list, sent, outdated, device, checks, kept: () => JSON.parse(device.getItem(KEPT) ?? 'null'), says: () => p.button('send').textContent, isOff: () => p.button('send').disabled, next: () => new Promise(resolve => setTimeout(resolve, 5)) };
}
/** Opens Check In in it and scans these items. */
const scanned = (options, ...items) => { const t = opened(options); t.list.begin('in'); items.forEach(item => t.list.add(item)); return t; };

test('a list of Check In has none of the fields of "Where to", and gets them back', () => {
    const t = opened(), has = el => t.box.children.some(child => child === el || child.children.includes(el));
    assert.ok(has(t.who) && has(t.job));
    t.list.begin('in');
    assert.deepEqual([has(t.who), has(t.job), t.list.target()], [false, false, bench]);
    t.list.begin('out');
    assert.ok(has(t.who) && has(t.job));
    assert.equal(t.list.target(), null, 'the check place does not go along');
    t.list.begin('in'); t.list.begin(null);
    assert.deepEqual([has(t.who), t.list.target()], [true, null]);
});

test('nothing chosen: the first choice counts for the rows that are there, later ones only for later rows', () => {
    const t = scanned({}, A, B);
    assert.deepEqual([t.says(), t.isOff(), t.checks()], ['Choose where the items go', true, [false, false]]);
    t.list.answer(true);
    assert.deepEqual([t.says(), t.isOff(), t.list.answered()], ['2 back in stock', false, true]);
    t.list.answer(false);
    assert.equal(t.says(), '2 back in stock');
    t.list.add(C);
    assert.deepEqual([t.says(), t.checks()], ['2 back in stock, 1 to check at Workbench', [false, false, true]]);
    // Its own switch changes only that row
    t.click('check', 0);
    assert.deepEqual([t.says(), t.checks()], ['1 back in stock, 2 to check at Workbench', [true, false, true]]);
    t.click('check', 0); t.click('check', 2);
    assert.deepEqual([t.says(), t.checks()], ['3 back in stock', [false, false, false]]);
    // Scanned again it counts one more and keeps its answer, whatever is chosen by now
    t.list.add(A);
    assert.deepEqual([t.says(), t.list.size()], ['4 back in stock', 3]);
});

test('what the setting says is no choice yet: the label of a check place after three scans takes all three', () => {
    const stock = () => ({ ...bench, toStock: true }), t = scanned({ start: stock }, A, B, C);
    assert.deepEqual([t.says(), t.isOff(), t.list.answered()], ['3 back in stock', false, null]);
    t.list.aim({ ...other, toStock: true }); t.list.answer(false);
    assert.equal(t.says(), '3 to check at Bench 2');
    // After a press on "Back in stock" they stay
    const pressed = scanned({ start: stock }, A, B, C);
    pressed.list.answer(true); pressed.list.aim({ ...other, toStock: true }); pressed.list.answer(false); pressed.list.add(D);
    assert.equal(pressed.says(), '3 back in stock, 1 to check at Bench 2');
    // The other way round
    const check = scanned({ start: () => ({ ...bench, toStock: false }) }, A);
    assert.equal(check.says(), '1 to check at Workbench');
    check.click('check', 0);
    assert.equal(check.says(), '1 back in stock');
});

test('a row can need a check before a place is known; without any place there is no switch', () => {
    const t = scanned({ start: () => ({}) }, A);
    t.list.answer(false);
    assert.deepEqual([t.says(), t.isOff(), t.list.isChecking()], ['Choose where the items go', true, true]);
    t.list.aim(bench);
    assert.deepEqual([t.says(), t.isOff()], ['1 to check at Workbench', false]);
    // The last place is gone: a row that needs a check is not put back into stock behind anybody's back
    t.list.aim(null);
    assert.deepEqual([t.isOff(), t.checks()], [true, [true]]);
    t.click('check', 0);
    assert.deepEqual([t.says(), t.isOff(), t.checks()], ['1 back in stock', false, []]);
    const none = scanned({ start: () => null }, A, B);
    assert.deepEqual([none.says(), none.isOff(), none.checks()], ['2 back in stock', false, []]);
});

test('emptied and brought back a list keeps its answers; a choice made in between counts for what had none', () => {
    const t = scanned({}, A, B);
    t.click('check', 1);
    t.click('clear'); t.list.answer(true); t.click('undo');
    assert.deepEqual([t.says(), t.checks()], ['1 back in stock, 1 to check at Workbench', [false, true]]);
});

test('whoever is picked does not get into it, before, meanwhile or after', async () => {
    const t = opened({ answers: [json({ rows: 1, kitsBack: [] })] });
    t.list.setClient(MILLER);
    t.job.value = 'J-1'; t.list.begin('in'); t.list.setClient(MILLER);
    assert.deepEqual(t.list.target(), bench);
    t.list.add(A); t.list.answer(true); t.list.setClient(MILLER);
    assert.equal(t.says(), '1 back in stock');
    t.click('send'); await t.next();
    assert.deepEqual(t.sent[0], { ...t.sent[0], view: 'in', to: null, clientId: null, jobNumber: null, locationId: null, check: null });
    assert.deepEqual(t.sent[0].rows, [{ itemId: 1, quantity: 1, recordId: 10, moveAll: false }]);
    assert.deepEqual([t.list.size(), t.list.target(), t.list.answered()], [0, bench, null], 'the next list begins as the setting says');
    t.list.begin('out'); t.list.setClient(MILLER);
    assert.equal(t.list.target().clientId, 4);
});

test('a mixed list without an answer keeps what each row is, also after a reload, and both numbers are said', async () => {
    const device = store(), t = scanned({ device, answers: [() => Promise.reject('No answer.')] }, A, A, B);
    t.list.answer(true); t.click('check', 1); t.click('send'); await t.next();
    const [kept] = t.kept();
    assert.deepEqual(kept.body.rows.map(row => row.toStock ?? null), [true, null]);
    assert.deepEqual([kept.body.locationId, kept.rows.map(row => row.toStock)], [9, [true, false]]);
    const again = opened({ device, answers: [json({ rows: 2, kitsBack: [] })] });
    again.scans.start();
    assert.deepEqual([again.list.view(), again.list.size(), again.checks(), again.says()], ['in', 2, [false, true], 'Send again']);
    again.list.answer(false); again.list.aim(other);
    assert.deepEqual([again.checks(), plain(again.list.target()).place.id], [[false, true], 9], 'nothing in it changes while it is open');
    again.click('send'); await again.next();
    assert.deepEqual(again.sent, [kept.body]);
    assert.equal(again.messages.at(-1), '2 back in stock, 1 to check at Workbench.');
    assert.deepEqual([again.kept(), again.list.size(), again.list.view()], [null, 0, 'in']);
});

test('on a page without the views such a list is sent or discarded, and leaves nothing behind', async () => {
    const device = store(), t = scanned({ device, answers: [() => Promise.reject('No answer.')] }, A);
    t.list.answer(false); t.click('send'); await t.next();
    const off = opened({ device, views: false, statuses: () => A, answers: [json({ booked: false, result: null })] });
    off.scans.start();
    assert.equal(off.list.view(), 'in');
    off.click('discard'); await off.next();
    assert.deepEqual([off.list.locked(), off.says()], ['', '1 to check at Workbench']);
    off.click('clear'); off.list.add(A);
    assert.deepEqual([off.list.view(), off.list.target(), off.says()], [null, null, 'Return 1'], 'the next list is the one for everything, and its check place is gone');
});

test('refused as a whole it asks what is there now; for one row it does not, and the others stay', async () => {
    const t = scanned({ statuses: id => id === 1 ? lent(1, 'A', 0) : B, answers: [json({ row: null, error: "'Workbench' is no longer a check place." }, 400), json({ row: 0, error: 'This checkout of A is no longer open.' }, 400)] }, A, B);
    t.list.answer(false); t.click('send'); await t.next();
    assert.deepEqual([t.outdated.length, t.list.size(), t.isOff()], [1, 2, false]);
    t.click('send'); await t.next();
    assert.deepEqual([t.outdated.length, t.list.size()], [1, 2]);
    assert.match(t.messages.at(-1), /no longer open/);
    assert.notEqual(t.sent[0].requestId, t.sent[1].requestId);
    assert.ok(t.isOff(), 'nobody has it any more');
    t.click('remove', 0);
    assert.deepEqual([t.says(), t.isOff()], ['1 to check at Workbench', false]);
});
