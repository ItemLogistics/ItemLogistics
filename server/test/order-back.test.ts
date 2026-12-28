// A prepared order (#454) after version 1.1.0 worked on the data and this release came back (src/db/v0004-prepared-orders.ts says why it can). To
// 1.1.0 a piece set aside is one in check whose place is gone. What it does with it is written here with its own statements (stock/record-rows.ts,
// records.ts, check.ts, locations.ts, clients.ts, item-delete.ts and item-convert.ts of 1.1.0, word for word); then the bookings of this release go on:
// the counters are right, the order has what still says so itself, and it can be ended.
import assert from 'node:assert/strict';
import { itemById } from '../src/stock/item-row.ts';
import { openGroups } from '../src/stock/groups.ts';
import { machinesNow } from '../src/stock/machines.ts';
import { wentBackOf } from '../src/stock/order-lines.ts';
import { line, withOrders, type Orders } from './order-helpers.ts';
import { list, row } from './scan-helpers.ts';
import { NOW_TEXT, rows, sql } from './stock-helpers.ts';

const AT = '2026-12-16 08:00:00';
/** 1.1.0 on this database. */
function older(s: Orders) {
    const run = (text: string, ...values: (string | number | null)[]): void => sql(s.file, text, ...values);
    const out = (item: number, more: number): void => run('UPDATE "InventoryItems" SET "CheckedOutCount" = ?, "UpdatedAt" = ? WHERE "Id" = ?', s.counters(item).checkedOut + more, AT, item);
    const of = (record: number) => rows(s.file, 'SELECT * FROM CheckoutRecords WHERE Id = ?', record)[0]!;
    return {
        run,
        release: (record: number): void => {
            run('UPDATE "CheckoutRecords" SET "CheckedInAt" = ?, "Notes" = ? WHERE "Id" = ?', AT, null, record);
            out(Number(of(record)['InventoryItemId']), -Number(of(record)['Quantity']));
        },
        /** Splits pieces off, as it books a part of a record; the Id of the part. */
        split: (record: number, quantity: number): number => {
            const whole = of(record);
            run('UPDATE "CheckoutRecords" SET "Quantity" = ? WHERE "Id" = ?', Number(whole['Quantity']) - quantity, record);
            run(`INSERT INTO "CheckoutRecords" ("InventoryItemId", "CheckedOutBy", "Quantity", "CheckedOutAt", "CheckedInAt",
        "IsLost", "Notes", "ClientId", "JobNumber", "WrittenOffAt", "WrittenOffBy", "KitCheckoutId", "UnitId", "InstalledInUnitId", "InstalledInClientMachineId", "ComesBack",
        "InstalledForClientId") VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            Number(whole['InventoryItemId']), String(whole['CheckedOutBy']), quantity, String(whole['CheckedOutAt']), null, 0, null, null, null, null, null, null, null, null, null, null, null);
            const part = Number(rows(s.file, 'SELECT max(Id) AS n FROM CheckoutRecords')[0]!['n']);
            run('INSERT INTO "CheckRecords" ("CheckoutRecordId", "LocationId") SELECT ?, "LocationId" FROM "CheckRecords" WHERE "CheckoutRecordId" = ?', part, record);
            return part;
        },
        /** A record in check goes to a check place. */
        put: (record: number, place: number, name: string): void => {
            run('UPDATE "CheckRecords" SET "LocationId" = ? WHERE "CheckoutRecordId" = ?', place, record);
            run('UPDATE "CheckoutRecords" SET "CheckedOutBy" = ? WHERE "Id" = ?', `In check: ${name}`, record);
        },
        noPlace: (place: number): void => run('UPDATE "CheckRecords" SET "LocationId" = NULL WHERE "LocationId" = ?', place),
        lose: (record: number): void => {
            run('UPDATE "CheckoutRecords" SET "IsLost" = 1, "CheckedInAt" = ?, "Notes" = ? WHERE "Id" = ?', AT, null, record);
            run('UPDATE "InventoryItems" SET "CheckedOutCount" = "CheckedOutCount" - 1, "LostCount" = "LostCount" + 1 WHERE "Id" = ?', Number(of(record)['InventoryItemId']));
        },
        find: (record: number): void => {
            run('UPDATE "CheckoutRecords" SET "IsLost" = 0, "CheckedInAt" = NULL, "Notes" = ? WHERE "Id" = ?', null, record);
            run('UPDATE "InventoryItems" SET "CheckedOutCount" = "CheckedOutCount" + 1, "LostCount" = "LostCount" - 1 WHERE "Id" = ?', Number(of(record)['InventoryItemId']));
        },
    };
}
const recordsOf = (s: Orders, item: number): number[] => rows(s.file, 'SELECT Id FROM CheckoutRecords WHERE InventoryItemId = ? AND CheckedInAt IS NULL ORDER BY Id', item).map((r) => Number(r['Id']));
/** What is open of an item, as the groups of a booking: the order or the place, and how many. */
const groups = (s: Orders, item: number): string[] => s.read((db) => openGroups(db, item, machinesNow(db, [item])))
    .map(({ mark, quantity }) => `${mark === null ? 'out' : mark.order === undefined ? `check ${mark.name ?? '-'}` : `order ${mark.order.id}`}: ${quantity}`);

/** The records 1.1.0 changed no longer fit their orders, which withOrders looks for: they are taken out of the comparison by name. */
const changed = (s: Orders, ...records: number[]): void => records.forEach((id) => sql(s.file, 'DELETE FROM PreparedRecords WHERE CheckoutRecordId = ?', id));

withOrders('released there, whole and in part: the order has the rest, and hands it over or gives it back', async (s) => {
    const old = older(s), drill = s.drill('Drill', 9), a = s.add(drill, 'A'), id = await s.make();
    await s.aside(id, drill, 5);
    await s.aside(id, drill, 1, a);
    const [many, one] = recordsOf(s, drill) as [number, number], part = old.split(many, 2);
    old.release(one);
    assert.deepEqual(s.went(id), [], 'the order is open');
    assert.deepEqual([s.has(id), groups(s, drill)], [['3x Drill'], ['order 1: 3', 'check -: 2']], 'the part is a check without a place, which anybody can release');
    await s.back(part);
    assert.deepEqual([s.has(id), s.counted(drill)], [['3x Drill'], [9, 3, 6]]);
    await s.aside(id, drill, 1, a);
    await s.hand(id, [line(drill, 2)]);
    await s.cancel(id);
    assert.deepEqual([s.order(id).outcome, s.counted(drill), s.holders(drill)], ['HandedOver', [9, 2, 7], ['Miller: 2']]);
    assert.deepEqual([s.handed(id), s.read((db) => wentBackOf(db, id)).map(({ serialNumber, quantity }) => [serialNumber, quantity])], [['2x Drill'], [[null, 1], ['A', 1]]],
        'A once: when it was released there it did not go back with the order');
    changed(s, one);
});

withOrders('put at a check place there, which is gone later: a plain check in both, and never the order again', async (s) => {
    const old = older(s), drill = s.drill('Drill', 6), a = s.add(drill, 'A'), id = await s.make();
    await s.aside(id, drill, 1, a);
    await s.aside(id, drill, 3);
    const [one, many] = recordsOf(s, drill) as [number, number], part = old.split(many, 1);
    old.put(one, s.returns, 'Returns');
    old.put(part, s.returns, 'Returns');
    assert.deepEqual([s.has(id), groups(s, drill)], [['2x Drill'], ['check Returns: 1', 'order 1: 2', 'check Returns: 1']]);
    await s.refused(() => s.hand(id, [line(drill, 1, a)]), 'The prepared order was changed meanwhile. Look at it again.');
    old.noPlace(s.returns);
    assert.deepEqual([s.has(id), groups(s, drill)], [['2x Drill'], ['check -: 1', 'order 1: 2', 'check -: 1']], 'its name says that it is no longer in the order');
    await s.back(one);
    await s.back(part);
    await s.cancel(id);
    assert.deepEqual([s.counted(drill), s.went(id)], [[6, 0, 6], ['2x Drill']]);
    changed(s, one);
});

withOrders('lost there: not in the order; found again: in it, or a check to release when it has ended meanwhile', async (s) => {
    const old = older(s), drill = s.drill('Drill', 2), id = await s.make(), other = await s.make();
    await s.aside(id, drill);
    await s.aside(other, drill);
    const [one, two] = recordsOf(s, drill) as [number, number];
    for (const record of [one, two]) old.lose(record);
    assert.deepEqual([s.has(id), s.has(other)], [[], []]);
    // Lost there, and at the very moment the order ended
    sql(s.file, 'UPDATE CheckoutRecords SET CheckedInAt = ? WHERE Id = ?', NOW_TEXT, two);
    await s.cancel(other);
    assert.deepEqual([s.order(other).endedAt, s.went(other)], [NOW_TEXT, []], 'what is lost did not go back');
    old.find(one);
    await s.found(two);
    assert.deepEqual([s.has(id), s.has(other), groups(s, drill), s.counted(drill)], [['1x Drill'], [], ['order 1: 1', 'check -: 1'], [2, 2, 0]]);
    await s.back(two);
    await s.hand(id);
    assert.deepEqual([s.holders(drill), s.counted(drill)], [['Miller: 1'], [2, 1, 1]]);
});

withOrders('the client, the location and items deleted there, and a consumable made reusable: the order can still be ended', async (s) => {
    const old = older(s), rack = s.shelf('Rack'), drill = s.drill('Drill', 2), glue = s.consumable('Glue', 10), tape = s.consumable('Tape', 10), wire = s.consumable('Wire', 10);
    s.client(5, 'C-5', 'Anna', 'Miller');
    const id = await s.make({ clientId: 5, forName: null, locationId: rack });
    await s.aside(id, drill);
    for (const [item, quantity] of [[glue, 4], [tape, 5], [wire, 6]] as const) await s.aside(id, item, quantity);
    old.run('DELETE FROM "Clients" WHERE "Id" = ?', 5);
    old.run('DELETE FROM "Locations" WHERE "Id" = ?', rack);
    old.run('DELETE FROM "InventoryItems" WHERE "Id" = ?', wire);
    old.run(`UPDATE "InventoryItems" SET "ItemType" = ?, "CheckedOutCount" = 0, "LostCount" = 0, "OutForMaintenanceCount" = 0 WHERE "Id" = ?`, 1, glue);
    const { client, forName, location } = s.order(id);
    assert.deepEqual([client, forName, location, s.has(id)], [null, 'Anna Miller', null, ['1x Drill', '4x Glue', '5x Tape']]);
    await s.refused(() => s.hand(id), 'Glue is no longer a consumable. Put it back and set it aside again.');
    await s.hand(id, [line(drill), line(tape, 2)]);
    assert.equal((await s.cancel(id)).outcome, 'HandedOver');
    assert.deepEqual([s.counted(glue), s.counters(tape).quantity, s.holders(drill), s.handed(id), s.went(id)], [[10, 0, 10], 8, ['Anna Miller: 1'], ['1x Drill', '2x Tape'], ['4x Glue', '3x Tape']]);
    assert.equal(s.read((db) => itemById(db, wire)), null);
    // What names something deleted stays and counts for nothing; at its end the test wants every link to lead somewhere
    assert.deepEqual(rows(s.file, 'SELECT ClientId, LocationId FROM PreparedOrders').map((r) => Object.values(r)), [[5, rack]]);
    sql(s.file, 'UPDATE PreparedOrders SET LocationId = NULL');
    sql(s.file, 'DELETE FROM PreparedConsumables WHERE InventoryItemId = ?', wire);
});

withOrders('the quantity after both ways of the release notes: left as it is, or corrected by hand and lowered again before the order is cancelled', async (s) => {
    const left = s.consumable('Glue', 10), fixed = s.consumable('Tape', 10), id = await s.make();
    await s.aside(id, left, 4);
    await s.aside(id, fixed, 4);
    const set = (item: number, quantity: number): void => older(s).run('UPDATE "InventoryItems" SET "Quantity" = ? WHERE "Id" = ?', quantity, item);
    set(fixed, 10);
    set(fixed, 6);
    await s.cancel(id);
    assert.deepEqual([left, fixed].map((item) => s.counters(item).quantity), [10, 10]);
});

withOrders('a number for the piece of such a check, given by a list: the check goes back, not a piece of the order, though neither has a place', async (s) => {
    const old = older(s), drill = s.drill('Drill', 2), id = await s.make();
    await s.aside(id, drill);
    await s.check(drill);
    const [, check] = recordsOf(s, drill) as [number, number], a = s.add(drill, 'A', { CreatedAt: '2026-12-16 08:00:00' });
    old.noPlace(s.returns);
    await s.move(list([row(drill, 1, { unitId: a, recordId: check })]));
    assert.deepEqual([groups(s, drill), s.has(id), s.counted(drill)], [['order 1: 1'], ['1x Drill'], [2, 1, 1]]);
    assert.deepEqual(rows(s.file, 'SELECT Id FROM CheckoutRecords WHERE UnitId = ?', a).map((r) => Number(r['Id'])), [check]);
});

withOrders('a list booked beside what 1.1.0 left takes the plain check, never the order', async (s) => {
    const old = older(s), drill = s.drill('Drill', 4), id = await s.make();
    await s.aside(id, drill, 4);
    old.split(recordsOf(s, drill)[0]!, 1);
    await s.move(list([row(drill)], { locationId: s.returns }));
    assert.deepEqual([groups(s, drill), s.has(id), s.counted(drill)], [['order 1: 3', 'check Returns: 1'], ['3x Drill'], [4, 4, 0]]);
});
