// The copy migrate writes before it changes the tables of a PostgreSQL database (src/db/postgres/copy.ts, #50), with the frozen database of 1.0.0
// and the invented later migrations. Reading one back: postgres-put-back.test.ts.
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { postgresOf, type Migration } from '../src/db/migration.ts';
import { headSchema } from '../src/db/migrator.ts';
import { copyFolder } from '../src/db/place.ts';
import { Postgres, type PostgresDb, type PostgresOptions } from '../src/db/postgres/client.ts';
import { NotKnown } from '../src/db/postgres/errors.ts';
import { migratePostgres, type PostgresMigrateOptions } from '../src/db/postgres/migrate.ts';
import { COPY_ID } from '../src/db/postgres/copy.ts';
import { compareSchema, readSchema } from '../src/db/schema.ts';
import { tempFolder } from './db-helpers.ts';
import { language, V1, V2, V3 } from './db-next-cases.ts';
import { factsOfFile, factsOfPostgres } from './postgres-facts.ts';
import { inProcess, onPostgres, placeOf, psql } from './postgres-helpers.ts';
import { everythingIn, frozenPostgres, lowered, migrateTo, numbersOf, type Done } from './postgres-migrate-cases.ts';

const copiesIn = (dataDir: string): string[] => (existsSync(join(dataDir, 'backups')) ? readdirSync(join(dataDir, 'backups')).sort() : []);
const migrated = (address: string, list: readonly Migration[], copyTo: string | null | undefined, more: Partial<PostgresMigrateOptions> = {}): Done => migrateTo(address, list, 'start', undefined, { ...more, copyTo });
const rowsOnly = (facts: readonly string[]): string[] => facts.filter((line) => line.startsWith('row ') && !line.startsWith('row Search'));
/** Everything a copy says, and its shape against that of these migrations. */
function read(file: string, migrations: readonly Migration[]) {
    const db = new DatabaseSync(file, { readOnly: true });
    try {
        assert.deepEqual(compareSchema(readSchema(db), headSchema(migrations)), { differs: [], extra: [] });
        const list = (sql: string): string[] => db.prepare(sql).all().map((row) => Object.values(row).map(String).join('|'));
        return {
            rows: rowsOnly(factsOfFile(db)), applied: list('SELECT Id FROM SchemaMigrations ORDER BY Id'), sound: list('PRAGMA integrity_check'), links: list('PRAGMA foreign_key_check'), id: Number(list('PRAGMA application_id')[0]),
            search: list('SELECT (SELECT count(*) FROM SearchItems) + (SELECT count(*) FROM SearchLog) + (SELECT count(*) FROM SearchState) + (SELECT count(*) FROM SearchQueue)'),
            numbers: new Map(db.prepare('SELECT name, seq FROM sqlite_sequence').all().map((row) => [String(row['name']), Number(row['seq'])])),
        };
    } finally {
        db.close();
    }
}

test('before an update the copy has every row and number in the shape from before, and the update goes on', onPostgres, (t) => {
    // A text with everything in it, a number beyond 2^53, and a number that was given out for a row that is gone
    const address = frozenPostgres(t, `UPDATE "Clients" SET "Notes" = E'\\u00dcb \\' " \\\\ \\n\\t \\U0001F527 \\u200b' WHERE "Id" = 1; UPDATE "Notifications" SET "CreatedAt" = 1 WHERE "Id" = 1;
        SELECT setval(pg_get_serial_sequence('"Vendors"', 'Id'), 900); INSERT INTO "Tags" ("Id", "Name") VALUES (9000, 'with its own Id');`);
    const data = tempFolder(t), before = rowsOnly(everythingIn(address));
    psql(address, 'UPDATE "Notifications" SET "CreatedAt" = 9007199254740993 WHERE "Id" = 1');
    assert.ok(new Set(before.map((line) => line.split(' ')[1])).size >= 36, 'rows in every table');
    assert.deepEqual([migrateTo(address, V3, 'check', undefined, { copyTo: data }).code, copiesIn(data)], [3, []], 'a check writes none');
    // After the check, which used up a number
    const numbers = numbersOf(address);

    const done = migrated(address, V3, data), [name] = copiesIn(data), file = join(data, 'backups', name!);
    assert.deepEqual([done.code, done.events], [0, ['migrate-start', 'backup', 'migration', 'migration', 'migrated']], done.reason);
    assert.match(name!, /^\d{8}T\d{9}Z-migrate-to-v0003_language\.db$/);
    assert.deepEqual([copiesIn(data).length, done.said('backup')?.['file'], done.said('migrated')?.['backup'], done.said('backup')?.['bytes']], [1, file, file, statSync(file).size]);
    assert.deepEqual([statSync(file).mode & 0o777, statSync(join(data, 'backups')).mode & 0o777], [0o600, 0o700]);

    // The helpers would round it: asked by itself
    const big = new DatabaseSync(file);
    assert.equal(big.prepare('SELECT CAST(CreatedAt AS TEXT) AS n FROM Notifications WHERE Id = 1').get()!['n'], '9007199254740993');
    big.prepare('UPDATE Notifications SET CreatedAt = 1 WHERE Id = 1').run();
    big.close();
    const copy = read(file, V1);
    assert.deepEqual(copy.rows, before);
    assert.deepEqual([copy.applied, copy.sound, copy.links, copy.id, copy.search], [['v0001_start'], ['ok'], [], COPY_ID, ['0']]);
    // At least the highest Id there is, so that none is given out twice
    const expected = new Map([...numbers].filter(([table, last]) => last > 0 && !table.startsWith('SearchQueue')).map(([table, last]) => [table.replace(/_Id_seq$/, ''), last]));
    assert.deepEqual([...copy.numbers].sort(), [...expected.set('Tags', 9000)].sort());
    assert.deepEqual(psql(address, 'SELECT count(*) FROM "ClientNotes"').trim(), '1');
    assert.deepEqual(factsOfPostgres(address).filter((line) => line.startsWith('column Users.Language')).length, 1);
    assert.equal(migrated(address, V3, data).events.includes('backup'), false, 'nothing to do, no copy');
});

test('the copy of a later database has its later shape', onPostgres, (t) => {
    const address = frozenPostgres(t), data = tempFolder(t);
    assert.equal(migrated(address, V2, null).code, 0);
    const before = rowsOnly(everythingIn(address));
    assert.equal(migrated(address, V3, data).code, 0);
    const copy = read(join(data, 'backups', copiesIn(data)[0]!), V2);
    assert.deepEqual([copy.rows, copy.applied], [before, ['v0001_start', 'v0002_companies']]);
});

test('a migration that fails takes its copy away; the newest three stay', onPostgres, (t) => {
    const address = frozenPostgres(t), data = tempFolder(t), before = everythingIn(address), numbers = numbersOf(address);
    const old = ['20260101T000000000Z', '20260201T000000000Z', '20260301T000000000Z'].map((time) => `${time}-migrate-to-v0001_start.db`);
    mkdirSync(join(data, 'backups'));
    for (const name of [...old, 'mine.db']) writeFileSync(join(data, 'backups', name), '');
    const failed = migrated(address, [...V2, { ...language, postgres: [...postgresOf(language), 'UPDATE "Locations" SET "ParentId" = 77 WHERE "Id" = 2'] }], data);
    assert.deepEqual([failed.code, failed.events.slice(-2)], [1, ['migration', 'refused']]);
    assert.ok(failed.events.includes('backup'));
    assert.deepEqual([copiesIn(data), everythingIn(address), lowered(address, numbers)], [[...old.slice(1), 'mine.db'], before, []]);
    assert.equal(migrated(address, V2, data).code, 0);
    assert.equal(migrated(address, V3, data).code, 0);
    const left = copiesIn(data);
    assert.deepEqual([left.length, left[0], left[1]!.endsWith('-migrate-to-v0002_companies.db'), left[2]!.endsWith('-migrate-to-v0003_language.db'), left[3]], [4, old[2], true, true, 'mine.db']);
});

test('switched off there is none; without a data folder, or for a new database', onPostgres, (t) => {
    const off = frozenPostgres(t), nowhere = frozenPostgres(t), before = everythingIn(nowhere);
    const done = migrated(off, V2, null);
    assert.deepEqual([done.code, done.events, done.said('migrated')?.['backup']], [0, ['migrate-start', 'migration', 'migrated'], 'none']);
    const refused = migrated(nowhere, V2, undefined);
    assert.deepEqual([refused.code, everythingIn(nowhere)], [1, before]);
    assert.match(refused.reason, /^ITEMLOGISTICS_DATA does not name the data folder.*ITEMLOGISTICS_DATABASE_COPY=off/);
    const data = tempFolder(t), empty = frozenPostgres(t, 'DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
    assert.deepEqual([migrated(empty, V3, data).code, copiesIn(data)], [0, []]);
    assert.deepEqual(['off', ' off ', 'on', '', undefined].map((value) => copyFolder({ ITEMLOGISTICS_DATABASE_COPY: value, ITEMLOGISTICS_DATA: '/data' })), [null, null, '/data', '/data', '/data']);
    assert.equal(copyFolder({}), undefined);
    assert.throws(() => copyFolder({ ITEMLOGISTICS_DATABASE_COPY: 'no', ITEMLOGISTICS_DATA: '/data' }), /^Error: ITEMLOGISTICS_DATABASE_COPY must be on or off$/);
});

/** `migrate ...` or `database check` with a later release, whose list has one migration more; the exit code, and the last line of the log. */
async function laterRelease(args: readonly string[], env: Record<string, string>): Promise<{ readonly code: number; readonly last: Record<string, unknown> }> {
    const from = (path: string): string => JSON.stringify(new URL(path, import.meta.url).href);
    const { stdout } = await inProcess(`
        const { MIGRATIONS } = await import(${from('../src/db/migrations.ts')}), { companies } = await import(${from('./db-next-cases.ts')});
        MIGRATIONS.push(companies);
        const { migrateCommand } = await import(${from('../src/migrate-cli.ts')}), { databaseCommand } = await import(${from('../src/database-cli.ts')});
        const [name, ...rest] = args;
        // Not as root, which the CI is: that has a refusal of its own (db/command-rules.ts)
        return { code: name === 'migrate' ? migrateCommand(rest, undefined, undefined, 1000) : databaseCommand(rest) };`, args, { env });
    const lines = stdout.trim().split('\n').map((line) => JSON.parse(line) as Record<string, unknown>);
    return { code: Number(lines.at(-1)!['code']), last: lines.at(-2) ?? {} };
}
test('the command hands on the data folder and the switch, and a check says what a start would do', onPostgres, async (t) => {
    const address = frozenPostgres(t), other = frozenPostgres(t), data = tempFolder(t), before = everythingIn(address);
    const env = { ITEMLOGISTICS_DATABASE: address }, named = { ...env, ITEMLOGISTICS_DATA: data }, off = { ITEMLOGISTICS_DATABASE_COPY: 'off' };
    for (const args of [['migrate', '--check'], ['database', 'check'], ['migrate']]) {
        const { code, last } = await laterRelease(args, env);
        assert.deepEqual([code, last['event']], [1, 'refused'], args.join(' '));
        assert.match(String(last['reason']), /^ITEMLOGISTICS_DATA does not name the data folder/);
        assert.equal((await laterRelease(args, { ...named, ITEMLOGISTICS_DATABASE_COPY: 'no' })).code, 2);
    }
    for (const more of [named, { ...env, ...off }]) {
        const pending = await laterRelease(['migrate', '--check'], more), fit = await laterRelease(['database', 'check'], more);
        assert.deepEqual([pending.code, pending.last['event'], fit.code, fit.last['event']], [3, 'would-migrate', 0, 'database-ready']);
    }
    assert.deepEqual([copiesIn(data), everythingIn(address)], [[], before]);
    const done = await laterRelease(['migrate'], named), [name] = copiesIn(data);
    assert.deepEqual([done.code, done.last['event'], done.last['backup']], [0, 'migrated', join(data, 'backups', String(name))]);
    const without = await laterRelease(['migrate'], { ...named, ...off, ITEMLOGISTICS_DATABASE: other });
    assert.deepEqual([without.code, without.last['event'], without.last['backup'], copiesIn(data)], [0, 'migrated', 'none', [name]]);
});

test('when nobody knows whether the update was saved, the copy stays', onPostgres, (t) => {
    const address = frozenPostgres(t), data = tempFolder(t), server = new Postgres(placeOf(address), null), said: unknown[] = [];
    t.after(() => server.close());
    const open = (options?: PostgresOptions): PostgresDb => {
        const db = server.open(options), write = db.writeAlone.bind(db);
        db.writeAlone = (body, retries) => { write(body, retries); throw new NotKnown('LOST', 'the connection broke'); };
        return db;
    };
    assert.equal(migratePostgres({ place: server.place, open } as unknown as Postgres, { mode: 'start', migrations: V2, copyTo: data, log: (_level, event, fields) => void said.push([event, fields?.['note']]) }), 1);
    assert.deepEqual([copiesIn(data).length, said.at(-1)], [1, ['refused', 'whether the tables were changed is not known: start again']]);
    assert.deepEqual([migrated(address, V2, data).events, copiesIn(data).length], [['migrate-start', 'up-to-date'], 1]);
});

/** From now on the first file that gets rows may have only so many pages, as on a disk without room; a function that ends that. */
function fullAfter(pages: number): () => void {
    const real = DatabaseSync.prototype.prepare;
    DatabaseSync.prototype.prepare = function (this: DatabaseSync, sql: string, ...rest) {
        if (sql.startsWith('DROP index')) real.call(this, `PRAGMA max_page_count = ${pages}`).get();
        return real.call(this, sql, ...rest);
    };
    return () => { DatabaseSync.prototype.prepare = real; };
}
test('no room, a disk that gets full, a folder that cannot be written: refused, and nothing is changed or left', onPostgres, (t) => {
    const address = frozenPostgres(t, `INSERT INTO "ActivityLogs" ("Username", "Action", "Timestamp", "Details") SELECT 'x', 'y', 'z', repeat('long ', 200) FROM generate_series(1, 3000);`);
    const data = tempFolder(t), before = everythingIn(address);
    const unchanged = (done: Done, reason: RegExp): void => {
        assert.deepEqual([done.code, done.events.at(-1), done.said('refused')?.['note'], copiesIn(data)], [1, 'refused', 'the database was not changed', []]);
        assert.match(done.reason, reason);
        assert.equal(done.events.includes('migration'), false);
        assert.deepEqual(everythingIn(address), before);
    };
    unchanged(migrated(address, V2, data, { statfs: () => ({ bavail: 1000, bsize: 4096 }) }), /has 3 MB free, the copy of the database before its tables are changed needs \d+ MB: .*ITEMLOGISTICS_DATABASE_COPY=off$/);
    const end = fullAfter(300);
    try {
        unchanged(migrated(address, V2, data), /^the disk got full while the copy of the database was written to .*backups: free some space.*ITEMLOGISTICS_DATABASE_COPY=off$/);
    } finally { end(); }
    if (process.getuid?.() !== 0) {
        chmodSync(join(data, 'backups'), 0o500);
        unchanged(migrated(address, V2, data), /^failed: EACCES/);
        chmodSync(join(data, 'backups'), 0o700);
    }
    assert.equal(migrated(address, V2, data).code, 0);
});

test('a copy that is not the database is none: a value that changed on the way, and halves of a migration that do not fit', onPostgres, (t) => {
    const address = frozenPostgres(t), data = tempFolder(t), before = everythingIn(address), real = DatabaseSync.prototype.prepare;
    // The file gets another value than PostgreSQL has, after its rows are in
    DatabaseSync.prototype.prepare = function (this: DatabaseSync, sql: string, ...rest) {
        if (sql === 'DELETE FROM sqlite_sequence') real.call(this, "UPDATE Vendors SET Name = Name || 'x'").run();
        return real.call(this, sql, ...rest);
    };
    try {
        const { code, reason } = migrated(address, V2, data);
        assert.deepEqual([code, reason], [1, 'failed: Vendors is not the same in PostgreSQL and in the file, from row 1 on']);
    } finally { DatabaseSync.prototype.prepare = real; }
    const uneven: Migration = { ...language, id: 'v0002_uneven', postgres: ['ALTER TABLE "Users" ADD COLUMN "Tongue" text COLLATE "C" NULL'] };
    assert.deepEqual([copiesIn(data), everythingIn(address)], [[], before]);
    assert.equal(migrated(address, [...V1, uneven], null).code, 0);
    assert.equal(migrated(address, [...V1, uneven, { ...language, postgres: { reason: 'nothing' } }], data).reason, 'failed: the two parts of a migration do not make the same tables and columns');
    assert.deepEqual(copiesIn(data), []);
});
