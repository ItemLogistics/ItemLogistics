// A seal put on a piece (#460, src/stock/seals.ts): which number, which piece and where it is; "Check seal", opening it, and what can be taken back for
// a few minutes: the answer "broken", and a wrong number.
import assert from 'node:assert/strict';
import { sendOut } from '../src/modules/maintenance/maintenance.ts';
import { UNDO_MS } from '../src/stock/reopen.ts';
import { deleteItem } from '../src/stock/item-delete.ts';
import { sealByNumber } from '../src/stock/seal-read.ts';
import { convertItem } from '../src/stock/item-convert.ts';
import { removeSerial } from '../src/stock/unit-edit.ts';
import { list, row } from './scan-helpers.ts';
import { C1, NO_PLACE, sealed, type Case, type Seals } from './seal-helpers.ts';
import { rows, sql } from './stock-helpers.ts';

const LATE = 'This can no longer be undone.', GONE = 'This seal number is no longer valid.';
const used = (number: string): string => `${number} was used before. Every seal needs a new number.`;
const other = (number: string): string => `${number} is already in use as another code.`;
const says = async (s: Seals, booking: () => Promise<unknown>): Promise<string> => (await s.asks(booking)).text;
const last = (s: Seals, { unit }: Case): number => Number(rows(s.file, 'SELECT max(Id) AS n FROM CheckoutRecords WHERE UnitId = ?', unit)[0]!['n']);

sealed('the number: empty, too long, with a semicolon or something that cannot be printed; it is stored as it was entered', async (s) => {
    for (const none of ['', '  ']) assert.equal(await says(s, () => s.put(s.box, none)), 'Enter or scan a seal number.');
    assert.equal(await says(s, () => s.put(s.box, 'x'.repeat(101))), 'A seal number can have at most 100 characters.');
    assert.equal(await says(s, () => s.put(s.box, 'a;b')), 'The number cannot contain a semicolon.');
    assert.equal(await says(s, () => s.put(s.box, 'a\u200bb')), 'The number contains characters that cannot be printed.');
    // Beside other codes, as a number with such letters is compared with every one there is
    s.client(5, 'K-5', 'Ada', null);
    s.reusable('Drill', 2, 'DR-1');
    const seal = await s.put(s.box, ' Süß-1 '), { UnitId, Number: number, SealedAt, SealedBy, LookedAt, LookedBy, EndedAt, Outcome, TouchedAt } = s.row(seal)!;
    assert.deepEqual([Number(UnitId), number, SealedBy, LookedBy, EndedAt, Outcome, TouchedAt], [s.box.unit, 'Süß-1', 'alex', 'alex', null, null, null]);
    assert.equal(SealedAt, LookedAt);
});

sealed('a number is used once: in another case, by a removed piece, by one that was opened and by a deleted item', async (s) => {
    const tower = s.machine('Tower', 'T1'), bag = s.machine('Bag', 'B1'), find = (number: string) => s.read((db) => sealByNumber(db, number));
    await s.open(await s.put(tower, 'a-1'));
    await s.put(bag, 'B-1');
    assert.equal(find('B-1')?.valid, true);
    await s.book((c) => removeSerial(c, bag.unit, false));
    await s.put(tower, 'D-1');
    await s.book((c) => deleteItem(c, tower.item));
    for (const number of ['A-1', 'a-1', 'b-1', 'D-1', 'd-1']) assert.equal(await says(s, () => s.put(s.box, number)), used(number));
    assert.deepEqual([find('A-1'), find('D-1'), find('B-1')?.valid, find('never')], [null, null, false, null]);
});

sealed('a number that a scan would find as something else: a serial number, an SKU, an additional number, a client, their machine and a location', async (s) => {
    s.client(5, 'K-5', 'Ada', null);
    s.clientMachine(5, 'PC', 'PC-1');
    const drill = s.reusable('Drill', 2, 'DR-1');
    s.add(drill, 'D7', { AssetNumber: 'INV-7', AssetKey: 'INV-7' });
    s.client(6, 'KÄ-6', 'Bo', null);
    s.reusable('Saw', 1, 'Sä-1');
    for (const number of ['C1', 'c1', 'DR-1', 'dr-1', 'INV-7', 'inv-7', 'K-5', 'k-5', 'PC-1', 'pc-1', 'KÄ-6', 'kä-6', 'SÄ-1', 'sä-1', `LOC0000${s.returns}`]) assert.equal(await says(s, () => s.put(s.box, number)), other(number), number);
    await s.put(s.box, 'C1-A');
});

sealed('one seal at a time, on a piece with a number that is there; two people at once: one of them is refused', async (s) => {
    const seal = await s.put(s.box, 'A-1');
    assert.equal(await says(s, () => s.put(s.box, 'A-2')), `${C1} is sealed already (A-1).`);
    await s.open(seal);
    const tower = s.machine('Tower', 'T1'), outcome = (all: PromiseSettledResult<unknown>[]): string[] => all.map(({ status }) => status).sort();
    assert.deepEqual(outcome(await Promise.allSettled([s.put(s.box, 'B-1'), s.put(s.box, 'B-2')])), ['fulfilled', 'rejected']);
    assert.deepEqual(outcome(await Promise.allSettled([s.put(tower, 'C-1'), s.put(s.machine('Bag', 'B1'), 'c-1')])), ['fulfilled', 'rejected']);
    await s.book((c) => removeSerial(c, tower.unit, false));
    assert.match(await says(s, () => s.put(tower)), /T1/);
});

sealed('where it is: not while it is out, installed or lost; in check and in a prepared order it is fine; no check place, no seal', async (s) => {
    const text = `${C1} can only be sealed on the shelf or in check.`, trolley = s.machine('Trolley', 'W1'), record = await s.lent(s.box);
    assert.equal(await says(s, () => s.put(s.box)), text);
    await s.lose(record);
    assert.equal(await says(s, () => s.put(s.box)), text);
    await s.found(record);
    await s.back(record);
    // Lost out of a check place it still is in that check, and nobody has it there
    const check = await s.intoCheck(s.box);
    await s.lose(check);
    assert.equal(await says(s, () => s.put(s.box)), text);
    await s.found(check);
    await s.back(check);
    await s.back(await s.into(s.box, trolley).then(async (inside) => { assert.equal(await says(s, () => s.put(s.box)), text); return inside; }));
    const order = await s.make();
    await s.aside(order, s.box.item, 1, s.box.unit);
    await s.open(await s.put(s.box));
    await s.cancel(order);
    sql(s.file, 'DELETE FROM CheckPlaces');
    assert.equal(await says(s, () => s.put(s.box)), NO_PLACE);
});

sealed('a part inside that is lost, at any depth, keeps it from being sealed until it is found or written off', async (s) => {
    const server = s.machine('Server', 'S1'), deep = await s.into(s.part, server);
    await s.into(server, s.box);
    await s.lose(deep);
    assert.equal(await says(s, () => s.put(s.box)), `A part in ${C1} is marked as lost. Mark it as found or write it off first.`);
    await s.writeOff(deep);
    await s.put(s.box);
});

sealed('the only one is in maintenance, or a kit has them all: refused to seal and to look at, and no counter changes', async (s) => {
    const seal = await s.put(s.box), text = `${C1} can only be sealed on the shelf or in check.`;
    s.turn(false);
    await s.book((c) => sendOut(c, { itemId: s.box.item, quantity: 1, vendorId: null, notes: null }));
    s.turn(true);
    for (const isIntact of [true, false]) assert.match(await says(s, () => s.look(seal, isIntact)), /C1/);
    await s.open(seal);
    assert.equal(await says(s, () => s.put(s.box)), text);
    const item = s.drill('Kit case', 1), unit = s.add(item, 'K1');
    s.kitOut('Kit', [item]);
    assert.equal(await says(s, () => s.put({ unit })), 'Kit case (S/N K1) can only be sealed on the shelf or in check.');
});

sealed('a kit has one of three cases by count: it asks where this one was, and takes the answer', async (s) => {
    const item = s.drill('Kit case', 4), units = ['K1', 'K2', 'K3', 'K4'].map((serial) => s.add(item, serial));
    s.kitOut('Kit', [item]);
    s.kitOut('Kit 2', [item]);
    const [inKit, second] = s.recordsOf(item).map((r) => Number(r['Id']));
    await s.move(list([row(item, 1, { recordId: second! })], { locationId: s.returns }));
    const inCheck = Number(rows(s.file, 'SELECT max(Id) AS n FROM CheckoutRecords')[0]!['n']);
    assert.equal((await s.asks(() => s.put({ unit: units[0]! }))).ask, 'where');
    assert.match(await says(s, () => s.put({ unit: units[0]! }, undefined, inKit)), /K1/);
    const first = await s.put({ unit: units[0]! }, undefined, 0);
    assert.equal(s.where({ unit: units[0]! }), 'stock');
    await s.put({ unit: units[1]! }, undefined, inCheck);
    assert.equal(s.where({ unit: units[1]! }), 'In check: Returns', 'it is the one in check now');
    // And the same when somebody looks at one
    assert.equal((await s.asks(() => s.look(first, true))).ask, 'where');
    await s.look(first, true, { recordId: 0 });
    await s.look(first, false, { recordId: 0 });
    assert.deepEqual([s.where({ unit: units[0]! }), s.counters(item).checkedOut], ['In check: Returns', 3]);
});

sealed('"Check seal": on the shelf a broken one goes into check, in check it stays, and elsewhere it is refused', async (s) => {
    const seal = await s.put(s.box), trolley = s.machine('Trolley', 'W1'), bench = s.checkPlace('Bench');
    assert.deepEqual((await s.look(seal, true)).inCheck, undefined);
    const order = await s.make();
    await s.aside(order, s.box.item, 1, s.box.unit);
    assert.equal(await says(s, () => s.look(seal, false)), 'Take it out of the prepared order first.');
    await s.look(seal, true);
    await s.cancel(order);
    const inside = await s.into(s.box, trolley);
    await s.look(seal, true);
    assert.equal(await says(s, () => s.look(seal, false)), 'S/N C1 is installed in Trolley (S/N W1). Take it out first.');
    await s.back(inside, { sealId: seal, sealIntact: true });
    const lent = await s.lent(s.box);
    for (const isIntact of [true, false]) assert.match(await says(s, () => s.look(seal, isIntact)), /Sam/);
    await s.lose(lent);
    assert.match(await says(s, () => s.look(seal, true)), /lost/);
    await s.found(lent);
    await s.back(lent, { sealId: seal, sealIntact: true });
    assert.deepEqual((await s.asks(() => s.look(seal, false))).seal?.places?.map(({ name }) => name), ['Bench', 'Returns']);
    assert.deepEqual((await s.look(seal, false, { placeId: bench })).inCheck, { id: bench, name: 'Bench' });
    assert.equal(s.where(s.box), 'In check: Bench');
    const again = await s.put(s.box);
    assert.deepEqual((await s.look(again, false)).inCheck, undefined);
    assert.equal(s.where(s.box), 'In check: Bench');
    assert.match(await says(s, () => s.look(again, true)), /was changed in the meantime/);
    assert.equal(await says(s, () => s.look(999, true)), GONE);
});

sealed('"after all" in time: intact again, still in check; after the time, or after a new seal, no more', async (s) => {
    const seal = await s.put(s.box), broken = async (): Promise<void> => { await s.look(seal, false); };
    await broken();
    await s.afterAll(seal);
    assert.deepEqual([s.state(s.box), s.where(s.box), s.row(seal)!['EndedBy']], ['intact', 'In check: Returns', null]);
    assert.equal(await says(s, () => s.afterAll(seal)), LATE);
    await broken();
    s.later(UNDO_MS - 1000);
    await s.afterAll(seal);
    await broken();
    s.later(UNDO_MS);
    assert.equal(await says(s, () => s.afterAll(seal)), LATE);
    const second = await s.put(s.box);
    await s.look(second, false);
    const third = await s.put(s.box);
    assert.equal(await says(s, () => s.afterAll(second)), LATE);
    await s.open(third);
    assert.equal(await says(s, () => s.afterAll(third)), LATE, 'opened on purpose');
});

sealed('between "broken" and "after all": what is done to the case or inside it ends that; another check place does not', async (s) => {
    const screws = s.consumable('Screws', 9), bench = s.checkPlace('Bench'), record = (what: Case): number => last(s, what);
    interface Set { readonly box: Case; readonly server: Case; readonly deep: Case; readonly lamp: Case }
    const cases: Record<string, (set: Set) => Promise<unknown>> = {
        'a part out': ({ server }) => s.back(record(server)), 'a part in': ({ box, lamp }) => s.into(lamp, box), 'a part lost': ({ server }) => s.lose(record(server)),
        'a consumable in': ({ box }) => s.move(list([row(screws, 1)], { intoUnitId: box.unit })), 'a part of a part out': ({ deep }) => s.back(record(deep)),
        // Nobody asks and nobody notes it, but the records say it
        'a part out while the module is off': async ({ server }) => { s.turn(false); await s.back(record(server)); s.turn(true); },
        released: ({ box }) => s.back(record(box)), 'released and in check again': async ({ box }) => { await s.back(record(box)); await s.intoCheck(box); },
        'lent and back in check': async ({ box }) => { await s.back(record(box)); await s.lent(box); await s.pieces([box], { locationId: s.returns }); },
        'set aside': async ({ box }) => s.aside(await s.make(), box.item, 1, box.unit),
    };
    for (const [name, between] of Object.entries(cases)) {
        const set: Set = { box: s.machine('Case', `C ${name}`), server: s.machine('Server', `S ${name}`), deep: s.machine('Disk', `D ${name}`), lamp: s.machine('Lamp', `L ${name}`) };
        await s.into(set.deep, set.server);
        await s.into(set.server, set.box);
        const seal = await s.put(set.box);
        await s.look(seal, false, { placeId: s.returns });
        await between(set);
        assert.equal(await says(s, () => s.afterAll(seal)), LATE, name);
        assert.equal(s.state(set.box), 'Broken', name);
    }
    const seal = await s.put(s.box);
    await s.look(seal, false, { placeId: s.returns });
    await s.pieces([s.box], { locationId: bench });
    await s.afterAll(seal);
    assert.deepEqual([s.where(s.box), s.state(s.box)], ['In check: Bench', 'intact']);
});

sealed('a wrong number: free again at once, and the seal before is the last one; later, after a loan, a look or a change inside it stays', async (s) => {
    const first = await s.put(s.box, 'A-1');
    await s.look(first, false);
    const second = await s.put(s.box, 'A-2');
    await s.wrong(second);
    assert.deepEqual([s.row(second), s.state(s.box)], [undefined, 'Broken']);
    assert.equal(await says(s, () => s.wrong(first)), LATE);
    assert.equal(await says(s, () => s.wrong(second)), GONE);
    const third = await s.put(s.box, 'A-2');
    assert.ok(third > second, 'and never with the Id of the other one');
    s.later(UNDO_MS);
    assert.equal(await says(s, () => s.wrong(third)), LATE);
    await s.back(last(s, s.box));
    const again = async (between: (seal: number) => Promise<unknown>): Promise<void> => {
        const now = s.read((db) => rows(s.file, 'SELECT Id FROM Seals WHERE UnitId = ? AND EndedAt IS NULL', s.box.unit)[0]);
        if (now !== undefined) await s.open(Number(now['Id']));
        const seal = await s.put(s.box);
        await between(seal);
        assert.equal(await says(s, () => s.wrong(seal)), LATE);
    };
    await again((seal) => s.look(seal, true));
    await again(async (seal) => { await s.back(await s.lent(s.box), { sealId: seal, sealIntact: true }); });
    await again(() => s.lent(s.box));
    await s.back(last(s, s.box), { sealPlaceId: s.returns, ...(s.state(s.box) === 'intact' ? { sealId: Number(rows(s.file, 'SELECT max(Id) AS n FROM Seals')[0]!['n']), sealIntact: true } : {}) });
    await again(async () => { s.turn(false); await s.into(s.part, s.box); s.turn(true); });
});

sealed('an item with a sealed piece made another kind, or without serial numbers, is as always', async (s) => {
    assert.match(await says(s, () => s.put({ unit: 999 })), /no longer/);
    await s.put(s.box, 'A-1');
    await s.book((c) => removeSerial(c, s.box.unit, false));
    await s.book((c) => convertItem(c, s.box.item));
    assert.equal(rows(s.file, 'SELECT Id FROM Seals').length, 1);
});
