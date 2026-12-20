// System.Decimal ported (src/lib/decimal.ts): the valuation of the 7c record recomputed digit for digit from its unit
// costs (tests/contract/expected/writes-reads.json, the number lexemes as .NET wrote them; the rows of
// tests/contract/lib/api-fixtures.mjs), and a table of edge cases whose answers were taken from .NET 11.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { Decimal, parseDecimal } from '../src/lib/decimal.ts';

const D = (text: string): Decimal => {
    const d = parseDecimal(text);
    if (d === null) throw new Error(`not a decimal: ${text}`);
    return d;
};
const ZERO = Decimal.fromInt(0);
const ONE = Decimal.fromInt(1);

interface Item {
    id: number;
    name: string;
    quantity: number;
    usefulLifeMonths: number | null;
    category: string;
}
const records = JSON.parse(readFileSync(new URL('../../tests/contract/expected/writes-reads.json', import.meta.url), 'utf8'));
const fixtures = await import(new URL('../../tests/contract/lib/api-fixtures.mjs', import.meta.url).href);

test('the valuation of the 7c record, recomputed from its unit costs', () => {
    const record = records['valuation|manager|en'];
    const body = record.answer.body as { byCategory: unknown[]; items: Item[] };
    const numbers = [...(record.numbers as string[])];
    const take = (): string => numbers.shift()!;
    const [totalValue, totalBookValue] = [take(), take()];
    take(); // itemsCosted
    const categories = body.byCategory.map(take);
    // [name, unit cost, months owned, useful life, ...] by item id; the type says which items depreciate
    const costs = new Map<number, { months: number | null; reusable: boolean }>(
        (fixtures.COSTS({}, 0, 0) as [string, string, number | null][]).map(([name, , months]) => [
            fixtures.A.item[name] as number, { months, reusable: fixtures.ITEMS[name][1] === fixtures.REUSABLE },
        ]),
    );
    const rows = body.items.map((item) => {
        const [id, quantity, unitCost, lineValue, bookValue] = [take(), take(), take(), take(), take()];
        if (item.usefulLifeMonths !== null) take();
        assert.deepEqual([Number(id), Number(quantity)], [item.id, item.quantity]);
        return { item, unitCost, lineValue, bookValue };
    });
    assert.deepEqual(numbers, []);

    let total = ZERO;
    let totalBook = ZERO;
    const byCategory = new Map<string, Decimal>();
    // .NET adds in the order of the items' ids
    for (const { item, unitCost, lineValue, bookValue } of [...rows].sort((a, b) => a.item.id - b.item.id)) {
        const line = D(unitCost).mul(Decimal.fromInt(item.quantity));
        assert.equal(line.toJson(), lineValue, `lineValue of ${item.name}`);
        let book = line;
        const cost = costs.get(item.id);
        if (cost?.reusable && cost.months !== null && item.usefulLifeMonths !== null && item.usefulLifeMonths > 0) {
            const remaining = ONE.sub(Decimal.fromInt(cost.months).div(Decimal.fromInt(item.usefulLifeMonths))).clamp(ZERO, ONE);
            book = line.mul(remaining);
        }
        assert.equal(book.toJson(), bookValue, `bookValue of ${item.name}`);
        total = total.add(line);
        totalBook = totalBook.add(book);
        byCategory.set(item.category, (byCategory.get(item.category) ?? ZERO).add(line));
    }
    assert.equal(total.toJson(), totalValue);
    assert.equal(totalBook.toJson(), totalBookValue);
    const sorted = [...byCategory.values()].sort((a, b) => b.compare(a)).map((d) => d.toJson());
    assert.deepEqual(sorted, categories);
});

// [left, operator, right, .NET's answer] (an Error: .NET threw)
const OPS: [string, '+' | '-' | '*' | '/', string, string | RangeError][] = [
    ['1', '/', '3', '0.3333333333333333333333333333'],
    ['6', '/', '13', '0.4615384615384615384615384615'],
    ['2', '/', '3', '0.6666666666666666666666666667'],
    ['1.0', '/', '4', '0.25'],
    ['1.00', '/', '4', '0.25'],
    ['6.00', '/', '3', '2.00'],
    ['10', '/', '4', '2.5'],
    ['0.0', '/', '7', '0.0'],
    ['0', '/', '0.5', '0'],
    ['1', '/', '0.3', '3.3333333333333333333333333333'],
    ['100', '/', '0.01', '10000'],
    ['2.5', '/', '0.5', '5'],
    ['3', '/', '0.25', '12'],
    ['0.5', '/', '1', '0.5'],
    ['79228162514264337593543950335', '/', '3', '26409387504754779197847983445'],
    ['79228162514264337593543950335', '/', '2', '39614081257132168796771975168'],
    ['2', '/', '79228162514264337593543950335', '0'],
    ['79228162514264337593543950335', '/', '0.1', new RangeError()],
    ['1', '/', '0', new RangeError()],
    ['79228162514264337593543950335', '*', '1.1', new RangeError()],
    ['0.0000000000000000000000000001', '*', '0.5', '0.0000000000000000000000000000'],
    ['0.0000000000000000000000000001', '*', '1.5', '0.0000000000000000000000000002'],
    ['0.0000000000000000000000000001', '*', '2.5', '0.0000000000000000000000000002'],
    ['0.0000000000000000000000000001', '*', '0.00000000000000000001', '0'],
    ['0.0000000000000000000000000001', '*', '0.000000000000000001', '0.0000000000000000000000000000'],
    ['0.9999999999999999999999999999', '*', '0.9999999999999999999999999999', '0.9999999999999999999999999998'],
    ['12345678901234567890.12345678', '*', '98765.4321', '1219326311248285321124828.5312'],
    ['0.1', '*', '3', '0.3'],
    ['2.50', '*', '0', '0.00'],
    ['-1', '*', '0', '0'],
    // A zero product of a mantissa wider than 32 bits has scale 0 (#65 step 7e, the bench valuation)
    ['93437449.112', '*', '0', '0'],
    ['0', '*', '-93437449.112', '0'],
    ['0.00', '*', '4294967296', '0'],
    ['0.00', '*', '4294967295', '0.00'],
    ['4294967296.0', '*', '0.0', '0'],
    ['0.000', '*', '0.0000', '0.0000000'],
    ['79228162514264337593543950.335', '+', '0.0000000000000000000000000001', '79228162514264337593543950.335'],
    ['1', '+', '0.0000000000000000000000000001', '1.0000000000000000000000000001'],
    ['10', '+', '0.0000000000000000000000000001', '10.000000000000000000000000000'],
    ['237684487542.7929', '+', '0.0016666666666666666666666667', '237684487542.79456666666666667'],
    ['-1', '+', '1', '0'],
    ['1', '-', '1', '0'],
];

test('arithmetic at the edges gives .NET\'s digits and scale', () => {
    for (const [a, op, b, want] of OPS) {
        const run = (): string => {
            const [x, y] = [D(a), D(b)];
            return (op === '+' ? x.add(y) : op === '-' ? x.sub(y) : op === '*' ? x.mul(y) : x.div(y)).toJson();
        };
        if (want instanceof RangeError) assert.throws(run, RangeError, `${a} ${op} ${b}`);
        else assert.equal(run(), want, `${a} ${op} ${b}`);
    }
    // 1 - 6/13 rounds the quotient first; 7.50 times it keeps 28 digits
    const rest = ONE.sub(D('6').div(D('13')));
    assert.equal(rest.toJson(), '0.5384615384615384615384615385');
    assert.equal(D('7.50').mul(rest).toJson(), '4.0384615384615384615384615388');
    // MaxValue - 0.5 + 0.5: the subtraction rounds to even
    assert.equal(D('79228162514264337593543950335').sub(D('0.5')).add(D('0.5')).toJson(), '79228162514264337593543950334');
});

test('parsing keeps the scale as written and rounds the 29th digit to even', () => {
    const cases: [string, string | null][] = [
        ['120.00', '120.00'], ['0.0', '0.0'], ['0', '0'], ['1e2', '100'], ['1.50e1', '15.0'], ['-0.00', '0.00'], ['-1.50', '-1.50'],
        ['1.2345678901234567890123456789012', '1.2345678901234567890123456789'],
        ['0.00000000000000000000000000005', '0.0000000000000000000000000000'],
        ['0.00000000000000000000000000015', '0.0000000000000000000000000002'],
        ['0.00000000000000000000000000025', '0.0000000000000000000000000002'],
        ['1e-30', '0.0000000000000000000000000000'],
        ['79228162514264337593543950335', '79228162514264337593543950335'],
        ['79228162514264337593543950336', null],
        ['79228162514264337593543950335.5', null],
        ['7922816251426433759354395033.55', '7922816251426433759354395034'],
        ['12345678901234567890123456789.5', '12345678901234567890123456790'],
        ['2.5000000000000000000000000000500', '2.5000000000000000000000000000'],
        ['.5', '0.5'], ['5.', '5'], ['+1.5', '1.5'], ['1e40', null], ['', null], ['0x10', null], ['NaN', null],
    ];
    for (const [text, want] of cases) assert.equal(parseDecimal(text)?.toJson() ?? null, want, text);
});

test('scale 28, the largest mantissa, 0 and 0.0', () => {
    const max = D('79228162514264337593543950335');
    assert.equal(max.mantissa, (1n << 96n) - 1n);
    assert.equal(Decimal.of(false, (1n << 96n) - 1n, 28).toJson(), '7.9228162514264337593543950335');
    assert.throws(() => Decimal.of(false, 1n << 96n, 0), RangeError);
    assert.throws(() => Decimal.of(false, 1n, 29), RangeError);
    assert.equal(D('0').compare(D('0.0')), 0);
    assert.deepEqual([D('0').toJson(), D('0.0').toJson(), D('0').toEf(), D('0.0').toEf()], ['0', '0.0', '0.0', '0.0']);
    assert.equal(D('240.00').compare(D('240')), 0);
    assert.equal(D('-0.5').clamp(ZERO, ONE).toJson(), '0');
    assert.equal(D('1.50').clamp(ZERO, ONE).toJson(), '1');
    assert.equal(D('0.50').clamp(ZERO, ONE).toJson(), '0.50');
});

test('the text EF stores', () => {
    const cases: [string, string][] = [
        ['1.25', '1.25'], ['3.750', '3.75'], ['0', '0.0'], ['0.000', '0.0'], ['120.00', '120.0'], ['-0.0', '0.0'], ['-1.50', '-1.5'],
        ['79228162514.2643', '79228162514.2643'], ['0.0000000000000000000000000001', '0.0000000000000000000000000001'],
        ['1e3', '1000.0'], ['100', '100.0'],
    ];
    for (const [text, want] of cases) assert.equal(D(text).toEf(), want, text);
});
