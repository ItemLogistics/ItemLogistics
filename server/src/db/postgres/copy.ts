// A PostgreSQL database as a SQLite file, and back (#50). `migrate` writes such a file before it changes tables, as nobody can put a file of
// PostgreSQL back; put-back.ts reads one into an empty database. Both ways take every row and the last number each table gave out, and both
// then read everything once more from both sides and compare it: a copy with a difference is none.
//
// The file has the shape the database had, made by the SQLite parts of the migrations it has had, so the release that knows this shape reads it,
// and `migrate --db` of a later one brings it up to date. A number in its head, which is no table and no row, says what it is.
//
// The tables of the full-text search stay empty, as the app makes them again, and AuditNoted, which only PostgreSQL has, is not in it: it holds
// nothing between two writes. No trigger fires: on one side they come after the rows, on the other they are switched off meanwhile.
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { databaseBytes, isFull, needRoom, newBackup, type SpaceProbe } from '../backup.ts';
import { ident, insertMany, type Row, type Value } from '../db.ts';
import { runSqlite, type Migration } from '../migration.ts';
import { headSchema } from '../migrator.ts';
import { COPY } from '../place.ts';
import { RefusedError } from '../rebuild.ts';
import { compareSchema, describe, readSchema, sequences } from '../schema.ts';
import { isDerived } from '../search-names.ts';
import { all, openDb, run, type Db as SqliteDb } from '../sqlite.ts';
import type { PostgresDb } from './client.ts';
import type { Part } from './shape.ts';

/** PRAGMA application_id of a copy, "ILPG"; a database SQLite keeps for the app has 0. */
export const COPY_ID = 0x494c5047;
/** A table that only PostgreSQL has, for the changed rows of the write that runs. */
const NOT_COPIED = 'AuditNoted';
const PAGE = 500, MB = 1024 * 1024;

export interface CopiedTable {
    readonly name: string;
    /** whole: a column for whole numbers, else for text. */
    readonly columns: readonly { readonly name: string; readonly whole: boolean }[];
    readonly key: readonly string[];
    /** Whether the database gives its Ids out and never gives one twice. */
    readonly counted: boolean;
}

/** The tables of a file whose rows go along: of those in `names`, all but the ones of the search. */
export const tablesOf = (file: SqliteDb, names: ReadonlySet<string>): CopiedTable[] =>
    readSchema(file).filter(({ type, name }) => type === 'table' && names.has(name) && !isDerived(name)).map(({ name, sql }) => {
        const columns = all(file, `PRAGMA table_xinfo(${ident(name)})`);
        return {
            name, columns: columns.map((c) => ({ name: String(c['name']), whole: c['type'] === 'INTEGER' })), counted: sql.includes(' AUTOINCREMENT'),
            key: columns.filter((c) => Number(c['pk']) > 0).sort((a, b) => Number(a['pk']) - Number(b['pk'])).map((c) => String(c['name'])),
        };
    });
export const tableNames = (migrations: readonly Migration[]): Set<string> => new Set(headSchema(migrations).filter(({ type }) => type === 'table').map(({ name }) => name));

export type Cells = readonly Value[];
/** The rows of a table of a file in the order of its key, as PostgreSQL keeps them; the same each time. */
export type RowsOf = (table: CopiedTable) => Iterable<Cells>;
/** In the order of the key, which both databases sort in the same way: a text by its bytes. */
const select = ({ name, columns, key }: CopiedTable): string =>
    `SELECT ${columns.map((c) => ident(c.name)).join(', ')} FROM ${ident(name)} ORDER BY ${key.map(ident).join(', ')}`;

/** The rows in PostgreSQL, a page at a time; inside a transaction, one table after the other. */
function* rowsOfPostgres(db: PostgresDb, table: CopiedTable): Generator<Cells[]> {
    db.own(`DECLARE il_copy NO SCROLL CURSOR FOR ${select(table)}`).run();
    const next = db.own(`FETCH ${PAGE} FROM il_copy`), cells = (row: Row): Cells => table.columns.map((c) => row[c.name] as Value);
    next.setReadBigInts(true);
    for (let page = next.all(); page.length > 0; page = next.all()) yield page.map(cells);
    // After an error the transaction ends, and the cursor with it
    db.own('CLOSE il_copy').run();
}

/** The Id of a row, or its place in the order of the key when that is a text, as one can be a secret. */
export const nameOf = ({ columns, key }: CopiedTable, row: readonly unknown[], place: number): string =>
    (key.length === 1 && columns[0]!.name === key[0] && columns[0]!.whole ? `${key[0]} ${String(row[0])}` : `row ${place}`);

/** The rows of a file as they are, each value as SQLite keeps it. */
export function rawRows(file: SqliteDb, table: CopiedTable): Iterable<unknown[]> {
    const statement = file.prepare(select(table));
    statement.setReadBigInts(true);
    statement.setReturnArrays(true);
    return statement.iterate() as Iterable<unknown> as Iterable<unknown[]>;
}

/** The rows of a copy. A value that does not fit its column is refused: SQLite takes a text where a number belongs. What an ordinary file can have: odd-values.ts. */
function* rowsOfFile(file: SqliteDb, table: CopiedTable): Generator<Cells> {
    let place = 0;
    for (const row of rawRows(file, table) as Iterable<Value[]>) {
        place++;
        for (const [i, value] of row.entries()) {
            if (value !== null && typeof value !== (table.columns[i]!.whole ? 'bigint' : 'string'))
                throw new RefusedError(`${table.name}, ${nameOf(table, row, place)}: the value in ${table.columns[i]!.name} is not a ${table.columns[i]!.whole ? 'whole number' : 'text'}`);
            // It cannot be stored there (client.ts bound)
            if (typeof value === 'string' && value.includes('\0')) row[i] = value.replaceAll('\0', '\uFFFD');
        }
        yield row;
    }
}

/** The last number each table gave out, of those that count: at least the highest Id there is, so that none is given out twice. */
function numbersOf(db: PostgresDb, tables: readonly CopiedTable[]): Map<string, bigint> {
    const statement = db.own(tables.filter((t) => t.counted).map(({ name }) => `SELECT '${name}' AS "Table", greatest(pg_sequence_last_value(CAST(pg_get_serial_sequence('${ident(name)}', 'Id') AS regclass)), `
        + `(SELECT max("Id") FROM ${ident(name)}), 0) AS "Last"`).join(' UNION ALL '));
    statement.setReadBigInts(true);
    return new Map(statement.all().map((row) => [String(row['Table']), row['Last'] as bigint]));
}

/** The same of a file, where the next number is also one more than the highest Id when nothing says more. */
function numbersIn(file: SqliteDb, tables: readonly CopiedTable[]): Map<string, bigint> {
    const said = sequences(file);
    return new Map(tables.filter((t) => t.counted).map(({ name }) => {
        const statement = file.prepare(`SELECT max("Id") AS "Top" FROM ${ident(name)}`);
        statement.setReadBigInts(true);
        const top = (statement.get()!['Top'] ?? 0n) as bigint, last = said.get(name) ?? 0n;
        return [name, [top, last, 0n].reduce((a, b) => (a > b ? a : b))];
    }));
}

/** Reads both once more and compares every value and every number; throws at the first difference. The number of rows of each table. */
export function compare(db: PostgresDb, file: SqliteDb, tables: readonly CopiedTable[], rows: RowsOf = (table) => rowsOfFile(file, table)): Map<string, number> {
    const counts = new Map<string, number>();
    for (const table of tables) {
        const theirs = rows(table)[Symbol.iterator]();
        let n = 0;
        const different = (): never => { throw new Error(`${table.name} is not the same in PostgreSQL and in the file, from row ${n} on`); };
        for (const page of rowsOfPostgres(db, table)) for (const row of page) {
            n++;
            const other = theirs.next();
            if (other.done || row.some((value, i) => value !== other.value[i])) different();
        }
        if (!theirs.next().done) { n++; different(); }
        counts.set(table.name, n);
    }
    const numbers = numbersIn(file, tables);
    for (const [name, last] of numbersOf(db, tables)) if (numbers.get(name) !== last) throw new Error(`the last number of ${name} is not the same in PostgreSQL and in the file`);
    return counts;
}

/** Whether the file has a counterpart for every table and column in PostgreSQL, so that nothing is left behind unseen. */
function sameTables(shape: readonly Part[], tables: readonly CopiedTable[]): void {
    const has = (names: Iterable<string>): string => [...names].sort().join(', ');
    const there = has(shape.filter(({ kind, name, table }) => kind === 'column' && !isDerived(table!) && table !== NOT_COPIED).map(({ name }) => name));
    if (there !== has(tables.flatMap(({ name, columns }) => columns.map((c) => `${name}.${c.name}`)))) throw new Error('the two parts of a migration do not make the same tables and columns');
}

/** Writes the database into an empty file, in the transaction the connection is in. done: the migrations it has had, shape: what these made of it. */
export function writeCopy(db: PostgresDb, path: string, done: readonly Migration[], shape: readonly Part[]): void {
    const file = openDb(path);
    try {
        // Nothing of the file is of use before its end: no journal on the disk, and one write that is flushed
        for (const sql of ['PRAGMA journal_mode = MEMORY', `PRAGMA application_id = ${COPY_ID}`, 'BEGIN']) run(file, sql);
        for (const migration of done) runSqlite(migration, file, { note: () => {} });
        const tables = tablesOf(file, tableNames(done)), after = readSchema(file).filter(({ type }) => type !== 'table');
        sameTables(shape, tables);
        for (const { type, name } of after) run(file, `DROP ${type} ${ident(name)}`);
        for (const table of tables) {
            // The rows that every new database begins with
            run(file, `DELETE FROM ${ident(table.name)}`);
            const add = file.prepare(`INSERT INTO ${ident(table.name)} (${table.columns.map((c) => ident(c.name)).join(', ')}) VALUES (${table.columns.map(() => '?').join(', ')})`);
            for (const page of rowsOfPostgres(db, table)) for (const row of page) add.run(...row);
        }
        run(file, 'DELETE FROM sqlite_sequence');
        for (const [name, last] of numbersOf(db, tables)) if (last > 0n) run(file, 'INSERT INTO sqlite_sequence (name, seq) VALUES (?, ?)', name, last);
        for (const { sql } of after) run(file, sql);
        run(file, 'COMMIT');
        compare(db, file, tables);
        const { differs, extra } = compareSchema(readSchema(file), headSchema(done));
        if (differs.length + extra.length > 0) throw new Error(`the copy has not the shape of the database: ${describe([...differs, ...extra])}`);
    } finally {
        file.close();
    }
}

export interface CopyOptions {
    /** The data folder; the copy goes into its folder backups. */
    readonly dataDir: string;
    readonly statfs?: SpaceProbe;
}

/** How many bytes our tables take in PostgreSQL, with their indexes. */
const bytesOf = (db: PostgresDb, tables: Iterable<string>): number =>
    Number(db.own(`SELECT ${[...tables].map((name) => `pg_total_relation_size('${ident(name)}')`).join(' + ')} AS "Bytes"`).get()!['Bytes']);

/** The copy before the first change of a migration: its path and bytes. Without room for it, or when it is not exact, the migration is refused. */
export function copyBeforeMigrate(db: PostgresDb, head: string, done: readonly Migration[], shape: readonly Part[], { dataDir, statfs }: CopyOptions): { readonly file: string; readonly bytes: number } {
    const off = `free some space and start again, or switch the copy off with ${COPY}=off`;
    // Twice, as PostgreSQL packs long texts and SQLite does not, and as the new tables need room as well, often on the same disk
    needRoom(dataDir, 2 * bytesOf(db, tableNames(done)) + 16 * MB, statfs, (has, need) => `${has}, the copy of the database before its tables are changed needs ${need} MB: ${off}`);
    try {
        const file = newBackup(dataDir, head, new Date(), 3, (path) => writeCopy(db, path, done, shape));
        return { file, bytes: databaseBytes(file) };
    } catch (error) {
        if (isFull(error)) throw new RefusedError(`the disk got full while the copy of the database was written to ${join(dataDir, 'backups')}: ${off}`);
        throw error;
    }
}
export const removeCopy = (file: string): void => rmSync(file, { force: true });

/** Puts every row and number of a file into the tables of a new database, in the transaction the connection is in, and compares them. */
export function fillFrom(db: PostgresDb, file: SqliteDb, tables: readonly CopiedTable[], rows: RowsOf = (table) => rowsOfFile(file, table)): Map<string, number> {
    for (const table of tables) {
        const name = ident(table.name), columns = table.columns.map((c) => c.name);
        // Those of the search, of the history and of what a write notes: the rows are no change of the app
        db.own(`ALTER TABLE ${name} DISABLE TRIGGER USER; DELETE FROM ${name}`).run();
        let page: Cells[] = [];
        for (const row of rows(table)) if (page.push(row) === PAGE) { insertMany(db, table.name, columns, page); page = []; }
        insertMany(db, table.name, columns, page);
        db.own(`ALTER TABLE ${name} ENABLE TRIGGER USER`).run();
    }
    for (const [name, last] of numbersIn(file, tables)) if (last > 0n)
        db.own("SELECT setval(CAST(pg_get_serial_sequence($1, 'Id') AS regclass), $2)").run(ident(name), last);
    return compare(db, file, tables, rows);
}
