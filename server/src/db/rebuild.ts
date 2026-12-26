// converge(): brings the tables, indexes and triggers of a database to a target shape, the stored CREATE texts included, with
// SQLite's own way of changing a table (https://sqlite.org/lang_altertable.html#otheralter): create the new table under
// another name, copy the rows, drop the old one, rename the new one. Runs inside the migrator's transaction with
// foreign keys off; the migrator checks the whole result before it commits.
//
// What it refuses (throws), so that no data can go: a target table that is missing, a target column the table lacks
// unless it is in `mayAdd` (a new nullable column without a default: NULL in every row), a column the target lacks
// unless it is in `mayDrop` and empty, and a copy whose data differs from the old table's.
// What it keeps: every row with its rowid and values, the sqlite_sequence row of a rebuilt table exactly as it was (a
// copy would lower it to the highest id, and the id of a deleted row would be given out again), indexes of a rebuilt
// table that are not in the target, and every view and trigger that is not in the target (made again from their stored
// text). A trigger of the target that is missing or has another text is made from the target's. Views and triggers are
// dropped before the first table is rebuilt: RENAME checks every one of them, and one that names a table while it
// is dropped would stop the rebuild. So they are when links are emptied and no table is rebuilt: a trigger of an admin's
// own must not fire on that. One that cannot be made again on the new tables is a refusal; SQLite checks the
// columns of a view only when it is read, so a view on a dropped column comes back and fails when used.
//
// The migrator repairs with it what differs at a start, and then names no column that may be dropped, added or cleared. A
// migration that rebuilds a table names them.
import { createHash } from 'node:crypto';
import { columnsOf, readSchema, sequences, type SchemaObject } from './schema.ts';
import { all, ident, int, run, scalar, type Db } from './sqlite.ts';

export interface Target {
    readonly tables: readonly SchemaObject[];
    readonly indexes: readonly SchemaObject[];
    readonly triggers?: readonly SchemaObject[];
}

export interface ConvergeOptions {
    /** "Table.Column": columns that are dropped by a rebuild, when no row has a value in them. */
    readonly mayDrop?: ReadonlySet<string>;
    /** "Table.Column": foreign key columns whose orphans (a value with no parent row) are set to NULL. */
    readonly orphansToNull?: ReadonlySet<string>;
    /** "Table.Column": new nullable columns without a default that a table may lack; they are NULL in every row. */
    readonly mayAdd?: ReadonlySet<string>;
    note(event: string, fields: Record<string, string | number>): void;
}

export interface ConvergeResult {
    readonly rebuilt: string[];
    readonly indexes: string[];
}

/** A refusal; its `fields` go into the "refused" line, e.g. the `code` by which a restore says it in the admin's language (restore/run.ts). */
export class RefusedError extends Error {
    readonly fields: Readonly<Record<string, string | number>>;
    constructor(message: string, fields: Readonly<Record<string, string | number>> = {}) {
        super(message);
        this.fields = fields;
    }
}

/** sha256 over every row's rowid and values with their storage class, in rowid order (a rebuild keeps the rowids). */
function dataHash(db: Db, table: string, columns: readonly string[]): string {
    const select = columns.map((c) => `typeof(${ident(c)}), quote(${ident(c)})`).join(', ');
    const hash = createHash('sha256');
    for (const row of db.prepare(`SELECT rowid, ${select} FROM ${ident(table)} ORDER BY rowid`).iterate()) {
        hash.update(JSON.stringify(Object.values(row as object)));
        hash.update('\n');
    }
    return hash.digest('hex');
}

function rebuildTable(db: Db, target: SchemaObject, known: ReadonlySet<string>, options: ConvergeOptions): void {
    const name = target.name;
    const have = columnsOf(db, name);
    // The name is never stored
    const scratch = `${name}_rebuild`;
    const prefix = `CREATE TABLE ${ident(name)} (`;
    if (!target.sql.startsWith(prefix)) throw new RefusedError(`the target text of ${name} does not start with ${prefix}`);
    runCreate(db, `CREATE TABLE ${ident(scratch)} (${target.sql.slice(prefix.length)}`);
    const targetColumns = columnsOf(db, scratch);
    const added = targetColumns.filter((c) => !have.includes(c) && options.mayAdd?.has(`${name}.${c}`));
    for (const column of added) {
        const info = all(db, `PRAGMA table_info(${ident(scratch)})`).find((c) => c.name === column)!;
        if (Number(info.notnull) !== 0 || info.dflt_value !== null) {
            throw new RefusedError(`${name}.${column} cannot be added by a rebuild: it is not nullable without a default`);
        }
    }
    // The columns both have: copied, and compared before and after
    const want = targetColumns.filter((c) => !added.includes(c));
    const missing = want.filter((c) => !have.includes(c));
    if (missing.length) throw new RefusedError(`${name} lacks the column(s) ${missing.join(', ')}`);
    for (const column of have.filter((c) => !targetColumns.includes(c))) {
        if (!options.mayDrop?.has(`${name}.${column}`)) {
            throw new RefusedError(`${name}.${column} is not part of this version's tables; it is kept, so nothing is changed`);
        }
        const used = Number(scalar(db, `SELECT count(*) FROM ${ident(name)} WHERE ${ident(column)} IS NOT NULL`));
        if (used > 0) throw new RefusedError(`${name}.${column} would be dropped, but ${used} row(s) have a value in it`);
    }
    // The indexes of this table that the target does not know: DROP TABLE removes them, so they are made again.
    const keep = readSchema(db).filter((o) => o.table === name && o.type === 'index' && !known.has(o.name));
    // A table with an INTEGER PRIMARY KEY keeps its rowid in that column; any other one gets it copied as well.
    const key = all(db, `PRAGMA table_info(${ident(scratch)})`).filter((c) => Number(c.pk) > 0);
    const alias = key.length === 1 && String(key[0]!.type).toUpperCase() === 'INTEGER';
    const list = [...(alias ? [] : ['rowid']), ...want.map(ident)].join(', ');
    const before = dataHash(db, name, want);
    try {
        run(db, `INSERT INTO ${ident(scratch)} (${list}) SELECT ${list} FROM ${ident(name)}`);
    } catch (error) {
        // "NOT NULL constraint failed: InventoryItems_rebuild.Name" names the scratch table: say which table it is
        const message = (error as Error).message.replaceAll(`${scratch}.`, `${name}.`);
        throw new RefusedError(`the rows of ${name} do not fit its new shape: ${message}`);
    }
    run(db, `DROP TABLE ${ident(name)}`);
    run(db, `ALTER TABLE ${ident(scratch)} RENAME TO ${ident(name)}`);
    if (dataHash(db, name, want) !== before) throw new RefusedError(`the copy of ${name} does not hold the same data`);
    for (const object of keep) {
        runCreate(db, object.sql);
        options.note('kept', { table: name, index: object.name });
    }
    options.note('rebuilt', { table: name, rows: Number(scalar(db, `SELECT count(*) FROM ${ident(name)}`)) });
}

/** A CREATE statement; the text is stored as given. */
const runCreate = (db: Db, sql: string): void => {
    db.prepare(sql).run();
};

const CODE = "SELECT type, name, tbl_name, sql FROM sqlite_master WHERE type IN ('view', 'trigger') AND sql IS NOT NULL ORDER BY rowid";

export function converge(db: Db, target: Target, options: ConvergeOptions): ConvergeResult {
    const current = new Map(readSchema(db).map((o) => [`${o.type} ${o.name}`, o]));
    const sequenceBefore = sequences(db);
    const known = new Set(target.indexes.map((i) => i.name));
    const triggers = target.triggers ?? [];
    // SQLite takes names in any case for the same
    const ours = new Set(triggers.map((o) => o.name.toLowerCase()));
    const rebuilt: string[] = [];
    for (const table of target.tables) {
        const now = current.get(`table ${table.name}`);
        if (!now) throw new RefusedError(`the table ${table.name} is missing`);
        if (now.sql !== table.sql) rebuilt.push(table.name);
    }
    // In the order they were made, so that a view on a view finds it
    const code = rebuilt.length === 0 && !options.orphansToNull?.size ? [] : all(db, CODE).map((r) => ({
        type: String(r.type), name: String(r.name), table: String(r.tbl_name), sql: String(r.sql),
    }));
    // Triggers first: those on a view (INSTEAD OF) go with it
    for (const type of ['trigger', 'view']) for (const { name } of code.filter((o) => o.type === type)) run(db, `DROP ${type} ${ident(name)}`);
    for (const name of rebuilt) rebuildTable(db, target.tables.find((t) => t.name === name)!, known, options);
    // Before the views and triggers are back: a trigger of an admin's own must not fire on this clean-up.
    clearOrphans(db, options);
    for (const object of code) {
        if (object.type === 'trigger' && ours.has(object.name.toLowerCase())) continue;
        try {
            runCreate(db, object.sql);
        } catch (error) {
            throw new RefusedError(`the ${object.type} ${object.name} cannot be made again on the rebuilt tables: ${(error as Error).message}`);
        }
        options.note('kept', { table: object.table, [object.type]: object.name });
    }
    // Every rebuilt table gets back exactly the sequence row it had (or none).
    for (const name of rebuilt) {
        run(db, 'DELETE FROM sqlite_sequence WHERE name = ?', name);
        const seq = sequenceBefore.get(name);
        if (seq !== undefined) run(db, 'INSERT INTO sqlite_sequence (name, seq) VALUES (?, ?)', name, int(seq));
    }
    const indexes: string[] = [];
    const stored = new Map(readSchema(db).filter((o) => o.type === 'index').map((o) => [o.name, o]));
    for (const index of target.indexes) {
        const now = stored.get(index.name);
        if (now?.sql === index.sql) continue;
        if (now) run(db, `DROP INDEX ${ident(index.name)}`);
        runCreate(db, index.sql);
        if (!rebuilt.includes(index.table)) indexes.push(index.name);
    }
    // Last, so that none fires on what is done above
    const made = new Map(readSchema(db).filter((o) => o.type === 'trigger').map((o) => [o.name.toLowerCase(), o]));
    for (const trigger of triggers) {
        const now = made.get(trigger.name.toLowerCase());
        if (now?.sql === trigger.sql) continue;
        if (now) run(db, `DROP TRIGGER ${ident(now.name)}`);
        runCreate(db, trigger.sql);
    }
    return { rebuilt, indexes };
}

/** Values of the listed foreign key columns that point at no row are set to NULL; the count goes to the log. */
function clearOrphans(db: Db, options: ConvergeOptions): void {
    if (!options.orphansToNull) return;
    const cleared = new Map<string, number>();
    for (const violation of all(db, 'PRAGMA foreign_key_check')) {
        const table = String(violation.table);
        const fk = all(db, `PRAGMA foreign_key_list(${ident(table)})`).find((f) => Number(f.id) === Number(violation.fkid));
        const column = `${table}.${String(fk?.from)}`;
        if (!fk || !options.orphansToNull?.has(column) || violation.rowid === null) continue;
        run(db, `UPDATE ${ident(table)} SET ${ident(String(fk.from))} = NULL WHERE rowid = ?`, int(violation.rowid as number));
        cleared.set(column, (cleared.get(column) ?? 0) + 1);
    }
    for (const [column, rows] of cleared) options.note('orphans-cleared', { column, rows });
}
