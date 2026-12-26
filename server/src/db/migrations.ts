// Every migration, in the order they run. The first makes the tables of 1.0.0 in an empty database (start/). A database out there
// has them already, and they never change again: every change of a table is a new migration at the end, v0002_<words> and so on.
import type { Migration } from './migration.ts';
import { SQLITE_START } from './start/sqlite.ts';
import { START_ID } from './start/tables.ts';

export const start: Migration = {
    id: START_ID,
    seed: SQLITE_START.rows.map((row) => `${row};`).join('\n'),
    run(db) {
        const { tables, indexes, triggers, rows } = SQLITE_START;
        for (const statement of [...tables, ...indexes, ...triggers, ...rows]) db.prepare(statement).run();
        return new Map([['NodeState', rows.length]]);
    },
};

export const MIGRATIONS: readonly Migration[] = [start];
