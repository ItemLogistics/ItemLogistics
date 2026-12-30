// Every migration, in the order they run. The first makes the tables of 1.0.0 in an empty database (start/). A database out there
// has them already, and they never change again: every change of a table is a new migration at the end, v0002_<words> and so on, with a
// part for each database (migration.ts). Then: npm run schema.
import type { Migration } from './migration.ts';
import { POSTGRES_START } from './start/postgres.ts';
import { SQLITE_START } from './start/sqlite.ts';
import { START_ID, type StartText } from './start/tables.ts';
import { assetNumber } from './v0002-asset-number.ts';
import { conditions } from './v0003-conditions.ts';
import { preparedOrders } from './v0004-prepared-orders.ts';
import { clientServices } from './v0005-client-services.ts';
import { software } from './v0006-software.ts';
import { seals } from './v0007-seals.ts';

/** Every statement of a start schema, in the order they run. */
export const statementsOf = ({ tables, indexes, triggers, rows }: StartText): string[] => [...tables, ...indexes, ...triggers, ...rows];

export const start: Migration = {
    id: START_ID,
    seed: SQLITE_START.rows.map((row) => `${row};`).join('\n'),
    sqlite(db) {
        for (const statement of statementsOf(SQLITE_START)) db.prepare(statement).run();
        return new Map([['NodeState', SQLITE_START.rows.length]]);
    },
    postgres: statementsOf(POSTGRES_START),
};

export const MIGRATIONS: readonly Migration[] = [start, assetNumber, conditions, preparedOrders, clientServices, software, seals];
