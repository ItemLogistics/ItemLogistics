// The client who is kept (server/wwwroot/js/kept-client.js on client-pick.js): over the pages of a tab, for one account, for 10
// minutes, and in the forms of the item. Run with: node --test tests/scripts/*.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { load, run } from './script-page.mjs';

const ADA = { id: 7, displayName: 'Ada', number: 'K-7', phone: '0171' }, BEN = { id: 8, displayName: 'Ben', number: null }, KEY = 'it-client-3';

// A page of the tab with this storage, at a time in minutes. of: the key of its account, null for who may not book
function open(store = {}, { of = KEY, at = 1000 } = {}) {
    const away = { is: false }, sent = [];    // away.is: the form is hidden, as nothing is left to hand out
    const field = () => ({ value: '', heard: [], dispatchEvent(e) { this.heard.push(e.type); }, classList: { add() {} }, closest: () => ({ classList: { contains: () => away.is } }) });
    const fields = { 'co-by': field(), 'co-client-id': field(), 'desk-for': of === null ? null : { dataset: { keep: of }, innerHTML: '', querySelector: () => ({ addEventListener() {} }) } };
    const on = {}, page = load([]);
    page.apiSend = (url, body) => { sent.push([url, body]); return 'answer'; };
    Object.assign(page, { minute: at, t: (text, ...values) => text.replace('{0}', values[0]), setTimeout: () => 0, clearTimeout() {}, escHtml: text => text, Event: class { constructor(type) { this.type = type; } },
        addEventListener: (type, work) => { on[type] = work; }, sessionStorage: new Proxy(store, { get: (all, name) => ({
            getItem: key => all[key] ?? null, setItem: (key, value) => { all[key] = value; }, removeItem: key => { delete all[key]; } })[name] ?? all[name] }) });
    page.document.getElementById = id => fields[id] ?? null; page.document.addEventListener = (type, work) => { on[type] = work; };
    vm.runInContext('Date.now = () => minute * 60000', page);
    for (const name of ['client-pick.js', 'kept-client.js']) run(page, name);
    return { page, kept: page.keptClient, away, sent, store, on, form: () => [fields['co-by'].value, String(fields['co-client-id'].value)].join(), type: (by, id = '') => { fields['co-by'].value = by; fields['co-client-id'].value = id; },
        shows: () => fields['desk-for'].innerHTML, by: fields['co-by'], wait: minutes => { page.minute += minutes; } };
}

test('kept on the next page of the tab for the rest of the 10 minutes, with nothing but its name and number', () => {
    const { kept, store, wait, shows } = open(); kept.set(ADA);
    assert.deepEqual(JSON.parse(store[KEY]), { id: 7, displayName: 'Ada', number: 'K-7', at: 1000 * 60000 }); assert.match(shows(), /Ada/);
    wait(9); kept.touch();
    assert.equal(open({ ...store }, { at: 1018 }).kept.get().displayName, 'Ada', '9 minutes after it was used last');
    const late = open({ ...store }, { at: 1019 }); assert.deepEqual([late.kept.get(), late.shows(), Object.keys(late.store)], [null, '', []], 'after 10 it is gone, from the tab as well');
});

test('nothing that is not a client is taken from the tab', () => {
    for (const text of ['', 'x', 'null', '{}', '[]', '7', '{"id":7}', '{"id":7,"displayName":"","at":60000000}', '{"id":7,"displayName":{},"at":60000000}', '{"id":7,"displayName":"Ada"}', '{"id":7,"displayName":"Ada","at":99999999999}'])
        assert.deepEqual([open({ [KEY]: text }).kept.get(), open({ [KEY]: text }).form()], [null, ','], text);
});

test('for one account: the client of another one is forgotten, and whoever may not book keeps nobody', () => {
    const { store } = open({}); const mine = open(store); mine.kept.set(ADA);
    const theirs = open(store, { of: 'it-client-4' }); assert.deepEqual([theirs.kept.get(), Object.keys(store)], [null, []]);
    theirs.kept.set(BEN); store.other = 'stays';
    const viewer = open(store, { of: null }); assert.deepEqual([viewer.kept.get(), Object.keys(store)], [null, ['other']]); viewer.kept.set(ADA); assert.deepEqual(Object.keys(store), ['other']);
});

test('signing out forgets the client, another form that is sent does not', () => {
    const { kept, store, on } = open(); kept.set(ADA);
    const form = action => ({ target: { getAttribute: name => (name === 'action' ? action : null) } });
    on['pwa-release'](form('/Settings')); assert.deepEqual(Object.keys(store), [KEY]);
    on['pwa-release'](form('/Auth/Logout')); assert.deepEqual(Object.keys(store), []);
});

test('the form shows the client who is kept, and each change, until somebody types there; the next item is for the client again', () => {
    const { kept, form, type, by } = open(); kept.set(ADA); assert.deepEqual([form(), by.heard], ['Ada,7', ['scan-taken']]);
    assert.equal(kept.isIn(by), true, 'nobody typed that');
    kept.set(BEN); assert.equal(form(), 'Ben,8'); kept.set(null); assert.equal(form(), ',');
    kept.set(ADA); type('Carl'); assert.equal(kept.isIn(by), false); kept.set(BEN); assert.equal(form(), 'Carl,', 'typed by hand');
    kept.set(null); assert.equal(form(), 'Carl,'); kept.set(ADA);
    type(''); kept.set(BEN); assert.equal(form(), ',', 'emptied by hand');
    kept.fill(['kit-co-by']); assert.equal(form(), ',', 'another form was booked'); kept.fill(['co-by']); assert.equal(form(), 'Ben,8', 'this one was booked');
    type('Carl'); kept.fill(true); assert.equal(form(), 'Ben,8', 'another item was opened');
});

test('scanned in the desk for the items that come, the client stays out of the form that is open', () => {
    const { kept, form } = open(); kept.next(ADA); assert.equal(form(), ',');
    kept.set(BEN); assert.equal(form(), ',', 'nor does the one after it go there'); kept.fill(true); assert.equal(form(), 'Ben,8');
});

test('released after 10 minutes, nothing is booked for the client in the form; a name typed by hand is', () => {
    let { kept, form, type, wait, by } = open(); kept.set(ADA); wait(9); assert.equal(kept.lapsed(by), false);
    wait(1); assert.deepEqual([kept.lapsed(by), form(), kept.get()], [true, ',', null]); assert.equal(kept.lapsed(by), false, 'said once');
    ({ kept, type, wait, by, form } = open()); kept.set(ADA); type('Carl'); wait(11); assert.deepEqual([kept.lapsed(by), form()], [false, 'Carl,']);
});

test('one client in several places: each shows every change, and one that comes later shows who is picked already', () => {
    const { kept } = open(), seen = [], box = { innerHTML: '', querySelector: () => ({ addEventListener() {} }) }; kept.set(ADA);
    kept.view(box, { button: 'b', bar: 'c' }, { changed: client => seen.push(client?.displayName) }); assert.match(box.innerHTML, /Ada/);
    kept.set(null, true); assert.match(box.innerHTML, /Pick a client first/); assert.deepEqual(seen, ['Ada', undefined]);
    assert.equal(kept.removed(kept.hand() - 1), true);
});

test('a hidden form is for the client scanned last, as it is there again once a piece came back', () => {
    const { kept, form, by, away } = open(); kept.set(ADA); kept.fill(true); away.is = true; kept.next(BEN);
    away.is = false; assert.deepEqual([form(), kept.isIn(by)], ['Ben,8', true]);
    kept.set(null, true); assert.equal(form(), ',', 'let go of in the bar');
    away.is = true; kept.next(ADA); assert.equal(form(), 'Ada,7', 'nobody was kept before');
});

test('a client for the items that come takes the one before out of the open form; a name typed there stays', () => {
    const { page, kept, form, type } = open(), used = { client: null, get() { return this.client; }, set(client) { this.client = client; }, touch() {} };
    kept.set(ADA); page._forClient = used; kept.fill(true); assert.deepEqual([form(), used.client.id], ['Ada,7', 7]);
    kept.next({ ...ADA }); assert.deepEqual([form(), used.client.id], ['Ada,7', 7], 'the same one again');
    kept.next(BEN); assert.deepEqual([form(), used.client, kept.get().id], [',', null, 8], 'the borrower, and whom a consumable is used for');
    kept.fill(true); assert.deepEqual([form(), used.client.id], ['Ben,8', 8]);
    type('Carl'); kept.next(ADA); assert.equal(form(), 'Carl,');
});

test('every booking keeps the client for 10 minutes more, wherever it is made; nothing else that is sent does', () => {
    for (const [path, isBooking] of [['inventory/checkin', true], ['inventory/checkout', true], ['inventory/consume', true], ['inventory/restock', true], ['inventory/writeoff', true], ['inventory/kit/checkout', true],
        ['inventory/kit/checkin', true], ['inventory/maintenance/out', true], ['scan/move', true], ['inventory/create', false], ['inventory/convert', false], ['inventory/kit/component', false], ['clients/quick-create', false]]) {
        const { page, kept, sent, wait } = open(); kept.set(ADA); wait(9);
        assert.equal(page.apiSend('/api/' + path, { id: 1 }), 'answer'); assert.deepEqual(sent, [['/api/' + path, { id: 1 }]]);
        wait(9); assert.equal(kept.get()?.displayName, isBooking ? 'Ada' : undefined, path);
    }
});
