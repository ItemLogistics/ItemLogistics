// t-reports.mjs <port>: the reports whose lists and windows a script fills (#336): a kit that came back without a count is counted
// with the buttons, only once its consumables are there, and a late answer for another kit does not take their place; what is not
// left counts as used, in stock and in the database. The sums of the valuation and how long the consumables last, first without
// anything to show and then with it. The filters of a list named on paper. What is booked is read from the database.
import { open, ok, summary, dbFile, holds, settled, until, WAIT_MS, watchCalls } from './lib.mjs';
import { DatabaseSync } from 'node:sqlite';

const port = +process.argv[2];
const db = (sql, ...args) => {
  const d = new DatabaseSync(dbFile(port), { timeout: 20000 });
  try { return d.prepare(sql).all(...args); } finally { d.close(); }
};
for (const key of ['kits.enabled', 'kits.reconcile', 'cost.enabled', 'forecast.enabled'])
  db("insert or replace into AppSettings(Key,Value,UpdatedAt) values(?,'true','2026-01-01 00:00:00')", `module.${key}`);

const { browser, page } = await open(port, { locale: 'en-US', viewport: { width: 1300, height: 950 }, onContext: async context => { await watchCalls(context); await holds(context); } }), errors = [];
page.on('pageerror', e => errors.push(e.message));
const tab = async name => { await page.goto('/Reports?tab=' + name); await settled(page); };
const text = async selector => (await page.locator(selector).innerText()).replace(/\s+/g, ' ').trim();

// ── Valuation and forecast without anything ──
db('delete from ItemCosts'); db("delete from StockMovements where ChangeType='Consume'");
await tab('valuation');
ok(await page.locator('#val-empty').isVisible() && await text('#val-summary') === 'Total value €0.00 Book value €0.00 Items costed 0', 'valuation: no costs yet', await text('#val-summary'));
await tab('forecast'); ok(await page.locator('#fc-empty').isVisible() && await page.locator('#fc-tbody tr').count() === 0, 'forecast: nothing used yet');

// ── A kit that came back uncounted ──
const post = (path, body) => page.evaluate(async ([path, body]) => { const text = await (await apiSend(path, body)).text(); return text ? JSON.parse(text) : null; }, [path, body]);
const make = async (name, itemType, quantity) => (await post('/api/inventory/create', { name, itemType, quantity, minimumQuantity: 0 })).id;
const tape = await make('R-Tape <b>', 'Consumable', 1500), glue = await make('R-Glue', 'Consumable', 10);
const kits = [];
for (const [name, ...members] of [['R-Case', [tape, 4], [glue, 1]], ['R-Bag', [glue, 2]]]) {
  const kit = await make(name, 'Kit', 1);
  for (const [componentItemId, quantity] of members) await post('/api/inventory/kit/link', { kitId: kit, componentItemId, quantity });
  await post('/api/inventory/kit/checkout', { kitId: kit, quantity: 1, checkedOutBy: 'Sam' });
  const out = db('select Id id from KitCheckouts where KitItemId=?', kit)[0].id; kits.push(out);
  await post('/api/inventory/kit/checkin', { kitCheckoutId: out });
}
const [kase, bag] = kits, left = id => db('select Quantity q from InventoryItems where Id=?', id)[0].q;
const counted = id => db('select ReconciledAt at from KitCheckouts where Id=?', id)[0].at !== null;
await tab('reconcile');
const win = page.locator('#reconcileModal.show'), confirm = page.locator('#rec-confirm'), lines = page.locator('#rec-lines [data-id]'), count = name => page.locator('tr', { hasText: name }).getByRole('button').click();
// The answer for the case is held back until the bag is open
let release, asked = []; const held = new Promise(done => { release = done; });
await page.route('**/api/inventory/kit/reconcile/meta/' + kase, async route => { asked.push(kase); await held; await route.continue(); });
await count('R-Case'); await win.waitFor(); await until(() => asked.length === 1);
ok(await confirm.isDisabled() && await text('#rec-lines') === 'Loading…', 'nothing can be confirmed before there is something to count', await text('#rec-lines'));
await win.getByRole('button', { name: 'Cancel' }).click(); await page.locator('#reconcileModal').waitFor({ state: 'hidden' });
await count('R-Bag'); await win.waitFor(); await lines.first().waitFor();
release(); await settled(page); await page.unroute('**/api/inventory/kit/reconcile/meta/' + kase);
ok(await lines.count() === 1 && (await text('#rec-lines')).startsWith('R-Glue 2 went out'), 'a late answer for the other kit is left alone', await text('#rec-lines'));
const step = (line, sign) => lines.nth(line).getByRole('button', { name: sign, exact: true }).click(), field = line => lines.nth(line).locator('.rec-input');
await step(0, '−'); const least = await field(0).inputValue(); for (let i = 0; i < 4; i++) await step(0, '+'); const most = await field(0).inputValue(); await step(0, '−');
ok(least === '0' && most === '2' && await field(0).inputValue() === '1', 'not below none, not above what went out', [least, most]);
const before = left(glue), again = page.waitForEvent('load', { timeout: WAIT_MS }); await confirm.click(); ok(await until(() => counted(bag)) && left(glue) === before + 1 && !counted(kase), 'one of two is back in stock', left(glue));
await again; await settled(page);
ok(await page.locator('tr', { hasText: 'R-Bag' }).count() === 0 && await page.locator('tr', { hasText: 'R-Case' }).count() === 1, 'the bag is off the list, the case still on it');

// A refusal is told and what was typed stays; then the kit goes through
await count('R-Case'); await win.waitFor(); await lines.nth(1).waitFor();
ok((await text('#rec-lines')).startsWith('R-Tape <b> 4 went out'), 'a name is shown as it is written', await text('#rec-lines'));
await field(0).fill('3');
await page.route('**/api/inventory/kit/reconcile', route => route.fulfill({ status: 400, json: { error: 'Not <now>.' } }), { times: 1 });
await confirm.click(); await page.locator('#rec-error:not(.d-none)').waitFor();
ok(await text('#rec-error') === 'Not <now>.' && await confirm.isEnabled() && await field(0).inputValue() === '3' && !counted(kase), 'a refusal is told, nothing is lost', await text('#rec-error'));
const last = page.waitForEvent('load', { timeout: WAIT_MS }); await confirm.click(); ok(await until(() => counted(kase)) && left(tape) === 1499, 'the case is counted at the second try', left(tape));
await last; await settled(page); await page.getByText('Nothing to reconcile.').waitFor(); ok(true, 'nothing is left to count');

// ── The sums, with something to add up ──
await post('/api/cost/item/' + tape, { unitCost: 1234.5, purchaseDate: null, usefulLifeMonths: null });
await tab('valuation'); const row = selector => page.locator(selector).evaluateAll(all => all.map(tr => [...tr.cells].map(td => td.innerText.trim())));
const sum = '€1,850,515.50', [cost] = await row('#val-tbody tr');
ok(await text('#val-summary') === `Total value ${sum} Book value ${sum} Items costed 1` && await page.locator('#val-empty').isHidden(), 'valuation: the sums', await text('#val-summary'));
ok(cost?.join('|') === `R-Tape <b>|${cost?.[1]}|1499|€1,234.50|${sum}|${sum}`, 'valuation: the item', cost);
await tab('forecast'); const lasts = await row('#fc-tbody tr'), used = lasts.find(r => r[0] === 'R-Tape <b>');
ok(lasts.length === 2 && used?.[1] === '1499' && used?.[2] === '0.13' && /^\d+$/.test(used?.[3]) && /^\d+\/\d+\/\d{4}$/.test(used?.[4]), 'forecast: what the kits used up', lasts);
await page.route('**/api/forecast', route => route.fulfill({ status: 500 })); await tab('forecast');
ok(await text('#fc-error') === 'Could not load forecast.' && await page.locator('#fc-empty').isHidden(), 'forecast: no answer is told'); await page.unroute('**/api/forecast');

// ── On paper ──
const onPaper = async () => { await page.evaluate(() => dispatchEvent(new Event('beforeprint'))); const line = await page.locator('#print-filter').textContent(); await page.evaluate(() => dispatchEvent(new Event('afterprint'))); return line; };
await tab('stock'); const all = await page.locator('#stock-tbody tr').count(); ok(await onPaper() === '', 'the whole list names no filter');
await page.fill('#f-stock-q', 'r-'); await page.selectOption('#f-stock-type', 'Consumable'); await page.check('#f-stock-low');
await until(async () => /^\d+ of /.test(await page.locator('#f-stock-count').innerText())); await page.uncheck('#f-stock-low'); await page.fill('#f-stock-q', 'r-tape');
await until(async () => await page.locator('#f-stock-count').innerText() === `1 of ${all} items`);
ok(await onPaper() === `1 of ${all} items - Search: r-tape, Type: Consumable`, 'the filters and how many rows are left', await onPaper());
await page.reload(); await settled(page); ok(await page.inputValue('#f-stock-q') === 'r-tape' && await page.locator('#stock-tbody tr:visible').count() === 1, 'and they are there on the next visit');
ok(errors.length === 0, 'no script errors', errors.join(' | '));
await browser.close(); summary();
