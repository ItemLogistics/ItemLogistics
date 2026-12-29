// The scans of the desk while an item is shown, in its window or beside the list (server/browser/desk-scan.ts, item-panel.ts, #199), on the
// stand-in page of desk-page.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { desk, item, place } from './desk-page.mjs';
import { load, webText } from './script-page.mjs';

// A field of its forms with a value, and with the hidden client of a borrower
const inView = (page, id, value, more = {}) => {
    const hidden = { value: '' }, field = {
        id, value, inView: true, isConnected: true, listeners: {}, events: [], hidden, isContentEditable: false, parentElement: { querySelector: () => hidden },
        closest: () => null, matches: s => s === 'input' || s === '[role=combobox]' && !!more.borrower || s.startsWith('select, textarea'),
        select() { this.selected = true; }, focus() { page.active = this; }, dispatchEvent(e) { this.events.push(e.key ? `${e.type} ${e.key}` : e.type); }
    };
    page.active = field;
    return field;
};

test('a scan opens its item in the view, and the next one changes the item there', async () => {
    for (const view of ['window', 'panel']) {
        const page = desk({ AAAA: [20, item(1)], BBBB: [20, item(2)] }, { view });
        await page.scan('AAAA');
        await page.wait(1000);
        await page.scan('BBBB');
        await page.wait(1000);
        assert.deepEqual(page.log, ['item 1', 'item 2'], view);
        assert.equal(page.field.value, '');
        assert.equal(page.deskBusy(), false);
    }
});

test('a scan in the middle of which the window of an item opened, or that came right after it, is whole', async () => {
    for (let ms = 40; ms < 420; ms += 12) {
        const page = desk({ AAAA1111: [ms, item(1)], BBBB2222: [30, item(2)], CCCC3333: [30, item(3)] }, { view: 'window' });
        for (const code of ['AAAA1111', 'BBBB2222', 'CCCC3333']) { await page.scan(code); await page.wait(60); }
        await page.wait(2000);
        assert.deepEqual(page.log, ['item 1', 'item 2', 'item 3'], `the first answer after ${ms} ms`);
    }
});

test('a scan into a field of the view: the field gets back what it had, its Enter books nothing, and the code is dealt with', async () => {
    for (const view of ['window', 'panel']) for (const id of ['co-qty', 'co-notes', 'adjust-qty', 'kit-co-qty', 'ci-notes-7', 'found-notes-7', 'take-qty-7']) {
        const page = desk({ BBBB: [20, item(2)], 'K-1': [20, { client: { id: 5, displayName: 'Ada' } }] }, { view });
        page.openItemModal(1);
        await page.wait(1000);
        page.form = true;
        const field = inView(page, id, '3');
        await page.type('K-1');
        assert.equal(field.value, '3K-1', 'typed first, as nobody can tell yet');
        await page.key('Enter');
        assert.equal(field.value, '3', `${view}, ${id}`);
        await page.wait(1000);
        await page.scan('BBBB');
        await page.wait(1000);
        assert.deepEqual([field.value, ...page.log], ['3', 'item 1', 'for Ada', 'item 2'], `${view}, ${id}`);
    }
});

test('a scan typed into a choice in the view, which gave it back: dealt with as in a field there, and a second Enter of the scanner does nothing', async () => {
    for (const view of ['window', 'panel']) {
        const page = desk({ BBBB: [20, item(2)], XXXX: [20, {}], 'K-1': [20, { client: { id: 5, displayName: 'Ada' } }] }, { view });
        page.openItemModal(1); await page.wait(1000); page.form = true;
        for (const code of ['K-1', 'XXXX', 'BBBB']) { page.deskTake(code); await page.key('Enter'); await page.wait(1000); }
        assert.deepEqual(page.log, ['item 1', 'for Ada', 'view: XXXX: No item found.', 'item 2'], view);
    }
});

test('a scan typed into the field of a borrower gives back the client with what was chosen for that client (#461), read before its first key', async () => {
    const page = desk({ BBBB: [20, item(2)] }, { view: 'panel' }), select = {}, set = [];
    page.openItemModal(1); await page.wait(1000);
    const borrower = inView(page, 'co-by', 'Ada', { borrower: true });
    borrower.hidden.value = '9';
    borrower.form = { querySelector: s => (s === '[data-service-pick] select' ? select : null) };
    page.servicePick = { value: of => (of === select && borrower.value === 'Ada' ? 3 : null), set: (of, id) => set.push([of === select, id, borrower.value, borrower.hidden.value]) };
    await page.scan('BBBB'); await page.wait(1000);
    assert.deepEqual([set, page.log], [[[true, 3, 'Ada', '9']], ['item 1', 'item 2']]);
});

test('a client chosen among the hits while an item is open is one chosen by hand, a scanned one is not', async () => {
    const page = desk({}, { view: 'panel' }), hit = { client: { id: 5, displayName: 'Ada' }, since: 0 }; page.openItemModal(1); await page.wait(1000); page.form = true;
    await page.deskOpen(hit); await page.deskOpen(hit, 'K-1'); assert.deepEqual(page.log, ['item 1', 'for Ada by hand', 'for Ada']);
});

test('typed by hand it stays in the field, and its Enter is for the form', async () => {
    const page = desk({}, { view: 'panel' });
    page.openItemModal(1);
    const field = inView(page, 'co-notes', '');
    for (const key of 'loose') await page.key(key, 90);
    await page.key('Enter');
    await page.wait(1000);
    assert.deepEqual([field.value, page.log], ['loose', ['item 1']]);
});

test('a code nobody knows stays in the field of a borrower only, where clients are searched for it', async () => {
    for (const view of ['window', 'panel']) {
        const page = desk({ '0171555': [50, {}] }, { view });
        page.openItemModal(1);
        await page.wait(1000);
        const borrower = inView(page, 'co-by', 'Ad', { borrower: true });
        borrower.hidden.value = '9';
        await page.scan('0171555');
        assert.deepEqual([borrower.value, borrower.hidden.value, borrower.events.join()], ['Ad', '9', 'scan-taken'], 'while it is looked up');
        await page.wait(500);
        assert.deepEqual([borrower.value, borrower.hidden.value, borrower.events.join()], ['0171555', '', 'scan-taken,keydown Enter']);
        const quantity = inView(page, 'co-qty', '1');
        await page.scan('0171555');
        await page.wait(500);
        assert.deepEqual([quantity.value, page.log.at(-1)], ['1', 'view: 0171555: No item found.'], view);
    }
});

test('a customer number goes into the open form, else it is kept, and the item stays; one let go of meanwhile is not taken', async () => {
    for (const view of ['window', 'panel']) {
        const page = desk({ 'K-1': [20, { client: { id: 5, displayName: 'Ada' } }] }, { view });
        page.openItemModal(1);
        await page.wait(1000);
        page.form = true;
        await page.scan('K-1');
        await page.wait(1000);
        assert.deepEqual(page.log, ['item 1', 'for Ada'], view);
        page.log.splice(1);
        page.form = false;
        await page.scan('K-1');
        await page.wait(1000);
        assert.deepEqual([page.log, page._currentItemId], [['item 1', 'kept Ada'], 1], view);
        page.log.splice(1);
        await page.scan('K-1');
        page.letGo++;    // the cross in the bar, before the answer is here
        await page.wait(1000);
        assert.deepEqual(page.log, ['item 1', 'toast: K-1: ignored, the client was removed.'], view);
    }
});

test('a shelf label after an item is for that item and the scanned piece of it, but not over a scan that was lost in between', async () => {
    const answers = { AAAA: [20, item(1, { id: 31 })], LOC1: [20, place(1)], LOC2: [20, place(2)], XXXX: [20, {}] };
    for (const view of ['window', 'panel']) {
        let page = desk(answers, { view });
        page.isLocationLabel = code => code.startsWith('LOC');
        await page.scan('AAAA');
        await page.wait(1000);
        await page.scan('LOC1');
        await page.wait(2000);
        assert.deepEqual(page.log, ['item 1 piece 31', 'open with item 1 piece 31', 'look up LOC1'], view);
        page = desk(answers, { view });
        page.isLocationLabel = code => code.startsWith('LOC');
        for (const code of ['AAAA', 'XXXX', 'LOC1']) { await page.scan(code); await page.wait(2000); }
        assert.deepEqual(page.log.slice(-2), ['open', 'look up LOC1'], view);
    }
    const page = desk(answers);
    await page.scan('LOC1');
    await page.wait(1000);
    assert.deepEqual(page.log, ['open', 'look up LOC1'], 'without an item before it');
});

test('what is typed for an item is asked for before its window closes for the scan window; the panel stays', async () => {
    let page = desk({ LOC1: [20, place(1)] }, { view: 'window' });
    page.openItemModal(1);
    await page.wait(1000);
    page.typed = true;
    assert.equal(page.deskBusy(), true, 'nor is the page loaded anew over it');
    await page.scan('LOC1');
    await page.wait(1000);
    assert.deepEqual(page.log, ['item 1', 'typed']);
    page.typed = false;
    page.goOn();
    await page.wait(2000);
    assert.deepEqual(page.log.slice(2), ['open with item 1', 'look up LOC1']);
    page = desk({ LOC1: [20, place(1)] }, { view: 'panel' });
    page.openItemModal(1);
    page.typed = true;
    await page.scan('LOC1');
    await page.wait(1000);
    assert.deepEqual(page.log, ['item 1', 'open with item 1', 'look up LOC1']);
    assert.equal(page._currentItemId, 1);
});

test('an item that waits, as something is typed for the one that is shown, gets the client or the label scanned after it', async () => {
    const answers = { BBBB: [20, item(2, { id: 32 })], CCCC: [20, item(3)], LOC1: [20, place(1)], 'K-1': [20, { client: { id: 5, displayName: 'Ada' } }], XXXX: [20, {}] };
    const waits = async (view, ...codes) => {
        const page = desk(answers, { view });
        page.isLocationLabel = code => code.startsWith('LOC');
        page.openItemModal(1);
        await page.wait(1000);
        page.form = page.typed = true;
        for (const code of codes) { await page.scan(code); await page.wait(2000); }
        return page;
    };
    for (const view of ['window', 'panel']) {
        const page = await waits(view, 'BBBB', 'K-1');
        assert.deepEqual(page.log, ['item 1', 'item 2 waits', 'item 2 waits'], `${view}: nothing goes into the form of the first`);
        page.typed = false;
        page.goOn();
        await page.wait(2000);
        assert.deepEqual(page.log.slice(3), ['item 2 piece 32', 'for Ada'], view);
        assert.deepEqual((await waits(view, 'BBBB', 'CCCC')).log.slice(1), ['item 2 waits', 'item 3 waits'], view);
    }
    assert.deepEqual((await waits('panel', 'BBBB', 'LOC1')).log.slice(1), ['item 2 waits', 'open with item 2 piece 32', 'look up LOC1']);
    assert.deepEqual((await waits('panel', 'BBBB', 'XXXX', 'LOC1')).log.slice(-2), ['open', 'look up LOC1'], 'not over a scan that was lost');
    const page = await waits('window', 'BBBB', 'LOC1');
    assert.deepEqual(page.log.slice(1), ['item 2 waits', 'typed']);
    page.typed = false;
    page.goOn();
    await page.wait(2000);
    assert.deepEqual(page.log.slice(3), ['open with item 2 piece 32', 'look up LOC1']);
});

test('on /Inventory the keys of a scan are no search of the list', async () => {
    const page = desk({ AAAA: [20, item(1)] }, { view: 'panel' }), kept = [];
    page.deskField.list = { text: () => 'cable', keep: text => kept.push(text), ask: () => false, hit: async () => null };
    await page.scan('AAAA');
    assert.deepEqual(kept, ['cable'], 'forgotten with its Enter, before the answer');
    await page.wait(1000);
    for (const key of 'drill') await page.key(key, 90);
    await page.key('Enter');
    await page.wait(1000);
    assert.deepEqual(kept, ['cable'], 'typed by hand they are one');
});

test('an item that waits goes with the window: closed, the next label or customer number is not for it', () => {
    const page = load([]), ready = [], heard = [], field = { value: 'typed', defaultValue: '', type: 'text', matches: () => false };
    const line = { classList: { toggle() {} }, scrollIntoView() {} }, button = { addEventListener() {}, focus() {} };
    page.document.querySelector = s => (s === '#itemDetailModal' ? { addEventListener: (type, f) => heard.push(f) } : null);
    page.document.addEventListener = (type, f) => ready.push(f);
    page.document.getElementById = id => ({ 'item-typed': line, 'co-notes': field })[id] ?? button;
    Object.assign(page, { _currentItemId: 1, isBooking: () => false });
    vm.runInContext(webText('js/item-panel.js'), page);
    const view = vm.runInContext('itemView', page), last = () => { const seen = view.last(); return seen && [seen.id, !!seen.waits]; };
    ready.forEach(f => f());
    heard.forEach(f => f({ target: { id: 'co-notes' } }));
    assert.equal(view.mayLeave(() => {}, 2), false);
    assert.deepEqual(last(), [2, true]);
    page._currentItemId = null;    // inventory-detail.js, when the window has closed
    assert.equal(last(), null);
});

test('a client chosen by hand while an item waits, which is gone then: no scan is named', async () => {
    const page = desk({}, { view: 'panel' }), Ada = { client: { id: 5, displayName: 'Ada' } };
    page.openItemModal(1);
    page.typed = true;
    page.openItemModal(2);
    page.deskOpen(Ada);
    await page.wait(100);
    assert.deepEqual(page.log, ['item 1', 'item 2 waits', 'item 2 waits']);
    page.typed = false;
    page.openItemModal = async () => { page._currentItemId = null; };
    page.goOn();
    await page.wait(100);
    assert.deepEqual(page.log.slice(3), []);
});

test('each scan and each Enter in the desk keeps the client for 10 minutes more', async () => {
    const page = desk({ AAAA: [20, item(1)], XXXX: [20, {}] }, { view: 'panel' }), counts = [];
    for (const code of ['AAAA', 'XXXX']) { await page.scan(code); await page.wait(1000); counts.push(page.touched); }
    const field = inView(page, 'co-qty', '1');
    await page.scan('AAAA');
    await page.wait(1000);
    assert.deepEqual([...counts, page.touched, field.value], [1, 2, 3, '1']);
});

test('a code nobody knows that was scanned in the view is there for F8, until the next item is shown', async () => {
    for (const view of ['window', 'panel']) {
        const page = desk({ AAAA: [20, item(2)], XXXX: [20, {}] }, { view });
        page.openItemModal(1);
        await page.wait(1000);
        inView(page, 'co-qty', '1');
        await page.scan('XXXX');
        await page.wait(1000);
        assert.deepEqual([page.coded, page.log.at(-1)], ['XXXX', 'view: XXXX: No item found.'], view);
        await page.scan('AAAA');
        await page.wait(1000);
        assert.deepEqual([page.coded, page.log.at(-1)], [null, 'item 2'], view);
    }
});

test('a key pressed while a scan is being looked up waits for what it shows: an item, or none after a scan that was lost', async () => {
    const answers = { AAAA: [500, item(2)], 'K-1': [500, { client: { id: 5, displayName: 'Ada' } }], XXXX: [500, {}], FAIL: [500, 'No connection to the server.'], BOTH: [500, { items: [{ id: 2 }, { id: 3 }] }] };
    for (const view of ['window', 'panel']) for (const [code, isThere, isTyped] of [['AAAA', true], ['K-1', true], ['XXXX', false], ['FAIL', false], ['BOTH', false], ['AAAA', false, true]]) {
        const page = desk(answers, { view }), said = [];
        page.openItemModal(1);
        await page.wait(1000);
        page.form = true;
        page.typed = isTyped;
        assert.equal(page.deskScan(), null, 'nothing is looked up');
        await page.scan(code);
        page.deskScan().then(is => said.push(is));
        await page.wait(300);
        assert.deepEqual(said, [], 'not before the answer');
        await page.wait(1000);
        assert.deepEqual([said, page.deskScan()], [[isThere], null], `${view}, ${code}${isTyped ? ', which waits for "Discard"' : ''}`);
    }
});
