// The order of the hits of the desk field (#199): an item whose SKU is the text comes first, then those whose SKU starts with
// it, whose name does, those with a word in the name that does, and every other hit. Within each by name, as people sort.
import { toLowerNet } from '../lib/dotnet-case.ts';
import { byCulture } from './item-row.ts';

export interface Found { readonly id: number; readonly name: string; readonly sku: string | null }

const IN_WORD = /[\p{L}\p{N}]/u;

/** A word of the text starts with the query: what stands before it is no letter and no digit. */
function startsWord(text: string, query: string): boolean {
    for (let at = text.indexOf(query); at !== -1; at = text.indexOf(query, at + 1))
        if (at === 0 || !IN_WORD.test(text[at - 1]!)) return true;
    return false;
}

/** 0 the best, 4 the rest; the query is not empty and in small letters. */
export function searchRank(item: Found, query: string): number {
    const sku = toLowerNet(item.sku ?? ''), name = toLowerNet(item.name);
    return sku === query ? 0 : sku.startsWith(query) ? 1 : name.startsWith(query) ? 2 : startsWord(name, query) ? 3 : 4;
}

/** The hits, the best first; those with the same name by Id. */
export const ranked = <T extends Found>(found: readonly T[], query: string): T[] =>
    found.map((item) => ({ item, rank: searchRank(item, query) }))
        .sort((a, b) => a.rank - b.rank || byCulture(a.item.name, b.item.name) || a.item.id - b.item.id).map(({ item }) => item);
