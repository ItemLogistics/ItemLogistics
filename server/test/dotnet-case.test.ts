// .NET's casing and escaping ported (src/lib/dotnet-case.ts): the searches of the 7c records recomputed from the
// fixture names (tests/contract/lib/api-fixtures.mjs, tests/contract/expected/writes-reads.json), and the characters
// where JavaScript's own mapping differs from .NET's, with the answers of .NET 11.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
    containsIgnoreCase, equalsIgnoreCase, escapeDataString, isBlank, lowerChar, toLowerNet, trimEnds, trimNet, upperChar, upperOrdinal,
} from '../src/lib/dotnet-case.ts';
import { tryParseInt } from '../src/lib/dotnet-number.ts';
import { computing } from './helpers.ts';

const records = JSON.parse(readFileSync(new URL('../../tests/contract/expected/writes-reads.json', import.meta.url), 'utf8'));
const fixtures = await import(new URL('../../tests/contract/lib/api-fixtures.mjs', import.meta.url).href);
const NAMES = fixtures.NAMES as string[];
const names = (key: string): string[] => {
    const body = records[key].answer.body as { name: string }[] | { items: { name: string }[] };
    return (Array.isArray(body) ? body : body.items).map((i) => i.name);
};
const sorted = (list: string[]): string[] => [...list].sort();

test('the term of /api/v1/consumables matches as OrdinalIgnoreCase does (7c records)', () => {
    // [record, q]: ListAsync trims q and keeps the names that contain it
    const cases: [string, string][] = [
        ['v1-list-q-case', 'APPLE'], ['v1-list-q-sharp-s', 'strasse'], ['v1-list-q-dotless-i', 'ILIK'],
        ['v1-list-q-dotted-i', 'izmir'], ['v1-list-q-kelvin', 'kelvin'], ['v1-list-q-digits', 'bolts'],
    ];
    for (const [key, q] of cases) {
        const term = trimNet(q);
        const want = names(`${key}|apikey|en`).filter((n) => NAMES.includes(n));
        assert.deepEqual(sorted(NAMES.filter((n) => containsIgnoreCase(n, term))), sorted(want), key);
    }
    assert.equal(isBlank('  '), true);
});

test('the vendor search lowers the term as .NET does and the column as SQLite does (7c records)', () => {
    // VendorRepository: query.ToLower(), and the column through SQLite's lower(), which changes A-Z only
    const sqliteLower = (text: string): string => text.replace(/[A-Z]/g, (c) => c.toLowerCase());
    for (const [key, q] of [['vendor-search-case', 'APPLE'], ['vendor-search-umlaut', 'äpfel']] as const) {
        const want = names(`${key}|manager|en`);
        assert.deepEqual(sorted(NAMES.filter((n) => sqliteLower(n).includes(toLowerNet(q)))), sorted(want), key);
    }
});

test('the characters where .NET and JavaScript differ', () => {
    // OrdinalIgnoreCase: ı and ſ have no upper case, the Kelvin sign and ß stay, µ meets Μ, the Greek ypogegrammeni
    // letters meet their prosgegrammeni forms
    assert.equal(equalsIgnoreCase('ılık', 'ILIK'), false);
    assert.equal(equalsIgnoreCase('ſ', 'S'), false);
    assert.equal(equalsIgnoreCase('Kelvin', 'kelvin'), false);
    assert.equal(equalsIgnoreCase('straße', 'STRASSE'), false);
    assert.equal(equalsIgnoreCase('straße', 'STRAßE'), true);
    assert.equal(equalsIgnoreCase('µ', 'Μ'), true);
    assert.equal(equalsIgnoreCase('ᾀ', 'ᾈ'), true);
    assert.equal(equalsIgnoreCase('ᾳ', 'ᾼ'), true);
    assert.equal(equalsIgnoreCase('İzmir', 'izmir'), false);
    assert.equal(equalsIgnoreCase('Äpfel', 'äPFEL'), true);
    assert.deepEqual([upperChar(0x131), upperChar(0x17f), upperChar(0x1ff3), upperChar(0xdf)], [0x131, 0x17f, 0x1ffc, 0xdf]);
    // Astral letters meet as characters: Deseret and Adlam
    assert.equal(equalsIgnoreCase('\u{10428}', '\u{10400}'), true);
    assert.equal(containsIgnoreCase('x\u{10428}y', '\u{10400}'), true);
    assert.equal(equalsIgnoreCase('\u{16EBB}', '\u{16EA0}'), false);
    // ToLower in the invariant culture: İ stays, the Kelvin sign becomes k, ẞ becomes ß
    assert.equal(toLowerNet('İzmir K ẞ ABC Ä'), 'İzmir k ß abc ä');
    assert.equal(lowerChar(0x10400), 0x10428);
    assert.equal(upperOrdinal('a\ud800b'), 'A\ud800B');
    assert.equal(containsIgnoreCase('anything', ''), true);
});

test('Uri.EscapeDataString', () => {
    const cases: [string, string][] = [
        ['a b', 'a%20b'], ["!'()*", '%21%27%28%29%2A'], ['ä€', '%C3%A4%E2%82%AC'], ['a/b?c&d=e#f', 'a%2Fb%3Fc%26d%3De%23f'],
        ['~-_.', '~-_.'], ['\ud800x', '%EF%BF%BDx'], ['.', '.'], ['..', '..'], ['\u{1D11E}', '%F0%9D%84%9E'],
    ];
    for (const [text, want] of cases) assert.equal(escapeDataString(text), want, text);
});

test('trimming takes white space from both ends only, and long text takes no longer than its length', () => {
    for (const [text, want] of [['', ''], [' \u3000\t', ''], ['\x85a b\xa0', 'a b'], ['\ufeffa ', '\ufeffa'], [' \0a\0 ', '\0a\0']] as const) {
        assert.equal(trimNet(text), want, JSON.stringify(text));
    }
    assert.equal(trimEnds(' \0true\0 ', /[ \0]/), 'true');
    const gap = ' '.repeat(1_000_000), took = computing();
    assert.equal(trimNet(` a${gap}b `), `a${gap}b`);
    assert.equal(tryParseInt(`${'\0'.repeat(1_000_000)}1`), null);
    // a few milliseconds; with a time that grows with the square of the length this would be many minutes
    assert.ok(took() < 5000);
});
