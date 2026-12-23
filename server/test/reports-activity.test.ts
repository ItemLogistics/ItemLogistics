// Reports > Activity Log (#65 step 9): the newest 500 entries, or every entry of the days. The cases of the .NET app's
// test, whose print says "Latest 500 entries"; the days of a time zone are in zone.test.ts.
import assert from 'node:assert/strict';
import test from 'node:test';
import { ACTIVITY_LIMIT, activityReport } from '../src/modules/reports/data/activity.ts';
import type { LogEntry } from '../src/activity/log.ts';
import { at, reportDb, type Seed } from './report-helpers.ts';

const START = Date.UTC(2026, 2, 2, 9);
const COUNT = ACTIVITY_LIMIT + 20;

function seeded(t: { after(fn: () => void): void }): Seed {
    const seed = reportDb(t);
    seed.addAll('ActivityLogs', Array.from({ length: COUNT }, (_, i) => ({ Timestamp: at(START + i * 60_000) })));
    return seed;
}
const report = (seed: Seed, from: string | null, to: string | null, hosted = false): Promise<LogEntry[]> =>
    seed.read((db) => activityReport(db, { from, to }, { zone: 'UTC', hosted }));

test('without a day only the newest entries are listed', async (t) => {
    const entries = await report(seeded(t), null, null);
    assert.equal(entries.length, 500);
    assert.equal(entries[0]!.timestamp, at(START + (COUNT - 1) * 60_000));
});

test('with days every entry in them is listed, the newest first', async (t) => {
    const entries = await report(seeded(t), '2026-03-02', '2026-03-03');
    assert.equal(entries.length, COUNT);
    assert.equal(entries[0]!.timestamp, at(START + (COUNT - 1) * 60_000));
    assert.equal(entries.at(-1)!.timestamp, at(START));
});

test('days without an end are open', async (t) => {
    const seed = seeded(t);
    assert.equal((await report(seed, '0001-01-01', '9999-12-31')).length, COUNT);
    assert.equal((await report(seed, '2026-03-02', null)).length, COUNT);
    assert.equal((await report(seed, null, '2026-03-02')).length, COUNT);
    assert.equal((await report(seed, '2026-03-03', null)).length, 0);
    assert.equal((await report(seed, null, '2026-03-01')).length, 0);
});

test('a provider-hosted site shows as many as the limit without the first admin\'s entries', async (t) => {
    const seed = seeded(t);
    seed.run('UPDATE ActivityLogs SET UserId = 1 WHERE Id > 515');
    const entries = await report(seed, null, null, true);
    assert.deepEqual([entries.length, entries[0]!.id], [500, 515]);
    assert.equal((await report(seed, '2026-03-02', null, true)).length, 515);
});
