// lib/zone.ts (#65 step 9): the days of the site's time zone in UTC, as DayRange counts them. The four zones with a
// comment and the activity rows are the ones of the .NET app's test; every range was checked against .NET 11.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { activityLog } from '../src/activity/log.ts';
import { addDays, dayRange, daysBetween, efBound, efTicks, isZone, MAX_TICKS, MIN_TICKS, msToTicks, processZone, spanMs, startOfDayUtc, today, zoneOfDb,
    zoneReader } from '../src/lib/zone.ts';
import { at, reportDb } from './report-helpers.ts';

/** zone, day, its first instant, the first instant of the next day */
const WHOLE_DAYS: [string, string, string, string][] = [
    // The clocks go forward on this day in Berlin: it has 23 hours
    ['Europe/Berlin', '2026-03-29', '2026-03-28T23:00Z', '2026-03-29T22:00Z'],
    ['America/New_York', '2026-05-04', '2026-05-04T04:00Z', '2026-05-05T04:00Z'],
    // The clocks go forward at midnight: the day starts at 1:00
    ['America/Santiago', '2026-09-06', '2026-09-06T04:00Z', '2026-09-07T03:00Z'],
    // The clocks go back at 1:00: midnight happens twice
    ['Atlantic/Azores', '2026-10-25', '2026-10-25T00:00Z', '2026-10-26T01:00Z'],
];

const MORE_DAYS: [string, string, string, string][] = [
    ['UTC', '2026-05-04', '2026-05-04T00:00Z', '2026-05-05T00:00Z'],
    ['Asia/Kolkata', '2026-05-04', '2026-05-03T18:30Z', '2026-05-04T18:30Z'],
    ['Pacific/Chatham', '2026-04-05', '2026-04-04T10:15Z', '2026-04-05T11:15Z'],
    ['Pacific/Chatham', '2026-09-27', '2026-09-26T11:15Z', '2026-09-27T10:15Z'],
    ['Pacific/Kiritimati', '2026-01-01', '2025-12-31T10:00Z', '2026-01-01T10:00Z'],
    ['Europe/Berlin', '2026-10-25', '2026-10-24T22:00Z', '2026-10-25T23:00Z'],
    // Back at midnight to 23:00: the day before has 25 hours, this one starts once
    ['America/Santiago', '2026-04-05', '2026-04-05T04:00Z', '2026-04-06T04:00Z'],
    ['America/Santiago', '2026-04-04', '2026-04-04T03:00Z', '2026-04-05T04:00Z'],
    // Forward at midnight: a missing one
    ['Atlantic/Azores', '2026-03-29', '2026-03-29T01:00Z', '2026-03-30T00:00Z'],
    ['Asia/Beirut', '2021-03-28', '2021-03-27T22:00Z', '2021-03-28T21:00Z'],
    ['America/Havana', '2025-03-09', '2025-03-09T05:00Z', '2025-03-10T04:00Z'],
    // Back at 1:00: midnight twice
    ['America/Havana', '2025-11-02', '2025-11-02T04:00Z', '2025-11-03T05:00Z'],
    // Samoa left this day out when it changed the side of the date line: it starts and ends at the same instant
    ['Pacific/Apia', '2011-12-30', '2011-12-30T10:00Z', '2011-12-30T10:00Z'],
    // The id .NET gives for the Windows zone "UTC"
    ['Etc/UTC', '2026-05-04', '2026-05-04T00:00Z', '2026-05-05T00:00Z'],
];

for (const [zone, day, start, next] of [...WHOLE_DAYS, ...MORE_DAYS])
    test(`${day} in ${zone} starts at ${start} and ends a tick before ${next}`, () => {
        assert.equal(new Date(startOfDayUtc(zone, day)).toISOString(), new Date(start).toISOString());
        assert.deepEqual(dayRange(zone, day, day), { start: msToTicks(Date.parse(start)), end: msToTicks(Date.parse(next)) - 1n });
    });

for (const [zone, day, start, next] of WHOLE_DAYS)
    test(`the activity of ${day} is the whole day in ${zone}`, async (t) => {
        const seed = reportDb(t);
        const [first, end] = [Date.parse(start), Date.parse(next)];
        for (const time of [first - 1_000, first, end - 1_000, end]) seed.add('ActivityLogs', { Timestamp: at(time) });
        // The last tick of the day is in it
        seed.add('ActivityLogs', { Timestamp: efBound(msToTicks(end) - 1n) });
        const entries = await seed.read((db) => activityLog(db, { range: dayRange(zone, day, day), limit: null, hosted: false }));
        assert.deepEqual(entries.map((e) => e.timestamp), [`${at(end - 1_000)}.9999999`, at(end - 1_000), at(first)]);
    });

test('an open side reaches to the first and the last date .NET holds', () => {
    assert.deepEqual(dayRange('Europe/Berlin', null, null), { start: MIN_TICKS, end: MAX_TICKS });
    assert.equal(dayRange('Europe/Berlin', '2026-01-01', '9999-12-31').end, MAX_TICKS);
    assert.equal(efBound(dayRange('Europe/Berlin', null, '9999-12-30').end), '9999-12-30 22:59:59.9999999');
    assert.equal(efBound(dayRange('America/New_York', null, '9999-12-30').end), '9999-12-31 04:59:59.9999999');
    // Local midnight of the first day is before the first instant in Berlin: it counts from there
    assert.equal(dayRange('Europe/Berlin', '0001-01-01', null).start, MIN_TICKS);
    assert.equal(efBound(MIN_TICKS), '0001-01-01 00:00:00');
    assert.equal(efBound(MAX_TICKS), '9999-12-31 23:59:59.9999999');
});

test('a bound is written as EF writes a date, and a stored date is read to the tick', () => {
    for (const text of ['2026-03-28 23:00:00', '2026-03-29 21:59:59.9999999', '2026-03-29 21:59:59.5', '2026-03-29 21:59:59.0000001', '1969-12-31 23:59:59.1230001'])
        assert.equal(efBound(efTicks(text)), text);
    assert.equal(efTicks('2026-03-28 23:00:00'), 639103356000000000n);
    assert.equal(efTicks('2026-03-28T23:00:00.1234567Z') - efTicks('2026-03-28 23:00:00'), 1_234_567n);
    assert.equal(spanMs(efTicks('2026-03-28 23:00:01') - efTicks('2026-03-28 23:00:00.0000001')), 999);
});

test('today is the date in the zone', () => {
    const now = Date.UTC(2026, 11, 31, 23, 30);
    assert.equal(today('UTC', now), '2026-12-31');
    assert.equal(today('Europe/Berlin', now), '2027-01-01');
    assert.equal(today('America/New_York', now), '2026-12-31');
    assert.equal(today('Pacific/Kiritimati', Date.UTC(2026, 1, 28, 10)), '2026-03-01');
});

test('days are counted without a zone', () => {
    assert.equal(addDays('2026-03-01', -30), '2026-01-30');
    assert.equal(addDays('2024-02-28', 1), '2024-02-29');
    assert.equal(daysBetween('2026-03-28', '2026-03-30'), 2);
    assert.equal(daysBetween('2026-03-30', '2026-03-28'), -2);
    assert.throws(() => addDays('soon', 1), RangeError);
});

test('a page takes the zone it is told; without one, or with one Intl does not know, the zone of the process, warned of once', () => {
    const warnings: Record<string, string>[] = [];
    const zoneOf = zoneReader((_, fields) => void warnings.push(fields));
    for (const zone of ['Europe/Berlin', 'UTC', 'Asia/Kolkata']) assert.equal(zoneOf({ zone }), zone);
    assert.deepEqual(warnings, []);
    for (const zone of ['W. Europe Standard Time', '', 'Local', '+05:30']) assert.equal(zoneOf({ zone }), processZone());
    assert.deepEqual(warnings, [{ zone: 'W. Europe Standard Time', used: processZone() }]);
});

test('without a page the stored zone counts when Intl knows it, else the zone of the process', async (t) => {
    const seed = reportDb(t);
    assert.equal(await seed.read(zoneOfDb), processZone());
    seed.add('AppSettings', { Key: 'general.timezone', Value: 'Pacific/Chatham' });
    assert.equal(await seed.read(zoneOfDb), 'Pacific/Chatham');
    for (const value of ["'W. Europe Standard Time'", "''", 'NULL']) {
        seed.run(`UPDATE AppSettings SET Value = ${value} WHERE Key = 'general.timezone'`);
        assert.equal(await seed.read(zoneOfDb), processZone(), value);
    }
});

test('the zone of the process is the one of TZ', () => {
    const file = new URL('../src/lib/zone.ts', import.meta.url).href;
    const { stdout } = spawnSync(process.execPath, ['--input-type=module', '-e', `import { processZone } from ${JSON.stringify(file)}; console.log(processZone());`],
        { env: { ...process.env, TZ: 'Pacific/Chatham' }, encoding: 'utf8' });
    assert.equal(stdout.trim(), 'Pacific/Chatham');
    assert.ok(isZone(processZone()));
});
