// Parts come out of a machine (#11): by the button on a card (checkIn in src/stock/records.ts) and by a scanned list onto a shelf, into
// a check place or without a target (move.ts, check.ts, move-unit.ts). Above all which pieces a row means that names none: a part
// that stays with a client only comes out when it is chosen. Each test ends with sound references and counters that match the records.
import assert from 'node:assert/strict';
import { comesBack, partsIn, whereIs, type MachineRef } from '../src/stock/machines.ts';
import { checkIn, checkOut } from '../src/stock/records.ts';
import { apiDate } from '../src/lib/answers.ts';
import { reopen } from '../src/stock/reopen.ts';
import { groupsOf, installs, L, T, told, type Fixture, type Machines } from './machine-helpers.ts';
import { list, row } from './scan-helpers.ts';
import { NOW } from './signin-helpers.ts';
import { sql } from './stock-helpers.ts';

const log = (s: Machines): string[] => s.logs().map((l) => `${String(l['Action'])}: ${String(l['Details'])}`);
const names = (s: Machines): string[] => s.messages().map(([, name]) => name);
const ask = (item: string): string => `Some pieces of ${item} are installed or with somebody. Choose which ones are meant.`;
const nth = (s: Machines, item: number, at: number): number => Number(s.recordsOf(item).at(at)!['Id']);
/** Who has how many of an item: the holder and pieces of its open records, added up. */
function held(s: Machines, item: number): Record<string, number> {
    const all: Record<string, number> = {};
    for (const r of s.recordsOf(item)) if (r['CheckedInAt'] === null) all[String(r['CheckedOutBy'])] = (all[String(r['CheckedOutBy'])] ?? 0) + Number(r['Quantity']);
    return all;
}
/** The three targets a part can come out to. */
const targets = (s: Fixture) => ({ shelf: { locationId: s.shelf('Shelf B') }, check: { locationId: s.returns }, none: {} });
const PC = 'Office PC (S/N PC-1)', LAB = 'Lab PC (S/N PC-2)';
/** Two machines of the client Miller; what is in them stays there. */
function millers(s: Machines): [MachineRef, MachineRef] {
    s.client(4, 'K-4', 'Ada', 'Miller');
    return [s.clientMachine(4, 'Office PC', 'PC-1'), s.clientMachine(4, 'Lab PC', 'PC-2')];
}

installs('four in, two out: two are inside, the rest is available, and the item keeps all its pieces', async (s) => {
    const { ram, laptop, into } = s;
    await into(laptop.ref, [row(ram, 4)]);
    s.fresh();
    assert.deepEqual(await s.move(list([row(ram, 2)])), { rows: 1, kitsBack: [] });
    assert.deepEqual([told(s, ram), s.counters(ram)], [[[2, L, laptop.unit, 'open'], [2, L, laptop.unit, 'closed']], { quantity: 8, checkedOut: 2, lost: 0 }]);
    assert.deepEqual([log(s), names(s)], [[`PartOut: 2x 'RAM' taken out of '${L}'`], ['item.checkin', 'batch']]);
    await s.refuses(() => s.move(list([row(ram, 3)])), `Only 2 installed in ${L}.`);
    await s.move(list([row(ram, 2)]));
    assert.deepEqual([s.read((db) => partsIn(db, laptop.ref)), s.counters(ram).checkedOut], [[], 0]);
    // Installed one after the other they are one group, and nobody is asked which
    for (let i = 0; i < 3; i++) await into(laptop.ref, [row(ram)]);
    s.fresh();
    await s.move(list([row(ram, 2)]));
    assert.deepEqual([held(s, ram), log(s)], [{ [L]: 1 }, [`PartOut: 2x 'RAM' taken out of '${L}'`]]);
});

installs('the button takes out one record, with its note; a second time it is out already', async (s) => {
    const { ram, laptop, into } = s, disk = s.machine('Disk', 'D1');
    await into(laptop.ref, [row(ram, 2), s.piece(disk)]);
    s.fresh();
    const { record } = await s.book((c) => checkIn(c, nth(s, ram, 0), 'spare'));
    assert.deepEqual([record.notes, record.installedIn, record.checkedInAt !== null], ['spare', laptop.ref, true]);
    await s.back(nth(s, disk.item, 0));
    assert.deepEqual([log(s), names(s), s.recordsOf(ram)[0]!['Notes']],
        [[`PartOut: 2x 'RAM' taken out of '${L}'`, `PartOut: 1x 'Disk (S/N D1)' taken out of '${L}'`], ['checkin', 'item.checkin', 'checkin', 'item.checkin'], 'spare']);
    await s.refuses(() => s.back(nth(s, ram, 0)), 'This item is already checked in.');
    // It can say which piece it was
    const fan = s.drill('Fan', 3);
    await into(laptop.ref, [row(fan, 2)]);
    const f1 = s.add(fan, 'F1');
    await s.back(nth(s, fan, 0), f1);
    assert.deepEqual([s.records(fan).map((r) => r.slice(1)), log(s).at(-1)], [[[1, null, 'out'], [1, f1, 'back']], `PartOut: 1x 'Fan (S/N F1)' taken out of '${L}'`]);
});

installs('onto a shelf the rules for the place are those of a return; into check it is taken out first', async (s) => {
    const { ram, laptop, into } = s, { shelf, check } = targets(s), only = s.drill('Fan', 1), disk = s.machine('Disk', 'D1', 1);
    await into(laptop.ref, [row(ram, 3), row(only), s.piece(disk)]);
    s.fresh();
    await s.move(list([row(ram), row(only), s.piece(disk)], shelf));
    assert.deepEqual([ram, only, disk.item].map((item) => s.item(item)['Location']), ['Shelf A', 'Shelf B', 'Shelf A'], 'others are on the shelf, none was, only this piece');
    assert.equal(s.unit(disk.unit)['LocationId'], shelf.locationId);
    await into(laptop.ref, [row(ram, 2), s.piece(disk)]);
    s.fresh();
    await s.move(list([row(ram, 4), s.piece(disk)], check));
    assert.deepEqual([held(s, ram), held(s, disk.item)], [{ 'In check: Returns': 4 }, { 'In check: Returns': 1 }]);
    assert.deepEqual([log(s), names(s)], [[`PartOut: 4x 'RAM' taken out of '${L}'`, "CheckStart: 4x 'RAM' put into check at 'Returns'",
        `PartOut: 1x 'Disk (S/N D1)' taken out of '${L}'`, "CheckStart: 1x 'Disk (S/N D1)' put into check at 'Returns'"], ['item.checkin', 'item.checkin', 'batch']]);
    assert.deepEqual(s.recordsOf(ram).at(-1)!['InstalledInUnitId'], null);
    await s.back(nth(s, disk.item, -1));
});

installs('nobody gets an installed piece: it is taken out first', async (s) => {
    const { laptop, into } = s, disk = s.machine('Disk', 'D1'), no = `S/N D1 is installed in ${L}. Take it out first.`;
    await into(laptop.ref, [s.piece(disk)]);
    await s.refuses(() => s.move(list([s.piece(disk)], { to: 'Sam' })), no);
    await s.refuses(() => s.out(disk.item, disk.unit), no);
    await s.refuses(() => s.move(list([s.piece(disk, 0)])), no);
    // An older release deleted the machine: the name it had
    await s.raw('UPDATE CheckoutRecords SET InstalledInUnitId = 999 WHERE InstalledInUnitId = ?', laptop.unit);
    await s.refuses(() => s.out(disk.item, disk.unit), no);
    await s.move(list([s.piece(disk)]));
    await s.out(disk.item, disk.unit);
    await s.raw('UPDATE CheckoutRecords SET InstalledInUnitId = NULL WHERE InstalledInUnitId = ?', 999);
});

installs('a row that names nothing never takes what stays: with 0, 1 and 2 such groups, a person, and something on the shelf or not', async (s) => {
    const { laptop } = s, places = targets(s), theirs = millers(s);
    let n = 0;
    for (const staying of [0, 1, 2]) for (const others of [[], ['Sam'], [L], ['Sam', L]]) for (const free of [0, 2]) for (const [target, to] of Object.entries(places)) {
        const name = `Part ${++n}`, item = s.drill(name, staying + others.length + free);
        for (const ref of theirs.slice(0, staying)) await s.into(ref, [row(item, 1, { recordId: 0 })]);
        if (others.includes('Sam')) await s.out(item);
        if (others.includes(L)) await s.into(laptop.ref, [row(item, 1, { recordId: 0 })]);
        const before = held(s, item), booking = () => s.move(list([row(item)], to)), state = `${staying} stay, ${others.join(' and ') || 'nobody'}, ${free} free, ${target}`;
        const check = target === 'check' ? { 'In check: Returns': 1 } : {};
        const asks = others.length > 1 || (others.length === 0 && staying > 0 && free === 0);
        if (asks) {
            await s.refuses(booking, ask(name));
        } else if (others.length === 1) {
            await booking();
            const { [others[0]!]: gone, ...rest } = before;
            assert.deepEqual([gone, held(s, item)], [1, { ...rest, ...check }], state);
        } else if (target === 'none') {
            await s.refuses(booking, `${name} is not checked out. Scan a shelf or enter who gets it.`);
        } else if (target === 'check' && free === 0) {
            await s.refuses(booking, 'Only 0 available. Cannot check out 1.');
        } else {
            await booking();
            assert.deepEqual([held(s, item), s.item(item)['Location']], [{ ...before, ...check }, target === 'shelf' ? 'Shelf B' : 'Shelf A'], state);
        }
        // Chosen, each of them comes out
        for (const text of [PC, LAB].slice(0, staying)) {
            const record = s.recordsOf(item).find((r) => r['CheckedOutBy'] === text && r['CheckedInAt'] === null)!;
            await s.move(list([row(item, 1, { recordId: Number(record['Id']) })], to));
            assert.equal(held(s, item)[text], undefined, state);
        }
    }
});

installs('seven on the shelf and one with Miller: the shelf moves, and Miller keeps his part', async (s) => {
    const { ram, into } = s, [pc] = millers(s), { shelf, check } = targets(s);
    await into(pc, [row(ram)]);
    await s.move(list([row(ram, 7)], shelf));
    assert.deepEqual([held(s, ram), s.item(ram)['Location'], s.counters(ram).checkedOut], [{ [PC]: 1 }, 'Shelf B', 1]);
    await s.move(list([row(ram, 7)], check));
    assert.deepEqual(held(s, ram), { [PC]: 1, 'In check: Returns': 7 });
    // What is in check there is no source, and nothing else is there but what stays
    await s.refuses(() => s.move(list([row(ram)], check)), 'RAM is already in check at Returns.');
    await s.move(list([row(ram, 7)]));
    await s.move(list([row(ram, 1, { recordId: nth(s, ram, 0) })]));
    assert.deepEqual([held(s, ram), s.counters(ram)], [{}, { quantity: 8, checkedOut: 0, lost: 0 }]);
});

installs('an item with numbered pieces: those on the shelf without a number count, and a free piece is never linked to what stays', async (s) => {
    const { into, laptop } = s, [pc] = millers(s), { shelf } = targets(s), fan = s.drill('Fan', 3);
    await into(pc, [row(fan)]);
    // They got their numbers after the part went in, so each of them may be it
    const [f1, f2] = ['F1', 'F2'].map((serial) => ({ item: fan, unit: s.add(fan, serial, { CreatedAt: '2026-12-31 08:00:00' }) })) as [{ item: number; unit: number }, { item: number; unit: number }];
    // Two are on the shelf, but each has a number
    await s.refuses(() => s.move(list([row(fan)], shelf)), ask('Fan'));
    // F1 may be on the shelf or the one in the PC
    assert.equal(s.maybeOut(f1.unit), true);
    await s.refuses(() => s.move(list([s.piece(f1)], shelf)), 'Some pieces of Fan are out without a serial number. Choose where S/N F1 was.');
    await s.move(list([s.piece(f1, 0)], shelf));
    assert.deepEqual([s.unit(f1.unit)['LocationId'], held(s, fan)], [shelf.locationId, { [PC]: 1 }]);
    await s.move(list([s.piece(f2, 0)], { locationId: s.returns }));
    assert.deepEqual(held(s, fan), { [PC]: 1, 'In check: Returns': 1 });
    // Said that it is, it comes out
    const saw = s.drill('Saw', 1);
    await into(pc, [row(saw)]);
    const s1 = { item: saw, unit: s.add(saw, 'S1') };
    await s.refuses(() => s.move(list([s.piece(s1)], shelf)), 'Some pieces of Saw are out without a serial number. Choose where S/N S1 was.');
    await s.move(list([s.piece(s1, nth(s, saw, 0))], shelf));
    assert.deepEqual([held(s, saw), s.records(saw).map((r) => r.slice(1))], [{}, [[1, s1.unit, 'back']]]);
    // Beside one that stays, it asks too, as it may be that one
    const hub = s.drill('Hub', 2);
    await into(pc, [row(hub)]);
    await into(laptop.ref, [row(hub, 1, { recordId: 0 })]);
    const h1 = { item: hub, unit: s.add(hub, 'H1', { CreatedAt: '2026-12-31 08:00:00' }) };
    await s.refuses(() => s.move(list([s.piece(h1)])), 'Some pieces of Hub are out without a serial number. Choose where S/N H1 was.');
    await s.move(list([s.piece(h1, nth(s, hub, 1))]));
    assert.deepEqual([held(s, hub), s.recordsOf(hub).at(-1)!['UnitId']], [{ [PC]: 1 }, h1.unit]);
    // A piece that has its number in there is named by it
    const disk = s.machine('Disk', 'D1');
    await into(pc, [s.piece(disk)]);
    await s.move(list([s.piece(disk)]));
    assert.deepEqual(held(s, disk.item), {});
});

installs('0 means the pieces on the shelf: with a part in a laptop they get another one; without any it means nothing, as before', async (s) => {
    const { ram, laptop, into } = s, { shelf, check } = targets(s), none = row(ram, 1, { recordId: 0 }), gone = 'This checkout of RAM is no longer open.';
    const sam = await s.out(ram);
    await s.refuses(() => s.move(list([none], shelf)), gone);
    await into(laptop.ref, [none]);
    await s.refuses(() => s.move(list([none])), gone);
    await s.move(list([none], shelf));
    assert.deepEqual([held(s, ram), s.item(ram)['Location']], [{ Sam: 1, [L]: 1 }, 'Shelf B']);
    await s.move(list([none], check));
    assert.deepEqual(held(s, ram), { Sam: 1, [L]: 1, 'In check: Returns': 1 });
    // One row takes out what is installed, one means the shelf, in any order
    for (const swap of [false, true]) {
        const rows = [row(ram, 1, { recordId: nth(s, ram, swap ? -1 : 1) }), none];
        await s.move(list(swap ? rows.reverse() : rows, shelf));
        assert.equal(held(s, ram)[L], undefined);
        if (!swap) await into(laptop.ref, [none]);
    }
    await s.back(sam);
    // Also when the installed one has a number
    const disk = s.machine('Disk', 'D1', 1);
    await s.out(disk.item);
    await into(laptop.ref, [s.piece(disk)]);
    await s.move(list([row(disk.item, 1, { recordId: 0 })], shelf));
    assert.deepEqual([held(s, disk.item), s.item(disk.item)['Location']], [{ Sam: 1, [L]: 1 }, 'Shelf B']);
});

installs('two that stay and two that come back in one machine: a scan takes the latter; at home they are one', async (s) => {
    const { ram, laptop, into } = s;
    millers(s);
    const lent = s.lend(laptop.item, laptop.unit, 'Ada Miller', 4), open = (): unknown[] => told(s, ram).filter((r) => (r as unknown[])[3] === 'open');
    await into(laptop.ref, [row(ram, 2)]);
    await into(laptop.ref, [row(ram, 2)]);
    const [first, second] = [nth(s, ram, 0), nth(s, ram, 1)];
    sql(s.file, 'UPDATE CheckoutRecords SET ComesBack = 1 WHERE Id = ?', second);
    await s.refuses(() => s.move(list([row(ram, 3)])), `Only 2 installed in ${L}.`);
    await s.move(list([row(ram)]));
    assert.deepEqual(s.records(ram).map((r) => r.slice(0, 2).concat(r[3])), [[first, 2, 'out'], [second, 1, 'out'], [second + 1, 1, 'back']]);
    // The laptop is back, and with it the difference is gone: the oldest first
    await s.back(lent);
    assert.deepEqual(groupsOf(s, ram).map((g) => [g.quantity, g.stays]), [[3, false]]);
    await s.move(list([row(ram, 2)]));
    assert.deepEqual([s.records(ram)[0]!.slice(1), open()], [[2, null, 'back'], [[1, L, laptop.unit, 'open']]]);
});

installs('expected back only in the loan it was said in: not at home, not with the next client, again when the return is undone', async (s) => {
    const { ram, laptop, into } = s, [pc] = millers(s), DAY = 86_400_000;
    s.client(5, 'K-5', 'Ben', 'Schulz');
    const lend = async (clientId: number, now: number): Promise<number> =>
        (await s.book((c) => checkOut(c, { itemId: laptop.item, checkedOutBy: null, quantity: 1, notes: null, clientId, unitId: laptop.unit }), { now })).record.id;
    const expected = (ref: MachineRef): boolean[] => s.read((db) => s.recordsOf(ram).filter((r) => r['CheckedInAt'] === null && (r['InstalledInUnitId'] === null) === (ref.kind === 'client'))
        .map((r) => comesBack({ comesBack: r['ComesBack'] === null ? null : r['ComesBack'] === 1, checkedOutAt: String(r['CheckedOutAt']), installedFor: r['InstalledForClientId'] as number | null }, whereIs(db, ref))));
    const first = await lend(4, NOW - 2 * DAY);
    await into(laptop.ref, [row(ram)]);
    await into(pc, [row(ram, 1, { recordId: 0 })]);
    sql(s.file, 'UPDATE CheckoutRecords SET ComesBack = 1 WHERE InventoryItemId = ?', ram);
    assert.deepEqual([expected(laptop.ref), expected(pc)], [[true], [true]]);
    const { record } = await s.back(first);
    assert.deepEqual(expected(laptop.ref), [false]);
    await s.book((c) => reopen(c, { recordId: first, checkedInAt: apiDate(record.checkedInAt), notes: null }));
    assert.deepEqual(expected(laptop.ref), [true]);
    await s.back(first);
    for (const client of [4, 5]) {
        const again = await lend(client, NOW + client * DAY);
        assert.deepEqual([expected(laptop.ref), expected(pc)], [[false], [true]]);
        await s.back(again);
    }
});

installs('lost in a machine, found, written off; and the machine lost with everything in it', async (s) => {
    const { ram, laptop, other, into } = s, disk = s.machine('Disk', 'D1');
    await into(laptop.ref, [row(ram, 2), s.piece(disk)]);
    const inside = (): unknown[] => s.read((db) => partsIn(db, laptop.ref)).map((p) => [p.name, p.quantity, p.lost]), record = nth(s, ram, 0);
    await s.lose(record);
    assert.deepEqual([inside(), s.counters(ram)], [[['Disk', 1, false], ['RAM', 2, true]], { quantity: 8, checkedOut: 0, lost: 2 }]);
    await s.refuses(() => s.back(record), 'This item was marked lost and cannot be checked in.');
    await s.refuses(() => s.move(list([row(ram, 1, { recordId: record })])), 'RAM is not checked out. Scan a shelf or enter who gets it.');
    await s.found(record);
    assert.deepEqual(inside(), [['Disk', 1, false], ['RAM', 2, false]]);
    await s.move(list([row(ram)]));
    await s.lose(record);
    await s.writeOff(record);
    assert.deepEqual([inside(), s.counters(ram)], [[['Disk', 1, false]], { quantity: 7, checkedOut: 0, lost: 0 }]);
    await into(laptop.ref, [row(ram)]);
    // The laptop is in the tower and gets lost there
    await into(other.ref, [s.piece(laptop)]);
    await s.lose(nth(s, laptop.item, 0));
    assert.deepEqual(inside(), [['Disk', 1, false], ['RAM', 1, false]]);
    await s.move(list([s.piece(disk), row(ram)]));
    assert.deepEqual([inside(), held(s, laptop.item), s.read((db) => partsIn(db, other.ref)).map((p) => [p.name, p.lost])], [[], {}, [['Laptop', true]]]);
    assert.deepEqual(told(s, laptop.item), [[1, T, other.unit, 'lost']]);
});

installs('a list brings the laptop back with parts from it, in any order of its rows', async (s) => {
    const { ram, laptop, into } = s, disk = s.machine('Disk', 'D1');
    millers(s);
    for (const swap of [false, true]) {
        await into(laptop.ref, [row(ram), s.piece(disk)]);
        const lent = await s.book((c) => checkOut(c, { itemId: laptop.item, checkedOutBy: null, quantity: 1, notes: null, clientId: 4, unitId: laptop.unit }));
        const rows = [s.piece(laptop, lent.record.id), row(ram, 1, { recordId: nth(s, ram, -1) }), s.piece(disk)];
        await s.move(list(swap ? rows.reverse() : rows, { locationId: s.returns }));
        assert.deepEqual([laptop.item, ram, disk.item].map((item) => held(s, item)), Array(3).fill({ 'In check: Returns': 1 }));
        for (const item of [laptop.item, ram, disk.item]) await s.back(nth(s, item, -1));
    }
});
