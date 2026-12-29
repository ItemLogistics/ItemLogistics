// The card of one piece with a serial number (#10, unit-card.js) by state and role, and the card of a scanned shelf with single
// pieces on it (location-card.js). Run with: node --test tests/scripts/*.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { plain, later } from './scan-page.mjs';
import { webText } from './script-page.mjs';

const text = markup => markup.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
// An element with as much of the page as the cards use: what is in it is its markup, and a press finds the button by its attributes
function element() {
    const listeners = [], own = [];
    const all = (el, name) => [...el.innerHTML.matchAll(new RegExp(`<button[^>]*\\bdata-${name}(?:="(\\d+)")?[^>]*>`, 'g'))].map(m =>
        own.find(b => b.tag === m[0]) ?? own[own.push({ tag: m[0], dataset: { [name]: m[1] }, addEventListener(type, f) { this.click = f; } }) - 1]);
    return {
        innerHTML: '', classList: { add() {} }, attributes: {}, setAttribute(name, value) { this.attributes[name] = value; }, addEventListener: (type, f) => listeners.push(f),
        querySelectorAll(selector) { return all(this, selector.slice(6, -1)); }, querySelector(selector) { return all(this, selector.slice(6, -1))[0] ?? null; },
        press(act, nth = 0) {
            const at = [...this.innerHTML.matchAll(/data-act="([\w-]+)" data-at="(\d+)"/g)].filter(m => m[1] === act)[nth];
            assert.ok(at, `no ${act}`);
            listeners.forEach(f => f({ target: { closest: () => ({ dataset: { act, at: at[2] } }) } }));
        }
    };
}
const page = { console, Date, Intl, navigator: { languages: ['en'] }, document: { documentElement: { lang: 'en' }, createElement: element }, fmtUtc: at => at.slice(0, 10),
    escHtml: s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;') };
page.window = page;
vm.createContext(page);
for (const name of ['i18n.js', 'tag-input.js', 'location-card.js', 'parts-card.js', 'box-card.js', 'unit-card.js', 'write-off.js', 'scan-pieces.js', 'scan-machines.js', 'scan-list-core.js'])
    vm.runInContext(webText(`js/${name}`), page);
// Writing off has a test of its own (write-off.test.mjs): here only who has it on the card
let offered = 0;
page.writeOffRow = () => { offered++; return null; };

const out = (id, checkedOutBy, more = {}) => ({ id, checkedOutBy, quantity: 1, checkedOutAt: `2026-12-${10 + id}T08:00:00Z`, checkedInAt: null, jobNumber: null, ...more });
const drill = (more = {}) => ({ id: 7, name: 'Drill', itemType: 1, quantity: 5, availableQuantity: 3, location: 'Shelf A', activeCheckouts: [], lostCheckouts: [], serials: { active: 3, withoutNumber: 0, outWithout: 0 }, ...more });
const piece = (unit = {}, item = {}) => drill({ unit: { id: 1, serialNumber: 'FXC', state: 'free', location: 'Shelf A', maybeOut: false, record: null, history: [], ...unit }, ...item });
const viewer = {}, staff = { book: true }, manager = { book: true, manage: true };
function card(item, can, on = {}) {
    const did = [], note = name => (r, isLinked) => did.push([name, r.id, ...(isLinked === undefined ? [] : [isLinked])]);
    const box = page.unitCard(item, can, { btn: 'go', risk: 'risk' }, { back: note('back'), found: note('found'), link: note('link'), ...on });
    return { box, did, says: text(box.innerHTML), acts: [...box.innerHTML.matchAll(/data-act="([\w-]+)"/g)].map(m => m[1]) };
}

test('a free piece that may be out without a number: not said to be on the shelf, and the answer for a checkout', () => {
    const anna = { activeCheckouts: [out(1, 'Anna')] }, can = (there, records = [1], lost = false) => piece({ maybeOut: true, canBe: { there, records, lost } }, anna);
    const WHERE = 'Some pieces of Drill are out without a serial number. Choose where S/N FXC was.';
    const both = card(can(true), staff), away = card(can(false), staff);
    assert.ok(both.says.startsWith(`S/N FXC Maybe on the shelf Shelf A ${WHERE} It was on the shelf This is the one from Anna`), both.says);
    // Only one place is left, so it says which, and nothing is asked: a hand-out could only be refused (canTake, for the forms)
    assert.ok(away.says.startsWith('S/N FXC Not on the shelf Shelf A S/N FXC is already checked out to Anna. This is the one from Anna'), away.says);
    const isLost = card(can(false, [], true), staff), two = card(piece({ canBe: { there: false, records: [1, 2], lost: false } }, { activeCheckouts: [out(1, 'Anna'), out(2, 'Ben')] }), staff);
    assert.ok(isLost.says.startsWith('S/N FXC Not on the shelf Shelf A S/N FXC is marked as lost. Mark it as found first.'), isLost.says);
    assert.ok(two.says.startsWith(`S/N FXC Not on the shelf Shelf A ${WHERE} This is the one from Anna`), two.says);
    assert.deepEqual([can(true).unit, can(false).unit, piece().unit, piece({ state: 'out' }).unit].map(page.canTake), [true, false, true, false]);
    assert.deepEqual([both, away].map(c => [c.acts, c.box.innerHTML.includes('data-there')]), [[['link-back'], true], [['link-back'], false]]);
    // Nothing to answer: with none there, and for somebody who books nothing
    for (const c of [card({ ...can(true), availableQuantity: 0 }, staff), card(can(true), viewer)]) assert.ok(!c.box.innerHTML.includes('data-there') && !c.says.includes(WHERE), c.says);
    // Once in the form of the item window, only when the shelf is possible; what a checkout says then
    const form = (chosen, has = false) => { const put = []; return { put, querySelector: q => (q === '[data-there]' ? has : q === '[data-there]:checked' && chosen) || null, insertAdjacentHTML: (at, html) => put.push(html) }; };
    const asked = [[can(true).unit, false], [can(true).unit, true], [can(false).unit, false], [piece().unit, false], [undefined, false]].map(([unit, has]) => { const box = form(false, has); page.askThere(box, unit); return box.put.length; });
    assert.deepEqual(asked, [1, 0, 0, 0, 0]);
    assert.deepEqual([true, false].map(chosen => page.saidThere(form(chosen))), [0, null]);
});

test('a free piece: its number and its place, nothing to press', () => {
    for (const can of [viewer, staff, manager]) {
        offered = 0;
        const c = card(piece({ location: 'Shelf <B>' }), can);
        assert.deepEqual([c.says, c.acts], ['S/N FXC On the shelf Shelf &lt;B&gt;', []]);
        assert.equal(String(c.box.attributes['data-unit']), '1', 'the card names its piece');
        assert.equal(offered, can.manage ? 1 : 0, 'written off by Admin and Manager only (#455)');
    }
    assert.equal(card(piece({ location: null }), staff).says, 'S/N FXC On the shelf no location yet');
    const none = piece({}, { availableQuantity: 0, serials: { active: 3, withoutNumber: 0, outWithout: 2 } });
    assert.match(card(none, staff).says, /S\/N FXC cannot be handed out: nothing of Drill is available. Return the piece first.$/);
});

test('out, in check: who has it since when, and it comes back from its own record only', () => {
    const others = [out(3, 'Ben')], lent = piece({ state: 'out', record: out(1, 'Anna <x>', { jobNumber: 'J1' }) }, { activeCheckouts: others });
    assert.deepEqual([card(lent, viewer).says, card(lent, viewer).acts], ['S/N FXC Checked Out Shelf A Anna &lt;x&gt; 2026-12-11 · Job J1', []]);
    // What it belongs to of what is agreed with the client (#461), under the name of that module; a page that does not know the module says nothing
    const under = card.bind(null, piece({ state: 'out', record: out(1, 'Anna', { jobNumber: 'J1', service: { id: 3, name: 'SLA <b>' } }) }), viewer);
    assert.equal(under().says, 'S/N FXC Checked Out Shelf A Anna 2026-12-11 · Job J1');
    page.serviceNames = { one: 'Contract' };
    assert.equal(under().says, 'S/N FXC Checked Out Shelf A Anna 2026-12-11 · Job J1 · Contract: SLA &lt;b&gt;');
    delete page.serviceNames;
    const c = card(lent, staff);
    assert.deepEqual(c.acts, ['back']);
    c.box.press('back');
    assert.deepEqual(c.did, [['back', 1, false]]);
    // Mark Lost only where the card has it, and only for the roles that may
    assert.deepEqual([card(lent, manager).acts, card(lent, manager, { lost() {} }).acts, card(lent, staff, { lost() {} }).acts], [['back'], ['lost', 'back'], ['back']]);
    const held = card(piece({ state: 'check', record: out(1, 'In check: Returns', { check: { id: 9, name: 'Returns' } }) }), staff);
    assert.match(held.says, /^S\/N FXC In check Shelf A .*Returns .*OK, back to stock$/);
});

test('lost: who had it and when it was lost; Admin and Manager find it, Staff read who has to', () => {
    const lost = piece({ state: 'lost', record: out(1, 'Anna', { isLost: true, checkedInAt: '2026-12-20T08:00:00Z' }) });
    const c = card(lost, manager); c.box.press('found');
    assert.deepEqual([c.says, c.acts, c.did], ['S/N FXC Lost Shelf A Anna lost 2026-12-20 Mark Found', ['found'], [['found', 1]]]);
    for (const can of [staff, viewer]) assert.deepEqual([card(lost, can).says, card(lost, can).acts], ['S/N FXC Lost Shelf A Anna lost 2026-12-20 An admin or manager has to mark it as found.', []]);
});

test('others are out without a number: one tap links the piece and takes it back, but never from a checkout it came back after', () => {
    const here = { id: 9, name: 'Returns' }, item = { activeCheckouts: [out(5, 'Cem'), out(4, 'In check: Returns', { check: here }), out(3, 'In check: Returns', { check: here }), out(2, 'Anna', { quantity: 2 }),
        out(1, 'Ben', { unit: { id: 2, serialNumber: 'FXD' } }), out(6, 'Dana', { unit: { id: 3, serialNumber: 'OLD', removed: true } })] };
    const c = card(piece({}, item), staff);
    assert.deepEqual([...c.box.innerHTML.matchAll(/This is the one from \w+|It was in check at \w+/g)].map(m => m[0]), ['This is the one from Anna', 'It was in check at Returns', 'This is the one from Cem', 'This is the one from Dana']);
    [0, 1, 2, 3].forEach(i => c.box.press('link-back', i));
    assert.deepEqual(c.did, [2, 3, 5, 6].map(id => ['back', id, true]));
    assert.deepEqual(card(piece({}, item), viewer).acts, []);
    const back = card(piece({ history: [out(1, 'Eva', { checkedInAt: '2026-12-14T09:00:00Z' })] }, item), staff);
    back.box.press('link-back');
    assert.deepEqual([back.acts, back.did], [['link-back', 'link-back'], [['back', 5, true]]], 'it was on the shelf on the 14th');
});

test('one of two parts in the machine of a client: the buttons say which one is expected back, and why it cannot be handed out', () => {
    const pc = { clientMachineId: 1, machine: 'Office PC (S/N PC-1)', in: [], state: 'out', holder: 'Ada Miller', client: { id: 4, name: 'Ada Miller' } };
    const item = { activeCheckouts: [out(2, 'Office PC (S/N PC-1)', { installed: { ...pc, stays: false, comesBack: true } }), out(1, 'Office PC (S/N PC-1)', { installed: { ...pc, stays: true } })] };
    const c = card(piece({ canBe: { there: false, records: [1, 2], lost: false } }, item), staff);
    assert.deepEqual([...c.box.innerHTML.matchAll(/This is the one from [^<]+/g)].map(m => m[0].trim()), ['This is the one from Office PC (S/N PC-1)', 'This is the one from Office PC (S/N PC-1) · Expected back']);
    assert.ok(c.says.includes('S/N FXC is installed in Office PC (S/N PC-1). Take it out first.') && !c.says.includes('Choose where'), c.says);
    c.box.press('link-back', 1);
    assert.deepEqual(c.did, [['back', 2, true]]);
});

test('lost without a number: Admin and Manager say it is this piece; not from a lost checkout that names its own', () => {
    const lost = [out(1, 'Anna', { isLost: true, checkedInAt: '2026-12-20T08:00:00Z' }), out(2, 'Ben', { isLost: true, unit: { id: 2, serialNumber: 'FXD' } }), out(3, 'Cem', { isLost: true })];
    const c = card(piece({}, { lostCheckouts: lost }), manager); c.box.press('link', 1);
    assert.deepEqual([c.says, c.did], ['S/N FXC On the shelf Shelf A This is one of the lost pieces Anna · 2026-12-20 Cem', [['link', 3]]]);
    assert.deepEqual([card(piece({}, { lostCheckouts: lost }), staff).acts, card(piece({ state: 'out', record: out(4, 'Eva') }, { lostCheckouts: lost }), manager).acts], [[], ['back']]);
});

test('removed: said, with its history and nothing to press', () => {
    const c = card(piece({ state: 'removed', location: null, history: [out(1, 'Anna', { checkedInAt: '2026-12-20T08:00:00Z' })] }, { serials: undefined, lostCheckouts: [out(3, 'Cem')], activeCheckouts: [out(2, 'Ben')] }), manager);
    assert.deepEqual([c.says, c.acts], ['S/N FXC This number was removed from the item. Checkout History (1) Anna 2026-12-11 – 2026-12-20', []]);
});

test('the same: the item and its piece; the label of an item whose pieces on the shelf all have a number needs one', () => {
    assert.deepEqual([page.samePiece(drill(), drill()), page.samePiece(piece(), piece()), page.samePiece(piece(), drill()), page.samePiece(piece(), piece({ id: 2 })), page.samePiece(null, drill())], [true, true, false, false, false]);
    assert.deepEqual([page.needsSerial(drill()), page.needsSerial(piece()), page.needsSerial(drill({ serials: undefined })), page.needsSerial(drill({ availableQuantity: 0 })),
        page.needsSerial(drill({ serials: { active: 2, withoutNumber: 1, outWithout: 0 } }))], [true, false, false, false, false]);
    assert.deepEqual([page.serialText({}), page.serialText({ unit: { serialNumber: 'FXC' } })], ['', 'S/N FXC']);
});

// ── The card of a shelf ──
const saw = { id: 1, name: 'Saw', location: 'Shelf A', availableQuantity: 2 }, shelfA = contents => ({ id: 4, name: 'Shelf A', canMove: true, contents });
function shelf(location, item) {
    const box = element(), did = [];
    page.apiSend = async (url, body) => { did.push([url, plain(body)]); return {}; };
    page.showLocationCard(box, location, item, { title: 't', move: 'm', row: 'r' }, { open: (id, unit) => did.push([id, unit?.id ?? null]), moved: () => did.push('moved'), failed: message => did.push(message) });
    return { box, did, says: text(box.innerHTML) };
}

test('a shelf: items with their place there, then single pieces of others, each opened as that piece', () => {
    const pieces = [{ id: 11, serialNumber: 'FXC' }, { id: 12, serialNumber: 'FXD' }];
    const s = shelf(shelfA([{ id: 7, name: 'Drill', location: 'Shelf B', availableQuantity: 3, pieces }, saw, { id: 2, name: 'Lamp', location: 'Shelf A', availableQuantity: 1, pieces: [{ id: 13, serialNumber: 'LP' }] }]), null);
    assert.equal(s.says, 'Shelf A 2 items have their place here: Saw 2 avail Lamp S/N LP 1 avail Single pieces here: Drill S/N FXC Drill S/N FXD');
    for (const button of [...s.box.querySelectorAll('[data-item]'), ...s.box.querySelectorAll('[data-piece]')]) button.click();
    assert.deepEqual(plain(s.did), [[1, null], [2, null], [7, 11], [7, 12]]);
    assert.equal(shelf(shelfA([{ id: 7, name: 'Drill', location: null, availableQuantity: 3, pieces: pieces.slice(1) }]), null).says, 'Shelf A Single pieces here: Drill S/N FXD');
    assert.doesNotMatch(shelf(shelfA([saw]), null).box.innerHTML, /Single|data-piece|S\/N/);
});

test('a check place: the numbers of what is in check there, and a single one opens as that piece', () => {
    const held = (more = {}) => ({ id: 7, name: 'Drill', location: 'Shelf B', availableQuantity: 0, inCheck: 1, pieces: [{ id: 11, serialNumber: 'FXC' }], ...more });
    const s = shelf({ ...shelfA([held()]), name: 'Returns', check: true }, null); s.box.querySelector('[data-item]').click();
    assert.deepEqual([s.says, plain(s.did)], ['Returns Check place 1 item is in check here: Drill S/N FXC ×1', [[7, 11]]]);
    const two = shelf({ ...shelfA([held({ inCheck: 2 })]), check: true }, null); two.box.querySelector('[data-item]').click();
    assert.deepEqual(plain(two.did), [[7, null]], 'one of the two has no number');
});

test('a scanned piece moves alone, from its own place; an item without one as before', async () => {
    const moved = async (item, on = shelfA([])) => { const s = shelf(on, item); s.box.querySelector('[data-move]')?.click(); await later(); return s; };
    let s = await moved(piece({ location: 'Shelf B' }));
    assert.match(s.says, /Drill \(S\/N FXC\) \(now: Shelf B\) Move to Shelf A/);
    assert.deepEqual(plain(s.did), [['/api/inventory/move', { itemId: 7, locationId: 4, unitId: 1 }], 'moved']);
    assert.match(shelf(shelfA([]), piece()).says, /Drill \(S\/N FXC\) is already here\./);
    assert.match(shelf(shelfA([]), piece({ state: 'out', location: null, record: out(1, 'Anna') })).says, /no location yet\) This changes its usual place/);
    assert.doesNotMatch(shelf(shelfA([]), piece({ location: 'Shelf B' }, { checkedOutCount: 1, availableQuantity: 2 })).says, /This changes its usual place/, 'the others are out, not this one');
    assert.doesNotMatch(shelf(shelfA([]), piece({ state: 'removed', location: null })).says, /Move to/);
    s = await moved(drill({ location: 'Shelf B', serials: undefined }));
    assert.deepEqual(plain(s.did[0]), ['/api/inventory/move', { itemId: 7, locationId: 4 }]);
});

test('the additional number of a piece: under the name of the page, or that of the app on a page that was open before the module was on', () => {
    const unit = { assetNumber: 'INV <1>' }, says = () => [page.assetText(unit), card(piece(unit), viewer).says, text(page.assetHtml(unit))];
    assert.deepEqual([undefined, {}, { assetNumber: null }].map(page.assetText), ['', '', '']);
    const as = name => [`${name}: INV <1>`, `S/N FXC On the shelf ${name}: INV &lt;1&gt; Shelf A`, `${name}: INV &lt;1&gt;`];
    assert.deepEqual(says(), as('Inventory number'));
    page.assetNumberName = 'Asset tag';
    assert.deepEqual(says(), as('Asset tag'));
    delete page.assetNumberName;
});

test('the condition of a piece (#455): in the words of whoever keeps the list, for everybody, and nothing of it without one', () => {
    const unit = { condition: { id: 1, name: '<b>Broken' }, conditions: [{ id: 1, name: '<b>Broken' }] };
    assert.equal(card(piece(unit), viewer).says, 'S/N FXC On the shelf Shelf A Condition: &lt;b&gt;Broken');
    for (const none of [{}, { condition: null }, { condition: null, conditions: unit.conditions }]) assert.ok(!card(piece(none), viewer).box.innerHTML.includes('ondition'));
    assert.deepEqual([{}, { condition: null }].map(page.conditionHtml), ['', '']);
    // The colour that was chosen for it, in the card, at the pieces of a list and in what there is to choose; an answer from before there were any has none
    const red = { id: 1, name: '<b>Broken', color: '#dc3545' }, pill = '<span class="badge rounded-pill" style="background:#dc3545">&lt;b&gt;Broken</span>', automatic = page.tagPillHtml('<b>Broken');
    assert.ok(!automatic.includes('#dc3545') && page.conditionHtml(unit).includes(automatic) && page.conditionHtml({ condition: { ...red, color: null } }).includes(automatic));
    assert.ok(page.conditionHtml({ condition: red }).includes(pill) && card(piece({ condition: red, conditions: [red] }), viewer).box.innerHTML.includes(pill));
    assert.ok(page.conditionHtml({ condition: { ...red, color: '#ffc107' } }).includes('class="badge rounded-pill text-dark" style="background:#ffc107"'));
    assert.ok(page.conditionHtml({ condition: { ...red, color: '#dc3545" onclick="x' } }).includes(automatic), 'what is no colour of the palette is none');
    // At a location, below another shelf as well as at its own
    const broken = { id: 1, serialNumber: 'LP', condition: { id: 1, name: 'Broken' } }, fine = { id: 2, serialNumber: 'FXD', condition: null };
    assert.equal(shelf(shelfA([{ id: 8, name: 'Lamp', location: 'Shelf A', availableQuantity: 1, pieces: [broken, fine] }, { id: 7, name: 'Drill', location: null, availableQuantity: 1, pieces: [{ ...broken, serialNumber: 'FXC' }] }]), null).says,
        'Shelf A 1 item has its place here: Lamp S/N LP Broken , S/N FXD 1 avail Single pieces here: Drill S/N FXC Broken');
});

test('the piece that waits for the client scanned next, once its condition is set (#455): as the server has it then, and only that piece', async () => {
    const item = piece(), now = { ...item, name: 'now' }, still = (before, answer) => page.unbookedStill(Promise.resolve(before), item, answer);
    assert.equal(await still(item, Promise.resolve(now)), now);
    // Refused, or the item is gone: as it was
    assert.deepEqual([await still(item, Promise.reject(new Error('no'))), await still(item, Promise.resolve(null))], [item, item]);
    // Nothing waits, as after a booking, or another piece does
    const other = piece({ id: 2 });
    assert.deepEqual([await still(null, Promise.resolve(now)), await still(other, Promise.resolve(now))], [null, other]);
});
