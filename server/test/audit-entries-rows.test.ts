// src/audit/entries.ts and things.ts against the tables of the database (#236): the keys, which table an Id names a row of, the
// form of unusual values, and random rows through every table.
// Runs on both databases: the keys are asked of SQLite, and random values of every kind fit only its columns
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test, type TestContext } from 'node:test';
import { all, ident, int, run, withImmediate, type Db } from '../src/db/db.ts';
import { isDerived } from '../src/db/search-names.ts';
import { readChangeset } from '../src/audit/changeset.ts';
import { entriesOf, LONGEST, type Entry } from '../src/audit/entries.ts';
import { TABLES } from '../src/audit/tables.ts';
import { keyOf, keyValues, LOG_COLUMNS, NAMED, NAMES, OWN_TABLE } from '../src/audit/things.ts';
import { columnsOf } from '../src/db/schema.ts';
import { asSqlite } from '../src/db/sqlite.ts';
import { changesOf, execute, onlySqlite, openDb, testPlace } from './any-db.ts';
import { CURRENT_SQL } from './db-helpers.ts';

/** Work on a new database, in a transaction, as PostgreSQL notes no change outside of one. */
function withDb(t: TestContext, work: (db: Db) => void): void {
    const db = openDb(testPlace(t));
    try {
        withImmediate(db, () => work(db));
    } finally {
        db.close();
    }
}

/** The only entry of these statements. */
function entryOf(db: Db, statements: string): Entry {
    const entries = entriesOf(db, changesOf(db, () => execute(db, statements)));
    assert.equal(entries.length, 1);
    return entries[0]!;
}

test('the keys, the columns of the log and the Ids of other rows are those of the database', onlySqlite('it asks SQLite for the keys of its tables, which are those of tables.ts for both'), (t) => {
    withDb(t, (db) => {
        assert.deepEqual(LOG_COLUMNS, columnsOf(asSqlite(db), 'ActivityLogs'));
        for (const [table, listed] of Object.entries(TABLES)) {
            if (!('columns' in listed)) continue;
            const key = all(db, `PRAGMA table_xinfo(${ident(table)})`).filter((c) => Number(c['pk']) > 0).sort((a, b) => Number(a['pk']) - Number(b['pk']));
            assert.deepEqual(keyOf(table), key.map((c) => String(c['name'])), table);
            // A new Id gets the name of its row, unless somebody says here that it is stored without: a client, its machine, an account, a checkout, the contract of a client, and the item
            // in a prepared order, whose name is looked up where it is shown
            const ids = Object.keys(listed.columns).filter((column) => /Id$/.test(column) && typeof listed.columns[column] === 'object' && !(column in NAMED));
            assert.deepEqual(ids.filter((column) => !['CheckoutRecordId', 'ClientId', 'CreatedByUserId', 'InstalledForClientId', 'InstalledInClientMachineId', 'InventoryItemId', 'KitCheckoutId', 'ServiceId', 'UserId'].includes(column)), [], table);
        }
    });
});

test('an Id is named by the row it leads to, and everything that has a name in an entry has a column for it', onlySqlite('it asks SQLite for the keys of its tables, which are those of tables.ts for both'), (t) => {
    // These lead to a row without a foreign key
    const loose: Readonly<Record<string, string>> = { 'Categories.NumberTemplateId': 'NumberTemplates', 'KitConsumableAllocations.ConsumableItemId': 'InventoryItems', 'Seals.UnitId': 'ItemUnits' };
    withDb(t, (db) => {
        const seen = new Set<string>();
        for (const [table, listed] of Object.entries(TABLES)) {
            if (!('columns' in listed)) continue;
            const leads = new Map(all(db, `PRAGMA foreign_key_list(${ident(table)})`).map((key) => [String(key['from']), String(key['table'])]));
            for (const column of Object.keys(listed.columns).filter((name) => name in NAMED)) {
                assert.equal(NAMED[column], leads.get(column) ?? loose[`${table}.${column}`], `${table}.${column}`);
                seen.add(column);
            }
        }
        assert.deepEqual([...seen].sort(), Object.keys(NAMED).sort());
        for (const table of [...Object.values(NAMED), ...OWN_TABLE.values()]) assert.ok(columnsOf(asSqlite(db), table).includes(NAMES[table]!), table);
    });
});

test('a location that moves names the one it is in, before and after, also when that one is deleted (#23)', (t) => {
    withDb(t, (db) => {
        execute(db, "INSERT INTO Locations (Id, Name) VALUES (1, 'Shelf A'), (2, 'Shelf B'), (3, 'Box 7')");
        const parent = (entry: Entry): unknown[] => entry.data['rows'].filter((row) => row.id === 3).map((row) => [row.old?.['ParentId'], row.new?.['ParentId']]);
        const [a, b] = [{ id: 1, name: 'Shelf A' }, { id: 2, name: 'Shelf B' }];
        assert.deepEqual(parent(entryOf(db, 'UPDATE Locations SET ParentId = 1 WHERE Id = 3')), [[null, a]]);
        assert.deepEqual(parent(entryOf(db, 'UPDATE Locations SET ParentId = 2 WHERE Id = 3')), [[a, b]]);
        const entries = entriesOf(db, changesOf(db, () => execute(db, 'UPDATE Locations SET ParentId = NULL WHERE ParentId = 2; DELETE FROM Locations WHERE Id = 2')));
        assert.deepEqual(entries.flatMap(parent), [[b, null]]);
    });
});

test('a long name is cut, a number that JSON has not and bytes are texts, and a row that gets another thing says so', onlySqlite('no column of PostgreSQL takes infinity or bytes'), (t) => {
    withDb(t, (db) => {
        const long = 'n'.repeat(LONGEST + 5), short = 'n'.repeat(LONGEST);
        run(db, 'INSERT INTO Categories (Id, Name, LocationRequired) VALUES (1, ?, 0)', long);
        const made = entryOf(db, `INSERT INTO InventoryItems (Id, Name, Quantity, MinimumQuantity, ItemType, IsPublic, IsMetadataMatched, LocationRequired, CreatedByUserId, CategoryId, Description, CreatedAt, UpdatedAt)
            VALUES (5, '${long}', 9e999, -9e999, 1, 0, 0, 0, 1, 1, x'0102ff', '', '')`);
        const { Name, Quantity, MinimumQuantity, CategoryId, Description } = made.data.rows[0]!.new!;
        assert.equal(made.data.name, short);
        assert.deepEqual(CategoryId, { id: 1, name: short });
        assert.deepEqual([(Name as { cut: string }).cut, (Name as { length: number }).length], [short, LONGEST + 5]);
        assert.deepEqual([Quantity, MinimumQuantity, Description], ['Infinity', '-Infinity', "x'0102ff'"]);

        execute(db, `INSERT INTO InventoryItems (Id, Name, Quantity, MinimumQuantity, ItemType, IsPublic, IsMetadataMatched, LocationRequired, CreatedByUserId, CreatedAt, UpdatedAt) VALUES (6, 'Saw', 1, 0, 1, 0, 0, 0, 1, '', '');
            INSERT INTO ItemUnits (Id, InventoryItemId, SerialNumber, SerialKey, CreatedAt) VALUES (2, 5, 'SN', 'SN', '')`);
        const moved = entryOf(db, 'UPDATE ItemUnits SET InventoryItemId = 6');
        assert.deepEqual([moved.entityId, moved.data.name, moved.data.rows], [6, 'Saw',
            [{ table: 'ItemUnits', id: 2, old: { InventoryItemId: 5 }, new: { InventoryItemId: 6 }, piece: 'SN' }]]);
    });
});

test('a changed row about one piece has its serial number of that time, unless a column says it; a new or a deleted row has none', (t) => {
    withDb(t, (db) => {
        execute(db, `INSERT INTO InventoryItems (Id, Name, Quantity, MinimumQuantity, ItemType, IsPublic, IsMetadataMatched, LocationRequired, CreatedByUserId, CreatedAt, UpdatedAt) VALUES (5, 'Radio', 2, 0, 1, 0, 0, 0, 1, '', '');
            INSERT INTO ItemUnits (Id, InventoryItemId, SerialNumber, SerialKey, CreatedAt) VALUES (2, 5, 'A', 'A', '');
            INSERT INTO CheckoutRecords (Id, InventoryItemId, CheckedOutBy, Quantity, CheckedOutAt, IsLost) VALUES (7, 5, 'Sam', 2, '', 0)`);
        const said = (statements: string): unknown[] => entryOf(db, statements).data.rows.map(({ table, piece }) => [table, piece]);
        assert.deepEqual(said('UPDATE CheckoutRecords SET Quantity = 1'), [['CheckoutRecords', undefined]], 'a loan without a number');
        assert.deepEqual(said('UPDATE CheckoutRecords SET UnitId = 2, IsLost = 1'), [['CheckoutRecords', undefined]], 'the column says it');
        assert.deepEqual(said("UPDATE CheckoutRecords SET IsLost = 0; UPDATE ItemUnits SET RetiredAt = 'x'"), [['CheckoutRecords', 'A'], ['ItemUnits', 'A']]);
        assert.deepEqual(said("UPDATE ItemUnits SET SerialNumber = 'C', SerialKey = 'C'"), [['ItemUnits', undefined]]);
        assert.deepEqual(said('UPDATE CheckoutRecords SET IsLost = 1'), [['CheckoutRecords', 'C']]);
        assert.deepEqual(said("INSERT INTO ItemUnits (Id, InventoryItemId, SerialNumber, SerialKey, CreatedAt) VALUES (3, 5, 'B', 'B', ''); DELETE FROM CheckoutRecords"),
            [['ItemUnits', undefined], ['CheckoutRecords', undefined]]);
    });
});

/** Numbers that look random and are the same in each run. */
function dice(seed: number): (sides: number) => number {
    return (sides) => {
        seed = (Math.imul(seed, 1_664_525) + 1_013_904_223) >>> 0;
        return Math.floor((seed / 2 ** 32) * sides);
    };
}

test('random rows through every table: no error, every recorded row is in one entry, and no secret in any', onlySqlite('it writes values of a kind that no column of PostgreSQL takes'), () => {
    const next = dice(236), tables = Object.keys(TABLES).filter((table) => !table.startsWith('Audit') && !isDerived(table) && table !== 'SchemaMigrations');
    const secrets = new Set(Object.entries(TABLES).flatMap(([table, listed]) => ('columns' in listed
        ? Object.keys(listed.columns).filter((column) => listed.columns[column] === 'secret').map((column) => `${table}.${column}`) : [])));
    assert.equal(secrets.size, 12);
    const schema = readFileSync(CURRENT_SQL, 'utf8');
    for (let round = 0; round < 40; round++) {
        const db = openDb(':memory:');
        const columns = new Map<string, { name: string; key: boolean; required: boolean }[]>();
        try {
            execute(db, schema);
            const value = (secret: boolean, required: boolean): string | number | bigint | null | Uint8Array => {
                if (secret) return `T0KEN${next(1000)}`;
                const pick = next(required ? 9 : 11);
                return [int(next(6)), int(next(6)), int(next(6)), 2n ** 60n + BigInt(next(9)), 1.5, Infinity, 'text ü', '', new Uint8Array([1, 2, 255])][pick] ?? null;
            };
            const change = (count: number): void => {
                for (let i = 0; i < count; i++) {
                    const table = tables[next(tables.length)]!;
                    let known = columns.get(table);
                    if (known === undefined) columns.set(table, known = all(db, `PRAGMA table_xinfo(${ident(table)})`)
                        .map((c) => ({ name: String(c['name']), key: Number(c['pk']) > 0, required: Number(c['notnull']) !== 0 })));
                    const values = known.map((c) => (c.key ? int(next(6)) : value(secrets.has(`${table}.${c.name}`), c.required)));
                    const set = known.map((c, n) => [c, values[n]!] as const).filter(([c]) => !c.key && next(3) === 0);
                    const where = known.filter((c) => c.key).map((c) => `${ident(c.name)} = ${next(6)}`).join(' AND ');
                    const kind = next(3);
                    if (kind === 0) run(db, `DELETE FROM ${ident(table)} WHERE ${where}`);
                    else if (kind === 1 && set.length > 0) asSqlite(db).prepare(`UPDATE OR IGNORE ${ident(table)} SET ${set.map(([c]) => `${ident(c.name)} = ?`).join(', ')} WHERE ${where}`).run(...set.map(([, v]) => v));
                    else asSqlite(db).prepare(`INSERT OR IGNORE INTO ${ident(table)} VALUES (${values.map(() => '?').join(', ')})`).run(...values);
                }
            };
            change(250);
            const session = asSqlite(db).createSession();
            change(250);
            const changes = readChangeset(session.changeset()), entries = entriesOf(db, changes);
            assert.ok(entries.length > 5);
            assert.ok(entries.every(({ entityId }) => entityId === null || Number.isSafeInteger(entityId)));
            const kept = entries.flatMap((entry) => entry.data.rows.map((row) => `${row.table} ${JSON.stringify(row.id)}`));
            assert.equal(new Set(kept).size, kept.length, 'each row once');
            // Of the changed ones only those may be missing in which nothing changed that is always stored
            const must = changes.filter(({ table, op, new: now }) => {
                const listed = TABLES[table]!;
                return 'columns' in listed && (op !== 'update' || Object.entries(listed.columns).some(([name, column], i) => now[i] !== undefined
                    && (column === 'secret' || (typeof column === 'object' && column.only === undefined && !['ClientId', 'InstalledInClientMachineId', 'FetchedAt'].includes(name)))));
            });
            assert.ok(must.length > 40);
            assert.deepEqual(must.map((c) => `${c.table} ${JSON.stringify(keyOf(c.table).length === 1 ? keyValues(c)[0] : keyValues(c))}`).filter((row) => !kept.includes(row)), []);
            assert.doesNotMatch(JSON.stringify(entries), /T0KEN/);
        } finally {
            db.close();
        }
    }
});
