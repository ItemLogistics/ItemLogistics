// How long a page of Reports > Audit history takes with 300,000 entries, and with an entry of thousands of rows (#236). It measures time,
// so it runs alone (npm run test:timing).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { historyEntries, FROM_THE_NEWEST, NO_FILTER, WALK, walkSql } from '../src/modules/audit/read.ts';
import type { HistoryQuery, HistoryReport } from '../src/modules/audit/report.ts';
import { about, add, ALEX, MINUTE, page, read, report, T0, within } from './audit-report-helpers.ts';
import { reportDb, reusable, rounds } from './report-helpers.ts';

test('300,000 entries: a page in under 300 ms with each filter, also of one month half a year back, and never the whole table', async (t) => {
    const seed = reportDb(t), COUNT = 300_000;
    for (let i = 1; i <= 50; i++) seed.add('InventoryItems', reusable(`Item ${i}`));
    // One each minute, by three accounts, a key and the server; once a day an import of 60 items
    within(seed, (db) => {
        db.exec('BEGIN');
        db.exec(`WITH RECURSIVE n (i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ${COUNT})
            INSERT INTO AuditEntries (Id, At, Batch, UserId, Username, Origin, ApiKeyId, ApiKeyName, Action, EntityType, EntityId, ValuesHash, Hash)
            SELECT i, CASE WHEN i % 1440 < 60 THEN strftime('%Y-%m-%d %H:%M:%S', 1735689600 + (i - i % 1440) * 60, 'unixepoch') ELSE strftime('%Y-%m-%d %H:%M:%S', 1735689600 + i * 60, 'unixepoch') END,
                CASE WHEN i % 1440 < 60 THEN max(1, i - i % 1440) ELSE i END, CASE WHEN i % 5 < 3 THEN i % 5 + 1 END, CASE WHEN i % 5 < 3 THEN 'user' || (i % 5) END,
                CASE i % 5 WHEN 3 THEN 'api' WHEN 4 THEN 'server' ELSE 'page' END, CASE WHEN i % 5 = 3 THEN 3 END, CASE WHEN i % 5 = 3 THEN 'shop' END,
                CASE WHEN i % 7 = 0 THEN 'Consume' ELSE 'Updated' END, CASE WHEN i % 1000 = 0 THEN 'Client' ELSE 'InventoryItem' END, i % 50 + 1, 'x', 'x' FROM n`);
        db.prepare('INSERT INTO AuditValues (EntryId, Data) SELECT Id, ? FROM AuditEntries').run(JSON.stringify({ name: 'Item', rows: [{ table: 'InventoryItems', id: 1, old: { Quantity: 5, LocationId: { id: 1, name: 'A' } }, new: { Quantity: 8, LocationId: { id: 2, name: 'B' } } }] }));
        db.exec('COMMIT; ANALYZE');
    });
    const month = { from: '2025-02-01', to: '2025-02-28' };
    const cases: Partial<HistoryQuery>[] = [
        {}, month, ...[{ by: { account: 1 } }, { by: { key: 3 } }, { by: 'server' }, { kind: 'stock' }, { kind: 'clients' }, { kind: 'settings' }, { origin: 'terminal' }, { origin: 'taken' }, { item: 7 }, { find: 'item 7' }] satisfies Partial<HistoryQuery>[],
    ];
    for (const query of [...cases, ...cases.slice(2).map((filter) => ({ ...month, ...filter }))]) {
        let best = Infinity, shown: HistoryReport | undefined;
        for (let i = 0; i < 5 && best > 150; i++) {
            const start = performance.now();
            shown = await report(seed, query);
            page('?tab=audit', shown);
            best = Math.min(best, performance.now() - start);
        }
        assert.ok(best < 300, `${JSON.stringify(query)}: ${best} ms`);
        // Nothing of the kind: it stops, and says where to go on
        if (query.kind === 'settings') assert.deepEqual([shown!.rows.length, shown!.older?.further], [0, true]);
        else if (query.origin === undefined) assert.ok(shown!.rows.length >= 15, JSON.stringify(query));
    }
    // The way on ends at the beginning
    let start = FROM_THE_NEWEST, steps = 0;
    for (;;) {
        const { older } = await read(seed, { kind: 'settings' }, start);
        if (older === null) break;
        [start, steps] = [{ before: older.id, after: null }, steps + 1];
    }
    assert.ok(steps >= COUNT / WALK / 2 && steps <= COUNT / WALK, String(steps));
    // Others get their turn meanwhile, and one who left is not read for
    assert.ok(await rounds(() => read(seed, { kind: 'settings' })) > 20);
    await assert.rejects(seed.read((db) => historyEntries(db, { ...NO_FILTER, kind: 'settings' }, FROM_THE_NEWEST, AbortSignal.abort(new Error('left')))), /left/);
    // Every walk is a search in an index that has its order
    within(seed, (db) => {
        for (const [index, where] of [['IX_AuditEntries_At', ''], ['IX_AuditEntries_UserId_At', '"UserId" = 1'], ['IX_AuditEntries_UserId_At', '"UserId" IS NULL'], ['IX_AuditEntries_EntityType_EntityId_At', `"EntityType" = 'User' AND "EntityId" = 1`]] as const)
            for (const direction of ['older', 'newer'] as const) {
                const plan = db.prepare(`EXPLAIN QUERY PLAN ${walkSql({ index, where }, direction, { from: true, to: true, place: true })}`).all().map((row) => String(row['detail']));
                assert.equal(plan.length, 1, plan.join());
                assert.match(plan[0]!, new RegExp(`^SEARCH AuditEntries USING INDEX ${index} \\(.*At>\\? AND At<\\?\\)$`));
            }
    });
});

test('an item deleted with 5,000 bookings is one entry: a page of three such in under 300 ms, and others get their turn', async (t) => {
    const seed = reportDb(t), at = '2026-01-05 12:00:00';
    const rows = Array.from({ length: 5_000 }, (_, i) => ({ table: 'StockMovements', id: i, old: { ChangeType: 'Consume', Quantity: 2, Timestamp: at, UserId: 1, Username: 'alex', Notes: `For job ${i}`, JobNumber: 'J-1' } }));
    for (let i = 0; i < 3; i++) add(seed, ALEX, T0 + i * MINUTE, about('InventoryItem', i + 1, 'Deleted', { name: 'Drill', rows }));
    let best = Infinity, shown: HistoryReport | undefined;
    for (let i = 0; i < 5 && best > 150; i++) {
        const start = performance.now();
        shown = await report(seed);
        page('?tab=audit', shown);
        best = Math.min(best, performance.now() - start);
    }
    assert.deepEqual(shown!.rows.map(({ changes, more }) => changes.length + more), [30_000, 30_000, 30_000]);
    assert.ok(best < 300, `${best} ms`);
    assert.ok(await rounds(() => report(seed)) >= 3);
});
