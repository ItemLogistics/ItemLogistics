// The shape of a database as SQLite keeps it: the CREATE text of every table, index, view and trigger in sqlite_master.
// "Same shape" means the same text, which is stricter than comparing PRAGMA table_info: it also covers defaults,
// constraints, foreign keys, collations and the order of the columns. SQLite's own objects (sqlite_sequence,
// sqlite_stat*, the automatic indexes of UNIQUE and PRIMARY KEY constraints, the tables behind a virtual table) follow from
// these and are left out. The rows of the full-text search are made from the other tables, so nobody counts them, and damage in
// them alone is none (search-index.ts).
import { FORMAT, INDEX_NAMES, isDerived } from './search-names.ts';
import { all, ident, run, type Db } from './sqlite.ts';

export type Kind = 'table' | 'index' | 'view' | 'trigger';

export interface SchemaObject {
    readonly type: Kind;
    readonly name: string;
    readonly table: string;
    readonly sql: string;
}

/** Every object of the main schema that has a CREATE text of its own, tables first, each kind by name. */
export function readSchema(db: Db): SchemaObject[] {
    const order: Kind[] = ['table', 'index', 'view', 'trigger'];
    return all(db, "SELECT type, name, tbl_name, sql FROM sqlite_master WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite\\_%' ESCAPE '\\' "
        + "AND name NOT IN (SELECT name FROM pragma_table_list WHERE schema = 'main' AND type = 'shadow')")
        .map((r) => ({ type: r.type as Kind, name: String(r.name), table: String(r.tbl_name), sql: String(r.sql) }))
        .sort((a, b) => order.indexOf(a.type) - order.indexOf(b.type) || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}

export interface SchemaDifference {
    /** Objects of the expected shape that are missing or have another text. */
    readonly differs: SchemaObject[];
    /** Objects the expected shape does not have. */
    readonly extra: SchemaObject[];
}

const key = (o: SchemaObject): string => `${o.type} ${o.name}`.toLowerCase();

export function compareSchema(actual: readonly SchemaObject[], expected: readonly SchemaObject[]): SchemaDifference {
    const have = new Map(actual.map((o) => [key(o), o]));
    const want = new Set(expected.map(key));
    return {
        differs: expected.filter((o) => have.get(key(o))?.sql !== o.sql),
        extra: actual.filter((o) => !want.has(key(o))),
    };
}

/** Short text for a log line: "table InventoryItems, index IX_Clients_Number". */
export const describe = (objects: readonly SchemaObject[]): string =>
    objects.map((o) => `${o.type} ${o.name}`).join(', ') || 'none';

/** The columns of a table in their order, hidden and generated ones included. */
export const columnsOf = (db: Db, table: string): string[] =>
    all(db, `PRAGMA table_xinfo(${ident(table)})`).map((c) => String(c.name));

/** Rows per table, for every table of the main schema but those of the search. */
export function rowCounts(db: Db): Map<string, number> {
    const counts = new Map<string, number>();
    for (const o of readSchema(db).filter((x) => x.type === 'table' && !isDerived(x.name))) {
        counts.set(o.name, Number(all(db, `SELECT count(*) AS n FROM ${ident(o.name)}`)[0]!.n));
    }
    return counts;
}

/** The rows of sqlite_sequence, seq read as BigInt so that no value is rounded. */
export function sequences(db: Db): Map<string, bigint> {
    const exists = all(db, "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'sqlite_sequence'").length > 0;
    if (!exists) return new Map();
    const statement = db.prepare('SELECT name, seq FROM sqlite_sequence');
    statement.setReadBigInts(true);
    return new Map((statement.all() as { name: string; seq: bigint | null }[]).map((r) => [r.name, r.seq ?? 0n]));
}

/** Foreign key violations per "child -> parent", as PRAGMA foreign_key_check reports them. */
export function foreignKeyViolations(db: Db): Map<string, number> {
    const found = new Map<string, number>();
    for (const r of all(db, 'PRAGMA foreign_key_check')) {
        const k = `${String(r.table)} -> ${String(r.parent)}`;
        found.set(k, (found.get(k) ?? 0) + 1);
    }
    return found;
}

/** What SQLite says of an index of the search whose content does not fit together; its pages are checked as those of any table. */
const ONLY_INDEX = /^(malformed inverted index for FTS5 table |unable to validate the inverted index for FTS5 table |fts5: )/;
/** What it says when it cannot even open one, as the number of its format is another; then it checks nothing. */
const NOT_OPENED = /^invalid fts5 file format /;

/**
 * The first lines of PRAGMA integrity_check, or null when it says ok, or names nothing but the content of an index of the search,
 * which the app makes again. A line about a page counts always, also of an index: the page can belong to a table as well, and
 * making the index again would then destroy rows. A check SQLite cannot even run is a problem.
 */
export function integrityProblem(db: Db): string | null {
    try {
        return checked(db);
    } catch (error) {
        if (!NOT_OPENED.test((error as Error).message)) return (error as Error).message;
    }
    // Checked with the number it should have, which is then taken back
    try {
        run(db, 'SAVEPOINT integrity');
        db.enableDefensive(false);
        try {
            for (const name of INDEX_NAMES) run(db, `UPDATE ${ident(`${name}_config`)} SET v = ${FORMAT} WHERE k = 'version'`);
            return checked(db);
        } finally {
            db.enableDefensive(true);
            for (const back of ['ROLLBACK TO integrity', 'RELEASE integrity']) run(db, back);
        }
    } catch (error) {
        return (error as Error).message;
    }
}

function checked(db: Db): string | null {
    const said = all(db, 'PRAGMA integrity_check(20)').map((r) => String(Object.values(r)[0])).filter((line) => line !== 'ok' && !ONLY_INDEX.test(line));
    return said.length === 0 ? null : said.slice(0, 5).join('; ').slice(0, 400);
}
