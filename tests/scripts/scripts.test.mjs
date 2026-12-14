// Tests for the browser scripts, run with: node --test tests/scripts/*.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

// Loads scripts of wwwroot/js into an empty page. Every element exists and has the given value.
function load(scripts, values = {}) {
    const element = id => ({ value: values[id] ?? '', dataset: {}, style: {}, classList: { add() {}, remove() {}, toggle() {} }, addEventListener() {} });
    const page = { console, setTimeout, clearTimeout, URL, location: { search: '' }, APP_LOCALE: 'en', t: text => text, tn: (n, one, many) => many };
    page.window = page;
    page.addEventListener = () => {};
    page.document = { addEventListener() {}, getElementById: element, querySelectorAll: () => [], querySelector: () => null };
    vm.createContext(page);
    for (const name of scripts)
        vm.runInContext(readFileSync(new URL(`../../src/InventoryStore.App/wwwroot/js/${name}`, import.meta.url), 'utf8'), page);
    return page;
}

const cell = (text, sort) => ({ textContent: ` ${text} `, dataset: sort === undefined ? {} : { sort } });

function sorted(cells, ascending) {
    const { sortKey, compareSortKeys } = load(['site.js']);
    return [...cells].sort((a, b) => compareSortKeys(sortKey(a), sortKey(b), ascending)).map(c => c.textContent.trim());
}

test('expiry dates are sorted by date, items without one come last', () => {
    const cells = [cell('—', ''), cell('Exp Jan 5', '20270105'), cell('Expired', '20261201'), cell('Dec 20', '20261220')];

    assert.deepEqual(sorted(cells, true), ['Expired', 'Dec 20', 'Exp Jan 5', '—']);
    assert.deepEqual(sorted(cells, false), ['Exp Jan 5', 'Dec 20', 'Expired', '—']);
});

test('numbers are sorted by value, text by the alphabet', () => {
    assert.deepEqual(sorted([cell('10'), cell('9'), cell('2')], true), ['2', '9', '10']);
    assert.deepEqual(sorted([cell('Tape'), cell('cable'), cell('Box')], true), ['Box', 'cable', 'Tape']);
});

test('numbers inside names are sorted by value', () => {
    assert.deepEqual(sorted([cell('3M tape'), cell('3D printer'), cell('10 m cable')], true), ['3D printer', '3M tape', '10 m cable']);
});

for (const [unit, name] of [[0, 'days'], [1, 'months'], [2, 'years']]) {
    test(`a maintenance interval in ${name} is saved in ${name}`, async () => {
        const page = load(['site.js', 'inventory-detail.js'], { 'edit-maint-interval': '10', 'edit-maint-unit': String(unit) });
        const sent = [];
        page.apiSend = async (url, body) => { sent.push(body); };

        await page.saveMaintenance();

        assert.equal(sent.length, 1);
        assert.equal(sent[0].intervalValue, 10);
        assert.equal(sent[0].intervalUnit, unit);
    });
}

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

test('an unknown code is looked up by name after the empty answer', async () => {
    const page = load(['site.js']);
    const asked = [];
    page.fetch = async url => { asked.push(url); return new Response(url.includes('/search') ? '[]' : ''); };

    assert.deepEqual([...await page.findItems('X1')], []);
    assert.deepEqual(asked, ['/api/inventory/status?sku=X1', '/api/inventory/search?q=X1']);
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
