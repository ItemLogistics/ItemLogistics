// When the next maintenance is due (#65 step 10b, stock/maintenance-due.ts): days, months and years, the last day of a
// shorter month, and when there is no date.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { nextDueDate } from '../src/stock/maintenance-due.ts';

const DAYS = 0, MONTHS = 1, YEARS = 2;

test('the last date plus the interval', () => {
    for (const [last, interval, unit, due] of [
        ['2026-12-31', 1, DAYS, '2027-01-01'],
        ['2028-02-28', 1, DAYS, '2028-02-29'],
        ['2026-03-01', 400, DAYS, '2027-04-05'],
        ['2026-03-15', 1, MONTHS, '2026-04-15'],
        ['2027-01-31', 1, MONTHS, '2027-02-28'],
        ['2028-01-31', 1, MONTHS, '2028-02-29'],
        ['2026-12-31', 2, MONTHS, '2027-02-28'],
        ['2026-05-31', 1, MONTHS, '2026-06-30'],
        ['2026-02-28', 1, MONTHS, '2026-03-28'],
        ['2026-11-30', 13, MONTHS, '2027-12-30'],
        ['2026-12-01', 12, MONTHS, '2027-12-01'],
        ['2028-02-29', 1, YEARS, '2029-02-28'],
        ['2028-02-29', 4, YEARS, '2032-02-29'],
        ['2026-07-04', 10, YEARS, '2036-07-04'],
        ['0001-01-01', 1, DAYS, '0001-01-02'],
        ['0050-01-31', 1, MONTHS, '0050-02-28'],
        ['9999-12-30', 1, DAYS, '9999-12-31'],
    ] as const) assert.equal(nextDueDate(last, interval, unit), due, `${last} + ${interval} of ${unit}`);
});

test('no date: none before, no interval, an unknown unit, or past the last date there is', () => {
    for (const [last, interval, unit] of [
        [null, 1, MONTHS], ['', 1, MONTHS], ['2026-03-01', 0, DAYS], ['2026-03-01', -1, YEARS], ['2026-03-01', 1, 3], ['2026-03-01', 1, -1],
        ['9999-12-31', 1, DAYS], ['9999-12-31', 1, MONTHS], ['2026-03-01', 9_000, YEARS],
        ['2026-03-01', 2_147_483_647, DAYS], ['2026-03-01', 2_147_483_647, MONTHS], ['2026-03-01', 2_147_483_647, YEARS],
    ] as const) assert.equal(nextDueDate(last, interval, unit), null, `${last} + ${interval} of ${unit}`);
});
