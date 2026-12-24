// The camera of "Scan several": makers' codes of cartons, codes reported in turns, the colours of the message
// (#68), the formats the camera reads (#10). Run with: node --test tests/scripts/*.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { load, several, plain, later } from './scan-page.mjs';

const QUIET = ': Unknown maker\'s code, not counted.', ITF14 = '15901234123454';
const answers = codes => Object.fromEntries([['PSU-800', { id: 1, name: 'PSU' }], ...codes.map(code => [code, []])].map(([code, found]) => [code, Promise.resolve(found)]));

test('an ITF-14 of a carton and a DataBar beside a label are makers\' codes; ITF of another length is not', async () => {
    const read = { [ITF14]: 'itf', '0109501101530010': 'databar', '01988987654321063202012345': 'databar_exp', '12345678': 'itf', '15901234123455': 'itf' };
    const { scans, alertBox, clock, played } = several({ answers: answers(Object.keys(read)) });
    scans.camera('PSU-800', ['PSU-800']);
    for (const [code, format] of Object.entries(read)) { clock.now += 100; scans.camera(code, [code], [code, 'PSU-800'], format); }
    await scans.settled();
    assert.deepEqual([...alertBox.textContent.matchAll(/(\d+): Unknown/g)].map(m => m[1]).sort(), ['0109501101530010', '01988987654321063202012345', ITF14].sort());
    assert.deepEqual(played, ['ok']);
});

// Reads one line of bars and gaps, given as their widths (the first is a bar), with the zbar library the app ships
async function zbarReads(widths) {
    const lib = new URL('../../server/wwwroot/lib/zbar-wasm/', import.meta.url), wasm = readFileSync(new URL('zbar.wasm', lib));
    const page = { console, TextDecoder, setTimeout, document: { currentScript: { src: '/lib/zbar-wasm/index.js' } }, fetch: async () => ({ ok: true, arrayBuffer: async () => wasm }) };
    page.window = page;
    vm.createContext(page);
    vm.runInContext('delete WebAssembly.instantiateStreaming;' + readFileSync(new URL('index.js', lib), 'utf8'), page);
    const line = [...Array(30).fill(255), ...widths.flatMap((w, i) => Array(w * 3).fill(i % 2 ? 255 : 0)), ...Array(30).fill(255)];
    const width = line.length, height = 80, data = new Uint8ClampedArray(width * height * 4);
    for (let i = 0; i < width * height; i++) data.set([line[i % width], line[i % width], line[i % width], 255], i * 4);
    const found = await page.zbarWasm.scanImageData({ data, width, height });
    const { zbarFormat } = load(['barcode-scanner.js']).BarcodeScanner;
    return { read: plain(found.map(s => [s.decode(), zbarFormat(s.typeName)])), types: page.zbarWasm.ZBarSymbolType, zbarFormat };
}

test('the zbar library names an ITF-14 as the page expects it', async () => {
    // Interleaved 2 of 5: two digits as five bars and five gaps, wide (1) or narrow (0)
    const wide = ['00110', '10001', '01001', '11000', '00101', '10100', '01100', '00011', '10010', '01010'];
    const widths = [1, 1, 1, 1, ...ITF14.match(/../g).flatMap(([a, b]) => [...wide[a]].flatMap((w, i) => [w, wide[b][i]])).map(w => w === '1' ? 3 : 1), 3, 1, 1];
    const { read, types, zbarFormat } = await zbarReads(widths);
    assert.deepEqual(read, [[ITF14, 'itf']]);
    assert.deepEqual([types[34], types[35]].map(zbarFormat), ['databar', 'databar_exp']);
});

test('the zbar library reads a serial number in Code 39', async () => {
    // Code 39: a character is five bars and four gaps in turns, wide (1) or narrow (0), then a narrow gap; * starts and ends
    const wide = { '*': '010010100', S: '001000110', N: '000010011', '-': '010000101', 4: '000110001', 7: '000100101', 1: '100100001' };
    const widths = [...'*SN-4711*'].flatMap(c => [...wide[c], '0']).slice(0, -1).map(w => w === '1' ? 3 : 1);
    assert.deepEqual((await zbarReads(widths)).read, [['SN-4711', 'code_39']]);
});

test('the browser is asked for Code 39 and Data Matrix, but only for formats it knows', async () => {
    const all = ['upc_a', 'upc_e', 'ean_13', 'ean_8', 'code_128', 'code_39', 'qr_code', 'data_matrix'];
    for (const [supported, asked] of [[[...all, 'aztec', 'pdf417'], all], [['ean_13', 'code_128', 'qr_code'], ['ean_13', 'code_128', 'qr_code']]]) {
        const page = load(['barcode-scanner.js'], { navigator: { mediaDevices: { getUserMedia: async () => ({ getTracks: () => [] }) } }, requestAnimationFrame() {} });
        const formats = await new Promise((resolve, reject) => {
            page.BarcodeDetector = class {
                static getSupportedFormats = async () => supported;
                constructor(options) { resolve(options.formats); }
            };
            page.BarcodeScanner.scanFromVideo({ readyState: 0, setAttribute() {}, play: async () => {} }, { onError: reject });
        });
        assert.deepEqual(plain(formats), asked);
    }
});

// The label of an item whose pieces all have a number was read: the camera starts again for the sticker beside it
test('a camera that stops at the first code goes past the one it was told to ignore', async () => {
    const read = [], shown = [...Array(8).fill(['DRL']), ...Array(8).fill(['DRL', 'FXC'])];
    let pictures = 0;
    const page = load(['barcode-scanner.js'], { navigator: { mediaDevices: { getUserMedia: async () => ({ getTracks: () => [{ stop() {} }] }) } }, cancelAnimationFrame() {}, setTimeout: f => setImmediate(f) });
    await new Promise((resolve, reject) => {
        page.BarcodeDetector = class {
            static getSupportedFormats = async () => ['code_128'];
            async detect() { if (!shown.length) reject(new Error('no code taken')); pictures++; return shown.shift().map(rawValue => ({ rawValue, format: 'code_128' })); }
        };
        page.BarcodeScanner.scanFromVideo({ readyState: 4, videoWidth: 10, setAttribute() {}, play: async () => {} }, { ignore: 'DRL', onResult: text => { read.push(text); resolve(); }, onError: reject });
    });
    assert.deepEqual([read, pictures > 8], [['FXC'], true]);
});

test('a code read as Code 39 or Data Matrix is never a maker\'s code: beside a label it is a sticker, alone it is named', async () => {
    const EAN = '4006381333931';    // digits with the check digit of an EAN-13, printed as a serial number
    for (const [format, beside] of [['code_39', ''], ['data_matrix', ''], ['ean_13', EAN + QUIET]]) {
        const { scans, alertBox, played } = several({ answers: answers([EAN]) });
        scans.camera('PSU-800', ['PSU-800']);
        scans.camera(EAN, [EAN, 'PSU-800'], undefined, format);
        await scans.settled();
        assert.deepEqual([alertBox.textContent, played], [beside, ['ok']], format);
    }
    for (const format of ['code_39', 'data_matrix']) {
        const { scans, alertBox, played } = several({ answers: answers(['SN-1']) });
        scans.camera('SN-1', ['SN-1'], undefined, format);
        await scans.settled();
        assert.deepEqual([alertBox.textContent, played], ['SN-1: No item found.', ['bad']], format);
    }
});

// The pictures of a camera through sightings and into the list, as BarcodeScanner.scanFromVideo does it
async function film(pictures, codes) {
    const t = several({ answers: answers(codes) });
    const shown = load(['barcode-scanner.js']).BarcodeScanner.sightings();
    for (const texts of pictures) {
        t.clock.now += 100;
        shown.seen(texts, t.clock.now).forEach(text => t.scans.camera(text, shown.beside(text), shown.near(), 'code_128'));
    }
    await t.scans.settled();
    return t;
}
const label = ['PSU-800'], sticker = ['SN-1'], times = (n, ...pictures) => Array(n).fill(pictures).flat();

test('a serial sticker that comes beside a label held for long is quiet, both in one picture or in turns', async () => {
    for (const beside of [times(4, ['PSU-800', 'SN-1']), times(4, sticker, label), times(4, label, sticker), times(4, sticker, [], label)]) {
        const t = await film([...times(15, label), ...beside], ['SN-1']);
        assert.deepEqual([t.taken, t.played, t.alertBox.textContent], [['PSU'], ['ok'], '']);
    }
});

test('a second box after a label held for long is named, also when both were in the picture while they changed', async () => {
    for (const change of [[], times(1, sticker, label), times(1, ['PSU-800', 'SN-1'])]) {
        const t = await film([...times(15, label), ...change, ...times(5, sticker)], ['SN-1']);
        assert.deepEqual([t.taken, t.played, t.alertBox.textContent], [['PSU'], ['ok', 'bad'], 'SN-1: No item found.']);
    }
});

test('the codes in the picture with one: of the same picture, or read in turns with it', () => {
    const shown = load(['barcode-scanner.js']).BarcodeScanner.sightings();
    [label, sticker, label, sticker].forEach((texts, i) => shown.seen(texts, i * 100));
    assert.deepEqual(plain(shown.beside('SN-1')).sort(), ['PSU-800', 'SN-1']);
    shown.seen(sticker, 400);
    assert.deepEqual(plain(shown.beside('SN-1')), ['SN-1'], 'the label is gone');
});

test('a loud line among quiet ones is the only red one, whichever came first', async () => {
    const EAN = '4006381333931', colours = box => [box.className, ...box.children.map(line => [line.textContent, line.className])];
    const red = 'bg-danger-subtle text-danger-emphasis rounded px-2';
    const t = several({ answers: answers([EAN]) });
    const quietly = async () => { t.clock.now += 3000; t.scans.camera('PSU-800', ['PSU-800']); t.scans.camera(EAN, [EAN, 'PSU-800'], undefined, 'ean_13'); await t.scans.settled(); };
    await quietly();
    t.scans.code('XX-1');
    await t.scans.settled();
    assert.equal(t.alerts.at(-1)[1], 'info');
    assert.equal(t.alertBox.textContent, EAN + QUIET + 'XX-1: No item found.');
    assert.deepEqual(colours(t.alertBox).slice(1), [['XX-1: No item found.', red]]);
    // The loud one first
    t.scans.toggle();
    t.scans.toggle();
    t.scans.code('XX-1');
    await t.scans.settled();
    assert.deepEqual([t.alerts.at(-1), t.alertBox.children.length], [['XX-1: No item found.', 'danger'], 0], 'alone: the whole message');
    await quietly();
    assert.equal(t.alerts.at(-1)[1], 'info');
    assert.deepEqual(colours(t.alertBox).slice(1), [['XX-1: No item found.', red], [EAN + QUIET, '']]);
    assert.equal(t.scans.listing(), true);
});

// A box with the label of its item (DRL) and the sticker of its serial number (A, B), #10. known: ms until the server answers
const drill = { id: 7, name: 'Drill', serials: { active: 2, withoutNumber: 3, outWithout: 0 } };
const both = (known = {}) => several({ answers: Object.fromEntries(Object.entries({ DRL: drill, A: { ...drill, unit: { id: 1, serialNumber: 'A', state: 'free' } },
    B: { ...drill, unit: { id: 2, serialNumber: 'B', state: 'free' } }, OLD: { ...drill, unit: { id: 3, serialNumber: 'OLD', state: 'removed' } },
    'PSU-800': { id: 1, name: 'PSU' }, SAW: { ...drill, id: 8, name: 'Saw' } }).map(([code, found]) => [code, later(found, known[code] ?? 0)])) });
// What the camera reads: [ms since the picture before, codes of the picture, more pictures of the same]
async function filmed(t, ...takes) {
    const shown = load(['barcode-scanner.js']).BarcodeScanner.sightings();
    for (const [after, texts, times = 4] of takes) for (let i = 0; i < times; i++) {
        t.clock.now += i ? 100 : after;
        shown.seen(texts, t.clock.now).forEach(text => t.scans.camera(text, shown.beside(text), shown.near(), 'code_128', shown.counted(shown.beside(text))));
        await new Promise(setImmediate);
    }
    await t.scans.settled();
    return [t.taken, t.played.length];
}

test('a box with the label of its item and its serial number counts once, as the piece, in either order', async () => {
    for (const known of [{}, { DRL: 30 }, { A: 30 }]) {
        for (const texts of [['DRL', 'A'], ['A', 'DRL']]) assert.deepEqual(await filmed(both(known), [100, texts]), [['Drill A'], 1], 'one picture, one sound');
        const taken = async (...takes) => (await filmed(both(known), ...takes))[0];
        assert.deepEqual(await taken([100, ['DRL']], [100, ['A']]), ['Drill A'], 'one after the other within HOLD');
        assert.deepEqual(await taken([100, ['A']], [100, ['DRL']]), ['Drill A']);
        assert.deepEqual(await taken([100, ['DRL'], 30], [100, ['DRL', 'A']]), ['Drill A'], 'the label was held for long');
        assert.deepEqual(await taken([100, ['A'], 30], [100, ['DRL', 'A']]), ['Drill A']);
    }
});

test('two boxes of one item in one picture: two pieces, in every order of the codes', async () => {
    for (const texts of [['DRL', 'A', 'B'], ['A', 'DRL', 'B'], ['A', 'B', 'DRL']]) {
        const [taken] = await filmed(both({ DRL: 20 }), [100, texts]);
        assert.deepEqual(taken.sort(), ['Drill A', 'Drill B'], texts.join());
    }
});

test('a box without a serial number is not taken for the next one, nor the label of another item', async () => {
    // The first box has gone; the second one has both labels, and its sticker or its label is read first. So also when the server
    // answers only after the second box was read
    for (const known of [{}, { DRL: 60 }, { A: 60 }, { DRL: 60, A: 60 }]) {
        const taken = async (...takes) => (await filmed(both(known), ...takes))[0], slow = JSON.stringify(known);
        for (const next of [[1500, ['DRL', 'A']], [1500, ['A', 'DRL']]]) assert.deepEqual(await taken([100, ['DRL']], next), ['Drill', 'Drill A'], slow);
        assert.deepEqual(await taken([100, ['DRL']], [1500, ['A'], 2], [100, ['DRL', 'A']]), ['Drill', 'Drill A'], slow);
        assert.deepEqual(await taken([100, ['DRL']], [2500, ['A']]), ['Drill', 'Drill A'], 'later than HOLD ' + slow);
        // The first box has both labels, the second one none with a number
        for (const first of [[[100, ['DRL', 'A']]], [[100, ['DRL']], [100, ['A']]], [[100, ['A']], [100, ['DRL']]]])
            assert.deepEqual(await taken(...first, [1500, ['DRL']]), ['Drill A', 'Drill'], slow);
    }
    assert.deepEqual((await filmed(both(), [100, ['SAW', 'A', 'PSU-800']]))[0], ['Saw', 'Drill A', 'PSU']);
    // The number of the sticker was removed from the item: the box has none, so it counts by its SKU. The list refuses the sticker
    assert.deepEqual((await filmed(both(), [100, ['OLD', 'DRL']]))[0], ['Drill OLD', 'Drill']);
    // Booked meanwhile: that label was a scan of the list before
    const t = both(), shown = ['DRL', 'A'];
    t.scans.camera('DRL', ['DRL'], ['DRL'], 'code_128', []);
    await t.scans.settled();
    t.taken.length = 0;
    t.events().done('1 item returned.', []);
    t.scans.code('DRL');
    t.scans.camera('A', shown, shown, 'code_128', ['DRL']);
    await t.scans.settled();
    assert.deepEqual(t.taken, ['Drill', 'Drill A']);
});
