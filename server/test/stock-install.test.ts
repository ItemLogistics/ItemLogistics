// Parts installed in a machine by a scanned list (#11, src/stock/move-install.ts): from the shelf, a person, a check place and another
// machine; what is refused, above all a machine inside itself, over any number of steps; and that nothing which happens to the
// machine afterwards changes a row of its parts. Lists whose rows depend on each other, and machines that can only be inside
// themselves, are in stock-install-list. Each test ends with sound references and counters that match the records.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { comesBack, stays, whereIs, type MachineRef, type Whereabouts } from '../src/stock/machines.ts';
import { list, row } from './scan-helpers.ts';
import { groupsOf, installs, L, T, told, type Machines } from './machine-helpers.ts';
import { NOW_TEXT, sql } from './stock-helpers.ts';

const log = (s: Machines): string[] => s.logs().map((l) => `${String(l['Action'])}: ${String(l['Details'])}`);
const names = (s: Machines): string[] => s.messages().map(([, name]) => name);
const some = (item: string): string => `Some pieces of ${item} are installed or with somebody. Choose which ones are meant.`;
const inside = (what: string, machine: string): string => `${what} cannot be installed in ${machine}, because ${machine} is inside ${what}.`;

/** A number entered after what is out went out */
const LATER = { CreatedAt: '2026-12-16 08:00:00' };

installs('three parts go in with one list: installed, not available, still owned, and one message for all', async (s) => {
    const disk = s.machine('Disk', 'D1', 1), dock = s.drill('Dock', 2);
    assert.deepEqual(await s.into(s.laptop.ref, [row(s.ram, 4), s.piece(disk), row(dock)], ' J-7 '), { rows: 3, kitsBack: [] });
    assert.deepEqual([s.ram, disk.item, dock].map((item) => [told(s, item), s.counters(item)]), [
        [[[4, L, s.laptop.unit, 'open']], { quantity: 8, checkedOut: 4, lost: 0 }],
        [[[1, L, s.laptop.unit, 'open']], { quantity: 2, checkedOut: 1, lost: 0 }],
        [[[1, L, s.laptop.unit, 'open']], { quantity: 2, checkedOut: 1, lost: 0 }]]);
    const [record] = s.recordsOf(disk.item);
    assert.deepEqual(['UnitId', 'JobNumber', 'ClientId', 'Notes', 'ComesBack', 'KitCheckoutId', 'CheckedOutAt'].map((column) => record![column]),
        [disk.unit, 'J-7', null, null, null, null, NOW_TEXT]);
    assert.deepEqual([log(s), names(s)], [[`PartIn: 4x 'RAM' installed in '${L}' (job J-7)`, `PartIn: 1x 'Disk (S/N D1)' installed in '${L}' (job J-7)`,
        `PartIn: 1x 'Dock' installed in '${L}' (job J-7)`], ['item.checkout', 'item.checkout', 'item.checkout', 'batch']]);
    assert.equal(s.item(s.ram)['Location'], 'Shelf A', 'its usual place stays');
});

installs('one refused row saves nothing, and says which', async (s) => {
    await s.refuses(() => s.into(s.laptop.ref, [row(s.ram, 2), row(s.ram, 7)]), 'Only 6 available. Cannot check out 7.');
    await assert.rejects(s.into(s.laptop.ref, [row(s.ram, 2), s.piece(s.laptop)]), (e: { row?: number }) => e.row === 1);
    assert.deepEqual([s.records(s.ram), s.saved()], [[], []]);
});

installs('kits are refused; a consumable is used up in the machine, for the client it is with', async (s) => {
    s.client(4, 'K-4', 'Ada', 'Miller');
    const { kit } = s.kitOut('Set', []), paste = s.consumable('Paste', 5), pc = s.clientMachine(4, 'Office PC', 'PC-1');
    await s.refuses(() => s.into(s.laptop.ref, [row(kit)]), 'Set is a kit. Kits cannot be installed. Scan the single items instead.');
    await s.refuses(() => s.into(s.laptop.ref, [row(paste, 6)]), 'Only 5 in stock. Cannot consume 6.');
    await s.into(s.laptop.ref, [row(paste)]);
    await s.into(pc, [row(paste)], 'J-7');
    s.lend(s.laptop.item, s.laptop.unit, 'Ada Miller', 4);
    await s.into(s.laptop.ref, [row(paste)]);
    assert.deepEqual(s.movements().map((m) => [m['Quantity'], m['Notes'], m['UsedBy'], m['ClientId'], m['JobNumber']]), [
        [1, `Installed in ${L}`, L, null, null], [1, 'Installed in Office PC (S/N PC-1)', 'Office PC (S/N PC-1)', 4, 'J-7'], [1, `Installed in ${L}`, L, 4, null]]);
    assert.deepEqual([s.records(paste), s.counters(paste).quantity], [[], 2]);
});

installs('pieces without a number: the shelf first, then the only other place; of several it asks', async (s) => {
    const { ram, laptop, other } = s, sam = await s.out(ram, null, { quantity: 6 });
    await s.into(laptop.ref, [row(ram)]);
    assert.deepEqual(told(s, ram), [[6, 'Sam', null, 'open'], [1, L, laptop.unit, 'open']], 'one of the two on the shelf');
    // Neither the shelf nor Sam has enough
    await s.refuses(() => s.into(laptop.ref, [row(ram, 7)]), 'Only 1 available. Cannot check out 7.');
    await s.into(laptop.ref, [row(ram, 2)]);
    assert.deepEqual(told(s, ram).slice(2), [[2, 'Sam', null, 'closed'], [2, L, laptop.unit, 'open']], 'not from the shelf, where only one is');
    // The laptop is a second place now, and the tower a third
    await s.refuses(() => s.into(other.ref, [row(ram, 2)]), some('RAM'));
    await s.into(other.ref, [row(ram, 2, { recordId: sam })]);
    await s.into(other.ref, [row(ram, 1, { recordId: 0 })]);
    await s.refuses(() => s.into(other.ref, [row(ram, 1, { recordId: 0 })]), 'Only 0 available. Cannot check out 1.');
    await s.refuses(() => s.into(other.ref, [row(ram, 3, { recordId: sam })]), 'Sam has only 2 of them.');
    await s.back(sam);
    await s.into(other.ref, [row(ram, 2)]);
    // What is in the tower already is no source, so only the laptop is left; its three pieces are two records and one group
    await s.into(other.ref, [row(ram, 3)]);
    assert.deepEqual([s.counters(ram).checkedOut, groupsOf(s, ram).map((g) => [g.quantity, g.machine, g.stays])], [8, [[8, other.ref, false]]]);
    await s.refuses(() => s.into(other.ref, [row(ram)]), `RAM is already installed in ${T}.`);
    const [inTower] = groupsOf(s, ram)[0]!.records;
    await s.into(laptop.ref, [row(ram, 1, { recordId: inTower!.id })]);
    await s.refuses(() => s.into(laptop.ref, [row(ram, 1, { recordId: s.recordsOf(ram).at(-1)!['Id'] as number })]), `RAM is already installed in ${L}.`);
});

installs('nobody is asked twice: two people, or somebody and a check, as for every other list', async (s) => {
    const { laptop } = s, drill = s.drill('Drill', 2);
    await s.out(drill);
    const bea = await s.out(drill, null, { by: 'Bea' });
    await s.refuses(() => s.into(laptop.ref, [row(drill)]), 'Several people have Drill. Choose whose it is.');
    await s.check(drill, 1, bea);
    await s.refuses(() => s.into(laptop.ref, [row(drill)]), 'Some pieces of Drill are in check. Choose which ones are meant.');
});

installs('a loan ends with its usual messages, a check without one of its own, and the kit it was part of is named', async (s) => {
    const { laptop, other, ram } = s, { kit, checkout } = s.kitOut('Set', [ram], 2);
    const disk = s.machine('Disk', 'D1'), dock = s.machine('Dock', 'K1');
    await s.out(disk.item, disk.unit);
    s.fresh();
    await s.into(other.ref, [s.piece(disk)]);
    assert.deepEqual([log(s), names(s)], [["CheckIn: 'Sam' checked in 1x 'Disk (S/N D1)'", `PartIn: 1x 'Disk (S/N D1)' installed in '${T}'`], ['item.checkin', 'item.checkout', 'batch']]);
    const [bea] = s.recordsOf(ram), part = Number(bea!['Id']);
    assert.deepEqual(await s.into(laptop.ref, [row(ram, 1, { recordId: part })]), { rows: 1, kitsBack: [] });
    assert.deepEqual(await s.into(laptop.ref, [row(ram, 1, { recordId: part })]), { rows: 1, kitsBack: [{ kitId: kit, name: 'Set' }] });
    // Bea's two, one after the other; what is installed belongs to no kit
    assert.deepEqual(s.recordsOf(ram).map((r) => [r['KitCheckoutId'], r['InstalledInUnitId']]), [[checkout, null], [checkout, null], [null, laptop.unit], [null, laptop.unit]]);
    await s.move(list([s.piece(dock)], { locationId: s.returns }));
    const checks = s.drill('Cable', 1);
    await s.check(checks);
    s.fresh();
    await s.into(laptop.ref, [s.piece(dock), row(checks)]);
    assert.deepEqual([log(s), names(s)], [["CheckDone: 1x 'Dock (S/N K1)' checked and back in stock", `PartIn: 1x 'Dock (S/N K1)' installed in '${L}'`,
        "CheckDone: 1x 'Cable' checked and back in stock", `PartIn: 1x 'Cable' installed in '${L}'`], ['item.checkout', 'item.checkout', 'batch']]);
});

installs('from one machine into another: the first row is closed, then a second one opens', async (s) => {
    const { laptop, other, ram } = s, disk = s.machine('Disk', 'D1');
    await s.into(laptop.ref, [s.piece(disk), row(ram, 8)]);
    await s.refuses(() => s.into(laptop.ref, [s.piece(disk)]), `Disk (S/N D1) is already installed in ${L}.`);
    const was = s.recordsOf(disk.item)[0]!;
    s.fresh();
    await s.into(other.ref, [s.piece(disk), row(ram, 2)]);
    const [first, second, ...none] = s.recordsOf(disk.item);
    assert.deepEqual([first, second!['InstalledInUnitId'], second!['CheckedInAt'], none], [{ ...was, CheckedInAt: NOW_TEXT }, other.unit, null, []]);
    assert.deepEqual(told(s, ram), [[6, L, laptop.unit, 'open'], [2, L, laptop.unit, 'closed'], [2, T, other.unit, 'open']]);
    assert.deepEqual([log(s), names(s)], [[`PartOut: 1x 'Disk (S/N D1)' taken out of '${L}'`, `PartIn: 1x 'Disk (S/N D1)' installed in '${T}'`,
        `PartOut: 2x 'RAM' taken out of '${L}'`, `PartIn: 2x 'RAM' installed in '${T}'`], ['item.checkin', 'item.checkout', 'item.checkin', 'item.checkout', 'batch']]);
    // The page saw it on the shelf, or in the first machine: somebody else was faster
    for (const recordId of [0, Number(first!['Id'])])
        await s.refuses(() => s.into(laptop.ref, [s.piece(disk, recordId)]), `S/N D1 is installed in ${T}. Take it out first.`);
    await s.into(laptop.ref, [s.piece(disk, Number(second!['Id']))]);
    // A row that names the record of a numbered piece is about that piece
    await s.into(other.ref, [row(disk.item, 1, { recordId: Number(s.recordsOf(disk.item).at(-1)!['Id']) })]);
    assert.deepEqual([s.recordsOf(disk.item).at(-1)!['UnitId'], s.recordsOf(disk.item).length], [disk.unit, 4]);
});

installs('a piece with a number that is lost, removed, unknown or not there at all', async (s) => {
    const { laptop } = s, disk = s.machine('Disk', 'D1'), fan = s.machine('Fan', 'F1');
    const record = await s.out(disk.item, disk.unit);
    await s.lose(record);
    await s.refuses(() => s.into(laptop.ref, [s.piece(disk)]), 'S/N D1 is marked as lost. Mark it as found first.');
    await s.refuses(() => s.into(laptop.ref, [s.piece({ item: disk.item, unit: fan.unit })]), 'This serial number no longer exists.');
    await s.refuses(() => s.into(laptop.ref, [s.piece(fan), s.piece(fan)]), 'S/N F1 is in the list twice.');
    await s.refuses(() => s.into(laptop.ref, [row(fan.item)]), 'Every available piece of Fan has a serial number. Scan the serial number.');
    sql(s.file, 'UPDATE InventoryItems SET OutForMaintenanceCount = 1 WHERE Id = ?', fan.item);
    await s.refuses(() => s.into(laptop.ref, [s.piece(fan)]), 'S/N F1 cannot be handed out: nothing of Fan is available.');
    sql(s.file, 'UPDATE InventoryItems SET OutForMaintenanceCount = 0 WHERE Id = ?', fan.item);
    sql(s.file, "UPDATE ItemUnits SET RetiredAt = 'x' WHERE Id = ?", fan.unit);
    await s.refuses(() => s.into(laptop.ref, [s.piece(fan)]), 'S/N F1 was removed from this item.');
});

installs('a free piece while others are out without a number: the only place it can be from, else it asks', async (s) => {
    const { laptop, other } = s, fan = s.drill('Fan', 3), ask = (serial: string): string => `Some pieces of Fan are out without a serial number. Choose where S/N ${serial} was.`;
    const sam = await s.out(fan, null, { quantity: 2 }), [f1, f2, f3] = ['F1', 'F2', 'F3'].map((serial) => ({ item: fan, unit: s.add(fan, serial, LATER) }));
    await s.refuses(() => s.into(laptop.ref, [s.piece(f1!)]), ask('F1'));
    await s.into(laptop.ref, [s.piece(f1!, 0)]);
    assert.deepEqual(told(s, fan), [[2, 'Sam', null, 'open'], [1, L, laptop.unit, 'open']]);
    await s.into(laptop.ref, [s.piece(f2!)]);
    assert.deepEqual(s.records(fan), [[sam, 1, null, 'out'], [sam + 1, 1, f1!.unit, 'out'], [sam + 2, 1, f2!.unit, 'back'], [sam + 3, 1, f2!.unit, 'out']]);
    await s.into(other.ref, [s.piece(f3!, sam)]);
    assert.deepEqual(told(s, fan).at(-1), [1, T, other.unit, 'open']);

    const saw = s.drill('Fan', 2), first = await s.out(saw), second = await s.out(saw, null, { by: 'Bea' }), g = { item: saw, unit: s.add(saw, 'G1', LATER) };
    await s.refuses(() => s.into(laptop.ref, [s.piece(g)]), ask('G1'));
    await s.into(laptop.ref, [row(saw, 1, { recordId: first })]);
    await s.refuses(() => s.into(laptop.ref, [s.piece(g, Number(s.recordsOf(saw).at(-1)!['Id']))]), `Fan (S/N G1) is already installed in ${L}.`);
    // It may be in this machine already, or Bea has it
    await s.refuses(() => s.into(laptop.ref, [s.piece(g)]), ask('G1'));
    await s.into(laptop.ref, [s.piece(g, second)]);
    assert.deepEqual(s.records(saw).find(([id]) => id === second), [second, 1, g.unit, 'back']);
    const one = s.drill('One', 1);
    await s.into(laptop.ref, [row(one)]);
    const o1 = { item: one, unit: s.add(one, 'O1', LATER) };
    await s.refuses(() => s.into(laptop.ref, [s.piece(o1)]), `One (S/N O1) is already installed in ${L}.`);
});

installs('no machine gets into itself, over one, two and three steps, also over a lost part', async (s) => {
    const [a, b, c, d] = ['A', 'B', 'C', 'D'].map((serial) => s.machine(`Box ${serial}`, serial)), text = (x: string): string => `Box ${x} (S/N ${x})`;
    await s.refuses(() => s.into(a!.ref, [s.piece(a!)]), `${text('A')} cannot be installed in itself.`);
    await s.into(a!.ref, [s.piece(b!)]);
    await s.refuses(() => s.into(b!.ref, [s.piece(a!)]), inside(text('A'), text('B')));
    await s.into(b!.ref, [s.piece(c!)]);
    await s.into(c!.ref, [s.piece(d!)]);
    await s.refuses(() => s.into(d!.ref, [s.piece(a!)]), inside(text('A'), text('D')));
    await s.refuses(() => s.into(d!.ref, [row(s.ram), s.piece(b!)]), inside(text('B'), text('D')));
    // D goes from C into A, which is above both
    await s.into(a!.ref, [s.piece(d!)]);
    await s.into(c!.ref, [s.piece(d!)]);
    const lost = Number(s.recordsOf(c!.item)[0]!['Id']);
    await s.lose(lost);
    await s.refuses(() => s.into(d!.ref, [s.piece(a!)]), inside(text('A'), text('D')));
    // A client's machine is in nothing
    s.client(4, 'K-4', 'Ada', 'Miller');
    const pc = s.clientMachine(4, 'PC', 'P1');
    await s.into(pc, [s.piece(a!)]);
    await s.refuses(() => s.into(pc, [s.piece(a!)]), `${text('A')} is already installed in PC (S/N P1).`);
    assert.deepEqual(s.read((db) => whereIs(db, b!.ref)).chain.map((m) => m.text), [text('B'), text('A'), 'PC (S/N P1)']);
});

installs('a record that gets its number later is not that of the machine it is in, nor of one around it', async (s) => {
    // Two docks, one of them with a number, and the other one is in it
    const dock = s.machine('Dock', 'S1', 1), record = await s.into(dock.ref, [row(dock.item)]).then(() => Number(s.recordsOf(dock.item)[0]!['Id']));
    const itself = 'Dock (S/N S1) cannot be installed in itself.';
    await s.refuses(() => s.link(record, dock.unit), itself);
    await s.refuses(() => s.back(record, dock.unit), itself);
    await s.refuses(() => s.move(list([s.piece(dock, record)], { locationId: s.returns })), itself);
    await s.lose(record);
    await s.refuses(() => s.link(record, dock.unit), itself);
    await s.found(record);
    // With a machine between: a hub is in S1, and one more dock in the hub
    const hub = s.machine('Hub', 'H1');
    await s.into(dock.ref, [s.piece(hub)]);
    await s.into(hub.ref, [row(dock.item, 1, { recordId: record })]);
    const deeper = Number(s.recordsOf(dock.item).at(-1)!['Id']);
    await s.refuses(() => s.link(deeper, dock.unit), inside('Dock (S/N S1)', 'Hub (S/N H1)'));
    // It is another one
    const second = s.add(dock.item, 'S2');
    await s.link(deeper, second);
    assert.deepEqual(s.recordsOf(dock.item).at(-1)!['UnitId'], second);
});

installs('a machine takes parts wherever it is: with a client, with somebody, in check, in another machine; not while it is lost', async (s) => {
    s.client(4, 'K-4', 'Ada', 'Miller');
    const { laptop, other, ram, into } = s, pc = s.clientMachine(4, 'Office PC', 'PC-1');
    const state = (ref: MachineRef): unknown => {
        const { state: is, holder } = s.read((db) => whereIs(db, ref));
        return [is, holder];
    };
    const client = s.lend(laptop.item, laptop.unit, 'Ada Miller', 4);
    await into(laptop.ref, [row(ram)]);
    assert.deepEqual([state(laptop.ref), s.recordsOf(ram)[0]!['ClientId']], [['out', 'Ada Miller'], null]);
    await s.back(client);
    const sam = await s.out(laptop.item, laptop.unit);
    await into(laptop.ref, [row(ram)]);
    await s.lose(sam);
    await s.refuses(() => into(laptop.ref, [row(ram)]), 'S/N L1 is marked as lost. Mark it as found first.');
    await s.found(sam);
    await s.move(list([s.piece(laptop)], { locationId: s.returns }));
    await into(laptop.ref, [row(ram)]);
    assert.deepEqual(state(laptop.ref), ['check', null]);
    await into(other.ref, [s.piece(laptop)]);
    await into(laptop.ref, [row(ram)]);
    await into(pc, [row(ram), s.piece(other)]);
    assert.deepEqual([state(laptop.ref), s.counters(ram).checkedOut], [['out', 'Ada Miller'], 5]);
    assert.deepEqual(told(s, ram).at(-1), [1, 'Office PC (S/N PC-1)', pc.id, 'open']);
});

installs('a machine that is gone, has no number any more or is no reusable item is none', async (s) => {
    const { laptop, ram, into } = s, gone = 'This machine no longer exists.';
    for (const ref of [{ kind: 'own', id: 999 }, { kind: 'client', id: 1 }, { kind: 'own', id: 0 }] as const) await s.refuses(() => into(ref, [row(ram)]), gone);
    sql(s.file, 'UPDATE InventoryItems SET ItemType = 0 WHERE Id = ?', laptop.item);
    await s.refuses(() => into(laptop.ref, [row(ram)]), gone);
    sql(s.file, 'UPDATE InventoryItems SET ItemType = 1 WHERE Id = ?', laptop.item);
    sql(s.file, "UPDATE ItemUnits SET RetiredAt = 'x' WHERE Id = ?", laptop.unit);
    await s.refuses(() => into(laptop.ref, [row(ram)]), gone);
});

installs('the machine is lent, returned, moved, checked, lost and found: no row of a part changes, only where it is', async (s) => {
    const { laptop, ram } = s, disk = s.machine('Disk', 'D1'), shelf = s.shelf('Shelf B');
    await s.into(laptop.ref, [s.piece(disk), row(ram, 2)]);
    const parts = (): unknown => [ram, disk.item].map((item) => [s.recordsOf(item), s.item(item)]), before = parts(), seen: unknown[] = [];
    const now = (): void => {
        assert.deepEqual(parts(), before);
        const { chain, state, holder, location } = s.read((db) => whereIs(db, disk.ref));
        seen.push([chain.length, state, holder ?? location]);
    };
    now();
    await s.place(laptop.item, laptop.unit, shelf);
    now();
    const sam = await s.out(laptop.item, laptop.unit);
    now();
    await s.lose(sam);
    now();
    await s.found(sam);
    now();
    await s.move(list([s.piece(laptop)], { locationId: s.returns }));
    now();
    await s.move(list([s.piece(laptop)]));
    now();
    assert.deepEqual(seen, [[2, 'free', 'Shelf A'], [2, 'free', 'Shelf B'], [2, 'out', 'Sam'], [2, 'lost', null], [2, 'out', 'Sam'], [2, 'check', 'Returns'], [2, 'free', 'Shelf B']]);
});

test('comes back or stays: only with a client, and the answer only for the loan it was given in', () => {
    const chain = (kind: MachineRef['kind']) => [{ ref: { kind, id: 1 }, itemId: null, name: 'M', number: '1', text: 'M (S/N 1)' }];
    const at = (more: Partial<Whereabouts>): Whereabouts => ({ chain: chain('own'), state: 'free', holder: null, client: null, location: null, since: null, ...more });
    const ada = { id: 4, name: 'Ada' }, since = '2026-12-01 08:00:00.5';
    const both = (comes: boolean | null, when: string, where: Whereabouts): boolean[] => {
        const record = { comesBack: comes, checkedOutAt: when, installedFor: comes === null ? null : ada.id };
        return [comesBack(record, where), stays(record, where)];
    };
    const lent = at({ state: 'out', client: ada, since }), theirs = at({ chain: chain('client'), state: 'out', client: ada });
    for (const comes of [true, false, null]) {
        for (const where of [at({}), at({ state: 'out', holder: 'Sam', since }), at({ state: 'lost' }), at({ chain: [] })])
            assert.deepEqual(both(comes, since, where), [false, false], 'nobody asks in the house');
        assert.deepEqual(both(comes, '2026-12-01 07:59:59', lent), [false, true], 'it was in there before');
        // The same time, as text the smaller one
        for (const when of ['2026-12-01 08:00:00.5000000', '2026-12-01 08:00:00.51']) assert.deepEqual(both(comes, when, lent), [comes === true, comes !== true]);
        assert.deepEqual(both(comes, '2020-01-01 00:00:00', theirs), [comes === true, comes !== true]);
        assert.deepEqual(both(comes, since, { ...theirs, client: null }), [comes === true, comes !== true], 'an older release deleted the client');
    }
});

installs('what stays with a client is taken only when it is chosen; it and what comes back are two groups, at home one', async (s) => {
    s.client(4, 'K-4', 'Ada', 'Miller');
    const { laptop, other, ram, into } = s, groups = (): unknown[] => groupsOf(s, ram).map((g) => [g.quantity, g.machine?.id ?? null, g.stays]);
    const lent = s.lend(laptop.item, laptop.unit, 'Ada Miller', 4);
    for (const quantity of [2, 2, 4]) await into(laptop.ref, [row(ram, quantity)]);
    const [first, second, third] = s.recordsOf(ram).map((r) => Number(r['Id']));
    assert.deepEqual(groups(), [[8, laptop.unit, true]]);
    await s.refuses(() => into(other.ref, [row(ram)]), some('RAM'));
    sql(s.file, 'UPDATE CheckoutRecords SET ComesBack = 1 WHERE Id = ?', second!);
    assert.deepEqual(groups(), [[6, laptop.unit, true], [2, laptop.unit, false]]);
    // The two that come back, not the oldest
    await into(other.ref, [row(ram)]);
    assert.deepEqual(s.records(ram).filter(([, , , is]) => is === 'out').map(([id, quantity]) => [id, quantity]).slice(0, 3), [[first, 2], [second, 1], [third, 4]]);
    await into(other.ref, [row(ram, 5, { recordId: third! })]);
    assert.deepEqual(groups(), [[1, laptop.unit, true], [1, laptop.unit, false], [6, other.unit, false]]);
    await s.back(lent);
    assert.deepEqual(groups(), [[2, laptop.unit, false], [6, other.unit, false]]);

    // A free piece whose only place is one that stays is asked for too
    s.lend(laptop.item, laptop.unit, 'Ada Miller', 4);
    const fan = s.drill('Fan', 1);
    await into(laptop.ref, [row(fan)]);
    const f1 = { item: fan, unit: s.add(fan, 'F1') }, inLaptop = Number(s.recordsOf(fan)[0]!['Id']);
    await s.refuses(() => into(other.ref, [s.piece(f1)]), 'Some pieces of Fan are out without a serial number. Choose where S/N F1 was.');
    await into(other.ref, [s.piece(f1, inLaptop)]);
    assert.deepEqual(s.records(fan), [[inLaptop, 1, f1.unit, 'back'], [inLaptop + 1, 1, f1.unit, 'out']]);
});

installs('several rows of a list name the same parts of an item with numbers: each takes from what the one before left', async (s) => {
    const { laptop, other } = s, fan = s.drill('Fan', 5);
    await s.into(laptop.ref, [row(fan, 1)]);
    await s.into(laptop.ref, [row(fan, 2)]);
    const f1 = { item: fan, unit: s.add(fan, 'F1') }, [oldest] = s.recordsOf(fan).map((r) => Number(r['Id'])), named = { recordId: oldest! };
    await s.into(other.ref, [row(fan, 1, named), row(fan, 1, named), s.piece(f1)]);
    assert.deepEqual(groupsOf(s, fan).map((g) => [g.quantity, g.machine?.id, g.unit?.serialNumber ?? null]).sort(), [
        [1, laptop.unit, null], [1, other.unit, 'F1'], [2, other.unit, null]].sort());
    // One is left in the laptop, and both rows want it
    const last = row(fan, 1, { recordId: groupsOf(s, fan).find((g) => g.machine?.id === laptop.unit)!.records[0]!.id });
    await s.refuses(() => s.into(other.ref, [last, last]), `Only 1 installed in ${L}.`);
});
