// Items made and edited (src/stock/item-write.ts, #65 step 10i), with the .NET app's rules: who needs a place, which numbers a
// template gives, what a blank field means, and that an edit undoes nothing booked while its form was open.
// Runs on both databases: only a column of SQLite could hold 7.0 for a whole number
import assert from 'node:assert/strict';
import test from 'node:test';
import { whoKey } from '../src/audit/who.ts';
import { checkNew, createItem, StockChanged, updateItem, type NewItem } from '../src/stock/item-write.ts';
import { KIT } from '../src/stock/items.ts';
import { CLIENT_NUMBER } from '../src/stock/numbers.ts';
import { checkOut } from '../src/stock/records.ts';
import { brokenLinks, POSTGRES } from './any-db.ts';
import { CONSUMABLE, itemEdit, items, newItem, REUSABLE, rows } from './item-helpers.ts';
import { NOW_TEXT, refusal, sql } from './stock-helpers.ts';
import { addTag, addUnit } from './stock-read-helpers.ts';

const TOOLS = "Location is required for items in category 'Tools'.", ITEM = 'Location is required for this item.';
const CATEGORY_GONE = 'This category no longer exists. Choose another one.', PRODUCT_GONE = 'This product data no longer exists. Look it up again.';
const TEMPLATE_GONE = 'This number template no longer exists. Choose another one or type a number.';
const WHOLE = 'Enter the quantity as a whole number.', BELOW_ZERO = 'Quantity cannot be negative.';

function fixture(t: { after(fn: () => void): void }) {
    const s = items(t);
    return {
        ...s,
        create: (more: Partial<NewItem> = {}) => s.book((c) => createItem(c, newItem(more))),
        edit: (id: number, more: Parameters<typeof itemEdit>[0] = {}) => s.book((c) => updateItem(c, id, itemEdit(more))),
    };
}

test('a new item of each kind is the row EF wrote: the types, the counters and what is trimmed', async (t) => {
    const s = fixture(t);
    const category = s.category('Tools'), product = s.product();
    const reusable = await s.create({
        name: ' Drill ', quantity: 7, minimum: 2, sku: ' DR-1 ', location: ' Shelf A ', locationRequired: true, categoryId: category, metadataId: product,
        expiry: '31.12.2026', scanWarning: ' Sharp ', description: ' Big\n', tags: ['red', ' Blue '], allowPartial: true,
    });
    assert.deepEqual(reusable, { id: 1, number: null });
    assert.deepEqual({ ...s.item(1) }, {
        Id: 1, Name: 'Drill', Quantity: 7, Description: 'Big', Location: 'Shelf A', LocationRequired: 1, SKU: 'DR-1', MinimumQuantity: 2, ScanWarning: 'Sharp',
        ExpiryDate: '2026-12-31', CategoryId: category, IsPublic: 0, IsMetadataMatched: 0, SelectedMetadataId: product, CreatedAt: NOW_TEXT, UpdatedAt: NOW_TEXT,
        CreatedByUserId: 1, ItemType: REUSABLE, AllowPartial: null, CheckedOutCount: 0, LostCount: 0, OutForMaintenanceCount: 0,
    });
    assert.deepEqual([s.names('Locations'), s.tagsOf(1)], [['Shelf A'], ['red', 'Blue']]);

    await s.create({ name: 'Glue', type: CONSUMABLE, quantity: 3, minimum: -1, sku: ' ', location: ' ', scanWarning: ' ', description: '', expiry: 'soon', allowPartial: true });
    const columns = 'Quantity, MinimumQuantity, SKU, Location, ScanWarning, Description, ExpiryDate, CategoryId, SelectedMetadataId, ItemType, AllowPartial, CheckedOutCount, LostCount, OutForMaintenanceCount';
    assert.deepEqual(Object.values(rows(s.file, `SELECT ${columns} FROM InventoryItems WHERE Id = 2`)[0]!), [3, -1, null, null, null, null, null, null, null, CONSUMABLE, null, null, null, null]);
    for (const allowPartial of [false, true]) await s.create({ name: 'Set', type: KIT, quantity: 0, allowPartial });
    assert.deepEqual(rows(s.file, 'SELECT AllowPartial, CheckedOutCount, LostCount, OutForMaintenanceCount FROM InventoryItems WHERE ItemType = 2').map((r) => Object.values(r)),
        [[0, null, null, null], [1, null, null, null]]);
    // Whole numbers, not 7.0, in every column; one of PostgreSQL holds nothing else
    if (!POSTGRES) assert.deepEqual(rows(s.file, 'SELECT DISTINCT typeof(Quantity) AS q, typeof(MinimumQuantity) AS m, typeof(CreatedByUserId) AS u, typeof(ItemType) AS t FROM InventoryItems')
        .map((r) => Object.values(r)), [['integer', 'integer', 'integer', 'integer']]);
    s.sound();
});

test('the log and the event of a new item', async (t) => {
    const s = fixture(t);
    await s.create({ name: ' Drill ', quantity: 7, sku: 'DR-1' });
    await s.create({ name: 'Glue', type: CONSUMABLE });
    await s.create({ name: 'Set', type: KIT, quantity: 0 });
    assert.deepEqual(s.logs().map((l) => [l['UserId'], l['Username'], l['Action'], l['EntityType'], l['EntityId'], l['Details'], l['Timestamp']]), [
        [1, 'alex', 'Created', 'InventoryItem', 1, "Created Reusable item 'Drill'", NOW_TEXT],
        [1, 'alex', 'Created', 'InventoryItem', 2, "Created Consumable item 'Glue'", NOW_TEXT], [1, 'alex', 'Created', 'InventoryItem', 3, "Created Kit item 'Set'", NOW_TEXT],
    ]);
    assert.deepEqual(s.messages()[0], ['event', 'item.created', { item: { id: 1, name: 'Drill', sku: 'DR-1', quantity: 7 }, actor: 'alex' }]);
    assert.equal(s.messages().length, 3);
});

test('every refusal of a new item leaves the database as it was, and checkNew alone writes nothing', async (t) => {
    const s = fixture(t);
    const tools = s.category('Tools', true), clients = s.template('C-', 1, 1, CLIENT_NUMBER);
    const refusals: [Partial<NewItem>, string][] = [
        [{ name: ' ' }, 'Name is required.'], [{ quantity: -1 }, BELOW_ZERO], [{ categoryId: 99 }, CATEGORY_GONE], [{ metadataId: 99 }, PRODUCT_GONE],
        [{ categoryId: tools, location: null }, TOOLS], [{ categoryId: tools, location: ' ' }, TOOLS], [{ locationRequired: true, location: null }, ITEM],
        [{ newCategory: 'tools', location: null }, TOOLS], [{ templateId: 99 }, TEMPLATE_GONE], [{ templateId: clients }, TEMPLATE_GONE],
        // The first one counts
        [{ categoryId: 99, metadataId: 99, locationRequired: true, location: null, templateId: 99 }, CATEGORY_GONE],
        [{ metadataId: 99, locationRequired: true, location: null, templateId: 99 }, PRODUCT_GONE],
        [{ locationRequired: true, location: null, templateId: 99 }, ITEM],
    ];
    const before = s.whole();
    for (const [more, message] of refusals) {
        const input = { location: 'New shelf', tags: ['new'], ...more };
        assert.equal(await refusal(s.create(input)), message, JSON.stringify(more));
        // Kept this time: what checkNew itself wrote would be there
        assert.equal(await s.book((c) => assert.throws(() => checkNew(c, newItem(input)), { message })), undefined);
        assert.equal(s.whole(), before, JSON.stringify(more));
    }
    await s.book((c) => checkNew(c, newItem({ location: 'New shelf', tags: ['new'], newCategory: 'New' })));
    assert.equal(s.whole(), before, 'also when nothing is wrong');
    await assert.rejects(s.book((c) => createItem(c, newItem()), { actor: whoKey({ id: 1, name: 'shop' }) }), /account/);
    assert.equal(s.whole(), before);
});

test('a new item with a place, or when nothing needs one; a kit never does', async (t) => {
    const s = fixture(t);
    const tools = s.category('Tools', true), parts = s.category('Parts');
    await s.create({ location: 'Shelf A', categoryId: tools, locationRequired: true });
    await s.create({ categoryId: parts });
    await s.create();
    await s.create({ type: KIT, quantity: 0, categoryId: tools, locationRequired: true });
    await s.create({ location: 'SHELF a' });
    assert.deepEqual(rows(s.file, 'SELECT Location, LocationRequired, CategoryId FROM InventoryItems ORDER BY Id').map((r) => Object.values(r)),
        [['Shelf A', 1, tools], [null, 0, parts], [null, 0, null], [null, 1, tools], ['Shelf A', 0, null]]);
    assert.deepEqual(s.names('Locations'), ['Shelf A']);
    s.sound();
});

test('a category made with the item: once, and an existing one is taken in any case', async (t) => {
    const s = fixture(t);
    const tools = s.category('Tools');
    for (const newCategory of ['TOOLS', ' New ', 'new', ' ']) await s.create({ newCategory });
    assert.deepEqual(s.names('Categories'), ['Tools', 'New']);
    assert.deepEqual(rows(s.file, 'SELECT CategoryId FROM InventoryItems ORDER BY Id').map((r) => r['CategoryId']), [tools, tools + 1, tools + 1, null]);
    s.sound();
});

test('a template gives every kind of item its number, a typed SKU comes first, and a refused save gives none away', async (t) => {
    const s = fixture(t);
    const h20 = s.template('H20-');
    const given = async (more: Partial<NewItem> = {}): Promise<[unknown, unknown]> => {
        const { id, number } = await s.create({ templateId: h20, ...more });
        return [number, s.item(id)['SKU']];
    };
    assert.deepEqual(await given({ type: CONSUMABLE }), ['H20-1', 'H20-1']);
    assert.deepEqual(await given({ type: REUSABLE, sku: ' 4006381333931 ' }), [null, '4006381333931'], 'the answer names only a number that was given');
    assert.deepEqual(await given({ type: KIT, quantity: 0, sku: ' ' }), ['H20-2', 'H20-2']);
    await refusal(given({ locationRequired: true }));
    await assert.rejects(s.book((c) => { createItem(c, newItem({ templateId: h20 })); throw new Error('disk full'); }), /disk full/);
    assert.deepEqual([s.next(), await given()], [[3], ['H20-3', 'H20-3']]);
    // Two items may share a SKU
    assert.deepEqual(await given({ sku: 'h20-3' }), [null, 'h20-3']);
    // A typed SKU needs no template, so one that is gone or gives client numbers is no reason to refuse
    for (const templateId of [99, s.template('C-', 1, 1, CLIENT_NUMBER)]) assert.deepEqual(await given({ sku: 'X', templateId }), [null, 'X']);
    sql(s.file, "UPDATE AppSettings SET Value = 'false' WHERE Key = 'module.numbers.enabled'");
    assert.deepEqual([await given(), await given({ templateId: 99 }), s.next()], [[null, null], [null, null], [4, 1]], 'the module is off');
});

test('saving at the same time gives different numbers', async (t) => {
    const s = fixture(t);
    const h20 = s.template('H20-');
    const numbers = await Promise.all(Array.from({ length: 20 }, () => s.create({ templateId: h20 })));
    assert.deepEqual(numbers.map((n) => n.number).sort(), Array.from({ length: 20 }, (_, i) => `H20-${i + 1}`).sort());
    assert.deepEqual(s.next(), [21]);
});

test('an edit writes the form and nothing else', async (t) => {
    const s = fixture(t);
    const category = s.category('Tools'), product = s.product();
    addTag(s.file, 1, 'red');
    const id = s.reusable('Drill', 5, 'DR-1');
    sql(s.file, 'UPDATE InventoryItems SET CheckedOutCount = 2, LostCount = 1, OutForMaintenanceCount = 1, IsPublic = 1, AllowPartial = NULL WHERE Id = ?', id);
    const before = s.item(id);
    const result = await s.edit(id, {
        name: ' Big drill ', quantity: 6, openingQuantity: 5, minimum: 3, sku: ' DR-2 ', location: ' Shelf A ', openingLocation: '', locationRequired: true, categoryId: category,
        selectedMetadataId: product, expiry: '2027-01-31', scanWarning: ' Sharp ', description: ' Text ', tags: ['RED', 'new'], allowPartial: true,
    });
    assert.deepEqual(result, { ownNumber: null, keptNumber: null });
    assert.deepEqual({ ...s.item(id) }, {
        ...before, Name: 'Big drill', Quantity: 6, MinimumQuantity: 3, SKU: 'DR-2', Location: 'Shelf A', LocationRequired: 1, CategoryId: category, SelectedMetadataId: product,
        IsMetadataMatched: 1, ExpiryDate: '2027-01-31', ScanWarning: 'Sharp', Description: 'Text', UpdatedAt: NOW_TEXT,
    });
    assert.deepEqual([s.tagsOf(id), s.movements()], [['red', 'new'], []]);
    assert.deepEqual([s.logs().map((l) => [l['Action'], l['EntityId'], l['Details']]), s.messages()],
        [[['Updated', id, "Updated item 'Big drill'"]], [['event', 'item.updated', { item: { id, name: 'Big drill', sku: 'DR-2', quantity: 6 }, actor: 'alex' }]]]);
    // Emptied fields; the product data and the box for the place are kept when the form does not send them
    await s.edit(id, { quantity: 6, openingQuantity: 6, location: 'Shelf A' });
    const { Name, Quantity, MinimumQuantity, SKU, LocationRequired, CategoryId, SelectedMetadataId, IsMetadataMatched, ExpiryDate, ScanWarning, Description } = s.item(id);
    assert.deepEqual([Name, Quantity, MinimumQuantity, SKU, LocationRequired, CategoryId, SelectedMetadataId, IsMetadataMatched, ExpiryDate, ScanWarning, Description],
        ['Renamed', 6, 0, null, 1, null, product, 1, null, null, null]);
    assert.deepEqual([s.tagsOf(id), brokenLinks(s.file)], [[], []]);
});

test('the quantity is only written when it was edited', async (t) => {
    const s = fixture(t);
    // [entered, opened with, wanted]: the stock is 7
    for (const [quantity, openingQuantity, wanted] of [[10, 10, 7], [12, 7, 12], [12, null, 12], [0, 7, 0]] as const) {
        const id = s.consumable('Screws', 7);
        await s.edit(id, { quantity, openingQuantity });
        assert.deepEqual([s.item(id)['Quantity'], s.item(id)['Name']], [wanted, 'Renamed']);
    }
});

test('an edited quantity is refused when the stock changed in the meantime, and the answer holds the stock', async (t) => {
    const s = fixture(t);
    const id = s.consumable('Screws', 7), before = s.whole();
    await assert.rejects(s.edit(id, { quantity: 15, openingQuantity: 10 }), (error) => {
        assert.ok(error instanceof StockChanged);
        assert.deepEqual([error.current, error.message], [7, 'The quantity has changed to 7 in the meantime, so nothing was saved. Check the quantity and save again.']);
        return true;
    });
    assert.equal(s.whole(), before);
    await s.edit(id, { quantity: 15, openingQuantity: 7 });
    assert.equal(s.item(id)['Quantity'], 15);
});

test('the quantity cannot go below what is away, but an item that is already below can be renamed and raised', async (t) => {
    const s = fixture(t);
    const drill = (quantity: number): number => {
        const id = s.reusable('Drill', quantity);
        sql(s.file, 'UPDATE InventoryItems SET CheckedOutCount = 2, LostCount = 1, OutForMaintenanceCount = 3 WHERE Id = ?', id);
        return id;
    };
    const id = drill(8), before = s.whole();
    assert.equal(await refusal(s.edit(id, { quantity: 5, openingQuantity: 8 })), 'Cannot set Quantity to 5: 2 checked out, 1 lost, 3 in maintenance.');
    assert.equal(s.whole(), before);
    await s.edit(id, { quantity: 6, openingQuantity: 8 });
    assert.equal(s.item(id)['Quantity'], 6);
    for (const quantity of [4, 5]) {
        const below = drill(4);
        await s.edit(below, { quantity, openingQuantity: 4 });
        assert.deepEqual([s.item(below)['Quantity'], s.item(below)['Name']], [quantity, 'Renamed']);
    }
});

test('every refusal of an edit leaves the database as it was', async (t) => {
    const s = fixture(t);
    const tools = s.category('Tools', true), clients = s.template('C-', 1, 1, CLIENT_NUMBER);
    const id = s.consumable('Screws', 7), before = s.whole();
    for (const [more, message] of [
        [{ name: null }, 'Name is required.'], [{ name: ' ' }, 'Name is required.'], [{ quantity: null }, WHOLE], [{ quantity: null, openingQuantity: 7 }, WHOLE],
        [{ quantity: -1, openingQuantity: 7 }, BELOW_ZERO], [{ quantity: -1 }, BELOW_ZERO], [{ categoryId: 99 }, CATEGORY_GONE], [{ selectedMetadataId: 99 }, PRODUCT_GONE],
        [{ categoryId: tools }, TOOLS], [{ locationRequired: true, location: ' ' }, ITEM], [{ templateId: 99 }, TEMPLATE_GONE], [{ templateId: clients }, TEMPLATE_GONE],
        [{ quantity: null, categoryId: 99 }, WHOLE], [{ categoryId: 99, selectedMetadataId: 99, locationRequired: true }, CATEGORY_GONE],
    ] as const) {
        assert.equal(await refusal(s.edit(id, { openingQuantity: 7, quantity: 7, tags: ['new'], ...more })), message, JSON.stringify(more));
        assert.equal(s.whole(), before, JSON.stringify(more));
    }
    assert.equal(await refusal(s.edit(99)), 'Item not found.');
});

test('a kit holds no stock: an empty quantity keeps what is there, and only a kit takes the box for parts of it', async (t) => {
    const s = fixture(t);
    const { id: kit } = await s.create({ type: KIT, quantity: 0 }), glue = s.consumable('Glue', 1);
    await s.edit(kit, { quantity: null, allowPartial: true });
    await s.edit(glue, { allowPartial: true });
    assert.deepEqual([s.item(kit)['Quantity'], s.item(kit)['AllowPartial'], s.item(glue)['AllowPartial']], [0, 1, null]);
    await s.edit(kit, { quantity: null });
    assert.deepEqual([s.item(kit)['AllowPartial'], s.item(kit)['CheckedOutCount']], [0, null]);
});

test('a place that was not touched in the form keeps a move made since; an entered one counts', async (t) => {
    const s = fixture(t);
    for (const name of ['Shelf A', 'Shelf B']) s.insert('Locations', { Name: name });
    const placed = async (now: string | null, openingLocation: string | null, location: string | null): Promise<unknown> => {
        const id = s.consumable('Glue', 1);
        sql(s.file, 'UPDATE InventoryItems SET Location = ? WHERE Id = ?', now, id);
        await s.edit(id, { openingLocation, location });
        return s.item(id)['Location'];
    };
    assert.equal(await placed('Shelf B', 'Shelf A', ' Shelf A '), 'Shelf B', 'moved in the meantime');
    assert.equal(await placed('Shelf B', '', ''), 'Shelf B', 'opened without a place, given one in the meantime');
    assert.equal(await placed('Shelf B', '', null), 'Shelf B');
    assert.equal(await placed('Shelf B', null, ''), null, 'who does not say what it was opened with empties it');
    assert.equal(await placed('Shelf A', 'Shelf A', ''), null, 'emptied');
    assert.equal(await placed(null, '', 'shelf a'), 'Shelf A', 'the one that is there');
    assert.equal(await placed(' old place', null, 'old place'), ' old place', 'unchanged it stays as it is written, and makes none');
    assert.deepEqual(s.names('Locations'), ['Shelf A', 'Shelf B']);
    assert.equal(await placed('Shelf A', 'Shelf A', 'Shelf C'), 'Shelf C');
    assert.deepEqual(s.names('Locations'), ['Shelf A', 'Shelf B', 'Shelf C']);
    // Two locations that differ only in their case: each item keeps its own, also for a caller without the opening place
    s.insert('Locations', { Name: 'shelf a' });
    assert.deepEqual([await placed('Shelf A', null, 'Shelf A'), await placed('shelf a', null, 'shelf a'), await placed(null, null, 'shelf a')], ['Shelf A', 'shelf a', 'shelf a']);
});

test('an edit without a place is refused when the item or its category needs one; the box and the place in one save work', async (t) => {
    const s = fixture(t);
    const tools = s.category('Tools', true), parts = s.category('Parts');
    const { id: byCategory } = await s.create({ location: 'Shelf A', categoryId: tools }), { id: byItem } = await s.create({ location: 'Shelf B', categoryId: parts, locationRequired: true });
    const { id: kit } = await s.create({ type: KIT, quantity: 0 });
    const before = s.whole();
    assert.equal(await refusal(s.edit(byCategory, { location: '', categoryId: tools })), TOOLS);
    assert.equal(await refusal(s.edit(byItem, { categoryId: parts })), ITEM, 'the box that was not sent stays ticked');
    assert.equal(s.whole(), before);
    await s.edit(byItem, { locationRequired: false });
    await s.edit(kit, { categoryId: tools, locationRequired: true });
    assert.deepEqual([byItem, kit].map((id) => [s.item(id)['Location'], s.item(id)['LocationRequired']]), [[null, 0], [null, 1]]);
    assert.equal(await refusal(s.edit(byItem, { locationRequired: true })), ITEM);
    await s.edit(byItem, { location: 'Shelf A', locationRequired: true });
    assert.deepEqual([s.item(byItem)['Location'], s.item(byItem)['LocationRequired']], ['Shelf A', 1]);
    s.sound();
});

test('the SKU of an edit: typed, kept, given by the template, or removed', async (t) => {
    const s = fixture(t);
    const h20 = s.template('H20-');
    const juice = s.reusable('Juice', 1), tea = s.reusable('Tea', 1, 'T-1');
    const edit = async (id: number, sku: string | null, templateId: number | null) => [await s.edit(id, { sku, templateId }), s.item(id)['SKU']];
    assert.deepEqual(await edit(juice, '', h20), [{ ownNumber: 'H20-1', keptNumber: null }, 'H20-1']);
    assert.deepEqual(await edit(tea, 'T-1', h20), [{ ownNumber: null, keptNumber: null }, 'T-1']);
    assert.deepEqual(await edit(tea, ' ', h20), [{ ownNumber: null, keptNumber: 'T-1' }, 'T-1'], 'given while the form was open');
    assert.deepEqual(await edit(tea, null, 99), [{ ownNumber: null, keptNumber: 'T-1' }, 'T-1'], 'the template is not asked');
    assert.deepEqual(await edit(tea, ' T-2 ', null), [{ ownNumber: null, keptNumber: null }, 'T-2']);
    assert.deepEqual(await edit(tea, null, null), [{ ownNumber: null, keptNumber: null }, null]);
    assert.deepEqual(s.next(), [2]);
});

test('an edit undoes nothing booked while its form was open', async (t) => {
    const s = fixture(t);
    const id = s.reusable('Drill', 5);
    await s.book((c) => checkOut(c, { itemId: id, checkedOutBy: 'Sam', quantity: 2, notes: null }));
    sql(s.file, 'UPDATE InventoryItems SET Quantity = 9 WHERE Id = ?', id);
    await s.edit(id, { name: 'Drill 2', quantity: 5, openingQuantity: 5 });
    assert.deepEqual([s.item(id)['Name'], s.counters(id)], ['Drill 2', { quantity: 9, checkedOut: 2, lost: 0 }]);
    // Checkouts and edits one after the other in any order
    await Promise.all(Array.from({ length: 12 }, (_, i) => (i % 2 === 0
        ? s.book((c) => checkOut(c, { itemId: id, checkedOutBy: 'Kim', quantity: 1, notes: null })) : s.edit(id, { name: `Drill ${i}`, quantity: 5, openingQuantity: 5 }))));
    assert.deepEqual(s.counters(id), { quantity: 9, checkedOut: 8, lost: 0 });
    s.sound();
});

test('serial numbers: no quantity below them, and no new SKU that is one of them', async (t) => {
    const s = fixture(t);
    const id = s.reusable('Drill', 5, 'DR-1'), other = s.reusable('Saw', 5), glue = s.consumable('Glue', 5);
    addUnit(s.file, id, 'FXC-ö');
    addUnit(s.file, id, 'GONE', { RetiredAt: NOW_TEXT });
    addUnit(s.file, glue, 'G1');
    const edit = (more: Parameters<typeof itemEdit>[0]) => s.edit(id, { sku: 'DR-1', quantity: 5, openingQuantity: 5, ...more });
    const before = s.whole();
    assert.equal(await refusal(edit({ quantity: 0 })), 'Cannot set Quantity to 0: 1 piece has a serial number. Remove the number of the piece that is gone first.');
    assert.equal(await refusal(edit({ quantity: -1 })), 'Cannot set Quantity to -1: 0 checked out, 0 lost, 0 in maintenance.', 'as before');
    assert.equal(await refusal(edit({ sku: ' fxc-Ö ' })), 'fxc-Ö is a serial number of this item. It cannot be its SKU too.');
    assert.equal(s.whole(), before);
    await edit({ quantity: 1 });
    const numbered = ['B', 'C'].map((serial) => addUnit(s.file, id, serial));
    // Below the pieces already, as an older release can leave it: it can still be renamed and raised, not lowered
    await s.edit(id, { sku: 'DR-1', quantity: 1, openingQuantity: 1 });
    await s.edit(id, { sku: 'DR-1', quantity: 2, openingQuantity: 1 });
    assert.equal(await refusal(s.edit(id, { sku: 'DR-1', quantity: 1, openingQuantity: 2 })), 'Cannot set Quantity to 1: 3 pieces have a serial number. Remove the numbers of the pieces that are gone first.');
    for (const unitId of numbered) await s.book((c) => checkOut(c, { itemId: id, checkedOutBy: 'Sam', quantity: 1, notes: null, unitId }));
    assert.equal(await refusal(s.edit(id, { sku: 'DR-1', quantity: 1, openingQuantity: 2 })), 'Cannot set Quantity to 1: 2 checked out, 0 lost, 0 in maintenance.', 'the first refusal is the one there was');
    // A removed number, the number of another item, and a SKU that was there before
    await s.edit(id, { sku: 'gone', quantity: 2, openingQuantity: 2 });
    await s.edit(other, { sku: 'FXC-ö', quantity: 5, openingQuantity: 5 });
    sql(s.file, "UPDATE InventoryItems SET SKU = 'B' WHERE Id = ?", id);
    await s.edit(id, { sku: 'B', quantity: 2, openingQuantity: 2 });
    await s.edit(glue, { sku: 'G1', quantity: 0, openingQuantity: 5 });
    assert.deepEqual([id, other, glue].map((i) => s.item(i)['SKU']), ['B', 'FXC-ö', 'G1']);
    s.sound();
});

test('serial numbers: no quantity with which the numbered pieces and those gone without a number do not fit together', async (t) => {
    const s = fixture(t);
    const id = s.reusable('Drill', 6, 'DR-1');
    const edit = (quantity: number, openingQuantity: number) => s.edit(id, { sku: 'DR-1', quantity, openingQuantity });
    const lend = (quantity: number, unitId?: number) => s.book((c) => checkOut(c, { itemId: id, checkedOutBy: 'Sam', quantity, notes: null, ...(unitId === undefined ? {} : { unitId }) }));
    const [a1] = ['A1', 'B1'].map((serial) => addUnit(s.file, id, serial, { CreatedAt: '2026-01-01 00:00:00' }));
    await lend(3);
    const before = s.whole();
    for (const quantity of [3, 4]) {
        assert.equal(await refusal(edit(quantity, 6)), `Cannot set Quantity to ${quantity}: Pieces with a serial number: 2, checked out, installed or lost without one: 3. Return or correct those pieces first.`);
        assert.equal(s.whole(), before);
    }
    await edit(5, 6);
    await lend(1, a1);
    s.sound();
    // Numbered after the loan, both pieces can be among the three that are out: then three pieces are all there are
    const late = s.reusable('Saw', 5);
    await s.book((c) => checkOut(c, { itemId: late, checkedOutBy: 'Kim', quantity: 3, notes: null }));
    for (const serial of ['L1', 'L2']) addUnit(s.file, late, serial, { CreatedAt: '2027-01-01 00:00:00' });
    await s.edit(late, { quantity: 3, openingQuantity: 5 });
    assert.equal(s.item(late)['Quantity'], 3);
    s.sound();
});

test('no new SKU that is the other form of a serial number of the item (#10)', async (t) => {
    const s = fixture(t);
    const upc = '036000291452', ean = `0${upc}`;
    for (const [serial, sku] of [[upc, ean], [ean, upc]] as const) {
        const id = s.reusable('Drill', 5), piece = addUnit(s.file, id, serial);
        const edit = (to: string) => s.edit(id, { sku: to, quantity: 5, openingQuantity: 5 });
        const before = s.whole();
        assert.equal(await refusal(edit(sku)), `${sku} is a serial number of this item. It cannot be its SKU too.`);
        assert.equal(s.whole(), before);
        // The number of a removed piece is free, as in the same form
        sql(s.file, 'UPDATE ItemUnits SET RetiredAt = ? WHERE Id = ?', NOW_TEXT, piece);
        await edit(sku);
        assert.equal(s.item(id)['SKU'], sku);
    }
    // With a wrong check digit it is another number
    const id = s.reusable('Saw', 5);
    addUnit(s.file, id, '036000291453');
    await s.edit(id, { sku: '0036000291453', quantity: 5, openingQuantity: 5 });
    assert.equal(s.item(id)['SKU'], '0036000291453');
    s.sound();
});

test('a new place of the item: a piece whose own shelf it is has none of its own any more', async (t) => {
    const s = fixture(t);
    const [a, b] = ['Shelf A', 'Shelf B'].map((name) => s.insert('Locations', { Name: name })) as [number, number];
    const id = s.reusable('Drill', 5), other = s.reusable('Saw', 5);
    for (const [item, serial, shelf] of [[id, '1', a], [id, '2', b], [other, '3', a]] as const) addUnit(s.file, item, serial, { LocationId: shelf });
    const shelves = (): unknown[] => rows(s.file, 'SELECT LocationId FROM ItemUnits ORDER BY Id').map((r) => r['LocationId']);
    await s.edit(id, { quantity: 5, location: 'shelf a' });
    assert.deepEqual([s.item(id)['Location'], shelves()], ['Shelf A', [null, b, a]]);
    await s.edit(id, { quantity: 5, location: 'Shelf C' });
    assert.deepEqual(shelves(), [null, b, a], 'the others stay where they are');
    await s.edit(id, { quantity: 5, location: null });
    assert.deepEqual(shelves(), [null, b, a]);
    s.sound();
});
