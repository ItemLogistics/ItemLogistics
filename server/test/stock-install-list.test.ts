// Installing by a list (#11, src/stock/move-install.ts) where one booking depends on others: a machine that can only be inside
// itself although no number says so, rows that move the machine which other rows take parts from, which records a row means, and
// what a list reads when an item is in many machines.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openGroups } from '../src/stock/check.ts';
import { hasPlace, machinesNow, whereIs, type MachineRef } from '../src/stock/machines.ts';
import { list, row } from './scan-helpers.ts';
import { groupsOf, installs, L, machines, T, told, type Machines } from './machine-helpers.ts';
import { sql, watched } from './stock-helpers.ts';

const itself = (what: string): string => `${what} cannot be installed in itself.`;
const inside = (what: string, machine: string): string => `${what} cannot be installed in ${machine}, because ${machine} is inside ${what}.`;
/** Quantity, machine and whether they stay, of the groups of an item. */
const brief = (s: Machines, item: number): unknown[] => groupsOf(s, item).map((g) => [g.quantity, g.machine?.id ?? null, g.stays]);
const nth = (s: Machines, item: number, at: number): number => Number(s.recordsOf(item).at(at)!['Id']);
/** Bea takes one by count, as with a kit, so nothing says which one it is. */
function byCount(s: Machines, item: number): void {
    sql(s.file, "INSERT INTO CheckoutRecords (InventoryItemId, CheckedOutBy, Quantity, CheckedOutAt, IsLost) VALUES (?, 'Bea', 1, '2027-01-01 00:00:00', 0)", item);
    sql(s.file, 'UPDATE InventoryItems SET CheckedOutCount = CheckedOutCount + 1 WHERE Id = ?', item);
}
const own = (id: number): MachineRef => ({ kind: 'own', id });

installs('a loan without a number that can only be the machine itself does not go into it', async (s) => {
    // The number was entered after Sam took the only one
    const dock = s.drill('Dock', 1), sam = await s.out(dock), s1 = s.add(dock, 'S1');
    for (const recordId of [null, sam]) await s.refuses(() => s.into(own(s1), [row(dock, 1, { recordId })]), itself('Dock (S/N S1)'));
    await s.into(s.laptop.ref, [row(dock)]);
    // The laptop is then in the dock's own way
    await s.refuses(() => s.into(own(s1), [s.piece(s.laptop)]), inside(L, 'Dock (S/N S1)'));

    // Of two, the other one is known to be elsewhere, or has come back since
    const hub = s.drill('Hub', 2), first = await s.out(hub), second = await s.out(hub, null, { by: 'Bea' }), h1 = s.add(hub, 'H1'), h2 = s.add(hub, 'H2');
    await s.link(second, h2);
    await s.refuses(() => s.into(own(h1), [row(hub, 1, { recordId: first })]), itself('Hub (S/N H1)'));
    await s.back(second);
    for (const recordId of [null, first]) await s.refuses(() => s.into(own(h1), [row(hub, 1, { recordId })]), itself('Hub (S/N H1)'));

    // Sam has both, and one of them is the machine
    const box = s.drill('Box', 2), both = await s.out(box, null, { quantity: 2 }), b1 = s.add(box, 'B1');
    await s.refuses(() => s.into(own(b1), [row(box, 2)]), itself('Box (S/N B1)'));
    await s.into(own(b1), [row(box)]);
    await s.refuses(() => s.into(own(b1), [row(box, 1, { recordId: both })]), inside('Box', 'Box (S/N B1)'));
    assert.deepEqual(told(s, box), [[1, 'Sam', null, 'open'], [1, 'Sam', null, 'closed'], [1, 'Box (S/N B1)', b1, 'open']]);

    // Two went into the laptop one after the other, and a third has come back since: one of the two is the machine
    const fan = s.drill('Fan', 3), f2 = s.add(fan, 'F2');
    for (let i = 0; i < 2; i++) await s.into(s.laptop.ref, [row(fan)]);
    await s.back(await s.out(fan, f2));
    const f1 = s.add(fan, 'F1');
    await s.refuses(() => s.into(own(f1), [row(fan, 2, { recordId: nth(s, fan, 0) })]), itself('Fan (S/N F1)'));
    await s.into(own(f1), [row(fan, 1, { recordId: nth(s, fan, 0) })]);
});

installs('nor into a machine that is inside the one it must be, in one list or after another', async (s) => {
    const dock = s.drill('Dock', 1), s1 = s.add(dock, 'S1'), sam = await s.out(dock, s1);
    await s.into(own(s1), [s.piece(s.laptop)]);
    await s.back(sam);
    byCount(s, dock);
    await s.refuses(() => s.into(s.laptop.ref, [row(s.ram), row(dock)]), inside('Dock (S/N S1)', L));
    assert.equal(s.read((db) => whereIs(db, s.laptop.ref)).chain.length, 2);

    // Sam has had the other one since before H1 came back, so what Bea took by count is H1
    const hub = s.drill('Hub', 2), first = await s.out(hub), h1 = s.add(hub, 'H1');
    sql(s.file, "UPDATE CheckoutRecords SET CheckedOutAt = '2020-01-01 00:00:00' WHERE Id = ?", first);
    await s.back(await s.out(hub, h1));
    byCount(s, hub);
    await s.refuses(() => s.into(own(h1), [row(hub, 1, { recordId: nth(s, hub, -1) })]), inside('Hub', 'Hub (S/N H1)'));
    await s.into(own(h1), [row(hub, 1, { recordId: first })]);
});

installs('two machines without a record that would have to be inside each other', async (s) => {
    // Both pieces are out without a number, so each may be the other
    const dock = s.drill('Dock', 2), sam = await s.out(dock), bea = await s.out(dock, null, { by: 'Bea' }), s1 = s.add(dock, 'S1'), s2 = s.add(dock, 'S2');
    await s.into(own(s1), [row(dock, 1, { recordId: sam })]);
    await s.refuses(() => s.into(own(s2), [row(dock, 1, { recordId: bea })]), inside('Dock', 'Dock (S/N S2)'));
    // What Bea has must be S1, and with it goes what is inside
    await s.refuses(() => s.into(own(s2), [s.piece({ item: dock, unit: s1 }, bea)]), inside('Dock (S/N S1)', 'Dock (S/N S2)'));
    await s.into(s.laptop.ref, [row(dock, 1, { recordId: bea })]);

    // The same with pieces of two items
    const hub = s.drill('Hub', 1), box = s.drill('Box', 1);
    await s.out(hub);
    await s.out(box);
    const h1 = s.add(hub, 'H1'), b1 = s.add(box, 'B1');
    await s.into(own(h1), [row(box)]);
    await s.refuses(() => s.into(own(b1), [row(hub)]), inside('Hub', 'Box (S/N B1)'));
    // Other parts go into a machine as before, also when an older release left one without a place
    sql(s.file, 'UPDATE CheckoutRecords SET InstalledInUnitId = ?, CheckedOutBy = ? WHERE InventoryItemId = ? AND CheckedInAt IS NULL', b1, 'Box (S/N B1)', hub);
    assert.equal(s.read((db) => hasPlace(db, own(b1))), false);
    const fan = s.machine('Fan', 'F1');
    await s.into(own(b1), [row(s.ram), s.piece(fan)]);
});

installs('a loan without a number that may be another piece still goes in', async (s) => {
    const dock = s.drill('Dock', 3), sam = await s.out(dock, null, { quantity: 2 }), s1 = s.add(dock, 'S1');
    await s.into(own(s1), [row(dock, 2, { recordId: sam })]);
    await s.refuses(() => s.into(own(s1), [row(dock)]), 'Dock is already installed in Dock (S/N S1).');
    const hub = s.drill('Hub', 2), first = await s.out(hub), h1 = s.add(hub, 'H1'), h2 = s.add(hub, 'H2');
    await s.into(own(h1), [row(hub, 1, { recordId: first })]);
    await s.link(nth(s, hub, -1), h2);
});

installs('a row means the parts as the page saw them, also after another row has moved their machine', async (s) => {
    s.client(4, 'K-4', 'Ada', 'Miller');
    const { laptop, other } = s, adapter = s.machine('Adapter', 'A1');
    for (const numbered of [true, false]) for (const machineFirst of [true, false]) {
        const fan = s.drill(`Fan ${numbered} ${machineFirst}`, 3);
        if (numbered) s.add(fan, `F ${machineFirst}`);
        const order = <X>(a: X, b: X): X[] => (machineFirst ? [a, b] : [b, a]);
        await s.into(adapter.ref, [row(fan, 2)]);
        // Into a laptop that a client has: what came with the adapter stays there now, but the page saw it in the house
        const lent = s.lend(laptop.item, laptop.unit, 'Ada Miller', 4), part = row(fan, 1, { recordId: nth(s, fan, -1) });
        await s.into(laptop.ref, order(s.piece(adapter), part));
        assert.deepEqual(brief(s, fan), [[1, adapter.unit, true], [1, laptop.unit, true]]);
        // Out of it: the adapter goes into a machine in the house, with a part that stayed
        await s.into(other.ref, order(s.piece(adapter), row(fan, 1, { recordId: groupsOf(s, fan)[0]!.records[0]!.id })));
        assert.deepEqual(brief(s, fan), [[1, laptop.unit, true], [1, other.unit, false]]);
        // The laptop comes back, and a part from it
        await s.move(list(order(s.piece(laptop, lent), row(fan, 1, { recordId: nth(s, fan, -2) }))));
        assert.deepEqual(brief(s, fan), [[1, other.unit, false]]);
        await s.move(list([s.piece(adapter), row(fan)]));
    }
});

installs('whether a row without a record asks does not depend on the rows before it', async (s) => {
    s.client(4, 'K-4', 'Ada', 'Miller');
    const { laptop, other, ram } = s, adapter = s.machine('Adapter', 'A1');
    await s.into(adapter.ref, [row(ram, 8)]);
    const lent = s.lend(laptop.item, laptop.unit, 'Ada Miller', 4);
    await s.into(laptop.ref, [s.piece(adapter), row(ram)]);
    await s.back(lent);
    await s.into(adapter.ref, [row(ram)]);
    s.lend(laptop.item, laptop.unit, 'Ada Miller', 4);
    // All of it stays with the client when the page sees it
    for (const rows of [[s.piece(adapter), row(ram)], [row(ram), s.piece(adapter)]])
        await s.refuses(() => s.into(other.ref, rows), 'Some pieces of RAM are installed or with somebody. Choose which ones are meant.');
});

installs('the shelf has pieces, but each has a number: then the one without comes from the only person', async (s) => {
    const fan = s.drill('Fan', 2), sam = await s.out(fan);
    s.add(fan, 'F1');
    await s.into(s.laptop.ref, [row(fan)]);
    assert.deepEqual([s.records(fan), told(s, fan)], [[[sam, 1, null, 'back'], [sam + 1, 1, null, 'out']], [[1, 'Sam', null, 'closed'], [1, L, s.laptop.unit, 'open']]]);
});

installs('a machine of the house and one of a client with the same Id are two', async (s) => {
    s.client(4, 'K-4', 'Ada', 'Miller');
    const { laptop, ram } = s, pc = s.clientMachine(4, 'PC', 'P1');
    assert.equal(pc.id, laptop.unit);
    await s.into(laptop.ref, [row(ram, 8)]);
    await s.into(pc, [row(ram, 2)]);
    assert.deepEqual(groupsOf(s, ram).map((g) => [g.quantity, g.machine]), [[6, laptop.ref], [2, pc]]);
    // At the client both stay, and are still two
    s.lend(laptop.item, laptop.unit, 'Ada Miller', 4);
    assert.deepEqual(groupsOf(s, ram).map((g) => [g.quantity, g.machine, g.stays]), [[6, laptop.ref, true], [2, pc, true]]);
});

installs('a piece whose number was removed is still named by the record it gets in the machine', async (s) => {
    const disk = s.machine('Disk', 'D1');
    await s.out(disk.item, disk.unit);
    sql(s.file, "UPDATE ItemUnits SET RetiredAt = 'x' WHERE Id = ?", disk.unit);
    await s.into(s.laptop.ref, [row(disk.item)]);
    assert.deepEqual(s.recordsOf(disk.item).map((r) => [r['UnitId'], r['InstalledInUnitId']]), [[disk.unit, null], [disk.unit, s.laptop.unit]]);
});

installs('two rows name the same parts that come back: neither takes one that stays', async (s) => {
    s.client(4, 'K-4', 'Ada', 'Miller');
    const { laptop, other } = s, fan = s.drill('Fan', 5);
    s.add(fan, 'F1');
    s.lend(laptop.item, laptop.unit, 'Ada Miller', 4);
    for (const quantity of [2, 1, 1]) await s.into(laptop.ref, [row(fan, quantity)]);
    const [staying, second, third] = s.recordsOf(fan).map((r) => Number(r['Id']));
    sql(s.file, 'UPDATE CheckoutRecords SET ComesBack = 1 WHERE Id IN (?, ?)', second!, third!);
    const one = row(fan, 1, { recordId: second! });
    await s.refuses(() => s.into(other.ref, [one, one, one]), `Only 2 installed in ${L}.`);
    await s.into(other.ref, [one, one]);
    assert.deepEqual(s.records(fan).slice(0, 3), [[staying, 2, null, 'out'], [second, 1, null, 'back'], [third, 1, null, 'back']]);
    // And two that name one that stays do not take what comes back
    await s.into(laptop.ref, [row(fan, 1, { recordId: nth(s, fan, -1) })]);
    sql(s.file, 'UPDATE CheckoutRecords SET ComesBack = 1 WHERE Id = ?', nth(s, fan, -1));
    const stays = row(fan, 2, { recordId: staying! });
    await s.refuses(() => s.into(other.ref, [stays, stays]), `Only 2 installed in ${L}.`);
});

installs('the log names the machine as it is called now, and as it was once it is gone', async (s) => {
    const { laptop, other, ram } = s, last = (): unknown => s.logs().map((l) => l['Details']).at(-2);
    await s.into(laptop.ref, [row(ram, 2)]);
    sql(s.file, "UPDATE InventoryItems SET Name = 'Notebook' WHERE Id = ?", laptop.item);
    await s.into(other.ref, [row(ram, 1, { recordId: nth(s, ram, 0) })]);
    assert.equal(last(), "1x 'RAM' taken out of 'Notebook (S/N L1)'");
    // An older release deleted it
    await s.raw('UPDATE CheckoutRecords SET InstalledInUnitId = 999 WHERE Id = ?', nth(s, ram, 0));
    await s.into(other.ref, [row(ram, 1, { recordId: nth(s, ram, 0) })]);
    assert.equal(last(), `1x 'RAM' taken out of '${L}'`);
    await s.raw('UPDATE CheckoutRecords SET InstalledInUnitId = NULL WHERE InstalledInUnitId = 999');
    assert.deepEqual(brief(s, ram), [[2, other.unit, false]]);
});

test('a list reads where the machines are once, however many rows and machines there are', (t) => {
    const s = machines(t), ram = s.drill('RAM', 40), free = s.drill('Cable', 2);
    const boxes = Array.from({ length: 20 }, (_, i) => s.machine(`Box ${i}`, `B${i}`));
    for (const { ref } of boxes) s.install(ram, ref);
    const moved = boxes[0]!, empty = s.machine('Empty', 'E1');
    s.read((db) => {
        const count = (body: (seen: typeof db) => void): number => {
            const { db: seen, statements } = watched(db);
            body(seen);
            return statements.length;
        };
        let at = machinesNow(db, []);
        const start = count((seen) => { at = machinesNow(seen, [free, ram]); });
        assert.ok(start <= 6, String(start));
        const each = count((seen) => assert.equal(openGroups(seen, ram, at).length, 20));
        assert.ok(each <= 2, String(each));
        // Later moves change nothing, also for a machine that had no part before
        const before = [moved.ref, empty.ref].map(at);
        for (const { item, unit } of [moved, empty]) s.lend(item, unit, 'Sam');
        assert.deepEqual([moved.ref, empty.ref].map(at), before);
    });
});
