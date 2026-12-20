// The JSON writer against .NET's own answers (test/fixtures/stj-escapes.json, recorded from System.Text.Json).

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JsonNumber, jsonString, toJson, type Encoder } from '../src/lib/dotnet-json.ts';

interface Recorded {
    default: string;
    relaxed: string;
    sample: number[];
    sampleDefault: string;
    sampleRelaxed: string;
}
const recorded = JSON.parse(readFileSync(new URL('fixtures/stj-escapes.json', import.meta.url), 'utf8')) as Recorded;

function codePoints(ranges: string): Set<number> {
    const set = new Set<number>();
    for (const range of ranges.split(',')) {
        const [from, to = from] = range.split('-').map((h) => parseInt(h, 16));
        for (let c = from!; c <= to!; c++) set.add(c);
    }
    return set;
}

for (const encoder of ['default', 'relaxed'] as const satisfies readonly Encoder[]) {
    test(`the ${encoder} encoder escapes exactly the BMP characters .NET escapes`, () => {
        const escaped = codePoints(recorded[encoder]);
        const differences: string[] = [];
        for (let c = 0; c <= 0xffff; c++) {
            if (c >= 0xd800 && c <= 0xdfff) continue; // halves of astral characters, in the sample
            const char = String.fromCharCode(c);
            const mine = jsonString(char, encoder) !== `"${char}"`;
            if (mine !== escaped.has(c)) differences.push(c.toString(16));
        }
        assert.deepEqual(differences, []);
    });
}

test('both encoders write the sample text as .NET does', () => {
    const sample = String.fromCodePoint(...recorded.sample);
    assert.equal(jsonString(sample, 'default'), recorded.sampleDefault);
    assert.equal(jsonString(sample, 'relaxed'), recorded.sampleRelaxed);
});

test('objects keep their order, leave out undefined members and write null, numbers, booleans and arrays', () => {
    const value = { b: 'x', a: [1, true, null], skipped: undefined, c: { d: 'ü' } };
    assert.equal(toJson(value, 'relaxed'), '{"b":"x","a":[1,true,null],"c":{"d":"ü"}}');
    assert.equal(toJson(value, 'default'), '{"b":"x","a":[1,true,null],"c":{"d":"\\u00FC"}}');
    assert.equal(toJson([], 'default'), '[]');
    assert.equal(toJson({}, 'default'), '{}');
});

test('a JsonNumber is written as its own text, and only a JSON number is one', () => {
    assert.equal(toJson({ a: new JsonNumber('240.00'), b: [new JsonNumber('-0.5'), new JsonNumber('1E+30')] }, 'default'), '{"a":240.00,"b":[-0.5,1E+30]}');
    for (const bad of ['', '01', '1.', '.5', '+1', 'NaN', '1e', ' 1', '0x1', '1,5'])
        assert.throws(() => new JsonNumber(bad), RangeError, bad);
});
