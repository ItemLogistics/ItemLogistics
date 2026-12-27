// For the tests of the migrator for PostgreSQL (#50): the frozen database of 1.0.0 there, one run of it, and all that a database holds.
import { DatabaseSync } from 'node:sqlite';
import type { TestContext } from 'node:test';
import type { Migration } from '../src/db/migration.ts';
import { Postgres } from '../src/db/postgres/client.ts';
import { migratePostgres, type PostgresMigrateOptions } from '../src/db/postgres/migrate.ts';
import { renderStart } from '../src/db/schema-file.ts';
import { runScript } from '../src/db/sqlite.ts';
import { POSTGRES_START } from '../src/db/start/postgres.ts';
import { FROZEN_SQL } from './db-next-cases.ts';
import { factsOfPostgres, insertsOf, rowsOfFile } from './postgres-facts.ts';
import { placeOf, psql, testDatabase } from './postgres-helpers.ts';

type Fields = Record<string, unknown>;
export interface Done { readonly code: number; readonly events: readonly string[]; readonly reason: string; readonly said: (event: string) => Fields | undefined }

let frozenSql: string | null = null;
/** A database with the start schema and every row of the frozen one of 1.0.0; its address. */
export function frozenPostgres(t: TestContext, change = ''): string {
    if (frozenSql === null) {
        const old = new DatabaseSync(':memory:', { enableForeignKeyConstraints: false });
        runScript(old, FROZEN_SQL);
        // Also the numbers of rows that were deleted since
        const numbers = old.prepare('SELECT name, seq FROM sqlite_sequence').all().map(({ name, seq }) => `SELECT setval(pg_get_serial_sequence('"${String(name)}"', 'Id'), ${String(seq)});\n`);
        frozenSql = `${renderStart(POSTGRES_START)}${insertsOf(rowsOfFile(old))}${numbers.join('')}`;
        old.close();
    }
    const address = testDatabase(t);
    psql(address, frozenSql + change);
    return address;
}

/** Without a copy, but for those tests that say where it goes. */
export function migrateTo(address: string, migrations: readonly Migration[] | undefined, mode: PostgresMigrateOptions['mode'] = 'start', timeoutMs?: number, more: Partial<PostgresMigrateOptions> = {}): Done {
    const server = new Postgres(placeOf(address), null), lines: [string, Fields][] = [];
    try {
        const code = migratePostgres(server, { copyTo: null, ...more, mode, log: (_level, event, fields = {}) => void lines.push([event, fields]), ...(migrations && { migrations }), ...(timeoutMs !== undefined && { timeoutMs }) });
        const said = (event: string): Fields | undefined => lines.find(([name]) => name === event)?.[1];
        return { code, events: lines.map(([event]) => event), reason: String(said('refused')?.['reason']), said };
    } finally {
        server.close();
    }
}

export const valuesOf = (address: string, sql: string): string[] => psql(address, sql).split('\n').filter(Boolean);
/** The schemas, and the ids of the migrations with their times. */
const REST = `SELECT 'schema ' || nspname FROM pg_namespace ORDER BY 1`;
/** The last number that each table gave out. */
export const numbersOf = (address: string): Map<string, number> => new Map(valuesOf(address, "SELECT sequencename || ' ' || coalesce(last_value, 0) FROM pg_sequences WHERE schemaname = 'public'")
    .map((line) => line.split(' ')).map(([name, last]) => [name!, Number(last)]));
/** The tables that would give out a number a second time. */
export const lowered = (address: string, before: ReadonlyMap<string, number>): string[] => {
    const now = numbersOf(address);
    return [...before].filter(([name, last]) => now.get(name)! < last).map(([name]) => name);
};
/** Everything in it but the numbers, one line each: to show that it is as it was. */
export const everythingIn = (address: string): string[] => [...factsOfPostgres(address), ...valuesOf(address, REST),
    ...valuesOf(address, `SELECT 'migration ' || to_json(x) FROM "SchemaMigrations" AS x WHERE to_regclass('"SchemaMigrations"') IS NOT NULL ORDER BY 1`)];
/** The schemas that are thrown away and are still there. */
export const leftOver = (address: string): string[] => valuesOf(address, "SELECT nspname FROM pg_namespace WHERE nspname LIKE 'il\\_%'");
