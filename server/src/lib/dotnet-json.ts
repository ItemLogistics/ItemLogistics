// JSON written byte for byte as the .NET app's System.Text.Json writes it, so an answer that moves from .NET to Node
// keeps its exact bytes. Two encoders are used there:
//
// - "default" (JsonSerializer without options): only printable ASCII stays as it is, and of that not " & ' + < > `
//   and the backslash. Everything else is written as \uXXXX with upper-case hex; astral characters as two of them.
// - "relaxed" (JavaScriptEncoder.UnsafeRelaxedJsonEscaping): " and \ get a backslash; control characters, U+007F to
//   U+00A0, the other spaces (Zs, Zl, Zp), U+FEFF, private use, unassigned and astral characters are written as \uXXXX.
//
// Both write \b \t \n \f \r in their short form. Checked against .NET 11 over every BMP code point (server/README.md).

export type Encoder = 'default' | 'relaxed';

/**
 * A number written as the text given, for a value JavaScript's number cannot hold as .NET writes it: a decimal with its
 * scale (240.00, lib/decimal.ts toJson) or a double in .NET's form (lib/dotnet-number.ts dotnetDouble).
 */
export class JsonNumber {
    readonly text: string;
    constructor(text: string) {
        if (!/^-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?$/.test(text)) throw new RangeError(`not a JSON number: ${text}`);
        this.text = text;
    }
}

// A JSON value as the .NET app serializes it. undefined leaves a property out (JsonIgnoreCondition.WhenWritingNull).
export type Json = string | number | boolean | null | undefined | JsonNumber | readonly Json[] | { readonly [key: string]: Json };

const SHORT: Readonly<Record<string, string>> = { '\b': '\\b', '\t': '\\t', '\n': '\\n', '\f': '\\f', '\r': '\\r', '\\': '\\\\' };

// The default encoder keeps only these.
const DEFAULT_KEPT = /^[\x20-\x7e]$/;
const DEFAULT_ESCAPED = new Set(['"', '&', "'", '+', '<', '>', '`']);

// The relaxed encoder escapes these BMP characters: by category, and by number the ones listed after it. Node 26
// knows 62 code points that .NET 11 still counts as unassigned (\p{Cn} misses them here); they are listed so the bytes
// stay the same. U+FEFF is the byte order mark.
const RELAXED_ESCAPED = /^(?:[\x00-\x1f\x7f-\xa0\p{Zl}\p{Zp}\p{Co}\p{Cn}]|[^\P{Zs} ])$/u;
const RELAXED_ESCAPED_RANGES: readonly (readonly [number, number])[] = [
    [0x088f, 0x088f], [0x0c5c, 0x0c5c], [0x0cdc, 0x0cdc], [0x1acf, 0x1add], [0x1ae0, 0x1aeb], [0x20c1, 0x20c1],
    [0x2b96, 0x2b96], [0xa7ce, 0xa7cf], [0xa7d2, 0xa7d2], [0xa7d4, 0xa7d4], [0xa7f1, 0xa7f1], [0xfbc3, 0xfbd2],
    [0xfd90, 0xfd91], [0xfdc8, 0xfdce], [0xfeff, 0xfeff],
];

function hex(unit: number): string {
    return '\\u' + unit.toString(16).toUpperCase().padStart(4, '0');
}

function escapeUnit(char: string, encoder: Encoder): string {
    const short = SHORT[char];
    if (short !== undefined) return short;
    const unit = char.charCodeAt(0);
    if (unit >= 0xd800 && unit <= 0xdfff) return hex(unit); // each half of an astral character
    if (encoder === 'default') return DEFAULT_KEPT.test(char) && !DEFAULT_ESCAPED.has(char) ? char : hex(unit);
    if (char === '"') return '\\"';
    return RELAXED_ESCAPED.test(char) || RELAXED_ESCAPED_RANGES.some(([a, b]) => unit >= a && unit <= b) ? hex(unit) : char;
}

export function jsonString(text: string, encoder: Encoder): string {
    let out = '"';
    // By UTF-16 code unit, as .NET does: an astral character becomes its two halves.
    for (let i = 0; i < text.length; i++) out += escapeUnit(text[i]!, encoder);
    return out + '"';
}

// Objects keep the order of their keys. Integer-like keys would be reordered by JavaScript itself; the catalog loader
// refuses them (modules/texts/catalog.ts).
export function toJson(value: Json, encoder: Encoder): string {
    if (value === null || value === undefined) return 'null';
    if (typeof value === 'string') return jsonString(value, encoder);
    if (typeof value === 'number' || typeof value === 'boolean') return JSON.stringify(value);
    if (value instanceof JsonNumber) return value.text;
    if (Array.isArray(value)) return `[${value.map((v: Json) => toJson(v, encoder)).join(',')}]`;
    const members = Object.entries(value as { readonly [key: string]: Json })
        .filter(([, v]) => v !== undefined)
        .map(([k, v]) => `${jsonString(k, encoder)}:${toJson(v, encoder)}`);
    return `{${members.join(',')}}`;
}
