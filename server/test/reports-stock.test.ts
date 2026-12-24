// The report tabs over the items (#65 step 9): Stock Levels, Take Inventory, Incomplete Kits, Reconciliation, Expiry,
// Maintenance Due and the Barcode Sheet. .NET had no tests of these; the cases follow its code.
import assert from 'node:assert/strict';
import test from 'node:test';
import { NONE } from '../src/modules/labels/sizes.ts';
import { itemLabels, locationCode, locationLabels, serialLabels, sheetSizes } from '../src/modules/reports/data/labels.ts';
import { maintenanceReport } from '../src/modules/reports/data/maintenance.ts';
import { nextDueDateOrFail } from '../src/stock/maintenance-due.ts';
import type { Above } from '../src/stock/place-tree.ts';
import { expiryReport, incompleteKits, stockReport, takeInventory } from '../src/modules/reports/data/stock.ts';
import { dayColumn, reportItems, type ReportItems } from '../src/stock/items.ts';
import { pendingReconciliations } from '../src/stock/kits.ts';
import { anyPiece } from '../src/stock/units.ts';
import { KIT, LANGUAGES, reportDb, reusable, rounds, type Seed } from './report-helpers.ts';

const TODAY = '2026-03-31';
const items = (seed: Seed): Promise<ReportItems> => seed.read((db) => reportItems(db));

test('Stock Levels lists every item by the order of its characters, with what is available and low', async (t) => {
    const seed = reportDb(t);
    seed.add('InventoryItems', reusable('drill', { Id: 1, Quantity: 10, MinimumQuantity: 4, CheckedOutCount: 3, LostCount: 2, OutForMaintenanceCount: 1 }));
    seed.add('InventoryItems', { Id: 2, Name: 'Zange', Quantity: -2, MinimumQuantity: 1 });
    seed.add('InventoryItems', { Id: 3, Name: 'Äpfel', Quantity: 0 });
    seed.add('InventoryItems', { Id: 5, Name: 'Kit', ItemType: KIT, Quantity: 0, MinimumQuantity: 3 });
    seed.add('InventoryItems', { Id: 4, Name: 'Zange', Quantity: 8, MinimumQuantity: 7, SKU: 'Z-1', Location: 'B', ExpiryDate: '2026-05-01' });
    seed.add('KitComponents', { KitItemId: 5, ComponentItemId: 4, Quantity: 2 });
    const report = stockReport(await items(seed));
    assert.deepEqual(report.rows.map((r) => [r.item.id, r.available, r.low]), [[5, 4, false], [2, -2, true], [4, 8, false], [1, 4, true], [3, 0, false]]);
    assert.deepEqual([report.totalItems, report.totalQuantity, report.lowStockCount], [5, 16, 2]);
    const zange = report.rows[2]!.item;
    assert.deepEqual([zange.sku, zange.location, zange.expiry, zange.category], ['Z-1', 'B', '2026-05-01', null]);
});

// The days as Microsoft.Data.Sqlite's DateOnly reads them
test('a day the app did not write is read, of an item and of a maintenance plan', async (t) => {
    const days = [['2026-04-05', '2026-04-05'], ['2026-4-5', '2026-04-05'], ['04/05/2026', '2026-04-05'], [' 2026-04-05 ', '2026-04-05'], ['2026-04-05T10:00:00', '2026-04-05'], [null, null]] as const;
    const seed = reportDb(t);
    for (const [ExpiryDate] of days) {
        const InventoryItemId = seed.add('InventoryItems', { Name: 'x', ExpiryDate });
        seed.add('MaintenanceSchedules', { InventoryItemId, LastMaintainedDate: ExpiryDate, IntervalValue: 1 });
    }
    const wanted = days.map(([, day]) => day);
    assert.deepEqual((await items(seed)).items.map((i) => i.expiry), wanted);
    assert.deepEqual((await seed.read((db) => maintenanceReport(db, TODAY))).rows.map((r) => r.lastMaintained), wanted);
    assert.equal(dayColumn(2_461_135.5), '2026-04-05');
    assert.throws(() => dayColumn('soon'), RangeError);
});

for (const lang of LANGUAGES)
    test(`Take Inventory goes by location and name in the language, without a location first (${lang})`, async (t) => {
        const seed = reportDb(t);
        for (const [Name, Location] of [['Zange', 'b'], ['Äpfel', 'B'], ['apple', 'B'], ['drill', null], ['Bohrer', ''], ['Amboss', null], ['x', 'Äußeres Lager'], ['y', 'Aussen']] as const)
            seed.add('InventoryItems', reusable(Name, { Location, Quantity: 5, CheckedOutCount: 2, LostCount: 1 }));
        const rows = await takeInventory(await items(seed), lang, new Map());
        assert.deepEqual(rows.map((r) => r.item.name), ['Amboss', 'drill', 'Bohrer', 'y', 'x', 'Zange', 'Äpfel', 'apple']);
        assert.ok(rows.every((r) => r.available === 2 && r.item.checkedOut === 2 && r.item.lost === 1));
    });

test('Take Inventory: what is in a box comes after what lies on its shelf, before the next shelf (#23)', async (t) => {
    const seed = reportDb(t);
    for (const Location of ['Shelf B', 'Box 3', 'Attic', null, 'Box 7', 'Shelf A', 'Box 1']) for (const Name of ['b', 'a'])
        seed.add('InventoryItems', reusable(Name, { Location, Quantity: 1 }));
    const place = (name: string) => ({ id: 1, name }), stock = await items(seed);
    const walk = async (above: Above) => (await takeInventory(stock, 'en', above)).map((r) => `${r.item.location} ${r.item.name}`).filter((_, i) => i % 2 === 0);
    assert.deepEqual(await walk(new Map()), ['null a', 'Attic a', 'Box 1 a', 'Box 3 a', 'Box 7 a', 'Shelf A a', 'Shelf B a']);
    // Box 3 in Box 7 on Shelf A, Box 1 on Shelf B
    assert.deepEqual(await walk(new Map([['Box 7', [place('Shelf A')]], ['Box 3', [place('Box 7'), place('Shelf A')]], ['Box 1', [place('Shelf B')]]])),
        ['null a', 'Attic a', 'Shelf A a', 'Box 7 a', 'Box 3 a', 'Shelf B a', 'Box 1 a']);
});

for (const lang of LANGUAGES)
    test(`Incomplete Kits names what each kit lacks, the largest gap first (${lang})`, async (t) => {
        const seed = reportDb(t);
        seed.add('InventoryItems', { Id: 1, Name: 'Äpfel', Quantity: 2 });
        seed.add('InventoryItems', { Id: 2, Name: 'apple', Quantity: 2 });
        seed.add('InventoryItems', { Id: 3, Name: 'screws', Quantity: 100 });
        seed.add('InventoryItems', reusable('Drill', { Id: 4, Quantity: 1, CheckedOutCount: 1 }));
        for (const [Id, Name] of [[10, 'Zubehör'], [11, 'Äste'], [12, 'empty'], [13, 'complete']] as const) seed.add('InventoryItems', { Id, Name, ItemType: KIT });
        const member = (KitItemId: number, ComponentItemId: number, Quantity: number): number => seed.add('KitComponents', { KitItemId, ComponentItemId, Quantity });
        seed.add('InventoryItems', { Id: 5, Name: 'tape', Quantity: 4 });
        // Zubehör: apple and Äpfel lack 3 each, the drill 1, the screws nothing, and the tape is just enough
        member(10, 2, 5);
        member(10, 4, 1);
        member(10, 3, 10);
        member(10, 1, 5);
        member(10, 5, 4);
        member(11, 1, 3);
        member(13, 3, 10);
        // A member whose item is gone does not count
        member(12, 99, 1);
        const kits = incompleteKits(await items(seed), lang);
        assert.deepEqual(kits.map((k) => [k.kit.name, k.buildable, k.memberCount]), [['Äste', 0, 1], ['empty', 0, 0], ['Zubehör', 0, 5]]);
        assert.deepEqual(kits[2]!.shortfalls.map((s) => [s.item.name, s.perKit, s.available, s.short]), [['Äpfel', 5, 2, 3], ['apple', 5, 2, 3], ['Drill', 1, 0, 1]]);
        assert.deepEqual(kits[1]!.shortfalls, []);
        assert.ok(kits.every((k) => k.withoutQuantity.length === 0));
    });

// The app writes neither: a quantity per kit is at least 1, and a stock never falls below 0
test('Incomplete Kits names a member without a quantity per kit, and has a kit that comes out below zero', async (t) => {
    const seed = reportDb(t);
    for (const [Id, Name, Quantity] of [[1, 'fuel', -3], [2, 'spare', 2], [3, 'rope', 1]] as const) seed.add('InventoryItems', { Id, Name, Quantity });
    for (const [Id, Name] of [[10, 'minus'], [11, 'zero']] as const) seed.add('InventoryItems', { Id, Name, ItemType: KIT });
    const member = (KitItemId: number, ComponentItemId: number, Quantity: number): number => seed.add('KitComponents', { KitItemId, ComponentItemId, Quantity });
    member(10, 1, 1);
    member(11, 2, 0);
    member(11, 1, -1);
    member(11, 3, 4);
    const kits = incompleteKits(await items(seed), 'en');
    assert.deepEqual(kits.map((k) => [k.kit.name, k.buildable, k.shortfalls.map((s) => [s.item.name, s.short]), k.withoutQuantity.map((i) => i.name)]),
        [['minus', -3, [['fuel', 4]], []], ['zero', 0, [['rope', 3]], ['fuel', 'spare']]]);
});

test('Reconciliation lists the kits that came back uncounted, the last first, with what is still open', async (t) => {
    const seed = reportDb(t);
    seed.add('InventoryItems', { Id: 1, Name: 'Screws' });
    seed.add('InventoryItems', { Id: 5, Name: 'Install kit', ItemType: KIT });
    const checkout = (Id: number, more: Record<string, string | number | null>): number => seed.add('KitCheckouts', { Id, KitItemId: 5, NeedsReconciliation: 1, ...more });
    checkout(1, { CheckedInAt: '2026-03-01 08:00:00', CheckedOutBy: 'Kim' });
    checkout(2, { CheckedInAt: '2026-03-02 08:00:00', KitItemId: 77 });
    checkout(3, { CheckedInAt: '2026-03-02 08:00:00' });
    checkout(4, { CheckedInAt: '2026-03-03 08:00:00', NeedsReconciliation: 0 });
    checkout(5, { CheckedInAt: null });
    const line = (KitCheckoutId: number, ConsumableItemId: number, AllocatedQuantity: number, ReconciledAt: string | null = null): number =>
        seed.add('KitConsumableAllocations', { KitCheckoutId, ConsumableItemId, AllocatedQuantity, ReconciledAt });
    line(1, 99, 4);
    line(1, 1, 10);
    line(1, 1, 3, '2026-03-02 09:00:00');
    line(4, 1, 1);
    const pending = await seed.read(pendingReconciliations);
    assert.deepEqual(pending.map((p) => [p.kitCheckoutId, p.kitName, p.lines.length]), [[2, '77', 0], [3, 'Install kit', 0], [1, 'Install kit', 2], [5, 'Install kit', 0]]);
    assert.deepEqual(pending[2], {
        kitCheckoutId: 1, kitItemId: 5, kitName: 'Install kit', checkedOutBy: 'Kim', checkedOutAt: '2026-01-01 00:00:00', checkedInAt: '2026-03-01 08:00:00',
        lines: [{ itemId: 99, itemName: '99', allocated: 4 }, { itemId: 1, itemName: 'Screws', allocated: 10 }],
    });
});

test('Expiry parts what is over from what expires within 90 days, the earliest first', async (t) => {
    const seed = reportDb(t);
    for (const [Name, ExpiryDate] of [['today', TODAY], ['yesterday', '2026-03-30'], ['long ago', '2020-02-29'], ['day 90', '2026-06-29'], ['day 91', '2026-06-30'], ['b', '2026-04-05'], ['a', '2026-04-05'], ['none', null]] as const)
        seed.add('InventoryItems', { Name, ExpiryDate });
    const { expired, expiring } = expiryReport(await items(seed), TODAY);
    assert.deepEqual(expired.map((r) => [r.item.name, r.days]), [['long ago', -2222], ['yesterday', -1]]);
    assert.deepEqual(expiring.map((r) => [r.item.name, r.days]), [['today', 0], ['a', 5], ['b', 5], ['day 90', 90]]);
});

test('Maintenance Due puts overdue items first, then those that are out, then the next day', async (t) => {
    const seed = reportDb(t);
    const item = (Id: number, Name: string): number => seed.add('InventoryItems', reusable(Name, { Id, SKU: `S-${Id}`, Location: 'A' }));
    const schedule = (InventoryItemId: number, LastMaintainedDate: string | null, IntervalValue: number, IntervalUnit: number): number =>
        seed.add('MaintenanceSchedules', { InventoryItemId, LastMaintainedDate, IntervalValue, IntervalUnit });
    seed.add('Vendors', { Id: 1, Name: 'Fixit' });
    ['no day', 'in 15 days', 'in 14 days', 'today', 'overdue', 'overdue and out', 'only out', 'vendor gone'].forEach((name, i) => item(i + 1, name));
    schedule(1, null, 3, 1);
    schedule(2, '2026-04-14', 1, 0);
    schedule(3, '2026-04-13', 1, 0);
    schedule(4, '2025-12-31', 3, 1);
    schedule(5, '2025-03-30', 1, 2);
    schedule(6, '2026-03-20', 10, 0);
    schedule(99, '2020-01-01', 1, 0);
    seed.add('MaintenanceVisits', { InventoryItemId: 6, VendorId: 1 });
    seed.add('MaintenanceVisits', { InventoryItemId: 7, ReturnedAt: '2026-01-02 00:00:00', VendorId: 1 });
    seed.add('MaintenanceVisits', { InventoryItemId: 7 });
    seed.add('MaintenanceVisits', { InventoryItemId: 7, VendorId: 1 });
    seed.add('MaintenanceVisits', { InventoryItemId: 8, VendorId: 8 });
    seed.add('MaintenanceVisits', { InventoryItemId: 98 });
    const report = await seed.read((db) => maintenanceReport(db, TODAY));
    assert.deepEqual(report.rows.map((r) => [r.name, r.nextDue, r.overdue, r.dueSoon, r.out, r.vendor]), [
        ['overdue and out', '2026-03-30', true, false, true, 'Fixit'],
        ['overdue', '2026-03-30', true, false, false, null],
        ['only out', null, false, false, true, null],
        ['vendor gone', null, false, false, true, null],
        ['today', '2026-03-31', false, true, false, null],
        ['in 14 days', '2026-04-14', false, true, false, null],
        ['in 15 days', '2026-04-15', false, false, false, null],
        ['no day', null, false, false, false, null],
    ]);
    assert.deepEqual([report.overdueCount, report.dueSoonCount, report.outCount], [2, 2, 3]);
    assert.deepEqual([report.rows[0]!.sku, report.rows[0]!.location, report.rows[0]!.lastMaintained], ['S-6', 'A', '2026-03-20']);
});

// Checked against MaintenanceSchedule.NextDueDate on .NET 11
test('the next maintenance is the last one and the interval, cut to the last day of a short month', () => {
    const DAYS = 0, MONTHS = 1, YEARS = 2;
    for (const [last, value, unit, next] of [['2024-01-31', 1, MONTHS, '2024-02-29'], ['2024-02-29', 1, YEARS, '2025-02-28'], ['2024-02-29', 4, YEARS, '2028-02-29'],
        ['2025-12-31', 2, MONTHS, '2026-02-28'], ['2023-11-30', 3, MONTHS, '2024-02-29'], ['2024-01-31', 30, DAYS, '2024-03-01']] as const)
        assert.equal(nextDueDateOrFail(last, value, unit), next);
    for (const [last, value, unit] of [[null, 1, DAYS], ['2024-01-31', 0, DAYS], ['2024-01-31', -1, MONTHS], ['2024-01-31', 1, 3]] as const)
        assert.equal(nextDueDateOrFail(last, value, unit), null);
    assert.throws(() => nextDueDateOrFail('2024-01-31', 8_000, YEARS), RangeError);
    assert.throws(() => nextDueDateOrFail('2024-01-31', 2_147_483_647, DAYS), RangeError);
});

for (const lang of LANGUAGES)
    test(`the labels of the locations are by name ignoring case, equal ones by their Id (${lang})`, async (t) => {
        const seed = reportDb(t);
        ['Zange', 'apple', 'Apple', 'Äpfel', 'Bohrer'].forEach((Name, i) => seed.add('Locations', { Id: i + 1, Name }));
        const labels = (pick: string) => seed.read((db) => locationLabels(db, lang, pick, NONE));
        assert.deepEqual((await labels('')).map((l) => [l.name, l.code, l.place, l.ticked]), [['Äpfel', 'LOC00004', null, false], ['apple', 'LOC00002', null, false],
            ['Apple', 'LOC00003', null, false], ['Bohrer', 'LOC00005', null, false], ['Zange', 'LOC00001', null, false]]);
        assert.deepEqual((await labels('3')).filter((l) => l.ticked).map((l) => l.name), ['Apple']);
        for (const pick of [' 3', '03', '3,4', '9']) assert.ok((await labels(pick)).every((l) => !l.ticked), pick);
        assert.equal(locationCode(123_456), 'LOC123456');
    });

test('the labels of the items are those with an SKU, as it is stored', async (t) => {
    const seed = reportDb(t);
    for (const [Name, SKU] of [['c', ' S-1 '], ['b', ''], ['a', 'S-2'], ['d', ' \u00a0'], ['e', null]] as const) seed.add('InventoryItems', { Name, SKU, Location: 'A' });
    const { labels, withoutSku } = itemLabels(stockReport(await items(seed)), NONE);
    assert.deepEqual(labels, [{ name: 'a', code: 'S-2', place: 'A', ticked: false, size: null }, { name: 'c', code: ' S-1 ', place: 'A', ticked: false, size: null }]);
    assert.equal(withoutSku, 3);
});

for (const lang of LANGUAGES)
    test(`the labels of the serial numbers are by the name of the item and the number, each at its own shelf or that of its item (#10, ${lang})`, async (t) => {
        const seed = reportDb(t);
        const labels = (pick = '', sizes = NONE) => seed.read((db) => serialLabels(db, lang, pick, sizes));
        seed.add('Categories', { Id: 3, Name: 'Tools' });
        seed.add('Locations', { Id: 1, Name: 'Shelf B' });
        for (const [Id, Name, more] of [[1, 'Zange', { Location: 'Shelf A' }], [2, 'Äpfel', { CategoryId: 3, Location: null }], [3, 'apple', { Location: 'Shelf A' }], [4, 'Apple', { Location: '' }]] as const)
            seed.add('InventoryItems', reusable(Name, { Id, Quantity: 9, ...more }));
        // Left by an older release: a piece of a consumable, of an item that is gone and one at a shelf that is gone
        seed.add('InventoryItems', { Id: 5, Name: 'Fuel', Quantity: 1 });
        assert.deepEqual([await seed.read(anyPiece), await labels()], [false, []]);
        const piece = (InventoryItemId: number, SerialNumber: string, more = {}): number => seed.add('ItemUnits', { InventoryItemId, SerialNumber, SerialKey: SerialNumber.toUpperCase(), ...more });
        piece(5, 'F-1');
        piece(99, 'G-1');
        piece(1, 'Z-0', { RetiredAt: '2026-02-01 00:00:00' });
        assert.deepEqual([await seed.read(anyPiece), await labels()], [false, []]);
        piece(1, 'z-2');
        piece(1, 'Z-1', { LocationId: 1 });
        piece(1, 'Z-10', { LocationId: 77 });
        piece(4, 'B');
        piece(3, 'C');
        piece(2, 'Größe 7, <b>');
        assert.equal(await seed.read(anyPiece), true);
        assert.deepEqual((await labels()).map((l) => [l.name, l.code, l.place]), [['Äpfel', 'Größe 7, <b>', null], ['apple', 'C', 'Shelf A'], ['Apple', 'B', ''],
            ['Zange', 'Z-1', 'Shelf B'], ['Zange', 'Z-10', 'Shelf A'], ['Zange', 'z-2', 'Shelf A']]);
        // The Id of the item ticks all its pieces, and nothing else does
        assert.deepEqual((await labels('1')).filter((l) => l.ticked).map((l) => l.code), ['Z-1', 'Z-10', 'z-2']);
        for (const pick of ['', ' 1', '01', '1,2', '99']) assert.ok((await labels(pick)).every((l) => !l.ticked), pick);
        const sizes = { sizes: [{ name: 'Small', width: 30, height: 20 }, { name: 'Box', width: 100, height: 60 }], locations: null, uncategorized: 'Box', categories: { 3: 'Small' } };
        assert.deepEqual((await labels('', sizes)).map((l) => l.size), ['Small', 'Box', 'Box', 'Box', 'Box', 'Box']);
    });

test('many serial numbers are read and sorted in parts, with the event loop free in between', async (t) => {
    const seed = reportDb(t);
    for (const Id of [1, 2]) seed.add('InventoryItems', reusable(`Radio ${Id}`, { Id, Quantity: 5_000 }));
    const code = (i: number): string => `R-${String(i).padStart(5, '0')}`;
    seed.addAll('ItemUnits', Array.from({ length: 5_000 }, (_, i) => ({ InventoryItemId: 2 - (i % 2), SerialNumber: code(5_000 - i), SerialKey: code(5_000 - i) })));
    let codes: string[] = [];
    assert.ok(await rounds(async () => { codes = (await seed.read((db) => serialLabels(db, 'en', '', NONE))).map((l) => l.code); }) >= 8);
    const of = (first: number): string[] => Array.from({ length: 2_500 }, (_, i) => code(first + 2 * i));
    assert.deepEqual(codes, [...of(1), ...of(2)]);
});

for (const lang of LANGUAGES)
    test(`the categories a label size can be set for are by name ignoring case, and only read for who may set it (${lang})`, async (t) => {
        const seed = reportDb(t);
        ['Zange', 'apple', 'Apple', 'Äpfel', 'Bohrer'].forEach((Name, i) => seed.add('Categories', { Id: i + 1, Name }));
        const list = (canEdit: boolean) => seed.read((db) => sheetSizes(db, lang, canEdit));
        assert.deepEqual((await list(true)).categoryList!.map((c) => [c.id, c.name]), [[4, 'Äpfel'], [2, 'apple'], [3, 'Apple'], [5, 'Bohrer'], [1, 'Zange']]);
        assert.deepEqual(await list(false), { sizes: NONE, rev: '', categoryList: null });
    });
