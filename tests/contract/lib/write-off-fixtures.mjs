// The rows of the write area write-off (#455): items with pieces that are free or in check, to be written off without being lost, and some that were
// already. Added when the area starts and removed when it is over, as those of condition-fixtures.mjs.
import { SEED_TIME as T, SEED_TIME_LATER as T2 } from './fixtures.mjs';
import { dbFile, inWrite } from './app-db.mjs';
import { adder } from './item-write-fixtures.mjs';

// The ids are below those of condition-fixtures.mjs
const REUSABLE = 1, FIRST = 67001;
const ids = names => Object.fromEntries(names.map((name, i) => [name, FIRST + i]));

export const O = {
    item: ids(['read', 'shelf', 'maybe', 'taken', 'numbered', 'some', 'which', 'must', 'out']),
    unit: ids(['readShelf', 'readCheck', 'shelf', 'maybe', 'maybeOther', 'taken', 'numbered', 'which', 'must', 'mustOther', 'out']),
    record: ids(['readShelf', 'readCheck', 'readInCheck', 'maybe', 'numbered', 'some', 'someMore', 'which', 'must', 'out']),
    place: FIRST,
    /** When the two of "read" were written off */
    day: '2025-02-06',
};

export function setUpWriteOffs({ dataDir }) {
    const file = dbFile(dataDir);
    inWrite(file, db => {
        const { add, item } = adder(db);
        const unit = (name, itemName = name, more = {}) => add('ItemUnits', {
            Id: O.unit[name], InventoryItemId: O.item[itemName], SerialNumber: `O-${name}`, SerialKey: `O-${name}`.toUpperCase(), CreatedAt: T2, LeftStock: 0, ...more,
        });
        const record = (name, itemName = name, more = {}) => add('CheckoutRecords', {
            Id: O.record[name], InventoryItemId: O.item[itemName], CheckedOutBy: 'Olga Owner', Quantity: 1, CheckedOutAt: T, IsLost: 0, ...more,
        });
        const inCheck = (name, itemName = name, more = {}) => {
            record(name, itemName, { CheckedOutBy: 'In check: O check', ...more });
            add('CheckRecords', { CheckoutRecordId: O.record[name], LocationId: O.place });
        };
        add('Locations', { Id: O.place, Name: 'O check' });
        add('CheckPlaces', { LocationId: O.place });
        for (const [name, Quantity, CheckedOutCount, OutForMaintenanceCount = 0] of [
            ['read', 3, 1], ['shelf', 2, 0], ['maybe', 3, 1], ['taken', 1, 0, 1], ['numbered', 2, 1], ['some', 9, 5], ['which', 4, 2], ['must', 2, 1], ['out', 2, 1],
        ]) item(O.item[name], `O ${name}`, REUSABLE, Quantity, { CheckedOutCount, OutForMaintenanceCount, Location: 'O shelf' });

        const gone = { RetiredAt: `${O.day} 12:00:00`, LeftStock: 1 }, off = { CheckedInAt: `${O.day} 12:00:00`, WrittenOffAt: `${O.day} 12:00:00`, WrittenOffBy: 'admin' };
        unit('readShelf', 'read', gone);
        unit('readCheck', 'read', gone);
        record('readShelf', 'read', { CheckedOutBy: '', CheckedOutAt: `${O.day} 12:00:00`, UnitId: O.unit.readShelf, Notes: 'burnt out', ...off });
        inCheck('readCheck', 'read', { UnitId: O.unit.readCheck, ...off });
        inCheck('readInCheck', 'read');

        for (const name of ['shelf', 'maybe', 'taken', 'numbered', 'which', 'must', 'out']) unit(name);
        unit('maybeOther', 'maybe');
        unit('mustOther', 'must');
        record('maybe');
        record('out', 'out', { UnitId: O.unit.out });
        inCheck('numbered', 'numbered', { UnitId: O.unit.numbered });
        inCheck('some', 'some', { Quantity: 3 });
        inCheck('someMore', 'some', { Quantity: 2, CheckedOutAt: T2 });
        inCheck('which', 'which', { Quantity: 2 });
        inCheck('must');
    });
    return () => inWrite(file, db => {
        db.prepare('DELETE FROM CheckRecords WHERE LocationId = ?').run(O.place);
        for (const table of ['CheckoutRecords', 'ItemUnits']) db.prepare(`DELETE FROM ${table} WHERE InventoryItemId BETWEEN ? AND ?`).run(O.item.read, O.item.out);
        db.prepare('DELETE FROM InventoryItems WHERE Id BETWEEN ? AND ?').run(O.item.read, O.item.out);
        db.prepare('DELETE FROM CheckPlaces WHERE LocationId = ?').run(O.place);
        db.prepare('DELETE FROM Locations WHERE Id = ?').run(O.place);
    });
}
