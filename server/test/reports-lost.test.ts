// Reports > Lost Items (#65 step 9): what is lost, and what was written off in a period; the report's part of the .NET
// app's write-off tests, on the rows those actions leave.
import assert from 'node:assert/strict';
import test from 'node:test';
import { jobReport, jobUnits, NO_JOB_FILTER } from '../src/modules/reports/data/jobs.ts';
import { lostReport, writtenOffReport, type LostReport } from '../src/modules/reports/data/lost.ts';
import { reportDb, reusable, type Seed, type Values } from './report-helpers.ts';

function seeded(t: { after(fn: () => void): void }): Seed {
    const seed = reportDb(t);
    seed.add('InventoryItems', reusable('Drill', { Id: 1, SKU: 'DR-1', Location: 'A1', Quantity: 5 }));
    return seed;
}
const LOST: Values = { InventoryItemId: 1, IsLost: 1, CheckedOutAt: '2026-03-01 08:00:00', CheckedInAt: '2026-03-02 08:00:00' };
/** As writing off leaves a lost record: no longer lost, with who and when. */
const WRITTEN_OFF: Values = { ...LOST, IsLost: 0, WrittenOffAt: '2026-03-31 23:30:00', WrittenOffBy: 'kim' };
const lost = (seed: Seed): Promise<LostReport> => seed.read((db) => lostReport(db, { unknown: 'Unknown' }));
const writtenOff = (seed: Seed, from: string | null = null, to: string | null = null, zone = 'UTC'): Promise<LostReport> =>
    seed.read((db) => writtenOffReport(db, { from, to }, zone, { unknown: 'Unknown' }));

test('a piece written off is no longer in the list of lost ones', async (t) => {
    const seed = seeded(t);
    seed.add('CheckoutRecords', { ...WRITTEN_OFF, Quantity: 2 });
    assert.deepEqual(await lost(seed), { rows: [], total: 0 });
    assert.equal((await writtenOff(seed)).total, 2);
});

test('the row of a written-off piece says who had it and who wrote it off, and its job counts it so', async (t) => {
    const seed = seeded(t);
    seed.add('CheckoutRecords', { ...WRITTEN_OFF, JobNumber: 'J-7', Notes: 'fell into the river' });
    const { rows } = await writtenOff(seed);
    assert.equal(rows.length, 1);
    assert.deepEqual([rows[0]!.itemName, rows[0]!.lastCheckedOutBy, rows[0]!.jobNumber, rows[0]!.notes, rows[0]!.writtenOffBy],
        ['Drill', 'Sam', 'J-7', 'fell into the river', 'kim']);
    const jobs = await seed.read((db) => jobReport(db, NO_JOB_FILTER, { lang: 'en', now: Date.UTC(2026, 3, 2), deleted: 'Deleted item' }));
    assert.deepEqual(jobs.map((j) => [jobUnits(j, 'Lost'), jobUnits(j, 'Written off')]), [[0, 1]]);
});

test('a lost and a written-off row name their numbered piece, and the shelf it has of its own (#10)', async (t) => {
    const seed = seeded(t);
    const unit = (serial: string, more: Values = {}): number => seed.add('ItemUnits', { InventoryItemId: 1, SerialNumber: serial, SerialKey: serial, ...more });
    seed.add('CheckoutRecords', { ...LOST, UnitId: unit('A') });
    seed.add('CheckoutRecords', LOST);
    // Written off, so its number is no longer one of the item
    seed.add('CheckoutRecords', { ...WRITTEN_OFF, UnitId: unit('B', { RetiredAt: '2026-03-31 23:30:00', LeftStock: 1 }) });
    assert.deepEqual([(await lost(seed)).rows.map((r) => r.serial), (await writtenOff(seed)).rows.map((r) => r.serial)], [['A', null], ['B']]);
    seed.add('Locations', { Id: 7, Name: 'Shelf B' });
    seed.run('UPDATE ItemUnits SET LocationId = 7 WHERE RetiredAt IS NULL');
    assert.deepEqual([(await lost(seed)).rows.map((r) => r.itemLocation), (await writtenOff(seed)).rows.map((r) => r.itemLocation)], [['Shelf B', 'A1'], ['A1']]);
});

test('the period counts both days in full', async (t) => {
    const seed = seeded(t);
    seed.add('CheckoutRecords', WRITTEN_OFF);
    assert.equal((await writtenOff(seed, '2026-03-01', '2026-03-31')).rows.length, 1);
    assert.equal((await writtenOff(seed, '2026-03-31')).rows.length, 1);
    assert.equal((await writtenOff(seed, '2026-04-01')).rows.length, 0);
    assert.equal((await writtenOff(seed, null, '2026-03-30')).rows.length, 0);
    // In Berlin it was already April
    assert.equal((await writtenOff(seed, '2026-04-01', null, 'Europe/Berlin')).rows.length, 1);
    assert.equal((await writtenOff(seed, null, '2026-03-31', 'Europe/Berlin')).rows.length, 0);
});

test('the last lost one comes first, by its return time or else its checkout time', async (t) => {
    const seed = seeded(t);
    seed.add('Clients', { Id: 1, FirstName: 'Müller', LastName: ' ' });
    const add = (who: string, more: Values): void => void seed.add('CheckoutRecords', { ...LOST, CheckedOutBy: who, ...more });
    add('first', { CheckedInAt: '2026-03-02 08:00:00' });
    add('never back', { CheckedInAt: null, CheckedOutAt: '2026-03-05 08:00:00' });
    add('last', { CheckedInAt: '2026-03-09 08:00:00', ClientId: 1, InventoryItemId: 77, Quantity: 3 });
    add('same time', { CheckedInAt: '2026-03-02 08:00:00' });
    const { rows, total } = await lost(seed);
    assert.deepEqual(rows.map((r) => r.lastCheckedOutBy), ['last', 'never back', 'first', 'same time']);
    assert.equal(total, 6);
    assert.deepEqual([rows[0]!.itemName, rows[0]!.itemLocation, rows[0]!.clientName], ['Unknown', null, 'Müller']);
    assert.equal(rows[1]!.lostAt, '2026-03-05 08:00:00');
});

test('the last written-off one comes first, whichever was lost last', async (t) => {
    const seed = seeded(t);
    for (const [who, lostAt, when] of [['a', '2026-02-02 08:00:00', '2026-03-02 08:00:00'], ['b', '2026-02-01 08:00:00', '2026-03-02 08:00:00.0000001'], ['c', '2026-02-03 08:00:00', '2026-03-01 08:00:00']] as const)
        seed.add('CheckoutRecords', { ...WRITTEN_OFF, CheckedOutBy: who, CheckedInAt: lostAt, WrittenOffAt: when });
    assert.deepEqual((await writtenOff(seed)).rows.map((r) => r.lastCheckedOutBy), ['b', 'a', 'c']);
});

test('a lost part names the machine it was in and those that one is in now, and the client who has them; a written-off one its machine only (#11)', async (t) => {
    const seed = seeded(t);
    for (const [Id, Name] of [[2, 'Laptop'], [3, 'Adapter']] as const) {
        seed.add('InventoryItems', reusable(Name, { Id }));
        seed.add('ItemUnits', { Id, InventoryItemId: Id, SerialNumber: `${Name[0]}-1`, SerialKey: `${Name[0]}-1` });
    }
    seed.add('Clients', { Id: 1, FirstName: 'Acme' });
    seed.add('ClientMachines', { Id: 1, ClientId: 1, Name: 'PC', Number: 'P-1', NumberKey: 'P-1' });
    seed.add('CheckoutRecords', { InventoryItemId: 2, UnitId: 2, CheckedOutBy: 'Acme', ClientId: 1 });
    seed.add('CheckoutRecords', { InventoryItemId: 3, UnitId: 3, CheckedOutBy: 'Laptop (S/N L-1)', InstalledInUnitId: 2 });
    for (const row of [LOST, WRITTEN_OFF]) {
        seed.add('CheckoutRecords', { ...row, CheckedOutBy: 'as stored', InstalledInUnitId: 3 });
        seed.add('CheckoutRecords', { ...row, CheckedOutBy: 'as stored', InstalledInClientMachineId: 1 });
    }
    seed.add('CheckoutRecords', LOST);
    const said = async (report: Promise<LostReport>): Promise<unknown[]> => (await report).rows.map((r) => [r.wasIn, r.clientName]);
    const adapter = 'Adapter (S/N A-1)', pc = { machine: 'PC (S/N P-1)', in: [] };
    assert.deepEqual(await said(lost(seed)), [[{ machine: adapter, in: ['Laptop (S/N L-1)'] }, 'Acme'], [pc, 'Acme'], [null, null]]);
    // Nobody stored where the machine was when the part was written off
    assert.deepEqual(await said(writtenOff(seed)), [[{ machine: adapter, in: [] }, null], [pc, null]]);
    // A machine that is gone: what the record says
    seed.run('PRAGMA foreign_keys = OFF; DELETE FROM ClientMachines');
    assert.deepEqual((await said(lost(seed)))[1], [{ machine: 'as stored', in: [] }, null]);
});
