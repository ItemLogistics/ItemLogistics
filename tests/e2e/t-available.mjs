// t-available.mjs <port>: the list "Available to Checkout" of the overview (#336), with answers the test gives: its pages and their
// size, what the filter finds and what it leaves out, an item of which none is left, nothing found, an answer that does not come and
// one that comes too late, the list read again after a booking, and the two ways out of a row. Then the pages of the other two lists,
// and the scan window that opens with /?scan=1.
import { open, ok, summary, settled, until, watchCalls, holds } from './lib.mjs'; import { isDeepStrictEqual } from 'node:util';
const port = +process.argv[2];
const { browser, page } = await open(port, { locale: 'en-US', viewport: { width: 1360, height: 900 }, serviceWorkers: 'block', onContext: watchCalls }); await holds(page.context());
const errors = []; page.on('pageerror', e => errors.push(e.message));
const same = (is, should, what) => ok(isDeepStrictEqual(is, should), what, isDeepStrictEqual(is, should) ? '' : JSON.stringify(is));
const item = (id, name, availableQuantity, more = {}) => ({ id, name, location: null, sku: null, availableQuantity, categoryName: null, categoryColor: null, isLowStock: false, ...more });
const TWELVE = [item(1, 'Drill <1>', 3, { location: 'Box 3', locationIn: ['Shelf "A"'], categoryName: 'Tools & more' }), item(2, 'Saw', 2, { categoryName: 'tools' }), item(3, 'Gone', 0, { location: 'Cellar' }),
  ...Array.from({ length: 10 }, (_, i) => item(10 + i, `Thing ${i}`, i + 1))];
let items = TWELVE, status = 200, held = null;
await page.route('**/api/inventory/available', async r => { const answer = { status, json: items }; if (held) await held; await r.fulfill(answer); });

const STATES = ['loading', 'error', 'empty', 'results'];
const state = () => page.evaluate(names => names.filter(name => document.getElementById('avail-' + name).checkVisibility()).join(), STATES);
const rows = () => page.locator('#avail-rows li').evaluateAll(all => all.map(li => [li.querySelector('b').textContent, li.querySelector('small').textContent, li.querySelector('.il-num').textContent].join(' | ')));
const names = async () => (await rows()).map(row => row.split(' | ')[0]);
const bar = () => page.evaluate(() => [document.getElementById('avail-range-label').textContent, document.getElementById('avail-prev').disabled, document.getElementById('avail-next').disabled]);
const things = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => `Thing ${from + i}`);

// ── Pages ──
await page.goto('/'); await settled(page);
same([await state(), await rows(), await bar()], ['results', ['Drill <1> | Box 3, on Shelf "A" · Tools & more | 3', 'Saw | tools | 2', 'Thing 0 |  | 1', 'Thing 1 |  | 2', 'Thing 2 |  | 3'], ['Showing 1–5 of 12', true, false]],
  'the first five with place, group and number, markup as text; what is gone is not among them');
await page.click('#avail-next'); same([await names(), await bar()], [things(3, 7), ['Showing 6–10 of 12', false, false]], 'the second page');
await page.click('#avail-next'); same([await names(), await bar()], [things(8, 9), ['Showing 11–12 of 12', false, true]], 'the last one, which is shorter');
await page.click('#avail-prev'); same(await bar(), ['Showing 6–10 of 12', false, false], 'and back');
await page.selectOption('#avail-page-size', '10'); same([(await names()).length, await bar()], [10, ['Showing 1–10 of 12', true, false]], 'ten on a page: from the first again');
await page.click('#avail-next'); await page.selectOption('#avail-page-size', '50'); same([(await names()).length, await bar()], [12, ['Showing 1–12 of 12', true, true]], 'fifty: all on one');
await page.evaluate(() => changeAvailPageSize('?')); same((await names()).length, 5, 'without a number there are five');

// ── The filter ──
const filter = async text => { await page.fill('#avail-filter', text); return names(); };
await page.click('#avail-next'); await page.click('#avail-next');
same([await filter('  TOOLS '), await bar()], [['Drill <1>', 'Saw'], ['Showing 1–2 of 2', true, true]], 'the filter finds the group, in any case, from the first page on');
same([await filter('saw'), await filter('box 3'), await filter('shelf "a')], [['Saw'], ['Drill <1>'], ['Drill <1>']], 'and the name, the place and what is around it');
await filter('cellar');
same([await rows(), await page.locator('#avail-rows .il-num').evaluate(el => el.classList.contains('il-bad')), await page.isDisabled('#avail-rows .il-btn')], [['Gone | Cellar | 0'], true, true], 'also an item that is gone: marked, and it cannot be checked out');
await filter('nothing <like> this'); same([await state(), await page.locator('#avail-empty [role=status]').innerText()], ['empty', 'No reusable items match the filter.'], 'nothing found is said');
await page.locator('#avail-empty button').click(); await page.locator('#scannerModal.show').waitFor(); same(await page.inputValue('#modal-manual-sku'), 'nothing <like> this', '"Add Item" takes the text along');
await page.goto('/'); await settled(page); await filter('saw'); same([await filter(''), await state(), await bar()], [['Drill <1>', 'Saw', ...things(0, 2)], 'results', ['Showing 1–5 of 12', true, false]], 'emptied, everything that is there comes back, without what is gone');
same(await page.locator('#avail-rows .il-num').first().evaluate(el => [el.classList.contains('il-bad'), el.title]), [false, 'Available'], 'and nothing is marked any more');

// ── Out of a row ──
await page.evaluate(() => { window.calls = []; openItemModal = id => calls.push(['view', id]); lookupById = id => calls.push(['book', id]); });
await page.locator('#avail-rows .il-open').nth(1).click(); await page.getByRole('button', { name: 'Checkout: Drill <1>', exact: true }).click();
same(await page.evaluate(() => calls), [['view', 2], ['book', 1]], 'the name opens the item, "Checkout" the scan window with it');

// ── Read again ──
const again = async () => { await page.evaluate(() => loadAvailableItems()); await settled(page); };
await page.click('#avail-next'); await page.click('#avail-next'); items = TWELVE.slice(0, 8); await again();
same([await names(), await bar()], [things(3, 4), ['Showing 6–7 of 7', false, true]], 'after a booking the page stays, or the last one there is by then');
let go; held = new Promise(done => { go = done; }); items = [item(1, 'Late', 1)]; const first = page.waitForRequest('**/api/inventory/available'); await page.evaluate(() => loadAvailableItems()); await first;
same([await state(), await names()], ['results', things(3, 4)], 'the list stays in sight until the answer is there');
held = null; items = [item(2, 'Newest', 1)]; const second = page.waitForResponse('**/api/inventory/available'); await page.evaluate(() => loadAvailableItems()); await second; await until(async () => (await names())[0] === 'Newest');
go(); await settled(page); same(await names(), ['Newest'], 'an answer that comes after a newer one is dropped');
status = 503; await again(); same([await state(), await page.locator('#avail-error').innerText()], ['error', 'Could not load items.'], 'no answer: said so, instead of a list that may be wrong');
await page.fill('#avail-filter', 'new'); same(await state(), 'error', 'the filter then changes nothing');
status = 200; held = new Promise(done => { go = done; }); await page.evaluate(() => loadAvailableItems()); same(await state(), 'loading', 'asked again: it loads'); held = null; go(); await settled(page);
same([await state(), await names()], ['results', ['Newest']], 'and shows what the filter leaves');
items = null; await page.fill('#avail-filter', ''); await again(); same(await state(), 'empty', 'an empty answer is an empty list');

// ── The other lists, and the scan window ──
const line = i => `<li>${i}</li>`, part = (id, n) => `<ul id="${id}-rows">${Array.from({ length: n }, (_, i) => line(i + 1)).join('')}</ul><div id="${id}-pg-bar"><span id="${id}-pg-range"></span><button id="${id}-pg-prev"></button><button id="${id}-pg-next"></button></div>`;
await page.evaluate(markup => { for (const id of ['co', 'lost']) document.querySelectorAll(`[id^=${id}-]`).forEach(el => el.remove()); document.querySelector('main').insertAdjacentHTML('beforeend', markup); turnPages(); }, part('co', 23) + part('lost', 12));
const seen = id => page.evaluate(id => [...document.querySelectorAll(`#${id}-rows li`)].filter(li => li.checkVisibility()).map(li => +li.textContent), id), range = id => page.evaluate(id => document.getElementById(id + '-pg-range').textContent, id);
await page.evaluate(() => pgGo('co-pg', 1));
same([(await seen('co'))[0], (await seen('co')).length, await range('co'), (await seen('lost')).length, await range('lost')], [11, 10, 'Showing 11–20 of 23', 10, 'Showing 1–10 of 12'], 'what is out and what is lost is turned by ten, each for itself');
await page.evaluate(() => { document.getElementById('co-rows').remove(); document.getElementById('lost-rows').remove(); turnPages(); });
await page.goto('/?scan=1'); ok(await page.locator('#scannerModal.show').waitFor().then(() => true, () => false) && await page.inputValue('#modal-manual-sku') === '', '/?scan=1 opens the scan window');
await page.goto('/?scan=0'); await settled(page); ok(await page.locator('#scannerModal.show').count() === 0, 'nothing else does');
ok(!errors.length, 'no script errors', errors.join(' | '));
await browser.close(); summary();
