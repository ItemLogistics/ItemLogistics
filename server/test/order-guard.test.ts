// What is set aside in a prepared order (#454) is booked only by the order: every other booking of such a piece is refused with the number of the
// order and writes nothing, also when the piece got no number yet and one is named. What stays possible, how pieces beside it are booked, and the
// item itself: deleted, made a consumable, its quantity. The orders themselves: orders.test.ts, order-add.test.ts, order-book.test.ts.
import assert from 'node:assert/strict';
import { checkInKit, checkOutKit } from '../src/modules/kits/kit-book.ts';
import { convertItem } from '../src/stock/item-convert.ts';
import { deleteItem } from '../src/stock/item-delete.ts';
import { itemById } from '../src/stock/item-row.ts';
import { newQuantity, updateItem } from '../src/stock/item-write.ts';
import { machinesNow, checkedOutOf } from '../src/stock/machines.ts';
import { openGroups } from '../src/stock/groups.ts';
import { moveUnit } from '../src/stock/move-unit.ts';
import { consumableIn } from '../src/stock/order-lines.ts';
import { checkIn } from '../src/stock/records.ts';
import { addSerial, renameSerial } from '../src/stock/unit-edit.ts';
import { itemUnits, unitJson } from '../src/stock/unit-status.ts';
import { writeOff, writeOffFromShelf, writeOffInCheck } from '../src/stock/write-off.ts';
import { belongs, line, withOrders, type Orders } from './order-helpers.ts';
import { itemEdit } from './item-helpers.ts';
import { list, row } from './scan-helpers.ts';
import { rows, sql } from './stock-helpers.ts';

const LATER = { CreatedAt: '2026-12-16 08:00:00' };
/** A server and two drills in an order: S1 numbered, the drills not. */
async function filled(s: Orders) {
    const server = s.drill('Server', 2), s1 = s.add(server, 'S1'), drill = s.drill('Drill', 4), id = await s.make();
    await s.aside(id, server, 1, s1);
    await s.aside(id, drill, 2);
    const recordOf = (item: number) => Number(rows(s.file, 'SELECT min(Id) AS n FROM CheckoutRecords WHERE InventoryItemId = ? AND CheckedInAt IS NULL', item)[0]!['n']);
    s.fresh();
    return { server, s1, drill, id, ofServer: recordOf(server), ofDrill: recordOf(drill) };
}

withOrders('every booking of a numbered piece names the order and writes nothing', async (s) => {
    const { server, s1, id, ofServer } = await filled(s), shelf = s.shelf('Shelf B'), rack = s.drill('Rack', 1), r1 = s.add(rack, 'R1'), why = belongs('Server (S/N S1)', id);
    const unit = (more = {}) => [row(server, 1, { unitId: s1, ...more })];
    const inCheck = { recordId: ofServer, quantity: 1, notes: null, unitId: s1, placeId: null, inCheck: 1 };
    const bookings: Readonly<Record<string, () => Promise<unknown>>> = {
        'check in': () => s.back(ofServer), 'check in, by its number': () => s.back(ofServer, s1), 'into check': () => s.book((c) => checkIn(c, ofServer, null, { intoCheck: 'Returns' })),
        'marked as lost': () => s.lose(ofServer), 'written off': () => s.book((c) => writeOff(c, ofServer, null)), 'written off from the check': () => s.book((c) => writeOffInCheck(c, inCheck)),
        'written off from the shelf': () => s.book((c) => writeOffFromShelf(c, { unitId: s1, recordId: null, notes: null })),
        'handed out': () => s.out(server, s1), 'moved by its card': () => s.book((c) => moveUnit(c, server, s1, shelf)),
        'a list back to where it belongs': () => s.move(list(unit())), 'a list onto a shelf': () => s.move(list(unit(), { locationId: shelf })), 'a list into check': () => s.move(list(unit(), { locationId: s.returns })),
        'a list to somebody': () => s.move(list(unit(), { to: 'Anna' })), 'a list that names the record': () => s.move(list(unit({ recordId: ofServer }), { locationId: s.returns })),
        'a list into a machine': () => s.move(list(unit(), { intoUnitId: r1 })),
    };
    for (const [name, booking] of Object.entries(bookings)) await s.refused(booking, why).catch((error: Error) => { throw new Error(`${name}: ${error.message}`); });
    assert.deepEqual(s.has(id), ['2x Drill', 'Server S1']);
});

withOrders('pieces without a number: refused by their record, by their item when nothing else is out, and by a number that would say which one it is', async (s) => {
    const { drill, id, ofDrill } = await filled(s), rack = s.drill('Rack', 1), r1 = s.add(rack, 'R1'), a = s.add(drill, 'A', LATER), why = belongs('Drill', id), whyA = belongs('Drill (S/N A)', id);
    const named = [row(drill, 1, { recordId: ofDrill })];
    for (const [booking, text] of [
        [() => s.back(ofDrill), why], [() => s.back(ofDrill, a), why], [() => s.lose(ofDrill), why], [() => s.writeOff(ofDrill), why], [() => s.writeOff(ofDrill, a), why],
        [() => s.book((c) => writeOffInCheck(c, { recordId: ofDrill, quantity: 1, notes: null, placeId: null, inCheck: 2 })), why],
        [() => s.move(list(named, { locationId: s.returns })), why], [() => s.move(list(named)), why], [() => s.move(list(named, { intoUnitId: r1 })), why],
        [() => s.move(list([row(drill, 1, { unitId: a, recordId: ofDrill })], { locationId: s.returns })), why],
        [() => s.move(list([row(drill, 1, { unitId: a, recordId: ofDrill })], { intoUnitId: r1 })), why],
        [() => s.book((c) => writeOffFromShelf(c, { unitId: a, recordId: ofDrill, notes: null })), whyA],
    ] as const) await s.refused(booking, text);
    // The number was not given to anything by that
    assert.deepEqual([s.has(id), s.recordsOf(drill).map((r) => r['UnitId'])], [['2x Drill', 'Server S1'], [null]]);
    // Everything of an item is in the order: it is said by a row that names nothing
    const saw = s.drill('Saw', 1);
    await s.aside(id, saw);
    for (const booking of [() => s.move(list([row(saw)])), () => s.move(list([row(saw)], { locationId: s.returns })), () => s.move(list([row(saw)], { intoUnitId: r1 }))]) await s.refused(booking, belongs('Saw', id));
});

withOrders('what is certain without a question is refused too: the only place of a piece is the order', async (s) => {
    const saw = s.drill('Saw', 1), rack = s.drill('Rack', 1), r1 = s.add(rack, 'R1'), id = await s.make();
    await s.aside(id, saw);
    const a = s.add(saw, 'A', LATER), why = belongs('Saw (S/N A)', id), unit = [row(saw, 1, { unitId: a })];
    for (const booking of [() => s.move(list(unit)), () => s.move(list(unit, { locationId: s.returns })), () => s.move(list(unit, { intoUnitId: r1 })), () => s.move(list(unit, { to: 'Anna' })), () => s.out(saw, a)]) await s.refused(booking, why);
    assert.deepEqual([s.has(id), s.recordsOf(saw)[0]!['UnitId']], [['1x Saw'], null]);
});

withOrders('what is no booking stays possible: another number, a new one, and parts into and out of a server in the order', async (s) => {
    const { server, s1, drill, id } = await filled(s), ram = s.drill('RAM', 4);
    await s.book((c) => renameSerial(c, { id: s1, serialNumber: 'S9' }));
    await s.out(drill, null, { by: 'Anna' });
    const added = await s.book((c) => addSerial(c, { itemId: drill, serialNumber: 'NEW' }));
    assert.deepEqual(added.outWithout.map(({ holder, quantity, check }) => [holder, quantity, check]), [[`Prepared order ${id}`, 2, false], ['Anna', 1, false]], 'whose the new number can be');
    await s.move(list([row(ram, 3)], { intoUnitId: s1 }));
    const [{ Id: part }] = s.recordsOf(ram) as [{ Id: number }];
    await s.back(Number(part));
    await s.move(list([row(ram, 2)], { intoUnitId: s1 }));
    assert.deepEqual([s.has(id), s.counted(ram)], [['2x Drill', 'Server S9'], [4, 2, 2]]);
    await s.cancel(id);
    assert.deepEqual([s.counted(server), s.counted(ram)], [[2, 0, 2], [4, 2, 2]], 'and they stay in it when it comes back');
});

withOrders('beside an order everything is booked as if its pieces were not there: checks, loans and two orders are never one group', async (s) => {
    const { drill, id } = await filled(s), other = await s.make(), box = s.shelf('Old check');
    await s.aside(other, drill);
    assert.deepEqual(s.read((db) => openGroups(db, drill, machinesNow(db, [drill]))).map((g) => [g.mark?.order?.id, g.quantity, g.stays]), [[id, 2, true], [other, 1, true]]);
    // One with Anna, and none left: a row that names nothing means hers
    await s.out(drill, null, { by: 'Anna' });
    await s.move(list([row(drill)], { locationId: s.returns }));
    assert.deepEqual(s.holders(drill), [`Prepared order ${id}: 2`, `Prepared order ${other}: 1`, 'In check: Returns: 1']);
    // Also a check whose place an older release deleted, which has no place either
    sql(s.file, 'INSERT INTO CheckPlaces (LocationId) VALUES (?)', box);
    await s.move(list([row(drill)], { locationId: box }));
    sql(s.file, 'UPDATE CheckRecords SET LocationId = NULL WHERE LocationId = ?', box);
    await s.move(list([row(drill)]));
    assert.deepEqual([s.holders(drill), s.counted(drill), s.has(id), s.has(other)], [[`Prepared order ${id}: 2`, `Prepared order ${other}: 1`], [4, 3, 1], ['2x Drill', 'Server S1'], ['1x Drill']]);
    // And one on the shelf goes from there
    await s.move(list([row(drill)], { locationId: s.returns }));
    assert.deepEqual(s.counted(drill), [4, 4, 0]);
    assert.deepEqual(s.read((db) => checkedOutOf(db, itemById(db, drill)!)), { out: 0, inCheck: 1, installed: 0, prepared: 3, orders: [id, other] });
});

withOrders('pieces of a kit come back beside an order, and only those', async (s) => {
    const drill = s.drill('Drill', 3), id = await s.make(), { checkout } = s.kitOut('Set', [drill]);
    await s.aside(id, drill, 2);
    await s.book((c) => checkInKit(c, checkout, null));
    assert.deepEqual([s.holders(drill), s.counted(drill)], [[`Prepared order ${id}: 2`], [3, 2, 1]]);
});

withOrders('an answer about a piece says the order it is in; without an order nothing of it is there', async (s) => {
    const shelf = s.shelf('Handover'), drill = s.drill('Drill', 2), a = s.add(drill, 'A'), id = await s.make({ locationId: shelf });
    const said = (): string => JSON.stringify(s.read((db) => [unitJson(db, itemById(db, drill)!, a), itemUnits(db, drill)]));
    await s.move(list([row(drill, 1, { unitId: a })], { locationId: s.returns }));
    assert.doesNotMatch(said(), /order/i);
    await s.aside(id, drill, 1, a);
    assert.match(said(), new RegExp(`"check":\\{"id":null,"name":null,"order":\\{"id":${id},"name":"Miller","location":"Handover"\\}`));
    await s.cancel(id);
    assert.doesNotMatch(said(), /"order"/, 'only its history says it');
});

withOrders('an item with pieces in an order is not deleted nor made a consumable, and its quantity stays above them; the text names the order', async (s) => {
    const { drill, id } = await filled(s), other = await s.make();
    await s.refused(() => s.book((c) => deleteItem(c, drill)), `This item cannot be deleted: prepared order ${id} has pieces of it. Put them back first.`);
    await s.refused(() => s.book((c) => convertItem(c, drill)), `Cannot convert: prepared order ${id} has pieces of it. Put them back first.`);
    await s.aside(other, drill);
    const set = (quantity: number) => s.book((c) => newQuantity(c, itemById(c.db, drill)!, quantity, null));
    await s.refused(() => set(2), `Cannot set Quantity to 2: 3 set aside in prepared orders (${id}, ${other}), 0 checked out, 0 in check, 0 installed, 0 lost, 0 in maintenance.`);
    assert.equal(await set(3), 3);
    await s.cancel(id);
    await s.hand(other);
    // With somebody the text is the one of today
    await s.refused(() => s.book((c) => deleteItem(c, drill)), 'This item cannot be deleted: 1 piece is checked out. Check it in first.');
    await s.refused(() => set(0), 'Cannot set Quantity to 0: 1 checked out, 0 lost, 0 in maintenance.');
});

withOrders('a consumable in an open order: not deleted nor converted, but its quantity can be anything from 0; of 10, 8 set aside, 2 corrected to 1, cancelled: 9', async (s) => {
    const glue = s.consumable('Glue', 10), id = await s.make();
    await s.aside(id, glue, 8);
    await s.refused(() => s.book((c) => deleteItem(c, glue)), `This item cannot be deleted: prepared order ${id} has pieces of it. Put them back first.`);
    await s.refused(() => s.book((c) => convertItem(c, glue)), `Cannot convert: prepared order ${id} has pieces of it. Put them back first.`);
    // Counted on the shelf: one is left there
    const edit = (quantity: number, openingQuantity: number) => s.book((c) => updateItem(c, glue, itemEdit({ name: 'Glue', quantity, openingQuantity })));
    await edit(1, 2);
    assert.deepEqual([s.counters(glue).quantity, s.has(id)], [1, ['8x Glue']]);
    await s.cancel(id);
    assert.deepEqual([s.counters(glue).quantity, s.movements()], [9, []]);
    const next = await s.make();
    await s.aside(next, glue, 9);
    await edit(4, 0);
    await edit(0, 4);
    await s.hand(next);
    assert.deepEqual([s.counters(glue).quantity, s.movements().map((m) => m['Quantity'])], [0, [9]]);
    // Both orders have ended, so nothing holds it any more, and it goes with its rows
    await s.book((c) => deleteItem(c, glue));
    assert.deepEqual([s.handed(next), rows(s.file, 'SELECT * FROM PreparedConsumables'), s.order(next).outcome], [[], [], 'HandedOver']);
});

withOrders('a consumable of a cancelled order, whose row says what went back, is deleted and converted as every other', async (s) => {
    const glue = s.consumable('Glue', 5), tape = s.consumable('Tape', 5), id = await s.make();
    for (const item of [glue, tape]) await s.aside(id, item, 2);
    await s.cancel(id);
    assert.deepEqual([rows(s.file, 'SELECT Quantity FROM PreparedConsumables').map((r) => Number(r['Quantity'])), [glue, tape].map((item) => s.read((db) => consumableIn(db, item)))], [[2, 2], [[], []]]);
    await s.book((c) => convertItem(c, glue));
    await s.book((c) => deleteItem(c, tape));
    assert.deepEqual([s.counted(glue), s.went(id)], [[5, 0, 5], ['2x Glue']]);
});

withOrders('a kit that needs a part of which everything is set aside does not go out, and the order keeps it', async (s) => {
    const drill = s.drill('Drill', 2), saw = s.drill('Saw', 2), id = await s.make(), kit = s.kit('Set', [[drill, 1], [saw, 1]]);
    await s.aside(id, drill, 2);
    const before = s.everything(), take = () => s.book((c) => checkOutKit(c, { kitId: kit, checkedOutBy: 'Bea', quantity: 1, clientId: null, notes: null, allowPartialFallback: true, jobNumber: null }));
    const answer = await take() as { completed: boolean; shortages: unknown[] };
    assert.deepEqual([answer.completed, answer.shortages.length, s.everything() === before], [false, 1, true]);
    // One that may go out in part goes without it
    sql(s.file, 'UPDATE InventoryItems SET AllowPartial = 1 WHERE Id = ?', kit);
    assert.equal((await take() as { completed: boolean }).completed, true);
    assert.deepEqual([s.has(id), s.counted(drill), s.counted(saw), s.holders(drill)], [['2x Drill'], [2, 2, 0], [2, 1, 1], [`Prepared order ${id}: 2`]]);
});

withOrders('an item deleted after its order ended goes from what that shows, and the order stays', async (s) => {
    const { server, s1, drill, id } = await filled(s);
    await s.hand(id, [line(server, 1, s1)]);
    await s.cancel(id);
    await s.book((c) => deleteItem(c, drill));
    assert.deepEqual([s.handed(id), s.went(id), rows(s.file, 'SELECT * FROM PreparedRecords').length], [['Server S1'], [], 1]);
});
