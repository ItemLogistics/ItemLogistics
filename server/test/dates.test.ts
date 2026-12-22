// pages/dates.ts (#65 step 9): days as ShortDate and DayMonth write them and durations as DurationText writes them, in
// both languages. The month names are those .NET 11 gives for 2025-01-03 to 2025-12-03.
import assert from 'node:assert/strict';
import test from 'node:test';
import { dayMonth, durationText, shortDate } from '../src/pages/dates.ts';
import { contract, recordedPage, skip } from './contract-records.ts';
import { LANGUAGES, textsOf } from './report-helpers.ts';

const DAYS = Array.from({ length: 12 }, (_, i) => `2025-${String(i + 1).padStart(2, '0')}-03`);
const en = textsOf('en'), de = textsOf('de');

test('a day with its year', () => {
    assert.deepEqual(DAYS.map((d) => shortDate(en, d)), ['Jan 3, 2025', 'Feb 3, 2025', 'Mar 3, 2025', 'Apr 3, 2025', 'May 3, 2025', 'Jun 3, 2025', 'Jul 3, 2025',
        'Aug 3, 2025', 'Sep 3, 2025', 'Oct 3, 2025', 'Nov 3, 2025', 'Dec 3, 2025']);
    assert.deepEqual(DAYS.map((d) => shortDate(de, d)), ['3. Jan. 2025', '3. Feb. 2025', '3. März 2025', '3. Apr. 2025', '3. Mai 2025', '3. Juni 2025', '3. Juli 2025',
        '3. Aug. 2025', '3. Sept. 2025', '3. Okt. 2025', '3. Nov. 2025', '3. Dez. 2025']);
});

test('a day without its year', () => {
    assert.deepEqual(DAYS.map((d) => dayMonth(en, d)), ['Jan 3', 'Feb 3', 'Mar 3', 'Apr 3', 'May 3', 'Jun 3', 'Jul 3', 'Aug 3', 'Sep 3', 'Oct 3', 'Nov 3', 'Dec 3']);
    assert.deepEqual(DAYS.map((d) => dayMonth(de, d)), ['3. Jan.', '3. Feb.', '3. März', '3. Apr.', '3. Mai', '3. Juni', '3. Juli', '3. Aug.', '3. Sept.', '3. Okt.', '3. Nov.', '3. Dez.']);
    assert.equal(shortDate(de, '0099-12-31'), '31. Dez. 0099');
    assert.throws(() => shortDate(en, '2025-13-01'), RangeError);
});

// The one record that keeps the names of the months: the items that expired in 2025, one in each month
for (const lang of LANGUAGES)
    test(`the days are the recorded ones of the .NET app (${lang})`, { skip }, async () => {
        const { reportRows } = await contract('lib/report-fixtures.mjs');
        const items = reportRows().rows.InventoryItems as { ExpiryDate?: string }[];
        const days = items.flatMap(({ ExpiryDate: day }) => (day?.startsWith('2025-') ? [day] : [])).sort();
        const page = recordedPage('writes-reports-data', `rd-expiry-months-admin-${lang}|admin|${lang}`);
        const wanted = [...page.matchAll(/^"(.*)<2025>"$/gm)].map((m) => `${m[1]!}2025`);
        assert.equal(wanted.length, 12);
        assert.deepEqual(days.map((d) => shortDate(textsOf(lang), d)), wanted);
        assert.deepEqual(days.map((d) => dayMonth(textsOf(lang), d)), wanted.map((d) => d.replace(/,? 2025$/, '')));
    });

const MINUTE = 60_000;
test('a duration reads in its two largest units', () => {
    const cases: [number, string, string][] = [
        [5, '5m', '5 Min.'], [200, '3h 20m', '3 Std. 20 Min.'], [3060, '2d 3h', '2 T. 3 Std.'],
        [0, '0m', '0 Min.'], [59, '59m', '59 Min.'], [60, '1h 0m', '1 Std. 0 Min.'], [1439, '23h 59m', '23 Std. 59 Min.'], [1440, '1d 0h', '1 T. 0 Std.'],
        // A checkout stamped after the clock of the report
        [-5, '0m', '0 Min.'], [-3060, '0m', '0 Min.'],
    ];
    for (const [minutes, english, german] of cases) {
        assert.equal(durationText(en, minutes * MINUTE), english);
        assert.equal(durationText(de, minutes * MINUTE), german);
    }
    assert.equal(durationText(en, 24 * 60 * MINUTE - 1), '23h 59m');
});
