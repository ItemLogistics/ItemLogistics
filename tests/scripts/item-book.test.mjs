// Booking in the item window (server/wwwroot/js/inventory-book.js, client-pick.js): the Enter of a scanner, the same booking sent
// twice, the count of a kit. Run with: node --test tests/scripts/*.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { ITEM_WINDOW, load } from './script-page.mjs';

const WINDOW = ['site.js', 'scan-keys.js', 'client-pick.js', ...ITEM_WINDOW];
const later = () => new Promise(done => setImmediate(done));

// A window with the keys typed into one element of it; press() says whether the page may go on with the key
function typing(tag, type = 'text') {
    let listen, now = 5000; const hints = [], page = load(WINDOW);
    page.showAlert = (id, text) => hints.push(text);
    page.holdScans({ addEventListener: (name, work) => { listen = work; } });
    const at = { id: 'it', type, value: '1', matches: selector => tag === 'input' && selector.startsWith('input:not'), form: { querySelector: () => null },
        hasAttribute: () => false, setAttribute() {}, removeAttribute() {} };
    const press = (key, wait, more = {}) => {
        let goesOn = true; now += wait;
        listen({ key, target: at, timeStamp: now, preventDefault: () => { goesOn = false; }, ...more });
        if (goesOn && key.length === 1 && tag === 'input') at.value += key;
        return goesOn;
    };
    return { at, hints, press, scan: (code, gap, enters = 1) => { [...code].forEach((key, i) => press(key, i ? gap : 1000)); return Array.from({ length: enters }, () => press('Enter', gap)); } };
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
    const button = typing('button'); assert.deepEqual([button.press('Enter', 1000), button.press('Enter', 150)], [true, true], 'pressed twice on purpose');
});

test('the same booking is not sent while its answer is on the way; after it the next one is, although the item is still being read', async () => {
    const run = async once => {
        const page = load(WINDOW), sent = [];
        page.showAlert = () => {}; page.showToast = () => {}; page.refreshModal = () => new Promise(() => {});    // an answer that never comes
        vm.runInContext('_currentItemId = 5', page);
        const book = () => { page.forItem('checkout', async item => { await new Promise(done => sent.push(done)); await item.done('Done.'); }, once); };
        book(); book(); assert.equal(sent.length, 1, 'pressed twice');
        sent[0](); await later(); book(); book();
        return sent.length;
    };
    assert.equal(await run(false), 2, 'the next one, and that one only once');
    assert.equal(await run(true), 1, 'a record comes back only once');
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
