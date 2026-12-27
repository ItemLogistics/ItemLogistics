// "Stays there" or "Comes back" (#11, stock/move-install.ts and comesBack in stock/machines.ts): when a list of parts needs the answer,
// what is stored of it, and for how long it counts: only while the machine is with that client, in the loan it was given in. Then what
// the answers say of it, and that parts with another answer in the same machine are told apart when they come out.
import assert from 'node:assert/strict';
import { toJson, type Json } from '../src/lib/dotnet-json.ts';
import { Question } from '../src/stock/change.ts';
import { scanned } from '../src/stock/list.ts';
import { clientMachinesStatus } from '../src/stock/machine-status.ts';
import { comesBack, machineIndex, partsIn, stays, whereIs, type MachineRef } from '../src/stock/machines.ts';
import { AnswerMissing } from '../src/stock/move-install.ts';
import type { ScanRow } from '../src/stock/move.ts';
import { itemStatus } from '../src/stock/status.ts';
import { addSerial, numberMachine } from '../src/stock/unit-edit.ts';
import { itemUnits } from '../src/stock/unit-status.ts';
import { groupsOf, installs, told, type Fixture } from './machine-helpers.ts';
import { list, row } from './scan-helpers.ts';
import { sql } from './stock-helpers.ts';

const QUESTION = 'Do the parts stay there or come back?';
const plain = (value: Json): any => JSON.parse(toJson(value, 'relaxed'));
const ask = (s: Fixture, value: string | null = 'true'): void => sql(s.file, "INSERT INTO AppSettings (Key, Value, UpdatedAt) VALUES ('module.machines.ask', ?, '2026-01-01 00:00:00') ON CONFLICT (Key) DO UPDATE SET Value = excluded.Value", value);
const into = (ref: MachineRef, comes: boolean | null, scans: Parameters<typeof list>[0]) =>
    list(scans, { comesBack: comes, ...(ref.kind === 'own' ? { intoUnitId: ref.id } : { intoClientMachineId: ref.id }) });
/** What was stored of each part of an item */
const stored = (s: Fixture, item: number): unknown[] => s.recordsOf(item).map((r) => r['ComesBack']);
/** What each open part of an item is now: "back", "stays" or "in" */
const now = (s: Fixture, item: number): string[] => s.read((db) => groupsOf(s, item).flatMap((g) => g.records.map((r) => {
    const at = whereIs(db, g.machine!);
    return comesBack(r, at) ? 'back' : stays(r, at) ? 'stays' : 'in';
})));
const status = (s: Fixture, item: number, unit?: number): any => plain(s.read((db) => itemStatus(db, item, 'number', unit)));
const both = (s: Fixture): void => { s.client(4, 'K-4', 'Ada', 'Miller'); s.client(5, 'K-5', 'Bea', 'Berg'); };

installs('every switch, target and answer: asked only with the switch on and the machine with a client, and only then stored', async (s) => {
    both(s);
    const pc = s.clientMachine(4, 'Office PC', 'PC-1'), house = s.machine('House', 'H1'), named = s.machine('Named', 'N1'), lent = s.machine('Lent', 'E1'), nested = s.machine('Nested', 'E2');
    s.lend(named.item, named.unit, 'Kim');
    s.lend(lent.item, lent.unit, 'Ada Miller', 4);
    s.install(nested.item, lent.ref, { unit: nested.unit });
    const targets: [string, MachineRef, boolean][] = [['a client\'s machine', pc, true], ['in the house', house.ref, false], ['with a plain name', named.ref, false],
        ['lent to a client', lent.ref, true], ['inside one that is lent to a client', nested.ref, true]];
    let n = 0;
    for (const on of ['true', null, 'false']) {
        ask(s, on);
        for (const [what, ref, client] of targets) for (const comes of [null, false, true]) {
            const part = s.drill(`Part ${++n}`, 2), said = `${what}, switch ${on}, answer ${comes}`;
            const book = () => s.move(into(ref, comes, [row(part)]));
            if (on === 'true' && client && comes === null) {
                await assert.rejects(book, (e: Error & { row?: number }) => e instanceof AnswerMissing && e.message === QUESTION && e.row === undefined, said);
                assert.deepEqual([s.records(part), s.counters(part).checkedOut], [[], 0], said);
                continue;
            }
            await book();
            const asked = on === 'true' && client;
            assert.deepEqual(stored(s, part), [asked ? Number(comes) : null], said);
            assert.deepEqual(now(s, part), [!client ? 'in' : asked && comes ? 'back' : 'stays'], said);
        }
    }
});

installs('what is used up needs no answer; one part beside it does, and then nothing of the list is booked', async (s) => {
    both(s);
    ask(s);
    const pc = s.clientMachine(4, 'Office PC', 'PC-1'), paste = s.consumable('Paste', 5);
    await s.move(into(pc, null, [row(paste)]));
    await assert.rejects(s.move(into(pc, null, [row(paste), row(s.ram)])), { message: QUESTION });
    assert.deepEqual([s.counters(paste).quantity, s.records(s.ram)], [4, []]);
    await s.move(into(pc, true, [row(paste), row(s.ram, 2)]));
    assert.deepEqual([s.counters(paste).quantity, stored(s, s.ram)], [3, [1]]);
    assert.match(String(s.logs().at(-1)!['Details']), /installed in 'Office PC/);
});

installs('it counts for one loan: at home, and with the next client, the part is simply installed', async (s) => {
    both(s);
    ask(s);
    const { laptop, ram } = s, minute = 60_000, start = Date.UTC(2026, 11, 20, 8);
    const lend = (client: number, at: number) => s.move(list([row(laptop.item, 1, { unitId: laptop.unit })], { to: `Client ${client}`, clientId: client }), { now: start + at * minute });
    await s.move(list([row(ram)], { intoUnitId: laptop.unit }), { now: start });
    await lend(4, 1);
    await s.move(into(laptop.ref, true, [row(ram, 2)]), { now: start + 2 * minute });
    assert.deepEqual(now(s, ram).sort(), ['back', 'stays'], 'what went out with it belongs to the machine');
    const record = Number(s.recordsOf(laptop.item).at(-1)!['Id']);
    await s.back(record);
    assert.deepEqual(now(s, ram), ['in', 'in']);
    await lend(5, 60 * 24);
    assert.deepEqual(now(s, ram), ['stays', 'stays']);
    assert.deepEqual(stored(s, ram), [null, 1], 'and nothing of the record changed');
    // Turning the switch off keeps what is there
    await s.move(into(laptop.ref, true, [row(ram)]), { now: start + (60 * 24 + 5) * minute });
    ask(s, null);
    assert.deepEqual(now(s, ram).sort(), ['back', 'stays', 'stays']);
});

installs("a machine with parts that goes into another client's machine takes no old answer with it", async (s) => {
    both(s);
    ask(s);
    const pc = s.clientMachine(4, 'Office PC', 'PC-1'), other = s.clientMachine(5, 'Branch PC', 'PC-2'), { laptop: adapter, ram } = s, start = Date.UTC(2026, 11, 20, 8);
    const at = (minutes: number) => ({ now: start + minutes * 60_000 });
    await s.move(into(pc, false, [s.piece(adapter)]), at(0));
    await s.move(into(adapter.ref, true, [row(ram)]), at(1));
    assert.deepEqual(now(s, ram), ['back']);
    await s.move(into(other, false, [s.piece(adapter)]), at(2));
    assert.deepEqual([now(s, ram), now(s, adapter.item)], [['stays'], ['stays']]);
    await s.move(into(adapter.ref, true, [row(ram, 1, { recordId: 0 })]), at(3));
    assert.deepEqual(now(s, ram).sort(), ['back', 'stays']);
});

installs('two answers for one item in one machine: only the ones that are named come out, and leave the list', async (s) => {
    both(s);
    ask(s);
    const pc = s.clientMachine(4, 'Office PC', 'PC-1'), { ram } = s;
    await s.move(into(pc, false, [row(ram, 3)]));
    await s.move(into(pc, true, [row(ram, 2)]));
    const parts = () => s.read((db) => partsIn(db, pc).map((p) => [p.quantity, p.comesBack]));
    assert.deepEqual([parts(), groupsOf(s, ram).map((g) => [g.quantity, g.stays]).sort()], [[[3, false], [2, true]], [[2, false], [3, true]]]);
    const back = Number(s.recordsOf(ram)[1]!['Id']);
    await s.move(list([row(ram, 1, { recordId: back })]));
    assert.deepEqual([parts(), told(s, ram).map((r: any) => [r[0], r[3]])], [[[3, false], [1, true]], [[3, 'open'], [1, 'open'], [1, 'closed']]]);
    await s.move(list([row(ram, 1, { recordId: back })]));
    assert.deepEqual(parts(), [[3, false]]);
    assert.deepEqual(status(s, ram).activeCheckouts.map((r: any) => [r.quantity, r.installed.stays, r.installed.comesBack]), [[3, true, undefined]]);
});

installs('what the answers say: asks on a machine that needs it, comesBack on a part and in the list of a machine; else neither word', async (s) => {
    both(s);
    const pc = s.clientMachine(4, 'Office PC', 'PC-1'), { laptop, ram } = s, disk = s.machine('Disk', 'D1');
    s.lend(laptop.item, laptop.unit, 'Ada Miller', 4);
    const scan = (code: string) => plain(s.read((db) => scanned(db, code, true)));
    const all = () => ({ scan: scan('PC-1').machines[0], theirs: plain(s.read((db) => clientMachinesStatus(db, 4))), piece: status(s, laptop.item, laptop.unit).unit,
        listed: plain(s.read((db) => itemUnits(db, laptop.item))).pieces[0], house: status(s, disk.item, disk.unit).unit });
    const off = JSON.stringify(all());
    assert.ok(!off.includes('asks') && !off.includes('comesBack'));
    ask(s);
    const on = all();
    assert.deepEqual([on.scan.asks, on.piece.asks, on.listed.asks, on.house.asks], [true, true, true, undefined]);
    assert.equal(JSON.stringify(on).replaceAll(',"asks":true', ''), off, 'and nothing else is new');
    await s.move(into(pc, true, [row(ram, 2), s.piece(disk)]));
    await s.move(into(pc, false, [row(ram)]));
    const inside = scan('PC-1').machines[0];
    assert.equal(inside.parts, 4);
    assert.deepEqual(plain(s.read((db) => clientMachinesStatus(db, 4))).client[0].inside.map((p: any) => [p.name, p.quantity, p.comesBack]), [['Disk', 1, true], ['RAM', 1, undefined], ['RAM', 2, true]]);
    const records = status(s, ram).activeCheckouts;
    assert.deepEqual(records.map((r: any) => [r.quantity, r.installed.stays, r.installed.comesBack]).sort(), [[1, true, undefined], [2, false, true]]);
    // Lost it is not expected any more
    await s.lose(records.find((r: any) => r.quantity === 2).id);
    const after = status(s, ram);
    assert.deepEqual([after.lostCheckouts[0].installed.comesBack, s.read((db) => partsIn(db, pc).filter((p) => p.lost).map((p) => p.comesBack))], [undefined, [false]]);
    // With the module off nothing asks, and what is known is still said
    sql(s.file, "UPDATE AppSettings SET Value = 'false' WHERE Key = 'module.machines.enabled'");
    const quiet = all();
    assert.ok(!JSON.stringify(quiet).includes('asks'));
    assert.equal(status(s, disk.item, disk.unit).unit.record.installed.comesBack, true);
});

const DAY = 86_400_000, START = Date.UTC(2026, 11, 1, 8);
const on = (day: number) => ({ now: START + day * DAY });

installs('it still counts after the filled machine went from one machine of a client into another of theirs; a break or another client ends it', async (s) => {
    both(s);
    ask(s);
    const pc = s.clientMachine(4, 'Office PC', 'PC-1'), second = s.clientMachine(4, 'Second PC', 'PC-2'), other = s.clientMachine(5, 'Branch PC', 'PC-3');
    const { laptop, other: tower, ram } = s, usb = s.drill('USB', 5);
    const into_ = (ref: MachineRef, day: number, ...scans: ScanRow[]) => s.move(into(ref, true, scans), on(day));
    /** What the parts are, by either way to ask where their machine is */
    const are = (): string[][] => [ram, usb].map((item) => {
        const index = s.read((db) => { const where = machineIndex(db); return groupsOf(s, item).map((g) => where(g.machine!)); }), one = s.read((db) => groupsOf(s, item).map((g) => whereIs(db, g.machine!)));
        assert.deepEqual(index, one);
        return now(s, item).sort();
    });
    // On loan to Ada from day 1, with a part that comes back, and with a tower in it from day 3, which has one too
    await s.move(list([row(laptop.item, 1, { unitId: laptop.unit })], { to: 'Ada Miller', clientId: 4 }), on(1));
    await into_(laptop.ref, 2, row(ram));
    await into_(laptop.ref, 3, s.piece(tower));
    await into_(tower.ref, 4, row(usb));
    // The loan ends in her own PC, the laptop goes on into the second one, and the tower out of it into the first
    await into_(pc, 5, s.piece(laptop));
    assert.deepEqual(are(), [['back'], ['back']]);
    await into_(second, 6, s.piece(laptop));
    assert.deepEqual(are(), [['back'], ['back']]);
    await into_(pc, 7, s.piece(tower));
    assert.deepEqual(are(), [['back'], ['back']]);
    const since = (ref: MachineRef) => s.read((db) => whereIs(db, ref).since);
    assert.deepEqual([since(laptop.ref), since(tower.ref), since(pc)], ['2026-12-02 08:00:00', '2026-12-04 08:00:00', null], 'the loan began on the 2nd, the tower came to her on the 4th');
    // Another client's machine ends it for the laptop, also when it comes to Ada again; and a day on the shelf for the tower
    await into_(other, 8, s.piece(laptop));
    assert.deepEqual(are(), [['stays'], ['back']]);
    await into_(pc, 9, s.piece(laptop));
    assert.deepEqual(are(), [['stays'], ['back']]);
    await s.move(list([s.piece(tower)]), on(10));
    assert.deepEqual(are(), [['stays'], ['in']]);
    await into_(second, 11, s.piece(tower));
    assert.deepEqual(are(), [['stays'], ['stays']]);
});

installs('a part is not expected back when it was in the filled machine before that came to the client, however it goes on there', async (s) => {
    both(s);
    ask(s);
    const { laptop: outer, other: inner, ram } = s, pc = s.clientMachine(4, 'Office PC', 'PC-1');
    const lend = (client: number, day: number) => s.move(list([row(outer.item, 1, { unitId: outer.unit })], { to: `Client ${client}`, clientId: client }), on(day));
    await s.move(into(outer.ref, null, [s.piece(inner)]), on(0));
    await lend(5, 1);
    await s.move(into(inner.ref, true, [row(ram)]), on(2));
    assert.deepEqual(now(s, ram), ['back']);
    await s.back(Number(s.recordsOf(outer.item).at(-1)!['Id']));
    await lend(4, 60);
    assert.deepEqual(now(s, ram), ['stays']);
    await s.move(into(pc, false, [s.piece(inner)]), on(61));
    assert.deepEqual([now(s, ram), s.read((db) => whereIs(db, inner.ref).since)], [['stays'], '2027-01-30 08:00:00'], 'with Ada since the loan of the outer one');
});

installs('a piece that is one of two groups in the machine the list goes into is in there already: nothing is asked or booked', async (s) => {
    both(s);
    ask(s);
    const pc = s.clientMachine(4, 'Office PC', 'PC-1');
    for (const second of [true, false]) {
        const name = `Fan ${second}`, fan = s.drill(name, 3), number = (serial: string) => s.add(fan, serial, { CreatedAt: '2026-12-03 08:00:00' });
        await s.move(into(pc, false, [row(fan)]), on(0));
        await s.move(into(pc, second, [row(fan)]), on(1));
        const c1 = number(`${name} C1`), c2 = number(`${name} C2`), what = `${name} (S/N ${name} C1)`;
        // C2 was away and is back, so it is the one on the shelf, and C1 is one of the two
        await s.move(list([row(fan, 1, { unitId: c2, recordId: 0 })], { to: 'Kim' }), on(3));
        await s.move(list([row(fan, 1, { unitId: c2 })]), on(4));
        assert.deepEqual(s.canBe(c1).there, false);
        for (const comes of [true, false]) await s.refuses(() => s.move(into(pc, comes, [row(fan, 1, { unitId: c1 })]), on(5)), `${what} is already installed in Office PC (S/N PC-1).`);
        await s.refuses(() => s.move(list([row(fan, 1, { unitId: c1 })], { to: 'Kim' }), on(5)), `S/N ${name} C1 is installed in Office PC (S/N PC-1). Take it out first.`);
        // Anywhere else the two are not the same, and one that stays is never taken unasked
        const asks = `Some pieces of ${name} are out without a serial number. Choose where S/N ${name} C1 was.`;
        for (const more of [{}, { intoUnitId: s.laptop.unit }, { locationId: s.returns }]) await s.refuses(() => s.move(list([row(fan, 1, { unitId: c1 })], more), on(5)), asks);
    }
});

installs('where the piece is that gets a number: of two groups in one machine the choices say which one comes back', async (s) => {
    both(s);
    ask(s);
    const pc = s.clientMachine(4, 'Office PC', 'PC-1'), dock = s.drill('Dock', 4), PC = 'Office PC (S/N PC-1)';
    await s.move(into(pc, false, [row(dock, 2)]), on(0));
    await s.move(into(pc, true, [row(dock)]), on(1));
    const [stay, back] = s.recordsOf(dock).map((r) => Number(r['Id'])) as [number, number];
    await assert.rejects(s.book((c) => numberMachine(c, { itemId: dock, number: 'D9' }), on(2)), (e: unknown) => {
        assert.deepEqual((e as Question).choices, [{ recordId: 0, holder: 'Shelf A', quantity: 1 }, { recordId: stay, holder: PC, quantity: 2 }, { recordId: back, holder: PC, quantity: 1, comesBack: true }]);
        return e instanceof Question;
    });
    const { outWithout } = await s.book((c) => addSerial(c, { itemId: dock, serialNumber: 'D9' }), on(2));
    assert.deepEqual(outWithout.map((r) => [r.recordId, r.comesBack]), [[stay, undefined], [back, true]]);
});

installs('asks beside every piece of an item: by where each one is, without a look at each of them', async (s) => {
    both(s);
    ask(s);
    const pc = s.clientMachine(4, 'Office PC', 'PC-1'), disk = s.drill('Disk', 30), units: Record<string, number> = {};
    const add = (name: string): number => (units[name] = s.add(disk, name));
    add('A free');
    s.lend(disk, add('B Ada'), 'Ada Miller', 4);
    s.lend(disk, add('C Sam'), 'Sam');
    s.install(disk, pc, { unit: add('D at Ada') });
    s.install(disk, s.laptop.ref, { unit: add('E house') });
    s.install(disk, { kind: 'own', id: units['B Ada']! }, { unit: add('F in B') });
    s.install(disk, { kind: 'own', id: units['F in B']! }, { unit: add('G in F') });
    await s.lose(s.lend(disk, add('H lost'), 'Bea Berg', 5));
    await s.move(list([row(disk, 1, { unitId: add('I check') })], { locationId: s.returns }));
    const pieces = () => plain(s.read((db) => itemUnits(db, disk))).pieces;
    assert.deepEqual(pieces().filter((p: any) => p.asks).map((p: any) => p.serialNumber), ['B Ada', 'D at Ada', 'F in B', 'G in F']);
    for (const piece of pieces()) assert.equal(status(s, disk, piece.id).unit.asks, piece.asks, piece.serialNumber);
    // How many statements it takes does not depend on how many pieces there are
    const statements = (): number => s.read((db) => {
        let n = 0;
        const prepare = db.prepare.bind(db);
        db.prepare = (text: string) => { n++; return prepare(text); };
        itemUnits(db, disk);
        return n;
    });
    const few = statements();
    for (let i = 0; i < 10; i++) add(`Z${i}`);
    for (let i = 0; i < 5; i++) s.lend(disk, add(`Y${i}`), 'Ada Miller', 4);
    assert.equal(statements(), few);
});
