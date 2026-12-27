// Many rows at once, and Ids before their rows (src/db/db.ts insertMany and takeIds, #50), and the import of items that uses them: the same
// on both databases, and the same as row by row. Run with tests/postgres/run.sh; the part on SQLite needs nothing.
import assert from 'node:assert/strict';
import test from 'node:test';
import { SERVER } from '../src/audit/who.ts';
import { append, headOf, link, salted } from '../src/audit/chain.ts';
import { checkHistory } from '../src/audit/check.ts';
import { all, get, insert, insertMany, int, readTogether, run, scalar, takeIds, withImmediate, type Db } from '../src/db/db.ts';
import type { DbAccess } from '../src/lib/db-access.ts';
import { bookImport, readImport, type ImportFile } from '../src/modules/inventory/import.ts';
import { bookStock } from '../src/stock/change.ts';
import { checkNew, insertNew } from '../src/stock/item-write.ts';
import { insertUnit } from '../src/stock/unit-edit.ts';
import { onBoth } from './postgres-both.ts';
import { ALEX, english } from './stock-helpers.ts';

const names = (db: Db): unknown[] => all(db, 'SELECT "Name" FROM "Tags" ORDER BY "Id"').map((row) => row['Name']);
const tags = (db: Db, from: number, n: number): void => insertMany(db, 'Tags', ['Name'], Array.from({ length: n }, (_, i) => [`Öl ${from + i}`]));

onBoth('0, 1, 500, 501 and more rows, in their order, with umlauts, NULL and large numbers', (_at, open) => {
    const db = open();
    for (const n of [0, 1, 500, 501, 1_203]) {
        withImmediate(db, () => tags(db, 0, n));
        assert.deepEqual(names(db), Array.from({ length: n }, (_, i) => `Öl ${i}`));
        withImmediate(db, () => run(db, 'DELETE FROM "Tags"'));
    }
    insertMany(db, 'Notifications', ['Kind', 'Name', 'Payload', 'CreatedAt'], [['event', "it's", '{"a":"$1 ? ü"}', int(8_640_000_000_000_000)], ['notice', '', 'x', int(-1)]]);
    assert.deepEqual(all(db, 'SELECT "Name", "Payload", "CreatedAt" FROM "Notifications" ORDER BY "Id"').map((row) => Object.values(row)), [["it's", '{"a":"$1 ? ü"}', 8_640_000_000_000_000], ['', 'x', -1]]);
    // 26 columns: fewer rows go into one statement of PostgreSQL
    const columns = ['Name', 'PasswordHash', 'Role', 'IsActive', 'CreatedAt'], wide = Array.from({ length: 700 }, (_, i) => [`${i}`, 'x', int(0), int(1), 'now']);
    const items = ['Name', 'Quantity', 'Description', 'Location', 'LocationRequired', 'SKU', 'MinimumQuantity', 'ScanWarning', 'ExpiryDate', 'CategoryId', 'IsPublic', 'IsMetadataMatched',
        'SelectedMetadataId', 'CreatedAt', 'UpdatedAt', 'CreatedByUserId', 'ItemType', 'AllowPartial', 'CheckedOutCount', 'LostCount', 'OutForMaintenanceCount'];
    insertMany(db, 'InventoryItems', items, Array.from({ length: 1_500 }, (_, i) => [`N${i}`, int(i), null, null, int(0), null, int(0), null, null, null, int(0), int(0), null, 'a', 'b', int(1), int(1), null, null, null, null]));
    assert.deepEqual(Object.values(get(db, 'SELECT count(*) AS n, sum("Quantity") AS q, count("Description") AS d, max("Id") AS i FROM "InventoryItems"')!), [1_500, 1_499 * 750, 0, 1_500]);
    insertMany(db, 'Users', columns.map((c) => (c === 'Name' ? 'Username' : c)), wide);
    assert.equal(scalar(db, 'SELECT count(*) FROM "Users"'), 700);
});

onBoth('a row that does not fit, or an error behind them, and nothing is there', (_at, open) => {
    const db = open();
    assert.throws(() => withImmediate(db, () => { tags(db, 0, 600); throw new Error('mine'); }), /mine/);
    assert.throws(() => withImmediate(db, () => { tags(db, 0, 600); insertMany(db, 'Tags', ['Name'], [['a'], []]); }), /has not 1 values/);
    // The last of the second statement
    assert.throws(() => withImmediate(db, () => insertMany(db, 'Tags', ['Name'], Array.from({ length: 700 }, (_, i) => [i === 699 ? null : `${i}`]))), /null/i);
    assert.deepEqual(names(db), []);
});

onBoth('Ids that are taken follow each other, are never those of a deleted row, and the next row gets the one after them', (_at, open) => {
    const db = open(), three = (first: number): void => insertMany(db, 'Tags', ['Id', 'Name'], [0, 1, 2].map((i) => [int(first + i), `t${first + i}`]));
    const add = (name: string): number => insert(db, 'INSERT INTO "Tags" ("Name") VALUES (?)', name);
    assert.equal(withImmediate(db, () => { const first = takeIds(db, 'Tags', 3); three(first); return first; }), 1);
    assert.equal(withImmediate(db, () => add('own')), 4);
    withImmediate(db, () => run(db, 'DELETE FROM "Tags" WHERE "Id" = 4'));
    assert.equal(withImmediate(db, () => { const first = takeIds(db, 'Tags', 3); three(first); return first; }), 5);
    assert.equal(withImmediate(db, () => add('next')), 8);
    for (const n of [0, -1, 1.5]) assert.throws(() => takeIds(db, 'Tags', n), RangeError);
});

/** Ways to book the same file: together, and row by row as single items are. */
const WAYS = {
    together: (db: Db, file: ImportFile) => bookStock(accessOn(db), ALEX, english, () => 1_800_000_000_000, (change) => bookImport(change, file, true), { request: null, many: true }),
    alone: (db: Db, file: ImportFile) => bookStock(accessOn(db), ALEX, english, () => 1_800_000_000_000, (change) => {
        for (const { item, category, serials } of file.rows) {
            const known = category === null ? undefined : get(db, 'SELECT "Id", "NumberTemplateId", "LocationRequired" FROM "Categories" WHERE "Name" = ?', category);
            if (known?.['LocationRequired'] === 1 && item.location === null) continue;
            const { id } = insertNew(change, checkNew(change, { ...item, categoryId: (known?.['Id'] ?? null) as number | null, templateId: (known?.['NumberTemplateId'] ?? null) as number | null,
                ...(category !== null && known === undefined ? { newCategory: category } : {}) }), { alsoInUse: file.numbers });
            for (const serial of serials) insertUnit(change, id, serial);
        }
    }, { request: null }),
};
/** A write without the history, which PostgreSQL does not have yet. */
const accessOn = (db: Db): DbAccess => ({ write: async (_who: unknown, body: (d: Db) => unknown) => withImmediate(db, () => body(db)) }) as unknown as DbAccess;
const TABLES = { InventoryItems: '"Id"', InventoryItemTags: '"InventoryItemId", "TagId"', ItemUnits: '"Id"', ActivityLogs: '"Id"', Notifications: '"Id"', Tags: '"Id"', Categories: '"Id"', Locations: '"Id"', NumberTemplates: '"Id"' };
/** The Ids of the items stay out: with PostgreSQL those of refused rows are not given again. */
const state = (db: Db): unknown[] => {
    const at = new Map(all(db, 'SELECT "Id" FROM "InventoryItems" ORDER BY "Id"').map((row, i) => [Number(row['Id']), i]));
    return Object.entries(TABLES).map(([table, order]) => [table, all(db, `SELECT * FROM "${table}" ORDER BY ${order}`).map((row) => JSON.stringify({ ...row,
        ...(table === 'InventoryItems' ? { Id: at.get(Number(row['Id'])) } : {}), ...('InventoryItemId' in row ? { InventoryItemId: at.get(Number(row['InventoryItemId'])) } : {}),
        ...(table === 'ActivityLogs' ? { EntityId: at.get(Number(row['EntityId'])) } : {}), ...(table === 'Notifications' ? { Payload: String(row['Payload']).replace(/"id":(\d+)/, (_, id) => `"id":${at.get(Number(id))}`) } : {}) }))]);
};
async function theFile(): Promise<ImportFile> {
    const lines = ['Type,Name,Quantity,MinimumQuantity,SKU,Location,Category,ExpiryDate,Description,ScanWarning,Tags,SerialNumbers'];
    for (let i = 0; i < 1_300; i++) {
        const reusable = i % 2 === 1, strict = i % 97 === 5;
        lines.push([reusable ? 'Reusable' : 'Consumable', `Ding Ä${i}`, 3, i % 4, i % 3 === 0 ? `SK-${i}` : '', strict || i % 5 === 0 ? '' : `Regal ${i % 17}`, strict ? 'Strict' : i % 4 === 0 ? 'Tools' : i % 4 === 1 && i > 10 ? `Neu ${i % 7}` : '',
            i % 11 === 0 ? '2027-01-31' : '', i % 6 === 0 ? 'Text ß' : '', '', i === 2 ? '' : `t${i % 5};u${i % 3}`, reusable && i > 6 && !strict ? `"S${i}-1;S${i}-2"` : ''].join(','));
    }
    return readImport(`${lines.join('\n')}\n`, english);
}
const seen: Record<string, unknown[]> = {};
for (const way of ['together', 'alone'] as const) onBoth(`an import, its rows ${way}`, async (_at, open) => {
    const db = open();
    withImmediate(db, () => {
        run(db, `INSERT INTO "Users" ("Username", "PasswordHash", "Role", "IsActive", "CreatedAt") VALUES ('alex', 'x', 0, 1, '2026-01-01 00:00:00')`);
        run(db, `INSERT INTO "AppSettings" ("Key", "Value", "UpdatedAt") VALUES ('module.numbers.enabled', 'true', '2026-01-01 00:00:00')`);
        run(db, `INSERT INTO "NumberTemplates" ("Kind", "Prefix", "NextNumber", "Digits") VALUES (1, 'IT-', 7, 5)`);
        run(db, `INSERT INTO "Categories" ("Name", "LocationRequired", "NumberTemplateId") VALUES ('Tools', 0, 1), ('Strict', 1, NULL)`);
    });
    const file = await theFile();
    assert.deepEqual([file.rows.length, file.errors.length], [1_300, 0]);
    await WAYS[way](db, file);
    seen[`${way} ${db.postgres === undefined ? 'sqlite' : 'postgres'}`] = state(db);
    // The Ids themselves, too: without a gap with SQLite
    if (db.postgres === undefined) assert.deepEqual(Object.values(get(db, 'SELECT count(*) AS n, max("Id") AS i FROM "InventoryItems"')!), [1_286, 1_286]);
});
test('the import gives the same rows on both databases, together and one by one', () => {
    const [first, ...others] = Object.entries(seen);
    assert.ok(others.length === 1 || others.length === 3);
    for (const [name, rows] of others) for (const [i, table] of rows.entries()) assert.deepEqual(table, first![1][i], `${name} is not as ${first![0]}`);
});

onBoth('the history gets its entries together, each behind the one before, as one after the other', async (_at, open) => {
    const db = open(), entry = (i: number) => ({ action: 'Created', entityType: 'InventoryItem', entityId: i, data: { n: `Ä${i}` } });
    withImmediate(db, () => { append(db, ALEX, new Date(1_800_000_000_000), [entry(1)]); append(db, SERVER, new Date(1_800_000_000_000), Array.from({ length: 1_100 }, (_, i) => entry(i))); append(db, ALEX, new Date(), []); });
    const head = withImmediate(db, () => link(db, headOf(db), ['2026-12-26 00:00:00', 1_102, null, null, 'server', null, null, 'Created', null, null], salted({})));
    assert.deepEqual([head.id, scalar(db, 'SELECT count(*) FROM "AuditValues"'), scalar(db, 'SELECT count(DISTINCT "Batch") FROM "AuditEntries"')], [1_102, 1_102, 3]);
    readTogether(db);
    const found = await checkHistory(db, null);
    assert.deepEqual([found.fault, found.entries], [null, 1_102]);
});

onBoth('many entries in a new history: PostgreSQL looks each of them up in the index, also with the plan of the few before', (_at, open) => {
    const db = open(), MANY = 2_000, entry = (i: number) => ({ action: 'Created', entityType: 'InventoryItem', entityId: i, data: {} });
    // It has counted the first ten, which it does by itself after a while, and from the sixth run on it may keep a plan for so few
    for (let i = 0; i < 20; i++) {
        withImmediate(db, () => append(db, SERVER, new Date(), [entry(i)]));
        if (i === 9) db.postgres?.own('ANALYZE "AuditEntries", "AuditValues"').run();
    }
    withImmediate(db, () => {
        append(db, SERVER, new Date(), Array.from({ length: MANY }, (_, i) => entry(i)));
        if (db.postgres === undefined) return;
        const read = db.postgres.own(`SELECT CAST(sum(seq_tup_read) AS BIGINT) AS "Rows" FROM pg_stat_xact_user_tables WHERE relname IN ('AuditEntries', 'AuditValues')`).get()!['Rows'];
        assert.ok(Number(read) < 200 * MANY, `${read} rows read one after the other`);
        assert.equal(db.postgres.own('SHOW plan_cache_mode').get()!['plan_cache_mode'], 'auto');
    });
    assert.equal(scalar(db, 'SELECT count(*) FROM "AuditValues"'), MANY + 20);
});
