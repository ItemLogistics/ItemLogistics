// The two parts of each migration do the same (#50): the frozen database of 1.0.0 goes through the parts for SQLite in a file and
// through those for PostgreSQL there, and both then have the same columns, keys, indexes, triggers and rows.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test, { type TestContext } from 'node:test';
import { postgresOf, type Migration } from '../src/db/migration.ts';
import { MIGRATIONS } from '../src/db/migrations.ts';
import { migrate } from '../src/db/migrator.ts';
import { readSchema } from '../src/db/schema.ts';
import { renderPostgresSql, renderStart } from '../src/db/schema-file.ts';
import { openDb } from '../src/db/sqlite.ts';
import { POSTGRES_START } from '../src/db/start/postgres.ts';
import { tempFolder } from './db-helpers.ts';
import { companies, frozenDb, language, shelves, V1, V2, V3 } from './db-next-cases.ts';
import { triggerOf } from './db-start-cases.ts';
import { onPostgres, psql, testDatabase } from './postgres-helpers.ts';

type Row = Record<string, unknown>;
const isSearch = (sql: string): boolean => sql.startsWith('CREATE VIRTUAL');
/** Their rows are not compared: the ids have a time, and the queue of the search also depends on which triggers a part lets fire. */
const NOT_ROWS = ['SchemaMigrations', 'SearchQueue'];
/** Texts that each database writes in its own way: quotes, brackets, spaces and types that only PostgreSQL names. */
const plain = (sql: string): string => sql.replace(/::\w+/g, '').replace(/["()\s]/g, '').toLowerCase();
/** A default as its value: 0 and '0'. */
const valueOf = (text: unknown): string => (text === null ? 'none' : String(text).replace(/::\w+( COLLATE "C")?/g, '').replace(/^'(-?\d+)'$/, '$1'));

/** Every row of every table, by table; the text of the search has its number as "Id". */
function rowsOfFile(db: DatabaseSync): Map<string, Row[]> {
    return new Map(readSchema(db).filter((o) => o.type === 'table').map(({ name, sql }) => [name,
        db.prepare(`SELECT ${isSearch(sql) ? 'rowid AS "Id", *' : '*'} FROM "${name}"`).all().map((r) => ({ ...r }))]));
}

const literal = (value: unknown): string => {
    if (value === null || typeof value === 'number') return String(value);
    assert.equal(typeof value, 'string', 'only numbers and texts are in the frozen database');
    return `'${String(value).replaceAll("'", "''")}'`;
};
/** The rows as they are: no trigger fires on them. */
const insertsOf = (rows: ReadonlyMap<string, Row[]>): string => ['SET session_replication_role = replica', ...[...rows].flatMap(([table, list]) => [`DELETE FROM "${table}"`,
    ...list.map((row) => `INSERT INTO "${table}" (${Object.keys(row).map((c) => `"${c}"`).join(', ')}) VALUES (${Object.values(row).map(literal).join(', ')})`),
    ...(list.length > 0 && typeof list[0]!['Id'] === 'number' ? [`SELECT setval(s, (SELECT max("Id") FROM "${table}")) FROM pg_get_serial_sequence('"${table}"', 'Id') AS s WHERE s IS NOT NULL`] : [])]),
'SET session_replication_role = origin'].map((sql) => `${sql};\n`).join('');

/** One line for each column, index, trigger and row, sorted. */
function factsOfFile(db: DatabaseSync): string[] {
    const facts: string[] = [];
    for (const { type, name, sql } of readSchema(db)) {
        if (type === 'index') facts.push(`index ${plain(sql.replace(/("\w+") COLLATE NOCASE/g, 'lower($1)'))}`);
        if (type === 'trigger') facts.push(`trigger ${triggerOf(sql).join(' ')}`);
        if (type !== 'table') continue;
        if (isSearch(sql)) facts.push(`column ${name}.Id bigint NO none key=1`);
        for (const c of db.prepare(`PRAGMA table_xinfo("${name}")`).all().filter(({ hidden }) => Number(hidden) === 0)) {
            const key = Number(c['pk']);
            facts.push(`column ${name}.${c['name']} ${c['type'] === 'INTEGER' ? 'bigint' : 'text'} ${Number(c['notnull']) === 1 || key > 0 ? 'NO' : 'YES'} ${valueOf(c['dflt_value'])} key=${key}`);
        }
    }
    return [...facts, ...rowFacts(rowsOfFile(db))].sort();
}
const rowFacts = (rows: ReadonlyMap<string, Row[]>): string[] => [...rows].filter(([table]) => !NOT_ROWS.includes(table))
    .flatMap(([table, list]) => list.map((row) => `row ${table} ${JSON.stringify(Object.entries(row).sort(([a], [b]) => (a < b ? -1 : 1)))}`));

function factsOfPostgres(database: string): string[] {
    const list = <T>(sql: string): T[] => psql(database, `SELECT to_json(x) FROM (${sql}) x`).split('\n').filter(Boolean).map((line) => JSON.parse(line) as T);
    const facts = list<{ f: string; d: string | null; k: number; o: string | null }>(`SELECT format('column %s.%s %s %s ', c.table_name, c.column_name, c.data_type, c.is_nullable) AS f, c.column_default AS d, coalesce(k.ordinal_position, 0) AS k, c.collation_name AS o
        FROM information_schema.columns c LEFT JOIN (information_schema.key_column_usage k JOIN information_schema.table_constraints p ON p.constraint_name = k.constraint_name AND p.constraint_type = 'PRIMARY KEY')
        ON k.table_name = c.table_name AND k.column_name = c.column_name WHERE c.table_schema = 'public'`)
        // Without COLLATE "C" a text sorts as the server's language does
        .map(({ f, d, k, o }) => `${f}${valueOf(d)} key=${k}${/ text /.test(f) && o !== 'C' ? ' without COLLATE "C"' : ''}`);
    for (const { f } of list<{ f: string }>("SELECT indexdef AS f FROM pg_indexes WHERE schemaname = 'public' AND indexname NOT LIKE '%\\_pkey'")) facts.push(`index ${plain(f.replace(' ON public.', ' ON ').replace(' USING btree', ''))}`);
    for (const { f, body } of list<{ f: string; body: string }>('SELECT pg_get_triggerdef(t.oid) AS f, p.prosrc AS body FROM pg_trigger t JOIN pg_proc p ON p.oid = t.tgfoid WHERE NOT t.tgisinternal'))
        facts.push(`trigger ${f.replace(/^CREATE TRIGGER /, '').replace(' ON public.', ' ON ').replace(/ FOR EACH ROW EXECUTE FUNCTION .*$/, '')} ${body.replace(/^ BEGIN | END $/g, '')}`);
    const tables = psql(database, "SELECT table_name FROM information_schema.tables WHERE table_schema = 'public'").split('\n').filter(Boolean);
    const rows = psql(database, tables.map((table) => `SELECT json_build_array('${table}', to_json(x)) FROM "${table}" x;`).join('\n')).split('\n').filter(Boolean).map((line) => JSON.parse(line) as [string, Row]);
    return [...facts, ...rowFacts(new Map(tables.map((table) => [table, rows.filter(([name]) => name === table).map(([, row]) => row)])))].sort();
}

/** What only one of the two has after the migrations behind the first; `before`: a change of the frozen rows. */
function differences(t: TestContext, migrations: readonly Migration[], before = ''): string[] {
    const file = join(tempFolder(t), 'inventory.db'), database = testDatabase(t), later = migrations.slice(1);
    frozenDb(file);
    const old = new DatabaseSync(file, { enableForeignKeyConstraints: false });
    old.exec(before);
    const rows = rowsOfFile(old);
    old.close();
    const said: unknown[] = [];
    assert.equal(migrate(file, { mode: 'start', migrations, log: (...line) => void said.push(line) }), 0, JSON.stringify(said.at(-1)));
    psql(database, `${renderStart(POSTGRES_START)}${insertsOf(rows)}${later.flatMap(postgresOf).map((sql) => `${sql};\n`).join('')}`);
    const db = openDb(file, { readOnly: true });
    try {
        const sqlite = factsOfFile(db), postgres = factsOfPostgres(database);
        assert.ok(sqlite.length > 500, String(sqlite.length));
        return [...sqlite.filter((f) => !postgres.includes(f)).map((f) => `only SQLite: ${f}`), ...postgres.filter((f) => !sqlite.includes(f)).map((f) => `only PostgreSQL: ${f}`)];
    } finally {
        db.close();
    }
}

test('the parts of each migration of this release do the same to the frozen database', onPostgres, (t) => {
    assert.deepEqual(differences(t, MIGRATIONS), []);
});

test('so do those of the invented ones', onPostgres, (t) => {
    assert.deepEqual(differences(t, V3), []);
    assert.deepEqual(differences(t, [...V1, shelves], 'UPDATE Locations SET ParentId = 77 WHERE Id = 2'), []);
});

test('a part for PostgreSQL that does something else is found', onPostgres, (t) => {
    const [table, index, notes, weight, client] = postgresOf(companies) as [string, string, string, string, string];
    const planted: readonly (readonly [statements: readonly string[], found: RegExp])[] = [
        [[table, index, notes, 'ALTER TABLE "InventoryItems" ADD COLUMN "Wieght" text COLLATE "C" NULL', client], /InventoryItems\.Weight bigint YES.*InventoryItems\.Wieght text YES/s],
        [[table, index, notes, `${weight} DEFAULT 0`, client], /InventoryItems\.Weight bigint YES 0/],
        [[table, index, notes, weight], /Clients\.FirstName text NO/],
        [[table.replace(' COLLATE "C"', ''), index, notes, weight, client], /ClientNotes\.Text text NO none key=0 without COLLATE/],
        [[table, notes, weight, client], /only SQLite: index createindexix_clientnotes_clientid/],
        [[table, index, notes.replace('"Notes" FROM', '"FirstName" FROM'), weight, client], /only PostgreSQL: row ClientNotes/],
        [[table, index, notes, weight, client, 'DROP TRIGGER "TR_AuditEntries_Update" ON "AuditEntries"'], /only SQLite: trigger "TR_AuditEntries_Update"/],
        [[table, index, notes, weight, client, 'CREATE OR REPLACE FUNCTION "TR_AuditEntries_Insert"() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NEW; END $$'], /only PostgreSQL: trigger "TR_AuditEntries_Insert" .* RETURN NEW;/],
    ];
    for (const [postgres, found] of planted) assert.match(differences(t, [...V1, { ...companies, postgres }]).join('\n'), found);
    assert.match(differences(t, [...V2, { ...language, postgres: postgresOf(language).slice(0, 1) }]).join('\n'), /only SQLite: row AppSettings .*next\.language/);
});

test('a new PostgreSQL database has the shape of one that was brought up to date', onPostgres, (t) => {
    const old = testDatabase(t), fresh = testDatabase(t);
    psql(old, `${renderStart(POSTGRES_START)}${[companies, language].flatMap(postgresOf).map((sql) => `${sql};\n`).join('')}`);
    psql(fresh, renderPostgresSql(V3));
    assert.deepEqual(factsOfPostgres(old), factsOfPostgres(fresh));
});
