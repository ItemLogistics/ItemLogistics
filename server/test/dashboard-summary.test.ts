// What the dashboard counts and lists (#65 step 8g, modules/dashboard/summary.ts and stock/items.ts), each rule of
// ReportService.GetDashboardSummaryAsync and the entities on a test database: what is available of each item type
// (kits with negative and missing members, a per-kit quantity of 0, a kit inside a kit), low stock, the order of each
// list with equal keys, the open checkouts' days and names (a gone item, a blank last name), the lost ones' order, the
// newest 10 activity rows without the first admin's on a provider-hosted site, and dates and ints EF did not write, read
// as EF reads them. Sums beyond the int range are in sums.test.ts.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isHosted } from '../src/activity/recent.ts';
import { moment } from '../src/lib/ef-date.ts';
import { dashboardSummary, displayName, LIMIT, type OutRow, type SummaryOptions } from '../src/modules/dashboard/summary.ts';
import { Availability, codePointOrder, CONSUMABLE, int32, KIT, REUSABLE, type StockItem } from '../src/stock/items.ts';
import { accessTo, execute, openDb, type At } from './any-db.ts';
import { machines, SINCE } from './machine-helpers.ts';
import { signinDb } from './signin-helpers.ts';
import { rows, sql } from './notify-helpers.ts';

const NOW = Date.UTC(2026, 11, 20, 12);
const DAY = 86_400_000;

interface ItemValues {
    readonly quantity?: number;
    readonly type?: number;
    readonly minimum?: number;
    readonly location?: string | null;
    readonly out?: number | null;
    readonly lost?: number | null;
    readonly maintenance?: number | null;
}

function addItem(file: At, name: string, v: ItemValues = {}): number {
    sql(file, `INSERT INTO InventoryItems (Name, Quantity, Location, LocationRequired, MinimumQuantity, IsPublic, IsMetadataMatched, CreatedAt,
        UpdatedAt, CreatedByUserId, ItemType, CheckedOutCount, LostCount, OutForMaintenanceCount)
        VALUES (?, ?, ?, 0, ?, 0, 0, '2026-01-01 00:00:00', '2026-01-01 00:00:00', 1, ?, ?, ?, ?)`,
    name, v.quantity ?? 1, v.location ?? null, v.minimum ?? 0, v.type ?? CONSUMABLE, v.out ?? null, v.lost ?? null, v.maintenance ?? null);
    return Number(rows(file, 'SELECT max(Id) AS Id FROM InventoryItems')[0]!['Id']);
}

const member = (file: At, kit: number, item: number, perKit: number) =>
    sql(file, 'INSERT INTO KitComponents (KitItemId, ComponentItemId, Quantity) VALUES (?, ?, ?)', kit, item, perKit);

function checkout(file: At, item: number, at: string, v: { quantity?: number; in?: string | null; lost?: boolean; client?: number | null; by?: string } = {}) {
    sql(file, 'INSERT INTO CheckoutRecords (InventoryItemId, CheckedOutBy, Quantity, CheckedOutAt, CheckedInAt, IsLost, ClientId) VALUES (?, ?, ?, ?, ?, ?, ?)',
        item, v.by ?? 'alex', v.quantity ?? 1, at, v.in ?? null, v.lost === true ? 1 : 0, v.client ?? null);
}

const NONE = { count: 0, rows: [] };
const efText = (ms: number) => new Date(ms).toISOString().replace('T', ' ').replace('Z', '');
const summary = (file: At, hosted = false, more: Partial<SummaryOptions> = {}) => dashboardSummary(accessTo(file), { now: NOW, zone: 'Europe/Berlin', hosted, maintenance: true, unknown: 'Unbekannt', ...more });

const stock = (id: number, type: number, quantity: number, more: Partial<StockItem> = {}): StockItem => ({
    id, name: `i${id}`, type: type as StockItem['type'], quantity, minimum: 0, location: null, checkedOut: 0, lost: 0, maintenance: 0, ...more,
});

test('available: reusable at least 0 (int arithmetic), consumable as it is, kits by their scarcest member', () => {
    const items = new Map<number, StockItem>([
        [1, stock(1, REUSABLE, 5, { checkedOut: 2, lost: 1, maintenance: 1 })],
        [2, stock(2, REUSABLE, 1, { checkedOut: 3 })],
        [3, stock(3, CONSUMABLE, -3)],
        [4, stock(4, CONSUMABLE, 7)],
        [5, stock(5, KIT, 0)], [6, stock(6, KIT, 0)], [7, stock(7, KIT, 0)], [8, stock(8, KIT, 0)], [9, stock(9, KIT, 0)],
        [10, stock(10, KIT, 0)], [11, stock(11, KIT, 0)], [12, stock(12, REUSABLE, 2_147_483_647, { checkedOut: -1 })],
        [13, stock(13, CONSUMABLE, 2_147_483_647)], [14, stock(14, KIT, 0)], [15, stock(15, KIT, 0)],
        [16, stock(16, CONSUMABLE, -2_147_483_648)], [17, stock(17, KIT, 0)],
    ]);
    const members = [
        { kit: 5, item: 4, perKit: 2 }, { kit: 5, item: 1, perKit: 1 }, // 7/2 = 3, 1/1 = 1: 1
        { kit: 6, item: 4, perKit: 0 }, // a per-kit quantity of 0: 0
        { kit: 7, item: 3, perKit: 2 }, // -3/2 cut toward 0: -1
        { kit: 8, item: 99, perKit: 1 }, // the member's item is gone: no member, 0
        { kit: 9, item: 5, perKit: 1 }, // a kit inside a kit counts with the inner kit's members
        { kit: 10, item: 11, perKit: 1 }, { kit: 11, item: 10, perKit: 1 }, // a kit that contains itself: 0
        { kit: 14, item: 13, perKit: 1 }, // every member gives int.MaxValue: 0, as KitItem's start value
        { kit: 15, item: 13, perKit: 2_147_483_647 }, // a per-kit quantity of int.MaxValue is KitItem's "invalid": 0, not 1
        { kit: 17, item: 16, perKit: 2_147_483_647 }, // and 0, not -1
    ];
    const available = new Availability(items, members);
    const of = (id: number) => available.of(items.get(id)!);
    assert.deepEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17].map(of),
        [1, 0, -3, 7, 1, 0, -1, 0, 1, 0, 0, 0, 2_147_483_647, 0, 0, -2_147_483_648, 0]);
});

test('the parts: the time of a column to 100 ns, the client\'s name, the hosted switch, the binary order', () => {
    assert.deepEqual(moment('2025-11-30 21:07:00.1234567'), { key: '2025-11-30 21:07:00.1234567', ms: Date.UTC(2025, 10, 30, 21, 7, 0, 123) });
    assert.deepEqual(moment('2025-11-30T21:07:00Z'), { key: '2025-11-30 21:07:00.0000000', ms: Date.UTC(2025, 10, 30, 21, 7) });
    assert.equal(moment('0001-01-01 00:00:00').key, '0001-01-01 00:00:00.0000000');
    // .NET's DateTime.MinValue and a year Date.UTC would read as 1999
    assert.equal(moment('0001-01-01 00:00:00').ms, -62_135_596_800_000);
    assert.equal(moment('0099-12-31 12:30:00').ms, Date.parse('0099-12-31T12:30:00Z'));
    assert.throws(() => moment('yesterday'), RangeError);
    // A date EF did not write is read as GetDateTime would, not failing the page: an offset, single digits, a julian day
    assert.deepEqual(moment('2025-03-01T08:00:00+01:00'), { key: '2025-03-01 07:00:00.0000000', ms: Date.UTC(2025, 2, 1, 7) });
    assert.equal(moment('2025-3-1 08:00:00').ms, Date.UTC(2025, 2, 1, 8));
    // More digits than 100 ns are rounded
    assert.deepEqual(moment('2025-03-01T08:00:00.12345678'), { key: '2025-03-01 08:00:00.1234568', ms: Date.UTC(2025, 2, 1, 8, 0, 0, 123) });
    assert.deepEqual(moment('2025-03-01 08:59:59.99999999'), { key: '2025-03-01 09:00:00.0000000', ms: Date.UTC(2025, 2, 1, 9) });
    assert.deepEqual(moment(2_460_735.5), { key: '2025-03-01 00:00:00.0000000', ms: Date.UTC(2025, 2, 1) });
    // An int column as EF reads it: a REAL cut toward 0, a TEXT by its leading whole number or 0, the int range checked
    assert.deepEqual([12.0000001, -2.9, '7 pcs', '', 'x', 5n].map((v) => int32(v, 'Quantity')), [12, -2, 7, 0, 0, 5]);
    assert.throws(() => int32(2 ** 31, 'Quantity'), RangeError);
    assert.throws(() => int32(null, 'Quantity'), RangeError);
    assert.equal(displayName('Ada', '   '), 'Ada');
    assert.equal(displayName('Ada', null), 'Ada');
    assert.equal(displayName('Ada', '​'), 'Ada ​');
    assert.deepEqual([undefined, '', 'false', 'yes', 'true', 'TRUE', 'True'].map((v) => isHosted(v === undefined ? {} : { PROFESSIONAL_SERVICES_HOSTED: v })),
        [false, false, false, false, true, true, true]);
    assert.deepEqual(['b', 'Z', 'Ä', 'a', '\u{1F600}', '￿'].sort(codePointOrder), ['Z', 'a', 'b', 'Ä', '￿', '\u{1F600}']);
});

test('the counts and the low-stock list, by name (binary) and then Id, kits and negatives included', async (t) => {
    const file = signinDb(t);
    const fuel = addItem(file, 'Fuel', { quantity: -3, minimum: 1, location: 'Shelf' });
    const stove = addItem(file, 'Stove Kit', { type: KIT, quantity: 0, minimum: 2 });
    member(file, stove, fuel, 1);
    addItem(file, 'apple', { quantity: 1, minimum: 1 });
    addItem(file, 'Apple', { quantity: 1, minimum: 1, location: '' });
    addItem(file, 'Apple', { quantity: 2, minimum: 1 }); // not low
    const second = addItem(file, 'Apple', { quantity: 0, minimum: 5 });
    addItem(file, 'Drill', { type: REUSABLE, quantity: 3, out: 1, lost: 1, minimum: 1 });
    addItem(file, 'Zero min', { quantity: 0, minimum: 0 });
    const s = await summary(file);
    assert.deepEqual(s.lowStock.rows.map((r) => [r.itemName, r.available, r.minimum]),
        [['Apple', 1, 1], ['Apple', 0, 5], ['Drill', 1, 1], ['Fuel', -3, 1], ['Stove Kit', -3, 2], ['apple', 1, 1]]);
    assert.equal(s.lowStock.rows[1]!.itemId, second);
    assert.equal(s.lowStock.rows[3]!.itemLocation, 'Shelf');
    assert.deepEqual([s.totalItems, s.totalQuantity, s.lowStock.count, s.checkedOutCount], [8, 4, 6, 0]);
    assert.deepEqual([s.overdue, s.otherOut, s.lost, s.activity], [NONE, NONE, NONE, []]);
});

test('the open checkouts, oldest first, then by Id; more than 7 whole days are overdue; a gone item and the client names', async (t) => {
    const file = signinDb(t);
    const drill = addItem(file, 'Drill', { type: REUSABLE, quantity: 5, location: 'Shelf A' });
    sql(file, `INSERT INTO Clients (Id, FirstName, LastName, CreatedAt, UpdatedAt) VALUES (1, 'Ada', ' ', '2026-01-01', '2026-01-01'),
        (2, 'Bob', 'Builder', '2026-01-01', '2026-01-01')`);
    checkout(file, drill, efText(NOW - 3 * DAY), { by: 'three', client: 1 });
    checkout(file, drill, efText(NOW - 10 * DAY + 1), { by: 'ten', client: 2, quantity: 2 });
    checkout(file, 999, efText(NOW - 5 * DAY - 1), { by: 'gone', client: 7 });
    checkout(file, drill, efText(NOW - 8 * DAY), { by: 'tie-a' });
    checkout(file, drill, efText(NOW - 8 * DAY), { by: 'tie-b' });
    checkout(file, drill, efText(NOW - 20 * DAY), { by: 'returned', in: efText(NOW - DAY) });
    checkout(file, drill, efText(NOW - 30 * DAY), { by: 'lost', lost: true, quantity: 4 });
    const s = await summary(file);
    const seen = (rows: readonly OutRow[]) => rows.map((r) => [r.checkedOutBy, r.daysOut, r.itemName, r.itemLocation, r.clientName, r.quantity, r.recordId]);
    assert.deepEqual([seen(s.overdue.rows), seen(s.otherOut.rows)], [[
        ['ten', 9, 'Drill', 'Shelf A', 'Bob Builder', 2, 2],
        ['tie-a', 8, 'Drill', 'Shelf A', null, 1, 4],
        ['tie-b', 8, 'Drill', 'Shelf A', null, 1, 5],
    ], [
        // Its item is gone: nothing opens, and there is nothing to book a return on
        ['gone', 5, 'Unbekannt', null, null, 1, null],
        ['three', 3, 'Drill', 'Shelf A', 'Ada', 1, 1],
    ]]);
    assert.deepEqual([...s.overdue.rows, ...s.otherOut.rows].map((r) => r.itemId), [drill, drill, drill, null, drill]);
    assert.deepEqual([s.checkedOutCount, s.lost.rows.map((r) => r.quantity)], [6, [4]]);
});

test('the lost checkouts: newest first by their return time, else their checkout time', async (t) => {
    const file = signinDb(t);
    const drill = addItem(file, 'Drill', { type: REUSABLE, quantity: 5 });
    checkout(file, drill, '2025-01-01 00:00:00', { by: 'a', lost: true, in: '2025-03-01 00:00:00.0000001' });
    checkout(file, drill, '2025-03-01 00:00:00', { by: 'b', lost: true });
    checkout(file, drill, '2025-02-01 00:00:00', { by: 'c', lost: true, in: '2025-02-02 00:00:00' });
    checkout(file, 999, '2025-02-15 00:00:00', { by: 'd', lost: true });
    const s = await summary(file);
    assert.deepEqual(s.lost.rows.map((r) => [r.lastCheckedOutBy, r.lostAt, r.itemName]), [
        ['a', '2025-03-01 00:00:00.0000001', 'Drill'], ['b', '2025-03-01 00:00:00', 'Drill'], ['d', '2025-02-15 00:00:00', 'Unbekannt'],
        ['c', '2025-02-02 00:00:00', 'Drill'],
    ]);
});

test('the activity: the newest 10, on a provider-hosted site the newest 10 that are not the first admin\'s', async (t) => {
    const file = signinDb(t);
    for (let i = 0; i < 18; i++)
        sql(file, 'INSERT INTO ActivityLogs (UserId, Username, Action, Details, Timestamp) VALUES (?, ?, ?, ?, ?)',
            i % 3 === 0 ? 1 : i % 3 === 1 ? 2 : null, `u${i}`, 'Login', i === 17 ? null : `d${i}`, efText(NOW - (18 - i) * 60_000));
    const all = await summary(file);
    assert.deepEqual(all.activity.map((r) => r.username), ['u17', 'u16', 'u15', 'u14', 'u13', 'u12', 'u11', 'u10', 'u9', 'u8']);
    assert.deepEqual([all.activity[0]!.details, all.activity[1]!.details], [null, 'd16']);
    assert.deepEqual(new Set(all.activity.map((r) => r.action)), new Set(['Login']), 'to say it in the language of the page');
    const hosted = await summary(file, true);
    // Alex (Id 1) is the first admin: u15, u12, u9 and u6 go and older rows come in their place; u17, u14 ... have no user and stay
    assert.deepEqual(hosted.activity.map((r) => r.username), ['u17', 'u16', 'u14', 'u13', 'u11', 'u10', 'u8', 'u7', 'u5', 'u4']);
    sql(file, 'UPDATE Users SET Role = 1 WHERE Id = 1');
    assert.deepEqual((await summary(file, true)).activity, all.activity);
});

test('every item is read, also past the first page of 1,000', async (t) => {
    const file = signinDb(t);
    sql(file, `WITH RECURSIVE "n" ("i") AS (SELECT 1 UNION ALL SELECT "i" + 1 FROM "n" WHERE "i" < 2500)
        INSERT INTO InventoryItems (Name, Quantity, LocationRequired, MinimumQuantity, IsPublic, IsMetadataMatched, CreatedAt, UpdatedAt,
        CreatedByUserId, ItemType) SELECT 'item ' || "i", 1, 0, CASE WHEN "i" % 1000 = 0 THEN 1 ELSE 0 END, 0, 0, '2026-01-01', '2026-01-01', 1, 0 FROM "n"`);
    const s = await summary(file);
    assert.deepEqual([s.totalItems, s.totalQuantity, s.lowStock.rows.map((r) => r.itemName)], [2500, 2500, ['item 1000', 'item 2000']]);
});

/** A row gone as the app's own connections leave it: without the foreign keys what names it stays. */
function without(file: At, statement: string): void {
    const db = openDb(file);
    execute(db, statement);
    db.close();
}

/** A kit that is out since at, with a record for each of its reusable members. */
function kitOut(file: At, kit: number, at: string, members: readonly (readonly [item: number, quantity: number])[]): number {
    sql(file, 'INSERT INTO KitCheckouts (KitItemId, CheckedOutBy, Quantity, CheckedOutAt, IsLost, Notes, ClientId, JobNumber, NeedsReconciliation) VALUES (?, \'Ada\', 1, ?, 0, \'for the fair\', 1, \'J-7\', 0)', kit, at);
    const id = Number(rows(file, 'SELECT max(Id) AS Id FROM KitCheckouts')[0]!['Id']);
    for (const [item, quantity] of members)
        sql(file, 'INSERT INTO CheckoutRecords (InventoryItemId, CheckedOutBy, Quantity, CheckedOutAt, IsLost, KitCheckoutId, Notes, ClientId, JobNumber) VALUES (?, \'Ada\', ?, ?, 0, ?, \'for the fair\', 1, \'J-7\')',
            item, quantity, at, id);
    return id;
}

test('a kit that is out is one row with the pieces of all its members, also when none of them is out; without the kit it only has a name', async (t) => {
    const file = signinDb(t), at = efText(NOW - 9 * DAY);
    sql(file, "INSERT INTO Clients (Id, FirstName, CreatedAt, UpdatedAt) VALUES (1, 'Ada', '2026-01-01', '2026-01-01')");
    const drill = addItem(file, 'Drill', { type: REUSABLE, quantity: 5, out: 3 }), saw = addItem(file, 'Saw', { type: REUSABLE, quantity: 5, out: 2 });
    const kit = addItem(file, 'Field Kit', { type: KIT, location: 'Van' }), tape = addItem(file, 'Tape Kit', { type: KIT });
    kitOut(file, kit, at, [[drill, 1], [saw, 2]]);
    kitOut(file, kit, efText(NOW - DAY), [[drill, 1]]);
    kitOut(file, tape, efText(NOW - 8 * DAY), []);
    const seen = (rows: readonly OutRow[]) => rows.map((r) => [r.itemName, r.itemId, r.recordId, r.isKit, r.quantity, r.daysOut, r.itemLocation, r.clientName, r.jobNumber, r.notes]);
    const s = await summary(file);
    assert.deepEqual([seen(s.overdue.rows), seen(s.otherOut.rows)], [[
        ['Field Kit', kit, null, true, 3, 9, 'Van', 'Ada', 'J-7', 'for the fair'],
        ['Tape Kit', tape, null, true, 0, 8, null, 'Ada', 'J-7', 'for the fair'],
    ], [['Field Kit', kit, null, true, 1, 1, 'Van', 'Ada', 'J-7', 'for the fair']]]);
    // The figure counts pieces, "All" the items the inventory list shows: drill, saw and both kits
    assert.deepEqual([s.checkedOutCount, s.items], [4, { free: 2, out: 4, lost: 0 }]);

    sql(file, 'DELETE FROM InventoryItems WHERE Id = ?', kit);
    const [first] = (await summary(file)).overdue.rows;
    assert.deepEqual([first!.itemName, first!.itemId, first!.recordId, first!.isKit, first!.quantity], ['Drill', null, null, true, 3]);
    without(file, 'DELETE FROM KitCheckouts');
    assert.deepEqual((await summary(file)).overdue.rows.map((r) => [r.itemName, r.itemId, r.recordId, r.isKit]), [['Drill', null, null, true]]);
});

test('a numbered piece that is out, in check or lost is named; a kit that has one is not (#10)', async (t) => {
    const file = signinDb(t), drill = addItem(file, 'Drill', { type: REUSABLE, quantity: 9, out: 4, lost: 1 }), kit = addItem(file, 'Field Kit', { type: KIT });
    const numbered = (serial: string, where = "Id = (SELECT max(Id) FROM CheckoutRecords)"): void => {
        sql(file, "INSERT INTO ItemUnits (InventoryItemId, SerialNumber, SerialKey, CreatedAt) VALUES (?, ?, ?, '2026-01-01')", drill, serial, serial);
        sql(file, `UPDATE CheckoutRecords SET UnitId = (SELECT max(Id) FROM ItemUnits) WHERE ${where}`);
    };
    const days = (n: number): string => efText(NOW - n * DAY);
    checkout(file, drill, days(9));
    numbered('late');
    checkout(file, drill, days(2));
    numbered('out');
    checkout(file, drill, days(1));
    checkout(file, drill, days(1));
    numbered('held');
    sql(file, "INSERT INTO Locations (Id, Name) VALUES (70, 'Returns')");
    sql(file, 'INSERT INTO CheckRecords (CheckoutRecordId, LocationId) SELECT max(Id), 70 FROM CheckoutRecords');
    checkout(file, drill, days(3), { lost: true, in: days(1) });
    numbered('lost');
    sql(file, "INSERT INTO Clients (Id, FirstName, CreatedAt, UpdatedAt) VALUES (1, 'Ada', '2026-01-01', '2026-01-01')");
    const loan = kitOut(file, kit, days(3), [[drill, 1]]);
    numbered('member', `KitCheckoutId = ${loan}`);
    const s = await summary(file), of = (list: { rows: readonly { itemName: string; serial: string | null }[] }) => list.rows.map((r) => [r.itemName, r.serial]);
    assert.deepEqual([of(s.overdue), of(s.otherOut), of(s.inCheck), of(s.lost)],
        [[['Drill', 'late']], [['Field Kit', null], ['Drill', 'out'], ['Drill', null]], [['Drill', 'held']], [['Drill', 'lost']]]);
    // With a shelf of its own the piece belongs there; the rest and the kit are where their item is
    sql(file, "INSERT INTO Locations (Id, Name) VALUES (71, 'Shelf B')");
    sql(file, 'UPDATE ItemUnits SET LocationId = 71');
    sql(file, "UPDATE InventoryItems SET Location = 'Shelf A'");
    const own = await summary(file), shelves = (list: { rows: readonly { itemLocation: string | null }[] }) => list.rows.map((r) => r.itemLocation);
    assert.deepEqual([shelves(own.overdue), shelves(own.otherOut), shelves(own.inCheck), shelves(own.lost)], [['Shelf B'], ['Shelf A', 'Shelf B', 'Shelf A'], ['Shelf B'], ['Shelf B']]);
});

test('in check: by the calendar of the site\'s zone, never overdue, the place by its name', async (t) => {
    const file = signinDb(t), drill = addItem(file, 'Drill', { type: REUSABLE, quantity: 9, out: 4, location: 'Shelf' });
    sql(file, "INSERT INTO Locations (Id, Name) VALUES (70, 'Returns'), (71, 'Gone')");
    const check = (at: string, item: number, place: number, quantity: number) => {
        checkout(file, item, at, { quantity });
        sql(file, 'INSERT INTO CheckRecords (CheckoutRecordId, LocationId) SELECT max(Id), ? FROM CheckoutRecords', place);
    };
    // NOW is 13:00 in Berlin on the 20th: 23:30 UTC on the 18th is the 19th there
    check('2026-12-18 23:30:00', drill, 70, 2);
    check('2026-12-20 01:00:00', drill, 71, 1);
    check('2026-12-01 12:00:00', 999, 70, 1);
    without(file, 'DELETE FROM Locations WHERE Id = 71');
    const seen = async (zone: string) => (await summary(file, false, { zone })).inCheck.rows.map((r) => [r.itemName, r.recordId, r.place, r.quantity, r.days]);
    assert.deepEqual(await seen('Europe/Berlin'), [['Unbekannt', null, 'Returns', 1, 19], ['Drill', 1, 'Returns', 2, 1], ['Drill', 2, null, 1, 0]]);
    assert.deepEqual(await seen('UTC'), [['Unbekannt', null, 'Returns', 1, 19], ['Drill', 1, 'Returns', 2, 2], ['Drill', 2, null, 1, 0]]);
    const s = await summary(file);
    assert.deepEqual([s.overdue, s.otherOut, s.checkedOutCount, s.inCheckCount, s.items.out], [NONE, NONE, 0, 4, 1]);
});

test('installed in a machine: a sum of its own, in no list however long ago; a lost part is with the lost ones and names its machine (#11)', async (t) => {
    const s = machines(t), laptop = s.machine('Laptop', 'L1'), adapter = s.machine('Adapter', 'A1'), ssd = s.machine('SSD', 'S1'), ram = s.drill('RAM', 8);
    s.client(4, 'K-4', 'Ada', 'Miller');
    // 30 days after everything here was installed
    const read = () => summary(s.file, false, { now: Date.parse(`${SINCE}Z`.replace(' ', 'T')) + 30 * DAY });
    const before = await read();
    assert.deepEqual([before.installedCount, before.checkedOutCount, before.items.out], [0, 0, 0]);
    s.install(ssd.item, adapter.ref, { unit: ssd.unit });
    s.install(adapter.item, laptop.ref, { unit: adapter.unit });
    const [some, more] = [2, 1].map((quantity) => s.install(ram, laptop.ref, { quantity })), pc = s.clientMachine(4, 'Office PC', 'P1');
    s.install(ram, pc, { quantity: 1 });
    const all = await read();
    assert.deepEqual([all.installedCount, all.checkedOutCount, all.inCheckCount, all.items.out], [6, 0, 0, 0]);
    assert.deepEqual([all.overdue, all.inCheck, all.otherOut, all.lost], [NONE, NONE, NONE, NONE]);
    // What a person has of the same item is out as ever, and so is the machine; its parts are not
    await s.out(ram);
    s.lend(laptop.item, laptop.unit, 'Sam');
    const lent = await read(), listed = [...lent.overdue.rows, ...lent.otherOut.rows].map((r) => r.itemName).sort();
    assert.deepEqual([lent.installedCount, lent.checkedOutCount, lent.items.out, listed], [6, 2, 2, ['Laptop', 'RAM']]);
    await s.lose(some!);
    await s.lose(Number(s.recordsOf(ssd.item)[0]!['Id']));
    const lost = await read();
    assert.deepEqual([lost.installedCount, lost.checkedOutCount, lost.items.lost], [3, 2, 2]);
    const seen = async () => (await read()).lost.rows.map((r) => [r.itemName, r.quantity, r.wasIn?.machine, r.wasIn?.in]).sort();
    assert.deepEqual(await seen(), [['RAM', 2, 'Laptop (S/N L1)', []], ['SSD', 1, 'Adapter (S/N A1)', ['Laptop (S/N L1)']]]);
    // Its machine is gone: the text of the record is left; and one that was with a person has no machine
    await s.raw('UPDATE CheckoutRecords SET InstalledInUnitId = 9999 WHERE Id = ?', some!);
    await s.back(more!);
    await s.lose(await s.out(ram));
    assert.deepEqual(await seen(), [['RAM', 1, undefined, undefined], ['RAM', 2, 'the machine', []], ['SSD', 1, 'Adapter (S/N A1)', ['Laptop (S/N L1)']]]);
});

test('what has a date: expired and about to be, and due for maintenance, without what is away for it and while the module is on', async (t) => {
    const file = signinDb(t), glue = addItem(file, 'Glue', { quantity: 3, location: 'Shelf' }), salve = addItem(file, 'Salve'), late = addItem(file, 'Late');
    for (const [id, date, sku] of [[glue, '2027-01-19', 'G-1'], [salve, '2026-12-19', null], [late, '2027-01-20', null]] as const)
        sql(file, 'UPDATE InventoryItems SET ExpiryDate = ?, SKU = ? WHERE Id = ?', date, sku, id);
    const saw = addItem(file, 'Saw', { type: REUSABLE, location: 'Van' }), drill = addItem(file, 'Drill', { type: REUSABLE });
    for (const [item, last] of [[saw, '2026-11-20'], [drill, '2026-11-01']] as const)
        sql(file, "INSERT INTO MaintenanceSchedules (InventoryItemId, IntervalValue, IntervalUnit, LastMaintainedDate, UpdatedAt) VALUES (?, 1, 1, ?, '2026-01-01')", item, last);
    const s = await summary(file);
    assert.deepEqual(s.expiring.rows, [
        { itemId: salve, itemName: 'Salve', itemLocation: null, sku: null, quantity: 1, date: '2026-12-19', isPast: true },
        { itemId: glue, itemName: 'Glue', itemLocation: 'Shelf', sku: 'G-1', quantity: 3, date: '2027-01-19', isPast: false },
    ]);
    // Due today is not over yet
    assert.deepEqual(s.maintenance.rows.map((r) => [r.itemName, r.date, r.isPast]), [['Drill', '2026-12-01', true], ['Saw', '2026-12-20', false]]);
    assert.deepEqual((await summary(file, false, { maintenance: false })).maintenance, NONE);
    sql(file, "INSERT INTO MaintenanceVisits (InventoryItemId, OutForMaintenanceAt, Quantity) VALUES (?, '2026-12-19 08:00:00', 1)", drill);
    assert.deepEqual((await summary(file)).maintenance.rows.map((r) => r.itemName), ['Saw']);
});

test('at most 100 rows of a list, the oldest first, and how many there are (#197)', async (t) => {
    const file = signinDb(t), drill = addItem(file, 'Drill', { type: REUSABLE, quantity: 999, out: 210 });
    for (let i = 0; i < 105; i++) {
        checkout(file, drill, efText(NOW - 20 * DAY - i * 60_000), { by: `late ${i}` });
        checkout(file, drill, efText(NOW - DAY - i * 60_000), { by: `out ${i}` });
        checkout(file, drill, efText(NOW - DAY + i * 60_000), { by: `lost ${i}`, lost: true });
        addItem(file, `Low ${String(i).padStart(3, '0')}`, { quantity: 0, minimum: 1 });
    }
    const s = await summary(file), { overdue, otherOut, lost, lowStock } = s;
    for (const list of [overdue, otherOut, lost, lowStock]) assert.deepEqual([list.count, list.rows.length], [105, LIMIT]);
    assert.deepEqual([overdue.rows[0]!.checkedOutBy, overdue.rows[99]!.checkedOutBy, otherOut.rows[0]!.checkedOutBy, lost.rows[0]!.lastCheckedOutBy, lowStock.rows[99]!.itemName],
        ['late 104', 'late 5', 'out 104', 'lost 104', 'Low 099']);
    assert.equal(s.checkedOutCount, 210, 'the figure counts all of them');
});
