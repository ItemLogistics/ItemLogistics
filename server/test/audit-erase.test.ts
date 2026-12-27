// What the audit history (#236) forgets when a client or an account is deleted (src/audit/erase.ts): every value about it and about
// the client's machines (#11), but for the customer number or the login name in the last entry. The history stays without a fault,
// and what is booked, copied and deleted afterwards does not bring the name back.
import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { addUser, deleteUser, editUser, setPassword, type By } from '../src/accounts/users.ts';
import { ERASED } from '../src/audit/chain.ts';
import { checkHistory } from '../src/audit/check.ts';
import { int, run, scalar, type Db } from '../src/db/db.ts';
import { setValue } from '../src/lib/settings.ts';
import { createClient, updateClient } from '../src/modules/clients/store.ts';
import { checkInKit, checkOutKit } from '../src/modules/kits/kit-book.ts';
import { mailOffKey } from '../src/notify/mail-options.ts';
import { handIn } from '../src/stock/check.ts';
import type { StockChange } from '../src/stock/change.ts';
import { deleteClient, type ClientInput } from '../src/stock/clients.ts';
import { deleteItem } from '../src/stock/item-delete.ts';
import { machinesNow } from '../src/stock/machines.ts';
import { bookList } from '../src/stock/move.ts';
import { checkIn, checkOut, itemOr } from '../src/stock/records.ts';
import { list, row } from './scan-helpers.ts';
import { ALEX, english, rows, sql, stock } from './stock-helpers.ts';
import { NOW, setting } from './step7-helpers.ts';

const SWITCH = 'module.audit.enabled';
/** Everything that is typed about the person has it. */
const NAME = 'Rumpelstilz';
const PERSON: ClientInput = {
    firstName: NAME, lastName: `${NAME}-Last`, phone: `+49 ${NAME}`, email: `${NAME}@example.test`, dateOfBirth: '1931-02-03', address: `${NAME} Street 1`,
    notes: `knows ${NAME}`, number: 'K-0815',
};
/** Everything that may not be there afterwards, the number apart. */
const TRACES = /Rumpel|1931-02-03/;

interface Line { id: number; action: string; type: string; about: number | null; data: Record<string, unknown> | null }

function fixture(t: TestContext) {
    const s = stock(t);
    setting(s.file, SWITCH, 'true');
    let clock = NOW;
    const lines = (): Line[] => rows(s.file, `SELECT e.Id, e.Action, e.EntityType, e.EntityId, v.Data FROM AuditEntries AS e LEFT JOIN AuditValues AS v ON v.EntryId = e.Id ORDER BY e.Id`)
        .map((r) => {
            const { salt, ...data } = JSON.parse(String(r['Data'] ?? '{}')) as Record<string, unknown>;
            return { id: Number(r['Id']), action: String(r['Action']), type: String(r['EntityType']), about: r['EntityId'] as number | null, data: salt === undefined ? null : data };
        });
    return {
        ...s, lines,
        /** A booking a day later than the last, so that no two have the same time; the new entries */
        booked: async (body: (change: StockChange) => unknown): Promise<Line[]> => {
            const before = lines().length;
            await s.book(body, { now: clock += 86_400_000 });
            return lines().slice(before);
        },
        about: (type: string, id: number): Line[] => lines().filter((line) => line.type === type && line.about === id),
        /** No table of the history has a trace of the person, the free pages of the file aside, and the check finds nothing. */
        gone: async (erased: number, traces = TRACES): Promise<void> => {
            for (const table of ['AuditEntries', 'AuditValues', 'AuditCuts']) assert.doesNotMatch(JSON.stringify(rows(s.file, `SELECT * FROM ${table}`)), traces, table);
            const check = await s.access.readPaged((db) => checkHistory(db, null));
            assert.deepEqual([check.fault, check.erased, check.entries], [null, erased, lines().length]);
        },
    };
}
const brief = (lines: readonly Line[]): unknown[] => lines.map((line) => [line.action, line.type, line.about]);

test('a deleted client: of its values only the number is left, in its last entry, and no later booking brings the name back', async (t) => {
    const f = fixture(t);
    let id = 0;
    await f.booked((c) => { id = createClient(c, { ...PERSON, numberTemplateId: null }).id; });
    for (const change of [{ phone: '1' }, { notes: `${NAME} moved` }, { number: 'K-4711', address: null }]) await f.booked((c) => updateClient(c, id, { ...PERSON, ...change }));
    f.client(4, 'K-4', 'Other', 'Person');
    await f.booked((c) => updateClient(c, 4, { ...PERSON, firstName: 'Else', lastName: null, email: null, phone: null, address: null, notes: null, dateOfBirth: null, number: 'K-5' }));
    const drill = f.reusable('Drill', 9), saw = f.reusable('Saw', 5), glue = f.consumable('Glue', 9), kit = f.kit('Set', [[saw, 1], [glue, 1]]);
    sql(f.file, "INSERT INTO Locations (Id, Name) VALUES (9, 'Check')");
    sql(f.file, 'INSERT INTO CheckPlaces (LocationId) VALUES (9)');
    const by = { clientId: id, checkedOutBy: `${NAME} ${NAME}-Last` };
    await f.booked((c) => checkOut(c, { itemId: drill, quantity: 5, notes: null, ...by }));
    await f.booked((c) => checkOutKit(c, { kitId: kit, quantity: 1, notes: null, allowPartialFallback: false, jobNumber: null, ...by }));
    // The app writes the name into the note of the movement, as its number finds the client
    await f.booked((c) => bookList(c, list([row(glue, 2)], { to: 'K-4711' })));
    assert.match(JSON.stringify(f.about('Client', id)), TRACES);
    assert.match(String(rows(f.file, 'SELECT Notes FROM StockMovements ORDER BY Id DESC')[0]!['Notes']), TRACES);
    const items = f.lines().filter((line) => line.type === 'InventoryItem');

    const [erasing, deleted, ...more] = await f.booked((c) => deleteClient(c, id));
    assert.deepEqual(more, [], 'no item was touched');
    assert.deepEqual(erasing, { id: erasing!.id, action: ERASED, type: 'Client', about: id, data: { name: null, erased: 4, rows: [] } });
    assert.deepEqual(deleted, { id: erasing!.id + 1, action: 'Deleted', type: 'Client', about: id,
        data: { name: 'K-4711', unlinked: 2, rows: [{ table: 'Clients', id, old: { Number: 'K-4711' } }] } });
    assert.deepEqual(f.about('Client', id).map(({ action, data }) => [action, data === null]), [...Array<unknown>(4).fill(['Created', true]).fill(['Updated', true], 1), [ERASED, false], ['Deleted', false]]);
    assert.deepEqual(f.lines().filter((line) => line.type === 'InventoryItem'), items, 'an item keeps what its entries say: the client by its Id');
    assert.equal(f.about('Client', 4)[0]!.data !== null, true, 'the other one too');
    await f.gone(4);

    // A part of the open loan goes into check, the rest comes back; then the item, the kit and the consumable are deleted
    const open = () => rows(f.file, 'SELECT Id FROM CheckoutRecords WHERE InventoryItemId = ? AND CheckedInAt IS NULL', drill).map((r) => Number(r['Id']));
    await f.booked((c) => handIn(c, itemOr(c, drill), { quantity: 2, recordId: open()[0]! }, { id: 9, name: 'Check' }, machinesNow(c.db, [drill])));
    for (const record of open()) await f.booked((c) => checkIn(c, record, 'fine'));
    assert.match(JSON.stringify(f.records()), TRACES, 'the records keep it as text');
    await f.booked((c) => checkInKit(c, 1, null));
    for (const item of [kit, drill, saw, glue]) await f.booked((c) => deleteItem(c, item));
    assert.equal(f.lines().filter((line) => line.action === 'Deleted').length, 5);
    await f.gone(4);
});

const machine = (client: number, name: string, number: string) => (db: Db): number => {
    run(db, "INSERT INTO ClientMachines (ClientId, Name, Number, NumberKey, CreatedAt) VALUES (?, ?, ?, ?, '2026-01-01 00:00:00')", int(client), name, number, number.toUpperCase());
    return Number(scalar(db, 'SELECT last_insert_rowid()'));
};

test("a deleted client takes its machines along, also those that were deleted before; another client's stay", async (t) => {
    const f = fixture(t);
    for (const id of [3, 4]) f.client(id, `K-${id}`, id === 3 ? NAME : 'Other', null);
    const add = (...args: Parameters<typeof machine>): Promise<number> => f.access.write(ALEX, machine(...args));
    const change = (text: string, id: number): Promise<unknown> => f.access.write(ALEX, (db) => run(db, text, int(id)));
    const pc = await add(3, `PC of ${NAME}`, 'Rumpel-1'), old = await add(3, `Old PC of ${NAME}`, 'Rumpel-2'), mac = await add(4, 'Mac', 'M-1');
    // It was this client's and is the other one's now: its first name is of the time before
    const sold = await add(3, `Laptop of ${NAME}`, 'Rumpel-3');
    await change("UPDATE ClientMachines SET ClientId = 4, Name = 'Laptop', Number = 'L-1', NumberKey = 'L-1' WHERE Id = ?", sold);
    // It was there before the history began, so only its deletion says whose it was
    setting(f.file, SWITCH, 'false');
    const first = await add(3, `First PC of ${NAME}`, 'Rumpel-4');
    setting(f.file, SWITCH, 'true');
    await change(`UPDATE ClientMachines SET Name = 'PC ${NAME}' WHERE Id = ?`, pc);
    for (const id of [old, first]) await change('DELETE FROM ClientMachines WHERE Id = ?', id);
    // A machine alone: its entry says what it was, as long as its client is there
    assert.deepEqual(f.about('ClientMachine', old).at(-1)!.data, { name: 'Rumpel-2', unlinked: 0,
        rows: [{ table: 'ClientMachines', id: old, old: { ClientId: 3, Name: `Old PC of ${NAME}`, Number: 'Rumpel-2', CreatedAt: '2026-01-01 00:00:00' } }] });

    const entries = await f.booked((c) => deleteClient(c, 3));
    assert.deepEqual(brief(entries), [
        [ERASED, 'ClientMachine', pc], ['Deleted', 'ClientMachine', pc], [ERASED, 'ClientMachine', old], [ERASED, 'ClientMachine', sold], [ERASED, 'ClientMachine', first],
        [ERASED, 'Client', 3], ['Deleted', 'Client', 3],
    ]);
    assert.deepEqual(entries.map(({ data }) => data!['erased']), [2, undefined, 2, 2, 1, 0, undefined]);
    assert.deepEqual(entries[1]!.data, { name: null, unlinked: 0, rows: [{ table: 'ClientMachines', id: pc, old: {} }] }, 'nothing of it but that it was there');
    assert.deepEqual(entries.at(-1)!.data!['name'], 'K-3');
    assert.deepEqual(f.about('ClientMachine', mac).map(({ data }) => data!['name']), ['M-1']);
    await f.gone(7);
    // The machine that was sold is recorded as before; a client without a machine finds none
    await change("UPDATE ClientMachines SET Name = 'Laptop 2' WHERE Id = ?", sold);
    assert.deepEqual(f.about('ClientMachine', sold).at(-1)!.data!['name'], 'L-1');
    await f.gone(7);
});

test("the machines of client 12 keep their values when client 1 is deleted, whose number begins theirs", async (t) => {
    const f = fixture(t);
    for (const id of [1, 12]) f.client(id, `K-${id}`, 'Some', 'Body');
    const mine = await f.access.write(ALEX, machine(1, `PC of ${NAME}`, 'Rumpel-1')), theirs = await f.access.write(ALEX, machine(12, 'Mac', 'M-1'));
    // Deleted before, so only the history says whose it was
    await f.access.write(ALEX, (db) => run(db, 'DELETE FROM ClientMachines WHERE Id = ?', int(mine)));
    assert.deepEqual(brief(await f.booked((c) => deleteClient(c, 1))), [[ERASED, 'ClientMachine', mine], [ERASED, 'Client', 1], ['Deleted', 'Client', 1]]);
    assert.deepEqual(f.about('ClientMachine', theirs).map(({ action, data }) => [action, data?.['name']]), [['Created', 'M-1']]);
    await f.gone(2);
});

test('a deleted account: only the login name is left, and as the author of its entries; its password is in none', async (t) => {
    const f = fixture(t), admin: By = { id: 1, t: english, now: new Date(NOW) };
    const drill = f.reusable('Drill', 5);
    const id = await f.access.write(ALEX, (db) => addUser(db, { username: 'worker', firstName: NAME, lastName: `${NAME}-Last`, email: `${NAME}@example.test`, role: 2 }, 'h:1', admin));
    await f.access.write(ALEX, (db) => editUser(db, id, { firstName: 'R.', lastName: NAME, email: null, role: 3, active: true }, 'h:2', admin));
    await f.access.write(ALEX, (db) => setPassword(db, { id, username: 'worker' }, 'h:3', new Date(NOW)));
    await f.access.write(ALEX, (db) => setValue(db, mailOffKey(id), 'lost', new Date(NOW)));
    await f.book((c) => checkOut(c, { itemId: drill, checkedOutBy: 'Sam', quantity: 1, notes: null }), { actor: { id, username: 'worker', origin: 'page' } });
    assert.match(JSON.stringify(f.about('User', id)), TRACES);
    const before = f.lines().length;
    await f.access.write(ALEX, (db) => deleteUser(db, id, admin));
    const entries = f.lines().slice(before);
    assert.deepEqual(brief(entries).slice(0, 2), [[ERASED, 'User', id], ['Deleted', 'User', id]]);
    assert.deepEqual(entries.slice(0, 2).map(({ data }) => data), [{ name: null, erased: 3, rows: [] }, { name: 'worker', rows: [{ table: 'Users', id, old: { Username: 'worker' } }] }]);
    assert.deepEqual(entries.slice(2).map(({ action, type, data }) => [action, type, data!['name']]), [['Deleted', 'AppSetting', `email.off.${id}`]]);
    assert.deepEqual(rows(f.file, 'SELECT Username, UserId FROM AuditEntries WHERE EntityId = ? AND EntityType = ?', drill, 'InventoryItem'), [{ Username: 'worker', UserId: id }]);
    await f.gone(3, /Rumpel|h:\d/);
});

test('while the module is off a deleted person is erased all the same, and nothing else is recorded', async (t) => {
    const f = fixture(t), drill = f.reusable('Drill', 5);
    let known = 0;
    await f.booked((c) => { known = createClient(c, { ...PERSON, numberTemplateId: null }).id; });
    f.client(50, 'K-50', 'Unknown', null);
    const pc = await f.access.write(ALEX, machine(50, `PC of ${NAME}`, 'Rumpel-1')), other = await f.access.write(ALEX, machine(50, 'Other', 'O'));
    setting(f.file, SWITCH, 'false');
    const count = f.lines().length;
    await f.booked((c) => checkOut(c, { itemId: drill, checkedOutBy: 'Sam', quantity: 1, notes: null }));
    await f.booked((c) => updateClient(c, known, { ...PERSON, phone: '2' }));
    assert.equal(f.lines().length, count);
    // The machine alone, too: no entry would say later whose it was
    await f.access.write(ALEX, (db) => run(db, 'DELETE FROM ClientMachines WHERE Id = ?', int(pc)));
    assert.deepEqual(brief(f.lines().slice(count)), [[ERASED, 'ClientMachine', pc], ['Deleted', 'ClientMachine', pc]]);
    // With an item changed in the same transaction, which is in no entry
    const entries = await f.booked((c) => {
        run(c.db, "UPDATE InventoryItems SET Name = 'Hammer' WHERE Id = ?", int(drill));
        deleteClient(c, known);
    });
    assert.deepEqual(entries.map(({ action, data }) => [action, data!['name'], data!['erased']]), [[ERASED, null, 1], ['Deleted', 'K-0815', undefined]]);
    await f.gone(2);
    // Nothing is known of this client but its machine
    assert.deepEqual(brief(await f.booked((c) => deleteClient(c, 50))), [[ERASED, 'ClientMachine', other], ['Deleted', 'ClientMachine', other]]);
    f.client(51, 'K-51', 'Unknown', null);
    assert.deepEqual(await f.booked((c) => deleteClient(c, 51)), []);
    await f.gone(3);
});

test('a deletion that fails erases nothing', async (t) => {
    const f = fixture(t);
    let id = 0;
    await f.booked((c) => { id = createClient(c, { ...PERSON, numberTemplateId: null }).id; });
    const before = f.lines();
    await assert.rejects(f.booked((c) => { deleteClient(c, id); throw new Error('no'); }), /^Error: no$/);
    sql(f.file, "CREATE TRIGGER Full BEFORE DELETE ON AuditValues BEGIN SELECT RAISE(ABORT, 'the disk is full'); END");
    await assert.rejects(f.booked((c) => deleteClient(c, id)), /the disk is full/);
    assert.deepEqual(f.lines(), before);
    assert.equal(rows(f.file, 'SELECT count(*) AS n FROM Clients')[0]!['n'], 1);
    sql(f.file, 'DROP TRIGGER Full');
    await f.booked((c) => deleteClient(c, id));
    await f.gone(1);
});
