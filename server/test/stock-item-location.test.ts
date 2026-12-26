// The usual place of an item (src/stock/item-location.ts, #65 step 10c), with the .NET app's rules: who needs one, a name in another
// case, a new name, and that a move changes the place only.
import assert from 'node:assert/strict';
import test from 'node:test';
import { moveItem, setItemLocation } from '../src/stock/item-location.ts';
import { checkIn, checkOut } from '../src/stock/records.ts';
import type { At } from './any-db.ts';
import { scans } from './scan-helpers.ts';
import { NOW_TEXT, refusal, rows, sql } from './stock-helpers.ts';
import { addUnit } from './stock-read-helpers.ts';

const names = (file: At): unknown[] => rows(file, 'SELECT Name FROM Locations ORDER BY Id').map((r) => r['Name']);

test('a move changes only the place: what is out stays out, and the log says from where to where', async (t) => {
    const s = scans(t);
    const drill = s.drill('Drill', 5), shelfB = s.shelf('Shelf B');
    await s.book((c) => checkOut(c, { itemId: drill, checkedOutBy: 'Sam', quantity: 2, notes: null }));
    const { Location: _l, UpdatedAt: _u, ...before } = s.item(drill);
    s.clear();
    await s.book((c) => moveItem(c, drill, shelfB));
    const { Location: place, UpdatedAt: at, ...after } = s.item(drill);
    assert.deepEqual([place, at, after], ['Shelf B', NOW_TEXT, before]);
    const log = s.logs().at(-1)!;
    assert.deepEqual([log['Action'], log['EntityId'], log['Details'], log['Username']], ['LocationChanged', drill, "'Drill' location changed from 'Shelf A' to 'Shelf B'", 'alex']);
    assert.deepEqual([s.out(drill), s.recordsOf(drill).length, s.messages()], [2, 1, []]);
    // The place it has already: nothing is written
    const same = s.everything();
    await s.book((c) => moveItem(c, drill, shelfB));
    assert.equal(s.everything(), same);
    assert.equal(await refusal(s.book((c) => moveItem(c, drill, 999))), 'This location no longer exists.');
    assert.equal(await refusal(s.book((c) => moveItem(c, 999, shelfB))), 'Item 999 not found.');
});

test('a typed name: as it is, in another case, new, or unchanged', async (t) => {
    const s = scans(t);
    const drill = s.drill('Drill', 5, null);
    s.shelf('Lager Ä');
    s.shelf('LAGER ä');
    const set = (name: string | null) => s.book((c) => setItemLocation(c, drill, name)).then(() => s.place(drill));
    assert.equal(await set(' lager ä '), 'Lager Ä', 'the first that differs only in case');
    assert.equal(await set('LAGER ä'), 'LAGER ä', 'the exact one wins');
    assert.equal(await set(' New shelf '), 'New shelf');
    assert.deepEqual(names(s.file), ['Lager Ä', 'LAGER ä', 'New shelf']);
    assert.equal(await set(' '), null);
    assert.equal(s.logs().at(-1)!['Details'], "'Drill' location changed from 'New shelf' to 'none'");
    // An old place that is no location stays as it is written, and makes none
    sql(s.file, "UPDATE InventoryItems SET Location = ' old place ' WHERE Id = ?", drill);
    assert.equal(await set('old place'), ' old place ');
    assert.equal(names(s.file).length, 3);
});

test('an item or its category may need a place; a kit never does', async (t) => {
    const s = scans(t);
    const drill = s.drill();
    const clear = (id: number) => s.book((c) => setItemLocation(c, id, ' '));
    sql(s.file, "INSERT INTO Categories (Id, Name, LocationRequired) VALUES (90, 'Tools', 1)");
    sql(s.file, 'UPDATE InventoryItems SET CategoryId = 90 WHERE Id = ?', drill);
    assert.equal(await refusal(clear(drill)), "Location is required for items in category 'Tools'.");
    sql(s.file, 'UPDATE InventoryItems SET LocationRequired = 1 WHERE Id = ?', drill);
    assert.equal(await refusal(clear(drill)), 'Location is required for this item.');
    assert.equal(s.place(drill), 'Shelf A');
    const { kit } = s.kitOut('Kit', [drill]);
    sql(s.file, "UPDATE InventoryItems SET LocationRequired = 1, Location = 'Shelf A' WHERE Id = ?", kit);
    await clear(kit);
    assert.equal(s.place(kit), null);
});

test('an item without the place its category asks for can still be checked out and returned', async (t) => {
    const s = scans(t);
    const drill = s.drill('Drill', 1, null);
    sql(s.file, "INSERT INTO Categories (Id, Name, LocationRequired) VALUES (90, 'Tools', 1)");
    sql(s.file, 'UPDATE InventoryItems SET CategoryId = 90, LocationRequired = 1 WHERE Id = ?', drill);
    const { record } = await s.book((c) => checkOut(c, { itemId: drill, checkedOutBy: 'Sam', quantity: 1, notes: null }));
    assert.equal(s.out(drill), 1);
    await s.book((c) => checkIn(c, record.id, null));
    assert.deepEqual([s.out(drill), s.place(drill), s.differences()], [0, null, []]);
});

test('a move of the item leaves the pieces with their own shelf, but for those that are there already', async (t) => {
    const s = scans(t);
    const drill = s.drill('Drill', 5), b = s.shelf('Shelf B'), c = s.shelf('Shelf C');
    for (const [serial, shelf] of [['1', b], ['2', c], ['3', null]] as const) addUnit(s.file, drill, serial, { LocationId: shelf });
    await s.book((ch) => moveItem(ch, drill, b));
    assert.deepEqual([s.place(drill), rows(s.file, 'SELECT LocationId FROM ItemUnits ORDER BY Id').map((r) => r['LocationId'])], ['Shelf B', [null, c, null]]);
});
