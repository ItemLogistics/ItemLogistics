// node:sqlite with the rules of the shared database file (server/README.md, "One database file"): one opener, and the helpers of db.ts
// beside it, for the files that only ever work on a SQLite file, such as the migrator, the restore and the updater. All others take them from
// db.ts and open with open.ts, as their database can be PostgreSQL (tests/scripts/db-imports.mjs has the list). Imports only node:
// modules, like everything in src/db (db-schema-file.test.ts checks it).
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import * as both from './db.ts';
import type { Db as AnyDb, OpenOptions, Row } from './db.ts';

export { efDate, ident, int, keepStatements, roundTripDate, walNormal, withImmediate, type OpenOptions, type Row } from './db.ts';

export type Db = DatabaseSync;

/** A column of a file can hold bytes too, whatever its table says; one of PostgreSQL cannot. */
type Ask<T> = (db: AnyDb, sql: string, ...params: SQLInputValue[]) => T;
export const all = both.all as Ask<Row[]>, get = both.get as Ask<Row | undefined>, run = both.run as Ask<number>, insert = both.insert as Ask<number>, scalar = both.scalar as Ask<unknown>;

/** Opens a database file. Foreign keys are left off here: the migrator switches them itself (rebuild.ts). */
export function openDb(file: string, options: OpenOptions = {}): Db {
    const db = new DatabaseSync(file, {
        readOnly: options.readOnly ?? false,
        timeout: options.timeoutMs ?? 2_000,
        enableForeignKeyConstraints: false,
        allowExtension: false,
        defensive: true,
    });
    if (options.untrusted) for (const pragma of ['trusted_schema = OFF', 'cell_size_check = ON']) run(db, `PRAGMA ${pragma}`);
    return db;
}

/** This connection as one to a SQLite file, for what only SQLite has. */
export function asSqlite(db: AnyDb): Db {
    if (db instanceof DatabaseSync) return db;
    throw new Error(`Only a SQLite file has this, not ${db.location() ?? 'this database'}`);
}

/**
 * Runs SQL text of several statements one after the other, as Microsoft.Data.Sqlite runs a command. The statements end
 * with a semicolon at the end of a line; the texts here are fixed ones of this repository, with no such semicolon in a
 * string or comment. SQLite keeps each CREATE as written from its name on, so splitting changes no stored text.
 */
export function runScript(db: Db, sql: string): void {
    for (const statement of sql.split(/;[ \t]*(?:\r?\n|$)/)) {
        if (statement.replace(/--[^\n]*/g, '').trim() !== '') db.prepare(statement).run();
    }
}
