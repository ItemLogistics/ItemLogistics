// A box and its new place (#23, box-card.js): which locations were scanned one after the other, when the first one is offered to
// be put into the second, and the locations in one on its card (location-card.js). Run with: node --test tests/scripts/*.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { later, plain } from './scan-page.mjs';

// An element with as much of a page as the cards use: markup is a text, and what is put into it are its children
function element(tag = 'div') {
    const el = {
        tag, className: '', innerHTML: '', children: [], attributes: {}, dataset: {}, listeners: {}, disabled: false, classList: { add() {} },
        setAttribute(name, value) { el.attributes[name] = value; }, addEventListener(type, f) { el.listeners[type] = f; }, click() { if (!el.disabled) el.listeners.click(); },
        appendChild(child) { el.children.push(child); return child; }, append(...children) { el.children.push(...children); }, before(child) { el.children.push(child); },
        // In the markup there is one element for each mark, always the same
        marks: {}, querySelector(selector) { return selector.split(', ').map(s => s.slice(1, -1)).filter(name => el.innerHTML.includes(name)).map(name => el.marks[name] ??= element())[0] ?? null; },
        querySelectorAll: () => []
    };
    return el;
}
const text = node => node.text ?? [node.innerHTML?.replace(/<[^>]+>/g, ' ') ?? '', ...(node.children ?? []).map(text)].join(' ').replace(/\s+/g, ' ').trim();
const all = node => [node, ...(node.children ?? []).flatMap(all)], marked = (node, name) => all(node).filter(el => el.attributes && name in el.attributes);

function pageWith(...more) {
    const page = { console, navigator: { languages: ['en'] }, document: { documentElement: { lang: 'en' }, createElement: element, createTextNode: words => ({ text: words }) },
        escHtml: s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;') };
    page.window = page;
    vm.createContext(page);
    // Without the scripts of "Scan several", as a Viewer has it
    for (const name of ['i18n.js', 'location-card.js', 'parts-card.js', 'box-card.js', ...more]) vm.runInContext(readFileSync(new URL(`../../server/wwwroot/js/${name}`, import.meta.url), 'utf8'), page);
    return page;
}
const page = pageWith(), LOOK = { title: 't', move: 'go', second: 'outline', row: 'row' };
const items = n => Array.from({ length: n }, (_, i) => ({ id: i + 1, name: `Item ${i + 1}`, location: 'x', availableQuantity: 1 }));
const place = (id, name, more = {}) => ({ id, name, code: 'LOC' + String(id).padStart(5, '0'), canMove: true, contents: [], ...more });
const box7 = place(7, 'Box <7>', { contents: items(12) }), shelfA = place(1, 'Shelf <A>'), shelfB = place(2, 'Shelf B');

// ── The labels scanned one after the other ──
function trailOf() {
    const trail = page.placeTrail(), scan = (location, code = location.code, find = Promise.resolve(location)) => trail.scanned(code, find);
    const before = async location => { let got = 'not yet'; trail.show(location, found => { got = found && found.name; }); await later(); return got; };
    return { trail, scan, before };
}

test('two labels one after the other: the first one is the box; the same label again changes nothing', async () => {
    const { scan, before } = trailOf();
    scan(box7);
    assert.equal(await before(box7), null);
    scan(shelfA);
    assert.equal(await before(shelfA), box7.name);
    for (const code of ['LOC00001', 'loc00001', ' LOC0000001 ']) { scan(shelfA, code); assert.equal(await before(shelfA), box7.name, code); }
    scan(shelfB);
    assert.equal(await before(shelfB), shelfA.name, 'only the one directly before');
});

test('any other scan ends it, and so does a tap on the offer: two boxes are put on one shelf one after the other', async () => {
    const { trail, scan, before } = trailOf(), box8 = place(8, 'Box 8');
    scan(box7);
    trail.end();    // an item, a client, a search
    scan(shelfA);
    assert.equal(await before(shelfA), null);
    trail.end(); scan(box7); scan(shelfA); trail.end();    // the tap
    assert.equal(await before(shelfA), null, 'the card drawn again offers nothing');
    scan(box8); scan(shelfA);
    assert.equal(await before(shelfA), box8.name, 'and not the shelf for the box');
    trail.end(); scan(shelfA); trail.end(); scan(box7);    // a box opened by a tap on the card of its shelf
    assert.equal(await before(box7), null);
});

test('the second label comes before the first answer: the card waits for it; without one, or for something else, no offer', async () => {
    const late = trailOf(); let answer;
    late.scan(box7, box7.code, new Promise(resolve => { answer = resolve; }));
    late.scan(shelfA);
    let got = 'not yet';
    late.trail.show(shelfA, found => { got = found; });
    await later();
    assert.equal(got, 'not yet');
    answer(box7); await later();
    assert.equal(got, box7);
    for (const [what, find] of [['deleted', Promise.reject('This location no longer exists.')], ['no answer', Promise.resolve(null)], ['a client', Promise.resolve({ id: 3, displayName: 'Anna' })]]) {
        const { scan, before } = trailOf();
        scan(box7, box7.code, find); scan(shelfA);
        assert.equal(await before(shelfA), null, what);
    }
    const several = trailOf();
    several.scan(box7, box7.code, Promise.resolve([box7, { id: 9, name: 'An item with this code' }])); several.scan(shelfA);
    assert.equal(await several.before(shelfA), box7.name, 'an item has the label as its SKU');
});

test('what the card shows is what the next label finds: an item was put into the box meanwhile', async () => {
    const { trail, scan } = trailOf(); let box = null;
    scan(box7);
    trail.show({ ...box7, contents: items(13) }, () => {});
    scan(shelfA);
    trail.show(shelfA, found => { box = found; });
    await later();
    assert.equal(box.contents.length, 13);
});

test('an item was moved with the card of the shelf: the box is asked for again, and without an answer it stays as it was', async () => {
    const { trail, scan } = trailOf(), offered = async () => { let box = null; trail.show(shelfA, found => { box = found; }); await later(); return box && box.contents.length; }, asked = [];
    const answers = answer => { page.findLocation = code => { asked.push(code); return answer(code); }; };
    scan(box7); scan(shelfA);
    assert.equal(await offered(), 12);
    answers(async code => (code === box7.code ? { ...box7, contents: items(11) } : shelfA));
    trail.changed();
    assert.deepEqual([await offered(), asked], [11, [box7.code, shelfA.code]]);
    answers(() => Promise.reject('No answer.'));
    trail.changed();
    assert.equal(await offered(), 11);
    answers(async () => null);    // deleted meanwhile
    trail.changed();
    assert.equal(await offered(), null);
    const other = trailOf();
    other.scan(shelfB, 'LOC00009', Promise.reject('This location no longer exists.')); other.scan(shelfA);
    asked.length = 0; other.trail.changed(); await later();
    assert.deepEqual(asked, [shelfA.code], 'nothing is asked for what is no location');
    page.findLocation = undefined;
});

test('the offer is used while the label of the next box is looked up: the shelf is not offered to that box, which can go on a shelf next', async () => {
    const { trail, scan, before } = trailOf(), box8 = place(8, 'Box 8'); let answer;
    scan(box7); scan(shelfA); scan(box8, box8.code, new Promise(resolve => { answer = resolve; }));
    trail.used(shelfA); answer(box8);
    assert.equal(await before(box8), null);
    scan(shelfA);
    assert.equal(await before(shelfA), box8.name);
    trail.used(shelfA); scan(box7);
    assert.equal(await before(box7), null, 'the usual case: nothing was scanned since');
    scan(shelfB); scan(box8); trail.used(shelfA);
    assert.equal(await before(box8), shelfB.name, 'a card that is long gone');
});

// ── The offer ──
const offer = (location, box, second = false, on = {}) => page.boxOffer(location, LOOK, { box, sending() {}, boxMoved() {}, failed() {}, ...on }, second);

test('each case of the offer: what it says, and when nothing is said', () => {
    const says = (location, box) => { const el = offer(location, box); return el && text(el); }, on = { id: 1, name: 'Shelf <A>' };
    assert.equal(says(shelfA, box7), 'Move Box <7> with 12 items to Shelf <A>? Move to Shelf <A>', 'names are only text');
    assert.equal(says(shelfA, { ...box7, contents: items(1) }), 'Move Box <7> with 1 item to Shelf <A>? Move to Shelf <A>');
    assert.equal(says(shelfA, { ...box7, contents: [] }), 'Move Box <7> to Shelf <A>? Move to Shelf <A>');
    assert.equal(says(shelfA, { ...box7, boxes: [{ id: 9 }], itemsWithin: 40 }), 'Move Box <7> with 40 items to Shelf <A>? Move to Shelf <A>', 'with what is in its own boxes');
    assert.equal(says(shelfA, { ...box7, contents: [], boxes: [{ id: 9 }], itemsWithin: 0 }), 'Move Box <7> to Shelf <A>? Move to Shelf <A>');
    assert.equal(says(shelfA, { ...box7, check: true }), 'Move Box <7> with 12 items to Shelf <A>? Move to Shelf <A>', 'a check place can stand on a shelf');
    const here = place(1, 'Shelf <A>', { boxes: [{ id: 7, name: 'Box <7>', items: 12 }] });
    assert.equal(says(here, box7), 'Box <7> is already here.');
    assert.deepEqual(marked(offer(here, box7), 'data-move-box'), []);
    for (const [what, location, box] of [['nothing was scanned before', shelfA, null], ['no right to move', { ...shelfA, canMove: false }, box7], ['no right, and it is here', { ...here, canMove: false }, box7],
        ['the same one', box7, box7], ['this one is in the box', place(3, 'Box 3', { inside: [{ id: 7, name: 'Box <7>' }] }), box7],
        ['deeper in it', place(3, 'Box 3', { inside: [{ id: 5, name: 'Box 5' }, { id: 7, name: 'Box <7>' }] }), box7], ['a shelf and then its box', { ...box7, inside: [on] }, shelfA], ['a check place', { ...shelfA, check: true }, box7]])
        assert.equal(says(location, box), null, what);
    assert.equal(marked(offer(shelfA, box7), 'data-move-box')[0].className, 'go mt-2');
    assert.equal(marked(offer(shelfA, box7, true), 'data-move-box')[0].className, 'outline mt-2', 'below the offer for an item');
});

test('the button: sent once, the trail ends with the request; after a refusal it can be tapped again', async () => {
    const did = []; let answer;
    page.apiSend = (url, body) => { did.push([url, plain(body)]); return new Promise((resolve, reject) => { answer = { resolve, reject }; }); };
    const button = marked(offer(shelfA, box7, false, { sending: () => did.push('sending'), boxMoved: message => did.push(message), failed: message => did.push(message) }), 'data-move-box')[0];
    const sent = ['sending', ['/api/inventory/locations/move', { id: 7, parentId: 1 }]];
    button.click(); button.click();
    assert.deepEqual([did, button.disabled], [sent, true]);
    answer.reject("'Box <7>' cannot be put into 'Shelf <A>', because …"); await later();
    assert.deepEqual([did.at(-1), button.disabled], ["'Box <7>' cannot be put into 'Shelf <A>', because …", false]);
    button.click(); answer.resolve(); await later();
    assert.deepEqual(did.slice(3), [...sent, 'Box <7> moved to Shelf <A>.']);
});

// ── The card ──
function card(location, item = null, box = null, on = page) {
    const el = element(), opened = [];
    on.showLocationCard(el, location, item, LOOK, { box, open() {}, openBox: inner => opened.push(inner.id), moved() {}, failed() {} });
    return { el, opened, says: text(el), offers: el.marks['data-heading']?.children ?? [] };
}

test('the card says where the location is and lists what is in it, each to be opened, also for who may not move anything', () => {
    const boxes = [{ id: 7, name: 'Box <7>', code: 'LOC00007', items: 1 }, { id: 8, name: 'Returns', code: 'LOC00008', items: 2, check: true }];
    const c = card({ ...shelfA, canMove: false, boxes, inside: [{ id: 5, name: 'Rack' }, { id: 6, name: 'Room <1>' }] });
    assert.equal(c.says, 'Shelf &lt;A&gt; on Rack, on Room &lt;1&gt; 2 other locations here: Box <7> 1 item Returns 2 items Check place');
    marked(c.el, 'data-box').forEach(button => button.click());
    assert.deepEqual(c.opened, [7, 8]);
    assert.match(card({ ...shelfA, contents: items(2), boxes: boxes.slice(0, 1) }).says, /^Shelf &lt;A&gt; 2 items have their place here: .* 1 other location here: Box <7> 1 item$/);
    const alone = card(shelfA);
    assert.equal(alone.says, 'Shelf &lt;A&gt; Nothing has its place here.');
    assert.deepEqual([alone.el.children, alone.offers, /data-inside/.test(alone.el.innerHTML)], [[], [], false]);
});

test('an item scanned before both labels: its offer stays first and as it is, the one for the box is below it', () => {
    page.outCount = () => 0;
    const item = { id: 3, name: 'Drill', location: 'Box <7>', availableQuantity: 1 }, both = card(shelfA, item, box7), moved = card(shelfA, null, box7);
    assert.match(both.el.innerHTML, /data-move>.*Move to Shelf &lt;A&gt;/);
    assert.equal(card(shelfA, item).el.innerHTML, both.el.innerHTML);
    assert.deepEqual([both, moved].map(c => c.offers.map(o => marked(o, 'data-move-box')[0].className)), [['outline mt-2'], ['go mt-2']]);
    // The item is here already: then the box has the only button
    assert.equal(marked(card({ ...shelfA, name: 'Box <7>' }, item, shelfB).offers[0], 'data-move-box')[0].className, 'go mt-2');
});
