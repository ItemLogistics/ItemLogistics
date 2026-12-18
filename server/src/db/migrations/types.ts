// What a migration is: an id that is never reused and a step that runs inside the migrator's one transaction, with
// foreign keys off (migrator.ts). It returns the change in the number of rows it made on purpose, per table; the
// migrator refuses any other change of a row count before it commits.
import type { Db } from '../sqlite.ts';

export type RowChanges = Map<string, number>;

export interface Migration {
    readonly id: string;
    run(db: Db, context: MigrationContext): RowChanges;
}

export interface MigrationContext {
    /** One line for the log: what the step did that an admin may want to know. */
    note(event: string, fields: Record<string, string | number>): void;
}
