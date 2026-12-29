// The answer "comes back" keeps the client it was given for (#11, InstalledForClientId, comesBack in stock/machines.ts and endAnswers in stock/move-install.ts): what is
// done later to a machine the part is no longer in, or to a client's machine as such, neither ends an answer nor brings one back.
import assert from 'node:assert/strict';
import { addClientMachine, changeClientMachine, deleteClientMachine } from '../src/stock/client-machines.ts';
import { deleteClient } from '../src/stock/clients.ts';
import { deleteItem } from '../src/stock/item-delete.ts';
import { comesBack, machineIndex, stays, whereIs, type MachineRef } from '../src/stock/machines.ts';
import type { ScanRow } from '../src/stock/move.ts';
import { checkIn, markFound, markLost } from '../src/stock/records.ts';
import { addSerial } from '../src/stock/unit-edit.ts';
import { writeOff } from '../src/stock/write-off.ts';
import { groupsOf, installs, type Fixture } from './machine-helpers.ts';
import { list, row } from './scan-helpers.ts';
import { sql } from './stock-helpers.ts';

const ADA = 4, BEA = 5, START = Date.UTC(2026, 11, 1, 8);
const on = (day: number) => ({ now: START + day * 86_400_000 });

/** Two clients, the switch on, and the steps of the cases; every step is a real booking on its own day. */
function steps(s: Fixture) {
    s.client(ADA, 'K-4', 'Ada', 'Miller');
    s.client(BEA, 'K-5', 'Bea', 'Berg');
    sql(s.file, "INSERT INTO AppSettings (Key, Value, UpdatedAt) VALUES ('module.machines.ask', 'true', '2026-01-01 00:00:00')");
    const unitOf = (ref: MachineRef) => ({ item: ref.id === s.laptop.unit ? s.laptop.item : s.other.item, unit: ref.id });
    let day = 0;
    const into = (ref: MachineRef, comes: boolean | null, ...scans: ScanRow[]) =>
        s.move(list(scans, { comesBack: comes, ...(ref.kind === 'own' ? { intoUnitId: ref.id } : { intoClientMachineId: ref.id }) }), on(++day));
    const machine = (id: number) => s.recordsOf(unitOf({ kind: 'own', id }).item).at(-1)!['Id'] as number;
    return {
        into, ram: s.ram, l1: s.laptop.ref, t1: s.other.ref, L1: s.piece(s.laptop), T1: s.piece(s.other),
        pc: async (client: number, number: string): Promise<MachineRef> => (await s.book((c) => addClientMachine(c, { clientId: client, name: 'PC', number }), on(++day))).ref,
        give: (ref: MachineRef, client: number, number: string) => s.book((c) => changeClientMachine(c, ref.id, { clientId: client, name: 'PC', number }), on(++day)),
        remove: (ref: MachineRef) => s.book((c) => deleteClientMachine(c, ref.id), on(++day)),
        lend: (scan: ScanRow, client: number) => s.move(list([scan], { to: `Client ${client}`, clientId: client }), on(++day)),
        home: (scan: ScanRow) => s.move(list([scan]), on(++day)),
        lose: (record: number) => s.book((c) => markLost(c, record, null), on(++day)),
        find: (record: number) => s.book((c) => markFound(c, record, null), on(++day)),
        /** Lost, written off, and there again under its old number */
        turnUp: async (ref: MachineRef, number: string): Promise<void> => {
            const id = machine(ref.id);
            await s.book((c) => markLost(c, id, null), on(++day));
            await s.book((c) => writeOff(c, id, null), on(++day));
            await s.book((c) => addSerial(c, { itemId: unitOf(ref).item, serialNumber: number, raise: true }), on(++day));
        },
        /** The record a piece is on now */
        record: (ref: MachineRef) => machine(ref.id),
        /** What the parts of an item are, by either way to ask where their machine is */
        are: (item = s.ram): string[] => {
            const each = groupsOf(s, item);
            return s.read((db) => {
                const index = machineIndex(db);
                return each.flatMap(({ machine: ref, records }) => records.map((r) => {
                    const at = whereIs(db, ref!);
                    assert.deepEqual(index(ref!), at);
                    return comesBack(r, at) ? 'back' : stays(r, at) ? 'stays' : 'in';
                }));
            }).sort();
        },
        /** The answer of each record of an item, and the client it was given for */
        kept: (item = s.ram): unknown[] => s.recordsOf(item).map((r) => [r['ComesBack'], r['InstalledForClientId']]),
        day: () => on(++day),
    };
}

installs("case 1: the machine it was in before is deleted, and the part is still expected back", async (s) => {
    const { into, pc, remove, are, l1, L1, ram } = steps(s), [first, second] = [await pc(ADA, 'PC-1'), await pc(ADA, 'PC-2')];
    await into(first, true, L1);
    await into(l1, true, row(ram));
    await into(second, true, L1);
    assert.deepEqual(are(), ['back']);
    await remove(first);
    assert.deepEqual(are(), ['back']);
});

installs('case 2: the loan of the machine it was in before is marked as lost and as found, and the part is expected back all the time', async (s) => {
    const { into, pc, lend, lose, find, record, are, l1, t1, L1, T1, ram } = steps(s), first = await pc(ADA, 'PC-1');
    await lend(L1, ADA);
    await into(l1, true, T1);
    await into(t1, true, row(ram));
    await into(first, true, T1);
    assert.deepEqual(are(), ['back']);
    await lose(record(l1));
    assert.deepEqual(are(), ['back']);
    await find(record(l1));
    assert.deepEqual(are(), ['back']);
    // Lost for good is no other thing
    await lose(record(l1));
    await s.book((c) => writeOff(c, record(l1), null));
    assert.deepEqual(are(), ['back']);
});

installs("case 3: what was said for one client is never expected from another one who gets the machine it was in", async (s) => {
    const { into, pc, give, are, kept, l1, L1, ram } = steps(s), [first, second] = [await pc(BEA, 'PC-1'), await pc(ADA, 'PC-2')];
    await into(first, true, L1);
    await into(l1, true, row(ram));
    await into(second, true, L1);
    assert.deepEqual(are(), ['stays']);
    await give(first, ADA, 'PC-1');
    assert.deepEqual(are(), ['stays']);
    assert.deepEqual(kept(), [[0, null]]);
});

for (const comes of [true, false]) installs(`a machine it was in before goes to another client or away, and nothing changes: said of the laptop: ${comes ? 'comes back' : 'stays'}`, async (s) => {
    const { into, pc, give, remove, lend, are, l1, L1, ram } = steps(s);
    const [hers, other, now] = [await pc(ADA, 'PC-1'), await pc(BEA, 'PC-2'), await pc(ADA, 'PC-3')], usb = s.drill('USB', 5);
    await lend(L1, ADA);
    await into(l1, true, row(ram));
    await into(hers, comes, L1);
    await into(now, comes, L1);
    await give(hers, BEA, 'PC-1');
    assert.deepEqual(are(), ['back'], 'it was with her then');
    // To the other client and back: that ends it for good
    await into(other, comes, L1);
    await into(l1, true, row(usb));
    await into(now, comes, L1);
    assert.deepEqual([are(), are(usb)], [['stays'], ['stays']]);
    await give(other, ADA, 'PC-2');
    assert.deepEqual([are(), are(usb)], [['stays'], ['stays']]);
    await remove(other);
    assert.deepEqual([are(), are(usb)], [['stays'], ['stays']]);
    await s.book((c) => deleteClient(c, BEA));
    assert.deepEqual([are(), are(usb)], [['stays'], ['stays']]);
});

installs('a machine with parts is given to another client: the answers go along at every depth, those that count, and back again', async (s) => {
    const { into, pc, give, lend, home, are, kept, l1, t1, L1, T1, ram } = steps(s), usb = s.drill('USB', 5), ssd = s.drill('SSD', 5), wrong = await pc(ADA, 'PC-1');
    // An answer from the loan before, one that says "stays", and three deep
    await lend(L1, ADA);
    await into(l1, true, row(ram));
    await into(l1, true, T1);
    await into(t1, true, row(usb));
    await into(wrong, true, L1);
    await into(wrong, false, row(ssd));
    const all = (): unknown[] => [are(), are(s.other.item), are(s.laptop.item), are(usb), are(ssd)], was = [['back'], ['back'], ['back'], ['back'], ['stays']];
    assert.deepEqual(all(), was);
    for (const client of [BEA, ADA, BEA]) {
        await give(wrong, client, 'PC-1');
        assert.deepEqual(all(), was);
        assert.deepEqual([kept(), kept(usb), kept(ssd)], [[[1, client]], [[1, client]], [[0, null]]]);
    }
    // Another name changes no record
    const before = JSON.stringify([ram, usb, ssd].map((item) => s.recordsOf(item)));
    await give(wrong, BEA, 'PC-9');
    assert.equal(JSON.stringify([ram, usb, ssd].map((item) => s.recordsOf(item))), before);
    await home(L1);
    assert.deepEqual([are(), are(usb)], [['in'], ['in']]);
});

for (const comes of [true, false]) installs(`an answer that is over does not come back when the machine is given to its client: said of the laptop: ${comes ? 'comes back' : 'stays'}`, async (s) => {
    const { into, pc, give, are, l1, L1, ram } = steps(s), [first, second] = [await pc(ADA, 'PC-1'), await pc(BEA, 'PC-2')];
    await into(first, true, L1);
    await into(l1, true, row(ram));
    await into(second, comes, L1);
    assert.deepEqual(are(), ['stays']);
    await give(second, ADA, 'PC-2');
    assert.deepEqual([are(), are(s.laptop.item)], [['stays'], [comes ? 'back' : 'stays']]);
});

installs('an answer that is over since the machine went into a lost one does not come back when the outer machine is given to its client', async (s) => {
    const { into, pc, give, lose, find, are, l1, t1, L1, T1, ram } = steps(s), [first, second] = [await pc(ADA, 'PC-1'), await pc(BEA, 'PC-2')];
    const box = s.machine('Box', 'B1');
    await into(second, true, s.piece(box));
    await into(box.ref, true, T1);
    await into(first, true, L1);
    await into(l1, true, row(ram));
    const lost = Number(s.recordsOf(box.item).at(-1)!['Id']);
    await lose(lost);
    await into(t1, null, L1);
    await find(lost);
    assert.deepEqual(are(), ['stays']);
    await give(second, ADA, 'PC-2');
    assert.deepEqual([are(), are(s.other.item)], [['stays'], ['back']]);
});

installs('a lost part goes along too: found again it is expected back from the client who has the machine now', async (s) => {
    const { into, pc, give, lose, find, are, ram } = steps(s), first = await pc(ADA, 'PC-1');
    await into(first, true, row(ram));
    const [{ Id: part }] = s.recordsOf(ram) as [{ Id: number }];
    await lose(part);
    await give(first, BEA, 'PC-1');
    await find(part);
    assert.deepEqual(are(), ['back']);
});

installs('a check, a loan to a name or a day on the shelf between two machines of the client ends it', async (s) => {
    const { into, pc, home, are, day, l1, L1, ram } = steps(s), first = await pc(ADA, 'PC-1');
    let old = 0;
    for (const away of [() => s.move(list([L1], { locationId: s.returns }), day()), () => home(L1), async () => { await home(L1); await s.move(list([L1], { to: 'Sam' }), day()); }]) {
        await into(first, true, L1);
        await into(l1, true, row(ram, 1, { recordId: 0 }));
        assert.deepEqual(are(), ['back', ...Array<string>(old++).fill('stays')]);
        await away();
        assert.deepEqual(new Set(are()), new Set(['in']));
        await into(first, true, L1);
        assert.deepEqual(new Set(are()), new Set(['stays']));
        await home(L1);
    }
});

installs('the item of the machine around is deleted, or that machine came home with everything in it', async (s) => {
    const { into, pc, lend, home, are, l1, t1, L1, T1, ram } = steps(s), first = await pc(ADA, 'PC-1');
    // At home the tower goes in, so no client is known of it; then both are with Ada
    await into(l1, null, T1);
    await lend(L1, ADA);
    await into(t1, true, row(ram));
    await into(first, true, T1);
    await home(L1);
    assert.deepEqual(are(), ['back']);
    await s.book((c) => deleteItem(c, s.laptop.item));
    assert.deepEqual(are(), ['back']);
});

installs('the client of the first loan is deleted after the machine was given to another one: the answer that went along still counts', async (s) => {
    const { into, pc, give, are, lend, l1, L1, ram, day } = steps(s), first = await pc(ADA, 'PC-1');
    await lend(L1, ADA);
    await into(l1, true, row(ram));
    await into(first, true, L1);
    await give(first, BEA, 'PC-1');
    await s.book((c) => deleteClient(c, ADA), day());
    assert.deepEqual(are(), ['back']);
});

installs('straight into a machine that somebody has who is no client: that ends it, also when it comes to the client again', async (s) => {
    const { into, pc, are, l1, t1, L1, T1, ram, day } = steps(s), first = await pc(ADA, 'PC-1');
    await s.move(list([T1], { to: 'Sam' }), day());
    await into(first, true, L1);
    await into(l1, true, row(ram));
    await into(t1, null, L1);
    assert.deepEqual(are(), ['in']);
    await into(first, true, L1);
    assert.deepEqual(are(), ['stays']);
});

installs('at home with the machine around it: that ends it, though the part and its machine were never booked', async (s) => {
    const { into, pc, lend, home, are, l1, t1, L1, T1, ram } = steps(s), first = await pc(ADA, 'PC-1');
    await lend(L1, ADA);
    await into(l1, true, T1);
    await into(t1, true, row(ram));
    await home(L1);
    assert.deepEqual(are(), ['in']);
    await into(first, true, T1);
    assert.deepEqual(are(), ['stays']);
});

installs('the client is written down with every answer that parts come back, and a part split off keeps it', async (s) => {
    const { into, pc, lend, kept, l1, L1, ram } = steps(s), first = await pc(BEA, 'PC-1'), paste = s.consumable('Paste', 5);
    await into(l1, null, row(ram, 2));
    await lend(L1, ADA);
    await into(l1, true, row(ram, 2), row(paste));
    await into(first, false, row(ram, 2));
    assert.deepEqual(kept(), [[null, null], [1, ADA], [0, null]]);
    const back = Number(s.recordsOf(ram)[1]!['Id']);
    await s.move(list([row(ram, 1, { recordId: back })]));
    assert.deepEqual(kept(), [[null, null], [1, ADA], [0, null], [1, ADA]]);
    assert.deepEqual([kept(s.laptop.item), s.records(paste)], [[[null, null]], []]);
});

installs('without a client, as an older release leaves an answer: only the time decides, until it goes along or its machine goes to another client', async (s) => {
    const { into, pc, give, are, kept, l1, L1, ram } = steps(s), [first, second, other] = [await pc(ADA, 'PC-1'), await pc(ADA, 'PC-2'), await pc(BEA, 'PC-3')];
    const forget = (): void => sql(s.file, 'UPDATE CheckoutRecords SET InstalledForClientId = NULL');
    await into(first, true, L1);
    await into(l1, true, row(ram));
    forget();
    await into(second, true, L1);
    assert.deepEqual([are(), kept()], [['back'], [[1, null]]]);
    await give(second, BEA, 'PC-2');
    assert.deepEqual([are(), kept()], [['back'], [[1, BEA]]]);
    await give(second, ADA, 'PC-2');
    forget();
    await into(other, true, L1);
    assert.deepEqual([are(), kept()], [['stays'], [[0, null]]]);
});

installs("a machine that is lost in a client's machine given to another client: found again, what it has inside is expected back as before", async (s) => {
    const { into, pc, give, lose, find, record, are, kept, l1, t1, L1, T1, ram } = steps(s), [first, other] = [await pc(ADA, 'PC-1'), await pc(BEA, 'PC-2')], usb = s.drill('USB', 5);
    // The answer for the USB is over before
    await into(other, true, T1);
    await into(t1, true, row(usb));
    await into(first, true, L1);
    await into(l1, true, T1);
    await into(t1, true, row(ram));
    await lose(record(l1));
    assert.deepEqual([are(), are(usb)], [['in'], ['in']]);
    await give(first, BEA, 'PC-1');
    await find(record(l1));
    assert.deepEqual([are(), are(s.other.item), are(s.laptop.item), are(usb)], [['back'], ['back'], ['back'], ['stays']]);
    assert.deepEqual([kept(), kept(usb)], [[[1, BEA]], [[0, null]]]);
});

installs('a machine that was written off and turned up again: a day on the shelf after that still ends an answer', async (s) => {
    const { into, pc, lend, home, turnUp, are, l1, L1, ram } = steps(s), first = await pc(ADA, 'PC-1');
    await lend(L1, ADA);
    await turnUp(l1, 'L1');
    await lend(L1, ADA);
    await into(l1, true, row(ram));
    assert.deepEqual(are(), ['back']);
    await home(L1);
    assert.deepEqual(are(), ['in']);
    await into(first, true, L1);
    assert.deepEqual(are(), ['stays']);
});

installs('out of a machine while that one is lost, into one of the same client: still expected back; also when the lost one is written off', async (s) => {
    const { into, pc, lend, lose, record, are, l1, t1, L1, T1, ram } = steps(s), first = await pc(ADA, 'PC-1');
    await lend(L1, ADA);
    await into(l1, true, T1);
    await into(t1, true, row(ram));
    await lose(record(l1));
    await into(first, true, T1);
    assert.deepEqual(are(), ['back']);
    await s.book((c) => writeOff(c, record(l1), null));
    assert.deepEqual(are(), ['back']);
});

installs('out of a machine while that one is lost, into one of another client: that ends it, also when that machine is given to the first one', async (s) => {
    const { into, pc, give, lend, lose, record, are, l1, t1, L1, T1, ram } = steps(s), [first, other] = [await pc(ADA, 'PC-1'), await pc(BEA, 'PC-2')];
    await lend(L1, ADA);
    await into(l1, true, T1);
    await into(t1, true, row(ram));
    await lose(record(l1));
    await into(other, true, T1);
    assert.deepEqual(are(), ['stays']);
    await give(other, ADA, 'PC-2');
    assert.deepEqual(are(), ['stays']);
    await into(first, true, T1);
    assert.deepEqual(are(), ['stays']);
});

for (const client of [BEA, null]) installs(`found again with ${client === null ? 'somebody who is no client' : 'another client'}, together with a machine that went into it meanwhile: that ends it too`, async (s) => {
    const { into, pc, lose, find, are, l1, t1, L1, T1, ram, day } = steps(s), first = await pc(ADA, 'PC-1'), box = s.machine('Box', 'B1');
    await s.move(list([s.piece(box)], { to: 'x', clientId: client }), day());
    await into(box.ref, client === null ? null : true, L1);
    await into(first, true, T1);
    await into(t1, true, row(ram));
    const lost = Number(s.recordsOf(box.item).at(-1)!['Id']);
    await lose(lost);
    await into(l1, null, T1);
    assert.deepEqual(are(), ['in']);
    await find(lost);
    assert.deepEqual(are(), [client === null ? 'in' : 'stays']);
    await into(first, true, T1);
    assert.deepEqual(are(), ['stays']);
});

for (const how of ['straight from the client', 'with that machine around it'] as const) installs(`at home in another machine, ${how}: the item of that one is deleted, and the answer stays over`, async (s) => {
    const { into, pc, lend, home, are, kept, l1, t1, L1, T1, ram } = steps(s), first = await pc(ADA, 'PC-1'), usb = s.drill('USB', 5);
    if (how === 'straight from the client') {
        await lend(T1, ADA);
        await into(t1, true, row(ram));
        await into(l1, null, T1);
    } else {
        await lend(L1, ADA);
        await into(l1, true, T1);
        await into(t1, true, row(ram));
        await home(L1);
    }
    assert.deepEqual(are(), ['in']);
    await into(first, true, T1);
    await into(t1, true, row(usb));
    assert.deepEqual([are(), are(usb)], [['stays'], ['back']]);
    await s.book((c) => deleteItem(c, s.laptop.item));
    assert.deepEqual([are(), are(usb)], [['stays'], ['back']]);
    assert.deepEqual([kept(), kept(usb)], [[[0, null]], [[1, ADA]]]);
});

for (const numbered of [false, true]) for (const named of [false, true]) for (const machineFirst of [false, true])
    installs(`a machine and a part out of it in one list to another client: ${machineFirst ? 'the machine' : 'the part'} first${named ? ', its record named' : ''}${numbered ? ', an item with serial numbers' : ''}`, async (s) => {
        const { into, pc, are, kept, l1, L1 } = steps(s), [first, other] = [await pc(ADA, 'PC-1'), await pc(BEA, 'PC-2')], ssd = s.drill('SSD', numbered ? 4 : 3);
        if (numbered) s.add(ssd, 'S1');
        await into(first, true, L1);
        await into(l1, true, row(ssd, 3));
        const part = row(ssd, 2, named || numbered ? { recordId: Number(s.recordsOf(ssd)[0]!['Id']) } : {});
        await into(other, true, ...(machineFirst ? [L1, part] : [part, L1]));
        assert.deepEqual(are(ssd), ['back', 'stays']);
        assert.deepEqual(kept(ssd).toSorted().map(String), ['0,', `1,${ADA}`, `1,${BEA}`]);
    });

installs('any order of moves, loans, losses, gifts and deletions says of each part what following it step by step says', async (s) => {
    const { into, pc, give, remove, lend, home, lose, find, record, l1, t1, L1, T1, ram } = steps(s);
    // A fixed seed
    let seed = 74;
    const pick = (n: number): number => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return (seed >>> 16) % n; };
    const scans = new Map([[l1.id, L1], [t1.id, T1]]), pcs = new Map<number, { ref: MachineRef; client: number; number: string }>();
    // Where each of the two is: at home, with a client, in the other one or in a client's machine
    type At = ({ in: MachineRef } | { client: number }) & { lost?: true } | null;
    const places = new Map<number, At>([[l1.id, null], [t1.id, null]]);
    const clientOf = (ref: MachineRef): number | null | 'lost' => {
        if (ref.kind === 'client') return pcs.get(ref.id)!.client;
        const at = places.get(ref.id)!;
        return at === null ? null : at.lost === true ? 'lost' : 'in' in at ? clientOf(at.in) : at.client;
    };
    const parts: { record: number; ref: MachineRef; client: number; over: boolean }[] = [], seen = new Set<string>();
    let pcNumber = 0;
    const count = { back: 0, not: 0, gifts: 0, nested: 0 };
    for (let step = 0; step < 600; step++) {
        const own = pick(2) === 0 ? l1 : t1, other = own === l1 ? t1 : l1, at = places.get(own.id)!, client = pick(2) === 0 ? ADA : BEA;
        const all = [...pcs.values()], chosen = all[pick(Math.max(1, all.length))], lost = clientOf(own) === 'lost';
        const inside = (ref: MachineRef, around: MachineRef): boolean => {
            if (ref.kind === around.kind && ref.id === around.id) return true;
            const there = ref.kind === 'own' ? places.get(ref.id)! : null;
            return there !== null && 'in' in there && inside(there.in, around);
        };
        const empty = (ref: MachineRef): boolean => !parts.some((p) => p.ref.kind === ref.kind && p.ref.id === ref.id) && ![...places.values()].some((p) => p !== null && 'in' in p && p.in.kind === ref.kind && p.in.id === ref.id);
        let given: MachineRef | null = null;
        const kind = pick(9);
        if (kind === 0 && all.length < 4) {
            const number = `N-${++pcNumber}`, ref = await pc(client, number);
            pcs.set(ref.id, { ref, client, number });
        } else if (kind === 1 && at === null) {
            await lend(scans.get(own.id)!, client);
            places.set(own.id, { client });
        } else if (kind === 2 && at !== null && !('lost' in at)) {
            await home(scans.get(own.id)!);
            places.set(own.id, null);
        } else if (kind <= 4 && chosen !== undefined && !(at !== null && 'lost' in at) && !(at !== null && 'in' in at && at.in === chosen.ref)) {
            await into(chosen.ref, true, scans.get(own.id)!);
            places.set(own.id, { in: chosen.ref });
        } else if (kind === 5 && !(at !== null && ('lost' in at || 'in' in at)) && !inside(other, own) && !(places.get(other.id) !== null && 'lost' in places.get(other.id)!)) {
            await into(other, true, scans.get(own.id)!);
            places.set(own.id, { in: other });
        } else if (kind === 6 && at !== null) {
            await (at.lost === true ? find : lose)(record(own));
            const { lost: was, ...there } = at;
            places.set(own.id, was === true ? there : { ...there, lost: true });
            if ('in' in there) count.nested++;
        } else if (kind === 7 && chosen !== undefined) {
            if (empty(chosen.ref)) { await remove(chosen.ref); pcs.delete(chosen.ref.id); } else {
                await give(chosen.ref, client, chosen.number);
                if (client !== chosen.client) { given = chosen.ref; count.gifts++; }
                chosen.client = client;
            }
        } else if (kind === 8 && typeof clientOf(own) === 'number' && !lost && parts.length < 8) {
            await into(own, true, row(ram, 1, { recordId: 0 }));
            parts.push({ record: Number(s.recordsOf(ram).at(-1)!['Id']), ref: own, client: clientOf(own) as number, over: false });
        } else continue;
        // Now and then the parts begin anew
        if (parts.length === 8 && pick(6) === 0) for (const { record: id } of parts.splice(0)) await s.book((c) => checkIn(c, id, null));
        s.read((db) => {
            const where = machineIndex(db), stored = new Map(s.recordsOf(ram).map((r) => [Number(r['Id']), r]));
            for (const part of parts) {
                const now = clientOf(part.ref);
                if (given !== null && !part.over && inside(part.ref, given)) part.client = pcs.get(given.id)!.client;
                if (now !== 'lost' && now !== part.client) part.over = true;
                const r = stored.get(part.record)!, place = where(part.ref), back = !part.over && now === part.client;
                const said = comesBack({ comesBack: r['ComesBack'] === 1, checkedOutAt: String(r['CheckedOutAt']), installedFor: r['InstalledForClientId'] as number | null }, place);
                assert.equal(said, back, `step ${step}, part ${part.record}`);
                count[back ? 'back' : 'not']++;
                seen.add(`${part.record} ${back}`);
            }
        });
    }
    assert.ok(count.back > 100 && count.not > 100 && count.gifts > 10 && count.nested > 10 && seen.size > 15, JSON.stringify(count));
});
