// What a database holds, one line for each column, index, trigger and row, read from a file of SQLite and from PostgreSQL so that both can be
// compared; and the rows of a file as statements for PostgreSQL. For the tests of the migrations.
import assert from 'node:assert/strict';
import type { DatabaseSync } from 'node:sqlite';
import { readSchema } from '../src/db/schema.ts';
import { triggerOf } from './db-start-cases.ts';
import { psql } from './postgres-helpers.ts';

type Row = Record<string, unknown>;
const isSearch = (sql: string): boolean => sql.startsWith('CREATE VIRTUAL');
/** The table and the triggers that note the changed rows (db/postgres/noted.ts); SQLite does that by itself. postgres-history.test.ts looks at them. */
export const NOTING = { table: 'AuditNoted', trigger: /EXECUTE FUNCTION (?:public\.)?"TR_Audit_Note"\(\)/ };
/** Their rows are not compared: the ids have a time, and the queue of the search also depends on which triggers a part lets fire. */
const NOT_ROWS = ['SchemaMigrations', 'SearchQueue'];
/** Texts that each database writes in its own way: quotes, brackets, spaces and types that only PostgreSQL names. */
const plain = (sql: string): string => sql.replace(/::\w+/g, '').replace(/["()\s]/g, '').toLowerCase();
/** A default as its value: 0 and '0'. */
const valueOf = (text: unknown): string => (text === null ? 'none' : String(text).replace(/::\w+( COLLATE "C")?/g, '').replace(/^'(-?\d+)'$/, '$1'));

/** Every row of every table, by table; the text of the search has its number as "Id". */
export function rowsOfFile(db: DatabaseSync): Map<string, Row[]> {
    return new Map(readSchema(db).filter((o) => o.type === 'table').map(({ name, sql }) => [name,
        db.prepare(`SELECT ${isSearch(sql) ? 'rowid AS "Id", *' : '*'} FROM "${name}"`).all().map((r) => ({ ...r }))]));
}

const literal = (value: unknown): string => {
    if (value === null || typeof value === 'number') return String(value);
    assert.equal(typeof value, 'string', 'only numbers and texts are in the frozen database');
    return `'${String(value).replaceAll("'", "''")}'`;
};
/** The rows as they are: no trigger fires on them. */
export const insertsOf = (rows: ReadonlyMap<string, Row[]>): string => ['SET session_replication_role = replica', ...[...rows].flatMap(([table, list]) => [`DELETE FROM "${table}"`,
    ...list.map((row) => `INSERT INTO "${table}" (${Object.keys(row).map((c) => `"${c}"`).join(', ')}) VALUES (${Object.values(row).map(literal).join(', ')})`),
    ...(list.length > 0 && typeof list[0]!['Id'] === 'number' ? [`SELECT setval(s, (SELECT max("Id") FROM "${table}")) FROM pg_get_serial_sequence('"${table}"', 'Id') AS s WHERE s IS NOT NULL`] : [])]),
'SET session_replication_role = origin'].map((sql) => `${sql};\n`).join('');

/** One line for each column, index, trigger and row, sorted. */
export function factsOfFile(db: DatabaseSync): string[] {
    const facts: string[] = [];
    for (const { type, name, sql } of readSchema(db)) {
        if (type === 'index') facts.push(`index ${plain(sql.replace(/("\w+") COLLATE NOCASE/g, 'lower($1)'))}`);
        if (type === 'trigger') facts.push(`trigger ${triggerOf(sql).join(' ')}`);
        if (type !== 'table') continue;
        if (isSearch(sql)) facts.push(`column ${name}.Id bigint NO none key=1 own numbers: no`);
        for (const c of db.prepare(`PRAGMA table_xinfo("${name}")`).all().filter(({ hidden }) => Number(hidden) === 0)) {
            const key = Number(c['pk']);
            facts.push(`column ${name}.${c['name']} ${c['type'] === 'INTEGER' ? 'bigint' : 'text'} ${Number(c['notnull']) === 1 || key > 0 ? 'NO' : 'YES'} ${valueOf(c['dflt_value'])} key=${key}`
                // The "Id" of a table is a number that SQLite gives out; any other key is that of another table
                + ` own numbers: ${key > 0 && c['type'] === 'INTEGER' && (c['name'] === 'Id' || /AUTOINCREMENT/.test(sql)) ? 'BY DEFAULT' : 'no'}`);
        }
    }
    return [...facts, ...rowFacts(rowsOfFile(db))].sort();
}
const rowFacts = (rows: ReadonlyMap<string, Row[]>): string[] => [...rows].filter(([table]) => !NOT_ROWS.includes(table))
    .flatMap(([table, list]) => list.map((row) => `row ${table} ${JSON.stringify(Object.entries(row).sort(([a], [b]) => (a < b ? -1 : 1)))}`));

export function factsOfPostgres(database: string): string[] {
    const list = <T>(sql: string): T[] => psql(database, `SELECT to_json(x) FROM (${sql}) x`).split('\n').filter(Boolean).map((line) => JSON.parse(line) as T);
    const facts = list<{ f: string; d: string | null; k: number; o: string | null; i: string | null }>(`SELECT format('column %s.%s %s %s ', c.table_name, c.column_name, c.data_type, c.is_nullable) AS f, c.column_default AS d, coalesce(k.ordinal_position, 0) AS k, c.collation_name AS o, c.identity_generation AS i
        FROM information_schema.columns c LEFT JOIN (information_schema.key_column_usage k JOIN information_schema.table_constraints p ON p.constraint_name = k.constraint_name AND p.constraint_type = 'PRIMARY KEY')
        ON k.table_name = c.table_name AND k.column_name = c.column_name WHERE c.table_schema = 'public' AND c.table_name <> '${NOTING.table}'`)
        // Without COLLATE "C" a text sorts as the server's language does
        .map(({ f, d, k, o, i }) => `${f}${valueOf(d)} key=${k} own numbers: ${i ?? 'no'}${/ text /.test(f) && o !== 'C' ? ' without COLLATE "C"' : ''}`);
    for (const { f } of list<{ f: string }>("SELECT indexdef AS f FROM pg_indexes WHERE schemaname = 'public' AND indexname NOT LIKE '%\\_pkey'")) facts.push(`index ${plain(f.replace(' ON public.', ' ON ').replace(' USING btree', ''))}`);
    for (const { f, body } of list<{ f: string; body: string }>('SELECT pg_get_triggerdef(t.oid) AS f, p.prosrc AS body FROM pg_trigger t JOIN pg_proc p ON p.oid = t.tgfoid WHERE NOT t.tgisinternal'))
        // SQLite has no TRUNCATE
        if (!NOTING.trigger.test(f) && !/ BEFORE TRUNCATE ON (public\.)?"Audit(Entries|Values|Cuts)" FOR EACH STATEMENT /.test(f)) facts.push(`trigger ${f.replace(/^CREATE TRIGGER /, '').replace(' ON public.', ' ON ').replace(/ FOR EACH ROW EXECUTE FUNCTION .*$/, '')} ${body.replace(/^ BEGIN | END $/g, '')}`);
    const tables = psql(database, `SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_name <> '${NOTING.table}'`).split('\n').filter(Boolean);
    const rows = psql(database, tables.map((table) => `SELECT json_build_array('${table}', to_json(x)) FROM "${table}" x;`).join('\n')).split('\n').filter(Boolean).map((line) => JSON.parse(line) as [string, Row]);
    return [...facts, ...rowFacts(new Map(tables.map((table) => [table, rows.filter(([name]) => name === table).map(([, row]) => row)])))].sort();
}
