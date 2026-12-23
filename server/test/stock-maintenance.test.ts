// The maintenance of an item (src/modules/maintenance/maintenance.ts, #65 step 10e): the schedule, pieces out and back, "today" in the
// site's time zone, and what a refusal leaves behind: nothing.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { maintenanceStatus, saveSchedule, sendOut, takeBack, type Schedule, type SendOut } from '../src/modules/maintenance/maintenance.ts';
import { checkOut } from '../src/stock/records.ts';
import { add } from './stock-read-helpers.ts';
import { NOW, setting } from './step7-helpers.ts';
import { NOW_TEXT, refusal, rows, sql, stock } from './stock-helpers.ts';

const AT = '2026-12-15T12:00:00.000Z';

function fixture(t: { after(fn: () => void): void }) {
    const s = stock(t);
    const pump = s.reusable('Pump', 5);
    add(s.file, 'Vendors', { Id: 4, Name: 'Service Co', CreatedAt: NOW_TEXT, UpdatedAt: NOW_TEXT });
    setting(s.file, 'general.timezone', 'UTC');
    return {
        ...s, pump,
        plan: (more: Partial<Schedule> = {}) => s.book((c) => saveSchedule(c, { itemId: pump, last: '2026-06-15', intervalValue: 6, intervalUnit: 1, notes: null, ...more })),
        out: (more: Partial<SendOut> = {}) => s.book((c) => sendOut(c, { itemId: pump, quantity: 1, vendorId: null, notes: null, ...more })),
        back: (notes: string | null = null, now = NOW) => s.book((c) => takeBack(c, pump, notes), { now }),
        status: (now = NOW, item = pump) => s.access.read((d) => maintenanceStatus(d, item, now)) as { schedule: Record<string, unknown> | null; openVisit: Record<string, unknown> | null },
        away: () => Number(s.item(pump)['OutForMaintenanceCount']),
        schedules: () => rows(s.file, 'SELECT * FROM MaintenanceSchedules').map((r) => ({ ...r })),
        visits: () => rows(s.file, 'SELECT * FROM MaintenanceVisits ORDER BY Id').map((r) => ({ ...r })),
    };
}

test('the schedule: added, then changed; an interval below 0 is none and an unknown unit months', async (t) => {
    const f = fixture(t);
    assert.deepEqual(f.status(), { inventoryItemId: f.pump, schedule: null, openVisit: null });
    await f.plan({ notes: ' Oil  ' });
    assert.deepEqual(f.schedules(), [{ Id: 1, InventoryItemId: f.pump, LastMaintainedDate: '2026-06-15', IntervalValue: 6, IntervalUnit: 1, Notes: 'Oil', UpdatedAt: NOW_TEXT }]);
    assert.deepEqual(f.status().schedule, { inventoryItemId: f.pump, lastMaintainedDate: '2026-06-15', intervalValue: 6, intervalUnit: 1, notes: 'Oil',
        nextDueDate: '2026-12-15', isOverdue: false });
    await f.plan({ last: null, intervalValue: -4, intervalUnit: 7 });
    assert.deepEqual(f.schedules(), [{ Id: 1, InventoryItemId: f.pump, LastMaintainedDate: null, IntervalValue: 0, IntervalUnit: 1, Notes: null, UpdatedAt: NOW_TEXT }]);
    assert.deepEqual([f.status().schedule!['nextDueDate'], f.status().schedule!['isOverdue']], [null, false]);
    await f.plan({ intervalUnit: 2, intervalValue: 1 });
    assert.equal(f.status().schedule!['nextDueDate'], '2027-06-15');
    assert.deepEqual(f.logs().map((l) => [l['Action'], l['EntityId'], l['Details']]), Array(3).fill(['MaintenanceSchedule', f.pump, "Updated maintenance schedule for 'Pump'"]));
    assert.deepEqual(f.messages(), []);
    assert.equal(await refusal(f.plan({ itemId: 999 })), 'Item not found.');
});

test('overdue from the day after, in the time zone of the site', async (t) => {
    const f = fixture(t);
    await f.plan(); // due on 15 December
    const late = Date.parse('2026-12-15T23:30:00Z'), early = Date.parse('2026-12-16T00:30:00Z');
    for (const [zone, now, overdue] of [['UTC', late, false], ['UTC', early, true], ['Europe/Berlin', late, true], ['America/New_York', early, false]] as const) {
        setting(f.file, 'general.timezone', zone);
        assert.equal(f.status(now).schedule!['isOverdue'], overdue, zone);
    }
});

test('pieces go out to a vendor and come back: the count, the visit, the next date, the messages', async (t) => {
    const f = fixture(t);
    await f.plan();
    await f.out({ quantity: 2, vendorId: 4, notes: ' Seal ' });
    assert.deepEqual([f.away(), f.item(f.pump)['UpdatedAt']], [2, NOW_TEXT]);
    assert.deepEqual(f.status().openVisit, { id: 1, inventoryItemId: f.pump, quantity: 2, vendorId: 4, vendorName: 'Service Co', outForMaintenanceAt: AT,
        returnedAt: null, notes: 'Seal', isOut: true });
    // Away means not on the shelf
    assert.equal(await refusal(f.book((c) => checkOut(c, { itemId: f.pump, checkedOutBy: 'Sam', quantity: 4, notes: null }))), 'Only 3 available. Cannot check out 4.');
    setting(f.file, 'general.timezone', 'Pacific/Auckland');
    await f.back('  ');
    assert.deepEqual([f.away(), f.status().openVisit, f.visits()[0]!['ReturnedAt'], f.visits()[0]!['Notes']], [0, null, NOW_TEXT, 'Seal']);
    assert.deepEqual([f.schedules()[0]!['LastMaintainedDate'], f.schedules()[0]!['IntervalValue']], ['2026-12-16', 6], 'there it is the next day');
    assert.deepEqual(f.logs().slice(1).map((l) => [l['Action'], l['Details']]),
        [['MaintenanceOut', "Sent 2x 'Pump' out for maintenance to 'Service Co'"], ['MaintenanceReturn', "Returned 2x 'Pump' from maintenance"]]);
    assert.deepEqual(f.messages(), [['event', 'maintenance.out', { item: { id: f.pump, name: 'Pump' }, actor: 'alex', quantity: 2, vendor: 'Service Co' }],
        ['event', 'maintenance.returned', { item: { id: f.pump, name: 'Pump' }, actor: 'alex', quantity: 2 }]]);
});

test('without a schedule the way back adds one without an interval; a vendor that is gone is none', async (t) => {
    const f = fixture(t);
    await f.out({ vendorId: 999 });
    assert.deepEqual([f.visits()[0]!['VendorId'], f.logs()[0]!['Details']], [null, "Sent 1x 'Pump' out for maintenance"]);
    await f.back(' New seals ');
    assert.equal(f.visits()[0]!['Notes'], 'New seals');
    assert.deepEqual(f.schedules(), [{ Id: 1, InventoryItemId: f.pump, LastMaintainedDate: '2026-12-15', IntervalValue: 0, IntervalUnit: 1, Notes: null, UpdatedAt: NOW_TEXT }]);
});

test('what is refused writes nothing', async (t) => {
    const f = fixture(t);
    const tape = f.consumable('Tape', 5);
    const before = f.everything();
    for (const quantity of [0, -3]) assert.equal(await refusal(f.out({ itemId: 999, quantity })), 'Quantity must be at least 1.');
    for (const [booking, text] of [[f.out({ itemId: 999 }), 'Item not found.'], [f.out({ itemId: tape }), 'Only reusable items can be sent out for maintenance.'],
        [f.out({ quantity: 6 }), 'Only 5 available. Cannot send out 6 for maintenance.'], [f.back(), 'This item is not currently out for maintenance.'],
        [f.book((c) => takeBack(c, 999, null)), 'Item not found.']] as const) assert.equal(await refusal(booking), text);
    assert.equal(f.everything(), before);
    // The log is written last, when the visit and the count are there
    sql(f.file, "CREATE TRIGGER Refuse BEFORE INSERT ON ActivityLogs BEGIN SELECT RAISE(ABORT, 'disk full'); END");
    assert.equal(await refusal(f.out()), 'disk full');
    assert.equal(f.everything(), before);
    sql(f.file, 'DROP TRIGGER Refuse');
    // Two at once: one visit at a time
    const both = await Promise.allSettled([f.out(), f.out()]);
    assert.deepEqual([both.filter((r) => r.status === 'fulfilled').length, f.visits().length, f.away()], [1, 1, 1]);
    const out = f.everything();
    assert.equal(await refusal(f.out()), 'This item is already out for maintenance.');
    sql(f.file, "CREATE TRIGGER Refuse BEFORE INSERT ON ActivityLogs BEGIN SELECT RAISE(ABORT, 'disk full'); END");
    assert.equal(await refusal(f.back()), 'disk full');
    assert.equal(f.everything(), out);
});

test('an item that became a consumable while it was out can still come back', async (t) => {
    const f = fixture(t);
    await f.out({ quantity: 2 });
    sql(f.file, 'UPDATE InventoryItems SET ItemType = 0 WHERE Id = ?', f.pump);
    await f.back();
    assert.deepEqual([f.visits()[0]!['ReturnedAt'], f.away()], [NOW_TEXT, 2], 'the count of a consumable is not touched');
});
