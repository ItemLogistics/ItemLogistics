// Two of five pieces came back with a scan (#65 step 9): the scan splits the record, and the job report and the
// client's window still add up. The report's part of the .NET app's scan test, on the rows that split leaves.
import assert from 'node:assert/strict';
import test from 'node:test';
import { checkoutList, type CheckoutFilter, type CheckoutRow } from '../src/modules/reports/data/checkout-list.ts';
import { jobReport, NO_JOB_FILTER } from '../src/modules/reports/data/jobs.ts';
import { reportDb, reusable } from './report-helpers.ts';

const NOW = Date.UTC(2026, 2, 3, 9);
const sum = (rows: readonly { quantity: number }[]): number => rows.reduce((n, r) => n + r.quantity, 0);

test('returning two of five leaves three out: the job and the client\'s history still add up', async (t) => {
    const seed = reportDb(t);
    seed.add('InventoryItems', reusable('Drill', { Id: 1, Quantity: 5, CheckedOutCount: 3 }));
    seed.add('Clients', { Id: 1, FirstName: 'Müller GmbH' });
    const shared = { InventoryItemId: 1, CheckedOutBy: 'Müller GmbH', ClientId: 1, JobNumber: 'J-100', CheckedOutAt: '2026-03-02 09:00:00' };
    seed.add('CheckoutRecords', { ...shared, Quantity: 3 });
    seed.add('CheckoutRecords', { ...shared, Quantity: 2, CheckedInAt: '2026-03-02 10:00:00' });

    const jobs = await seed.read((db) => jobReport(db, { ...NO_JOB_FILTER, jobNumber: 'J-100' }, { lang: 'en', now: NOW, deleted: 'Deleted item' }));
    assert.equal(jobs.length, 1);
    assert.equal(jobs[0]!.reusables.length, 1);
    const lines = jobs[0]!.reusables[0]!.checkouts;
    assert.equal(sum(lines), 5);
    assert.equal(sum(lines.filter((l) => l.standing === 'Checked out')), 3);
    assert.equal(sum(lines.filter((l) => l.standing === 'Returned')), 2);
    assert.ok(lines.every((l) => l.client === 'Müller GmbH'));

    const list = (show: CheckoutFilter['show']): Promise<CheckoutRow[]> => seed.read((db) => checkoutList(db,
        { show, clientId: 1, text: null, from: null, to: null, onlyOverdue: false, withUsed: false, withInstalled: false }, { zone: 'UTC', now: NOW, unknown: 'Unknown' }));
    const history = await list('All');
    assert.equal(sum(history), 5);
    assert.equal(sum(history.filter((r) => r.checkedInAt === null)), 3);
    assert.ok(history.every((r) => r.jobNumber === 'J-100' && r.clientName === 'Müller GmbH'));
    assert.equal(sum(await list('Out')), 3);
});
