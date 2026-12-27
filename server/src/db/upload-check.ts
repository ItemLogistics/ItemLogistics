// What an uploaded file must have to be a backup of this app (`migrate --for-restore`), looked at once PRAGMA
// integrity_check found it intact and before its tables are brought up to date, which would make an empty file one too.
import { readSchema, type Kind, type SchemaObject } from './schema.ts';
import { all, ident, scalar, type Db } from './sqlite.ts';

/**
 * Why the file is no backup, or null: it lacks the table of the items, or a user, as nobody could sign in then. A table
 * that is missing or cannot be read is a finding, not a crash.
 */
export function notABackup(db: Db): string | null {
    try {
        scalar(db, 'SELECT count(*) FROM InventoryItems');
        return scalar(db, 'SELECT count(*) FROM Users') === 0 ? 'the backup has no user, so nobody could sign in' : null;
    } catch (error) {
        return `not a database of this app: ${(error as Error).message}`;
    }
}

/**
 * The views and triggers of the file that are not exactly ones of this release (`head`): same name, table and text. It goes
 * by every row of sqlite_master, whatever its name or the case of its type, as SQLite runs those all the same.
 */
export function strangeCode(db: Db, head: readonly SchemaObject[]): SchemaObject[] {
    return all(db, "SELECT lower(type) AS type, name, tbl_name, sql FROM sqlite_master WHERE lower(type) NOT IN ('table', 'index') ORDER BY name")
        .map((r) => ({ type: String(r.type) as Kind, name: String(r.name), table: String(r.tbl_name), sql: String(r.sql) }))
        .filter((o) => !head.some((h) => h.type === o.type && h.name === o.name && h.table === o.table && h.sql === o.sql));
}

/**
 * The tables of this release (`head`) with an Id that the app and its search cannot read. The history says it itself (audit/chain.ts), and a
 * counter alone is no reason, as the restore puts that right (restore/keep.ts).
 */
export function idsTooHigh(db: Db, head: readonly SchemaObject[]): string[] {
    const here = new Set(readSchema(db).map(({ name }) => name)), beyond = BigInt(Number.MAX_SAFE_INTEGER);
    return head.filter(({ type, name, sql }) => type === 'table' && name !== 'AuditEntries' && here.has(name) && sql.includes(' AUTOINCREMENT')).map(({ name }) => name)
        .filter((name) => scalar(db, `SELECT EXISTS (SELECT 1 FROM ${ident(name)} WHERE Id > ${beyond})`) === 1);
}
