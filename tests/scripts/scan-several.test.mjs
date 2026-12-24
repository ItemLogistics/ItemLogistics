// "Scan several" with a barcode scanner and the camera (#8), run with: node --test tests/scripts/*.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { element, page, load, press, scanner, several, later, plain } from './scan-page.mjs';

test('a scanner is fast and ends with Enter; a person is slower', () => {
    const { reader } = load(['scan-keys.js']).scanKeys;
    const keys = reader(), body = {};
    [...'SKU-1'].forEach((key, i) => keys.key(key, 1000 + i * 10, body, null));
    assert.equal(keys.enter(1060).code, 'SKU-1');
    [...'SKU-1'].forEach((key, i) => keys.key(key, 2000 + i * 180, body, null));
    assert.equal(keys.enter(2900), null, 'typed by a person');
    [...'AB'].forEach((key, i) => keys.key(key, 3000 + i * 10, body, null));
    assert.equal(keys.enter(3020), null, 'too short for a code');
    [...'SKU-1'].forEach((key, i) => keys.key(key, 4000 + i * 10, body, null));
    assert.equal(keys.enter(4500), null, 'Enter long after the keys');
});

test('a scanner after a person has typed: the code is only what came fast, the field had what came before', () => {
    const { reader } = load(['scan-keys.js']).scanKeys;
    const keys = reader(), field = {};
    keys.key('2', 1000, field, '');
    const typed = [...'K-100'].map((key, i) => keys.key(key, 1500 + i * 9, field, '2'));
    assert.deepEqual(typed.map(k => k.fast), [false, true, true, true, true]);
    assert.deepEqual({ ...keys.enter(1550) }, { code: 'K-100', place: field, before: '2', at: 1536 });
});

// The keys of the page with the search field of the page: what is handed to it is typed into it
function handing(more = {}) {
    const search = element('input', 'text', { 'data-own-scans': '' }), handed = [], codes = [];
    load(['scan-keys.js']).scanKeys(() => true, {
        code: c => codes.push(c), field: search, ...more,
        typed: append => { handed.push(append); search.attributes.inputmode = 'none'; search.focus(); if (!append) search.value = ''; }
    });
    return { search, handed, codes };
}

test('no field has the cursor: ten scans in a row go through the search field, and the Enter presses no button', () => {
    const { search, handed, codes } = handing();
    const searched = [];
    for (let i = 0; i < 10; i++) {
        page.document.activeElement = element('button');    // the cursor somewhere else each time
        const keys = scanner(`ITEM-${i}`, 1000 + i * 120);
        assert.equal(keys.at(-1).target, search, 'the Enter goes to the search field, which searches');
        assert.ok(!keys.at(-1).prevented);
        searched.push(search.value);
        search.value = '';
    }
    assert.deepEqual(searched, Array.from({ length: 10 }, (_, i) => `ITEM-${i}`));
    assert.deepEqual([handed.length, codes.length], [10, 0]);
    assert.equal(search.attributes.inputmode, 'none', 'no on-screen keyboard');
});

test('a slow scanner, a late Enter or a short code: nothing is lost, no button is pressed', () => {
    const { search, codes } = handing();
    const button = element('button');
    button.focus();
    [...'PSU-800'].forEach((key, i) => press(key, 1000 + i * 70));    // 70 ms between the keys
    assert.equal(search.value, 'PSU-800');
    assert.equal(press('Enter', 1600).target, search);
    search.value = '';
    button.focus();
    scanner('42', 2000);
    assert.equal(search.value, '42', 'two characters');
    search.value = '';
    button.focus();
    [...'NIC-2X10G'].forEach((key, i) => press(key, 3000 + i * 6));
    assert.equal(press('Enter', 3120).target, search, 'Enter 70 ms after the last key');
    assert.deepEqual(codes, []);
});

test('a space alone presses the button that has the cursor', () => {
    const { handed } = handing();
    element('button').focus();
    assert.ok(!press(' ', 1000).prevented);
    assert.deepEqual(handed, []);
});

test('Enter in the empty search field may book the list, but not the second Enter of a scanner, and not after a code', () => {
    let asked = 0;
    const { search } = handing({ enter: () => { asked++; return true; } });
    search.focus();
    const keys = scanner('MON-27', 1000);
    assert.ok(!keys.at(-1).prevented, 'a code: searched');
    search.value = '';
    assert.ok(!press('Enter', 1060).prevented, 'a second Enter right after it');
    assert.ok(!press('Enter', 1500).prevented, 'a person presses Enter twice: less than a second after the one that searched');
    assert.equal(asked, 0);
    assert.ok(press('Enter', 2100).prevented, 'a deliberate Enter after that');
    assert.equal(asked, 1);
});

test('a quantity typed by hand, then Tab: the next Enter is no scan of its last digits', () => {
    const codes = [];
    load(['scan-keys.js']).scanKeys(() => true, { code: c => codes.push(c), typed: () => {} });
    const quantity = element('input', 'number');
    quantity.value = '1';
    quantity.focus();
    press('Backspace', 900);
    quantity.value = '';
    press('1', 1000);
    press('2', 1150);
    press('Tab', 1300);
    page.document.activeElement = page.document.body;    // the row is redrawn with the new quantity
    assert.ok(!press('Enter', 1700).prevented);
    // Without the Tab, the cursor gone by the redraw: the keys were typed into the field, not held back
    press('4', 2000);
    page.document.activeElement = page.document.body;
    assert.ok(!press('Enter', 2400).prevented);
    assert.deepEqual(codes, []);
});

test('a scan into the quantity of a row: the field gets back what it had', () => {
    const codes = [];
    load(['scan-keys.js']).scanKeys(() => true, { code: c => codes.push(c), typed: () => {} });
    const quantity = element('input', 'number');
    quantity.value = '3';
    quantity.focus();
    press('2', 900);
    scanner('705', 2000);
    assert.equal(quantity.value, '32', 'what the person typed stays');
    assert.deepEqual(codes, ['705']);
});

test('a scan into the quantity of a row: the cursor goes on to the search field, so that the next code is not typed into the quantity', () => {
    const { search, handed, codes } = handing();
    const quantity = element('input', 'number');
    quantity.value = '1';
    quantity.focus();
    scanner('4006381333931', 1000);
    assert.deepEqual([codes, handed, page.document.activeElement === search, quantity.value], [['4006381333931'], [false], true, '1']);
    // The next code goes into the search field, which looks it up itself: its first digits are no quantity
    const keys = scanner('4012345678901', 1150);
    assert.deepEqual([search.value, quantity.value, keys.at(-1).target === search, keys.at(-1).prevented], ['4012345678901', '1', true, false]);
});

test('while a scan is typed into a field, the field says what it had before; afterwards it does not', () => {
    load(['scan-keys.js']).scanKeys(() => true, { code() {}, typed: () => {} });
    const quantity = element('input', 'number');
    quantity.value = '3';
    quantity.focus();
    press('C', 2000);
    press('T', 2008);
    assert.equal(quantity.hasAttribute('data-scan-before'), false, 'two fast keys may be a person');
    press('-', 2016);
    assert.equal(quantity.attributes['data-scan-before'], '3');
    press('Enter', 2024);
    assert.deepEqual([quantity.value, quantity.hasAttribute('data-scan-before')], ['3', false]);
    press('1', 3000);
    press('2', 3010);
    press('0', 3020);
    press('Tab', 3500);
    assert.equal(quantity.hasAttribute('data-scan-before'), false, 'a quantity typed fast, then Tab');
});

test('a row redrawn just after the first key of a code typed into its quantity keeps the quantity it had (scanKeys.before)', () => {
    const { scanKeys } = load(['scan-keys.js']);
    scanKeys(() => true, { code() {}, typed: () => {} });
    const quantity = element('input', 'number');
    quantity.value = '1';
    quantity.focus();
    press('4', 1000);
    assert.deepEqual([scanKeys.before(quantity, 1030), scanKeys.before(quantity, 1100)], ['1', null], 'the first key of a code, or a typed 4');
    press('0', 1030);
    assert.equal(scanKeys.before(quantity, 1060), '1');
    press('Tab', 1500);
    assert.equal(scanKeys.before(quantity, 1510), null, 'typed and left');
});

test('the quantity field is redrawn in the middle of a scan: still one scan, the whole code', () => {
    const codes = [];
    load(['scan-keys.js']).scanKeys(() => true, { code: c => codes.push(c), typed: () => assert.fail('not a person') });
    const quantity = element('input', 'number');
    quantity.value = '1';
    quantity.focus();
    [...'SSD-4'].forEach((key, i) => press(key, 1000 + i * 8));
    page.document.activeElement = page.document.body;    // the answer to the scan before redraws the rows
    [...'80-SATA'].forEach((key, i) => press(key, 1040 + i * 8));
    press('Enter', 1100);
    assert.deepEqual(codes, ['SSD-480-SATA']);
    assert.equal(quantity.value, '1');
});

test('fields that take scans themselves, a switched-off list and keys with Ctrl are left alone', () => {
    const codes = [];
    let on = true;
    load(['scan-keys.js']).scanKeys(() => on, { code: c => codes.push(c), typed: () => {} });
    const search = element('input', 'text', { 'data-own-scans': '' });
    search.focus();
    assert.ok(!scanner('SKU-1', 1000).some(e => e.prevented));
    page.document.activeElement = page.document.body;
    on = false;
    assert.ok(!scanner('SKU-2', 2000).some(e => e.prevented));
    assert.deepEqual(codes, []);
});

test('a person types while no field has the cursor: the keys go into the search field', () => {
    const { search, handed } = handing();
    press('S', 1000);
    press('K', 1200);
    assert.equal(search.value, 'SK');
    assert.deepEqual(handed, [false]);
});

test('the camera: a label held for 5 s counts once, shown again it counts once more', () => {
    const { sightings } = load(['barcode-scanner.js']).BarcodeScanner;
    const shown = sightings(), counted = [];
    const look = (texts, at) => counted.push(...shown.seen(texts, at).map(text => `${text}@${at}`));
    for (let at = 0; at <= 5000; at += 100) if (at % 700 !== 0) look(['DRILL'], at);    // now and then a picture without it
    look([], 5100);
    for (let at = 7000; at <= 8000; at += 100) look(['DRILL'], at);
    assert.deepEqual(counted, ['DRILL@300', 'DRILL@7200']);
});

test('the camera: each code needs three reads since it came into the picture; two labels in one picture both count', () => {
    const { sightings } = load(['barcode-scanner.js']).BarcodeScanner;
    const shown = sightings();
    assert.deepEqual(plain([shown.seen(['8001'], 0), shown.seen(['8001'], 100)]), [[], []]);
    assert.deepEqual(plain(shown.seen(['8007'], 4000)), [], 'the misread left the picture: it starts again');
    assert.deepEqual(plain(shown.seen(['8001'], 4100)), []);
    assert.deepEqual(plain(shown.seen(['A', 'B', 'A'], 5000).concat(shown.seen(['B', 'A'], 5100), shown.seen(['A', 'B'], 5200))), ['A', 'B']);
});

test('the camera: boxes from a pile shown 0.8 s apart count each; a label held still with some missed pictures counts once', () => {
    const { sightings } = load(['barcode-scanner.js']).BarcodeScanner;
    const shown = sightings(), counted = [];
    const look = (texts, at) => counted.push(...shown.seen(texts, at).map(text => `${text}@${at}`));
    for (const start of [0, 2300, 4600]) {
        for (let at = start; at < start + 1500; at += 66) look(['PSU-800'], at);    // 15 pictures a second
        for (let at = start + 1500; at < start + 2300; at += 66) look([], at);      // 0.8 s away
    }
    for (let at = 7000; at < 12000; at += 100) if (at % 1000 > 400) look(['SFP'], at);    // 0.4 s without it, now and then
    assert.deepEqual(counted, ['PSU-800@132', 'PSU-800@2432', 'PSU-800@4732', 'SFP@7700']);
});

test('fast scans go into the list in the order they were scanned, also when the answers come in another order', async () => {
    const answers = {};
    for (let i = 0; i < 10; i++) answers[`ITEM-${i}`] = later({ id: i + 1, name: `Item ${i}` }, 20 - 2 * i);
    const { scans, field, taken, played, settled } = several({ answers });
    for (let i = 0; i < 10; i++) {
        const enter = scanner(`ITEM-${i}`, 1000 + i * 100).at(-1);
        // The keys went into the search field, whose Enter searches
        assert.equal(enter.target, field);
        scans.code(field.value);
    }
    await settled();
    assert.deepEqual(taken, Array.from({ length: 10 }, (_, i) => `Item ${i}`));
    assert.deepEqual(played, Array(10).fill('ok'));
});

test('one sound for a scan the list took, another for one it did not take, which is named', async () => {
    const answers = {
        DRILL: Promise.resolve({ id: 1, name: 'Drill' }), 'K-100': Promise.resolve({ id: 5, displayName: 'Muster GmbH' }),
        LOC00015: Promise.resolve({ id: 15, name: 'Workbench', contents: [] }), KIT: Promise.resolve({ id: 9, name: 'Kit', itemType: 2 }),
        CABLE: Promise.resolve([{ id: 2 }, { id: 3 }])
    };
    const { scans, played, taken, alerts, alertBox, clients, settled } = several({ answers });
    for (const code of ['DRILL', 'K-100', 'LOC00015', 'NOPE', 'KIT', 'CABLE', 'NADA']) scans.code(code);
    await settled();
    assert.deepEqual(played, ['ok', 'ok', 'ok', 'bad', 'bad', 'bad', 'bad']);
    assert.deepEqual(taken, ['Drill', '@Workbench', 'choose 1 of 2 for CABLE']);
    assert.deepEqual(clients, ['Muster GmbH']);
    assert.deepEqual(alerts.at(-1), ['NOPE: No item found.', 'danger']);
    assert.equal(alertBox.textContent, 'NOPE: No item found.Kit is a kit.Open kitCABLE: Several matches. Scan it again.NADA: No item found.',
        'the unknown codes, the kit with its button beside it, and the code with several matches are listed together');
    assert.equal(alertBox.children[0].children[1].textContent, 'Open kit');
    // One of the matches chosen: its line goes, it is in the list now
    scans.take(Promise.resolve({ id: 2, name: 'Cable 2' }), 'Cable 2', { chosen: true });
    await settled();
    assert.deepEqual([taken.at(-1), played.at(-1)], ['Cable 2', 'ok']);
    assert.equal(alertBox.textContent, 'NOPE: No item found.Kit is a kit.Open kitNADA: No item found.');
});

test('while a booking is on its way, a scan is refused by its code with the other sound', async () => {
    const { scans, played, taken, alertBox, settled, setLocked } = several({ answers: { DRILL: Promise.resolve({ id: 1, name: 'Drill' }) } });
    setLocked('A booking is being sent.');
    scans.code('DRILL');
    scans.code('SAW');
    await settled();
    assert.deepEqual(taken, []);
    assert.deepEqual(played, ['bad', 'bad']);
    assert.equal(alertBox.textContent, 'DRILL: Scan it again afterwards.SAW: Scan it again afterwards.');
});

test('the camera fills an empty "Where to" but never changes it; the barcode scanner does', async () => {
    const answers = { 'K-100': Promise.resolve({ id: 5, displayName: 'Muster GmbH' }), LOC00007: Promise.resolve({ id: 7, name: 'Shelf A3', contents: [] }),
        LOC00015: Promise.resolve({ id: 15, name: 'Workbench', contents: [] }) };
    const { scans, played, taken, clients, alertBox, settled } = several({ answers, target: { place: { id: 15, name: 'Workbench' } } });
    scans.camera('LOC00007', ['LOC00007', 'PSU-800']);
    scans.camera('K-100', ['K-100']);
    scans.camera('LOC00015', ['LOC00015']);
    await settled();
    assert.deepEqual([taken, clients, played], [[], [], ['bad', 'bad', 'ok']], 'the same shelf again is fine');
    assert.equal(alertBox.textContent, 'LOC00007, K-100: “Where to” is already set.', 'the shelves of an aisle share one line');
    scans.code('LOC00007');
    await settled();
    assert.deepEqual(taken, ['@Shelf A3']);
});

const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const EAN = '4006381333931';

test('the camera: a label not counted yet beside the maker\'s code is asked about again in the next picture', async () => {
    const answers = { 'PSU-800': Promise.resolve({ id: 1, name: 'PSU' }), [EAN]: Promise.resolve([]) };
    const { scans, played, taken, alertBox, settled, clock } = several({ answers });
    // The label was held in the picture all along: it counted long ago (or never in this list), only the EAN counts now
    scans.camera(EAN, [EAN, 'PSU-800']);
    await settled();
    assert.deepEqual([played, alertBox.textContent], [[], ''], 'not named at once');
    await scans.settled();
    assert.deepEqual([played, alertBox.textContent], [['bad'], EAN + ': No item found.'], 'no label counted within the moment');
    // The next box: both count. The answer for the label wins over the moment that passed without it.
    for (let box = 0; box < 2; box++) {
        clock.now += 3000;
        scans.camera(EAN, [EAN, 'PSU-800']);
        scans.camera('PSU-800', [EAN, 'PSU-800']);
        await settled();
    }
    // Once known, the label is known beside the EAN also when only the EAN counts again
    clock.now += 3000;
    scans.camera(EAN, [EAN, 'PSU-800']);
    await scans.settled();
    assert.deepEqual([taken, played], [['PSU', 'PSU'], ['bad', 'ok', 'ok']]);
});

const QUIET = ': Unknown maker\'s code, not counted.';

test('the camera: the maker\'s code beside a known label gets a quiet line, no sound; an unknown code alone is named, after a moment', async () => {
    const answers = { 'PSU-800': later({ id: 1, name: 'PSU' }, 5), [EAN]: Promise.resolve([]), 'XX-1': Promise.resolve([]) };
    const { scans, played, taken, alertBox, alerts, settled, clock } = several({ answers });
    scans.camera(EAN, [EAN, 'PSU-800']);    // counted in the same picture, the EAN first
    scans.camera('PSU-800', [EAN, 'PSU-800']);
    await settled();
    await scans.settled();    // the EAN's moment is over
    assert.deepEqual([taken, played, alertBox.textContent, alerts.at(-1)[1]], [['PSU'], ['ok'], EAN + QUIET, 'info']);
    clock.now += 3000;
    scans.camera('XX-1', ['XX-1']);
    await settled();
    assert.deepEqual([played, scans.waiting()], [['ok'], 1], 'held, and waited for when the window closes');
    await scans.settled();
    assert.deepEqual([played, alertBox.textContent, scans.waiting(), alerts.at(-1)[1]], [['ok', 'bad'], EAN + QUIET + 'XX-1: No item found.', 0, 'info']);
});

test('the camera: a list booked before the maker\'s code\'s moment is over keeps its message; no quiet line comes after it (#68)', async () => {
    const answers = { 'PSU-800': Promise.resolve({ id: 1, name: 'PSU' }), [EAN]: Promise.resolve([]) };
    const { scans, played, taken, alertBox, alerts, settled, events } = several({ answers });
    scans.camera(EAN, [EAN, 'PSU-800']);
    scans.camera('PSU-800', [EAN, 'PSU-800']);
    await settled();
    events().done('1 item checked out to Muster GmbH.', []);    // Book tapped at once, the EAN still held
    await scans.settled();
    assert.deepEqual([taken, played, alertBox.textContent, alerts.at(-1)[1], scans.listing()], [['PSU'], ['ok'], '1 item checked out to Muster GmbH.', 'success', false]);
});

test('the camera: the maker\'s code coming into the picture before the label gets the quiet line when the label counts within the moment', async () => {
    const answers = { 'PSU-800': Promise.resolve({ id: 1, name: 'PSU' }), [EAN]: Promise.resolve([]), DRILL: Promise.resolve({ id: 2, name: 'Drill' }) };
    const { scans, played, taken, alertBox, clock } = several({ answers });
    for (const lead of [150, 400, 1100]) {    // 1.1 s: the label counts after the moment, before the EAN is named
        scans.camera(EAN, [EAN]);    // alone first
        await pause(lead);
        clock.now += lead;
        scans.camera('PSU-800', [EAN, 'PSU-800']);
        await scans.settled();
        clock.now += 3000;
    }
    assert.deepEqual([taken, played, alertBox.textContent], [['PSU', 'PSU', 'PSU'], ['ok', 'ok', 'ok'], EAN + QUIET], 'one line for the code');
    // Alone for longer than the moment: named, instead of its quiet line. A code from the barcode scanner meanwhile does
    // not drop it.
    scans.camera(EAN, [EAN]);
    scans.code('DRILL');
    await scans.settled();
    assert.deepEqual([taken, played, alertBox.textContent], [['PSU', 'PSU', 'PSU', 'Drill'], ['ok', 'ok', 'ok', 'ok', 'bad'], EAN + ': No item found.']);
});

test('the camera: the maker\'s code seen alone just after its label counted (a box turned past the camera) gets the quiet line', async () => {
    const answers = { 'PSU-800': Promise.resolve({ id: 1, name: 'PSU' }), [EAN]: Promise.resolve([]) };
    const { scans, played, taken, alertBox, clock } = several({ answers });
    scans.camera('PSU-800', ['PSU-800']);
    clock.now += 600;    // counted within the moment before it
    scans.camera(EAN, [EAN]);
    await scans.settled();
    clock.now += 3000;
    scans.camera('PSU-800', ['PSU-800']);
    clock.now += 2000;    // the label held long, it left the picture just before (BarcodeScanner: near)
    scans.camera(EAN, [EAN], [EAN, 'PSU-800']);
    await scans.settled();
    clock.now += 3000;
    scans.camera('PSU-800', ['PSU-800']);
    clock.now += 2000;    // the same in one picture
    scans.camera(EAN, [EAN, 'PSU-800']);
    await scans.settled();
    assert.deepEqual([taken, played, alertBox.textContent], [['PSU', 'PSU', 'PSU'], ['ok', 'ok', 'ok'], EAN + QUIET]);
});

test('the camera: another code beside a known label is dropped without a word; alone, also right after one, it is named (#8 round 6)', async () => {
    const answers = { 'PSU-800': Promise.resolve({ id: 1, name: 'PSU' }), 'NIC-2': Promise.resolve({ id: 2, name: 'NIC' }),
        'XX-7': Promise.resolve([]), 'SN-1': Promise.resolve([]), '4006381333932': Promise.resolve([]), 'QR-1': Promise.resolve([]) };
    const { scans, played, taken, alertBox, clock } = several({ answers });
    scans.camera('PSU-800', ['PSU-800']);
    clock.now += 1500;    // held 1.5 s, then the next box at once: the label is still near, but this is no maker's code
    scans.camera('XX-7', ['XX-7'], ['XX-7', 'PSU-800']);
    await pause(850);
    clock.now += 1300;    // and a known box after it (a pile)
    scans.camera('NIC-2', ['NIC-2'], ['NIC-2', 'XX-7']);
    await scans.settled();
    assert.deepEqual([taken, played, alertBox.textContent], [['PSU', 'NIC'], ['ok', 'bad', 'ok'], 'XX-7: No item found.']);
    // A serial number sticker on the same box, in the picture 0.25 s before the label or just after it: no line, no sound
    clock.now += 3000;
    scans.camera('SN-1', ['SN-1']);
    clock.now += 250;
    scans.camera('PSU-800', ['SN-1', 'PSU-800']);
    clock.now += 3000;
    scans.camera('NIC-2', ['NIC-2']);
    clock.now += 300;
    scans.camera('QR-1', ['QR-1'], ['QR-1', 'NIC-2']);
    await scans.settled();
    assert.deepEqual([taken.length, played, alertBox.textContent], [4, ['ok', 'bad', 'ok', 'ok', 'ok'], 'XX-7: No item found.']);
    // 13 digits, but the check digit is wrong: not a maker's code, named after the short moment, the label only near
    clock.now += 3000;
    scans.camera('PSU-800', ['PSU-800']);
    clock.now += 1500;
    scans.camera('4006381333932', ['4006381333932'], ['4006381333932', 'PSU-800']);
    await pause(850);
    assert.equal(alertBox.textContent, 'XX-7: No item found.4006381333932: No item found.');
    await scans.settled();
});

test('the camera: the maker\'s code is named only after a longer moment, with its sound; a label counting until then makes it quiet', async () => {
    const answers = { 'PSU-800': Promise.resolve({ id: 1, name: 'PSU' }), [EAN]: Promise.resolve([]), 'XX-1': Promise.resolve([]) };
    const { scans, played, taken, alertBox, clock } = several({ answers });
    scans.camera('XX-1', ['XX-1']);
    scans.camera(EAN, [EAN]);
    await pause(850);
    assert.deepEqual([played, alertBox.textContent], [['bad'], 'XX-1: No item found.'], 'the EAN not yet, nor its sound');
    clock.now += 1000;    // the label counts 1 s after the EAN (a slow turn)
    scans.camera('PSU-800', [EAN, 'PSU-800']);
    await scans.settled();
    assert.deepEqual([taken, played, alertBox.textContent], [['PSU'], ['bad', 'ok'], 'XX-1: No item found.' + EAN + QUIET]);
    clock.now += 3000;
    scans.camera(EAN, [EAN]);
    await pause(850);
    clock.now += 1400;    // the label only after the EAN was named: the line says so now, and its sound came
    await pause(500);
    scans.camera('PSU-800', [EAN, 'PSU-800']);
    await scans.settled();
    assert.deepEqual([played, alertBox.textContent], [['bad', 'ok', 'bad', 'ok'], 'XX-1: No item found.' + EAN + ': No item found.']);
});

test('the camera: the codes of the makers by the format they were read in; not known, also UPC-E, by their check digit', async () => {
    const codes = ['96385074', '04252614', '042100005264', '04210000526', '00012345600012', '4006381333931', '4006381333930', '12345678'];
    const read = { '12345678': 'ean_8', '96385074': 'code_128', '4006381333930': 'ean_13' };    // a store's tag in Code 128
    const answers = Object.fromEntries(codes.map(c => [c, Promise.resolve([])]));
    for (const formats of [{}, read]) {
        const { scans, alertBox, clock } = several({ answers: { ...answers, 'PSU-800': Promise.resolve({ id: 1, name: 'PSU' }) } });
        scans.camera('PSU-800', ['PSU-800']);
        for (const code of codes) { clock.now += 100; scans.camera(code, [code], [code, 'PSU-800'], formats[code]); }
        await scans.settled();
        // Makers' codes: EAN-8, UPC-E (04252614 is 042100005264, its check digit is wrong as EAN-8), UPC-A, GTIN-14, EAN-13.
        // Not: 11 digits, a wrong check digit, 8 digits valid neither way. The format, when known, decides.
        const makers = formats === read ? ['04252614', '042100005264', '00012345600012', '4006381333931', '4006381333930', '12345678']
            : ['96385074', '04252614', '042100005264', '00012345600012', '4006381333931'];
        assert.equal(alertBox.textContent, makers.map(c => c + QUIET).join(''));
    }
});

test('the camera: the codes still in the picture when a label counts are those of the last moment', () => {
    const { sightings } = load(['barcode-scanner.js']).BarcodeScanner;
    const shown = sightings();
    for (let i = 0; i < 3; i++) shown.seen(['PSU-800'], 1000 + i * 50);
    assert.deepEqual(plain(shown.seen([EAN], 1200)), []);
    assert.deepEqual(plain(shown.near()), ['PSU-800', EAN], 'the label left the picture 0.1 s ago');
    shown.seen([EAN], 2000);
    assert.deepEqual(plain(shown.near()), [EAN]);
});

test('the camera: the format of a code as zbar names it, as BarcodeDetector does', () => {
    const { zbarFormat } = load(['barcode-scanner.js']).BarcodeScanner;
    assert.deepEqual(['ZBAR_EAN13', 'ZBAR_UPCE', 'ZBAR_ISBN13', 'ZBAR_CODE128', 'ZBAR_QRCODE', 'ZBAR_CODE39', 'ZBAR_I25', 'ZBAR_DATABAR', 'ZBAR_DATABAR_EXP'].map(zbarFormat),
        ['ean_13', 'upc_e', 'ean_13', 'code_128', 'qr_code', 'code_39', 'itf', 'databar', 'databar_exp']);
});

test('the search field: emptied when a code typed into it is in the list, and when the switch is used', async () => {
    const { scans, field, settled } = several({ answers: { DRILL: Promise.resolve({ id: 1, name: 'Drill' }) } });
    field.value = 'DRILL';
    scans.code('DRILL');
    assert.equal(field.value, '');
    field.value = 'half typed';
    scans.toggle();
    assert.equal(field.value, '');
    await settled();
});

test('switched to one at a time before the answer came: not into the list, no sound', async () => {
    const { scans, played, taken, settled } = several({ answers: { DRILL: later({ id: 1, name: 'Drill' }, 10) } });
    scans.code('DRILL');
    scans.toggle();
    await settled();
    assert.deepEqual([taken, played], [[], []]);
});
