// The JSON of a checkout record (#65 step 10, stock/dto.ts): the members of CheckoutRecordDto in their order, the times as
// the API writes them, and the row read from a database file of this release.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { efDate, get, openDb } from '../src/db/sqlite.ts';
import { toJson } from '../src/lib/dotnet-json.ts';
import { dateOnly, flag, RECORD_COLUMNS, recordJson, recordRow, type RecordRow } from '../src/stock/dto.ts';
import { signinDb, write } from './signin-helpers.ts';
import { addUnit } from './stock-read-helpers.ts';

const OUT: RecordRow = {
    id: 12, itemId: 7, checkedOutBy: 'Ada Example', quantity: 2, checkedOutAt: '2026-12-22 08:05:09.1239876', checkedInAt: null, isLost: false,
    notes: 'Süd "B"', clientId: 1, jobNumber: 'J-320', writtenOffAt: null, writtenOffBy: null, kitCheckoutId: 4, unit: null,
};

test('recordJson: every member in its order, null written out, the kit checkout left out', () => {
    assert.equal(toJson(recordJson(OUT, 'W Drill'), 'relaxed'), '{"id":12,"inventoryItemId":7,"itemName":"W Drill","checkedOutBy":"Ada Example",'
        + '"quantity":2,"checkedOutAt":"2026-12-22T08:05:09.123Z","checkedInAt":null,"isLost":false,"notes":"Süd \\"B\\"","clientId":1,'
        + '"jobNumber":"J-320","writtenOffAt":null,"writtenOffBy":null}');
    const gone: RecordRow = {
        ...OUT, checkedOutAt: '2026-12-22 08:05:00', checkedInAt: '2026-12-23 00:00:00.5', isLost: true, notes: null, clientId: null, jobNumber: null,
        writtenOffAt: efDate(new Date(Date.UTC(2026, 11, 24, 10, 20, 30, 40))), writtenOffBy: 'c-mgr',
    };
    assert.equal(toJson(recordJson(gone, 'W Drill'), 'relaxed'), '{"id":12,"inventoryItemId":7,"itemName":"W Drill","checkedOutBy":"Ada Example",'
        + '"quantity":2,"checkedOutAt":"2026-12-22T08:05:00.000Z","checkedInAt":"2026-12-23T00:00:00.500Z","isLost":true,"notes":null,"clientId":null,'
        + '"jobNumber":null,"writtenOffAt":"2026-12-24T10:20:30.040Z","writtenOffBy":"c-mgr"}');
});

test('recordRow: a row with every column, and one with only the required ones', (t) => {
    const file = signinDb(t);
    write(file,
        [`INSERT INTO CheckoutRecords (Id, InventoryItemId, CheckedOutBy, Quantity, CheckedOutAt, CheckedInAt, IsLost, Notes, ClientId, JobNumber,
            WrittenOffAt, WrittenOffBy, KitCheckoutId) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        12, 7, 'Ada Example', 2, '2026-12-22 08:05:09.1239876', '2026-12-23 00:00:00', 1, '', 1, 'J-320', '2026-12-24 00:00:00', 'c-mgr', 4],
        ['INSERT INTO CheckoutRecords (Id, InventoryItemId, CheckedOutBy, Quantity, CheckedOutAt, IsLost) VALUES (13, 7, ?, 1, ?, 0)', '', '2026-12-22 08:05:09']);
    const db = openDb(file, { readOnly: true });
    t.after(() => db.close());
    const read = (id: number) => recordRow(get(db, `SELECT ${RECORD_COLUMNS} FROM "CheckoutRecords" AS "r" WHERE "r"."Id" = ${id}`)!);
    assert.deepEqual(read(12), {
        ...OUT, checkedInAt: '2026-12-23 00:00:00', isLost: true, notes: '', writtenOffAt: '2026-12-24 00:00:00', writtenOffBy: 'c-mgr',
    });
    assert.deepEqual(read(13), {
        id: 13, itemId: 7, checkedOutBy: '', quantity: 1, checkedOutAt: '2026-12-22 08:05:09', checkedInAt: null, isLost: false, notes: null,
        clientId: null, jobNumber: null, writtenOffAt: null, writtenOffBy: null, kitCheckoutId: null, unit: null,
    });
});

test('the numbered piece of a record: read with its serial number, and the last member of the JSON', (t) => {
    const file = signinDb(t);
    const unit = addUnit(file, 7, 'FXC "ü"');
    write(file, ['INSERT INTO CheckoutRecords (Id, InventoryItemId, CheckedOutBy, Quantity, CheckedOutAt, IsLost, UnitId) VALUES (12, 7, ?, 1, ?, 0, ?)', 'Sam', '2026-12-22 08:05:09', unit],
        // A piece an older release left without a row
        ['INSERT INTO CheckoutRecords (Id, InventoryItemId, CheckedOutBy, Quantity, CheckedOutAt, IsLost, UnitId) VALUES (13, 7, ?, 1, ?, 0, 999)', 'Sam', '2026-12-22 08:05:09']);
    const db = openDb(file, { readOnly: true });
    t.after(() => db.close());
    const read = (id: number) => recordRow(get(db, `SELECT ${RECORD_COLUMNS} FROM "CheckoutRecords" AS "r" WHERE "r"."Id" = ${id}`)!);
    assert.deepEqual([read(12).unit, read(13).unit], [{ id: unit, serialNumber: 'FXC "ü"' }, null]);
    assert.ok(toJson(recordJson(read(12), 'W Drill'), 'relaxed').endsWith(`"writtenOffBy":null,"unit":{"id":${unit},"serialNumber":"FXC \\"ü\\""}}`));
    assert.ok(!('unit' in (recordJson(read(13), 'W Drill') as object)));
});

test('dateOnly and flag: a day without a time, NULL as null and as false', () => {
    assert.deepEqual([null, undefined, '2027-02-28', '2027-02-28 00:00:00'].map(dateOnly), [null, null, '2027-02-28', '2027-02-28']);
    assert.deepEqual([null, undefined, 0, 1].map(flag), [false, false, false, true]);
});
