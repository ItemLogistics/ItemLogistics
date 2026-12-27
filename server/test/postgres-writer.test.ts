// The one writer of PostgreSQL (src/db/postgres/writer.ts, #50): what BEGIN IMMEDIATE promises with SQLite holds there too, between
// processes and on every way that writes past DbAccess. Run with tests/postgres/run.sh. A client sleeps while it waits, so whoever holds
// the lock meanwhile is another process.
import assert from 'node:assert/strict';
import test from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { all, isBusy, run, scalar, withImmediate, type Db } from '../src/db/db.ts';
import { openDb } from '../src/db/open.ts';
import type { PostgresPlace } from '../src/db/place.ts';
import { MOST_PAGED, type PostgresError } from '../src/db/postgres/client.ts';
import { WRITER_LOCK } from '../src/db/postgres/writer.ts';
import { dbAccess, notNow } from '../src/lib/db-access.ts';
import { CacheLog, readCache, writeCache } from '../src/modules/lookup/cache.ts';
import { createSessionStore } from '../src/signin/store.ts';
import { inProcess, onPostgres, ourDatabase } from './postgres-helpers.ts';

/** Runs body on a connection of its own. */
function on<T>(place: PostgresPlace, body: (db: Db) => T, timeoutMs = 2_000): T {
    const db = openDb(place, { timeoutMs });
    try { return body(db); } finally { db.close(); }
}
const names = (db: Db): unknown[] => all(db, 'SELECT "Name" FROM "Tags" ORDER BY "Id"').map((row) => row['Name']);
const add = (db: Db, name: string): number => run(db, 'INSERT INTO "Tags" ("Name") VALUES (?)', name);
/** How long body took, and what it threw. */
function timed(body: () => unknown): { readonly ms: number; readonly error: unknown } {
    const start = performance.now();
    let error: unknown = null;
    try { body(); } catch (thrown) { error = thrown; }
    return { ms: performance.now() - start, error };
}

/** Another process that writes for so long; it holds the lock once this has returned. */
async function heldFor(place: PostgresPlace, address: string, ms: number): Promise<{ readonly done: Promise<unknown> }> {
    const holder = inProcess(`const db = new Postgres(placeOf(args[0]), null).open();
        return withImmediate(db, () => { insert(db, 'INSERT INTO "Tags" ("Name") VALUES (?)', 'holder ${ms}'); Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ${ms}); });`, [address]);
    const db = openDb(place, { readOnly: true });
    try {
        for (const until = Date.now() + 20_000; ;) {
            const held = db.postgres!.own("SELECT count(*) AS n FROM pg_locks WHERE locktype = 'advisory' AND granted AND database = (SELECT oid FROM pg_database WHERE datname = current_database())").get()!['n'];
            if (held === 1) break;
            if (Date.now() > until) throw new Error('nobody holds the lock');
            await sleep(10);
        }
    } finally { db.close(); }
    // In an object, as an async function would wait for a bare promise
    return { done: holder };
}

test('two processes lower one counter 2,000 times: nothing is read before the other has written it', onPostgres, async (t) => {
    const { place, address } = ourDatabase(t);
    on(place, (db) => db.postgres!.own('CREATE TABLE "Counter" ("N" bigint NOT NULL); INSERT INTO "Counter" VALUES (2000)').run());
    const lower = `const db = new Postgres(placeOf(args[0]), null).open({ timeoutMs: 10_000 });
        for (let i = 0; i < 1_000; i++) withImmediate(db, () => {
            const n = db.postgres.own('SELECT "N" FROM "Counter"').get().N;
            db.postgres.own('UPDATE "Counter" SET "N" = $1').run(n - 1);
        });`;
    await Promise.all([inProcess(lower, [address]), inProcess(lower, [address])]);
    assert.equal(on(place, (db) => db.postgres!.own('SELECT "N" FROM "Counter"').get()!['N']), 0);
});

test('a write waits for the lock as long as its connection says, tries again as often as asked, and is then refused as busy', onPostgres, async (t) => {
    const { place, address } = ourDatabase(t);
    // Long enough that a computer under full load is through with both before the holder is
    const holder = await heldFor(place, address, 5_000);
    for (const timeoutMs of [0, 50]) on(place, (db) => {
        const { ms, error } = timed(() => withImmediate(db, () => assert.fail('it has the lock'), 1));
        assert.ok(isBusy(error), String(error));
        assert.ok(ms < 4_500, `${timeoutMs} ms took ${ms}`);
        assert.equal(db.isTransaction, false);
    }, timeoutMs);
    // The third waits for the end of the holder, and sees what it has written
    assert.deepEqual(on(place, (db) => withImmediate(db, () => (add(db, 'mine'), names(db)), 0), 30_000), ['holder 5000', 'mine']);
    await holder.done;
    const next = await heldFor(place, address, 700);
    assert.equal(on(place, (db) => withImmediate(db, () => add(db, 'tried again'), 100), 50), 1);
    await next.done;
});

test('an error takes everything back, one that was caught too, and the connection is good for the next write', onPostgres, (t) => {
    const { place } = ourDatabase(t);
    on(place, (db) => {
        assert.throws(() => withImmediate(db, () => { add(db, 'a'); throw new Error('mine'); }), /^Error: mine$/);
        const twice = (): void => { try { run(db, 'INSERT INTO "Tags" ("Id", "Name") VALUES (1, NULL)'); } catch { /* goes on */ } };
        assert.throws(() => withImmediate(db, () => { add(db, 'b'); twice(); }), { code: '25P02' });
        assert.throws(() => withImmediate(db, () => { add(db, 'c'); twice(); add(db, 'd'); }), { code: '25P02' });
        assert.throws(() => withImmediate(db, () => run(db, 'ROLLBACK')), /the transaction ended before its write did/);
        assert.deepEqual([names(db), db.isTransaction], [[], false]);
        assert.equal(withImmediate(db, () => add(db, 'good')), 1);
        assert.deepEqual(names(db), ['good']);
    });
});

test('a savepoint: the cache fails inside a booking, the booking is saved and the cache is not', onPostgres, (t) => {
    const { place } = ourDatabase(t), said: string[] = [], log = new CacheLog((_level, message) => void said.push(message));
    const entry = (query: string) => ({ service: 'pubchem' as const, query, outcome: 'miss' as const, result: null, days: 1 }), at = new Date('2026-12-26T00:00:00Z');
    on(place, (db) => {
        db.postgres!.own('ALTER TABLE "LookupCache" ADD CHECK ("Query" <> \'bad\')').run();
        withImmediate(db, () => { add(db, 'before'); writeCache(db, [entry('good'), entry('bad')], at, log); add(db, 'after'); });
        assert.deepEqual([names(db), said.length], [['before', 'after'], 1]);
        assert.equal(readCache(db, 'pubchem', 'good', at, log), undefined);
    });
});

test('sign-ins are written past DbAccess: they wait for a booking of another process, and give up after 2 s', onPostgres, async (t) => {
    const { place, address } = ourDatabase(t), sessions = createSessionStore(place);
    on(place, (db) => run(db, `INSERT INTO "Users" ("Username", "PasswordHash", "Role", "IsActive", "CreatedAt") VALUES ('alex', 'x', 0, 1, '2026-01-01 00:00:00')`));
    const token = sessions.start({ userId: 1, username: 'alex', persistent: false, replaces: [], login: true })!;
    assert.equal(sessions.check(token)?.username, 'alex');
    const long = await heldFor(place, address, 3_000), refused = timed(() => sessions.end([token]));
    assert.ok(isBusy(refused.error) && refused.ms > 1_500 && refused.ms < 2_900, `${String(refused.error)} after ${refused.ms} ms`);
    // To look at a sign-in never waits
    assert.equal(sessions.check(token)?.username, 'alex');
    await long.done;
    const short = await heldFor(place, address, 1_000);
    assert.deepEqual(sessions.end([token]), [{ userId: 1, username: 'alex' }]);
    assert.equal(sessions.check(token), null);
    await short.done;
});

test('a long read sees one state while others write, also when it waits for something in between', onPostgres, async (t) => {
    const { place, address } = ourDatabase(t), access = dbAccess(place, null, '/nowhere');
    on(place, (db) => add(db, 'first'));
    const seen = await access.readPaged(async (db) => {
        const before = names(db);
        await inProcess(`const db = new Postgres(placeOf(args[0]), null).open();
            return withImmediate(db, () => run(db, 'INSERT INTO "Tags" ("Name") VALUES (?)', 'second'));`, [address]);
        return [before, names(db)];
    });
    assert.deepEqual([seen, access.read(names)], [[['first'], ['first']], ['first', 'second']]);
});

test('17 long reads: the last one waits for its turn, a short read does not, and after 10 s there is the busy error', onPostgres, async (t) => {
    const { place } = ourDatabase(t), access = dbAccess(place, null, '/nowhere');
    const ends: (() => void)[] = [];
    let running = 0;
    const long = (): Promise<unknown> => access.readPaged(async (db) => {
        running++;
        await new Promise<void>((go) => ends.push(go));
        return scalar(db, 'SELECT count(*) FROM "Tags"');
    });
    const reads = Array.from({ length: MOST_PAGED }, long), start = performance.now(), last = access.readPaged(async (db) => names(db));
    let answered = false;
    void last.then(() => { answered = true; }, () => {});
    await sleep(100);
    assert.deepEqual([running, answered, access.read(names)], [MOST_PAGED, false, []]);
    ends.shift()!();
    assert.deepEqual(await last, []);
    assert.ok(performance.now() - start < 9_000);
    // Full again, and nobody ends in time; the event loop is free meanwhile
    reads.push(long());
    const again = performance.now();
    let turns = 0;
    const timer = setInterval(() => turns++, 100);
    await assert.rejects(access.readPaged(async (db) => names(db)), isBusy);
    clearInterval(timer);
    const waited = performance.now() - again;
    assert.ok(waited > 9_500 && waited < 14_000 && turns > 50, `${waited} ms, ${turns} turns`);
    assert.deepEqual(access.read(names), []);
    for (const end of ends) end();
    assert.deepEqual(await Promise.all(reads), Array.from({ length: MOST_PAGED + 1 }, () => 0));
    await assert.rejects(access.readPaged(() => access.readPaged(async () => 1)), /inside a paged read/);
});

test('the lock is one number for every version of the server', () => {
    assert.equal(WRITER_LOCK, 5_016_042_120);
});

test('a long read that fails says why, and not that its COMMIT did', onPostgres, async (t) => {
    const { place } = ourDatabase(t), access = dbAccess(place), holder = openDb(place);
    try {
        await assert.rejects(access.readPaged(async (db) => db.postgres!.own('SELECT 1 / 0').get()), (error) => (error as PostgresError).code === '22012');
        run(holder, 'BEGIN');
        holder.postgres!.own('LOCK TABLE "Tags"').run();
        await assert.rejects(access.readPaged(async (db) => names(db)), (error) => (error as PostgresError).code === '55P03' && isBusy(error) && notNow(error) !== null);
        run(holder, 'COMMIT');
    } finally { holder.close(); }
    assert.deepEqual(await access.readPaged(async (db) => names(db)), []);
});
