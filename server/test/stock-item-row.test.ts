// One stock item as a booking and the item status read it (#65 step 10, stock/item-row.ts), on a database file of this
// release: every member of the row, a category or product data whose row is gone, the tags by name, a kit's lines in their
// order, and what is available of each item type.
import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import type { Db } from '../src/db/db.ts';
import { availableOf, byCulture, itemById, type StockItem } from '../src/stock/item-row.ts';
import { CONSUMABLE, KIT, REUSABLE } from '../src/stock/items.ts';
import { openDb, type At } from './any-db.ts';
import { signinDb, write } from './signin-helpers.ts';

type Value = string | number | null;

function database(t: TestContext): { file: At; db: Db } {
    const file = signinDb(t);
    const db = openDb(file, { readOnly: true });
    t.after(() => db.close());
    return { file, db };
}

function add(file: At, table: string, row: Record<string, Value>): void {
    const names = Object.keys(row);
    write(file, [`INSERT INTO ${table} (${names.join(', ')}) VALUES (${names.map(() => '?').join(', ')})`, ...Object.values(row)]);
}

const addItem = (file: At, id: number, type: number, row: Record<string, Value> = {}): void => add(file, 'InventoryItems', {
    Id: id, Name: `item ${id}`, Quantity: 1, LocationRequired: 0, MinimumQuantity: 0, IsPublic: 0, IsMetadataMatched: 0,
    CreatedAt: '2026-01-01 00:00:00', UpdatedAt: '2026-01-01 00:00:00', CreatedByUserId: 1, ItemType: type, ...row,
});

const addPart = (file: At, kit: number, item: number, perKit: number): void =>
    add(file, 'KitComponents', { KitItemId: kit, ComponentItemId: item, Quantity: perKit });

const item = (db: Db, id: number): StockItem => {
    const found = itemById(db, id);
    assert.ok(found !== null);
    return found;
};

test('itemById: a full row with its category, product data and tags by name', (t) => {
    const { file, db } = database(t);
    add(file, 'Categories', { Id: 3, Name: 'Tools', Color: '#dc3545', LocationRequired: 1 });
    add(file, 'ProductMetadata', { Id: 5, Barcode: '1', Source: 'test', Name: 'Pen', Description: 'Blue', ImageUrl: '/p.png', Brand: 'B', Category: 'Pens', FetchedAt: '2026-01-01 00:00:00' });
    addItem(file, 7, REUSABLE, {
        Name: 'Drill', Quantity: 9, Location: 'Shelf A', LocationRequired: 1, SKU: 'W-1', Description: 'With two batteries', MinimumQuantity: 2, ScanWarning: 'Heavy', ExpiryDate: '2027-02-28',
        CategoryId: 3, SelectedMetadataId: 5, CheckedOutCount: 3, LostCount: 1, OutForMaintenanceCount: 2, AllowPartial: 1,
    });
    addItem(file, 8, CONSUMABLE);
    for (const [id, name] of [[1, 'b'], [2, 'Ä'], [3, 'B'], [4, 'a'], [5, 'other']] as const) add(file, 'Tags', { Id: id, Name: name });
    for (const tag of [1, 2, 3, 4]) add(file, 'InventoryItemTags', { InventoryItemId: 7, TagId: tag });
    add(file, 'InventoryItemTags', { InventoryItemId: 8, TagId: 5 });

    assert.deepEqual(itemById(db, 7), {
        id: 7, name: 'Drill', type: REUSABLE, quantity: 9, minimum: 2, location: 'Shelf A', checkedOut: 3, lost: 1, maintenance: 2,
        sku: 'W-1', description: 'With two batteries', scanWarning: 'Heavy', expiryDate: '2027-02-28', locationRequired: true,
        category: { id: 3, name: 'Tools', color: '#dc3545', locationRequired: true },
        product: { imageUrl: '/p.png', brand: 'B', category: 'Pens', description: 'Blue' },
        tags: [{ id: 4, name: 'a' }, { id: 2, name: 'Ä' }, { id: 1, name: 'b' }, { id: 3, name: 'B' }],
        allowPartial: false, members: [],
    });
    assert.equal(availableOf(item(db, 7)), 3);
});

test('itemById: an unknown Id is null; empty columns and links whose row is gone are null', (t) => {
    const { file, db } = database(t);
    addItem(file, 1, CONSUMABLE, { CategoryId: 42, SelectedMetadataId: 77, ExpiryDate: '2027-02-28 00:00:00' });
    assert.equal(itemById(db, 2), null);
    assert.equal(itemById(db, 0), null);
    assert.equal(itemById(db, -1), null);
    assert.deepEqual(itemById(db, 1), {
        id: 1, name: 'item 1', type: CONSUMABLE, quantity: 1, minimum: 0, location: null, checkedOut: 0, lost: 0, maintenance: 0,
        sku: null, description: null, scanWarning: null, expiryDate: '2027-02-28', locationRequired: false, category: null, product: null, tags: [],
        allowPartial: false, members: [],
    });
});

test('itemById: a kit has its lines in the order they were added, each with the stock of its item', (t) => {
    const { file, db } = database(t);
    addItem(file, 1, KIT, { AllowPartial: 1 });
    addItem(file, 2, REUSABLE, { Name: 'Z lamp', Quantity: 7, CheckedOutCount: 1, SKU: 'Z' });
    addItem(file, 3, CONSUMABLE, { Name: 'A tape', Quantity: 10 });
    addItem(file, 4, KIT);
    addPart(file, 1, 2, 2);
    addPart(file, 4, 3, 1);
    addPart(file, 1, 3, 3);
    addPart(file, 1, 99, 1);
    const kit = item(db, 1);
    assert.equal(kit.allowPartial, true);
    assert.deepEqual(kit.members.map((m) => [m.item.id, m.item.name, m.item.sku, m.item.type, m.perKit, m.available]),
        [[2, 'Z lamp', 'Z', REUSABLE, 2, 6], [3, 'A tape', null, CONSUMABLE, 3, 10]], 'the line of a missing item is left out');
    assert.equal(availableOf(kit), 3);
    assert.equal(item(db, 4).allowPartial, false, 'AllowPartial NULL');
    assert.equal(availableOf(item(db, 4)), 10);
});

test('availableOf: a reusable item at least 0, a consumable as it is, a kit by its scarcest line', (t) => {
    const { file, db } = database(t);
    addItem(file, 1, REUSABLE, { Quantity: 2, CheckedOutCount: 2, LostCount: 1 });
    addItem(file, 2, REUSABLE, { Quantity: 4 });
    addItem(file, 3, CONSUMABLE, { Quantity: -3 });
    addItem(file, 4, CONSUMABLE, { Quantity: 9 });
    for (const kit of [10, 11, 12, 13, 14, 15]) addItem(file, kit, KIT, { Quantity: 5 });
    addPart(file, 11, 4, 0); // a quantity per kit that is not valid
    addPart(file, 12, 2, 1); // the same item on two lines
    addPart(file, 12, 2, 3);
    addPart(file, 13, 4, 2);
    addPart(file, 13, 12, 1); // a kit in a kit: its members are not loaded
    addPart(file, 14, 14, 1); // a kit in itself
    addPart(file, 15, 3, 1);
    const available = (id: number) => availableOf(item(db, id));
    assert.deepEqual([1, 2, 3, 4].map(available), [0, 4, -3, 9]);
    assert.deepEqual([10, 11, 12, 13, 14, 15].map(available), [0, 0, 1, 0, 0, -3], 'a kit without lines has none');
    assert.equal(availableOf({ ...item(db, 2), checkedOut: 3 }), 1, 'counted from the values given, not read again');
});

test('itemById: a type no release knows and a count outside the int range are errors, not numbers', (t) => {
    const { file, db } = database(t);
    addItem(file, 1, 3);
    addItem(file, 2, REUSABLE);
    write(file, ['UPDATE InventoryItems SET Quantity = 2147483648 WHERE Id = 2']);
    assert.throws(() => itemById(db, 1), RangeError);
    assert.throws(() => itemById(db, 2), RangeError);
});

test('byCulture: letters before their case and accents', () => {
    assert.deepEqual(['b', 'Zebra', 'ä', 'A', 'äpfel', 'apple', 'a', 'z'].sort(byCulture), ['a', 'A', 'ä', 'äpfel', 'apple', 'b', 'z', 'Zebra']);
});
