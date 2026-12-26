// What a page of Reports > Audit history costs with 300,000 entries, and with an entry of thousands of rows (#236). A computer that has
// other work to do makes it slower, but not dearer: each page is measured against a plain read of WALK entries in the same moment, in
// the time the processor worked on it. The rows its queries give are counted, and the plan of each one is looked at, as a query can read
// the whole table and give a few rows. It measures, so it runs alone (npm run test:timing).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { historyEntries, FROM_THE_NEWEST, NO_FILTER, WALK, walkSql } from '../src/modules/audit/read.ts';
import type { Db } from '../src/db/db.ts';
import type { HistoryQuery, HistoryReport } from '../src/modules/audit/report.ts';
import { execute } from './any-db.ts';
import { about, add, ALEX, MINUTE, page, read, report, T0, within } from './audit-report-helpers.ts';
import { reportDb, reusable, rounds, type Seed } from './report-helpers.ts';

/** The time the processor worked for this process, in ms. */
async function cost(work: () => unknown): Promise<number> {
    const before = process.cpuUsage();
    await work();
    const { user, system } = process.cpuUsage(before);
    return (user + system) / 1_000;
}
/** A plain read of as many entries as a page may look at, and of the values of all entries. */
const ENTRIES = (db: Db): unknown => db.prepare('SELECT * FROM AuditEntries ORDER BY Id DESC LIMIT ?').all(BigInt(WALK)).map((row) => Object.values(row).join());
const VALUES = (db: Db): unknown => db.prepare('SELECT Data FROM AuditValues').all().map((row) => JSON.parse(String(row['Data'])) as unknown);

/** How many such reads the report and its page cost at best, of five tries. */
async function priceOf(seed: Seed, query: Partial<HistoryQuery>, plain: (db: Db) => unknown, most: number): Promise<{ readonly price: number; readonly shown: HistoryReport }> {
    let price = Infinity, shown: HistoryReport | undefined;
    for (let i = 0; i < 5 && price > most / 2; i++) {
        const before = await cost(() => seed.read(plain));
        const own = await cost(async () => page('?tab=audit', shown = await report(seed, query)));
        price = Math.min(price, own / Math.max(before, await cost(() => seed.read(plain))));
    }
    return { price, shown: shown! };
}

/**
 * What in the plan of a query reads more rows than it gives, which are counted: a walk through the history that compares on its way, or
 * one that sorts before its LIMIT. A search that is worth something names in brackets what it looks for; n and CONSTANT ROW are the own few rows of a query.
 */
function wholeReads(db: Db, sql: string): string[] {
    const compares = /\bWHERE\b/.test(sql), stops = / LIMIT (\d+|\?)$/.test(sql);
    return db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all().map((row) => String(row['detail']))
        .filter((step) => (/^(SCAN|SEARCH) (?!(n|CONSTANT ROW)$)[^(]*$/.test(step) && (compares || !stops)) || (/TEMP B-TREE/.test(step) && stops));
}

/** How many rows the queries of a report give; none of them reads the whole history. */
async function rowsOf(seed: Seed, query: Partial<HistoryQuery>): Promise<number> {
    let count = 0;
    const looked = new Set<string>();
    await report({ ...seed, read: (body) => seed.read((db) => {
        const prepare = db.prepare.bind(db);
        db.prepare = (sql, ...rest) => {
            const statement = prepare(sql, ...rest), { all, get } = statement;
            if (!looked.has(sql) && /\bAudit(Entries|Values|Cuts)\b/.test(sql)) {
                looked.add(sql);
                assert.deepEqual(wholeReads({ prepare } as Db, sql), [], sql);
            }
            statement.all = (...values: [never]) => {
                const found = all.apply(statement, values);
                count += found.length;
                return found;
            };
            statement.get = (...values: [never]) => {
                count++;
                return get.apply(statement, values);
            };
            statement.iterate = () => assert.fail('no query reads row by row');
            return statement;
        };
        return body(db);
    }) }, query);
    assert.ok(looked.size >= 2, 'the queries were looked at');
    return count;
}

test('300,000 entries: a page costs a few reads of 20,000 with each filter, also of one month half a year back, and never the whole table', async (t) => {
    const seed = reportDb(t), COUNT = 300_000;
    for (let i = 1; i <= 50; i++) seed.add('InventoryItems', reusable(`Item ${i}`));
    // One each minute, by three accounts, a key and the server; once a day an import of 60 items
    within(seed, (db) => {
        execute(db, 'BEGIN');
        execute(db, `WITH RECURSIVE n (i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ${COUNT})
            INSERT INTO AuditEntries (Id, At, Batch, UserId, Username, Origin, ApiKeyId, ApiKeyName, Action, EntityType, EntityId, ValuesHash, Hash)
            SELECT i, CASE WHEN i % 1440 < 60 THEN strftime('%Y-%m-%d %H:%M:%S', 1735689600 + (i - i % 1440) * 60, 'unixepoch') ELSE strftime('%Y-%m-%d %H:%M:%S', 1735689600 + i * 60, 'unixepoch') END,
                CASE WHEN i % 1440 < 60 THEN max(1, i - i % 1440) ELSE i END, CASE WHEN i % 5 < 3 THEN i % 5 + 1 END, CASE WHEN i % 5 < 3 THEN 'user' || (i % 5) END,
                CASE i % 5 WHEN 3 THEN 'api' WHEN 4 THEN 'server' ELSE 'page' END, CASE WHEN i % 5 = 3 THEN 3 END, CASE WHEN i % 5 = 3 THEN 'shop' END,
                CASE WHEN i % 7 = 0 THEN 'Consume' ELSE 'Updated' END, CASE WHEN i % 1000 = 0 THEN 'Client' ELSE 'InventoryItem' END, i % 50 + 1, 'x', 'x' FROM n`);
        db.prepare('INSERT INTO AuditValues (EntryId, Data) SELECT Id, ? FROM AuditEntries').run(JSON.stringify({ name: 'Item', rows: [{ table: 'InventoryItems', id: 1, old: { Quantity: 5, LocationId: { id: 1, name: 'A' } }, new: { Quantity: 8, LocationId: { id: 2, name: 'B' } } }] }));
        execute(db, 'COMMIT; ANALYZE');
    });
    const month = { from: '2025-02-01', to: '2025-02-28' };
    const cases: Partial<HistoryQuery>[] = [
        {}, month, ...[{ by: { account: 1 } }, { by: { key: 3 } }, { by: 'server' }, { kind: 'stock' }, { kind: 'clients' }, { kind: 'settings' }, { origin: 'terminal' }, { origin: 'taken' }, { item: 7 }, { find: 'item 7' }] satisfies Partial<HistoryQuery>[],
    ];
    for (const query of [...cases, ...cases.slice(2).map((filter) => ({ ...month, ...filter }))]) {
        const { price, shown } = await priceOf(seed, query, ENTRIES, 2.5), rows = await rowsOf(seed, query);
        assert.ok(price < 2.5, `${JSON.stringify(query)}: as dear as ${price} reads`);
        // At most WALK entries of each walk, one chunk more, and what the rows of the page need
        assert.ok(rows <= WALK + 5_000, `${JSON.stringify(query)}: ${rows} rows`);
        // Nothing of the kind: it stops, and says where to go on
        if (query.kind === 'settings') assert.deepEqual([shown.rows.length, shown.older?.further], [0, true]);
        else if (query.origin === undefined) assert.ok(shown.rows.length >= 15, JSON.stringify(query));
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

test('an item deleted with 5,000 bookings is one entry: a page of three such costs a few reads too, and others get their turn', async (t) => {
    const seed = reportDb(t), at = '2026-01-05 12:00:00';
    const rows = Array.from({ length: 5_000 }, (_, i) => ({ table: 'StockMovements', id: i, old: { ChangeType: 'Consume', Quantity: 2, Timestamp: at, UserId: 1, Username: 'alex', Notes: `For job ${i}`, JobNumber: 'J-1' } }));
    for (let i = 0; i < 3; i++) add(seed, ALEX, T0 + i * MINUTE, about('InventoryItem', i + 1, 'Deleted', { name: 'Drill', rows }));
    const { price, shown } = await priceOf(seed, {}, VALUES, 15);
    assert.deepEqual(shown.rows.map(({ changes, more }) => changes.length + more), [30_000, 30_000, 30_000]);
    assert.ok(price < 15, `as dear as ${price} reads`);
    assert.ok(await rounds(() => report(seed)) >= 3);
});
