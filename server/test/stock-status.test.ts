// The status of an item and the jobs it was used on (#65 step 10b, stock/status.ts and modules/jobs/job-history.ts, with the
// cases of JobHistoryTests of the .NET app): every member in its order, the records and kits that are out in theirs.
import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import type { Db } from '../src/db/db.ts';
import { toJson } from '../src/lib/dotnet-json.ts';
import { jobHistory } from '../src/modules/jobs/job-history.ts';
import { itemForm } from '../src/stock/item-form.ts';
import { itemStatus, type TypeAs } from '../src/stock/status.ts';
import { openDb, type At } from './any-db.ts';
import { signinDb, write } from './signin-helpers.ts';
import { add, addItem, addPart, addRecord, addTag, addUnit, AT, CONSUMABLE, KIT, REUSABLE, type Cells } from './stock-read-helpers.ts';

const LATER = '2026-02-05 08:00:00.1234567';

function database(t: TestContext): { file: At; db: Db } {
    const file = signinDb(t);
    const db = openDb(file, { readOnly: true });
    t.after(() => db.close());
    return { file, db };
}

type Status = Record<string, any>;
const status = (db: Db, id: number, as?: TypeAs): Status => {
    const found = itemStatus(db, id, as);
    assert.ok(found !== null);
    return JSON.parse(toJson(found, 'relaxed')) as Status;
};
const ids = (rows: { id: number }[]): number[] => rows.map((r) => r.id);

test('a reusable item: every member, in the order the scripts and the records of the contract know', (t) => {
    const { file, db } = database(t);
    add(file, 'Categories', { Id: 3, Name: 'Tools', Color: '#dc3545', LocationRequired: 0 });
    add(file, 'ProductMetadata', { Id: 5, Barcode: '1', Source: 'test', Name: 'Pen', Description: 'Blue', ImageUrl: '/p.png', Brand: 'B', Category: 'Pens', FetchedAt: AT });
    addItem(file, 7, REUSABLE, {
        Name: 'Drill', Quantity: 9, Location: 'Shelf A', SKU: 'W-1', Description: 'With two batteries', MinimumQuantity: 3, ScanWarning: 'Heavy', ExpiryDate: '2027-02-28',
        CategoryId: 3, SelectedMetadataId: 5, CheckedOutCount: 3, LostCount: 1, OutForMaintenanceCount: 2,
    });
    addTag(file, 1, 'b', 7);
    addTag(file, 2, 'Ä', 7);
    addRecord(file, 1, 7, { Quantity: 3, Notes: 'n', ClientId: 4, JobNumber: 'J-1' });
    add(file, 'MaintenanceSchedules', { InventoryItemId: 7, LastMaintainedDate: '2027-01-31', IntervalValue: 1, IntervalUnit: 1, UpdatedAt: AT });
    add(file, 'MaintenanceVisits', { InventoryItemId: 7, Quantity: 2, OutForMaintenanceAt: AT });

    const record = {
        id: 1, inventoryItemId: 7, itemName: 'Drill', checkedOutBy: 'Sam', quantity: 3, checkedOutAt: '2026-01-05T08:00:00.000Z', checkedInAt: null,
        isLost: false, notes: 'n', clientId: 4, jobNumber: 'J-1', writtenOffAt: null, writtenOffBy: null,
    };
    const expected = {
        id: 7, name: 'Drill', sku: 'W-1', location: 'Shelf A', itemType: 1, quantity: 9, availableQuantity: 3, checkedOutCount: 3, lostCount: 1,
        isLowStock: true, minimumQuantity: 3, scanWarning: 'Heavy', description: 'With two batteries', activeCheckouts: [record], lostCheckouts: [],
        expiryDate: '2027-02-28',
        categoryName: 'Tools', categoryColor: '#dc3545', tags: [{ id: 2, name: 'Ä' }, { id: 1, name: 'b' }], metadataImageUrl: '/p.png',
        metadataBrand: 'B', metadataCategory: 'Pens', metadataDescription: 'Blue', allowPartial: false, buildableQuantity: 0, components: null,
        activeKitCheckouts: null, outForMaintenanceCount: 2, nextMaintenanceDue: '2027-02-28', maintenanceOut: true,
    };
    assert.equal(JSON.stringify(status(db, 7)), JSON.stringify(expected));
    assert.equal(JSON.stringify(status(db, 7, 'name')), JSON.stringify({ ...expected, itemType: 'Reusable' }));
});

test('open records newest first, lost ones by the time they were lost; returned and written-off ones are not shown', (t) => {
    const { file, db } = database(t);
    addItem(file, 1, REUSABLE, { Quantity: 9 });
    addItem(file, 2, REUSABLE);
    const rows: [number, Cells][] = [
        [1, {}], [2, { CheckedOutAt: LATER }], [3, {}], [4, { CheckedInAt: AT }], [5, { IsLost: 1, CheckedInAt: AT }], [6, { IsLost: 1, CheckedInAt: LATER }],
        [7, { CheckedInAt: AT, WrittenOffAt: LATER, WrittenOffBy: 'alex' }],
    ];
    for (const [id, row] of rows) addRecord(file, id, 1, row);
    addRecord(file, 8, 2);
    const s = status(db, 1);
    assert.deepEqual(ids(s.activeCheckouts), [2, 1, 3]);
    assert.deepEqual(ids(s.lostCheckouts), [6, 5]);
    assert.deepEqual([s.nextMaintenanceDue, s.maintenanceOut], [null, false]);
});

test('a consumable has no records, also when it was a reusable item once; an unknown Id has no status', (t) => {
    const { file, db } = database(t);
    addItem(file, 1, CONSUMABLE, { Quantity: 0, CheckedOutCount: 3 });
    addRecord(file, 1, 1);
    add(file, 'MaintenanceVisits', { InventoryItemId: 1, Quantity: 1, OutForMaintenanceAt: AT, ReturnedAt: LATER });
    const s = status(db, 1);
    assert.deepEqual([s.itemType, s.availableQuantity, s.checkedOutCount, s.activeCheckouts, s.lostCheckouts, s.components, s.activeKitCheckouts, s.maintenanceOut],
        [0, 0, 0, [], [], null, null, false]);
    assert.equal(status(db, 1, 'name').itemType, 'Consumable');
    for (const id of [0, 2, -1]) assert.equal(itemStatus(db, id), null);
});

test('a kit: its lines by name with the type of each member, and its open checkouts newest first, then by Id', (t) => {
    const { file, db } = database(t);
    addItem(file, 1, KIT, { AllowPartial: 1, MinimumQuantity: 4 });
    addItem(file, 2, REUSABLE, { Name: 'Zange', Quantity: 7, CheckedOutCount: 1, SKU: 'Z' });
    addItem(file, 3, CONSUMABLE, { Name: 'äpfel', Quantity: 10 });
    addItem(file, 4, CONSUMABLE, { Name: 'Band', Quantity: 99 });
    addItem(file, 5, KIT);
    for (const [item, perKit] of [[2, 2], [3, 3], [4, 1]] as const) addPart(file, 1, item, perKit);
    const out = (id: number, row: Cells = {}) => add(file, 'KitCheckouts', { Id: id, KitItemId: 1, CheckedOutBy: 'Kim', Quantity: 1, CheckedOutAt: AT, IsLost: 0, NeedsReconciliation: 0, ...row });
    out(1);
    out(2, { CheckedOutAt: LATER, Notes: 'x', ClientId: 9, JobNumber: 'J' });
    out(3);
    out(4, { CheckedInAt: LATER });
    out(5, { IsLost: 1 });
    out(6, { KitItemId: 5 });
    const s = status(db, 1);
    assert.deepEqual([s.itemType, s.availableQuantity, s.buildableQuantity, s.isLowStock, s.allowPartial], [2, 3, 3, true, true]);
    assert.equal(JSON.stringify(s.components), JSON.stringify([
        { componentItemId: 3, name: 'äpfel', sku: null, itemType: 0, perKitQuantity: 3, availableQuantity: 10 },
        { componentItemId: 4, name: 'Band', sku: null, itemType: 0, perKitQuantity: 1, availableQuantity: 99 },
        { componentItemId: 2, name: 'Zange', sku: 'Z', itemType: 1, perKitQuantity: 2, availableQuantity: 6 },
    ]));
    assert.deepEqual(status(db, 1, 'name').components.map((c: { itemType: string }) => c.itemType), ['Consumable', 'Consumable', 'Reusable']);
    assert.deepEqual(ids(s.activeKitCheckouts), [2, 1, 3]);
    assert.equal(JSON.stringify(s.activeKitCheckouts[0]), JSON.stringify({
        id: 2, kitItemId: 1, checkedOutBy: 'Kim', quantity: 1, checkedOutAt: '2026-02-05T08:00:00.123Z', checkedInAt: null, isLost: false,
        notes: 'x', clientId: 9, jobNumber: 'J',
    }));
    assert.deepEqual([status(db, 5).components, ids(status(db, 5).activeKitCheckouts)], [[], [6]]);
});

const jobs = (db: Db, id: number) => jobHistory(db, id) as unknown as { jobNumber: string; at: string; who: string; action: string; quantity: number }[];
const move = (file: At, item: number, row: Cells): void =>
    add(file, 'StockMovements', { InventoryItemId: item, ChangeType: 'Consume', Quantity: 1, Timestamp: AT, ...row });

test('jobs: checkouts and stock use, newest first; what has no job number is left out', (t) => {
    const { file, db } = database(t);
    addItem(file, 1, REUSABLE);
    addRecord(file, 1, 1, { JobNumber: 'J-1', Quantity: 2 });
    addRecord(file, 2, 1);
    move(file, 1, { JobNumber: 'J-2', Username: 'alex', Quantity: 5, Timestamp: LATER });
    move(file, 1, { JobNumber: null });
    move(file, 1, { JobNumber: 'J-3', ChangeType: 'Restock', Username: null });
    move(file, 2, { JobNumber: 'J-4' });
    assert.equal(JSON.stringify(jobs(db, 1)), JSON.stringify([
        { jobNumber: 'J-2', at: '2026-02-05T08:00:00.123Z', who: 'alex', action: 'Used', quantity: 5 },
        { jobNumber: 'J-1', at: '2026-01-05T08:00:00.000Z', who: 'Sam', action: 'Checked out', quantity: 2 },
        { jobNumber: 'J-3', at: '2026-01-05T08:00:00.000Z', who: '', action: 'Returned unused', quantity: 1 },
    ]));
    assert.deepEqual(jobs(db, 3), []);
    // Only the checkout of a numbered piece has one member more, at the end (#10)
    addRecord(file, 3, 1, { JobNumber: 'J-5', UnitId: addUnit(file, 1, 'FXC'), CheckedOutAt: '2026-03-05 08:00:00' });
    assert.equal(JSON.stringify(jobs(db, 1)[0]), JSON.stringify({ jobNumber: 'J-5', at: '2026-03-05T08:00:00.000Z', who: 'Sam', action: 'Checked out', quantity: 1, serialNumber: 'FXC' }));
});

test('jobs: a checkout shows where it stands; times are compared to the last digit', (t) => {
    const { file, db } = database(t);
    addItem(file, 1, REUSABLE);
    const rows: Cells[] = [{}, { CheckedInAt: AT }, { CheckedInAt: AT, IsLost: 1 }, { CheckedInAt: AT, WrittenOffAt: AT, WrittenOffBy: 'x' }];
    rows.forEach((row, i) => addRecord(file, i + 1, 1, { JobNumber: `J-${i}`, CheckedOutAt: `2026-01-05 08:00:00.000000${4 - i}`, ...row }));
    assert.deepEqual(jobs(db, 1).map((j) => [j.jobNumber, j.action]), [['J-0', 'Checked out'], ['J-1', 'Returned'], ['J-2', 'Lost'], ['J-3', 'Written off']]);
    write(file, ['UPDATE CheckoutRecords SET CheckedOutAt = ? WHERE Id = 4', '2026-01-05 08:00:00.0000009']);
    assert.equal(jobs(db, 1)[0]!.jobNumber, 'J-3');
});

test('jobs: a part in a machine is installed, with the machine by its name of today; once it came out it is returned (#11)', (t) => {
    const { file, db } = database(t);
    addItem(file, 1, REUSABLE);
    addItem(file, 2, REUSABLE, { Name: 'Laptop' });
    const part = { JobNumber: 'J-1', CheckedOutBy: 'Old name (S/N L-1)', InstalledInUnitId: addUnit(file, 2, 'L-1') };
    const rows: Cells[] = [{}, { CheckedInAt: AT }, { CheckedInAt: AT, IsLost: 1 }];
    rows.forEach((row, i) => addRecord(file, i + 1, 1, { ...part, CheckedOutAt: `2026-01-05 08:00:0${4 - i}`, ...row }));
    assert.deepEqual(jobs(db, 1).map((j) => [j.who, j.action]), ['Installed', 'Returned', 'Lost'].map((action) => ['Laptop (S/N L-1)', action]));
    write(file, ['PRAGMA foreign_keys = OFF'], ['DELETE FROM ItemUnits']);
    assert.deepEqual([jobs(db, 1)[0]!.who, jobs(db, 1)[0]!.action], ['Old name (S/N L-1)', 'Installed']);
});

test('the places above that of an item, and above a check place only for what is in check there now', (t) => {
    const { file, db } = database(t);
    for (const [Id, Name] of [[1, 'Workshop'], [2, 'Shelf A'], [3, 'Box 7'], [4, 'Returns']] as const) add(file, 'Locations', { Id, Name });
    addItem(file, 1, REUSABLE, { Quantity: 9, CheckedOutCount: 3, LostCount: 1, Location: 'Box 7' });
    addItem(file, 2, REUSABLE, { Location: 'Workshop' });
    add(file, 'CheckPlaces', { LocationId: 4 });
    addRecord(file, 1, 1, { CheckedOutBy: 'In check: Returns' });
    addRecord(file, 2, 1);
    addRecord(file, 3, 1, { CheckedOutBy: 'In check: Returns', IsLost: 1, CheckedInAt: AT });
    // In check at a location that is gone
    addRecord(file, 4, 1, { CheckedOutBy: 'In check: Gone' });
    for (const [CheckoutRecordId, LocationId] of [[1, 4], [3, 4], [4, null]] as const) add(file, 'CheckRecords', { CheckoutRecordId, LocationId });
    const before = status(db, 1);
    assert.ok(!JSON.stringify(before).includes('locationIn'));
    assert.deepEqual(before.activeCheckouts.map((r: { check?: object }) => r.check), [{ id: 4, name: 'Returns' }, undefined, { id: null, name: null }]);

    write(file, ['UPDATE Locations SET ParentId = 2 WHERE Id = 3'], ['UPDATE Locations SET ParentId = 1 WHERE Id IN (2, 4)']);
    const after = status(db, 1);
    assert.deepEqual([after.location, after.locationIn], ['Box 7', ['Shelf A', 'Workshop']]);
    const { item } = itemForm(db, 'en', 1) as { item: { locationIn?: string[] } };
    assert.deepEqual([item.locationIn, 'locationIn' in (itemForm(db, 'en', 2) as { item: object }).item], [['Shelf A', 'Workshop'], false], 'the edit window has them too');
    assert.deepEqual(after.activeCheckouts.map((r: { check?: object }) => r.check),
        [{ id: 4, name: 'Returns', locationIn: ['Workshop'] }, undefined, { id: null, name: null }]);
    assert.deepEqual(after.lostCheckouts[0].check, { id: 4, name: 'Returns' }, 'where it was last');
    // Nothing else is another answer
    delete after.locationIn;
    delete after.activeCheckouts[0].check.locationIn;
    assert.equal(JSON.stringify(after), JSON.stringify(before));
    assert.ok(!('locationIn' in status(db, 2)));
});
