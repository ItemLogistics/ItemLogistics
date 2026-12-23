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

// The edit window. fetch answers with what ask(id) gives for the item: [status, body], a promise of it, or an error it throws.
function editWindow(ask) {
    const page = load(['site.js', 'inventory-detail.js']);
    const elements = {}, filled = [];
    page.document.getElementById = id => elements[id] ??= {
        value: 'x', disabled: false, hidden: new Set(['edit-form', 'edit-alert'].includes(id) ? ['d-none'] : []), links: [],
        get classList() { return { add: name => this.hidden.add(name), remove: name => this.hidden.delete(name), toggle() {} }; },
        set className(names) { this.hidden = new Set(names.split(' ')); }, appendChild(link) { this.links.push(link.href); },
        addEventListener() {}, removeEventListener() {}, scrollIntoView() {},
    };
    page.document.createElement = () => ({}); page.bootstrap = { Modal: class { show() {} } }; page.navigator = { onLine: true };
    page.populateEditForm = data => { if (!data.item) throw new TypeError('no item'); filled.push(data.item.name); };
    page.fetch = async url => {
        const id = +url.match(/^\/api\/inventory\/form-data\?item=(\d+)$/)[1];
        const [status, body] = await ask(id); return new Response(JSON.stringify(body), { status });
    };
    const shown = id => !page.document.getElementById(id).hidden.has('d-none');
    const now = () => ({ loading: shown('edit-loading'), form: shown('edit-form'), save: !elements['edit-save-btn'].disabled,
        message: shown('edit-alert') ? elements['edit-alert'].textContent : null });
    return { page, now, filled, links: () => elements['edit-alert'].links };
}
const editable = { loading: false, form: true, save: true, message: null }, loading = { loading: true, form: false, save: false, message: null };

test('an item that cannot be loaded leaves the edit window with the reason, without the form and without Save', async () => {
    let answer = [200, { item: { name: 'A' } }];
    const { page, now, filled, links } = editWindow(() => { if (answer instanceof Error) throw answer; return answer; });
    const failed = async (next, message) => {
        answer = [200, { item: { name: 'A' } }]; await page.openEditModal(1); assert.deepEqual(now(), editable);
        answer = next; const opened = page.openEditModal(2);
        assert.deepEqual(now(), loading, 'the item before cannot be saved while the next one loads');
        await opened; assert.deepEqual(now(), { ...loading, loading: false, message });
    };
    await failed([404, { error: 'Item not found.' }], 'Item not found.');
    await failed([401, {}], 'You have been signed out. Nothing was saved.');
    assert.equal(links().length, 1, 'with the way to the sign-in page'); assert.match(links()[0], /^\/Auth\/Login\?ReturnUrl=/);
    await failed(new TypeError('no answer'), 'No connection to the server.');
    await failed([200, {}], 'Failed to load item.');
    assert.deepEqual(new Set(filled), new Set(['A']));
});

test('an answer that comes after the edit window was opened for another item changes nothing in it', async () => {
    for (const late of [[200, { item: { name: 'A' } }], [404, { error: 'Item not found.' }]]) {
        const answers = {}, { page, now, filled } = editWindow(id => new Promise(done => { answers[id] = done; }));
        const first = page.openEditModal(1), second = page.openEditModal(2);
        answers[1](late); await first; assert.deepEqual([now(), filled], [loading, []]);
        answers[2]([200, { item: { name: 'B' } }]); await second; assert.deepEqual([now(), filled], [editable, ['B']]);
    }
});

// Sends the form of a window of /Inventory, the import's or, with another `use`, that one's; the server gives `answer`, or
// none at all (null)
const importing = { send: (page, form, alert) => page.sendItemForm(form, 'ImportCsv', alert), to: '/Inventory?handler=ImportCsv' };
async function sendForm(answer, { send, to, values } = importing) {
    const page = load(['site.js', 'inventory-list.js'], values);
    const button = { disabled: false, focus() {} }, held = new Set(), during = [], shown = new Set(['d-none']), went = [], sent = [];
    const alert = { textContent: '', classList: { add: name => shown.add(name) }, set className(names) { shown.clear(); names.split(' ').forEach(n => shown.add(n)); } };
    page.FormData = class { constructor(form) { this.form = form; } };
    page.location.assign = to => went.push(to);
    const links = [], later = [];
    page.document.createElement = () => ({ focus() {} });     // the way back in for a signed-out user, the way to the result
    alert.appendChild = link => links.push(link.href);
    page.setTimeout = work => later.push(work);
    page.navigator = { onLine: true };
    const win = { querySelectorAll: () => [button], addEventListener: (name, work) => held.add(work), removeEventListener: (name, work) => held.delete(work) };
    page.fetch = async (url, options) => { sent.push([url, options.method]); during.push(button.disabled, held.size); if (!answer) throw new TypeError('no answer'); return answer; };
    const form = { closest: () => win, querySelector: () => button }, again = () => send(page, form, alert);
    await Promise.all([again(), again()]);
    if (went.length) await again();    // the page is not left yet
    assert.deepEqual(sent, [[to, 'POST']], 'sent once, however often it is called');
    assert.deepEqual(during, [true, 1], 'the window cannot be closed while the request runs');
    assert.equal(held.size, button.disabled ? 1 : 0);
    const now = () => ({ went, message: shown.has('d-none') ? null : alert.textContent, waiting: button.disabled });
    return { ...now(), later: () => { later.forEach(work => work()); return { ...now(), held: held.size, links }; } };
}

test('a window of the inventory page goes where its answer leads, any other answer is shown in it', async () => {
    const to = 'http://localhost/Inventory?importResult=ok%3A1';
    const { later, ...sent } = await sendForm({ status: 200, ok: true, redirected: true, url: to });
    assert.deepEqual(sent, { went: [to], message: null, waiting: true });
    // Loading the page was stopped: after a while the window can be closed again and leads to the result
    const { message, waiting, held, links } = later();
    assert.deepEqual([waiting, held, links], [false, 0, [to]]); assert.match(message, /already answered/);
    // The address of the result was too long: the browser goes there all the same, as after a form
    assert.deepEqual((await sendForm({ status: 414, ok: false, redirected: true, url: to })).went, [to]);
    const refused = async answer => { const { went, message, waiting } = await sendForm(answer); assert.deepEqual([went, waiting], [[], false]); return message; };
    const text = body => async () => body;
    assert.match(await refused({ status: 400, ok: false, text: text('') }), /out of date/);
    assert.match(await refused({ status: 413, ok: false, text: text('') }), /went wrong/);
    assert.match(await refused({ status: 401, ok: false }), /signed out/);
    assert.match(await refused(null), /No answer from the server/);
    // Signed out before the request: it was not carried out. Signed out while it ran: the sign-in page leads to the result.
    const signIn = back => ({ status: 200, ok: true, redirected: true, url: 'http://localhost/Auth/Login' + (back ? '?ReturnUrl=' + encodeURIComponent(back) : '') });
    for (const back of ['/Inventory?handler=ImportCsv', null]) assert.match(await refused(signIn(back)), /signed out/);
    for (const back of ['/Inventory', '/Inventory?importResult=ok%3A1']) assert.deepEqual((await sendForm(signIn(back))).went, [signIn(back).url]);
});

test('the delete window: gone or refused with a reason it leads to the list, which shows it, anything else is shown in the window', async () => {
    const deleting = {
        to: '/api/inventory/delete', values: { deleteItemId: '7' },
        send: (page, form, alert) => page.sendFromWindow(form, alert, page.deleteItem),
    };
    const answer = (status, text = '', type = 'text/plain; charset=utf-8') => new Response(text, { status, headers: type ? { 'Content-Type': type } : {} });
    assert.deepEqual((await sendForm(answer(200, '', null), deleting)).went, ['/Inventory']);
    assert.deepEqual((await sendForm(answer(400, 'Kit & Co is out.'), deleting)).went, ['/Inventory?importResult=error%3AKit%20%26%20Co%20is%20out.']);
    for (const [given, message] of [[answer(400, '{"error":"The request is not valid."}', 'application/json'), /not valid/], [answer(503, '{"error":"Busy."}', 'application/json'), /Busy/],
        [answer(401, '', null), /signed out/], [null, /No answer from the server/]]) {
        const shown = await sendForm(given, deleting);
        assert.deepEqual([shown.went, shown.waiting], [[], false]);
        assert.match(shown.message, message);
    }
});

// Every element of the page is there once, with a value and a button's `disabled`
function keepElements(page) {
    const all = {}, first = page.document.getElementById;
    page.document.getElementById = id => all[id] ??= Object.assign(first(id), { value: '1', validity: { badInput: false }, disabled: false, focus() {}, scrollIntoView() {} });
    return page.document.getElementById;
}

for (const [name, script, save, button, to] of [
    ['a new item', 'inventory-add.js', 'saveAddItem', 'add-save-btn', '/api/inventory/create'],
    ['an edited item', 'inventory-detail.js', 'saveEditItem', 'edit-save-btn', '/api/inventory/edit'],
    ['a conversion', 'inventory-detail.js', 'doConvertType', 'convert-type-btn', '/api/inventory/convert']]) {
    test(`${name} is sent once, however often it is called, and again only after a refusal`, async () => {
        const page = load(['site.js', 'inventory-detail.js'], {});
        const byId = keepElements(page), sent = [], left = [];
        page.initSkuScanner = () => {};
        page.document.querySelector = () => ({ value: 'Consumable' });
        page.navigator = { onLine: true };
        page.location.reload = () => left.push('reload');
        page.showFlashToast = () => {};
        page.bootstrap = { Modal: class { show() {} hide() { left.push('hide'); } } };
        if (script !== 'inventory-detail.js')
            vm.runInContext(readFileSync(new URL(`../../src/InventoryStore.App/wwwroot/js/${script}`, import.meta.url), 'utf8'), page);
        vm.runInContext(`${save === 'saveAddItem' ? '_addItemModal' : '_editModal'} = new bootstrap.Modal(); _editReady = true`, page);
        let status = 400;
        page.fetch = async url => { sent.push(url); return new Response(status === 200 ? '{"id":7}' : 'No.', { status }); };

        await Promise.all([page[save](), page[save]()]);
        assert.deepEqual([sent, left, byId(button).disabled], [[to], [], false], 'refused: sent once, the button is free again');
        status = 200;
        await Promise.all([page[save](), page[save]()]);
        assert.deepEqual([sent.length, byId(button).disabled], [2, true], 'saved: sent once more, the button stays off');
        assert.ok(left.includes('hide'));
        await page[save]();
        assert.equal(sent.length, 2, 'nothing is sent while the window closes');
    });
}

test('the edit window saves only the item whose data it shows', async () => {
    const page = load(['site.js', 'inventory-detail.js'], {}), byId = keepElements(page);
    const sent = [], filled = [], notes = [], alerts = [], loads = {}, saves = [];
    page.bootstrap = { Modal: class { show() {} hide() { filled.push('hide'); } } };
    page.populateEditForm = data => filled.push(data.item);
    page.showToast = (text, type) => notes.push([text, type]);
    page.showEditAlert = text => alerts.push(text);
    page.fetch = (url, options) => new Promise((answer, fail) => {
        if (!options?.body) loads[url.split('item=')[1]] = { answer: item => answer(new Response(JSON.stringify({ item }))), fail };
        else { sent.push(JSON.parse(options.body).id); saves.push((status, body) => answer(new Response(JSON.stringify(body), { status }))); }
    });
    page.navigator = { onLine: true };
    const off = () => byId('edit-save-btn').disabled, tries = async () => { page.saveEditItem(); page.doConvertType(); };

    const first = page.openEditModal(1); await tries();
    assert.deepEqual([off(), sent], [true, []], 'still loading: nothing can be saved');
    loads[1].answer('A'); await first; assert.deepEqual([off(), filled], [false, ['A']]);

    const failed = page.openEditModal(2); loads[2].fail(new TypeError('no answer')); await failed; await tries();
    assert.deepEqual([off(), sent, alerts.length], [true, [], 1], 'not loaded: the values of the item before are not saved');

    const slow = page.openEditModal(3), next = page.openEditModal(4);
    loads[4].answer('D'); await next; loads[3].answer('C'); await slow;
    assert.deepEqual([off(), filled], [false, ['A', 'D']], 'the late answer for another item is left out');

    // Opened again for another item while the save runs: its answer neither closes that window nor switches Save on early
    const quantity = () => vm.runInContext('_editOpeningQuantity', page);
    for (const [status, body, note] of [[409, { error: 'changed to 16', currentQuantity: 16 }, ['1: changed to 16', 'danger']], [200, {}, ['Changes saved.', 'success']]]) {
        const again = page.openEditModal(4); loads[4].answer('D'); await again;
        const saving = page.saveEditItem(), other = page.openEditModal(5);
        saves.at(-1)(status, body); await saving;
        assert.deepEqual([off(), notes.at(-1), quantity(), alerts.length], [true, note, null, 1]);
        loads[5].answer('E'); await other; assert.equal(off(), false);
    }
    assert.deepEqual([sent, filled.includes('hide')], [[4, 4], false]);
});

test('a quantity is a whole number or left empty; anything else is refused before it is sent', () => {
    const page = load(['site.js', 'inventory-detail.js']), field = { value: '', validity: { badInput: false } };
    page.document.getElementById = () => field;
    const read = (value, badInput = false) => { Object.assign(field, { value, validity: { badInput } }); return page.wholeNumber('x'); };
    assert.deepEqual([read(''), read(' 7 '), read('0'), read('-3')], [null, 7, 0, -3]);
    for (const [value, badInput] of [['1.5'], ['1e3'], ['two'], ['', true]])
        assert.throws(() => read(value, badInput), error => error === 'Enter the quantity as a whole number.');
    assert.deepEqual([page.idOrNull(''), page.idOrNull(undefined), page.idOrNull('12')], [null, null, 12]);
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

// Settings (#65 step 11): each tab loads its own file of wwwroot/js, with a version, and the values it needs come in data
// attributes.
test('the Settings page has no inline script', () => {
    const folder = new URL('../../src/InventoryStore.App/', import.meta.url);
    const views = readdirSync(new URL('Pages/Settings/', folder)).filter(f => f.endsWith('.cshtml'));
    const files = [];
    for (const view of views)
        for (const [, attributes] of readFileSync(new URL(`Pages/Settings/${view}`, folder), 'utf8').matchAll(/<script\b([^>]*)>/g)) {
            if (attributes.includes('src="~/lib/')) continue;
            const file = attributes.match(/^ src="~\/js\/([a-z-]+\.js)" asp-append-version="true"$/)?.[1];
            assert.ok(file && existsSync(new URL(`wwwroot/js/${file}`, folder)), `${view}: <script${attributes}>`);
            files.push(file);
        }
    const own = readdirSync(new URL('wwwroot/js/', folder)).filter(f => f.startsWith('settings-'));
    assert.deepEqual(files.filter(f => f.startsWith('settings-')).sort(), own.sort());
});

// The pages without the frame (the offline page, the public page, the Terminal) are all Node's; server/test/pages-scripts.test.ts
// keeps the order of their scripts and of the frame's, site.js before the first one that changes something. A Razor page
// without the frame would load scripts nobody checks.
test('every Razor page that is left has the frame', () => {
    const pages = new URL('../../src/InventoryStore.App/Pages/', import.meta.url);
    const views = readdirSync(pages, { recursive: true }).filter(f => f.endsWith('.cshtml'));
    assert.ok(views.includes('Settings/Index.cshtml'), 'the pages are read');
    assert.deepEqual(views.filter(f => /Layout\s*=\s*null/.test(readFileSync(new URL(f, pages), 'utf8'))), []);
});

// The pages that move to Node in #65 steps 8 to 11, with every partial they render, keep their scripts in wwwroot/js; the
// values of the page come in one JSON block (app-config.js reads it). No script waits (defer or async), so the order
// stays. The offline page keeps its script: it must work from the service worker's cache alone. A page that has moved
// to Node leaves the list: the frame since step 8d (server/test/pages-scripts.test.ts), the user guide since 8f, the
// dashboard and the public page since 8g, the sign-in page since 8h (it loads login.js, signin/pages/views.ts), the
// forgot and reset pages since 8i, the first-run setup page since 8j (setup-zone.js after its list, signin/pages/views.ts,
// server/test/signin-setup.test.ts), the Reports page since step 9 (modules/reports/view), the Clients page
// and the Terminal since step 10f (modules/clients, modules/terminal), the Inventory page since step 10h (modules/inventory/view;
// server/test/pages-scripts.test.ts).
test('the pages that move to Node load their scripts from files', () => {
    const app = new URL('../../src/InventoryStore.App/', import.meta.url);
    const pages = ['Error.cshtml'].map(f => new URL(`Pages/${f}`, app));
    for (const page of pages) {
        assert.ok(existsSync(page), `${page.pathname} is missing: a page that has moved to Node leaves the list`);
        for (const [, name] of readFileSync(page, 'utf8').matchAll(/<partial name="(\w+)"|PartialAsync\("(\w+)"\)/g).map(([, a, b]) => [, a ?? b])) {
            const own = new URL(`${name}.cshtml`, page);      // beside the page, else shared
            const partial = existsSync(own) ? own : new URL(`Pages/Shared/${name}.cshtml`, app);
            assert.ok(existsSync(partial), `${page.pathname}: the partial ${name} is missing`);
            if (!pages.some(p => p.href === partial.href)) pages.push(partial);
        }
    }
    for (const page of pages)
        for (const [, attributes, inline] of readFileSync(page, 'utf8').matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)) {
            const file = attributes.match(/\bsrc="~\/js\/([^"]+)"/)?.[1];
            assert.ok(!/\b(defer|async)\b/.test(attributes), `${page.pathname}: a script waits: ${attributes.trim()}`);
            if (file) assert.ok(existsSync(new URL(`wwwroot/js/${file}`, app)), `${page.pathname}: ${file} is missing`);
            else if (!/\bsrc="/.test(attributes))
                assert.ok(/\btype="application\/json"/.test(attributes) && /^@Html\.Raw\(/.test(inline.trim()),
                    `${page.pathname}: an inline script: ${inline.trim().slice(0, 60)}`);
        }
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
