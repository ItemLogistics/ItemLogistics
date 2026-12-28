// `database check` and `database put-back` (src/database-cli.ts, src/db/postgres/put-back.ts, #50): a copy that migrate wrote comes back into an
// empty database, with the release whose tables it has. The copy itself: postgres-copy.test.ts.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { copyFileSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test, { type TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';
import { checkHistory } from '../src/audit/check.ts';
import { REPAIRED_KEY } from '../src/db/audit-guard.ts';
import type { Migration } from '../src/db/migration.ts';
import { MIGRATIONS } from '../src/db/migrations.ts';
import { migrate } from '../src/db/migrator.ts';
import { run } from '../src/db/db.ts';
import { connectTo, openDb } from '../src/db/open.ts';
import { Postgres, type PostgresDb, type PostgresOptions } from '../src/db/postgres/client.ts';
import { NotKnown } from '../src/db/postgres/errors.ts';
import { putBack, type PutBackOptions } from '../src/db/postgres/put-back.ts';
import { SERVER_LOCK, ServerLock } from '../src/db/postgres/server-lock.ts';
import { dbAccess } from '../src/lib/db-access.ts';
import { verifyPassword } from '../src/signin/password.ts';
import { createSessionStore } from '../src/signin/store.ts';
import { currentDb, fileHash, tempFolder } from './db-helpers.ts';
import { ALEX_TOKEN, companies, frozenDb, V1, V2, V3 } from './db-next-cases.ts';
import { factsOfFile } from './postgres-facts.ts';
import { onPostgres, placeOf, psql, testDatabase } from './postgres-helpers.ts';
import { everythingIn, frozenPostgres, leftOver, migrateTo, numbersOf, valuesOf } from './postgres-migrate-cases.ts';

type Fields = Record<string, unknown>;
interface Back { readonly code: number; readonly reason: string; readonly events: readonly string[]; readonly said: (event: string) => Fields | undefined }
/** change: what a test does to the connection before put-back gets it. */
function back(address: string, from: string, options: Partial<PutBackOptions> = {}, change: (db: PostgresDb) => void = () => {}): Back {
    const server = new Postgres(placeOf(address), null), lines: [string, Fields][] = [];
    const open = (asked?: PostgresOptions): PostgresDb => { const db = server.open(asked); change(db); return db; };
    try {
        const code = putBack({ place: server.place, open } as unknown as Postgres, { migrations: V1, ...options, from, log: (_level, event, fields = {}) => void lines.push([event, fields]) });
        const said = (event: string): Fields | undefined => lines.find(([name]) => name === event)?.[1];
        return { code, reason: String(said('refused')?.['reason']), events: lines.map(([event]) => event), said };
    } finally {
        server.close();
    }
}
/** The frozen database of 1.0.0 with the tables of this release. */
function ofThisRelease(t: TestContext): string {
    const address = frozenPostgres(t), { code, reason } = migrateTo(address, undefined);
    assert.equal(code, 0, reason);
    return address;
}
/** Something that happens once, right before the first statement that begins so; own: that connection. */
const rightBefore = (begins: string, meanwhile: (own: PostgresDb['own']) => void) => {
    let left = 1;
    return (db: PostgresDb): void => {
        const own = db.own.bind(db);
        db.own = (text) => { if (text.startsWith(begins) && left-- > 0) meanwhile(own); return own(text); };
    };
};
/** The copy an update of this database writes. */
function copyOf(t: TestContext, address: string, to: readonly Migration[] = V2): string {
    const data = tempFolder(t), { code, reason } = migrateTo(address, to, 'start', undefined, { copyTo: data });
    assert.equal(code, 0, reason);
    return join(data, 'backups', readdirSync(join(data, 'backups'))[0]!);
}
const NOTHING = "SELECT relname FROM pg_class WHERE relnamespace = 'public'::regnamespace";
/** All but the search, which the app makes again. */
const kept = (address: string): string[] => everythingIn(address).filter((line) => !line.startsWith('row Search'));
/** An open notification and one that was not looked at yet, a note about the triggers of this database, and some rows more than one page of the engine. */
const OPEN = `INSERT INTO "NotificationDeliveries" ("NotificationId", "Key", "Channel", "Target", "Body", "State", "NextAt", "NotAfter", "CreatedAt") VALUES (11, 'open', 'mail', 'x', 'a letter', 'pending', 1, 2, 1);
    INSERT INTO "Notifications" ("Kind", "Name", "Payload", "CreatedAt") VALUES ('notice', 'checkout', '{}', 1);
    INSERT INTO "NodeState" ("Key", "Value") VALUES ('${REPAIRED_KEY}', '{"at":"2026-01-01T00:00:00Z","triggers":["TR_AuditEntries_Delete"]}');
    INSERT INTO "InventoryItemTags" SELECT i, 1 FROM generate_series(1000, 2499) AS i;`;

test('there and back: the same rows, numbers and shape, and the history is sound', onPostgres, async (t) => {
    const address = frozenPostgres(t, OPEN), before = kept(address), numbers = numbersOf(address), file = copyOf(t, address), hash = fileHash(file), again = testDatabase(t);
    const { code, reason, events, said } = back(again, file, { how: 'as-it-is' });
    assert.deepEqual([code, events], [0, ['put-back']], reason);
    assert.deepEqual(kept(again), before);
    const counters = (all: ReadonlyMap<string, number>): unknown[] => [...all].filter(([name]) => !name.startsWith('SearchQueue')).sort();
    assert.deepEqual(counters(numbersOf(again)), counters(numbers));
    assert.match(String(said('put-back')?.['tables']), /\bInventoryItemTags 15\d\d\b.*\bUsers 2\b/);
    assert.deepEqual([leftOver(again), fileHash(file)], [[], hash]);
    // Its triggers are on again, and the release of the copy starts with it
    assert.throws(() => psql(again, 'DELETE FROM "AuditEntries"'), /only added to/);
    assert.deepEqual(migrateTo(again, V1).events, ['migrate-start', 'up-to-date']);
    // The app here is that of this release
    assert.equal(migrateTo(again, undefined).code, 0);
    const place = placeOf(again), server = connectTo(place, null);
    t.after(() => server.close());
    const access = dbAccess(place, null, tempFolder(t)), check = async (): Promise<unknown[]> => { const { fault, entries } = await access.readPaged((db) => checkHistory(db, null)); return [fault, entries]; };
    assert.deepEqual(await check(), [null, 32]);
    // The next write goes on where the history of the copy ends, and leaves nothing noted
    await access.write({ id: 1, username: 'alex', origin: 'page' }, (db) => run(db, "UPDATE Tags SET Name = 'after the way back' WHERE Id = 1"));
    assert.deepEqual([await check(), valuesOf(again, 'SELECT count(*) FROM "AuditNoted"')], [[null, 33], ['0']]);
    assert.equal(createSessionStore(place).check(ALEX_TOKEN)?.username, 'alex');
});

test('put back it ends as a restore: no sign-in counts, nothing open is sent, and an account signs in', onPostgres, async (t) => {
    const address = frozenPostgres(t, OPEN), file = copyOf(t, address), again = testDatabase(t);
    const { code, reason, events, said } = back(again, file);
    assert.deepEqual([code, events], [0, ['put-back', 'signins-ended', 'notify-dropped']], reason);
    assert.deepEqual([said('signins-ended'), said('notify-dropped')], [{ accounts: 2, sessions: 1 }, { reason: 'restore', deliveries: 1, notifications: 1 }]);
    const list = (sql: string): string[] => valuesOf(again, sql);
    assert.deepEqual(list('SELECT count(*) FROM "Sessions" WHERE "EndedAt" IS NULL'), ['0']);
    assert.deepEqual(list(`SELECT "State" || ' ' || "LastResult" || ' ' || ("Body" IS NULL) FROM "NotificationDeliveries" WHERE "Key" = 'open'`), ['dropped restore true']);
    assert.deepEqual(list('SELECT "Key" || \' \' || "Value" FROM "NodeState" ORDER BY 1'), ['mail.planned-to 13', 'notify.expanded-to 13']);
    assert.deepEqual(list('SELECT count(*) FROM "Users" WHERE "SecurityStamp" LIKE \'FROZEN%\''), ['0']);

    const place = placeOf(again), server = connectTo(place, null), store = createSessionStore(place), db = openDb(place);
    t.after(() => server.close());
    const { PasswordHash, SecurityStamp } = db.prepare("SELECT PasswordHash, SecurityStamp FROM Users WHERE Username = 'alex'").get()!;
    db.close();
    assert.equal(store.check(ALEX_TOKEN), null);
    assert.equal(await verifyPassword(String(PasswordHash), 'Frozen-Test-1234'), true);
    const token = store.start({ userId: 1, username: 'alex', persistent: false, replaces: [], login: true, stamp: String(SecurityStamp) });
    assert.equal(store.check(String(token))?.username, 'alex');
});

test('the release of the copy reads it, a later one only after migrate; every other file is refused', onPostgres, (t) => {
    const file = copyOf(t, frozenPostgres(t), V3), empty = testDatabase(t), folder = tempFolder(t), at = (name: string): string => join(folder, name);
    const refused = (from: string, reason: RegExp, options?: Partial<PutBackOptions>): void => {
        const done = back(empty, from, options);
        assert.deepEqual([done.code, done.events.at(-1), done.said('refused')?.['note'], valuesOf(empty, NOTHING)], [1, 'refused', 'the database was not changed', []]);
        assert.match(done.reason, reason);
    };
    refused(file, /^the file has the tables of v0001_start, and this release those of v0002_companies: put it back with the release that made these tables, or bring the file up to date first/, { migrations: V2 });
    copyFileSync(file, at('later.db'));
    assert.equal(migrate(at('later.db'), { mode: 'start', migrations: V2, log: () => {} }), 0);
    refused(at('later.db'), /^the file was made by a newer release \(it has v0002_companies\)/);

    // Files that are no copy
    frozenDb(at('inventory.db'));
    writeFileSync(at('text.db'), 'no database at all, but long enough to be read as one'.repeat(20));
    writeFileSync(at('empty.db'), '');
    for (const name of ['inventory.db', 'text.db', 'empty.db']) refused(at(name), /^this is not a copy of a PostgreSQL database$/);
    refused(at('nowhere.db'), /^the file cannot be read: /);
    // Copies somebody has changed
    const changes: readonly (readonly [sql: string, reason: RegExp])[] = [
        ['DROP TRIGGER TR_AuditEntries_Delete', /^the tables of the file are not those of this release: trigger TR_AuditEntries_Delete$/],
        ['ALTER TABLE Tags ADD COLUMN Mine TEXT', /^the tables of the file are not those of this release: table Tags$/],
        ["UPDATE InventoryItems SET Quantity = 'many' WHERE Id = 2", /^InventoryItems, Id 2: the value in Quantity is not a whole number$/],
        ['UPDATE InventoryItems SET Quantity = 1.5 WHERE Id = 3', /^InventoryItems, Id 3: the value in Quantity is not a whole number$/],
        ["UPDATE Tags SET Name = x'00ff' WHERE Id = 1", /^Tags, Id 1: the value in Name is not a text$/],
        ["UPDATE Sessions SET CreatedAt = 'secret' WHERE UserId = 1", /^Sessions, row 1: the value in CreatedAt is not a whole number$/],
    ];
    for (const [sql, reason] of changes) {
        copyFileSync(file, at('changed.db'));
        const db = new DatabaseSync(at('changed.db'), { enableForeignKeyConstraints: false });
        db.exec(sql);
        db.close();
        refused(at('changed.db'), reason);
    }
    const bytes = readFileSync(file);
    writeFileSync(at('half.db'), bytes.subarray(0, 40 * 4096));
    refused(at('half.db'), /^the file cannot be read: /);
    // It opens, and every row of its tables can be read: the end of a page of an index is gone
    const db = new DatabaseSync(file, { readOnly: true }), size = Number(db.prepare('PRAGMA page_size').get()!['page_size']);
    const page = Number(db.prepare("SELECT rootpage FROM sqlite_schema WHERE name = 'IX_Users_Username'").get()!['rootpage']);
    db.close();
    writeFileSync(at('index.db'), Buffer.from(bytes).fill(0, page * size - 4, page * size));
    refused(at('index.db'), /^the file is damaged: .*IX_Users_Username/);
    assert.deepEqual([back(empty, file).code, back(testDatabase(t), at('later.db'), { migrations: V2 }).code], [0, 0]);
});

test('only an empty database, and only while no server uses it', onPostgres, async (t) => {
    const file = copyOf(t, frozenPostgres(t));
    for (const sql of ['CREATE TABLE report (id int)', 'CREATE VIEW mine AS SELECT 1 AS x', 'CREATE SEQUENCE numbers']) {
        const address = testDatabase(t);
        psql(address, sql);
        assert.match(back(address, file).reason, /^the database is not empty \((table report|view mine|sequence numbers)\): nothing is ever overwritten, make a new one$/);
    }
    const full = frozenPostgres(t), before = everythingIn(full), refused = back(full, file);
    assert.deepEqual([refused.code, everythingIn(full)], [1, before]);
    assert.match(refused.reason, /^the database is not empty \(table .* more\)/);

    // The server holds its lock on a connection of its own
    const address = testDatabase(t), running = new Postgres(placeOf(address), null), holder = new Postgres(placeOf(address), null), db = holder.open();
    try {
        assert.equal(new ServerLock(running).take(), true);
        const { code, reason } = back(address, file);
        assert.deepEqual([code, reason, valuesOf(address, NOTHING)], [1, 'a server is using this database: stop it first (sudo systemctl stop itemlogistics)', []]);
        // PostgreSQL gives the lock back a moment after the end of the connection
        running.close();
        db.own(`SELECT pg_advisory_lock(${SERVER_LOCK})`).run();
        db.own(`SELECT pg_advisory_unlock(${SERVER_LOCK})`).run();
        assert.equal(back(address, file).code, 0);
        assert.equal(db.own(`SELECT pg_try_advisory_lock(${SERVER_LOCK}) AS "Mine"`).get()!['Mine'], 1, 'put-back has let go of it');
    } finally {
        db.close();
        holder.close();
    }
});

test('a database that differs from the file after the rows went in is refused, and nothing of it stays', onPostgres, (t) => {
    const file = copyOf(t, frozenPostgres(t)), address = testDatabase(t), filled = 'ALTER TABLE "Vendors" ENABLE TRIGGER USER', compared = 'DECLARE il_copy';
    const changes: readonly (readonly [begins: string, sql: string, reason: RegExp])[] = [
        [filled, 'UPDATE "Vendors" SET "Name" = "Name" || \'x\' WHERE "Id" = (SELECT max("Id") FROM "Vendors")', /^failed: Vendors is not the same in PostgreSQL and in the file, from row \d+ on$/],
        [filled, 'DELETE FROM "Vendors" WHERE "Id" = (SELECT max("Id") FROM "Vendors")', /^failed: Vendors is not the same in PostgreSQL and in the file, from row \d+ on$/],
        [filled, 'INSERT INTO "Vendors" SELECT (jsonb_populate_record(v, \'{"Id": 800, "Name": "one more"}\')).* FROM "Vendors" AS v LIMIT 1', /^failed: Vendors is not the same in PostgreSQL and in the file, from row \d+ on$/],
        [compared, 'SELECT setval(pg_get_serial_sequence(\'"Vendors"\', \'Id\'), 900)', /^failed: the last number of Vendors is not the same in PostgreSQL and in the file$/],
    ];
    for (const [begins, sql, reason] of changes) {
        let done = false;
        const refused = back(address, file, {}, rightBefore(begins, (own) => { own(sql).all(); done = true; }));
        assert.deepEqual([done, refused.code, refused.events, refused.said('refused')?.['note'], valuesOf(address, NOTHING)], [true, 1, ['refused'], 'the database was not changed', []], sql);
        assert.match(refused.reason, reason);
    }
    assert.equal(back(address, file).code, 0);
});

test('a server or another program that comes after the first look; one that comes while the rows go in has to wait', onPostgres, (t) => {
    const file = copyOf(t, frozenPostgres(t)), address = testDatabase(t), holder = new Postgres(placeOf(address), null), db = holder.open();
    const lock = (): unknown => db.own(`SELECT pg_try_advisory_lock(${SERVER_LOCK}) AS "Mine"`).get()!['Mine'];
    try {
        // Between the first look and the transaction the expected tables are made and thrown away
        const between = 'BEGIN; CREATE SCHEMA', got: unknown[] = [];
        const server = back(address, file, {}, rightBefore(between, () => got.push(lock())));
        assert.deepEqual([got, server.code, server.reason, valuesOf(address, NOTHING)], [[1], 1, 'a server is using this database: stop it first (sudo systemctl stop itemlogistics)', []]);
        db.own(`SELECT pg_advisory_unlock(${SERVER_LOCK})`).run();
        const other = back(address, file, {}, rightBefore(between, () => void psql(address, 'CREATE TABLE report (id int)')));
        assert.deepEqual([other.code, other.reason, valuesOf(address, NOTHING)], [1, 'the database is not empty (table report): nothing is ever overwritten, make a new one', ['report']]);
        psql(address, 'DROP TABLE report');
        const { code, reason } = back(address, file, {}, rightBefore('ALTER TABLE "Vendors" ENABLE TRIGGER USER', () => got.push(lock())));
        assert.deepEqual([got, code], [[1, 0], 0], reason);
    } finally {
        db.close();
        holder.close();
    }
});

test('a server the app cannot work with is refused for that; when nobody knows whether it was saved, the note says how to find out', onPostgres, async (t) => {
    const file = copyOf(t, frozenPostgres(t)), address = testDatabase(t), name = address.match(/\/(t_[0-9a-f]+)/)![1]!;
    psql(address, `ALTER DATABASE ${name} SET search_path = nowhere`);
    const refused = back(address, file);
    assert.deepEqual([refused.code, refused.reason], [1, 'the account postgres may not create tables in this database: make it the owner of the database']);
    psql(address, `ALTER DATABASE ${name} RESET search_path`);

    const lost = back(address, file, {}, (db) => {
        const write = db.writeAlone.bind(db);
        db.writeAlone = (body, retries) => { write(body, retries); throw new NotKnown('LOST', 'the connection broke'); };
    });
    assert.deepEqual([lost.code, lost.events], [1, ['refused']]);
    assert.match(String(lost.said('refused')?.['note']), /^whether the data was saved is not known; .*`database check` says "those of the app"/);
    assert.equal(migrateTo(address, undefined).code, 0);
    assert.match((await command(['check'], { ITEMLOGISTICS_DATABASE: address })).out, /"tables":"those of the app"/);
});

test('an ordinary file of this release goes in as it is, for the tests in the browser; a character 0 becomes the one PostgreSQL can store', onPostgres, (t) => {
    const folder = tempFolder(t), file = join(folder, 'inventory.db'), address = testDatabase(t);
    currentDb(file);
    const db = new DatabaseSync(file);
    db.exec(`PRAGMA journal_mode = WAL; CREATE TABLE mine (id INTEGER); INSERT INTO Tags (Name) VALUES ('a' || char(0) || 'b'); DELETE FROM SearchQueue`);
    const rows = factsOfFile(db).filter((line) => line.startsWith('row ') && !line.startsWith('row Search') && !line.startsWith('row mine')).map((line) => line.replace('\\u0000', '\uFFFD')).sort();
    // The app may have it open meanwhile
    const { code, reason, events } = back(address, file, { how: 'as-it-is', migrations: MIGRATIONS });
    db.close();
    assert.deepEqual([code, events], [0, ['extra-objects', 'put-back']], reason);
    assert.deepEqual(kept(address).filter((line) => line.startsWith('row ')), rows);
});

const MAIN = fileURLToPath(new URL('../src/main.ts', import.meta.url)), SECRET = 'a-hidden-word';
const command = (args: readonly string[], env: Record<string, string> = {}): Promise<{ code: number; out: string; err: string; events: unknown[] }> => new Promise((done) => {
    execFile(process.execPath, [MAIN, 'database', ...args], { env: { PATH: process.env['PATH'] ?? '', ITEMLOGISTICS_DATABASE_PASSWORD: SECRET, ...env } }, (error, out, err) => {
        assert.ok(!(out + err).includes(SECRET));
        done({ code: error === null ? 0 : Number(error.code), out, err, events: out.split('\n').filter(Boolean).map((line) => (JSON.parse(line) as Fields)['event']) });
    });
});

test('the command: check says what the database is and changes nothing, put-back fills it', onPostgres, async (t) => {
    const address = testDatabase(t), env = { ITEMLOGISTICS_DATABASE: address }, frozen = ofThisRelease(t), before = everythingIn(frozen);
    const empty = await command(['check'], env), ours = await command(['check'], { ITEMLOGISTICS_DATABASE: frozen });
    assert.deepEqual([empty.code, empty.events.at(-1), valuesOf(address, NOTHING), leftOver(address)], [0, 'database-ready', [], []], empty.out);
    assert.match(empty.out, /"version":"\d+\.\d+.*"user":"postgres","order":"[\w.-]+","tables":"none yet"/);
    assert.deepEqual([ours.code, ours.events.at(-1), everythingIn(frozen)], [0, 'database-ready', before], ours.out);
    assert.match(ours.out, /"tables":"those of the app"/);
    const foreign = testDatabase(t);
    psql(foreign, 'CREATE TABLE wp_posts (id int)');
    assert.deepEqual([(await command(['check'], { ITEMLOGISTICS_DATABASE: foreign })).code, (await command(['check'], { ITEMLOGISTICS_DATABASE: `postgres:///x?host=${tempFolder(t)}&user=nobody` })).events], [1, ['refused']]);

    const folder = tempFolder(t), ordinary = join(folder, 'inventory.db');
    currentDb(ordinary);
    const no = await command(['put-back', '--from', ordinary], env);
    assert.deepEqual([no.code, no.events, valuesOf(address, NOTHING)], [1, ['refused'], []]);
    assert.match(no.out, /this is not a copy of a PostgreSQL database/);
    const yes = await command(['put-back', '--from', copyOf(t, ofThisRelease(t), [...MIGRATIONS, companies])], env);
    assert.deepEqual([yes.code, yes.events], [0, ['put-back', 'signins-ended', 'notify-dropped']], yes.out);
    assert.deepEqual(valuesOf(address, 'SELECT count(*) FROM "Users"'), ['2']);
});

test('wrong use of the command', async () => {
    const env = { ITEMLOGISTICS_DATABASE: 'postgres://nobody@nowhere.invalid/x' };
    for (const args of [[], ['copy'], ['check', '--db', '/x.db'], ['put-back'], ['put-back', '--from'], ['put-back', '--from', 'x.db'], ['put-back', '--db', '/x.db'], ['put-back', '--from', '/x.db', 'y']]) {
        const { code, out, err } = await command(args, env);
        assert.deepEqual([code, out], [2, ''], args.join(' '));
        assert.match(err, /^usage: node server\.mjs database check\n/);
    }
    for (const args of [['check'], ['put-back', '--from', '/x.db']]) {
        const { code, err } = await command(args);
        assert.equal(code, 2);
        assert.match(err, /^ITEMLOGISTICS_DATABASE is not set, so the data is in the SQLite file\nusage: /);
    }
    const wrong = await command(['check'], { ITEMLOGISTICS_DATABASE: `mysql://user:${SECRET}@host/x` });
    assert.deepEqual([wrong.code, wrong.out], [2, '']);
});
