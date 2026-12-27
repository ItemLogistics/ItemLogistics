// activity/log.ts (#65 step 9): the activity log read in pages on the index of its Timestamp, the newest first, over
// entries of the same time and past a page's end, and the entries a provider-hosted site leaves out.
// Runs on both databases: the plan of the query is asked of SQLite
import assert from 'node:assert/strict';
import test from 'node:test';
import { activityLog, PAGE, pageSql, SPAN, spanSql, type LogEntry, type LogRead } from '../src/activity/log.ts';
import { all } from '../src/db/db.ts';
import { dayRange } from '../src/lib/zone.ts';
import { onlySqlite } from './any-db.ts';
import { at, reportDb, type Seed } from './report-helpers.ts';

const START = Date.UTC(2026, 2, 2, 9);
const ALL: LogRead = { range: null, limit: null, hosted: false };
const read = (seed: Seed, options: Partial<LogRead>): Promise<LogEntry[]> => seed.read((db) => activityLog(db, { ...ALL, ...options }));

test('every page after the first starts at the last row read', () => {
    const columns = 'SELECT "Id", "Username", "Action", "Details", "Timestamp" FROM "ActivityLogs"';
    const order = 'ORDER BY "Timestamp" DESC, "Id" DESC LIMIT :count';
    const after = '"Timestamp" <= :lastTime AND ("Timestamp" < :lastTime OR "Id" < :lastId)';
    assert.equal(pageSql({ next: false, range: true }), `${columns} WHERE "Timestamp" >= :from AND "Timestamp" <= :to ${order}`);
    assert.equal(pageSql({ next: true, range: true }), `${columns} WHERE "Timestamp" >= :from AND ${after} ${order}`);
    assert.equal(pageSql({ next: false, range: false }), `${columns} ${order}`);
    assert.equal(pageSql({ next: true, range: false }), `${columns} WHERE ${after} ${order}`);
    // Without one user's entries it stops at the end of what it may look at, not at the start of the time span
    const hidden = '("UserId" IS NULL OR "UserId" <> :hidden)';
    assert.equal(pageSql({ next: false, range: false, hidden: true }), `${columns} WHERE ${hidden} ${order}`);
    assert.equal(pageSql({ next: true, range: true, hidden: true, end: true }),
        `${columns} WHERE "Timestamp" >= :endTime AND ("Timestamp" > :endTime OR "Id" >= :endId) AND ${after} AND ${hidden} ${order}`);
});

test('every page walks the index and sorts nothing', onlySqlite('it reads the plan SQLite makes'), async (t) => {
    const seed = reportDb(t);
    const values = { from: '2026-01-01', to: '2026-12-31', lastTime: '2026-06-01', lastId: 5n, endTime: '2026-03-01', endId: 3n, count: 10n, hidden: 1n };
    const plan = async (sql: string): Promise<string> => {
        const named = Object.fromEntries(Object.entries(values).filter(([name]) => new RegExp(`:${name}\\b`).test(sql)));
        const steps = await seed.read((db) => db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(named).map((r) => String(r['detail'])));
        assert.equal(steps.length, 1, steps.join('; '));
        return steps[0]!;
    };
    for (const next of [false, true])
        for (const range of [false, true]) {
            assert.match(await plan(spanSql({ next, range })), /^(SEARCH|SCAN) ActivityLogs USING COVERING INDEX IX_ActivityLogs_Timestamp/);
            for (const [hidden, end] of [[false, false], [true, false], [true, true]] as const)
                assert.match(await plan(pageSql({ next, range, hidden, end })), /^(SEARCH|SCAN) ActivityLogs USING INDEX IX_ActivityLogs_Timestamp/);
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

test('a provider-hosted site leaves out the first admin\'s entries before the limit and keeps those without a user', async (t) => {
    const seed = reportDb(t);
    // alex (1) is the first admin of the seed; a second admin, staff, and an entry of the Public API without a user
    seed.add('Users', { Username: 'second', Role: 0 });
    [1, 4, 2, null, 1].forEach((UserId, i) => seed.add('ActivityLogs', { UserId, Details: `d${i}`, Timestamp: at(START + i * 1_000) }));
    const details = async (options: Partial<LogRead>): Promise<(string | null)[]> => (await read(seed, options)).map((e) => e.details);
    assert.deepEqual(await details({}), ['d4', 'd3', 'd2', 'd1', 'd0']);
    assert.deepEqual(await details({ hosted: true }), ['d3', 'd2', 'd1']);
    assert.deepEqual(await details({ hosted: true, limit: 2 }), ['d3', 'd2']);
    assert.deepEqual(await details({ hosted: true, limit: 3 }), ['d3', 'd2', 'd1']);
    assert.deepEqual(await details({ hosted: true, range: dayRange('UTC', '2026-03-02', null) }), ['d3', 'd2', 'd1']);
    // Past the end of a page of its rows, too: every second row is the first admin's
    seed.addAll('ActivityLogs', Array.from({ length: 2 * PAGE + 10 }, (_, i) => ({ UserId: i % 2 === 0 ? 1 : null, Details: `m${i}`, Timestamp: at(START + 60_000 + i) })));
    const many = await details({ hosted: true, limit: PAGE + 5 });
    assert.deepEqual([many.length, many[0], many.at(-1)], [PAGE + 5, `m${2 * PAGE + 9}`, 'm1']);
});

test('more entries of the first admin in a row than a page looks at: the older ones of others are found, a page at a time', async (t) => {
    const seed = reportDb(t);
    // From old to new: 3 without a user, then the first admin's, the end of a page's span between entries of one time
    const own = 2 * SPAN + 50;
    seed.addAll('ActivityLogs', Array.from({ length: own + 3 }, (_, i) => ({ UserId: i < 3 ? null : 1, Details: `d${i}`, Timestamp: at(START + Math.floor(i / 7) * 1_000) })));
    for (const options of [{}, { limit: 2 }, { range: dayRange('UTC', '2026-03-02', '2026-03-02') }])
        assert.deepEqual((await read(seed, { ...options, hosted: true })).map((e) => e.details), ['d2', 'd1', 'd0'].slice(0, options.limit));
    assert.equal((await read(seed, {})).length, own + 3);
    const abort = new AbortController();
    setImmediate(() => abort.abort(new Error('given up')));
    await assert.rejects(read(seed, { hosted: true, signal: abort.signal }), /given up/);
});

test('a request given up stops the read between two pages', async (t) => {
    const seed = reportDb(t);
    seed.addAll('ActivityLogs', Array.from({ length: PAGE + 1 }, (_, i) => ({ Timestamp: at(START + i) })));
    const abort = new AbortController();
    setImmediate(() => abort.abort(new Error('given up')));
    await assert.rejects(read(seed, { signal: abort.signal }), /given up/);
});
