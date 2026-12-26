// The connection to PostgreSQL breaks (#50): what the server says fits what is in the database, wherever it breaks, and no message goes out
// twice. A relay breaks it (postgres-relay.ts). Run with tests/postgres/run.sh.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { Worker } from 'node:worker_threads';
import { all, get, isBusy, run, withImmediate, type Db } from '../src/db/db.ts';
import { connectTo, openDb } from '../src/db/open.ts';
import type { PostgresPlace } from '../src/db/place.ts';
import { ConnectError, isAway, Lost, NotKnown } from '../src/db/postgres/errors.ts';
import { createSender } from '../src/notify/sender.ts';
import { receiver, type LogLine } from './notify-helpers.ts';
import { onPostgres, ourDatabase, placeOf } from './postgres-helpers.ts';
import { clock } from './signin-helpers.ts';

/** A database with our tables behind a relay; openDb goes through it. */
async function behindRelay(t: TestContext): Promise<PostgresPlace> {
    const { place, address } = ourDatabase(t);
    const relay = new Worker(new URL('./postgres-relay.ts', import.meta.url), { workerData: join(place.host, `.s.PGSQL.${place.port}`) });
    t.after(() => relay.terminate());
    const [port] = await once(relay, 'message') as [number], through = placeOf(address.replace(/^postgres:\/\/[^/]*\/([^?]*).*/, `postgres://postgres@127.0.0.1:${port}/$1?tls=off`));
    const server = connectTo(through, null);
    t.after(() => server.close());
    return through;
}
/** Tells the relay what to do on the connection that is lent next. */
function plan(place: PostgresPlace, what: string): void {
    const db = openDb(place);
    db.postgres!.own(`SELECT 'relay:${what}'`).run();
    db.close();
}
function on<T>(place: PostgresPlace, body: (db: Db) => T): T {
    const db = openDb(place);
    try { return body(db); } finally { db.close(); }
}
const names = (place: PostgresPlace): unknown[] => on(place, (db) => all(db, 'SELECT "Name" FROM "Tags" ORDER BY "Id"').map((row) => row['Name']));
/** Writes two tags; what came back, how long it took, and what is in the database after it. */
function book(place: PostgresPlace, name: string): { readonly said: unknown; readonly ms: number; readonly saved: number } {
    const start = performance.now();
    let said: unknown;
    try {
        said = on(place, (db) => withImmediate(db, () => {
            for (const half of ['1', '2']) run(db, 'INSERT INTO "Tags" ("Name") VALUES (?)', `${name} ${half}`);
            return 'saved';
        }, 0));
    } catch (error) { said = error; }
    return { said, ms: performance.now() - start, saved: names(place).filter((n) => String(n).startsWith(name)).length };
}

test('the line is cut: what is said is what is in the database, and the next write goes through', onPostgres, async (t) => {
    const place = await behindRelay(t);
    const cases: readonly (readonly [plan: string, is: (said: unknown) => boolean, saved: number])[] = [
        ['BEGIN:before', (said) => said instanceof Lost && !(said instanceof NotKnown), 0],
        ['BEGIN:after', (said) => said instanceof Lost && !(said instanceof NotKnown), 0],
        // Between the two statements, by the name of the second tag
        ['2 2:before', (said) => said instanceof Lost && !(said instanceof NotKnown), 0],
        ['3 2:after', (said) => said instanceof Lost && !(said instanceof NotKnown), 0],
        // Nothing was saved, and that is certain: as with a busy database it can be tried again
        ['COMMIT:before', (said) => isBusy(said) && !isAway(said), 0],
        ['COMMIT:after', (said) => said === 'saved', 2],
        // PostgreSQL goes on with the transaction for a while, and comes back after a while
        ['COMMIT:half:700', (said) => isBusy(said) && !isAway(said), 0],
        ['COMMIT:down:1500', (said) => said === 'saved', 2],
    ];
    for (const [n, [what, is, rows]] of cases.entries()) {
        plan(place, what.replace(/^([\w ]+:\w+)$/, '$1:'));
        const { said, saved } = book(place, `cut ${n}`);
        assert.ok(is(said), `${what}: ${String(said)}`);
        assert.equal(saved, rows, what);
        assert.deepEqual(Object.entries(book(place, `next ${n}`)).filter(([key]) => key !== 'ms'), [['said', 'saved'], ['saved', 2]]);
    }
});

test('the line goes silent at the COMMIT: after 15 s the server asks on another one, and says that it is saved', onPostgres, async (t) => {
    const place = await behindRelay(t);
    plan(place, 'COMMIT:mute:');
    const { said, ms, saved } = book(place, 'mute');
    assert.deepEqual([said, saved], ['saved', 2]);
    assert.ok(ms > 14_000 && ms < 27_000, `${ms} ms`);
});

test('what became of the COMMIT cannot be found out within 10 s: an error that says so, and nobody tries again', onPostgres, async (t) => {
    const place = await behindRelay(t);
    // PostgreSQL is in the transaction still, and nobody knows how it ends
    plan(place, 'COMMIT:half:12000');
    const start = performance.now();
    assert.throws(() => on(place, (db) => withImmediate(db, () => run(db, 'INSERT INTO "Tags" ("Name") VALUES (?)', 'open'))), (error: Error) => {
        assert.ok(error instanceof NotKnown && !isBusy(error) && isAway(error), String(error));
        return /could not be found out/.test(error.message);
    });
    const ms = performance.now() - start;
    assert.ok(ms > 9_000 && ms < 14_000, `${ms} ms`);
    // And no way back to it at all
    plan(place, 'COMMIT:down:');
    assert.throws(() => on(place, (db) => withImmediate(db, () => run(db, 'INSERT INTO "Tags" ("Name") VALUES (?)', 'gone'))), NotKnown);
    assert.throws(() => names(place), (error) => error instanceof ConnectError && isAway(error));
});

test('the line is cut between a good send and the write of its result: the receiver gets the message once', onPostgres, async (t) => {
    const place = await behindRelay(t), got = await receiver(t), time = clock(), lines: LogLine[] = [];
    on(place, (db) => {
        run(db, `INSERT INTO "AppSettings" ("Key", "Value", "UpdatedAt") VALUES ('module.webhooks.enabled', 'true', '2026-01-01 00:00:00')`);
        run(db, `INSERT INTO "WebhookEndpoints" ("Url", "Events", "Secret", "Enabled", "CreatedAt") VALUES (?, 'all', NULL, 1, '2026-01-01 00:00:00')`, `${got.base}/hook`);
    });
    const sender = createSender({ place, second: 1_000, outbound: 'loopback', now: time.now, log: (level, msg, fields = {}) => void lines.push({ level, msg, ...fields }) }, { tick: false });
    t.after(() => sender.stop());
    const cuts = ['BEGIN:before:', 'NotificationDeliveries:before:', 'COMMIT:before:', 'COMMIT:after:'];
    for (const [i, cut] of cuts.entries()) {
        on(place, (db) => run(db, `INSERT INTO "Notifications" ("Kind", "Name", "Payload", "CreatedAt") VALUES ('event', 'item.created', ?, ?)`, `{"n":${i}}`, BigInt(time.now())));
        // Claimed, saved and on its way; the line breaks when the result is written
        sender.tick();
        plan(place, cut);
        await sender.idle();
        // Long after the claim has run out: whoever forgot the result would send again
        time.add(3_600_000);
        for (let n = 0; n < 3; n++) { sender.tick(); await sender.idle(); }
        assert.deepEqual(got.got.map(({ body }) => (JSON.parse(body) as { data: { n: number } }).data.n), cuts.slice(0, i + 1).map((_, n) => n), cut);
        const { State, Attempts } = on(place, (db) => get(db, 'SELECT "State", "Attempts" FROM "NotificationDeliveries" ORDER BY "Id" DESC LIMIT 1'))!;
        assert.deepEqual([State, Attempts], ['sent', 1], cut);
    }
    assert.deepEqual(lines.filter(({ level }) => level === 'error').map(({ msg }) => msg), ['notify-error', 'notify-error']);
});
