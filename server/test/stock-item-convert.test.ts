// Items converted (src/stock/item-convert.ts, #65 step 10i): both ways, what is refused, and the maintenance count, which comes
// from the open visits.
import assert from 'node:assert/strict';
import test from 'node:test';
import { convertItem } from '../src/stock/item-convert.ts';
import { KIT } from '../src/stock/items.ts';
import { checkOut } from '../src/stock/records.ts';
import { CONSUMABLE, items, REUSABLE } from './item-helpers.ts';
import { refusal, sql } from './stock-helpers.ts';
import { AT, addItem, addUnit } from './stock-read-helpers.ts';

test('a consumable becomes reusable and back: the kind and the counters, nothing else', async (t) => {
    const s = items(t);
    const id = s.consumable('Bolts', 5, 2);
    const before = s.item(id);
    assert.equal(before['CheckedOutCount'], null);
    const counters = { CheckedOutCount: 0, LostCount: 0, OutForMaintenanceCount: 0 };
    assert.equal(await s.book((c) => convertItem(c, id)), 'Reusable');
    assert.deepEqual({ ...s.item(id) }, { ...before, ...counters, ItemType: REUSABLE }, 'UpdatedAt stays too');
    await s.book((c) => checkOut(c, { itemId: id, checkedOutBy: 'Sam', quantity: 1, notes: null }));
    s.sound();
    sql(s.file, 'DELETE FROM CheckoutRecords');
    sql(s.file, 'UPDATE InventoryItems SET CheckedOutCount = 0, UpdatedAt = ? WHERE Id = ?', String(before['UpdatedAt']), id);
    sql(s.file, 'DELETE FROM ActivityLogs');
    sql(s.file, 'DELETE FROM Notifications');
    assert.equal(await s.book((c) => convertItem(c, id)), 'Consumable');
    assert.deepEqual({ ...s.item(id) }, { ...before, ...counters });
    assert.deepEqual([s.logs().map((l) => [l['Username'], l['Action'], l['EntityId'], l['Details']]), s.messages()], [
        [['alex', 'TypeConverted', id, "Converted 'Bolts' from Reusable to Consumable"]],
        [['event', 'item.updated', { item: { id, name: 'Bolts', sku: null, quantity: 5 }, actor: 'alex' }]],
    ]);
    s.sound();
});

test('a kit, an item that is gone, and one with pieces out, lost or in maintenance are refused', async (t) => {
    const s = items(t);
    addItem(s.file, 50, KIT);
    const refused = async (id: number, message: string): Promise<void> => {
        const before = s.whole();
        assert.equal(await refusal(s.book((c) => convertItem(c, id))), message);
        assert.equal(s.whole(), before);
    };
    await refused(99, 'Item not found.');
    await refused(50, 'Kits cannot be converted to another item type.');
    const id = s.reusable('Drill', 9);
    // The first of the three counts
    for (const [column, one, many] of [
        ['OutForMaintenanceCount', 'Cannot convert: 1 unit is in maintenance.', 'Cannot convert: 2 units are in maintenance.'],
        ['LostCount', 'Cannot convert: 1 unit is marked as lost.', 'Cannot convert: 2 units are marked as lost.'],
        ['CheckedOutCount', 'Cannot convert: 1 unit is currently checked out.', 'Cannot convert: 2 units are currently checked out.'],
    ] as const) {
        for (const [count, message] of [[1, one], [2, many]] as const) {
            sql(s.file, `UPDATE InventoryItems SET ${column} = ? WHERE Id = ?`, count, id);
            await refused(id, message);
        }
    }
});

test('the maintenance count comes from the visits that are open', async (t) => {
    const s = items(t);
    const pump = s.consumable('Pump', 5), visit = (Quantity: number, ReturnedAt: string | null) =>
        s.insert('MaintenanceVisits', { InventoryItemId: pump, Quantity, OutForMaintenanceAt: AT, ReturnedAt });
    visit(2, AT);
    await s.book((c) => convertItem(c, pump));
    assert.deepEqual([s.item(pump)['ItemType'], s.item(pump)['OutForMaintenanceCount']], [REUSABLE, 0]);
    // What an older version left behind: converted while some were away
    sql(s.file, 'UPDATE InventoryItems SET ItemType = ? WHERE Id = ?', CONSUMABLE, pump);
    visit(1, null);
    visit(2, null);
    await s.book((c) => convertItem(c, pump));
    assert.equal(s.item(pump)['OutForMaintenanceCount'], 3);
    s.sound();
});

test('serial numbers: no consumable can have them, so they are removed first; the way back is always open', async (t) => {
    const s = items(t);
    const id = s.reusable('Drill', 5), one = addUnit(s.file, id, 'A');
    addUnit(s.file, id, 'B', { RetiredAt: AT });
    const convert = () => s.book((c) => convertItem(c, id));
    const before = s.whole();
    assert.equal(await refusal(convert()), 'Cannot convert: 1 piece has a serial number. Remove the serial numbers first.');
    assert.equal(s.whole(), before);
    addUnit(s.file, id, 'C');
    assert.equal(await refusal(convert()), 'Cannot convert: 2 pieces have a serial number. Remove the serial numbers first.');
    sql(s.file, 'UPDATE InventoryItems SET OutForMaintenanceCount = 1 WHERE Id = ?', id);
    assert.equal(await refusal(convert()), 'Cannot convert: 1 unit is in maintenance.', 'the counters come first');
    // As an older release leaves it, which knows no serial numbers
    sql(s.file, 'UPDATE InventoryItems SET OutForMaintenanceCount = 0, ItemType = ? WHERE Id = ?', CONSUMABLE, id);
    assert.equal(await convert(), 'Reusable');
    sql(s.file, 'UPDATE ItemUnits SET RetiredAt = ?', AT);
    assert.equal(await convert(), 'Consumable');
    assert.equal(s.lastId('ItemUnits') > one, true, 'the removed ones stay as history');
    s.sound();
});
