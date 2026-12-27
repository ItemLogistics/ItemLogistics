// The lists of items (#65 step 10b, stock/list.ts): what the search finds and in which order, the reusable items, and
// what a scanned code stands for (the scan cases of LocationTests, ClientNumberTests and ScanMoveTests of the .NET app).
// Runs on both databases: the search on SQLite is a statement with instr(), which the translator knows
import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import type { Db } from '../src/db/db.ts';
import { toJson, type Json } from '../src/lib/dotnet-json.ts';
import { firstItems, idBySku, matchingIds, reusableItems, scanned, searchItems } from '../src/stock/list.ts';
import { openDb, type At } from './any-db.ts';
import { signinDb, write } from './signin-helpers.ts';
import { add, addClient, addItem, addPart, addRecord, addTag, addUnit, AT, CONSUMABLE, KIT, REUSABLE } from './stock-read-helpers.ts';

function database(t: TestContext): { file: At; db: Db } {
    const file = signinDb(t);
    const db = openDb(file, { readOnly: true });
    t.after(() => db.close());
    return { file, db };
}

const plain = (value: Json): any => JSON.parse(toJson(value, 'relaxed'));
const names = (rows: Json): string[] => plain(rows).map((r: { name: string }) => r.name);
const scan = (db: Db, code: string, canMove = true) => plain(scanned(db, code, canMove));

test('the search looks in name, SKU, location, description, category and tags', (t) => {
    const { file, db } = database(t);
    add(file, 'Categories', { Id: 1, Name: 'Hand Tools', Color: '#111111', LocationRequired: 0 });
    addItem(file, 1, REUSABLE, { Name: 'Drill', Quantity: 5, CheckedOutCount: 2, SKU: 'W-1', Location: 'Shelf A', Description: 'With battery', CategoryId: 1 });
    addItem(file, 2, CONSUMABLE, { Name: 'Tape', CategoryId: 77 });
    addTag(file, 1, 'Zebra', 1);
    addTag(file, 2, 'äh', 1);
    for (const q of ['dRILL', 'w-1', 'shelf', 'BATTERY', 'hand t', 'zebr']) assert.deepEqual(names(searchItems(db, q)), ['Drill'], q);
    assert.equal(JSON.stringify(plain(searchItems(db, 'drill'))), JSON.stringify([{
        id: 1, name: 'Drill', location: 'Shelf A', sku: 'W-1', itemType: 1, availableQuantity: 3, categoryName: 'Hand Tools', categoryColor: '#111111',
        tags: ['äh', 'Zebra'],
    }]));
    assert.deepEqual(plain(searchItems(db, 'tape'))[0].tags, []);
    for (const q of ['nothing', '%', '_', "'", ' drill']) assert.deepEqual(searchItems(db, q), [], q);
});

test('the search is in binary order of the names, then by Id, and lowers only A to Z in the stored text', (t) => {
    const { file, db } = database(t);
    ['b item', 'Ä item', 'a item', 'B item', 'a item'].forEach((Name, i) => addItem(file, i + 1, CONSUMABLE, { Name }));
    assert.deepEqual(plain(searchItems(db, 'ITEM')).map((r: { id: number }) => r.id), [4, 3, 5, 1, 2]);
    assert.deepEqual(names(searchItems(db, 'ä')), [], 'the stored Ä is not lowered');
    write(file, ["UPDATE InventoryItems SET Name = 'ä item' WHERE Id = 2"]);
    assert.deepEqual(names(searchItems(db, 'Ä')), ['ä item'], 'the query is');
    // In German and English the capital dotted I becomes i, as in the .NET app
    addItem(file, 6, CONSUMABLE, { Name: 'Istanbul Regal' });
    addItem(file, 7, CONSUMABLE, { Name: 'İzmir', SKU: 'İ-1' });
    assert.deepEqual(names(searchItems(db, 'İstanbul')), ['Istanbul Regal']);
    assert.deepEqual([names(searchItems(db, 'İzmir')), idBySku(db, 'İ-1')], [[], null], 'the stored İ is not lowered');
});

test('a kit in a list is counted by its members', (t) => {
    const { file, db } = database(t);
    addItem(file, 1, KIT, { Name: 'Kit' });
    addItem(file, 2, REUSABLE, { Name: 'Lamp', Quantity: 7, CheckedOutCount: 1 });
    addItem(file, 3, CONSUMABLE, { Name: 'Tape', Quantity: 10 });
    addItem(file, 4, KIT, { Name: 'Kit empty' });
    addPart(file, 1, 2, 2);
    addPart(file, 1, 3, 4);
    assert.deepEqual(plain(searchItems(db, 'kit')).map((r: { availableQuantity: number }) => r.availableQuantity), [2, 0]);
});

test('the reusable items are in the order people sort them', (t) => {
    const { file, db } = database(t);
    ['Zebra', 'äpfel', 'b', 'Apfel'].forEach((Name, i) => addItem(file, i + 1, REUSABLE, { Name, Quantity: 2, CheckedOutCount: i, MinimumQuantity: 1 }));
    addItem(file, 9, CONSUMABLE, { Name: 'a consumable' });
    addItem(file, 10, KIT, { Name: 'a kit' });
    assert.deepEqual(names(reusableItems(db)), ['Apfel', 'äpfel', 'b', 'Zebra']);
    assert.equal(JSON.stringify(plain(reusableItems(db))[1]), JSON.stringify({
        id: 2, name: 'äpfel', location: null, sku: null, availableQuantity: 1, categoryName: null, categoryColor: null, isLowStock: true,
    }));
});

test('the item of a SKU: the first the search finds by name whose whole SKU it is', (t) => {
    const { file, db } = database(t);
    addItem(file, 1, CONSUMABLE, { Name: 'B', SKU: 'dup' });
    addItem(file, 2, CONSUMABLE, { Name: 'A', SKU: 'DUP' });
    addItem(file, 3, CONSUMABLE, { Name: '1', SKU: 'DUP-2', Description: 'dup' });
    assert.equal(idBySku(db, 'Dup'), 2);
    assert.equal(idBySku(db, 'DUP-2'), 3);
    for (const sku of ['du', ' dup', 'x']) assert.equal(idBySku(db, sku), null, sku);
});

test('the SKU of a UPC-A is found with its EAN-13 too and the other way round, only when the code as it is finds nothing', (t) => {
    const { file, db } = database(t), upc = '036000291452', ean = `0${upc}`;
    addItem(file, 1, REUSABLE, { Name: 'Saw', SKU: ean });
    // In its name only: no hit of the SKU, so the other form still counts
    addItem(file, 2, REUSABLE, { Name: `Box ${upc}`, SKU: '036000291453' });
    const both = () => [upc, ean].map((sku) => [idBySku(db, sku), names(scan(db, ` ${sku} `).items)]);
    assert.deepEqual(both(), [[1, ['Saw']], [1, ['Saw']]]);
    for (const sku of ['0036000291453', '36000291452']) assert.deepEqual([idBySku(db, sku), scan(db, sku).items], [null, []], 'no check digit, or not 12 digits');
    addItem(file, 3, REUSABLE, { Name: 'Drill', SKU: upc });
    assert.deepEqual(both(), [[3, ['Drill']], [1, ['Saw']]]);
    write(file, ['DELETE FROM InventoryItems WHERE Id = 1']);
    assert.deepEqual(both(), [[3, ['Drill']], [3, ['Drill']]]);
    // A client with this number is an exact hit
    addClient(file, 4, 'Hans', null, { Number: ean });
    assert.deepEqual([scan(db, ean).client.id, scan(db, ean).items, scan(db, upc).client], [4, [], null]);
});

test('the search of the desk field finds a UPC-A by its EAN-13 as well, the code as it is first', (t) => {
    const { file, db } = database(t), upc = '036000291452', ean = `0${upc}`, first = (query: string) => names(plain(firstItems(db, query, 7)));
    addItem(file, 1, REUSABLE, { Name: 'Drill', SKU: upc });
    addItem(file, 2, REUSABLE, { Name: 'Saw', SKU: '036000291453' });
    assert.deepEqual([first(ean), first(upc), first('0036000291453')], [['Drill'], ['Drill'], []], 'the last has no check digit');
    addItem(file, 3, REUSABLE, { Name: 'Axe', SKU: ean });
    addItem(file, 4, REUSABLE, { Name: `A box of ${ean}` });
    assert.deepEqual([first(ean), first(upc)], [['Axe', `A box of ${ean}`, 'Drill'], ['Drill', `A box of ${ean}`, 'Axe']]);
});

test('a scan finds every item with the SKU, ignoring case for every letter and spaces around it', (t) => {
    const { file, db } = database(t);
    for (const [id, Name, SKU] of [[1, 'Saw', 'ä-1'], [2, 'Drill', 'Ä-1'], [3, 'Other', 'Ä-10']] as const) addItem(file, id, REUSABLE, { Name, SKU });
    const found = scan(db, ' Ä-1 ');
    assert.deepEqual([names(found.items), found.location, found.client, found.locationGone], [['Drill', 'Saw'], null, null, false]);
    assert.equal(JSON.stringify(scan(db, 'Ä')), JSON.stringify({ location: null, client: null, locationGone: false, items: [] }));
});

test('a scanned label gives the location with exactly its items, beside an item with the same code', (t) => {
    const { file, db } = database(t);
    write(file, ["INSERT INTO Locations (Id, Name) VALUES (12, 'Shelf A')"]);
    addItem(file, 1, REUSABLE, { Name: 'Drill', Location: 'Shelf A' });
    addItem(file, 2, REUSABLE, { Name: 'Saw', Location: 'shelf a' });
    addItem(file, 3, REUSABLE, { Name: 'Odd', SKU: 'LOC00012' });
    const found = scan(db, ' loc00012');
    assert.deepEqual([names(found.items), names(found.location.contents), found.locationGone], [['Odd'], ['Drill'], false]);
    const { contents: _, ...place } = found.location;
    assert.equal(JSON.stringify(place), JSON.stringify({ id: 12, name: 'Shelf A', code: 'LOC00012', canMove: true }));
    assert.equal(scan(db, 'LOC00012', false).location.canMove, false);
    // The name as it is now, also after a rename
    write(file, ["UPDATE Locations SET Name = 'Rack 1'"], ["UPDATE InventoryItems SET Location = 'Rack 1' WHERE Id = 1"]);
    assert.deepEqual([scan(db, 'LOC00012').location.name, names(scan(db, 'LOC00012').location.contents)], ['Rack 1', ['Drill']]);
});

test('the label of a location that is gone says so; a text that is no label does not', (t) => {
    const { db } = database(t);
    for (const [code, gone] of [['LOC00013', true], ['LOC99999999999999', true], ['LOC00000', true], ['LOC13', false], ['x', false]] as const)
        assert.deepEqual([scan(db, code).location, scan(db, code).locationGone], [null, gone], code);
});

test('a code of an item and a client gives both', (t) => {
    const { file, db } = database(t);
    addItem(file, 1, REUSABLE, { Name: 'Drill', SKU: 'K-7' });
    addClient(file, 4, 'Hans', 'Müller', { Number: 'k-7' });
    const found = scan(db, 'K-7');
    assert.deepEqual([names(found.items), found.client], [['Drill'], { id: 4, displayName: 'Hans Müller', number: 'k-7' }]);
});

/** Shelf A (1), Box 7 (2) on it, Box 3 (3) in that one, and Shelf B (4) with nothing around it. */
function nested(file: At): void {
    for (const [Id, Name] of [[1, 'Shelf A'], [2, 'Box 7'], [3, 'Box 3'], [4, 'Shelf B']] as const) add(file, 'Locations', { Id, Name });
    write(file, ['UPDATE Locations SET ParentId = Id - 1 WHERE Id IN (2, 3)']);
}

test('a search for a place also finds what is in the boxes there, at any depth, by the usual place and by the own shelf of a piece (#23)', async (t) => {
    const { file, db } = database(t);
    for (const [id, type, name, Location] of [[1, REUSABLE, 'shelf', 'Shelf A'], [2, CONSUMABLE, 'box', 'Box 7'], [3, REUSABLE, 'small', 'Box 3'], [4, REUSABLE, 'piece', 'Attic'], [5, REUSABLE, 'gone', 'Attic'], [6, CONSUMABLE, 'other', 'Shelf B'], [7, CONSUMABLE, 'none', null]] as const)
        addItem(file, id, type, { Name: name, Location });
    nested(file);
    add(file, 'Locations', { Id: 5, Name: 'Südraum [%_] Ü' });
    write(file, ['UPDATE Locations SET ParentId = 5 WHERE Id = 4']);
    addUnit(file, 4, 'P-1', { LocationId: 3 });
    addUnit(file, 5, 'P-2', { LocationId: 3, RetiredAt: AT });
    // More than one page of items (pagedRows)
    const many = Array.from({ length: 1_100 }, (_, i) => 100 + i);
    write(file, [`INSERT INTO InventoryItems (Id, Name, Quantity, LocationRequired, MinimumQuantity, IsPublic, IsMetadataMatched, CreatedAt, UpdatedAt, CreatedByUserId, ItemType, Location)
        SELECT CAST(value AS BIGINT), 'mass', 1, 0, 0, 0, 0, 'x', 'x', 1, 0, 'Box 3' FROM json_each(?)`, JSON.stringify(many)]);
    const all = async (query: string): Promise<string[]> => {
        const found = plain(searchItems(db, query)).map((r: { id: number }) => r.id) as number[], id = (a: number, b: number) => a - b;
        assert.deepEqual([...(await matchingIds(db, query)).ids].sort(id), [...found].sort(id), 'the Inventory page finds the same');
        assert.deepEqual(plain(firstItems(db, query, 5_000, true)).map((r: { id: number }) => r.id).sort(id), [...found].sort(id), 'and the desk field');
        assert.ok([0, many.length].includes(found.filter((i) => i >= 100).length));
        return [...new Set(names(searchItems(db, query)))].sort();
    };
    assert.deepEqual(await all('sHELF a'), ['box', 'mass', 'piece', 'shelf', 'small']);
    assert.deepEqual(await all('box 7'), ['box', 'mass', 'piece', 'small']);
    assert.deepEqual(await all('box 3'), ['mass', 'piece', 'small'], 'not what is around it');
    assert.deepEqual([await all('shelf b'), await all('SÜDRAUM [%_]'), await all('[%_] ü')], [['other'], ['other'], []], 'letters as in every other column');
    assert.deepEqual(await all('attic'), ['gone', 'piece']);
    assert.equal(idBySku(db, 'Shelf A'), null);
    write(file, ['UPDATE Locations SET ParentId = 4 WHERE Id = 2']);
    assert.deepEqual([await all('shelf a'), await all('shelf b')], [['shelf'], ['box', 'mass', 'other', 'piece', 'small']], 'after a move of the box');
});

test('a search that no place around a box fits asks what it asked without boxes, so it costs no more (#23)', async (t) => {
    const { file, db } = database(t), asked: string[] = [];
    addItem(file, 1, REUSABLE, { Name: 'drill', Location: 'Box 3' });
    const counted = new Proxy(db, { get: (on, name) => {
        const value: unknown = Reflect.get(on, name);
        return name === 'prepare' ? (sql: string) => { asked.push(sql); return on.prepare(sql); } : typeof value === 'function' ? value.bind(on) : value;
    } });
    // Only the search itself, not what is read about the items it found
    const searches = async (query: string): Promise<string[]> => {
        asked.length = 0;
        searchItems(counted, query);
        firstItems(counted, query, 5, true);
        await matchingIds(counted, query);
        return asked.filter((sql) => sql.includes('instr('));
    };
    const flat = await searches('shelf a');
    assert.deepEqual([flat.length, flat.some((sql) => sql.includes('json_each'))], [3, false]);
    nested(file);
    assert.deepEqual(await searches('drill'), flat);
    assert.ok((await searches('shelf a')).every((sql) => sql.split('json_each').length === 3), 'the usual place and the own shelf of a piece');
});

test('an item whose place is inside another one names the places above, the nearest first; every other row is as ever', (t) => {
    const { file, db } = database(t);
    const rowsOf = () => [plain(searchItems(db, 'item')), plain(reusableItems(db)), scan(db, 'S-3').items] as Record<string, unknown>[][];
    for (const [id, Location] of [[1, 'Shelf A'], [2, 'Box 7'], [3, 'Box 3'], [4, 'Shelf B'], [5, null], [6, 'Attic']] as const)
        addItem(file, id, REUSABLE, { Location, SKU: `S-${id}` });
    for (const [Id, Name] of [[1, 'Shelf A'], [2, 'Box 7'], [3, 'Box 3'], [4, 'Shelf B']] as const) add(file, 'Locations', { Id, Name });
    const before = JSON.stringify(rowsOf());
    assert.ok(!before.includes('locationIn'));
    write(file, ['UPDATE Locations SET ParentId = Id - 1 WHERE Id IN (2, 3)']);
    const above = [undefined, ['Shelf A'], ['Box 7', 'Shelf A'], undefined, undefined, undefined], after = rowsOf();
    assert.deepEqual(after.map((rows) => rows.map((r) => r['locationIn'])), [above, above, [above[2]]]);
    assert.deepEqual(plain(firstItems(db, 'item', 3)), after[0]!.slice(0, 3), 'the first hits for the desk field too');
    assert.deepEqual(after[0]!.map((r) => r['location']), ['Shelf A', 'Box 7', 'Box 3', 'Shelf B', null, 'Attic'], 'the name of the place alone');
    for (const rows of after) for (const r of rows) delete r['locationIn'];
    assert.equal(JSON.stringify(after), before);
});

test('the label of a location says what it is in and what is directly in it, each with its items at any depth', (t) => {
    const { file, db } = database(t);
    nested(file);
    addItem(file, 1, REUSABLE, { Name: 'Drill', Location: 'Box 7' });
    addItem(file, 2, REUSABLE, { Name: 'Saw', Location: 'Box 3' });
    addItem(file, 3, REUSABLE, { Name: 'Axe', Location: 'Shelf B' });
    const card = (id: number) => scan(db, `LOC0000${id}`).location;
    // A shelf that holds only a box
    assert.equal(JSON.stringify(card(1)), JSON.stringify({
        id: 1, name: 'Shelf A', code: 'LOC00001', contents: [], canMove: true, boxes: [{ id: 2, name: 'Box 7', code: 'LOC00002', items: 2 }], itemsWithin: 2,
    }));
    const { contents, ...box } = card(2);
    assert.deepEqual([names(contents), 'locationIn' in contents[0]], [['Drill'], false], 'the card says already where they are');
    assert.equal(JSON.stringify(box), JSON.stringify({
        id: 2, name: 'Box 7', code: 'LOC00002', canMove: true, inside: [{ id: 1, name: 'Shelf A' }],
        boxes: [{ id: 3, name: 'Box 3', code: 'LOC00003', items: 1 }], itemsWithin: 2,
    }));
    const small = card(3);
    assert.deepEqual([small.inside, Object.keys(small).at(-1)], [[{ id: 2, name: 'Box 7' }, { id: 1, name: 'Shelf A' }], 'inside']);
    assert.deepEqual(Object.keys(card(4)), ['id', 'name', 'code', 'contents', 'canMove'], 'beside all this, as ever');

    // A check place can stand on a shelf too
    add(file, 'CheckPlaces', { LocationId: 3 });
    addRecord(file, 1, 3);
    add(file, 'CheckRecords', { CheckoutRecordId: 1, LocationId: 3 });
    assert.deepEqual(card(2).boxes, [{ id: 3, name: 'Box 3', code: 'LOC00003', items: 1, check: true }]);
    assert.deepEqual([card(3).check, names(card(3).contents), card(3).inside.length], [true, ['Axe'], 2]);
});
