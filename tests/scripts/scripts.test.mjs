// Tests for the browser scripts, run with: node --test tests/scripts/*.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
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

// site.js wraps fetch so that every changing request to the site carries the antiforgery token (#65 step 5). So a page
// loads it before any script of its own that changes something; a script that sends the token itself needs it not.
test('every page whose scripts change something loads site.js before them', () => {
    const app = new URL('../../src/InventoryStore.App/', import.meta.url);
    const read = path => readFileSync(new URL(path, app), 'utf8');
    const changes = text => /method\s*:|apiSend\(|apiFetch\(/.test(text) && !text.includes('RequestVerificationToken');
    const pages = readdirSync(new URL('Pages', app), { recursive: true }).filter(f => f.endsWith('.cshtml')).map(f => `Pages/${f}`)
        .filter(f => f === 'Pages/Shared/_Layout.cshtml' || read(f).includes('Layout = null'));
    assert.ok(pages.includes('Pages/Terminal/Index.cshtml') && pages.length >= 4, pages.join());
    for (const page of pages) {
        // In the order the page loads them; a layout's pages put their own scripts where it renders section Scripts
        const scripts = [...read(page).matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>|RenderSectionAsync\("Scripts"/g)].map(([tag, attributes, inline]) => {
            const file = (attributes ?? '').match(/src="~\/js\/([^"]+)"/)?.[1];
            return tag.startsWith('Render') ? { name: 'section Scripts', changes: true }
                : { name: file ?? 'an inline script', changes: changes(file ? read(`wwwroot/js/${file}`) : inline ?? '') };
        });
        const [site, first] = [scripts.findIndex(s => s.name === 'site.js'), scripts.findIndex(s => s.changes && s.name !== 'site.js')];
        assert.ok(first < 0 || (site >= 0 && site < first), `${page}: ${scripts[first]?.name} comes before site.js`);
    }
});

// The layout and the pages that move to Node in #65 step 8, with every partial they render, keep their scripts in
// wwwroot/js; the values of the page come in one JSON block (app-config.js reads it). No script waits (defer or async),
// so the order stays, and theme.js runs in the head before the style sheets, so a dark theme does not flash light. The
// offline page keeps its script: it must work from the service worker's cache alone. A page that has moved to Node
// leaves the list.
test('the layout and the step-8 pages load their scripts from files', () => {
    const app = new URL('../../src/InventoryStore.App/', import.meta.url);
    const pages = ['Shared/_Layout.cshtml', 'Index.cshtml', 'Public/Index.cshtml', 'UserGuide/Index.cshtml', 'Auth/Login.cshtml',
        'Auth/Setup.cshtml', 'Auth/ForgotPassword.cshtml', 'Auth/ResetPassword.cshtml', 'Error.cshtml'].map(f => new URL(`Pages/${f}`, app));
    for (const page of pages) {
        assert.ok(existsSync(page), `${page.pathname} is missing: a page that has moved to Node leaves the list`);
        for (const [, name] of readFileSync(page, 'utf8').matchAll(/<partial name="(\w+)"|PartialAsync\("(\w+)"\)/g).map(([, a, b]) => [, a ?? b])) {
            const partial = new URL(`Pages/Shared/${name}.cshtml`, app);
            assert.ok(existsSync(partial), `${page.pathname}: the partial ${name} is missing`);
            if (!pages.some(p => p.href === partial.href)) pages.push(partial);
        }
    }
    assert.ok(['_LanguageScripts', '_LanguageLinks', '_PwaScript', '_InstallApp'].every(n => pages.some(p => p.pathname.endsWith(`/${n}.cshtml`))));
    for (const page of pages)
        for (const [, attributes, inline] of readFileSync(page, 'utf8').matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)) {
            const file = attributes.match(/\bsrc="~\/js\/([^"]+)"/)?.[1];
            assert.ok(!/\b(defer|async)\b/.test(attributes), `${page.pathname}: a script waits: ${attributes.trim()}`);
            if (file) assert.ok(existsSync(new URL(`wwwroot/js/${file}`, app)), `${page.pathname}: ${file} is missing`);
            else if (!/\bsrc="/.test(attributes))
                assert.ok(/\btype="application\/json"/.test(attributes) && /^@Html\.Raw\(/.test(inline.trim()),
                    `${page.pathname}: an inline script: ${inline.trim().slice(0, 60)}`);
        }
    // each moved script is still loaded by its page, and setup-zone.js after the list it fills
    const moved = { 'Shared/_Layout.cshtml': ['theme.js', 'app-config.js', 'upc-lookup.js'], 'Index.cshtml': ['dashboard.js'],
        'Auth/Login.cshtml': ['login.js'], 'Auth/Setup.cshtml': ['setup-zone.js'], 'Public/Index.cshtml': ['app-config.js', 'public-view.js'],
        'UserGuide/Index.cshtml': ['guide-frame.js'] };
    for (const [file, scripts] of Object.entries(moved)) {
        const text = readFileSync(new URL(`Pages/${file}`, app), 'utf8');
        for (const script of scripts) assert.ok(text.includes(`<script src="~/js/${script}"`), `${file} no longer loads ${script}`);
    }
    const setup = readFileSync(new URL('Pages/Auth/Setup.cshtml', app), 'utf8');
    assert.ok(setup.indexOf('<script src="~/js/setup-zone.js"') > setup.indexOf('id="setup-timezone"'), 'setup-zone.js runs after the time-zone list');
    const head = readFileSync(pages[0], 'utf8').match(/<head>([\s\S]*?)<\/head>/)?.[1] ?? '';
    const theme = head.indexOf('<script src="~/js/theme.js"'), styles = head.indexOf('<link rel="stylesheet"');
    assert.ok(theme >= 0 && styles > theme, 'theme.js runs in the head of the layout, before the style sheets');
});

// app-config.js with the JSON block `text` on the page (null: no block)
function configured(text) {
    const page = { document: { getElementById: id => id === 'app-config' && text !== null ? { textContent: text } : null } };
    page.window = page;
    vm.createContext(page);
    vm.runInContext(readFileSync(new URL('../../src/InventoryStore.App/wwwroot/js/app-config.js', import.meta.url), 'utf8'), page);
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
    vm.runInContext(readFileSync(new URL('../../src/InventoryStore.App/wwwroot/js/setup-zone.js', import.meta.url), 'utf8'), page);
    return list.value;
}

test("the setup page picks the browser's own time zone, if the list has it", () => {
    const own = Intl.DateTimeFormat().resolvedOptions().timeZone;
    assert.equal(setupZone(['Pacific/Chatham', own]), own);
    assert.equal(setupZone(['Pacific/Chatham'].filter(z => z !== own)), '');
});
