// The missing number of a machine (#11, numberMachine in src/stock/unit-edit.ts): the rules of a serial number, but the quantity
// never changes. The piece is on the shelf, or it is one that is out without a number; when both can be, or several, the booking
// asks where it is. At the end of each test the counters are those of the records and no row points at one that is gone.
import assert from 'node:assert/strict';
import { apiDate } from '../src/lib/answers.ts';
import { checkOutKit } from '../src/modules/kits/kit-book.ts';
import { sendOut } from '../src/modules/maintenance/maintenance.ts';
import { Question, type Choice } from '../src/stock/change.ts';
import { whereIs } from '../src/stock/machines.ts';
import { checkOut } from '../src/stock/records.ts';
import { reopen } from '../src/stock/reopen.ts';
import { numberMachine, removeSerial, renameSerial } from '../src/stock/unit-edit.ts';
import { maybeOut, unitById } from '../src/stock/units.ts';
import { list, row } from './scan-helpers.ts';
import { NOW } from './signin-helpers.ts';
import { NOW_TEXT, rows, sql } from './stock-helpers.ts';
import { books, cameBack, type Pieces } from './unit-helpers.ts';

const EAN = '4042448563446';
const numbering = (s: Pieces) => {
    const number = (itemId: number, serial: string | null, recordId: number | null = null, sameOnEvery = false, minutes = 0) =>
        s.book((c) => numberMachine(c, { itemId, number: serial, recordId, sameOnEvery }), { now: NOW + minutes * 60_000 });
    return {
        number,
        /** So many minutes later. */
        later: (minutes: number, itemId: number, serial: string, recordId: number | null = null) => number(itemId, serial, recordId, false, minutes),
        began: (record: number, at: string): void => sql(s.file, 'UPDATE CheckoutRecords SET CheckedOutAt = ? WHERE Id = ?', at, record),
        /** Bea takes a kit with one piece of this item; the Id of the record. */
        kitOut: async (name: string, item: number): Promise<number> => {
            const kitId = s.kit(name, [[item, 1]]);
            await s.book((c) => checkOutKit(c, { kitId, quantity: 1, checkedOutBy: 'Bea', clientId: null, notes: null, allowPartialFallback: false, jobNumber: null }));
            return Number(s.records(item).at(-1)![0]);
        },
        service: (itemId: number) => s.book((c) => sendOut(c, { itemId, quantity: 1, vendorId: null, notes: null })),
        remove: (id: number, gone = false) => s.book((c) => removeSerial(c, id, gone)),
        /** Asked whether it is the number of the product, and nothing is written. */
        asksProduct: async (booking: () => Promise<unknown>): Promise<void> => {
            await s.refuses(booking, 'This number is probably the same on every piece. Add it anyway?');
            await assert.rejects(booking(), (e: unknown) => e instanceof Question && e.ask === 'product' && e.choices === undefined);
        },
        /** Asked where the piece is, with these choices, and nothing is written. */
        asksWhere: async (booking: () => Promise<unknown>, choices: readonly Choice[]): Promise<void> => {
            await s.refuses(booking, 'Where is this machine right now?');
            await assert.rejects(booking(), (e: unknown) => {
                assert.ok(e instanceof Question);
                assert.deepEqual([e.ask, e.quantity, e.choices], ['where', undefined, choices]);
                return true;
            });
        },
    };
};
const EVERY = (name: string): string => `Every piece of ${name} already has a number. Choose one of them.`;

books('a machine without a number, on the shelf: it gets one, and the quantity stays', async (s) => {
    const { number } = numbering(s), laptop = s.drill('Laptop', 2);
    assert.deepEqual(await number(laptop, ' L1 '), { id: 1, serialNumber: 'L1' });
    assert.deepEqual([s.logs().map((l) => [l['Action'], l['Details']]), s.messages()], [[['UnitAdded', "Added serial number 'L1' to 'Laptop'"]], []]);
    await number(laptop, 'L2');
    assert.deepEqual([s.counts(laptop), s.records(laptop), s.counters(laptop).quantity], [[2, 0, 0], [], 2]);
    await s.refuses(() => number(laptop, 'L3'), EVERY('Laptop'));
    // More numbers than pieces, as an older release can leave them
    s.add(laptop, 'L4');
    await s.refuses(() => number(laptop, 'L3'), EVERY('Laptop'));
    await s.refuses(() => number(laptop, 'l1'), 'S/N L1 is already there.');
    sql(s.file, 'UPDATE InventoryItems SET Quantity = 3 WHERE Id = ?', laptop);
});

books('a missing number: the rules and the question of an add, but none about the quantity', async (s) => {
    const { number, remove, asksProduct } = numbering(s);
    const drill = s.reusable('Drill', 2, 'DR-1');
    for (const [serial, text] of [[null, 'Enter or scan the number of the machine.'], [' \t', 'Enter or scan the number of the machine.'], ['x'.repeat(101), 'A serial number can have at most 100 characters.'],
        ['A;B', 'A serial number cannot contain a semicolon.'], ['A\u200b', 'The serial number contains characters that cannot be printed.']] as const) await s.refuses(() => number(drill, serial), text);
    await s.refuses(() => number(drill, 'dr-1'), 'This is the SKU of the item, not a serial number.');
    await s.refuses(() => number(999, 'A'), 'Item not found.');
    for (const item of [s.consumable('Glue', 5), s.kit('Case', [[drill, 1]])]) await s.refuses(() => number(item, 'A'), 'Only reusable items can have serial numbers.');
    await asksProduct(() => number(drill, EAN));
    await number(drill, EAN, null, true);

    // A removed number is that piece again, also one that had left the quantity: nobody is asked, and the quantity stays
    const saw = s.reusable('Saw', 3), a = s.add(saw, 'A'), b = s.add(saw, 'B');
    await remove(a);
    await remove(b, true);
    s.fresh();
    for (const [serial, id] of [['a', a], ['B', b]] as const) assert.deepEqual(await number(saw, serial), { id, serialNumber: serial });
    assert.deepEqual([rows(s.file, 'SELECT SerialNumber, SerialKey, RetiredAt IS NULL AS Active FROM ItemUnits WHERE InventoryItemId = ? ORDER BY Id', saw).map((r) => Object.values(r)), s.counters(saw).quantity, s.unit(b)['LeftStock'], s.messages()], [[['a', 'A', 1], ['B', 'B', 1]], 2, 0, []]);
    assert.deepEqual(s.logs().map((l) => l['Action']), ['UnitRestored', 'UnitRestored']);
    await s.refuses(() => number(saw, 'C'), EVERY('Saw'));
});

books('the only one is lent, in check or in another machine: that record has the number now', async (s) => {
    const { number } = numbering(s);
    const lent = s.drill('Lent', 1), record = await s.out(lent, null, { by: 'Anna' });
    s.fresh();
    const { id } = await number(lent, 'A');
    assert.deepEqual([s.records(lent), s.logs().map((l) => l['Action']), s.messages()], [[[record, 1, id, 'out']], ['UnitAdded', 'UnitLinked'], []]);

    const checked = s.drill('Checked', 1);
    await s.check(checked);
    const inCheck = await number(checked, 'B');
    assert.deepEqual(s.read((db) => whereIs(db, { kind: 'own', id: inCheck.id }).state), 'check');

    // Two are in it, and each number splits one off
    const rack = s.add(s.drill('Rack', 1), 'R1'), disk = s.drill('Disk', 2);
    await s.move(list([row(disk, 2)], { intoUnitId: rack }));
    const first = await number(disk, 'D1'), second = await number(disk, 'D2');
    assert.deepEqual(s.recordsOf(disk).map((r) => [r['Quantity'], r['UnitId'], r['InstalledInUnitId']]), [[1, second.id, rack], [1, first.id, rack]]);
    assert.deepEqual([lent, checked, disk].map((item) => s.counters(item)), [1, 1, 2].map((n) => ({ quantity: n, checkedOut: n, lost: 0 })));
});

books('several can be it: asked where it is, and the answer books that one', async (s) => {
    const { number, asksWhere, asksProduct } = numbering(s);
    const laptop = s.drill('Laptop', 6);
    const anna = await s.out(laptop, null, { by: 'Anna' }), kim = await s.out(laptop, null, { by: 'Kim', quantity: 2 });
    await s.check(laptop, 1, 0);
    await s.check(laptop, 1, 0);
    const held = Number(s.records(laptop).at(-2)![0]);
    const forAnna = { recordId: anna, holder: 'Anna', quantity: 1 }, forKim = { recordId: kim, holder: 'Kim', quantity: 2 };
    const inCheck = { recordId: held, holder: 'Returns', quantity: 2, check: true } as const, shelf = { recordId: 0, holder: 'Shelf A', quantity: 1 };
    await asksWhere(() => number(laptop, 'A'), [shelf, forAnna, forKim, inCheck]);
    // First whether it is the number of the product; then with both answers
    await asksProduct(() => number(laptop, EAN));
    await asksWhere(() => number(laptop, EAN, null, true), [shelf, forAnna, forKim, inCheck]);

    const a = (await number(laptop, 'A', 0)).id;
    assert.ok(s.records(laptop).every((r) => r[2] === null));
    // Of Kim's two one is split off; any record in check stands for its place
    const k = (await number(laptop, 'K', kim)).id, c = (await number(laptop, 'C', held + 1)).id;
    assert.deepEqual(s.records(laptop).map((r) => [r[1], r[2]]), [[1, null], [1, null], [1, null], [1, c], [1, k]]);
    // Nothing is left on the shelf, and that one is not among those out: asked again, as for a checkout that has ended
    const left = [forAnna, { ...forKim, quantity: 1 }, { ...inCheck, quantity: 1 }];
    for (const answer of [null, 0, 999]) await asksWhere(() => number(laptop, 'X', answer), left);
    await s.back(anna);
    await asksWhere(() => number(laptop, 'X', anna), [shelf, ...left.slice(1)]);
    await number(laptop, 'X', 0);
    await s.back(kim);
    await number(laptop, 'Y', 0);
    await number(laptop, 'Z');
    assert.deepEqual([s.counters(laptop).quantity, s.counts(laptop), a], [6, [6, 0, 0], 1]);
});

books('two lent and nothing on the shelf: asked; one that stays with a client is offered too', async (s) => {
    const { number, asksWhere } = numbering(s);
    s.client(4, null, 'Miller', null);
    const laptop = s.drill('Laptop', 2), rack = s.add(s.drill('Rack', 1), 'R1');
    const kim = await s.out(laptop, null, { by: 'Kim' });
    await s.move(list([row(laptop, 1, { recordId: 0 })], { intoUnitId: rack }));
    await s.book((c) => checkOut(c, { itemId: s.read((db) => unitById(db, rack)!.itemId), checkedOutBy: 'Miller', clientId: 4, quantity: 1, notes: null, unitId: rack }));
    // The machine as it is called now, not as it was when the piece went in
    await s.book((c) => renameSerial(c, { id: rack, serialNumber: 'R2' }));
    const inside = { recordId: kim + 1, holder: 'Rack (S/N R2)', quantity: 1 };
    await asksWhere(() => number(laptop, 'A'), [{ recordId: kim, holder: 'Kim', quantity: 1 }, inside]);
    const { id } = await number(laptop, 'A', inside.recordId);
    assert.deepEqual(s.read((db) => whereIs(db, { kind: 'own', id }).client), { id: 4, name: 'Miller' });
});

books('in maintenance, lost, or taken by a kit: never put onto a checkout that may be of another piece', async (s) => {
    const { number, asksWhere, remove, kitOut, service, began } = numbering(s);
    // Maintenance takes pieces by count: the only one is in there
    const drill = s.drill('Drill', 1);
    await service(drill);
    const { id } = await number(drill, 'A');
    assert.equal(s.read((db) => whereIs(db, { kind: 'own', id }).state), 'maintenance');

    const saw = s.drill('Saw', 2);
    s.add(saw, 'S1');
    await s.lose(await s.out(saw));
    await s.refuses(() => number(saw, 'S2'), 'The other pieces of Saw are lost. Mark one of them as found first.');

    // The kit may have the one with the number, so the one without can be on the shelf
    const pump = s.drill('Pump', 2), p1 = s.add(pump, 'P1');
    const bea = { recordId: await kitOut('Case', pump), holder: 'Bea', quantity: 1 };
    await asksWhere(() => number(pump, 'P2'), [{ recordId: 0, holder: 'Shelf A', quantity: 1 }, bea]);
    // Said to be the one of the kit, the other is certain
    await s.link(bea.recordId, p1);
    await number(pump, 'P2');
    // Also when the other one is not on the shelf but in maintenance; and not when the numbered one came back since the kit went out
    const [away, back] = ['Away', 'Back'].map((name) => s.drill(name, 2)) as [number, number], b1 = s.add(back, 'B1');
    s.add(away, 'A1');
    const kits = [await kitOut('Case 2', away), await kitOut('Case 3', back)] as const;
    await service(away);
    await asksWhere(() => number(away, 'A2'), [{ recordId: 0, holder: 'Shelf A', quantity: 1 }, { recordId: kits[0], holder: 'Bea', quantity: 1 }]);
    await s.back(await s.out(back, b1));
    const b2 = await number(back, 'B2');
    assert.deepEqual(s.records(back)[0], [kits[1], 1, b2.id, 'out']);

    // The same with a loan from before the number; after it there is no doubt
    const [before, after] = ['Before', 'After'].map((name) => s.drill(name, 2)) as [number, number];
    for (const [item, created] of [[before, '2026-12-20 08:00:00'], [after, '2026-12-01 08:00:00']] as const) {
        await s.out(item, null, { by: 'Sam' });
        s.add(item, 'N1', { CreatedAt: created });
    }
    await asksWhere(() => number(before, 'N2'), [{ recordId: 0, holder: 'Shelf A', quantity: 1 }, { recordId: Number(s.records(before)[0]![0]), holder: 'Sam', quantity: 1 }]);
    const n2 = await number(after, 'N2');
    assert.deepEqual(s.records(after).map((r) => [r[2], r[3]]), [[n2.id, 'out']]);

    // Gone from the quantity since that loan began: it is not the one that is out, and only add can raise the quantity
    const fan = s.drill('Fan', 2), sam = await s.out(fan, null, { by: 'Sam' });
    began(sam, '2026-12-01 08:00:00');
    const f1 = s.add(fan, 'F1', { CreatedAt: '2026-11-01 08:00:00' });
    await s.back(await s.out(fan, f1));
    await remove(f1, true);
    await s.refuses(() => number(fan, 'F1'), cameBack('F1'));
    // Unless Sam can have another one, which got its number after that loan began: then it is the one on the shelf
    const pad = s.drill('Pad', 2), max = await s.out(pad, null, { by: 'Max' });
    began(max, '2026-12-01 08:00:00');
    const g1 = s.add(pad, 'G1', { CreatedAt: '2026-11-01 08:00:00' });
    await s.back(await s.out(pad, g1));
    await remove(g1);
    s.add(pad, 'N1', { CreatedAt: '2026-12-10 08:00:00' });
    await asksWhere(() => number(pad, 'N9'), [{ recordId: 0, holder: 'Shelf A', quantity: 1 }, { recordId: max, holder: 'Max', quantity: 1 }]);
    assert.deepEqual([(await number(pad, 'G1')).id, s.records(pad).map((r) => r[2])], [g1, [null, g1]]);
});

books('on no checkout are at most as many as there are pieces without a number', async (s) => {
    const { asksWhere, number, kitOut, service } = numbering(s);
    for (const [quantity, numbered, away] of [[6, 5, 0], [6, 3, 0], [3, 2, 1]] as const) {
        const name = `Fan ${quantity} ${numbered}`, fan = s.drill(name, quantity);
        for (let i = 0; i < numbered; i++) s.add(fan, `${name} ${i}`);
        // Without a number are: one with Bea, or none, as her kit took it by count, and the rest on the shelf
        const bea = await kitOut(`Case ${name}`, fan);
        if (away > 0) await service(fan);
        await asksWhere(() => number(fan, `${name} new`), [{ recordId: 0, holder: 'Shelf A', quantity: Math.max(1, quantity - numbered - 1) }, { recordId: bea, holder: 'Bea', quantity: 1 }]);
    }
});

books('said once that a piece is on no checkout: the next number is not asked about because of it', async (s) => {
    const { later, asksWhere, remove, kitOut } = numbering(s);
    const laptop = s.drill('Laptop', 2), pump = s.drill('Pump', 2), saw = s.drill('Saw', 2), old = s.add(saw, 'A');
    await remove(old);
    const loans = [await s.out(laptop, null, { by: 'Anna' }), await kitOut('Case', pump), await s.out(saw, null, { by: 'Anna' })];
    for (const [i, item] of [laptop, pump, saw].entries()) {
        const choices = [{ recordId: 0, holder: 'Shelf A', quantity: 1 }, { recordId: loans[i]!, holder: item === pump ? 'Bea' : 'Anna', quantity: 1 }];
        await asksWhere(() => later(1, item, 'A'), choices);
        s.fresh();
        const a = (await later(1, item, 'A', 0)).id;
        assert.deepEqual(s.details(), [`Added ${item === saw ? 'removed ' : ''}serial number 'A' to '${['Laptop', 'Pump', 'Saw'][i]}'${item === saw ? ' again' : ''}, which was not checked out`]);
        assert.equal(s.read((db) => maybeOut(db, unitById(db, a)!)), false, 'nor by a scan');
        const b = (await later(2, item, 'B')).id;
        assert.deepEqual([s.records(item), s.counts(item)], [[[loans[i], 1, b, 'out']], [2, 0, 0]]);
    }
});

books('only one place is left, but the answer was another: asked again', async (s) => {
    const { number, asksWhere } = numbering(s), laptop = s.drill('Laptop', 2);
    const anna = await s.out(laptop, null, { by: 'Anna' }), kim = await s.out(laptop, null, { by: 'Kim' });
    await number(laptop, 'A', anna);
    for (const answer of [anna, 0]) await asksWhere(() => number(laptop, 'B', answer), [{ recordId: kim, holder: 'Kim', quantity: 1 }]);
    await number(laptop, 'B', kim);
});

books('a removed number: not on a loan from before it came back, and a record about another removed piece comes last', async (s) => {
    const { number, asksWhere, remove, began } = numbering(s);
    const laptop = s.drill('Laptop', 4), a = s.add(laptop, 'A');
    const before = await s.out(laptop, null, { by: 'Before' });
    began(before, '2026-12-01 08:00:00');
    await s.back(await s.out(laptop, a));
    await remove(a);
    const after = await s.out(laptop, null, { by: 'After' });
    began(after, '2026-12-20 08:00:00');
    const shelf = { recordId: 0, holder: 'Shelf A', quantity: 2 }, second = { recordId: after, holder: 'After', quantity: 1 };
    await asksWhere(() => number(laptop, 'A'), [shelf, second]);
    await asksWhere(() => number(laptop, 'A', before), [shelf, second]);
    await asksWhere(() => number(laptop, 'B'), [shelf, { recordId: before, holder: 'Before', quantity: 1 }, second]);

    // Two in one check place, the older record is about X, whose number was removed
    const disk = s.drill('Disk', 2), x = s.add(disk, 'X');
    await s.move(list([row(disk, 1, { unitId: x })], { locationId: s.returns }));
    await s.check(disk, 1, 0);
    sql(s.file, 'UPDATE ItemUnits SET RetiredAt = ? WHERE Id = ?', NOW_TEXT, x);
    const { id } = await number(disk, 'Y');
    assert.deepEqual(s.records(disk).map((r) => r[2]), [x, id]);
});

books('a removed number whose return was undone: its open record is that of the piece, whatever else is there', async (s) => {
    const { number, asksWhere, remove } = numbering(s);
    const undo = (recordId: number) => s.book((c) => reopen(c, { recordId, checkedInAt: apiDate(NOW_TEXT), notes: null }));
    for (const quantity of [1, 3]) {
        const laptop = s.drill(`Laptop ${quantity}`, quantity), a = s.add(laptop, 'A'), first = await s.out(laptop, a, { by: 'Anna' });
        await s.back(first);
        await s.back(await s.out(laptop, a, { by: 'Kim' }));
        await remove(a);
        await undo(first);
        s.fresh();
        const anna = { recordId: first, holder: 'Anna', quantity: 1 };
        await asksWhere(() => number(laptop, 'A', 0), [anna]);
        assert.deepEqual(await number(laptop, 'a', quantity === 1 ? null : first), { id: a, serialNumber: 'a' });
        assert.deepEqual([s.records(laptop)[0], s.logs().map((l) => l['Action']), s.counters(laptop)], [[first, 1, a, 'out'], ['UnitRestored'], { quantity, checkedOut: 1, lost: 0 }]);
    }
    // Lost since: found first
    const saw = s.drill('Saw', 2), b = s.add(saw, 'B'), sam = await s.out(saw, b);
    await s.back(sam);
    await remove(b);
    await undo(sam);
    await s.lose(sam);
    await s.refuses(() => number(saw, 'B'), 'S/N B is marked as lost. Mark it as found first.');
    await s.found(sam);
    await number(saw, 'B');
    assert.deepEqual(s.records(saw), [[sam, 1, b, 'out']]);
});

books('one machine numbered by several people at once: it has one number', async (s) => {
    const { number } = numbering(s), laptop = s.drill('Laptop', 1);
    await s.out(laptop);
    const answers = await Promise.allSettled(['A', 'B', 'a'].map((serial) => number(laptop, serial)));
    assert.deepEqual(answers.map((r) => r.status).sort(), ['fulfilled', 'rejected', 'rejected']);
    assert.deepEqual([s.counts(laptop), s.records(laptop).length], [[1, 0, 0], 1]);
});
