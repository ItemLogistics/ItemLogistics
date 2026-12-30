// A text in an index has a limit (src/lib/text-length.ts, #50): PostgreSQL refuses an entry over 2,704 bytes. Every such column is named here
// with who limits it, its longest value fits, and a longer one of a person is refused with a reason on both databases.
import assert from 'node:assert/strict';
import { randomInt } from 'node:crypto';
import test from 'node:test';
import { addUser, checkNewUser, type By } from '../src/accounts/users.ts';
import { withImmediate, type Db } from '../src/db/db.ts';
import { INDEXED_MAX } from '../src/lib/text-length.ts';
import { importClients } from '../src/modules/clients/import.ts';
import { createClient, updateClient } from '../src/modules/clients/store.ts';
import { CacheLog, MAX_QUERY_BYTES, readCache, writeCache } from '../src/modules/lookup/cache.ts';
import { MAX_QUERY } from '../src/modules/lookup/sources.ts';
import { MAX_ADDRESS } from '../src/notify/send-one.ts';
import { addCategory, editCategory } from '../src/stock/categories.ts';
import type { StockChange } from '../src/stock/change.ts';
import { checkNew, updateItem } from '../src/stock/item-write.ts';
import { addCondition, editCondition } from '../src/stock/conditions.ts';
import { createLocation, renameLocation } from '../src/stock/locations.ts';
import { addTag, editTag } from '../src/stock/tags.ts';
import { SERIAL_MAX } from '../src/stock/unit-edit.ts';
import { itemEdit, items, newItem } from './item-helpers.ts';
import { onBoth } from './postgres-both.ts';
import { onPostgres, ourDatabase, psql } from './postgres-helpers.ts';
import { english, refusal, sql } from './stock-helpers.ts';

const LONG = 'x'.repeat(10_000);
/** Made by the code: the time of a row, a hash, a name from a list. */
const BY_CODE = 100;
/** The most characters in every text that is in an index. A new one needs a limit where it comes in, and its line here. */
const LIMITS: Readonly<Record<string, number>> = {
    'ActivityLogs.Timestamp': BY_CODE, 'ApiKeys.KeyHash': BY_CODE, 'AppSettings.Key': BY_CODE, 'AuditEntries.At': BY_CODE, 'AuditEntries.EntityType': BY_CODE,
    'Categories.Name': INDEXED_MAX, 'ClientMachines.NumberKey': SERIAL_MAX, 'Clients.Number': INDEXED_MAX, 'Conditions.Name': INDEXED_MAX, 'InventoryItems.SKU': INDEXED_MAX, 'ItemUnits.AssetKey': SERIAL_MAX, 'ItemUnits.SerialKey': SERIAL_MAX,
    'Locations.Name': INDEXED_MAX, 'LookupCache.ExpiresAt': BY_CODE, 'LookupCache.Query': Math.floor(MAX_QUERY_BYTES / 3), 'LookupCache.Service': 20, 'NodeState.Key': BY_CODE,
    // The number of a webhook, or an address of a mail (isAddress)
    'NotificationDeliveries.Channel': 20, 'NotificationDeliveries.State': 20, 'NotificationDeliveries.Target': MAX_ADDRESS, 'PasswordResetTokens.TokenHash': BY_CODE, 'PreparedOrders.EndedAt': BY_CODE,
    // Only a barcode that may be sent has a product
    'ProductMetadata.Barcode': MAX_QUERY, 'ScanRequests.CreatedAt': BY_CODE, 'ScanRequests.RequestId': 100, 'SchemaMigrations.Id': BY_CODE, 'SearchQueue.Part': BY_CODE, 'SearchState.Part': BY_CODE, 'Seals.NumberKey': SERIAL_MAX,
    'Sessions.Id': BY_CODE, 'StockMovements.Timestamp': BY_CODE, 'Tags.Name': INDEXED_MAX, 'Users.Username': INDEXED_MAX,
};
/** Every index and key of a database, those of the search too, with the columns in it that are a text. lower() of one counts as the column, any other expression as one named (expression). */
interface Key { readonly name: string; readonly table: string; readonly texts: readonly string[] }
const keysOf = (address: string): Key[] => (JSON.parse(psql(address, `SELECT coalesce(json_agg(json_build_object('name', k.name, 'table', k.tab, 'texts', k.texts) ORDER BY k.name), '[]') FROM (
    SELECT i.relname AS name, t.relname AS tab, json_agg(coalesce(a.attname, substring(pg_get_indexdef(i.oid, c.attnum, true) FROM '^lower\\("?(\\w+)"?\\)$'), '(expression)') ORDER BY c.attnum) AS texts
    FROM pg_index AS x JOIN pg_class AS i ON i.oid = x.indexrelid JOIN pg_am AS m ON m.oid = i.relam AND m.amname = 'btree' JOIN pg_class AS t ON t.oid = x.indrelid AND t.relnamespace = 'public'::regnamespace
    JOIN pg_attribute AS c ON c.attrelid = i.oid AND c.atttypid IN ('text'::regtype, 'varchar'::regtype)
    LEFT JOIN pg_attribute AS a ON a.attrelid = t.oid AND a.attnum = x.indkey[c.attnum - 1] AND a.attnum > 0 GROUP BY 1, 2) AS k`)) as Key[]);
const columnsOf = (keys: readonly Key[]): string[] => [...new Set(keys.flatMap(({ table, texts }) => texts.map((column) => `${table}.${column}`)))].sort();

test('every text in an index has its limit, also in one that a later migration makes', onPostgres, (t) => {
    const { address } = ourDatabase(t), keys = keysOf(address);
    assert.deepEqual(columnsOf(keys), Object.keys(LIMITS).sort());
    assert.ok(keys.length > 25, String(keys.length));
    // One without its line here is found
    psql(address, 'CREATE INDEX a ON "Clients" ("Id", "LastName"); CREATE INDEX b ON "Vendors" (lower("Name")); CREATE INDEX d ON "Vendors" (("Name" || "Name")); CREATE INDEX c ON "Vendors" ("Id") INCLUDE ("Notes")');
    assert.deepEqual(columnsOf(keysOf(address)).filter((column) => LIMITS[column] === undefined), ['Clients.LastName', 'Vendors.(expression)', 'Vendors.Name', 'Vendors.Notes']);
});

test('the longest texts fit into every index of PostgreSQL, where 10,000 letters do not', onPostgres, (t) => {
    const { address } = ourDatabase(t);
    /** The columns that a row cannot go without. */
    const needed = JSON.parse(psql(address, `SELECT json_agg(json_build_object('table', table_name, 'name', column_name, 'text', data_type = 'text')) FROM information_schema.columns
        WHERE table_schema = 'public' AND is_nullable = 'NO' AND column_default IS NULL AND is_identity = 'NO'`)) as { table: string; name: string; text: boolean }[];
    // Three bytes each, and without a pattern, as PostgreSQL makes a text smaller that has one
    const text = (length: number): string => Array.from({ length }, () => String.fromCharCode(randomInt(0x4e00, 0x9fff))).join('');
    /** One row, which is taken back. */
    const insert = (table: string, texts: readonly string[], length: (column: string) => number): string => {
        const others = needed.filter((c) => c.table === table && !texts.includes(c.name)), names = [...texts, ...others.map(({ name }) => name)];
        return psql(address, `BEGIN; INSERT INTO "${table}" (${names.map((name) => `"${name}"`).join(', ')}) VALUES (${[...texts.map((name) => `'${text(length(name))}'`), ...others.map((c) => (c.text ? "'x'" : '1'))].join(', ')}) RETURNING 'taken'; ROLLBACK;`).trim();
    };
    for (const { name, table, texts } of keysOf(address)) assert.equal(insert(table, texts, (column) => LIMITS[`${table}.${column}`]!), 'taken', name);
    for (const [table, column] of [['Tags', 'Name'], ['Clients', 'Number'], ['LookupCache', 'Query']] as const)
        assert.throws(() => insert(table, [column], () => 10_000), /index row (size|requires) \d+/);
});

const CATEGORY = { color: null, locationRequired: false, template: null };
const CLIENT = { firstName: 'Ada', lastName: null, dateOfBirth: null, phone: null, email: null, address: null, notes: null };
const tooLong = (what: string): string => `${what} can have at most 600 characters.`;
onBoth('10,000 letters are refused with a reason, and nothing is written', (_at, open) => {
    const db = open(), count = (): string => ['Tags', 'Categories', 'Conditions', 'Locations', 'Clients', 'InventoryItems', 'Users'].map((table) => Number(db.prepare(`SELECT count(*) AS n FROM "${table}"`).get()!['n'])).join();
    // Only what a rule looks at: a whole booking needs the history, which has tests of its own
    const by = { id: 1, t: english, now: new Date() } as unknown as By, change = (d: Db) => ({ db: d, t: english, at: new Date(), actor: { id: 1, username: 'alex' } }) as unknown as StockChange;
    const inOne = (body: (d: Db) => unknown): unknown => withImmediate(db, () => body(db));
    const cases: readonly (readonly [what: string, body: (d: Db) => unknown])[] = [
        ['A tag name', (d) => addTag(change(d), LONG)], ['A category name', (d) => addCategory(change(d), { ...CATEGORY, name: LONG })], ['A location name', (d) => createLocation(change(d), LONG)],
        ['A condition name', (d) => addCondition(change(d), LONG)],
        ['A customer number', (d) => createClient(change(d), { ...CLIENT, number: LONG, numberTemplateId: null })], ['A username', (d) => checkNewUser(d, LONG, 'long-enough', english)],
        ['A username', (d) => addUser(d, { username: LONG, firstName: 'A', lastName: 'B', email: null, role: 1 } as unknown as Parameters<typeof addUser>[1], 'hash', by)],
        ['A SKU', (d) => checkNew(change(d), newItem({ sku: LONG }))], ['A location name', (d) => checkNew(change(d), newItem({ location: LONG }))],
        ['A category name', (d) => checkNew(change(d), newItem({ newCategory: LONG }))], ['A tag name', (d) => checkNew(change(d), newItem({ tags: ['short', LONG] }))],
    ];
    const before = count();
    for (const [what, body] of cases) assert.throws(() => inOne(body), { message: tooLong(what) });
    const { imported, errors } = inOne((d) => importClients(change(d), [{ line: 1, cells: ['Name', 'Number'] }, { line: 2, cells: ['Ada', LONG] }], null)) as ReturnType<typeof importClients>;
    assert.deepEqual([imported, errors], [0, [`Row 2: ${tooLong('A customer number')}`]]);
    assert.equal(count(), before);
});

// That the visitor still gets the answer: sds-routes.test.ts
onBoth('a long name of a chemical is not saved in the cache, the others are', (_at, open) => {
    const db = open(), at = new Date(), failed: unknown[] = [], log = new CacheLog((...line) => void failed.push(line));
    const entry = (query: string) => ({ service: 'pubchem', query, outcome: 'miss', result: null, days: 1 }) as const;
    const most = '€'.repeat(Math.floor(MAX_QUERY_BYTES / 3));
    withImmediate(db, () => writeCache(db, [entry(LONG), entry(`${most}€`), entry(most), entry('water')], at, log));
    assert.deepEqual([LONG, `${most}€`, most, 'water'].map((query) => readCache(db, 'pubchem', query, at, log)?.outcome), [undefined, undefined, 'miss', 'miss']);
    assert.deepEqual(failed, []);
});

test('600 characters are taken; a longer one from before stays until somebody changes it', async (t) => {
    const s = items(t), most = 'y'.repeat(INDEXED_MAX), over = 'z'.repeat(INDEXED_MAX + 1), before = 'b'.repeat(700);
    await s.book((c) => {
        addTag(c, ` ${most} `);
        addCondition(c, ` ${most} `);
        addCategory(c, { ...CATEGORY, name: most });
        createLocation(c, most);
        createClient(c, { ...CLIENT, number: most, numberTemplateId: null });
    });
    assert.deepEqual([s.names('Tags'), s.names('Conditions'), s.names('Categories'), s.names('Locations')], [[most], [most], [most], [most]]);
    // Put into one with a longer name, which is written nowhere
    const other = s.insert('Locations', { Name: before }), shelf = s.insert('Locations', { Name: 'Shelf' });
    assert.equal(await refusal(s.book((c) => renameLocation(c, shelf, before, null))), `Location '${before}' already exists.`);
    await s.book((c) => renameLocation(c, shelf, before, other));
    assert.deepEqual(s.names('Locations'), [most, before]);
    sql(s.file, 'DELETE FROM Locations WHERE Name = ?', before);

    const tag = s.insert('Tags', { Name: before }), condition = s.insert('Conditions', { Name: before }), category = s.category(before), location = s.insert('Locations', { Name: before }), drill = s.reusable('Drill', 1, before);
    s.client(9, before, 'Ada', null);
    const edit = (more: Parameters<typeof itemEdit>[0]) => s.book((c) => updateItem(c, drill, itemEdit(more)));
    await s.book((c) => {
        editTag(c, tag, before);
        editCondition(c, condition, before);
        editCategory(c, category, { ...CATEGORY, name: before });
        renameLocation(c, location, before, null);
        updateClient(c, 9, { ...CLIENT, number: before });
    });
    await edit({ sku: before, location: before, categoryId: category, tags: [before] });
    assert.deepEqual([s.item(drill)['SKU'], s.item(drill)['Location'], s.tagsOf(drill)], [before, before, [before]]);
    const whole = s.whole();
    for (const [what, booking] of [
        ['A tag name', s.book((c) => editTag(c, tag, over))], ['A condition name', s.book((c) => editCondition(c, condition, over))], ['A category name', s.book((c) => editCategory(c, category, { ...CATEGORY, name: over }))],
        ['A location name', s.book((c) => renameLocation(c, location, over, null))], ['A customer number', s.book((c) => updateClient(c, 9, { ...CLIENT, number: over }))],
        ['A SKU', edit({ sku: over })], ['A location name', edit({ sku: before, location: over })], ['A tag name', edit({ sku: before, tags: [over] })],
    ] as const) assert.equal(await refusal(booking), tooLong(what));
    assert.equal(s.whole(), whole);
});
