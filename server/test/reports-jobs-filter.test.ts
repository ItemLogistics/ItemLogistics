// The filter of the Jobs report (#65 step 9): the cases of the .NET app's test, on a database. Job J-1 went to two
// clients, J-2 only to Müller, and on J-3 only screws were used.
import assert from 'node:assert/strict';
import test from 'node:test';
import { jobsCsv } from '../src/modules/reports/csv.ts';
import { isEmptyFilter, jobReport, jobUnits, NO_JOB_FILTER, type JobFilter, type JobSummary } from '../src/modules/reports/data/jobs.ts';
import { ascending } from '../src/lib/collate.ts';
import { spanMs } from '../src/lib/zone.ts';
import { at, reportDb, reusable, type Seed, type Values } from './report-helpers.ts';

const HOUR = 3_600_000, DAY = 24 * HOUR;
const MONDAY = Date.UTC(2026, 2, 2, 9);

interface Jobs extends Seed {
    use(job: string, quantity: number, more?: Values): void;
    report(filter?: Partial<JobFilter>): Promise<JobSummary[]>;
    /** One line for each thing shown, as on the page */
    lines(filter?: Partial<JobFilter>): Promise<string[]>;
}

function jobs(t: { after(fn: () => void): void }): Jobs {
    const seed = reportDb(t);
    seed.add('InventoryItems', reusable('Drill', { Id: 1, SKU: 'DR-100' }));
    seed.add('InventoryItems', reusable('Ladder', { Id: 2, SKU: 'LA-200' }));
    seed.add('InventoryItems', { Id: 3, Name: 'Screws', SKU: 'SC-300' });
    seed.add('Clients', { Id: 1, FirstName: 'Müller', LastName: 'GmbH' });
    seed.add('Clients', { Id: 2, FirstName: 'Acme' });
    const back = at(MONDAY + 2 * HOUR);
    const take = (job: string, item: number, who: string, client: number | null, quantity: number, more: Values = {}): void =>
        void seed.add('CheckoutRecords', { JobNumber: job, InventoryItemId: item, CheckedOutBy: who, ClientId: client, Quantity: quantity, CheckedOutAt: at(MONDAY), ...more });
    const use = (job: string, quantity: number, more: Values = {}): void =>
        void seed.add('StockMovements', { JobNumber: job, InventoryItemId: 3, Quantity: quantity, Timestamp: at(MONDAY + HOUR), ...more });
    take('J-1', 1, 'Sam', 1, 2);
    take('J-1', 1, 'Kim', 2, 1, { IsLost: 1, CheckedInAt: back });
    take('J-1', 2, 'Kim', 2, 1, { CheckedInAt: back });
    take('J-2', 2, 'müller gmbh', null, 1, { CheckedInAt: back, WrittenOffAt: at(MONDAY + DAY) });
    use('J-1', 10);
    use('J-2', 20);
    use('J-3', 30);
    const report = (filter: Partial<JobFilter> = {}): Promise<JobSummary[]> =>
        seed.read((db) => jobReport(db, { ...NO_JOB_FILTER, ...filter }, { lang: 'en', now: MONDAY + 3 * DAY, deleted: 'Deleted item' }));
    return {
        ...seed, use, report,
        lines: async (filter) => (await report(filter)).flatMap((job) => [
            ...job.reusables.flatMap((r) => r.checkouts.map((c) => `${job.jobNumber} ${r.itemName} ${c.quantity} ${c.standing}`)),
            ...job.consumables.map((c) => `${job.jobNumber} ${c.itemName} ${c.quantityUsed} Used`),
        ]).sort(ascending),
    };
}

const KINDS: [JobFilter['show'], string][] = [
    ['Reusable', 'J-1 Drill 1 Lost|J-1 Drill 2 Checked out|J-1 Ladder 1 Returned|J-2 Ladder 1 Written off'],
    ['Out', 'J-1 Drill 2 Checked out'],
    ['Returned', 'J-1 Ladder 1 Returned'],
    ['Lost', 'J-1 Drill 1 Lost'],
    ['WrittenOff', 'J-2 Ladder 1 Written off'],
    ['Used', 'J-1 Screws 10 Used|J-2 Screws 20 Used|J-3 Screws 30 Used'],
];
for (const [show, expected] of KINDS)
    test(`${show} shows only its lines`, async (t) => {
        assert.deepEqual(await jobs(t).lines({ show }), expected.split('|'));
    });

test('without a filter everything is shown', async (t) => {
    assert.ok(isEmptyFilter(NO_JOB_FILTER));
    assert.ok(!isEmptyFilter({ ...NO_JOB_FILTER, show: 'Out' }) && !isEmptyFilter({ ...NO_JOB_FILTER, item: 'x' }));
    assert.equal((await jobs(t).lines()).length, 7);
});

test('a client is found by the picked and by the typed name', async (t) => {
    assert.deepEqual(await jobs(t).lines({ client: 'MÜLLER' }), ['J-1 Drill 2 Checked out', 'J-2 Ladder 1 Written off', 'J-2 Screws 20 Used']);
});

test('used items are shown for a client only if the whole job went there', async (t) => {
    const seed = jobs(t);
    assert.ok(!(await seed.lines({ client: 'Acme' })).some((line) => line.includes('Screws')));
    assert.deepEqual(await seed.lines({ client: 'Müller', show: 'Used' }), ['J-2 Screws 20 Used']);
});

test('a kit of used items only counts for its client', async (t) => {
    const seed = jobs(t);
    seed.add('KitCheckouts', { Id: 1, KitItemId: 9, JobNumber: 'j-2', CheckedOutBy: 'Lee', ClientId: 2 });
    assert.deepEqual(await seed.lines({ client: 'Müller', show: 'Used' }), []);
    seed.run("UPDATE KitCheckouts SET JobNumber = 'J-3'");
    assert.deepEqual(await seed.lines({ client: 'acme', show: 'Used' }), ['J-3 Screws 30 Used']);
    assert.deepEqual(await seed.lines({ client: 'Lee' }), ['J-3 Screws 30 Used']);
});

test('the job number is found by a part', async (t) => {
    const seed = jobs(t);
    assert.deepEqual(await seed.lines({ jobNumber: '-3' }), ['J-3 Screws 30 Used']);
    assert.deepEqual(await seed.lines({ jobNumber: 'J-4' }), []);
});

for (const item of ['ladd', 'la-200'])
    test(`an item is found by name and SKU: ${item}`, async (t) => {
        assert.deepEqual(await jobs(t).lines({ item }), ['J-1 Ladder 1 Returned', 'J-2 Ladder 1 Written off']);
    });

test('all filters together, and the sums count what is shown', async (t) => {
    const seed = jobs(t);
    assert.deepEqual(await seed.lines({ client: 'acme', jobNumber: 'j-1', item: 'drill', show: 'Lost' }), ['J-1 Drill 1 Lost']);
    const [job, ...others] = await seed.report({ client: 'Sam' });
    assert.equal(others.length, 0);
    assert.equal(jobUnits(job!, 'Lost'), 0);
    assert.equal(job!.reusables.length, 1);
    assert.equal(job!.reusables[0]!.checkouts.length, 1);
    assert.equal(job!.reusables[0]!.checkouts[0]!.client, 'Müller GmbH');
    // The last activity is the one of the whole job, whatever the filter shows
    assert.equal(job!.lastActivityAt, at(MONDAY + 2 * HOUR));
});

test('a written-off piece ends for its job when it came back, not when it was written off', async (t) => {
    const back = at(MONDAY + 2 * HOUR);
    const [job] = await jobs(t).report({ jobNumber: 'J-2' });
    const [checkout] = job!.reusables[0]!.checkouts;
    assert.deepEqual([checkout!.standing, checkout!.endedAt, spanMs(checkout!.duration), job!.lastActivityAt], ['Written off', back, 2 * HOUR, back]);
});

test('the export contains the same lines, with the serial number of a piece (#10)', async (t) => {
    const seed = jobs(t);
    const lines = async (): Promise<string[]> => (await jobsCsv(await seed.report({ show: 'Lost' }), 'en')).join('').trim().split('\n').slice(1);
    const line = 'J-1,Drill,Reusable,1,Kim,2026-03-02 09:00,2026-03-02 11:00,120,Lost,Acme,';
    assert.deepEqual(await lines(), [`${line},`]);
    seed.run("INSERT INTO ItemUnits (Id, InventoryItemId, SerialNumber, SerialKey, CreatedAt) SELECT 7, InventoryItemId, 'FXC', 'FXC', CheckedOutAt FROM CheckoutRecords WHERE IsLost = 1");
    seed.run('UPDATE CheckoutRecords SET UnitId = 7 WHERE IsLost = 1');
    assert.deepEqual(await lines(), [`${line}FXC,`]);
});

test('used items with their own client are shown for this client only', async (t) => {
    const seed = jobs(t);
    seed.use('J-3', 4, { ClientId: 1 });
    seed.use('J-3', 6, { ClientId: 2 });
    assert.deepEqual(await seed.lines({ client: 'müller', show: 'Used' }), ['J-2 Screws 20 Used', 'J-3 Screws 4 Used']);
    assert.deepEqual(await seed.lines({ client: 'acme', show: 'Used' }), ['J-3 Screws 6 Used']);
    assert.deepEqual((await seed.report({ jobNumber: 'J-3' }))[0]!.consumables.map((c) => c.client), [null, 'Acme', 'Müller GmbH']);
});

test('a deleted client keeps its name for used items', async (t) => {
    const seed = jobs(t);
    seed.use('J-3', 4, { ClientId: 9, UsedBy: 'Gone' });
    seed.use('J-3', 6, { ClientId: 2, UsedBy: 'Acme' });
    assert.deepEqual(await seed.lines({ client: 'gone' }), ['J-3 Screws 4 Used']);
    assert.deepEqual((await seed.report({ jobNumber: 'J-3' }))[0]!.consumables.map((c) => c.client), [null, 'Acme', 'Gone']);
});

test('used items are added up for each item, client and name of a client', async (t) => {
    const seed = jobs(t);
    // Two clients of one name, and a deleted one that was renamed in between
    seed.add('Clients', { Id: 3, FirstName: 'Acme' });
    for (const [quantity, ClientId, UsedBy] of [[1, 2, 'Acme'], [2, 3, 'Acme'], [4, 2, 'Acme'], [8, 9, 'Gone'], [16, 9, 'Gone Ltd'], [32, 9, 'Gone']] as const)
        seed.use('J-6', quantity, { ClientId, UsedBy });
    assert.deepEqual((await seed.report({ jobNumber: 'J-6' }))[0]!.consumables.map((c) => [c.client, c.quantityUsed]), [['Acme', 5], ['Acme', 2], ['Gone', 40], ['Gone Ltd', 16]]);
});

test('a client is found by the customer number', async (t) => {
    const seed = jobs(t);
    seed.run("UPDATE Clients SET Number = 'K-200' WHERE Id = 2");
    assert.deepEqual(await seed.lines({ client: 'k-200' }), ['J-1 Drill 1 Lost', 'J-1 Ladder 1 Returned']);
});

// As with reusable items, only a client from the list is named as the client
test('a typed borrower of a kit is no client but can be found', async (t) => {
    const seed = jobs(t);
    seed.use('J-5', 4, { UsedBy: 'Alex' });
    const [job] = await seed.report({ client: 'alex' });
    assert.deepEqual(job!.consumables.map((c) => c.client), [null]);
});

/** J-7: 40 screws for no client; a laptop in the house and a PC of Müller, for the parts that go into them. */
function withMachines(t: { after(fn: () => void): void }): Jobs & { install(quantity: number, where: Values, more?: Values): void } {
    const seed = jobs(t);
    seed.add('InventoryItems', reusable('Laptop', { Id: 4 }));
    seed.add('InventoryItems', reusable('RAM', { Id: 5 }));
    seed.add('ItemUnits', { Id: 1, InventoryItemId: 4, SerialNumber: 'L-1', SerialKey: 'L-1' });
    seed.add('ClientMachines', { Id: 1, ClientId: 1, Name: 'PC', Number: 'P-1', NumberKey: 'P-1' });
    seed.use('J-7', 40);
    return {
        ...seed,
        install: (quantity, where, more = {}) => void seed.add('CheckoutRecords', { JobNumber: 'J-7', InventoryItemId: 5, CheckedOutBy: 'as stored', Quantity: quantity, CheckedOutAt: at(MONDAY), ...where, ...more }),
    };
}
const LAPTOP: Values = { InstalledInUnitId: 1 }, PC: Values = { InstalledInClientMachineId: 1 };
const of = (lines: readonly string[]): string[] => lines.filter((line) => line.startsWith('J-7'));

test('a part in a machine of the client is found by the client, with what was used there; so is one that came out again (#11)', async (t) => {
    const seed = withMachines(t);
    seed.install(1, PC);
    const both = ['J-7 RAM 1 Installed', 'J-7 Screws 40 Used'];
    assert.deepEqual([of(await seed.lines()), of(await seed.lines({ client: 'müller' })), of(await seed.lines({ client: 'acme' }))], [both, both, []]);
    // The machine is no client
    for (const client of ['pc', 'as stored']) assert.deepEqual(of(await seed.lines({ client })), [], client);
    const [checkout] = (await seed.report({ jobNumber: 'J-7' }))[0]!.reusables[0]!.checkouts;
    assert.deepEqual([checkout!.who, checkout!.inMachine, checkout!.client], ['PC (S/N P-1)', true, 'Müller GmbH']);
    seed.run(`UPDATE CheckoutRecords SET CheckedInAt = '${at(MONDAY + HOUR)}' WHERE JobNumber = 'J-7'`);
    assert.deepEqual(of(await seed.lines({ client: 'müller' })), ['J-7 RAM 1 Returned', 'J-7 Screws 40 Used']);
    // Of two clients, the used items belong to neither
    seed.add('CheckoutRecords', { JobNumber: 'J-7', InventoryItemId: 1, CheckedOutBy: 'Kim', ClientId: 2, CheckedOutAt: at(MONDAY) });
    assert.deepEqual(of(await seed.lines({ client: 'müller' })), ['J-7 RAM 1 Returned']);
});

test('a part in a machine that is with no client says nothing about whose job it is (#11)', async (t) => {
    const seed = withMachines(t);
    seed.add('CheckoutRecords', { JobNumber: 'J-7', InventoryItemId: 1, CheckedOutBy: 'Sam', ClientId: 1, CheckedOutAt: at(MONDAY) });
    const loan = ['J-7 Drill 1 Checked out', 'J-7 Screws 40 Used'];
    assert.deepEqual(of(await seed.lines({ client: 'müller' })), loan);
    // In the laptop in the house, and one that came out of it
    seed.install(2, LAPTOP);
    seed.install(3, LAPTOP, { CheckedInAt: at(MONDAY + HOUR) });
    assert.deepEqual(of(await seed.lines({ client: 'müller' })), loan);
    // The laptop is lent: its part goes along, to Müller and then to the other client; the one that came out has no client
    const lent = seed.add('CheckoutRecords', { InventoryItemId: 4, UnitId: 1, CheckedOutBy: 'Sam', ClientId: 1, CheckedOutAt: at(MONDAY + DAY) });
    assert.deepEqual(of(await seed.lines({ client: 'müller' })), ['J-7 Drill 1 Checked out', 'J-7 RAM 2 Installed', 'J-7 Screws 40 Used']);
    seed.run(`UPDATE CheckoutRecords SET ClientId = 2 WHERE Id = ${lent}`);
    assert.deepEqual([of(await seed.lines({ client: 'müller' })), of(await seed.lines({ client: 'acme' }))], [['J-7 Drill 1 Checked out'], ['J-7 RAM 2 Installed']]);
});

test('with only parts in the house the used items of a job belong to no client (#11)', async (t) => {
    const seed = withMachines(t);
    seed.install(1, LAPTOP);
    assert.deepEqual(of(await seed.lines({ client: 'müller' })), []);
    assert.deepEqual(of(await seed.lines({ show: 'Reusable' })), ['J-7 RAM 1 Installed']);
    assert.deepEqual(of(await seed.lines({ show: 'Out' })), []);
});

test('what is used up in a machine that is with no client says nothing about whose job it is either, and the machine is no client (#11)', async (t) => {
    const seed = withMachines(t), paste = (where: string, ClientId: number | null = null): void => seed.use('J-7', 1, { UsedBy: where, Notes: `Installed in ${where}`, ClientId });
    seed.add('CheckoutRecords', { JobNumber: 'J-7', InventoryItemId: 1, CheckedOutBy: 'Sam', ClientId: 1, CheckedOutAt: at(MONDAY) });
    paste('Müller PC (S/N M-1)');
    const all = ['J-7 Drill 1 Checked out', 'J-7 Screws 41 Used'];
    assert.deepEqual([of(await seed.lines({ client: 'müller' })), of(await seed.lines({ client: 's/n' }))], [all, []]);
    // In a client's machine it is for that client, of whom only the Id is left once it is deleted: the machine is not named in its place
    paste('PC (S/N P-1)', 2);
    assert.deepEqual([of(await seed.lines({ client: 'müller' })), of(await seed.lines({ client: 'acme' })), of(await seed.lines({ client: 'pc' }))], [['J-7 Drill 1 Checked out'], ['J-7 Screws 1 Used'], []]);
    seed.run('DELETE FROM Clients WHERE Id = 2');
    assert.deepEqual((await seed.report({ jobNumber: 'J-7' }))[0]!.consumables.map((c) => [c.client, c.quantityUsed]), [[null, 41], [null, 1]]);
    // ... and it says nothing about whose job it is any more, like a part from there
    assert.deepEqual(of(await seed.lines({ client: 'müller' })), ['J-7 Drill 1 Checked out', 'J-7 Screws 1 Used', 'J-7 Screws 41 Used']);
    // Nothing else of the job: a machine called like the client does not make it the job of the client
    seed.use('J-8', 9);
    seed.use('J-8', 1, { UsedBy: 'Müller PC (S/N M-1)' });
    assert.deepEqual((await seed.lines({ client: 'müller' })).filter((line) => line.startsWith('J-8')), []);
    // With a kit it is always a person
    seed.add('KitCheckouts', { Id: 1, KitItemId: 9, CheckedOutBy: 'Kim (S/N 1)' });
    seed.use('J-9', 3, { UsedBy: 'Kim (S/N 1)', KitCheckoutId: 1 });
    assert.deepEqual(await seed.lines({ client: 'kim (' }), ['J-9 Screws 3 Used']);
});
