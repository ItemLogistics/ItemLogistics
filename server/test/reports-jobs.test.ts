// The Jobs report (#65 step 9): what was used and taken for a job. The cases of the .NET app's test, on a database.
import assert from 'node:assert/strict';
import test from 'node:test';
import { jobReport, jobUnits, NO_JOB_FILTER, totalTimeOut, units, type JobSummary } from '../src/modules/reports/data/jobs.ts';
import { spanMs } from '../src/lib/zone.ts';
import { at, LANGUAGES, reportDb, reusable, rounds, textsOf, type Seed } from './report-helpers.ts';

const HOUR = 3_600_000, DAY = 24 * HOUR;
const MONDAY = Date.UTC(2026, 2, 2, 9);
const DRILL = 101, SCREWS = 102;

interface Jobs extends Seed {
    checkOut(job: string, options?: { who?: string; out?: number; returnedAfter?: number; lost?: boolean; quantity?: number }): void;
    move(job: string, changeType: string, quantity: number, item?: number): void;
    report(lang?: string): Promise<JobSummary[]>;
}

function jobs(t: { after(fn: () => void): void }): Jobs {
    const seed = reportDb(t);
    seed.add('InventoryItems', reusable('Drill', { Id: DRILL }));
    seed.add('InventoryItems', { Id: SCREWS, Name: 'Screws' });
    return {
        ...seed,
        checkOut: (job, { who = 'Sam', out = MONDAY, returnedAfter, lost = false, quantity = 1 } = {}) => void seed.add('CheckoutRecords', {
            InventoryItemId: DRILL, JobNumber: job, CheckedOutBy: who, Quantity: quantity, IsLost: lost ? 1 : 0, CheckedOutAt: at(out),
            CheckedInAt: returnedAfter === undefined ? null : at(MONDAY + returnedAfter),
        }),
        move: (job, changeType, quantity, item = SCREWS) => void seed.add('StockMovements', {
            InventoryItemId: item, JobNumber: job, ChangeType: changeType, Quantity: quantity, Timestamp: at(MONDAY),
        }),
        report: (lang = 'en') => seed.read((db) => jobReport(db, NO_JOB_FILTER, { lang, now: MONDAY + 3 * DAY, deleted: textsOf(lang).t('Deleted item') })),
    };
}
function single<T>(rows: readonly T[]): T {
    assert.equal(rows.length, 1);
    return rows[0]!;
}

test('consumables are totalled, less what came back unused', async (t) => {
    const seed = jobs(t);
    seed.move('J-1', 'Consume', 10);
    seed.move('J-1', 'Consume', 5);
    seed.move('J-1', 'Restock', 4);
    assert.deepEqual(single((await seed.report())).consumables, [{ itemName: 'Screws', quantityUsed: 11, client: null }]);
});

test('each checkout has its own duration, and the item is counted and totalled', async (t) => {
    const seed = jobs(t);
    seed.checkOut('J-1', { returnedAfter: 2 * HOUR });
    seed.checkOut('J-1', { returnedAfter: 5 * HOUR });
    const drill = single(single(await seed.report()).reusables);
    assert.equal(drill.checkouts.length, 2);
    assert.equal(spanMs(totalTimeOut(drill)), 7 * HOUR);
    assert.deepEqual(drill.checkouts.map((c) => spanMs(c.duration) / HOUR), [2, 5]);
});

test('the first checkout of an item comes first, whichever was entered first', async (t) => {
    const seed = jobs(t);
    seed.checkOut('J-1', { who: 'second' });
    seed.checkOut('J-1', { who: 'third', out: MONDAY + HOUR });
    seed.checkOut('J-1', { who: 'first', out: MONDAY - DAY });
    assert.deepEqual(single(single(await seed.report()).reusables).checkouts.map((c) => c.who), ['first', 'second', 'third']);
});

test('an item still out is timed up to now', async (t) => {
    const seed = jobs(t);
    seed.checkOut('J-1');
    const checkout = single(single(single(await seed.report()).reusables).checkouts);
    assert.equal(spanMs(checkout.duration), 3 * DAY);
    assert.equal(checkout.endedAt, null);
    assert.equal(checkout.standing, 'Checked out');
});

test('a part in a machine is installed, not out (#11)', async (t) => {
    const seed = jobs(t);
    seed.add('Clients', { Id: 1, FirstName: 'Acme' });
    seed.add('ClientMachines', { Id: 1, ClientId: 1, Name: 'PC', Number: 'P-1', NumberKey: 'P-1' });
    seed.add('CheckoutRecords', { InventoryItemId: DRILL, JobNumber: 'J-1', CheckedOutAt: at(MONDAY), InstalledInClientMachineId: 1 });
    assert.equal(single(single(single(await seed.report()).reusables).checkouts).standing, 'Installed');
    const out = await seed.read((db) => jobReport(db, { ...NO_JOB_FILTER, show: 'Out' }, { lang: 'en', now: MONDAY, deleted: '' }));
    assert.deepEqual(out, []);
});

test('lost units are counted against the job', async (t) => {
    const seed = jobs(t);
    seed.checkOut('J-1', { returnedAfter: DAY, lost: true, quantity: 2 });
    seed.checkOut('J-1', { returnedAfter: DAY });
    const job = single(await seed.report());
    assert.equal(jobUnits(job, 'Lost'), 2);
    assert.equal(units(single(job.reusables), 'Lost'), 2);
    assert.equal(jobUnits(job, 'Written off'), 0);
});

test('job numbers differing only in capitals are one job, shown as the first checkout spells it', async (t) => {
    const seed = jobs(t);
    seed.checkOut('ab-ä1');
    seed.checkOut('AB-ä1');
    seed.move('AB-Ä1', 'Consume', 1);
    const job = single(await seed.report());
    assert.equal(job.jobNumber, 'ab-ä1');
    assert.equal(single(job.reusables).checkouts.length, 2);
    assert.equal(job.consumables.length, 1);
});

test('the most recently active job comes first; jobs of the same time keep the order they were first seen in', async (t) => {
    const seed = jobs(t);
    seed.move('old', 'Consume', 1);
    seed.move('older', 'Consume', 1);
    seed.checkOut('recent', { returnedAfter: 2 * DAY });
    const found = await seed.report();
    assert.deepEqual(found.map((j) => j.jobNumber), ['recent', 'old', 'older']);
    assert.equal(found[0]!.lastActivityAt, at(MONDAY + 2 * DAY));
});

test('history for a removed item is still reported', async (t) => {
    const seed = jobs(t);
    seed.run('DELETE FROM InventoryItems');
    seed.move('J-1', 'Consume', 1);
    seed.checkOut('J-1');
    const job = single(await seed.report());
    assert.equal(single(job.consumables).itemName, 'Deleted item');
    assert.equal(single(job.reusables).itemName, 'Deleted item');
    const german = single(await seed.report('de'));
    assert.deepEqual([german.consumables[0]!.itemName, german.reusables[0]!.itemName], ['Gelöschter Artikel', 'Gelöschter Artikel']);
});

test('a used item of which everything came back is not listed, nor a job with nothing else', async (t) => {
    const seed = jobs(t);
    const NAILS = 103;
    seed.add('InventoryItems', { Id: NAILS, Name: 'Nails' });
    // J-1 used screws and brought all nails back, J-2 brought back all, J-3 more than it took; J-4 has a checkout, too
    seed.move('J-1', 'Consume', 3);
    for (const job of ['J-1', 'J-2', 'J-4']) {
        seed.move(job, 'Consume', 5, NAILS);
        seed.move(job, 'Restock', 5, NAILS);
    }
    seed.move('J-3', 'Consume', 1);
    seed.move('J-3', 'Restock', 2);
    seed.checkOut('J-4');
    const found = new Map((await seed.report()).map((job) => [job.jobNumber, job]));
    assert.deepEqual([...found.keys()].sort(), ['J-1', 'J-4']);
    assert.deepEqual(found.get('J-1')!.consumables, [{ itemName: 'Screws', quantityUsed: 3, client: null }]);
    assert.deepEqual([found.get('J-4')!.consumables, found.get('J-4')!.reusables.length], [[], 1]);
});

for (const lang of LANGUAGES)
    test(`the items of a job are in the order of the language (${lang})`, async (t) => {
        const seed = jobs(t);
        for (const [id, name] of [[1, 'Zange'], [2, 'Äpfel'], [3, 'apple'], [4, 'Bohrer']] as const) {
            seed.add('InventoryItems', reusable(name, { Id: id }));
            seed.add('CheckoutRecords', { InventoryItemId: id, JobNumber: 'J-1' });
            seed.move('J-1', 'Consume', 1, id);
        }
        const job = single(await seed.report(lang));
        assert.deepEqual(job.reusables.map((r) => r.itemName), ['Äpfel', 'apple', 'Bohrer', 'Zange']);
        assert.deepEqual(job.consumables.map((r) => r.itemName), ['Äpfel', 'apple', 'Bohrer', 'Zange']);
    });

test('a job on more than a page of rows is read whole', async (t) => {
    const seed = jobs(t);
    seed.addAll('StockMovements', Array.from({ length: 2_500 }, (_, i) => ({ InventoryItemId: SCREWS, JobNumber: `J-${i % 500}`, Quantity: 1 })));
    const found = await seed.report();
    assert.equal(found.length, 500);
    assert.ok(found.every((j) => j.consumables[0]!.quantityUsed === 5));
});

test('the event loop is free while the jobs are built', async (t) => {
    // Under 1,000 rows of each kind: the reads and the grouping have no turn of their own, all come from the jobs
    const seed = jobs(t);
    seed.addAll('StockMovements', Array.from({ length: 900 }, (_, i) => ({ InventoryItemId: SCREWS, JobNumber: `J-${i % 300}` })));
    seed.addAll('CheckoutRecords', Array.from({ length: 900 }, (_, i) => ({ InventoryItemId: DRILL, JobNumber: `J-${i % 300}` })));
    assert.ok(await rounds(() => seed.report()) >= 3);
});
