// Where something is, as the browser scripts write it (#23): a location inside another one is read as "Box 7, on Shelf A" on
// every card and in every list, escaped, and one that is in none as before. Run with: node --test tests/scripts/*.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate } from 'node:timers/promises';
import vm from 'node:vm';
import { ITEM_WINDOW, load, run, webText } from './script-page.mjs';
import { plain, whole } from './scan-page.mjs';

const NAME = 'Box <7>', ONE = ['Shelf A'], THREE = ['Crate', 'Shelf A', 'Room & 1'];
const FULL = [[ONE, 'Box <7>, on Shelf A'], [THREE, 'Box <7>, on Crate, on Shelf A, on Room & 1']];
const escaped = text => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const filled = (text, ...values) => text.replace(/\{(\d+)\}/g, (whole, i) => values[i] ?? whole);
const at = locationIn => ({ location: NAME, ...(locationIn ? { locationIn } : {}) });

// The scripts in an empty page whose elements keep what is written into them; what a card asks of the rest of the page does nothing
function cards(...scripts) {
    const page = load(['site.js', 'location-card.js', 'parts-card.js', 'box-card.js', 'unit-card.js', 'write-off.js', 'scan-pieces.js', 'scan-list-core.js', ...scripts]), all = {}, first = page.document.getElementById;
    page.document.getElementById = id => all[id] ??= first(id);
    page.document.createElement = () => first('new');
    Object.assign(page, { t: filled, tn: (n, one, many, ...more) => filled(n === 1 ? one : many, n, ...more), fmtUtc: date => date.slice(0, 10), $: page.document.getElementById, esc: page.escHtml });
    // One function of a script that needs the whole page to load
    const only = (file, name) => vm.runInContext(webText(`js/${file}`).match(new RegExp(`^    function ${name}\\([\\s\\S]*?^    }$|^function ${name}\\([\\s\\S]*?^}$`, 'm'))[0], page);
    const nothing = (...names) => names.forEach(name => { page[name] = () => {}; });
    return { page, only, nothing, el: page.document.getElementById };
}

// The same but for the place: how often it is there is counted, and without another location above it the name stands alone
function reads(show, times, { text = escaped } = {}) {
    const alone = show();
    assert.equal(alone.split(text(NAME)).length - 1, times, alone);
    assert.doesNotMatch(alone, /, on /);
    for (const [above, full] of FULL) {
        const parts = show(above).split(text(full));
        assert.equal(parts.length - 1, times, full);
        assert.equal(parts.join(text(NAME)), alone);
    }
}

test('the text of a place: every place it is in from the inside out, nothing for none, a name with braces as it is', () => {
    const { page } = cards(), { placeText } = page;
    for (const [above, full] of FULL) assert.equal(placeText(at(above)), full);
    assert.deepEqual([placeText(at()), placeText(at([])), placeText({ location: null }), placeText({ location: '' }), placeText({}), placeText({ location: '{1}', locationIn: ['{0}'] })], [NAME, NAME, '', '', '', '{1}, on {0}']);
    page.t = (text, ...values) => filled(text === '{0}, on {1}' ? '{0}, in {1}' : text, ...values);
    assert.equal(placeText(at(THREE)), 'Box <7>, in Crate, in Shelf A, in Room & 1');
});

test('who has it: the check place with the places it is in, only while it is in check there', () => {
    const { holderText } = cards().page;
    reads(above => holderText({ checkedOutBy: 'In check: x', check: { id: 9, name: NAME, ...(above ? { locationIn: above } : {}) } }), 1, { text: text => text });
    assert.deepEqual([holderText({ checkedOutBy: 'Anna' }), holderText({ checkedOutBy: 'x', check: { id: null, name: null } })], ['Anna', 'In check']);
});

test('the item in the view, in the scan window, on the Terminal and in the desk field', () => {
    const { page, only, nothing, el } = cards(...ITEM_WINDOW, 'scanner-item.js', 'terminal-item.js'), item = above => ({ id: 1, name: 'Drill', sku: 'D-1', itemType: 0, quantity: 1, ...at(above) });
    nothing('clearCard', 'loadScanSafety', 'updateItemImage', 'updateScanStockBadge', 'updateStockBadge', 'hideAllCards', 'loadItemSafety', 'renderConsumable', 'statCell');
    Object.assign(page, { cameraScan: {}, currentItem: null, cardItem: null });
    reads(above => { page.showHead({ ...item(above), itemType: 'Consumable' }); return el('item-line').innerHTML; }, 1);
    reads(above => { page.showDetails({ ...item(above), itemType: 'Consumable' }); return el('modal-detail-location').textContent; }, 1, { text: text => text });
    page.showDetails({ itemType: 'Consumable' });
    assert.equal(el('modal-detail-location').textContent, '-');
    // Written before anything the rest of the page does for the card
    const line = (show, id) => above => { try { show(item(above)); } catch { /* the rest of the card needs the whole page */ } return el(id).textContent; };
    reads(line(page.loadItemStatus, 'item-meta'), 1, { text: text => text });
    reads(line(page.loadItem, 'term-item-meta'), 1, { text: text => text });
    assert.equal(line(page.loadItem, 'term-item-meta')(ONE), 'Box <7>, on Shelf A · D-1');
    page.KINDS = [['icon', 'Consumable']];
    only('desk-field.js', 'cells');
    reads(above => page.cells({ item: item(above) }).join('|'), 1, { text: text => text });
});

test('the lists of matches in the scan window and on the Terminal', () => {
    const { page, only, nothing, el } = cards('scanner-item.js'), items = above => [{ id: 1, name: 'Drill', availableQuantity: 1, itemType: 1, ...at(above) }, { id: 2, name: 'Saw', availableQuantity: 1, itemType: 1, location: null }];
    nothing('clearCard', 'hideAllCards');
    Object.assign(page, { isLocationLabel: () => false, listOn: () => false });
    only('scanner-item.js', 'showPickDialog');
    only('terminal.js', 'showPicker');
    reads(above => { page.showPickDialog(items(above), 'x'); return el('search-results-list').innerHTML; }, 1);
    reads(above => { page.showPicker(items(above)); return el('term-picker-list').innerHTML; }, 1);
});

test('what can be checked out on the overview, and its filter, which finds what is in a box by the shelf', async () => {
    const { page, el } = cards(), drawn = new Map(), found = [];
    Object.assign(page, { URLSearchParams, pgInit() {} });
    run(page, 'dashboard.js');
    el('avail').hasAttribute = () => true;
    for (const above of [undefined, ONE, THREE]) {
        const items = [{ id: 1, name: 'Drill', availableQuantity: 1, categoryName: null, ...at(above) }, { id: 2, name: 'Saw', availableQuantity: 1, categoryName: null, location: null }];
        page.fetch = async () => Response.json(items);
        const filter = async text => { el('avail-filter').value = text; page.filterAvailItems(); page.loadAvailableItems(); await setImmediate(); return el('avail-rows').innerHTML; };
        drawn.set(above, await filter(''));
        el('avail-rows').innerHTML = '';
        found.push((await filter('shelf a')).split('<li').length - 1);
    }
    reads(above => drawn.get(above), 1);
    assert.deepEqual(found, [0, 1, 1]);
});

test('one piece: on its card and in the question whose it is', () => {
    const { page, el } = cards();
    const held = above => ({ id: 3, quantity: 1, checkedOutBy: 'In check: x', checkedOutAt: '2026-12-10T08:00:00Z', check: { id: 9, name: NAME, ...(above ? { locationIn: above } : {}) } });
    const piece = (above, unit = {}, item = {}) => ({ id: 7, name: 'Drill', itemType: 1, availableQuantity: 1, location: 'Other', activeCheckouts: [], lostCheckouts: [], serials: { active: 1, withoutNumber: 0, outWithout: 1 },
        ...item, unit: { id: 1, serialNumber: 'FXC', state: 'free', maybeOut: true, record: null, history: [], ...at(above), ...unit } });
    const card = item => { const box = el('card'); Object.assign(box, { setAttribute() {}, addEventListener() {}, querySelector: () => null }); page.document.createElement = () => box; return page.unitCard(item, { book: true }, { btn: '', risk: '' }, {}).innerHTML; };
    reads(above => card(piece(above)), 1);
    reads(above => card(piece(above, { state: 'check', record: held(above) })), 2);
    reads(above => card(piece(null, { location: 'Shelf B' }, { activeCheckouts: [held(above)] })), 1);
    // "Scan several" asks the same
    reads(above => page.scanListCore.meaning({ item: piece(null, { location: 'Shelf B' }, { activeCheckouts: [held(above)] }), quantity: 1, recordId: null }, null).ask[0].label, 1, { text: text => text });
    // and names it for an item without numbers
    const drill = above => ({ id: 7, name: 'Drill', itemType: 1, availableQuantity: 2, location: 'Shelf B', activeCheckouts: [held(above), { id: 4, quantity: 1, checkedOutBy: 'Anna', checkedOutAt: '2026-12-10T08:00:00Z' }] });
    reads(above => page.scanListCore.meaning({ item: drill(above), quantity: 1, recordId: null }, null).ask[0].checkedOutBy, 1, { text: text => text });
});

test('a scanned shelf names where the item is now; that it is already here goes by the name alone', () => {
    const { page } = cards(), shelf = { id: 4, name: 'Shelf C', canMove: true, contents: [] };
    const offer = (item, location = shelf) => {
        const box = { classList: { add() {} }, querySelectorAll: () => [], querySelector: () => ({ addEventListener() {}, before() {} }) };
        page.showLocationCard(box, location, item, { title: '', move: '', row: '' }, {});
        return box.innerHTML;
    };
    const item = { id: 7, name: 'Drill', itemType: 1, availableQuantity: 1, checkedOutCount: 0 };
    reads(above => offer({ ...item, ...at(above) }), 1);
    reads(above => offer({ ...item, location: 'Other', unit: { id: 1, serialNumber: 'FXC', state: 'free', ...at(above) } }), 1);
    for (const above of [undefined, ONE]) assert.match(offer({ ...item, ...at(above) }, { ...shelf, name: NAME }), /Drill is already here\./);
});

test('the rows of "Scan several": the place of the item or of the piece in full, its usual place by the name alone', async () => {
    const lent = { id: 1, quantity: 1, checkedOutBy: 'Anna', checkedOutAt: '2026-12-10T08:00:00Z' };
    const codes = above => ({ SAW: { id: 1, name: 'Saw', sku: 'SAW', itemType: 1, quantity: 2, availableQuantity: 1, activeCheckouts: [lent], ...at(above) },
        FXC: { id: 7, name: 'Drill', sku: 'DRL', itemType: 1, quantity: 1, availableQuantity: 1, location: 'Other', activeCheckouts: [], serials: { active: 1, withoutNumber: 0, outWithout: 0 },
            unit: { id: 1, serialNumber: 'FXC', state: 'free', record: null, history: [], ...at(above) } }, LOC00002: { id: 2, name: 'Shelf B', contents: [] } });
    const rows = async above => { const t = whole(codes(above)); for (const code of ['SAW', 'FXC', 'LOC00002']) t.scans.code(code); await t.scans.settled(); return plain(t.rows()); };
    const alone = await rows();
    assert.equal(alone.length, 2);
    assert.match(alone[0], /^DrillS\/N FXC · DRL · Box <7>Moves 1 piece/);
    assert.match(alone[1], /^SawSAW · Box <7>Return from Anna\. Usual place stays Box <7>/);
    for (const [above, full] of FULL) {
        const nested = await rows(above);
        assert.deepEqual(nested.map(text => text.split(full).length - 1), [1, 1]);
        assert.deepEqual(nested.map(text => text.replace(full, NAME)), alone);
    }
});
