// Where the parts in a machine are, and what is in one (src/stock/machines.ts, #11): read from the outermost machine, or the first
// lost one on the way, for one machine and for a list alike. A machine that is gone and a circle, as a file changed by hand or by
// an older release can have them, end the way.
import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { SERVER } from '../src/audit/who.ts';
import { all } from '../src/db/db.ts';
import { sendOut, takeBack } from '../src/modules/maintenance/maintenance.ts';
import {
    checkedOutOf, clientMachinesByNumber, INSTALLED_COLUMNS, installedByItem, installedJoin, installedOf, installedText, machineIndex, machineOf, partCount,
    partsIn, whereIs, type MachineRef, type Part, type Whereabouts,
} from '../src/stock/machines.ts';
import { machines, SINCE, type Machines } from './machine-helpers.ts';
import { rows, sql, watched } from './stock-helpers.ts';

const NOBODY = { holder: null, client: null, location: null, since: null };
/** The names of the chain and the rest. */
const told = ({ chain, ...rest }: Whereabouts): unknown[] => [chain.map((m) => m.text), rest];
/** Where a machine is, by itself and in a list, which must be the same. */
function where(s: Machines, ref: MachineRef): unknown[] {
    const [one, listed] = s.read((db) => [whereIs(db, ref), machineIndex(db)(ref)]);
    assert.deepEqual(listed, one);
    return told(one!);
}
/** Every machine there is, and some that are not: the list says what whereIs says. */
function sameForAll(s: Machines): void {
    s.read((db) => {
        const index = machineIndex(db);
        const refs = (['own', 'client'] as const).flatMap((kind) => [...all(db, `SELECT "Id" FROM "${kind === 'own' ? 'ItemUnits' : 'ClientMachines'}"`).map((r) => Number(r['Id'])), 9999].map((id) => ({ kind, id })));
        assert.ok(refs.length > 2);
        for (const ref of refs) assert.deepEqual(index(ref), whereIs(db, ref), JSON.stringify(ref));
    });
}
const brief = (parts: readonly Part[]): unknown[] => parts.map((p) => [
    `${p.quantity}x ${p.name}${p.unit === null ? '' : ` ${p.unit.serialNumber}`}${p.lost ? ' lost' : ''}`, ...(p.parts.length === 0 ? [] : [brief(p.parts)])]);
const inside = (s: Machines, ref: MachineRef): unknown[] => brief(s.read((db) => partsIn(db, ref)));

/** An SSD (S1) in an adapter (A1) in a laptop (L1), and 4 RAM in the laptop, 2 and 2. */
function nested(t: TestContext) {
    const s = machines(t);
    s.client(4, 'K-4', 'Ada', 'Miller');
    const laptop = s.machine('Laptop', 'L1'), adapter = s.machine('Adapter', 'A1'), ssd = s.machine('SSD', 'S1'), ram = s.drill('RAM', 8);
    const inAdapter = s.install(ssd.item, adapter.ref, { unit: ssd.unit }), inLaptop = s.install(adapter.item, laptop.ref, { unit: adapter.unit });
    s.install(ram, laptop.ref, { quantity: 2 });
    s.install(ram, laptop.ref, { quantity: 2 });
    return { s, laptop, adapter, ssd, ram, inAdapter, inLaptop };
}
const L = 'Laptop (S/N L1)', A = 'Adapter (S/N A1)', S = 'SSD (S/N S1)';

test('three levels: everything is where the outermost machine is, and no row of a part changes', async (t) => {
    const { s, laptop, adapter, ssd } = nested(t);
    const parts = (): unknown => rows(s.file, 'SELECT * FROM CheckoutRecords WHERE InstalledInUnitId IS NOT NULL ORDER BY Id'), before = parts();
    const at = (rest: object): void => {
        const all = { ...NOBODY, ...rest };
        assert.deepEqual([laptop, adapter, ssd].map(({ ref }) => where(s, ref)), [[[L], all], [[A, L], all], [[S, A, L], all]]);
        sameForAll(s);
        assert.deepEqual(parts(), before);
        s.sound();
    };
    at({ state: 'free', location: 'Shelf A' });
    const shelf = s.shelf('Shelf B');
    await s.place(laptop.item, laptop.unit, shelf);
    at({ state: 'free', location: 'Shelf B' });

    const sam = await s.out(laptop.item, laptop.unit);
    const out = String(rows(s.file, 'SELECT CheckedOutAt FROM CheckoutRecords WHERE Id = ?', sam)[0]!['CheckedOutAt']);
    at({ state: 'out', holder: 'Sam', since: out });
    await s.lose(sam);
    at({ state: 'lost' });
    await s.found(sam);
    at({ state: 'out', holder: 'Sam', since: out });
    await s.back(sam);
    const lent = s.lend(laptop.item, laptop.unit, 'Ada Miller', 4);
    at({ state: 'out', holder: 'Ada Miller', client: { id: 4, name: 'Ada Miller' }, since: SINCE });
    await s.back(lent);
    sql(s.file, `INSERT INTO CheckoutRecords (InventoryItemId, CheckedOutBy, Quantity, CheckedOutAt, IsLost, UnitId) VALUES (?, 'In check: Returns', 1, ?, 0, ?)`, laptop.item, SINCE, laptop.unit);
    sql(s.file, 'INSERT INTO CheckRecords (CheckoutRecordId, LocationId) SELECT max(Id), ? FROM CheckoutRecords', s.returns);
    sql(s.file, 'UPDATE InventoryItems SET CheckedOutCount = 1 WHERE Id = ?', laptop.item);
    at({ state: 'check', location: 'Returns' });
});

test('a lost machine on the way ends it, whatever it was in; what is inside is still listed', async (t) => {
    const { s, laptop, adapter, ssd, inLaptop } = nested(t);
    const lost = [[S, A], { ...NOBODY, state: 'lost' }], list = [['1x Adapter A1 lost', [['1x SSD S1']]], ['4x RAM']];
    await s.lose(inLaptop);
    assert.deepEqual([where(s, ssd.ref), inside(s, laptop.ref)], [lost, list]);
    const sam = s.lend(laptop.item, laptop.unit, 'Sam');
    assert.deepEqual([where(s, ssd.ref), inside(s, laptop.ref)], [lost, list]);
    sameForAll(s);
    await s.found(inLaptop);
    assert.deepEqual(where(s, ssd.ref), [[S, A, L], { ...NOBODY, state: 'out', holder: 'Sam', since: SINCE }]);
    await s.back(sam);
    assert.deepEqual(where(s, ssd.ref), [[S, A, L], { ...NOBODY, state: 'free', location: 'Shelf A' }]);
    assert.deepEqual(inside(s, adapter.ref), [['1x SSD S1']]);
    s.sound();
});

test("a client's machine is always with its client; two clients can have the same number, in any case", async (t) => {
    const { s, ssd, ram } = nested(t);
    s.client(5, null, 'Bea', null);
    const pc = s.clientMachine(4, 'Office PC', 'pc-Ä1'), other = s.clientMachine(5, 'PC', 'PC-ä1');
    s.install(ram, pc, { quantity: 3 });
    const dock = s.machine('Dock', 'D1');
    s.install(dock.item, pc, { unit: dock.unit });
    const usb = s.drill('USB stick', 2);
    s.install(usb, dock.ref);
    const ada = { ...NOBODY, state: 'out', holder: 'Ada Miller', client: { id: 4, name: 'Ada Miller' } };
    assert.deepEqual([where(s, pc), where(s, dock.ref)], [[['Office PC (S/N pc-Ä1)'], ada], [['Dock (S/N D1)', 'Office PC (S/N pc-Ä1)'], { ...ada, since: SINCE }]]);
    assert.deepEqual(inside(s, pc), [['1x Dock D1', [['1x USB stick']]], ['3x RAM']]);
    assert.deepEqual(s.read((db) => clientMachinesByNumber(db, 'PC-Ä1')).map((m) => [m.ref, m.itemId, m.text, m.client]), [
        [pc, null, 'Office PC (S/N pc-Ä1)', { id: 4, name: 'Ada Miller' }], [other, null, 'PC (S/N PC-ä1)', { id: 5, name: 'Bea' }]]);
    assert.deepEqual(s.read((db) => clientMachinesByNumber(db, 'PC-Ä')), []);
    assert.deepEqual([pc, other, ssd.ref].map((ref) => s.read((db) => partCount(db, ref))), [4, 0, 0]);
    sameForAll(s);
    s.sound();
    // An older release deletes the client and leaves the machine
    await s.raw('DELETE FROM Clients WHERE Id = 4');
    assert.deepEqual(where(s, pc), [['Office PC (S/N pc-Ä1)'], { ...NOBODY, state: 'out' }]);
});

test('in maintenance only when it is certain: nothing of the item is left, and nothing else is away without a number', async (t) => {
    const s = machines(t), ram = s.drill('RAM', 9);
    const laptop = s.machine('Laptop', 'L1', 2);
    s.install(ram, laptop.ref);
    const send = (quantity: number) => s.book((c) => sendOut(c, { itemId: laptop.item, quantity, vendorId: null, notes: null }));
    const state = (): unknown => {
        sameForAll(s);
        return (where(s, laptop.ref)[1] as { state: string }).state;
    };
    await send(1);
    assert.equal(state(), 'free', 'two of three are there: this may be one of them');
    await s.book((c) => takeBack(c, laptop.item, null));
    const other = await s.out(laptop.item);
    await send(2);
    assert.equal(state(), 'free', 'the one that is out may be this one');
    await s.lose(other);
    assert.equal(state(), 'free', 'the one that is lost may be this one');
    await s.link(other, s.add(laptop.item, 'L2'));
    assert.deepEqual(where(s, laptop.ref), [[L], { ...NOBODY, state: 'maintenance' }], 'the lost one is another, so this one is away');
    await s.found(other);
    assert.equal(state(), 'maintenance');
    // A record of its own says where it is
    sql(s.file, 'DELETE FROM CheckoutRecords WHERE Id = ?', other);
    s.lend(laptop.item, laptop.unit, 'Sam');
    assert.equal(state(), 'out');
});

test('a machine that is gone or lost its number, and a circle: the way ends, with the text of the record', async (t) => {
    const { s, laptop, adapter, ssd } = nested(t);
    assert.deepEqual([s.read((db) => machineOf(db, laptop.ref))?.text, s.read((db) => machineOf(db, { kind: 'client', id: 9 }))], [L, null]);
    sql(s.file, `UPDATE CheckoutRecords SET CheckedOutBy = '${L}' WHERE UnitId = ?`, adapter.unit);
    const asText = [[S, A], { ...NOBODY, state: 'out', holder: L, since: SINCE }];
    sql(s.file, "UPDATE ItemUnits SET RetiredAt = 'x' WHERE Id = ?", laptop.unit);
    assert.deepEqual([where(s, laptop.ref), where(s, ssd.ref)], [[[], { ...NOBODY, state: 'free' }], asText]);
    sameForAll(s);
    await s.raw('DELETE FROM ItemUnits WHERE Id = ?', laptop.unit);
    assert.deepEqual([where(s, laptop.ref), where(s, ssd.ref), s.read((db) => machineOf(db, laptop.ref))], [[[], { ...NOBODY, state: 'free' }], asText, null]);
    await s.raw('UPDATE CheckoutRecords SET InstalledInUnitId = NULL, InstalledInClientMachineId = 9 WHERE UnitId = ?', adapter.unit);
    assert.deepEqual(where(s, ssd.ref), asText);
    sameForAll(s);
    // The adapter in the disk that is in it, and a piece in itself, over a lost record too
    for (const lost of [0, 1]) for (const [unit, into] of [[adapter.unit, ssd.unit], [adapter.unit, adapter.unit]] as const) {
        sql(s.file, 'UPDATE CheckoutRecords SET InstalledInClientMachineId = NULL, InstalledInUnitId = ?, IsLost = ? WHERE UnitId = ?', into, lost, unit);
        assert.deepEqual((where(s, ssd.ref)[0] as string[]), [S, A]);
        assert.equal(inside(s, adapter.ref).length, into === ssd.unit ? 1 : 2);
        assert.equal(inside(s, ssd.ref).length, into === ssd.unit ? 1 : 0);
        sameForAll(s);
    }
});

test('what is in a machine: by name, lost pieces apart, what was taken out or written off not', async (t) => {
    const { s, laptop, ram } = nested(t);
    const early = s.drill('Battery', 3), lost = s.install(ram, laptop.ref, { quantity: 1 }), gone = s.install(ram, laptop.ref);
    s.install(early, laptop.ref);
    await s.lose(lost);
    await s.lose(gone);
    const list = [['1x Adapter A1', [['1x SSD S1']]], ['1x Battery'], ['4x RAM']];
    assert.deepEqual(inside(s, laptop.ref), [...list, ['2x RAM lost']]);
    assert.equal(s.read((db) => partCount(db, laptop.ref)), 8);
    await s.writeOff(gone);
    assert.deepEqual(inside(s, laptop.ref), [...list, ['1x RAM lost']]);
    const [first] = rows(s.file, 'SELECT Id FROM CheckoutRecords WHERE InventoryItemId = ? ORDER BY Id', ram);
    await s.back(Number(first!['Id']));
    assert.deepEqual(inside(s, laptop.ref), [...list.slice(0, 2), ['2x RAM'], ['1x RAM lost']]);
    // Out are the pieces with somebody, not the installed ones, nor those in check
    s.lend(ram, null as never, 'Sam');
    await s.check(ram, 1, 0);
    assert.deepEqual(s.read((db) => [checkedOutOf(db, { id: ram, checkedOut: s.counters(ram).checkedOut }), installedOf(db, ram), installedOf(db, laptop.item)]), [{ out: 1, inCheck: 1, installed: 2, prepared: 0, orders: [] }, 2, 0]);
    assert.deepEqual([...s.read(installedByItem).values()].sort(), [1, 1, 1, 2]);
    s.sound();
});

test('a list without machines costs one small query; a list with them reads them once', async (t) => {
    const { s, laptop, adapter } = nested(t);
    await s.access.write(SERVER, (db) => {
        const { db: seen, statements } = watched(db), index = machineIndex(seen), read = statements.length;
        for (let i = 0; i < 3; i++) [adapter.ref, laptop.ref].forEach(index);
        assert.deepEqual([read, statements.length], [3, 3], statements.join('\n'));
    });
    sql(s.file, 'UPDATE CheckoutRecords SET InstalledInUnitId = NULL');
    await s.access.write(SERVER, (db) => {
        const { db: seen, statements } = watched(db);
        machineIndex(seen);
        assert.equal(statements.length, 1);
    });
});

test('a record joined to its machine has the text of it, or null', async (t) => {
    const { s, laptop, adapter } = nested(t);
    s.lend(laptop.item, laptop.unit, 'Sam');
    s.install(s.drill('Cable', 2), s.clientMachine(4, 'PC', 'P1'));
    const texts = (): unknown[] => s.read((db) => all(db, `SELECT ${INSTALLED_COLUMNS} FROM "CheckoutRecords" AS "r" ${installedJoin('r')} ORDER BY "r"."Id"`).map(installedText));
    assert.deepEqual(texts(), [A, L, L, L, null, 'PC (S/N P1)']);
    sql(s.file, "UPDATE ItemUnits SET RetiredAt = 'x' WHERE Id = ?", adapter.unit);
    await s.raw('DELETE FROM ClientMachines');
    await s.raw('DELETE FROM InventoryItems WHERE Id = ?', laptop.item);
    assert.deepEqual(texts(), [null, null, null, null, null, null]);
});
