// What a migration is: an id that is never reused and a step that runs inside the migrator's one transaction, with
// foreign keys off (migrator.ts). It returns the change in the number of rows it made on purpose, per table; the
// migrator refuses any other change of a row count before it commits.
import type { Db } from '../sqlite.ts';

export type RowChanges = Map<string, number>;

export interface Migration {
    readonly id: string;
    /**
     * INSERTs of the rows every database has from this migration on, also an empty one (run() writes them too).
     * schema-file.ts puts them into current.sql, so a database made from that file has them as a migrated one does.
     * A time in a seed is a fixed one; run() may write the time of the run instead (m0005's flag).
     */
    readonly seed?: string;
    /**
     * Tables this migration drops, rows and all (counted in its RowChanges). The migrator's check accepts them gone if
     * their rows are declared, and drops them again where an older release made them anew.
     */
    readonly drops?: readonly string[];
    /**
     * AppSettings keys this migration deletes (counted in its RowChanges). Where an older release wrote them again, the
     * migrator deletes them again, as it drops the tables again.
     */
    readonly settings?: readonly string[];
    /** After COMMIT the migrator rebuilds the file and empties the -wal file, so freed content leaves the disk (wipe.ts). */
    readonly wipe?: boolean;
    run(db: Db, context: MigrationContext): RowChanges;
}

export interface MigrationContext {
    /** One line for the log: what the step did that an admin may want to know. */
    note(event: string, fields: Record<string, string | number>): void;
}
