// "Install parts" (#11, server/src/modules/machines/js/install.js) with the real scripts of "Scan several": what makes a machine the target
// of the list, what stays a row, and what stays a client. Run with: node --test tests/scripts/*.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { later, plain, scanned, whole } from './scan-page.mjs';

const ada = { id: 5, displayName: 'Ada Miller', number: 'K-1' };
const piece = (id, serialNumber, more = {}, name = 'Laptop') => ({ id: name === 'Laptop' ? 91 : 92, name, sku: name, itemType: 1, quantity: 5, availableQuantity: 5, activeCheckouts: [], serials: { active: 5, withoutNumber: 0, outWithout: 0 },
    unit: { id, serialNumber, state: 'free', location: 'Shelf A', record: null, history: [], ...more } });
const laptop = piece(21, 'L1'), ssd = piece(31, 'S1', {}, 'SSD'), ram = { id: 7, name: 'RAM', sku: 'RAM', itemType: 1, quantity: 9, availableQuantity: 9, activeCheckouts: [] };
const pc = { machine: { id: 1, name: 'Office PC', number: 'PC-1', client: { id: 5, name: 'Ada Miller' } } };
const L1 = { machine: { unitId: 21, text: 'Laptop (S/N L1)', itemId: 91, client: null } }, PC = { machine: { clientMachineId: 1, text: 'Office PC (S/N PC-1)', itemId: null, client: { id: 5, name: 'Ada Miller' } } };
const codes = { L1: laptop, S1: ssd, RAM: ram, 'PC-1': pc, 'K-1': ada };
// Clients are searched for with q=, and are found by their number
const page = (more = {}) => { const t = whole({ ...codes, ...more }, { install: true, statuses: () => null }), { apiGet } = t.page;
    t.searched = []; t.who.isConnected = true;
    t.page.apiGet = url => (url.startsWith('/api/clients/search') ? (t.searched.push(decodeURIComponent(url.split('=')[1])), Promise.resolve(url.endsWith('=K-1') ? [ada] : [])) : apiGet(url));
    return t; };
const target = t => plain(t.scans.list.target()), byHand = text => [...text, 'Enter'].map(key => [key, 150]), done = async t => { await later(null, 30); await t.scans.settled(); };

test('the number of a machine in "Where to" is where the list goes, by hand and by a scanner, also when its first keys come slowly', async () => {
    for (const [code, wanted] of [['L1', L1], ['PC-1', PC]]) for (const keys of [byHand(code), scanned(code), ...(code.length > 3 ? [scanned(code, [60])] : [])]) {
        const t = page();
        if (code === 'L1' && keys[1][1] === 8) t.type(t.who, byHand(code)); else t.type(t.who, keys);    // two keys are no scan
        await done(t);
        assert.deepEqual([target(t), t.rows(), t.who.value, t.messages, t.played], [wanted, [], '', [], ['ok']], code);
        t.scans.code('RAM'); await t.scans.settled();
        assert.equal(t.button('send').textContent, `Install 1 in ${wanted.machine.text}`);
        t.click('unplace');
        assert.equal(target(t), null);
    }
});

test('scanned anywhere else a machine is a row, and a client\'s machine is none; its button makes the row the target and takes it out of the list', async () => {
    const t = page();
    for (const code of ['S1', 'L1', 'PC-1']) t.scans.code(code);
    await t.scans.settled();
    assert.deepEqual([target(t), t.rows().length], [null, 2]);
    assert.match(t.messages.at(-1), /^Office PC \(S\/N PC-1\) is a client's machine and cannot be in the list\./);
    t.click('into', 1);
    assert.deepEqual([target(t), t.rows().length, /^SSD.*From the shelf/.test(t.rows()[0]), t.button('into')], [L1, 1, true, undefined], 'no button while a machine is the target');
    t.type(t.job, scanned('PC-1')); await done(t);
    assert.deepEqual(target(t), L1, 'a scan into the job number is no "Where to"');
});

test('over a client the machine is the target and the client comes back after it; over a name typed by hand it is a row for that person', async () => {
    const t = page();
    t.scans.code('K-1'); await t.scans.settled();
    t.type(t.who, scanned('PC-1')); await done(t);
    assert.deepEqual(target(t), PC);
    t.click('unplace');
    assert.deepEqual(target(t), { person: 'Ada Miller', clientId: 5 });
    const typed = page({ 'LAP-1': laptop });
    typed.type(typed.who, [...'Kim'].map(key => [key, 150])); typed.type(typed.who, scanned('LAP-1')); await done(typed);
    assert.deepEqual([target(typed), typed.rows().length], [{ person: 'Kim', clientId: null }, 1]);
});

test('what is no machine is looked for among the clients, as without the module; a customer number goes first', async () => {
    const t = page({ 'K-2': { ...ada, id: 6, number: 'K-2' } });
    t.type(t.who, byHand('Kim')); await done(t);
    assert.deepEqual([t.searched, target(t), t.scans.list.size()], [['Kim'], { person: 'Kim', clientId: null }, 0]);
    t.empty(t.who); t.type(t.who, byHand('K-1')); await done(t);
    assert.deepEqual([t.searched.at(-1), target(t)], ['K-1', { person: 'Ada Miller', clientId: 5 }]);
    t.empty(t.who); t.type(t.who, byHand('RAM')); await done(t);
    assert.deepEqual([t.searched.at(-1), t.scans.list.size()], ['RAM', 0], 'an item is no machine');
    // One number of a client and of a machine: typed by hand it is the client, and nothing is to be chosen
    const both = page(), { apiGet, findItems } = both.page;
    both.page.apiGet = url => (url === '/api/scan?code=K-1' ? Promise.resolve({ items: [], client: ada, location: null, machines: [pc.machine] }) : apiGet(url));
    both.page.findItems = code => (code === 'K-1' ? Promise.resolve([ada, pc]) : findItems(code));
    both.type(both.who, byHand('K-1')); await done(both);
    assert.deepEqual([both.searched, target(both), both.messages], [['K-1'], { person: 'Ada Miller', clientId: 5 }, []]);
    // Typed on before the answer comes: it is not taken
    let answer; const late = page({ LAP: new Promise(resolve => { answer = resolve; }) });
    late.type(late.who, byHand('LAP')); late.type(late.who, [['x', 300]]); late.ms.at += 300; answer(laptop); await done(late);
    assert.deepEqual(target(late), { person: 'LAPx', clientId: null });
});

test('several machines with one number: the one that is chosen, also after a scan into the field', async () => {
    const other = { machine: { id: 2, name: 'Branch PC', number: 'PC-1', client: null } };
    for (const keys of [byHand('NAS'), scanned('NAS')]) {
        const t = page({ NAS: pc }), { findItems } = t.page;
        t.page.findItems = code => (code === 'NAS' ? Promise.resolve([pc, other]) : findItems(code));
        t.type(t.who, keys); await done(t);
        assert.deepEqual([target(t), t.messages.at(-1)], [null, keys[1][1] === 8 ? 'NAS: Several matches. Scan it again.' : 'NAS: Several matches. Choose one.']);
        t.scans.take(Promise.resolve(other), 'Branch PC', { chosen: true }); await t.scans.settled();
        assert.deepEqual([target(t).machine.clientMachineId, t.played.at(-1)], [2, 'ok']);
    }
});

test('a lost machine and one whose number was removed say why, and are no target', async () => {
    for (const [state, message] of [['lost', 'S/N L9 is marked as lost. Mark it as found first.'], ['removed', 'S/N L9 was removed from this item.']]) {
        const t = page({ L9: piece(29, 'L9', { state }) });
        t.type(t.who, byHand('L9')); await done(t);
        assert.deepEqual([target(t), t.messages.at(-1), t.played.at(-1)], [null, 'L9: ' + message, 'bad']);
        t.scans.code('L9'); await t.scans.settled();
        assert.deepEqual([t.rows().length, t.button('into')], [1, undefined], state);
    }
});

test('who has the machine stands beside it; one that is no reusable item is none', () => {
    const { page: { partsInto } } = page(), client = record => partsInto.target({ ...laptop, unit: { ...laptop.unit, record } }).client;
    assert.equal(client({ checkedOutBy: 'Kim', clientId: null }), null);
    assert.deepEqual(plain(client({ checkedOutBy: 'Ada Miller', clientId: 5 })), { id: 5, name: 'Ada Miller' });
    assert.deepEqual(plain(client({ checkedOutBy: 'Tower (S/N T1)', installed: { machine: 'Tower (S/N T1)', client: { id: 5, name: 'Ada Miller' } } })), { id: 5, name: 'Ada Miller' });
    for (const found of [null, ram, ada, { id: 2, name: 'Shelf B', contents: [] }, { ...laptop, itemType: 0 }]) assert.equal(partsInto.target(found), null);
});

test('without the module a machine typed or scanned into "Where to" is what it was, and no row has the button', async () => {
    const t = whole(codes);
    t.type(t.who, scanned('PC-1')); await done(t);
    assert.match(t.messages.at(-1), /is a client's machine and cannot be in the list/);
    t.scans.code('L1'); await t.scans.settled();
    assert.deepEqual([target(t), t.rows().length, t.button('into')], [null, 1, undefined]);
});

test('while a booking waits there is no button, and "Install parts" from before shows the booking instead', async () => {
    const t = page(), { partsInto, scans } = t.page;
    assert.ok(partsInto.button('btn', () => {}));
    scans.toggle();
    partsInto.start(L1.machine);
    assert.deepEqual([scans.on(), target(t)], [true, L1]);
    const calls = [];
    t.page.scans = { on: () => false, open: () => true, toggle: () => calls.push('toggle'), start: () => calls.push('start'), list: { setMachine: () => calls.push('machine') } };
    assert.equal(partsInto.button('btn', () => {}), null);
    partsInto.start(L1.machine);
    assert.deepEqual(calls, ['toggle', 'start']);
});

// Every request takes a while; after: the wait between the Enter by hand and what comes next
const slowly = more => { const t = page(more), { apiGet, findItems } = t.page;
    t.page.apiGet = url => later(null, 60).then(() => apiGet(url)); t.page.findItems = code => later(null, 60).then(() => findItems(code)); return t; };

test('a part scanned while the number typed by hand is looked up is a row, whenever the answer comes', async () => {
    for (const code of ['L-1', 'PC-1']) for (const after of [1, 30, 70, 110, 130, 200]) for (const slow of [[], [60]]) {
        const t = slowly({ 'L-1': laptop, 'SSD-9': ssd });
        t.type(t.who, byHand(code)); await later(null, after); t.type(t.page.document.activeElement === t.who ? t.who : t.job, scanned('SSD-9', slow));
        await later(null, 250); await done(t);
        assert.deepEqual([target(t), t.rows().length, t.messages], [code === 'L-1' ? L1 : PC, 1, []], `${code} ${after} ${slow}`);
        assert.match(t.rows()[0], /^SSD/);
    }
});

test('erased while it is looked up: a machine scanned into the empty field is where the list goes', async () => {
    for (const [code, wanted] of [['L-1', L1], ['PC-1', PC]]) for (const before of ['PC-2', 'PC-3']) for (const after of [1, 30, 70, 110, 200]) for (const slow of [[], [60]]) {
        const t = slowly({ 'L-1': laptop, 'PC-3': { machine: { ...pc.machine, id: 3, number: 'PC-3' } } });
        t.type(t.who, byHand(before)); t.type(t.who, [...before].map(() => ['Backspace', 150]));
        assert.deepEqual([t.who.value, target(t)], ['', null]);
        await later(null, after); t.type(t.who, scanned(code, slow));
        await later(null, 250); await done(t);
        assert.deepEqual([target(t), t.rows(), t.messages], [wanted, [], []], `${before} ${code} ${after} ${slow}`);
    }
});

test('the answer that comes in the middle of a scan waits for its end', async () => {
    const t = page({ 'SSD-9': ssd }), { numbered } = t.page.partsInto; let answer;
    t.page.partsInto.numbered = code => new Promise(resolve => { answer = () => resolve(numbered(code)); });
    t.type(t.who, byHand('PC-1'));
    const keys = scanned('SSD-9');
    t.type(t.who, keys.slice(0, 3)); answer(); await later(null, 10);
    assert.deepEqual([target(t).person, t.who.value], ['PC-1SSD', 'PC-1SSD']);
    t.type(t.who, keys.slice(3)); await done(t);
    assert.deepEqual([target(t), t.rows().length], [PC, 1]);
});

test('while the number typed by hand is looked up nothing is booked on a person of that name', async () => {
    const sent = [], t = slowly({}); t.page.apiFetch = (url, options) => { sent.push(JSON.parse(options.body)); return Promise.resolve({ ok: true, json: () => Promise.resolve({ kitsBack: [] }) }); };
    t.scans.code('RAM'); await t.scans.settled();
    t.type(t.who, byHand('PC-1')); t.click('send');
    assert.deepEqual([sent, t.messages.at(-1)], [[], 'Scans are still being looked up. Nothing was booked.']);
    await done(t);
    assert.deepEqual([target(t), t.alertBox.classList.contains('d-none')], [PC, true]);
    t.click('send'); await done(t);
    assert.deepEqual(sent.map(body => [body.intoClientMachineId, body.to ?? null]), [[1, null]]);
});

test('a machine that becomes the target takes the label on its own box with it', async () => {
    const all = { active: 5, withoutNumber: 0, outWithout: 0 }, lap = { ...laptop, unit: undefined, serials: all }, second = piece(22, 'L2');
    for (const [scans, act, left] of [[['RAM', 'LAP', 'L1'], 2, ['RAM']], [['RAM', 'L1', 'LAP'], 1, ['RAM']], [['LAP', 'L2', 'L1'], 2, ['Laptop', 'S/N L2']], [['LAP', 'LAP', 'L2', 'L1'], 2, ['Laptop', 'S/N L2']]]) {
        const t = page({ LAP: lap, L2: second });
        for (const code of scans) { t.scans.code(code); await t.scans.settled(); }
        t.click('into', act);
        const rows = t.rows().reverse();
        assert.deepEqual([target(t), rows.length, rows.every((text, i) => text.includes(left[i])), t.button('send').disabled], [L1, left.length, true, false], scans.join() + ': ' + rows.join(' | '));
        if (left.length > 1) assert.match(rows[0], /Less by 1/);
    }
});

test('a client marked with the arrow keys is chosen by Enter, and is not looked up as a machine', () => {
    const t = page();
    t.type(t.who, [...'PC-1'].map(key => [key, 150]));
    t.who.setAttribute('aria-activedescendant', 'client-list-1-0');
    const before = t.asked.length;
    t.type(t.who, [['Enter', 150]]);
    assert.deepEqual([t.asked.length, t.scans.waiting()], [before, 0]);
});

// ── "Stays there" or "Comes back" ──
const all = el => [el, ...el.children.flatMap(all)];
/** The question above the button that books: hidden, or its two answers. choose(true): "Comes back" */
const answers = t => { const fields = all(t.box).filter(el => 'data-comes-back' in el.attributes), field = value => fields.find(el => el.attributes['data-comes-back'] === String(value));
    const box = all(t.box).find(el => el.attributes.role === 'radiogroup');
    return { box, field, open: () => !box.classList.contains('d-none'), chosen: () => fields.filter(el => el.checked).map(el => el.attributes['data-comes-back']), choose: value => (field(value).listeners.change || []).forEach(listener => listener({})) }; };
const asking = (found, more) => (found.machine ? { machine: { ...found.machine, asks: true, ...more } } : { ...found, unit: { ...found.unit, asks: true, ...more } });
// What was sent, and the refusals of the server, in their order; after them it books
const booking = (codes, ...refusals) => { const t = page(codes), sent = []; t.page.apiFetch = (url, options) => { sent.push(JSON.parse(options.body)); const no = refusals.shift();
    return Promise.resolve(no ? { ok: false, status: 400, text: () => Promise.resolve(JSON.stringify(no)) } : { ok: true, json: () => Promise.resolve({ kitsBack: [] }) }); }; return { ...t, sent }; };

test('with a client the parts are asked about once for the whole list, nothing is chosen beforehand, and the answer is sent', async () => {
    for (const [code, found] of [['L1', asking(laptop)], ['PC-1', asking(pc)]]) for (const value of [false, true]) {
        const t = booking({ [code]: found }), q = answers(t);
        assert.equal(q.open(), false, 'no machine is the target');
        t.type(t.who, scanned(code)); await done(t);
        assert.equal(q.open(), false, 'no part yet');
        for (const part of ['RAM', 'RAM', 'S1']) t.scans.code(part); await t.scans.settled();
        assert.deepEqual([q.open(), q.chosen(), t.button('send').disabled], [true, [], true]);
        assert.match(q.box.textContent, /^Do the parts stay there or come back\?Stays thereComes back$/);
        t.click('send'); await done(t);
        assert.equal(t.sent.length, 0);
        q.choose(value);
        assert.deepEqual([q.chosen(), t.button('send').disabled], [[String(value)], false]);
        t.click('send'); await done(t);
        assert.deepEqual([t.sent.length, t.sent[0].comesBack, t.sent[0].rows.length], [1, value, 2]);
        assert.deepEqual([q.open(), target(t)], [false, null]);
    }
});

test('not asked for what is used up, nor when the machine does not say so; another machine asks anew', async () => {
    const paste = { ...ram, id: 8, name: 'Paste', sku: 'PASTE', itemType: 0 }, t = booking({ L1: asking(laptop), 'PC-1': asking(pc), PASTE: paste }), q = answers(t);
    t.type(t.who, scanned('L1')); await done(t);
    t.scans.code('PASTE'); await t.scans.settled();
    assert.deepEqual([q.open(), t.button('send').disabled], [false, false]);
    t.scans.code('RAM'); await t.scans.settled(); q.choose(true);
    t.click('unplace');
    assert.equal(q.open(), false);
    t.type(t.who, scanned('PC-1')); await done(t);
    assert.deepEqual([q.open(), q.chosen(), t.button('send').disabled], [true, [], true]);
    const quiet = booking(); quiet.type(quiet.who, scanned('PC-1')); await done(quiet);
    quiet.scans.code('RAM'); await quiet.scans.settled();
    assert.equal(answers(quiet).open(), false);
    quiet.click('send'); await done(quiet);
    assert.ok(!('comesBack' in quiet.sent[0]));
});

test('the machine went to a client while the list was open: the refusal asks, and the answer is a new request', async () => {
    const t = booking({}, { row: null, error: 'Do the parts stay there or come back?', asks: true }), q = answers(t);
    t.type(t.who, scanned('L1')); await done(t);
    t.scans.code('RAM'); await t.scans.settled();
    t.click('send'); await done(t);
    assert.deepEqual([q.open(), t.button('send').disabled, t.messages.at(-1), t.rows().length], [true, true, 'Nothing was saved: Do the parts stay there or come back?', 1]);
    q.choose(false); t.click('send'); await done(t);
    assert.deepEqual([t.sent.length, t.sent[1].comesBack, t.sent[0].requestId === t.sent[1].requestId], [2, false, false]);
});
