// Tests for the browser scripts, run with: node --test tests/scripts/*.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { ITEM_WINDOW, load, webText } from './script-page.mjs';

for (const [unit, name] of [[0, 'days'], [1, 'months'], [2, 'years']]) {
    test(`a maintenance interval in ${name} is saved in ${name}`, async () => {
        const page = load(['site.js', ...ITEM_WINDOW, 'item-maintenance.js'], { 'edit-maint-interval': '10', 'edit-maint-unit': String(unit) });
        const sent = [];
        page.apiSend = async (url, body) => { sent.push(body); };

        await page.saveMaintenance();

        assert.equal(sent.length, 1);
        assert.equal(sent[0].intervalValue, 10);
        assert.equal(sent[0].intervalUnit, unit);
    });
}

test('a quantity is a whole number of at least 1, or of 0 where something is counted; anything else is none', () => {
    const { piecesFrom } = load(['site.js']);
    assert.deepEqual(['1', ' 25 ', '007', '999999999'].map(text => piecesFrom(text)), [1, 25, 7, 999999999]);
    for (const text of ['', ' ', '0', '2.5', '2,5', '-1', '1e3', 'two', '1 2']) assert.equal(piecesFrom(text), null, text);
    assert.deepEqual(['0', '3', '', '0.5', '-1'].map(text => piecesFrom(text, 0)), [0, 3, null, null, null]);
});

test('a date that is typed incompletely is wrong while its field is shown', () => {
    const { isWrongDate } = load(['site.js']), field = (badInput, hidden) => ({ validity: { badInput }, closest: () => (hidden ? {} : null) });
    assert.deepEqual([field(true), field(false), field(true, true)].map(one => isWrongDate(one)), [true, false, false]);
});

for (const name of ['last', 'purchase'])
    test(`half a date in ${name} is not saved as none`, async () => {
        const script = name === 'last' ? 'item-maintenance.js' : 'item-cost.js', id = name === 'last' ? 'edit-maint-last' : 'edit-cost-purchase';
        const status = {}, page = load(['site.js', ...ITEM_WINDOW, script], { 'edit-cost-unit': '5' },
            { [id]: { value: '', validity: { badInput: true }, closest: () => null }, 'edit-maint-status': status, 'edit-cost-status': status });
        page.apiSend = page.fetch = async () => assert.fail('nothing is sent');
        await (name === 'last' ? page.saveMaintenance() : page.saveCost());
        assert.match(status.innerHTML, /^<span class="text-danger">The .* is not a valid date\.<\/span>$/);
    });

test('names cannot leave an attribute', () => {
    assert.equal(load(['site.js']).escHtml(`O'Neil "<b>" & Co`), 'O&#39;Neil &quot;&lt;b&gt;&quot; &amp; Co');
});

test('a signed-out request fails with a message, whichever way the server answers', async () => {
    const page = load(['site.js']);
    for (const answer of [{ status: 401 }, { status: 200, ok: true, redirected: true, url: 'http://localhost/Auth/Login?ReturnUrl=%2F' }]) {
        page.fetch = async () => answer;
        await assert.rejects(() => page.apiGet('/x').catch(msg => { throw new Error(msg); }), /signed out/);
    }
});

// Answers every request of a page with the entry of `answers` whose address starts the same
function answering(answers) {
    const page = load(['site.js']);
    page.asked = [];
    page.fetch = async url => {
        page.asked.push(url);
        return new Response(JSON.stringify(answers[Object.keys(answers).find(start => url.startsWith(start))]));
    };
    return page;
}

const nothing = { location: null, locationGone: false, items: [] };
const shelf = { id: 12, name: 'Shelf A', code: 'LOC00012', contents: [] };

test('an unknown code is looked up by name after the empty answer', async () => {
    const page = answering({ '/api/scan': nothing, '/api/inventory/search': [] });

    assert.deepEqual([...await page.findItems('X1')], []);
    assert.deepEqual(page.asked, ['/api/scan?code=X1', '/api/inventory/search?q=X1']);
});

test('what was typed is searched with the full-text search while it is on, after the codes; a similar item only as a choice', async () => {
    const asked = async (words, search, found) => {
        const page = answering({ '/api/scan': nothing, '/api/inventory/search': found, '/api/inventory/status': { id: 7, name: 'Cable Tester' } });
        page.modules = { search };
        const got = await page.findItems('tester cable', words);
        return [page.asked.slice(1), got.name ?? got.length];
    };
    const as = '/api/inventory/search?q=tester%20cable', hit = [{ id: 7 }];
    assert.deepEqual(await asked(true, true, hit), [[as + '&limit=50', '/api/inventory/status/7'], 'Cable Tester']);
    assert.deepEqual(await asked(true, true, [{ id: 7, similar: true }]), [[as + '&limit=50'], 1]);
    for (const [words, search] of [[true, false], [false, true], [undefined, true]]) assert.deepEqual(await asked(words, search, hit), [[as, '/api/inventory/status/7'], 'Cable Tester'], `${words} ${search}`);
});

test('a code finds its item, its location, its client, or the choice between them', async () => {
    const status = { id: 7, name: 'Drill' };
    const found = answer => answering({ '/api/scan': { ...nothing, ...answer }, '/api/inventory/': status }).findItems('X1');

    assert.equal((await found({ items: [{ id: 7 }] })).name, 'Drill');
    assert.equal((await found({ location: shelf })).name, 'Shelf A');
    assert.deepEqual([...await found({ location: shelf, items: [{ id: 7 }] })].map(one => one.id), [12, 7]);
    const client = { id: 3, displayName: 'Müller', number: 'X1' };
    assert.equal((await found({ client })).displayName, 'Müller');
    assert.deepEqual([...await found({ client, items: [{ id: 7 }] })].map(one => one.id), [3, 7]);
});

test('a scanned piece of an item is asked for as that piece', async () => {
    const page = answering({ '/api/scan': { ...nothing, items: [{ id: 7, unit: { id: 31, serialNumber: 'SN-1' } }] }, '/api/inventory/': { id: 7 } });

    await page.findItems('SN-1');
    assert.deepEqual(page.asked, ['/api/scan?code=SN-1', '/api/inventory/status/7?unit=31']);
});

test('the label of a deleted location says so and is not looked up by name', async () => {
    const page = answering({ '/api/scan': { ...nothing, locationGone: true } });

    await assert.rejects(() => page.findItems('LOC00012').catch(msg => { throw new Error(msg); }), /no longer exists/);
    assert.equal(page.asked.length, 1);
});

test('only the label of a location counts as one', () => {
    const page = load(['site.js']);
    assert.deepEqual(['LOC00012', ' loc123456 ', 'LOC12', 'LOC-00012', 'XLOC00012', '', null].map(page.isLocationLabel),
        [true, true, false, false, false, false, false]);
});

// Runs the camera scanner on pictures in which the browser reads the given texts, null is a picture without a code
async function scan(pictures) {
    const page = load(['barcode-scanner.js']);
    page.requestAnimationFrame = work => setTimeout(work, 0);
    page.cancelAnimationFrame = clearTimeout;
    let stopped = 0, taken = 0;
    page.navigator = { mediaDevices: { getUserMedia: async () => ({ getTracks: () => [{ stop: () => stopped++ }] }) } };
    page.BarcodeDetector = class {
        static getSupportedFormats = async () => ['ean_13', 'code_128'];
        detect = async () => {
            const text = pictures[taken++];
            return text ? [{ rawValue: text }] : [];
        };
    };
    const video = { readyState: 4, videoWidth: 640, setAttribute() {}, play: async () => {} };
    const results = [];
    const control = page.BarcodeScanner.scanFromVideo(video, { onResult: text => results.push(text) });
    while (!results.length && taken < pictures.length) await new Promise(done => setTimeout(done, 5));
    await new Promise(done => setTimeout(done, 120));
    control.stop();
    return { results, taken, stopped };
}

test('a number the camera misread once is not used', async () => {
    // Both have a valid check digit
    const right = '4042448563446', wrong = '9040449563446';
    const { results, stopped } = await scan([wrong, right, null, right, right, right, right]);
    assert.deepEqual(results, [right]);
    assert.equal(stopped, 1);

    assert.deepEqual((await scan([wrong, null, null])).results, []);
});

test('two codes on one label do not block the camera', async () => {
    const { results, taken } = await scan(['A', 'B', 'A', 'B', 'A', 'B', 'A']);
    assert.deepEqual(results, ['A']);
    assert.equal(taken, 5);
});

// The real libraries, because the number of bars and squares decides what fits.
const labels = () => {
    const page = load(['../lib/jsbarcode/JsBarcode.all.min.js', '../lib/qrcode/qrcode.js', 'labels.js']);
    return (code, width, height, kind) => page.labelLayout({ name: 'Drill', place: 'A1', code }, { width, height }, kind);
};

test('a SKU with 17 characters fits as a barcode from 61 mm, as a QR code on a small label', () => {
    const layout = labels();

    assert.equal(layout('AB-CDEF-GHIJK-XYZ', 62, 29, 'barcode').module, 0.25);
    assert.equal(layout('AB-CDEF-GHIJK-XYZ', 60, 29, 'barcode').module, 0);
    assert.ok(layout('AB-CDEF-GHIJK-XYZ', 30, 20, 'qr').module >= 0.4);
});

test('a small label goes without the text before it goes without the code', () => {
    const layout = labels();
    const texts = (width, height) => { const { name, place, letters, module } = layout('AP-WIFI6', width, height, 'qr'); return { name, place, letters, fits: module > 0 }; };

    assert.deepEqual(texts(50, 60), { name: true, place: true, letters: true, fits: true });
    assert.deepEqual(texts(25, 25), { name: true, place: false, letters: true, fits: true });
    assert.deepEqual(texts(15, 15), { name: false, place: false, letters: false, fits: true });
});

test('bars and squares are never smaller than a scanner can read', () => {
    const layout = labels();
    for (let length = 1; length <= 60; length++)
        for (const width of [15, 30, 62, 100, 200])
            for (const height of [15, 29, 80]) {
                const text = 'Aq7-'.repeat(15).slice(0, length);
                const bars = layout(text, width, height, 'barcode'), qr = layout(text, width, height, 'qr');
                assert.ok(bars.module === 0 || bars.module >= 0.25 && (bars.bars.length + 20) * bars.module <= width + 1e-9);
                assert.ok(qr.module === 0 || qr.module >= 0.4 && (qr.squares.size + 8) * qr.module <= Math.min(width, height) + 1e-9);
            }
});

test('a barcode refuses characters it cannot hold', () => {
    const layout = labels();

    for (const code of ['MÜLLER-1', 'ÉCRAN', 'A\u00c9B', '4711€']) {
        assert.equal(layout(code, 200, 50, 'barcode').module, 0);
        assert.ok(layout(code, 200, 50, 'qr').module > 0);
    }
});

test('labels on A4 stay inside the printable area', () => {
    const { a4Grid, sizeLimit } = load(['labels.js']);
    const limit = sizeLimit('a4');

    assert.deepEqual({ ...a4Grid({ width: 62, height: 29 }) }, { columns: 3, rows: 9 });
    for (let width = 15; width <= limit.width; width++)
        for (let height = 15; height <= limit.height; height++) {
            const { columns, rows } = a4Grid({ width, height });
            assert.ok(columns >= 1 && rows >= 1 && columns * width <= 194 && rows * height <= 281);
        }
});

// app-config.js with the JSON block `text` on the page (null: no block)
function configured(text) {
    const page = { document: { getElementById: id => id === 'app-config' && text !== null ? { textContent: text } : null } };
    page.window = page;
    vm.createContext(page);
    vm.runInContext(webText('js/app-config.js'), page);
    return page;
}

test('the values of the page come from its JSON block, and only those it has', () => {
    const signedIn = configured('{"tz":"Europe/Berlin","canManage":false,"modules":{"jobs":true,"lookup":false},"currency":"\\u003C\\u0026\\u002B"}');
    assert.equal(signedIn.APP_TZ, 'Europe/Berlin');
    assert.equal(signedIn.canManage, false);
    assert.deepEqual({ ...signedIn.modules }, { jobs: true, lookup: false });
    assert.equal(signedIn.costCurrency, '<&+');

    const anonymous = configured('{"tz":""}');
    assert.equal(anonymous.APP_TZ, '');
    assert.ok(!('canManage' in anonymous) && !('modules' in anonymous) && !('costCurrency' in anonymous));
    assert.ok(!('APP_TZ' in configured(null)));
});

// setup-zone.js on a setup page whose list offers the zones `offered`
function setupZone(offered) {
    const list = { value: '', options: ['', ...offered].map(value => ({ value })) };
    const page = { document: { getElementById: id => id === 'setup-timezone' ? list : null } };
    vm.createContext(page);
    vm.runInContext(webText('js/setup-zone.js'), page);
    return list.value;
}

test("the setup page picks the browser's own time zone, if the list has it", () => {
    const own = Intl.DateTimeFormat().resolvedOptions().timeZone;
    assert.equal(setupZone(['Pacific/Chatham', own]), own);
    assert.equal(setupZone(['Pacific/Chatham'].filter(z => z !== own)), '');
});
