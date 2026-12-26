// The form in which the full-text search (#237) compares texts: small letters, without umlauts and accents, and compatible
// characters as the usual ones (m² is m2). Both sides are folded, what is searched and what is typed; js/search-text.ts does the
// same in the browser. A change here needs a new VERSION (keep.ts), so that every index is made again.

/** Letters that no accent explains. */
const OTHERS: Readonly<Record<string, string>> = { ß: 'ss', æ: 'ae', œ: 'oe', ø: 'o', ł: 'l', đ: 'd', ð: 'd', þ: 'th', ı: 'i', ς: 'σ' };

export const fold = (text: string): string =>
    text.normalize('NFKD').replace(/\p{M}+/gu, '').toLowerCase().normalize('NFKD').replace(/\p{M}+/gu, '').replace(/[ßæœøłđðþıς]/g, (c) => OTHERS[c]!);

/** More words than anybody types; a text that long is no search. */
const MOST_WORDS = 32;

const parts = (query: string): string[] => fold(query).split(/[\s\0]+/).filter((word) => word !== '');
/** The words of a query, folded, each once: what stands between spaces, with its signs, as in a SKU. */
export const wordsOf = (query: string): string[] => [...new Set(parts(query))].slice(0, MOST_WORDS);
/** All of a query, folded, with one space between its words, as a name or a SKU has it: a word that comes twice stays twice. */
export const wholeOf = (query: string): string => parts(query).join(' ');

/** How many characters a word needs for the index of three characters each (m0015). */
export const TRIGRAM = 3;
export const isLong = (word: string): boolean => [...word].length >= TRIGRAM;
