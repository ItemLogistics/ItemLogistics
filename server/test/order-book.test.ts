// What is set aside leaves its order (#454, src/stock/order-book.ts): put back, handed over in one step or several, or all at once when it is
// cancelled. The stock after each step, who is told and what an ended order still shows; requests sent twice, and two people at one order.
import assert from 'node:assert/strict';
import { apiDate } from '../src/lib/answers.ts';
import { sendOut } from '../src/modules/maintenance/maintenance.ts';
import { checkOutKit } from '../src/modules/kits/kit-book.ts';
import { convertItem } from '../src/stock/item-convert.ts';
import { deleteItem } from '../src/stock/item-delete.ts';
import { INT_MAX } from '../src/stock/consume.ts';
import { handOver } from '../src/stock/order-book.ts';
import { checkIn } from '../src/stock/records.ts';
import { reopen } from '../src/stock/reopen.ts';
import { CHANGED, line, namesOf, requestId, withOrders, type Orders } from './order-helpers.ts';
import { list, row } from './scan-helpers.ts';
import { NOW } from './step7-helpers.ts';
import { NOW_TEXT, rows, sql } from './stock-helpers.ts';

const HANDED_OVER = 'This prepared order was already handed over.', CANCELLED = 'This prepared order was already cancelled.';
/** 6 drills with two numbers, 10 glue and 3 saws in stock; in the order 3 drills, one of them A, and 4 glue. */
async function filled(s: Orders) {
    s.client(5, 'C-5', 'Anna', 'Miller');
    const drill = s.drill('Drill', 6), a = s.add(drill, 'A'), b = s.add(drill, 'B'), glue = s.consumable('Glue', 10), id = await s.make({ clientId: 5, forName: null, jobNumber: 'J-7' });
    await s.aside(id, drill, 2);
    await s.aside(id, drill, 1, a);
    await s.aside(id, glue, 4);
    assert.deepEqual([s.has(id), s.counted(drill), s.counters(glue).quantity], [['2x Drill', 'Drill A', '4x Glue'], [6, 3, 3], 6]);
    s.fresh();
    return { drill, a, b, glue, id };
}
const consumed = (s: Orders): unknown[] => rows(s.file, 'SELECT Quantity, HandedOver FROM PreparedConsumables ORDER BY Id').map((r) => Object.values(r));

withOrders('put back: a part, a numbered piece, a consumable; the order stays open to the last piece, and nobody is told of a return', async (s) => {
    const { drill, a, glue, id } = await filled(s);
    assert.deepEqual(await s.putBack(id, line(drill)), { id, outcome: null });
    assert.deepEqual([s.has(id), s.counted(drill)], [['1x Drill', 'Drill A', '4x Glue'], [6, 2, 4]]);
    await s.putBack(id, line(drill, 1, a));
    await s.putBack(id, line(glue, 3));
    assert.deepEqual([s.has(id), s.counters(glue).quantity, consumed(s)], [['1x Drill', '1x Glue'], 9, [[1, 0]]]);
    assert.deepEqual(s.messages(), [['event', 'item.updated', { item: { id: glue, name: 'Glue', sku: null, quantity: 9 }, actor: 'alex' }]]);
    await s.refused(() => s.putBack(id, line(glue, 2)), CHANGED);
    await s.refused(() => s.putBack(id, line(drill, 1, a)), CHANGED);
    await s.refused(() => s.putBack(id, line(drill, 0)), 'Quantity must be at least 1.');
    await s.putBack(id, line(glue));
    await s.putBack(id, line(drill));
    assert.deepEqual([s.has(id), s.order(id).outcome, s.counted(drill), s.counters(glue).quantity, s.movements()], [[], null, [6, 0, 6], 10, []]);
    assert.deepEqual([consumed(s), rows(s.file, 'SELECT * FROM PreparedRecords')], [[], []], 'nothing of it is kept');
    await s.aside(id, drill, 1, a);
    assert.deepEqual(s.has(id), ['Drill A'], 'and the order goes on');
});

withOrders('one line on three records: lowered to 2, handed over as one checkout, and each piece is certain then', async (s) => {
    const drill = s.drill('Drill', 6), a = s.add(drill, 'A'), id = await s.make();
    for (const quantity of [1, 2, 1]) await s.aside(id, drill, quantity);
    await s.aside(id, drill, 1, a);
    assert.deepEqual([s.has(id), s.counted(drill)], [['4x Drill', 'Drill A'], [6, 5, 1]]);
    await s.putBack(id, line(drill, 2));
    assert.deepEqual([s.has(id), s.counted(drill)], [['2x Drill', 'Drill A'], [6, 3, 3]]);
    await s.hand(id);
    assert.deepEqual([s.holders(drill), s.counted(drill), s.maybeOut(a)], [['Miller: 2', 'Miller: 1'], [6, 3, 3], false]);
    await s.back(Number(s.recordsOf(drill).at(-1)!['Id']));
    assert.equal(s.maybeOut(a), false, 'back from the client for certain, as those without a number went out beside it');
});

withOrders('put back of a consumable: never above the largest quantity', async (s) => {
    const glue = s.consumable('Glue', 5), id = await s.make();
    await s.aside(id, glue, 2);
    sql(s.file, 'UPDATE InventoryItems SET Quantity = ? WHERE Id = ?', INT_MAX - 1, glue);
    await s.refused(() => s.putBack(id, line(glue, 2)), `Quantity must be at most ${INT_MAX}.`);
    await s.refused(() => s.cancel(id), `Quantity must be at most ${INT_MAX}.`);
    await s.putBack(id, line(glue));
    assert.equal(s.counters(glue).quantity, INT_MAX);
});

withOrders('handed over whole: ordinary checkouts of the client and the job, one push, one movement and one event for the consumable', async (s) => {
    const { drill, a, glue, id } = await filled(s);
    assert.deepEqual(await s.hand(id), { id, outcome: 'HandedOver' });
    assert.deepEqual([s.counted(drill), s.counters(glue).quantity], [[6, 3, 3], 6], 'the stock knew it already');
    const loans = s.recordsOf(drill).filter((r) => r['CheckedInAt'] === null);
    assert.deepEqual(loans.map((r) => ['CheckedOutBy', 'ClientId', 'JobNumber', 'Quantity', 'UnitId', 'CheckedOutAt', 'Notes'].map((column) => r[column])),
        [['Anna Miller', 5, 'J-7', 2, null, NOW_TEXT, null], ['Anna Miller', 5, 'J-7', 1, a, NOW_TEXT, null]]);
    assert.deepEqual(rows(s.file, 'SELECT CheckoutRecordId FROM CheckRecords WHERE CheckoutRecordId IN (SELECT Id FROM CheckoutRecords WHERE CheckedInAt IS NULL)'), []);
    assert.deepEqual(s.movements().map((m) => ['ChangeType', 'Quantity', 'JobNumber', 'ClientId', 'UsedBy', 'Username', 'Notes', 'KitCheckoutId'].map((column) => m[column])), [['Consume', 4, 'J-7', 5, 'Anna Miller', 'alex', null, null]]);
    assert.deepEqual(s.named(), ['event item.checkout', 'event item.checkout', 'event item.consumed', 'notice batch']);
    assert.deepEqual(s.messages()[2]![2], { item: { id: glue, name: 'Glue', sku: null, quantity: 6 }, actor: 'alex', quantity: 4, notes: null });
    const { endedAt, endedBy, outcome } = s.order(id);
    assert.deepEqual([endedAt, endedBy, outcome], [NOW_TEXT, 'alex', 'HandedOver']);
    assert.deepEqual([s.lines(id), s.handed(id), s.went(id), consumed(s)], [[], ['2x Drill', 'Drill A', '4x Glue'], [], [[0, 4]]]);
    // Back from the client as every other loan
    await s.back(Number(loans[1]!['Id']));
    assert.deepEqual([s.counted(drill), s.handed(id)], [[6, 2, 4], ['2x Drill', 'Drill A', '4x Glue']]);
});

withOrders('handed over in parts: the rest stays in the order, and the last part ends it', async (s) => {
    const { drill, a, glue, id } = await filled(s);
    assert.deepEqual(await s.hand(id, [line(drill), line(glue, 3)]), { id, outcome: null });
    assert.deepEqual([s.has(id), s.handed(id), consumed(s), s.movements().length], [['1x Drill', 'Drill A', '1x Glue'], ['1x Drill', '3x Glue'], [[1, 3]], 1]);
    // The same line in two parts is one checkout
    await s.aside(id, drill);
    await s.hand(id, [line(drill), line(drill, 1, a), line(drill)]);
    assert.deepEqual([s.has(id), s.holders(drill)], [['1x Glue'], ['Anna Miller: 1', 'Anna Miller: 2', 'Anna Miller: 1']]);
    assert.equal((await s.hand(id)).outcome, 'HandedOver');
    assert.deepEqual([consumed(s), s.movements().map((m) => m['Quantity']), s.counters(glue).quantity, s.counted(drill)], [[[0, 4]], [3, 1], 6, [6, 4, 2]]);
    for (const again of [() => s.hand(id, [line(drill)]), () => s.cancel(id), () => s.putBack(id, line(drill)), () => s.aside(id, drill)]) await s.refused(again, HANDED_OVER);
});

withOrders('a consumable: of 5 set aside 3 handed over and 2 put back, and what was handed over stays known', async (s) => {
    const glue = s.consumable('Glue', 8), id = await s.make();
    await s.aside(id, glue, 5);
    await s.hand(id, [line(glue, 3)]);
    await s.putBack(id, line(glue, 2));
    assert.deepEqual([s.counters(glue).quantity, consumed(s), s.has(id), s.handed(id), s.order(id).outcome], [5, [[0, 3]], [], ['3x Glue'], null]);
    // More goes in again, in the same row
    await s.aside(id, glue);
    assert.deepEqual([consumed(s), s.has(id)], [[[1, 3]], ['1x Glue']]);
    assert.deepEqual(await s.cancel(id), { id, outcome: 'HandedOver' });
    assert.deepEqual([s.handed(id), s.went(id), s.counters(glue).quantity, s.movements().map((m) => m['Quantity'])], [['3x Glue'], ['1x Glue'], 5, [3]]);
});

withOrders('refused as a whole: nothing named, more than there is, another client, name or job than the page showed', async (s) => {
    const { drill, a, b, glue, id } = await filled(s);
    await s.refused(() => s.hand(id, []), 'Nothing is chosen to hand over.');
    for (const wrong of [[line(drill, 3)], [line(drill, 1, b)], [line(drill, 1, a), line(glue, 5)], [line(drill, 1, a), line(drill, 1, a)], [line(999)], [line(drill, 2), line(drill)]])
        await s.refused(() => s.hand(id, wrong), CHANGED);
    await s.refused(() => s.hand(id, [line(drill, 0)]), 'Quantity must be at least 1.');
    for (const as of [{ clientId: null }, { clientId: 6 }, { forName: 'Anna' }, { jobNumber: null }, { jobNumber: 'J-8' }]) await s.refused(() => s.hand(id, null, as), CHANGED);
    // A colleague changed who gets it since the page was opened
    const shown = s.order(id);
    await s.change(id, { forName: 'Workshop', jobNumber: 'J-7' });
    await s.refused(() => s.hand(id, null, { clientId: shown.client!.id, forName: shown.forName }), CHANGED);
    await s.hand(id);
    assert.deepEqual(s.recordsOf(drill).filter((r) => r['CheckedInAt'] === null).map((r) => [r['CheckedOutBy'], r['ClientId']]), [['Workshop', null], ['Workshop', null]]);
    await s.refused(() => s.book((c) => handOver(c, 99, { requestId: requestId(), lines: [line(drill)], clientId: null, forName: 'x', jobNumber: null })), 'Prepared order not found.');
});

// What a kit and maintenance take is counted only, so it can be what the order needs: 3 drills, 2 of them set aside without a number, and the last one goes
for (const how of ['a kit', 'a maintenance visit'] as const) for (const [numbers, serials] of [['no', []], ['some', ['A']], ['only', ['A', 'B', 'C']]] as const)
    withOrders(`the shelf is not asked: ${how} took the last piece by count, of an item with ${numbers} serial numbers`, async (s) => {
        const drill = s.drill('Drill', 3), id = await s.make();
        await s.aside(id, drill, 2);
        // On the shelf, or entered since for pieces that are in the order
        for (const serial of serials) s.add(drill, serial, { CreatedAt: serial === 'A' ? '2026-12-01 08:00:00' : '2026-12-16 08:00:00' });
        if (how === 'a kit') {
            const kit = s.kit('Set', [[drill, 1]]);
            await s.book((c) => checkOutKit(c, { kitId: kit, checkedOutBy: 'Bea', quantity: 1, clientId: null, notes: null, allowPartialFallback: false, jobNumber: null }));
        } else await s.book((c) => sendOut(c, { itemId: drill, quantity: 1, vendorId: null, notes: null }));
        const out = how === 'a kit' ? 1 : 0;
        await s.refused(() => s.out(drill), 'Only 0 available. Cannot check out 1.');
        await s.hand(id, [line(drill)]);
        assert.deepEqual([s.has(id), s.counted(drill)], [['1x Drill'], [3, 2 + out, 1 - out]]);
        assert.deepEqual(await s.hand(id), { id, outcome: 'HandedOver' });
        assert.deepEqual([s.counted(drill), s.holders(drill)], [[3, 2 + out, 1 - out], [...(how === 'a kit' ? ['Bea: 1'] : []), 'Miller: 1', 'Miller: 1']]);
        assert.equal(s.item(drill)['OutForMaintenanceCount'], 1 - out);
    });

withOrders('a consumable that is none any more: not handed over nor set aside again, only put back', async (s) => {
    const glue = s.consumable('Glue', 10), drill = s.drill(), id = await s.make();
    await s.aside(id, glue, 4);
    await s.aside(id, drill);
    await s.refused(() => s.book((c) => convertItem(c, glue)), `Cannot convert: prepared order ${id} has pieces of it. Put them back first.`);
    // An older release can do it
    sql(s.file, 'UPDATE InventoryItems SET ItemType = 1, CheckedOutCount = 0, LostCount = 0, OutForMaintenanceCount = 0 WHERE Id = ?', glue);
    const why = 'Glue is no longer a consumable. Put it back and set it aside again.';
    await s.refused(() => s.hand(id), why);
    await s.refused(() => s.aside(id, glue), why);
    await s.hand(id, [line(drill)]);
    await s.putBack(id, line(glue, 4));
    assert.deepEqual([s.counted(glue), consumed(s)], [[10, 0, 10], []]);
    await s.aside(id, glue, 2);
    assert.deepEqual([s.has(id), s.lines(id)[0]!.consumable, s.counted(glue)], [['2x Glue'], false, [10, 2, 8]]);
});

withOrders('cancelled: everything goes back, nobody is told of a return, and the order still says what was in it', async (s) => {
    const { drill, a, glue, id } = await filled(s), lines = s.lines(id);
    assert.deepEqual(await s.cancel(id), { id, outcome: 'Cancelled' });
    assert.deepEqual([s.counted(drill), s.counters(glue).quantity, s.holders(drill), s.movements(), s.named()], [[6, 0, 6], 10, [], [], ['event item.updated']]);
    assert.deepEqual([s.lines(id), s.handed(id), s.went(id), consumed(s)], [[], [], ['2x Drill', 'Drill A', '4x Glue'], [[4, 0]]]);
    assert.deepEqual(namesOf(lines), [line(drill, 2), line(drill, 1, a), line(glue, 4)]);
    await s.refused(() => s.cancel(id, []), CANCELLED);
    // It holds nothing: the pieces go anywhere, and what is in another order is not in this one
    const other = await s.make();
    await s.aside(other, drill, 4);
    await s.aside(other, glue, 10);
    assert.deepEqual([s.went(id), s.has(other), s.counters(glue).quantity], [['2x Drill', 'Drill A', '4x Glue'], ['4x Drill', '10x Glue'], 0]);
});

withOrders('cancelled with something the page did not show, or another number of it: refused; an empty order goes too', async (s) => {
    const { drill, a, glue, id } = await filled(s), all = namesOf(s.lines(id));
    for (const wrong of [[], all.slice(1), [line(drill), line(drill, 1, a), line(glue, 4)], [...all, line(999)], [...all, line(drill)]]) await s.refused(() => s.cancel(id, wrong), CHANGED);
    await s.refused(() => s.cancel(id, null, 999), 'This location no longer exists.');
    await s.cancel(id, [line(drill), line(drill), ...all.slice(1)]);
    const empty = await s.make();
    assert.equal((await s.cancel(empty)).outcome, 'Cancelled');
    assert.deepEqual([s.went(empty), s.handed(empty)], [[], []]);
});

withOrders('cancelled after a part was handed over: it ends as handed over, as somebody has that part', async (s) => {
    const { drill, a, id } = await filled(s);
    await s.hand(id, [line(drill, 1, a)]);
    assert.deepEqual(await s.cancel(id), { id, outcome: 'HandedOver' });
    assert.deepEqual([s.handed(id), s.went(id), s.holders(drill), s.details().at(-1)], [['Drill A'], ['2x Drill', '4x Glue'], ['Anna Miller: 1'], `'Prepared order ${id}' finished`]);
});

withOrders('the item of everything that was handed over is deleted before the order is cancelled: it still ends as handed over', async (s) => {
    const drill = s.drill('Drill', 2), glue = s.consumable('Glue', 5);
    for (const [gone, rest] of [[glue, drill], [s.drill('Saw', 2), drill]] as const) {
        const id = await s.make();
        await s.aside(id, gone, 2);
        await s.aside(id, rest);
        await s.hand(id, [line(gone, 2)]);
        assert.equal(s.order(id).handedOverAt, NOW_TEXT);
        for (const { Id, CheckedInAt } of s.recordsOf(gone)) if (CheckedInAt === null) await s.back(Number(Id));
        await s.book((c) => deleteItem(c, gone));
        assert.deepEqual([s.handed(id), s.has(id)], [[], ['1x Drill']]);
        assert.deepEqual([await s.cancel(id), s.order(id).outcome, s.details().at(-1)], [{ id, outcome: 'HandedOver' }, 'HandedOver', `'Prepared order ${id}' finished`]);
    }
    assert.deepEqual(s.counted(drill), [2, 0, 2]);
});

withOrders('cancelled to a shelf: only numbered pieces have their place there; to a check place: every reusable piece is in check there', async (s) => {
    const { drill, a, glue, id } = await filled(s), shelf = s.shelf('Shelf Z');
    await s.cancel(id, null, shelf);
    assert.deepEqual([s.unit(a)['LocationId'], s.item(drill)['Location'], s.item(glue)['Location'], s.counted(drill), s.counters(glue).quantity], [shelf, 'Shelf A', null, [6, 0, 6], 10]);
    const next = await s.make();
    await s.aside(next, drill, 2);
    await s.aside(next, drill, 1, a);
    await s.aside(next, glue, 4);
    s.fresh();
    await s.cancel(next, null, s.returns);
    assert.deepEqual([s.holders(drill), s.counted(drill), s.counters(glue).quantity], [['In check: Returns: 2', 'In check: Returns: 1'], [6, 3, 3], 10]);
    assert.deepEqual(s.recordsOf(drill).slice(-2).map((r) => [r['UnitId'], r['Quantity']]), [[null, 2], [a, 1]]);
    assert.deepEqual(rows(s.file, 'SELECT LocationId FROM CheckRecords ORDER BY CheckoutRecordId DESC LIMIT 2').map((r) => r['LocationId']), [s.returns, s.returns]);
    assert.deepEqual([s.went(next), s.unit(a)['LocationId'], s.named()], [['2x Drill', 'Drill A', '4x Glue'], shelf, ['event item.updated']]);
    assert.deepEqual(s.details().slice(0, 2), [`2x 'Drill' put back from 'Prepared order ${next}'`, "2x 'Drill' put into check at 'Returns'"]);
    // Released there as everything else in check
    await s.back(Number(s.recordsOf(drill).at(-1)!['Id']));
    assert.deepEqual(s.counted(drill), [6, 2, 4]);
});

// ── Twice, and at once ──

withOrders('each booking sent again with its id: booked once, with the same answer', async (s) => {
    const { drill, glue, id } = await filled(s), all = () => [s.everything(), s.has(id), consumed(s)];
    const twice = async <T,>(booking: () => Promise<T>): Promise<void> => {
        const first = await booking(), after = all();
        assert.deepEqual([await booking(), all()], [first, after]);
        assert.deepEqual(await Promise.all([booking(), booking()]), [first, first]);
        assert.deepEqual(all(), after);
    };
    const [back, part, rest] = [requestId(), requestId(), requestId()], some = [line(glue, 2)];
    await twice(() => s.putBack(id, line(drill), back));
    await twice(() => s.hand(id, some, { requestId: part }));
    const last = namesOf(s.lines(id));
    // Also once the order has ended
    await twice(() => s.cancel(id, last, null, rest));
    assert.deepEqual([s.movements().length, s.counted(drill), s.counters(glue).quantity], [1, [6, 0, 6], 8]);
    // An id names one booking of one order
    const other = await s.make();
    await s.aside(other, drill);
    await s.refused(() => s.putBack(other, line(drill), back), 'The request has no valid id.');
    await s.refused(() => s.cancel(other, null, null, part), 'The request has no valid id.');
});

withOrders('two people at one order: one of them wins, the other one is told how it ended', async (s) => {
    for (const round of [0, 1]) {
        const drill = s.drill(`Drill ${round}`, 5), glue = s.consumable(`Glue ${round}`, 5), id = await s.make();
        await s.aside(id, drill, 2);
        await s.aside(id, glue, 2);
        const lines = namesOf(s.lines(id)), both = [() => s.hand(id, lines), () => s.cancel(id, lines)];
        const [first, second] = await Promise.allSettled((round === 0 ? both : both.toReversed()).map((booking) => booking()));
        const failed = [first!, second!].filter((d) => d.status === 'rejected');
        assert.equal(failed.length, 1);
        const handed = s.order(id).outcome === 'HandedOver';
        assert.equal((failed[0]!.reason as Error).message, handed ? HANDED_OVER : CANCELLED);
        assert.deepEqual([s.counted(drill), s.counters(glue).quantity], handed ? [[5, 2, 3], 3] : [[5, 0, 5], 5]);
        // Two hand overs with ids of their own: the second finds nothing
        const next = await s.make();
        await s.aside(next, drill);
        const twice = await Promise.allSettled([s.hand(next, [line(drill)]), s.hand(next, [line(drill)])]);
        assert.deepEqual(twice.filter((d) => d.status === 'rejected').map((d) => (d.reason as Error).message), [HANDED_OVER]);
    }
});

withOrders('something set aside while the order is cancelled: the cancellation, which did not show it, is refused', async (s) => {
    const { drill, id } = await filled(s), shown = namesOf(s.lines(id));
    await s.aside(id, drill);
    await s.refused(() => s.cancel(id, shown), CHANGED);
    assert.equal(s.order(id).outcome, null);
});

// ── What the pieces are afterwards ──

withOrders('a piece without a number stays one that can be asked for: handed over at the moment it leaves the order, it is one chain', async (s) => {
    const drill = s.drill('Drill', 3), id = await s.make();
    await s.aside(id, drill, 2);
    const a = s.add(drill, 'A', { CreatedAt: '2026-12-16 08:00:00' });
    const later = { now: NOW + 3 * 86_400_000 }, { forName } = s.order(id);
    await s.book((c) => handOver(c, id, { requestId: requestId(), lines: [line(drill, 2)], clientId: null, forName, jobNumber: null }), later);
    const [, loan] = s.recordsOf(drill);
    assert.deepEqual(s.canBe(a), { there: true, records: [loan!['Id']], lost: [] }, 'entered before the hand over, but it can be one of those that were set aside before it');
    await s.link(Number(loan!['Id']), a);
    assert.deepEqual(s.holders(drill), ['Miller: 1', 'Miller: 1']);
});

withOrders('undo: a return from a hand over can be undone, the end of a record of an order cannot', async (s) => {
    const drill = s.drill('Drill', 3), id = await s.make(), later = { now: NOW + 60_000 };
    await s.aside(id, drill, 2);
    await s.hand(id);
    const [set, loan] = s.recordsOf(drill).map((r) => Number(r['Id'])) as [number, number];
    await s.book((c) => checkIn(c, loan, null), later);
    const undo = (recordId: number) => s.book((c) => reopen(c, { recordId, checkedInAt: apiDate(String(s.recordsOf(drill).find((r) => r['Id'] === recordId)!['CheckedInAt'])), notes: null }), later);
    await s.refused(() => undo(set), 'This check-in can no longer be undone.');
    await undo(loan);
    assert.deepEqual([s.holders(drill), s.counted(drill)], [['Miller: 2'], [3, 2, 1]]);
    const next = await s.make();
    await s.aside(next, drill);
    await s.putBack(next, line(drill));
    await s.refused(() => undo(Number(s.recordsOf(drill).at(-1)!['Id'])), 'This check-in can no longer be undone.');
});

withOrders('a server with parts goes out with them, and back they come from the client', async (s) => {
    const server = s.drill('Server', 1), n1 = s.add(server, 'N1'), ram = s.drill('RAM', 4), id = await s.make();
    await s.aside(id, server, 1, n1);
    await s.move(list([row(ram, 2)], { intoUnitId: n1 }));
    await s.hand(id);
    assert.deepEqual([s.counted(ram), s.counted(server), s.holders(ram)], [[4, 2, 2], [1, 1, 0], ['Server (S/N N1): 2']]);
});
