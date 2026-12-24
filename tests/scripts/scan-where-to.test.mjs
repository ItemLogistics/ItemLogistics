// Scans typed into "Where to" and the job number of "Scan several", with the real scripts (#68), run with:
// node --test tests/scripts/*.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { whole, scanned, later, GONE } from './scan-page.mjs';

const muster = { id: 5, displayName: 'Muster GmbH' }, beispiel = { id: 6, displayName: 'Beispiel AG' };
const item = (id, name) => ({ id, name, itemType: 1, quantity: 5, availableQuantity: 5, activeCheckouts: [] });
const cable = item(1, 'Cable'), names = t => t.scans.list.size();
const target = t => t.scans.list.target() && { ...t.scans.list.target() };

test('a customer number answered while a scanner types into "Where to": decided after the scan, the client is picked', async () => {
    let answer;
    const t = whole({ 'K-100': muster, 'B-200': new Promise(resolve => { answer = resolve; }), 'CBL-1': cable });
    t.scans.code('K-100');
    await t.scans.settled();
    t.scans.code('B-200');
    const keys = scanned('CBL-1');
    t.type(t.who, keys.slice(0, 2));    // the first keys of the scan, then the answer comes
    answer(beispiel);
    await later(null, 60);
    assert.deepEqual([t.messages, t.picked.get()], [[], muster], 'not decided while the scan is coming');
    t.type(t.who, keys.slice(2));
    await t.scans.settled();
    assert.deepEqual([t.messages, t.picked.get(), t.who.value, names(t), t.played], [[], beispiel, 'Beispiel AG', 1, ['ok', 'ok', 'ok']]);
    assert.deepEqual(target(t), { person: 'Beispiel AG', clientId: 6 });
});

test('a customer number answered while a name is typed into "Where to" by hand: ignored and named, soon after the keys', async () => {
    const t = whole({ 'K-100': muster, 'B-200': beispiel });
    t.scans.code('K-100');
    await t.scans.settled();
    t.scans.code('B-200');
    t.type(t.who, [['x', 500]]);
    await later(null, 60);
    assert.deepEqual(t.messages, [], 'the first key may be a scanner\'s');
    t.type(t.who, [['y', 150]]);
    t.ms.at += 60;    // 210 ms after the first key, no scan: the name is still being typed
    await t.scans.settled();
    assert.deepEqual([t.messages, t.picked.get(), t.who.value], [['B-200: ignored, the client was removed.'], muster, 'Muster GmbHxy']);
});

// A client in "Where to", a customer number still being looked up, and keys typed there
async function typing(keys, codes = {}) {
    let answer;
    const t = whole({ 'K-100': muster, 'B-200': new Promise(resolve => { answer = resolve; }), 'CBL-1': cable, ...codes });
    t.scans.code('K-100');
    await t.scans.settled();
    t.scans.code('B-200');
    t.type(t.who, keys);
    return { t, answered: () => { answer(beispiel); return later(null, 60); } };
}
const dropped = ['B-200: ignored, the client was removed.'];

test('when a late customer number is decided: after a scan that may still be coming, at once for a name typed by hand', async () => {
    // Steady typing for longer than a scan's first keys take: at once, also right after a key
    const name = await typing([['a', 500], ['b', 150], ['c', 150]]);
    await name.answered();
    assert.deepEqual(name.t.messages, dropped, 'typed by hand');
    // A slow first key, then a scan that is still running more than 200 ms after it
    const code = 'CBL-1234567890', keys = scanned(code, [150]);
    const long = await typing(keys.slice(0, 11), { [code]: cable });
    await long.answered();
    assert.deepEqual(long.t.messages, [], 'the scan is running');
    long.t.type(long.t.who, keys.slice(11));
    await long.t.scans.settled();
    assert.deepEqual([long.t.messages, long.t.picked.get(), names(long.t)], [[], beispiel, 1]);
    // Fast keys and then a pause: the scan may go on until 200 ms after its last key
    const pause = await typing(scanned('CBL-1', [150]).slice(0, 4));
    pause.t.ms.at += 100;
    await pause.answered();
    assert.deepEqual(pause.t.messages, [], 'a pause of 100 ms');
    pause.t.ms.at += 110;
    await pause.t.scans.settled();
    assert.deepEqual(pause.t.messages, dropped, 'no Enter came');
});

test('a customer number answered while the server is asked about slow first keys: decided after these keys', async () => {
    let known;
    const { t, answered } = await typing(scanned('CBL-1', [60]), { 'CBL-1': new Promise(resolve => { known = resolve; }) });
    await answered();
    assert.deepEqual([t.messages, t.picked.get()], [[], muster]);
    known(cable);
    await t.scans.settled();
    assert.deepEqual([t.messages, t.picked.get(), names(t)], [[], beispiel, 1]);
});

test('the first keys of a scan into "Where to" come slowly: they leave the field with the rest, the whole code is taken', async () => {
    for (const [slow, code] of [[[60], 'CBL-1'], [[60, 70], 'CBL-1'], [[90, 90], 'CBL-1'], [[8, 8, 60], 'CBL-1234']]) {    // the last: a pause in the middle
        const t = whole({ 'K-100': muster, [code]: cable, 'B-200': later(beispiel, 30) });
        t.scans.code('K-100');
        await t.scans.settled();
        t.scans.code('B-200');    // still being looked up: these keys are no change by hand for it either
        t.type(t.who, scanned(code, slow));
        await t.scans.settled();
        assert.deepEqual([t.who.value, t.messages, names(t)], ['Beispiel AG', [], 1], 'gaps ' + slow);
        assert.deepEqual(target(t), { person: 'Beispiel AG', clientId: 6 });
    }
    // Nothing else on its way: the field has again what it had, and the client stays picked
    const t = whole({ 'K-100': muster, 'CBL-1': cable });
    t.scans.code('K-100');
    await t.scans.settled();
    t.type(t.who, scanned('CBL-1', [60, 60]));
    await t.scans.settled();
    assert.deepEqual([t.who.value, target(t), t.picked.get(), names(t)], ['Muster GmbH', { person: 'Muster GmbH', clientId: 5 }, muster, 1]);
});

test('a slow zero before a maker\'s code of 12 digits, which stands for the same item without it: one item, and the zero leaves the field', async () => {
    const code = '0036000291452', same = whole({ 'K-100': muster, [code]: cable, [code.slice(1)]: cable });
    const two = whole({ 'K-100': muster, [code]: cable, [code.slice(1)]: item(2, 'Saw') });
    for (const [t, messages, items] of [[same, [], 1], [two, ['Several matches. Scan it again.'], 0]]) {
        t.scans.code('K-100');
        await t.scans.settled();
        t.type(t.who, scanned(code, [60]));
        await t.scans.settled();
        assert.deepEqual([t.messages.map(m => m.replace(/^\d+: /, '')), names(t)], [messages, items]);
        if (t === same) assert.deepEqual([t.who.value, t.picked.get()], ['Muster GmbH', muster]);
    }
});

test('slow first keys over selected text in "Where to" or the job number, as after the Tab key: the field gets it back', async () => {
    // What is selected (the whole text or its end), and the scanner's gaps
    for (const [from, slow] of [[0, [60]], [0, [60, 70]], [7, [60]]]) {
        const t = whole({ 'K-100': muster, 'CBL-1': cable });
        t.scans.code('K-100');
        await t.scans.settled();
        const over = keys => [[...keys[0], from, 'Muster GmbH'.length], ...keys.slice(1)];
        t.type(t.who, over(scanned('CBL-1', slow)));
        await t.scans.settled();
        assert.deepEqual([t.who.value, target(t), t.picked.get(), names(t), t.messages], ['Muster GmbH', { person: 'Muster GmbH', clientId: 5 }, muster, 1, []], from + ', gaps ' + slow);
    }
    const job = whole({ 'CBL-1': cable });
    job.type(job.job, [['J', 500], ['7', 300]]);
    job.type(job.job, scanned('CBL-1', [60]).map((k, i) => i ? k : [...k, 0, 2]));
    await job.scans.settled();
    assert.deepEqual([job.job.value, names(job)], ['J7', 1]);
    // A name typed by hand over the selection just before the scan stays, and the client is let go of
    const hand = whole({ 'K-100': muster, 'CBL-1': cable });
    hand.scans.code('K-100');
    await hand.scans.settled();
    hand.type(hand.who, [['E', 500, 0, 11], ['v', 120], ['a', 130], ...scanned('CBL-1', [60], 80)]);
    await hand.scans.settled();
    assert.deepEqual([hand.who.value, target(hand), hand.picked.get(), names(hand)], ['Eva', { person: 'Eva', clientId: null }, null, 1]);
    // Not over a selection in the middle of the text: that is no first key at its end
    const inside = whole({ 'CBL-1': cable, 'aCBL-1': item(2, 'Other') });
    inside.type(inside.who, [['E', 500], ['v', 120], ['e', 120], ['a', 500, 1, 2], ...scanned('CBL-1', [], 60)]);
    await inside.scans.settled();
    assert.deepEqual([inside.who.value, names(inside), inside.asked], ['Eae', 1, ['CBL-1']]);
});

test('a shelf answered while the server is asked about slow first keys: the client stays picked unless typed over by hand', async () => {
    for (const [what, before, after, left] of [['only the scan', [], [], muster], ['a letter before it', [['x', 500]], [], null], ['a letter after it', [], [['z', 400]], null]]) {
        let shelf, known;
        const t = whole({ 'K-100': muster, LOC00015: new Promise(resolve => { shelf = resolve; }), 'CBL-1': new Promise(resolve => { known = resolve; }) });
        t.scans.code('K-100');
        await t.scans.settled();
        t.scans.code('LOC00015');
        t.type(t.who, [...before, ...scanned('CBL-1', [60])]);
        if (after.length) { t.type(t.who, after); t.who.blur(); }
        shelf({ id: 15, name: 'Shelf 15', contents: [] });
        await later(null, 60);
        assert.equal(target(t).place.name, 'Shelf 15', what);
        known(cable);
        await t.scans.settled();
        assert.deepEqual([t.picked.get(), target(t).place.name, names(t), t.messages], [left, 'Shelf 15', 1, []], what);
    }
});

test('a shelf label scanned slowly into "Where to" is where the list goes; the label of a deleted shelf is named', async () => {
    const t = whole({ LOC00015: { id: 15, name: 'Shelf 15', contents: [] }, LOC00016: GONE });
    t.type(t.who, scanned('LOC00016', [60]));
    await t.scans.settled();
    assert.deepEqual([t.who.value, t.scans.list.target(), t.messages], ['', null, ['LOC00016: This location no longer exists.']]);
    t.type(t.who, scanned('LOC00015', [60, 70]));
    await t.scans.settled();
    assert.deepEqual([t.who.value, target(t).place.name], ['', 'Shelf 15']);
});

test('a customer number scanned slowly into "Where to" picks its client', async () => {
    const t = whole({ 'K-100': muster, 'B-200': beispiel });
    t.scans.code('K-100');
    await t.scans.settled();
    t.type(t.who, scanned('B-200', [60]));
    await t.scans.settled();
    assert.deepEqual([t.picked.get(), t.who.value, t.messages], [beispiel, 'Beispiel AG', []]);
});

test('a name typed by hand just before a scan into "Where to" stays, with its last letters', async () => {
    for (const gap of [60, 150, 190, 250]) {
        const t = whole({ 'CBL-1': cable });
        t.type(t.who, [['E', 500], ['v', 120], ['a', 130], ...scanned('CBL-1', [], gap)]);
        await t.scans.settled();
        assert.deepEqual([t.who.value, target(t), names(t), t.messages], ['Eva', { person: 'Eva', clientId: null }, 1, []], gap + ' ms before the scan');
    }
    // By hand and then a slow scanner: only the scanner's keys go
    const both = whole({ 'CBL-1': cable });
    both.type(both.who, [['E', 500], ['v', 120], ['a', 130], ...scanned('CBL-1', [60], 80)]);
    await both.scans.settled();
    assert.deepEqual([both.who.value, target(both), names(both)], ['Eva', { person: 'Eva', clientId: null }, 1]);
    // Corrected just before the scan: not one text with it
    const middle = whole({ 'CBL-1': cable, 'aCBL-1': item(2, 'Other') });
    middle.type(middle.who, [['E', 500], ['v', 120], ['a', 60], ['x', 60], ['Backspace', 20], ...scanned('CBL-1', [], 60)]);
    await middle.scans.settled();
    assert.deepEqual([middle.who.value, names(middle), middle.asked], ['Eva', 1, ['CBL-1']]);
    // Typed in the middle of the text: not the first key of the code, though such a code is known
    const inside = whole({ 'CBL-1': cable, 'aCBL-1': item(2, 'Other') });
    inside.type(inside.who, [['E', 500], ['v', 120], ['a', 500, 1], ...scanned('CBL-1', [], 60)]);
    await inside.scans.settled();
    assert.deepEqual([inside.who.value, names(inside), inside.asked], ['Eav', 1, ['CBL-1']]);
});

test('keys corrected with Backspace are no scan, however fast', async () => {
    const t = whole({ abc: cable, ab: cable });
    t.type(t.who, [['a', 500], ['b', 8], ['c', 8], ['Backspace', 8], ['Enter', 8]]);
    await t.scans.settled();
    assert.deepEqual([t.who.value, names(t), t.messages], ['ab', 0, []]);
});

test('the client picked before is let go of when "Where to" was typed over or emptied by hand before a scan', async () => {
    // What comes before the scan, the scan's gaps, its code, then what "Where to" has
    const eva = [['E', 500], ['v', 120], ['a', 130]];
    for (const [what, clear, before, keys, left] of [
        ['a slow scanner after a name', true, eva, scanned('CBL-1', [60]), 'Eva'],
        ['a name just before the scan', true, eva, scanned('CBL-1', [], 150), 'Eva'],
        ['an unknown code after a name', true, eva, scanned('XX-77', [60]), 'EvaX'],
        ['a letter added just before the scan', false, [['x', 500]], scanned('CBL-1', [], 100), 'Muster GmbHx'],
        ['emptied', true, [], scanned('CBL-1', [60]), '']
    ]) {
        const t = whole({ 'K-100': muster, 'CBL-1': cable, 'B-200': beispiel });
        t.scans.code('K-100');
        await t.scans.settled();
        if (clear) t.empty(t.who);
        t.type(t.who, [...before, ...keys]);
        t.scans.code('B-200');    // scanned after it was typed over: not late, whenever the client is let go of
        await t.scans.settled();
        assert.deepEqual([t.picked.get(), t.who.value, t.messages.filter(m => !m.startsWith('XX'))], [beispiel, 'Beispiel AG', []], what);

        const alone = whole({ 'K-100': muster, 'CBL-1': cable });
        alone.scans.code('K-100');
        await alone.scans.settled();
        if (clear) alone.empty(alone.who);
        alone.type(alone.who, [...before, ...keys]);
        await alone.scans.settled();
        assert.deepEqual([alone.picked.get(), alone.who.value, target(alone)], [null, left, left ? { person: left, clientId: null } : null], what);
    }
});

test('a client picked while the server is asked about slow first keys stays, and so does one nobody typed over', async () => {
    let answer;
    const t = whole({ 'K-100': muster, 'CBL-1': new Promise(resolve => { answer = resolve; }) });
    t.scans.code('K-100');
    await t.scans.settled();
    t.empty(t.who);
    t.type(t.who, [['E', 500], ...scanned('CBL-1', [60])]);
    t.picked.set(beispiel, true);
    answer(cable);
    await t.scans.settled();
    assert.deepEqual([t.picked.get(), t.who.value, names(t)], [beispiel, 'Beispiel AG', 1]);
    // Picked in the other mode meanwhile, and picked there after a name was typed and left: "Where to" keeps the name
    for (const before of [false, true]) {
        const other = whole({ 'K-100': muster, 'CBL-1': new Promise(resolve => { answer = resolve; }) }), slow = scanned('CBL-1', [60]);
        const pick = () => { other.scans.toggle(); other.picked.set(beispiel, true); other.scans.toggle(); };
        other.scans.code('K-100');
        await other.scans.settled();
        other.empty(other.who);
        other.type(other.who, [['E', 500], ...before ? [] : slow]);
        if (before) other.who.blur();
        pick();
        if (before) other.type(other.who, slow);
        answer(cable);
        await other.scans.settled();
        assert.deepEqual([other.picked.get(), other.who.value], [beispiel, 'E'], before ? 'picked before the scan' : 'picked during it');
    }
    // Nobody picked, nothing typed by hand: a customer number on its way is not late
    let number;
    const none = whole({ 'B-200': new Promise(resolve => { number = resolve; }), 'CBL-1': cable });
    none.scans.code('B-200');
    none.type(none.who, scanned('CBL-1', [60]));
    await later(null, 60);
    number(beispiel);
    await none.scans.settled();
    assert.deepEqual([none.picked.get(), none.messages], [beispiel, []]);
});

test('keys before a scan with no known code, or with more than one: nothing is taken, the field keeps them', async () => {
    const none = whole({});
    none.type(none.who, [['E', 500], ['v', 120], ...scanned('XX-77', [], 150)]);
    await none.scans.settled();
    assert.deepEqual([none.who.value, names(none), none.messages, none.played], ['Ev', 0, ['vXX-77: No item found.'], ['bad']]);
    const two = whole({ '1234': item(1, 'One'), '234': item(2, 'Two') });
    two.type(two.who, scanned('1234', [60]));
    await two.scans.settled();
    assert.deepEqual([two.who.value, names(two), two.messages], ['1', 0, ['1234: Several matches. Scan it again.']], 'not the wrong item');
    // It is over then: a customer number answered while "Where to" is typed in is still decided, nothing waits for good
    for (const t of [none, two]) {
        const find = later(beispiel, 30);
        t.scans.take(find, 'B-200');
        t.type(t.who, [['y', 500]]);
        t.ms.at += 210;
        await t.scans.settled();
        assert.deepEqual([t.scans.waiting(), t.alertBox.textContent.includes('B-200: ignored')], [0, true], t.alertBox.textContent);
    }
});

test('typed in "Where to" while the server is asked about the keys before a scan: what is there now stays', async () => {
    let answer;
    const t = whole({ 'CBL-1': new Promise(resolve => { answer = resolve; }) });
    t.type(t.who, scanned('CBL-1', [60]));
    t.type(t.who, [['z', 400]]);
    answer(cable);
    await t.scans.settled();
    assert.deepEqual([t.who.value, names(t)], ['Cz', 1]);
});

test('a scan is at least three fast keys and an Enter as fast: anything else typed into the fields stays as text', async () => {
    for (const [what, keys, text] of [
        ['two fast keys and Enter', [['E', 500], ['v', 8], ['Enter', 8]], 'Ev'],
        ['the last two keys and Enter fast', [['E', 500], ['v', 120], ['a', 8], ['Enter', 8]], 'Eva'],
        ['Enter long after fast keys', [['E', 500], ['v', 8], ['a', 8], ['Enter', 300]], 'Eva'],
        ['Enter 50 ms after fast keys', [['E', 500], ['v', 8], ['a', 8], ['Enter', 50]], 'Eva']
    ]) for (const field of ['who', 'job']) {
        const t = whole({ Ev: cable, va: cable, Eva: cable });
        t.type(t[field], keys);
        await t.scans.settled();
        assert.deepEqual([t[field].value, names(t), t.played], [text, 0, []], what + ', ' + field);
    }
    const scan = whole({ Eva: cable });
    scan.type(scan.who, [['E', 500], ['v', 49], ['a', 49], ['Enter', 49]]);
    await scan.scans.settled();
    assert.deepEqual([scan.who.value, names(scan)], ['', 1], 'three keys less than 50 ms apart');
});

test('a scan just after a name typed by hand is named by its own code, also when it cannot be taken', async () => {
    const eva = [['E', 500], ['v', 120], ['a', 130]], ean = '4006381333931';
    const several = whole({ 'CBL-1': [item(1, 'One'), item(2, 'Two')] });
    several.type(several.who, [...eva, ...scanned('CBL-1', [], 150)]);
    await several.scans.settled();
    assert.deepEqual([several.messages, several.who.value], [['CBL-1: Several matches. Scan it again.'], 'Eva']);
    // Known, but the answer with the item does not come
    let times = 0;
    const lost = whole({ get 'CBL-1'() { return times++ ? Promise.reject('No connection.') : cable; } });
    lost.type(lost.who, [...eva, ...scanned('CBL-1', [], 150)]);
    await lost.scans.settled();
    assert.deepEqual([lost.messages, lost.who.value], [['CBL-1: No connection.'], 'Eva']);
    // The quiet line of a maker's code goes when that code is taken after all
    const codes = { 'CBL-1': cable }, quiet = whole(codes);
    quiet.scans.camera('CBL-1', ['CBL-1', ean], [], 'code_128');
    quiet.scans.camera(ean, ['CBL-1', ean], [], 'ean_13');
    await quiet.scans.settled();
    assert.equal(quiet.alertBox.textContent, ean + ": Unknown maker's code, not counted.");
    codes[ean] = item(2, 'Other');
    quiet.type(quiet.who, [...eva, ...scanned(ean, [], 150)]);
    await quiet.scans.settled();
    assert.deepEqual([names(quiet), quiet.alertBox.classList.contains('d-none')], [2, true]);
});

test('a scanner whose keys are all 50 ms or more apart types into "Where to" as text (#8)', async () => {
    const t = whole({ 'CBL-1': cable });
    t.type(t.who, [...'CBL-1'].map(key => [key, 60]));
    await t.scans.settled();
    assert.deepEqual([t.who.value, names(t)], ['CBL-1', 0]);
});

test('the job number: the slow first keys of a scan leave it, a number typed by hand stays', async () => {
    const t = whole({ 'CBL-1': cable });
    t.type(t.job, [['J', 500], ['7', 300], ...scanned('CBL-1', [60, 60], 400)]);
    await t.scans.settled();
    assert.deepEqual([t.job.value, names(t)], ['J7', 1]);
    t.type(t.job, [['8', 500], ...scanned('CBL-1', [], 100)]);
    await t.scans.settled();
    assert.deepEqual([t.job.value, names(t)], ['J78', 1]);
});

test('a label takes the place of another one while the list is empty: said once how to move the first one itself (#23)', async () => {
    const at = (id, name, more = {}) => ({ id, name, contents: [], ...more }), hint = 'To move Box 7 itself, tap “One at a time” first.';
    const start = () => whole({ LOC00007: at(7, 'Box 7'), LOC00001: at(1, 'Shelf A'), LOC00002: at(2, 'Shelf B'), LOC00003: at(3, 'Returns', { check: true }), 'CBL-1': cable });
    const scan = async (t, ...codes) => { for (const code of codes) t.scans.code(code); await t.scans.settled(); };
    let t = start();
    await scan(t, 'LOC00007', 'LOC00007');
    assert.deepEqual(t.messages, []);
    await scan(t, 'LOC00001');
    assert.deepEqual([t.messages, t.scans.list.target().place.name, t.played.at(-1)], [[hint], 'Shelf A', 'ok']);
    await scan(t, 'LOC00002');
    assert.deepEqual([t.messages, t.alertBox.classList.contains('d-none')], [[hint], true], 'only once, until the next scan');
    // A list on its way to a shelf, a check place, and a camera that sees the labels of an aisle
    t = start(); await scan(t, 'LOC00007', 'CBL-1', 'LOC00001');
    assert.deepEqual(t.messages, []);
    t = start(); await scan(t, 'LOC00007', 'LOC00003');
    assert.deepEqual(t.messages, []);
    t = start(); await scan(t, 'LOC00007'); t.scans.camera('LOC00001'); await t.scans.settled();
    assert.deepEqual([t.messages, t.scans.list.target().place.name], [['LOC00001: “Where to” is already set.'], 'Box 7']);
});
