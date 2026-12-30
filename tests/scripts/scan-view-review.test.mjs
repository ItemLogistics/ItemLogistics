// The view Review (#462) with its script alone, scan-review.js, on a page as in scan-page.mjs: what a decision sends, and that it is the same request until the server has
// booked or refused it, however often it is pressed and whatever is scanned between; answers that overtake each other; what was typed. In the real page: tests/e2e/t-scan-views-review.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { element, load, page } from './scan-page.mjs';
import { noQuantity, piecesFrom } from './script-page.mjs';

const BENCH = { id: 9, name: 'Workbench' }, SIDE = { id: 8, name: 'Side' }, SINCE = '2026-12-03T08:00:00Z', NO_ANSWER = 'No answer.', NO_CONNECTION = 'No connection.', WORN = { id: 3, name: 'Worn' };
const laptop = (more = {}) => ({ recordId: 50, itemId: 5, name: 'Laptop', sku: 'LAP', quantity: 1, place: BENCH, since: SINCE, settled: false, location: 'Shelf A', notes: null, unit: { id: 7, serialNumber: 'S7', condition: null }, parts: 3, ...more });
const cable = (more = {}) => ({ recordId: 60, itemId: 6, name: 'Cable', sku: 'CA', quantity: 8, place: BENCH, since: SINCE, settled: false, location: 'Shelf A', notes: null, ...more });
const json = (body, status = 200) => Promise.resolve({ ok: status === 200, status, json: () => Promise.resolve(body), text: () => Promise.resolve(typeof body === 'string' ? body : JSON.stringify(body)) });
const booked = (more = {}) => () => json({ id: 50, inventoryItemId: 5, checkedInAt: SINCE, notes: null, ...more });
const later = () => { let end; const answer = new Promise(resolve => { end = resolve; }); return { answer: () => answer, end: async (...it) => { end(await json(...it)); } }; };

/** answers: to what is booked, one after the other; reads: to the first questions about the worklist, instead of what is in store; most: as many entries of all items are given */
function opened(store, { answers = [], reads = [], most = 500 } = {}) {
    const sent = [], asked = [], messages = [], offers = [], clock = { at: 10_000 }, opens = [], all = el => [el, ...el.children.flatMap(all)];
    const list = item => { const its = store.filter(e => item === null || e.itemId === item); return { total: its.length, pieces: its.reduce((n, e) => n + e.quantity, 0), entries: item === null ? its.slice(0, most) : its, places: [BENCH, SIDE], conditions: [WORN] }; };
    load(['location-card.js', 'parts-card.js', 'unit-card.js', 'scan-pieces.js', 'scan-machines.js', 'scan-list-core.js', 'scan-sending.js', 'scan-keys.js', 'scan-views.js', 'scan-review.js'], {
        performance: { now: () => clock.at }, piecesFrom, noQuantity, escHtml: text => text, conditionPillHtml: c => c.name, modules: {}, fmtUtc: at => at.slice(0, 10), matchMedia: () => ({ matches: true }),
        localStorage: { getItem: () => null, setItem() {}, removeItem() {} }, noConnection: () => NO_CONNECTION, noAnswer: () => NO_ANSWER, scanFeedback: { play() {} },
        throwIfFailed: async r => { if (r.ok) return r; throw `Something went wrong (${r.status}).`; },
        undoOffer: (answer, { name, check }) => ({ recordId: answer.id, name, check }), offerUndo: offer => offers.push(offer),
        apiFetch: (url, options) => {
            if (!options?.body) { asked.push(url); return reads.length ? reads.shift()() : json(list(url.includes('?item=') ? +url.split('=')[1] : null)); }
            sent.push(JSON.parse(options.body));
            return answers.shift()();
        }
    });
    const box = element(), alertBox = element(), field = element('input', 'text');
    const review = page.scanReview({ look: { btn: 'btn', chosen: 'chosen', input: 'in' }, account: 'a', name: 'n', page: { alert: m => messages.push(m), hide() {}, clear() {}, begin() {}, pick() {}, alertBox, field, active: () => true, views: { camera() {}, bring() {} } } }, box,
        { has: () => true, called: view => view, isCard: () => false, open: (...it) => opens.push(it), details() {} });
    const next = () => new Promise(resolve => setTimeout(resolve, 5)), find = key => all(box).find(el => el.attributes['data-do'] === key);
    // As the browser does it: the box hears of a click first, and can keep it from the button
    const isOpen = el => !!el && ('data-open' in el.attributes || isOpen(el.parent));
    const click = async el => {
        let isKept = false;
        const target = { closest: selector => { assert.equal(selector, '[data-open] [data-do]'); return 'data-do' in el.attributes && isOpen(el) ? el : null; } };
        box.listeners.click.forEach(f => f({ target, preventDefault() {}, stopPropagation() { isKept = true; } }));
        if (!isKept) el.listeners.click.forEach(f => f({ target: el }));
        await next();
    };
    /** after: how many ms after what came before */
    const press = async (key, after = 1000) => { clock.at += after; const el = find(key); assert.ok(el, `${key} is there`); await click(el); };
    const tap = async (name, after = 1000) => { clock.at += after; await click(all(box).find(el => el.classes.has('scan-review-name') && el.children[0].textContent === name)); };
    const item = e => ({ id: e.itemId, name: e.name, itemType: 1, quantity: 9, availableQuantity: 1, activeCheckouts: [], ...(e.unit ? { unit: { ...e.unit, state: 'check', history: [] } } : {}) });
    return { review, store, sent, asked, messages, offers, opens, next, press, tap, find, box, alertBox, clock, input: type => all(box).find(el => el.tag === 'input' && el.attributes.type === type),
        scan: async e => { review.take(() => Promise.resolve(item(e)), e.sku); await next(); }, text: () => box.textContent, names: () => all(box).filter(el => el.classes.has('scan-review-name')).map(el => el.children[0].textContent),
        choose: async (kind, name) => { all(box).find(el => el.attributes['data-choose'] === kind && (el.textContent + el.children.map(c => c.innerHTML ?? '').join('')).includes(name)).listeners.click.forEach(f => f({})); await next(); },
        chosen: () => all(box).filter(el => el.attributes['aria-pressed'] === 'true').map(el => el.textContent + el.children.map(c => c.innerHTML ?? '').join('')) };
}

test('a decision sends what the entry showed; the same request goes again until it is booked, also after another scan', async () => {
    const t = opened([laptop(), cable()], { answers: [() => Promise.reject(NO_ANSWER), () => json({}, 503), () => json({}, 504), () => Promise.reject(NO_CONNECTION), booked()] });
    t.review.open(); await t.next(); await t.scan(laptop()); await t.press('ok');
    assert.equal(t.find('ok'), undefined, 'no other decision while nobody knows about the first');
    for (let i = 0; i < 4; i++) { await t.scan(cable()); await t.scan(laptop()); await t.press('retry'); }
    assert.deepEqual([t.sent.length, new Set(t.sent.map(body => JSON.stringify(body))).size], [5, 1]);
    const { requestId, ...body } = t.sent[0];
    assert.ok(requestId.length > 10);
    assert.deepEqual(body, { recordId: 50, quantity: 1, result: 'ok', removeCondition: false, conditionId: null, locationId: null, notes: null, seenConditionId: null, seenPlaceId: 9, seenNotes: null });
    assert.deepEqual([t.messages.at(-1), t.offers.length, t.review.isDirty()], ['Laptop (S/N S7): Back in stock.', 1, false]);
});

test('a first press that never reached the server is no request: the next one is new', async () => {
    const t = opened([laptop()], { answers: [() => Promise.reject(NO_CONNECTION), booked()] });
    t.review.open(); await t.next(); await t.scan(laptop()); await t.press('ok'); await t.press('ok');
    assert.equal(new Set(t.sent.map(body => body.requestId)).size, 2);
});

test('refused, it is over: the worklist is read again and the next decision is another request', async () => {
    const t = opened([laptop()], { answers: [() => json('This entry was changed in the meantime. Open it again.', 400), booked()] });
    t.review.open(); await t.next(); await t.scan(laptop());
    const before = t.asked.length;
    t.store[0] = laptop({ unit: { id: 7, serialNumber: 'S7', condition: WORN }, notes: 'Fan' });
    await t.press('ok');
    assert.deepEqual([t.asked.length, t.messages.at(-1)], [before + 1, 'This entry was changed in the meantime. Open it again.']);
    await t.press('remove');
    assert.deepEqual([t.sent[1].removeCondition, t.sent[1].seenConditionId, t.sent[1].seenNotes, t.offers.length], [true, 3, 'Fan', 0]);
    assert.notEqual(t.sent[0].requestId, t.sent[1].requestId);
});

test('it went out of check while its request had no answer: the request is over, and the next time it is another piece of work', async () => {
    const t = opened([laptop()], { answers: [() => Promise.reject(NO_ANSWER), booked({ id: 51 })] });
    t.review.open(); await t.next(); await t.scan(laptop()); await t.press('ok');
    t.store.length = 0; t.review.again(); await t.next(); assert.equal(t.review.isDirty(), false);
    t.store.push(laptop({ recordId: 51 })); await t.scan(laptop()); await t.press('ok');
    assert.deepEqual(t.sent.map(body => body.recordId), [50, 51]); assert.notEqual(t.sent[0].requestId, t.sent[1].requestId);
});

test('a second press while it is on its way sends nothing', async () => {
    const wait = later(), t = opened([laptop()], { answers: [wait.answer] });
    t.review.open(); await t.next(); await t.scan(laptop()); const ok = t.find('ok');
    for (let i = 0; i < 3; i++) ok.listeners.click.forEach(f => f({ target: ok }));
    await t.next(); assert.equal(t.sent.length, 1);
    await wait.end({ id: 50, checkedInAt: SINCE }); await t.next(); assert.equal(t.sent.length, 1);
});

test('of several pieces only a number that can be; what is left stays open', async () => {
    const t = opened([cable()], { answers: [() => { t.store[0] = cable({ quantity: 5 }); return booked()(); }] });
    t.review.open(); await t.next(); await t.scan(cable());
    for (const wrong of ['', '0', '1.5', 'x']) { t.input('number').value = wrong; await t.press('ok'); }
    assert.equal(t.sent.length, 0);
    t.input('number').value = '3'; await t.press('ok');
    assert.deepEqual([t.sent[0].quantity, t.messages.at(-1), t.input('number').attributes.value], [3, '3 × Cable: Back in stock.', '5']);
});

test('not OK sends only what was changed, and a condition brings the check place it is kept at', async () => {
    const t = opened([laptop()], { answers: [() => json({ recordId: 50, place: SIDE, condition: WORN, notes: 'Fan' })] });
    t.review.open(); await t.next(); await t.scan(laptop()); await t.press('bad');
    assert.match(t.text(), /Stays in check at Workbench\./);
    await t.choose('condition', 'Worn'); await t.choose('place', 'Side'); assert.match(t.text(), /Stays in check at Side\./);
    t.input('text').value = ' Fan '; await t.press('save');
    assert.deepEqual([t.sent[0].result, t.sent[0].conditionId, t.sent[0].locationId, t.sent[0].notes, t.sent[0].seenPlaceId], ['bad', 3, 8, 'Fan', 9]);
    assert.equal(t.messages.at(-1), 'Laptop (S/N S7): Stays in check at Side.');
});

test('while something typed is not saved, no scan opens another entry', async () => {
    const t = opened([laptop(), cable()]);
    t.review.open(); await t.next(); await t.scan(laptop()); await t.press('bad'); t.input('text').value = 'Fan';
    await t.scan(cable());
    assert.equal(t.messages.at(-1), 'Save or cancel first. Scan it again.'); assert.equal(t.input('text').value, 'Fan'); assert.ok(t.review.isDirty());
    // Left and opened again it is still there
    t.review.close(); t.review.open(); await t.next(); assert.equal(t.input('text').value, 'Fan');
    await t.press('cancel'); assert.equal(t.review.isDirty(), false); await t.scan(cable()); assert.equal(t.names()[0], 'Cable');
});

test('a press right after an entry opened or changed decides nothing: it can be the second one of a double tap', async () => {
    const t = opened([laptop(), cable()], { answers: [booked()] });
    t.review.open(); await t.next(); await t.scan(laptop());
    await t.press('ok', 0); await t.press('ok', 699); assert.equal(t.sent.length, 0);
    // Changed by somebody else while it is open
    t.clock.at += 1000; t.store[0] = laptop({ notes: 'Fan' }); t.review.again(); await t.next(); await t.press('ok', 300); assert.equal(t.sent.length, 0);
    await t.press('ok', 400); assert.equal(t.sent.length, 1);
    // And right after a decision nothing at all
    await t.tap('Cable', 600); assert.equal(t.find('ok'), undefined); await t.tap('Cable', 100); assert.ok(t.find('ok'));
});

test('refused, what was typed and chosen for "Not OK" stays, and is sent for what is there now', async () => {
    const t = opened([laptop()], { answers: [() => json('This entry was changed in the meantime. Open it again.', 400), () => json({ recordId: 50, place: SIDE, condition: WORN, notes: 'Dropped\nFan' })] });
    t.review.open(); await t.next(); await t.scan(laptop()); await t.press('bad'); await t.choose('condition', 'Worn'); await t.choose('place', 'Side'); t.input('text').value = 'Fan';
    t.store[0] = laptop({ notes: 'Dropped' }); await t.press('save');
    assert.deepEqual([t.input('text').value, t.chosen(), t.review.isDirty()], ['Fan', ['Worn', 'Side'], true]); assert.match(t.text(), /Notes: Dropped/);
    await t.press('save');
    assert.deepEqual([t.sent[1].conditionId, t.sent[1].locationId, t.sent[1].notes, t.sent[1].seenNotes, t.review.isDirty()], [3, 8, 'Fan', 'Dropped', false]);
});

test('an older answer about the worklist never takes the place of a newer one', async () => {
    const slow = later(), t = opened([laptop(), cable()], { reads: [slow.answer] });
    t.review.open(); t.review.again(); await t.next(); const now = t.text(); assert.match(now, /9 in check/);
    await slow.end({ total: 0, pieces: 0, entries: [], places: [] }); await t.next(); assert.equal(t.text(), now);
});

test('the numbers are right after a scan: something went out of check since, or came into it', async () => {
    const t = opened([laptop(), cable()]);
    t.review.open(); await t.next(); t.store.shift(); await t.scan(laptop());
    assert.match(t.messages.at(-1), /^Laptop \(S\/N S7\) is not in check\./); assert.match(t.text(), /^8 in check/); assert.doesNotMatch(t.text(), /Only the oldest/);
    t.store.push(laptop()); await t.scan(laptop()); assert.match(t.text(), /^9 in check/);
    // With more than are shown only the server knows
    const u = opened([laptop(), cable(), laptop({ recordId: 80, itemId: 8, name: 'Saw' })], { most: 1 });
    u.review.open(); await u.next(); u.store.shift(); await u.scan(laptop()); await u.next(); assert.match(u.text(), /^9 in check.*Only the oldest 1 of 2 are shown\.$/);
    // Tapped and not scanned, one that was found stays as well
    await u.scan(u.store[1]); await u.scan(cable()); await u.tap('Saw (S/N S7)'); u.review.again(); await u.next(); assert.ok(u.find('ok')); assert.ok(u.names().includes('Saw (S/N S7)'));
});

const drill = (more = {}) => cable({ recordId: 70, itemId: 7, name: 'Drill', sku: 'DR', ...more }), CHANGED = 'This entry was changed in the meantime. Open it again.';

test('one that is not shown is found by its scan and stays, whatever is read since', async () => {
    const t = opened([laptop(), cable(), drill()], { most: 2, answers: [() => { t.store[2] = drill({ quantity: 5 }); return booked()(); }, () => json(CHANGED, 400)] });
    t.review.open(); await t.next(); assert.match(t.text(), /^17 in check.*Only the oldest 2 of 3 are shown\.$/); assert.deepEqual(t.names(), ['Laptop (S/N S7)', 'Cable']);
    await t.scan(drill()); assert.deepEqual([t.names()[0], t.input('number').attributes.value], ['Drill', '8']);
    t.review.again(); await t.next(); assert.equal(t.names()[0], 'Drill'); assert.match(t.text(), /Only the oldest 2 of 3 are shown/);
    // What is left stays open
    t.input('number').value = '3'; await t.press('ok'); assert.deepEqual([t.names()[0], t.input('number').attributes.value], ['Drill', '5']); assert.match(t.text(), /^14 in check/);
    // And so does what was typed, after a refusal
    await t.press('bad'); t.input('text').value = 'Blunt'; t.input('number').value = '5'; await t.press('save'); assert.deepEqual([t.messages.at(-1), t.names()[0], t.input('text').value], [CHANGED, 'Drill', 'Blunt']);
    // Released by somebody else, it goes
    t.store.pop(); await t.press('cancel'); t.review.again(); await t.next(); assert.deepEqual([t.names(), t.find('ok')], [['Laptop (S/N S7)', 'Cable'], undefined]);
});

test('one that is not shown, scanned before the worklist is there or while it is read again', async () => {
    const first = later(), t = opened([laptop(), cable(), drill()], { most: 2, reads: [first.answer] });
    t.review.open(); await t.scan(drill()); assert.deepEqual(t.names(), []);
    await first.end({ total: 3, pieces: 17, entries: [laptop(), cable()], places: [BENCH, SIDE] }); await t.next(); await t.next();
    assert.equal(t.names()[0], 'Drill'); assert.ok(t.find('ok'));
    t.review.close(); t.review.open(); await t.scan(drill()); await t.next(); assert.equal(t.names()[0], 'Drill'); assert.ok(t.find('ok'));
    // One the server has no answer for is said, and opens nothing
    const u = opened([laptop()], { reads: [() => Promise.reject(NO_CONNECTION), () => Promise.reject(NO_CONNECTION)] });
    u.review.open(); await u.next(); await u.scan(laptop()); assert.deepEqual([u.messages.at(-1), u.names()], [NO_CONNECTION, []]);
});

test('booked without an answer and not among those that are shown: once it is gone nothing waits for it', async () => {
    const t = opened([laptop(), cable(), drill()], { most: 1, answers: [() => Promise.reject(NO_ANSWER), () => Promise.reject(NO_ANSWER)] });
    t.review.open(); await t.next(); await t.scan(drill()); t.input('number').value = '8'; await t.press('ok'); t.review.again(); await t.next();
    assert.ok(t.find('retry'), 'it is still in check, so nobody knows'); assert.equal(t.review.isDirty(), true);
    // Also when something else was scanned meanwhile: it is still the same request
    await t.scan(laptop()); t.review.again(); await t.next(); assert.equal(t.review.isDirty(), true); await t.scan(drill()); await t.press('retry'); assert.equal(new Set(t.sent.map(body => body.requestId)).size, 1);
    t.store.pop(); t.review.again(); await t.next(); assert.deepEqual([t.review.isDirty(), t.names()], [false, ['Laptop (S/N S7)']]);
    // It went while the request was on its way
    const wait = later(), u = opened([laptop(), cable()], { answers: [() => wait.answer().then(() => Promise.reject(NO_ANSWER))] });
    u.review.open(); await u.next(); await u.scan(laptop()); await u.press('ok'); u.store.shift(); u.review.again(); await u.next(); await wait.end({}); await u.next();
    assert.deepEqual([u.messages.at(-1), u.review.isDirty()], [NO_ANSWER, false]);
});

test('without an answer it says so, and is asked again', async () => {
    const t = opened([laptop()], { reads: [() => Promise.reject(NO_CONNECTION), () => json('', 404)] });
    t.review.open(); await t.next(); assert.match(t.text(), /No connection\./);
    await t.press('read'); assert.match(t.text(), /This page is out of date/);
    await t.press('read'); assert.match(t.text(), /1 in check/);
});

test('without an answer the worklist of before is not shown as if it were that of now', async () => {
    const reads = [], t = opened([laptop(), cable()], { reads, answers: [() => { t.store[1] = cable({ quantity: 5 }); reads.push(() => Promise.reject(NO_CONNECTION)); return booked()(); }] });
    t.review.open(); await t.next(); assert.doesNotMatch(t.text(), /out of date/);
    t.review.close(); reads.push(() => Promise.reject(NO_CONNECTION)); t.review.open(); await t.next();
    assert.match(t.text(), /^No connection\. What is shown here can be out of date\.Try again9 in check/);
    await t.press('read'); assert.doesNotMatch(t.text(), /out of date/);
    // Booked, and then no answer: what is known to be left
    await t.scan(cable()); t.input('number').value = '3'; await t.press('ok');
    assert.match(t.text(), /^No connection\. .*Try again6 in check/); assert.equal(t.input('number').attributes.value, '5');
});
