// The shape of a database as SQLite keeps it: the CREATE text of every table, index, view and trigger in sqlite_master.
// "Same shape" means the same text, which is stricter than comparing PRAGMA table_info: it also covers defaults,
// constraints, foreign keys, collations and the order of the columns. SQLite's own objects (sqlite_sequence,
// sqlite_stat*, the automatic indexes of UNIQUE and PRIMARY KEY constraints) follow from these and are left out.
import { all, ident, type Db } from './sqlite.ts';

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
    return all(db, "SELECT type, name, tbl_name, sql FROM sqlite_master WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite\\_%' ESCAPE '\\'")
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

/** Rows per table, for every table of the main schema. */
export function rowCounts(db: Db): Map<string, number> {
    const counts = new Map<string, number>();
    for (const o of readSchema(db).filter((x) => x.type === 'table')) {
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

/** The first lines of PRAGMA integrity_check, or null when it says ok. A check SQLite cannot even run is a problem. */
export function integrityProblem(db: Db): string | null {
    try {
        const said = all(db, 'PRAGMA integrity_check(20)').map((r) => String(Object.values(r)[0]));
        return said.length === 1 && said[0] === 'ok' ? null : said.slice(0, 5).join('; ').slice(0, 400);
    } catch (error) {
        return (error as Error).message;
    }
}
