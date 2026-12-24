// The live filter of the Inventory page (inventory-list.js): which rows a text leaves while the full-text search is off, and while
// it is on but cannot say, as its index is not ready. Run with: node --test tests/scripts/*.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { inBoth } from '../../server/src/stock/code-forms.ts';
import { load, webPath } from './script-page.mjs';

const UPC = '036000291452', EAN = `0${UPC}`;
const ROWS = { short: `Drill ${UPC} Shelf 1`, long: `Saw ${EAN} Shelf 2`, box: `Box of ${UPC}-B Shelf 3`, other: 'Tape 036000291453 Shelf 4', wrong: 'Glue 0036000291453 Shelf 5', maker: 'Lamp 4006381333931 Shelf 6' };

function pageOf(scripts) {
    const page = load(['site.js', ...scripts]), rows = Object.entries(ROWS).map(([name, search]) => ({ name, dataset: { search } }));
    page.apiGet = async () => ({ ids: null, similar: false });
    page.setTimeout = work => work();
    const style = { display: '' }, parts = { 'inv-filters': { addEventListener() {} }, 'desk-q': { value: '', defaultValue: '' }, 'desk-said': {}, 'inv-none': { content: { cloneNode: () => null } },
        'inv-tbody': { children: rows.map(row => Object.assign(row, { style, setAttribute() {}, removeAttribute() {} })), addEventListener() {}, closest: () => ({ classList: { toggle() {} }, after() {} }) } };
    const counter = { said: [], childNodes: ['60 items'], set textContent(text) { this.said.push(text); }, replaceChildren(...nodes) { this.said.push(...nodes); } };
    page.document.getElementById = id => parts[id] ?? null;
    page.document.querySelector = s => (s === '.il-inv-count > span' ? counter : null);
    vm.runInContext(readFileSync(webPath('js/inventory-list.js'), 'utf8'), page);
    return { page, rows, counter };
}
// filter(text): the names of the rows that text leaves. scripts: those of the page beside its own.
function filterOf(scripts) {
    const { page, rows } = pageOf(scripts);
    return text => new Promise(resolve => {
        page.pgFilter = (id, fits) => resolve(rows.filter(row => !fits || fits(row)).map(row => row.name));
        page.inventoryList.filter(text);
    });
}

for (const [when, scripts] of [['with the full-text search off', []], ['while its index is not ready', ['search-text.js']]]) test(`${when} the filter finds both forms of a product code`, async () => {
    const filter = filterOf(scripts);
    for (const code of [UPC, EAN, ` ${EAN} `]) assert.deepEqual(await filter(code), ['short', 'long', 'box'], code);
    for (const [text, wanted] of [['036000291453', ['other', 'wrong']], ['0036000291453', ['wrong']], ['4006381333931', ['maker']], ['DRILL', ['short']], ['', Object.keys(ROWS)]])
        assert.deepEqual(await filter(text), wanted, `"${text}"`);
    // With another word beside it only word by word
    assert.deepEqual(await filter(`drill ${EAN}`), scripts.length ? ['short'] : []);
});

test('the number above the list is that of the rows a text leaves, and without one what the server said', async () => {
    const { page, counter } = pageOf([]);
    page.tn = (n, one, many) => (n === 1 ? one : many).replace('{0}', n);
    page.pgFilter = () => {};
    for (const text of ['shelf', 'drill', 'nothing like it', '']) await page.inventoryList.filter(text);
    assert.deepEqual(counter.said, ['6 items', '1 item', '0 items', '60 items']);
});

test('the filter takes the same code for one as the server does', async () => {
    const filter = filterOf([]);
    for (const code of [EAN, '0036000291453', '0012345678905', '0400638133393', '00036000291452', '0000000000000', '4006381333931', '01234565'])
        assert.equal((await filter(code)).includes('short'), ROWS.short.includes(inBoth(code)), code);
    for (let last = 0; last < 10; last++) assert.equal((await filter(EAN.slice(0, 12) + last)).includes('short'), last === 2, String(last));
});

test('the keys of a scan do not filter: the rows stay those of the text before, also if that was still on its way', async () => {
    const { page } = pageOf([]), timers = new Map(), left = [], list = page.inventoryList, go = async () => { for (const work of timers.values()) work(); timers.clear(); await new Promise(setImmediate); };
    page.setTimeout = work => { timers.set(timers.size + 1, work); return timers.size; };
    page.clearTimeout = timer => timers.delete(timer);
    page.pgFilter = (id, fits) => left.push(fits ? 'some' : 'all');
    list.filter('drill'); await go();
    list.filter('drillMON-27'); list.keep('drill'); await go();
    assert.deepEqual([left, list.text()], [['some'], 'drill']);
    list.filter('saw'); list.filter('sawMON-27'); list.keep('saw');
    assert.equal(list.text(), 'saw');
    await go();
    assert.deepEqual([left, list.text()], [['some', 'some'], 'saw']);
});
