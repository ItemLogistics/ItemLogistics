// The tables of the full-text search (m0015, #237) as the migrator, a restore, the updater and the audit history see them: everything
// in them is made from the other tables, so it is never counted, compared or kept, and may be emptied at any time (search-index.ts).
export const INDEX_NAMES = ['SearchItems', 'SearchCheckouts', 'SearchLog'] as const;
/** The number of the format SQLite writes into a new index (its table _config). */
export const FORMAT = 4;
export type SearchIndex = (typeof INDEX_NAMES)[number];
export const DERIVED: ReadonlySet<string> = new Set([...INDEX_NAMES, 'SearchState', 'SearchQueue']);

/** A table whose rows are made from the others. */
export const isDerived = (table: string): boolean => DERIVED.has(table);
/** An object of the search: one of its tables, an index of one, or a trigger that writes to its queue. */
export const isOfSearch = ({ name, table }: { readonly name: string; readonly table: string }): boolean => DERIVED.has(table) || name.startsWith('TR_Search_');
/** A table SQLite keeps behind one of the indexes. */
export const isBehindIndex = (table: string): boolean => INDEX_NAMES.some((name) => table.startsWith(`${name}_`));
