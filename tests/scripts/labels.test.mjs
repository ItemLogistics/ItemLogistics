// The labels for a label printer with 300 dpi (#14): bars and squares of whole dots, and the same codes fit as at 203 dpi;
// and how many labels belong to each shared size.
// scripts.test.mjs holds the tests for 203 dpi. Run with: node --test tests/scripts/*.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { webText } from './script-page.mjs';

// Loads the real libraries and labels.js into an empty page, because the number of bars and squares decides what fits.
function load() {
    const page = { console, setTimeout, clearTimeout, URL, t: text => text, tn: (n, one, many) => many };
    page.window = page;
    page.document = { addEventListener() {}, getElementById: () => null };
    vm.createContext(page);
    for (const name of ['lib/jsbarcode/JsBarcode.all.min.js', 'lib/qrcode/qrcode.js', 'js/labels.js'])
        vm.runInContext(webText(name), page);
    return page;
}

const { labelLayout, labelGroups, sealTexts, QRCode } = load();
const layout = (code, width, height, kind, dpi) => labelLayout({ name: 'Drill', place: 'A1', code }, { width, height }, kind, dpi);
const DOT = 25.4 / 300;
const LONG = 'AB-CDEF-GHIJK-XYZ';
const near = (a, b) => Math.abs(a - b) < 1e-9;

// Every label of the comparison: 1 to 60 characters, five widths, three heights, both codes
function* grid() {
    for (let length = 1; length <= 60; length++)
        for (const width of [15, 30, 62, 100, 200])
            for (const height of [15, 29, 80])
                for (const kind of ['barcode', 'qr'])
                    yield [('Aq7-'.repeat(15)).slice(0, length), width, height, kind];
}

// The number of bars or squares with the empty border, and the room they have
function measure(result, width, height, kind) {
    if (kind === 'barcode') return { count: result.bars.length + 20, room: width };
    const texts = (result.letters + result.name + result.place) * result.font * 1.2;
    const below = Math.min(width, height - texts - 2 * result.pad);
    return { count: result.squares.size + 8, room: result.beside ? Math.min(height, width * 0.6) : below };
}

test('at 300 dpi every bar and square is a whole number of dots, fits and can be read', () => {
    let whole = 0, exact = 0;
    for (const [text, width, height, kind] of grid()) {
        const result = layout(text, width, height, kind, 300), { module } = result;
        if (module === 0) continue;
        const what = `${text.length} characters, ${width} x ${height} mm, ${kind}: ${module}`;
        const smallest = kind === 'qr' ? 0.4 : 0.25;
        const { count, room } = measure(result, width, height, kind);
        assert.ok(module >= smallest, what);
        assert.ok(count * module <= room + 1e-6, what);
        if (near(module / DOT, Math.round(module / DOT))) { whole++; continue; }
        // Less than one dot above the smallest size: the exact room
        assert.ok(near(module, room / count) && Math.floor(module / DOT) * DOT < smallest, what);
        exact++;
    }
    assert.ok(whole > 100 && whole > exact, `${whole} of whole dots, ${exact} with the exact room`);
});

test('a SKU with 17 characters fits as a barcode from 61 mm at both resolutions', () => {
    assert.ok(near(layout(LONG, 62, 29, 'barcode', 300).module, 3 * DOT));
    assert.equal(layout(LONG, 62, 29, 'barcode', 203).module, 0.25);
    for (const dpi of [203, 300]) {
        assert.ok(layout(LONG, 61, 29, 'barcode', dpi).module >= 0.25);
        assert.equal(layout(LONG, 60, 29, 'barcode', dpi).module, 0);
    }
});

test('without a resolution a label is made for 203 dpi, and wide bars stay whole dots', () => {
    for (const [text, width, height, kind] of grid())
        assert.deepEqual(layout(text, width, height, kind), layout(text, width, height, kind, 203));
    assert.equal(layout('A', 200, 29, 'barcode', 203).module, 0.5);
    assert.ok(near(layout('A', 200, 29, 'barcode', 300).module, 5 * DOT));
});

// Serial numbers are the codes too (#10): in any script, and up to 100 characters long
test('a serial number that is long or that a barcode cannot hold fits as a QR code that has all of it', () => {
    for (const code of ['Prüfgerät Ä-7', 'СН-42', '序列号 1', 'a, b / c €', 'ß'.repeat(60), 'SN'.padEnd(100, '0123456789')]) {
        assert.equal(layout(code, 62, 29, 'barcode').module, 0, `${code}: only as text, and the page says so`);
        const { module, squares } = layout(code, 62, 40, 'qr');
        assert.ok(module >= 0.4, code);
        const read = QRCode.create(code, { errorCorrectionLevel: 'M' });
        assert.equal(squares.size, read.modules.size);
        assert.equal(read.segments.map(({ data }) => typeof data === 'string' ? data : new TextDecoder().decode(Uint8Array.from(data))).join(''), code);
    }
});

test('the same codes fit at 203 and at 300 dpi', () => {
    for (const [text, width, height, kind] of grid())
        assert.equal(layout(text, width, height, kind, 300).module > 0, layout(text, width, height, kind, 203).module > 0,
            `${text.length} characters, ${width} x ${height} mm, ${kind}`);
});

// The note of a seal (#460) stands where other labels have their place
test('the note of a seal goes with a label lower than 22 mm', () => {
    const seal = (height, kind) => labelLayout({ name: 'Case', serial: 'C1', place: 'Bei Bruch prüfen.', code: 'SEAL-00001' }, { width: 62, height }, kind);
    for (const kind of ['barcode', 'qr']) assert.deepEqual([seal(22, kind).place, seal(21.9, kind).place, seal(21.9, kind).name], [true, false, true], kind);
});

test('the serial number and the note of a seal are whole: smaller first, then with lower bars, and the name has what is left', () => {
    // Every character half as wide as it is high; 58 mm have room for 32 characters of 3.5 mm
    const texts = (serial, note, room) => { const { font, ...rest } = sealTexts(serial, note, { room: 58, height: 8.4, spare: 7, font: 3.5, ...room }, text => text.length / 2); return { font: Math.round(font * 10) / 10, ...rest }; };
    assert.deepEqual(texts('C1', 'Short'), { font: 3.5, nameLines: 1, noteLines: 1, saved: 0 });
    assert.deepEqual(texts('C1', 'Short', { height: 21 }), { font: 3.5, nameLines: 4, noteLines: 1, saved: 0 });
    assert.deepEqual(texts('C1', 'x'.repeat(40)), { font: 2.8, nameLines: 1, noteLines: 1, saved: 0 }, 'a note that is a little longer gets smaller');
    assert.deepEqual(texts('N'.repeat(36), 'Short'), { font: 3, nameLines: 1, noteLines: 1, saved: 0 }, 'and so does a serial number');
    const words = 'words of four '.repeat(4).trim(), low = texts('C1', words, { room: 30, height: 6.3 });
    assert.ok(low.font === 2 && low.noteLines === 2 && low.saved > 0.8 && low.saved < 1, JSON.stringify(low));
    const none = texts('C1', words, { room: 30, height: 6.3, spare: 0 });
    assert.ok(none.font < 2 && none.noteLines === 2 && none.saved === 0, JSON.stringify(none));
    // More than there is room for: never too small to read, the serial number before the note, and nothing beside the label
    const much = texts('N'.repeat(90), words, { room: 20 });
    assert.ok(much.font === 1.6 && much.nameLines >= 5 && much.noteLines >= 1 && (much.nameLines + much.noteLines) * 1.6 * 1.2 <= 15.4 && much.saved <= 7, JSON.stringify(much));
    assert.deepEqual(texts('C1', '', { height: 4.2 }), { font: 3.5, nameLines: 1, noteLines: 0, saved: 0 }, 'without the note');
});

test('labels are counted by size, in the order of the sizes, and the rest has none', () => {
    const count = (names, ...sizes) => JSON.parse(JSON.stringify(labelGroups(names, sizes.map(size => ({ size })))));
    assert.deepEqual(count(['Small', 'Shelf', 'Box'], 'Box', 'Small', undefined, 'Box', 'Gone'),
        { groups: [{ name: 'Small', count: 1 }, { name: 'Box', count: 2 }], rest: 2 });
    assert.deepEqual(count(['Small'], 'Small', 'Small'), { groups: [{ name: 'Small', count: 2 }], rest: 0 });
    assert.deepEqual(count(['Small'], undefined, 'small'), { groups: [], rest: 2 });
    assert.deepEqual(count(['Small']), { groups: [], rest: 0 });
    assert.deepEqual(count([], undefined), { groups: [], rest: 1 });
});
