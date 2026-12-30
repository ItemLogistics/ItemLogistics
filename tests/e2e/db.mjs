// The database of a running app for a test that looks into it or fills it (#50): the SQLite file, or with DB=postgres the database of its own that
// app.sh gave it (tests/contract/lib/app-db.mjs). No test opens the file itself: it would read or fill one that the app does not use, and stay green.
//
//   const d = openDb(dbFile(port)); try { d.prepare('select Name from Tags where Id=?').get(1); } finally { d.close(); }
//
// It takes what node:sqlite's DatabaseSync takes, and the SQL is such as both databases know (docs/development.md). Four things are done here for PostgreSQL,
// so that a test can write as it always did: "insert or replace" becomes its ON CONFLICT, LIKE gets the lower() that says what SQLite does by itself, all() of an
// INSERT works as run() does, and exec() runs several statements. Any other file, such as a backup, is always SQLite.
import { dirname } from 'node:path';
import { brokenLinks, inWrite, openAppDb, POSTGRES } from '../contract/lib/app-db.mjs';
import { columnsOf, insertMany } from '../../server/src/db/db.ts';
import { NAMES } from '../../server/src/db/postgres/client.ts';
import { translate } from '../../server/src/db/postgres/translate.ts';
import { licenceKeys } from '../../server/src/stock/licence-key.ts';
import { dbFile } from './lib.mjs';
import { likeBoth, orReplace } from './statements.mjs';
export { brokenLinks, columnsOf, insertMany, inWrite, POSTGRES };

/** A moment (ms) as the tables have it, in UTC. */
export const timeText = ms => new Date(ms).toISOString().slice(0, 19).replace('T', ' ');
/** Takes the triggers of a table away for good, as somebody who has the database past the app can. */
export function dropTriggers(db, table) {
  if (db.postgres !== undefined) return void db.postgres.own(`ALTER TABLE "${table}" DISABLE TRIGGER USER`).run();
  for (const { name } of db.prepare("select name from sqlite_schema where type='trigger' and tbl_name=?").all(table)) db.exec(`drop trigger "${name}"`);
}

/** Lets the database itself run a statement after each row that is added to a table, until the function it gives is called. */
export function onInsert(file, table, statement) {
  const own = (sqlite, postgres) => { const db = openDb(file); try { if (db.postgres === undefined) db.exec(sqlite); else db.postgres.own(postgres).run(); } finally { db.close(); } };
  own(`create trigger TestInsert after insert on ${table} begin ${statement}; end`, `CREATE FUNCTION "TestInsert"() RETURNS trigger LANGUAGE plpgsql AS $x$ BEGIN ${translate(statement, NAMES).text}; RETURN NULL; END $x$;
    CREATE TRIGGER "TestInsert" AFTER INSERT ON "${table}" FOR EACH ROW EXECUTE FUNCTION "TestInsert"()`);
  return () => own('drop trigger TestInsert', 'DROP FUNCTION "TestInsert"() CASCADE');
}

/** The data folder of an app. */
export const dataDir = port => dirname(dbFile(port));
/** The licence key that an app has stored encrypted, as openLicenceKey(port, row.LicenceKey); null: none. One that cannot be read is said so. */
export const openLicenceKey = (port, stored) => { if (stored === null) return null; const found = licenceKeys(() => dataDir(port), () => {}).open(stored); return found.key ?? `NOT READ: ${found.why}`; };
/** A licence key as the app would store it, for a row that a test writes itself. */
export const sealLicenceKey = (port, key) => licenceKeys(() => dataDir(port), () => {}).encrypt(key);

/** timeout: how long a statement waits for a lock of the app, in ms. */
export function openDb(file, { readOnly = false, timeout = 20000, foreignKeys = true } = {}) {
  const db = openAppDb(file, { readOnly, timeoutMs: timeout, foreignKeys });
  if (db.postgres === undefined) return db;
  const prepare = db.prepare;
  db.prepare = sql => {
    const statement = prepare(likeBoth(orReplace(sql)));
    return /^\s*insert\b/i.test(sql) && !/\breturning\b/i.test(sql) ? Object.assign(statement, { all: (...values) => { statement.run(...values); return []; } }) : statement;
  };
  // A ; in a text ends nothing
  db.exec = text => { for (const [sql] of text.matchAll(/(?:'[^']*'|"[^"]*"|[^;'"])+/g)) if (sql.trim() !== '') db.prepare(sql).run(); };
  return db;
}

// For a shell test: node db.mjs <port> <sql> [values...] prints each row as a line of JSON
if (import.meta.main) {
  const [port, sql, ...values] = process.argv.slice(2), db = openDb(dbFile(port));
  try { for (const row of db.prepare(sql).all(...values)) console.log(JSON.stringify(row)); } finally { db.close(); }
}
