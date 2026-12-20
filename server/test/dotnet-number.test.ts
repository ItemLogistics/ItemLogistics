// int.TryParse and System.Text.Json's double text ported (src/lib/dotnet-number.ts), with the answers of .NET 11.
import assert from 'node:assert/strict';
import test from 'node:test';
import { dotnetDouble, tryParseInt } from '../src/lib/dotnet-number.ts';

test('a double as System.Text.Json writes it', () => {
    const cases: [number, string][] = [
        [1e-5, '1E-05'], [0.0001, '0.0001'], [1e15, '1000000000000000'], [999999999999999.9, '999999999999999.9'], [-0, '-0'],
        [0.1 + 0.2, '0.30000000000000004'], [1e14, '100000000000000'], [1e16, '10000000000000000'], [1e17, '1E+17'],
        [1.5e17, '1.5E+17'], [12345678901234567, '12345678901234568'], [99999999999999990, '99999999999999980'],
        [123456789012345680, '1.2345678901234568E+17'], [1e21, '1E+21'], [2.5e15, '2500000000000000'], [1.5e-7, '1.5E-07'],
        [5e-324, '5E-324'], [Number.MAX_VALUE, '1.7976931348623157E+308'], [12345.678, '12345.678'], [0.00012345, '0.00012345'],
        [1.25e-5, '1.25E-05'], [100, '100'], [0, '0'], [1, '1'], [0.5, '0.5'], [-1e-5, '-1E-05'], [-1e17, '-1E+17'],
        [1 / 3, '0.3333333333333333'], [4.35, '4.35'], [1e300, '1E+300'],
    ];
    for (const [value, want] of cases) assert.equal(dotnetDouble(value), want, String(value));
    assert.throws(() => dotnetDouble(Number.NaN), RangeError);
    assert.throws(() => dotnetDouble(Number.POSITIVE_INFINITY), RangeError);
});

test('int.TryParse with NumberStyles.Integer', () => {
    const cases: [string | null, number | null][] = [
        [' 30 ', 30], ['+30', 30], ['30.0', null], ['٣٠', null], ['2147483648', null], ['-2147483648', -2147483648],
        ['2147483647', 2147483647], ['\t7\n', 7], ['- 5', null], ['0x10', null], ['', null], ['  ', null], ['1_0', null],
        ['007', 7], ['30\0', 30], [' 30', null], ['−5', null], ['1e2', null], ['+-1', null], ['--1', null], [null, null],
        ['-0', 0], ['00000000000000000000042', 42],
    ];
    for (const [text, want] of cases) assert.equal(tryParseInt(text), want, JSON.stringify(text));
    assert.ok(Object.is(tryParseInt('-0'), 0));
});
