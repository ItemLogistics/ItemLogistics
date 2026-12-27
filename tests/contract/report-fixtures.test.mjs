// The rows of the write areas of the reports (lib/report-fixtures.mjs, writes/reports-zones.mjs): what has to hold on every
// day a run may start on. Needs no server: node --test tests/contract/*.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { CSV_CELLS, EXPIRES_IN, JOB, R, TABLES, addDays, addMonths, dayEndsWithin, jobClash, reportRows, siteToday } from './lib/report-fixtures.mjs';
import { ZONES, zoneRows } from './writes/reports-zones.mjs';

test('siteToday: the day in Berlin, which is ahead of UTC before midnight, in winter and in summer', () => {
    for (const [at, day] of [['2026-12-22T23:30:00Z', '2026-12-23'], ['2026-12-22T22:30:00Z', '2026-12-22'], ['2026-07-22T22:30:00Z', '2026-07-23'],
        ['2026-07-22T21:30:00Z', '2026-07-22'], ['2026-12-31T23:00:00Z', '2027-01-01']])
        assert.equal(siteToday(new Date(at)), day, at);
    assert.equal(siteToday(new Date('2026-12-22T23:30:00Z'), 'UTC'), '2026-12-22');
});

test('dayEndsWithin: up to midnight in Berlin, in winter, in summer and on the days the clock changes; not at midnight in UTC', () => {
    for (const [at, soon] of [['2026-12-22T22:49:59Z', false], ['2026-12-22T22:50:00Z', true], ['2026-12-22T22:59:59Z', true], ['2026-12-22T23:00:00Z', false],
        ['2026-12-22T23:55:00Z', false], ['2026-07-22T21:55:00Z', true], ['2026-07-22T22:00:00Z', false], ['2026-10-25T21:55:00Z', false], ['2026-10-25T22:55:00Z', true],
        ['2027-03-28T21:55:00Z', true]])
        assert.equal(dayEndsWithin(10 * 60e3, new Date(at)), soon, at);
});

test('addDays and addMonths: over a year, a leap day and the end of a shorter month', () => {
    assert.deepEqual([addDays('2026-12-22', 10), addDays('2028-03-01', -1), addDays('2026-03-29', 1)], ['2027-01-01', '2028-02-29', '2026-03-30']);
    assert.deepEqual([addMonths('2026-03-31', -1), addMonths('2026-12-02', -12), addMonths('2028-02-29', -12), addMonths('2026-11-30', 3)],
        ['2026-02-28', '2025-12-02', '2027-02-28', '2027-02-28']);
});

// Days a run may start on: before and after midnight in UTC and in Berlin, winter and summer, a leap day
const NOW = ['2026-12-22T10:00:00Z', '2026-12-22T23:30:00Z', '2026-12-23T00:30:00Z', '2027-01-01T00:00:00Z', '2027-07-01T22:30:00Z', '2028-02-29T12:00:00Z'];

test('reportRows: the same rows and ids on every day, only the relative dates move', () => {
    const [first, ...others] = NOW.map(at => reportRows({ now: new Date(at) }));
    // The places in the rows that follow the clock
    const moving = new Set(['ExpiryDate', 'CheckedOutAt', 'CheckedInAt', 'LastMaintainedDate']);
    for (const { rows, ids } of others) {
        assert.deepEqual(ids, first.ids);
        assert.deepEqual(ids, R);
        for (const table of TABLES) {
            assert.equal(rows[table].length, first.rows[table].length, table);
            rows[table].forEach((row, i) => {
                assert.deepEqual(Object.keys(row), Object.keys(first.rows[table][i]), table);
                for (const [name, value] of Object.entries(row))
                    if (value !== first.rows[table][i][name]) assert.ok(moving.has(name), `${table}.${name}: ${value}`);
            });
        }
    }
});

test('reportRows: the relative dates keep their distance from today in Berlin, and nothing else has a date of the run', () => {
    const DAY = 86400e3;
    for (const at of NOW) {
        const now = new Date(at), today = siteToday(now), { rows, ids } = reportRows({ now });
        const expiry = id => rows.InventoryItems.find(r => r.Id === id).ExpiryDate;
        for (const n of EXPIRES_IN) assert.equal((Date.parse(expiry(ids.item[`expires${n}`])) - Date.parse(today)) / DAY, n, `${at}: expires in ${n}`);
        assert.equal(rows.InventoryItems.filter(r => r.ExpiryDate?.startsWith('2025-')).length, 12, 'the twelve months are the only rows of 2025');
        const daysOut = rows.CheckoutRecords.filter(r => !r.CheckedInAt && !r.IsLost)
            .map(r => Math.floor((now - Date.parse(`${r.CheckedOutAt.replace(' ', 'T')}Z`)) / DAY));
        assert.deepEqual(daysOut, [3, 4, 10, 2], `${at}: days out, an hour past the full day`);
    }
});

test('no two rows of the activity log share their time, those of the zones included', () => {
    const times = [...reportRows().rows.ActivityLogs, ...zoneRows().ActivityLogs].map(r => r.Timestamp);
    assert.deepEqual(times.filter((t, i) => times.indexOf(t) !== i), []);
});

test('the activity log: a period that only starts or only ends shows no row of the run', () => {
    const days = reportRows().rows.ActivityLogs.map(r => r.Timestamp.slice(0, 10));
    assert.equal(days.filter(day => day >= '2099-06-01').length, 3, 'from=2099-06-01');
    assert.equal(days.filter(day => day >= '2099-06-02').length, 1, 'from=2099-06-02');
    assert.deepEqual(days.filter(day => day < '2099-01-01' && day > '2026-11-01'), []);
});

test('jobClash: no job number is part of another one', () => {
    assert.equal(jobClash(Object.values(JOB)), null);
    assert.deepEqual(jobClash(['Q-7', 'Q-77']), ['q-7', 'q-77']);
    assert.deepEqual(jobClash(['Q-77'], ['xq-77x']), ['q-77', 'xq-77x']);
    assert.equal(jobClash(['Q-77', 'q-77'], ['J-1']), null, 'the same number in another case');
    assert.equal(jobClash(['Q-77'], ['J-1', 'J-10']), null, 'two of the seed alone');
});

test('CSV_CELLS holds each kind of cell a file quotes, guards or leaves alone', () => {
    assert.equal(new Set(CSV_CELLS).size, CSV_CELLS.length);
    for (const sign of ['=', '+', '-', '@', '\t', '\r', '\n', '＝']) assert.ok(CSV_CELLS.some(c => c.startsWith(sign)), JSON.stringify(sign));
    for (const sign of [',', ';', '"', '\n', '\r']) assert.ok(CSV_CELLS.some(c => c.indexOf(sign) > 0), JSON.stringify(sign));
});

test('ZONES: each day lies between its first midnight and the next one', () => {
    for (const { name, id, days } of ZONES) {
        const day = new Intl.DateTimeFormat('en-CA', { timeZone: id || 'UTC', year: 'numeric', month: '2-digit', day: '2-digit' });
        for (const [date, midnights] of Object.entries(days)) {
            const [from, to] = midnights.map(m => Date.parse(`${m.replace(' ', 'T')}Z`));
            const at = `${name} ${date}`;
            assert.equal(day.format(from), date, `${at}: starts`);
            assert.equal(day.format(from - 1000), addDays(date, -1), `${at}: the day before ends`);
            assert.equal(day.format(to), addDays(date, 1), `${at}: the next day starts`);
            assert.equal(day.format(to - 1000), date, `${at}: ends`);
        }
    }
    assert.equal(zoneRows().ActivityLogs.length, 4 * ZONES.flatMap(z => Object.keys(z.days)).length);
});
