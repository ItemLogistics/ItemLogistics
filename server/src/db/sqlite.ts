// node:sqlite with the rules of the shared database file (server/README.md, "One database file"): one opener, writes in
// BEGIN IMMEDIATE with a short wait and retries, integers bound as BigInt and dates in EF Core's format. Imports only
// node: modules, like everything in src/db (db-schema-file.test.ts checks it).
import { DatabaseSync, type SQLInputValue, type StatementSync } from 'node:sqlite';

export type Db = DatabaseSync;
export type Row = Record<string, unknown>;

export interface OpenOptions {
    readonly readOnly?: boolean;
    /** How long a statement waits for a lock of another connection; Node's own writes wait briefly and retry. */
    readonly timeoutMs?: number;
    /** For a file another program wrote (an uploaded backup): no schema code is trusted, cells are checked. */
    readonly untrusted?: boolean;
}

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

const kept = new WeakMap<Db, Map<string, StatementSync>>();

/** Runs work, which must not wait for anything, with each statement on this connection prepared once: for thousands of rows. */
export function keepStatements<T>(db: Db, work: () => T): T {
    if (kept.has(db)) return work();
    kept.set(db, new Map());
    try {
        return work();
    } finally {
        kept.delete(db);
    }
}

function statement(db: Db, sql: string): StatementSync {
    const ready = kept.get(db);
    if (ready === undefined) return db.prepare(sql);
    let found = ready.get(sql);
    if (found === undefined) ready.set(sql, found = db.prepare(sql));
    return found;
}

export const all = (db: Db, sql: string, ...params: SQLInputValue[]): Row[] => statement(db, sql).all(...params) as Row[];
export const get = (db: Db, sql: string, ...params: SQLInputValue[]): Row | undefined =>
    statement(db, sql).get(...params) as Row | undefined;
export const run = (db: Db, sql: string, ...params: SQLInputValue[]): number =>
    Number(statement(db, sql).run(...params).changes);
/** Adds one row; its Id. */
export const insert = (db: Db, sql: string, ...params: SQLInputValue[]): number =>
    Number(statement(db, sql).run(...params).lastInsertRowid);
/** The first column of the first row. */
export const scalar = (db: Db, sql: string, ...params: SQLInputValue[]): unknown => {
    const row = get(db, sql, ...params);
    return row === undefined ? undefined : Object.values(row)[0];
};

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

/**
 * synchronous NORMAL on this connection when its file is in WAL mode, which keeps a commit without a flush consistent;
 * in any other journal mode the connection stays at FULL. wal: the mode, when it is known already. Whether it is WAL.
 */
export function walNormal(db: Db, wal = String(scalar(db, 'PRAGMA journal_mode')) === 'wal'): boolean {
    if (wal) run(db, 'PRAGMA synchronous = NORMAL');
    return wal;
}

/** An identifier in double quotes, as EF writes them. */
export const ident = (name: string): string => `"${name.replaceAll('"', '""')}"`;

/** node:sqlite binds a JS number as REAL (7 becomes 7.0, also in a TEXT column): integers go in as BigInt. */
export const int = (n: number | bigint): bigint => BigInt(n);

/** The way EF Core writes a DateTime: UTC, a space, up to seven digits of the second, no zone. */
export const efDate = (d = new Date()): string => d.toISOString().replace('T', ' ').replace('Z', '').replace(/\.?0+$/, '');

/** .NET's DateTime.UtcNow.ToString("o"): 2026-12-18T09:30:00.1230000Z. */
export const roundTripDate = (d = new Date()): string => d.toISOString().replace(/\.(\d{3})Z$/, '.$10000Z');

const SQLITE_BUSY = 5;
const isBusy = (error: unknown): boolean =>
    (error as { errcode?: number }).errcode !== undefined && ((error as { errcode: number }).errcode & 0xff) === SQLITE_BUSY;

/**
 * Runs body in BEGIN IMMEDIATE ... COMMIT, ROLLBACK on an error. BEGIN IMMEDIATE takes the write lock before the first
 * read, so nothing read can change before it is written. While another connection holds the lock (a restore is
 * copied in one transaction, restore/copy.ts) it is tried again, up to `retries` times after the open's busy timeout.
 */
export function withImmediate<T>(db: Db, body: () => T, retries = 10): T {
    for (let attempt = 0; ; attempt++) {
        try {
            run(db, 'BEGIN IMMEDIATE');
            break;
        } catch (error) {
            if (!isBusy(error) || attempt >= retries) throw error;
        }
    }
    try {
        const result = body();
        run(db, 'COMMIT');
        return result;
    } catch (error) {
        if (db.isTransaction) run(db, 'ROLLBACK');
        throw error;
    }
}
