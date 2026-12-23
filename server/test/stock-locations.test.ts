// The locations as things of their own (src/stock/locations.ts, #65 step 11): what may be created, renamed, put together and
// deleted, what goes with the items, the rows of the log, and that a refused change writes nothing.
import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { openDb } from '../src/db/sqlite.ts';
import { createLocation, deleteLocation, locationRows, renameLocation } from '../src/stock/locations.ts';
import { KIT } from '../src/stock/items.ts';
import { NOW_TEXT, refusal, rows, sql, stock } from './stock-helpers.ts';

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
        remove: (key: number, items: number) => s.book((c) => deleteLocation(c, key, items)),
        list: (lang = 'en'): string => {
            const db = openDb(s.file, { readOnly: true });
            try {
                return locationRows(db, lang).map((l) => `${l.name} ${l.items}`).join(', ');
            } finally {
                db.close();
            }
        },
        all: (): string => JSON.stringify(rows(s.file, 'SELECT * FROM Locations ORDER BY Id')) + s.everything(),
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
    const id = s.id('Shelf A');
    // The last write of each change fails
    sql(s.file, "CREATE TRIGGER no_log BEFORE INSERT ON ActivityLogs BEGIN SELECT RAISE(ABORT, 'no log'); END");
    const before = s.all();
    for (const change of [() => s.rename(id, 'Rack 1'), () => s.remove(id, 1), () => s.create('Shelf B')]) await assert.rejects(change(), /no log/);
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
