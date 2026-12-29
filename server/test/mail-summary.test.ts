// The mail summary (notify/mail-summary.ts, #13): its slots in several zones and across clock changes, the interval of
// a maintenance schedule, and what it reports.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addDays, currentSlot, localTime, summaryData, summaryStep, type SummaryData } from '../src/notify/mail-summary.ts';
import { nextDueDate } from '../src/stock/maintenance-due.ts';
import { openDb, type At } from './any-db.ts';
import { item } from './mail-helpers.ts';
import { notifyDb, sql } from './notify-helpers.ts';

const at = (iso: string): number => Date.parse(iso);

test('the slot is the last 07:00 in the zone, also across both clock changes', () => {
    const cases: [string, string | null, string][] = [
        ['2026-12-22T05:59:59Z', 'Europe/Berlin', 'daily 2026-12-21'], ['2026-12-22T06:00:00Z', 'Europe/Berlin', 'daily 2026-12-22'],
        ['2026-12-22T01:29:59Z', 'Asia/Kolkata', 'daily 2026-12-21'], ['2026-12-22T01:30:00Z', 'Asia/Kolkata', 'daily 2026-12-22'],
        ['2026-12-22T06:59:59Z', 'UTC', 'daily 2026-12-21'], ['2026-12-22T07:00:00Z', 'UTC', 'daily 2026-12-22'],
        // To summer time on 2026-03-29, to standard time on 2026-10-25
        ['2026-03-28T06:00:00Z', 'Europe/Berlin', 'daily 2026-03-28'], ['2026-03-29T04:59:59Z', 'Europe/Berlin', 'daily 2026-03-28'],
        ['2026-03-29T05:00:00Z', 'Europe/Berlin', 'daily 2026-03-29'], ['2026-10-25T05:59:59Z', 'Europe/Berlin', 'daily 2026-10-24'],
        ['2026-10-25T06:00:00Z', 'Europe/Berlin', 'daily 2026-10-25'],
        ['2027-01-01T03:00:00Z', 'UTC', 'daily 2026-12-31'],
    ];
    for (const [now, zone, slot] of cases) assert.equal(currentSlot('daily', at(now), zone), slot, `${now} ${zone}`);
    assert.equal(currentSlot('off', at('2026-12-22T06:00:00Z'), 'UTC'), 'off');
});

test('weekly: the last Monday 07:00', () => {
    const cases: [string, string][] = [['2026-12-21T06:59:59Z', '2026-12-14'], ['2026-12-21T07:00:00Z', '2026-12-21'], ['2026-12-22T12:00:00Z', '2026-12-21'],
        ['2026-12-27T23:59:59Z', '2026-12-21'], ['2026-12-28T06:59:59Z', '2026-12-21'], ['2027-01-04T07:00:00Z', '2027-01-04'], ['2027-01-03T12:00:00Z', '2026-12-28']];
    for (const [now, monday] of cases) assert.equal(currentSlot('weekly', at(now), 'UTC'), `weekly ${monday}`, now);
});

test('no zone, or one nobody knows: the zone of the process', () => {
    const own = Intl.DateTimeFormat().resolvedOptions().timeZone;
    for (const zone of [null, '', 'Nowhere/Land']) assert.deepEqual(localTime(at('2026-12-22T23:30:00Z'), zone), localTime(at('2026-12-22T23:30:00Z'), own));
    assert.deepEqual(localTime(at('2026-12-21T23:10:00Z'), 'Europe/Berlin'), { date: '2026-12-22', hour: 0 }, 'midnight is hour 0');
});

test('due only when a slot came after the last one handled; another mode starts anew', () => {
    const cases: [string | undefined, 'off' | 'daily' | 'weekly', string, string][] = [
        [undefined, 'daily', 'daily 2026-12-22', 'start'], [undefined, 'off', 'off', 'start'], ['off', 'off', 'off', 'nothing'], ['off', 'daily', 'daily 2026-12-22', 'start'],
        ['daily 2026-12-22', 'daily', 'daily 2026-12-22', 'nothing'], ['daily 2026-12-21', 'daily', 'daily 2026-12-22', 'due'],
        ['daily 2026-12-01', 'daily', 'daily 2026-12-22', 'due'], ['daily 2026-12-31', 'daily', 'daily 2027-01-01', 'due'],
        ['daily 2026-12-23', 'daily', 'daily 2026-12-22', 'nothing'], ['daily 2026-12-22', 'weekly', 'weekly 2026-12-21', 'start'],
        ['weekly 2026-12-14', 'weekly', 'weekly 2026-12-21', 'due'], ['weekly 2026-12-14', 'off', 'off', 'start'], ['soon', 'daily', 'daily 2026-12-22', 'start'],
    ];
    for (const [mark, mode, slot, step] of cases) assert.equal(summaryStep(mark, mode, slot), step, `${mark} -> ${slot}`);
});

test('the next maintenance: a shorter month ends at its last day', () => {
    const cases: [string, number, number, string | null][] = [['2026-01-31', 1, 1, '2026-02-28'], ['2028-01-31', 1, 1, '2028-02-29'], ['2026-08-31', 1, 1, '2026-09-30'],
        ['2026-12-31', 2, 1, '2027-02-28'], ['2028-02-29', 1, 2, '2029-02-28'], ['2026-11-30', 13, 1, '2027-12-30'], ['2026-12-22', 10, 0, '2027-01-01'],
        ['2026-12-22', 0, 0, null], ['2026-12-22', -1, 1, null], ['2026-12-22', 1, 7, null], ['2026-12-22', 9_000, 2, null], ['2026-12-22', 2_147_483_647, 0, null],
        ['not a date', 1, 0, null], ['2026-13-45', 1, 1, null]];
    for (const [last, value, unit, due] of cases) assert.equal(nextDueDate(last, value, unit), due, `${last} + ${value} (${unit})`);
    assert.equal(addDays('2026-03-01', -1), '2026-02-28');
});

async function collect(file: At, today: string, maintenance = true, software = false): Promise<SummaryData> {
    const db = openDb(file, { readOnly: true });
    try {
        return await summaryData(db, today, maintenance, software);
    } finally {
        db.close();
    }
}

test('what it reports: low stock by name, maintenance due within 14 days, expiry within 30 days of consumables in stock', async (t) => {
    const file = notifyDb(t);
    assert.deepEqual(await collect(file, '2026-12-22'), { low: [], maintenance: [], expired: [], expiring: [], software: [] });
    item(file, 1, 'Tape', { quantity: 5, minimum: 5 });
    item(file, 2, 'Bolts', { quantity: 0, minimum: 1 });
    item(file, 3, 'Plenty', { quantity: 6, minimum: 5 });
    item(file, 4, 'No minimum', { quantity: 0 });
    item(file, 5, 'Drill', { quantity: 1, minimum: 1, type: 1 });
    item(file, 10, 'Yesterday', { expiry: '2026-12-21' });
    item(file, 11, 'Today', { expiry: '2026-12-22' });
    item(file, 12, 'Day 30', { expiry: '2027-01-21' });
    item(file, 13, 'Day 31', { expiry: '2027-01-22' });
    item(file, 14, 'Used up', { expiry: '2026-12-21', quantity: 0 });
    item(file, 15, 'Broken date', { expiry: '2026-02-99' });
    for (const [id, type] of [[16, 1], [17, 2]] as const) for (const [more, expiry] of [[0, '2026-12-21'], [10, '2026-12-23']] as const)
        item(file, id + more, `No consumable ${id + more}`, { type, expiry });
    const schedule = (id: number, last: string | null, value: number, unit: number): void => sql(file, `INSERT INTO MaintenanceSchedules
        (InventoryItemId, LastMaintainedDate, IntervalValue, IntervalUnit, UpdatedAt) VALUES (?, ?, ?, ?, '2026-01-05 00:00:00')`, id, last, value, unit);
    schedule(1, '2026-01-31', 1, 1); // overdue since 28 February
    schedule(2, '2026-12-22', 14, 0);
    schedule(3, '2026-12-22', 15, 0);
    schedule(4, null, 1, 0);
    schedule(5, '2025-12-22', 1, 2);
    const data = await collect(file, '2026-12-22');
    assert.deepEqual(data.low, [{ name: 'Bolts', available: 0, minimum: 1 }, { name: 'Drill', available: 1, minimum: 1 }, { name: 'Tape', available: 5, minimum: 5 }]);
    assert.deepEqual(data.maintenance.map((m) => [m.name, m.date]), [['Tape', '2026-02-28'], ['Drill', '2026-12-22'], ['Bolts', '2027-01-05']]);
    assert.deepEqual([data.expired, data.expiring].map((list) => list.map((i) => i.name)), [['Yesterday'], ['Today', 'Day 30']]);
    assert.deepEqual((await collect(file, '2026-12-22', false)).maintenance, [], 'the maintenance module off');
});
