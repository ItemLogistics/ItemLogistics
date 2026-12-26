// The locations as things of their own (src/stock/locations.ts, #65 step 11): what may be created, renamed, put together and
// deleted, what goes with the items, the rows of the log, and that a refused change writes nothing.
import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { createLocation, deleteLocation, locationRows, putInside, renameLocation } from '../src/stock/locations.ts';
import { KIT } from '../src/stock/items.ts';
import { checkOut } from '../src/stock/records.ts';
import { fileOf, openDb } from './any-db.ts';
import { change as unlinked } from './restore-helpers.ts';
import { NOW_TEXT, refusal, rows, sql, stock } from './stock-helpers.ts';
import { addUnit } from './stock-read-helpers.ts';

function places(t: TestContext) {
    const s = stock(t);
    sql(s.file, 'DELETE FROM InventoryItems');
    sql(s.file, 'DELETE FROM Locations');
    const id = (name: string): number => Number(rows(s.file, 'SELECT Id FROM Locations WHERE Name = ?', name)[0]!['Id']);
    return {
        ...s, id,
        /** An item at a place; the place itself is not added to the list */
        at: (name: string, location: string | null, more: { required?: boolean; category?: number; type?: number } = {}): number => {
            const item = s.reusable(name, 1);
            sql(s.file, 'UPDATE InventoryItems SET Location = ?, LocationRequired = ?, CategoryId = ?, ItemType = ? WHERE Id = ?',
                location, more.required === true ? 1 : 0, more.category ?? null, more.type ?? 1, item);
            return item;
        },
        category: (key: number, name: string, required: boolean): void =>
            sql(s.file, 'INSERT INTO Categories (Id, Name, LocationRequired) VALUES (?, ?, ?)', key, name, required ? 1 : 0),
        create: (name: string | null) => s.book((c) => createLocation(c, name)),
        rename: (key: number, name: string | null, mergeInto: number | null = null) => s.book((c) => renameLocation(c, key, name, mergeInto)),
        remove: (key: number, items: number, pieces?: number, boxes?: number) => s.book((c) => deleteLocation(c, key, items, pieces, boxes)),
        put: (key: number, parent: number | null) => s.book((c) => putInside(c, key, parent)),
        /** Creates them and gives their Ids. */
        made: async (...names: string[]): Promise<number[]> => {
            for (const name of names) await s.book((c) => createLocation(c, name));
            sql(s.file, 'DELETE FROM ActivityLogs');
            return names.map(id);
        },
        /** Every location that is in another one, as "Box 7 in Shelf A". */
        nested: (): string[] => rows(s.file, `SELECT l.Name || ' in ' || coalesce(p.Name, '?') AS Nested FROM Locations l LEFT JOIN Locations p ON l.ParentId = p.Id
            WHERE l.ParentId IS NOT NULL ORDER BY l.Id`).map((r) => String(r['Nested'])),
        details: (): string[] => s.logs().map((r) => `${String(r['Action'])}: ${String(r['Details'])}`),
        /** The own shelves of the numbered pieces */
        shelves: (): unknown[] => rows(s.file, 'SELECT LocationId FROM ItemUnits ORDER BY Id').map((r) => r['LocationId']),
        list: (lang = 'en'): string => {
            const db = openDb(s.file, { readOnly: true });
            try {
                return locationRows(db, lang).map((l) => `${l.name} ${l.items}${l.pieces === 0 ? '' : ` +${l.pieces}`}`).join(', ');
            } finally {
                db.close();
            }
        },
        all: (): string => JSON.stringify([rows(s.file, 'SELECT * FROM Locations ORDER BY Id'), rows(s.file, 'SELECT * FROM ItemUnits ORDER BY Id')]) + s.everything(),
    };
}

test('an empty location is created, renamed and deleted; each change has a row in the log that names no item', async (t) => {
    const s = places(t);
    await s.create(' Shelf A ');
    assert.equal(s.list(), 'Shelf A 0');
    await s.rename(s.id('Shelf A'), ' Rack 1 ');
    assert.equal(s.list(), 'Rack 1 0');
    await s.remove(s.id('Rack 1'), 0);
    assert.equal(s.list(), '');
    const row = { UserId: 1, Username: 'alex', EntityType: null, EntityId: null, Timestamp: NOW_TEXT };
    assert.deepEqual(s.logs().map(({ Id: _, ...r }) => ({ ...r })), [
        { ...row, Action: 'LocationCreated', Details: "Location 'Shelf A' created" },
        { ...row, Action: 'LocationRenamed', Details: "Location 'Shelf A' renamed to 'Rack 1'" },
        { ...row, Action: 'LocationDeleted', Details: "Location 'Rack 1' deleted" },
    ]);
});

test('no name and a name in use, in any case, are refused', async (t) => {
    const s = places(t);
    await s.create('Shelf Ä');
    await s.create('Rack');
    const before = s.all();
    for (const name of [null, '', '  '])
        for (const change of [s.create(name), s.rename(s.id('Rack'), name)]) assert.equal(await refusal(change), 'Enter a name for the location.');
    for (const change of [s.create('shelf ä'), s.rename(s.id('Rack'), 'SHELF Ä')]) assert.equal(await refusal(change), "Location 'Shelf Ä' already exists.");
    assert.equal(s.all(), before);
});

test('two that differ only in case stay two: a name names the one written so, and only its items move', async (t) => {
    const s = places(t);
    sql(s.file, "INSERT INTO Locations (Name) VALUES ('shelf a'), ('Shelf A')");
    const lower = s.at('Saw', 'shelf a'), upper = s.at('Drill', 'Shelf A');
    assert.equal(await refusal(s.create('Shelf A')), "Location 'Shelf A' already exists.");
    assert.equal(await refusal(s.create('SHELF A')), "Location 'shelf a' already exists.");
    // Its own name again changes nothing, though another one differs only in case
    await s.rename(s.id('Shelf A'), 'Shelf A');
    assert.equal(s.logs().length, 0);
    await s.rename(s.id('Shelf A'), 'Rack');
    assert.deepEqual([s.item(lower)['Location'], s.item(upper)['Location']], ['shelf a', 'Rack']);
});

test('a rename takes the items along and keeps the Id of the label; nothing else of the items changes', async (t) => {
    const s = places(t);
    await s.create('Shelf A');
    const item = s.at('Drill', 'Shelf A'), kit = s.at('Case', 'Shelf A', { type: KIT }), other = s.at('Saw', null);
    const id = s.id('Shelf A'), before = s.item(item);
    await s.rename(id, 'SHELF A');
    await s.rename(id, 'Rack 1');
    assert.equal(s.id('Rack 1'), id);
    assert.deepEqual(s.item(item), { ...before, Location: 'Rack 1' });
    assert.deepEqual([s.item(kit)['Location'], s.item(other)['Location'], s.list()], ['Rack 1', null, 'Rack 1 2']);
});

test('putting two together needs the Id of the other one and keeps that one', async (t) => {
    const s = places(t);
    await s.create('Shelf A');
    await s.create('Shelf B');
    const a = s.at('Drill', 'Shelf A'), b = s.at('Saw', 'Shelf B');
    const target = s.id('Shelf A'), gone = s.id('Shelf B'), before = s.all();
    assert.equal(await refusal(s.rename(gone, 'shelf a')), "Location 'Shelf A' already exists.");
    assert.equal(await refusal(s.rename(gone, 'shelf a', gone)), "Location 'Shelf A' already exists.");
    assert.equal(await refusal(s.rename(gone, 'Shelf C', target)), 'This location no longer exists.');
    assert.equal(s.all(), before);
    await s.rename(gone, 'shelf a', target);
    assert.deepEqual([s.item(a)['Location'], s.item(b)['Location'], s.list()], ['Shelf A', 'Shelf A', 'Shelf A 2']);
    assert.equal(s.id('Shelf A'), target);
    assert.deepEqual(s.logs().map((r) => [r['Action'], r['Details']]).slice(2), [['LocationMerged', "Location 'Shelf B' merged into 'Shelf A'"]]);
});

test('the Id of a deleted location is never given again', async (t) => {
    const s = places(t);
    await s.create('Shelf A');
    const id = s.id('Shelf A');
    await s.remove(id, 0);
    await s.create('Shelf B');
    assert.notEqual(s.id('Shelf B'), id);
    assert.equal(await refusal(s.rename(id, 'Shelf C')), 'This location no longer exists.');
    assert.equal(await refusal(s.remove(id, 0)), 'This location no longer exists.');
});

test('a location is deleted only with the number of items the form showed; they have none then', async (t) => {
    const s = places(t);
    await s.create('Shelf A');
    const item = s.at('Drill', 'Shelf A'), id = s.id('Shelf A'), before = s.all();
    assert.equal(await refusal(s.remove(id, 0)), "Location 'Shelf A' was not removed. The number of its items has changed in the meantime.");
    assert.equal(s.all(), before);
    await s.remove(id, 1);
    assert.equal(s.item(item)['Location'], null);
});

test('items that need a place keep it: named by name, five at most; a kit never needs one', async (t) => {
    const s = places(t);
    s.category(80, 'Needs a place', true);
    s.category(81, 'Free', false);
    await s.create('Shelf A');
    const id = s.id('Shelf A');
    s.at('Case', 'Shelf A', { type: KIT, category: 80, required: true });
    s.at('Rope', 'Shelf A', { category: 81 });
    await s.remove(id, 2);
    await s.create('Shelf A');
    const again = s.id('Shelf A');
    s.at('Screws', 'Shelf A', { category: 81, required: true });
    s.at('Drill', 'Shelf A', { category: 80 });
    s.at('Rope', 'Shelf A');
    // Before the number of items is looked at
    assert.equal(await refusal(s.remove(again, 0)), "Location 'Shelf A' was not removed. These items need one: 'Drill', 'Screws'.");
    for (let i = 1; i <= 5; i++) s.at(`Item ${i}`, 'Shelf A', { required: true });
    const before = s.all();
    assert.equal(await refusal(s.remove(again, 8)),
        "Location 'Shelf A' was not removed. These items need one: 'Drill', 'Item 1', 'Item 2', 'Item 3', 'Item 4' and 2 more.");
    assert.equal(s.all(), before);
});

test('a change that fails on its way changes neither the location nor the items', async (t) => {
    const s = places(t);
    await s.create('Shelf A');
    s.at('Drill', 'Shelf A');
    await s.create('Room');
    const id = s.id('Shelf A'), other = s.id('Room');
    // The last write of each change fails
    sql(s.file, "CREATE TRIGGER no_log BEFORE INSERT ON ActivityLogs BEGIN SELECT RAISE(ABORT, 'no log'); END");
    const before = s.all();
    for (const change of [() => s.rename(id, 'Rack 1'), () => s.remove(id, 1), () => s.create('Shelf B'), () => s.put(id, other)]) await assert.rejects(change(), /no log/);
    assert.equal(s.all(), before);
});

test('the list: by name in the order of the language, whatever the case, with the items that have exactly that name', async (t) => {
    const s = places(t);
    for (const name of ['Zelt', 'Äste', 'bin', 'Regal 1']) await s.create(name);
    s.at('Drill', 'bin');
    s.at('Saw', 'BIN');
    s.at('Case', 'bin', { type: KIT });
    assert.equal(s.list('de'), 'Äste 0, bin 2, Regal 1 0, Zelt 0');
});

test('pieces with their own shelf: counted, kept by a rename, taken along when two are put together', async (t) => {
    const s = places(t);
    for (const name of ['Shelf A', 'Shelf B', 'Shelf C']) await s.create(name);
    const [a, b, c] = ['Shelf A', 'Shelf B', 'Shelf C'].map(s.id) as [number, number, number];
    const drill = s.at('Drill', 'Shelf B'), saw = s.at('Saw', 'Shelf A'), pump = s.at('Pump', null);
    addUnit(s.file, drill, 'D1', { LocationId: a });
    addUnit(s.file, saw, 'S1', { LocationId: b });
    addUnit(s.file, pump, 'P1', { LocationId: a });
    addUnit(s.file, pump, 'P2', { LocationId: b });
    addUnit(s.file, pump, 'P3', { LocationId: c });
    addUnit(s.file, pump, 'P4');
    // Removed ones, and those of an item that is gone, do not count
    addUnit(s.file, pump, 'P5', { RetiredAt: NOW_TEXT });
    addUnit(s.file, 999, 'X', { LocationId: c });
    assert.equal(s.list(), 'Shelf A 1 +2, Shelf B 1 +2, Shelf C 0 +1');
    await s.rename(a, 'Rack');
    assert.deepEqual([s.shelves(), s.list()], [[a, b, a, b, c, null, null, c], 'Rack 1 +2, Shelf B 1 +2, Shelf C 0 +1']);
    await s.rename(b, 'Rack', a);
    assert.deepEqual([s.shelves(), s.list()], [[null, null, a, a, c, null, null, c], 'Rack 2 +2, Shelf C 0 +1'], 'a piece at the place of its item has none of its own');
});

test('a location is deleted only with the number of pieces the form showed; they are where their item is then', async (t) => {
    const s = places(t);
    await s.create('Shelf A');
    await s.create('Shelf B');
    const a = s.id('Shelf A'), b = s.id('Shelf B'), drill = s.at('Drill', 'Shelf B');
    addUnit(s.file, drill, 'D1', { LocationId: a });
    addUnit(s.file, drill, 'D2', { LocationId: a });
    // A removed one that still has the shelf: neither the list nor the check counts it, and it loses the shelf too
    addUnit(s.file, drill, 'D3', { LocationId: a, RetiredAt: NOW_TEXT });
    assert.equal(s.list(), 'Shelf A 0 +2, Shelf B 1');
    const before = s.all(), why = "Location 'Shelf A' was not removed. The number of its items has changed in the meantime.";
    for (const [items, pieces] of [[0, undefined], [0, 1], [0, 3], [2, 0], [1, 2]] as const) assert.equal(await refusal(s.remove(a, items, pieces)), why);
    assert.equal(s.all(), before);
    await s.remove(a, 0, 2);
    assert.deepEqual([s.shelves(), s.item(drill)['Location'], rows(s.file, 'PRAGMA foreign_key_check')], [[null, null, null], 'Shelf B', []]);
    // The place of the item goes, the own shelf of the piece stays
    await s.create('Shelf C');
    sql(s.file, 'UPDATE ItemUnits SET LocationId = ? WHERE SerialNumber = ?', s.id('Shelf C'), 'D1');
    await s.remove(b, 1);
    assert.deepEqual([s.shelves(), s.item(drill)['Location']], [[s.id('Shelf C'), null, null], null]);
});

test('a box moves with everything in it: its row and one line of the log, no item, no piece and no record', async (t) => {
    const s = places(t), [a, b, box, small] = await s.made('Shelf A', 'Shelf B', 'Box 7', 'Box 3') as [number, number, number, number];
    const items = Array.from({ length: 11 }, (_, i) => s.at(`Item ${i}`, 'Box 7'));
    s.at('Drill', 'Box 3');
    addUnit(s.file, items[0]!, 'P1', { LocationId: small });
    await s.book((c) => void checkOut(c, { itemId: items[1]!, checkedOutBy: 'Anna', quantity: 1, notes: null }));
    sql(s.file, 'DELETE FROM ActivityLogs');
    sql(s.file, 'DELETE FROM Notifications');
    await s.put(small, box);
    await s.put(box, b);
    const kept = (): unknown => ['InventoryItems', 'ItemUnits', 'CheckoutRecords', 'StockMovements', 'Notifications'].map((table) => rows(s.file, `SELECT * FROM ${table}`));
    const before = kept();
    await s.put(box, a);
    assert.deepEqual([kept(), s.nested()], [before, ['Box 7 in Shelf A', 'Box 3 in Box 7']]);
    assert.deepEqual(s.details(), [
        "LocationMoved: Location 'Box 3' with 2 items moved from 'none' to 'Box 7'",
        "LocationMoved: Location 'Box 7' with 12 items moved from 'none' to 'Shelf B'",
        "LocationMoved: Location 'Box 7' with 12 items moved from 'Shelf B' to 'Shelf A'",
    ]);
    const { Id: _, ...line } = s.logs()[2]!;
    assert.deepEqual({ ...line, Details: '' }, { UserId: 1, Username: 'alex', Action: 'LocationMoved', EntityType: null, EntityId: null, Timestamp: NOW_TEXT, Details: '' });
    // The same place again, and a location that is in none: nothing is written
    const all = s.all();
    await s.put(box, a);
    await s.put(b, null);
    assert.equal(s.all(), all);
    await s.put(box, null);
    sql(s.file, "UPDATE InventoryItems SET Location = NULL WHERE Name <> 'Drill'");
    sql(s.file, 'DELETE FROM ItemUnits');
    await s.put(small, null);
    await s.put(b, a);
    assert.deepEqual([s.nested(), s.details().slice(3)], [['Shelf B in Shelf A'], [
        "LocationMoved: Location 'Box 7' with 12 items moved from 'Shelf A' to 'none'",
        "LocationMoved: Location 'Box 3' with 1 item moved from 'Box 7' to 'none'",
        "LocationMoved: Location 'Shelf B' moved from 'none' to 'Shelf A'"]]);
});

test('no circle, over one, two and three levels; no place that is gone', async (t) => {
    const s = places(t), [a, b, c] = await s.made('Shelf A', 'Box 7', 'Box 3') as [number, number, number];
    await s.put(b, a);
    await s.put(c, b);
    const before = s.all();
    assert.equal(await refusal(s.put(a, a)), "'Shelf A' cannot be put into itself.");
    assert.equal(await refusal(s.put(a, b)), "'Shelf A' cannot be put into 'Box 7', because 'Box 7' is inside 'Shelf A'.");
    assert.equal(await refusal(s.put(a, c)), "'Shelf A' cannot be put into 'Box 3', because 'Box 3' is inside 'Shelf A'.");
    for (const [id, parent] of [[999, a], [999, null], [a, 999]] as const) assert.equal(await refusal(s.put(id, parent)), 'This location no longer exists.');
    assert.equal(s.all(), before);
    // One that is in a place that is gone is in none, and can be put anywhere
    unlinked(fileOf(s.file), `UPDATE Locations SET ParentId = 999 WHERE Id = ${b}`);
    const gone = s.all();
    await s.put(b, null);
    assert.equal(s.all(), gone);
    await s.put(b, a);
    assert.equal(s.details().at(-1), "LocationMoved: Location 'Box 7' moved from 'none' to 'Shelf A'");
    // A circle written by hand can be opened again
    sql(s.file, 'UPDATE Locations SET ParentId = ? WHERE Id = ?', c, a);
    await s.put(a, null);
    assert.deepEqual(s.nested(), ['Box 7 in Shelf A', 'Box 3 in Box 7']);
});

test('a shelf with two boxes is deleted: both are in none, their items still in them', async (t) => {
    const s = places(t), [a, b, c, other] = await s.made('Shelf A', 'Box 7', 'Box 3', 'Box 9') as [number, number, number, number];
    await s.put(b, a);
    await s.put(c, a);
    await s.put(other, c);
    const item = s.at('Drill', 'Box 7');
    s.at('Saw', 'Shelf A');
    const before = s.all();
    // A box was put there, or taken out, since the form was opened; the number of items is the same
    for (const boxes of [undefined, 1, 3])
        assert.equal(await refusal(s.remove(a, 1, 0, boxes)), "Location 'Shelf A' was not removed. The number of locations in it has changed in the meantime.");
    assert.equal(await refusal(s.remove(a, 0, 0, 1)), "Location 'Shelf A' was not removed. The number of its items has changed in the meantime.");
    assert.equal(s.all(), before);
    await s.remove(a, 1, 0, 2);
    assert.deepEqual([s.nested(), s.list(), s.item(item)['Location']], [['Box 9 in Box 3'], 'Box 3 0, Box 7 1, Box 9 0', 'Box 7']);
    assert.deepEqual(rows(s.file, 'PRAGMA foreign_key_check'), []);
});

test('a rename keeps what is in it; two put together: the boxes go along and the other one stays where it is', async (t) => {
    const s = places(t), [a, b, box, small] = await s.made('Shelf A', 'Shelf B', 'Box 7', 'Box 3') as [number, number, number, number];
    await s.put(box, a);
    await s.put(small, box);
    s.at('Drill', 'Box 7');
    await s.rename(a, 'Rack');
    assert.deepEqual(s.nested(), ['Box 7 in Rack', 'Box 3 in Box 7']);
    // The target is in it, at any depth
    const before = s.all();
    assert.equal(await refusal(s.rename(a, 'Box 7', box)), "'Rack' and 'Box 7' cannot be put together, because 'Box 7' is inside 'Rack'.");
    assert.equal(await refusal(s.rename(a, 'Box 3', small)), "'Rack' and 'Box 3' cannot be put together, because 'Box 3' is inside 'Rack'.");
    assert.equal(s.all(), before);
    await s.put(b, a);
    await s.rename(box, 'Shelf B', b);
    assert.deepEqual([s.nested(), s.list()], [['Shelf B in Rack', 'Box 3 in Shelf B'], 'Box 3 0, Rack 0, Shelf B 1']);
    // The other direction: a box into the shelf it is on
    await s.rename(b, 'Rack', a);
    assert.deepEqual([s.nested(), s.list(), rows(s.file, 'PRAGMA foreign_key_check')], [['Box 3 in Rack'], 'Box 3 0, Rack 1', []]);
});
