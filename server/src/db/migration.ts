// What a migration is: an id that is never used again (v0002_<words>, sorted by name) and two parts, one for each database. The
// migrator (migrator.ts) runs the pending ones in one transaction, with foreign keys off.
//
// The release before must be able to work on the new tables, as an update can be taken back without the data: a new column may be
// NULL or has a default, and no column or table that release uses is renamed, removed or made stricter.
import type { Db } from './sqlite.ts';

export type RowChanges = Map<string, number>;

/** Instead of a part: why this database needs none. */
export interface NoChange {
    readonly reason: string;
}

export interface Migration {
    readonly id: string;
    /**
     * INSERTs of the rows every database has from this migration on, also an empty one (both parts write them too).
     * schema-file.ts puts them into schema/sqlite/current.sql, so a database made from that file has them as a migrated one does.
     */
    readonly seed?: string;
    /**
     * Tables this migration drops, rows and all (counted in its RowChanges). The migrator's check accepts them gone if
     * their rows are declared.
     */
    readonly drops?: readonly string[];
    /**
     * After COMMIT the migrator rebuilds the file and empties the -wal file, so freed content leaves the disk (wipe.ts). Such a
     * migration begins with PRAGMA secure_delete = ON, for the case that there is no room for that.
     */
    readonly wipe?: boolean;
    /**
     * Returns the change in the number of rows it made on purpose, per table; the migrator refuses any other change of a row
     * count before it commits. A table that is built anew goes through converge() (rebuild.ts).
     */
    readonly sqlite: ((db: Db, context: MigrationContext) => RowChanges) | NoChange;
    /**
     * Statements for PostgreSQL, without a semicolon at the end. They name no schema, make nothing outside of the one they run in (no
     * extension, no role) and neither begin nor end a transaction, as postgres/migrate.ts also runs them in a schema that it throws away.
     * No table may have fewer rows after them but those in `drops`, no row may name one that they took away, and rows added
     * with their own Id need setval() behind them. Both parts make the same tables and columns, of whole numbers and texts, as the copy
     * of a PostgreSQL database is a file that the SQLite parts have made (postgres/copy.ts). schema/postgres/current.sql is written from them.
     */
    readonly postgres: readonly string[] | NoChange;
}

export interface MigrationContext {
    /** One line for the log: what the step did that an admin may want to know. */
    note(event: string, fields: Record<string, string | number>): void;
}

/** The part for SQLite, in the caller's transaction. */
export const runSqlite = ({ sqlite }: Migration, db: Db, context: MigrationContext): RowChanges =>
    (typeof sqlite === 'function' ? sqlite(db, context) : new Map());

/** The part for PostgreSQL. */
export const postgresOf = ({ postgres }: Migration): readonly string[] => ('reason' in postgres ? [] : postgres);
