// The start schema (src/db/start): the migrator makes what the SQLite text gives, the PostgreSQL text gives the same tables, its
// generated file is up to date, and the triggers do what they should. What later migrations add to both: postgres-parts.test.ts.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { readSchema } from '../src/db/schema.ts';
import { start as first } from '../src/db/migrations.ts';
import { renderCurrentSql, renderPostgresSql, renderStart } from '../src/db/schema-file.ts';
import { INDEX_NAMES } from '../src/db/search-names.ts';
import { runScript } from '../src/db/sqlite.ts';
import { SEARCH_INDEXES, SEARCH_TABLES } from '../src/db/start/search.ts';
import { POSTGRES_START } from '../src/db/start/postgres.ts';
import { SQLITE_START } from '../src/db/start/sqlite.ts';
import { INDEXES, linksOf, TABLES } from '../src/db/start/tables.ts';
import { NOTING } from './postgres-facts.ts';
import { HISTORY_CASES, play, SEARCH_CASES, triggerOf } from './db-start-cases.ts';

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

test('the migrator makes what the SQLite text gives', (t) => {
    const facts = factsOf(start(t)), count = (kind: string): number => readSchema(start(t)).filter((o) => o.type === kind).length;
    assert.deepEqual(factsOf(made(t, renderCurrentSql([first]))), facts);
    assert.equal(new Set(facts).size, facts.length);
    assert.deepEqual([count('table'), count('index'), count('trigger')], [43, 55, 48]);
    // An empty database holds one mark of its own and no setting
    assert.deepEqual(facts.filter((f) => f.startsWith('row ')), [
        'row NodeState {"Key":"notify.expanded-to","Value":"0"}',
        'row SchemaMigrations {"Id":"v0001_start","AppliedAt":"2000-01-01 00:00:00"}',
    ]);
});

test('each SQLite table begins as a rebuild needs it, and its keys have no names', () => {
    for (const sql of SQLITE_START.tables.filter((s) => !s.startsWith('CREATE VIRTUAL'))) {
        assert.match(sql, /^CREATE TABLE "\w+" \(\n/);
        assert.doesNotMatch(sql, /CONSTRAINT/);
    }
});

test('schema/postgres/current.sql is what the migrations give (cd server && npm run schema writes it)', () => {
    assert.equal(readFileSync(CURRENT_POSTGRES, 'utf8'), renderPostgresSql());
});

test('the PostgreSQL text has the columns, keys and indexes of the SQLite database', (t) => {
    const db = start(t), numbers = new Set(['AuditValues', 'CheckPlaces', 'CheckRecords']);
    const text = renderStart(POSTGRES_START);
    const body = (name: string): string[] => new RegExp(`^CREATE TABLE "${name}" \\(\\n([^;]*)\\n\\);$`, 'm').exec(text)![1]!.split('\n').map((l) => l.trim().replace(/,$/, ''));
    const tables = readSchema(db).filter((o) => o.type === 'table');
    assert.equal([...text.matchAll(/^CREATE (?:\w+ )?TABLE /gm)].length, tables.length + 1, 'and the one of the changed rows');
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
    const want = readSchema(start(t)).filter((o) => o.type === 'trigger').map(({ sql }) => triggerOf(sql));
    const functions = new Map<string, string>(), called = new Set<string>(), got: string[][] = [], truncate: string[] = [];
    for (const [line] of renderStart(POSTGRES_START).matchAll(/^CREATE (?:FUNCTION|TRIGGER) .*$/gm)) {
        // SQLite notes the changed rows by itself
        if (NOTING.trigger.test(line) || line.startsWith('CREATE FUNCTION "TR_Audit_Note"')) continue;
        const its = /^CREATE FUNCTION ("\w+")\(\) RETURNS trigger LANGUAGE plpgsql AS \$\$ BEGIN (.*) END \$\$;$/.exec(line);
        if (its) { functions.set(its[1]!, its[2]!); continue; }
        // SQLite has no TRUNCATE; it passes by the triggers of the rows
        const whole = /^CREATE TRIGGER "TR_(\w+)_Truncate" BEFORE TRUNCATE ON "\1" FOR EACH STATEMENT EXECUTE FUNCTION "TR_Audit_Refuse"\(\);$/.exec(line);
        if (whole) { truncate.push(whole[1]!); continue; }
        const [, name, when, calls] = /^CREATE TRIGGER ("\w+") (.*) FOR EACH ROW EXECUTE FUNCTION ("\w+")\(\);$/.exec(line) ?? assert.fail(line);
        assert.ok(functions.has(calls!), `${name} calls ${calls}, which is not there yet`);
        called.add(calls!);
        got.push([name!, when!, functions.get(calls!)!]);
    }
    assert.deepEqual(got.sort(), want.sort());
    assert.deepEqual(truncate, ['AuditEntries', 'AuditValues', 'AuditCuts']);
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

const player = (t: T) => { const db = start(t); return (sql: string) => db.prepare(sql).all(); };
test('the history of the start schema is only added to, but for a cut and for erased values', (t) => play(player(t), HISTORY_CASES));
test('each change of a watched row comes into the queue of the search', (t) => play(player(t), SEARCH_CASES));
