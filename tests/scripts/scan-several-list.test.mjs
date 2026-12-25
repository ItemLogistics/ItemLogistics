// "Scan several": the list of the page, its client, the sounds and the camera's codes that are not found (#8, #51),
// run with: node --test tests/scripts/*.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { element, load, press, several, later, whole } from './scan-page.mjs';

test('nothing scanned for 10 minutes: "Where to" keeps the client, but the list is not booked until it is picked again', async () => {
    const muster = { id: 5, displayName: 'Muster GmbH' };
    const answers = { DRILL: Promise.resolve({ id: 1, name: 'Drill' }), SAW: Promise.resolve({ id: 2, name: 'Saw' }), 'K-100': Promise.resolve(muster) };
    const t = several({ answers });
    t.scans.code('K-100');
    t.scans.code('DRILL');
    await t.settled();
    const before = t.target();
    assert.deepEqual(before, { person: 'Muster GmbH', clientId: 5 });
    t.clock.now += 10 * 60 * 1000;
    t.release();    // the timer of the client picked for everything
    assert.equal(t.target(), before, '"Where to" stays: the list does not turn into a return');
    t.send.click();
    assert.deepEqual(t.sent, []);
    assert.deepEqual(t.alerts.at(-1), ['The client was released because nothing was scanned for 10 minutes. Nothing was booked.', 'warning']);
    t.scans.code('SAW');    // a scan does not bring the client back
    await t.settled();
    t.send.click();
    assert.deepEqual(t.sent, []);
    t.events().person(muster);    // picked again in "Where to"
    t.send.click();
    assert.deepEqual(t.sent, [2]);
});

test('the camera takes the label of the same place again after it was switched to a check place or back (#9), and only then', async () => {
    for (const check of [true, false]) {
        const answers = { LOC00009: Promise.resolve({ id: 9, name: 'Returns', contents: [], check: !check || undefined }) };
        const t = several({ answers, target: { place: { id: 9, name: 'Returns', check } } });
        t.scans.camera('LOC00009', ['LOC00009']);
        await t.settled();
        assert.deepEqual([t.taken, t.played, t.alerts], [['@Returns'], ['ok'], []], `it was ${check ? 'a check place' : 'a shelf'}`);
        const same = several({ answers, target: { place: { id: 9, name: 'Returns', check: !check } } });
        same.scans.camera('LOC00009', ['LOC00009']);
        await same.settled();
        assert.deepEqual([same.taken, same.played], [[], ['ok']], 'nothing new');
        const other = several({ answers, target: { place: { id: 8, name: 'Shelf A', check } } });
        other.scans.camera('LOC00009', ['LOC00009']);
        await other.settled();
        assert.deepEqual([other.taken, other.played], [[], ['bad']], 'another place is still not changed by the camera');
    }
});

test('the 10 minutes also hold while the client picked for everything was released by closing the window', async () => {
    const answers = { DRILL: Promise.resolve({ id: 1, name: 'Drill' }), 'K-100': Promise.resolve({ id: 5, displayName: 'Muster GmbH' }) };
    const t = several({ answers });
    t.scans.code('K-100');
    t.scans.code('DRILL');
    await t.settled();
    t.release();    // closing; "Where to" stays (decision 2)
    t.clock.now += 9 * 60 * 1000;
    t.send.click();
    assert.deepEqual(t.sent, [1], 'within the 10 minutes');
    t.clock.now += 2 * 60 * 1000;
    t.send.click();
    assert.deepEqual(t.sent, [1]);
    // Scanned again after the 10 minutes: released all the same; the customer number picks the client again
    t.scans.code('K-100');
    await t.settled();
    t.send.click();
    assert.deepEqual(t.sent, [1, 1]);
});

test('a client in "Where to" from a booking opened again counts its 10 minutes from when the page opened', async () => {
    const t = several({ target: { person: 'Muster GmbH', clientId: 5 } });    // nothing scanned since
    t.send.click();
    t.clock.now += 11 * 60 * 1000;
    t.send.click();
    assert.deepEqual(t.sent, [0]);
});

test('the camera sees the released client in "Where to" again: picked again', async () => {
    const muster = { id: 5, displayName: 'Muster GmbH' };
    const t = several({ answers: { 'K-100': Promise.resolve(muster) } });
    t.scans.code('K-100');
    await t.settled();
    t.clock.now += 11 * 60 * 1000;
    t.send.click();
    t.scans.camera('K-100', ['K-100']);
    await t.settled();
    t.send.click();
    assert.deepEqual([t.sent, t.played], [[0], ['ok', 'ok']]);
});

test('scans being looked up: counted, Enter does not book without them, and settled() says when the answers are in', async () => {
    const t = several({ answers: { DRILL: Promise.resolve({ id: 1, name: 'Drill' }), SAW: later({ id: 2, name: 'Saw' }, 40) } });
    t.scans.code('DRILL');
    await t.settled();
    t.field.focus();
    t.scans.code('SAW');
    assert.equal(t.scans.waiting(), 1);
    assert.ok(press('Enter', 5000).prevented, 'the Enter is taken');
    assert.deepEqual(t.sent, [], 'but nothing is booked');
    await t.scans.settled();
    assert.deepEqual([t.scans.waiting(), t.taken], [0, ['Drill', 'Saw']]);
    press('Enter', 7000);
    assert.deepEqual(t.sent, [2]);
});

test('scans one at a time keep the client of the list: back in the list it is sent, as long as the client is still picked', async () => {
    const muster = { id: 5, displayName: 'Muster GmbH' };
    const t = several({ answers: { 'K-100': Promise.resolve(muster), DRILL: Promise.resolve({ id: 1, name: 'Drill' }) } });
    t.scans.code('K-100');
    t.scans.code('DRILL');
    await t.settled();
    t.scans.toggle();    // one at a time: three scans, 4 minutes apart, touch the client picked for everything
    for (let i = 0; i < 3; i++) { t.clock.now += 4 * 60 * 1000; t.picked.touch(); }
    t.scans.toggle();
    t.send.click();
    assert.deepEqual(t.sent, [1], '12 minutes after the last scan into the list, but the client is still picked');
    t.clock.now += 11 * 60 * 1000;
    t.release();    // now the timer of the client picked for everything
    t.send.click();
    assert.deepEqual([t.sent, t.alerts.at(-1)[0], t.target().person], [[1], 'The client was released because nothing was scanned for 10 minutes. Nothing was booked.', 'Muster GmbH']);
    t.picked.set(muster, true);    // picked again, by hand
    t.send.click();
    assert.deepEqual(t.sent, [1, 1]);
});

test('Send while a scan is being looked up: refused with a short message, nothing booked without it', async () => {
    const t = several({ answers: { DRILL: Promise.resolve({ id: 1, name: 'Drill' }), SAW: later({ id: 2, name: 'Saw' }, 40) } });
    t.scans.code('DRILL');
    await t.settled();
    t.scans.code('SAW');
    t.send.click();
    assert.deepEqual([t.sent, t.alerts.at(-1)], [[], ['Scans are still being looked up. Nothing was booked.', 'warning']]);
    await t.scans.settled();
    t.send.click();
    assert.deepEqual(t.sent, [2]);
});

test('a customer number answered after the client was let go of by hand is not picked again, but named (#51)', async () => {
    const muster = { id: 5, displayName: 'Muster GmbH' }, beispiel = { id: 6, displayName: 'Beispiel AG' };
    const t = several({ answers: { 'K-100': Promise.resolve(muster), 'B-200': later(beispiel, 20), 'B-201': later(beispiel, 20) } });
    t.scans.code('K-100');
    await t.settled();
    t.scans.code('B-200');
    t.picked.set(null, true);    // × or "Where to" emptied, while B-200 is looked up
    await t.scans.settled();
    assert.deepEqual([t.picked.get(), t.played, t.alertBox.textContent], [null, ['ok', 'bad'], 'B-200: ignored, the client was removed.']);
    // Picked by hand meanwhile: that one stays, the late answer goes without a word
    t.scans.code('B-201');
    t.events().person(muster);
    await t.scans.settled();
    assert.deepEqual([t.picked.get(), t.played], [muster, ['ok', 'bad']]);
    // Switched to one at a time meanwhile, then let go of: named all the same
    t.scans.code('B-200');
    t.scans.toggle();
    t.picked.set(null, true);
    await t.scans.settled();
    assert.deepEqual([t.picked.get(), t.alertBox.textContent], [null, 'B-200: ignored, the client was removed.']);
    // Not let go of: the late answer picks its client, as before
    t.scans.toggle();
    t.scans.code('B-200');
    await t.scans.settled();
    assert.equal(t.picked.get(), beispiel);
});

test('"Where to" typed in while a customer number is looked up, before the field is left: the answer is ignored and named (#8 round 5)', async () => {
    const muster = { id: 5, displayName: 'Muster GmbH' }, beispiel = { id: 6, displayName: 'Beispiel AG' };
    const t = several({ answers: { 'A-100': Promise.resolve(muster), 'B-200': later(beispiel, 20), DRILL: Promise.resolve({ id: 1, name: 'Drill' }) } });
    t.scans.code('A-100');
    await t.settled();
    t.scans.code('B-200');
    t.type('');    // emptied, the cursor stays in the field: Muster GmbH is still picked
    await t.scans.settled();
    assert.deepEqual([t.picked.get(), t.target(), t.alertBox.textContent], [muster, null, 'B-200: ignored, the client was removed.']);
    t.scans.code('B-200');
    t.type('Ev');    // a name begun
    await t.scans.settled();
    assert.deepEqual([t.target(), t.alertBox.textContent], [{ person: 'Ev', clientId: null },
        'B-200: ignored, the client was removed.B-200: ignored, “Where to” was changed meanwhile.']);
    // Picked after all, by a scan or by hand: the lines about that client go, the others stay
    t.scans.code('DRILL');
    t.scans.code('B-200');
    await t.scans.settled();
    assert.deepEqual([t.picked.get(), t.scans.listing(), t.alertBox.classList.contains('d-none')], [beispiel, false, true]);
    t.scans.code('A-100');
    t.type('Eva');
    t.scans.code('NOPE');
    await t.scans.settled();
    t.events().person(muster);    // chosen in "Where to", while it is still the client picked
    assert.equal(t.alertBox.textContent, 'NOPE: No item found.');
});

test('"Where to" typed in where no client was, or keys of a scanner: no client "removed" (#8 round 6)', async () => {
    const muster = { id: 5, displayName: 'Muster GmbH' }, beispiel = { id: 6, displayName: 'Beispiel AG' };
    const answers = { 'A-100': Promise.resolve(muster), 'B-200': later(beispiel, 20) }, t = several({ answers });
    t.scans.code('B-200');
    t.type('E');
    t.type('');    // typed and erased, the cursor still in the field: no client was ever there
    await t.scans.settled();
    assert.deepEqual([t.picked.get(), t.alertBox.textContent], [null, 'B-200: ignored, “Where to” was changed meanwhile.']);
    // A scanner types into "Where to" while B-200 is on its way: scan-list.js undoes its keys, B-200 picks its client
    t.scans.code('A-100');
    await t.settled();
    answers['B-200'] = later(beispiel, 20);
    t.scans.code('B-200');
    const undo = [t.type('Muster GmbHH'), t.type('Muster GmbHHD')];
    undo.reverse().forEach(u => u());
    t.scans.code('HDD');
    await t.scans.settled();
    assert.deepEqual([t.picked.get(), t.target()], [beispiel, { person: 'Beispiel AG', clientId: 6 }]);
    // Emptied by hand: removed
    t.scans.code('A-100');
    answers['B-200'] = later(beispiel, 20);
    t.scans.code('B-200');
    t.type('');
    await t.scans.settled();
    assert.equal(t.alertBox.textContent.endsWith('B-200: ignored, the client was removed.'), true, t.alertBox.textContent);
});

test('clientPick: keys in "Where to" count as a change by hand, undone for a scan; "removed" only when a client was let go of', () => {
    const { clientPick } = load(['client-pick.js'], { setTimeout: () => 0, clearTimeout() {}, escHtml: text => text });
    const box = element();
    box.querySelector = () => element('button');
    const picked = clientPick(box, {}, { changed() {}, failed() {} });
    picked.set({ id: 5, displayName: 'Muster GmbH' });
    const since = picked.hand();
    const undo = [picked.byHand(true), picked.byHand(false)];    // "Where to" showed the client until the first key
    assert.deepEqual([picked.late(since), picked.removed(since)], [true, true]);
    undo.reverse().forEach(u => u());    // the keys were a scan
    assert.deepEqual([picked.late(since), picked.removed(since)], [false, false]);
    picked.byHand(false);
    assert.deepEqual([picked.late(since), picked.removed(since)], [true, false]);
    picked.set(null, true);    // ×
    assert.equal(picked.removed(since), true);
});

test('several matches: a code typed by hand is to be chosen from, a scanned one to be scanned again; choosing drops the line', async () => {
    const many = [{ id: 1, name: 'SSD 1' }, { id: 2, name: 'SSD 2' }];
    const t = several({ answers: { SSD: Promise.resolve(many), HDD: Promise.resolve(many) } });
    t.field.focus();
    ['S', 'S', 'D'].forEach((key, i) => press(key, 1000 + i * 150));
    press('Enter', 1600);    // the page searches the field
    t.scans.take(Promise.resolve(many), t.field.value);
    await t.settled();
    assert.equal(t.alertBox.textContent, 'SSD: Several matches. Choose one.');
    t.field.focus();
    [...'HDD'].forEach((key, i) => press(key, 3000 + i * 8));
    press('Enter', 3024);    // a scanner
    t.scans.take(Promise.resolve(many), t.field.value);
    await t.settled();
    assert.equal(t.alertBox.textContent, 'SSD: Several matches. Choose one.HDD: Several matches. Scan it again.');
    t.scans.take(Promise.resolve(many[0]), 'SSD 1', { chosen: true });
    await t.settled();
    assert.equal(t.alertBox.textContent, 'SSD: Several matches. Choose one.');
});

test('only similar items: the line says that nothing was found, typed or searched with the button; choosing one drops it', async () => {
    const alike = [{ id: 1, name: 'Cable Tester', similar: true }];
    const t = several();
    t.field.focus();
    ['c', 'a', 'b'].forEach((key, i) => press(key, 1000 + i * 150));
    press('Enter', 1600);
    t.scans.take(Promise.resolve(alike), t.field.value);
    await t.settled();
    assert.deepEqual([t.alertBox.textContent, t.taken], ['cab: No item found.', ['choose 1 of 1 for cab']]);
    t.scans.take(Promise.resolve(alike[0]), 'Cable Tester', { chosen: true });
    await t.settled();
    assert.deepEqual([t.alertBox.classList.contains('d-none'), t.taken.at(-1)], [true, 'Cable Tester']);
    t.scans.take(Promise.resolve(alike), 'cabel testre');    // the search button
    await t.settled();
    assert.equal(t.alertBox.textContent, 'cabel testre: No item found.');
});

test('the camera: the quiet line of a maker\'s code goes when that code goes into the list after all, or the list is emptied', async () => {
    const QUIET = ': Unknown maker\'s code, not counted.';
    const answers = { 'PSU-800': Promise.resolve({ id: 1, name: 'PSU' }), ['4006381333931']: Promise.resolve([]), '5901234123457': Promise.resolve([]) };
    const { scans, played, alertBox, box, clock } = several({ answers });
    scans.camera('4006381333931', ['4006381333931', 'PSU-800'], undefined, 'ean_13');
    scans.camera('PSU-800', ['4006381333931', 'PSU-800']);
    clock.now += 100;
    scans.camera('5901234123457', ['5901234123457'], ['5901234123457', 'PSU-800'], 'ean_13');
    await scans.settled();
    assert.equal(alertBox.textContent, '4006381333931' + QUIET + '5901234123457' + QUIET);
    answers['4006381333931'] = Promise.resolve({ id: 3, name: 'Box' });    // registered meanwhile, scanned again
    scans.code('4006381333931');
    await scans.settled();
    assert.deepEqual([played, alertBox.textContent], [['ok', 'ok'], '5901234123457' + QUIET]);
    const clear = { closest: selector => selector === '[data-act=clear]' ? {} : null };    // "Empty the list"
    box.listeners.click.forEach(listener => listener({ target: clear }));
    assert.equal(alertBox.classList.contains('d-none'), true);
});

test('the scans the list did not take are still listed in the message (the scan window keeps them when it closes)', async () => {
    const t = several({ answers: { DRILL: Promise.resolve({ id: 1, name: 'Drill' }) } });
    t.scans.code('NOPE');
    await t.settled();
    assert.equal(t.scans.listing(), true);
    t.alertBox.textContent = 'Something else';
    assert.equal(t.scans.listing(), false);
});

test('"Where to" emptied while a customer number is looked up, its client released by closing the window or the timer: ignored (#51)', async () => {
    const muster = { id: 5, displayName: 'Muster GmbH' }, beispiel = { id: 6, displayName: 'Beispiel AG' };
    const t = several({ answers: { 'K-100': Promise.resolve(muster), 'B-200': later(beispiel, 20) } });
    t.scans.code('K-100');
    await t.settled();
    t.release();    // "Where to" still shows Muster GmbH, nobody is picked
    t.scans.code('B-200');
    t.type('');    // "Where to" emptied by hand, then left
    t.events().person(null);
    await t.scans.settled();
    assert.deepEqual([t.picked.get(), t.alertBox.textContent], [null, 'B-200: ignored, the client was removed.']);
});

test('the client of the list is no longer picked while scans went on one at a time: Send asks to pick the client again', async () => {
    const muster = { id: 5, displayName: 'Muster GmbH' }, beispiel = { id: 6, displayName: 'Beispiel AG' };
    const t = several({ answers: { 'K-100': Promise.resolve(muster), DRILL: Promise.resolve({ id: 1, name: 'Drill' }) } });
    t.scans.code('K-100');
    t.scans.code('DRILL');
    await t.settled();
    t.scans.toggle();
    t.picked.set(beispiel);    // another client one at a time, then 12 minutes of scans
    for (let i = 0; i < 3; i++) { t.clock.now += 4 * 60 * 1000; t.picked.touch(); }
    t.scans.toggle();
    t.send.click();
    assert.deepEqual([t.sent, t.alerts.at(-1)], [[], ['The client in “Where to” is no longer picked. Pick the client again. Nothing was booked.', 'warning']]);
});

test('opened for one item: the scans the list did not take are named once more, with the open booking', async () => {
    const t = several({ answers: {} });
    t.scans.code('NOPE');
    await t.settled();
    t.setLocked('A booking is being sent.');
    t.scans.one();
    t.alertBox.textContent = '';    // the window shows one item
    t.scans.held();
    assert.deepEqual([t.scans.on(), t.alertBox.textContent, t.scans.listing()],
        [false, 'NOPE: No item found.A booking of several items is still open. Show open booking', false]);
    // Switched by hand: nothing to name the next time
    t.scans.toggle();
    t.scans.code('NOPE');
    await t.settled();
    t.scans.toggle();
    t.alertBox.textContent = '';
    t.scans.one();
    t.scans.held();
    assert.equal(t.alertBox.textContent, 'A booking of several items is still open. Show open booking');
});

test('without job numbers the list has no field for one, and no word in its place', () => {
    for (const jobs of [true, false]) {
        const t = whole({}, { more: { modules: { jobs } } });
        assert.deepEqual([!!t.job, t.box.textContent.includes('null')], [jobs, false]);
    }
});
