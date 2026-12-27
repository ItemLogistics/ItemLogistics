// What the modules put into the view of an item and into its edit window (server/src/modules/<key>/js/item-<key>.ts): kits,
// maintenance, safety data, costs and jobs. The page is a small one (small-dom.mjs), the server is the test. The history is in
// item-window-scripts.test.mjs, the same in a browser in tests/e2e/t-item-modules.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { ITEM_WINDOW, load, run } from './script-page.mjs';
import { fill } from './small-dom.mjs';

const VIEW = `<div id="modal-alert" class="alert d-none"></div><div id="modal-hazard-banner" class="il-note d-none"></div>
    <div id="modal-maintenance-banner" class="il-note d-none"><div id="modal-maintenance-text"></div></div><div id="actions-kit"></div>
    ${['maintenance', 'safety', 'cost', 'jobs'].map(name => `<li id="view-tab-${name}" class="d-none"></li>`).join('')}
    <div id="view-pane-maintenance" data-can-write="1"><dd id="modal-maint-last">-</dd><dd id="modal-maint-next">-</dd><div id="modal-maintenance-actions"></div></div>
    <div id="modal-sds-block" class="d-none"><span id="modal-sds-signal"></span><span id="modal-sds-pictograms"></span></div>
    <div id="sdsInfoModal"><div id="sds-info-body"></div></div>
    <div id="modal-cost-block" class="d-none"><dd id="modal-cost-unit">-</dd><dd id="modal-cost-line">-</dd></div>
    <input id="jobs-filter"><div id="jobs-summary"></div><div id="jobs-list"></div>`;
const EDIT = `<div id="editItemModal" class="show"><input id="edit-name" value="Case"><button id="edit-save-btn"></button></div><div id="edit-alert" class="alert d-none"></div>${['maintenance', 'safety', 'cost'].map(name => `<li id="edit-tab-${name}" class="d-none"></li>`).join('')}
    <div id="edit-kit-block" class="d-none"><input id="edit-kit-search"><div id="edit-kit-dd" class="d-none"></div><div id="edit-kit-members"></div></div>
    <input id="edit-sds-name"><button id="edit-sds-lookup-btn"></button><div id="edit-sds-status"></div><div id="edit-sds-result"></div>
    <span id="edit-cost-currency">$</span><input id="edit-cost-unit"><input id="edit-cost-purchase"><input id="edit-cost-life"><button id="edit-cost-save-btn"></button><span id="edit-cost-status"></span>
    <input id="edit-maint-last"><input id="edit-maint-interval"><input id="edit-maint-unit" value="1"><textarea id="edit-maint-notes"></textarea>
    <div id="edit-maint-next"></div><button id="edit-maint-save-btn"></button><span id="edit-maint-status"></span>`;

const turn = async () => { for (let i = 0; i < 8; i++) await new Promise(setImmediate); };

// The item window with the script of one module, item 5 open in the view and in the edit window. Every request waits for its answer:
// answer(status, body), or an error for a lost connection. later(): the timers that wait are over.
// pause(): so long that the next press is no double click.
function open(key, { modules = {}, item = {} } = {}) {
    const page = load(['site.js', ...ITEM_WINDOW]), asked = [], timers = new Map(), changed = [], windows = []; let last = 0, sent = 0;
    Object.assign(page, { modules: { [key]: true, ...modules }, navigator: { onLine: true }, bound: [], clock: 1000, performance: { now: () => page.clock }, isSure: true, questions: [],
        t: (text, ...values) => text.replace(/\{(\d+)\}/g, (_, i) => values[i]), fmtUtc: (at, how) => `${at}/${how}`,
        fetch: (url, options = {}) => new Promise((done, refuse) => asked.push({ url, method: options.method ?? 'GET', body: options.body && JSON.parse(options.body), done, refuse })),
        setTimeout: (work, ms) => { timers.set(++last, { work, ms }); return last; }, clearTimeout: id => timers.delete(id),
        clientField: (...fields) => page.bound.push(fields), holdScans: (win, alert) => page.bound.push([win.id, alert]), refreshModal: async () => { page.read = (page.read ?? 0) + 1; }, showToast: (text, type) => page.bound.push([text, type]), reloadPage: said => page.bound.push(['page', said]),
        confirm: text => { page.questions.push(text); return page.isSure; },
        bootstrap: { Modal: { getOrCreateInstance: el => ({ show() { windows.push(el.id); }, hide() { el.tell('hidden.bs.modal'); } }) } } });
    fill(page, VIEW + EDIT);
    run(page, `item-${key}.js`);
    const the = text => vm.runInContext(text, page), byId = id => page.document.getElementById(id);
    page.openItem = { id: 5, name: 'Drill', itemType: 'Reusable', quantity: 9, availableQuantity: 4, ...item };
    the('_currentItemId = 5; _editItemId = 5; _currentItemData = openItem; _canBook = _canWrite = true');
    page.itemChanged = id => changed.push(id); the('itemView.changed = id => itemChanged(id)');
    const next = () => { assert.ok(asked[sent], 'a request is on its way'); return asked[sent++]; };
    return { page, the, byId, changed, windows, timers, asked,
        part: the('itemParts[0]'), view: () => the('itemParts[0].view(openItem)'), edit: () => the('itemParts[0].edit(openItem)'),
        async answer(status, body) {
            const request = next();
            if (status instanceof Error) request.refuse(status); else request.done(new Response(typeof body === 'string' || body === undefined ? body : JSON.stringify(body), { status }));
            await turn(); return [request.method, request.url, request.body];
        },
        none: () => assert.equal(asked.length, sent, 'nothing is asked for'),
        pause: () => { page.clock += 1000; },
        later: () => { const all = [...timers.values()]; timers.clear(); for (const { work } of all) work(); return all.map(({ ms }) => ms); },
        type: (id, value) => { byId(id).value = value; byId(id).tell('input'); },
        said: id => byId(id).said, has: (id, name) => byId(id).classList.contains(name), isHidden: id => byId(id).classList.contains('d-none'),
        alert: () => (byId('modal-alert').classList.contains('d-none') ? null : [byId('modal-alert').className, byId('modal-alert').said]),
    };
}
// A day from today on, as the server writes it
const day = by => { const d = new Date(); d.setDate(d.getDate() + by); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const shown = date => new Date(date + 'T00:00:00').toLocaleDateString('en', { year: 'numeric', month: 'short', day: 'numeric' });
const lost = new TypeError('no connection'), NO_NUMBER = ['alert alert-danger', 'Enter the quantity as a whole number.'];

// ── Maintenance ──────────────────────────────────────────────────────────────

test('maintenance: the line above the stock says what is out, overdue or due within 14 days', () => {
    const line = item => { const w = open('maintenance', { item: { itemType: 'Consumable', ...item } }); w.view(); w.none(); return w.isHidden('modal-maintenance-banner') ? null : [w.byId('modal-maintenance-banner').className, w.said('modal-maintenance-text')]; };
    const due = by => ({ nextMaintenanceDue: day(by) }), says = by => `Service is due ${shown(day(by))}.`;
    assert.deepEqual(line(due(-1)), ['il-note il-note-alarm', `Maintenance overdue. Service was due ${shown(day(-1))}.`]);
    assert.deepEqual([line(due(0)), line(due(14))], [0, 14].map(by => ['il-note', `Maintenance due. ${says(by)}`]));
    assert.deepEqual([line(due(15)), line({}), line({ nextMaintenanceDue: null }), line({ nextMaintenanceDue: 'soon' })], [null, null, null, null]);
    assert.deepEqual(line({ ...due(-1), maintenanceOut: true }), ['il-note', 'Out for maintenance. This item is currently being serviced.'], 'what is out comes first');
});

test('maintenance: the tab is there for a reusable item, with the last and the next service', async () => {
    const consumable = open('maintenance', { item: { itemType: 'Consumable' } });
    consumable.view(); consumable.none(); assert.ok(consumable.isHidden('view-tab-maintenance'));
    const days = async (schedule, status = 200) => {
        const w = open('maintenance'); w.view(); assert.ok(!w.isHidden('view-tab-maintenance'));
        assert.deepEqual([w.said('modal-maint-last'), w.said('modal-maint-next')], ['-', '-'], 'until it is read');
        assert.deepEqual(await w.answer(status, { schedule, openVisit: null }), ['GET', '/api/inventory/maintenance/status/5', undefined]);
        return [w.said('modal-maint-last'), w.said('modal-maint-next'), w.byId('modal-maint-next').querySelector('.il-st')?.className ?? null];
    };
    assert.deepEqual(await days(null), ['Never', 'Not scheduled', null]);
    assert.deepEqual(await days({ lastMaintainedDate: '2026-01-02', nextDueDate: day(-3) }), ['Jan 2, 2026', `Overdue ${shown(day(-3))}`, 'il-st il-st-bad']);
    assert.deepEqual(await days({ lastMaintainedDate: null, nextDueDate: day(3) }), ['Never', `Due soon ${shown(day(3))}`, 'il-st il-st-warn']);
    assert.deepEqual(await days({ lastMaintainedDate: null, nextDueDate: day(40) }), ['Never', shown(day(40)), null]);
    assert.deepEqual(await days(null, 404), ['-', '-', null], 'no answer: nothing is said');
    // Another item is open by the time of the answer
    const w = open('maintenance'); w.view(); w.the('_currentItemId = 6'); await w.answer(200, { schedule: null, openVisit: null }); assert.equal(w.said('modal-maint-last'), '-');
});

const visit = { quantity: 2, vendorName: null, outForMaintenanceAt: '2026-03-04' };
test('maintenance: what can be done depends on the role, on what is there and on what is out', async () => {
    const actions = async (openVisit, { item, canWrite = true } = {}) => {
        const w = open('maintenance', { item }); w.byId('view-pane-maintenance').dataset.canWrite = canWrite ? '1' : '0';
        w.view(); await w.answer(200, { schedule: null, openVisit }); return [w.said('modal-maintenance-actions'), w.byId('modal-maintenance-actions').querySelectorAll('button').map(b => b.getAttribute('onclick')).join()];
    };
    assert.deepEqual(await actions(visit), ['Out for maintenance x2 since 2026-03-04/date Return from maintenance', 'handleMaintenanceReturn()']);
    assert.deepEqual(await actions({ ...visit, vendorName: 'A <b> & Co' }, { canWrite: false }), ['Out for maintenance to A <b> & Co x2 since 2026-03-04/date', '']);
    assert.deepEqual(await actions(null, { canWrite: false }), ['This item is not out for maintenance.', '']);
    assert.deepEqual(await actions(null, { item: { availableQuantity: 0 } }), ['No units available to send out for maintenance.', '']);
    const [text, does] = await actions(null); assert.match(text, /^Send Out for Maintenance Vendor \(optional\) Qty Notes Send Out$/); assert.equal(does, 'handleMaintenanceOut()');
});

// Item 5 with the form to send it away
async function toSend() {
    const w = open('maintenance'); w.view(); await w.answer(200, { schedule: null, openVisit: null });
    assert.deepEqual([w.byId('maint-qty').value, w.byId('maint-qty').max], ['1', '4']);
    return { ...w, press: async what => { w.byId('modal-maintenance-actions').querySelector(`button[onclick="${what}()"]`).click(); await turn(); } };
}

test('maintenance: sent out with a vendor, a quantity and a note, and back', async () => {
    const w = await toSend();
    w.page.selectMaintVendor(7, 'Fixers'); w.byId('maint-qty').value = '3'; w.byId('maint-notes').value = '  noisy '; await w.press('handleMaintenanceOut');
    assert.deepEqual(await w.answer(200, {}), ['POST', '/api/inventory/maintenance/out', { itemId: 5, quantity: 3, vendorId: 7, notes: 'noisy' }]);
    assert.deepEqual([w.alert(), w.changed, w.page.read], [['alert alert-success', 'Sent out for maintenance.'], [5], 1]);
    // Shown again: what was the form is a button to bring it back
    w.view(); await w.answer(200, { schedule: null, openVisit: visit }); await w.press('handleMaintenanceReturn');
    assert.deepEqual(await w.answer(400, 'not out'), ['POST', '/api/inventory/maintenance/return', { itemId: 5 }]); assert.deepEqual(w.alert(), ['alert alert-danger', 'not out']);
    w.pause(); w.page.handleMaintenanceReturn(); await turn(); await w.answer(200, {}); assert.deepEqual(w.alert(), ['alert alert-success', 'Returned from maintenance.']);
    // Without a number nothing goes out; the 1 the field begins with is one, here without a vendor
    const plain = await toSend();
    for (const wrong of ['', '0', '1.5', '-1']) { plain.byId('maint-qty').value = wrong; await plain.press('handleMaintenanceOut'); plain.none(); assert.deepEqual(plain.alert(), NO_NUMBER); plain.pause(); }
    plain.byId('maint-qty').value = '1'; await plain.press('handleMaintenanceOut');
    assert.deepEqual((await plain.answer(lost))[2], { itemId: 5, quantity: 1, vendorId: null, notes: '' }); assert.equal(plain.alert()[0], 'alert alert-danger');
});

test('maintenance: what is typed stays when the item is read again, but not when it went out', async () => {
    const w = await toSend(); w.byId('maint-notes').value = 'noisy';
    w.view(); assert.equal(w.byId('maint-notes').value, 'noisy'); await w.answer(200, { schedule: null, openVisit: null }); assert.equal(w.byId('maint-notes').value, 'noisy');
    w.page.openItem.maintenanceOut = true; w.view(); assert.equal(w.said('modal-maintenance-actions'), ''); await w.answer(200, { schedule: null, openVisit: visit }); assert.match(w.said('modal-maintenance-actions'), /^Out for maintenance/);
});

test('maintenance: the vendors for what is typed, with a way to create one', async () => {
    const w = await toSend(), list = () => (w.isHidden('maint-vendor-dd') ? null : w.byId('maint-vendor-dd').children.map(row => row.said));
    w.type('maint-vendor-input', ' f'); w.type('maint-vendor-input', ' fi '); assert.deepEqual(w.later(), [200], 'one search for both'); assert.equal(list(), null);
    assert.deepEqual(await w.answer(200, [{ id: 7, name: `Fi "O'Neil" <b>`, phone: '0815 <i>' }, { id: 8, name: 'Fi 2', phone: null }]), ['GET', '/api/vendors/search?q=fi', undefined]);
    assert.deepEqual(list(), [`Fi "O'Neil" <b>0815 <i>`, 'Fi 2', 'Create "fi"']);
    w.byId('maint-vendor-dd').children[0].tell('mousedown');
    assert.deepEqual([w.byId('maint-vendor-id').value, w.byId('maint-vendor-input').value, list()], ['7', `Fi "O'Neil" <b>`, null]);
    // Typed on: nobody is chosen any more. Of two answers only that for the last text counts, and none for an empty field
    w.type('maint-vendor-input', 'a&b'); assert.equal(w.byId('maint-vendor-id').value, ''); w.later(); w.type('maint-vendor-input', 'a&b c'); w.later();
    assert.equal((await w.answer(200, []))[1], '/api/vendors/search?q=a%26b'); assert.equal(list(), null); await w.answer(200, []); assert.deepEqual(list(), ['Create "a&b c"']);
    w.type('maint-vendor-input', 'x'); w.later(); w.type('maint-vendor-input', '  '); assert.deepEqual([w.later(), list()], [[], null]); await w.answer(200, []); assert.equal(list(), null);
    // The search failed: no list
    w.page.document.getElementById('maint-vendor-dd').classList.remove('d-none'); w.type('maint-vendor-input', 'y'); w.later(); await w.answer(lost); assert.equal(list(), null);
});

test('maintenance: a vendor is created from the list; one that is only typed is refused', async () => {
    const w = await toSend(), type = async name => { w.type('maint-vendor-input', name); w.later(); await w.answer(200, []); };
    await type('New & Co'); w.byId('maint-vendor-dd').children[0].tell('mousedown'); assert.ok(w.isHidden('maint-vendor-dd'));
    assert.deepEqual(await w.answer(200, { id: 9, name: 'New & Co' }), ['POST', '/api/vendors/quick-create', { name: 'New & Co' }]); assert.deepEqual([w.byId('maint-vendor-id').value, w.byId('maint-vendor-input').value], ['9', 'New & Co']);
    // Refused by the server, or typed on until the answer
    await type('Other'); w.byId('maint-vendor-dd').children[0].tell('mousedown'); await w.answer(403, 'no'); assert.deepEqual([w.alert(), w.byId('maint-vendor-input').value], [['alert alert-danger', 'You do not have permission to do that.'], 'Other']);
    await type('Third'); w.byId('maint-vendor-dd').children[0].tell('mousedown'); w.type('maint-vendor-input', 'Third time'); await w.answer(200, { id: 10, name: 'Third' }); assert.deepEqual([w.byId('maint-vendor-id').value, w.byId('maint-vendor-input').value], ['', 'Third time']);
    w.timers.clear(); await w.press('handleMaintenanceOut'); w.none();
    assert.deepEqual(w.alert(), ['alert alert-danger', 'This vendor is not chosen yet. Choose or create it in the list, or leave the field empty. Nothing was booked.']); assert.deepEqual([w.page.document.activeElement.id, w.later()], ['maint-vendor-input', [200]], 'and looked for again');
});

test('maintenance: the schedule in the edit window, and the day it gives', async () => {
    const w = open('maintenance'), fields = () => ['last', 'interval', 'unit', 'notes'].map(name => w.byId(`edit-maint-${name}`).value);
    w.byId('edit-maint-notes').value = 'of the item before'; w.edit(); assert.ok(!w.isHidden('edit-tab-maintenance')); assert.deepEqual(fields(), ['', '', '1', '']);
    assert.equal((await w.answer(200, { schedule: { lastMaintainedDate: '2026-01-31T00:00:00', intervalValue: 10, intervalUnit: 0, notes: 'oil' } }))[1], '/api/inventory/maintenance/status/5');
    assert.deepEqual([fields(), w.said('edit-maint-next')], [['2026-01-31', '10', '0', 'oil'], 'Next due: Feb 10, 2026']);
    const next = (last, interval, unit) => { Object.entries({ last, interval, unit }).forEach(([name, value]) => { w.byId(`edit-maint-${name}`).value = value; }); w.page.updateEditMaintNext(); return w.said('edit-maint-next'); };
    assert.deepEqual([next('2026-01-15', '2', '1'), next('2026-01-15', '3', '2')], ['Next due: Mar 15, 2026', 'Next due: Jan 15, 2029']);
    assert.deepEqual([next('', '2', '1'), next('2026-01-15', '0', '1'), next('2026-01-15', '', '1'), next('soon', '2', '1')], ['', '', '', '']);
    w.edit(); await w.answer(200, { schedule: { lastMaintainedDate: null, intervalValue: 0, intervalUnit: 2, notes: null } }); assert.deepEqual([fields(), w.said('edit-maint-next')], [['', '', '2', ''], '']);
    w.edit(); await w.answer(200, { schedule: null }); assert.deepEqual(fields(), ['', '', '1', '']);
    const consumable = open('maintenance', { item: { itemType: 'Consumable' } }); consumable.edit(); consumable.none(); assert.ok(consumable.isHidden('edit-tab-maintenance'));
});

test('maintenance: the schedule is saved, or it says why not', async () => {
    const w = open('maintenance'), save = async (...answer) => { w.page.saveMaintenance(); assert.ok(w.byId('edit-maint-save-btn').disabled && w.said('edit-maint-status') === ''); const sent = await w.answer(...answer); assert.ok(!w.byId('edit-maint-save-btn').disabled); return [sent, w.said('edit-maint-status'), w.byId('edit-maint-status').firstChild.className]; };
    Object.entries({ last: '2026-01-15', interval: '2', unit: '0', notes: ' oil ' }).forEach(([name, value]) => { w.byId(`edit-maint-${name}`).value = value; });
    assert.deepEqual(await save(200, {}), [['POST', '/api/inventory/maintenance/schedule', { itemId: 5, lastMaintainedDate: '2026-01-15', intervalValue: 2, intervalUnit: 0, notes: 'oil' }], 'Saved.', 'text-success']);
    assert.deepEqual([w.changed, w.said('edit-maint-next')], [[5], 'Next due: Jan 17, 2026']);
    ['last', 'interval', 'notes'].forEach(name => { w.byId(`edit-maint-${name}`).value = ''; });
    assert.deepEqual(await save(403), [['POST', '/api/inventory/maintenance/schedule', { itemId: 5, lastMaintainedDate: null, intervalValue: 0, intervalUnit: 0, notes: null }], 'You do not have permission to do that.', 'text-danger']); assert.deepEqual(w.changed, [5]);
});

// ── Kits ─────────────────────────────────────────────────────────────────────

const kit = { itemType: 'Kit', name: 'Case' };
// The kit with its form, as the item window draws it
function openKit(modules) {
    const w = open('kits', { modules, item: kit }); w.byId('actions-kit').innerHTML = w.part.checkOutPanel(); w.view();
    return { ...w, send: async () => { w.byId('kit-co-form').tell('submit'); await turn(); }, shortage: () => (w.isHidden('kit-shortage') ? null : [w.has('kit-shortage', 'il-note-alarm'), w.said('kit-shortage')]) };
}

test('kits: the form to hand one out, with a job number only while jobs is on', () => {
    for (const jobs of [true, false]) {
        const w = openKit({ jobs }), form = w.byId('kit-co-form');
        assert.deepEqual([!!w.byId('kit-co-job'), form.querySelectorAll('[data-step]').map(b => b.dataset.step), w.byId('kit-co-qty').value], [jobs, ['-1', '1'], '1']);
        assert.deepEqual(w.page.bound[0].slice(0, 3).map(el => el.id), ['kit-co-by', 'kit-co-client-id', 'kit-co-dd'], 'the borrower field suggests names');
    }
    const viewer = open('kits', { item: kit }); viewer.the('_canBook = false'); viewer.view(); const tool = open('kits'); tool.view(); assert.deepEqual([...viewer.page.bound, ...tool.page.bound], []);
    assert.match(viewer.part.lostButton({ id: 12 }), /onclick="handleKitLost\(12\)">Mark Lost</);
});

test('kits: handed out to somebody', async () => {
    const w = openKit({ jobs: true });
    await w.send(); w.none(); assert.deepEqual([w.alert(), w.page.document.activeElement.id], [['alert alert-warning', 'Enter a borrower name first.'], 'kit-co-by']);
    w.pause(); Object.entries({ by: ' Sam ', 'client-id': '3', qty: '2', job: ' J-1 ' }).forEach(([name, value]) => { w.byId(`kit-co-${name}`).value = value; }); await w.send();
    assert.deepEqual(await w.answer(200, { completed: true, needsConfirmation: false }), ['POST', '/api/inventory/kit/checkout', { quantity: 2, checkedOutBy: 'Sam', clientId: 3, jobNumber: 'J-1', kitId: 5 }]);
    assert.deepEqual([w.alert(), w.changed, ['by', 'client-id', 'job', 'qty'].map(name => w.byId(`kit-co-${name}`).value)], [['alert alert-success', 'Kit checked out.'], [5], ['', '', '', '1']]);
    w.pause(); w.byId('kit-co-by').value = 'Kim';
    for (const wrong of ['', '0', '1.5', '-1']) { w.byId('kit-co-qty').value = wrong; await w.send(); w.none(); assert.deepEqual(w.alert(), NO_NUMBER); w.pause(); }
    w.byId('kit-co-qty').value = '1'; await w.send(); assert.deepEqual((await w.answer(400, { error: 'x' }))[2], { quantity: 1, checkedOutBy: 'Kim', clientId: null, jobNumber: '', kitId: 5 }); assert.equal(w.alert()[0], 'alert alert-danger');
});

test('kits: what is short is named; it goes out with what is there only where that is allowed and somebody says so', async () => {
    const shortages = [{ name: 'Tape <b>', required: 4, available: 1 }, { name: 'Saw', required: 1, available: 0 }], names = 'Some items are short Tape <b>: need 4, 1 available Saw: need 1, 0 available';
    const w = openKit(), send = async allowPartial => { w.pause(); w.byId('kit-co-by').value = 'Sam'; await w.send(); assert.equal(w.shortage(), null); return w.answer(200, { needsConfirmation: true, allowPartial, shortages }); };
    await send(false); assert.deepEqual([w.shortage(), w.byId('kit-shortage').querySelectorAll('button').length, w.changed], [[true, `${names} This kit must be complete to proceed.`], 0, []]);
    await send(true); assert.deepEqual(w.shortage(), [false, `${names} Proceed with available Cancel`]);
    w.byId('kit-partial-no').click(); assert.equal(w.shortage(), null); w.none();
    await send(true); w.pause(); w.byId('kit-partial-go').click(); await turn(); assert.equal(w.shortage(), null);
    assert.deepEqual((await w.answer(200, { needsConfirmation: false }))[2], { quantity: 1, checkedOutBy: 'Sam', clientId: null, jobNumber: '', kitId: 5, allowPartialFallback: true });
    assert.deepEqual([w.alert(), w.byId('kit-co-by').value], [['alert alert-success', 'Kit checked out.'], '']);
    // Another item is open by the time of the answer: there is no place to ask
    w.pause(); w.byId('kit-co-by').value = 'Sam'; await w.send(); w.the('_currentItemId = 6'); await w.answer(200, { needsConfirmation: true, allowPartial: true, shortages }); assert.equal(w.shortage(), null); assert.deepEqual(w.page.bound.at(-1), ['Case: Some items are short', 'danger']);
});

test('kits: lost only after a yes', async () => {
    const w = open('kits', { item: kit }); w.page.isSure = false; w.page.handleKitLost(12); w.none(); assert.deepEqual(w.page.questions, ['Mark this item as lost?']);
    w.page.isSure = true; w.page.handleKitLost(12); assert.deepEqual(await w.answer(200, {}), ['POST', '/api/inventory/kit/lost', { kitCheckoutId: 12 }]); assert.deepEqual(w.alert(), ['alert alert-success', 'Kit marked as lost.']);
});

const lines = [{ consumableItemId: 3, name: 'Tape <b>', allocatedQuantity: 4 }, { consumableItemId: 4, name: 'Glue', allocatedQuantity: 1 }];
test('kits: the count of what was used, or of what came back, when a kit is checked in', async () => {
    const count = (mode, modules) => {
        const w = open('kits', { modules, item: kit }); w.page.count = lines; w.the(`itemParts[0].countDialog(12, '${mode}', count)`);
        const win = w.byId('kit-recon-modal'), rows = win.querySelectorAll('.kit-recon-input').map(field => field.parentNode);
        return { ...w, win, press: (row, way, times = 1) => { for (let i = 0; i < times; i++) rows[row].querySelectorAll('button')[way > 0 ? 1 : 0].click(); return rows[row].querySelector('input').value; }, fields: rows.map(row => row.querySelector('input')) };
    };
    const w = count('used'); assert.deepEqual([w.windows, w.page.bound], [['kit-recon-modal'], [['kit-recon-modal', 'kit-recon-alert']]]);
    assert.match(w.win.said, /^How many did you use\? Tape <b> 4 went out − \+ Glue 1 went out − \+ Skip for now Confirm & check in$/);
    assert.deepEqual([w.press(0, 1), w.press(0, 1, 9), w.press(0, -1), w.press(1, -1)], ['1', '4', '3', '0'], 'no more than went out, no less than none');
    w.fields[1].value = '7'; w.byId('kit-recon-confirm').click(); await turn();
    assert.deepEqual(await w.answer(200, {}), ['POST', '/api/inventory/kit/checkin', { kitCheckoutId: 12, usage: [{ consumableItemId: 3, usedQuantity: 3 }, { consumableItemId: 4, usedQuantity: 1 }] }]); assert.equal(w.byId('kit-recon-modal'), null, 'the window is gone');
    const back = count('remain'); assert.match(back.win.said, /^How many came back unused\?/); back.press(0, 1);
    for (const wrong of ['', '1.5', '-2']) { back.fields[1].value = wrong; back.byId('kit-recon-confirm').click(); await turn(); back.none(); assert.equal(back.said('kit-recon-alert'), NO_NUMBER[1]); }
    back.fields[1].value = '0'; back.byId('kit-recon-confirm').click(); await turn(); assert.deepEqual((await back.answer(200, {}))[2].usage, [{ consumableItemId: 3, usedQuantity: 3 }, { consumableItemId: 4, usedQuantity: 1 }]);
    const skipped = count('used'); skipped.byId('kit-recon-skip').click(); await turn(); assert.deepEqual((await skipped.answer(200, {}))[2], { kitCheckoutId: 12 });
    // Opened twice there is one window; without the reports nothing can wait for its count
    const twice = count('used', { reports: false }); twice.the('itemParts[0].countDialog(13, "used", count)'); assert.deepEqual([twice.page.body.querySelectorAll('#kit-recon-modal').length, twice.byId('kit-recon-skip')], [1, null]);
});

test('kits: what is in a kit, in the edit window', async () => {
    const tool = open('kits'); tool.edit(); assert.ok(tool.isHidden('edit-kit-block'));
    const w = open('kits', { item: { ...kit, components: [] } }), rows = () => w.byId('edit-kit-members').children.map(row => [row.said, row.querySelector('input')?.value]);
    w.byId('edit-kit-search').value = 'left'; w.edit(); assert.deepEqual([w.isHidden('edit-kit-block'), w.byId('edit-kit-search').value, rows()], [false, '', [['No items yet. Search above to add some.', undefined]]]);
    const tape = { componentItemId: 3, name: 'Tape <b>', itemType: 'Consumable', perKitQuantity: 4 }, saw = { componentItemId: 4, name: 'Saw', itemType: 'Reusable', perKitQuantity: 1 };
    w.page.openItem.components = [tape, saw]; w.edit(); assert.deepEqual(rows(), [['Tape <b> Consumable per kit', '4'], ['Saw Reusable per kit', '1']]);
    const [input, remove] = ['input', 'button'].map(tag => w.byId('edit-kit-members').children[0].querySelector(tag));
    input.value = '6'; input.tell('change'); assert.deepEqual(await w.answer(200, {}), ['POST', '/api/inventory/kit/quantity', { kitId: 5, componentItemId: 3, quantity: 6 }]);
    assert.deepEqual(await w.answer(200, { components: [{ ...tape, perKitQuantity: 6 }] }), ['GET', '/api/inventory/kit/5/components', undefined]); assert.deepEqual(rows(), [['Tape <b> Consumable per kit', '6']]);
    for (const wrong of ['0', '', '-3', '1.5']) { w.page.changeKitMemberQty(3, wrong); w.none(); assert.equal(w.said('edit-alert'), NO_NUMBER[1]); }
    // Refused: it says why, and what is in the kit now is shown; without an answer to that the list stays
    remove.click(); assert.deepEqual(await w.answer(403), ['POST', '/api/inventory/kit/unlink', { kitId: 5, componentItemId: 3 }]); assert.match(w.said('edit-alert'), /^You do not have permission/);
    await w.answer(lost); assert.deepEqual(rows(), [['Tape <b> Consumable per kit', '6']]);
});

// Save in the edit window of a kit with two items. The form itself is in item-window-scripts.test.mjs: what is in it when it is read is its name here
const saving = () => {
    const tape = { componentItemId: 3, name: 'Tape', itemType: 'Consumable', perKitQuantity: 2 }, saw = { componentItemId: 4, name: 'Saw', itemType: 'Reusable', perKitQuantity: 1 };
    const w = open('kits', { item: { ...kit, components: [tape, saw] } }); w.edit(); w.the("_editReady = true; _editModal = { hide() {} }; editedValues = id => ({ id, name: document.getElementById('edit-name').value })");
    const fields = () => w.byId('edit-kit-members').querySelectorAll('input');
    return { ...w, saw, tape, fields, save: async () => { w.the('void saveEditItem()'); await turn(); }, type: (i, value) => { fields()[i].value = value; fields()[i].tell('change'); }, values: () => fields().map(field => field.value) };
};
const EDITED = ['POST', '/api/inventory/edit', { id: 5, name: 'Case' }], sends = (id, quantity) => ['POST', '/api/inventory/kit/quantity', { kitId: 5, componentItemId: id, quantity }];
test('kits: Save waits until every quantity in the kit is one, also when the items are shown again', async () => {
    const w = saving(); w.type(0, '2.5'); w.none(); w.type(1, '3'); await w.save();
    assert.deepEqual(await w.answer(200, {}), sends(4, 3)); await w.answer(200, { components: [w.tape, { ...w.saw, perKitQuantity: 3 }] });
    assert.deepEqual(w.values(), ['2.5', '3'], 'what was typed stays'); w.none(); assert.equal(w.said('edit-alert'), NO_NUMBER[1]); await w.save(); w.none();
    w.type(0, '4'); await w.save(); await w.answer(200, {}); await w.answer(200, { components: [{ ...w.tape, perKitQuantity: 4 }, w.saw] }); assert.deepEqual(w.values(), ['4', '1']);
    assert.deepEqual(await w.answer(200, {}), EDITED);
});
test('kits: a quantity that is typed and not stored stays in its field, and Save sends it: after a refusal, a lost connection and before the cursor leaves it', async () => {
    const w = saving(), all = quantity => ({ components: [{ ...w.tape, perKitQuantity: quantity }, w.saw] }), first = w.fields()[0];
    w.type(0, '9'); await w.answer(400, { error: 'Too many.' }); await w.answer(200, all(2)); assert.deepEqual(w.values(), ['9', '1']);
    for (let i = 0; i < 2; i++) { w.byId('edit-alert').textContent = ''; await w.save(); await w.save(); assert.deepEqual(await w.answer(400, { error: 'Too many.' }), sends(3, 9)); await w.answer(200, all(2)); w.none(); assert.equal(w.said('edit-alert'), 'Too many.'); }
    w.type(0, '4'); await w.answer(lost); await w.answer(lost); assert.equal(first, w.fields()[0], 'the field stays, and the cursor in it'); assert.deepEqual(w.values(), ['4', '1']);
    await w.save(); assert.deepEqual(await w.answer(200, {}), sends(3, 4)); await w.answer(200, all(4)); assert.deepEqual(await w.answer(200, {}), EDITED);
    // Typed, but the browser has not said so yet, when the answer for the other item comes
    const other = saving(); other.type(1, '3'); other.fields()[0].value = '30'; await other.answer(200, {}); await other.answer(200, { components: [other.tape, { ...other.saw, perKitQuantity: 3 }] }); assert.deepEqual(other.values(), ['30', '3']);
    await other.save(); assert.deepEqual(await other.answer(200, {}), sends(3, 30));
    // Back to the number from before while the change is on its way, still with the cursor in the field
    const back = saving(), four = { components: [{ ...back.tape, perKitQuantity: 4 }, back.saw] }; back.type(0, '4'); back.fields()[0].value = '2'; await back.answer(200, {}); await back.answer(200, four); assert.deepEqual(back.values(), ['2', '1']);
    back.fields()[0].tell('change'); await back.answer(lost); await back.answer(200, four); assert.deepEqual([back.values()[0], back.isHidden('edit-alert')], ['2', false]); await back.save(); assert.deepEqual(await back.answer(200, {}), sends(3, 2));
});
test('kits: Save waits for a change that begins while it waits, and a refusal counts only for what is still in the field', async () => {
    const w = saving(); w.type(0, '3'); await w.save(); w.type(1, '9'); await w.answer(200, {}); await w.answer(400, { error: 'Too many.' }); await w.answer(200, { components: [{ ...w.tape, perKitQuantity: 3 }, w.saw] }); await w.answer(200, { components: [{ ...w.tape, perKitQuantity: 3 }, w.saw] });
    w.none(); assert.deepEqual([w.said('edit-alert'), w.values()], ['Too many.', ['3', '9']]);
    const late = saving(), now = { components: [{ ...late.tape, perKitQuantity: 4 }, late.saw] }; late.type(0, '5000'); late.type(0, '4'); await late.save(); await late.answer(400, { error: 'Too many.' }); await late.answer(200, {}); await late.answer(200, now); await late.answer(200, now);
    assert.deepEqual([await late.answer(200, {}), late.isHidden('edit-alert')], [EDITED, true]);
});
test('kits: Save that waits takes the form of its own item, and says so when another one is in it now', async () => {
    for (const status of [200, 400]) {
        const w = saving(), typed = []; w.the('itemParts').push({ module: 'units', beforeSave: async () => typed.push(w.the('_editItemId')) });
        w.type(0, '3'); await w.save(); w.the("_editOpening++; _editItemId = 6; document.getElementById('edit-name').value = 'Other'"); await w.answer(status, status === 200 ? {} : { error: 'Too many.' }); await w.answer(200, { components: [] }); w.none();
        assert.deepEqual([typed, w.values()], [[], ['3', '1']], 'neither the form nor the other parts of the item that is shown now'); const notes = w.page.bound.filter(([, type]) => type === 'danger').map(([said]) => said);
        assert.deepEqual(notes, [...status === 400 ? ['Case: Too many.'] : [], 'Case: Save failed.']);
    }
    // Only closed: the form still has the item, and it is saved; nothing opens again later
    const w = saving(); w.type(0, '3'); await w.save(); w.byId('editItemModal').classList.remove('show'); await w.answer(200, {}); await w.answer(200, { components: [{ ...w.tape, perKitQuantity: 3 }, w.saw] }); assert.deepEqual(await w.answer(200, {}), EDITED);
    assert.deepEqual(w.page.bound, [['page', 'Changes saved.']], 'the list is loaded again'); w.byId('editItemModal').tell('hidden.bs.modal'); assert.deepEqual(w.windows, []); w.none();
    const gone = saving(); gone.type(0, '9'); gone.byId('editItemModal').classList.remove('show'); await gone.answer(400, { error: 'Too many.' }); assert.deepEqual([gone.page.bound.at(-1), gone.isHidden('edit-alert')], [['Case: Too many.', 'danger'], true]);
});

test('kits: the search for something to put into the kit', async () => {
    const w = open('kits', { item: { ...kit, components: [] } }), found = () => (w.isHidden('edit-kit-dd') ? null : w.byId('edit-kit-dd').children.map(row => row.said)); w.edit();
    const search = async (text, ...answer) => { w.byId('edit-kit-search').value = text; w.page.onKitSearchInput(); assert.deepEqual(w.later(), [200]); return w.answer(...answer); };
    w.byId('edit-kit-search').value = ' t '; w.page.onKitSearchInput(); assert.deepEqual(w.later(), []);
    const all = [{ id: 3, name: 'Tape <b>', sku: 'T&<i>1', itemType: 0 }, { id: 5, name: 'This one', itemType: 1 }, { id: 6, name: 'Other kit', itemType: 2 }, { id: 7, name: 'Saw', sku: null, itemType: 1 }];
    assert.deepEqual(await search('t&a ', 200, all), ['GET', '/api/inventory/search?q=t%26a', undefined]); assert.deepEqual(found(), ['Tape <b> T&<i>1', 'Saw'], 'no kit, and not itself');
    const row = w.byId('edit-kit-dd').children[1]; row.tell('mouseover'); assert.ok(row.classList.contains('bg-body-secondary')); row.tell('mouseout'); assert.ok(!row.classList.contains('bg-body-secondary'));
    row.tell('mousedown'); assert.deepEqual([found(), w.byId('edit-kit-search').value], [null, '']); assert.deepEqual(await w.answer(200, {}), ['POST', '/api/inventory/kit/link', { kitId: 5, componentItemId: 7, quantity: 1 }]);
    await w.answer(200, { components: [{ componentItemId: 7, name: 'Saw', itemType: 1, perKitQuantity: 1 }] }); assert.equal(w.byId('edit-kit-members').children[0].said, 'Saw Reusable per kit');
    await search('ta', 200, all); await search('tb', 200, [all[2]]); assert.equal(found(), null); await search('ta', 200, all); await search('tc', lost); assert.equal(found(), null);
});

// ── Safety data ──────────────────────────────────────────────────────────────

const acetone = { chemicalName: 'Acetone <b>', signalWord: 'Danger', casNumber: '67-64-1', pictograms: 'Flammable; Irritant', hazardStatements: 'H225 <i>\nH319', precautionaryStatements: 'P210\nP233', sdsUrl: 'https://pubchem.example/180?a="b"' };
const water = { chemicalName: 'Water', signalWord: null, casNumber: null, pictograms: null, hazardStatements: null, precautionaryStatements: null, sdsUrl: null };

test('safety data: a sheet shows what it has, and nothing for the rest', () => {
    const w = open('sds'), card = sheet => { w.byId('sds-info-body').innerHTML = w.page.sdsCardHtml(sheet); return w.byId('sds-info-body').children[0]; };
    const full = card(acetone); assert.equal(full.said, 'DangerAcetone <b> CAS: 67-64-1 Pictograms: Flammable; Irritant Hazards: H225 <i> H319 Precautions: P210 P233 Open in PubChem');
    assert.deepEqual([full.querySelector('.badge').className, full.querySelector('a').getAttribute('href'), full.querySelector('a').getAttribute('target'), full.querySelectorAll('br').length], ['badge bg-danger me-2', acetone.sdsUrl, '_blank', 4]);
    assert.equal(card({ ...acetone, signalWord: 'Warning' }).querySelector('.badge').className, 'badge bg-warning text-dark me-2');
    assert.deepEqual([card(water).said, card(water).querySelectorAll('a, .badge, br, .small').length], ['Water', 0]);
});

test('safety data: the tab and the line above the stock are there only for an item with a sheet', async () => {
    const show = async (sheets, status = 200) => { const w = open('sds'); w.view(); assert.ok(w.isHidden('view-tab-safety') && w.isHidden('modal-hazard-banner')); assert.deepEqual(await w.answer(status, sheets), ['GET', '/api/sds/item/5', undefined]); return w; };
    const seen = w => ['view-tab-safety', 'modal-sds-block', 'modal-hazard-banner'].map(id => !w.isHidden(id));
    let w = await show([water, acetone]); assert.deepEqual([seen(w), w.said('modal-hazard-banner'), w.said('modal-sds-signal')], [[true, true, true], 'Danger', 'Danger']);
    assert.deepEqual([w.byId('modal-sds-pictograms').children.length, w.byId('modal-hazard-banner').querySelectorAll('img').length], [2, 2]);
    w.page.viewSds(); assert.deepEqual([w.windows, w.byId('sds-info-body').children.length], [['sdsInfoModal'], 2]);
    w = await show([{ ...water, signalWord: 'Warning' }]); assert.deepEqual([seen(w), w.said('modal-hazard-banner'), w.byId('modal-hazard-banner').querySelectorAll('i').length], [[true, true, true], 'Warning', 1]);
    assert.deepEqual(seen(await show([water])), [true, true, false], 'nothing to warn of');
    for (const none of [await show([]), await show({}, 404)]) { assert.deepEqual(seen(none), [false, false, false]); none.page.viewSds(); assert.equal(none.said('sds-info-body'), 'No safety data attached.'); }
    w = open('sds'); w.view(); await w.answer(lost); assert.deepEqual(seen(w), [false, false, false]);
    w = open('sds'); w.view(); w.the('_currentItemId = 6'); await w.answer(200, [acetone]); assert.deepEqual(seen(w), [false, false, false], 'another item is open by now');
});

test('safety data: looked up by a name in the edit window, with the names that are near', async () => {
    const w = open('sds'), look = async (name, ...answer) => { if (name !== null) w.byId('edit-sds-name').value = name; w.page.lookupSds(); assert.ok(w.byId('edit-sds-lookup-btn').disabled); assert.match(w.said('edit-sds-status'), /^Searching PubChem/); const sent = await w.answer(...answer); assert.ok(!w.byId('edit-sds-lookup-btn').disabled); return sent; };
    const says = () => [w.byId('edit-sds-status').firstChild.className, w.said('edit-sds-status')], sheets = () => w.byId('edit-sds-result').children.map(card => card.said);
    w.edit(); assert.deepEqual([w.isHidden('edit-tab-safety'), w.byId('edit-sds-name').value, sheets()], [false, 'Drill', []]); await w.answer(200, []); assert.deepEqual(sheets(), ['No SDS attached yet.']);
    w.byId('edit-sds-name').value = '  '; w.page.lookupSds(); w.none(); assert.deepEqual(says(), ['text-danger', 'Enter a chemical name first.']);
    assert.deepEqual(await look(' water & ice ', 200, { success: true, sheets: [water] }), ['POST', '/api/sds/lookup?itemId=5&name=water%20%26%20ice', undefined]); assert.deepEqual([says(), sheets()], [['text-success', 'Safety data attached.'], ['Water']]);
    // Nothing found: the names that are near, one of which is taken with a press, or a hint; the sheet that is there stays
    await look('wat', 200, { success: false, error: 'No exact <match>.', suggestions: ['water "D2O"', 'watt'] }); assert.deepEqual([says(), sheets()], [['text-warning', 'No exact <match>. Did you mean: water "D2O" watt'], ['Water']]);
    w.byId('edit-sds-status').querySelector('button').click(); assert.equal(w.byId('edit-sds-name').value, 'water "D2O"'); assert.equal((await w.answer(200, { success: false, suggestions: [] }))[1], '/api/sds/lookup?itemId=5&name=water%20%22D2O%22');
    assert.match(says()[1], /^No data found\. Try a chemical name/);
    for (const error of ['This source is switched off.', 'Lookup failed: no connection.']) { await look(null, 200, { success: false, error, suggestions: [] }); assert.deepEqual(says(), ['text-warning', error], 'the name was not the problem'); }
    await look(null, 500); assert.deepEqual(says(), ['text-danger', 'Lookup failed.']); await look(null, lost); assert.deepEqual([says(), sheets()], [['text-danger', 'Network error.'], ['Water']]);
});

// ── Costs ────────────────────────────────────────────────────────────────────

test('costs: the tab is there for an item with a cost, with that of all pieces', async () => {
    const show = async (cost, { status = 200, item, currency } = {}) => { const w = open('cost', { item }); w.page.costCurrency = currency; w.view(); assert.ok(w.isHidden('view-tab-cost')); assert.deepEqual(await w.answer(status, cost), ['GET', '/api/cost/item/5', undefined]); return w.isHidden('view-tab-cost') || w.isHidden('modal-cost-block') ? null : [w.said('modal-cost-unit'), w.said('modal-cost-line')]; };
    assert.deepEqual(await show({ unitCost: 1234.5 }), ['$1,234.50', '$11,110.50']); assert.deepEqual(await show({ unitCost: 0.125 }, { currency: 'CHF ', item: { quantity: 0 } }), ['CHF 0.13', 'CHF 0.00']); assert.deepEqual(await show({ unitCost: 0 }), ['$0.00', '$0.00']);
    assert.deepEqual([await show({ unitCost: null }), await show(null), await show(undefined), await show({}, { status: 404 })], [null, null, null, null]);
    const w = open('cost'); w.view(); w.the('_currentItemId = 6'); await w.answer(200, { unitCost: 1 }); assert.ok(w.isHidden('view-tab-cost'), 'another item is open by now');
});

test('costs: in the edit window, saved with a price only', async () => {
    const w = open('cost'), fields = () => ['unit', 'purchase', 'life'].map(name => w.byId(`edit-cost-${name}`).value), set = (...values) => ['unit', 'purchase', 'life'].forEach((name, i) => { w.byId(`edit-cost-${name}`).value = values[i]; });
    w.page.costCurrency = '€'; set('1', '2', '3'); w.byId('edit-cost-status').innerHTML = 'before'; w.edit(); assert.deepEqual([w.isHidden('edit-tab-cost'), w.said('edit-cost-currency'), fields(), w.said('edit-cost-status')], [false, '€', ['', '', ''], '']);
    await w.answer(200, { unitCost: 12.5, purchaseDate: '2026-02-03', usefulLifeMonths: 24 }); assert.deepEqual(fields(), ['12.5', '2026-02-03', '24']);
    w.edit(); await w.answer(200, { unitCost: 0, purchaseDate: null, usefulLifeMonths: null }); assert.deepEqual(fields(), ['0', '', '']); w.edit(); await w.answer(200, null); assert.deepEqual(fields(), ['', '', '']);
    const says = () => [w.byId('edit-cost-status').firstChild.className, w.said('edit-cost-status')];
    for (const wrong of ['', '-1', 'x', '1,234', '1,234.50', '1e3']) { w.byId('edit-cost-status').innerHTML = ''; set(wrong, '', ''); w.page.saveCost(); w.none(); assert.deepEqual(says(), ['text-danger', 'Enter the unit cost as a number without thousands separators, such as 1234.50.']); }
    const save = async (...answer) => { w.page.saveCost(); assert.ok(w.byId('edit-cost-save-btn').disabled && w.said('edit-cost-status') === ''); const sent = await w.answer(...answer); assert.ok(!w.byId('edit-cost-save-btn').disabled); return [sent, ...says()]; };
    set('3.75', '2026-05-06', '12'); assert.deepEqual(await save(200, {}), [['POST', '/api/cost/item/5', { unitCost: 3.75, purchaseDate: '2026-05-06', usefulLifeMonths: 12 }], 'text-success', 'Saved.']);
    set('0', '', ''); assert.deepEqual(await save(500), [['POST', '/api/cost/item/5', { unitCost: 0, purchaseDate: null, usefulLifeMonths: null }], 'text-danger', 'Save failed.']); assert.deepEqual((await save(lost)).slice(1), ['text-danger', 'Network error.']);
});

test('costs: an amount as the language writes it, and what is typed is never taken for another number', async () => {
    const said = {}, NEVER = NaN;
    for (const [lang, amount, francs, numbers] of [['en', '€1,234.50', 'CHF1,234.50', { '1,234': NEVER, '1.234': 1.234 }], ['de', '1.234,50\u00a0€', '1.234,50\u00a0CHF', { '1.234': NEVER, '1,234': 1.234 }]]) {
        const w = open('cost'); w.page.APP_LOCALE = lang; w.page.costCurrency = '€';
        const read = text => w.the(`typedCost(${JSON.stringify(text)})`);
        assert.deepEqual([w.the('costText(1234.5)'), w.the("costText(1234.5, 'CHF')"), w.the("costText(0, '')")], [amount, francs, lang === 'de' ? '0,00\u00a0$' : '$0.00']);
        for (const [text, number] of Object.entries({ ...numbers, '12,50': 12.5, '12.50': 12.5, ' 12,5 ': 12.5, '0': 0, '12,': 12, ',5': 0.5, '1.2345': 1.2345, '1,2345': 1.2345, '': NEVER, abc: NEVER, ',': NEVER, '-1': NEVER, '1.234,50': NEVER, '1,234.50': NEVER, '1 234': NEVER, '1e3': NEVER, '12,50 €': NEVER }))
            assert.deepEqual(read(text), number, `${lang} "${text}"`);
        // What the field was filled with is read as the same number
        for (const cost of [1234567.891, 0.001, 12.5, 7]) { w.edit(); await w.answer(200, { unitCost: cost }); said[lang] = w.byId('edit-cost-unit').value; assert.equal(read(said[lang]), cost); }
        w.byId('edit-cost-unit').value = '12,50'; w.page.saveCost(); assert.equal((await w.answer(200, {}))[2].unitCost, 12.5);
        w.byId('edit-cost-unit').value = 'x'; w.page.saveCost(); assert.match(w.said('edit-cost-status'), lang === 'de' ? /1234,50\.$/ : /1234\.50\.$/);
    }
});

// ── Jobs ─────────────────────────────────────────────────────────────────────

const jobs = [{ jobNumber: 'J-1', at: '2026-01-03', who: 'Sam <b>', action: 'Checked out', quantity: 2 }, { jobNumber: 'J-2', at: '2026-01-02', who: 'Kim', action: 'Consumed', quantity: 1, serialNumber: 'PC-<i>7' }, { jobNumber: 'J-1', at: '2026-01-01', who: 'Alex', action: 'Returned', quantity: 2 }];

test('jobs: every job of an item, by its number and by what is typed', async () => {
    const w = open('jobs'), rows = () => w.byId('jobs-list').querySelectorAll('tbody tr').map(row => row.children.map(cell => cell.said)), chips = () => w.byId('jobs-summary').children;
    w.view(); assert.deepEqual([w.isHidden('view-tab-jobs'), w.said('jobs-list')], [false, 'Loading...']); assert.deepEqual(await w.answer(200, jobs), ['GET', '/api/jobs/item/5', undefined]);
    assert.deepEqual(rows(), [['J-1', '2026-01-03/date', 'Sam <b>', 'Checked out', '2'], ['J-2', '2026-01-02/date', 'Kim S/N PC-<i>7', 'Consumed', '1'], ['J-1', '2026-01-01/date', 'Alex', 'Returned', '2']]);
    assert.deepEqual([chips().map(chip => chip.said), w.byId('jobs-list').querySelectorAll('th').map(th => th.said)], [['J-1', 'J-2'], ['Job', 'Date', 'Who', 'Action', 'Qty']]);
    const filtered = text => { w.byId('jobs-filter').value = text; w.page.renderJobHistory(); return rows().map(row => row[2]); };
    chips()[0].click(); assert.deepEqual([w.byId('jobs-filter').value, rows().length], ['J-1', 2]); assert.deepEqual([filtered(' KIM '), filtered('pc-<i>7'), filtered('')], [['Kim S/N PC-<i>7'], ['Kim S/N PC-<i>7'], ['Sam <b>', 'Kim S/N PC-<i>7', 'Alex']]);
    assert.deepEqual([filtered('nobody'), w.said('jobs-list'), chips().length], [[], 'No matching entries.', 2]);
    // The same item again keeps what is typed, another one does not
    w.view(); await w.answer(200, jobs); assert.equal(w.byId('jobs-filter').value, 'nobody'); w.page.openItem.id = 6; w.the('_currentItemId = 6'); w.view(); assert.equal(w.byId('jobs-filter').value, ''); await w.answer(200, []); assert.deepEqual([w.said('jobs-list'), chips()], ['No job numbers recorded for this item yet.', []]);
});

test('jobs: none for a kit, a message without an answer, and nothing of the item before', async () => {
    const box = open('jobs', { item: { itemType: 'Kit' } }); box.view(); box.none(); assert.ok(box.isHidden('view-tab-jobs'));
    const w = open('jobs'); w.view(); await w.answer(500); assert.deepEqual([w.said('jobs-list'), w.byId('jobs-list').firstChild.className], ['Could not load job history.', 'text-danger']);
    w.view(); w.the('_currentItemId = 6'); await w.answer(200, jobs); assert.equal(w.said('jobs-list'), 'Loading...');
});

// ── Late answers ─────────────────────────────────────────────────────────────

test('the edit window shows nothing of the item it was opened for before', async () => {
    const late = async (key, item, answer, now) => { const w = open(key, { item }); w.edit(); w.the('_editItemId = 6'); await w.answer(200, answer); return now(w); };
    assert.deepEqual(await late('maintenance', {}, { schedule: { lastMaintainedDate: '2026-01-31', intervalValue: 10, intervalUnit: 0, notes: 'oil' } }, w => [w.byId('edit-maint-last').value, w.byId('edit-maint-notes').value]), ['', '']);
    assert.equal(await late('cost', {}, { unitCost: 12.5 }, w => w.byId('edit-cost-unit').value), '');
    assert.equal(await late('sds', {}, [acetone], w => w.said('edit-sds-result')), '');
    const w = open('sds'); w.byId('edit-sds-name').value = 'water'; w.page.lookupSds(); w.the('_editItemId = 6'); await w.answer(200, { success: true, sheets: [water] }); assert.deepEqual([w.said('edit-sds-result'), w.byId('edit-sds-lookup-btn').disabled], ['', false]);
    const box = open('kits', { item: { ...kit, components: [] } }); box.edit(); box.page.removeKitMember(3); box.the('_editOpening++; _editItemId = 6'); await box.answer(200, {});
    assert.equal((await box.answer(200, { components: [{ componentItemId: 4, name: 'Saw', itemType: 'Reusable', perKitQuantity: 1 }] }))[1], '/api/inventory/kit/5/components'); assert.match(box.said('edit-kit-members'), /^No items yet/);
});

test('kits: hits that come after something was taken do not open the list again', async () => {
    const w = open('kits', { item: { ...kit, components: [] } }); w.edit(); w.byId('edit-kit-search').value = 'ta'; w.page.onKitSearchInput(); w.later(); w.page.addKitMember(3);
    await w.answer(200, [{ id: 3, name: 'Tape', sku: null, itemType: 0 }]); assert.ok(w.isHidden('edit-kit-dd'));
});

test('jobs: no connection is said as well', async () => {
    const w = open('jobs'); w.view(); await w.answer(lost); assert.equal(w.said('jobs-list'), 'Could not load job history.');
});

// ── From one item to the next ────────────────────────────────────────────────

// Item 5 has everything, item 6 nothing: what the page showed for 5 has to be gone before the answer for 6 is there, as that may never come
const goOn = (w, item = {}) => { w.the('_currentItemId = 6; _editItemId = 6'); w.page.openItem = { id: 6, name: 'Rag', itemType: 'Reusable', quantity: 1, availableQuantity: 1, ...item }; };

test('the next item shows no safety data of the one before', async () => {
    const w = open('sds'), seen = () => ['view-tab-safety', 'modal-sds-block', 'modal-hazard-banner'].map(id => !w.isHidden(id));
    const none = when => { w.page.viewSds(); assert.deepEqual([seen(), w.said('sds-info-body')], [[false, false, false], 'No safety data attached.'], when); };
    w.view(); await w.answer(200, [acetone]); w.page.viewSds(); assert.deepEqual([seen(), w.byId('sds-info-body').querySelectorAll('.badge').length], [[true, true, true], 1]);
    goOn(w); w.view(); none('until it is read'); await w.answer(200, []); none('it has none');
    // One with a sheet that warns of nothing: no signal word and no pictogram of the item before
    goOn(w, { id: 5 }); w.the('_currentItemId = 5'); w.view(); await w.answer(200, [acetone]); goOn(w); w.view(); await w.answer(200, [water]);
    assert.deepEqual([seen(), w.said('modal-sds-signal'), w.byId('modal-sds-pictograms').children.length], [[true, true, false], '', 0]);
    // The edit window: neither what a lookup said nor what it found
    goOn(w, { id: 5 }); w.the('_editItemId = 5'); w.edit(); await w.answer(200, []); w.page.lookupSds(); await w.answer(200, { success: true, sheets: [acetone] });
    assert.deepEqual([w.said('edit-sds-status'), w.byId('edit-sds-result').children.length], ['Safety data attached.', 1]);
    goOn(w); w.edit(); assert.deepEqual(['edit-sds-status', 'edit-sds-result'].map(w.said), ['', '']); await w.answer(200, []); assert.deepEqual(['edit-sds-status', 'edit-sds-result'].map(w.said), ['', 'No SDS attached yet.']);
});

test('the next item shows no cost of the one before', async () => {
    const w = open('cost'), seen = () => ['view-tab-cost', 'modal-cost-block'].map(id => !w.isHidden(id));
    w.view(); await w.answer(200, { unitCost: 2 }); assert.deepEqual(seen(), [true, true]);
    goOn(w); w.view(); assert.deepEqual(seen(), [false, false], 'until it is read'); await w.answer(200, null); assert.deepEqual(seen(), [false, false], 'it has none');
});

test('the next item shows no jobs of the one before', async () => {
    const w = open('jobs'), shown = () => { w.page.renderJobHistory(); return [w.said('jobs-list'), w.byId('jobs-summary').children.length]; };
    w.view(); await w.answer(200, jobs); assert.equal(w.byId('jobs-summary').children.length, 2);
    goOn(w); w.view(); assert.deepEqual([w.said('jobs-list'), w.byId('jobs-summary').children.length], ['Loading...', 0]);
    await w.answer(500); assert.deepEqual([w.said('jobs-list'), w.byId('jobs-summary').children.length], ['Could not load job history.', 0]);
    assert.deepEqual(shown(), ['No job numbers recorded for this item yet.', 0], 'also when something is typed');
});

test('the next item shows no maintenance of the one before', async () => {
    const w = open('maintenance', { item: { nextMaintenanceDue: day(-3) } }), days = () => ['modal-maint-last', 'modal-maint-next'].map(w.said);
    const schedule = { lastMaintainedDate: '2026-01-02', nextDueDate: day(-3), intervalValue: 1, intervalUnit: 1, notes: 'oil' };
    w.view(); await w.answer(200, { schedule, openVisit: null }); w.byId('maint-notes').value = 'noisy';
    assert.deepEqual([w.isHidden('modal-maintenance-banner'), days()], [false, ['Jan 2, 2026', `Overdue ${shown(day(-3))}`]]);
    goOn(w); w.view(); assert.deepEqual([w.isHidden('modal-maintenance-banner'), days(), w.said('modal-maintenance-actions')], [true, ['-', '-'], ''], 'until it is read');
    await w.answer(lost); assert.deepEqual([w.isHidden('modal-maintenance-banner'), days(), w.said('modal-maintenance-actions')], [true, ['-', '-'], ''], 'and without an answer');
    goOn(w, { itemType: 'Consumable' }); w.view(); w.none(); assert.ok(w.isHidden('view-tab-maintenance'));
    // The edit window: neither "Saved." nor the fields
    goOn(w, { id: 5 }); w.the('_editItemId = 5'); w.edit(); await w.answer(200, { schedule, openVisit: null }); w.page.saveMaintenance(); await w.answer(200, {}); assert.equal(w.said('edit-maint-status'), 'Saved.');
    goOn(w); w.edit(); const left = () => [w.said('edit-maint-status'), w.said('edit-maint-next'), ...['last', 'interval', 'unit', 'notes'].map(name => w.byId(`edit-maint-${name}`).value)];
    assert.deepEqual(left(), ['', '', '', '', '1', '']); await w.answer(200, { schedule: null, openVisit: null }); assert.deepEqual(left(), ['', '', '', '', '1', '']);
    goOn(w, { itemType: 'Consumable' }); w.edit(); w.none(); assert.ok(w.isHidden('edit-tab-maintenance'));
});

test('the next item shows no kit of the one before in the edit window', async () => {
    const w = open('kits', { item: { ...kit, components: [{ componentItemId: 3, name: 'Tape', itemType: 'Consumable', perKitQuantity: 4 }] } });
    w.edit(); assert.deepEqual([w.isHidden('edit-kit-block'), w.byId('edit-kit-members').children[0].said], [false, 'Tape Consumable per kit']);
    w.byId('edit-kit-search').value = 'saw'; w.page.onKitSearchInput(); w.later(); await w.answer(200, [{ id: 7, name: 'Saw', sku: null, itemType: 1 }]); assert.ok(!w.isHidden('edit-kit-dd'));
    goOn(w, { ...kit, components: [] }); w.edit(); assert.match(w.said('edit-kit-members'), /^No items yet/); assert.deepEqual([w.byId('edit-kit-search').value, w.isHidden('edit-kit-dd')], ['', true]);
    goOn(w); w.edit(); assert.ok(w.isHidden('edit-kit-block'));
});
