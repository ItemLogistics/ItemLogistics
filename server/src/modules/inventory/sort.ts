// The orders of the Inventory page (#199): ten keys, "-" before one reverses it. Texts go by the visitor's language, the
// numbers in them by value (9 before 10). A row without a value comes last in both directions, and rows of one value go by
// their names.
import { ascending, type Compare } from '../../lib/collate.ts';
import { isBlank } from '../../lib/dotnet-case.ts';
import { sortInTurns } from '../../lib/event-loop.ts';
import type { PageTexts } from '../../pages/texts.ts';
import { KIT, REUSABLE, type ItemType } from '../../stock/items.ts';
import type { InventoryRow } from './data.ts';

export const SORT_KEYS = ['name', 'type', 'cat', 'sku', 'loc', 'qty', 'av', 'min', 'exp', 'st'] as const;
export type SortKey = (typeof SORT_KEYS)[number];
export interface Sort {
    readonly key: SortKey;
    readonly down: boolean;
}

/** The order an address asks for; by name without one, or with one nobody knows. */
export function sortOf(asked: string | null): Sort {
    const down = asked?.startsWith('-') === true, key = SORT_KEYS.find((k) => k === asked?.slice(down ? 1 : 0));
    return key === undefined ? { key: 'name', down: false } : { key, down };
}
/** What stands in the address for an order; nothing for the one without. */
export const sortText = ({ key, down }: Sort): string => (key === 'name' && !down ? '' : `${down ? '-' : ''}${key}`);

/** What the states of a row can be, the most urgent first; a row shows them in this order. */
export const ROW_STATES = ['expired', 'low', 'incomplete', 'lost', 'expiring', 'check', 'aside', 'inst', 'maintenance', 'out'] as const;
export type RowState = (typeof ROW_STATES)[number];

export type SortTexts = Pick<PageTexts, 'lang' | 't'>;

export const typeWord = ({ t }: Pick<PageTexts, 't'>, type: ItemType): string =>
    (type === REUSABLE ? t('Reusable') : type === KIT ? t('Kit') : t('Consumable'));

const text = (value: string | null): string | null => (isBlank(value) ? null : value);

const VALUES: Readonly<Record<SortKey, (row: InventoryRow, texts: SortTexts) => string | number | null>> = {
    name: ({ item }) => item.name, type: ({ item }, texts) => typeWord(texts, item.type), cat: ({ item }) => text(item.category),
    sku: ({ item }) => text(item.sku), loc: ({ item }) => text(item.location), qty: ({ item }) => item.quantity, av: (row) => row.available,
    min: ({ item }) => item.minimum, exp: ({ item }) => item.expiry, st: ({ states }) => (states[0] === undefined ? null : ROW_STATES.indexOf(states[0])),
};

const collators = new Map<string, Intl.Collator>();
function collator(lang: string): Intl.Collator {
    const known = collators.get(lang) ?? new Intl.Collator(lang, { numeric: true });
    collators.set(lang, known);
    return known;
}

/** The rows in this order; those that are the same in it by name, then as they came (by Id). */
export async function sortRows(rows: readonly InventoryRow[], { key, down }: Sort, texts: SortTexts): Promise<InventoryRow[]> {
    const words = collator(texts.lang);
    const value = new Map(rows.map((row) => [row, VALUES[key](row, texts)]));
    const byValue: Compare<InventoryRow> = (x, y) => {
        const a = value.get(x) ?? null, b = value.get(y) ?? null;
        if (a === null || b === null) return Number(a === null) - Number(b === null);
        const order = typeof a === 'number' && typeof b === 'number' ? ascending(a, b) : words.compare(String(a), String(b));
        return down ? -order : order;
    };
    return sortInTurns(rows, byValue, (a, b) => words.compare(a.item.name, b.item.name));
}
