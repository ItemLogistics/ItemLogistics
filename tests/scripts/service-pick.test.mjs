// A scan typed into a choice of what is agreed with a client (#461, hold in server/src/modules/services/js/service-pick.ts): a scanner sends Shift before each
// capital letter, and a select chooses by the letters it gets. The choice stays as it was and the whole code is handed on, once. The choice in every form is in
// tests/e2e/t-service-checkout.mjs. Run with: node --test tests/scripts/*.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { load, run } from './script-page.mjs';

const ENTRIES = ['', 'LAN care', 'Cloud', 'Onsite'];

/** A select with the cursor that does with a key what the browser does: a letter chooses the next entry that begins with it. */
function select(value, on = {}) {
    const page = load([]), heard = {}, codes = [], said = [];
    let now = 1000;
    Object.assign(page, { apiGet: async () => [], showToast: message => said.push(message), matchMedia: () => ({ matches: true }) });
    run(page, 'service-pick.js');
    const field = { value, hasCursor: true, addEventListener: (type, work) => { heard[type] = work; }, blur() { this.hasCursor = false; } };
    page.servicePick.hold(field, { scan: code => codes.push(code), ...on });
    function key(name, gap = 4) {
        now += gap;
        const e = { key: name, timeStamp: now, preventDefault() { this.isPrevented = true; }, stopPropagation() {} };
        heard.keydown(e);
        const next = name.length === 1 && !e.isPrevented && ENTRIES.find(entry => entry.toLowerCase().startsWith(name.toLowerCase()));
        if (next) { field.value = next; heard.change({}); }
    }
    return { field, codes, said, key, scan(code, withShift) { for (const letter of code) { if (withShift && /[A-Z]/.test(letter)) key('Shift', 1); key(letter); } key('Enter'); } };
}

test('a scan leaves the choice as it was and is handed on whole, with Shift before its capital letters and without', () => {
    for (const withShift of [true, false]) for (const code of ['LOC00007', 'DRILL', 'AB-1', 'Cloud-7', '4711']) for (const before of ENTRIES) {
        const { field, codes, scan } = select(before);
        scan(code, withShift);
        assert.deepEqual([field.value, codes, field.hasCursor], [before, [code], false], `${code} over "${before}"${withShift ? ' with Shift' : ''}`);
    }
});

test('two scans one after the other are two codes, and nobody to take one: it is named', () => {
    const two = select('Cloud');
    two.scan('LAN-1', true);
    two.key('O', 400);
    two.key('N');
    two.key('S');
    two.key('Enter');
    assert.deepEqual([two.codes, two.field.value], [['LAN-1', 'ONS'], 'Cloud']);
    const none = select('Cloud', { scan: undefined });
    none.scan('LAN-1', true);
    assert.deepEqual([none.field.value, none.said], ['Cloud', ['LAN-1: Not taken. Scan it again.']]);
});

test('typed by hand a letter chooses, also with Shift, and Enter after it hands nothing on', () => {
    for (const letters of [['o'], ['Shift', 'O'], ['l', 'c', 'o']]) {
        const { field, codes, key } = select('');
        for (const letter of letters) key(letter, 150);
        key('Enter', 150);
        assert.deepEqual([field.value, codes, field.hasCursor], ['Onsite', [], true], letters.join());
    }
});

test('two entries of the same name, as after a renewal, say their number and end in a select, and only they', () => {
    const page = load([]);
    Object.assign(page, { APP_LOCALE: 'en-US' });
    run(page, 'service-pick.js');
    const entry = (id, name, number, endsOn) => ({ id, name, number, startsOn: null, endsOn, state: 'active' });
    const shown = page.servicePick.names([entry(1, 'Updates', 'V-1', '2026-12-31'), entry(2, 'Updates', null, null), entry(3, 'Care', 'V-3', '2027-01-31')]);
    assert.deepEqual(shown.map(({ id, name }) => [id, name]), [[1, 'Updates (V-1 · End Dec 31, 2026)'], [2, 'Updates (No end)'], [3, 'Care']]);
});
