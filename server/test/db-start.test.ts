// The start schema (src/db/start): the SQLite text gives today's tables but for the differences named here, the PostgreSQL text gives the
// same tables, the generated file is up to date, and the triggers do what they should.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { readSchema } from '../src/db/schema.ts';
import { renderStart } from '../src/db/schema-file.ts';
import { INDEX_NAMES } from '../src/db/search-names.ts';
import { runScript } from '../src/db/sqlite.ts';
import { POSTGRES_START } from '../src/db/start/postgres.ts';
import { SEARCH_INDEXES, SEARCH_TABLES } from '../src/db/start/search.ts';
import { SQLITE_START } from '../src/db/start/sqlite.ts';
import { INDEXES, linksOf, TABLES } from '../src/db/start/tables.ts';
import { HISTORY_CASES, SEARCH_CASES, type Case } from './db-start-cases.ts';
import { CURRENT_SQL } from './db-helpers.ts';

type T = { after(fn: () => void): void };
const CURRENT_POSTGRES = new URL('../../schema/postgres/current.sql', import.meta.url);

function made(t: T, sql: string): DatabaseSync {
    const db = new DatabaseSync(':memory:', { enableForeignKeyConstraints: false });
    t.after(() => db.close());
    runScript(db, sql);
    return db;
}
const start = (t: T): DatabaseSync => made(t, renderStart(SQLITE_START));

/** Every fact about a database, one line each: tables, columns in their order, keys, links, indexes, triggers, rows. */
function factsOf(db: DatabaseSync): string[] {
    const facts: string[] = [];
    const rows = (sql: string): Record<string, unknown>[] => db.prepare(sql).all() as Record<string, unknown>[];
    for (const { name, wr, strict } of rows("SELECT name, wr, strict FROM pragma_table_list WHERE schema = 'main' AND type = 'table' AND name NOT LIKE 'sqlite%' ORDER BY name")) {
        const sql = String(rows(`SELECT sql FROM sqlite_master WHERE type = 'table' AND name = '${name}'`)[0]!['sql']);
        facts.push(`table ${name} autoincrement=${/\bAUTOINCREMENT\b/.test(sql)} without_rowid=${wr} strict=${strict} more=${/\b(CHECK|COLLATE|UNIQUE|GENERATED|ON CONFLICT)\b/.test(sql)}`);
        let before = 'first';
        for (const c of rows(`PRAGMA table_xinfo("${name}")`)) {
            facts.push(`column ${name}.${c['name']} after ${before}: ${c['type']} notnull=${c['notnull']} default=${c['dflt_value']} key=${c['pk']} hidden=${c['hidden']}`);
            before = String(c['name']);
        }
        for (const l of rows(`PRAGMA foreign_key_list("${name}")`)) facts.push(`link ${name}.${l['from']} -> ${l['table']}.${l['to']} delete=${l['on_delete']} update=${l['on_update']} match=${l['match']}`);
    }
    // The text of an index, trigger or table of the search counts as it is, but for a line break in an index
    for (const o of readSchema(db)) if (o.type !== 'table' || o.sql.startsWith('CREATE VIRTUAL')) facts.push(o.type === 'index' ? o.sql.replace(/\s+/g, ' ') : o.sql);
    for (const table of ['AppSettings', 'NodeState', 'SchemaMigrations']) for (const row of rows(`SELECT * FROM "${table}"`)) facts.push(`row ${table} ${JSON.stringify(row)}`);
    return facts;
}

test('the SQLite text gives the tables of schema/sqlite/current.sql but for what is left out on purpose', (t) => {
    const today = factsOf(made(t, readFileSync(CURRENT_SQL, 'utf8'))), now = factsOf(start(t));
    const open = 'CREATE UNIQUE INDEX "IX_CheckoutRecords_UnitId_Open" ON "CheckoutRecords" ("UnitId") WHERE "UnitId" IS NOT NULL AND ("CheckedInAt" IS NULL OR ';
    assert.deepEqual(today.filter((f) => !now.includes(f) && !f.startsWith('row SchemaMigrations')), [
        // The sender is always this server
        'column Notifications.Source after Payload: TEXT notnull=1 default=null key=0 hidden=0',
        'column Notifications.CreatedAt after Source: INTEGER notnull=1 default=null key=0 hidden=0',
        // The mark of a sign-in from the server before this one
        'column Sessions.Bridged after EndedAt: INTEGER notnull=1 default=0 key=0 hidden=0',
        // The same condition, as PostgreSQL reads it too
        `${open}"IsLost")`,
        'row AppSettings {"Id":1,"Key":"usage.prompt.resolved","Value":"true","UpdatedAt":"2000-01-01T00:00:00.0000000Z"}',
    ]);
    assert.deepEqual(now.filter((f) => !today.includes(f)), [
        'column Notifications.CreatedAt after Payload: INTEGER notnull=1 default=null key=0 hidden=0',
        `${open}"IsLost" <> 0)`,
        'row SchemaMigrations {"Id":"v0001_start","AppliedAt":"2000-01-01 00:00:00"}',
    ]);
    assert.equal(new Set(now).size, now.length);
    const count = (kind: string): number => readSchema(start(t)).filter((o) => o.type === kind).length;
    assert.deepEqual([count('table'), count('index'), count('trigger')], [43, 55, 48]);
});

test('each SQLite table begins as a rebuild needs it, and its keys have no names', () => {
    for (const sql of SQLITE_START.tables.filter((s) => !s.startsWith('CREATE VIRTUAL'))) {
        assert.match(sql, /^CREATE TABLE "\w+" \(\n/);
        assert.doesNotMatch(sql, /CONSTRAINT/);
    }
});

test('schema/postgres/current.sql is what the description gives (cd server && npm run schema writes it)', () => {
    assert.equal(readFileSync(CURRENT_POSTGRES, 'utf8'), renderStart(POSTGRES_START));
});

test('the PostgreSQL text has the columns, keys and indexes of the SQLite database', (t) => {
    const db = start(t), numbers = new Set(['AuditValues', 'CheckPlaces', 'CheckRecords']);
    const text = readFileSync(CURRENT_POSTGRES, 'utf8');
    const body = (name: string): string[] => new RegExp(`^CREATE TABLE "${name}" \\(\\n([^;]*)\\n\\);$`, 'm').exec(text)![1]!.split('\n').map((l) => l.trim().replace(/,$/, ''));
    const tables = readSchema(db).filter((o) => o.type === 'table');
    assert.equal([...text.matchAll(/^CREATE TABLE /gm)].length, tables.length);
    for (const { name, sql } of tables) {
        const columns = db.prepare(`PRAGMA table_xinfo("${name}")`).all().filter((c) => Number(c['hidden']) === 0);
        if (sql.startsWith('CREATE VIRTUAL')) {
            assert.deepEqual(body(name), ['"Id" bigint PRIMARY KEY', ...columns.map((c) => `"${c['name']}" text COLLATE "C" NULL`)]);
            continue;
        }
        const several = columns.filter((c) => Number(c['pk']) > 0).length > 1;
        const want = columns.map((c) => {
            const type = c['type'] === 'INTEGER' ? 'bigint' : 'text COLLATE "C"';
            if (Number(c['pk']) === 1 && !several) return `"${c['name']}" ${type}${type === 'bigint' && !numbers.has(name) ? ' GENERATED BY DEFAULT AS IDENTITY' : ''} PRIMARY KEY`;
            return `"${c['name']}" ${type} ${Number(c['notnull']) === 1 ? 'NOT ' : ''}NULL${c['dflt_value'] === null ? '' : ` DEFAULT ${c['dflt_value']}`}`;
        });
        const key = columns.filter((c) => Number(c['pk']) > 0).sort((a, b) => Number(a['pk']) - Number(b['pk'])).map((c) => `"${c['name']}"`);
        assert.deepEqual(body(name), several ? [...want, `PRIMARY KEY (${key.join(', ')})`] : want, name);
    }
    const indexes = readSchema(db).filter((o) => o.type === 'index').map((o) => o.sql.replace(/("\w+") COLLATE NOCASE/, 'lower($1)'));
    assert.deepEqual([...text.matchAll(/^(CREATE (?:UNIQUE )?INDEX .*);$/gm)].map((m) => m[1]!).sort(), indexes.sort());
    // PostgreSQL cuts a longer name off, and two could become the same
    for (const [, name] of text.matchAll(/"(\w+)"/g)) assert.ok(name!.length <= 63, name);
    assert.doesNotMatch(text, /REFERENCES|AUTOINCREMENT|NOCASE|RAISE\(|ifnull|boolean/i);
});

test('each PostgreSQL trigger calls a function that is there and does what the SQLite trigger does', (t) => {
    // A trigger as its name, when it runs, and the body of its function
    const want = readSchema(start(t)).filter((o) => o.type === 'trigger').map(({ sql }) => {
        const [, name, when, event, condition, does] = /^CREATE TRIGGER ("\w+") ((?:BEFORE|AFTER) (\w+).*? ON "\w+") (?:WHEN (.*) )?BEGIN (.*) END$/.exec(sql)!;
        const body = does!.replace(/^SELECT RAISE\(ABORT, ('[^']+')\);$/, 'RAISE EXCEPTION $1;');
        if (when!.startsWith('AFTER')) return [name, when, `${body} RETURN NULL;`];
        return [name, when, condition ? `IF ${condition.replaceAll('ifnull(', 'coalesce(')} THEN ${body} END IF; RETURN ${event === 'DELETE' ? 'OLD' : 'NEW'};` : body];
    });
    const functions = new Map<string, string>(), called = new Set<string>(), got: string[][] = [];
    for (const [line] of readFileSync(CURRENT_POSTGRES, 'utf8').matchAll(/^CREATE (?:FUNCTION|TRIGGER) .*$/gm)) {
        const its = /^CREATE FUNCTION ("\w+")\(\) RETURNS trigger LANGUAGE plpgsql AS \$\$ BEGIN (.*) END \$\$;$/.exec(line);
        if (its) { functions.set(its[1]!, its[2]!); continue; }
        const [, name, when, calls] = /^CREATE TRIGGER ("\w+") (.*) FOR EACH ROW EXECUTE FUNCTION ("\w+")\(\);$/.exec(line) ?? assert.fail(line);
        assert.ok(functions.has(calls!), `${name} calls ${calls}, which is not there yet`);
        called.add(calls!);
        got.push([name!, when!, functions.get(calls!)!]);
    }
    assert.deepEqual(got.sort(), want.sort());
    assert.deepEqual([...functions.keys()].sort(), [...called].sort());
});

test('the list of links names every link of the tables, and each column with a link exists there', (t) => {
    const db = start(t);
    const real = TABLES.flatMap(({ name }) => db.prepare(`PRAGMA foreign_key_list("${name}")`).all()
        .map((l) => `${name}.${l['from']} -> ${l['table']}.${l['to']} ${l['on_delete']}`));
    assert.deepEqual(linksOf().map((l) => `${l.table}.${l.column} -> ${l.to}.Id ${(l.onDelete ?? 'no action').toUpperCase()}`).sort(), real.sort());
    assert.equal(real.length, 27);
    assert.deepEqual(Object.keys(SEARCH_TABLES), INDEX_NAMES);
    assert.deepEqual(Object.keys(SEARCH_INDEXES), INDEX_NAMES);
    assert.equal(new Set(INDEXES.map((i) => i.name)).size, INDEXES.length);
});

function play(db: DatabaseSync, cases: readonly Case[]): void {
    for (const { sql, refused, rows } of cases) {
        if (refused) assert.throws(() => db.exec(sql), /the audit history is only added to/, sql);
        else if (rows) assert.deepEqual(db.prepare(sql).all().map((r) => Object.values(r).join('|')), rows, sql);
        else db.exec(sql);
    }
}

test('the history of the start schema is only added to, but for a cut and for erased values', (t) => play(start(t), HISTORY_CASES));
test('each change of a watched row comes into the queue of the search', (t) => play(start(t), SEARCH_CASES));
