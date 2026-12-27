// Empties the tables of the full-text search (#237): the migrator does it with an upload and after a repair, the app when an
// index is damaged or no longer wanted (modules/search/keep.ts). Everything in them is made from the other tables.
import { DERIVED, FORMAT, INDEX_NAMES, type SearchIndex } from './search-names.ts';
import { all, hasTable, ident, run, scalar, withImmediate, type Db } from './db.ts';
import { asSqlite } from './sqlite.ts';
import { SEARCH_INDEXES } from './start/search.ts';

/** Makes an index again, empty: at once, however large it was. A table of PostgreSQL loses its rows one by one, so that those who read it still see them. */
export function emptyIndex(db: Db, name: SearchIndex): void {
    if (db.postgres !== undefined) return void run(db, `DELETE FROM ${ident(name)}`);
    try {
        run(db, `DROP TABLE ${ident(name)}`);
    } catch {
        // SQLite opens an index before it drops it, and refuses when the number of its format is damaged
        asSqlite(db).enableDefensive(false);
        try {
            run(db, `INSERT OR REPLACE INTO ${ident(`${name}_config`)} (k, v) VALUES ('version', ${FORMAT})`);
            run(db, `DROP TABLE ${ident(name)}`);
        } finally {
            asSqlite(db).enableDefensive(true);
        }
    }
    run(db, SEARCH_INDEXES[name]);
}

/**
 * Empties all of the search, so that the app makes it again (modules/search/keep.ts); a database without its tables is left
 * alone. In the caller's transaction.
 */
export function resetSearch(db: Db): void {
    if (![...DERIVED].every((table) => hasTable(db, table))) return;
    run(db, 'DELETE FROM "SearchState"');
    run(db, 'DELETE FROM "SearchQueue"');
    for (const name of INDEX_NAMES) emptyIndex(db, name);
}

/**
 * The search of an uploaded backup goes before anything reads it, unless there is none in it, or the backup comes from a newer
 * release and is refused anyway (known: the migrations of this one). What keeps it from going, or null.
 */
export function dropSearchOfUpload(db: Db, known: readonly string[]): string | null {
    try {
        if (!INDEX_NAMES.every((name) => hasTable(db, `${name}_docsize`)) || !hasTable(db, 'SearchState')) return null;
        const full = scalar(db, 'SELECT count(*) FROM "SearchState"') !== 0 || INDEX_NAMES.some((name) => scalar(db, `SELECT count(*) FROM ${ident(`${name}_docsize`)}`) !== 0);
        const newer = all(db, 'SELECT "Id" FROM "SchemaMigrations"').some((row) => !known.includes(String(row['Id'])));
        if (full && !newer) withImmediate(db, () => resetSearch(db));
        return null;
    } catch (error) {
        return `the database is damaged: ${(error as Error).message}`;
    }
}
