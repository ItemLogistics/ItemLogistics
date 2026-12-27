// The database of an app that app.sh started (tests/e2e/app.sh), whichever it is (#50): the tests that look into the database of the
// running app, or fill it, open it here and nowhere else, so that none of them reads or fills a file the app does not use.
//
// It is the SQLite file inventory-dev.db in the data folder. With DB=postgres it is a database of its own in the PostgreSQL that
// tests/postgres/run.sh started (TEST_POSTGRES), named after the data folder. Such a test goes on naming the file (dbFile): the file only says which app
// is meant then. Any other file, such as a backup, is always SQLite.
//
// openAppDb(file) gives what node:sqlite's DatabaseSync has: prepare(sql) with get, all, run (with lastInsertRowid), isTransaction and close.
// The SQL has to be such as both databases know (docs/development.md). What only one of them has is behind a function here: the counters of
// the Ids (counterOf, countersOf, setCounter), the tables and their keys (tablesOf, keyOf), a write of its own (inWrite).
//
// As a program, for app.sh:
//   node app-db.mjs address <data dir>        the address of its PostgreSQL database, as ITEMLOGISTICS_DATABASE takes it
//   node app-db.mjs fresh <data dir>          a new, empty one; one that is there goes
//   node app-db.mjs ready <data dir>          makes one unless it is there. An inventory-dev.db in the folder is read into a new one first, all of it
//                                             as it is, and is then called inventory-dev.db.loaded: so a test can go on filling a SQLite file before the start
//   node app-db.mjs copy|move <dir> <new dir> its database under the name of another data folder, whose files are there already; one that is
//                                             there goes. No app may run on it
//   node app-db.mjs drop <data dir>
//   node app-db.mjs links <data dir>          with either database: fails when a row names one that is not there
//   node app-db.mjs locked <app log>          with either database: fails when a line of the log says that a write or read gave up on a lock
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { HEAD_NOTE } from '../../../server/src/db/audit-head-file.ts';
import { withImmediate } from '../../../server/src/db/db.ts';
import { connectTo, openDb } from '../../../server/src/db/open.ts';
import { DATABASE, placeText, readPlace } from '../../../server/src/db/place.ts';
import { PLACE_NOTE } from '../../../server/src/db/place-note.ts';
import { putBackAt } from '../../../server/src/db/postgres/put-back.ts';
import { linksOf } from '../../../server/src/db/start/tables.ts';

/** Whether the apps of this run have PostgreSQL. */
export const POSTGRES = process.env.DB === 'postgres';
if (!POSTGRES && process.env.DB && process.env.DB !== 'sqlite') throw new Error(`DB is ${process.env.DB}, not postgres or sqlite`);

const FILE = 'inventory-dev.db';
export const dbFile = dir => join(dir, FILE);
const isPostgres = file => POSTGRES && basename(file) === FILE;

/**
 * What the app logs when it gave up on a lock: only the text of the error, never its code. SQLite has one text for it. PostgreSQL has its own for a lock
 * that took too long, a deadlock and two writes that got in each other's way; the last two are of server/src/db/postgres/client.ts, for a connection nobody gave back.
 */
export const LOCKED = /database(?: table)? is locked|SQLITE_BUSY|lock timeout|deadlock|could not serialize|connections to .* are in use|no connection to .* was free within/i;

/** The name of the database of a data folder: letters, digits and _ only, so that it needs no quotes. */
const nameOf = dir => `app_${basename(resolve(dir)).toLowerCase().replaceAll(/[^a-z0-9]/g, '_')}`;
/** The address of a database of the PostgreSQL of this run. */
function addressOf(name) {
    const given = process.env.TEST_POSTGRES;
    if (!given) throw new Error('DB=postgres needs a PostgreSQL: start this with tests/postgres/run.sh');
    return given.replace(/^(postgres:\/\/[^/]*\/)[^?]*/, `$1${name}`);
}
export const appAddress = dir => addressOf(nameOf(dir));
const placeOf = address => readPlace({ [DATABASE]: address }, '');

const servers = new Map();
/** A connection to a database of PostgreSQL; the connections of this process to it stay open. */
function connect(name, options) {
    const place = placeOf(addressOf(name));
    if (!servers.has(name)) servers.set(name, connectTo(place, null));
    return openDb(place, options);
}

/** foreignKeys: whether SQLite looks at the links, as node:sqlite does by itself. The app never does, and PostgreSQL has none. */
export function openAppDb(file, { readOnly = false, timeoutMs = 5000, foreignKeys = true } = {}) {
    if (!isPostgres(file)) return new DatabaseSync(file, { readOnly, timeout: timeoutMs, enableForeignKeyConstraints: foreignKeys });
    const db = connect(nameOf(dirname(file)), { readOnly, timeoutMs }), prepare = db.prepare.bind(db);
    // As with SQLite, an INSERT says which Id its row got, and the next row follows an Id that the INSERT chose itself
    db.prepare = sql => {
        const [, table, columns] = /^\s*INSERT INTO "?(\w+)"?\s*(?:\(([^)]*)\))?/i.exec(sql) ?? [];
        if (table === undefined || counterName(db, table) === null) return prepare(sql);
        const adds = prepare(`${sql} RETURNING "Id"`), chosen = columns === undefined || /(^|[\s,"])Id([\s,"]|$)/.test(columns);
        return Object.assign(prepare(sql), { run(...values) {
            const ids = adds.all(...values).map(row => row.Id);
            if (chosen && ids.length > 0) setCounter(db, table, Math.max(counterOf(db, table) ?? 0, ...ids));
            return { changes: ids.length, lastInsertRowid: ids.at(-1) };
        } });
    };
    return db;
}

/** The database for the server's own functions (dbAccess, openDb): the file, or with PostgreSQL its place, to which this process is connected then. */
export function appAt(file) {
    if (isPostgres(file)) connect(nameOf(dirname(file)), { readOnly: true }).close();
    return isPostgres(file) ? placeOf(appAddress(dirname(file))) : file;
}

/** work(db) in one write that is saved whole or not at all and has the lock of the app's writes. Without foreign keys, as a row of an item that is gone needs. */
export function inWrite(file, work) {
    const db = openAppDb(file, { foreignKeys: false });
    try { return withImmediate(db, () => work(db)); } finally { db.close(); }
}

const counterNames = new Map();
/** What counts the Ids of a table in PostgreSQL; null: nothing does. */
function counterName(db, table) {
    const key = `${db.location()} ${table}`;
    if (!counterNames.has(key)) counterNames.set(key, db.postgres.own(`SELECT pg_get_serial_sequence(quote_ident($1), attname) AS "Counter" FROM pg_attribute
        WHERE attrelid = to_regclass(quote_ident($1)) AND attname = 'Id'`).get(table)?.Counter ?? null);
    return counterNames.get(key);
}

/** The highest Id the table has ever given out, also to a row that is gone; undefined before the first. */
export function counterOf(db, table) {
    if (db.postgres === undefined) return db.prepare('SELECT seq FROM sqlite_sequence WHERE name = ?').get(table)?.seq;
    const counter = counterName(db, table);
    return counter === null ? undefined : db.postgres.own('SELECT pg_sequence_last_value(CAST($1 AS regclass)) AS "Last"').get(counter).Last ?? undefined;
}
/** counterOf of every table (tablesOf) that has given out an Id: { table: Id }. */
export function countersOf(db) {
    if (db.postgres === undefined) return db.prepare("SELECT 1 AS n FROM sqlite_master WHERE name = 'sqlite_sequence'").get() === undefined ? {}
        : Object.fromEntries(db.prepare('SELECT name, seq FROM sqlite_sequence ORDER BY name').all().map(({ name, seq }) => [name, seq]));
    return Object.fromEntries(db.postgres.own(`SELECT relname AS name, pg_sequence_last_value(CAST(pg_get_serial_sequence(quote_ident(relname), 'Id') AS regclass)) AS seq
        FROM pg_class JOIN pg_attribute ON attrelid = pg_class.oid AND attname = 'Id'
        WHERE relkind = 'r' AND relnamespace = current_schema()::regnamespace AND relname <> 'AuditNoted' ORDER BY relname`)
        .all().filter(({ seq }) => seq !== null).map(({ name, seq }) => [name, seq]));
}
/** Lets the next Id follow this one; undefined: the next one is the first. */
export function setCounter(db, table, last) {
    if (db.postgres !== undefined) db.postgres.own('SELECT setval(CAST($1 AS regclass), CAST($2 AS BIGINT), $3 = \'yes\') AS "Last"').get(counterName(db, table), last ?? 1, last === undefined ? 'no' : 'yes');
    else if (last === undefined) db.prepare('DELETE FROM sqlite_sequence WHERE name = ?').run(table);
    else db.prepare('UPDATE sqlite_sequence SET seq = ? WHERE name = ?').run(last, table);
}

/**
 * Closes the gaps a request left in the Ids of PostgreSQL when it added rows and undid them, as a refused one does: SQLite has none, and the recorded
 * Ids of later rows count on that. before and after: what readRows (db-rows.mjs) gave around the request. No row may be on its way.
 */
export function closeGaps(file, before, after) {
    if (!POSTGRES) return;
    const gaps = Object.keys(after.sequence).filter(table => after.sequence[table] !== before.sequence[table] && after.top[table] <= (before.sequence[table] ?? 0));
    if (gaps.length > 0) inWrite(file, db => { for (const table of gaps) setCounter(db, table, before.sequence[table]); });
}

/** The names of the tables, but for the one PostgreSQL notes the changed rows of a write in. */
export const tablesOf = db => (db.postgres === undefined
    ? db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all()
    : db.postgres.own("SELECT relname AS name FROM pg_class WHERE relkind = 'r' AND relnamespace = current_schema()::regnamespace AND relname <> 'AuditNoted' ORDER BY relname").all())
    .map(({ name }) => name);
const keys = new Map();
/** The columns of a table's primary key, in the order of the key. Asked once for each table of PostgreSQL: it is read before and after every case. */
export function keyOf(db, table) {
    if (db.postgres === undefined) return db.prepare(`PRAGMA table_info("${table}")`).all().filter(c => c.pk > 0).sort((a, b) => a.pk - b.pk).map(({ name }) => name);
    const key = `${db.location()} ${table}`;
    if (!keys.has(key)) keys.set(key, db.postgres.own(`SELECT attname AS name FROM pg_index JOIN pg_attribute ON attrelid = indrelid AND attnum = ANY (indkey)
        WHERE indrelid = to_regclass(quote_ident($1)) AND indisprimary ORDER BY array_position(CAST(indkey AS smallint[]), attnum)`).all(table).map(({ name }) => name));
    return keys.get(key);
}

/** The links to nothing, "table.column -> table", each once. No connection of the app looks for them. */
export function brokenLinks(file) {
    const db = openAppDb(file, { readOnly: true });
    try {
        return linksOf().filter(({ table, column, to }) => db.prepare(`SELECT 1 AS n FROM "${table}" AS c WHERE c."${column}" IS NOT NULL
            AND NOT EXISTS (SELECT 1 FROM "${to}" AS p WHERE p."Id" = c."${column}") LIMIT 1`).get() !== undefined).map(({ table, column, to }) => `${table}.${column} -> ${to}`);
    } finally { db.close(); }
}

/** Runs one statement of the superuser, which cannot be in the database it is about. */
function asAdmin(sql) {
    const db = connect('postgres', { timeoutMs: 60_000 });
    try { return db.postgres.own(sql).all(); } finally { db.close(); }
}
const drop = dir => void asAdmin(`DROP DATABASE IF EXISTS ${nameOf(dir)} WITH (FORCE)`);
function fresh(dir) {
    drop(dir);
    asAdmin(`CREATE DATABASE ${nameOf(dir)}`);
}
/** The notes beside the data name its database: they go on being about it under its new name. */
function renamed(from, to) {
    for (const note of [HEAD_NOTE, PLACE_NOTE].map(name => join(to, name)).filter(existsSync))
        writeFileSync(note, readFileSync(note, 'utf8').replace(placeText(placeOf(appAddress(from))), placeText(placeOf(appAddress(to)))));
}
const COMMANDS = {
    address: dir => console.log(appAddress(dir)),
    fresh, drop,
    ready(dir) {
        const file = dbFile(dir);
        if (!existsSync(file)) {
            if (asAdmin(`SELECT 1 AS "There" FROM pg_database WHERE datname = '${nameOf(dir)}'`).length === 0) asAdmin(`CREATE DATABASE ${nameOf(dir)}`);
            return;
        }
        fresh(dir);
        const said = [];
        if (putBackAt(placeOf(appAddress(dir)), null, { from: resolve(file), how: 'as-it-is', log: (...line) => said.push(line) }) !== 0) throw new Error(`${file} was not read into PostgreSQL: ${JSON.stringify(said)}`);
        renameSync(file, `${file}.loaded`);
        for (const end of ['-wal', '-shm']) rmSync(file + end, { force: true });
    },
    copy(from, to) {
        drop(to);
        asAdmin(`CREATE DATABASE ${nameOf(to)} TEMPLATE ${nameOf(from)}`);
        renamed(from, to);
    },
    move(from, to) {
        drop(to);
        asAdmin(`ALTER DATABASE ${nameOf(from)} RENAME TO ${nameOf(to)}`);
        renamed(from, to);
    },
    links(dir) {
        const broken = brokenLinks(dbFile(dir));
        if (broken.length > 0) throw new Error(`rows of ${dir} name one that is not there: ${broken.join(', ')}`);
    },
    locked(file) {
        const lines = readFileSync(file, 'utf8').split('\n').filter(line => LOCKED.test(line));
        if (lines.length > 0) throw new Error(`${file} shows a locked database:\n${lines.join('\n')}`);
    },
};

if (import.meta.main) {
    const [command, dir, to, ...more] = process.argv.slice(2), two = command === 'copy' || command === 'move';
    if (!Object.hasOwn(COMMANDS, command ?? '') || !dir || two !== (to !== undefined) || more.length > 0) {
        console.error('usage: node app-db.mjs address|fresh|ready|drop|links <data dir> | locked <app log> | copy|move <data dir> <new data dir>');
        process.exitCode = 2;
    } else try { COMMANDS[command](dir, to); } catch (error) {
        console.error(`app-db.mjs ${command}: ${error.message}`);
        process.exitCode = 1;
    }
    for (const server of servers.values()) server.close();
}
