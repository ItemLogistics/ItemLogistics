// Tests for the scripts of the item windows (add, edit, import, delete), run with: node --test tests/scripts/*.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { dirname } from 'node:path';
import vm from 'node:vm';
import { ITEM_WINDOW, load, webPath, webText } from './script-page.mjs';

// The edit window. fetch answers with what ask(id) gives for the item: [status, body], a promise of it, or an error it throws.
function editWindow(ask) {
    const page = load(['site.js', ...ITEM_WINDOW]);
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
const MB = 1024 * 1024;
const importing = { send: (page, form) => form.submit(), to: '/api/inventory/import', script: 'inventory-import.js', size: 2 * MB };
async function sendForm(answer, { send, to, values, script, size, refusal } = importing) {
    const button = { disabled: false, focus() {} }, held = new Set(), during = [], shown = new Set(['d-none']), went = [], sent = [];
    const alert = { textContent: '', classList: { add: name => shown.add(name) }, set className(names) { shown.clear(); names.split(' ').forEach(n => shown.add(n)); } };
    let submitted = null;
    const form = { closest: () => win, querySelector: () => button, elements: { csvFile: { files: [{ size }] } }, addEventListener: (name, work) => { submitted = work; },
        submit: async () => { submitted({ preventDefault() {} }); await new Promise(done => setImmediate(done)); } };
    const page = load(['site.js', 'inventory-list.js', ...(script ? [script] : [])], values, { importForm: form, 'import-alert': alert, 'inv-refused': refusal });
    page.FormData = class { constructor(form) { this.form = form; } };
    page.location.assign = to => went.push(to);
    const links = [], later = [];
    page.document.createElement = () => ({ focus() {} });     // the way back in for a signed-out user, the way to the result
    alert.appendChild = link => links.push(link.href);
    page.setTimeout = work => later.push(work);
    page.navigator = { onLine: true };
    const win = { querySelectorAll: () => [button], addEventListener: (name, work) => held.add(work), removeEventListener: (name, work) => held.delete(work) };
    page.fetch = async (url, options) => { sent.push([url, options.method]); during.push(button.disabled, held.size); if (!answer) throw new TypeError('no answer'); return answer; };
    const again = () => send(page, form, alert);
    await Promise.all([again(), again()]);
    if (went.length) await again();    // the page is not left yet
    if (size > 2 * MB) return { sent, message: alert.textContent };
    assert.deepEqual(sent, [[to, 'POST']], 'sent once, however often it is called');
    assert.deepEqual(during, [true, 1], 'the window cannot be closed while the request runs');
    assert.equal(held.size, button.disabled ? 1 : 0);
    const now = () => ({ went, message: shown.has('d-none') ? null : alert.textContent, waiting: button.disabled });
    return { ...now(), later: () => { later.forEach(work => work()); return { ...now(), held: held.size, links }; } };
}

const answered = (status, text = '', type = 'application/json; charset=utf-8') => new Response(text, { status, headers: type ? { 'Content-Type': type } : {} });

test('the import window: an answer leads to the list with the result, anything else is shown in the window', async () => {
    const to = '/Inventory?importResult=warn%3A1%20imported%2C%201%20failed.%20Row%203%3A%20a%26b';
    const { later, ...sent } = await sendForm(answered(200, '{"result":"warn:1 imported, 1 failed. Row 3: a&b"}'));
    assert.deepEqual(sent, { went: [to], message: null, waiting: true });
    // Loading the page was stopped: after a while the window can be closed again and leads to the result
    const { message, waiting, held, links } = later();
    assert.deepEqual([waiting, held, links], [false, 0, [to]]); assert.match(message, /already answered/);
    assert.deepEqual((await sendForm(answered(200, '{"result":"error:No file selected."}'))).went, ['/Inventory?importResult=error%3ANo%20file%20selected.']);
    for (const [given, text] of [[answered(400, '{"error":"The request is not valid."}'), /not valid/], [answered(400, '', null), /out of date/], [answered(403, '', null), /permission|not allowed/i],
        [answered(413, '{"error":"The file is larger than 2 MB. Nothing was imported."}'), /larger than 2 MB/], [answered(503, '{"error":"The data is in use right now."}'), /in use/],
        [answered(500, '', null), /went wrong/], [answered(401, '', null), /signed out/], [null, /No answer from the server/]]) {
        const shown = await sendForm(given);
        assert.deepEqual([shown.went, shown.waiting], [[], false]);
        assert.match(shown.message, text);
    }
    const large = await sendForm(null, { ...importing, size: 2 * MB + 1 });
    assert.deepEqual(large.sent, [], 'a file over the limit is not sent'); assert.match(large.message, /larger than/);
});

test('the delete window: gone or refused with a reason it leads to the list, which shows it, anything else is shown in the window', async () => {
    let taken = 0;    // the reason of a deletion before, above the list
    const deleting = {
        refusal: { remove() { taken++; } }, to: '/api/inventory/delete', values: { deleteItemId: '7' },
        send: (page, form, alert) => page.sendFromWindow(form, alert, page.deleteItem),
    };
    const answer = (status, text = '', type = 'text/plain; charset=utf-8') => answered(status, text, type);
    assert.deepEqual((await sendForm(answer(200, '', null), deleting)).went, ['/Inventory']);
    assert.equal(taken, 1, 'gone: "back" does not show it');
    assert.deepEqual((await sendForm(answer(400, 'Kit & Co is out.'), deleting)).went, ['/Inventory?importResult=refused%3AKit%20%26%20Co%20is%20out.']);
    for (const [given, message] of [[answer(400, '{"error":"The request is not valid."}', 'application/json'), /not valid/], [answer(503, '{"error":"Busy."}', 'application/json'), /Busy/],
        [answer(401, '', null), /signed out/], [null, /No answer from the server/]]) {
        const shown = await sendForm(given, deleting);
        assert.deepEqual([shown.went, shown.waiting], [[], false]);
        assert.match(shown.message, message);
    }
    assert.equal(taken, 1, 'not gone: it stays');
});

// Every element of the page is there once, with a value and a button's `disabled`
function keepElements(page) {
    const all = {}, first = page.document.getElementById;
    page.document.getElementById = id => all[id] ??= Object.assign(first(id), { value: '1', validity: { badInput: false }, disabled: false, focus() {}, scrollIntoView() {} });
    return page.document.getElementById;
}

for (const [name, script, save, button, to] of [
    ['a new item', 'inventory-add.js', 'saveAddItem', 'add-save-btn', '/api/inventory/create'],
    ['an edited item', 'inventory-edit.js', 'saveEditItem', 'edit-save-btn', '/api/inventory/edit'],
    ['a conversion', 'inventory-edit.js', 'doConvertType', 'convert-type-btn', '/api/inventory/convert']]) {
    test(`${name} is sent once, however often it is called, and again only after a refusal`, async () => {
        const page = load(['site.js', ...ITEM_WINDOW], {});
        const byId = keepElements(page), sent = [], left = [];
        byId('editItemModal').classList.contains = name => name === 'show';
        page.initSkuScanner = () => {};
        page.document.querySelector = () => ({ value: 'Consumable' });
        page.navigator = { onLine: true };
        page.location.reload = () => left.push('reload');
        page.showFlashToast = () => {};
        page.bootstrap = { Modal: class { show() {} hide() { left.push('hide'); } } };
        if (!ITEM_WINDOW.includes(script))
            vm.runInContext(webText(`js/${script}`), page);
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
    const page = load(['site.js', ...ITEM_WINDOW], {}), byId = keepElements(page);
    const sent = [], filled = [], notes = [], alerts = [], loads = {}, saves = [];
    page.bootstrap = { Modal: class { show() {} hide() { filled.push('hide'); } } };
    byId('editItemModal').classList.contains = () => true;    // it is shown all the time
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
    assert.deepEqual([sent, filled.includes('hide'), vm.runInContext('_needsReload', page)], [[4, 4], false, true], 'the list is loaded again when that window closes');
});

test('a quantity is a whole number or left empty; anything else is refused before it is sent', () => {
    const page = load(['site.js', ...ITEM_WINDOW]), field = { value: '', validity: { badInput: false } };
    page.document.getElementById = () => field;
    const read = (value, badInput = false) => { Object.assign(field, { value, validity: { badInput } }); return page.wholeNumber('x'); };
    assert.deepEqual([read(''), read(' 7 '), read('0'), read('-3')], [null, 7, 0, -3]);
    for (const [value, badInput] of [['1.5'], ['1e3'], ['two'], ['', true]])
        assert.throws(() => read(value, badInput), error => error === 'Enter the quantity as a whole number.');
    assert.deepEqual([page.idOrNull(''), page.idOrNull(undefined), page.idOrNull('12')], [null, null, 12]);
});

// The parts of the modules in the item window: modules/<key>/js/item-<key>.js, loaded only while the module is on
const PARTS = ['kits', 'sds', 'cost', 'maintenance', 'jobs', 'audit'];
const source = name => webText(`js/${name}.js`);

test('each part adds itself to the item window under the key of its module', () => {
    const modules = page => [...vm.runInContext('itemParts.map(part => part.module)', page)];
    assert.deepEqual(modules(load(['site.js', ...ITEM_WINDOW])), []);
    for (const key of PARTS) {
        const page = load(['site.js', ...ITEM_WINDOW, `item-${key}.js`]);
        assert.deepEqual([modules(page), vm.runInContext('typeof itemParts[0].view', page)], [[key], 'function']);
        assert.ok(dirname(webPath(`js/item-${key}.js`)).endsWith(`/modules/${key}/js`), 'in the folder of its module');
    }
    assert.deepEqual(modules(load(['site.js', ...ITEM_WINDOW, ...PARTS.map(key => `item-${key}.js`)])), PARTS);
});

test('the serial numbers of an item are read only when it has some, and a late answer for the item before is left out', async () => {
    const list = { classList: { hidden: true, add() { this.hidden = true; }, remove() { this.hidden = false; } }, innerHTML: '', replaceChildren() { this.innerHTML = ''; }, querySelectorAll: () => [], querySelector: () => null };
    const page = load(['site.js', ...ITEM_WINDOW, 'item-units.js', 'location-card.js', 'parts-card.js', 'unit-card.js']), asked = [];
    page.document.getElementById = id => id === 'serials-section' ? list : null;    // a Viewer has no form
    page.apiGet = url => new Promise(answer => asked.push([url, answer]));
    page.t = (text, ...values) => text.replace(/\{(\d+)\}/g, (_, i) => values[i]);
    page.keepCursor = () => {};
    const view = item => vm.runInContext('itemParts.find(part => part.module === "units").view', page)(item);
    const open = id => vm.runInContext(`_currentItemId = ${id}`, page), serials = { active: 1, withoutNumber: 0, outWithout: 0 };
    const units = serialNumber => ({ outWithout: 0, pieces: [{ id: 1, serialNumber, state: 'free', location: 'Shelf <A>', record: null }] });
    open(1); await view({ id: 1, availableQuantity: 1 });
    assert.deepEqual([asked.length, list.innerHTML, list.classList.hidden], [0, '', true]);
    const slow = view({ id: 1, availableQuantity: 1, serials }); open(2); const next = view({ id: 2, availableQuantity: 1, serials });
    assert.deepEqual(asked.map(([url]) => url), ['/api/inventory/units/1', '/api/inventory/units/2']);
    asked[1][1](units('<B>')); await next; asked[0][1](units('A')); await slow;
    assert.deepEqual([list.innerHTML.includes('S/N &lt;B&gt;'), list.innerHTML.includes('S/N A'), list.innerHTML.includes('Shelf &lt;A&gt;'), list.innerHTML.includes('<button'), list.classList.hidden], [true, false, true, false, false], 'escaped, and no button for who may not book');
    // Each with the places its own place is in (#23), and the check place it is at
    open(4); const inBox = view({ id: 4, availableQuantity: 1, serials });
    asked[2][1]({ outWithout: 0, pieces: [{ id: 1, serialNumber: 'A', state: 'free', location: 'Box <7>', locationIn: ['Shelf A'], record: null },
        { id: 2, serialNumber: 'B', state: 'check', location: 'Shelf B', record: { checkedOutBy: 'x', check: { id: 9, name: 'Returns', locationIn: ['Shelf A'] } } }] }); await inBox;
    for (const text of ['>Box &lt;7&gt;, on Shelf A<', '>Shelf B<', '>In check: Returns, on Shelf A<']) assert.ok(list.innerHTML.includes(text), text);
    open(3); await view({ id: 3, availableQuantity: 1 });
    assert.deepEqual([list.innerHTML, list.classList.hidden], ['', true]);
});

test('pieces in machines (#11) stand under a heading of their own, each record alone, and the edit window names them', async () => {
    const list = { innerHTML: '', querySelectorAll: () => [], querySelector: () => null }, help = { classList: { toggle() {} } };
    const page = load(['site.js', ...ITEM_WINDOW, 'location-card.js', 'parts-card.js', 'unit-card.js'], {}, { 'active-checkouts-list': list, 'edit-quantity-help': help });
    page.t = (text, ...values) => text.replace(/\{(\d+)\}/g, (_, i) => values[i]);
    page.fmtUtc = () => 'day';
    const set = (write, book) => vm.runInContext(`_canWrite = ${write}; _canBook = ${book}`, page);
    const at = { machine: 'Laptop <1>', in: [], state: 'free' }, rec = (id, quantity, installed) => ({ id, inventoryItemId: 1, quantity, checkedOutBy: 'Anna', checkedOutAt: new Date().toISOString(), installed });
    const records = [rec(1, 2, at), rec(2, 1), rec(3, 2, at), rec(4, 1, at)];
    set(true, true); page.buildActiveCheckouts(records);
    const [others, installed] = list.innerHTML.split('<h3 class="mt-3">Installed</h3>');
    assert.ok(others.includes('<b>Anna</b>') && !others.includes('data-record') && others.includes('id="ci-notes-2"'));
    assert.deepEqual([...installed.matchAll(/data-record="(\d+)"/g)].map(m => m[1]), ['1', '3', '4']);
    assert.deepEqual([installed.match(/Installed in Laptop &lt;1&gt;/g).length, installed.match(/Take Out/g).length, installed.match(/Mark Lost/g).length, installed.match(/ci-notes-\d/g)],
        [3, 3, 3, ['ci-notes-4']], 'of several it asks how many, and that list has no note');
    set(false, true); page.buildActiveCheckouts(records.slice(0, 1));
    assert.ok(list.innerHTML.includes('No active checkouts.') && list.innerHTML.includes('Take Out') && !list.innerHTML.includes('Mark Lost'), 'Staff');
    set(false, false); page.buildActiveCheckouts(records.slice(0, 1));
    assert.ok(list.innerHTML.includes('Installed in') && !list.innerHTML.includes('<button'), 'a Viewer');
    page.buildActiveCheckouts([rec(2, 1)]);
    assert.doesNotMatch(list.innerHTML, /nstalled/);

    // Take Out books one record, and what the server refuses is said
    const sent = [], said = [];
    set(true, true); page.buildActiveCheckouts(records);
    page.takeOut = (record, on) => on.book('/x', { record: record.id });
    page.forItem = async (what, work, how) => { said.push(what, how.lock, how.once); await work({ done: async message => said.push(message), failed: message => said.push('! ' + message) }); };
    page.sendBooking = async (url, body) => { sent.push([url, { ...body }]); if (sent.length > 1) throw 'no'; };
    vm.runInContext('_currentItemData = null', page); page.records = records; vm.runInContext('_currentItemData = { activeCheckouts: records }', page);
    await page.handleCheckIn(3, false); await page.handleCheckIn(4, false);
    assert.deepEqual([sent, said], [[['/x', { record: 3 }], ['/x', { record: 4 }]], ['checkin 3', 'record 3', true, 'Taken out.', 'checkin 4', 'record 4', true, '! no']]);

    page.showEditStock({ itemType: 'Reusable', checkedOutCount: 5, inCheck: 1, installed: 3, lostCount: 0, availableQuantity: 2 });
    assert.equal(help.textContent, '1 checked out · 0 lost · 2 available · In check: 1 · Installed: 3');
});

test('the history of an item is read when its tab is opened, once for each state of the item, and a late answer for the item before is left out', async () => {
    const page = load(['site.js', ...ITEM_WINDOW]), asked = [], elements = {};
    const names = (...set) => ({ set: new Set(set), contains(name) { return this.set.has(name); }, toggle(name, on) { on ? this.set.add(name) : this.set.delete(name); } });
    for (const id of ['view-tab-audit-btn', 'audit-list', 'audit-show-more', 'audit-report']) elements[id] = { classList: names(), innerHTML: '', disabled: false, addEventListener(name, f) { this[name] = f; },
        querySelector: () => null, insertAdjacentHTML(at, text) { this.innerHTML += text; } };
    page.document.getElementById = id => elements[id] ?? null;
    page.apiGet = url => new Promise((answer, refuse) => asked.push({ url, answer, refuse }));
    page.t = (text, ...values) => text.replace(/\{(\d+)\}/g, (_, i) => values[i]); page.fmtUtc = at => at; page.keepCursor = () => {};
    vm.runInContext(source('item-audit'), page);
    const [button, list, more, link] = Object.values(elements), turn = () => new Promise(setImmediate);
    const show = id => { vm.runInContext(`_currentItemId = ${id}`, page); vm.runInContext('itemParts[0].view', page)({ id }); };
    const openTab = () => { button.classList.toggle('active', true); button['shown.bs.tab'](); };
    const entry = (id, changes = []) => ({ id, at: '2026-06-01', user: '<b>', origin: 'Page', action: 'Updated', changes }), urls = () => asked.map(({ url }) => url);
    show(1); assert.deepEqual([asked.length, link.href], [0, '/Reports?tab=audit&item=1']);
    openTab(); show(2);    // while the first is on its way
    assert.deepEqual(urls(), ['/api/inventory/item/1/audit', '/api/inventory/item/2/audit']);
    page.showMoreAudit(); assert.equal(asked.length, 2, 'not while it is read');
    asked[1].answer({ entries: [entry(9, ['a <i>', 'b', 'c', 'd', 'e', 'f', 'g'])], more: 9, newest: true }); asked[0].answer({ entries: [entry(1)], more: null, newest: true }); await turn();
    assert.ok(list.innerHTML.includes('data-entry="9"') && !list.innerHTML.includes('data-entry="1"') && !more.classList.contains('d-none'));
    assert.match(list.innerHTML, /a &lt;i&gt;/); assert.match(list.innerHTML, /&lt;b&gt;/); assert.match(list.innerHTML, /<div>e<\/div><details><summary[^>]*>\.\.\. and 2 more<\/summary><div>f<\/div>/);
    // More behind the last one; refused, what is there stays and it can be asked again
    // The button keeps the cursor, so it is not disabled meanwhile; a second press does nothing
    page.showMoreAudit(); page.showMoreAudit(); assert.deepEqual([asked.length, more.disabled, urls().at(-1)], [3, false, '/api/inventory/item/2/audit?before=9']);
    asked[2].refuse('No <connection>'); await turn();
    assert.ok(list.innerHTML.includes('data-entry="9"') && list.innerHTML.includes('No &lt;connection&gt;') && !more.disabled && !more.classList.contains('d-none'));
    page.showMoreAudit(); assert.equal(urls().at(-1), '/api/inventory/item/2/audit?before=9'); asked[3].answer({ entries: [entry(4)], more: null, newest: false }); await turn();
    assert.ok(list.innerHTML.indexOf('data-entry="9"') < list.innerHTML.indexOf('data-entry="4"') && more.classList.contains('d-none'));
    // Shown again without a change nothing is read; after a booking, which shows the item anew, it is read again
    openTab(); assert.equal(asked.length, 4); show(2); assert.equal(asked.length, 5);
    // The place to go on is gone: the newest take the place of what is there
    asked[4].answer({ entries: [entry(9)], more: 9, newest: true }); await turn(); page.showMoreAudit(); asked[5].answer({ entries: [entry(12)], more: null, newest: true }); await turn();
    assert.ok(list.innerHTML.includes('data-entry="12"') && !list.innerHTML.includes('data-entry="9"'));
    show(2); asked[6].answer({ entries: [], more: null, newest: true }); await turn(); assert.match(list.innerHTML, /Nothing recorded yet\./);
    // Not while another tab is in sight; one that could not be read is asked for again when the tab is opened again
    button.classList.toggle('active', false); show(3); assert.equal(asked.length, 7); openTab(); asked[7].refuse('Gone'); await turn();
    assert.match(list.innerHTML, /Gone/); openTab(); assert.equal(asked.length, 9);
});

test('the item window names nothing of a part, and no part names anything of another, as it may not be there', () => {
    const own = text => [...text.matchAll(/^(?:(?:async )?function |(?:let|const|var) |window\.)(\w+)/gm)].map(m => m[1]);
    const names = Object.fromEntries(PARTS.map(key => [key, own(source(`item-${key}`))]));
    assert.ok(PARTS.every(key => names[key].length > 2), JSON.stringify(names));
    for (const reader of ['window', ...PARTS]) {
        const text = reader === 'window' ? ITEM_WINDOW.map(name => source(name.slice(0, -3))).join('') : source(`item-${reader}`);
        for (const key of PARTS.filter(key => key !== reader))
            assert.deepEqual(names[key].filter(name => new RegExp(`\\b${name}\\b`).test(text)), [], `${reader}: names of the part ${key}`);
    }
});

test('a kit that is out: check-in with and without the kits part, the rest only with it, lost not for Staff, and nothing for a Viewer', () => {
    const kit = { itemType: 'Kit', components: [], activeKitCheckouts: [{ id: 5, checkedOutBy: 'Kim <b>', quantity: 1, checkedOutAt: '2026-01-02T10:00:00Z' }] };
    const show = (part, canWrite, canBook = canWrite) => {
        const actions = { dataset: { canWrite, canBook }, innerHTML: '', querySelectorAll: () => [] };
        const page = load(['site.js', 'scan-keys.js', ...ITEM_WINDOW, 'location-card.js', 'parts-card.js', 'unit-card.js', ...part], {}, { 'actions-kit': actions });
        page.fmtUtc = () => 'today';
        page.populateKitView(kit);
        // The parts do their work on the fields that were made, and on no other: a Viewer has none
        const first = page.document.getElementById, bound = new Set();
        page.document.getElementById = id => !/^kit-(?:co-|shortage)/.test(id) ? first(id) : !actions.innerHTML.includes(`id="${id}"`) ? null
            : { ...first(id), addEventListener: () => bound.add(id) };
        page.shownKit = kit;
        vm.runInContext(`_canWrite = ${canWrite === '1'}; _canBook = ${canBook === '1'}; for (const part of itemParts) part.view(shownKit)`, page);
        assert.equal(bound.has('kit-co-by'), actions.innerHTML.includes('kit-co-by'), 'the borrower field suggests names');
        assert.equal(bound.has('kit-co-form'), bound.has('kit-co-by'), 'and Enter books');
        return ['handleKitCheckin(5)', 'handleKitLost(5)', 'id="kit-co-form"', 'Kim &lt;b&gt;', 'Use Edit to add some'].map(text => actions.innerHTML.includes(text));
    };
    assert.deepEqual(show([], '1'), [true, false, false, true, false], 'kits off');
    assert.deepEqual(show(['item-kits.js'], '1'), [true, true, true, true, true], 'kits on');
    assert.deepEqual(show(['item-kits.js'], '0', '1'), [true, false, true, true, true], 'Staff');
    assert.deepEqual(show(['item-kits.js'], '0'), [false, false, false, true, true], 'a Viewer');
});

test('a kit comes back at once unless the server wants a count, which only the kits part can ask for', async () => {
    const checkIn = async (part, enabled) => {
        const page = load(['site.js', ...ITEM_WINDOW, ...part]), asked = [], counted = [], shown = [];
        page.fetch = async url => { asked.push(url.split('/kit/')[1]); return new Response(JSON.stringify({ enabled, mode: 'remain', lines: [{ consumableItemId: 3, name: 'A', allocatedQuantity: 2 }] })); };
        page.navigator = { onLine: true }; page.refreshModal = async () => {}; page.showAlert = (id, text) => shown.push(text); page.counted = counted;
        vm.runInContext("if (kitsPart()) kitsPart().countDialog = (id, mode, lines) => counted.push([id, mode, lines.length].join())", page);
        await page.handleKitCheckin(5); await new Promise(done => setImmediate(done));     // the booking goes on after it
        return [asked, counted, shown];
    };
    const booked = [['reconcile/meta/5', 'checkin'], [], ['Kit checked in.']];
    assert.deepEqual(await checkIn([], false), booked, 'kits off');
    assert.deepEqual(await checkIn([], true), [['reconcile/meta/5'], [], ['This page is out of date. Reload it and try again.']], 'kits on again since the page was loaded: nothing is booked');
    assert.deepEqual(await checkIn(['item-kits.js'], false), booked, 'kits on, nothing to count');
    assert.deepEqual(await checkIn(['item-kits.js'], true), [['reconcile/meta/5'], ['5,remain,1'], []], 'kits on, to be counted');
});

test('the product details are those of the item in the window they are asked for in', () => {
    const page = load(['site.js', ...ITEM_WINDOW, 'scanner-item.js']), byId = keepElements(page);
    let isScanning = true;
    Object.assign(page, { modules: { lookup: true }, currentItem: { metadataBrand: 'scanned' }, bootstrap: { Modal: { getOrCreateInstance: () => ({ show() {} }) } },
        modalEl: { classList: { contains: () => isScanning } } });
    vm.runInContext("_currentItemData = { metadataBrand: 'opened' }", page);
    const brand = () => { page.showMetadataInfo(); return byId('metadata-info-brand').textContent; };
    assert.equal(brand(), 'scanned');
    isScanning = false;
    assert.equal(brand(), 'opened', 'the scan window is closed and still has its item');
});
