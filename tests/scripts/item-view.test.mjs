// What the view of an item writes (server/browser/inventory-detail.ts, inventory-book.ts): text in markup, a date until which it is good, and
// the lists of who has it and of what is in a kit. In the browser: tests/e2e/t-item-form.mjs. Run with: node --test tests/scripts/*.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { ITEM_WINDOW, load } from './script-page.mjs';

const element = (more = {}) => ({ innerHTML: '', dataset: {}, classList: { toggle() {} }, querySelectorAll: () => [], ...more });
function view(elements = {}) {
    const page = load(['site.js', ...ITEM_WINDOW, 'location-card.js', 'parts-card.js', 'unit-card.js'], {}, elements);
    page.t = (text, ...values) => text.replace(/\{(\d+)\}/g, (_, i) => values[i]);
    page.tn = (n, one, many) => page.t(n === 1 ? one : many, n);
    page.fmtUtc = at => `day ${at}`;
    return page;
}

test('any value is text in markup and in an attribute', () => {
    const page = view();
    assert.equal(page.esc('<a href="x">\'&amp;'), '&lt;a href=&quot;x&quot;&gt;\'&amp;amp;');
    assert.deepEqual([page.esc(0), page.esc(null), page.esc(undefined)], ['0', 'null', 'undefined']);
});

test('a date says when it is over or soon will be, and is only shown when that is far off or it is none', () => {
    const page = view(), at = days => { const d = new Date(); d.setDate(d.getDate() + days); return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map(n => String(n).padStart(2, '0')).join('-'); };
    const says = days => page.formatExpiry(at(days)).match(/<\/i>([^<]*)<\/span>/)?.[1] ?? null;
    assert.deepEqual([-400, -1, 0, 1, 30, 31].map(days => page.daysLeft(at(days))), [-400, -1, 0, 1, 30, 31]);
    assert.deepEqual([-1, 0, 1, 30, 31].map(says), ['Expired', 'Expires today', 'Expires in 1 day', 'Expires in 30 days', null]);
    assert.ok(page.formatExpiry(at(-1)).includes('il-st-bad') && page.formatExpiry(at(1)).includes('il-st-warn') && !page.formatExpiry(at(31)).includes('<'));
    assert.deepEqual([page.daysLeft('soon'), page.formatExpiry('<soon>')], [NaN, '&lt;soon&gt;']);
});

test('who has an item: from four on the first three and a button, what is lost with its day where it is known, and the buttons of the role', () => {
    const list = element(), lost = element(), page = view({ 'active-checkouts-list': list, 'lost-checkouts-list': lost });
    const rec = (id, days, more = {}) => ({ id, quantity: 1, checkedOutBy: `P<${id}>`, checkedOutAt: new Date(Date.now() - days * 864e5 - 1000).toISOString(), notes: null, jobNumber: null, ...more });
    const may = (write, book) => vm.runInContext(`_canWrite = ${write}; _canBook = ${book}`, page), count = (el, text) => el.innerHTML.split(text).length - 1;
    may(true, true); page.buildActiveCheckouts([rec(1, 0), rec(2, 1), rec(3, 2)]);
    for (const text of ['<b>P&lt;1&gt;</b>', '>today<', '>1 day ago<', '>2 days ago<', 'handleMarkLost(3)', 'handleCheckIn(3, false)', 'id="ci-notes-3"']) assert.ok(list.innerHTML.includes(text), text);
    assert.deepEqual([count(list, 'il-out d-none'), count(list, 'showAllOut')], [0, 0]);
    page.buildActiveCheckouts([rec(9, -0.01)]); assert.ok(list.innerHTML.includes('>today<') && !list.innerHTML.includes('ago<'), 'the clock of the server is ahead');
    page.buildActiveCheckouts([1, 2, 3, 4, 5].map(id => rec(id, 0))); assert.deepEqual([count(list, 'il-out d-none'), count(list, 'Show all 5')], [2, 1]);
    page.buildLostCheckouts([rec(7, 9, { quantity: 4, checkedInAt: '2026-01-02', notes: 'gone' }), rec(8, 9)]);
    for (const text of ['>lost day 2026-01-02<', '>gone<', 'handleWriteOff(7, 4)', 'handleMarkFound(8)', 'id="found-notes-8"']) assert.ok(lost.innerHTML.includes(text), text);
    assert.equal(count(lost, '>lost '), 1);
    may(false, true); page.buildActiveCheckouts([rec(1, 0)]); page.buildLostCheckouts([rec(7, 9)]);
    assert.deepEqual([count(list, 'Mark Lost'), count(list, 'handleCheckIn'), count(lost, '<button'), count(lost, '<input')], [0, 1, 0, 0], 'Staff');
    may(false, false); page.buildActiveCheckouts([rec(1, 0)]); assert.deepEqual([count(list, '<button'), count(list, '<input')], [0, 0], 'a Viewer');
});

test('what is in a kit: how many each needs and there are, in red where they are too few', () => {
    const el = element(), page = view({ 'actions-kit': el }), line = (name, itemType, perKitQuantity, availableQuantity) => ({ name, itemType, perKitQuantity, availableQuantity });
    page.populateKitView({ components: [line('Bit <1>', 'Reusable', 2, 2), line('Tape', 'Consumable', 3, 2)], activeKitCheckouts: null });
    const rows = [...el.innerHTML.matchAll(/<tr>\s*<td>.*?<\/tr>/gs)].map(m => m[0]);
    assert.deepEqual([rows.length, rows.map(row => row.includes('text-danger')), rows.map(row => row.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim())], [2, [false, true], ['Bit &lt;1&gt; Reusable 2 2', 'Tape Consumable 3 2']]);
    assert.ok(!el.innerHTML.includes('Checked-out Kits'));
    page.populateKitView({ components: null, activeKitCheckouts: null }); assert.ok(el.innerHTML.includes('This kit has no items.'));
});
