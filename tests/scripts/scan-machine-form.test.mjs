// A client's machine that is not in the inventory (#11, server/src/modules/machines/js/machine-form.ts) with the real scripts of "Scan
// several": when "Where to" asks for it, what it books, and what stays as it was. Run with: node --test tests/scripts/*.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { GONE, later, plain, scanned, whole } from './scan-page.mjs';

const ada = { id: 5, displayName: 'Ada Miller', number: 'K-1' }, ben = { id: 6, displayName: 'Ben', number: 'K-2' }, QUESTION = "This number is not in the inventory. Is it a client's machine?";
const ram = { id: 7, name: 'RAM', sku: 'RAM', itemType: 1, quantity: 9, availableQuantity: 9, activeCheckouts: [] };
const codes = { RAM: ram, 'K-1': ada, LOC00007: { id: 7, name: 'Shelf A', contents: [] }, LOC00008: GONE };
const NEW = { id: 3, name: 'Office PC', number: 'PC-9', client: { id: 5, name: 'Ada Miller' } };
const all = el => [el, ...el.children.flatMap(all)], byHand = text => [...text, 'Enter'].map(key => [key, 150]);
// clients: the texts that a search among the clients finds somebody for. answer: what the server says to a new machine
function page({ clients = [], answer = () => Promise.resolve(NEW), more = {}, install = true } = {}) {
    const sent = [], toasts = [], searched = [];
    const t = whole({ ...codes, ...more }, { install, more: {
        fillAlert: (el, text) => { el.textContent = text; }, showToast: text => toasts.push(text),
        apiSend: (url, body) => { sent.push([url, plain(body)]); return answer(body).then(machine => ({ json: () => Promise.resolve(machine) })); }
    } });
    const { apiGet } = t.page;
    t.page.apiGet = url => (url.startsWith('/api/clients/search') ? (searched.push(decodeURIComponent(url.split('=')[1])), Promise.resolve(clients.includes(searched.at(-1)) ? [{ ...ada, id: 9 }] : [])) : apiGet(url));
    t.who.isConnected = true;
    const has = name => all(t.box).find(el => name in el.attributes), field = key => all(t.box).find(el => el.attributes.id?.endsWith('-' + key));
    return { ...t, sent, toasts, searched, field, open: () => has('data-new-machine'), isOpen: () => !!has('data-go'), press: name => (has(name).listeners.click || []).forEach(listener => listener({})),
        text: () => t.box.textContent, target: () => plain(t.scans.list.target()), done: async () => { await later(null, 30); await t.scans.settled(); } };
}

test('an unknown number in "Where to" opens the form with it, by hand and by a scanner; saved, the machine is the target', async () => {
    for (const keys of [byHand('PC-9'), scanned('PC-9')]) {
        const t = page();
        t.scans.code('RAM'); await t.scans.settled();
        t.type(t.who, keys); await t.done();
        assert.deepEqual([t.isOpen(), t.text().includes(QUESTION), t.field('number').value, t.messages, t.played], [true, true, 'PC-9', [], ['ok', 'bad']]);
        assert.equal(t.page.document.activeElement, t.field('name'));
        assert.equal(t.button('send').disabled, true, 'nobody has said where the list goes');
        t.press('data-go');
        assert.deepEqual([t.sent, t.text().includes('Pick a client first')], [[], true]);
        t.field('name').value = 'Office PC'; all(t.box).filter(el => el.attributes.type === 'hidden').at(-1).value = '5';
        t.press('data-go'); t.press('data-go'); await t.done();
        assert.deepEqual(t.sent, [['/api/machines/client/add', { clientId: 5, name: 'Office PC', number: 'PC-9' }]], 'once');
        assert.deepEqual([t.isOpen(), t.target(), t.button('send').disabled], [false, { machine: { clientMachineId: 3, text: 'Office PC (S/N PC-9)', itemId: null, client: { id: 5, name: 'Ada Miller' } } }, false]);
        t.click('unplace');
        assert.equal(t.target(), null);
    }
});

test('the button opens it too, with the client and the number that are there; Cancel leaves everything as it was', async () => {
    const t = page();
    t.press('data-new-machine');
    assert.deepEqual([t.isOpen(), t.text().includes(QUESTION), t.field('number').value, t.field('client').value], [true, false, '', '']);
    t.press('data-no');
    assert.deepEqual([t.isOpen(), t.page.document.activeElement === t.open()], [false, true]);
    t.type(t.who, [...'PC-9'].map(key => [key, 150])); t.press('data-new-machine');
    assert.equal(t.field('number').value, 'PC-9');
    t.press('data-no');
    t.scans.code('K-1'); await t.scans.settled(); t.press('data-new-machine');
    assert.deepEqual([t.field('number').value, t.field('client').value], ['', 'Ada Miller']);
    t.press('data-no');
    assert.deepEqual([t.who.value, t.target()], ['Ada Miller', { person: 'Ada Miller', clientId: 5 }]);
});

test('a name with a digit typed by hand: after Cancel it is looked for among the clients, as without the module', async () => {
    const t = page();
    t.type(t.who, byHand('Kim2')); await t.done();
    assert.equal(t.isOpen(), true);
    const before = t.searched.length;    // the field may have searched by itself, 200 ms after the last key
    t.press('data-no');
    assert.equal(t.searched.length, before + 1);
    await t.done();
    assert.deepEqual([[...new Set(t.searched)], t.target()], [['Kim2'], { person: 'Kim2', clientId: null }]);
});

test('not asked for a name, for somebody or something known, a deleted label, over a typed name, anywhere else, and without the module', async () => {
    for (const text of ['Kim', 'Halle 7', 'RAM']) {
        const t = page(); t.type(t.who, byHand(text)); await t.done();
        assert.deepEqual([t.isOpen(), t.searched.at(-1), t.target()], [false, text, { person: text, clientId: null }], text);
    }
    const phone = page({ clients: ['0171'] }); phone.type(phone.who, byHand('0171')); await phone.done();
    assert.deepEqual([phone.isOpen(), [...new Set(phone.searched)], phone.target()], [false, ['0171'], { person: '0171', clientId: null }], 'the number of a phone');
    const over = page(); over.type(over.who, [...'Kim'].map(key => [key, 150])); over.type(over.who, scanned('PC-9')); await over.done();
    assert.deepEqual([over.isOpen(), over.target(), over.messages.at(-1)], [false, { person: 'Kim', clientId: null }, 'PC-9: No item found.']);
    const gone = page(); gone.type(gone.who, scanned('LOC00008')); await gone.done();
    assert.deepEqual([gone.isOpen(), gone.messages], [false, ['LOC00008: This location no longer exists.']]);
    const other = page(); other.scans.code('PC-9'); other.type(other.job, scanned('PC-8')); await other.done();
    assert.deepEqual([other.isOpen(), other.messages.length], [false, 2]);
    const off = page({ install: false }); off.type(off.who, scanned('PC-9')); await off.done();
    assert.deepEqual([off.open(), off.isOpen(), off.messages], [undefined, false, ['PC-9: No item found.']]);
});

test('a scan that finds only similar items asks as well, several that match are to be chosen from', async () => {
    for (const [found, isOpen] of [[[{ ...ram, similar: true }], true], [[ram, { ...ram, id: 8 }], false]]) {
        const t = page(); t.page.findItems = () => Promise.resolve(found);
        t.type(t.who, scanned('PC-9')); await t.done();
        assert.equal(t.isOpen(), isOpen);
    }
});

test('refused: the reason, and what was typed stays; a second unknown number does not take the place of the first', async () => {
    const t = page({ answer: () => Promise.reject('Enter a name for the machine.') });
    t.type(t.who, scanned('PC-9')); await t.done();
    all(t.box).filter(el => el.attributes.type === 'hidden').at(-1).value = '5';
    t.press('data-go'); await t.done();
    assert.deepEqual([t.isOpen(), t.text().includes('Enter a name for the machine.'), t.field('number').value, t.sent.length], [true, true, 'PC-9', 1]);
    assert.equal(t.scans.list.ask('PC-8', false), false);
    assert.equal(t.field('number').value, 'PC-9');
});

test('a shelf scanned while the form is open or being saved is where the list goes; the machine is saved all the same', async () => {
    let go; const t = page({ answer: () => new Promise(resolve => { go = () => resolve(NEW); }) });
    t.scans.code('RAM'); t.type(t.who, scanned('PC-9')); await t.done();
    all(t.box).filter(el => el.attributes.type === 'hidden').at(-1).value = '5';
    t.press('data-go'); t.scans.code('LOC00007'); await t.scans.settled();
    assert.deepEqual([t.isOpen(), t.target().place.name, t.button('send').disabled], [false, 'Shelf A', false]);
    go(); await t.done();
    assert.deepEqual([t.target().place.name, t.toasts], ['Shelf A', ['Saved.']]);
});

test('switched to one at a time before the answer: nothing opens in the hidden list', async () => {
    let go; const t = page({ more: { 'PC-9': new Promise(resolve => { go = resolve; }) } });
    t.type(t.who, byHand('PC-9')); t.scans.toggle(); go(undefined); await t.done();
    assert.deepEqual([t.isOpen(), t.messages], [false, []]);
});

test('a machine or a shelf is set before the answer: the number is not found, as without the form', async () => {
    for (const set of [t => t.scans.list.setMachine({ unitId: 8, text: 'Laptop (S/N L-1)', itemId: 2, client: null }), t => t.scans.list.setPlace({ id: 7, name: 'Shelf A' })]) {
        let go; const t = page({ more: { 'PC-9': new Promise(resolve => { go = resolve; }) } });
        t.type(t.who, scanned('PC-9')); await later(null, 30); set(t);
        const target = t.target(); go(undefined); await t.done();
        assert.deepEqual([t.isOpen(), t.messages, t.target()], [false, ['PC-9: No item found.'], target]);
    }
});

test('a customer number scanned while the form is open is the client in it; an item changes nothing, nor a client chosen in it', async () => {
    for (const first of [[], ['K-1']]) {
        const t = page({ more: { 'K-2': ben } }), id = () => all(t.box).filter(el => el.attributes.type === 'hidden').at(-1);
        for (const code of first) { t.scans.code(code); await t.scans.settled(); }
        if (first.length) t.press('data-new-machine'); else { t.type(t.who, scanned('PC-9')); await t.done(); t.press('data-go'); assert.equal(t.text().includes('Pick a client first'), true); }
        t.scans.code('K-2'); await t.scans.settled();
        assert.deepEqual([t.isOpen(), t.field('client').value, id().value, t.target()], [true, 'Ben', 6, { person: 'Ben', clientId: 6 }]);
        assert.equal(all(t.box).find(el => el.classes.has('alert-danger')).classList.contains('d-none'), true, 'what was missing is there');
        t.field('client').value = 'Cleo'; id().value = '7';
        t.scans.code('RAM'); await t.scans.settled();
        assert.deepEqual([t.field('client').value, id().value], ['Cleo', '7']);
        t.scans.code('K-2'); await t.scans.settled();
        assert.deepEqual([t.field('client').value, id().value], ['Ben', 6]);
        t.press('data-go'); await t.done();
        assert.equal(t.sent[0][1].clientId, 6);
    }
});

test('the client scanned again while the machine is being saved for the same one: the machine is where the list goes', async () => {
    let go; const t = page({ answer: () => new Promise(resolve => { go = () => resolve(NEW); }) });
    for (const code of ['RAM', 'K-1']) { t.scans.code(code); await t.scans.settled(); }
    t.press('data-new-machine'); t.press('data-go');
    t.scans.code('K-1'); await t.scans.settled();
    assert.equal(t.isOpen(), true);
    go(); await t.done();
    assert.deepEqual([t.target().machine.clientMachineId, t.isOpen(), t.toasts, t.button('send').textContent], [3, false, [], 'Install 1 in Office PC (S/N PC-9)']);
});

test('a client chosen by hand in the form wins over a customer number that is answered later, not over one scanned after it', async () => {
    for (const first of [[], ['K-1']]) {
        const t = page({ more: { 'K-2': ben } }), { findItems } = t.page, id = () => all(t.box).filter(el => el.attributes.type === 'hidden').at(-1);
        for (const code of first) { t.scans.code(code); await t.scans.settled(); }
        t.press('data-new-machine');
        t.page.findItems = code => later(null, 40).then(() => findItems(code));
        t.scans.code('K-2');
        t.type(t.field('client'), [['C', 150], ['l', 150]]); id().value = 7;
        await later(null, 60); await t.done();
        assert.deepEqual([t.isOpen(), t.field('client').value.endsWith('Cl'), id().value], [true, true, 7]);
        assert.deepEqual(t.messages, first.length ? [] : ['K-2: ignored, “Where to” was changed meanwhile.']);
        t.scans.code('K-2'); await later(null, 60); await t.done();
        assert.deepEqual([t.field('client').value, id().value], ['Ben', 6]);
    }
});

test('Cancel after a client was scanned into the form of a number typed by hand looks for nobody', async () => {
    const t = page({ more: { 'K-2': ben } });
    t.type(t.who, byHand('PC-9')); await t.done();
    t.scans.code('K-2'); await t.scans.settled();
    await later(null, 250);    // the search for what was typed comes 200 ms after it
    const before = t.searched.length;
    t.press('data-no'); await t.done();
    assert.deepEqual([t.searched.length, t.target(), t.isOpen()], [before, { person: 'Ben', clientId: 6 }, false]);
    assert.equal(t.page.document.activeElement, t.open());
});

test('a customer number scanned while the machine is being saved stays in "Where to"; a refusal is said in the corner', async () => {
    for (const isRefused of [false, true]) {
        let go; const t = page({ more: { 'K-2': ben }, answer: () => new Promise((resolve, reject) => { go = () => (isRefused ? reject('Enter a name for the machine.') : resolve(NEW)); }) });
        t.scans.code('K-1'); await t.scans.settled(); t.press('data-new-machine'); t.press('data-go');
        t.scans.code('K-2'); await t.scans.settled(); go(); await t.done();
        assert.deepEqual([t.sent[0][1].clientId, t.isOpen(), t.target(), t.toasts], [5, false, { person: 'Ben', clientId: 6 }, [isRefused ? 'Enter a name for the machine.' : 'Saved.']]);
    }
});
