// What the dashboard counts and lists (#65 step 8g, modules/dashboard/summary.ts and stock/items.ts), each rule of
// ReportService.GetDashboardSummaryAsync and the entities on a test database: what is available of each item type
// (kits with negative and missing members, a per-kit quantity of 0, a kit inside a kit), low stock, the order of each
// list with equal keys, the open checkouts' days and names (a gone item, a blank last name), the lost ones' order, the
// newest 10 activity rows without the first admin's on a provider-hosted site, a sum beyond the int range, and dates and
// ints EF did not write, read as EF reads them.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isHosted } from '../src/activity/recent.ts';
import { dbAccess } from '../src/lib/db-access.ts';
import { moment } from '../src/lib/ef-date.ts';
import { checkedSum, dashboardSummary, displayName } from '../src/modules/dashboard/summary.ts';
import { Availability, codePointOrder, CONSUMABLE, int32, KIT, REUSABLE, type StockItem } from '../src/stock/items.ts';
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

function addItem(file: string, name: string, v: ItemValues = {}): number {
    sql(file, `INSERT INTO InventoryItems (Name, Quantity, Location, LocationRequired, MinimumQuantity, IsPublic, IsMetadataMatched, CreatedAt,
        UpdatedAt, CreatedByUserId, ItemType, CheckedOutCount, LostCount, OutForMaintenanceCount)
        VALUES (?, ?, ?, 0, ?, 0, 0, '2026-01-01 00:00:00', '2026-01-01 00:00:00', 1, ?, ?, ?, ?)`,
    name, v.quantity ?? 1, v.location ?? null, v.minimum ?? 0, v.type ?? CONSUMABLE, v.out ?? null, v.lost ?? null, v.maintenance ?? null);
    return Number(rows(file, 'SELECT max(Id) AS Id FROM InventoryItems')[0]!['Id']);
}

const member = (file: string, kit: number, item: number, perKit: number) =>
    sql(file, 'INSERT INTO KitComponents (KitItemId, ComponentItemId, Quantity) VALUES (?, ?, ?)', kit, item, perKit);

function checkout(file: string, item: number, at: string, v: { quantity?: number; in?: string | null; lost?: boolean; client?: number | null; by?: string } = {}) {
    sql(file, 'INSERT INTO CheckoutRecords (InventoryItemId, CheckedOutBy, Quantity, CheckedOutAt, CheckedInAt, IsLost, ClientId) VALUES (?, ?, ?, ?, ?, ?, ?)',
        item, v.by ?? 'alex', v.quantity ?? 1, at, v.in ?? null, v.lost === true ? 1 : 0, v.client ?? null);
}

const efText = (ms: number) => new Date(ms).toISOString().replace('T', ' ').replace('Z', '');
const summary = (file: string, hosted = false) => dashboardSummary(dbAccess(file), { now: NOW, hosted, unknown: 'Unbekannt' });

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

test('the parts: the time of a column to 100 ns, the checked sum, the client\'s name, the hosted switch, the binary order', () => {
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
    assert.equal(checkedSum([2_147_483_647, -1, 1]), 2_147_483_647);
    assert.throws(() => checkedSum([2_147_483_647, 1]), /overflow/);
    assert.throws(() => checkedSum([-2_147_483_648, -1]), /overflow/);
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
    assert.deepEqual(s.lowStock.map((r) => [r.name, r.available, r.minimum]),
        [['Apple', 1, 1], ['Apple', 0, 5], ['Drill', 1, 1], ['Fuel', -3, 1], ['Stove Kit', -3, 2], ['apple', 1, 1]]);
    assert.equal(s.lowStock[1]!.id, second);
    assert.equal(s.lowStock[3]!.location, 'Shelf');
    assert.deepEqual([s.totalItems, s.totalQuantity, s.lowStockCount, s.checkedOutCount, s.lostItemCount], [8, 4, 6, 0, 0]);
    assert.deepEqual([s.checkedOut, s.lost, s.activity], [[], [], []]);
});

test('the open checkouts, oldest first; days cut; a gone item and the client names', async (t) => {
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
    const rows = s.checkedOut.map((r) => [r.checkedOutBy, r.daysOut, r.itemName, r.itemLocation, r.clientName, r.quantity]);
    // The two rows of the same time may come in either order (no tie-break, #65 decision 44): only their place is checked
    const ties = rows.slice(1, 3).sort((a, b) => String(a[0]).localeCompare(String(b[0])));
    assert.deepEqual([rows[0], ...ties, ...rows.slice(3)], [
        ['ten', 9, 'Drill', 'Shelf A', 'Bob Builder', 2],
        ['tie-a', 8, 'Drill', 'Shelf A', null, 1],
        ['tie-b', 8, 'Drill', 'Shelf A', null, 1],
        ['gone', 5, 'Unbekannt', null, null, 1],
        ['three', 3, 'Drill', 'Shelf A', 'Ada', 1],
    ]);
    assert.deepEqual([s.checkedOutCount, s.lostItemCount], [6, 4]);
});

test('the lost checkouts: newest first by their return time, else their checkout time', async (t) => {
    const file = signinDb(t);
    const drill = addItem(file, 'Drill', { type: REUSABLE, quantity: 5 });
    checkout(file, drill, '2025-01-01 00:00:00', { by: 'a', lost: true, in: '2025-03-01 00:00:00.0000001' });
    checkout(file, drill, '2025-03-01 00:00:00', { by: 'b', lost: true });
    checkout(file, drill, '2025-02-01 00:00:00', { by: 'c', lost: true, in: '2025-02-02 00:00:00' });
    checkout(file, 999, '2025-02-15 00:00:00', { by: 'd', lost: true });
    const s = await summary(file);
    assert.deepEqual(s.lost.map((r) => [r.lastCheckedOutBy, r.lostAt, r.itemName]), [
        ['a', '2025-03-01 00:00:00.0000001', 'Drill'], ['b', '2025-03-01 00:00:00', 'Drill'], ['d', '2025-02-15 00:00:00', 'Unbekannt'],
        ['c', '2025-02-02 00:00:00', 'Drill'],
    ]);
});

test('the activity: the newest 10, on a provider-hosted site without the first admin\'s rows, so fewer can show', async (t) => {
    const file = signinDb(t);
    for (let i = 0; i < 12; i++)
        sql(file, 'INSERT INTO ActivityLogs (UserId, Username, Action, Details, Timestamp) VALUES (?, ?, ?, ?, ?)',
            i % 3 === 0 ? 1 : i % 3 === 1 ? 2 : null, `u${i}`, 'Login', i === 11 ? null : `d${i}`, efText(NOW - (12 - i) * 60_000));
    const all = await summary(file);
    assert.deepEqual(all.activity.map((r) => r.username), ['u11', 'u10', 'u9', 'u8', 'u7', 'u6', 'u5', 'u4', 'u3', 'u2']);
    assert.deepEqual([all.activity[0]!.details, all.activity[1]!.details], [null, 'd10']);
    const hosted = await summary(file, true);
    // Alex (Id 1) is the first admin: u9, u6, u3 go, and nothing older comes in their place
    assert.deepEqual(hosted.activity.map((r) => r.username), ['u11', 'u10', 'u8', 'u7', 'u5', 'u4', 'u2']);
    sql(file, 'UPDATE Users SET Role = 1 WHERE Id = 1');
    assert.equal((await summary(file, true)).activity.length, 10);
});

test('a sum beyond the int range fails, as the checked Sum of .NET', async (t) => {
    const file = signinDb(t);
    addItem(file, 'A', { quantity: 2_147_483_647 });
    addItem(file, 'B', { quantity: 1 });
    await assert.rejects(summary(file), /overflow/);
    sql(file, 'UPDATE InventoryItems SET Quantity = 0 WHERE Name = ?', 'B');
    const drill = addItem(file, 'C', { type: REUSABLE, quantity: 0 });
    checkout(file, drill, '2025-01-01 00:00:00', { quantity: 2_147_483_647 });
    checkout(file, drill, '2025-01-02 00:00:00', { quantity: 2_147_483_647 });
    await assert.rejects(summary(file), /overflow/);
});

test('the items are summed by Name and then Id, as .NET summed them, so the running sum fails as it did there', async (t) => {
    const file = signinDb(t);
    // Id order would give 2147483647 - 1 + 1; Name order (A, B, C) goes past the int range first
    addItem(file, 'A', { quantity: 2_147_483_647 });
    addItem(file, 'C', { quantity: -1 });
    addItem(file, 'B', { quantity: 1 });
    await assert.rejects(summary(file), /overflow/);
    // and the mirror: Id order would fail (A, then C), Name order (A, B, C) stays in the range
    sql(file, 'UPDATE InventoryItems SET Quantity = CASE Name WHEN \'C\' THEN 1 ELSE -1 END WHERE Name IN (\'B\', \'C\')');
    assert.equal((await summary(file)).totalQuantity, 2_147_483_647);
});

test('every item is read, also past the first page of 1,000', async (t) => {
    const file = signinDb(t);
    sql(file, `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 2500)
        INSERT INTO InventoryItems (Name, Quantity, LocationRequired, MinimumQuantity, IsPublic, IsMetadataMatched, CreatedAt, UpdatedAt,
        CreatedByUserId, ItemType) SELECT 'item ' || i, 1, 0, CASE WHEN i % 1000 = 0 THEN 1 ELSE 0 END, 0, 0, '2026-01-01', '2026-01-01', 1, 0 FROM n`);
    const s = await summary(file);
    assert.deepEqual([s.totalItems, s.totalQuantity, s.lowStock.map((r) => r.name)], [2500, 2500, ['item 1000', 'item 2000']]);
});
