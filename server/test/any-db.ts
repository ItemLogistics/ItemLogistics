// The database of a test (#50). A test that is for both databases asks testPlace for one (or signinDb, which puts three accounts into it),
// hands the place on to what it tests and opens it with openDb. So it names neither SQLite nor a file, and what it finds counts for both.
//
// What is for SQLite alone stands in sqlite-only.json with its reason. Files that are not ready for PostgreSQL yet stand in not-yet.json with
// the pull request of #50 that takes them out. tests/scripts/any-db.mjs changes older tests to this form, any-db.test.mjs checks the lists.
import { DatabaseSync } from 'node:sqlite';
import { dirname, join } from 'node:path';
import { run, type Db, type OpenOptions } from '../src/db/db.ts';
import { openDb as open } from '../src/db/open.ts';
import { fileOf as pathOf, placeAt, type At, type Place } from '../src/db/place.ts';
import { asSqlite } from '../src/db/sqlite.ts';
import { currentDb, tempFolder } from './db-helpers.ts';

export type { At, Place };

/** A new database of this release for one test, with every table and no row. wal: SQLite keeps it as the server does. */
export function testPlace(t: { after(fn: () => void): void }, options: { wal?: boolean } = {}): Place {
    const file = join(tempFolder(t), 'inventory.db');
    currentDb(file, false);
    if (options.wal ?? true) {
        const db = open(file);
        run(db, 'PRAGMA journal_mode = WAL');
        db.close();
    }
    return { kind: 'sqlite', file };
}

/** A connection of the test itself, with the rules of the server's: it waits for a lock, and there are no foreign keys. */
export const openDb = (at: At, options: OpenOptions = {}): Db => open(at, options);

/** Runs one or several statements without values, one after the other, up to the first that fails. */
export const execute = (db: Db, sql: string): void => asSqlite(db).exec(sql);

/** The data folder of the server whose database this is. */
export const folderOf = (at: At): string => dirname(fileOf(at));

/** The path of the SQLite file. A test that needs it says something about SQLite: any-db.mjs --left lists these places. */
export const fileOf = (at: At): string => pathOf(placeAt(at));

/** Calls seen with each statement that is prepared from now on, whoever does it, until the function it gives is called. What seen throws is the error of that statement. */
export function onPrepare(seen: (sql: string) => void): () => void {
    const real = DatabaseSync.prototype.prepare;
    DatabaseSync.prototype.prepare = function (this: DatabaseSync, sql: string, ...rest) {
        seen(sql);
        return real.call(this, sql, ...rest);
    };
    return () => { DatabaseSync.prototype.prepare = real; };
}

/** For a thread whose code is a text (eval): open(place) gives a connection to the database of a test with the same rules as openDb. */
export const THREAD_OPEN = `const open = async ({ file }) => new (require('node:sqlite').DatabaseSync)(file, { timeout: 2_000, enableForeignKeyConstraints: false, defensive: true });`;
