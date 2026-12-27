// What the server asks of its database, whichever it is (#50), and the helpers for it. Db is a part of what node:sqlite's DatabaseSync has,
// so a connection to a SQLite file is one; postgres/client.ts makes the one to PostgreSQL, and open.ts opens either. A statement is written
// once for both (docs/development.md). Writes run in BEGIN IMMEDIATE, integers are bound as BigInt, dates are texts in EF Core's format.
// Only files for SQLite alone take these from sqlite.ts (tests/scripts/db-imports.mjs). Imports only node: modules, like everything in src/db.
import type { PostgresDb } from './postgres/client.ts';

export type Value = null | number | bigint | string;
export type Row = Record<string, unknown>;
export type Named = Record<string, Value>;

/** The values of a statement stand in their order; before them there can be one object with those that have a name. */
export interface Statement {
    all(...values: Value[]): Row[];
    all(named: Named, ...values: Value[]): Row[];
    get(...values: Value[]): Row | undefined;
    get(named: Named, ...values: Value[]): Row | undefined;
    /** changes: the rows that were added, changed or deleted. */
    run(...values: Value[]): { changes: number | bigint };
    run(named: Named, ...values: Value[]): { changes: number | bigint };
    iterate(...values: Value[]): Iterable<Row>;
    iterate(named: Named, ...values: Value[]): Iterable<Row>;
    /** Whole numbers as bigint from now on. Otherwise one beyond 2^53 is an error. */
    setReadBigInts(enabled: boolean): void;
}

export interface Db {
    prepare(sql: string): Statement;
    /** Whether a transaction is open, also one in which a statement has failed. */
    readonly isTransaction: boolean;
    /** The path of the file, or the name of the database as placeText (place.ts) gives it. */
    location(): string | null;
    close(): void;
    /** The same connection with what only PostgreSQL has; not there on one to a SQLite file. */
    readonly postgres?: PostgresDb;
}

export interface OpenOptions {
    readonly readOnly?: boolean;
    /** How long a statement waits for a lock of another connection; the server's own writes wait briefly and try again. */
    readonly timeoutMs?: number;
    /** For a SQLite file another program wrote (an uploaded backup): no schema code is trusted, cells are checked. */
    readonly untrusted?: boolean;
    /** With PostgreSQL: the moment (performance.now()) after which no answer is waited for any more. */
    readonly until?: number;
}

const kept = new WeakMap<Db, Map<string, Statement>>();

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

function statement(db: Db, sql: string): Statement {
    const ready = kept.get(db);
    if (ready === undefined) return db.prepare(sql);
    let found = ready.get(sql);
    if (found === undefined) ready.set(sql, found = db.prepare(sql));
    return found;
}

export const all = (db: Db, sql: string, ...params: Value[]): Row[] => statement(db, sql).all(...params);
export const get = (db: Db, sql: string, ...params: Value[]): Row | undefined => statement(db, sql).get(...params);
export const run = (db: Db, sql: string, ...params: Value[]): number => Number(statement(db, sql).run(...params).changes);
/** Adds one row to a table with an Id, and gives that Id. For a table without one: run. */
export function insert(db: Db, sql: string, ...params: Value[]): number {
    if (db.postgres !== undefined) return Number(get(db, `${sql} RETURNING "Id"`, ...params)!['Id']);
    return Number((statement(db, sql).run(...params) as { lastInsertRowid?: number | bigint }).lastInsertRowid);
}

/** The most rows and values of one statement for PostgreSQL, which takes 65,535 values. */
const MANY_ROWS = 500, MANY_VALUES = 30_000;
/**
 * Adds rows to a table, in their order, with a value for each of the columns. With PostgreSQL many go in one statement, as each has its
 * way through the network; with SQLite one statement runs for each. table is written out where this is called (tests/scripts/stock-writes.mjs).
 * more: what stands behind the values, such as ON CONFLICT DO NOTHING.
 */
export function insertMany(db: Db, table: string, columns: readonly string[], rows: readonly (readonly Value[])[], more = ''): void {
    if (rows.length === 0) return;
    // SQLite would take a value that is missing for NULL
    if (rows.some((row) => row.length !== columns.length)) throw new Error(`A row for ${table} has not ${columns.length} values`);
    const into = `INSERT INTO ${ident(table)} (${columns.map(ident).join(', ')}) VALUES `;
    if (db.postgres === undefined || rows.length === 1) {
        const add = statement(db, `${into}(${columns.map(() => '?').join(', ')}) ${more}`);
        for (const row of rows) add.run(...row);
        return;
    }
    const most = Math.min(MANY_ROWS, Math.floor(MANY_VALUES / columns.length));
    for (let from = 0; from < rows.length; from += most) {
        const part = rows.slice(from, from + most);
        let n = 0;
        db.postgres.own(into + part.map((row) => `(${row.map(() => `$${++n}`).join(', ')})`).join(', ') + ` ${more}`).run(...part.flat());
    }
}

/**
 * The first of n Ids that follow each other, for rows whose Id is needed before they are written. They are good until the end of the write,
 * and only while nothing else is added to the table. With PostgreSQL those that are not used stay unused, as after a rollback.
 */
export function takeIds(db: Db, table: string, n: number): number {
    if (!Number.isSafeInteger(n) || n < 1) throw new RangeError(`${n} Ids`);
    if (db.postgres === undefined) return Number(scalar(db, `SELECT max(coalesce((SELECT seq FROM sqlite_sequence WHERE name = ?), 0), coalesce((SELECT max("Id") FROM ${ident(table)}), 0)) + 1`, table));
    // Nobody else takes one in between: whoever writes holds the lock (postgres/writer.ts)
    return Number(db.postgres.own(`SELECT setval(s, nextval(s) + CAST($2 AS BIGINT) - 1) AS "Last" FROM (SELECT CAST(pg_get_serial_sequence(quote_ident($1), 'Id') AS regclass) AS s) AS q`)
        .get(table, int(n))!['Last']) - n + 1;
}

/** The first column of the first row. */
export const scalar = (db: Db, sql: string, ...params: Value[]): unknown => {
    const row = get(db, sql, ...params);
    return row === undefined ? undefined : Object.values(row)[0];
};

/** Whether the database has this table. Every one the server serves has them all; this is for what looks at one before that is known. */
export const hasTable = (db: Db, name: string): boolean =>
    Number((db.postgres === undefined ? get(db, "SELECT count(*) AS n FROM sqlite_schema WHERE type = 'table' AND name = ?", name)
        : db.postgres.own("SELECT count(*) AS n FROM pg_catalog.pg_class WHERE relkind = 'r' AND relname = $1 AND relnamespace = current_schema()::regnamespace").get(name))!['n']) === 1;
/** The columns of a table in their order; none without the table. */
export const columnsOf = (db: Db, table: string): string[] =>
    (db.postgres === undefined ? all(db, 'SELECT name AS "Name" FROM pragma_table_info(?) ORDER BY cid', table)
        : db.postgres.own('SELECT attname AS "Name" FROM pg_catalog.pg_attribute WHERE attrelid = to_regclass(quote_ident($1)) AND attnum > 0 AND NOT attisdropped ORDER BY attnum').all(table))
        .map((row) => String(row['Name']));

/** The reads that follow on this connection see one state of the data, while others go on writing, until its COMMIT or its end. */
export const readTogether = (db: Db): void => void run(db, 'BEGIN');

/** From now on a statement on this connection waits this long for a lock of another one. */
export function waitAtMost(db: Db, ms: number): void {
    if (db.postgres === undefined) run(db, `PRAGMA busy_timeout = ${ms}`);
    else db.postgres.waitAtMost(ms);
}

/** How SQLite keeps what is written until it is in the file: 'wal' in every database of ours; null: it is not SQLite. */
export const journalMode = (db: Db): string | null => (db.postgres === undefined ? String(scalar(db, 'PRAGMA journal_mode')) : null);

/**
 * synchronous NORMAL on this connection when its file is in WAL mode, which keeps a commit without a flush consistent;
 * in any other journal mode, and with PostgreSQL, the connection stays as it is. wal: whether it is WAL, when that is known already. Whether it is.
 */
export function walNormal(db: Db, wal = journalMode(db) === 'wal'): boolean {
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

const BUSY = 5;
/** Whether another connection held the lock for longer than this one waits: the error of SQLite, which postgres/client.ts gives too. */
export const isBusy = (error: unknown): boolean => (((error as { errcode?: number }).errcode ?? 0) & 0xff) === BUSY;

/**
 * Runs body in BEGIN IMMEDIATE ... COMMIT, ROLLBACK on an error. BEGIN IMMEDIATE takes the write lock before the first
 * read, so nothing read can change before it is written. While another connection holds the lock (a restore is
 * copied in one transaction, restore/copy.ts) it is tried again, up to `retries` times after the open's busy timeout.
 * With PostgreSQL a lock of ours makes it the only writer (postgres/writer.ts). There a statement that failed ends the transaction: body may
 * go on after an error of the database only when what failed ran in a savepoint of its own.
 */
export function withImmediate<T>(db: Db, body: () => T, retries = 10): T {
    if (db.postgres !== undefined) return db.postgres.writeAlone(body, retries);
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
