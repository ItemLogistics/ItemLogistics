// Booking in the item window (server/browser/inventory-book.ts, client-pick.js): the Enter of a scanner, the same booking sent
// twice, two bookings one after the other, the count of a kit. Run with: node --test tests/scripts/*.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { ITEM_WINDOW, load } from './script-page.mjs';

const WINDOW = ['site.js', 'scan-keys.js', ...ITEM_WINDOW];
const later = () => new Promise(done => setImmediate(done));

// A window with the keys typed into one element of it; press() says whether the page may go on with the key
function typing(tag, type = 'text', alertId, isOwn = false) {
    let listen, now = 5000; const hints = [], page = load(WINDOW);
    page.showAlert = (id, text) => { assert.equal(id, alertId ?? 'modal-alert'); hints.push(text); }; const client = { value: '' };
    page.holdScans({ addEventListener: (name, work) => { listen = work; } }, alertId);
    const at = { id: 'it', type, value: '1', matches: selector => tag === (selector.startsWith('input:not') ? 'input' : 'button'),
        form: { querySelector: selector => (!at.isBorrower ? null : selector === '[role=combobox]' ? at : client) },
        hasAttribute: name => isOwn && name === 'data-own-scans', setAttribute() {}, removeAttribute() {} };
    const press = (key, wait, more = {}) => {
        let goesOn = true; now += wait;
        listen({ key, target: at, timeStamp: now, preventDefault: () => { goesOn = false; }, ...more });
        if (goesOn && key.length === 1 && tag === 'input') at.value += key;
        return goesOn;
    };
    return { at, client, hints, press, scan: (code, gap, enters = 1) => { [...code].forEach((key, i) => press(key, i ? gap : 1000)); return Array.from({ length: enters }, () => press('Enter', gap)); } };
}

test('the Enter of a scanner books nothing: in a field and on a button, fast, slow, with a short code, or sent twice', () => {
    for (const [tag, type] of [['input', 'text'], ['input', 'number'], ['button', 'submit']])
        for (const [code, gap] of [['4006381', 10], ['4006381', 60], ['4006381', 120], ['42', 10], ['7', 40]])
            assert.deepEqual(typing(tag, type).scan(code, gap, 2), [false, false], `${tag} ${type}, ${code} with ${gap} ms`);
    const number = typing('input', 'number'); number.scan('3705', 10);
    assert.deepEqual([number.at.value, number.hints], ['1', []], 'the number is what it was');
    assert.equal(typing('button').press(' ', 1000), true, 'a space alone presses the button');
    const button = typing('button'); button.press('A', 1000); assert.equal(button.press(' ', 10), false, 'one in a code does not');
});

test('a person books with Enter; right after typing the window asks for a second one; a key held down books once', () => {
    const { press, hints } = typing('input');
    press('3', 1000); assert.equal(press('Enter', 400), true);
    assert.equal(press('Enter', 500, { repeat: true }), false, 'held down');
    press('3', 1000); assert.equal(press('Enter', 150), false); assert.deepEqual(hints, ['Press Enter again to book.']);
    assert.equal(press('Enter', 400), true);
    const button = typing('button'); assert.deepEqual([button.press('Enter', 1000), button.press('Enter', 150)], [true, true], 'pressed twice: only the booking knows whether it is the same');
});

test('a field that takes scans itself gets every space, and an Enter right after typing says that it waits', () => {
    const own = typing('input', 'text', undefined, true); own.at.form = null; own.at.value = '';
    for (const [i, key] of [...'Office 2024 Pro'].entries()) assert.equal(own.press(key, i ? 120 : 1000), true, `key ${i}`);
    assert.equal(own.at.value, 'Office 2024 Pro');
    assert.deepEqual([own.press('Enter', 150), own.hints], [false, ['Press Enter again.']]);
    assert.equal(own.press('Enter', 400), true);
});

test('an Enter held back says so, also on a button and in the field of a client already chosen', () => {
    const held = (tag, type, change = () => {}, alertId) => {
        const w = typing(tag, type, alertId); change(w);
        w.press('n', 1000); assert.equal(w.press('Tab', 100), true); assert.equal(w.press('Enter', 150), false);
        w.press('Enter', 50, { repeat: true }); return w.hints.join();
    };
    assert.equal(held('input', 'text'), 'Press Enter again to book.');
    assert.equal(held('button', 'submit'), 'Press Enter again to book.');
    assert.equal(held('button', 'button'), 'Press Enter again.', 'Check In, Refill');
    assert.equal(held('button', 'submit', w => { w.at.form = null; }), 'Press Enter again.');
    assert.equal(held('input', 'text', w => { w.at.form = null; }), '', 'an Enter that does nothing there');
    assert.equal(held('input', 'text', w => { w.at.isBorrower = true; }), '', 'this one looks for the client');
    assert.equal(held('input', 'text', w => { w.at.isBorrower = true; w.client.value = '3'; }), 'Press Enter again to book.');
    for (const [type, hint] of [['submit', 'Press Enter again to book.'], ['button', 'Press Enter again.']]) assert.equal(held('button', type, undefined, 'kit-recon-alert'), hint, 'in the count of a kit');
});

// The window of item 5 with the real scripts and a clock of its own. Each answer comes after `delay` ms. press() clicks a button at a
// place, or runs what it does without a click (as Enter in a form); it says whether the click got through. Each press finds a new
// element with the markup of the button, as the form of a kit is made anew after a booking.
function desk(delay) {
    const page = load([...WINDOW, 'item-kits.js', 'item-maintenance.js']), els = {}, on = [], sent = [], due = []; let now = 5000, alert = '';
    const el = page.document.getElementById = id => els[id] ??= { value: id.endsWith('-qty') ? '1' : '', validity: { badInput: false }, closest: () => null, dataset: {}, hidden: new Set(['d-none']), focus() {},
        get classList() { return { add: n => this.hidden.add(n), remove: n => this.hidden.delete(n), toggle: (n, isOn) => { if (isOn) this.hidden.add(n); else this.hidden.delete(n); }, contains: n => this.hidden.has(n) }; } };
    Object.assign(page, { performance: { now: () => now }, navigator: { onLine: true }, showToast() {}, flashStat() {},
        showAlert: (id, text, type) => { alert = `${type}: ${text}`; el(id).hidden.clear(); }, clearAlert: id => { alert = ''; el(id).hidden.add('d-none'); } });
    const wait = () => new Promise(done => due.push([now + delay, done]));
    page.refreshModal = wait;
    let answer = () => [200, {}];
    page.fetch = async (url, options) => {
        const path = url.split('/inventory/')[1], body = options?.body && JSON.parse(options.body); if (body) sent.push([path, body]);
        const [status, json] = answer(path, body); await wait(); return new Response(JSON.stringify(json), { status });
    };
    page.document.addEventListener = (name, work) => on.push([name, work]); page.holdDoubleClicks?.(); page.plus = () => {}; page.confirm = () => true;
    const tell = (name, event) => { for (const [of, work] of on) if (of === name) work(event); };
    vm.runInContext('_currentItemId = 5; _currentItemData = { id: 5, name: "Drill", quantity: 9 }', page);
    page.usedFor = () => page.client ?? null;    // the client chosen for a consumable (client-pick.js)
    vm.runInContext('_forClient = { get: () => usedFor(), expired: () => !!window.isReleased, touch() {}, release() {} }', page);
    const at = async time => {
        const calm = async () => { for (let i = 0; i < 6; i++) await later(); };
        for (await calm(); due.length && Math.min(...due.map(d => d[0])) <= 5000 + time; await calm()) { due.sort((a, b) => a[0] - b[0]); now = due[0][0]; due.shift()[1](); }
        now = 5000 + time;
    };
    const type = values => { for (const [id, value] of Object.entries(values)) { el(id).value = value; tell('input', { target: { id } }); } };
    const press = (work, { button = work.name ?? work, x = 100, y = 100, detail = 1, late = 0 } = {}) => {
        let goesOn = true;
        tell('click', { timeStamp: now - late, detail, clientX: x, clientY: y, target: { closest: () => ({ outerHTML: String(button) }) }, preventDefault() {}, stopImmediatePropagation() { goesOn = false; } });
        if (goesOn) page[work.name ?? work]();
        return goesOn;
    };
    return { page, el, at, type, press, sent, answers: f => { answer = f; }, said: () => alert,
        // The timers of the page on this clock, and a key that types something
        later: page => { page.setTimeout = (work, ms) => { due.push([now + ms, work]); }; }, key: c => tell('keydown', { key: c }) };
}
const FORM = { 'co-by': 'Ada', 'adjust-qty': '5', 'kit-co-by': 'Ada', 'maint-qty': '1' };
const BOOKINGS = [['handleCheckOut', 'success: Checked out successfully.'], ['handleConsume', ''], ['handleRestock', ''], ['handleKitCheckout', 'success: Kit checked out.'],
    ['handleKitCheckin', 'success: Kit checked in.', 'handleKitCheckin(7)'], ['handleKitLost', 'success: Kit marked as lost.', 'handleKitLost(7)'], ['handleCheckIn', 'success: Checked in successfully.', 'handleCheckIn(7)'],
    ['handleMaintenanceOut', 'success: Sent out for maintenance.'], ['handleMaintenanceReturn', 'success: Returned from maintenance.']];

test('pressed twice it is booked once, however fast the answer comes, and nothing takes the place of its result', async () => {
    for (const [name, result, call = `${name}()`] of BOOKINGS)
        for (const delay of [10, 80, 300, 3000])
            for (const [gap, detail] of [[120, 0], [120, 1], [500, 1], [120, null], [480, null]]) {    // by Enter, by mouse, and without the page knowing how
                const { page, el, at, type, press, sent, said } = desk(delay), run = () => vm.runInContext(call, page); page.run = run;
                const book = () => (detail === null ? run() : press('run', { detail }));
                type(FORM); book(); await at(gap); book(); await at(20000);
                assert.equal(sent.length, 1, `${name}, answer after ${delay} ms, again after ${gap} ms`);
                assert.equal(el('co-client-err').hidden.has('d-none'), true, 'no error about the emptied form');
                if (detail !== 0 || result) assert.equal(said(), result, `${name}, ${delay} ms, ${gap} ms`);
            }
});

test('two clicks count by when they were pressed, not by when a busy page got to them', async () => {
    for (const [late, gap, lateAgain, count] of [[300, 600, 0, 2], [0, 620, 500, 1], [300, 420, 300, 1]]) {    // gap: between the two times the page got to them
        const { at, press, sent } = desk(10); press('handleConsume', { late }); await at(gap); press('handleConsume', { late: lateAgain, x: 300 }); await at(9000);
        assert.equal(sent.length, count, `${late} ms late, again after ${gap} ms, ${lateAgain} ms late`);
    }
});

test('a return offers to be undone, with the note from before it; one that was refused does not, nor that of a piece of a kit', async () => {
    const RECORD = { id: 7, inventoryItemId: 5, checkedInAt: '2026-01-02T03:04:05.678Z', notes: 'kept' };
    for (const [call, typed, notes, check] of [['handleCheckIn(7)', '', 'kept', false], ['handleCheckIn(7, true)', ' torn ', 'before', true]]) for (const isLate of [false, true]) {
        const { page, at, type, press, answers, said } = desk(80), offers = [], toasts = [];
        Object.assign(page, { offerUndo: (offer, isSaid) => offers.push([offer, isSaid]), showToast: text => toasts.push(text), run: () => vm.runInContext(call, page) });
        vm.runInContext('_currentItemData.activeCheckouts = [{ id: 7, notes: "before" }]', page);
        answers(() => [200, RECORD]); type({ 'ci-notes-7': typed }); press('run'); if (isLate) vm.runInContext('_currentItemId = 6', page); await at(1000);
        assert.deepEqual(JSON.parse(JSON.stringify(offers)), [[{ recordId: 7, itemId: 5, checkedInAt: RECORD.checkedInAt, notes, name: 'Drill', check }, !isLate]], `${call} ${isLate}`);
        assert.deepEqual([toasts, said()], [[], isLate ? '' : `success: ${check ? 'Back in stock.' : 'Checked in successfully.'}`], 'said once');
    }
    const piece = desk(80), named = []; Object.assign(piece.page, { offerUndo: offer => named.push(offer.name), run: () => vm.runInContext('handleCheckIn(7)', piece.page) });
    piece.answers(() => [200, { ...RECORD, unit: { id: 3, serialNumber: 'FXC' } }]); piece.press('run'); await piece.at(1000); assert.deepEqual(named, ['Drill (S/N FXC)'], 'its number once');
    const part = desk(80), none = []; Object.assign(part.page, { offerUndo: offer => none.push(offer), run: () => vm.runInContext('handleCheckIn(7)', part.page) });
    part.answers(() => [200, { ...RECORD, kitCheckoutId: 3 }]); part.press('run'); await part.at(1000); assert.deepEqual([none, part.said()], [[], 'success: Checked in successfully.']);
    const { page, at, press, answers, said } = desk(80), offers = []; page.offerUndo = offer => offers.push(offer); page.run = () => vm.runInContext('handleCheckIn(7)', page);
    answers(() => [400, 'no']); press('run'); await at(1000); assert.deepEqual([offers.length, said().startsWith('success')], [0, false]);
});

test('a note beside a record is used up by its booking, as another record of the place can have ended; a refused one stays', async () => {
    for (const [call, field] of [['handleCheckIn(7, true)', 'ci-notes-7'], ['handleMarkLost(7)', 'ci-notes-7'], ['handleMarkFound(7)', 'found-notes-7'], ['handleWriteOff(7, 1)', 'found-notes-7']])
        for (const [status, left] of [[200, ''], [400, 'cable replaced']]) {
            const { page, el, at, type, press, sent, answers } = desk(80); Object.assign(page, { offerUndo() {}, run: () => vm.runInContext(call, page) });
            answers(() => [status, status === 200 ? { id: 8 } : 'no']); type({ [field]: 'cable replaced' }); press('run'); await at(1000);
            assert.deepEqual([sent[0][1].notes, el(field).value], ['cable replaced', left], `${call} ${status}`);
        }
});

test('an Enter pressed twice on a booking without a message of its own says that it was booked once', async () => {
    for (const name of ['handleConsume', 'handleRestock']) for (const delay of [10, 80, 300, 3000]) {
        const { at, press, type, said, sent } = desk(delay); type({ 'adjust-qty': '5' });
        press(name, { detail: 0 }); await at(120); press(name, { detail: 0 }); await at(delay + 200);
        assert.deepEqual([sent.length, said()], [1, 'success: Booked once: the second Enter does not count.'], `${name} ${delay}`);
        await at(9000); press(name, { detail: 0 }); await at(19000); assert.deepEqual([sent.length, said()], [2, ''], 'a later one is a booking of its own');
    }
});

test('what can be booked only once is booked once until the item was read again, also by another button of the same record', async () => {
    const BUSY = 'info: The booking before is still on its way. This one was not sent: try again after the answer.';
    const once = [['handleCheckIn(7)', 'checkin', 'Checked in successfully.'], ['handleMarkLost(7)', 'lost', 'Marked as lost.'], ['handleMarkFound(7)', 'found', 'Marked as found.'], ['handleWriteOff(7, 1)', 'writeoff', 'Written off.'],
        ['handleKitLost(7)', 'kit/lost', 'Kit marked as lost.'], ['handleMaintenanceOut()', 'maintenance/out', 'Sent out for maintenance.'], ['handleMaintenanceReturn()', 'maintenance/return', 'Returned from maintenance.'],
        ['handleKitCheckin(7)', 'kit/checkin', 'Kit checked in.', 3000]];    // this one first asks whether to count
    for (const [call, path, done, asks = 0] of once) {
        const { page, at, press, sent, said } = desk(3000), run = other => { page.run = () => vm.runInContext(other, page); press('run', { button: other, x: other === call ? 100 : 300 }); };
        run(call); await at(asks + 1000); if (!asks) { run(call); assert.equal(said(), BUSY, `${call}, on its way`); }
        await at(3600); run(call); await at(asks + 3700);
        assert.deepEqual([sent.map(s => s[0]).join(), said()], [path, `success: ${done}`], `${call}, answered, and the item is still being read`);
        if (/^handle(Check|Mark|Write)/.test(call)) for (const [other] of once.slice(0, 4)) { run(other); await at(4900); }
        if (path.startsWith('kit/')) { run('handleKitLost(7)'); await at(asks + 4900); }
        assert.equal(sent.length, 1, `${call}, then another button of the record`);
        await at(20000); run(call); await at(30000); assert.equal(sent.length, 2, `${call}, after that it is free`);
    }
});

test('"Mark Lost" asks first, for an item and for a kit: nothing is booked without a yes', async () => {
    for (const [call, path] of [['handleMarkLost(7)', 'lost'], ['handleKitLost(7)', 'kit/lost']]) {
        const { page, at, press, sent, said } = desk(10), asked = []; let answer = false;
        page.confirm = text => { asked.push(text); return answer; }; page.run = () => vm.runInContext(call, page);
        press('run'); await at(1000); assert.deepEqual([asked, sent.length, said()], [['Mark this item as lost?'], 0, ''], call);
        answer = true; press('run'); await at(2000); assert.deepEqual([asked.length, sent.map(s => s[0])], [2, [path]], call);
    }
});

test('two bookings wanted are two: later, after typing or by another button; the second click never lands on what is there now', async () => {
    const { at, type, press, sent } = desk(10), names = () => sent.map(([path, { quantity, checkedOutBy }]) => `${path} ${checkedOutBy ?? quantity}`).join();
    press('handleConsume'); await at(520); press('handleConsume'); await at(600);
    assert.equal(names(), 'consume 1,consume 1', 'the next click half a second later');
    press('handleRestock', { x: 300 }); await at(700); press('handleConsume'); await at(800);
    assert.equal(names(), 'consume 1,consume 1,restock 1,consume 1', 'one button after the other');
    type({ 'co-by': 'Ada' }); press('handleCheckOut', { x: 500 }); await at(900); type({ 'co-by': 'Ben' }); press('handleCheckOut', { x: 500 }); await at(1000);
    assert.ok(names().endsWith('checkout Ada,checkout Ben'), names());
    const n = sent.length; press('handleRestock', { x: 300 }); await at(1050); press('plus', { x: 200 }); await at(1100); press('handleRestock', { x: 300 }); await at(1200);
    assert.equal(sent.length, n + 2, 'a button that books nothing in between');
    press('handleCheckOut', { x: 500 }); await at(1300);
    assert.equal(press('handleConsume', { button: 'the row below', x: 505, y: 96 }), false, 'moved under the pointer');
    assert.equal(press('handleConsume', { button: 'the row below', y: 300 }), true, 'pressed on purpose');
});

test('while a booking is on its way another one is not sent, which the window says, and what was typed for it stays', async () => {
    const waits = 'info: The booking before is still on its way. This one was not sent: try again after the answer.', open = 'What is in the form now is not booked yet. The booking before: {0}';
    for (const [book, field, path] of [['handleCheckOut', 'co-by', 'checkout'], ['handleKitCheckout', 'kit-co-by', 'kit/checkout'], ['handleConsume', 'adjust-qty', 'consume']])
        for (const status of [200, 409]) {
            const { el, at, type, press, sent, said, answers } = desk(3000); answers(() => [status, status === 200 ? {} : { error: 'Refused.' }]);
            type({ [field]: '3' }); press(book); await at(1000); type({ [field]: '4' }); press(book);
            assert.deepEqual([sent.length, said()], [1, waits], book);
            await at(3500); assert.deepEqual([el(field).value, said()], ['4', `${status === 200 ? 'info' : 'danger'}: ${open}`], `${book} ${status}`);
            press(book); await at(9000); assert.deepEqual(sent.map(s => s[0]), [path, path]);
            assert.equal(el(field).value, status === 200 ? (field === 'adjust-qty' ? '1' : '') : '4', 'emptied by its own answer only');
        }
    // Pressed again without a change, or by the other button of the same form: it stays as well
    for (const [first, second, field, message] of [['handleConsume', 'handleRestock', 'adjust-qty', 'Changes saved.'], ['handleConsume', 'handleConsume', 'adjust-qty', 'Changes saved.'], ['handleCheckOut', 'handleCheckOut', 'co-by'], ['handleKitCheckout', 'handleKitCheckout', 'kit-co-by']]) {
        const { page, el, at, type, press, sent, said } = desk(3000); page.t = (text, ...values) => values.reduce((all, value, i) => all.replace(`{${i}}`, value), text);
        type(FORM); press(first); await at(1000); press(second, { x: first === second ? 100 : 300 }); assert.deepEqual([sent.length, said()], [1, waits]);
        await at(3500); assert.deepEqual([el(field).value, said()], [FORM[field], 'info: ' + open.replace('{0}', message ?? (first === 'handleCheckOut' ? 'Checked out successfully.' : 'Kit checked out.'))], `${first}, ${second}`);
        press(second, { x: 300 }); await at(9000); assert.deepEqual([sent.length, el(field).value], [2, field === 'adjust-qty' ? '1' : '']);
    }
    const { at, type, press, sent, said } = desk(3000);
    type(FORM); press('handleConsume'); await at(1000); press('handleRestock', { x: 300 }); assert.deepEqual([sent.length, said()], [1, waits], 'both read the same form');
    await at(9000); press('handleMaintenanceOut', { x: 500 }); await at(10000); press('handleMaintenanceOut', { x: 500 }); assert.deepEqual([sent.length, said()], [2, waits]);
    await at(12500); press('handleMaintenanceOut', { x: 500 }); assert.deepEqual([sent.length, said()], [2, 'success: Sent out for maintenance.'], 'done, and the item is still being read');
});

test('a client the page puts in while the booking is on its way is not the next booking', async () => {
    for (const [book, by, id, done] of [['handleCheckOut', 'co-by', 'co-client-id', 'Checked out successfully.'], ['handleKitCheckout', 'kit-co-by', 'kit-co-client-id', 'Kit checked out.']]) {
        const { el, at, type, press, sent, said } = desk(3000);
        type({ [by]: 'A-100' }); press(book); await at(1000); el(by).value = 'Ada Lovelace'; el(id).value = '3';    // client-pick.js, choose()
        type({ 'maint-notes': 'loose cable', 'ci-notes-7': 'one scratch' });    // typed, but not for this booking
        await at(3500); assert.deepEqual([el(by).value, el(id).value, said(), sent.length], ['', '', `success: ${done}`, 1]);
        assert.equal(el('maint-notes').value, 'loose cable');
    }
});

test('signed out while the next borrower is typed: the message keeps its way back in', async () => {
    const { page, el, at, type, press, said } = desk(3000), fetch = page.fetch; page.fetch = async (...call) => { await fetch(...call); return new Response('', { status: 401 }); };
    type({ 'co-by': 'Ada' }); press('handleCheckOut'); await at(1000); type({ 'co-by': 'Ben' }); await at(3500);
    assert.deepEqual([el('co-by').value, said()], ['Ben', 'danger: You have been signed out. Nothing was saved.']);    // fillAlert adds the link to exactly this
});

test('a kit that is short asks, and going on with what is there books what was asked for', async () => {
    const { el, at, type, press, sent, said, answers } = desk(80);
    answers((path, body) => [200, body.allowPartialFallback ? {} : { needsConfirmation: true, allowPartial: true, shortages: [] }]);
    type({ 'kit-co-by': 'Ada', 'kit-co-qty': '9' }); press('handleKitCheckout'); await at(100);
    type({ 'kit-co-by': 'Ben' }); el('kit-partial-go').onclick(); await at(1000);
    assert.deepEqual(sent.map(([, body]) => [body.checkedOutBy, body.allowPartialFallback]), [['Ada', undefined], ['Ada', true]]);
    assert.deepEqual([el('kit-co-by').value, said()], ['Ben', 'info: What is in the form now is not booked yet. The booking before: {0}']);
});

test('a client the page puts in while a kit that is short asks is not the next booking either', async () => {
    const { page, el, at, type, press, sent, said, answers } = desk(80);
    answers((path, body) => [200, body.allowPartialFallback ? {} : { needsConfirmation: true, allowPartial: true, shortages: [] }]);
    type({ 'kit-co-by': 'Ada' }); press('handleKitCheckout'); await at(100);
    el('kit-co-by').value = 'Ada Lovelace'; el('kit-co-client-id').value = '3';
    page.goOn = () => el('kit-partial-go').onclick(); press('goOn', { x: 300 }); await at(1000);
    assert.deepEqual([sent.length, el('kit-co-by').value, el('kit-co-client-id').value, said()], [2, '', '', 'success: Kit checked out.']);
});

test('a second kit pressed before the first one asks is not forgotten either', async () => {
    const { el, at, type, press, sent, said, answers } = desk(3000);
    answers((path, body) => [200, body.allowPartialFallback ? {} : { needsConfirmation: true, allowPartial: true, shortages: [] }]);
    type({ 'kit-co-by': 'Ada' }); press('handleKitCheckout'); await at(1000); press('handleKitCheckout'); await at(3500);
    el('kit-partial-go').onclick(); await at(9000);
    assert.deepEqual([sent.length, el('kit-co-by').value, said()], [2, 'Ada', 'info: What is in the form now is not booked yet. The booking before: {0}']);
});

test('a kit is not checked in without its count when the server cannot say whether it wants one', async () => {
    const checkIn = async (status, body = '') => {
        const page = load(WINDOW), asked = [], shown = [];
        page.navigator = { onLine: true }; page.refreshModal = async () => {}; page.showAlert = (id, text, type) => shown.push([type, text].join(': '));
        page.fetch = async url => { asked.push(url.split('/kit/')[1]); if (status === null) throw new TypeError('no answer'); return url.includes('/meta/') ? new Response(body, { status }) : new Response('{}'); };
        await page.handleKitCheckin(5); await later();
        return [asked.join(), shown.join()];
    };
    assert.deepEqual(await checkIn(404), ['reconcile/meta/5,checkin', 'success: Kit checked in.'], 'the module is off: no count');
    for (const [status, body, message] of [[503, '{"error":"The data is in use right now."}', 'The data is in use right now.'], [500, '', 'Something went wrong ({0}).'],
        [200, '<html>', 'Check in failed.'], [null, '', 'No connection to the server.']])
        assert.deepEqual(await checkIn(status, body), ['reconcile/meta/5', `danger: ${message}`], `${status}`);
});

test('pressed again while the window asks whether a kit has to be counted: no booking is on its way, so nothing says so', async () => {
    const { page, at, press, sent, said, answers } = desk(1500); let counts = 0;
    vm.runInContext('itemParts.find(part => part.module === "kits").countDialog = () => { window.counts(); }', page); page.counts = () => { counts++; };
    answers(() => [200, { enabled: true, lines: [{}] }]); page.run = () => page.handleKitCheckin(7);
    press('run'); await at(1000); press('run'); assert.equal(said(), '');
    await at(9000); assert.deepEqual([counts, sent.length, said()], [1, 0, '']);
});

test('the arrow opens the list of clients also after the cursor was elsewhere', async () => {
    const page = load(WINDOW), on = {}, list = { hidden: true, setAttribute() {}, addEventListener() {}, children: [], querySelectorAll: () => [], querySelector: () => ({ addEventListener() {} }),
        classList: { add() { list.hidden = true; }, remove() { list.hidden = false; }, contains: () => list.hidden } };
    page.escHtml = text => text; page.apiGet = async () => [];
    page.clientField({ value: 'Mu', isConnected: true, setAttribute() {}, removeAttribute() {}, addEventListener: (name, work) => { on[name] = work; } }, { value: '' }, list, {});
    const down = async () => { on.keydown({ key: 'ArrowDown', preventDefault() {} }); await later(); return !list.hidden; };
    on.input(); on.blur(); assert.equal(await down(), false, 'not over the next field');
    on.focus(); assert.equal(await down(), true);
    on.blur(); assert.equal(list.hidden, true);
});

// The client field alone. keys: each character with the ms since the key before it; answers are given by hand with answer(query)
function field(isKept = true) {
    const people = [{ id: 7, displayName: 'Ada', number: 'K-7' }, { id: 8, displayName: 'Ben', number: 'K-8' }, { id: 9, displayName: 'Cem', number: '1705' }, { id: 10, displayName: 'Dora', number: '705' }, { id: 11, displayName: 'Eva', number: '1234' }], page = load(WINDOW), on = {}, taken = [], open = [], list = { hidden: true };
    let at = 1000, windows = 0; page.addEventListener = () => { windows++; }; page.escHtml = text => text; page.setTimeout = () => 0;
    page.apiGet = url => new Promise(done => open.push({ query: decodeURIComponent(url.split('=')[1]), done }));
    Object.assign(list, { setAttribute() {}, addEventListener() {}, children: [], querySelectorAll: () => [], querySelector: () => ({ addEventListener() {} }), classList: { add() { list.hidden = true; }, remove() { list.hidden = false; }, contains: () => list.hidden } });
    const input = { value: '', isConnected: true, setAttribute() {}, removeAttribute() {}, addEventListener: (name, work) => { on[name] = work; } }, id = { value: '' };
    page.clientField(input, id, list, isKept ? { scan: () => client => { taken.push(client.displayName); } } : {});
    const key = (name, gap) => { at += gap; on.keydown({ key: name, timeStamp: at, preventDefault() {} }); if (name.length === 1) { input.value += name; on.input(); } };
    return {
        input, id, taken, list, asked: () => open.map(one => one.query), windows: () => windows, key,
        type: (text, gap = 120, first = 1000) => [...text].forEach((c, i) => key(c, i ? gap : first)), scan(code, first = 1000) { this.type(code, 8, first); key('Enter', 8); },
        changed: () => on.input(), async all() { while (open.length) await this.answer(open[0].query); },
        async answer(query) { const [one] = open.splice(open.findIndex(o => o.query === query), 1); one.done(people.filter(p => `${p.displayName} ${p.number}`.toUpperCase().includes(query.toUpperCase()))); await later(); }
    };
}

test('a customer number a scanner types into the field of a client is kept, whatever the field had before; one typed by hand is for that field', async () => {
    for (const before of ['', 'Carl', 'K-8']) {
        const f = field(); f.type(before); if (before) f.id.value = 9; f.scan('k-7'); assert.deepEqual([f.input.value, f.asked()], ['k-7', ['k-7']], before);
        await f.answer('k-7'); assert.deepEqual([f.input.value, f.id.value, f.taken, f.list.hidden], ['', '', ['Ada'], true], before);
    }
    const typed = field(); typed.type('k-7'); typed.key('Enter', 120); await typed.answer('k-7'); assert.deepEqual([typed.input.value, typed.id.value, typed.taken], ['Ada', 7, []], 'typed');
    const other = field(false); other.scan('k-7'); await other.answer('k-7'); assert.deepEqual([other.input.value, other.id.value], ['Ada', 7], 'a field whose page keeps nobody');
    assert.equal(field().windows(), 0, 'a field that is drawn again and again leaves nothing on the page');
});

test('a scanned code nobody has stays in the field alone, with a list to choose from', async () => {
    const f = field(); f.type('Carl'); f.scan('X-99'); await f.answer('X-99'); assert.deepEqual([f.input.value, f.taken, f.list.hidden], ['X-99', [], false]);
});

test('keys that came right before a scan are its first ones, or what was typed; a name typed quickly stays whole', async () => {
    const slow = field(); slow.type('K'); slow.scan('-7', 90); assert.deepEqual(slow.asked(), ['K-7'], 'two quick keys are no scan'); await slow.answer('K-7'); assert.deepEqual([slow.input.value, slow.taken], ['Ada', []]);
    const late = field(); late.type('Carl'); late.scan('K-7', 100); assert.deepEqual(late.asked(), ['CarlK-7', 'arlK-7', 'rlK-7', 'lK-7', 'K-7']); await late.all(); assert.deepEqual([late.input.value, late.taken], ['', ['Ada']]);
    const quick = field(); quick.type('Muel'); quick.scan('ler', 90); await quick.all(); assert.deepEqual([quick.input.value, quick.taken, quick.list.hidden], ['Mueller', [], false]);
});

test('the first key of a scan sent slowly after a typed name belongs to the number; of two numbers that end alike a person chooses', async () => {
    const f = field(); f.type('Carl'); f.type('K', 0); f.scan('-77', 100); await f.all(); assert.deepEqual([f.input.value, f.taken, f.list.hidden], ['CarlK-77', [], false], 'nobody has it');
    const one = field(); one.type('Carl'); one.type('1', 0); one.scan('234', 100); await one.all(); assert.deepEqual(one.taken, ['Eva']); assert.equal(one.input.value, '');
    const two = field(); two.type('Carl'); two.type('1', 0); two.scan('705', 100); await two.all(); assert.deepEqual([two.taken, two.input.value, two.list.hidden], [[], 'Carl1705', false]);
    assert.match(two.list.innerHTML, /Cem.*Dora/s);
});

test('a client chosen, or the field emptied or typed over, while a scan is looked up: the scan is not kept any more', async () => {
    const emptied = f => { f.input.value = ''; f.type(''); f.changed(); };
    for (const [name, byHand] of Object.entries({ emptied, 'typed over': f => { f.input.value = 'B'; f.changed(); }, chosen: f => { emptied(f); f.type('K-8'); f.key('Enter', 120); return f.answer('K-8'); } })) {
        const f = field(); f.scan('K-7'); await byHand(f); await f.answer('K-7'); assert.deepEqual(f.taken, [], name);
        if (name === 'chosen') assert.deepEqual([f.input.value, f.id.value], ['Ben', 8]);
    }
});

test('of two scans the later one counts, whichever is answered first; a second Enter of the scanner does nothing', async () => {
    const f = field(); f.scan('K-7'); f.key('Enter', 100); assert.deepEqual(f.asked(), ['K-7']); f.scan('K-8'); assert.equal(f.input.value, 'K-8');
    await f.answer('K-8'); await f.answer('K-7'); assert.deepEqual([f.taken, f.input.value], [['Ben'], '']);
    const gone = field(); gone.scan('K-7'); gone.input.isConnected = false; await gone.answer('K-7'); assert.deepEqual(gone.taken, ['Ada'], 'the card was drawn again meanwhile');
    const more = field(); more.scan('K-7'); more.type('E'); await more.answer('K-7'); assert.deepEqual([more.taken, more.input.value], [['Ada'], 'K-7E'], 'the page empties the field when it keeps the client');
});

test('a consumable is used for the client that was scanned, and says so; once the client was released nothing is booked', async () => {
    const { page, at, type, press, sent, said } = desk(20); page.consumedText = (quantity, client) => `${quantity} for ${client?.displayName}`;
    page.client = { id: 7, displayName: 'Ada' };
    type({ 'adjust-qty': '2' }); press('handleConsume'); await at(1000);
    assert.deepEqual(sent.map(([path, body]) => [path, body.itemId, body.quantity, body.clientId]), [['consume', 5, 2, 7]]);
    assert.equal(said(), 'success: 2 for Ada');
    page.isReleased = true; press('handleConsume'); await at(3000);
    assert.deepEqual([sent.length, said()], [1, 'warning: The client was released because nothing was scanned for 10 minutes. Nothing was booked.']);
    page.isReleased = false; page.client = null; press('handleConsume'); await at(6000);
    assert.equal(sent[1][1].clientId, null);
});

test('a scanned client goes into the form of the item, where there is one, and is kept for the next ones', () => {
    const { page, el } = desk(10), kept = []; page.activateTab = () => {}; page.Event = class {}; page.set = []; page.keptClient.set = (client, byHand) => { kept.push([client.id, !!byHand]); };
    vm.runInContext('_canBook = true; _forClient.set = client => { set.push(client.id); }', page);
    const show = (itemType, isAway) => {
        vm.runInContext(`_currentItemData = { id: 5, itemType: "${itemType}" }`, page);
        for (const kind of ['co', 'kit-co']) { const form = el(kind + '-form'); form.hidden = new Set(isAway ? ['d-none'] : []); Object.assign(el(kind + '-by'), { value: '', closest: () => form, dispatchEvent() {} }); el(kind + '-client-id').value = ''; }
    };
    for (const [itemType, kind] of [['Reusable', 'co'], ['Kit', 'kit-co']]) {
        show(itemType); assert.equal(page.bookFor({ id: 7, displayName: 'Ada' }), true);
        assert.deepEqual([el(kind + '-by').value, el(kind + '-client-id').value, kept.splice(0)], ['Ada', 7, [[7, false]]], itemType);
        show(itemType); el(kind + '-by').value = 'Carl'; page.bookFor({ id: 7, displayName: 'Ada' }, true); assert.deepEqual([el(kind + '-by').value, kept.splice(0)], ['Ada', [[7, true]]], 'over a name typed there; chosen by hand');
        show(itemType, true); assert.equal(page.bookFor({ id: 7, displayName: 'Ada' }), false, `${itemType}: none is left`); assert.deepEqual(kept, [], 'the desk keeps the client then, for the next items only');
    }
    show('Consumable'); assert.equal(page.bookFor({ id: 7, displayName: 'Ada' }), true); assert.deepEqual([[...page.set], kept.splice(0)], [[7], [[7, false]]]);
    vm.runInContext('_canBook = false', page); assert.equal(page.bookFor({ id: 7, displayName: 'Ada' }), false, 'a Viewer'); assert.deepEqual(kept, []);
});

test('the client kept was released: nothing is booked for the person before, neither an item nor a kit nor a consumable', async () => {
    for (const [name, field] of [['handleCheckOut', 'co-by'], ['handleKitCheckout', 'kit-co-by'], ['handleConsume', undefined]]) {
        const { page, el, at, type, press, sent, said } = desk(20), asked = [];
        type(FORM); page.keptClient.lapsed = of => { asked.push(of); return true; }; press(name); await at(1000);
        assert.deepEqual([sent.length, said()], [0, 'warning: The client was released because nothing was scanned for 10 minutes. Nothing was booked.'], name);
        assert.deepEqual(asked, [field && el(field)]);
        page.keptClient.lapsed = () => false; press(name); await at(3000); assert.equal(sent.length, 1, name);
    }
});

test('a kit that is short asked for the client kept: once that one was released, going on books nothing', async () => {
    const RELEASED = 'warning: The client was released because nothing was scanned for 10 minutes. Nothing was booked.', NOBODY = 'warning: Enter a borrower name first.';
    for (const [isKept, now, byHand, books, message] of [[true, null, false, 0, RELEASED], [true, null, true, 0, NOBODY], [true, { id: 7 }, false, 1, 'success: Kit checked out.'], [false, null, false, 1, 'success: Kit checked out.']]) {
        const { page, el, at, type, press, sent, said, answers } = desk(20);
        answers((path, body) => [200, body.allowPartialFallback ? {} : { needsConfirmation: true, allowPartial: true, shortages: [] }]);
        page.keptClient.isIn = () => isKept; page.keptClient.fill = () => {};
        type({ 'kit-co-by': 'Ada' }); press('handleKitCheckout'); await at(1000); assert.equal(sent.length, 1);
        page.keptClient.get = () => now; page.keptClient.late = () => byHand; if (isKept && !now) type({ 'kit-co-by': '' });
        el('kit-partial-go').onclick(); await at(2000);
        assert.deepEqual([sent.length - 1, said()], [books, message], JSON.stringify([isKept, now, byHand]));
    }
});

test('each booking keeps the client for 10 minutes more', async () => {
    for (const [name, , call = `${name}()`] of BOOKINGS) {
        const { page, at, type, press, sent } = desk(20); let touched = 0; type(FORM); page.keptClient.touch = () => { touched++; };
        page.run = () => vm.runInContext(call, page); press('run'); await at(1000); assert.deepEqual([sent.length, touched], [1, 1], name);
    }
});

test('an answer in the middle of a scan typed into the form finds it as it was sent: nothing is said to be left in it', async () => {
    for (const [book, kind, done] of [['handleCheckOut', 'co', 'Checked out successfully.'], ['handleKitCheckout', 'kit-co', 'Kit checked out.']]) for (const delay of [120, 160, 180, 199, 230, 400]) {
        const { page, el, at, type, press, sent, said, later, key } = desk(delay); later(page);
        type({ [kind + '-by']: 'Ada', [kind + '-qty']: '3' }); press(book, { detail: 0 });
        for (const [i, c] of [...'37054'].entries()) { await at(150 + 10 * i); key(c); const field = el(kind + '-qty'); type({ [kind + '-qty']: field.value + c }); }
        await at(200); el(kind + '-qty').value = delay < 150 ? '1' : '3';    // desk-scan.js gives back what was there before the scan
        assert.equal(vm.runInContext(`isBooking('${kind}-qty')`, page), delay > 150, `answer after ${delay} ms: until then it is no text that waits`);
        await at(3000); assert.deepEqual([sent.length, el(kind + '-by').value, el(kind + '-qty').value, said()], [1, '', '1', `success: ${done}`], `${book}, ${delay}`);
    }
});
