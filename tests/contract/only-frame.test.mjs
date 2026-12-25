// The guard of a re-record after a change of the frame (only-frame.mjs), without git: what it accepts and what it refuses.
// node --test tests/contract/*.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { changedBodies, compareBodies, compareFile, compareNames, comparePart, compareShells, compareValue, lineChanges, NAMES as IN_USE, withoutWindows } from './only-frame.mjs';

const print = (shell, body = 'b1') => ({ status: 200, type: 'text/html', fingerprint: { shell, body, scripts: 's1', page: { title: 'T' } } });
const digest = (nav, buttons) => ({ status: 200, body: { title: 'T', nav, forms: [], headings: [], tabs: [], buttons } });
const WAS = { 'a|admin|en': print('old1'), 'b|admin|en': print('old1'), 'c|viewer|en': { answer: print('old2'), rows: {} }, 'd|admin|en': digest(['/', '/Old'], ['Save', 'Menu', 'Save']) };
const ENTRIES = { nav: { lost: ['/Old'], gained: ['/New'] }, buttons: { lost: [], gained: ['Open'] }, headings: { lost: [], gained: [] }, forms: { lost: [], gained: [] }, tabs: { lost: [], gained: [] } };
const compare = (change, entries) => {
    const shells = new Map();
    return { shells, problems: compareFile('pages.json', JSON.stringify(WAS), JSON.stringify({ ...WAS, ...change }), shells, entries) };
};

test('another shell in every record that named it is accepted, one for one', () => {
    const { shells, problems } = compare({ 'a|admin|en': print('new1'), 'b|admin|en': print('new1') });
    assert.deepEqual(problems, []);
    assert.deepEqual(compareShells(shells, ['old1', 'old2'], ['new1', 'old2']), []);
});

test('refused: a shell that is split, two that become one, a shell file nobody names', () => {
    assert.match(compareShells(compare({ 'a|admin|en': print('new1') }).shells, ['old1', 'old2'], ['old1', 'new1', 'old2']).join(), /old1 became new1 and old1/);
    const one = compare({ 'a|admin|en': print('old2'), 'b|admin|en': print('old2') });
    assert.match(compareShells(one.shells, ['old1', 'old2'], ['old2']).join(), /became one, old2/);
    assert.match(compareShells(compare({}).shells, ['old1', 'old2'], ['old1', 'old2', 'more']).join(), /more: named and there do not agree now/);
});

test('a page with a frame of its own has one more shell and another body; the other pages keep theirs', t => {
    const { apart } = IN_USE; IN_USE.apart = ['/Inventory']; t.after(() => { IN_USE.apart = apart; });
    const own = (shell, body, active) => { const p = print(shell, body); p.fingerprint.page.active = [active]; return p; };
    const run = (now, links = { apart: ['/Inventory'] }) => {
        const shells = Object.assign(new Map(), { apart: new Map(), drawn: new Set() }), was = { i: own('old', 'b1', '/Inventory'), c: own('old', 'b2', '/Clients') };
        return { problems: compareFile('pages.json', JSON.stringify(was), JSON.stringify(now), shells, undefined, { ...NAMES, ...links }), shells };
    };
    const good = run({ i: own('list', 'n1', '/Inventory'), c: own('new', 'b2', '/Clients') });
    assert.deepEqual([good.problems, compareShells(good.shells, ['old'], ['list', 'new'])], [[], []]);
    assert.deepEqual([...good.shells.drawn].sort(), ['b1', 'n1', 's1']);
    assert.equal(run({ i: own('list', 'n1', '/Inventory'), c: own('new', 'n2', '/Clients') }).problems.length, 1, 'another page keeps its body');
    assert.match(compareShells(run({ i: own('new', 'n1', '/Inventory'), c: own('new', 'b2', '/Clients') }).shells, ['old'], ['new']).join(), /became one, new/);
    const frames = { frames: ['/Inventory'] }, framed = run({ i: own('list', 'b1', '/Inventory'), c: own('new', 'b2', '/Clients') }, frames);
    assert.deepEqual([framed.problems, compareShells(framed.shells, ['old'], ['list', 'new']), [...framed.shells.drawn]], [[], [], []], 'only its frame is its own');
    assert.equal(run({ i: own('list', 'n1', '/Inventory'), c: own('new', 'b2', '/Clients') }, frames).problems.length, 1, 'then its body stays');
});

test('refused: a changed body part, status, value or number of records', () => {
    for (const change of [{ 'a|admin|en': print('old1', 'b2') }, { 'a|admin|en': { ...print('old1'), status: 404 } }, { 'c|viewer|en': { answer: print('old2'), rows: { Items: 1 } } },
        { 'e|admin|en': print('old1') }]) assert.equal(compare(change).problems.length, 1, JSON.stringify(change));
    assert.match(compareFile('x.json', null, '{}', new Map()).join(), /added/);
    assert.match(compareFile('x.json', '{}', null, new Map()).join(), /deleted/);
});

test('a page digest changes by the entries of the list only; the others keep their order and number', () => {
    const now = digest(['/', '/New'], ['Open', 'Save', 'Menu', 'Save']);
    assert.deepEqual(compare({ 'd|admin|en': now }, ENTRIES).problems, []);
    assert.equal(compare({ 'd|admin|en': now }).problems.length, 3);
    assert.deepEqual(comparePart('buttons', ['Save', 'Menu', 'Save'], ['Save', 'Menu'], ENTRIES), ['buttons lost Save']);
    assert.deepEqual(comparePart('buttons', ['Save', 'Menu'], ['Menu', 'Save'], ENTRIES), ['buttons: another order']);
    assert.deepEqual(comparePart('buttons', ['Open'], ['Open', 'Open', 'Open'], ENTRIES), ['buttons gained Open'], 'once is in the list, twice is not');
    assert.deepEqual(comparePart('nav', ['/'], ['/', '/Other'], ENTRIES), ['nav gained /Other']);
    assert.deepEqual(comparePart('alerts', ['x'], [], ENTRIES), ['alerts changed']);
});

test('an entry that moves is in another place, never more or less often', () => {
    const entries = { nav: { lost: [], gained: [], moved: ['/A'] } };
    assert.deepEqual(comparePart('nav', ['/', '/A', '/B'], ['/', '/B', '/A'], entries), []);
    assert.deepEqual(comparePart('nav', ['/', '/A', '/B'], ['/', '/B'], entries), ['nav lost /A']);
    assert.deepEqual(comparePart('nav', ['/', '/A'], ['/A', '/', '/A'], entries), ['nav gained /A']);
});

test('a body changes as the list says and nowhere else, in every record that names it', () => {
    const list = [['<old>\n', '']], was = { b1: 'a\n<old>\nz\n', b2: 'x\n' };
    assert.deepEqual([...changedBodies(was, { n1: 'a\nz\n' }, list)], [['b1', 'n1']]);
    for (const text of ['a\nzz\n', 'a\n', 'z\na\n']) assert.equal(changedBodies(was, { n1: text }, list).size, 0, text);
    assert.equal(changedBodies({ b1: '<old>\n<old>\n' }, { n1: '<old>\n' }, list).size, 0, 'once only');
    const now = body => compareFile('pages.json', JSON.stringify(WAS), JSON.stringify({ ...WAS, 'a|admin|en': print('old1', body) }), Object.assign(new Map(), { replaced: new Map([['b1', 'n1']]) }));
    assert.deepEqual([now('n1'), now('n2')], [[], ['pages.json: a|admin|en: fingerprint.body changed']]);
});

const NAMES = { assets: { lost: ['/old.css'], gained: ['/b.css'] }, records: { lost: [], gained: ['pages.json: e|admin|en'] } };

test('a record more or less is named, allowed only by the list, and hides no change in the others', () => {
    const now = (change, names) => compareFile('pages.json', JSON.stringify(WAS), JSON.stringify(change), new Map(), ENTRIES, names);
    const more = { ...WAS, 'e|admin|en': print('old1') };
    assert.deepEqual(now(more, NAMES), []);
    assert.deepEqual(now(more), ['pages.json: gained e|admin|en']);
    const { 'b|admin|en': _, ...less } = more;
    assert.deepEqual(now(less, NAMES), ['pages.json: lost b|admin|en']);
    assert.deepEqual(now({ ...more, 'a|admin|en': { ...print('old1'), status: 404 } }, NAMES), ['pages.json: a|admin|en: status changed']);
    assert.deepEqual(compareNames(['a', 'b'], ['b', 'c', 'a'], { lost: [], gained: ['c'] }), ['another order']);
});

test('another body of a page and an empty new column are accepted where the list has them, and nowhere else', () => {
    const names = { ...NAMES, bodies: ['pages.json: a|'], columns: { Users: ['Colour'] } }, bodies = new Set();
    const now = (was, is) => compareFile('pages.json', JSON.stringify(was), JSON.stringify(is), new Map(), ENTRIES, names, bodies);
    assert.deepEqual(now(WAS, { ...WAS, 'a|admin|en': print('old1', 'b2') }), []);
    assert.deepEqual([...bodies], ['b1', 'b2']);
    assert.deepEqual(now(WAS, { ...WAS, 'b|admin|en': print('old1', 'b2') }), ['pages.json: b|admin|en: fingerprint.body changed']);
    const row = (table, more) => ({ x: { db: { [table]: { added: [{ Id: 1, ...more }] } } } });
    assert.deepEqual(now(row('Users', {}), row('Users', { Colour: null })), []);
    for (const [table, more] of [['Users', { Colour: 'red' }], ['Users', { Size: null }], ['Items', { Colour: null }]])
        assert.deepEqual(now(row(table, {}), row(table, more)), [`pages.json: x: db.${table}.added[0]: other fields`]);
});

test('a record of the list changes only as the list says, and its bodies and those of new records may come and go', () => {
    const list = [{ record: 'l.json: hits|', by: 'order' }, { record: 'l.json: page|', by: 'body' }], was = { 'hits|admin': { status: 200, body: [{ id: 1 }, { id: 2 }] }, 'page|admin': print('old1') };
    const now = (change, free = new Set()) => compareFile('l.json', JSON.stringify(was), JSON.stringify({ ...was, ...change }), new Map(), ENTRIES, { ...NAMES, records: { lost: [], gained: ['l.json: more|'] } }, free, list);
    assert.deepEqual(now({ 'hits|admin': { status: 200, body: [{ id: 2 }, { id: 1 }] } }), []);
    for (const hits of [{ status: 200, body: [{ id: 2 }, { id: 3 }] }, { status: 200, body: [{ id: 1 }] }, { status: 404, body: [{ id: 1 }, { id: 2 }] }]) assert.notDeepEqual(now({ 'hits|admin': hits }), [], JSON.stringify(hits));
    const free = new Set();
    assert.deepEqual(now({ 'page|admin': print('old1', 'b2'), 'more|admin': print('old1', 'b3') }, free), []);
    assert.deepEqual([...free].sort(), ['b1', 'b2', 'b3']);
    assert.deepEqual(now({ 'page|admin': { ...print('old1', 'b2'), status: 404 } }), ['l.json: page|admin: status changed']);
});

test('a record with another answer is accepted only with the very answer the list has', () => {
    const is = { status: 404, headers: {}, body: '' }, was = { 'x|a': { status: 200, headers: { type: 'text/html' }, body: 'page' }, 'y|a': { status: 200, headers: {}, body: '' } };
    const now = change => compareFile('h.json', JSON.stringify(was), JSON.stringify({ ...was, ...change }), new Map(), ENTRIES, NAMES, new Set(), [{ record: 'h.json: x|', by: 'answer', is }]);
    assert.deepEqual(now({ 'x|a': is }), []);
    assert.notDeepEqual(now({ 'x|a': { ...is, body: 'more' } }), []);
    assert.deepEqual(now({ 'y|a': is }), ['h.json: y|a: status changed']);
});

test('a new file of records comes by the list only; the shells it names may be new', () => {
    const shells = Object.assign(new Map([['old1', new Set(['old1'])]]), { more: new Set() }), names = { ...NAMES, files: { lost: [], gained: ['off.json'] } };
    assert.deepEqual(compareFile('off.json', null, JSON.stringify({ a: print('new9') }), shells, ENTRIES, names), []);
    assert.deepEqual(compareShells(shells, ['old1'], ['old1', 'new9']), []);
    assert.deepEqual(compareFile('other.json', null, '{}', shells, ENTRIES, names), ['other.json: added']);
});

test('a page drawn anew may differ in what it shows, where the list has it, but not in its status or title', () => {
    const names = { ...NAMES, anew: ['pages.json: a|', 'pages.json: d|'] }, named = new Set(), shells = new Map();
    const now = change => compareFile('pages.json', JSON.stringify(WAS), JSON.stringify({ ...WAS, ...change }), shells, ENTRIES, names, named);
    const other = (shell, more = {}) => { const p = print(shell, 'b2'); return { ...p, ...more, fingerprint: { ...p.fingerprint, scripts: 's2' } }; };
    assert.deepEqual(now({ 'a|admin|en': other('new1'), 'd|admin|en': digest(['/Else'], []) }), []);
    assert.deepEqual([[...named], [...shells.get('old1')]], [['b1', 'b2', 's1', 's2'], ['new1', 'old1']], 'the shell still counts');
    assert.equal(now({ 'b|admin|en': other('old1') }).length, 2);
    assert.deepEqual(now({ 'a|admin|en': other('old1', { status: 404 }) }), ['pages.json: a|admin|en: status changed']);
    assert.deepEqual(now({ 'd|admin|en': { ...digest([], []), body: { ...digest([], []).body, title: 'U' } } }), ['pages.json: d|admin|en: body.title changed']);
});

test('versions may change in assets.json and in setup-assets of first-run.json, nowhere else; an asset comes or goes by the list', () => {
    const assets = (was, now) => compareFile('assets.json', JSON.stringify(was), JSON.stringify(now), new Map(), ENTRIES, NAMES);
    assert.deepEqual(assets({ '/a.css': '1', '/old.css': '1' }, { '/a.css': '2', '/b.css': '1' }), []);
    assert.deepEqual(assets({ '/a.css': '1', '/x.js': '1' }, { '/a.css': '2', '/c.css': '1' }), ['assets.json: lost /x.js', 'assets.json: gained /c.css']);
    const run = (assets, setup) => JSON.stringify({ 'setup|anonymous|en': { status: setup }, 'setup-assets|anonymous|en': assets });
    assert.deepEqual(compareFile('first-run.json', run({ a: '1' }, 200), run({ a: '2' }, 200), new Map()), []);
    assert.deepEqual(compareFile('first-run.json', run({ a: '1' }, 200), run({ b: '2' }, 200), new Map()), ['first-run.json: setup-assets|anonymous|en: lost a', 'first-run.json: setup-assets|anonymous|en: gained b']);
    assert.equal(compareFile('first-run.json', run({ a: '1' }, 200), run({ a: '1' }, 404), new Map()).length, 1);
});

test('the lines a shell lost and gained', () => {
    assert.deepEqual(lineChanges('a\nb\nc', 'a\nc\nd\nd'), ['- b', '+ d']);
});

test('an answer may have a member more only if the list has it, beside the member it goes with; its other values stay', () => {
    const now = (was, is) => compareValue(was, is, new Map(), ENTRIES, '', { members: { description: 'metadataDescription' } }), item = { id: 1, metadataDescription: null, quantity: 2 };
    assert.deepEqual(now({ body: item }, { body: { id: 1, description: 'x', metadataDescription: null, quantity: 2 } }), []);
    assert.deepEqual(now({ body: item }, { body: { id: 1, description: 'x', metadataDescription: null, quantity: 3 } }), ['body.quantity changed']);
    assert.deepEqual(now({ body: { id: 1 } }, { body: { id: 1, description: 'x' } }), ['body: other fields']);
    assert.deepEqual(now({ body: item }, { body: { ...item, other: 1 } }), ['body: other fields']);
    assert.deepEqual(now({ body: item }, { body: { id: 1, metadataDescription: null } }), ['body: other fields']);
});

test('a body is replaced by one other, and only what BODY_KEPT leaves out of it, such as a window, may differ; without it no body changes', () => {
    const page = (list, windows) => `<main>\n${list}\n<div class="modal" id="addItemModal">\n${windows}\n</div>`;
    const texts = { b1: page('list', 'old'), b2: page('list', 'new'), b3: page('other list', 'new'), v1: '<main>\nread only', v2: '<main>\nread only now' };
    const problems = (now, kept = withoutWindows(['addItemModal'])) => { const shells = Object.assign(new Map(), { bodies: new Map() });
        const inFile = compareFile('pages.json', JSON.stringify(WAS), JSON.stringify({ ...WAS, ...now }), shells);
        return [...inFile, ...compareBodies(shells.bodies, name => texts[name], kept)]; };
    const all = (body) => ({ 'a|admin|en': print('old1', body), 'b|admin|en': print('old1', body), 'c|viewer|en': { answer: print('old2', body), rows: {} } });
    assert.deepEqual(problems(all('b2')), []);
    assert.match(problems(all('b3')).join(), /b1 became b3: not only its windows changed/);
    assert.match(problems(all('b2'), null).join(), /not only its windows/);
    assert.match(problems({ 'a|admin|en': print('old1', 'b2') }).join(), /b1 became b2 and b1/);
    assert.match(compareBodies(new Map([['v1', new Set(['v2'])]]), name => texts[name], withoutWindows(['addItemModal'])).join(), /not only its windows/, 'a page without windows stays as it is');
});
