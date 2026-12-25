// The totals of the Reports page and the dashboard (#65 step 9) far beyond a 32-bit number: each is the exact sum and is
// shown, where the .NET app answered with an error.
import assert from 'node:assert/strict';
import test from 'node:test';
import { createApp, CULTURE_HEADER, KEY_HEADER, ROLES_HEADER } from '../src/app.ts';
import { dbAccess } from '../src/lib/db-access.ts';
import { dashboardSummary, sumOf } from '../src/modules/dashboard/summary.ts';
import { checkoutList } from '../src/modules/reports/data/checkout-list.ts';
import { jobReport, jobUnits, NO_JOB_FILTER, units } from '../src/modules/reports/data/jobs.ts';
import { NONE } from '../src/modules/labels/sizes.ts';
import { itemLabels } from '../src/modules/reports/data/labels.ts';
import { lostReport, writtenOffReport } from '../src/modules/reports/data/lost.ts';
import { stockReport } from '../src/modules/reports/data/stock.ts';
import { encodeShell, SHELL_HEADER } from '../src/pages/context.ts';
import { reportItems } from '../src/stock/items.ts';
import { assets, shell, texts } from './pages-helpers.ts';
import { at, reportDb, reusable, type Seed } from './report-helpers.ts';

const MAX = 2_147_483_647, TWICE = 2 * MAX;
const NOW = Date.UTC(2026, 11, 21, 12), DAY = 86_400_000;
const DRILL = 1, SCREWS = 2;

/** Two rows of the largest quantity for every total. */
function seeded(t: { after(fn: () => void): void }): Seed {
    const seed = reportDb(t);
    seed.add('InventoryItems', reusable('Drill', { Id: DRILL, SKU: 'DR-1', Quantity: MAX }));
    seed.add('InventoryItems', { Id: SCREWS, Name: 'Screws', SKU: 'SC-1', Quantity: MAX });
    seed.add('Clients', { Id: 1, FirstName: 'Ada' });
    const shared = { InventoryItemId: DRILL, JobNumber: 'J-1', Quantity: MAX, CheckedOutAt: at(NOW - 3 * DAY) };
    const back = { CheckedInAt: at(NOW - 2 * DAY) };
    for (const more of [{}, { ...back, IsLost: 1 }, { ...back, WrittenOffAt: at(NOW - DAY), WrittenOffBy: 'kim' }])
        seed.addAll('CheckoutRecords', [{ ...shared, ...more }, { ...shared, ...more }]);
    seed.addAll('StockMovements', [1, 2].map(() => ({ InventoryItemId: SCREWS, JobNumber: 'J-1', ClientId: 1, KitCheckoutId: null, Quantity: MAX })));
    seed.run(`INSERT INTO AppSettings ("Key", "Value", UpdatedAt) VALUES ('module.jobs.enabled', 'true', '2026-01-01')`);
    return seed;
}

test('a sum is exact beyond the int range, in any order', () => {
    assert.equal(sumOf([MAX, 1]), 2_147_483_648);
    assert.equal(sumOf([-2_147_483_648, -1]), -2_147_483_649);
    assert.equal(sumOf([MAX, 5, -10]), sumOf([-10, MAX, 5]));
    assert.equal(sumOf([]), 0);
});

test('the stock report and the barcode sheet built on it', async (t) => {
    const report = stockReport(await seeded(t).read((db) => reportItems(db)));
    assert.equal(report.totalQuantity, TWICE);
    assert.equal(itemLabels(report, NONE).labels.length, 2);
});

test('the lost and the written-off pieces', async (t) => {
    const seed = seeded(t);
    assert.equal((await seed.read((db) => lostReport(db, { unknown: 'Unknown' }))).total, TWICE);
    assert.equal((await seed.read((db) => writtenOffReport(db, { from: null, to: null }, 'UTC', { unknown: 'Unknown' }))).total, TWICE);
});

test('a job: what was used, and the pieces lost and written off of an item and of the job', async (t) => {
    const seed = seeded(t);
    seed.addAll('CheckoutRecords', [1, 2].map(() => ({ InventoryItemId: SCREWS, JobNumber: 'J-1', Quantity: MAX, IsLost: 1 })));
    const [job] = await seed.read((db) => jobReport(db, NO_JOB_FILTER, { lang: 'en', now: NOW, deleted: 'Deleted item' }));
    assert.equal(job!.consumables[0]!.quantityUsed, TWICE);
    assert.deepEqual(job!.reusables.map((r) => units(r, 'Lost')), [TWICE, TWICE]);
    assert.deepEqual([jobUnits(job!, 'Lost'), jobUnits(job!, 'Written off')], [2 * TWICE, TWICE]);
});

test('the used items in the list of a client', async (t) => {
    const seed = seeded(t);
    seed.run('UPDATE StockMovements SET KitCheckoutId = 7');
    const rows = await seed.read((db) => checkoutList(db,
        { show: 'Used', clientId: 1, text: null, from: null, to: null, onlyOverdue: false, withUsed: true, withInstalled: false }, { zone: 'UTC', now: NOW, unknown: 'Unknown' }));
    assert.deepEqual(rows.map((r) => r.quantity), [TWICE]);
});

test('the two totals of the dashboard', async (t) => {
    const s = await dashboardSummary(dbAccess(seeded(t).file), { now: NOW, zone: 'UTC', hosted: false, maintenance: true, unknown: 'Unknown' });
    assert.deepEqual([s.totalQuantity, s.checkedOutCount], [TWICE, TWICE]);
});

test('every tab and file with such a total opens and shows it', async (t) => {
    const app = createApp('sums-test-'.padEnd(43, 'k'), texts, () => {}, { assets, db: dbAccess(seeded(t).file), now: () => NOW });
    const get = async (path: string): Promise<string> => {
        const res = await app.request(new Request(`http://node${path}`, { headers: {
            [KEY_HEADER]: 'sums-test-'.padEnd(43, 'k'), [CULTURE_HEADER]: 'en', [ROLES_HEADER]: 'Admin', [SHELL_HEADER]: encodeShell(shell({ user: {} })),
        } }));
        assert.equal(res.status, 200, path);
        return res.text();
    };
    const shown = String(TWICE);
    for (const path of ['/', '/Reports', '/Reports?tab=checkout', '/Reports?tab=checkout&show=Lost', '/Reports?tab=lost', '/Reports?tab=lost&show=writtenoff', '/Reports?tab=jobs',
        '/Reports?handler=ExportJobsCsv']) assert.ok((await get(path)).includes(shown), path);
    assert.ok((await get('/Reports?tab=barcodes')).includes('data-sku-val="DR-1"'));
    for (const handler of ['ExportCsv', 'ExportLostCsv', 'ExportCheckoutsCsv']) assert.ok((await get(`/Reports?handler=${handler}`)).includes(String(MAX)), handler);
});
