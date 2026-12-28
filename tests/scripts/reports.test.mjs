// The scripts of the Reports page (server/src/modules/reports/js, cost/js/reports-valuation.ts, forecast/js/reports-forecast.ts):
// the filters above the lists with their counts and what is kept of them, the line that names them on paper, the count of a kit
// that came back, and the sums of the valuation and the forecast. The page is a small one (small-dom.mjs), the server is the test;
// the pager and the line "Nothing matches" are those of site.ts and are played here. In a browser: tests/e2e/t-filter.mjs, t-reports.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { load, run } from './script-page.mjs';
import { storage } from './element-page.mjs';
import { Element, fill } from './small-dom.mjs';

// ── What the small page does not know: fields to choose from and to tick, and parts that fold ──

const own = (name, get, set = () => {}) => Object.defineProperty(Element.prototype, name, { get, set, configurable: true });
const isSelect = el => el.tag === 'select';
own('type', function () { return isSelect(this) ? 'select-one' : this.getAttribute('type') ?? 'text'; });
own('options', function () { return isSelect(this) ? this.querySelectorAll('option') : undefined; });
own('selectedIndex', function () { return this.options?.findIndex(option => option.value === this.value); });
own('selectedOptions', function () { return this.options && [this.options[this.selectedIndex]]; });
own('text', function () { return this.textContent; });
own('labels', function () { return this.page.body.querySelectorAll(`label[for="${this.id}"]`); });
own('checked', function () { return this.isTicked ?? false; }, function (on) { this.isTicked = Boolean(on); });
own('open', function () { return this.getAttribute('open') !== null; }, function (on) { if (on) this.setAttribute('open', ''); else this.removeAttribute('open'); });
Element.prototype.dispatchEvent = function ({ type }) { this.tell(type); };

const filled = (text, values) => text.replace(/\{(\d+)\}/g, (_, i) => values[i]);

/** A page with the scripts and what they ask for. query: the address behind /Reports; kept: what the tab of the browser holds already. */
function open(scripts, markup, { query = '', kept = {}, prepare = () => {} } = {}) {
    const page = load(['site.js']), timers = new Map(), pagers = new Map(), listeners = {}, asked = [], windows = []; let last = 0, sent = 0;
    Object.assign(page, { URLSearchParams, Event, location: new URL('https://inventory.example/Reports' + query), sessionStorage: storage({ ...kept }), navigator: { onLine: true }, none: null, prints: 0, reloads: 0,
        t: (text, ...values) => filled(text, values), tn: (n, one, many, ...values) => filled(n === 1 ? one : many, [n, ...values]),
        setTimeout: (work, ms) => { timers.set(++last, { work, ms }); return last; }, clearTimeout: id => timers.delete(id),
        addEventListener: (name, work) => (listeners[name] ??= []).push(work), getComputedStyle: el => ({ display: el.style.display ?? '' }), print: () => { page.prints++; },
        pgInit: (id, list, size) => pagers.set(id, { list, size }),
        pgFilter: (id, isLeft) => { for (const row of page.document.querySelectorAll(`#${pagers.get(id).list} tr`)) row.style.display = isLeft(row) ? '' : 'none'; },
        showNoMatch: (list, none, clear) => { page.none = none ? { list, clear } : null; },
        fetch: (url, options = {}) => new Promise((done, refuse) => asked.push({ url: String(url), method: options.method ?? 'GET', body: options.body && JSON.parse(options.body), done, refuse })),
        bootstrap: { Modal: { getOrCreateInstance: el => ({ show() { windows.push(el.id); }, hide() {} }) } } });
    page.location.reload = () => { page.reloads++; };
    fill(page, markup); prepare(page);
    // The small page has no ":not([open])"
    const all = page.document.querySelectorAll, FOLDED = ':not([open])';
    page.document.querySelectorAll = text => (text.endsWith(FOLDED) ? all(text.slice(0, -FOLDED.length)).filter(el => !el.open) : all(text));
    for (const script of scripts) run(page, script);
    const byId = id => page.document.getElementById(id), turn = async () => { for (let i = 0; i < 8; i++) await new Promise(setImmediate); };
    const answer = async (status, body, at = sent++) => {
        const request = asked[at]; assert.ok(request, 'a request is on its way');
        if (status instanceof Error) request.refuse(status); else request.done(new Response(body === undefined ? undefined : JSON.stringify(body), { status }));
        await turn(); return [request.method, request.url, request.body];
    };
    return { page, byId, pagers, windows, asked, answer, turn, skip: () => sent++, call: code => vm.runInContext(code, page), said: id => byId(id).said, isHidden: id => byId(id).classList.contains('d-none'),
        none: () => assert.equal(asked.length, sent, 'nothing is asked for'),
        fire: name => (listeners[name] ?? []).forEach(work => work()),
        later: () => { const all = [...timers.values()]; timers.clear(); all.forEach(({ work }) => work()); return all.map(({ ms }) => ms); },
        type: (id, value) => { byId(id).value = value; byId(id).tell('input'); }, choose: (id, value) => { byId(id).value = value; byId(id).tell('change'); },
        tick: (id, on) => { byId(id).checked = on; byId(id).tell('change'); },
        kept: key => JSON.parse(page.sessionStorage.kept[key] ?? 'null'), focused: () => page.document.activeElement.id };
}
const lost = new TypeError('no connection');

// ── The filters ──────────────────────────────────────────────────────────────

const tabs = name => `<select class="page-sidenav-select">${['stock', 'lost', 'inventory', 'barcodes', 'activity'].map(tab => `<option value="/Reports?tab=${tab}"${tab === name ? ' selected' : ''}>${tab}</option>`).join('')}</select>`;
const select = (id, label, all, ...values) => `<select id="${id}" aria-label="${label}"><option value="">${all}</option>${values.map(value => `<option value="${value}">${value}</option>`).join('')}</select>`;
const search = id => `<input type="search" id="${id}" aria-label="Search">`;
const page = (tab, unit, bar, content) => `${tabs(tab)}<div class="page-content"><p id="print-filter" data-unit="${unit}"></p>${bar}${content}</div>`;
const table = (id, rows, lines) => `<div class="table-responsive"><table id="${id}"><tbody id="${rows}">${lines.join('')}</tbody></table></div>`;

const STOCK = page('stock', 'items', `${search('f-stock-q')}${select('f-stock-type', 'Type', 'All Types', 'Reusable', 'Consumable')}
    <input type="checkbox" id="f-stock-low"><label for="f-stock-low">Low Stock Only</label><span id="f-stock-count"></span>`,
table('stock-table', 'stock-tbody', [['Reusable', false, 'Drill DR-1 Shelf A'], ['Consumable', true, 'Tape 036000291452 Shelf B'], ['Consumable', false, 'Glue GL-3 Shelf A']]
    .map(([type, low, words]) => `<tr data-type="${type}" data-low="${low}" data-search="${words}"><td>${words.split(' ')[0]}</td></tr>`)));
const rows = w => w.page.document.querySelectorAll('.page-content tbody tr, .barcode-card').filter(row => row.style.display !== 'none').map(row => row.said);
const stock = options => { const w = open(['reports.js'], STOCK, options); return Object.assign(w, { seen: () => [rows(w).join(), w.said('f-stock-count')] }); };
const ALL = ['Drill,Tape,Glue', '3 items'];

test('stock levels: search, type and "low stock" narrow the list together, and the number of rows is told', () => {
    const w = stock();
    assert.deepEqual([w.seen(), w.page.none, [...w.pagers]], [ALL, null, [['stock-pg', { list: 'stock-tbody', size: 50 }]]]);
    const typed = text => { w.type('f-stock-q', text); assert.deepEqual(w.later(), [150], 'once nothing is typed any more'); return w.seen(); };
    assert.deepEqual(typed(' SHELF a '), ['Drill,Glue', '2 of 3 items']); assert.deepEqual(typed('gl-3'), ['Glue', '1 of 3 items']);
    assert.deepEqual(typed('0036000291452'), ['Tape', '1 of 3 items'], 'a product code in its longer form');
    assert.deepEqual(typed(''), ALL);
    w.choose('f-stock-type', 'Consumable'); assert.deepEqual(w.seen(), ['Tape,Glue', '2 of 3 items'], 'at once');
    w.tick('f-stock-low', true); assert.deepEqual(w.seen(), ['Tape', '1 of 3 items']);
    assert.deepEqual(typed('drill'), ['', '0 of 3 items']);
    w.choose('f-stock-type', ''); w.tick('f-stock-low', false); assert.deepEqual(w.seen(), ['Drill', '1 of 3 items']);
});

test('typing fast looks once, for what is in the field then', () => {
    const w = stock(); for (const text of ['d', 'dr', 'gl']) w.type('f-stock-q', text);
    assert.deepEqual(w.seen(), ALL); assert.deepEqual(w.later(), [150]); assert.deepEqual(w.seen(), ['Glue', '1 of 3 items']);
});

test('without a hit the page says so, and takes every filter back in one go', () => {
    const w = stock(); w.choose('f-stock-type', 'Reusable'); w.tick('f-stock-low', true);
    assert.deepEqual([w.seen(), w.page.none.list.className], [['', '0 of 3 items'], 'table-responsive']);
    w.page.none.clear();
    assert.deepEqual([w.seen(), w.page.none, w.focused()], [ALL, null, 'f-stock-q']);
    assert.deepEqual([w.byId('f-stock-type').value, w.byId('f-stock-low').checked], ['', false]);
    assert.deepEqual(w.kept('report-filters-stock'), { 'f-stock-q': '', 'f-stock-type': '', 'f-stock-low': false });
});

test('a list that is empty by itself does not blame a filter', () => {
    for (const [tab, name, rows] of [['stock', 'stock', 'stock-tbody'], ['lost', 'lost', 'rlost-tbody']]) {
        const w = open(['reports.js'], page(tab, 'items', `${search(`f-${name}-q`)}<span id="f-${name}-count"></span>`, table(`${name}-table`, rows, [])));
        assert.deepEqual([w.page.none, w.said(`f-${name}-count`)], [null, '0 items']);
        w.type(`f-${name}-q`, 'x'); w.later(); assert.deepEqual([w.page.none, w.said(`f-${name}-count`)], [null, '0 items'], 'nor with one set');
    }
    const w = open(['reports.js'], page('barcodes', 'items', `${search('f-bc-q')}<span id="f-bc-count"></span>`, '<div id="barcode-grid"></div>')); assert.deepEqual([w.page.none, w.said('f-bc-count')], [null, '0 of 0 items']);
});

test('the filters are kept for the tab and set again on the next visit', () => {
    const w = stock(); w.type('f-stock-q', 'glue'); assert.equal(w.kept('report-filters-stock'), null); w.later(); w.choose('f-stock-type', 'Consumable'); w.tick('f-stock-low', true);
    const kept = { 'f-stock-q': 'glue', 'f-stock-type': 'Consumable', 'f-stock-low': true };
    assert.deepEqual(w.kept('report-filters-stock'), kept);
    const next = (given, query) => { const again = stock({ kept: { 'report-filters-stock': given }, query }); return [again.byId('f-stock-q').value, again.byId('f-stock-type').value, again.byId('f-stock-low').checked, ...again.seen()]; };
    assert.deepEqual(next(JSON.stringify(kept)), ['glue', 'Consumable', true, '', '0 of 3 items']);
    assert.deepEqual(next('{"f-stock-type":"Consumable"}'), ['', 'Consumable', false, 'Tape,Glue', '2 of 3 items'], 'one that is not there stays as it is');
    assert.deepEqual(next('{"f-stock-q":"tape","f-stock-type":"Kit"}'), ['tape', '', false, 'Tape', '1 of 3 items'], 'a choice the list no longer has');
    for (const broken of ['{', 'null', '']) assert.deepEqual(next(broken), ['', '', false, ...ALL], broken);
    assert.deepEqual(next(JSON.stringify(kept), '?tab=stock&pick=3'), ['', '', false, ...ALL], 'not over one that was asked for');
    assert.ok(['f-stock-q', 'f-stock-type', 'f-stock-low'].every(id => w.byId(id).autocomplete === 'off'), 'the browser puts nothing in by itself');
});

test('a browser that keeps nothing still filters', () => {
    const no = () => { throw new Error('not allowed'); };
    const w = stock({ prepare: page => { page.sessionStorage = { getItem: no, setItem: no }; } });
    assert.deepEqual(w.seen(), ALL); w.choose('f-stock-type', 'Reusable'); assert.deepEqual(w.seen(), ['Drill', '1 of 3 items']);
});

test('the filters belong to the tab that is shown, not to the one in the address or chosen before', () => {
    const w = stock({ query: '?tab=nope' }); w.page.document.querySelector('.page-sidenav-select').value = '/Reports?tab=lost'; w.choose('f-stock-type', 'Reusable');
    assert.deepEqual(Object.keys(w.page.sessionStorage.kept), ['report-filters-stock']);
});

test('lost items: the search looks in the words of the row', () => {
    const w = open(['reports.js'], page('lost', 'items', `${search('f-lost-q')}<span id="f-lost-count"></span>`,
        table('lost-table', 'rlost-tbody', ['Drill Sam SN-7', 'Saw Kim'].map(words => `<tr data-search="${words}"><td>${words.split(' ')[0]}</td></tr>`))));
    assert.deepEqual([rows(w), w.said('f-lost-count'), [...w.pagers.keys()]], [['Drill', 'Saw'], '2 items', ['rlost-pg']]);
    w.type('f-lost-q', 'sn-7'); w.later(); assert.deepEqual([rows(w), w.said('f-lost-count')], [['Drill'], '1 of 2 items']);
    assert.deepEqual(w.kept('report-filters-lost'), { 'f-lost-q': 'sn-7' });
    w.type('f-lost-q', 'nobody'); w.later(); w.page.none.clear(); assert.deepEqual([rows(w).length, w.focused()], [2, 'f-lost-q']);
});

const INVENTORY = page('inventory', 'items', `${search('f-inv-q')}${select('f-inv-type', 'Type', 'All Types', 'Reusable', 'Consumable')}
    ${select('f-inv-location', 'Location', 'All Locations', 'Shelf', 'Box', 'Hall')}<span id="f-inv-count"></span>`,
table('inventory-table', 'rinv-tbody', [`<tr data-type="Reusable" data-location="Shelf" data-search="Drill DR-1 Shelf"><td>Drill</td></tr>`,
    `<tr data-type="Consumable" data-location="Box" data-within="[&quot;Shelf&quot;,&quot;Hall&quot;]" data-search="Tape TA-2 Box"><td>Tape</td></tr>`,
    `<tr data-type="Reusable" data-location="" data-shelves="[&quot;Box&quot;]" data-search="Saw SA-3 Box"><td>Saw</td></tr>`]));

test('take inventory: a place finds what is in it, in a box on it, and a single piece with a shelf of its own', () => {
    const w = open(['reports.js'], INVENTORY), at = place => { w.choose('f-inv-location', place); return rows(w).join(); };
    assert.deepEqual(['', 'Shelf', 'Box', 'Hall', ''].map(at), ['Drill,Tape,Saw', 'Drill,Tape', 'Tape,Saw', 'Tape', 'Drill,Tape,Saw']);
    at('Box'); w.choose('f-inv-type', 'Reusable'); assert.deepEqual([rows(w).join(), w.said('f-inv-count')], ['Saw', '1 of 3 items']);
    w.type('f-inv-q', 'tape'); w.later(); assert.deepEqual([rows(w).join(), w.page.none !== null], ['', true]);
    assert.deepEqual(w.kept('report-filters-inventory'), { 'f-inv-q': 'tape', 'f-inv-type': 'Reusable', 'f-inv-location': 'Box' });
    w.page.none.clear(); assert.deepEqual([rows(w).join(), w.said('f-inv-count'), [...w.pagers.keys()]], ['Drill,Tape,Saw', '3 items', ['rinv-pg']]);
});

test('take inventory without a place yet has no filter for it', () => {
    const w = open(['reports.js'], INVENTORY.replace(/<select id="f-inv-location"[\s\S]*?<\/select>/, '')); w.choose('f-inv-type', 'Consumable');
    assert.deepEqual([rows(w), w.kept('report-filters-inventory')], [['Tape'], { 'f-inv-q': '', 'f-inv-type': 'Consumable' }]);
});

test('activity: entries by their action and by what was typed, as it was typed', () => {
    const w = open(['reports.js'], page('activity', 'entries', `${search('f-act-q')}${select('f-act-action', 'Action', 'All Actions', 'Login', 'CheckOut')}<span id="f-act-count"></span>`,
        table('activity-table', 'ract-tbody', [['Login', 'sam'], ['Login', 'kim'], ['CheckOut', 'kim 036000291452']].map(([action, words], i) => `<tr data-action="${action}" data-search="${words}"><td>${i}</td></tr>`))));
    assert.deepEqual([rows(w).join(), w.said('f-act-count'), [...w.pagers.keys()]], ['0,1,2', '3 entries', ['ract-pg']]);
    w.choose('f-act-action', 'Login'); assert.deepEqual([rows(w).join(), w.said('f-act-count')], ['0,1', '2 of 3 entries']);
    w.type('f-act-q', ' KIM '); w.later(); assert.deepEqual([rows(w).join(), w.kept('report-filters-activity')], ['1', { 'f-act-q': ' KIM ', 'f-act-action': 'Login' }]);
    w.choose('f-act-action', ''); w.type('f-act-q', '0036000291452'); w.later(); assert.equal(rows(w).join(), '', 'no code of a product, but words');
});

const labels = (unit, more = '') => page('barcodes', unit, `${search('f-bc-q')}${select('f-bc-location', 'Location', 'All Locations', 'Shelf', 'Box')}<span id="f-bc-count"></span>`,
    `<div id="barcode-grid">${[['Drill', 'DR-1', 'Shelf'], ['Tape', '036000291452', 'Box'], ['Shelf light', 'SL-3', '']].map(([name, code, place]) => `<div class="barcode-card" data-name="${name}" data-sku-val="${code}" data-location="${place}">${name}</div>`).join('')}</div>${more}`);

test('labels: by name, code and place, and the drawing of the labels hears of it', () => {
    let heard = 0; const w = open(['reports.js'], labels('items'), { prepare: page => page.document.getElementById('barcode-grid').addEventListener('filtered', () => heard++) });
    assert.deepEqual([rows(w).length, w.said('f-bc-count'), heard, w.pagers.size], [3, '3 of 3 items', 1, 0]);
    w.type('f-bc-q', 'shelf'); assert.deepEqual(w.later(), [150]); assert.deepEqual([rows(w), w.said('f-bc-count'), heard], [['Shelf light'], '1 of 3 items', 2], 'a place is not searched');
    w.type('f-bc-q', '0036000291452'); w.later(); assert.deepEqual(rows(w), ['Tape']);
    w.choose('f-bc-location', 'Shelf'); assert.deepEqual([rows(w), w.page.none.list.id, w.kept('report-filters-barcodes')], [[], 'barcode-grid', { 'f-bc-q': '0036000291452', 'f-bc-location': 'Shelf' }]);
    w.page.none.clear(); assert.deepEqual([rows(w).length, w.page.none, w.focused(), heard], [3, null, 'f-bc-q', 5]);
});

test('labels of locations and of serial numbers keep filters of their own', () => {
    for (const [unit, count] of [['locations', '1 of 3 locations'], ['serials', '1 of 3 serial numbers']]) {
        const w = open(['reports.js'], labels(unit), { kept: { 'report-filters-barcodes': '{"f-bc-q":"tape"}' } }); assert.equal(rows(w).length, 3);
        w.choose('f-bc-location', 'Box'); assert.deepEqual([w.said('f-bc-count'), Object.keys(w.page.sessionStorage.kept)], [count, ['report-filters-barcodes', `report-filters-barcodes-${unit}`]]);
    }
});

test('a tab without filters has its pages, and nothing is kept', () => {
    const w = open(['reports.js'], page('expiry', 'items', '', table('', 'rexp-tbody', ['<tr><td>a</td></tr>']) + table('', 'rexpiring-tbody', ['<tr><td>b</td></tr>'])));
    assert.deepEqual([[...w.pagers], w.page.sessionStorage.kept, w.page.none], [[['rexp-pg', { list: 'rexp-tbody', size: 50 }], ['rexpiring-pg', { list: 'rexpiring-tbody', size: 50 }]], {}, null]);
    for (const [tab, list] of [['checkout', 'rco'], ['pieces', 'rpc']]) assert.deepEqual([...open(['reports.js'], page(tab, 'items', '', table('', `${list}-tbody`, []))).pagers.keys()], [`${list}-pg`]);
});

// ── On paper ─────────────────────────────────────────────────────────────────

test('paper names the filters and how many rows are left, and nothing when none is set', () => {
    const w = stock(), line = () => { w.fire('beforeprint'); w.fire('afterprint'); return w.byId('print-filter').textContent; };
    assert.equal(line(), ''); w.type('f-stock-q', ' shelf '); w.later(); w.choose('f-stock-type', 'Consumable'); assert.equal(line(), '2 of 3 items - Search: shelf, Type: Consumable');
    w.tick('f-stock-low', true); assert.equal(line(), '1 of 3 items - Search: shelf, Type: Consumable, Low Stock Only');
    w.type('f-stock-q', 'x'); w.later(); w.page.none.clear(); assert.equal(line(), '');
});

test('paper says how many labels are ticked instead', () => {
    const w = open(['reports.js'], labels('items')); w.type('f-bc-q', 'tape'); w.later(); w.fire('beforeprint'); assert.equal(w.said('print-filter'), '1 of 3 items - Search: tape');
    w.page.document.querySelector('.barcode-card').classList.add('ticked'); w.fire('beforeprint'); assert.equal(w.said('print-filter'), '1 selected');
});

test('what is folded in a row is open on paper, and folded again after it', () => {
    const w = open(['reports.js'], page('audit', 'entries', '', table('', 'audit-tbody', ['<tr><td><details id="shut"></details><details id="wide" open></details></td></tr>']))), are = () => ['shut', 'wide'].map(id => w.byId(id).open);
    w.fire('beforeprint'); assert.deepEqual(are(), [true, true]); w.fire('afterprint'); assert.deepEqual(are(), [false, true]);
});

test('"Print" prints, and the audit history that was opened for paper prints by itself', () => {
    const w = stock(); w.fire('load'); assert.equal(w.page.prints, 0); w.call('printReport()'); assert.equal(w.page.prints, 1);
    const sheet = open(['reports.js'], page('audit', 'entries', '', '<div class="il-sheet" data-print="1"></div>')); assert.equal(sheet.page.prints, 0); sheet.fire('load'); assert.equal(sheet.page.prints, 1);
});

// ── The count of a kit that came back ────────────────────────────────────────

const RECONCILE = `<div id="reconcileModal"><div id="rec-error" class="alert d-none"></div><div id="rec-lines"></div><button id="rec-confirm" onclick="submitReconcile()"></button></div>`;
const kit = () => { const w = open(['reports-reconcile.js'], RECONCILE);
    return Object.assign(w, { open: id => { w.page.openReconcile(id); }, confirm: () => w.byId('rec-confirm').click(), fields: () => w.page.document.querySelectorAll('.rec-input'),
        press: (line, sign) => w.page.document.querySelectorAll('#rec-lines [data-id]')[line].querySelectorAll('button')[sign === '+' ? 1 : 0].click(), alert: () => (w.isHidden('rec-error') ? null : w.said('rec-error')) }); };
const LINES = [{ consumableItemId: 4, name: 'Tape <b>&"', allocatedQuantity: 3 }, { consumableItemId: 9, name: 'Glue', allocatedQuantity: 1 }];
const meta = (lines = LINES) => ({ enabled: true, mode: 'used', lines });

test('the count: a line for each consumable, from none to what went out, and what is not left counts as used', async () => {
    const w = kit(); w.open(12); assert.deepEqual([w.windows, w.said('rec-lines'), w.alert()], [['reconcileModal'], 'Loading…', null]);
    assert.deepEqual(await w.answer(200, meta()), ['GET', '/api/inventory/kit/reconcile/meta/12', undefined]);
    assert.equal(w.said('rec-lines'), 'Tape <b>&" 3 went out \u2212 + Glue 1 went out \u2212 + Enter how many of each item came back unused.');
    assert.deepEqual(w.fields().map(field => [field.value, field.max]), [['0', '3'], ['0', '1']]);
    const steps = (line, signs) => { for (const sign of signs) w.press(line, sign); return w.fields()[line].value; };
    assert.deepEqual([steps(0, '-'), steps(0, '++'), steps(0, '+++'), steps(0, '-'), steps(1, '++')], ['0', '2', '3', '2', '1']);
    w.fields()[1].value = 'x'; assert.equal(steps(1, '-'), '0', 'no number counts as none');
    w.confirm(); assert.ok(w.byId('rec-confirm').disabled, 'not a second time');
    assert.deepEqual(await w.answer(200, {}), ['POST', '/api/inventory/kit/reconcile', { kitCheckoutId: 12, usage: [{ consumableItemId: 4, usedQuantity: 1 }, { consumableItemId: 9, usedQuantity: 1 }] }]);
    assert.equal(w.page.reloads, 1);
});

test('the count: more than went out is all of it, and what is no number is not sent', async () => {
    const w = kit(); w.open(1); await w.answer(200, meta()); w.fields()[0].value = '99';
    for (const typed of ['', '0.5', '-5']) {
        w.fields()[1].value = typed; w.confirm();
        assert.deepEqual([w.alert(), w.byId('rec-confirm').disabled, w.fields().map(field => field.value)], ['Enter the quantity as a whole number.', false, ['99', typed]], typed);
    }
    w.fields()[1].value = '0'; w.confirm();
    assert.deepEqual((await w.answer(200, {}))[2].usage.map(line => line.usedQuantity), [0, 1]);
    assert.deepEqual(w.fields().map(field => field.getAttribute('aria-label')), LINES.map(line => line.name), 'each field has the name of its item');
});

test('the count: a refusal is told, and it can be sent again', async () => {
    const w = kit(); w.open(1); await w.answer(200, meta()); w.press(0, '+'); w.confirm(); await w.answer(400, { error: 'This kit is already reconciled.' });
    assert.deepEqual([w.alert(), w.byId('rec-confirm').disabled, w.page.reloads, w.fields()[0].value], ['This kit is already reconciled.', false, 0, '1']);
    w.confirm(); await w.answer(200, {}); assert.equal(w.page.reloads, 1);
});

test('the count: a kit that has nothing to count after one that had, and a kit that cannot be read', async () => {
    const w = kit(); w.open(1); await w.answer(200, meta()); w.confirm(); await w.answer(400, { error: 'no' }); assert.equal(w.alert(), 'no');
    w.open(2); assert.deepEqual([w.alert(), w.said('rec-lines')], [null, 'Loading…'], 'nothing of the kit before');
    await w.answer(200, meta([])); assert.deepEqual([w.said('rec-lines'), w.alert()], ['No consumables to reconcile.', null]);
    w.confirm(); assert.deepEqual((await w.answer(200, {}))[2], { kitCheckoutId: 2, usage: [] }, 'it can be taken off the list');
    for (const failure of [500, 404, lost]) { w.open(3); await w.answer(failure); assert.deepEqual([w.alert(), w.said('rec-lines')], ['Could not load the kit.', '']); }
    w.open(3); await w.answer(401); assert.equal(w.alert(), 'You have been signed out. Nothing was saved.Sign In');
    w.open(4); await w.answer(200, meta()); assert.deepEqual([w.alert(), w.fields().length], [null, 2]);
});

test('the count: before a kit is opened there is nothing to send', () => { const w = kit(); w.confirm(); w.none(); });

// What is not in the count is booked as used up, and a kit is counted only once
test('the count: nothing is sent before the consumables are there, or without them', async () => {
    const w = kit(), send = () => { w.confirm(); w.page.submitReconcile(); };
    w.open(1); send(); assert.equal(w.asked.length, 1, 'only what there is to count is asked for'); await w.answer(500); send(); w.none();
    w.open(1); await w.answer(200, meta()); w.confirm(); assert.equal((await w.answer(200, {}))[2].usage.length, 2);
});

test('the count: a late answer for another kit does not take the place of the one that is open', async () => {
    const w = kit(); w.open(1); w.open(2); await w.answer(200, meta([LINES[1]]), 1); assert.equal(w.fields().length, 1);
    w.press(0, '+'); await w.answer(200, meta(), 0); assert.deepEqual(w.fields().map(field => field.value), ['1'], 'what was counted stays');
    w.skip(); w.skip(); w.confirm(); assert.deepEqual((await w.answer(200, {}))[2], { kitCheckoutId: 2, usage: [{ consumableItemId: 9, usedQuantity: 0 }] });
    const late = kit(); late.open(1); late.open(2); await late.answer(200, meta(), 1); await late.answer(500, undefined, 0); assert.deepEqual([late.alert(), late.fields().length], [null, 2], 'nor its failure');
});

test('the count: while one is on its way no other is sent', async () => {
    const w = kit(); w.open(1); await w.answer(200, meta()); w.confirm(); w.open(2); const first = w.skip(); await w.answer(200, meta([LINES[1]]));
    w.confirm(); w.none(); await w.answer(400, { error: 'no' }, first); assert.deepEqual([w.alert(), w.byId('rec-confirm').disabled], ['no', false]);
    w.confirm(); assert.equal((await w.answer(200, {}))[2].kitCheckoutId, 2);
});

// ── Valuation and forecast ───────────────────────────────────────────────────

const money = (scripts, name, more = '', lang = 'en') => { const w = open(scripts, `<div id="${name}-error" class="d-none"></div><div id="${name}-empty" class="d-none"></div>${more}<table><tbody id="${name}-tbody"></tbody></table>`, { prepare: page => Object.assign(page, { itemParts: [], APP_LOCALE: lang }) });
    return Object.assign(w, { cells: () => w.byId(`${name}-tbody`).children.map(row => row.children.map(cell => cell.said)), state: () => [w.isHidden(`${name}-error`), w.isHidden(`${name}-empty`), w.byId(`${name}-tbody`).children.length] }); };
const valuation = (lang = 'en') => money(['item-cost.js', 'reports-valuation.js'], 'val', '<div id="val-summary"></div>', lang), forecast = () => money(['reports-forecast.js'], 'fc');

test('valuation: the sums above, a line for each item, amounts with the currency and two decimals', async () => {
    const w = valuation(), item = { name: 'Saw <b>', category: 'Tools <i>& more', quantity: 1200, unitCost: 1234.5, lineValue: 1481400, bookValue: 0 };
    assert.deepEqual(await w.answer(200, { currency: '€', totalValue: 1481400.126, totalBookValue: 0, itemsCosted: 1, byCategory: [], items: [item] }), ['GET', '/api/cost/valuation', undefined]);
    assert.equal(w.said('val-summary'), 'Total value €1,481,400.13 Book value €0.00 Items costed 1');
    assert.deepEqual(w.cells(), [['Saw <b>', 'Tools <i>& more', '1200', '€1,234.50', '€1,481,400.00', '€0.00']]); assert.deepEqual(w.state(), [true, true, 1]);
});

test('valuation: on a German page the sign stands behind the amount', async () => {
    const w = valuation('de'), item = { name: 'Säge', category: null, quantity: 2, unitCost: 1234.5, lineValue: 2469, bookValue: 0 };
    await w.answer(200, { currency: '<€>', totalValue: 2469, totalBookValue: 0, itemsCosted: 1, byCategory: [], items: [item] });
    assert.equal(w.said('val-summary').replaceAll('\u00a0', ' '), 'Total value 2.469,00 <€> Book value 0,00 <€> Items costed 1');
    assert.deepEqual(w.cells()[0].slice(3).map(text => text.replaceAll('\u00a0', ' ')), ['1.234,50 <€>', '2.469,00 <€>', '0,00 <€>']);
});

test('valuation: no costs yet, no currency, a currency with signs of HTML, and no answer', async () => {
    const none = { currency: '', totalValue: 0, totalBookValue: 0, itemsCosted: 0, byCategory: [], items: [] };
    const w = valuation(); await w.answer(200, none); assert.deepEqual([w.said('val-summary'), w.state()], ['Total value $0.00 Book value $0.00 Items costed 0', [true, false, 0]]);
    const odd = valuation(); await odd.answer(200, { ...none, currency: '<i>' }); assert.match(odd.said('val-summary'), /^Total value <i>0\.00 /);
    for (const failure of [500, 403, 401, lost]) { const bad = valuation(); await bad.answer(failure); assert.deepEqual([bad.said('val-error'), bad.said('val-summary'), bad.state()], ['Could not load valuation.', '', [false, true, 0]]); }
});

test('forecast: how long each consumable lasts, one that ends within 14 days marked', async () => {
    const w = forecast(), item = (name, quantity, avgDailyUse, daysRemaining) => ({ name, quantity, avgDailyUse, daysRemaining, runOutDate: '2027-03-04T12:00:00.000Z' });
    assert.deepEqual(await w.answer(200, [item('Tape <b>', 0, 0.333333, 0), item('Glue', 28, 2, 14), item('Oil', 5000, 1234.567, 14.2)]), ['GET', '/api/forecast', undefined]);
    assert.deepEqual(w.cells(), [['Tape <b>', '0', '0.33', '0', '3/4/2027'], ['Glue', '28', '2.00', '14', '3/4/2027'], ['Oil', '5000', '1234.57', '14', '3/4/2027']]);
    assert.deepEqual(w.byId('fc-tbody').children.map(row => [row.className, row.querySelectorAll('.il-st-bad').length]), [['fw-semibold', 1], ['fw-semibold', 1], ['', 0]]); assert.deepEqual(w.state(), [true, true, 3]);
});

test('forecast: nothing used yet, and no answer', async () => {
    const w = forecast(); await w.answer(200, []); assert.deepEqual(w.state(), [true, false, 0]);
    for (const failure of [500, 403, lost]) { const bad = forecast(); await bad.answer(failure); assert.deepEqual([bad.said('fc-error'), bad.state()], ['Could not load forecast.', [false, true, 0]]); }
});
