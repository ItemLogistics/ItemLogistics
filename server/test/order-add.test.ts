// Something set aside in a prepared order (#454, src/stock/order-add.ts): by item and number, one numbered piece from the shelf or from a check
// place, one of which it is asked where it was, and a consumable. What is counted before and after, who is told, and what is refused.
import assert from 'node:assert/strict';
import { apiDate } from '../src/lib/answers.ts';
import { type Choice, Question } from '../src/stock/change.ts';
import { linkRecord } from '../src/stock/records.ts';
import { reopen } from '../src/stock/reopen.ts';
import { numberMachine } from '../src/stock/unit-edit.ts';
import { sendOut } from '../src/modules/maintenance/maintenance.ts';
import { belongs, line, requestId, withOrders, type Orders } from './order-helpers.ts';
import { list, row } from './scan-helpers.ts';
import { NOW_TEXT, rows, sql } from './stock-helpers.ts';

/** The question a booking ends with, and that nothing is written: who can have the piece, and how many there are. */
async function asked(s: Orders, booking: () => Promise<unknown>): Promise<Choice[]> {
    const before = s.everything();
    let choices: readonly Choice[] = [];
    await assert.rejects(booking(), (error: Error) => {
        assert.ok(error instanceof Question, error.message);
        assert.equal(error.ask, 'where');
        choices = error.choices!;
        return true;
    });
    assert.equal(s.everything(), before);
    return [...choices];
}
const openOf = (s: Orders, item: number, by: string): number => Number(rows(s.file, 'SELECT max(Id) AS n FROM CheckoutRecords WHERE InventoryItemId = ? AND CheckedOutBy = ? AND CheckedInAt IS NULL', item, by)[0]!['n']);

withOrders('pieces without a number: they count as out, are in check without a place, and nobody is told', async (s) => {
    const drill = s.drill('Drill', 10), id = await s.make();
    s.fresh();
    const added = await s.aside(id, drill, 4);
    assert.deepEqual(added, { id, line: { itemId: drill, name: 'Drill', sku: null, consumable: false, unitId: null, serialNumber: null, quantity: 4 }, wasInCheckAt: null });
    assert.deepEqual([s.counted(drill), s.holders(drill), s.messages(), s.movements()], [[10, 4, 6], [`Prepared order ${id}: 4`], [], []]);
    const [record] = s.recordsOf(drill);
    assert.deepEqual(['CheckedOutAt', 'ClientId', 'JobNumber', 'Notes', 'UnitId', 'KitCheckoutId'].map((column) => record![column]), [NOW_TEXT, null, null, null, null, null]);
    assert.deepEqual(rows(s.file, 'SELECT CheckoutRecordId, LocationId FROM CheckRecords').map((r) => Object.values(r)), [[record!['Id'], null]]);
    // More of the same is the same line
    assert.equal((await s.aside(id, drill, 2)).line.quantity, 6);
    assert.deepEqual([s.has(id), s.counted(drill), s.details()], [['6x Drill'], [10, 6, 4], [`4x 'Drill' set aside in 'Prepared order ${id}'`, `2x 'Drill' set aside in 'Prepared order ${id}'`]]);
    // Another order is another line, and nobody can take what is in one
    const other = await s.make();
    await s.aside(other, drill, 4);
    await s.refused(() => s.aside(other, drill), 'Only 0 available. Cannot check out 1.');
    await s.refused(() => s.out(drill), 'Only 0 available. Cannot check out 1.');
    assert.deepEqual([s.has(id), s.has(other)], [['6x Drill'], ['4x Drill']]);
});

withOrders('refused as a checkout is, and a kit, a wrong quantity and an order that is not open', async (s) => {
    const drill = s.drill('Drill', 3), a = s.add(drill, 'A'), glue = s.consumable('Glue', 5), kit = s.kit('Set', [[drill, 1]]), id = await s.make();
    await s.refused(() => s.aside(id, kit), 'Set is a kit. Add its parts one by one.');
    await s.refused(() => s.aside(id, 999), 'Item not found.');
    for (const none of [0, -1]) await s.refused(() => s.aside(id, drill, none), 'Quantity must be at least 1.');
    await s.refused(() => s.aside(id, drill, 1_000_001), 'Quantity must be at most 1000000.');
    await s.refused(() => s.aside(id, drill, 2, a), 'The quantity of a piece with a serial number is always 1.');
    await s.refused(() => s.aside(id, drill, 1, 999), 'This serial number no longer exists.');
    await s.refused(() => s.aside(id, glue, 1, a), 'This serial number no longer exists.');
    await s.refused(() => s.aside(id, drill, 4), 'Only 3 available. Cannot check out 4.');
    // Two of the three have no number
    await s.refused(() => s.aside(id, drill, 3), await s.out(drill, null, { quantity: 3 }).then(() => '', (error: Error) => error.message));
    await s.refused(() => s.aside(99, drill), 'Prepared order not found.');
    await s.cancel(id);
    await s.refused(() => s.aside(id, drill), 'This prepared order was already cancelled.');
    const done = await s.make();
    await s.aside(done, drill);
    await s.hand(done);
    await s.refused(() => s.aside(done, drill), 'This prepared order was already handed over.');
});

withOrders('what maintenance has is not there', async (s) => {
    const drill = s.drill('Drill', 3), id = await s.make();
    await s.book((c) => sendOut(c, { itemId: drill, quantity: 2, vendorId: null, notes: null }));
    await s.refused(() => s.aside(id, drill, 2), 'Only 1 available. Cannot check out 2.');
    await s.aside(id, drill);
});

withOrders('a numbered piece is a line of its own; twice is refused, and so is one that is out, lost or in another order', async (s) => {
    const drill = s.drill('Drill', 5), [a, b, c] = [s.add(drill, 'A'), s.add(drill, 'B'), s.add(drill, 'C')], id = await s.make(), other = await s.make();
    const { line: got } = await s.aside(id, drill, 1, a);
    assert.deepEqual([got.unitId, got.serialNumber, got.quantity], [a, 'A', 1]);
    await s.aside(id, drill, 2);
    assert.deepEqual([s.has(id), s.counted(drill)], [['2x Drill', 'Drill A'], [5, 3, 2]]);
    await s.refused(() => s.aside(id, drill, 1, a), 'S/N A is already in this prepared order.');
    await s.refused(() => s.aside(other, drill, 1, a), belongs('Drill (S/N A)', id));
    await s.out(drill, b, { by: 'Anna', recordId: 0 });
    await s.refused(() => s.aside(id, drill, 1, b), 'S/N B is already checked out to Anna.');
    await s.lose(await s.out(drill, c, { by: 'Ben', recordId: 0 }));
    await s.refused(() => s.aside(id, drill, 1, c), 'S/N C is marked as lost. Mark it as found first.');
});

withOrders('a numbered piece in check at a place goes in with one booking: released there, and the answer names the place', async (s) => {
    const drill = s.drill('Drill', 2), a = s.add(drill, 'A'), id = await s.make();
    await s.move(list([row(drill, 1, { unitId: a })], { locationId: s.returns }));
    s.fresh();
    assert.equal((await s.aside(id, drill, 1, a)).wasInCheckAt, 'Returns');
    assert.deepEqual([s.details(), s.messages(), s.counted(drill)], [[`1x 'Drill (S/N A)' checked and back in stock`, `1x 'Drill (S/N A)' set aside in 'Prepared order ${id}'`], [], [2, 1, 1]]);
    const [check, held] = s.recordsOf(drill);
    assert.deepEqual([check!['CheckedInAt'], held!['CheckedOutAt'], held!['CheckedInAt']], [NOW_TEXT, NOW_TEXT, null]);
    await s.refused(() => s.book((c) => reopen(c, { recordId: Number(check!['Id']), checkedInAt: apiDate(NOW_TEXT), notes: null })), 'This check-in can no longer be undone.');
    // It is where the record says, also when nothing of the item is on the shelf
    const saw = s.drill('Saw', 1), b = s.add(saw, 'B');
    await s.move(list([row(saw, 1, { unitId: b })], { locationId: s.returns }));
    await s.aside(id, saw, 1, b);
    assert.deepEqual(s.counted(saw), [1, 1, 0]);
});

withOrders('the same request again sets aside once, and gives the same answer', async (s) => {
    const drill = s.drill(), id = await s.make(), request = requestId(), again = () => s.aside(id, drill, 2, null, { requestId: request });
    const first = await again();
    assert.deepEqual([await again(), s.has(id), s.counted(drill)], [first, ['2x Drill'], [10, 2, 8]]);
    // Two at once
    const both = requestId(), [one, two] = await Promise.all([0, 1].map(() => s.aside(id, drill, 1, null, { requestId: both })));
    assert.deepEqual([one, s.has(id)], [two, ['3x Drill']]);
});

withOrders('two people scan the same piece: the second is refused', async (s) => {
    const drill = s.drill('Drill', 1), a = s.add(drill, 'A'), id = await s.make();
    const done = await Promise.allSettled([s.aside(id, drill, 1, a), s.aside(id, drill, 1, a)]);
    assert.deepEqual(done.map((d) => (d.status === 'rejected' ? (d.reason as Error).message : 'in')).sort(), ['S/N A is already in this prepared order.', 'in']);
    assert.deepEqual(s.counted(drill), [1, 1, 0]);
});

withOrders('at most 500 lines: the last one goes in, one more is refused, and more of a line that is there is none', async (s) => {
    const id = await s.make(), items = Array.from({ length: 501 }, (_, i) => s.drill(`Item ${i}`, 3));
    // The rows of 499 lines as setAside writes them
    for (const item of items.slice(0, 499)) {
        sql(s.file, `INSERT INTO CheckoutRecords (InventoryItemId, CheckedOutBy, Quantity, CheckedOutAt, IsLost) VALUES (?, ?, 1, ?, 0)`, item, `Prepared order ${id}`, NOW_TEXT);
        const record = Number(rows(s.file, 'SELECT max(Id) AS n FROM CheckoutRecords')[0]!['n']);
        sql(s.file, 'INSERT INTO CheckRecords (CheckoutRecordId, LocationId) VALUES (?, NULL)', record);
        sql(s.file, 'INSERT INTO PreparedRecords (CheckoutRecordId, OrderId) VALUES (?, ?)', record, id);
        sql(s.file, 'UPDATE InventoryItems SET CheckedOutCount = 1 WHERE Id = ?', item);
    }
    await s.aside(id, items[499]!);
    await s.refused(() => s.aside(id, items[500]!), 'A prepared order can have at most 500 lines.');
    await s.aside(id, items[0]!);
    assert.equal(s.lines(id).length, 500);
    assert.equal((await s.hand(id)).outcome, 'HandedOver');
    assert.equal(s.handed(id).length, 500);
});

// ── Where a piece was ──

/** A number entered after what is out went out, so it can be one of those. */
const LATER = { CreatedAt: '2026-12-16 08:00:00' };

withOrders('several places are possible: it asks with each of them, and the shelf is an answer', async (s) => {
    const drill = s.drill('Drill', 4), id = await s.make(), other = await s.make();
    await s.out(drill, null, { by: 'Anna' });
    await s.check(drill, 1, 0);
    await s.aside(other, drill);
    const a = s.add(drill, 'A', LATER), choices = await asked(s, () => s.aside(id, drill, 1, a));
    assert.deepEqual(choices.map(({ recordId: _, ...choice }) => choice), [
        { holder: 'Shelf A', quantity: 1 }, { holder: 'Anna', quantity: 1 }, { holder: 'Returns', quantity: 1, check: true }, { holder: `Prepared order ${other}`, quantity: 1 }]);
    assert.equal(choices[0]!.recordId, 0);
    // Nothing is said by an answer that no longer holds
    assert.deepEqual(await asked(s, () => s.aside(id, drill, 1, a, { recordId: 9_999 })), choices);
    await s.aside(id, drill, 1, a, { recordId: 0 });
    assert.deepEqual([s.has(id), s.counted(drill)], [['Drill A'], [4, 4, 0]]);
});

withOrders('it was in check without a number: that record gets the number and goes in', async (s) => {
    const drill = s.drill('Drill', 3), id = await s.make();
    await s.check(drill, 2);
    const a = s.add(drill, 'A', LATER), [, check] = await asked(s, () => s.aside(id, drill, 1, a));
    s.fresh();
    assert.equal((await s.aside(id, drill, 1, a, { recordId: check!.recordId })).wasInCheckAt, 'Returns');
    assert.deepEqual([s.has(id), s.holders(drill), s.counted(drill)], [['Drill A'], ['In check: Returns: 1', `Prepared order ${id}: 1`], [3, 2, 1]]);
    assert.deepEqual(s.details(), ["'Drill (S/N A)' is the piece held by 'In check: Returns'", "1x 'Drill (S/N A)' checked and back in stock", `1x 'Drill (S/N A)' set aside in 'Prepared order ${id}'`]);
});

withOrders('it is one of those in this order already: that one gets the number, and nothing else is set aside', async (s) => {
    const drill = s.drill('Drill', 4), id = await s.make();
    await s.aside(id, drill, 3);
    const a = s.add(drill, 'A', LATER), [, here] = await asked(s, () => s.aside(id, drill, 1, a));
    s.fresh();
    const { line: got, wasInCheckAt } = await s.aside(id, drill, 1, a, { recordId: here!.recordId });
    assert.deepEqual([got.unitId, wasInCheckAt, s.has(id), s.counted(drill)], [a, null, ['2x Drill', 'Drill A'], [4, 3, 1]]);
    assert.deepEqual(s.details(), [`'Drill (S/N A)' is the piece held by 'Prepared order ${id}'`]);
    await s.refused(() => s.aside(id, drill, 1, a), 'S/N A is already in this prepared order.');
});

withOrders('a person, another order or a lost record is no place to take it from', async (s) => {
    const drill = s.drill('Drill', 5), id = await s.make(), other = await s.make();
    await s.out(drill, null, { by: 'Anna' });
    await s.aside(other, drill);
    const a = s.add(drill, 'A', LATER);
    await asked(s, () => s.aside(id, drill, 1, a));
    await s.refused(() => s.aside(id, drill, 1, a, { recordId: openOf(s, drill, 'Anna') }), 'S/N A is already checked out to Anna.');
    await s.refused(() => s.aside(id, drill, 1, a, { recordId: openOf(s, drill, `Prepared order ${other}`) }), belongs('Drill (S/N A)', other));
    // Only a lost one can be it
    const saw = s.drill('Saw', 1), lost = await s.out(saw, null, { by: 'Ben' });
    await s.lose(lost);
    const b = s.add(saw, 'B', LATER);
    await s.refused(() => s.aside(id, saw, 1, b), 'S/N B is marked as lost. Mark it as found first.');
});

withOrders('only one place is possible: nothing is asked', async (s) => {
    const drill = s.drill('Drill', 1), saw = s.drill('Saw', 1), rasp = s.drill('Rasp', 1), id = await s.make(), other = await s.make();
    await s.check(drill);
    const a = s.add(drill, 'A', LATER);
    assert.equal((await s.aside(id, drill, 1, a)).wasInCheckAt, 'Returns');
    await s.aside(id, saw);
    const b = s.add(saw, 'B', LATER);
    await s.aside(id, saw, 1, b);
    assert.deepEqual([s.has(id), s.counted(saw)], [['Drill A', 'Saw B'], [1, 1, 0]]);
    await s.aside(other, rasp);
    const c = s.add(rasp, 'C', LATER);
    await s.refused(() => s.aside(id, rasp, 1, c), belongs('Rasp (S/N C)', other));
});

// ── A number given in the order ──

for (const quantity of [1, 3]) withOrders(`a number given in the order, of ${quantity}: the piece stays in it, and goes out with its number`, async (s) => {
    const server = s.drill('Server', 4), id = await s.make();
    await s.aside(id, server, quantity);
    const [{ Id: record }] = s.recordsOf(server) as [{ Id: number }];
    // As the scan window does it before parts go in, asked where it is, with the order as an answer
    let ask: readonly Choice[] = [];
    await assert.rejects(s.book((c) => numberMachine(c, { itemId: server, number: 'N1' })), (error: Question) => (ask = error.choices!, true));
    assert.deepEqual(ask.map(({ holder, quantity: n, check }) => [holder, n, check]), [['Shelf A', 4 - quantity, undefined], [`Prepared order ${id}`, quantity, undefined]]);
    const { id: n1 } = await s.book((c) => numberMachine(c, { itemId: server, number: 'N1', recordId: Number(record) }));
    assert.deepEqual([s.has(id), s.counted(server)], [quantity === 1 ? ['Server N1'] : ['2x Server', 'Server N1'], [4, quantity, 4 - quantity]]);
    if (quantity === 3) {
        // By the record too, as "Which piece is it?" of a checkout does
        const n2 = s.add(server, 'N2', LATER), rest = openOf(s, server, `Prepared order ${id}`), without = rows(s.file, 'SELECT Id FROM CheckoutRecords WHERE UnitId IS NULL AND CheckedInAt IS NULL')[0]!['Id'];
        assert.ok(rest);
        await s.book((c) => linkRecord(c, Number(without), n2));
        assert.deepEqual(s.has(id), ['1x Server', 'Server N1', 'Server N2']);
    }
    await s.move(list([row(s.drill('RAM', 2), 2)], { intoUnitId: n1 }));
    await s.hand(id);
    assert.deepEqual(s.counted(server), [4, quantity, 4 - quantity]);
    assert.deepEqual(s.handed(id), quantity === 1 ? ['Server N1'] : ['1x Server', 'Server N1', 'Server N2']);
    assert.ok(s.holders(server).every((holder) => holder === 'Miller: 1'));
});

// ── Consumables ──

withOrders('a consumable leaves the stock: the item is updated, and nothing is used', async (s) => {
    const glue = s.consumable('Glue', 10, 6), id = await s.make();
    s.fresh();
    assert.equal((await s.aside(id, glue, 3)).line.quantity, 3);
    assert.deepEqual([s.counters(glue).quantity, s.recordsOf(glue), s.movements(), s.details()], [7, [], [], [`3x 'Glue' set aside in 'Prepared order ${id}'`]]);
    assert.deepEqual(s.messages(), [['event', 'item.updated', { item: { id: glue, name: 'Glue', sku: null, quantity: 7 }, actor: 'alex' }]]);
    // At its minimum it says so, as a use does
    await s.aside(id, glue, 2);
    assert.deepEqual([s.has(id), s.named().slice(1)], [['5x Glue'], ['event item.updated', 'notice lowstock', 'event item.lowstock']]);
    await s.refused(() => s.aside(id, glue, 6), 'Only 5 in stock. Cannot consume 6.');
    await s.aside(id, glue, 5);
    assert.deepEqual([s.counters(glue).quantity, s.lines(id)[0]!.consumable, rows(s.file, 'SELECT Quantity, HandedOver FROM PreparedConsumables').map((r) => Object.values(r))], [0, true, [[10, 0]]]);
    await s.putBack(id, line(glue, 10));
    assert.equal(s.counters(glue).quantity, 10);
});
