// The numbered pieces of the items (src/stock/units.ts, #10): how many of an item have no number, whichever way pieces are out,
// lost, in a kit or in maintenance; what an older release can leave behind; and the reads of one piece, an item and a shelf.
import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import type { Db } from '../src/db/db.ts';
import { itemById } from '../src/stock/item-row.ts';
import { CONSUMABLE } from '../src/stock/items.ts';
import { checkIn, checkOut, markLost } from '../src/stock/records.ts';
import { checkOutKit } from '../src/modules/kits/kit-book.ts';
import { sendOut, takeBack } from '../src/modules/maintenance/maintenance.ts';
import { freeAndAvailable, hasPiece, openRecordOf, ownShelves, pieceCounts, piecesAt, piecesByLocation, serialKey, unitById, unitsBySerial, unitsOf } from '../src/stock/units.ts';
import { writeOff } from '../src/stock/write-off.ts';
import { accessTo, openDb } from './any-db.ts';
import { items } from './item-helpers.ts';
import { sql } from './stock-helpers.ts';
import { addUnit, type Cells } from './stock-read-helpers.ts';

function pieces(t: TestContext) {
    const s = items(t);
    const read = <T>(body: (db: Db) => T): T => {
        const db = openDb(s.file, { readOnly: true });
        try {
            return body(db);
        } finally {
            db.close();
        }
    };
    const out = async (item: number, quantity = 1, unitId: number | null = null): Promise<number> =>
        (await s.book((c) => checkOut(c, { itemId: item, checkedOutBy: 'Sam', quantity, notes: null, unitId }))).record.id;
    return {
        ...s, read, out,
        add: (item: number, serial: string, row: Cells = {}): number => addUnit(s.file, item, serial, row),
        /** One piece out, on a record of its own */
        outWith: (item: number, unit: number): Promise<number> => out(item, 1, unit),
        /** Out with a kit, which takes its members by count; the record */
        inKit: async (item: number, quantity: number): Promise<number> => {
            const kit = s.kit('Case', [[item, quantity]]);
            await s.book((c) => checkOutKit(c, { kitId: kit, quantity: 1, checkedOutBy: 'Bea', clientId: null, notes: null, allowPartialFallback: false, jobNumber: null }));
            return s.lastId('CheckoutRecords');
        },
        lose: (record: number) => s.book((c) => markLost(c, record, null)),
        counts: (item: number): number[] | null => read((db) => {
            const found = pieceCounts(db, itemById(db, item)!);
            return found && [found.active, found.withoutNumber, found.outWithout];
        }),
    };
}

test('none: an item without a piece, one whose pieces are all removed, and a consumable', async (t) => {
    const s = pieces(t);
    const drill = s.reusable('Drill', 5), old = s.reusable('Old', 5), glue = s.consumable('Glue', 5);
    await s.out(drill, 2);
    s.add(old, 'A', { RetiredAt: 'x' });
    s.add(glue, 'A');
    assert.deepEqual([drill, old, glue].map(s.counts), [null, null, null]);
});

test('all, some, and which of them are out, in check or lost', async (t) => {
    const s = pieces(t);
    const drill = s.reusable('Drill', 5);
    const [a, b, c] = ['A', 'B', 'C'].map((serial) => s.add(drill, serial)) as [number, number, number];
    assert.deepEqual(s.counts(drill), [3, 2, 0]);
    const first = await s.outWith(drill, a);
    assert.deepEqual(s.counts(drill), [3, 2, 0], 'a numbered one is out');
    const plain = await s.out(drill);
    assert.deepEqual(s.counts(drill), [3, 1, 1]);
    // In check it counts as out, as everywhere
    sql(s.file, 'INSERT INTO CheckRecords (CheckoutRecordId) VALUES (?)', plain);
    assert.deepEqual(s.counts(drill), [3, 1, 1]);
    await s.lose(plain);
    assert.deepEqual(s.counts(drill), [3, 1, 0], 'lost: neither out nor available');
    await s.lose(first);
    assert.deepEqual(s.counts(drill), [3, 1, 0]);
    await s.book((ch) => writeOff(ch, plain, null, 0));
    assert.deepEqual([s.counters(drill).quantity, s.counts(drill)], [4, [3, 1, 0]]);
    s.add(drill, 'D');
    assert.deepEqual(s.counts(drill), [4, 0, 0], 'every piece has a number');
    const back = await s.outWith(drill, b);
    await s.book((ch) => checkIn(ch, back, null));
    assert.deepEqual(s.counts(drill), [4, 0, 0]);
    // A removed number: its record counts like one without
    await s.outWith(drill, c);
    sql(s.file, "UPDATE ItemUnits SET RetiredAt = 'x' WHERE Id = ?", c);
    assert.deepEqual(s.counts(drill), [3, 0, 1]);
});

test('a kit and maintenance take pieces by count: never more without a number than are available', async (t) => {
    const s = pieces(t);
    const drill = s.reusable('Drill', 3);
    s.add(drill, 'A');
    s.add(drill, 'B');
    assert.deepEqual(s.counts(drill), [2, 1, 0]);
    const saw = s.reusable('Saw', 3);
    s.add(saw, 'A');
    s.add(saw, 'B');
    await s.inKit(saw, 3);
    assert.deepEqual(s.counts(saw), [2, 0, 3], 'all three went into a kit');
    const away = async (quantity: number): Promise<number[] | null> => {
        await s.book((c) => sendOut(c, { itemId: drill, quantity, vendorId: null, notes: null }));
        const counts = s.counts(drill);
        await s.book((c) => takeBack(c, drill, null));
        return counts;
    };
    assert.deepEqual([await away(1), await away(3), s.counts(drill)], [[2, 0, 0], [2, 0, 0], [2, 1, 0]]);
    // Less available than the sum says: the counter of an older database
    const pump = s.reusable('Pump', 5);
    s.add(pump, 'A');
    sql(s.file, 'UPDATE InventoryItems SET CheckedOutCount = 4 WHERE Id = ?', pump);
    assert.deepEqual(s.counts(pump), [1, 1, 0]);
});

test('what an older release leaves: more pieces than the quantity, pieces on a consumable or of an item that is gone, a shelf that is gone', async (t) => {
    const s = pieces(t);
    const drill = s.reusable('Drill', 1), gone = s.reusable('Gone', 1), glue = s.reusable('Glue', 1);
    const [a] = ['A', 'B', 'C'].map((serial) => s.add(drill, serial, { LocationId: 999 })) as [number, number, number];
    assert.deepEqual(s.counts(drill), [3, 0, 0]);
    assert.equal(s.read((db) => unitById(db, a))!.locationId, null);
    const lost = s.add(gone, 'A', { LocationId: s.insert('Locations', { Name: 'Shelf A' }) });
    await s.gone(gone);
    assert.deepEqual(s.read((db) => [unitById(db, lost), unitsOf(db, gone), unitsBySerial(db, 'a').map((u) => u.itemId), piecesByLocation(db).size === 1]),
        [null, [], [drill], true], 'only the shelf 999 is counted, which no list has');
    s.add(glue, 'A');
    sql(s.file, 'UPDATE InventoryItems SET ItemType = ? WHERE Id = ?', CONSUMABLE, glue);
    assert.equal(s.counts(glue), null);
});

test('the reads: by Id, by serial number in any case, of an item, and with an own shelf at a location', async (t) => {
    const s = pieces(t);
    const shelf = s.insert('Locations', { Name: 'Shelf A' }), other = s.insert('Locations', { Name: 'Shelf B' });
    const saw = s.reusable('Saw', 3), drill = s.reusable('Drill', 3);
    const removed = s.add(saw, 'Öl-1', { RetiredAt: 'x' }), b = s.add(drill, 'öl-1', { LocationId: shelf }), a = s.add(drill, 'FXC', { LocationId: shelf });
    const c = s.add(saw, 'fxc', { LocationId: shelf });
    s.add(saw, 'Z', { LocationId: other });
    // A removed one that still has a shelf is at none
    s.add(saw, 'Old', { LocationId: shelf, RetiredAt: 'x' });
    assert.equal(serialKey('öl-1ß'), 'ÖL-1ß');
    s.read((db) => {
        assert.deepEqual(unitById(db, b), { id: b, itemId: drill, serialNumber: 'öl-1', assetNumber: null, condition: null, locationId: shelf, retired: false, leftStock: false });
        assert.equal(unitById(db, 999), null);
        assert.deepEqual(unitsBySerial(db, 'ÖL-1').map((u) => [u.id, u.retired]), [[b, false], [removed, true]], 'the removed one last');
        assert.deepEqual(unitsBySerial(db, 'Fxc').map((u) => u.id), [a, c]);
        assert.deepEqual(unitsOf(db, drill).map((u) => u.id), [a, b], 'by serial number');
        assert.deepEqual(piecesAt(db, shelf), [
            { itemId: drill, name: 'Drill', serialNumber: 'FXC' }, { itemId: drill, name: 'Drill', serialNumber: 'öl-1' }, { itemId: saw, name: 'Saw', serialNumber: 'fxc' },
        ]);
        assert.deepEqual([...piecesByLocation(db)].sort(), [[shelf, 3], [other, 1]]);
    });
    // By item and name for Take Inventory: a consumable has no pieces, whatever an older release left, nor is a shelf that is gone one
    const glue = s.reusable('Glue', 1);
    s.add(glue, 'A', { LocationId: shelf });
    sql(s.file, 'UPDATE InventoryItems SET ItemType = ? WHERE Id = ?', CONSUMABLE, glue);
    s.add(drill, 'Q', { LocationId: 999 });
    assert.deepEqual(await accessTo(s.file).readPaged(ownShelves), new Map([[saw, new Map([['Shelf A', 1], ['Shelf B', 1]])], [drill, new Map([['Shelf A', 2]])]]));
});

test('the open or lost record of a piece, and whether it may leave the shelf', async (t) => {
    const s = pieces(t);
    const drill = s.reusable('Drill', 2), saw = s.reusable('Saw', 2);
    const a = s.add(drill, 'A'), b = s.add(drill, 'B');
    const free = (item: number, unit: number): boolean => s.read((db) => freeAndAvailable(db, itemById(db, item)!, unitById(db, unit)!));
    assert.deepEqual([free(drill, a), free(saw, a)], [true, false], 'a piece of another item');
    const record = await s.outWith(drill, a);
    assert.deepEqual([s.read((db) => openRecordOf(db, a))?.id, s.read((db) => openRecordOf(db, b)), free(drill, a), free(drill, b)], [record, null, false, true]);
    // The other one went by count: B has no record, but nothing is available
    const plain = await s.inKit(drill, 1);
    assert.deepEqual([free(drill, b), s.read((db) => [hasPiece(db, record), hasPiece(db, plain)])], [false, [true, false]]);
    await s.lose(record);
    assert.equal(s.read((db) => openRecordOf(db, a))?.isLost, true);
    await s.book((c) => writeOff(c, record, null));
    assert.equal(s.read((db) => openRecordOf(db, a)), null);
    await s.book((c) => checkIn(c, plain, null));
    sql(s.file, "UPDATE ItemUnits SET RetiredAt = 'x' WHERE Id = ?", a);
    assert.deepEqual([free(drill, a), free(drill, b)], [false, true], 'a removed one is none');
});
