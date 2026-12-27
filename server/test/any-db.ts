// The database of a test (#50). A test that is for both databases asks testPlace for one (or signinDb, which puts three accounts into it),
// hands the place on to what it tests and opens it with openDb. So it names neither SQLite nor a file, and what it finds counts for both.
// It is a SQLite file, and a database of PostgreSQL when tests/postgres/run.sh has started one and says so in TEST_POSTGRES.
//
// - accessTo(place) is the access of the app, folderOf(place) the data folder of its server
// - execute runs several statements, and failing makes a write to a table fail; BEGIN IMMEDIATE takes the lock of the one writer
// - a row with an Id of its own that a test puts in counts as it does with SQLite: the next Id is behind it
// - commandFor(place) names the database to a command, workTime is the clock of a timing test
// - serverEnv(place) are the settings of a server on it; emptyPlace(t) has nothing in it, so that its first start sets it up
// - onlySqlite(why) are the options of a test about what only a SQLite file has
//
// What is for SQLite alone stands in sqlite-only.json with its reason, and every other test runs on both databases.
// tests/scripts/any-db.mjs changes older tests to this form, any-db.test.mjs checks the list.
import { DatabaseSync } from 'node:sqlite';
import { dirname, join } from 'node:path';
import { readChangeset, type Change } from '../src/audit/changeset.ts';
import { keyOf } from '../src/audit/things.ts';
import { all, columnsOf, run, type Db, type OpenOptions, type Statement } from '../src/db/db.ts';
import { connectTo, openDb as open } from '../src/db/open.ts';
import { DATABASE, fileOf as pathOf, placeAt, placeText, type At, type Place } from '../src/db/place.ts';
import { Postgres, type PostgresDb } from '../src/db/postgres/client.ts';
import { noteChanges } from '../src/db/postgres/noted.ts';
import { WRITER_LOCK } from '../src/db/postgres/writer.ts';
import { isBehindIndex, isDerived } from '../src/db/search-names.ts';
import { asSqlite } from '../src/db/sqlite.ts';
import { AUDIT_SETTING } from '../src/db/start/audit-triggers.ts';
import { linksOf } from '../src/db/start/tables.ts';
import { dbAccess, type DbAccess } from '../src/lib/db-access.ts';
import { currentDb, tempFolder } from './db-helpers.ts';
import { NOWHERE, onPostgres, ourDatabase } from './postgres-helpers.ts';

export type { At, Place };

/** Whether testPlace makes databases of PostgreSQL in this run: TEST_POSTGRES names one. */
export const POSTGRES = onPostgres.skip === false;
/** The options of a test about what only a SQLite file has, or what is another way with one. false: this one runs on both. */
export const onlySqlite = (why: string | false): { skip: string | false } => ({ skip: POSTGRES && why });

/** The data folders and the addresses of the databases of PostgreSQL, by placeText. */
const folders = new Map<string, string>(), addresses = new Map<string, string>();

/** A new database of this release for one test, with every table and no row. wal: SQLite keeps it as the server does. */
export function testPlace(t: { after(fn: () => void): void }, options: { wal?: boolean } = {}): Place {
    // Before the database: at the end of the test the programs in endsFirst end first
    const folder = tempFolder(t);
    if (POSTGRES) return known(ourDatabase(t), folder);
    const file = join(folder, 'inventory.db');
    currentDb(file, false);
    if (options.wal ?? true) {
        const db = open(file);
        run(db, 'PRAGMA journal_mode = WAL');
        db.close();
    }
    return { kind: 'sqlite', file };
}

const known = ({ place, address }: { place: Place; address: string }, folder: string): Place => {
    folders.set(placeText(place), folder);
    addresses.set(placeText(place), address);
    return place;
};

/** A place with nothing in it, not even a data folder, for a server or a command that begins there. */
export function emptyPlace(t: { after(fn: () => void): void }): Place {
    const folder = join(tempFolder(t), 'new', 'data');
    return POSTGRES ? known(ourDatabase(t, 'template0'), folder) : { kind: 'sqlite', file: join(folder, 'inventory.db') };
}

/** A connection of the test itself, with the rules of the server's: it waits for a lock, and there are no foreign keys. */
export function openDb(at: At, options: OpenOptions = {}): Db {
    const db = open(at, options);
    return db.postgres === undefined ? db : asInSqlite(db.postgres);
}

/** Lets a test write to PostgreSQL what it writes to SQLite: BEGIN IMMEDIATE, and rows with an Id, behind which the next Ids go on. */
function asInSqlite(db: PostgresDb): PostgresDb {
    const prepare = (sql: string): Statement => (Object.getPrototypeOf(db) as PostgresDb).prepare.call(db, sql);
    db.prepare = (sql) => {
        if (/^\s*BEGIN IMMEDIATE\s*$/.test(sql)) return db.own(LOCK);
        const statement = prepare(sql), table = /^\s*INSERT INTO "?(\w+)"? \([^)]*\bId\b/.exec(sql)?.[1];
        if (table === undefined) return statement;
        for (const way of ['run', 'get', 'all'] as const) {
            const real = statement[way] as (...values: unknown[]) => never;
            statement[way] = (...values: unknown[]) => { const done = real(...values); countOn(db, table); return done; };
        }
        return statement;
    };
    return db;
}
const LOCK = `BEGIN; SELECT pg_advisory_xact_lock(${WRITER_LOCK})`;

/** What counts the Ids of a table, and the name of the table as it was made; null: nothing does. The same in every database of a test. */
const counters = new Map<string, { readonly counter: string; readonly name: string } | null>();
/** SQLite counts on behind the highest Id a table has had. PostgreSQL does not see an Id that was given to it. */
function countOn(db: PostgresDb, table: string): void {
    let found = counters.get(table);
    if (found === undefined) {
        const row = db.own(`SELECT relname AS name, pg_get_serial_sequence(quote_ident(relname), 'Id') AS counter FROM pg_class JOIN pg_attribute ON attrelid = pg_class.oid AND attname = 'Id'
            WHERE lower(relname) = lower($1) AND relnamespace = current_schema()::regnamespace AND relkind = 'r'`).get(table);
        counters.set(table, found = typeof row?.['counter'] === 'string' ? { counter: row['counter'], name: String(row['name']) } : null);
    }
    if (found !== null) db.own(`SELECT count(setval(s, greatest(m, coalesce(pg_sequence_last_value(s), 0)))) FROM (SELECT CAST($1 AS regclass) AS s, (SELECT max("Id") FROM "${found.name}") AS m) AS q WHERE m > 0`).run(found.counter);
}

/** The access of the app to the database of a test, with its data folder. */
export const accessTo = (at: At, version: string | null = null): DbAccess => dbAccess(at, version, folderOf(at));

/** Runs one or several statements without values, one after the other, up to the first that fails. */
export function execute(db: Db, sql: string): void {
    if (db.postgres === undefined) return asSqlite(db).exec(sql);
    // Not in one message, as that would be one transaction. A ; in a text or a comment ends nothing
    for (const [statement] of sql.matchAll(/(?:'[^']*'|"[^"]*"|--[^\n]*|[^;'"])+/g)) if (statement.trim() !== '') run(db, statement);
}

/** Changes a table, an index or a trigger, each database in its own words; postgres: when they are others than those of SQLite. */
export function alter(at: At, sqlite: string, postgres = sqlite): void {
    const db = openDb(at, { timeoutMs: 10_000 });
    try { if (db.postgres === undefined) execute(db, sqlite); else db.postgres.own(postgres).run(); } finally { db.close(); }
}

/** What a new table of PostgreSQL needs besides so that the history notes its rows, for alter; SQLite notes those of every table. */
export const noting = (table: string): string =>
    `CREATE TRIGGER "TR_Audit_${table}" AFTER INSERT OR UPDATE OR DELETE ON "${table}" FOR EACH ROW WHEN (current_setting('${AUDIT_SETTING}', true) = 'on') EXECUTE FUNCTION "TR_Audit_Note"()`;

/** Makes each write of one kind ('BEFORE INSERT') to a table fail with a text, as a full disk does, until the function it gives is called. when: only for rows with it, such as NEW."Id" = 2. */
export function failing(at: At, kind: `${'BEFORE' | 'AFTER'} ${'INSERT' | 'UPDATE' | 'DELETE'}`, table: string, text: string, when?: string): () => void {
    const said = `'${text.replaceAll("'", "''")}'`, only = when === undefined ? '' : ` WHEN (${when})`;
    alter(at, `CREATE TRIGGER "Failing" ${kind} ON "${table}"${only} BEGIN SELECT RAISE(ABORT, ${said}); END`,
        `CREATE FUNCTION "Failing"() RETURNS trigger LANGUAGE plpgsql AS $x$ BEGIN RAISE EXCEPTION USING MESSAGE = ${said}; END $x$; CREATE TRIGGER "Failing" ${kind} ON "${table}" FOR EACH ROW${only} EXECUTE FUNCTION "Failing"()`);
    return () => alter(at, 'DROP TRIGGER "Failing"', 'DROP FUNCTION "Failing"() CASCADE');
}

/** Switches the triggers of the tables off whose name begins like this, as somebody who only has the database can; the function it gives switches them on again. */
export function triggersOff(db: Db, begins = ''): () => void {
    if (db.postgres !== undefined) {
        const own = (what: string): void => { for (const table of tablesOf(db)) if (table.startsWith(begins)) db.postgres!.own(`ALTER TABLE "${table}" ${what} TRIGGER USER`).run(); };
        own('DISABLE');
        return () => own('ENABLE');
    }
    const triggers = all(db, "SELECT name, sql FROM sqlite_schema WHERE type = 'trigger' AND substr(tbl_name, 1, length(?1)) = ?1", begins);
    for (const { name } of triggers) execute(db, `DROP TRIGGER "${String(name)}"`);
    return () => { for (const { sql } of triggers) execute(db, String(sql)); };
}

/** The rows that work changes on this connection, as the history reads them (audit/record.ts). PostgreSQL notes them only inside of a transaction. */
export function changesOf(db: Db, work: () => unknown): readonly Change[] {
    if (db.postgres !== undefined) {
        const take = noteChanges(db.postgres, true);
        work();
        return take(keyOf);
    }
    const session = asSqlite(db).createSession();
    try {
        work();
        return readChangeset(session.changeset());
    } finally {
        session.close();
    }
}

/** Every table of ours in the order of their names, but for those of the search, which are made from the others, and what PostgreSQL notes changed rows in. */
export const tablesOf = (db: Db): string[] => (db.postgres === undefined ? all(db, "SELECT name FROM sqlite_schema WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")
    : db.postgres.own("SELECT relname AS name FROM pg_class WHERE relkind = 'r' AND relnamespace = current_schema()::regnamespace AND relname <> 'AuditNoted'").all())
    .map(({ name }) => String(name)).filter((name) => !isDerived(name) && !isBehindIndex(name)).sort();

/** Every table with every row, but for the index of the search. */
export function whole(at: At): string {
    const db = openDb(at, { readOnly: true, timeoutMs: 10_000 });
    try {
        return JSON.stringify(tablesOf(db).map((name) => [name, all(db, `SELECT * FROM "${name}" ORDER BY ${columnsOf(db, name).map((column) => `"${column}"`).join(', ')}`)]));
    } finally { db.close(); }
}

/** The columns with a row that names one which is not there. No connection of the app checks this, and PostgreSQL has no such links. */
export function brokenLinks(at: At): string[] {
    const db = openDb(at, { timeoutMs: 10_000 });
    try {
        if (db.postgres === undefined) return all(db, 'PRAGMA foreign_key_check').map(({ table, parent }) => `${String(table)} -> ${String(parent)}`);
        const { postgres } = db;
        return linksOf().filter(({ table, column, to }) => postgres.own(`SELECT 1 FROM "${table}" AS c WHERE c."${column}" IS NOT NULL AND NOT EXISTS (SELECT 1 FROM "${to}" AS p WHERE p."Id" = c."${column}") LIMIT 1`).get() !== undefined)
            .map(({ table, to }) => `${table} -> ${to}`);
    } finally { db.close(); }
}

/** The data folder of the server whose database this is. */
export function folderOf(at: At): string {
    const place = placeAt(at), folder = place.kind === 'sqlite' ? dirname(place.file) : folders.get(placeText(place));
    if (folder === undefined) throw new Error(`${placeText(place)} is not from testPlace`);
    return folder;
}

/** How a command of server.mjs is told which database: --db with the file, or the address in the environment. */
export function commandFor(at: At): { readonly args: string[]; readonly env: Record<string, string> } {
    const place = placeAt(at);
    if (place.kind === 'sqlite') return { args: ['--db', place.file], env: {} };
    const address = addresses.get(placeText(place));
    if (address === undefined) throw new Error(`${placeText(place)} is not from testPlace`);
    return { args: [], env: { [DATABASE]: address } };
}

/** The settings that name this database and its data folder to a server. */
export const serverEnv = (at: At): Record<string, string> => ({ ITEMLOGISTICS_DATA: folderOf(at), ...commandFor(at).env });

/** What a timing test reads before and after, in ms. With SQLite the processor time counts, so other programs do not; PostgreSQL works in another process, so there it is the clock. */
export function workTime(): number {
    const { user, system } = process.cpuUsage();
    return POSTGRES ? performance.now() : (user + system) / 1000;
}

/** For a thread or a process of a test: what it opens at this place from now on goes to the database of the test, whose data folder this is. The function it gives ends its connections. */
export function joinPlace(at: At, folder: string): () => void {
    const place = placeAt(at);
    if (place.kind === 'sqlite') return () => {};
    folders.set(placeText(place), folder);
    const server = connectTo(place, null);
    return () => server.close();
}

/** The path of the SQLite file. A test that needs it says something about SQLite, so it says why (tests/scripts/any-db.mjs). */
export const fileOf = (at: At): string => pathOf(placeAt(at));

/**
 * Calls seen with each statement that is prepared from now on, whoever does it, until the function it gives is called. What seen throws is the error of that statement.
 * BEGIN IMMEDIATE and COMMIT are those of a write on PostgreSQL too.
 */
export function onPrepare(seen: (sql: string) => void): () => void {
    // Nothing is asked of the connection to nowhere
    const all = POSTGRES ? Object.getPrototypeOf(new Postgres(NOWHERE, null).open()) as Db : DatabaseSync.prototype as Db;
    const real = all.prepare, { own } = all as PostgresDb;
    if (POSTGRES) (all as PostgresDb).own = function (this: PostgresDb, text) {
        if (text.startsWith('BEGIN; SELECT pg_advisory_xact_lock')) seen('BEGIN IMMEDIATE'); else if (text === 'COMMIT' || text.startsWith('INSERT INTO "')) seen(text);
        return own.call(this, text);
    };
    all.prepare = function (this: Db, sql: string, ...rest: []) {
        seen(sql);
        return real.call(this, sql, ...rest);
    };
    return () => { all.prepare = real; if (POSTGRES) (all as PostgresDb).own = own; };
}

/** For a thread whose code is a text (eval): open(place) gives a connection to the database of a test with the same rules as openDb. */
export const THREAD_OPEN = `const open = async (place) => {
    if (place.kind === 'sqlite') return new (require('node:sqlite').DatabaseSync)(place.file, { timeout: 2_000, enableForeignKeyConstraints: false, defensive: true });
    const { Postgres } = await import(${JSON.stringify(new URL('../src/db/postgres/client.ts', import.meta.url).href)});
    const server = new Postgres(place, null), db = server.open(), prepare = db.prepare.bind(db), close = db.close.bind(db);
    return Object.assign(db, { prepare: (sql) => (sql === 'BEGIN IMMEDIATE' ? db.own(${JSON.stringify(LOCK)}) : prepare(sql)), close: () => { close(); server.close(); } });
};`;
