// Items deleted (src/stock/item-delete.ts, #65 step 10i): a kit that is out, the records of a kit's members, and that no row
// of any table that hangs on an item is left, found by following the links of the tables themselves.
import assert from 'node:assert/strict';
import test from 'node:test';
import { columnsOf } from '../src/db/db.ts';
import { linksOf } from '../src/db/start/tables.ts';
import { deleteItem, ITEM_TABLES } from '../src/stock/item-delete.ts';
import { KIT } from '../src/stock/items.ts';
import { checkIn, checkOut, markLost } from '../src/stock/records.ts';
import { putSeal } from '../src/stock/seals.ts';
import { openDb, tablesOf, type At } from './any-db.ts';
import { add, CONSUMABLE, items, rows } from './item-helpers.ts';
import { refusal, sql } from './stock-helpers.ts';
import { pieces } from './unit-helpers.ts';
import { AT, addItem, addPart, addRecord, addTag, type Cells } from './stock-read-helpers.ts';

type Items = ReturnType<typeof items>;
const kitCheckout = (s: Items, kit: number, more: Cells = {}): number => s.insert('KitCheckouts',
    { KitItemId: kit, CheckedOutBy: 'Bea', Quantity: 1, CheckedOutAt: AT, CheckedInAt: AT, IsLost: 0, NeedsReconciliation: 0, ...more });

const endedOrder = (s: Items): number => s.insert('PreparedOrders', { ForName: 'Bea', ReviewOn: '2027-01-20', CreatedAt: AT, CreatedBy: 'alex', EndedAt: AT, EndedBy: 'alex', Outcome: 'Cancelled' });

/** For each table that hangs on an item: a row for that item. A new table needs one here, and its place in ITEM_TABLES. */
const RECIPES: Record<string, (s: Items, item: number) => void> = {
    CheckRecords: (s, item) => add(s.file, 'CheckRecords', { CheckoutRecordId: s.insert('CheckoutRecords',
        { InventoryItemId: item, CheckedOutBy: 'In check: Returns', Quantity: 1, CheckedOutAt: AT, IsLost: 0 }), LocationId: null }),
    CheckoutRecords: (s, item) => s.insert('CheckoutRecords', { InventoryItemId: item, CheckedOutBy: 'Sam', Quantity: 1, CheckedOutAt: AT, CheckedInAt: AT, IsLost: 0 }),
    DeviceSoftware: (s, item) => s.insert('DeviceSoftware', { SoftwareId: s.insert('SoftwareEntries', { Name: 'Debian', CreatedAt: AT, UpdatedAt: AT }),
        UnitId: s.insert('ItemUnits', { InventoryItemId: item, SerialNumber: 'FXD', SerialKey: 'FXD', CreatedAt: AT }), CreatedAt: AT }),
    InventoryItemTags: (s, item) => addTag(s.file, 100 + item, `tag ${item}`, item),
    ItemCosts: (s, item) => s.insert('ItemCosts', { InventoryItemId: item, UnitCost: '1.50', UpdatedAt: AT }),
    ItemUnits: (s, item) => s.insert('ItemUnits', { InventoryItemId: item, SerialNumber: 'FXC', SerialKey: 'FXC', CreatedAt: AT }),
    KitCheckouts: (s, item) => kitCheckout(s, item),
    KitComponents: (s, item) => {
        addPart(s.file, item, 900, 1);
        addPart(s.file, 901, item, 1);
    },
    KitConsumableAllocations: (s, item) => s.insert('KitConsumableAllocations',
        { KitCheckoutId: kitCheckout(s, item), ConsumableItemId: 900, AllocatedQuantity: 1, UsedQuantity: 0 }),
    MaintenanceSchedules: (s, item) => s.insert('MaintenanceSchedules', { InventoryItemId: item, IntervalValue: 1, IntervalUnit: 1, UpdatedAt: AT }),
    MaintenanceVisits: (s, item) => s.insert('MaintenanceVisits', { InventoryItemId: item, Quantity: 1, OutForMaintenanceAt: AT, ReturnedAt: AT }),
    PreparedConsumables: (s, item) => s.insert('PreparedConsumables', { OrderId: endedOrder(s), InventoryItemId: item, Quantity: 1, HandedOver: 0 }),
    PreparedRecords: (s, item) => {
        add(s.file, 'PreparedRecords', { CheckoutRecordId: s.insert('CheckoutRecords',
            { InventoryItemId: item, CheckedOutBy: 'Prepared order 1', Quantity: 1, CheckedOutAt: AT, CheckedInAt: AT, IsLost: 0 }), OrderId: endedOrder(s) });
    },
    SafetyDataSheets: (s, item) => s.insert('SafetyDataSheets', { InventoryItemId: item, Source: 'test', ChemicalName: 'Water', FetchedAt: AT }),
    StockMovements: (s, item) => s.insert('StockMovements', { InventoryItemId: item, ChangeType: 'Consume', Quantity: -1, Timestamp: AT }),
};

/** Tables whose rows stay on purpose when their item goes. */
const STAY: Readonly<Record<string, string>> = { Seals: 'a seal number is used once and never again, also when its case is gone (#460)' };

/** Every table that hangs on an item: a column that names one, or a reference to a table that hangs on one, to the end. */
function hangingTables(file: At): string[] {
    const db = openDb(file, { readOnly: true });
    try {
        const tables = tablesOf(db), found = new Set(['InventoryItems', ...tables.filter((name) => columnsOf(db, name).some((column) => /(Item|CheckoutRecord)Id$|^UnitId$/.test(column)))]);
        for (let before = 0; before < found.size;) {
            before = found.size;
            for (const { table, to } of linksOf()) if (found.has(to)) found.add(table);
        }
        found.delete('InventoryItems');
        for (const name of Object.keys(STAY)) assert.ok(found.delete(name), `${name} hangs on no item, so it needs no exception`);
        return [...found].sort();
    } finally {
        db.close();
    }
}

test('every table that hangs on an item is emptied of it, and of nothing else', async (t) => {
    const s = items(t);
    const tables = hangingTables(s.file);
    assert.ok(tables.includes('KitConsumableAllocations') && tables.includes('CheckoutRecords') && tables.includes('ItemCosts'), 'the search finds what it must');
    assert.deepEqual(Object.keys(RECIPES).sort(), tables, 'a table without a recipe, or a recipe without its table');
    assert.deepEqual(Object.keys(ITEM_TABLES).sort(), tables, 'a table is missing in ITEM_TABLES, or no longer there');
    addItem(s.file, 900, CONSUMABLE);
    addItem(s.file, 901, KIT);
    for (const id of [1, 2]) {
        addItem(s.file, id, KIT);
        for (const recipe of Object.values(RECIPES)) recipe(s, id);
    }
    const counts = (): number[] => tables.map((name) => Number(rows(s.file, `SELECT count(*) AS n FROM "${name}"`)[0]!['n']));
    const both = counts();
    assert.ok(both.every((n) => n >= 2 && n % 2 === 0), JSON.stringify(both));
    await s.book((c) => deleteItem(c, 1));
    assert.deepEqual(counts(), both.map((n) => n / 2), 'the rows of the other item stay');
    s.sound();
    await s.book((c) => deleteItem(c, 2));
    assert.deepEqual(counts(), both.map(() => 0));
    assert.deepEqual(rows(s.file, 'SELECT Id FROM InventoryItems ORDER BY Id').map((r) => r['Id']), [900, 901]);
    assert.equal(s.names('Tags').length, 2, 'a tag stays without its items');
    s.sound();
});

test('the seals of a deleted item stay, and their numbers are used for good', async (t) => {
    const s = pieces(t), item = s.drill('Case', 1), unit = s.add(item, 'C1'), other = s.drill('Bag', 1), bag = s.add(other, 'B1');
    const { id } = await s.book((c) => putSeal(c, { unitId: unit, number: 'A-1', recordId: null }));
    await s.book((c) => deleteItem(c, item));
    assert.deepEqual(rows(s.file, 'SELECT Id, UnitId, Number FROM Seals').map((r) => [Number(r['Id']), Number(r['UnitId']), r['Number']]), [[id, unit, 'A-1']]);
    assert.equal(await refusal(s.book((c) => putSeal(c, { unitId: bag, number: 'a-1', recordId: null }))), 'a-1 was used before. Every seal needs a new number.');
    s.sound();
});

test('the log and the event of a deleted item, which is told as it was; one that is gone is refused', async (t) => {
    const s = items(t);
    const id = s.reusable('Drill', 5, 'DR-1');
    await s.book((c) => deleteItem(c, id));
    assert.deepEqual([s.logs().map((l) => [l['Username'], l['Action'], l['EntityType'], l['EntityId'], l['Details']]), s.messages()],
        [[['alex', 'Deleted', 'InventoryItem', id, "Deleted item 'Drill'"]], [['event', 'item.deleted', { item: { id, name: 'Drill', sku: 'DR-1', quantity: 5 }, actor: 'alex' }]]]);
    const before = s.whole();
    assert.equal(await refusal(s.book((c) => deleteItem(c, id))), 'Item not found.');
    assert.equal(s.whole(), before);
});

test('a kit that is out is refused; back or lost it goes, and the records and counters of its members stay', async (t) => {
    const s = items(t);
    const drill = s.reusable('Drill', 5), box = s.consumable('Box', 3);
    addItem(s.file, 50, KIT);
    addPart(s.file, 50, drill, 1);
    const checkout = kitCheckout(s, 50, { CheckedInAt: null });
    addRecord(s.file, 1, drill, { Quantity: 2, KitCheckoutId: checkout });
    sql(s.file, 'UPDATE InventoryItems SET CheckedOutCount = 2 WHERE Id = ?', drill);
    s.insert('KitConsumableAllocations', { KitCheckoutId: checkout, ConsumableItemId: box, AllocatedQuantity: 1, UsedQuantity: 0 });
    const before = s.whole();
    assert.equal(await refusal(s.book((c) => deleteItem(c, 50))), 'This kit is currently checked out. Check it in before deleting.');
    assert.equal(s.whole(), before);
    await s.book((c) => markLost(c, 1, null));
    sql(s.file, 'UPDATE KitCheckouts SET IsLost = 1 WHERE Id = ?', checkout);
    await s.book((c) => deleteItem(c, 50));
    const [record] = s.records();
    assert.deepEqual([record!['InventoryItemId'], record!['Quantity'], record!['IsLost'], record!['KitCheckoutId']], [drill, 2, 1, null]);
    assert.deepEqual([s.counters(drill), rows(s.file, 'SELECT * FROM KitCheckouts'), rows(s.file, 'SELECT * FROM KitConsumableAllocations')],
        [{ quantity: 5, checkedOut: 0, lost: 2 }, [], []]);
    s.sound();
});

test('an item is refused while pieces are out and goes with its records after that; what another kit took of a deleted consumable stays with that checkout', async (t) => {
    const s = items(t);
    const drill = s.reusable('Drill', 5), box = s.consumable('Box', 3);
    addItem(s.file, 50, KIT);
    addPart(s.file, 50, box, 1);
    s.insert('KitConsumableAllocations', { KitCheckoutId: kitCheckout(s, 50, { CheckedInAt: null }), ConsumableItemId: box, AllocatedQuantity: 1, UsedQuantity: 0 });
    await s.book((c) => checkOut(c, { itemId: drill, checkedOutBy: 'Sam', quantity: 2, notes: null }));
    const before = s.whole();
    assert.equal(await refusal(s.book((c) => deleteItem(c, drill))), 'This item cannot be deleted: 2 pieces are checked out. Check them in first.');
    assert.equal(s.whole(), before);
    await s.book((c) => checkIn(c, Number(s.records()[0]!['Id']), null));
    await s.book((c) => checkOut(c, { itemId: drill, checkedOutBy: 'Sam', quantity: 1, notes: null }));
    assert.equal(await refusal(s.book((c) => deleteItem(c, drill))), 'This item cannot be deleted: 1 piece is checked out. Check it in first.');
    await s.book((c) => checkIn(c, Number(s.records()[1]!['Id']), null));
    await s.book((c) => { deleteItem(c, drill); deleteItem(c, box); });
    assert.deepEqual([s.records(), rows(s.file, 'SELECT * FROM KitComponents'), rows(s.file, 'SELECT ConsumableItemId AS n FROM KitConsumableAllocations').map((r) => r['n'])], [[], [], [box]]);
    s.sound();
});
