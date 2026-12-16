// "Scan several": the list of the page, its client, the sounds and the camera's codes that are not found (#8, #51),
// run with: node --test tests/scripts/*.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { press, several, later } from './scan-page.mjs';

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
    t.events().person(null);    // "Where to" emptied by hand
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
