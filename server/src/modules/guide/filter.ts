// The guide page without its pictures from other servers (#65 step 8f), as the .NET app's GuideEndpoints.ReadPage
// removed them: Regex.Replace(text, @"<img\b[^>]*\bsrc=""https?:[^>]*>", ""), case-sensitive. JavaScript's \b knows
// ASCII word characters only, so the two boundaries are spelled out with .NET's: letters, Mn, Nd, Pc and the two
// joiners U+200C and U+200D. .NET tests UTF-16 code units, and a surrogate is never a word character there, so a
// letter outside the BMP is no word character here either.
const WORD = String.raw`[[\p{L}\p{Mn}\p{Nd}\p{Pc}\u200C\u200D]--[\u{10000}-\u{10FFFF}]]`;
const PICTURE = new RegExp(String.raw`<img(?!${WORD})[^>]*(?<!${WORD})src="https?:[^>]*>`, 'gv');

/** The text with every <img ...> whose src is an http: or https: address removed. */
export const withoutPictures = (text: string): string => text.replace(PICTURE, '');
