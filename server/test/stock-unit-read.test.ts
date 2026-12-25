// What the reads say about pieces with a serial number (#10, stock/unit-status.ts, status.ts and list.ts): the status of an
// item and of one piece, the pieces of an item, the search, and what a scanned serial number or shelf label stands for. An item
// without an active piece is answered as ever.
import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { openDb } from '../src/db/sqlite.ts';
import { toJson, type Json } from '../src/lib/dotnet-json.ts';
import { itemForm } from '../src/stock/item-form.ts';
import { idBySku, matchingIds, scanned, searchItems } from '../src/stock/list.ts';
import { itemStatus } from '../src/stock/status.ts';
import { itemUnits } from '../src/stock/unit-status.ts';
import { signinDb, write } from './signin-helpers.ts';
import { add, addClient, addItem, addPart, addRecord, addUnit, AT, CONSUMABLE, KIT, REUSABLE, type Cells } from './stock-read-helpers.ts';

const BEFORE = '2026-01-04 08:00:00', LATER = '2026-02-05 08:00:00', LAST = '2026-02-06 08:00:00';

function database(t: TestContext) {
    const file = signinDb(t);
    const db = openDb(file, { readOnly: true });
    t.after(() => db.close());
    const plain = (value: Json): any => JSON.parse(toJson(value, 'relaxed'));
    return {
        file, db,
        item: (id: number, row: Cells = {}, type = REUSABLE): void => addItem(file, id, type, row),
        unit: (item: number, serial: string, row: Cells = {}): number => addUnit(file, item, serial, row),
        record: (id: number, item: number, row: Cells = {}): void => addRecord(file, id, item, row),
        shelf: (Id: number, Name: string, check = false): void => {
            add(file, 'Locations', { Id, Name });
            if (check) add(file, 'CheckPlaces', { LocationId: Id });
        },
        inCheck: (record: number, LocationId: number): void => add(file, 'CheckRecords', { CheckoutRecordId: record, LocationId }),
        status: (item: number, unit?: number) => plain(itemStatus(db, item, 'number', unit)),
        units: (item: number) => plain(itemUnits(db, item)),
        scan: (code: string) => plain(scanned(db, code, true)),
        found: async (query: string): Promise<number[]> => {
            const ids = plain(searchItems(db, query)).map((r: { id: number }) => r.id) as number[];
            assert.deepEqual([...(await matchingIds(db, query)).ids].sort(), [...ids].sort(), 'the Inventory page finds the same');
            return ids;
        },
    };
}

/** Five pieces, one in each state, and one that is out without a number. */
function drill(s: ReturnType<typeof database>) {
    s.shelf(1, 'Shelf A');
    s.shelf(2, 'Shelf B');
    s.shelf(3, 'Returns', true);
    s.item(1, { Name: 'Drill', SKU: 'W-1', Location: 'Shelf A', Quantity: 6, CheckedOutCount: 3, LostCount: 1 });
    const ids = {
        out: s.unit(1, 'FXC'), free: s.unit(1, 'b-2', { LocationId: 2 }), check: s.unit(1, 'C3'), lost: s.unit(1, 'D4'),
        removed: s.unit(1, 'E5', { RetiredAt: LATER }),
    };
    s.record(1, 1, { UnitId: ids.out, CheckedOutAt: LATER });
    s.record(2, 1, { UnitId: ids.check, CheckedOutBy: 'In check: Returns' });
    s.inCheck(2, 3);
    s.record(3, 1, { UnitId: ids.lost, IsLost: 1, CheckedInAt: LATER });
    s.record(4, 1, { CheckedOutBy: 'Anna' });
    return ids;
}

const recordOf = (id: number, unit: { id: number; serialNumber: string } | null, more: object = {}) => ({
    id, inventoryItemId: 1, itemName: 'Drill', checkedOutBy: 'Sam', quantity: 1, checkedOutAt: '2026-01-05T08:00:00.000Z', checkedInAt: null, isLost: false,
    notes: null, clientId: null, jobNumber: null, writtenOffAt: null, writtenOffBy: null, ...(unit === null ? {} : { unit }), ...more,
});

test('the edit window gets the same serials with its item, and nothing new without an active piece', (t) => {
    const s = database(t), edited = (item: number): any => (itemForm(s.db, 'en', item) as any).item;
    drill(s);
    assert.deepEqual(edited(1).serials, { active: 4, withoutNumber: 1, outWithout: 1 });
    write(s.file, ['UPDATE ItemUnits SET RetiredAt = ?', AT]);
    assert.ok(!('serials' in edited(1)));
});

test('the status of an item: serials at the end, and the piece in each of its records; nothing new without an active piece', (t) => {
    const s = database(t), ids = drill(s);
    const status = s.status(1);
    assert.deepEqual(status.serials, { active: 4, withoutNumber: 1, outWithout: 1 });
    assert.deepEqual(Object.keys(status).slice(-3), ['maintenanceOut', 'inCheck', 'serials']);
    assert.deepEqual(status.activeCheckouts.map((r: any) => [r.id, r.unit, 'unit' in r]),
        [[1, { id: ids.out, serialNumber: 'FXC' }, true], [2, { id: ids.check, serialNumber: 'C3' }, true], [4, undefined, false]]);
    assert.deepEqual(status.lostCheckouts[0].unit, { id: ids.lost, serialNumber: 'D4' });
    // Its number was removed: the record counts as one without, and says so
    write(s.file, ['UPDATE ItemUnits SET RetiredAt = ? WHERE Id = ?', AT, ids.check]);
    const after = s.status(1);
    assert.deepEqual([after.serials.outWithout, after.activeCheckouts.map((r: any) => r.unit)], [2, [{ id: ids.out, serialNumber: 'FXC' }, { id: ids.check, serialNumber: 'C3', removed: true }, undefined]]);
    write(s.file, ['UPDATE ItemUnits SET RetiredAt = NULL WHERE Id = ?', ids.check]);
    assert.deepEqual(s.status(1), status);
    // The same for a lost one: the window "Scan several" counts the free pieces from both
    write(s.file, ['UPDATE ItemUnits SET RetiredAt = ? WHERE Id = ?', AT, ids.lost]);
    assert.deepEqual(s.status(1).lostCheckouts[0].unit, { id: ids.lost, serialNumber: 'D4', removed: true });
    write(s.file, ['UPDATE ItemUnits SET RetiredAt = NULL WHERE Id = ?', ids.lost]);

    s.item(2, { Quantity: 3 });
    const before = Object.keys(s.status(2));
    s.unit(2, 'Old', { RetiredAt: AT });
    assert.deepEqual([Object.keys(s.status(2)), before.at(-1)], [before, 'maintenanceOut'], 'only a removed one');
    // Pieces an older release left on a consumable
    s.item(3, { Quantity: 3 }, CONSUMABLE);
    const left = s.unit(3, 'X');
    assert.deepEqual([Object.keys(s.status(3)), s.status(3, left)], [before, null]);
});

test('the status of one piece: its state, where it belongs and the record that says who has it', (t) => {
    const s = database(t), ids = drill(s);
    const unit = (id: number) => s.status(1, id).unit;
    assert.equal(JSON.stringify(unit(ids.out)), JSON.stringify({
        id: ids.out, serialNumber: 'FXC', state: 'out', location: 'Shelf A', ownLocation: false, maybeOut: false,
        record: recordOf(1, { id: ids.out, serialNumber: 'FXC' }, { checkedOutAt: '2026-02-05T08:00:00.000Z' }), history: [],
    }));
    assert.deepEqual(unit(ids.free), { id: ids.free, serialNumber: 'b-2', state: 'free', location: 'Shelf B', ownLocation: true, maybeOut: false, record: null, history: [] });
    const check = unit(ids.check);
    assert.deepEqual([check.state, check.location, check.record.check], ['check', 'Shelf A', { id: 3, name: 'Returns' }]);
    assert.deepEqual([unit(ids.lost).state, unit(ids.lost).record.id], ['lost', 3]);
    const removed = unit(ids.removed);
    assert.deepEqual([removed.state, removed.location, removed.record], ['removed', null, null]);
    // The rest is the status of the item
    const { unit: _, ...rest } = s.status(1, ids.out);
    assert.deepEqual(rest, s.status(1));

    s.item(2, {});
    const other = s.unit(2, 'FXC');
    for (const [item, id] of [[1, other], [1, 0], [1, 999], [9, ids.out]] as const) assert.equal(s.status(item, id), null, `${item} ${id}`);
    // The last number of an item was removed: the piece still has its state and history
    write(s.file, ['UPDATE ItemUnits SET RetiredAt = ? WHERE Id = ?', AT, other]);
    assert.deepEqual([s.status(2, other).unit.state, 'serials' in s.status(2, other)], ['removed', false]);
    // A shelf that is gone is none of its own
    write(s.file, ['DELETE FROM Locations WHERE Id = 2']);
    assert.deepEqual([unit(ids.free).location, unit(ids.free).ownLocation], ['Shelf A', false]);
});

test('the history of a piece: its newest 20 ended records, the written-off one too, those from a check place marked', (t) => {
    const s = database(t);
    s.shelf(3, 'Returns', true);
    s.item(1, { Name: 'Drill', Quantity: 2, CheckedOutCount: 1 });
    const a = s.unit(1, 'A'), b = s.unit(1, 'B');
    for (let i = 1; i <= 22; i++) s.record(i, 1, { UnitId: a, CheckedOutAt: `2026-01-${String(i).padStart(2, '0')} 08:00:00`, CheckedInAt: LATER });
    s.inCheck(22, 3);
    s.record(30, 1, { UnitId: a, CheckedOutAt: LATER });
    s.record(31, 1, { UnitId: b, CheckedInAt: LATER, WrittenOffAt: LAST, WrittenOffBy: 'alex' });
    s.record(32, 1, { CheckedInAt: LATER });
    const { record, history } = s.status(1, a).unit;
    assert.deepEqual([record.id, history.length, history[0].id, history.at(-1).id], [30, 20, 22, 3]);
    assert.deepEqual([history[0].check, history[1].check], [{ id: 3, name: 'Returns' }, undefined]);
    assert.deepEqual(s.status(1, b).unit.history.map((r: any) => [r.id, r.writtenOffBy]), [[31, 'alex']]);
});

test('a piece may be out only while something went out before it got its number, and nothing is known about it since', (t) => {
    const s = database(t);
    s.shelf(1, 'Shelf A');
    s.item(1, { Quantity: 9, CheckedOutCount: 2 });
    s.item(2, { Quantity: 9 });
    const plain = s.unit(1, 'A'), shelved = s.unit(1, 'B', { LocationId: 1 }), known = s.unit(1, 'C'), late = s.unit(1, 'D', { CreatedAt: BEFORE });
    const other = s.unit(2, 'A');
    const maybe = (item: number, id: number): boolean => s.status(item, id).unit.maybeOut;
    s.record(1, 1, { UnitId: known, CheckedOutAt: BEFORE, CheckedInAt: AT });
    assert.equal(maybe(1, plain), false, 'nothing is out');
    s.record(2, 1, { CheckedOutAt: LATER });
    s.record(3, 1, { CheckedOutAt: BEFORE, CheckedInAt: AT });
    s.record(5, 1, { CheckedOutAt: BEFORE, UnitId: s.unit(1, 'E') });
    assert.equal(maybe(1, plain), false, 'out since, back, or with a number');
    s.record(4, 1, { CheckedOutAt: BEFORE, CheckedInAt: AT, IsLost: 1 });
    assert.deepEqual([plain, shelved, known, late].map((id) => maybe(1, id)), [true, false, false, false], 'it may be the lost one');
    write(s.file, ['DELETE FROM CheckoutRecords WHERE Id = 4']);
    s.record(6, 1, { CheckedOutAt: BEFORE });
    assert.deepEqual([plain, shelved, known, late].map((id) => maybe(1, id)), [true, false, false, false]);
    const out = s.unit(1, 'F'), lost = s.unit(1, 'G');
    s.record(7, 1, { UnitId: out, CheckedOutAt: LATER });
    s.record(8, 1, { UnitId: lost, CheckedOutAt: '2026-01-02 08:00:00', CheckedInAt: '2026-01-03 08:00:00', IsLost: 1 });
    assert.deepEqual([out, lost].map((id) => maybe(1, id)), [false, false], 'itself out, and lost before the loan began');
    assert.equal(maybe(2, other), false, 'another item');
    write(s.file, ["UPDATE ItemUnits SET RetiredAt = 'x' WHERE Id = ?", plain]);
    assert.equal(maybe(1, plain), false);
});

test('the pieces of an item: by serial number with their states, without the removed ones', (t) => {
    const s = database(t), ids = drill(s);
    const all = s.units(1);
    assert.deepEqual([all.quantity, all.withoutNumber, all.outWithout], [6, 1, 1]);
    assert.deepEqual(all.pieces.map((p: any) => [p.id, p.serialNumber, p.state, p.location, p.own, p.record?.id ?? null]), [
        [ids.free, 'b-2', 'free', 'Shelf B', true, null], [ids.check, 'C3', 'check', 'Shelf A', false, 2],
        [ids.lost, 'D4', 'lost', 'Shelf A', false, 3], [ids.out, 'FXC', 'out', 'Shelf A', false, 1],
    ]);
    assert.equal(JSON.stringify(all.pieces[3]), JSON.stringify({
        id: ids.out, serialNumber: 'FXC', state: 'out', location: 'Shelf A', own: false,
        record: recordOf(1, { id: ids.out, serialNumber: 'FXC' }, { checkedOutAt: '2026-02-05T08:00:00.000Z' }),
    }));
    assert.deepEqual(all.pieces[1].record.check, { id: 3, name: 'Returns' });

    s.item(2, { Quantity: 5, CheckedOutCount: 2, LostCount: 1 });
    s.unit(2, 'Old', { RetiredAt: AT });
    s.item(3, { Quantity: 4 }, CONSUMABLE);
    s.unit(3, 'Left');
    s.item(4, {}, KIT);
    addPart(s.file, 4, 3, 2);
    assert.deepEqual([2, 3, 4].map((id) => s.units(id)), [
        { quantity: 5, withoutNumber: 2, outWithout: 2, pieces: [] }, { quantity: 4, withoutNumber: 4, outWithout: 0, pieces: [] },
        { quantity: 1, withoutNumber: 2, outWithout: 0, pieces: [] },
    ]);
    assert.equal(s.units(9), null);
});

test('the search finds an item by a serial number and by the shelf of a single piece, not by a removed one', async (t) => {
    const s = database(t);
    drill(s);
    s.item(2, { Name: 'Saw' });
    s.unit(2, 'Sägeblatt-7');
    s.item(3, { Name: 'Glue' }, CONSUMABLE);
    s.unit(3, 'FXC-9', { LocationId: 2 });
    for (const [query, ids] of [['fxc', [1]], ['XC', [1]], ['shelf b', [1]], ['E5', []], ['blatt', [2]], ['Sägeblatt', [2]], ['returns', []]] as const)
        assert.deepEqual(await s.found(query), [...ids], query);
    const row = JSON.parse(toJson(searchItems(s.db, 'fxc'), 'relaxed'))[0];
    assert.deepEqual(Object.keys(row).at(-1), 'tags', 'the row is that of the item, without a serial number');
    assert.equal(idBySku(s.db, 'FXC'), null, 'a serial number is no SKU');
});

test('a scanned serial number gives its item with the piece, after the items with that SKU, each item once', (t) => {
    const s = database(t);
    s.item(1, { Name: 'Zange', SKU: 'FXC' });
    s.item(2, { Name: 'Saw' });
    s.item(3, { Name: 'Drill', SKU: 'W-1' });
    s.item(4, { Name: 'Glue' }, CONSUMABLE);
    s.item(5, { Name: 'Old' });
    const saw = s.unit(2, 'fxc'), drill = s.unit(3, 'FxC');
    s.unit(1, 'FXC');
    s.unit(4, 'FXC');
    s.unit(5, 'FXC', { RetiredAt: AT });
    const { items } = s.scan(' fxC ');
    assert.deepEqual(items.map((r: any) => [r.name, r.unit]), [['Zange', undefined], ['Drill', { id: drill, serialNumber: 'FxC' }], ['Saw', { id: saw, serialNumber: 'fxc' }]]);
    assert.ok(!('unit' in items[0]), 'found by its SKU, as ever');
    assert.equal(Object.keys(items[1]).at(-1), 'unit');
    assert.ok(!('unit' in s.scan('W-1').items[0]), 'a scan of the SKU names no piece');
    s.unit(2, 'Ä-1');
    assert.deepEqual(s.scan('ä-1').items.map((r: any) => r.unit.serialNumber), ['Ä-1'], 'the case of every letter');
});

test('a removed serial number is offered only when the code stands for nothing else', (t) => {
    const s = database(t);
    s.item(1, { Name: 'Drill' });
    s.item(2, { Name: 'Saw' });
    const old = s.unit(1, 'K-7', { RetiredAt: AT }), names = () => s.scan('k-7').items.map((r: any) => [r.name, r.unit?.id]);
    assert.deepEqual(names(), [['Drill', old]]);
    const active = s.unit(2, 'K-7');
    assert.deepEqual(names(), [['Saw', active]]);
    write(s.file, ["UPDATE ItemUnits SET RetiredAt = 'x'"]);
    assert.deepEqual(names(), [['Drill', old], ['Saw', active]]);
    addClient(s.file, 4, 'Hans', null, { Number: 'K-7' });
    assert.deepEqual([names(), s.scan('k-7').client.id], [[], 4]);
    s.shelf(12, 'Shelf A');
    s.unit(1, 'LOC00012', { RetiredAt: AT });
    assert.deepEqual([s.scan('LOC00012').items, s.scan('LOC00012').location.id], [[], 12]);
    // An item that became a consumable has no pieces any more, only their history
    write(s.file, ['DELETE FROM Clients'], [`UPDATE InventoryItems SET ItemType = ${CONSUMABLE} WHERE Id = 2`]);
    assert.deepEqual(names(), [['Drill', old]]);
});

test('a scanned UPC-A finds the piece with its EAN-13 and the other way round, only when the code itself stands for nothing', (t) => {
    const s = database(t), upc = '036000291452', ean = `0${upc}`;
    for (const [id, Name] of [[1, 'Drill'], [2, 'Saw'], [3, 'Pen']] as const) s.item(id, { Name });
    const found = () => [upc, ean].map((code) => s.scan(code).items.map((r: any) => [r.name, r.unit?.serialNumber]));
    const drill = s.unit(1, ean);
    assert.deepEqual(found(), [[['Drill', ean]], [['Drill', ean]]]);
    // A removed piece is found by its other form as well, and by its own form before anything of the other one
    write(s.file, [`UPDATE ItemUnits SET RetiredAt = 'x' WHERE Id = ${drill}`]);
    assert.deepEqual(found(), [[['Drill', ean]], [['Drill', ean]]]);
    s.unit(2, upc);
    assert.deepEqual(found(), [[['Saw', upc]], [['Drill', ean]]]);
    write(s.file, [`UPDATE InventoryItems SET SKU = '${ean}' WHERE Id = 3`]);
    assert.deepEqual(found(), [[['Saw', upc]], [['Pen', undefined]]]);
});

test('the label of a shelf lists the items with single pieces there too, and that of a check place the pieces in check', (t) => {
    const s = database(t), ids = drill(s);
    s.item(2, { Name: 'Axe', Location: 'Shelf B' });
    s.item(3, { Name: 'Glue' }, CONSUMABLE);
    s.unit(3, 'Left', { LocationId: 2 });
    const a = s.unit(1, 'a-1', { LocationId: 2 });
    s.unit(1, 'Gone', { LocationId: 2, RetiredAt: AT });
    const contents = (code: string) => s.scan(code).location.contents;
    const shelf = contents('LOC00002');
    assert.deepEqual(shelf.map((r: any) => [r.name, r.location, r.pieces]),
        [['Axe', 'Shelf B', undefined], ['Drill', 'Shelf A', [{ id: a, serialNumber: 'a-1' }, { id: ids.free, serialNumber: 'b-2' }]]]);
    assert.ok(!('pieces' in shelf[0]));
    assert.deepEqual(contents('LOC00001').map((r: any) => [r.name, 'pieces' in r]), [['Drill', false]], 'its own place, as ever');
    s.record(7, 2, { CheckedOutBy: 'In check: Returns' });
    s.inCheck(7, 3);
    // Released: no longer there
    s.record(8, 1, { UnitId: ids.free, CheckedInAt: LATER });
    s.inCheck(8, 3);
    assert.deepEqual(contents('LOC00003').map((r: any) => [r.name, r.pieces, r.inCheck]), [['Axe', undefined, 1], ['Drill', [{ id: ids.check, serialNumber: 'C3' }], 1]]);
});

test('the places above that of a piece: its own shelf or the place of its item, and the check place it is at now', (t) => {
    const s = database(t), ids = drill(s);
    // One that came back from the check place
    s.record(9, 1, { UnitId: ids.free, CheckedInAt: LATER });
    s.inCheck(9, 3);
    const before = JSON.stringify([s.units(1), s.status(1, ids.check), s.status(1, ids.free)]);
    assert.ok(!before.includes('locationIn'));
    s.shelf(4, 'Workshop');
    s.shelf(5, 'House');
    // Shelf A is the place of the item, Shelf B the own shelf of one piece, in Shelf A; Returns stands in the workshop
    write(s.file, ['UPDATE Locations SET ParentId = 1 WHERE Id = 2'], ['UPDATE Locations SET ParentId = 4 WHERE Id = 3'], ['UPDATE Locations SET ParentId = 5 WHERE Id IN (1, 4)']);
    const above = Object.fromEntries(s.units(1).pieces.map((p: any) => [p.serialNumber, [p.location, p.locationIn, p.record?.check?.locationIn]]));
    assert.deepEqual(above, {
        'b-2': ['Shelf B', ['Shelf A', 'House'], undefined], C3: ['Shelf A', ['House'], ['Workshop', 'House']],
        D4: ['Shelf A', ['House'], undefined], FXC: ['Shelf A', ['House'], undefined],
    });
    const check = s.status(1, ids.check);
    assert.deepEqual([check.locationIn, check.unit.locationIn, check.unit.record.check], [['House'], ['House'], { id: 3, name: 'Returns', locationIn: ['Workshop', 'House'] }]);
    const free = s.status(1, ids.free);
    assert.deepEqual([free.unit.location, free.unit.locationIn, free.unit.history[0].check], ['Shelf B', ['Shelf A', 'House'], { id: 3, name: 'Returns' }]);
    assert.ok(!('locationIn' in s.status(1, ids.removed).unit), 'a removed one has no place');
    // Lost at the check place: it says where it was
    write(s.file, ['UPDATE CheckoutRecords SET IsLost = 1, CheckedInAt = ? WHERE Id = 2', LATER]);
    assert.deepEqual(s.status(1, ids.check).unit.record.check, { id: 3, name: 'Returns' });
    assert.deepEqual(s.scan('b-2').items[0].locationIn, ['House'], 'a scanned piece: its row is that of the item');
    assert.deepEqual(s.scan('e5').items.map((r: any) => [r.unit.id, r.locationIn]), [[ids.removed, ['House']]], 'and so is that of a removed one');
    write(s.file, ['UPDATE CheckoutRecords SET IsLost = 0, CheckedInAt = NULL WHERE Id = 2'], ['UPDATE Locations SET ParentId = NULL']);
    assert.equal(JSON.stringify([s.units(1), s.status(1, ids.check), s.status(1, ids.free)]), before);
});
