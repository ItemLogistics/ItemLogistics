// The audit history on PostgreSQL (#50): triggers note what a write changes (src/db/postgres/noted.ts), and the entries are those of the same
// work on a SQLite file. Run with tests/postgres/run.sh.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addUser, deleteUser, editUser, type By } from '../src/accounts/users.ts';
import { leftOf } from '../src/audit/erase.ts';
import { audited } from '../src/audit/record.ts';
import { TABLES as LISTED } from '../src/audit/tables.ts';
import { int, isBusy, run, scalar, withImmediate, type Db } from '../src/db/db.ts';
import { postgresOf } from '../src/db/migration.ts';
import { MIGRATIONS } from '../src/db/migrations.ts';
import { joined } from '../src/db/postgres/noted.ts';
import { AUDIT_POSTGRES } from '../src/db/start/audit-triggers.ts';
import { TABLES, type Column } from '../src/db/start/tables.ts';
import { setValue } from '../src/lib/settings.ts';
import { createClient } from '../src/modules/clients/store.ts';
import { checkInKit, checkOutKit } from '../src/modules/kits/kit-book.ts';
import { createFirst } from '../src/signin/pages/setup.ts';
import { addCategory, deleteCategory } from '../src/stock/categories.ts';
import type { StockChange } from '../src/stock/change.ts';
import { addClientMachine, deleteClientMachine } from '../src/stock/client-machines.ts';
import { deleteClient, type ClientInput } from '../src/stock/clients.ts';
import { deleteItem } from '../src/stock/item-delete.ts';
import { createItem, updateItem, type ItemEdit, type NewItem } from '../src/stock/item-write.ts';
import { renameLocation } from '../src/stock/locations.ts';
import { checkIn, checkOut } from '../src/stock/records.ts';
import { openDb } from '../src/db/open.ts';
import { ALEX, onBothTheSame, SAM, siteOn, SWITCH, switchTo, type Entry, type Site } from './postgres-history.ts';
import { onPostgres } from './postgres-helpers.ts';

const NOW = new Date('2026-12-15T12:00:00Z');
const by: By = { id: 1, username: 'alex', now: NOW, t: (text) => text } as By;
const item = (name: string, more: Partial<NewItem & ItemEdit> = {}): NewItem & ItemEdit => ({
    name, quantity: 9, minimum: 0, type: 1, sku: null, location: 'Shelf', locationRequired: false, categoryId: null, metadataId: null, selectedMetadataId: null, openingQuantity: null, openingLocation: null, expiry: null,
    scanWarning: null, description: null, tags: [], allowPartial: false, templateId: null, ...more,
} as NewItem & ItemEdit);
/** Everything typed about a person has this name in it. */
const NAME = 'Rumpelstilz';
const person = (number: string, name = NAME): ClientInput & { numberTemplateId: null } => ({ firstName: name, lastName: `${name}-Last`, phone: `+49 ${name}`,
    email: null, dateOfBirth: '1931-02-03', address: `${name} Street 1`, notes: null, number, numberTemplateId: null });
const newItem = async (site: Site, name: string, more: Partial<NewItem> = {}): Promise<number> => {
    await site.book((c) => createItem(c, item(name, more)));
    return Number(site.rows('SELECT max(Id) AS "Id" FROM InventoryItems')[0]!['Id']);
};
const brief = (entries: readonly Entry[]): unknown[] => entries.map(({ action, type, user }) => [action, type, user]);

onBothTheSame('the module on by one admin, a booking, off by another one: the same entries by the same people', async (site) => {
    const before = await newItem(site, 'Before');
    assert.deepEqual(site.entries(), []);
    await switchTo(site, true);
    const drill = await newItem(site, 'Drill');
    await site.book((c) => checkOut(c, { itemId: drill, checkedOutBy: 'Sam', quantity: 2, notes: 'süß "x" \\ \u{1F529}' }), SAM);
    await switchTo(site, false, SAM);
    await site.book((c) => checkOut(c, { itemId: before, checkedOutBy: 'Sam', quantity: 1, notes: null }));
    assert.deepEqual(brief(site.entries()), [['HistoryStarted', 'Server', 'alex'], ['Updated', 'AppSetting', 'alex'], ['Created', 'InventoryItem', 'alex'],
        ['CheckOut', 'InventoryItem', 'sam'], ['Updated', 'AppSetting', 'sam']]);
});

onBothTheSame('items, a kit, a category and a location: what one change does to many rows', async (site) => {
    await switchTo(site, true);
    const [drill, glue] = [await newItem(site, 'Drill'), await newItem(site, 'Glue', { type: 0 })];
    await site.book((c) => addCategory(c, { name: 'Tools', color: null, locationRequired: false }));
    const tools = Number(site.rows('SELECT max(Id) AS "Id" FROM Categories')[0]!['Id']);
    await site.book((c) => updateItem(c, drill, item('Hammer', { categoryId: tools, openingQuantity: 9 })));
    await site.book((c) => updateItem(c, drill, item('Hammer', { categoryId: tools, openingQuantity: 9 })));
    const kit = await newItem(site, 'Set', { type: 2 });
    for (const part of [drill, glue]) await site.access.write(ALEX, (db) => run(db, 'INSERT INTO KitComponents (KitItemId, ComponentItemId, Quantity) VALUES (?, ?, 1)', int(kit), int(part)));
    await site.book((c) => checkOutKit(c, { kitId: kit, quantity: 1, checkedOutBy: 'Sam', clientId: null, notes: null, allowPartialFallback: false, jobNumber: null }));
    await site.book((c) => checkInKit(c, 1, null));
    await site.book((c) => renameLocation(c, 1, 'Rack', null));
    await site.book((c) => deleteCategory(c, tools));
    for (const id of [kit, drill, glue]) await site.book((c) => deleteItem(c, id));
    assert.equal(site.entries().filter(({ action }) => action === 'Deleted').length, 4);
});

onBothTheSame('the first account by its own name, and a booking', async (site) => {
    await switchTo(site, true, { id: null, username: null, origin: 'server' } as unknown as typeof ALEX);
    const account = { username: 'admin', firstName: null, lastName: null, email: null, passwordHash: 'h:1', zone: 'Europe/Berlin' };
    await site.access.write((db) => ({ id: Number(scalar(db, "SELECT Id FROM Users WHERE Username = 'admin'")), username: 'admin', origin: 'page' }),
        (db) => createFirst(db, account, [], NOW.getTime(), NOW.getTime()));
    assert.deepEqual([site.entries().at(-1)!.user, site.entries().some(({ type, about }) => type === 'User' && about === 1)], ['admin', true]);
    const drill = await newItem(site, 'Drill');
    await site.book((c) => checkOut(c, { itemId: drill, checkedOutBy: 'Sam', quantity: 1, notes: null }));
}, false);

/** A client with two machines and two loans, one of them built into the first machine; and an account of the same person. */
async function known(site: Site): Promise<{ client: number; machines: number[]; user: number; drill: number }> {
    await switchTo(site, true);
    const drill = await newItem(site, 'Drill');
    let client = 0, user = 0;
    await site.book((c) => { client = createClient(c, person('K-1')).id; });
    for (const n of [1, 2]) await site.book((c) => addClientMachine(c, { clientId: client, name: `PC of ${NAME}`, number: `Rumpel-${n}` }));
    await site.access.write(ALEX, (db) => { user = addUser(db, { username: 'sorrel', firstName: NAME, lastName: null, email: null, role: 2, password: 'x' } as unknown as Parameters<typeof addUser>[1], 'h:2', by); });
    const machines = site.rows('SELECT Id FROM ClientMachines ORDER BY Id').map((r) => Number(r['Id']));
    for (const notes of ['a', 'b']) await site.book((c) => checkOut(c, { itemId: drill, checkedOutBy: NAME, clientId: client, quantity: 1, notes }));
    await site.access.write(ALEX, (db) => run(db, 'UPDATE CheckoutRecords SET InstalledInClientMachineId = ? WHERE Notes = \'a\'', int(machines[0]!)));
    return { client, machines, user, drill };
}
const values = (site: Site): string => JSON.stringify(site.rows('SELECT * FROM AuditValues'));

for (const on of [true, false]) onBothTheSame(`a client, a machine and an account are deleted with the module ${on ? 'on' : 'off'}: nothing of them stays in the values`, async (site) => {
    const { client, machines, user, drill } = await known(site);
    assert.match(values(site), /Rumpel/);
    if (!on) await switchTo(site, false);
    const count = site.entries().length;
    // Recorded only while the module is on
    await site.book((c) => checkOut(c, { itemId: drill, checkedOutBy: 'Sam', quantity: 1, notes: 'c' }));
    // What was in it is back, and its loan still says where it was
    site.sql("UPDATE CheckoutRecords SET CheckedInAt = '2026-12-15 12:00:00' WHERE Notes = 'a'");
    await site.book((c) => deleteClientMachine(c, machines[0]!));
    await site.access.write(ALEX, (db) => { editUser(db, user, { username: 'sorrel', firstName: `${NAME} 2`, lastName: null, email: null, role: 2, active: true, password: null } as unknown as Parameters<typeof editUser>[2], null, by); });
    await site.access.write(ALEX, (db) => deleteUser(db, user, by));
    // With an item that is changed in the same transaction
    await site.book((c: StockChange) => {
        run(c.db, "UPDATE InventoryItems SET Name = 'Saw' WHERE Id = ?", int(drill));
        deleteClient(c, client);
    });
    // The whole date, as the random salt of an entry can hold the year
    assert.doesNotMatch(values(site), /Rumpel|1931-02-03/);
    const added = site.entries().slice(count), deleted = added.filter(({ action }) => action.endsWith('Deleted'));
    assert.deepEqual(deleted.map(({ action, type, about, data }) => [action, type, about, data?.['unlinked']]),
        // The one that was deleted alone while the module is on had its values until its client went
        [['MachineDeleted', 'ClientMachine', machines[0], on ? undefined : 1], ['Deleted', 'User', user, undefined], ['Deleted', 'ClientMachine', machines[1], 0], ['Deleted', 'Client', client, 2]]);
    assert.equal(added.some(({ type }) => type === 'InventoryItem'), on);
});

onBothTheSame('a name with the character 0, or with half a character, is stored so that the hash fits', async (site) => {
    await switchTo(site, true);
    const drill = await newItem(site, 'Drill');
    await site.book((c) => checkOut(c, { itemId: drill, checkedOutBy: 'Sam', quantity: 1, notes: null }), { ...ALEX, username: 'a\0b\uD800' });
    assert.equal(site.entries().at(-1)!.user, 'a\uFFFDb\uFFFD');
});

test('while the module is off a changed setting leaves nothing noted, and a write past the recorder notes nothing at all', onPostgres, async (t) => {
    const site = siteOn(t, 'postgres');
    const during: number[] = [], count = (db: Db): number => Number(db.postgres!.own('SELECT count(*) AS n FROM "AuditNoted"').get()!['n']);
    await site.access.write(ALEX, (db) => { setValue(db, 'general.timezone', 'Europe/Berlin', NOW); during.push(count(db)); });
    // Nothing of a booking is noted then, so that it costs next to nothing
    const drill = await newItem(site, 'Drill');
    await site.book((c) => { checkOut(c, { itemId: drill, checkedOutBy: 'Sam', quantity: 1, notes: null }); during.push(count(c.db)); });
    await site.access.write(ALEX, (db) => { run(db, "INSERT INTO Tags (Name) VALUES ('a')"); during.push(count(db)); });
    assert.deepEqual([during, site.noted(), site.entries()], [[1, 0, 0], 0, []]);
    await switchTo(site, true);
    // As a migration, a copy or a clean-up does it
    site.sql("UPDATE Tags SET Name = 'b'");
    site.sql('DELETE FROM Users WHERE Id = 3');
    assert.equal(site.noted(), 0);
    // A write that fails takes its rows and the setting back, on the same connection
    const entries = site.entries().length;
    await assert.rejects(site.access.write(ALEX, (db) => { run(db, "UPDATE Tags SET Name = 'c'"); throw new Error('mine'); }), /^Error: mine$/);
    site.sql("UPDATE Tags SET Name = 'd'");
    assert.deepEqual([site.noted(), site.entries().length, await site.fault()], [0, entries, null]);
    const db = openDb(site.place);
    try {
        withImmediate(db, () => run(db, "UPDATE Tags SET Name = 'e'"));
        assert.deepEqual([db.postgres!.own("SELECT coalesce(current_setting('itemlogistics.audit', true), '') AS s").get()!['s'], count(db)], ['', 0]);
        // Behind the entries of a write nothing is noted either, or the next one would record it under another name
        withImmediate(db, () => {
            audited(db, ALEX, NOW, () => run(db, "UPDATE Tags SET Name = 'f'"));
            run(db, "UPDATE Tags SET Name = 'g'");
            assert.equal(count(db), 0);
        });
    } catch (error) { assert.ok(!isBusy(error), 'nobody else writes'); throw error; } finally { db.close(); }
    assert.deepEqual([site.noted(), site.entries().length], [0, entries + 1]);
});

test('every table with an entry has its triggers, and so has the log; no other table has one', () => {
    const recorded = Object.entries(LISTED).filter(([, table]) => 'columns' in table).map(([name]) => name);
    const has = new Map<string, string[]>();
    for (const sql of [...AUDIT_POSTGRES, ...MIGRATIONS.slice(1).flatMap(postgresOf)]) {
        const [, name, events, table] = /^CREATE TRIGGER "(\w+)" AFTER (.*) ON "(\w+)" FOR EACH ROW WHEN \(.*\) EXECUTE FUNCTION "TR_Audit_Note"\(\)$/.exec(sql) ?? [];
        if (name !== undefined && !['TR_Audit_CheckoutRecords_Unlinked', 'TR_Audit_ActivityLogs_Named'].includes(name)) has.set(table!, [...has.get(table!) ?? [], ...events!.split(' OR ')]);
    }
    assert.deepEqual([...has.keys()].sort(), [...recorded, 'ActivityLogs'].sort());
    for (const [table, events] of has) assert.deepEqual(events.sort(), ['DELETE', 'INSERT', 'UPDATE'], table);
    // With the module off: its switch, and what the history has to forget
    assert.deepEqual(AUDIT_POSTGRES.flatMap((sql) => (sql.includes(" IN ('on', 'off')") ? [/ ON "(\w+)"/.exec(sql)![1]!] : [])).sort(), ['AppSettings', ...recorded.filter((name) => leftOf(name) !== undefined)].sort());
});

test('several changes of a row are one: the first value and the last, as SQLite notes them', () => {
    const line = (Id: number, A: string | null, B = 1) => ({ Id, A, B }), T = 'T';
    const of = (...changes: [ReturnType<typeof line> | null, ReturnType<typeof line> | null][]) => joined(changes.map(([old, added]) => ({ table: T, old, new: added })), () => ['Id']);
    assert.deepEqual(of([line(1, 'a'), line(1, 'b')], [line(1, 'b'), line(1, null, 2)]), [{ table: T, op: 'update', old: [1, 'a', 1], new: [undefined, null, 2] }]);
    assert.deepEqual(of([line(1, 'a'), line(1, 'b')], [line(1, 'b'), line(1, 'a')]), []);
    assert.deepEqual(of([null, line(1, 'a')], [line(1, 'a'), line(1, 'b')]), [{ table: T, op: 'insert', old: null, new: [1, 'b', 1] }]);
    assert.deepEqual(of([null, line(1, 'a')], [line(1, 'a'), null]), []);
    assert.deepEqual(of([line(1, 'a'), null], [null, line(1, 'a', 2)]), [{ table: T, op: 'update', old: [1, undefined, 1], new: [undefined, undefined, 2] }]);
    assert.deepEqual(of([line(1, 'a'), line(1, 'b')], [line(1, 'b'), null]), [{ table: T, op: 'delete', old: [1, 'a', 1], new: null }]);
    assert.deepEqual(of([line(1, 'a'), line(2, 'a')]), [{ table: T, op: 'delete', old: [1, 'a', 1], new: null }, { table: T, op: 'insert', old: null, new: [2, 'a', 1] }]);
});

/** Numbers that look random and are the same in each run. */
function dice(seed: number): (sides: number) => number {
    return (sides) => {
        seed = (Math.imul(seed, 1_664_525) + 1_013_904_223) >>> 0;
        return Math.floor((seed / 2 ** 32) * sides);
    };
}

for (const seed of [50, 236, 1_017]) onBothTheSame(`random changes through every table give the same entries (${seed})`, async (site) => {
    const next = dice(seed), own = /^(Audit|Search|SchemaMigrations)/, tables = TABLES.filter(({ name }) => !own.test(name));
    const value = ({ kind, empty }: Column): string | bigint | null => {
        if (empty && next(5) === 0) return null;
        if (kind !== 'text') return kind === 'flag' ? int(next(2)) : [int(next(6)), int(next(6)), int(next(6)), 2n ** 60n + BigInt(next(9)), -1n][next(5)]!;
        return ['text ü', '', '"q" \\ \n', '1234567890123456789', `x${next(50)}`, `https://a.example/${next(9)}`, '2026-12-15 12:00:00'][next(7)]!;
    };
    const names = (columns: readonly Column[]): string => columns.map(({ name }) => `"${name}"`).join(', ');
    /** One that a rule of the table refuses changes nothing; on both databases the same ones are refused. */
    const attempt = (db: Db, sql: string, ...given: (string | bigint | null)[]): void => {
        run(db, 'SAVEPOINT attempt');
        try {
            run(db, sql, ...given);
        } catch { run(db, 'ROLLBACK TO attempt'); }
        run(db, 'RELEASE attempt');
    };
    const change = (db: Db, within = tables): void => {
        const { name, columns, key = [] } = within[next(within.length)]!, keys = columns.filter((c) => c.key !== undefined || key.includes(c.name)), rest = columns.filter((c) => !keys.includes(c));
        const id = (): (string | bigint)[] => keys.map((c) => (c.kind === 'text' ? `k${next(4)}` : int(next(5) + 1)));
        const where = keys.map((c) => `"${c.name}" = ?`).join(' AND '), kind = next(8), set = rest.filter(() => next(3) === 0);
        if (kind < 2) attempt(db, `DELETE FROM "${name}" WHERE ${where}`, ...id());
        else if (kind === 2) attempt(db, `UPDATE "${name}" SET ${keys.map((c) => `"${c.name}" = ?`).join(', ')} WHERE ${where}`, ...id(), ...id());
        else if (kind < 5 && set.length > 0) attempt(db, `UPDATE "${name}" SET ${set.map((c) => `"${c.name}" = ?`).join(', ')} WHERE ${where}`, ...set.map(value), ...id());
        else attempt(db, `INSERT INTO "${name}" (${names([...keys, ...rest])}) VALUES (${columns.map(() => '?').join(', ')})`, ...id(), ...rest.map(value));
    };
    await site.access.write(ALEX, (db) => run(db, "UPDATE AppSettings SET Id = 1000, Value = 'true' WHERE Key = ?", SWITCH));
    // The search takes no Id above 2^53, which some of these rows get; the app gives none
    site.sql("INSERT INTO AppSettings (Id, Key, Value, UpdatedAt) VALUES (1001, 'module.search.enabled', 'false', '2026-12-15 12:00:00')");
    for (let round = 0; round < 12; round++) await site.access.write(ALEX, (db) => { for (let i = 0; i < 5 + round * 10; i++) change(db); });
    assert.ok(site.entries().length > 100, String(site.entries().length));
    const count = site.entries().length;
    // With the module off only what the history has to forget is noted. Another row that hangs on nothing would go into the entry of a deleted one
    // on SQLite alone; the app makes no such row
    const people = tables.filter(({ name }) => ['AppSettings', 'ClientMachines', 'Clients', 'Users'].includes(name));
    await site.access.write(ALEX, (db) => run(db, "UPDATE AppSettings SET Value = 'false' WHERE Id = 1000"));
    for (let round = 0; round < 8; round++) await site.access.write(SAM, (db) => { for (let i = 0; i < 20; i++) change(db, people); });
    assert.ok(site.entries().length > count);
});
