// lib/dotnet-enum.ts (#65 step 9): a choice read as Enum.TryParse and Enum.IsDefined read it; the answers were taken
// from .NET 11 for the enum CheckoutState (Out 0, Returned 1, Lost 2, WrittenOff 3, Used 4, All 5).
import assert from 'node:assert/strict';
import test from 'node:test';
import { reportChoice, tryParseEnum } from '../src/lib/dotnet-enum.ts';
import { CHECKOUT_STATES, JOB_LINES } from '../src/modules/reports/query.ts';
import { recordedPage } from './contract-records.ts';
import { LANGUAGES } from './report-helpers.ts';

test('a name in any case, a number or a list of names is the member .NET reads', () => {
    const cases: [string | null, string | null][] = [
        [null, null], ['', null], [' ', null], ['Lost', 'Lost'], ['lost', 'Lost'], [' lost ', 'Lost'], ['LOST', 'Lost'], ['\u00a0Lost\u00a0', 'Lost'],
        ['0', 'Out'], ['1', 'Returned'], ['+1', 'Returned'], ['-0', 'Out'], ['5', 'All'], ['1 ', 'Returned'], ['\t2', 'Lost'], ['2\0', 'Lost'],
        // Numbers of no member, and no numbers
        ['-1', null], ['6', null], ['99', null], ['99999999999', null], ['4294967297', null], ['1\u00a0', null], ['1.0', null], ['0x1', null], ['+', null], ['-', null],
        // A list is ORed
        ['Out,Returned', 'Returned'], ['Returned,Lost', 'WrittenOff'], ['Lost,Lost', 'Lost'], [' Out , Lost ', 'Lost'], ['Out,Used', 'Used'],
        ['Lost,', null], [',Lost', null], ['1,2', null], ['1,Lost', null], ['Lost,Used', null],
        ['Written off', null], ['WrittenOff', 'WrittenOff'], ['Lost\0', null], ['\u017fLost', null], ['Lo\u017ft', null],
    ];
    for (const [text, member] of cases) assert.equal(tryParseEnum(text, CHECKOUT_STATES, { ignoreCase: true }), member, JSON.stringify(text));
});

test('with the case kept only the exact name counts', () => {
    for (const [text, member] of [['Lost', 'Lost'], [' Lost ', 'Lost'], ['lost', null], ['LOST', null], ['1', 'Returned'], ['Out,Lost', 'Lost']] as const)
        assert.equal(tryParseEnum(text, CHECKOUT_STATES, { ignoreCase: false }), member, text);
});

test('a filter takes one member; a list and everything else give the fallback', () => {
    for (const text of ['Lost,Lost', 'Returned,Lost', 'Lost,', ',', 'nope', '', null, undefined, '7'])
        assert.equal(reportChoice(text, CHECKOUT_STATES, 'Out'), 'Out', String(text));
    assert.equal(reportChoice(' lost', CHECKOUT_STATES, 'Out'), 'Lost');
    assert.equal(reportChoice('5', CHECKOUT_STATES, 'Out'), 'All');
});

// The value of ?show= in each case of tests/contract/cases/reports-odd.mjs, and the choice the recorded page marks. All
// but the lists are records of the .NET app; there it added the names up, and the page falls back to its default.
const ODD: readonly (readonly [name: string, show: string, names: readonly string[], fallback: string])[] = [
    ...([['lower', 'out'], ['number', '2'], ['list', 'Out,Lost'], ['twice', 'Returned,Lost'], ['twice-empty', 'Out'], ['number-unknown', '99'], ['space', ' Out']] as const)
        .map(([name, show]) => [`checkout-show-${name}`, show, CHECKOUT_STATES, 'Out'] as const),
    ['jobs-show-list', 'Reusable,Out', JOB_LINES, 'All'],
];
for (const lang of LANGUAGES)
    test(`the choices are those the recorded pages mark (${lang})`, () => {
        for (const [name, show, names, fallback] of ODD) {
            const select = recordedPage('reports-odd', `${name}|admin|${lang}`).match(/<select [^\n]*name="show">\n(.*?)<\/select>/s)?.[1];
            const wanted = [...(select ?? '').matchAll(/<option selected="selected" value="(\w+)">/g)].map((m) => m[1]);
            assert.deepEqual([reportChoice(show, names, fallback)], wanted, name);
        }
    });
