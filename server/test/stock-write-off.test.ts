// A write-off of a lost piece without a number while the item has free pieces with one (src/stock/write-off.ts writeOff): it asks which
// piece it was. What it offers and in which order, nothing written with the question, each of the answers, and what is refused.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { efDate } from '../src/db/db.ts';
import { checkOutKit, markKitLost } from '../src/modules/kits/kit-book.ts';
import { Question, type Which } from '../src/stock/change.ts';
import { writeOff } from '../src/stock/write-off.ts';
import { machines } from './machine-helpers.ts';
import { list, row } from './scan-helpers.ts';
import { NOW } from './signin-helpers.ts';
import { NOW_TEXT, rows, sql } from './stock-helpers.ts';
import { AT } from './stock-read-helpers.ts';
import { books, type Pieces } from './unit-helpers.ts';

const MAY_HAVE = "The lost piece may have a serial number. Say first which one it was. With 'None of these, or not known' all serial numbers stay in the list.";
const WHICH = 'This cannot be written off without a serial number: more pieces would have one than are left. Say first which piece was lost.';
const HAS_ONE = 'This checkout already has a serial number.';

/** The question to a write-off, which writes nothing: the ids offered, in their order, and whether one of them must be named. */
async function asks(s: Pieces, record: number, unitId: number | null = null): Promise<[number[], boolean]> {
    let which: Which | undefined;
    const booking = (): Promise<unknown> => s.writeOff(record, unitId).catch((e: unknown) => {
        if (e instanceof Question) which = e.which;
        throw e;
    });
    const error = await booking().then(() => 'booked', (e: Error) => e.message);
    await s.refuses(booking, error);
    assert.ok(which !== undefined, error);
    assert.equal(error, which.must ? WHICH : MAY_HAVE);
    return [which.pieces.map(({ id }) => id), which.must];
}

/** Three pieces, A and B with a number; one is lent by its SKU and lost. */
async function lentBySku(s: Pieces): Promise<{ drill: number; a: number; b: number; record: number }> {
    const drill = s.reusable('Drill', 3), a = s.add(drill, 'A'), b = s.add(drill, 'B'), record = await s.out(drill);
    await s.lose(record);
    s.fresh();
    return { drill, a, b, record };
}

books('lent by its SKU after the numbers were given: every free piece is offered, and nothing is written', async (s) => {
    const { drill, a, b, record } = await lentBySku(s);
    const removed = s.add(drill, 'R', { RetiredAt: AT });
    assert.deepEqual(await asks(s, record), [[a, b], false]);
    assert.deepEqual([s.counters(drill), s.logs(), s.messages()], [{ quantity: 3, checkedOut: 0, lost: 1 }, [], []]);
    // Neither one that is out or lost itself, nor one whose number was removed
    await s.out(drill, b);
    assert.deepEqual(await asks(s, record), [[a], false]);
    assert.ok(!(await asks(s, record))[0].includes(removed));
});

books('those that by the bookings can be the lost one come first, the others after them, each by their numbers', async (s) => {
    const drill = s.reusable('Drill', 5), record = await s.out(drill, null, { quantity: 2 });
    // B and D came back since that loan began, so by the bookings only A and C can be on it
    const [d, c, b, a] = ['D', 'C', 'B', 'A'].map((serial) => s.add(drill, serial)) as [number, number, number, number];
    for (const unit of [b, d]) sql(s.file, `INSERT INTO CheckoutRecords (InventoryItemId, CheckedOutBy, Quantity, CheckedOutAt, CheckedInAt, IsLost, UnitId)
        VALUES (?, 'Kim', 1, ?, ?, 0, ?)`, drill, NOW_TEXT, NOW_TEXT, unit);
    await s.lose(record);
    assert.deepEqual([a, b, c, d].map((unit) => s.canBe(unit).lost), [[record], [], [record], []]);
    assert.deepEqual((await asks(s, record))[0], [a, c, b, d]);
});

books('a piece is named: only that one leaves, with its number, in the counters, the log and the webhook', async (s) => {
    const { drill, a, b, record } = await lentBySku(s);
    const { record: gone } = await s.writeOff(record, a);
    assert.deepEqual([gone.id, gone.quantity, gone.unit], [record, 1, { id: a, serialNumber: 'A' }]);
    assert.deepEqual([s.records(drill), s.counters(drill), s.counts(drill)], [[[record, 1, a, 'gone']], { quantity: 2, checkedOut: 0, lost: 0 }, [1, 1, 0]]);
    assert.deepEqual([s.unit(a), s.unit(b)['RetiredAt']], [{ LocationId: null, RetiredAt: NOW_TEXT, LeftStock: 1 }, null]);
    assert.deepEqual(s.logs().map((l) => [l['Action'], l['Details']]), [['UnitLinked', "'Drill (S/N A)' is the piece lost by 'Sam'"],
        ['WriteOff', "1x 'Drill (S/N A)' written off (lost by 'Sam'), quantity is now 2"]]);
    assert.deepEqual(s.messages().map(([, name, payload]) => [name, (payload as { serialNumber?: string }).serialNumber]), [['item.writtenoff', 'A']]);
    await s.refuses(() => s.writeOff(record, b), 'This was written off. If it turned up again, raise the quantity of the item.');
});

books('0, none of these or not known: only the counters change, and every number stays', async (s) => {
    const { drill, a, b, record } = await lentBySku(s);
    const { record: gone } = await s.writeOff(record, 0);
    assert.deepEqual([gone.unit, s.records(drill), s.counters(drill), s.counts(drill)], [null, [[record, 1, null, 'gone']], { quantity: 2, checkedOut: 0, lost: 0 }, [2, 0, 0]]);
    assert.deepEqual([a, b].map((unit) => s.unit(unit)['RetiredAt']), [null, null]);
    assert.deepEqual(s.details(), ["1x 'Drill' written off (lost by 'Sam'), quantity is now 2"]);
    // Without a piece that has a number nothing is asked, and 0 is the same as nothing said
    for (const answer of [null, 0]) {
        const saw = s.reusable('Saw', 2), lost = await s.out(saw);
        await s.lose(lost);
        await s.writeOff(lost, answer);
        assert.deepEqual(s.counters(saw), { quantity: 1, checkedOut: 0, lost: 0 });
    }
});

books('three lost and one is named: the other two stay lost; the same request again takes no second piece', async (s) => {
    const drill = s.reusable('Drill', 9), three = await s.out(drill, null, { quantity: 3 }), a = s.add(drill, 'A'), b = s.add(drill, 'B');
    await s.lose(three);
    const { record: gone } = await s.writeOff(three, a);
    assert.notEqual(gone.id, three);
    assert.deepEqual([s.records(drill), s.counters(drill)], [[[three, 2, null, 'lost'], [gone.id, 1, a, 'gone']], { quantity: 8, checkedOut: 0, lost: 2 }]);
    await s.refuses(() => s.writeOff(three, a), 'S/N A was removed from this item.');
    assert.deepEqual(await asks(s, three), [[b], false]);
    await s.writeOff(three, 0);
    assert.deepEqual([s.counters(drill), s.counts(drill)], [{ quantity: 6, checkedOut: 0, lost: 0 }, [1, 5, 0]]);
});

books('two of the same request at once: one books', async (s) => {
    const { drill, a, record } = await lentBySku(s);
    const done = await Promise.allSettled([s.writeOff(record, a), s.writeOff(record, a)]);
    assert.deepEqual([done.filter(({ status }) => status === 'fulfilled').length, s.counters(drill)], [1, { quantity: 2, checkedOut: 0, lost: 0 }]);
});

books('only a numbered piece can be the lost one: 0 is no answer, a piece is', async (s) => {
    const drill = s.reusable('Drill', 2), a = s.add(drill, 'A'), b = s.add(drill, 'B'), record = await s.out(drill, a);
    // Lent with a number that was removed since and given again: the record names no piece now
    sql(s.file, 'UPDATE CheckoutRecords SET UnitId = NULL WHERE Id = ?', record);
    await s.lose(record);
    for (const answer of [null, 0]) assert.deepEqual(await asks(s, record, answer), [[a, b], true]);
    await s.writeOff(record, b);
    assert.deepEqual([s.counters(drill), s.counts(drill), s.unit(b)['LeftStock']], [{ quantity: 1, checkedOut: 0, lost: 0 }, [1, 0, 0], 1]);
});

books('a record that names its piece: that one or nothing said books, 0 and another piece are refused', async (s) => {
    const drill = s.reusable('Drill', 3), a = s.add(drill, 'A'), b = s.add(drill, 'B');
    for (const answer of [a, null]) {
        const unit = answer ?? b, record = await s.out(drill, unit);
        await s.lose(record);
        for (const other of [0, unit === a ? b : a]) await s.refuses(() => s.writeOff(record, other), HAS_ONE);
        await s.writeOff(record, answer);
        assert.equal(s.unit(unit)['LeftStock'], 1);
    }
    assert.equal(s.counters(drill).quantity, 1);
});

books('a piece that cannot be the lost one is refused with its reason', async (s) => {
    const { drill, b, record } = await lentBySku(s), saw = s.reusable('Saw', 1), other = s.add(saw, 'S'), removed = s.add(drill, 'R', { RetiredAt: AT });
    await s.out(drill, b, { by: 'Kim' });
    for (const unit of [other, 999, -1]) await s.refuses(() => s.writeOff(record, unit), 'This serial number no longer exists.');
    await s.refuses(() => s.writeOff(record, removed), 'S/N R was removed from this item.');
    await s.refuses(() => s.writeOff(record, b), 'S/N B is already checked out to Kim.');
    // Not lost: nothing is asked
    const hub = s.reusable('Hub', 2), free = s.add(hub, 'H'), open = await s.out(hub);
    for (const answer of [null, 0, free]) await s.refuses(() => s.writeOff(open, answer), 'This item is not marked lost.');
});

books('a record whose number was removed since: asked as one without, and that number is no answer', async (s) => {
    const drill = s.reusable('Drill', 3), old = s.add(drill, 'OLD'), record = await s.out(drill, old);
    await s.lose(record);
    sql(s.file, 'UPDATE ItemUnits SET RetiredAt = ? WHERE Id = ?', AT, old);
    const a = s.add(drill, 'A');
    assert.deepEqual(await asks(s, record), [[a], false]);
    await s.refuses(() => s.writeOff(record, old), 'S/N OLD was removed from this item.');
    await s.writeOff(record, a);
    assert.deepEqual([s.records(drill), s.counters(drill)], [[[record, 1, a, 'gone']], { quantity: 2, checkedOut: 0, lost: 0 }]);
});

books('lost inside a kit, and in check: asked as well', async (s) => {
    const drill = s.reusable('Drill', 4), kit = s.kit('Case', [[drill, 1]]), a = s.add(drill, 'A');
    await s.book((c) => checkOutKit(c, { kitId: kit, quantity: 1, checkedOutBy: 'Bea', clientId: null, notes: null, allowPartialFallback: false, jobNumber: null }));
    await s.book((c) => markKitLost(c, Number(rows(s.file, 'SELECT max(Id) AS n FROM KitCheckouts')[0]!['n'])));
    const [[inKit]] = s.records(drill) as [[number]];
    assert.deepEqual(await asks(s, inKit), [[a], false]);
    await s.writeOff(inKit, a);
    assert.deepEqual(s.counters(drill), { quantity: 3, checkedOut: 0, lost: 0 });
    // Two records in one check place: nobody can tell them apart, and the piece gets one of them
    const b = s.add(drill, 'B');
    await s.move(list([row(drill)], { locationId: s.returns }));
    await s.move(list([row(drill)], { locationId: s.returns }));
    const held = s.records(drill).filter((r) => r[3] === 'out').map((r) => Number(r[0]));
    for (const id of held) await s.lose(id);
    assert.deepEqual(await asks(s, held[0]!), [[b], false]);
    await s.writeOff(held[0]!, b);
    assert.deepEqual([s.counters(drill), s.unit(b)['LeftStock']], [{ quantity: 2, checkedOut: 0, lost: 1 }, 1]);
});

books('two lost in one check place: a piece that can only be the other one comes first, too', async (s) => {
    const drill = s.reusable('Drill', 5), at = (minutes: number) => ({ now: NOW + minutes * 60_000 }), text = (minutes: number): string => efDate(new Date(at(minutes).now)), inCheck = () => list([row(drill)], { locationId: s.returns });
    const cameBack = (unit: number, minutes: number): void => sql(s.file, `INSERT INTO CheckoutRecords (InventoryItemId, CheckedOutBy, Quantity, CheckedOutAt, CheckedInAt, IsLost, UnitId)
        VALUES (?, 'Kim', 1, ?, ?, 0, ?)`, drill, text(0), text(minutes), unit);
    await s.move(inCheck(), at(0));
    await s.move(inCheck(), at(2));
    // Numbered after both, so by that each can be on either; B came back between them, the others after them
    const [a, b, c] = ['A', 'B', 'C'].map((serial) => s.add(drill, serial, { CreatedAt: text(4) })) as [number, number, number];
    cameBack(b, 1);
    cameBack(a, 3);
    cameBack(c, 3);
    const [first, second] = s.records(drill).filter((r) => r[3] === 'out').map((r) => Number(r[0])) as [number, number];
    for (const id of [first, second]) await s.lose(id);
    assert.deepEqual([a, b, c].map((unit) => s.canBe(unit).lost), [[], [second], []]);
    for (const id of [first, second]) assert.deepEqual((await asks(s, id))[0], [b, a, c]);
});

test('a machine with parts in it is named: refused, and nothing is written', async (t) => {
    const s = machines(t), laptop = s.machine('Laptop', 'L1', 2), part = s.install(s.drill('RAM', 4), laptop.ref, { text: 'Laptop (S/N L1)' }), record = await s.out(laptop.item);
    await s.lose(record);
    assert.deepEqual(await asks(s, record), [[laptop.unit], false]);
    await s.refuses(() => s.writeOff(record, laptop.unit), '1 part is still installed in Laptop (S/N L1). Take it out first.');
    await s.back(part);
    await s.book((c) => writeOff(c, record, null, laptop.unit));
    assert.equal(s.unit(laptop.unit)['LeftStock'], 1);
    s.sound();
});
