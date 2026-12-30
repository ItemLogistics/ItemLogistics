// Parts in machines (#11, parts-card.js): the text for where a part is, which is that of the server, what is in a machine, the card of a
// client's machine, "Take Out" on a record and on the label of a shelf, and the texts and numbers of the other cards while something is
// installed. Run with: node --test tests/scripts/*.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { later, plain } from './scan-page.mjs';
import { noQuantity, piecesFrom, webText } from './script-page.mjs';

const read = path => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');
// An element with as much of a page as these cards use. Markup is a text; what is in it is found by its attributes, always the same element
function element(tag = 'div') {
    const listeners = {}, inMarkup = new Map(), classes = new Set();
    const el = {
        tag, inMarkup, attributes: {}, dataset: {}, children: [], innerHTML: '', className: '', disabled: false, value: '',
        classList: { add: name => classes.add(name), remove: name => classes.delete(name), toggle() {}, contains: name => classes.has(name) },
        setAttribute(name, value) { el.attributes[name] = value; if (name === 'value') el.value = value; },
        addEventListener(type, f) { (listeners[type] ??= []).push(f); },
        fire(type, event = {}) { for (const f of listeners[type] ?? []) f({ target: el, ...event }); },
        click() { if (!el.disabled) el.fire('click'); },
        append(...children) { el.children.push(...children); }, appendChild(child) { el.children.push(child); return child; }, before(child) { (el.siblings ??= []).push(child); },
        remove() { el.isGone = true; }, focus() { el.isFocused = true; }, select() { el.isFocused = true; },
        querySelectorAll(selector) {
            const names = [...selector.matchAll(/\[(data-[\w-]+)(?:="(\d+)")?\]/g)], tags = selector.split(', ').filter(s => /^\w+$/.test(s));
            const own = tree(el).slice(1).filter(node => names.some(([, name]) => node.attributes && name in node.attributes) || tags.includes(node.tag));
            return own.concat([...el.innerHTML.matchAll(/<(\w+)([^>]*)>/g)].filter(m => tags.includes(m[1]) || names.some(([, name, value]) => new RegExp(`${name}(="${value ?? '[^"]*'}")?(?=[\\s>]|$)`).test(m[2])))
                .map(m => { if (!inMarkup.has(m[0])) inMarkup.set(m[0], Object.assign(element(m[1]), { dataset: Object.fromEntries([...m[2].matchAll(/data-(\w+)="(\d+)"/g)].map(d => [d[1], d[2]])) })); return inMarkup.get(m[0]); }));
        },
        querySelector: selector => el.querySelectorAll(selector)[0] ?? null
    };
    return el;
}
// With what was put before an element of its markup
const tree = node => [node, ...[...[...(node.inMarkup?.values() ?? [])].flatMap(el => el.siblings ?? []), ...(node.children ?? [])].filter(child => !child.isGone).flatMap(tree)];
const text = node => tree(node).map(el => el.textContent ?? el.text ?? el.innerHTML ?? String(el)).join(' ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
function pageWith(texts = {}, lang = 'en') {
    const page = { console, piecesFrom, noQuantity, Date, Intl, crypto, Uint8Array, I18N: texts, navigator: { languages: [lang] }, matchMedia: () => ({ matches: true }), fmtUtc: at => at.slice(0, 10),
        document: { documentElement: { lang }, createElement: element, createTextNode: words => ({ text: words }) },
        escHtml: s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;') };
    page.window = page;
    vm.createContext(page);
    for (const name of ['i18n.js', 'item-level.js', 'location-card.js', 'parts-card.js', 'box-card.js', 'unit-card.js', 'write-off.js', 'scan-pieces.js', 'scan-list-core.js']) vm.runInContext(webText(`js/${name}`), page);
    return page;
}
const page = pageWith(), german = pageWith(JSON.parse(read('server/texts/de.json')), 'de');

const L1 = { unitId: 1, itemId: 50, machine: 'Laptop <T14> (S/N L1)', in: [], state: 'free', location: 'Shelf A', stays: false };
const L2 = { ...L1, unitId: 2, machine: 'Laptop <T14> (S/N L2)' };
const rec = (id, more = {}) => ({ id, inventoryItemId: 7, checkedOutBy: 'Laptop <T14> (S/N L1)', quantity: 1, checkedOutAt: `2026-12-${10 + id}T08:00:00Z`, checkedInAt: null, isLost: false, jobNumber: null, installed: L1, ...more });

test('where a part is: the texts of the server, in both languages, for a record and for a lost one', () => {
    const cases = JSON.parse(read('tests/fixtures/installed-texts.json'));
    assert.ok(cases.length >= 12);
    for (const { at, lost, en, de } of cases)
        assert.deepEqual([page, german].map(p => p.whereText({ installed: at, isLost: !!lost })), [en, de]);
    // The same text is who has it, on every page; without a machine it is as ever
    assert.equal(page.holderText(rec(1)), 'Installed in Laptop <T14> (S/N L1), Shelf A');
    assert.equal(page.holderText({ checkedOutBy: 'Anna' }), 'Anna');
    assert.deepEqual([page.returnText(rec(1)), page.returnText({}), page.returnText({ check: {} }), page.returnText({ mustCheck: true })], ['Take Out', 'Check In', 'OK, back to stock', 'Return, into check']);
});

test('the numbers: installed is neither out nor in check, and without any nothing is said of it', () => {
    const item = { quantity: 10, availableQuantity: 3, checkedOutCount: 6, inCheck: 1, installed: 4, outForMaintenanceCount: 0, lostCount: 1, minimumQuantity: 0 };
    assert.equal(page.outCount(item), 1);
    assert.equal(text({ innerHTML: page.checkLine(item) }), 'In check: 1 Installed: 4');
    assert.equal(page.checkLine({ inCheck: 1 }), '<div class="col-12 w-100 text-muted small" data-in-check>In check: 1</div>');
    assert.equal(page.checkLine({}), '');
    assert.deepEqual(plain(page.levelParts(item).parts), [['on', 3], ['out', 1], ['check', 1], ['inst', 4], ['lost', 1]]);
    const records = [rec(1), { id: 2 }, rec(3), { id: 4, check: {} }];
    assert.deepEqual(plain(page.partsLast(records)).map(r => r.id), [2, 4, 1, 3]);
    assert.deepEqual([1, 2, 9].map(id => page.installedRecord({ activeCheckouts: records }, id)?.id), [1, undefined, undefined]);
    assert.equal(page.installedRecord({ unit: { record: rec(5) } }, 5).id, 5);
});

// ── What is in a machine ──
const ssd = { itemId: 8, name: 'SSD <1>', serialNumber: 'S<1>', unitId: 81, quantity: 1 };
test('what is in a machine: three levels, each row opens its part, a lost one says so, names are only text', () => {
    const opened = [], adapter = { itemId: 9, name: 'Adapter', serialNumber: 'A1', unitId: 91, quantity: 1, inside: [{ ...ssd, inside: [{ itemId: 10, name: 'Screw', quantity: 4 }] }] };
    const list = page.insideList([adapter, { itemId: 7, name: 'RAM', quantity: 2 }, { itemId: 7, name: 'RAM', quantity: 1, lost: true }], { row: 'r', open: (id, unit) => opened.push([id, unit && plain(unit)]) });
    assert.equal(text(list), 'Adapter S/N A1 SSD &lt;1&gt; S/N S&lt;1&gt; Screw ×4 RAM ×2 RAM Lost');
    assert.match(list.innerHTML, /<\/button><ul><li><button[^>]*><span[^>]*>SSD &lt;1&gt;.*<ul><li><button[^>]*><span[^>]*>Screw/, 'a part in a part is in its row');
    assert.match(list.innerHTML, /il-st-bad"><i class="bi bi-x-circle"/, 'the state is a symbol and a word');
    assert.doesNotMatch(list.innerHTML, /data-all|<1>|d-none/);
    for (const row of list.querySelectorAll('[data-part]')) list.fire('click', { target: { closest: s => (s === '[data-part]' ? row : null) } });
    assert.deepEqual(opened, [[9, { id: 91, serialNumber: 'A1' }], [8, { id: 81, serialNumber: 'S<1>' }], [10, undefined], [7, undefined], [7, undefined]]);
});

test('what a client gives back says so: in the list of a machine, on "Take out of", and in the question where a piece was', () => {
    assert.equal(text(page.insideList([{ itemId: 7, name: 'RAM', quantity: 3 }, { itemId: 7, name: 'RAM', quantity: 2, comesBack: true }], { row: 'r' })), 'RAM ×3 RAM ×2 Expected back');
    assert.match(page.insideList([{ itemId: 7, name: 'RAM', quantity: 2, comesBack: true }], { row: 'r' }).innerHTML, /il-st-info"><i class="bi bi-arrow-return-left"/, 'the state is a symbol and a word');
    assert.deepEqual([page, german].map(p => p.machineChoice({ ...L1, comesBack: true })), ['Laptop <T14> (S/N L1) · Expected back', 'Laptop <T14> (S/N L1) · Wird zurückerwartet']);
    assert.equal(page.machineChoice(L1), 'Laptop <T14> (S/N L1)');
});

test('20 rows at once, at any depth, and all of them after a tap', () => {
    const many = Array.from({ length: 15 }, (_, i) => ({ itemId: i, name: `Part ${i}`, quantity: 1, ...(i < 7 ? { inside: [ssd] } : {}) }));
    const list = page.insideList(many, { row: 'r', open() {} });
    assert.equal(list.innerHTML.match(/<li class="d-none">/g).length, 2);
    assert.match(text(list), /Show all 22$/);
    assert.doesNotMatch(page.insideList(many.slice(7), { row: 'r' }).innerHTML, /d-none|Show all/);
});

test("the card of a client's machine: name, number, the client to open, its parts; an empty one says so", () => {
    const box = element(), machine = { id: 3, name: 'Office <PC>', number: 'P1', client: { id: 4, name: 'Ada <M>' }, inside: [ssd] };
    page.machineCard(box, machine, { title: 't', row: 'r' }, { open() {} });
    assert.equal(text(box), "Office &lt;PC&gt; Client's machine · S/N P1 Ada &lt;M&gt; Installed parts SSD &lt;1&gt; S/N S&lt;1&gt;");
    assert.match(box.innerHTML, /<a [^>]*href="\/Clients\?open=4"/);
    const empty = element(); german.machineCard(empty, { ...machine, inside: [], client: null }, { title: 't', row: 'r' }, { open() {} });
    assert.equal(text(empty), 'Office &lt;PC&gt; Kundengerät · S/N P1 Eingebaute Teile 0 Teile');
    assert.equal(page.machineSays(machine), "Client's machine · S/N P1 · Ada <M>");
});

// ── The card of a piece ──
const unit = more => ({ id: 11, serialNumber: 'R1', state: 'installed', location: 'Shelf A', record: rec(1), history: [], ...more });
const cardOf = (more, can, on = {}) => page.unitCard({ id: 7, name: 'RAM', availableQuantity: 1, unit: unit(more) }, can, { btn: 'b', risk: 'k', row: 'r' }, on);
test('a piece in a machine: the machine first, then its usual place; Staff take it out, nobody hands it out, a Viewer only reads', () => {
    assert.equal(text(cardOf({}, {})), 'S/N R1 Installed Installed in Laptop &lt;T14&gt; (S/N L1), Shelf A 2026-12-11 Usual place: Shelf A');
    const card = cardOf({}, { book: true });
    assert.equal(text(card), 'S/N R1 Installed Installed in Laptop &lt;T14&gt; (S/N L1), Shelf A 2026-12-11 Take Out Usual place: Shelf A S/N R1 is installed in Laptop &lt;T14&gt; (S/N L1). Take it out first.');
    assert.match(card.innerHTML, /data-state="installed"><i class="bi bi-pc-display/);
    assert.deepEqual([...cardOf({}, { book: true, manage: true }, { lost() {} }).innerHTML.matchAll(/data-act="(\w+)"/g)].map(m => m[1]), ['lost', 'back']);
    assert.doesNotMatch(text(cardOf({ location: null }, {})), /place/);
    assert.match(text(cardOf({ state: 'lost', record: rec(1, { isLost: true }) }, { manage: true })), /^S\/N R1 Lost Shelf A Last installed in Laptop &lt;T14&gt; \(S\/N L1\) Mark Found$/);
});

test('a filled piece lists its parts, whatever its state, before its history', () => {
    const opened = [], card = cardOf({ state: 'out', record: rec(1, { installed: undefined, checkedOutBy: 'Anna' }), inside: [ssd] }, {}, { open: (id, u) => opened.push([id, u.id]) });
    assert.match(text(card), /Anna 2026-12-11 Installed parts SSD &lt;1&gt; S\/N S&lt;1&gt;$/);
    const list = tree(card).find(node => node.className === 'il-inside');
    list.fire('click', { target: { closest: s => (s === '[data-part]' ? { dataset: { part: '0' } } : null) } });
    assert.deepEqual(opened, [[8, 81]]);
    const past = cardOf({ inside: [ssd], history: [rec(2, { installed: undefined, checkedInAt: '2026-12-20T08:00:00Z' })] }, {});
    assert.equal(past.children.length, 0);
    assert.equal(past.querySelector('details').siblings.length, 1);
});

test('"Scan several" does not hand out a piece in a machine, with the words of the server', () => {
    const m = page.scanPieces.meaning({ item: { id: 7, name: 'RAM', availableQuantity: 1, unit: unit() } }, { person: 'Anna' }, []);
    assert.deepEqual(plain(m), { kind: 'refused', problem: 'S/N R1 is installed in Laptop <T14> (S/N L1). Take it out first.' });
});

// ── Take Out ──
function takes(record, notes) {
    const at = element(), sent = [], answers = [], said = [];
    const press = () => page.takeOut(record, { at, notes, look: { go: 'g', btn: 'b' }, failed: message => said.push(message), book: (url, body) => { sent.push([url, plain(body)]); return new Promise(done => answers.push(done)); } });
    press();
    return { at, sent, answers, said, press, field: () => at.querySelector('[data-take-qty]'), go: () => at.querySelector('[data-take]') };
}
test('one piece comes out at once, with its note', () => {
    assert.deepEqual(takes(rec(5), 'worn').sent, [['/api/inventory/checkin', { recordId: 5, notes: 'worn' }]]);
    assert.equal(takes(rec(5), '').sent[0][1].notes, null);
});
test('of several it asks how many, and takes them from this record only; a second try is the same list until the quantity changes', async () => {
    const t = takes(rec(5, { quantity: 4 }));
    assert.deepEqual([t.sent.length, t.field().value, t.field().max, t.field().isFocused], [0, '1', '4', true]);
    t.press();
    assert.equal(t.at.querySelectorAll('[data-take]').length, 1, 'asked once');
    t.field().value = '2'; t.field().fire('change'); t.go().click();
    const [url, first] = t.sent[0];
    assert.deepEqual([url, first.rows, first.locationId, first.to], ['/api/scan/move', [{ itemId: 7, quantity: 2, recordId: 5, moveAll: false }], null, null]);
    t.go().click();
    assert.equal(t.sent.length, 1, 'off while it is on its way');
    t.answers[0](); await later(); t.go().click();
    assert.equal(t.sent[1][1].requestId, first.requestId);
    t.answers[1](); await later(); t.field().value = '9'; t.go().click();
    assert.deepEqual([t.sent[2][1].rows[0].quantity, t.field().value, t.sent[2][1].requestId === first.requestId], [4, '4', false]);
    t.answers[2](); await later(); t.at.querySelector('[data-take-no]').click();
    assert.equal(t.field(), null);
});
test('a quantity that is none takes nothing out: it says so, and the field stays as it is', () => {
    const t = takes(rec(5, { quantity: 4 }));
    for (const typed of ['', '0', '2.5', '-1']) {
        t.field().value = typed; t.field().fire('change'); t.go().click();
        assert.deepEqual([t.sent.length, t.said.splice(0), t.field().value, t.go().disabled], [0, ['Enter the quantity as a whole number.'], typed, false], typed);
    }
    t.field().value = '3'; t.go().click(); assert.equal(t.sent[0][1].rows[0].quantity, 3);
});

// ── A part, then the label of a shelf ──
const ram = more => ({ id: 7, name: 'RAM', location: 'Shelf A', availableQuantity: 1, checkedOutCount: 1, activeCheckouts: [], ...more });
const shelfB = { id: 4, name: 'Shelf <B>', canMove: true, contents: [] };
function shelf(location, item, scans) {
    const box = element(), did = [];
    page.apiSend = async (url, body) => { did.push([url, plain(body)]); };
    page.showLocationCard(box, location, item, { title: 't', move: 'm', second: 's', row: 'r' }, { open() {}, scans, moved: message => did.push(message), failed: message => did.push(message) });
    return { did, says: text(box), offers: tree(box).filter(node => node.attributes && 'data-take' in node.attributes), move: box.querySelector('[data-move]'),
        fields: tree(box).filter(node => node.attributes && 'data-take-qty' in node.attributes), more: tree(box).find(node => node.attributes && 'data-take-more' in node.attributes) };
}
test('a part, then a shelf: one button for each machine beside "Move to", which moves only what is on the shelf', async () => {
    const parts = [rec(3, { quantity: 2 }), rec(1, { quantity: 2 }), rec(2, { installed: L2 }), { id: 9, checkedOutBy: 'Anna', quantity: 1, checkedOutAt: '2026-12-01T08:00:00Z' }];
    const s = shelf(shelfB, ram({ installed: 5, checkedOutCount: 6, activeCheckouts: parts }));
    assert.deepEqual(s.offers.map(b => b.textContent), ['Take out of Laptop <T14> (S/N L1)', 'Take out of Laptop <T14> (S/N L2)']);
    assert.deepEqual(s.fields.map(f => f.max), ['4'], 'the two records in one machine are one group');
    s.fields[0].value = '3'; s.offers[0].click(); await later();
    assert.deepEqual([s.did[0][0], s.did[0][1].rows, s.did[0][1].locationId, s.did[0][1].check, s.did[1]], ['/api/scan/move', [{ itemId: 7, quantity: 3, recordId: 1, moveAll: false }], 4, false, 'Taken out.']);
    s.did.length = 0; s.move.click(); await later();
    assert.deepEqual(s.did[0], ['/api/inventory/move', { itemId: 7, locationId: 4 }]);
    // What stays with a client and what comes back are two groups, as on the server
    assert.equal(shelf(shelfB, ram({ installed: 2, activeCheckouts: [rec(1), rec(2, { installed: { ...L1, stays: true } })] })).offers.length, 2);
    const here = shelf({ ...shelfB, name: 'Shelf A' }, ram({ installed: 1, activeCheckouts: [rec(1)] }));
    assert.match(here.says, /RAM is already here\..*Take out of Laptop/);
});

test('"Move to" says what stays where it is: what is installed, what somebody has, or nothing of it', async () => {
    const says = item => shelf(shelfB, ram(item)).says.match(/This changes.*?(?= Move to)/)?.[0];
    assert.equal(says({ installed: 1, activeCheckouts: [rec(1)] }), 'This changes its usual place. What is checked out or installed stays where it is.');
    assert.equal(says({ installed: 1, checkedOutCount: 2, activeCheckouts: [rec(1)] }), 'This changes its usual place. What is checked out or installed stays where it is.');
    assert.equal(says({}), 'This changes its usual place. What is checked out stays checked out.');
    assert.equal(says({ checkedOutCount: 0 }), undefined);
    const s = shelf(shelfB, ram()); s.move.click(); await later();
    assert.equal(s.did[1], undefined, 'the page says that the item was moved');
});

test('a number that was removed since: its piece is one without, as on the server; a lost piece is not offered', async () => {
    const gone = { id: 11, serialNumber: 'R1', removed: true }, kept = { id: 12, serialNumber: 'R2' };
    const offered = () => shelf(shelfB, ram({ installed: 3, activeCheckouts: [rec(2), rec(1, { unit: gone }), rec(3, { unit: kept })] })), s = offered(), rows = [];
    assert.deepEqual([s.offers.map(b => b.textContent), s.fields.map(f => f.max)], [['Take out of Laptop <T14> (S/N L1)', 'Take out of Laptop <T14> (S/N L1) (S/N R2)'], ['2']]);
    for (const i of [0, 1]) { const { offers, did } = offered(); offers[i].click(); await later(); rows.push(did[0][1].rows[0]); }
    assert.deepEqual(rows, [{ itemId: 7, quantity: 1, recordId: 1, moveAll: false }, { itemId: 7, quantity: 1, recordId: 3, moveAll: false, unitId: 12 }]);
    assert.equal(shelf(shelfB, { ...ram(), unit: unit({ state: 'removed' }) }).offers.length, 0);
    assert.equal(shelf(shelfB, { ...ram(), unit: unit({ state: 'lost', record: rec(1, { isLost: true }) }) }).offers.length, 0);
});

// ── The pages around the cards: one function of a script that needs the whole page to load ──
const only = (page, file, start) => vm.runInContext(webText(`js/${file}`).split(start)[1].split(/^}/m)[0].replace(/^/, start) + '}', page);
test('the Terminal: "Check In" and "Take Out" on the card that is still there while the next code is looked up', async () => {
    const page = pageWith(), sent = [], said = [], undo = [], asked = element();
    Object.assign(page, { lookupNo: 2, currentItem: null, cardItem: ram({ activeCheckouts: [{ id: 9 }, rec(1), rec(2, { quantity: 4 })] }), refresh() {}, showAlert: message => said.push(message), offerPieceUndo: (record, name) => undo.push(name),
        bookSealed: async (url, body) => { sent.push([url, plain(body)]); return { json: async () => ({ unit: {} }) }; } });
    page.document.querySelector = () => asked;
    only(page, 'terminal-book.js', 'window.termCheckin = ');
    page.termCheckin(9, false, null); await later(); page.termCheckin(1, false, null); await later(); page.termCheckin(2, false, null); await later();
    assert.deepEqual([sent, said, undo], [[['/api/inventory/checkin', { recordId: 9, notes: null }], ['/api/inventory/checkin', { recordId: 1, notes: null }]], ['Checked in.', 'Taken out.'], ['RAM']]);
    assert.ok(asked.querySelector('[data-take-qty]'), 'of four it asks how many');
});

test("the scan window in its search by name: the number of a client's machine is looked up as a code", async () => {
    const page = pageWith(); let search;
    Object.assign(page, { lookUp: (title, query, f) => { search = f; }, findItems: code => 'code ' + code, findItemsByName: name => 'name ' + name });
    only(page, 'scanner.js', 'function searchByName');
    const found = async answer => { page.apiGet = async () => ({ client: null, items: [], ...answer }); page.searchByName('P1', true); return search(); };
    assert.deepEqual([await found({ machines: [{ id: 3 }] }), await found({}), await found({ client: {} })], ['code P1', 'name P1', 'code P1']);
});

test('five machines at most, then the list; none on a check place, for a Viewer or without anything installed', () => {
    const parts = Array.from({ length: 6 }, (_, i) => rec(i + 1, { installed: { ...L1, unitId: i + 1, machine: `L${i + 1}` } })), took = [];
    const scans = { on: () => false, toggle: () => took.push('on'), take: (find, name) => took.push(name) };
    const s = shelf(shelfB, ram({ installed: 6, activeCheckouts: parts }), scans);
    assert.deepEqual([s.offers.length, s.more.textContent], [5, 'Choose in the list']);
    s.more.click();
    assert.deepEqual(took, ['on', 'RAM', 'Shelf <B>']);
    assert.equal(shelf(shelfB, ram({ installed: 5, activeCheckouts: parts.slice(1) }), scans).more, undefined);
    for (const [location, item] of [[{ ...shelfB, canMove: false }, ram({ installed: 1, activeCheckouts: [rec(1)] })], [shelfB, ram()], [shelfB, null], [{ ...shelfB, check: true }, ram({ installed: 1, activeCheckouts: [rec(1)] })]])
        assert.equal(shelf(location, item).offers.length, 0);
});

test('a piece in a machine, then a shelf: it comes out as this piece, and a shelf names where its pieces are', async () => {
    const piece = location => ({ ...ram(), unit: unit({ location, record: rec(1, { unit: { id: 11, serialNumber: 'R1' } }) }) });
    const s = shelf(shelfB, piece('Shelf A'));
    assert.match(s.says, /RAM \(S\/N R1\) \(now: Installed in Laptop &lt;T14&gt; \(S\/N L1\), Shelf A\)/);
    s.offers[0].click(); await later();
    assert.deepEqual([s.did[0][1].rows, s.fields.length], [[{ itemId: 7, quantity: 1, recordId: 1, moveAll: false, unitId: 11 }], 0]);
    // Only its usual place changes with "Move to", and that is said before and after
    assert.match(s.says, /This changes its usual place\. What is checked out or installed stays where it is\. .*Move to/);
    s.did.length = 0; s.move.click(); await later();
    assert.deepEqual(s.did, [['/api/inventory/move', { itemId: 7, locationId: 4, unitId: 11 }], 'RAM (S/N R1): Usual place: Shelf <B>']);
    const home = shelf({ ...shelfB, name: 'Shelf A' }, piece('Shelf A'));
    assert.deepEqual([home.offers.length, home.move, /already here/.test(home.says)], [1, null, false], 'it is not there');
    const row = { id: 7, name: 'RAM', location: 'Shelf C', availableQuantity: 1, pieces: [{ id: 11, serialNumber: 'R1', installed: L1 }] };
    for (const contents of [[row], [{ ...row, location: 'Shelf <B>' }]]) assert.match(shelf({ ...shelfB, contents }, null).says, /S\/N R1 \(?Installed in Laptop &lt;T14&gt; \(S\/N L1\), Shelf A/);
});
