// lib/collate.ts (#65 step 9): texts in the order of the language, as .NET sorts them with the request's culture. The
// two long orders are .NET 11's (StringComparer.CurrentCulture and CurrentCultureIgnoreCase, the same in en and de).
import assert from 'node:assert/strict';
import test from 'node:test';
import { ascending, cultureCompare, cultureCompareIgnoreCase, descending, sortBy } from '../src/lib/collate.ts';
import { contract, recordedPage, skip } from './contract-records.ts';
import { LANGUAGES } from './report-helpers.ts';

const NAMES = ['Äpfel', 'apple', 'Apple', 'Zange', 'zange', 'äpfel', 'Bohrer 10', 'Bohrer 2', 'bohrer-3', '', '-x', '_x', 'ß', 'ss', 'Straße', 'Strasse',
    '10', '9', 'Ölkanne', 'Ofen', 'Bohrer', 'co-op', 'coop', 'a b', 'ab', '\ta', 'résumé', 'resume', 'A', 'a', 'b', 'B'];

for (const lang of ['en', 'de']) {
    test(`the names in the order of ${lang}`, () => {
        assert.deepEqual(sortBy(NAMES, cultureCompare(lang)), ['', '\ta', '_x', '-x', '10', '9', 'a', 'A', 'a b', 'ab', 'äpfel', 'Äpfel', 'apple', 'Apple', 'b', 'B',
            'Bohrer', 'Bohrer 10', 'Bohrer 2', 'bohrer-3', 'co-op', 'coop', 'Ofen', 'Ölkanne', 'resume', 'résumé', 'ss', 'ß', 'Strasse', 'Straße', 'zange', 'Zange']);
    });
    test(`the names in the order of ${lang}, ignoring case: equal ones keep their order`, () => {
        assert.deepEqual(sortBy(NAMES, cultureCompareIgnoreCase(lang)), ['', '\ta', '_x', '-x', '10', '9', 'A', 'a', 'a b', 'ab', 'Äpfel', 'äpfel', 'apple', 'Apple', 'b', 'B',
            'Bohrer', 'Bohrer 10', 'Bohrer 2', 'bohrer-3', 'co-op', 'coop', 'Ofen', 'Ölkanne', 'resume', 'résumé', 'ss', 'ß', 'Strasse', 'Straße', 'Zange', 'zange']);
        const compare = cultureCompareIgnoreCase(lang);
        assert.equal(compare('apple', 'Apple'), 0);
        assert.ok(compare('Äpfel', 'apple') < 0);
        assert.notEqual(compare('apfel', 'äpfel'), 0);
    });
    test(`null comes first in ${lang}`, () => {
        assert.deepEqual(sortBy(['b', null, 'a', '', null], cultureCompare(lang)), [null, null, '', 'a', 'b']);
    });
}

// The locations of the rows the records were taken with: the filter of Take Inventory lists them in the order of the
// language, the Barcode Sheet ignoring case, where equal ones keep the order of their Ids
for (const lang of LANGUAGES)
    test(`the locations are in the recorded order of the .NET app (${lang})`, { skip }, async () => {
        const { reportRows } = await contract('lib/report-fixtures.mjs');
        const names = (reportRows().rows.Locations as { Name: string }[]).map((l) => l.Name).filter((name) => /^\p{L}+$/u.test(name));
        assert.ok(names.length >= 7);
        const page = (tab: string): string => recordedPage('writes-reports-data', `rd-${tab}-admin-${lang}|admin|${lang}`);
        const found = (text: string, name: RegExp): string[] => [...text.matchAll(name)].map((m) => m[1]!).filter((n) => names.includes(n));
        const filter = page('inventory').match(/id="f-inv-location">.*?<\/select>/s)?.[0] ?? '';
        assert.deepEqual(sortBy([...names].reverse(), cultureCompare(lang)), found(filter, /<option value="(.+)">/g));
        assert.deepEqual(sortBy(names, cultureCompareIgnoreCase(lang)), found(page('barcodes-locations'), /<div class="barcode-name">\n"(.+)"/g));
    });

test('sortBy sorts a copy, by the first comparison that tells two rows apart', () => {
    const rows = [{ a: 1, b: 1n }, { a: 2, b: 5n }, { a: 1, b: 3n }];
    assert.deepEqual(sortBy(rows, (x, y) => ascending(x.a, y.a), (x, y) => descending(x.b, y.b)), [{ a: 1, b: 3n }, { a: 1, b: 1n }, { a: 2, b: 5n }]);
    assert.equal(rows[1]!.a, 2);
});
