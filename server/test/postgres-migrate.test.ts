// The migrator for PostgreSQL (src/db/postgres/migrate.ts, #50), as db-next-migration.test.ts tries that of SQLite: the frozen database of
// 1.0.0 meets the invented later releases. Two at the same time, a kill, the command and what a server must be: postgres-migrate-start.test.ts.
import assert from 'node:assert/strict';
import test from 'node:test';
import { postgresOf, type Migration } from '../src/db/migration.ts';
import { MIGRATIONS } from '../src/db/migrations.ts';
import { renderPostgresSql } from '../src/db/schema-file.ts';
import { companies, language, shelves, V1, V2, V3 } from './db-next-cases.ts';
import { factsOfPostgres } from './postgres-facts.ts';
import { onPostgres, ourDatabase, psql, testDatabase } from './postgres-helpers.ts';
import { everythingIn, frozenPostgres, leftOver, lowered, migrateTo, numbersOf, valuesOf } from './postgres-migrate-cases.ts';

const HEAD = MIGRATIONS.at(-1)!.id;
const FOREIGN = 'this database was made by a version before 1.0 or by another program';
/** The second of two migrations with other statements. */
const second = (postgres: readonly string[], more: Partial<Migration> = {}): readonly Migration[] => [...V2, { ...language, postgres, ...more }];

test('an empty database gets the tables of the written schema, a second start finds nothing to do', onPostgres, (t) => {
    const address = testDatabase(t), written = testDatabase(t);
    const check = migrateTo(address, undefined, 'check');
    assert.deepEqual([check.code, check.events.at(-1), check.said('would-migrate')?.['to']], [3, 'would-migrate', HEAD]);
    assert.deepEqual(valuesOf(address, "SELECT relname FROM pg_class WHERE relnamespace = 'public'::regnamespace"), []);
    const made = migrateTo(address, undefined);
    assert.deepEqual([made.code, made.events], [0, ['migrate-start', ...MIGRATIONS.map(() => 'migration'), 'migrated']], made.reason);
    psql(written, renderPostgresSql());
    assert.deepEqual(factsOfPostgres(address), factsOfPostgres(written));
    assert.deepEqual(valuesOf(address, 'SELECT "Id" FROM "SchemaMigrations" ORDER BY "Id"'), MIGRATIONS.map(({ id }) => id));
    assert.match(valuesOf(address, 'SELECT "AppliedAt" FROM "SchemaMigrations"')[0]!, /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d(\.\d+)?$/);
    const before = everythingIn(address);
    for (const mode of ['start', 'check'] as const) {
        const { code, events } = migrateTo(address, undefined, mode);
        assert.deepEqual([code, events], [0, ['migrate-start', 'up-to-date']]);
    }
    assert.deepEqual(everythingIn(address), before);
    assert.deepEqual(leftOver(address), []);
});

test('an update by two migrations keeps every row, the history and the numbers; the release before then changes nothing', onPostgres, (t) => {
    const address = frozenPostgres(t), before = everythingIn(address);
    assert.deepEqual(migrateTo(address, V1).events, ['migrate-start', 'up-to-date']);
    const check = migrateTo(address, V3, 'check');
    assert.deepEqual([check.code, check.said('would-migrate')?.['pending']], [3, 'v0002_companies,v0003_language'], check.reason);
    assert.deepEqual(everythingIn(address), before);

    const done = migrateTo(address, V3);
    assert.deepEqual([done.code, done.events], [0, ['migrate-start', 'migration', 'migration', 'migrated']], done.reason);
    assert.deepEqual([done.said('migrated')?.['from'], done.said('migrated')?.['to']], ['v0001_start', 'v0003_language']);
    // Every row as before, but for the new columns
    const now = new Set(everythingIn(address).map((line) => line.replace(',["Weight",null]', '').replace(',["Language","de"]', '').replace('["Language","de"],', '')));
    assert.deepEqual(before.filter((line) => !now.has(line) && !line.startsWith('column Clients.FirstName ')), []);
    assert.deepEqual(valuesOf(address, 'SELECT "ClientId" || \' \' || "Text" FROM "ClientNotes"'), ['1 Rings twice']);
    assert.deepEqual(valuesOf(address, `INSERT INTO "Clients" ("CreatedAt", "UpdatedAt") VALUES ('x', 'x') RETURNING "Id"`), ['8'], 'the number of the last client, who was deleted, is not given again');

    const after = everythingIn(address);
    assert.deepEqual(migrateTo(address, V3).events, ['migrate-start', 'up-to-date']);
    for (const [list, unknown] of [[V1, 'v0002_companies,v0003_language'], [V2, 'v0003_language']] as const) for (const mode of ['start', 'check'] as const) {
        const { code, events, said } = migrateTo(address, list, mode);
        assert.deepEqual([code, events, said('newer')?.['unknown']], [0, ['migrate-start', 'newer'], unknown]);
    }
    assert.deepEqual(everythingIn(address), after);
});

test('by one migration and another, by both at once, and a new database: the same shape', onPostgres, (t) => {
    const steps = frozenPostgres(t), once = frozenPostgres(t), fresh = testDatabase(t), written = testDatabase(t);
    for (const [address, list] of [[steps, V2], [steps, V3], [once, V3], [fresh, V3]] as const) {
        const { code, reason } = migrateTo(address, list);
        assert.equal(code, 0, reason);
    }
    psql(written, renderPostgresSql(V3));
    const shape = (address: string): string[] => factsOfPostgres(address).filter((line) => !line.startsWith('row '));
    for (const address of [steps, once, fresh]) assert.deepEqual(shape(address), shape(written));
    assert.deepEqual(factsOfPostgres(steps), factsOfPostgres(once));
    assert.deepEqual(factsOfPostgres(fresh), factsOfPostgres(written));
});

test('what a migration must not do: the database is as it was, and the repaired release goes on from there', onPostgres, (t) => {
    const address = frozenPostgres(t), before = everythingIn(address), numbers = numbersOf(address), good = postgresOf(language), lost = 'DELETE FROM "Vendors"';
    const faults: readonly (readonly [reason: RegExp, migrations: readonly Migration[]])[] = [
        [/^failed: .*"Nowhere" does not exist/, second([...good, 'SELECT * FROM "Nowhere"'])],
        [/^Vendors has 0 rows, at least 1 expected; .*MaintenanceVisits\.VendorId -> Vendors/, second([...good, lost])],
        [/^1 row\(s\) break the link Locations\.ParentId -> Locations$/, second([...good, 'UPDATE "Locations" SET "ParentId" = 77 WHERE "Id" = 2'])],
        [/^failed: the audit history is only added to$/, second([...good, 'DELETE FROM "AuditValues" WHERE "EntryId" = 49'])],
        [/^failed: the audit history is only added to$/, second([...good, 'TRUNCATE "AuditValues"'])],
        [/^the next Id of Tags would be one that is there already$/, second([...good, `INSERT INTO "Tags" ("Id", "Name") VALUES (9000, 'x')`])],
        [/^the id sequence of Clients went down; the next Id of Clients would be/, second([...good, `SELECT setval(pg_get_serial_sequence('"Clients"', 'Id'), 1)`])],
        [/^the table Tags is gone; .*missing: table Tags/, second([...good, `DO $$ BEGIN IF current_schema() = 'public' THEN DROP TABLE "Tags"; END IF; END $$`])],
        [/^the result is not the shape of this release: missing: index IX_Clients_Number$/, second([...good, `DO $$ BEGIN IF current_schema() = 'public' THEN DROP INDEX "IX_Clients_Number"; END IF; END $$`])],
    ];
    for (const [reason, list] of faults) {
        const done = migrateTo(address, list);
        assert.deepEqual([done.code, done.events.at(-1), done.said('refused')?.['note']], [1, 'refused', 'the database was not changed']);
        assert.match(done.reason, reason);
        // PostgreSQL does not take a number back, so some may be skipped; none is given out twice
        assert.deepEqual([everythingIn(address), lowered(address, numbers)], [before, []]);
    }
    // A table may go when a migration says so, but not while a row still names one of its rows
    const gone = migrateTo(address, second([...good, 'DROP TABLE "Vendors"'], { drops: ['Vendors'] }));
    assert.deepEqual([gone.code, gone.reason, everythingIn(address)], [1, '1 row(s) break the link MaintenanceVisits.VendorId -> Vendors', before]);
    assert.equal(migrateTo(address, second([...good, 'UPDATE "MaintenanceVisits" SET "VendorId" = NULL', 'DROP TABLE "Vendors"'], { drops: ['Vendors'] }), 'check').code, 3);
    // A table that a migration says it drops may lose its rows
    const emptied = [...good, 'UPDATE "MaintenanceVisits" SET "VendorId" = NULL', lost];
    assert.equal(migrateTo(address, second(emptied, { drops: ['Vendors'] }), 'check').code, 3);
    assert.equal(migrateTo(address, V3).code, 0);
});

test('links to nothing from before are named and stay, or a migration empties them', onPostgres, (t) => {
    const address = frozenPostgres(t, 'UPDATE "Locations" SET "ParentId" = 77 WHERE "Id" = 2;');
    const { code, said, reason } = migrateTo(address, V2, 'check');
    assert.deepEqual([code, said('foreign-key-problem')], [3, { where: 'Locations.ParentId -> Locations', rows: 1 }], reason);
    assert.equal(migrateTo(address, [...V1, shelves]).code, 0);
    assert.deepEqual(valuesOf(address, 'SELECT "Id" FROM "Locations" WHERE "ParentId" IS NOT NULL'), []);
});

test('rows that were put in with their own Id before, without setval(), do not stop a migration', onPostgres, (t) => {
    const address = frozenPostgres(t, `INSERT INTO "Tags" ("Id", "Name") VALUES (9000, 'x');`);
    const { code, events, reason } = migrateTo(address, V2);
    assert.deepEqual([code, events], [0, ['migrate-start', 'migration', 'migrated']], reason);
});

test('a database that is not ours is refused and left as it is', onPostgres, (t) => {
    for (const sql of [`UPDATE "SchemaMigrations" SET "Id" = 'm0018_installed_for'`, `INSERT INTO "SchemaMigrations" VALUES ('v0002_other', 'x')`,
        `INSERT INTO "SchemaMigrations" VALUES ('v0003_language', 'x')`, 'DELETE FROM "SchemaMigrations"', 'ALTER TABLE "SchemaMigrations" RENAME COLUMN "Id" TO "Name"']) {
        const address = frozenPostgres(t, `${sql};`), before = everythingIn(address);
        for (const mode of ['start', 'check'] as const) {
            const { code, reason } = migrateTo(address, V3, mode);
            assert.deepEqual([code, reason], [1, FOREIGN], sql);
        }
        assert.deepEqual(everythingIn(address), before);
    }
    // Of another program: a table, also one named like ours, a view or a sequence
    for (const sql of ['CREATE TABLE wp_posts (id int); INSERT INTO wp_posts VALUES (1)', 'CREATE TABLE "Users" ("Id" int)', 'CREATE VIEW v AS SELECT 1 AS x', 'CREATE SEQUENCE numbers']) {
        const address = testDatabase(t), all = 'SELECT relname, relkind FROM pg_class WHERE relnamespace = \'public\'::regnamespace ORDER BY 1';
        psql(address, sql);
        const before = valuesOf(address, all);
        const { code, reason } = migrateTo(address, undefined);
        assert.deepEqual([code, reason], [1, FOREIGN], sql);
        assert.deepEqual(valuesOf(address, all), before);
    }
});

test('a change by hand is refused by name, at a start with nothing to do and before a migration', onPostgres, (t) => {
    const changes: readonly (readonly [sql: string, said: string])[] = [
        ['ALTER TABLE "Clients" DROP COLUMN "Notes"', 'missing: column Clients.Notes'],
        ['ALTER TABLE "Tags" ADD COLUMN "Mine" text', 'added: column Tags.Mine'],
        ['ALTER TABLE "Tags" RENAME COLUMN "Name" TO "Title"', 'missing: column Tags.Name; changed: index IX_Tags_Name, trigger TR_Search_Tags_Update; added: column Tags.Title'],
        ['ALTER TABLE "ApiKeys" ALTER COLUMN "Name" TYPE varchar(20)', 'changed: column ApiKeys.Name'],
        ['ALTER TABLE "ApiKeys" ALTER COLUMN "Name" TYPE text COLLATE "de-x-icu"', 'changed: column ApiKeys.Name'],
        ['ALTER TABLE "Tags" ALTER COLUMN "Name" DROP NOT NULL', 'changed: column Tags.Name'],
        ['ALTER TABLE "Tags" ALTER COLUMN "Name" SET DEFAULT \'x\'', 'changed: column Tags.Name'],
        ['ALTER TABLE "Tags" ALTER COLUMN "Id" DROP IDENTITY', 'changed: column Tags.Id'],
        ['ALTER TABLE "Tags" ALTER COLUMN "Id" SET GENERATED ALWAYS', 'changed: column Tags.Id'],
        ['ALTER TABLE "Tags" DROP CONSTRAINT "Tags_pkey"', 'missing: constraint Tags_pkey'],
        ['ALTER TABLE "Tags" ADD CONSTRAINT short CHECK (length("Name") < 50)', 'added: constraint short'],
        ['ALTER TABLE "Tags" ENABLE ROW LEVEL SECURITY', 'changed: table Tags'],
        ['DROP INDEX "IX_Tags_Name"', 'missing: index IX_Tags_Name'],
        ['CREATE INDEX mine ON "Tags" ("Id", "Name")', 'added: index mine'],
        ['DROP TABLE "Tags"', 'missing: table Tags'],
        ['DROP TRIGGER "TR_AuditEntries_Update" ON "AuditEntries"', 'missing: trigger TR_AuditEntries_Update'],
        ['ALTER TABLE "AuditEntries" DISABLE TRIGGER "TR_AuditEntries_Truncate"', 'changed: trigger TR_AuditEntries_Truncate'],
        ['CREATE TRIGGER mine AFTER INSERT ON "Tags" FOR EACH ROW EXECUTE FUNCTION "TR_Audit_Refuse"()', 'added: trigger mine'],
        ['CREATE RULE mine AS ON INSERT TO "AuditEntries" DO INSTEAD NOTHING', 'added: rule mine'],
        ['CREATE POLICY mine ON "Tags" USING (true)', 'added: policy mine'],
        ['CREATE OR REPLACE FUNCTION "TR_Audit_Refuse"() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NEW; END $$', 'changed: function TR_Audit_Refuse()'],
    ];
    const index = valuesOf(ourDatabase(t).address, `SELECT indexname FROM pg_indexes WHERE tablename = 'Tags' AND indexname NOT LIKE '%\\_pkey'`);
    assert.deepEqual(index, ['IX_Tags_Name']);
    const address = frozenPostgres(t);
    for (const [sql, said] of changes) {
        // Each on a copy of its own
        const copy = testDatabase(t, address.match(/\/(t_[0-9a-f]+)/)![1]);
        psql(copy, sql);
        const now = migrateTo(copy, V1), later = migrateTo(copy, V3);
        assert.deepEqual([now.code, now.reason], [1, `the tables are not those of this release: ${said}`], sql);
        assert.deepEqual([later.code, later.reason], [1, `the tables are not those that v0001_start left: ${said}`], sql);
    }
});

test('what somebody has beside our tables is named and kept', onPostgres, (t) => {
    const address = frozenPostgres(t, `CREATE TABLE report (id int); INSERT INTO report VALUES (1); CREATE VIEW my_view AS SELECT "Id" FROM "Locations"; CREATE SEQUENCE numbers;
        CREATE FUNCTION mine() RETURNS int LANGUAGE sql AS 'SELECT 1'; CREATE SCHEMA other; CREATE TABLE other."Tags" (id int);`);
    const objects = 'function mine(), sequence numbers, table report, view my_view';
    for (const list of [V1, V2, V2]) {
        const { code, said } = migrateTo(address, list);
        assert.deepEqual([code, said('extra-objects')?.['objects']], [0, objects]);
    }
    assert.deepEqual(valuesOf(address, 'SELECT count(*) FROM report'), ['1']);
});

test('what belongs to an extension is no concern of ours, in an empty database and in one of an earlier release', onPostgres, (t) => {
    const extension = 'CREATE EXTENSION pg_stat_statements', empty = testDatabase(t), frozen = frozenPostgres(t, `${extension};`);
    psql(empty, extension);
    assert.notDeepEqual(valuesOf(empty, "SELECT viewname FROM pg_views WHERE schemaname = 'public'"), []);
    for (const address of [empty, frozen]) {
        const { code, events, reason } = migrateTo(address, V2);
        assert.deepEqual([code, events.filter((event) => event !== 'migration')], [0, ['migrate-start', 'migrated']], reason);
    }
});

test('the history cannot be emptied with TRUNCATE either', onPostgres, (t) => {
    const address = frozenPostgres(t);
    for (const table of ['AuditEntries', 'AuditValues', 'AuditCuts']) for (const more of ['', ' CASCADE', ' RESTART IDENTITY'])
        assert.throws(() => psql(address, `TRUNCATE "${table}"${more}`), /the audit history is only added to/);
    assert.notEqual(valuesOf(address, 'SELECT count(*) FROM "AuditValues"')[0], '0');
});

/** What a part for PostgreSQL must not hold, as it also runs in a schema that is thrown away. */
function faultsOf(migrations: readonly Migration[]): string[] {
    const rules: readonly (readonly [what: string, pattern: RegExp])[] = [
        ['names a schema', /\bpublic\s*\.|"public"\s*\.|\bil_shape_|\bpg_temp\b|\b(CREATE|ALTER|DROP)\s+SCHEMA\b|\bsearch_path\b/i],
        ['makes something outside of its schema', /\b(CREATE|ALTER|DROP)\s+(EXTENSION|ROLE|USER|GROUP|DATABASE|TABLESPACE|PUBLICATION|SUBSCRIPTION|EVENT\s+TRIGGER|LANGUAGE|SERVER)\b|\bCOPY\b/i],
        ['begins or ends a transaction', /^\s*(BEGIN|START|COMMIT|END|ROLLBACK|ABORT|SAVEPOINT|RELEASE|PREPARE)\b|\bCONCURRENTLY\b|^\s*(VACUUM|REINDEX|CLUSTER)\b/i],
    ];
    return migrations.flatMap((migration) => postgresOf(migration).flatMap((sql) => rules.filter(([, pattern]) => pattern.test(sql)).map(([what]) => `${migration.id}: ${what}`)));
}
test('no part for PostgreSQL names a schema, makes something outside of it or ends the transaction', () => {
    assert.deepEqual(faultsOf(MIGRATIONS), []);
    assert.deepEqual(faultsOf([...V3, shelves]), []);
    for (const [sql, what] of [['CREATE TABLE public."X" ("Id" bigint)', 'names a schema'], ['SET search_path TO other', 'names a schema'], ['CREATE EXTENSION pg_trgm', 'makes something'], ['CREATE ROLE reader', 'makes something'],
        ['COMMIT', 'begins or ends'], ['CREATE INDEX CONCURRENTLY "I" ON "Tags" ("Id")', 'begins or ends']] as const) {
        const found = faultsOf([{ ...companies, postgres: [sql] }]);
        assert.equal(found.length, 1, sql);
        assert.ok(found[0]!.includes(what));
    }
});
