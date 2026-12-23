// Text compared and changed as the .NET app does (#65 step 7). The mappings were checked against .NET 11 for every
// character (BMP and astral); server/test/dotnet-case.test.ts holds the cases that matter and the 7c names:
//
// - OrdinalIgnoreCase compares characters (a surrogate pair is one) after the simple upper-case mapping: ß stays ß
//   (never SS), the Kelvin sign stays itself (so it does not equal k), and ı (U+0131) and ſ (U+017F) stay as they are,
//   though JavaScript maps them to I and S.
// - ToLower (the invariant culture, as on a server without a locale) is the simple lower-case mapping: İ (U+0130)
//   stays İ, the Kelvin sign becomes k.
// - Uri.EscapeDataString escapes everything but A-Z a-z 0-9 - _ . ~ as UTF-8, also ! ' ( ) * (which
//   encodeURIComponent keeps); a lone surrogate becomes U+FFFD.
// isBlank and trimNet (string.IsNullOrWhiteSpace, string.Trim) and the class of char.IsWhiteSpace stay in
// signin/rules.ts, which the updater imports without anything else of src, and are reached from here.
export { isBlank, NET_SPACE as NET_WHITE, trimEnds, trimNet } from '../signin/rules.ts';

/** No ordinal upper case in .NET: ı, ſ and the small letters U+16EBB to U+16ED3 (new in Unicode 17). */
const keepUpper = (cp: number): boolean => cp === 0x131 || cp === 0x17f || (cp >= 0x16ebb && cp <= 0x16ed3);

/** JavaScript's mapping of one character when it gives one character (the simple mapping), else the character. */
const simple = (cp: number, map: (text: string) => string): number => {
    const mapped = map(String.fromCodePoint(cp));
    const first = mapped.codePointAt(0)!;
    return mapped.length === (first > 0xffff ? 2 : 1) ? first : cp;
};

/** The upper case of one character (code point) as .NET's OrdinalIgnoreCase takes it. */
export function upperChar(cp: number): number {
    if (cp < 0x80) return cp >= 0x61 && cp <= 0x7a ? cp - 32 : cp;
    if ((cp >= 0xd800 && cp <= 0xdfff) || keepUpper(cp)) return cp;
    // Greek with ypogegrammeni: JavaScript maps them to two characters, .NET to the one with prosgegrammeni
    if (cp >= 0x1f80 && cp <= 0x1faf && (cp & 0xf) < 8) return cp + 8;
    if (cp === 0x1fb3 || cp === 0x1fc3 || cp === 0x1ff3) return cp + 9;
    return simple(cp, (t) => t.toUpperCase());
}

/** The lower case of one character (code point) as string.ToLower in the invariant culture. */
export function lowerChar(cp: number): number {
    if (cp < 0x80) return cp >= 0x41 && cp <= 0x5a ? cp + 32 : cp;
    if (cp >= 0xd800 && cp <= 0xdfff) return cp;
    return simple(cp, (t) => t.toLowerCase());
}

const mapChars = (text: string, map: (cp: number) => number): string => {
    let out = '';
    for (const c of text) out += String.fromCodePoint(map(c.codePointAt(0)!));
    return out;
};

const ASCII = /^[\x00-\x7f]*$/;

/** string.ToUpperInvariant as OrdinalIgnoreCase sees it (ASCII text as JavaScript maps it: only a-z change). */
export const upperOrdinal = (text: string): string => (ASCII.test(text) ? text.toUpperCase() : mapChars(text, upperChar));

/** string.ToLower() on a server without a locale (the invariant culture); ASCII text as in upperOrdinal. */
export const toLowerNet = (text: string): string => (ASCII.test(text) ? text.toLowerCase() : mapChars(text, lowerChar));

/** string.Equals(a, b, StringComparison.OrdinalIgnoreCase). */
export const equalsIgnoreCase = (a: string, b: string): boolean => a.length === b.length && upperOrdinal(a) === upperOrdinal(b);

/** text.Contains(term, StringComparison.OrdinalIgnoreCase); an empty term is contained in every text. */
export const containsIgnoreCase = (text: string, term: string): boolean => upperOrdinal(text).includes(upperOrdinal(term));

/** Uri.EscapeDataString. */
export const escapeDataString = (text: string): string =>
    encodeURIComponent(text.toWellFormed()).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
