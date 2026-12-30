// The seals in the list of scanned items (#460): the answer in a row, where the row goes by it, what is sent, and what a refusal brings. scan-seal.js
// with the list and a page as in scan-page.mjs; the real page, the box that opens a seal and Review: tests/e2e/t-seals-lists.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { plain, whole } from './scan-page.mjs';

const store = () => { const items = new Map(); return { getItem: key => items.get(key) ?? null, setItem: (key, value) => { items.set(key, String(value)); }, removeItem: key => { items.delete(key); }, get length() { return items.size; }, key: i => [...items.keys()][i] ?? null }; };
const json = (body, status = 200) => () => { const answer = { ok: status === 200, status, json: () => Promise.resolve(body), text: () => Promise.resolve(JSON.stringify(body)), clone: () => answer }; return Promise.resolve(answer); };
const RETURNS = { id: 9, name: 'Returns', inCheck: 0 }, BENCH = { id: 8, name: 'Bench', inCheck: 2 }, KEPT = 'it-scan-open-1-a';
const shelf = { place: { id: 2, name: 'Shelf B' } }, returns = { place: { id: 9, name: 'Returns', check: true } }, tower = { machine: { unitId: 77, text: 'Tower' } };
const ANSWER = 'Say for each sealed item whether the seal is intact.', ASKS = 'Is the seal intact?', NOW = 'Case (S/N C1) is in check by now. Scan it again to release it.';
const seal = (id, more = {}) => ({ id, number: `A-${id}`, state: 'intact', ...more });
/** A case with this serial number, lent to Anna; seal: null for one that was never sealed */
const box = (n, sealed = seal(n), more = {}) => ({ id: 5, name: 'Case', itemType: 1, quantity: 9, availableQuantity: 4, location: 'Shelf A', serials: { active: 9, withoutNumber: 0, outWithout: 0 }, activeCheckouts: [],
    unit: { id: 100 + n, serialNumber: `C${n}`, state: 'out', location: 'Shelf A', record: { id: 10 + n, checkedOutBy: 'Anna', quantity: 1, checkedOutAt: '2026-12-03T08:00:00Z', jobNumber: null }, ...sealed && { seal: sealed }, ...more } });
/** The seal of a piece that was opened while the piece was away */
const OPENED = (id, more = {}) => seal(id, { state: 'broken', outcome: 'Opened', mustCheck: true, ...more });
const inCheckAt = (n, place) => box(n, seal(n, { state: 'broken', outcome: 'Broken' }), { state: 'check', record: { id: 60 + n, checkedOutBy: 'In check', quantity: 1, check: place } });

/** places: what GET /api/scan/views offers, for a page with the views; null: a page without them */
function opened({ answers = [], places = null, device = store(), statuses = () => null, seals = true, opens = async () => true } = {}) {
    const sent = [], asked = [], events = [], toasts = [];
    const p = whole({}, { statuses, keep: KEPT, seals, views: places !== null, more: {
        localStorage: device, unitState: () => '', noConnection: () => 'No connection.', throwIfFailed: async r => { if (r.ok) return r; throw (await r.json()).error; }, showToast: text => toasts.push(text),
        CustomEvent: class { constructor(type) { this.type = type; } }, apiFetch: (url, options) => { sent.push([url, options.body ? JSON.parse(options.body) : null]); return answers.shift()(); },
        ...seals && { sealAsk: { holds: () => false, hint: () => '', open: (what, at) => { asked.push([what.number, at.dataset.act]); return opens(); } } },
        ...places !== null && { scanSwitch: () => ({ start: () => (places.length ? { place: { id: places[0].id, name: places[0].name, check: true } } : null), outdated() {}, drawn() {}, isHeld: () => false, unfit: () => false, done: text => text, booked() {}, failed() {}, listed() {}, holds: () => '', scanned() {} }) } } });
    if (places !== null) p.page.apiGet = async url => { assert.equal(url, '/api/scan/views'); return { places }; };
    p.page.document.dispatchEvent = e => { events.push(e.type); };
    p.box.contains = () => false;
    p.scans.start();
    const all = el => [el, ...el.children.flatMap(all)], { list } = p.scans;
    const acts = act => all(p.box).filter(el => el.attributes['data-act'] === act);
    /** The check place with this id, above the button that books */
    const choose = place => { const target = { dataset: { act: 'seal-place', place: String(place) }, disabled: false, closest: selector => (selector === '[data-act]' ? target : null) }; p.box.listeners.click.forEach(listener => listener({ target })); };
    return { ...p, list, choose, sent, asked, events, toasts, device, acts, says: () => p.button('send').textContent, isOff: () => p.button('send').disabled, next: () => new Promise(resolve => setTimeout(resolve, 5)),
        /** What each row says it does, the first scan first */
        does: () => all(p.box).filter(el => 'data-meaning' in el.attributes).map(el => el.textContent).reverse(), pressed: act => acts(act).map(el => el.attributes['aria-pressed']).reverse() };
}
const scanned = (options, target, view, ...items) => { const t = opened(options); if (view) t.list.begin(view); if (target) target.machine ? t.list.setMachine({ name: 'Tower', unitId: 77 }) : t.list.setPlace({ ...target.place, check: target.place.check || null }); items.forEach(item => t.list.add(item)); return t; };
const rowsSent = t => t.sent.at(-1)[1].rows.map(({ unitId, toStock, sealId, sealIntact }) => [unitId - 100, toStock ?? null, sealId ?? null, sealIntact ?? null]);

test('to the usual places: each sealed one asks, and nothing is booked before', async () => {
    const t = scanned({ answers: [json({ rows: 3, kitsBack: [], inCheck: [{ item: 'Case (S/N C2)', place: 'Returns' }] })] }, null, null, box(1), box(2), box(3, null));
    assert.deepEqual([t.does(), t.says(), t.isOff()], [[ASKS, ASKS, 'Return from Anna'], ANSWER, true]);
    assert.deepEqual([t.pressed('seal-intact'), t.pressed('seal-broken')], [['false', 'false'], ['false', 'false']], 'neither is pressed');
    assert.match(t.rows().at(-1), /Seal A-1/);
    assert.match(t.rows().at(-1), /Another number on it counts as broken\./);
    t.click('seal-intact', 0);
    assert.deepEqual([t.does()[0], t.isOff()], ['Return from Anna', true]);
    t.click('seal-broken', 1);
    assert.deepEqual([t.does(), t.says(), t.isOff()], [['Return from Anna', 'Return from Anna, then into check', 'Return from Anna'], '2 back in stock, 1 to check', false], 'only the server knows where the broken one goes');
    t.click('send'); await t.next();
    assert.deepEqual(rowsSent(t), [[1, null, 1, true], [2, null, 2, false], [3, null, null, null]]);
    assert.equal('sealPlaceId' in t.sent[0][1], false, 'the server knows the only one');
    assert.equal(t.messages.at(-1), '2 items returned. 1 to check at Returns.');
});

test('an answer can be changed, and belongs to the seal it was given for', () => {
    const t = scanned({}, null, null, box(1));
    t.click('seal-broken', 0); t.click('seal-intact', 0);
    assert.deepEqual([t.pressed('seal-intact'), t.pressed('seal-broken'), t.does()], [['true'], ['false'], ['Return from Anna']]);
    // Scanned by its S/N or by its seal it is the same row, with its answer
    t.list.add({ ...box(1), bySeal: { number: 'A-1', valid: true } });
    assert.deepEqual([t.list.size(), t.isOff()], [1, false]);
    t.list.add(box(1, seal(21)));
    assert.deepEqual([t.list.size(), t.does(), t.says()], [1, [ASKS], ANSWER], 'sealed again meanwhile: asked again');
});

test('to a shelf: a broken one goes into check, at the place that is chosen when there are several', async () => {
    const t = scanned({ places: [RETURNS, BENCH], answers: [json({ rows: 2, kitsBack: [], inCheck: [{ item: 'Case (S/N C2)', place: 'Bench' }] })] }, shelf, null, box(1), box(2));
    t.click('seal-intact', 0);
    assert.equal(t.acts('seal-place').length, 0, 'nothing is broken yet');
    t.click('seal-broken', 1); await t.next();
    assert.deepEqual([t.does()[1], t.says(), t.isOff()], ['Choose a check place for Case (S/N C2).', 'Choose where the items go', true]);
    assert.deepEqual(t.acts('seal-place').map(el => el.textContent), ['Returns0 in check', 'Bench2 in check']);
    t.choose(8);
    assert.deepEqual([t.does()[1], t.says(), t.isOff(), t.acts('seal-place').map(el => el.attributes['aria-pressed'])], ['Return from Anna, then into check', 'Put 1 on Shelf B, 1 to check at Bench', false, ['false', 'true']]);
    t.click('send'); await t.next();
    assert.deepEqual([t.sent[0][1].locationId, t.sent[0][1].sealPlaceId, rowsSent(t)], [2, 8, [[1, null, 1, true], [2, null, 2, false]]]);
    assert.equal(t.messages.at(-1), '1 item put on Shelf B. 1 to check at Bench.');
    t.list.add(box(3)); t.click('seal-broken', 0); await t.next();
    assert.equal(t.says(), 'Choose where the items go', 'the next list asks again');
});

test('without the views the places come with the refusal, in which nothing was booked', async () => {
    const refusal = { row: 0, error: 'Choose a check place for Case (S/N C1).', seal: { id: 1, number: 'A-1', unitId: 101, places: [RETURNS, BENCH] } };
    const t = scanned({ answers: [json(refusal, 400)], statuses: () => box(1) }, null, null, box(1));
    t.click('seal-broken', 0);
    assert.deepEqual([t.isOff(), t.acts('seal-place').length], [false, 0]);
    t.click('send'); await t.next();
    assert.deepEqual([t.acts('seal-place').length, t.says(), t.isOff(), t.list.size()], [2, 'Choose where the items go', true, 1]);
    assert.equal(t.messages.at(-1), 'Nothing was saved: Choose a check place for Case (S/N C1).');
});

test('to a check place without a view: intact back into stock unless "Needs a check" is switched on, broken into check', async () => {
    const t = scanned({ answers: [json({ rows: 4, kitsBack: [] })] }, returns, null, box(1), box(2), box(3), box(4, null));
    t.click('seal-intact', 0); t.click('seal-intact', 1); t.click('seal-broken', 2);
    assert.deepEqual([t.acts('check').length, t.says()], [2, '2 back in stock, 2 to check at Returns'], 'the switch is only at the intact ones');
    t.click('check', 1);
    assert.deepEqual([t.does().slice(0, 3), t.says()], [['Return from Anna', 'Return from Anna, then into check', 'Return from Anna, then into check'], '1 back in stock, 3 to check at Returns']);
    t.click('send'); await t.next();
    assert.deepEqual(rowsSent(t), [[1, true, 1, true], [2, null, 2, true], [3, null, 3, false], [4, null, null, null]]);
    assert.equal(t.messages.at(-1), '1 back in stock, 3 to check at Returns.');
});

test('Check In: "Needs a check" waits for the answer, broken sets and locks it, intact clears it', async () => {
    const t = scanned({ places: [RETURNS], answers: [json({ rows: 3, kitsBack: [] })] }, null, 'in', box(1), box(2), box(3)), checks = () => t.acts('check').map(el => [el.attributes['aria-pressed'], 'disabled' in el.attributes]).reverse();
    t.list.answer(false);
    assert.deepEqual([checks(), t.says()], [[['false', true], ['false', true], ['false', true]], ANSWER]);
    t.click('seal-broken', 0); t.click('seal-intact', 1); t.click('seal-intact', 2);
    assert.deepEqual([checks(), t.says(), t.isOff()], [[['true', true], ['false', false], ['false', false]], '2 back in stock, 1 to check at Returns', false]);
    t.click('check', 2);
    assert.deepEqual([checks()[2], t.says()], [['true', false], '1 back in stock, 2 to check at Returns']);
    t.click('send'); await t.next();
    assert.deepEqual([t.sent[0][1].locationId, t.sent[0][1].view, rowsSent(t)], [9, 'in', [[1, null, 1, false], [2, true, 2, true], [3, null, 3, true]]], 'a broken one is sent as one that needs a check');
    assert.equal(t.messages.at(-1), '1 back in stock, 2 to check at Returns.');
});

test('opened while it was away: nothing is asked, and it goes into check', async () => {
    const was = OPENED(1), t = scanned({ answers: [json({ rows: 1, kitsBack: [], inCheck: [{ item: 'Case (S/N C1)', place: 'Returns' }] })] }, null, null, box(1, was));
    assert.deepEqual([t.does(), t.says(), t.isOff(), t.acts('seal-intact').length], [['Return from Anna, then into check'], '1 to check', false, 0]);
    t.click('send'); await t.next();
    assert.deepEqual([rowsSent(t), t.messages.at(-1)], [[[1, null, null, null]], '1 to check at Returns.']);
    // The page did not know it: it is named
    const u = scanned({ answers: [json({ rows: 1, kitsBack: [], inCheck: [{ item: 'Case (S/N C1)', place: 'Returns' }] })] }, null, null, box(1, null));
    u.click('send'); await u.next();
    assert.equal(u.messages.at(-1), 'Case (S/N C1): In check: Returns.');
});

test('opened while it was away, to a shelf: the check place is asked for, and to a check place it goes there', async () => {
    const t = scanned({ places: [RETURNS, BENCH], answers: [json({ rows: 2, kitsBack: [], inCheck: [{ item: 'Case (S/N C1)', place: 'Bench' }] })] }, shelf, null, box(1, OPENED(1)), box(2, null)); await t.next();
    assert.deepEqual([t.does()[0], t.says(), t.isOff(), t.acts('seal-place').length], ['Choose a check place for Case (S/N C1).', 'Choose where the items go', true, 2]);
    t.choose(8);
    assert.deepEqual([t.does()[0], t.says(), t.isOff()], ['Return from Anna, then into check', 'Put 1 on Shelf B, 1 to check at Bench', false]);
    t.click('send'); await t.next();
    assert.deepEqual([t.sent[0][1].locationId, t.sent[0][1].sealPlaceId, rowsSent(t), t.messages.at(-1)], [2, 8, [[1, null, null, null], [2, null, null, null]], '1 item put on Shelf B. 1 to check at Bench.']);
    const u = scanned({ answers: [json({ rows: 1, kitsBack: [] })] }, returns, null, box(1, OPENED(1)));
    assert.deepEqual([u.does(), u.says(), u.isOff(), u.acts('check').length], [['Return from Anna, then into check'], 'Put 1 into check at Returns', false, 0], 'and nobody can choose the stock for it');
    u.click('send'); await u.next();
    assert.deepEqual([rowsSent(u), 'sealPlaceId' in u.sent[0][1]], [[[1, null, null, null]], false]);
});

test('opened while it was away, in Check In and Take Out: "Needs a check" is on and locked', async () => {
    const inTower = { state: 'installed', record: { id: 11, checkedOutBy: null, quantity: 1, checkedOutAt: '2026-12-03T08:00:00Z', installed: { unitId: 77, machine: 'Tower', state: 'free', stays: false } } };
    for (const [view, more, text] of [['in', {}, 'Return from Anna, then into check · since 2026-12-03'], ['takeout', inTower, 'Take out of Tower, then into check']]) {
        const t = scanned({ places: [RETURNS, BENCH], answers: [json({ rows: 1, kitsBack: [] })] }, null, view, box(1, OPENED(1), more));
        // The list is set to "back in stock", and an answer from before the seal was opened says the same
        t.list.answer(true);
        const [check] = t.acts('check');
        assert.deepEqual([t.does(), t.says(), t.isOff(), t.acts('seal-intact').length], [[text], '1 to check at Returns', false, 0], view);
        assert.deepEqual([check.attributes['aria-pressed'], 'disabled' in check.attributes], ['true', true], view);
        t.click('send'); await t.next();
        assert.deepEqual([t.sent[0][1].view, t.sent[0][1].locationId, rowsSent(t), t.messages.at(-1)], [view, 9, [[1, null, null, null]], '1 to check at Returns.'], view);
    }
});

test('opened while it was away, into a machine: it has to go to a check place first, and is returned from its row without an answer', async () => {
    const t = scanned({ answers: [json({ inCheck: { id: 9, name: 'Returns' } })], statuses: () => box(1, OPENED(1, { mustCheck: undefined }), { state: 'check', record: { id: 61, checkedOutBy: 'In check', quantity: 1, check: RETURNS } }) }, tower, null, box(1, OPENED(1)), box(2, null));
    const why = 'Case (S/N C1) was sealed and is open. It has to go to a check place first.';
    assert.deepEqual([t.does()[0], t.says(), t.isOff(), t.acts('seal-intact').length, t.acts('seal-return').length], [why, why, true, 0, 1]);
    t.click('seal-return', 0); await t.next();
    assert.deepEqual(plain(t.sent), [['/api/inventory/checkin', { recordId: 11, notes: null, unitId: 101 }]]);
    assert.deepEqual([t.list.size(), t.isOff(), t.messages.at(-1)], [1, false, 'Case (S/N C1): In check: Returns.']);
});

test('into a machine: broken is returned by itself from its row, and the others stay', async () => {
    const t = scanned({ answers: [json({ inCheck: { id: 9, name: 'Returns' } })], statuses: () => inCheckAt(1, RETURNS) }, tower, null, box(1), box(2));
    t.click('seal-intact', 1); t.click('seal-broken', 0);
    assert.deepEqual([t.does()[0], t.says(), t.isOff(), t.acts('seal-return').length], ['Seal broken. Return it first.', 'Seal broken. Return it first.', true, 1]);
    t.click('seal-return', 0); await t.next();
    assert.deepEqual(plain(t.sent), [['/api/inventory/checkin', { recordId: 11, notes: null, unitId: 101, sealId: 1, sealIntact: false }]]);
    assert.deepEqual([t.list.size(), t.isOff(), t.events, t.messages.at(-1)], [1, false, ['seal-opened'], 'Case (S/N C1): seal broken, now in check: Returns.']);
});

test('several check places: the row asks which one; a lost answer is found out', async () => {
    const answers = [json({ error: 'Choose a check place for Case (S/N C1).', ask: 'seal', seal: { id: 1, number: 'A-1', unitId: 101, places: [RETURNS, BENCH] } }, 409), () => Promise.reject('No answer.')];
    let now = box(1);
    const t = scanned({ answers, statuses: () => now }, tower, null, box(1));
    t.click('seal-broken', 0); t.click('seal-return', 0); await t.next();
    assert.deepEqual([t.acts('seal-return').map(el => el.textContent), t.list.size()], [['Returns0 in check', 'Bench2 in check'], 1]);
    now = inCheckAt(1, RETURNS);
    t.click('seal-return', 0); await t.next();
    assert.deepEqual([t.sent[1][1].sealPlaceId, t.list.size(), t.messages.at(-1)], [9, 0, 'Case (S/N C1): In check: Returns.']);
});

test('a row the page knew nothing of a seal of asks after the refusal; one that has to be opened first offers it', async () => {
    const answers = [json({ row: 0, error: 'Case (S/N C1) is sealed. Return it on its own and say whether the seal is intact.', seal: { id: 1, number: 'A-1', unitId: 101, places: [RETURNS] } }, 400)];
    const t = scanned({ answers, statuses: () => box(1) }, null, null, box(1, null));
    t.click('send'); await t.next();
    assert.deepEqual([t.does(), t.says(), t.messages.at(-1)], [[ASKS], ANSWER, `Nothing was saved: ${ANSWER}`]);
    const why = 'Case (S/N C9) is sealed. Open the seal first.', opens = { id: 9, number: 'A-9', unitId: 109 };
    let yes = false;
    const u = scanned({ answers: [json({ row: 0, error: why, opens }, 400)], statuses: () => box(2, null), opens: async () => yes }, null, null, box(2, null));
    u.click('send'); await u.next();
    assert.deepEqual([u.does(), u.acts('seal-open').map(el => el.textContent)], [[why], ['Open seal A-9']]);
    u.click('seal-open', 0); await u.next();
    assert.deepEqual([u.does(), u.toasts], [[why], []], 'cancelled');
    yes = true; u.click('seal-open', 0); await u.next();
    assert.deepEqual([u.asked, u.does(), u.isOff(), u.toasts, u.acts('seal-open').length], [[['A-9', 'seal-open'], ['A-9', 'seal-open']], ['Return from Anna'], false, ['Seal opened'], 0]);
});

test('a colleague was faster: what is in check by now is released only after another scan, to a shelf or out of a machine', async () => {
    const refusal = { row: 0, error: 'Choose a check place for Case (S/N C1).', seal: { id: 1, number: 'A-1', unitId: 101, mustCheck: true, places: [RETURNS, BENCH] } }, gone = { row: 0, error: 'S/N C1 is in check. Release it first.' };
    let now = box(1, OPENED(1));
    const t = scanned({ answers: [json(refusal, 400), json(gone, 400)], statuses: () => now }, null, null, box(1));
    t.click('seal-intact', 0); t.click('send'); await t.next();
    assert.deepEqual([t.says(), t.acts('seal-place').length], ['Choose where the items go', 2]);
    now = box(1, OPENED(1, { mustCheck: undefined }), { state: 'check', record: { id: 61, checkedOutBy: 'In check', quantity: 1, check: BENCH } });
    t.choose(9); t.click('send'); await t.next();
    assert.deepEqual([t.does(), t.isOff()], [[NOW], true], 'the same button does not release it');
    t.list.setPlace({ id: 2, name: 'Shelf B', check: null });
    assert.deepEqual([t.does(), t.isOff(), t.acts('seal-place').length], [[NOW], true, 0], 'nor another target');
    t.list.add(now);
    assert.deepEqual([t.does(), t.says(), t.isOff(), t.acts('seal-place').length], [['Check finished. Usual place becomes Shelf B'], 'Put 1 on Shelf B', false, 0], 'scanned again: a release, which the row calls one');
    t.list.setMachine({ name: 'Tower', unitId: 77 });
    assert.deepEqual([t.does(), t.acts('seal-return').length], [['Comes from Bench'], 0], 'and nothing to return into check');
    // Neither does an answer from before that count for it, nor what the server asked, when the row was not read again
    const { page } = t, m = page.scanListCore.meaning({ item: now, quantity: 1, recordId: null, moveAll: false, seal: { id: 1, isIntact: false }, sealAsked: refusal.seal }, null);
    assert.deepEqual([m.text, 'seal' in m], ['Check finished. Usual place stays Shelf A', false]);
    assert.equal(page.scanSeal.toStock({ item: box(1, seal(1), { state: 'check', record: { id: 61, checkedOutBy: 'In check', quantity: 1, check: BENCH } }), seal: { id: 1, isIntact: false } }), undefined);
    // Returned and released by then: it is on the shelf, and nothing of it goes into check
    const u = scanned({ answers: [json(refusal, 400)], statuses: () => box(1, OPENED(1, { mustCheck: undefined }), { state: 'free', record: null }) }, shelf, null, box(1));
    u.click('seal-intact', 0); u.click('send'); await u.next();
    u.list.setPlace({ id: 3, name: 'Shelf C', check: null });
    assert.deepEqual([u.does(), u.says(), u.acts('seal-place').length], [['Moves 1 piece'], 'Put 1 on Shelf C', 0]);
});

test('a colleague returned it into check: the row that was answered is not sent as a release, whatever was said and wherever it goes', async () => {
    for (const [answer, target] of [['seal-broken', null], ['seal-intact', null], ['seal-intact', shelf], ['seal-broken', returns]]) {
        const gone = { row: 0, error: 'S/N C1 is in check. Release it first.' }, now = inCheckAt(1, BENCH);
        const t = scanned({ answers: [json(gone, 400), json({ rows: 1, kitsBack: [], inCheck: [] })], statuses: () => now }, target, null, box(1));
        t.click(answer, 0); t.click('send'); await t.next();
        assert.deepEqual([t.does(), t.isOff(), t.sent.length], [[NOW], true, 1], answer);
        t.click('send'); await t.next();
        assert.equal(t.sent.length, 1, 'a second press sends nothing');
        t.list.add(now);
        assert.deepEqual([t.does()[0] === NOW, t.isOff()], [false, false], 'another scan is a choice');
    }
    // Read again for another reason, and a piece that was in check when it was scanned
    const u = scanned({ statuses: () => inCheckAt(1, BENCH) }, null, null, box(1), inCheckAt(2, BENCH));
    u.list.renew(5); await u.next();
    assert.deepEqual([u.does()[0], u.isOff()], [NOW, true]);
    const v = scanned({ statuses: () => inCheckAt(2, BENCH) }, null, null, inCheckAt(2, BENCH));
    v.list.renew(5); await v.next();
    assert.deepEqual([v.does(), v.isOff()], [['Check finished. Usual place stays Shelf A'], false]);
    // Scanned again before the row knew: it says so first, and only the next scan is a choice
    const x = scanned({}, null, null, box(1));
    x.click('seal-broken', 0); x.list.add(inCheckAt(1, BENCH));
    assert.deepEqual([x.does(), x.isOff()], [[NOW], true]);
    x.list.add(inCheckAt(1, BENCH));
    assert.deepEqual([x.does(), x.isOff()], [['Check finished. Usual place stays Shelf A'], false]);
    // In a prepared order meanwhile, or for a person: another scan would not help, and the row says what would
    const order = box(1, seal(1), { state: 'check', record: { id: 71, checkedOutBy: 'In check', quantity: 1, check: { id: null, name: null, order: { id: 5 } } } }), y = scanned({ statuses: () => order }, null, null, box(1));
    y.list.renew(5); await y.next();
    assert.match(y.does()[0], /belongs to prepared order 5/);
    assert.equal(y.isOff(), true);
    // A piece that never had a seal is none of this
    const w = scanned({ statuses: () => box(1, null, { state: 'check', record: { id: 61, checkedOutBy: 'In check', quantity: 1, check: BENCH } }) }, null, null, box(1, null));
    w.list.renew(5); await w.next();
    assert.deepEqual([w.does(), w.isOff()], [['Check finished. Usual place stays Shelf A'], false]);
});

test('a kept list knows after a reload that the case came into check', async () => {
    const device = store(), lost = () => Promise.reject('No answer.'), notSaved = () => json({ booked: false, result: null })();
    let arrives; const status = new Promise(resolve => { arrives = resolve; });
    const t = scanned({ device, answers: [lost, notSaved, lost, lost], statuses: () => status }, null, null, box(1));
    t.click('seal-broken', 0); t.click('send'); await t.next();
    t.click('discard'); await t.next();
    t.click('send'); arrives(inCheckAt(1, BENCH)); await t.next();    // read again while it is under way
    t.click('send'); await t.next();
    const u = opened({ device, answers: [notSaved], statuses: () => inCheckAt(1, BENCH) });
    u.click('discard'); await u.next();
    assert.deepEqual([u.does(), u.isOff()], [[NOW], true]);
});

test('a colleague sealed it again: the row is read after the refusal, and asks about the seal that is on it', async () => {
    const changed = 'The seal of Case (S/N C1) was changed in the meantime. Scan it again.';
    const t = scanned({ answers: [json({ row: 0, error: changed }, 400)], statuses: () => box(1, seal(21)) }, null, null, box(1));
    t.click('seal-intact', 0); t.click('send'); await t.next();
    t.list.setPlace({ id: 2, name: 'Shelf B', check: null });
    assert.deepEqual([t.does(), t.says(), t.pressed('seal-intact')], [[ASKS], ANSWER, ['false']]);
    assert.match(t.rows()[0], /Seal A-21/);
    t.click('seal-intact', 0);
    assert.deepEqual(plain(t.page.scanListCore.request('r', [{ item: box(1, seal(21)), quantity: 1, recordId: null, moveAll: false, seal: { id: 21, isIntact: true } }], null, null).rows[0]), { itemId: 5, quantity: 1, recordId: 11, moveAll: false, unitId: 101, sealId: 21, sealIntact: true });
});

test('what the server asked about counts until the page knows better: scanned again, read again, or a newer seal', async () => {
    const asks = json({ row: 0, error: 'Case (S/N C1) is sealed.', seal: { id: 3, number: 'A-3', unitId: 101, places: [RETURNS] } }, 400), { meaning } = opened().page.scanListCore;
    const says = (item, asked) => { const m = meaning({ item, quantity: 1, recordId: null, moveAll: false, sealAsked: asked }, null); return [m.problem ?? null, m.seal?.number ?? null]; };
    const asked = { id: 3, number: 'A-3', unitId: 101 };
    assert.deepEqual([says(box(1), asked), says(box(1, null), asked)], [[ASKS, 'A-3'], [ASKS, 'A-3']], 'a newer one than the page knows');
    assert.deepEqual(says(box(1, seal(4)), { ...asked, mustCheck: true }), [ASKS, 'A-4'], 'an older one');
    assert.deepEqual(says(box(1, seal(4, { state: 'broken' })), asked), [null, null], 'an older one, and the last one is broken');
    // The refused row cannot be read: then it is what the server said, until it is scanned again or something is done on its card
    for (const again of [t => t.list.add(box(1, null)), t => t.list.renew(5)]) {
        let now = null;
        const t = scanned({ answers: [asks], statuses: () => now }, null, null, box(1, null));
        t.click('send'); await t.next();
        assert.deepEqual([t.does(), t.isOff()], [[ASKS], true]);
        now = box(1, null, { canBe: { there: true, records: [], lost: false } }); again(t); await t.next();
        assert.equal(t.rows()[0].includes('Seal A-3'), false);
    }
});

test('a piece that can be one of those without a number: the page cannot know that it comes back, so the question of the server stays', async () => {
    const free = box(1, OPENED(1, { mustCheck: undefined }), { state: 'free', record: null, canBe: { there: true, records: [40], lost: false } });
    Object.assign(free, { activeCheckouts: [{ id: 40, checkedOutBy: 'Anna', quantity: 1, checkedOutAt: '2026-12-03T08:00:00Z', jobNumber: null }] });
    const t = scanned({ answers: [json({ row: 0, error: 'Case (S/N C1) is sealed.', seal: { id: 1, number: 'A-1', unitId: 101, mustCheck: true, places: [RETURNS, BENCH] } }, 400)], statuses: () => structuredClone(free) }, shelf, null, free);
    const from = id => { const target = { dataset: { act: 'whose', record: String(id) }, disabled: false, closest: selector => (selector === '[data-act]' ? target : { dataset: { i: '0' } }) }; t.box.listeners.click.forEach(listener => listener({ target })); };
    from(40);
    assert.deepEqual([t.says(), t.isOff()], ['Put 1 on Shelf B', false], 'the page does not know that it was sealed when Anna got it');
    t.click('send'); await t.next();
    assert.deepEqual([t.does(), t.isOff(), t.acts('seal-place').length], [['Choose a check place for Case (S/N C1).'], true, 2], 'the row was read again, and still says what the server said');
    from(0);
    assert.deepEqual([t.acts('seal-place').length, t.says(), t.isOff()], [0, 'Put 1 on Shelf B', false], 'it was on the shelf, so nothing comes back');
});

test('the only check place there is stands on the button, and is not asked for', async () => {
    const t = scanned({ places: [RETURNS] }, null, null, box(1));
    t.click('seal-broken', 0); await t.next();
    assert.deepEqual([t.says(), t.isOff(), t.acts('seal-place').length], ['1 to check at Returns', false, 0]);
});

test('a seal nobody looked at since is asked about as well', () => {
    const t = scanned({}, null, null, box(1, seal(1, { state: 'unchecked' })));
    assert.deepEqual([t.does(), t.says(), t.isOff()], [[ASKS], ANSWER, true]);
    t.click('seal-intact', 0);
    assert.deepEqual([t.does(), t.says(), t.isOff()], [['Return from Anna'], 'Return 1', false]);
});

test('of more than four check places four are shown, and then all of them', async () => {
    const five = [RETURNS, BENCH, ...[10, 11, 12].map(id => ({ id, name: `Place ${id}`, inCheck: 0 }))], t = scanned({ places: five }, null, null, box(1));
    t.click('seal-broken', 0); await t.next();
    assert.deepEqual([t.acts('seal-place').length, t.acts('seal-all').map(el => el.textContent)], [4, ['Show all 5']]);
    t.click('seal-all');
    assert.deepEqual([t.acts('seal-place').length, t.acts('seal-all').length], [5, 0]);
    t.choose(12);
    assert.deepEqual([t.says(), t.isOff()], ['1 to check at Place 12', false]);
});

test('the second click of a double one belongs to the answer, however long the list took to be drawn', () => {
    const t = scanned({ places: [RETURNS] }, null, 'in', box(1)), needs = () => t.acts('check')[0].attributes['aria-pressed'];
    const click = (act, timeStamp, detail = 1) => { t.ms.at = timeStamp + 900; const target = { dataset: { act, seal: '1' }, disabled: false, closest: selector => (selector === '[data-act]' ? target : { dataset: { i: '0' } }) }; t.box.listeners.click.forEach(listener => listener({ target, timeStamp, detail })); };
    click('seal-intact', 1000); click('check', 1400);
    assert.equal(needs(), 'false', 'by the time of the click, and not by when the page came to it');
    click('check', 1600);
    assert.equal(needs(), 'true', 'half a second later it is another press');
    click('check', 5000); click('seal-intact', 6000); click('check', 6900, 2);
    assert.equal(needs(), 'false', 'the browser says that it was a double one');
    click('check', 8000); click('check', 8100, 2);
    assert.equal(needs(), 'false', 'a double one that has nothing to do with an answer is two presses');
    click('seal-intact', 9000); click('check', 9010, 0);
    assert.equal(needs(), 'true', 'by keyboard nothing is held back');
});

test('"Open seal" at the row of a part: the row of the case itself is read again', async () => {
    const opens = { id: 1, number: 'A-1', unitId: 101 };
    let now = box(1);
    const t = scanned({ answers: [json({ row: 1, error: 'Case (S/N C1) is sealed. Open the seal first.', opens }, 400)], statuses: (_, unit) => (unit.id === 101 ? now : box(2, null)) }, null, null, box(1), box(2, null));
    t.click('seal-intact', 0); t.click('send'); await t.next();
    now = box(1, OPENED(1));
    t.click('seal-open', 1); await t.next();
    assert.deepEqual([t.does(), t.says(), t.isOff()], [['Return from Anna, then into check', 'Return from Anna'], '1 back in stock, 1 to check', false]);
});

test('kept on the device: the same request goes again, and discarded the answers are still there', async () => {
    const device = store(), t = scanned({ device, places: [RETURNS, BENCH], answers: [() => Promise.reject('No answer.')] }, null, null, box(1), box(2));
    t.click('seal-intact', 0); t.click('seal-broken', 1); await t.next();
    t.choose(8);
    t.click('send'); await t.next();
    const again = opened({ device, places: [RETURNS, BENCH], answers: [json({ booked: false, result: null })], statuses: (_, unit) => box(unit.id - 100) });
    assert.deepEqual([again.pressed('seal-intact'), again.pressed('seal-broken'), again.says()], [['true', 'false'], ['false', 'true'], 'Send again']);
    again.click('discard'); await again.next();
    assert.deepEqual([again.pressed('seal-intact'), again.isOff(), again.acts('seal-place').map(el => el.attributes['aria-pressed'])], [['true', 'false'], false, ['false', 'true']]);
});

test('one item by itself, as on the card of a place, says nothing of its seal: that is asked when it is booked', () => {
    const { page } = opened(), row = { item: box(1), quantity: 1, recordId: null, moveAll: false, isAlone: true }, m = page.scanListCore.meaning(row, returns);
    assert.deepEqual([m.kind, m.text, m.problem ?? null, 'seal' in m], ['check', 'Return from Anna, then into check', null, false]);
    assert.deepEqual(plain(page.scanListCore.request('r-1', [row], returns, null).rows), [{ itemId: 5, quantity: 1, recordId: 11, moveAll: false, unitId: 101 }]);
});

test('while the module is off nothing of it is there', async () => {
    const t = scanned({ seals: false, answers: [json({ rows: 1, kitsBack: [] })] }, returns, null, box(1));
    assert.deepEqual([t.does(), t.says(), t.acts('seal-intact').length, t.acts('check').length], [['Return from Anna, then into check'], 'Put 1 into check at Returns', 0, 0]);
    t.click('send'); await t.next();
    assert.deepEqual(plain(t.sent[0][1].rows), [{ itemId: 5, quantity: 1, recordId: 11, moveAll: false, unitId: 101 }]);
});
