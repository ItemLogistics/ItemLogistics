// The view Parts (#462) with the scripts of the views themselves, on a page as in scan-page.mjs: what comes late or not at all. The device is read again after a
// booking, and is gone, lost or cannot be read; "Take Out" in the list of parts, whose answer comes for another device, twice, or says that the part is out; an
// answer that is lost books once. A box whose two labels are read is one piece, whatever it is then. A client who is picked has no part in it. What a scan means: scan-views.test.mjs. In the real page: tests/e2e/t-scan-views-parts.mjs and t-scan-views-sides.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { element, whole } from './scan-page.mjs';

const SINCE = '2026-12-03T08:00:00Z', NO_CONNECTION = 'No connection.';
const json = (body, status = 200) => Promise.resolve({ ok: status === 200, status, json: () => Promise.resolve(body), text: () => Promise.resolve(JSON.stringify(body)) }), BOOKED = () => json({ rows: 1, kitsBack: [] });
const ssd = (free = 5, ...records) => ({ id: 2, name: 'SSD', sku: 'SSD', itemType: 1, quantity: 9, availableQuantity: free, location: 'Shelf A', activeCheckouts: records });
const inMachine = (id, unitId, quantity, more = {}) => ({ id, checkedOutBy: 'x', quantity, checkedOutAt: SINCE, jobNumber: null, installed: { unitId, itemId: 1, name: 'Server', serialNumber: `S${unitId}`, ...more } });
const server = (unitId, inside, state = 'shelf') => ({ id: 1, name: 'Server', sku: 'SRV', itemType: 1, quantity: 2, availableQuantity: 2, location: 'Shelf A', serials: { active: 2, withoutNumber: 0, outWithout: 0 }, activeCheckouts: [],
    unit: { id: unitId, serialNumber: `S${unitId}`, state, location: 'Shelf A', record: null, history: [], maySoftware: true, inside } });
/** One without parts, software or a category that has some: it can be a part or the next device. withoutNumber: how many others lie on the shelf without one */
const pc = (serialNumber, withoutNumber = 0) => ({ id: 3, name: 'PC', sku: 'PC', itemType: 1, quantity: 1 + withoutNumber, availableQuantity: 1 + withoutNumber, location: 'Shelf A', serials: { active: 1, withoutNumber, outWithout: 0 }, activeCheckouts: [],
    ...serialNumber && { unit: { id: 31, serialNumber, state: 'shelf', location: 'Shelf A', record: null, history: [], inside: [] } } });
/** The label with the SKU of the servers */
const srv = withoutNumber => { const { unit: _, ...item } = server(1, []); return { ...item, quantity: 2 + withoutNumber, availableQuantity: 2 + withoutNumber, serials: { ...item.serials, withoutNumber } }; };
const lent = item => ({ ...item, unit: { ...item.unit, state: 'out', record: { id: 70, checkedOutBy: 'Miller', clientId: 4, quantity: 1, checkedOutAt: SINCE, jobNumber: null }, asks: true } });
const MILLER = { id: 4, displayName: 'Miller', number: 'K-4' }, desk = { id: 6, name: 'Desk', number: 'CM-9', client: { id: 4, name: 'Miller' }, parts: 1 };
const part = (quantity, more = {}) => ({ itemId: 2, name: 'SSD', unitId: null, serialNumber: null, quantity, lost: false, comesBack: false, inside: [], ...more });

/** The page with Installed Parts. read(id, unit): what the server says about an item; moves: its answers to what is booked, one after the other */
function opened(codes, read, moves = [], { software = false, client = () => ({ ...desk, inside: [] }) } = {}) {
    const sent = [], at = {}, cards = [], brought = [], root = element(), items = new Map();
    const tiles = [['out', 'Check Out'], ['in', 'Check In'], ['parts', 'Parts'], ['everything', 'Everything']].map(([view, own]) => Object.assign(element('button'), { own, dataset: { view, ...view === 'parts' && software && { software: '' } } }));
    root.querySelectorAll = selector => selector === '[data-view="parts"]' ? tiles.filter(tile => tile.dataset.view === 'parts') : [];
    const more = {
        localStorage: { getItem: key => items.get(key) ?? null, setItem: (key, value) => { items.set(key, value); }, removeItem: key => { items.delete(key); }, length: 0, key: () => null },
        unitState: () => '', matchMedia: () => ({ matches: true }), showToast() {}, noConnection: () => NO_CONNECTION, noAnswer: () => 'No answer.', scrollTo() {},
        throwIfFailed: async r => { if (r.ok) return r; throw `Something went wrong (${r.status}).`; }, itemStatus: (id, unit) => Promise.resolve(read(id, unit)),
        apiFetch: (url, options) => { if (!options?.body) return json({ places: [], returns: 'ask', installed: true }); sent.push(JSON.parse(options.body)); return moves.shift()(); },
        unitSoftware: { card: (unit, on) => { const card = Object.assign(element(), { own: `software of ${unit.serialNumber}` }); cards.push(on); return card; } },
        byId: id => at[id] ??= Object.assign(element(), id === 'scan-tiles' ? { querySelectorAll: () => tiles } : id === 'scan-back' ? { parent: element() } : {})
    };
    const p = whole(codes, { views: { root, card() {}, bring: code => brought.push(code), camera() {} }, install: true, more }), all = el => [el, ...el.children.flatMap(all)], by = name => all(p.box).filter(el => name in el.attributes);
    const next = () => new Promise(resolve => setTimeout(resolve, 5)), press = async el => { assert.ok(el && !el.disabled, 'it can be pressed'); el.listeners.click.forEach(listener => listener({ target: el })); await next(); };
    const { scans } = p, find = p.page.apiGet;
    p.page.apiGet = url => url.startsWith('/api/machines/client/') ? Promise.resolve(client()) : find(url);
    return {
        ...p, sent, cards, brought, lines: () => by('data-line').map(el => el.children[0].children[0].children.map(part => part.textContent).join(' ')), line: name => by(name)[0], isOff: () => p.button('send').disabled,
        side: view => press(by('data-side').find(el => el.attributes['data-side'] === view)), bar: async view => { root.listeners.click.forEach(listener => listener({ target: { closest: () => ({ dataset: { view } }) } })); await next(); },
        // A scanner whose Enter comes late, as on a busy device: the page takes the code for one typed by hand
        slowly: async (...codes) => { for (const code of codes) { p.type(p.field, [...[...code].map(key => [key, 8]), ['Enter', 90]]); scans.code(code); } await scans.settled(); await next(); },
        camera: async (...codes) => { for (const code of codes) scans.camera(code, codes); await scans.settled(); await next(); }, next, press, list: scans.list, parts: () => by('data-part'), again: () => by('data-device-again')[0], send: async () => { assert.ok(!p.button('send').disabled, 'it can be booked'); p.click('send'); await next(); await next(); }, says: () => p.button('send').textContent,
        device: () => scans.list.target()?.machine, text: () => all(p.box).filter(el => el.classes.has('scan-device')).map(el => el.textContent).join(),
        open: async view => { items.set('it-scan-view-', JSON.stringify({ view: 'parts' })); scans.views.open('several'); await next(); if (view === 'takeout') await press(by('data-side').find(el => el.attributes['data-side'] === view)); },
        scan: async (...scanned) => { for (const code of scanned) scans.code(code); await scans.settled(); await next(); }
    };
}

test('Install: a lost answer and a second press are one request, and the device is read again after it', async () => {
    const reads = [], t = opened({ S1: server(1, []), SSD: ssd() }, (id, unit) => { reads.push([id, unit?.id]); return server(1, [part(1)]); }, [() => Promise.reject('No answer.'), () => json({}, 503), BOOKED]);
    await t.open(); await t.scan('S1', 'SSD');
    assert.deepEqual([t.says(), reads], ['Install 1 in Server (S/N S1)', []], 'a scan says everything of the device');
    for (let i = 0; i < 3; i++) await t.send();
    assert.deepEqual([t.sent.length, new Set(t.sent.map(body => body.requestId)).size, t.sent[0].intoUnitId, t.sent[0].view, t.list.size()], [3, 1, 1, 'install', 0]);
    assert.deepEqual([reads, t.device().isOffer, t.device().text], [[[1, 1]], true, 'Server (S/N S1)']);
});

test('Install: after a booking the device can be gone, or not be read', async () => {
    for (const state of ['lost', 'removed']) {
        const t = opened({ S1: server(1, []), SSD: ssd() }, () => server(1, [], state), [BOOKED]);
        await t.open(); await t.scan('S1', 'SSD'); await t.send();
        assert.deepEqual([t.device(), t.says()], [undefined, 'Scan the device'], state);
    }
    let isDown = true;
    const t = opened({ S1: server(1, []), SSD: ssd() }, () => isDown ? Promise.reject(NO_CONNECTION) : server(1, [part(1)]), [BOOKED]);
    await t.open(); await t.scan('S1', 'SSD'); await t.send();
    assert.match(t.text(), /Server \(S\/N S1\).*No connection\./);
    assert.equal(t.device().text, 'Server (S/N S1)', 'it stays');
    isDown = false; await t.press(t.again());
    assert.doesNotMatch(t.text(), /No connection/);
});

test('Take Out from the list: what is read says whose the part is, and a late answer is not for another device', async () => {
    const answers = [], t = opened({ S1: server(1, [part(3)]), S3: server(3, [part(2)]) }, id => id === 2 ? new Promise(resolve => answers.push(resolve)) : server(3, []), [BOOKED]);
    await t.open('takeout'); await t.scan('S1');
    assert.equal(t.parts().length, 1);
    await t.press(t.parts()[0]);
    assert.ok(t.parts()[0].disabled, 'off while it is read');
    await t.scan('S3'); answers.shift()(ssd(0, inMachine(20, 1, 3), inMachine(21, 3, 2))); await t.next();
    assert.equal(t.list.size(), 0, 'another device is shown by now');
    await t.press(t.parts()[0]); answers.shift()(ssd(0, { ...inMachine(19, 1, 4), installed: undefined, checkedOutBy: 'Kim' }, inMachine(20, 1, 3), inMachine(21, 3, 2))); await t.next();
    assert.deepEqual([t.list.size(), t.parts()[0].disabled], [1, true]);
    await t.send();
    assert.deepEqual(t.sent[0].rows.map(row => [row.recordId, row.quantity]), [[21, 2]], 'those of this device, and once');
});

test('Take Out from the list: some that stay beside some that come back, and one that is out by now', async () => {
    const item = ssd(0, inMachine(30, 1, 2, { comesBack: true }), inMachine(31, 1, 3)); let isOut = false;
    const t = opened({ S1: server(1, [part(3), part(2, { comesBack: true }), part(1, { lost: true })]) }, id => id === 1 ? server(1, isOut ? [] : [part(3), part(2, { comesBack: true })]) : isOut ? ssd(9) : item, [BOOKED]);
    await t.open('takeout'); await t.scan('S1');
    assert.equal(t.parts().length, 2, 'the lost one has no button');
    await t.press(t.parts()[1]);
    await t.send(); assert.deepEqual(t.sent[0].rows.map(row => [row.recordId, row.quantity]), [[30, 2]]);
    isOut = true; await t.press(t.parts()[0]); await t.next();
    assert.deepEqual([t.list.size(), t.messages.at(-1), t.parts().length], [0, 'SSD is not installed.', 0], 'it says so, and the list is read again');
});

test('after a booking a box whose two labels are read is asked about, in either order', async () => {
    for (const how of ['scan', 'camera']) for (const withoutNumber of [0, 3]) for (const order of [['PC', 'P7'], ['P7', 'PC']]) {
        const name = `${how}, ${order}, ${withoutNumber} without a number`, t = opened({ S1: server(1, []), SSD: ssd(), PC: pc(null, withoutNumber), P7: pc('P7', withoutNumber) }, id => id === 3 ? pc('P7', withoutNumber) : server(1, [part(1)]), [BOOKED, BOOKED]);
        await t.open(); await t.scan('S1', 'SSD'); await t.send();
        await t[how](...order);
        assert.deepEqual([t.isOff(), t.rows().some(text => text.includes('Is this a part or the next device?')), t.device().text], [true, true, 'Server (S/N S1)'], name);
        t.click('into', String(t.rows().length - 1 - t.rows().findIndex(text => text.includes('P7')))); await t.next();
        assert.deepEqual([t.device().text, t.list.size(), t.lines()], ['PC (S/N P7)', 0, []], `${name}: nothing of its box is a part`);
        await t.scan('SSD'); await t.send();
        assert.deepEqual([t.sent[1].intoUnitId, t.sent[1].rows.map(row => row.itemId)], [31, [2]], name);
    }
    // A part without a number that was there before stays the answer for what follows
    const t = opened({ S1: server(1, []), PC: pc(null, 3), P7: pc('P7', 3), SSD: ssd() }, () => server(1, []), [BOOKED]);
    await t.open(); await t.scan('S1', 'SSD'); await t.send(); await t.scan('SSD', 'PC', 'P7');
    assert.ok(!t.rows().some(text => text.includes('Is this a part')));
});

test('the label with the SKU on the box of a device is no part of it, in either order', async () => {
    for (const how of ['scan', 'slowly', 'camera']) for (const withoutNumber of [0, 3]) for (const order of [['SRV', 'S1'], ['S1', 'SRV']]) {
        const name = `${how}, ${order}, ${withoutNumber} without a number`, t = opened({ S1: server(1, []), SRV: srv(withoutNumber), SSD: ssd() }, () => server(1, []), [BOOKED]);
        await t.open(); await t[how](...order);
        assert.deepEqual([t.device().text, t.list.size(), t.lines()], ['Server (S/N S1)', 0, []], name);
        await t.scan('SSD');
        assert.deepEqual([t.says(), t.isOff()], ['Install 1 in Server (S/N S1)', false], name);
    }
    // Alone it needs its number, whatever is on the shelf; scanned with parts before the device was, too
    const t = opened({ S1: server(1, []), SRV: srv(3), SSD: ssd() }, () => server(1, []));
    await t.open(); await t.scan('SRV', 'SSD', 'S1');
    assert.deepEqual([t.says(), t.lines()], ['Install 1 in Server (S/N S1)', ['Server Scan the serial number']]);
    await t.scan('SRV');
    assert.deepEqual([t.says(), t.lines().length], ['Install 1 in Server (S/N S1)', 1]);
});

test('the box of the next device takes the place of the one that stayed, and waits while rows do', async () => {
    for (const how of ['scan', 'camera']) for (const order of [['SRV', 'S2'], ['S2', 'SRV']]) for (const first of ['S1', 'P7']) {
        const name = `${how}, ${order} after ${first}`, t = opened({ S1: server(1, []), S2: server(2, []), P7: pc('P7'), SRV: srv(3), SSD: ssd() }, id => id === 3 ? pc('P7') : server(1, []), [BOOKED]);
        await t.open(); await t.scan(first); if (first === 'P7') { t.click('into', '0'); await t.next(); }
        await t.scan('SSD'); await t.send();
        await t[how](...order);
        assert.deepEqual([t.device().text, t.list.size(), t.lines()], ['Server (S/N S2)', 0, []], name);
        // Rows wait: one line for the box, and nothing of it is a part
        const was = opened({ S1: server(1, []), S2: server(2, []), P7: pc('P7'), SRV: srv(3), SSD: ssd() }, () => server(1, []));
        await was.open(); await was.scan(first); if (first === 'P7') { was.click('into', '0'); await was.next(); }
        await was.scan('SSD'); await was[how](...order);
        assert.deepEqual([was.list.count(), was.lines().map(line => line.slice(0, 16))], [1, ['Server (S/N S2) ']], name);
    }
});

test('Take Out: a box with two labels that is no part leaves no row behind', async () => {
    for (const how of ['scan', 'camera']) for (const order of [['SRV', 'S1'], ['S1', 'SRV']]) for (const inside of [[part(1)], []]) {
        const t = opened({ S1: server(1, inside), SRV: srv(3) }, () => server(1, inside));
        await t.open('takeout'); await t[how](...order);
        assert.deepEqual([t.list.size(), t.parts().length, t.lines().length], [0, inside.length, 1 - inside.length], `${how}, ${order}, ${inside.length}`);
    }
});

test('the device is read again when the view is opened again, also while an answer is on its way', async () => {
    const answers = [], t = opened({ S1: server(1, []), SSD: ssd() }, () => new Promise(resolve => answers.push(resolve)), [BOOKED]);
    await t.open(); await t.scan('S1', 'SSD'); await t.send();
    assert.equal(answers.length, 1);
    await t.open();    // closed and opened
    await t.side('takeout');
    assert.match(t.text(), /Loading…/); assert.doesNotMatch(t.text(), /Nothing is installed/);
    answers.reverse().forEach(answer => answer(server(1, [part(1)]))); await t.next();
    assert.equal(t.parts().length, 1);
    // A client's machine: the other side is pressed before its answer comes
    const late = [], c = opened({ 'CM-9': { machine: desk } }, () => null, [], { client: () => new Promise(resolve => late.push(resolve)) });
    await c.open('takeout'); await c.scan('CM-9'); await c.side('install'); await c.side('takeout');
    assert.match(c.text(), /Loading…/);
    late.forEach(answer => answer({ ...desk, inside: [part(2)] })); await c.next();
    assert.equal(c.parts().length, 1); assert.doesNotMatch(c.text(), /Loading…/);
});

test('the same device scanned again, or opened again, is where it is now', async () => {
    const codes = { S1: server(1, []), SSD: ssd() }; let now = server(1, []);
    const t = opened(codes, () => now, [BOOKED]);
    await t.open(); await t.scan('S1', 'SSD'); await t.send();
    codes.S1 = now = lent(server(1, []));
    await t.scan('S1', 'SSD');
    assert.match(t.text(), /Miller/); assert.deepEqual([t.device().client?.name, t.isOff()], ['Miller', true], 'it asks whether the parts stay there');
    // Answered, and then it is with nobody: that answer is over
    t.device().comesBack = true; codes.S1 = now = server(1, []); await t.scan('S1');
    assert.deepEqual([t.device().client, t.device().comesBack, t.isOff()], [null, undefined, false]);
    // Without a scan, and from a card
    const other = opened({ S1: server(1, []), SSD: ssd() }, () => now, [BOOKED]);
    await other.open(); await other.scan('S1', 'SSD'); await other.send();
    now = lent(server(1, [])); await other.bar('out'); await other.bar('parts');
    assert.equal(other.device().client?.name, 'Miller');
    now = server(1, []); other.scans.views.install({ unitId: 1, itemId: 1, text: 'Server (S/N S1)', client: null }); await other.next();
    assert.deepEqual([other.device().client, other.device().isOffer], [null, undefined]);
    // A client's machine: what is in it is read again
    let inside = []; const c = opened({ 'CM-9': { machine: desk } }, () => null, [], { client: () => ({ ...desk, inside }) });
    await c.open('takeout'); await c.scan('CM-9'); assert.equal(c.parts().length, 0);
    inside = [part(2)]; await c.scan('CM-9'); assert.equal(c.parts().length, 1);
});

test('Take Out from the list: while a part is looked up nothing is booked, and one that comes too late is named', async () => {
    const answers = [], t = opened({ S1: server(1, [part(3), part(1, { itemId: 5, name: 'RAM' })]) }, id => id === 1 ? server(1, []) : new Promise(resolve => answers.push(resolve)), [BOOKED]), ram = { ...ssd(0, inMachine(40, 1, 1)), id: 5, name: 'RAM', sku: 'RAM' };
    await t.open('takeout'); await t.scan('S1'); await t.press(t.parts()[0]); answers.shift()(ssd(0, inMachine(30, 1, 3))); await t.next();
    await t.press(t.parts()[1]); t.click('send'); await t.next();
    assert.deepEqual([t.sent.length, t.messages.at(-1)], [0, 'Scans are still being looked up. Nothing was booked.']);
    answers.shift()(ram); await t.next(); await t.send();
    assert.deepEqual(t.sent[0].rows.map(row => row.recordId), [30, 40]);
    const other = opened({ S1: server(1, [part(3)]) }, () => new Promise(resolve => answers.push(resolve)));
    await other.open('takeout'); await other.scan('S1'); await other.press(other.parts()[0]); await other.bar('in'); answers.shift()(ssd(0, inMachine(30, 1, 3))); await other.next();
    assert.deepEqual([other.list.size(), other.messages.at(-1), other.played.at(-1)], [0, 'SSD: Not taken. Scan it again.', 'bad']);
});

test('"Take Out" on a line that was a row brings the serial number, not the name', async () => {
    const free = pc('P7'), codes = { P7: free, 'K-4': MILLER }, gone = { ...free, availableQuantity: 0, unit: { ...free.unit, state: 'out', record: inMachine(60, 1, 1) } };
    const t = opened(codes, () => gone, [() => json({ row: 0, error: 'It is installed.' }, 400)]);
    await t.open(); await t.bar('out'); await t.scan('K-4', 'P7'); await t.send();
    assert.match(t.lines()[0], /^PC \(S\/N P7\) S\/N P7 is installed in/);
    await t.press(t.line('data-line-open'));
    assert.deepEqual([t.brought, t.list.view()], [['P7'], 'takeout']);
});

test('the answer about the software of one device leaves that of the next one alone', async () => {
    let answer; const reads = [], t = opened({ S1: server(1, []), S2: server(2, []) }, (id, unit) => { reads.push(unit.id); return server(unit.id, []); }, [], { software: true }), send = () => new Promise((yes, no) => { answer = { yes, no }; });
    await t.open(); await t.scan('S1');
    t.cards.at(-1).run('off', send); await t.scan('S2'); answer.yes('Changes saved.'); await t.next();
    assert.deepEqual([t.messages.at(-1), reads], ['Changes saved.', []]); assert.match(t.text(), /software of S2/);
    t.cards.at(-1).run('off', send); await t.scan('S1'); answer.no('Not now.'); await t.next();
    assert.equal(t.messages.at(-1), 'Not now.'); assert.match(t.text(), /software of S1/);
    // For the device that is still set it is read again
    t.cards.at(-1).run('off', send); answer.yes('Changes saved.'); await t.next();
    assert.deepEqual(reads, [1]); assert.match(t.text(), /software of S1/);
});

test('whoever is picked has no part in it: before the view opens, meanwhile, and after a booking', async () => {
    for (const view of ['install', 'takeout']) {
        const codes = { S1: server(1, []), SSD: view === 'install' ? ssd() : ssd(0, inMachine(30, 1, 3)) }, t = opened(codes, () => server(1, []), [BOOKED, BOOKED]), where = () => [t.list.target()?.machine?.text, t.list.target()?.clientId, t.list.target()?.person];
        await t.open(); await t.bar('out'); t.picked.set(MILLER); await t.next();
        assert.equal(t.list.target().clientId, 4);
        const job = t.job; job.value = 'J-1';
        await t.bar('parts'); if (view === 'takeout') await t.side('takeout');
        assert.deepEqual([where(), job.value], [[undefined, undefined, undefined], ''], `${view}: neither the client nor the job number comes along`);
        const into = view === 'install' ? 'Server (S/N S1)' : undefined;
        if (into) await t.scan('S1');
        await t.scan('SSD'); t.picked.set({ ...MILLER, id: 5, displayName: 'Huber' }); await t.next();
        assert.deepEqual(where(), [into, undefined, undefined], `${view}: picked meanwhile`);
        if (into) job.value = 'J-2';
        await t.send();
        const { to, clientId, jobNumber, locationId, rows } = t.sent[0];
        assert.deepEqual([t.sent[0].view, to, clientId, jobNumber, locationId, rows.length, t.sent[0].intoUnitId], [view, null, null, into ? 'J-2' : null, null, 1, into ? 1 : undefined], view);
        assert.deepEqual([where(), job.value], [[into, undefined, undefined], ''], `${view}: after the booking`);
        await t.scan('SSD'); await t.send();
        assert.deepEqual([t.sent[1].jobNumber, t.sent[1].clientId, t.picked.get().id], [into ? '' : null, null, 5], `${view}: with the field empty`);
        await t.bar('out'); assert.equal(t.list.target().clientId, 5, `${view}: there again in Check Out`);
    }
});
