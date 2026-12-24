// Who gets the keys of a page and in which order its scans are dealt with (js/desk-scan.js, #199), on a clock of the test: what
// t-desk.mjs cannot time in a browser. The page is a stand-in: the field, the scan window that opens and closes within 300 ms
// as Bootstrap does it (it does not open while it closes), and a server that answers each code after its own time.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const FADE = 300;

// answers: code -> [ms until the answer, the answer or a message as text]. Everything that happens is in page.log.
function desk(answers = {}, { mayBook = true } = {}) {
    let now = 1000, timers = [], menu = false;
    const log = [], on = { window: {}, document: {} };
    const listen = where => (type, f) => (on[where][type] ||= []).push(f);
    const tell = (where, type, e) => (on[where][type] || []).forEach(f => f(e));
    const element = (more = {}) => ({
        value: '', isContentEditable: false, classList: { add() {}, remove() {} }, listeners: {}, closest: () => null, matches: () => false,
        addEventListener(type, f) { (this.listeners[type] ||= []).push(f); }, setAttribute() {}, removeAttribute() {}, setSelectionRange() {},
        select() { this.selected = true; }, focus() { page.active = this; }, ...more
    });
    const inWindow = { closest: s => s === '.modal:not(.show)' && !shown ? modal : null };
    const field = element({ matches: () => true }), sku = element({ matches: () => true, ...inWindow }), body = element(), other = element({ matches: () => true });
    let shown = false, moving = false;
    const modal = { classList: { contains: () => shown }, contains: el => el === sku };
    const later = (f, ms = 0) => { const timer = { f, at: now + ms }; timers.push(timer); return timer; };
    const event = () => ({ target: modal, defaultPrevented: false });
    const page = {
        log, field, sku, body, other, active: body, listing: false,
        performance: { now: () => now }, setTimeout: later, clearTimeout: timer => { timers = timers.filter(t => t !== timer); },
        t: (text, ...args) => text.replace(/\{(\d+)\}/g, (_, i) => args[i]), location: {},
        addEventListener: listen('window'),
        document: {
            addEventListener: listen('document'), getElementById: id => id === 'desk-q' ? field : element(),
            querySelector: s => s === '.modal.show' ? (shown ? modal : null) : s === '.desk-several' ? (mayBook ? {} : null) : s === '.dropdown-menu.show' ? (menu ? {} : null) : null
        },
        deskField: {
            find: async text => ({ hits: answers[text]?.[2] || [], more: 0, rest: [] }), marked: () => undefined, picked: () => false, quiet() {},
            clear() { field.value = ''; },
            show(text, found, keep, add, message) { field.value = text; log.push(`hits ${found.hits.length}${found.rest.map(String)}${message ? ', ' + message : ''}${add ? ', add' : ''}`); },
            say(message, add) { log.push(`desk: ${message}${add ? ', add' : ''}`); }
        },
        apiGet: url => {
            const code = decodeURIComponent(url.split('=')[1]), [ms, answer] = answers[code] || [0, {}];
            return new Promise((resolve, reject) => later(() => typeof answer === 'string' ? reject(answer) : resolve({ items: [], ...answer }), ms));
        },
        canManage: true, isLocationLabel: () => false, listOn: () => page.listing,
        showToast: message => log.push('toast: ' + message), showActionAlert: message => log.push('window: ' + message),
        // scanner.js
        modalEl: modal, skuInput: sku, windowUsed: -Infinity, lookupNo: 0,
        lookupBarcode: code => { page.windowUsed = now; log.push('look up ' + code); },
        openScannerModal: code => { if (page.show()) log.push('open'); if (code) { sku.value = code; page.lookupBarcode(code); } },
        lookupById: (id, unit) => { page.show(); log.push(`item ${id}${unit ? ' piece ' + unit.id : ''}`); },
        // Bootstrap
        show() {
            if (shown || moving) return false;
            tell('document', 'show.bs.modal', event());
            shown = moving = true;
            later(() => { moving = false; page.active = sku; tell('document', 'shown.bs.modal', event()); }, FADE);
            return true;
        },
        hide() {
            tell('document', 'hide.bs.modal', event());
            shown = false; moving = true;
            later(() => { moving = false; if (page.active === sku) page.active = body; tell('document', 'hidden.bs.modal', event()); }, FADE);
        },
        // Another window, such as that of an item, begins to close
        leave() { tell('document', 'hide.bs.modal', { target: {}, defaultPrevented: false }); },
        menu(is) { menu = is; },
        // Goes on for ms, one timer after the other, each with what follows from it
        async wait(ms) {
            const end = now + ms;
            for (;;) {
                for (let i = 0; i < 3; i++) await new Promise(setImmediate);
                const due = timers.filter(t => t.at <= end).sort((a, b) => a.at - b.at)[0];
                if (!due) break;
                timers = timers.filter(t => t !== due);
                now = Math.max(now, due.at);
                due.f();
            }
            now = end;
        },
        // A key as the browser gives it; Enter in the search field of the open window looks its code up
        async key(key, gap = 8) {
            const e = { key, timeStamp: now, target: page.active, preventDefault() { this.prevented = true; }, stopImmediatePropagation() { this.stopped = true; } };
            tell('window', 'keydown', e);
            const at = page.active;
            if (!e.prevented && key.length === 1 && 'value' in at) {
                if (at.selected) at.value = '';
                at.selected = false;
                at.value += key;
                (at.listeners.input || []).forEach(f => f());
            } else if (!e.prevented && key === 'Enter' && at === sku) { page.lookupBarcode(sku.value); sku.selected = true; }
            await page.wait(gap);
        },
        async type(text) { for (const key of text) await page.key(key); },
        async scan(code) { await page.type(code); await page.key('Enter'); }
    };
    page.window = page;
    vm.createContext(page);
    vm.runInContext(readFileSync(new URL('../../server/wwwroot/js/desk-scan.js', import.meta.url), 'utf8'), page);
    return page;
}
const item = (id, unit) => ({ items: [{ id, unit }] });

test('a scan into the open window stays there when an older one of the desk is answered later', async () => {
    const page = desk({ AAAA: [200, item(1)], BBBB: [1500, item(2)] });
    await page.scan('AAAA');
    await page.scan('BBBB');
    await page.wait(700);
    page.sku.selected = true;
    await page.scan('CCCC');
    await page.wait(2000);
    assert.deepEqual(page.log, ['open', 'look up AAAA', 'look up CCCC', 'window: BBBB: Not taken. Scan it again.']);
    assert.equal(page.sku.value, 'CCCC');
});

test('nor does it replace a code that is just being typed there', async () => {
    const page = desk({ AAAA: [200, item(1)], BBBB: [900, item(2)] });
    await page.scan('AAAA');
    await page.scan('BBBB');
    await page.wait(700);
    page.sku.selected = true;
    await page.type('CC');
    await page.wait(500);
    assert.equal(page.sku.value, 'CC');
    assert.equal(page.log.at(-1), 'window: BBBB: Not taken. Scan it again.');
});

test('two scans of the desk go into the window in their order when nothing was done there', async () => {
    const page = desk({ AAAA: [200, item(1)], BBBB: [900, item(2)] });
    await page.scan('AAAA');
    await page.scan('BBBB');
    await page.wait(2000);
    assert.deepEqual(page.log, ['open', 'look up AAAA', 'look up BBBB']);
});

test('a list in the window takes a late scan all the same', async () => {
    const page = desk({ AAAA: [200, item(1)], BBBB: [1500, item(2)] });
    page.listing = true;
    await page.scan('AAAA');
    await page.scan('BBBB');
    await page.wait(700);
    await page.scan('CCCC');
    await page.wait(2000);
    assert.equal(page.log.at(-1), 'look up BBBB');
});

test('three scans, the first answered in the middle of the third: each is looked up whole and in its order', async () => {
    for (let ms = 40; ms < 420; ms += 12) {
        const page = desk({ AAAA1111: [ms, item(1)], BBBB2222: [30, item(2)], CCCC3333: [30, item(3)] });
        await page.scan('AAAA1111');
        await page.wait(60);
        await page.scan('BBBB2222');
        await page.wait(60);
        await page.scan('CCCC3333');
        await page.wait(2000);
        assert.deepEqual(page.log, ['open', 'look up AAAA1111', 'look up BBBB2222', 'look up CCCC3333'], `the first answer after ${ms} ms`);
    }
});

test('somebody types on by hand after a scan: nothing opens over it, and the scan is named', async () => {
    const page = desk({ AAAA: [500, item(1)] });
    await page.scan('AAAA');
    await page.wait(250);
    await page.type('fi');
    await page.wait(1000);
    assert.deepEqual(page.log.filter(line => line !== 'desk: Searching…'), ['toast: AAAA: Not taken. Scan it again.']);
    assert.equal(page.field.value, 'fi');
});

test('a scan without an answer is named, also when the next one is there or has opened the window', async () => {
    const lost = 'No connection to the server.';
    let page = desk({ AAAA: [400, lost], BBBB: [0, item(2)] });
    await page.scan('AAAA');
    await page.wait(100);
    await page.scan('BBBB');
    await page.wait(2000);
    assert.deepEqual(page.log.filter(line => line !== 'desk: Searching…'), [`toast: AAAA: ${lost}`, 'open', 'look up BBBB']);

    page = desk({ AAAA: [200, item(1)], BBBB: [900, lost] });
    await page.scan('AAAA');
    await page.scan('BBBB');
    await page.wait(2000);
    assert.deepEqual(page.log, ['open', 'look up AAAA', `window: BBBB: ${lost}`]);

    page = desk({ AAAA: [0, lost] });
    await page.scan('AAAA');
    await page.wait(500);
    assert.deepEqual(page.log, [`desk: ${lost}`]);
});

test('the second Enter of a scanner does nothing, for one item and for several', async () => {
    for (const [answer, log] of [[item(1), ['open', 'look up AAAA']], [{ items: [{ id: 1 }, { id: 2 }] }, ['hits 2']]]) {
        const page = desk({ AAAA: [20, answer] });
        await page.scan('AAAA');
        await page.wait(140);
        await page.key('Enter');
        await page.wait(2000);
        assert.deepEqual(page.log, log);
    }
});

test('a scan while the window closes opens it again once it is closed, wherever its answer and the cursor are', async () => {
    for (const ms of [0, 100, 280, 600]) {
        const page = desk({ AAAA: [0, item(1)], BBBB: [ms, item(2)] });
        await page.scan('AAAA');
        await page.wait(1000);
        assert.equal(page.active, page.sku);
        page.hide();
        await page.scan('BBBB');
        await page.wait(2000);
        assert.deepEqual(page.log.filter(line => line !== 'desk: Searching…'), ['open', 'look up AAAA', 'open', 'look up BBBB'], `answer after ${ms} ms`);
        assert.equal(page.deskBusy(), false);
    }
});

test('a hit chosen while the window closes waits for it, and keys that come meanwhile go into the window', async () => {
    const page = desk({});
    page.show();
    await page.wait(1000);
    page.hide();
    page.active = page.body;
    page.deskOpen({ item: { id: 7, unit: { id: 31 } } });
    assert.deepEqual(page.log, []);
    assert.equal(page.deskBusy(), true);
    await page.scan('CCCC');
    await page.wait(2000);
    assert.deepEqual(page.log, ['item 7 piece 31', 'look up CCCC']);
});

test('the page is not loaded anew over a scan that came while the window closed, but over older text', async () => {
    const page = desk({ XXXX: [500, {}] });
    page.field.value = 'old';
    page.show();
    await page.wait(3000);
    page.hide();
    await page.wait(400);
    assert.equal(page.deskBusy(), false);
    page.show();
    await page.wait(1000);
    page.hide();
    page.field.selected = true;
    await page.scan('XXXX');
    await page.wait(300);
    assert.equal(page.deskBusy(), true);
    await page.wait(3000);
    assert.equal(page.log.at(-1), 'desk: No item found: XXXX, add');
    assert.equal(page.deskBusy(), true);
    page.field.value = '';
    assert.equal(page.deskBusy(), false);
});

test('nor over one that came while the window of an item closed', async () => {
    const page = desk({ XXXX: [500, {}] });
    page.leave();
    assert.equal(page.deskBusy(), false);
    await page.wait(40);
    await page.scan('XXXX');
    for (const ms of [300, 3000]) {
        await page.wait(ms);
        assert.equal(page.deskBusy(), true);
    }
    page.field.value = '';
    assert.equal(page.deskBusy(), false);
});

test('an unknown code that is part of others shows them, says that nobody has it, and can be added', async () => {
    const page = desk({ 'PC-6A': [0, {}, [{ item: { id: 1 } }, { item: { id: 2 } }]] });
    await page.scan('PC-6A');
    await page.wait(500);
    assert.deepEqual(page.log, ['hits 2, No item found: PC-6A, add']);
});

test('an open menu, another field and the open window keep their keys', async () => {
    const page = desk({});
    page.menu(true);
    await page.scan('AAAA');
    page.menu(false);
    page.active = page.other;
    await page.scan('AAAA');
    page.show();
    await page.wait(1000);
    page.active = page.sku;
    await page.scan('AAAA');
    assert.equal(page.field.value, '');
    assert.deepEqual(page.log, ['look up AAAA']);
});

test('whoever may not book gets the client itself', async () => {
    const page = desk({ 'K-1': [0, { client: { id: 5 } }] }, { mayBook: false });
    await page.scan('K-1');
    await page.wait(500);
    assert.equal(page.location.href, '/Clients?open=5');
});
