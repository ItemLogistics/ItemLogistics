// "Scan several" with a barcode scanner and the camera (#8), run with: node --test tests/scripts/*.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

// An element as far as these scripts use it
function element(tag = 'div', type = '', attributes = {}) {
    const el = {
        tag, type, value: '', own: '', children: [], listeners: {}, attributes: { ...attributes }, isContentEditable: false, dataset: {},
        classes: new Set(),
        get textContent() { return this.own + this.children.map(c => c.textContent).join(''); },
        set textContent(text) { this.own = text; this.children = []; },
        classList: null,
        appendChild(child) { this.children.push(child); return child; },
        setAttribute(name, value) { this.attributes[name] = String(value); },
        removeAttribute(name) { delete this.attributes[name]; },
        hasAttribute(name) { return name in this.attributes; },
        addEventListener(type, listener) { (this.listeners[type] ||= []).push(listener); },
        focus() { page.document.activeElement = this; },
        blur() { if (page.document.activeElement === this) page.document.activeElement = page.document.body; },
        setSelectionRange() {},
        matches(selector) {
            if (selector === 'select') return tag === 'select';
            if (selector === 'input, textarea') return tag === 'input' || tag === 'textarea';
            if (selector.startsWith('input:not')) return tag === 'textarea' || tag === 'input' && !['radio', 'checkbox', 'button', 'submit', 'reset', 'range', 'color', 'file'].includes(type);
            throw new Error('not in this test: ' + selector);
        }
    };
    el.classList = { add: c => el.classes.add(c), remove: c => el.classes.delete(c), contains: c => el.classes.has(c), toggle: (c, on) => on ? el.classes.add(c) : el.classes.delete(c) };
    return el;
}

let page;
// The scripts in an empty page. window keydown listeners are kept to be called by press().
function load(names, more = {}) {
    const keydown = [];
    page = {
        console, setTimeout, clearTimeout, Promise, Map, Date: more.Date || Date,
        navigator: more.navigator || {},
        t: (text, ...args) => text.replace(/\{(\d+)\}/g, (_, i) => args[i]),
        addEventListener: (type, listener) => { if (type === 'keydown') keydown.push(listener); },
        ...more
    };
    page.window = page;
    page.document = { body: element('body'), addEventListener() {}, createElement: tag => element(tag) };
    page.document.activeElement = page.document.body;
    page.keydown = keydown;
    vm.createContext(page);
    for (const name of names)
        vm.runInContext(readFileSync(new URL(`../../src/InventoryStore.App/wwwroot/js/${name}`, import.meta.url), 'utf8'), page);
    return page;
}

// A key, as the browser gives it to the listeners of the window
function press(key, at, target = page.document.activeElement) {
    const e = { key, timeStamp: at, target, prevented: false, stopped: false, ctrlKey: false, altKey: false, metaKey: false,
        preventDefault() { this.prevented = true; }, stopImmediatePropagation() { this.stopped = true; } };
    page.keydown.forEach(listener => listener(e));
    // What the browser does with it: a letter goes into the field that has the cursor now
    const field = page.document.activeElement;
    if (!e.prevented && key.length === 1 && field.tag === 'input') field.value += key;
    return e;
}
// A barcode scanner: 8 ms between the keys, then Enter
function scanner(code, at, target) {
    const keys = [...code].map((key, i) => press(key, at + i * 8, target));
    return [...keys, press('Enter', at + code.length * 8, target)];
}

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

test('no field has the cursor: ten scans in a row, nothing else happens, and the Enter presses no button', () => {
    const codes = [];
    load(['scan-keys.js']).scanKeys(() => true, { code: c => codes.push(c), typed: () => assert.fail('not typed by a person') });
    const button = element('button');
    page.document.activeElement = button;
    for (let i = 0; i < 10; i++) {
        const keys = scanner(`ITEM-${i}`, 1000 + i * 120);
        assert.ok(keys.slice(1).every(e => e.prevented), 'a space would press the button');
        assert.ok(keys.at(-1).stopped);
    }
    assert.deepEqual(codes, Array.from({ length: 10 }, (_, i) => `ITEM-${i}`));
    assert.equal(page.document.activeElement, button, 'no field got the cursor, so no on-screen keyboard opens');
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
    const typed = [];
    load(['scan-keys.js']).scanKeys(() => true, { code: () => assert.fail('not a scan'), typed: text => typed.push(text) });
    press('S', 1000);
    press('K', 1200);
    assert.deepEqual(typed, ['S']);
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

// A page with the list of "Scan several": the list is a stand-in that takes what it is given
function several({ locked = '', answers = {} } = {}) {
    load(['scan-keys.js', 'scan-several.js'], {
        scanList: () => list,
        findItems: code => answers[code] ?? Promise.reject('No item found.'),
        scanFeedback: { play: kind => played.push(kind), wake() {} }
    });
    const played = [], taken = [], alerts = [];
    const list = {
        add: item => { if (item.itemType === 2) return false; taken.push(item.name); return true; },
        setPlace: place => { taken.push('@' + place.name); return true; },
        setClient() {}, target: () => null, locked: () => locked, lockedScan: () => 'Scan it again afterwards.', reopen: () => null, size: () => taken.length
    };
    const alertBox = element();
    const clients = [];
    const scans = page.scanSeveral(element(), { chosen: 'btn' }, {
        alert: (message, type) => { alertBox.textContent = message; alertBox.classList.remove('d-none'); alerts.push([message, type]); },
        hide: () => alertBox.classList.add('d-none'), alertBox,
        picked: { get: () => null, set: c => clients.push(c.displayName), touch() {}, expired: () => false },
        field: element('input', 'text'), active: () => true, begin() {}, pick: found => taken.push(`choose 1 of ${found.length}`), clear() {}, switched() {}, openKit() {}
    });
    scans.toggle();
    const settled = () => new Promise(resolve => setTimeout(resolve, 30));
    return { scans, played, taken, alerts, alertBox, clients, settled, setLocked: why => { locked = why; } };
}
const later = (value, ms) => new Promise(resolve => setTimeout(() => resolve(value), ms));
// Arrays of the page, comparable with those of the test
const plain = value => JSON.parse(JSON.stringify(value));

test('fast scans go into the list in the order they were scanned, also when the answers come in another order', async () => {
    const answers = {};
    for (let i = 0; i < 10; i++) answers[`ITEM-${i}`] = later({ id: i + 1, name: `Item ${i}` }, 20 - 2 * i);
    const { taken, played, settled } = several({ answers });
    for (let i = 0; i < 10; i++) scanner(`ITEM-${i}`, 1000 + i * 100);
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
    assert.deepEqual(taken, ['Drill', '@Workbench', 'choose 1 of 2']);
    assert.deepEqual(clients, ['Muster GmbH']);
    assert.deepEqual(alerts.at(-1), ['NOPE: No item found.', 'danger']);
    assert.equal(alertBox.textContent, 'NOPE: No item found.NADA: No item found.', 'the unknown codes are listed together');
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

test('switched to one at a time before the answer came: not into the list, no sound', async () => {
    const { scans, played, taken, settled } = several({ answers: { DRILL: later({ id: 1, name: 'Drill' }, 10) } });
    scans.code('DRILL');
    scans.toggle();
    await settled();
    assert.deepEqual([taken, played], [[], []]);
});

// Web Audio as far as it is used: what was played
function audio() {
    const tones = [];
    class AudioContext {
        constructor() { this.state = 'running'; this.currentTime = 0; this.destination = {}; }
        createOscillator() { const osc = { frequency: {}, connect() {}, start: at => tones.push([osc.type, osc.frequency.value, at]), stop() {} }; return osc; }
        createGain() { return { gain: { setValueAtTime() {}, linearRampToValueAtTime() {} }, connect() {} }; }
    }
    return { tones, AudioContext };
}

test('the sounds: one short high beep when taken, two low ones when not; vibration where there is one', () => {
    const { tones, AudioContext } = audio(), vibrated = [], audioSession = { type: 'auto' };
    const { scanFeedback } = load(['scan-feedback.js'], { AudioContext, navigator: { vibrate: pattern => vibrated.push(pattern), audioSession } });
    scanFeedback.play('ok');
    scanFeedback.play('bad');
    assert.deepEqual(tones.map(([, hz]) => hz), [1760, 330, 330]);
    assert.deepEqual(plain(vibrated), [[35], [90, 60, 90]]);
    assert.equal(audioSession.type, 'ambient', 'silent while the phone is set to silent, music keeps playing');
    assert.ok([...Object.values(scanFeedback.SOUNDS)].every(s => s.tones.reduce((ms, [, length]) => ms + length, 0) <= 400), 'short');
});

test('without Web Audio and vibration nothing fails', () => {
    const { scanFeedback } = load(['scan-feedback.js']);
    scanFeedback.wake();
    scanFeedback.play('ok');
    scanFeedback.play('bad');
});
