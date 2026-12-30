// The way back of a return (server/browser/check-in-undo.ts): pressed at two places it is sent once, and what comes of it is told to
// both; after a refusal or a lost answer the item is read, to see whether the record is open again; how long the message stays.
// Run with: node --test tests/scripts/*.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { load } from './script-page.mjs';

const OFFER = { recordId: 7, itemId: 5, checkedInAt: '2026-01-02T03:04:05.678Z', notes: 'before', name: 'Drill', check: false };

// booking: throws, or not. open: the records of the item that are open by then, null when nothing can be read. shown: the item in the window, or
// beside the list (inPanel)
function desk({ booking = () => {}, open = null, shown = null, inPanel = false } = {}) {
    const page = load(['check-in-undo.js']), sent = [], events = [], toasts = [], did = [], kept = new Map();
    Object.assign(page, {
        CustomEvent: class { constructor(type, init) { Object.assign(this, { type }, init); } },
        sessionStorage: { getItem: key => kept.get(key) ?? null, setItem: (key, value) => kept.set(key, value), removeItem: key => kept.delete(key) },
        apiSend: async (url, body) => { sent.push([url, { ...body }]); await booking(); return {}; },
        apiFetch: async url => { did.push(url); if (!open) throw 'No connection'; return { ok: true, json: async () => ({ activeCheckouts: open.map(id => ({ id })) }) }; },
        showToast: text => toasts.push(text), refreshModal: () => did.push('window'), reloadPage: text => did.push(`page: ${text}`),
        escHtml: text => text, itemView: { inPanel, changed: id => did.push(`changed ${id}`) },
    });
    vm.runInContext(`var _currentItemId = ${shown}`, page);
    page.document.dispatchEvent = e => { events.push(e.type); return !e.cancelable || !page.isTaken; };
    return { page, sent, events, toasts, did, kept, undo: () => page.undoCheckIn(OFFER).then(() => 'undone', message => message) };
}

test('the message names a piece by its serial number (#10), and the note to put back is the one from before the return', () => {
    const { page } = desk(), answer = { id: 7, inventoryItemId: 5, checkedInAt: OFFER.checkedInAt, notes: 'before' }, more = { name: 'Drill', check: false, typed: '', before: undefined };
    assert.deepEqual({ ...page.undoOffer(answer, more) }, OFFER);
    assert.deepEqual({ ...page.undoOffer({ ...answer, unit: { id: 3, serialNumber: 'FXC' }, notes: 'torn' }, { ...more, typed: 'torn', before: 'before' }) }, { ...OFFER, name: 'Drill (S/N FXC)' });
    // The note went on another record of the check place: what that had is in the answer, also when it had none
    for (const [notesBefore, notes] of [['its own', 'its own'], [null, null]]) assert.equal(page.undoOffer({ ...answer, notes: 'torn', notesBefore }, { ...more, typed: 'torn', before: 'before' }).notes, notes);
    assert.equal(page.undoOffer({ ...answer, kitCheckoutId: 1 }, more), null, 'a piece of a kit');
    assert.equal(page.undoOffer({ ...answer, inCheck: { id: 4, name: 'Bench' } }, more), null, 'a case that went into check, as its seal was broken (#460)');
    assert.equal(page.undoOffer({ ...answer, installed: { machine: 'Laptop (S/N L1)' } }, more), null, 'a part taken out of a machine (#11)');
});

test('pressed at two places while it is on its way: sent once, and both hear what came of it', async () => {
    for (const [refusal, results] of [[null, ['undone', 'undone']], ['Database is busy', ['Database is busy', 'Database is busy']]]) {
        let go; const wait = new Promise(done => { go = done; });
        const w = desk({ booking: async () => { await wait; if (refusal) throw refusal; }, open: [] }), both = [w.undo(), w.undo()];
        go();
        assert.deepEqual([await Promise.all(both), w.sent], [results, [['/api/inventory/checkin/undo', { recordId: 7, checkedInAt: OFFER.checkedInAt, notes: 'before' }]]]);
        assert.deepEqual(w.toasts, refusal ? [] : ['Drill: Check-in undone.']);
        await w.undo(); assert.equal(w.sent.length, 2, 'and it can be sent again after');
    }
});

test('refused, or no answer: the item is read. Open again it is undone, else the page is read again and hears the message', async () => {
    const booking = () => { throw 'No answer'; };
    let w = desk({ booking, open: [3, 7] });
    assert.deepEqual([await w.undo(), w.toasts, w.events, w.did], ['undone', ['Drill: Check-in undone.'], ['checkin-undone'], ['/api/inventory/item/5', 'page: Drill: Check-in undone.']]);
    w = desk({ booking, open: [3], shown: 5 });
    assert.deepEqual([await w.undo(), w.toasts, w.events, w.did], ['No answer', [], ['checkin-not-undone'], ['/api/inventory/item/5', 'window']]);
    w = desk({ booking, open: [3], shown: 6 });
    assert.deepEqual([await w.undo(), w.did], ['No answer', ['/api/inventory/item/5']], 'another item in the window is left alone');
    w = desk({ booking, shown: 5 });
    assert.deepEqual([await w.undo(), w.events, w.did], ['No answer', [], ['/api/inventory/item/5']], 'without a connection nothing is read again');
});

test('undone, the page shows it: the row of the inventory and the item beside it, the window of an item, else the page is loaded again', async () => {
    for (const [how, did] of [[{ inPanel: true }, ['changed 5']], [{ inPanel: true, shown: 5 }, ['changed 5', 'window']], [{ inPanel: true, shown: 6 }, ['changed 5']],
        [{ shown: 5 }, ['changed 5', 'window']], [{ shown: 6 }, ['changed 5']], [{}, ['page: Drill: Check-in undone.']]]) {
        const w = desk(how);
        assert.deepEqual([await w.undo(), w.did], ['undone', did], JSON.stringify(how));
    }
    const w = desk({ booking: () => { throw 'Too late'; }, open: [3], inPanel: true });
    assert.deepEqual([await w.undo(), w.did], ['Too late', ['/api/inventory/item/5', 'changed 5']], 'refused, something else has changed');
});

test('the return said which piece it was: its way back takes that away again, and only then it says so', async () => {
    for (const isLinked of [true, false]) {
        const w = desk(), offers = [];
        w.page.serialText = record => 'S/N ' + record.unit.serialNumber; w.page.offerUndo = offer => offers.push(offer);
        w.page.offerPieceUndo({ id: 7, inventoryItemId: 5, checkedInAt: OFFER.checkedInAt, notes: null, unit: { id: 1, serialNumber: 'FXC' } }, 'Drill', false, isLinked);
        assert.equal(offers[0].name, 'Drill (S/N FXC)');
        await w.page.undoCheckIn(offers[0]);
        assert.deepEqual(w.sent[0][1], { recordId: 7, checkedInAt: OFFER.checkedInAt, notes: null, ...(isLinked ? { unlink: true } : {}) });
    }
});

test('the message stays for 8 seconds, on the next page for the rest of them', () => {
    const { page, kept } = desk(), delays = [];
    page.bootstrap = { Toast: class { constructor(el, { delay }) { delays.push(delay); } show() {} } };
    page.document.createElement = () => ({ dataset: {}, setAttribute() {}, addEventListener() {}, querySelector: () => ({ addEventListener() {} }) });
    page.document.getElementById = () => ({ append() {} });
    page.location.href = '/Inventory';
    page.offerUndo(OFFER);
    const { offer, page: at, until } = JSON.parse(kept.get('it-undo')), left = until - Date.now();
    assert.deepEqual([delays, offer, at, left > 7000 && left <= 8000], [[8000], OFFER, '/Inventory', true]);
});

test('the end of a message that made room for a newer one of the same record does not forget the newer one', () => {
    const { page, kept } = desk(), ends = [];
    page.bootstrap = { Toast: class { show() {} } };
    page.document.createElement = () => ({ dataset: {}, setAttribute() {}, remove() {}, addEventListener: (type, work) => { if (type === 'hidden.bs.toast') ends.push(work); }, querySelector: () => ({ addEventListener() {} }) });
    page.document.getElementById = () => ({ append() {} });
    page.offerUndo(OFFER); page.offerUndo({ ...OFFER, checkedInAt: '2026-01-02T03:05:00.000Z' });
    ends[0](); assert.equal(JSON.parse(kept.get('it-undo') ?? 'null')?.offer.checkedInAt, '2026-01-02T03:05:00.000Z');
    ends[1](); assert.equal(kept.has('it-undo'), false);
});
