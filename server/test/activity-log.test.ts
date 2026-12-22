// activity/log.ts (#65 step 9): the activity log read in pages on the index of its Timestamp, the newest first, over
// entries of the same time and past a page's end, and the entries a provider-hosted site leaves out.
import assert from 'node:assert/strict';
import test from 'node:test';
import { activityLog, PAGE, pageSql, type LogEntry, type LogRead } from '../src/activity/log.ts';
import { all } from '../src/db/sqlite.ts';
import { dayRange } from '../src/lib/zone.ts';
import { at, reportDb, type Seed } from './report-helpers.ts';

const START = Date.UTC(2026, 2, 2, 9);
const ALL: LogRead = { range: null, limit: null, hosted: false };
const read = (seed: Seed, options: Partial<LogRead>): Promise<LogEntry[]> => seed.read((db) => activityLog(db, { ...ALL, ...options }));

test('every page after the first starts at the last row read', () => {
    const columns = 'SELECT "Id", "UserId", "Username", "Action", "Details", "Timestamp" FROM "ActivityLogs"';
    const order = 'ORDER BY "Timestamp" DESC, "Id" DESC LIMIT :count';
    assert.equal(pageSql(false, true), `${columns} WHERE "Timestamp" >= :from AND "Timestamp" <= :to ${order}`);
    assert.equal(pageSql(true, true), `${columns} WHERE "Timestamp" >= :from AND "Timestamp" <= :lastTime AND ("Timestamp" < :lastTime OR "Id" < :lastId) ${order}`);
    assert.equal(pageSql(false, false), `${columns} ${order}`);
    assert.equal(pageSql(true, false), `${columns} WHERE "Timestamp" <= :lastTime AND ("Timestamp" < :lastTime OR "Id" < :lastId) ${order}`);
});

test('every page walks the index and sorts nothing', async (t) => {
    const seed = reportDb(t);
    const values = { from: '2026-01-01', to: '2026-12-31', lastTime: '2026-06-01', lastId: 5n, count: 10n };
    for (const next of [false, true])
        for (const range of [false, true]) {
            const sql = pageSql(next, range);
            const named = Object.fromEntries(Object.entries(values).filter(([name]) => new RegExp(`:${name}\\b`).test(sql)));
            const plan = await seed.read((db) => db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(named).map((r) => String(r['detail'])));
            assert.equal(plan.length, 1, plan.join('; '));
            assert.match(plan[0]!, /^(SEARCH|SCAN) ActivityLogs USING INDEX IX_ActivityLogs_Timestamp/);
        }
});

test('entries of one time that span pages are each read once, the later one first', async (t) => {
    const seed = reportDb(t);
    // Three times, the middle one longer than two pages
    const times = [...Array<number>(700).fill(0), ...Array<number>(PAGE * 2 + 300).fill(1), ...Array<number>(5).fill(2)];
    seed.addAll('ActivityLogs', times.map((n, i) => ({ Timestamp: at(START + n * 60_000), Details: `d${i}` })));
    const ids = (await seed.read((db) => all(db, 'SELECT Id FROM ActivityLogs ORDER BY Timestamp DESC, Id DESC'))).map((r) => Number(r['Id']));
    assert.equal(ids.length, times.length);
    assert.deepEqual((await read(seed, {})).map((e) => e.id), ids);
    assert.deepEqual((await read(seed, { range: dayRange('UTC', '2026-03-02', '2026-03-02') })).map((e) => e.id), ids);
    for (const limit of [1, 500, PAGE, PAGE + 1, 5_000]) assert.deepEqual((await read(seed, { limit })).map((e) => e.id), ids.slice(0, limit), String(limit));
    assert.deepEqual(await read(seed, { range: dayRange('UTC', '2026-03-03', null) }), []);
});

test('an entry comes with what the tab shows', async (t) => {
    const seed = reportDb(t);
    seed.add('ActivityLogs', { Username: 'Müller', Action: 'CheckOut', Details: null, Timestamp: '2026-03-02 09:00:00.1234567' });
    assert.deepEqual(await read(seed, {}), [{ id: 1, username: 'Müller', action: 'CheckOut', details: null, timestamp: '2026-03-02 09:00:00.1234567' }]);
});

test('a provider-hosted site leaves out the first admin\'s entries after the limit and keeps those without a user', async (t) => {
    const seed = reportDb(t);
    // alex (1) is the first admin of the seed; a second admin, staff, and an entry of the Public API without a user
    seed.add('Users', { Username: 'second', Role: 0 });
    [1, 4, 2, null, 1].forEach((UserId, i) => seed.add('ActivityLogs', { UserId, Details: `d${i}`, Timestamp: at(START + i * 1_000) }));
    const details = async (options: Partial<LogRead>): Promise<(string | null)[]> => (await read(seed, options)).map((e) => e.details);
    assert.deepEqual(await details({}), ['d4', 'd3', 'd2', 'd1', 'd0']);
    assert.deepEqual(await details({ hosted: true }), ['d3', 'd2', 'd1']);
    assert.deepEqual(await details({ hosted: true, limit: 3 }), ['d3', 'd2']);
    assert.deepEqual(await details({ hosted: true, range: dayRange('UTC', '2026-03-02', null) }), ['d3', 'd2', 'd1']);
});

test('a request given up stops the read between two pages', async (t) => {
    const seed = reportDb(t);
    seed.addAll('ActivityLogs', Array.from({ length: PAGE + 1 }, (_, i) => ({ Timestamp: at(START + i) })));
    const abort = new AbortController();
    setImmediate(() => abort.abort(new Error('given up')));
    await assert.rejects(read(seed, { signal: abort.signal }), /given up/);
});
