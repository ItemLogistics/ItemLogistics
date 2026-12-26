// The one Db (src/db/db.ts, src/db/open.ts, #50): what is not written the same way for both databases, and the queue of the messages, give
// the same on either. Run with tests/postgres/run.sh; the part on SQLite needs nothing.
import assert from 'node:assert/strict';
import { dirname, join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { all, columnsOf, get, hasTable, insert, isBusy, journalMode, readTogether, run, scalar, waitAtMost, walNormal, type Db } from '../src/db/db.ts';
import { claim, cleanUpBatch, crashed, dueRows, enqueue, fanOut, finish, liveTargets, queueStatus, type Plan } from '../src/db/notify-queue.ts';
import { connectTo, openDb } from '../src/db/open.ts';
import { fileOf, folderOf, isThere, placeAt, placeText, type At } from '../src/db/place.ts';
import type { PostgresDb } from '../src/db/postgres/client.ts';
import { endSignIns } from '../src/db/signin-data.ts';
import { asSqlite } from '../src/db/sqlite.ts';
import { POSTGRES_START } from '../src/db/start/postgres.ts';
import { ensureSecret, readSecret } from '../src/signin/known.ts';
import { currentDb, tempFolder } from './db-helpers.ts';
import { onPostgres, placeOf, testDatabase } from './postgres-helpers.ts';

/** A new database with our tables, and what openDb takes for it. */
const NEW: Readonly<Record<'sqlite' | 'postgres', (t: TestContext) => At>> = {
    sqlite: (t) => { const file = join(tempFolder(t), 'inventory.db'); currentDb(file, false); const db = openDb(file); run(db, 'PRAGMA journal_mode = WAL'); db.close(); return file; },
    postgres: (t) => {
        const place = placeOf(testDatabase(t)), server = connectTo(place, null), db = server.open({ limits: 'command' });
        t.after(() => server.close());
        db.own([...POSTGRES_START.tables, ...POSTGRES_START.indexes, ...POSTGRES_START.triggers, ...POSTGRES_START.rows].join(';\n')).run();
        db.close();
        return place;
    },
};
/** The same test on both databases. */
function onBoth(name: string, body: (at: At, open: (options?: { readOnly?: boolean; timeoutMs?: number }) => Db) => void): void {
    for (const kind of ['sqlite', 'postgres'] as const) test(`${name} (${kind})`, kind === 'postgres' ? onPostgres : {}, (t) => {
        const at = NEW[kind](t), opened: Db[] = [];
        try {
            body(at, (options) => { const db = openDb(at, options); opened.push(db); return db; });
        } finally { for (const db of opened) db.close(); }
    });
}
const plain = (rows: unknown[]): unknown[] => rows.map((row) => ({ ...(row as object) }));
const tag = (db: Db, name: string): number => insert(db, 'INSERT INTO Tags (Name) VALUES (?)', name);

onBoth('the helpers that ask each database in its own way', (at, open) => {
    const db = open();
    assert.deepEqual(['Tags', 'AuditValues', 'tags', 'pg_class', 'IX_Tags_Name', '"Tags"'].map((name) => hasTable(db, name)), [true, true, false, false, false, false]);
    assert.deepEqual([columnsOf(db, 'Tags'), columnsOf(db, 'CheckPlaces')[0], columnsOf(db, 'none')], [['Id', 'Name'], 'LocationId', []]);
    assert.deepEqual([tag(db, 'red'), tag(db, 'blue'), scalar(db, 'SELECT Name FROM Tags WHERE Id = ?', 2)], [1, 2, 'blue']);
    assert.equal(db.location(), placeText(placeAt(at)));
    assert.equal(isThere(placeAt(at)), true);
});

onBoth('readTogether: one state of the data, while another connection goes on writing', (_at, open) => {
    const reader = open({ readOnly: true }), writer = open();
    tag(writer, 'red');
    readTogether(reader);
    const count = (): unknown => scalar(reader, 'SELECT count(*) FROM Tags');
    assert.equal(count(), 1);
    tag(writer, 'blue');
    assert.equal(count(), 1);
    run(reader, 'COMMIT');
    assert.equal(count(), 2);
    assert.throws(() => tag(reader, 'green'), /read-?only/);
});

onBoth('waitAtMost: how long a statement waits for a lock, and the error of a busy database after it', (_at, open) => {
    const holder = open(), other = open({ timeoutMs: 10_000 });
    tag(holder, 'red');
    run(holder, 'BEGIN');
    run(holder, "UPDATE Tags SET Name = 'held' WHERE Id = 1");
    waitAtMost(other, 30);
    const start = performance.now();
    assert.throws(() => run(other, "UPDATE Tags SET Name = 'mine' WHERE Id = 1"), isBusy);
    assert.ok(performance.now() - start < 5_000, 'not the ten seconds of before');
    run(holder, 'ROLLBACK');
    assert.equal(run(other, "UPDATE Tags SET Name = 'mine' WHERE Id = 1"), 1);
});

onBoth('the queue of the messages: once each, the oldest first, and the same status', (_at, open) => {
    const db = open(), now = 1_800_000_000_000, day = 86_400_000, w = { now, nextMaxMs: day, leaseMaxMs: 60_000 };
    for (const name of ['a', 'b', 'a']) enqueue(db, 'event', name, '{}', now);
    const plan = ({ Name }: { Name: string }): Plan => (Name === 'b' ? { skipped: 'nobody' } : { deliveries: ['1', '1', '2'].map((target) => ({ channel: 'webhook', target, body: null, notAfter: now + day })) });
    const { read, inserted, dropped, bad } = fanOut(db, now, plan, 10, 100);
    // A target of a notification gets one delivery, however often the plan names it
    assert.deepEqual([read, scalar(db, 'SELECT count(*) FROM NotificationDeliveries'), [...dropped], bad], [3, 4, [['nobody', 1]], []], `${inserted} said`);
    assert.deepEqual(dueRows(db, w).map((d) => [d.Id, d.Target, d.CreatedAt]), [[1, '1', now], [3, '2', now]]);

    assert.equal(claim(db, 1, 'token', now + 1_000), true);
    assert.deepEqual([[...liveTargets(db, w)], dueRows(db, w).map((d) => d.Target)], [['webhook:1'], ['2']]);
    const late = { ...w, now: now + 2_000 };
    assert.deepEqual([[...liveTargets(db, late)], dueRows(db, late).map((d) => d.Id), crashed(db, late, 0, false).length, crashed(db, late, 5, false).length], [[], [1, 3], 1, 0]);
    const result = { id: 1, token: 'token', state: 'sent', attempts: 0, nextAt: now, lastResult: '200', at: now } as const;
    assert.deepEqual([finish(db, { ...result, token: 'other' }), finish(db, result), finish(db, result)], [false, true, false]);
    // An attempt that did not count is given back, and the number never goes below 0
    assert.equal(claim(db, 3, 'token', now + 1_000), true);
    run(db, 'UPDATE NotificationDeliveries SET Attempts = 0 WHERE Id = 3');
    assert.equal(finish(db, { ...result, id: 3, state: 'failed', attempts: -1 }), true);
    assert.deepEqual(plain(all(db, 'SELECT Id, State, Attempts, DoneAt FROM NotificationDeliveries WHERE DoneAt IS NOT NULL ORDER BY Id')), [{ Id: 1, State: 'sent', Attempts: 1, DoneAt: now }, { Id: 3, State: 'failed', Attempts: 0, DoneAt: now }]);
    const status = queueStatus(db, now), waiting = Number(scalar(db, "SELECT min(Id) FROM NotificationDeliveries WHERE State = 'pending'"));
    assert.deepEqual([status.mark, status.waiting, status.oldestOpen, Object.entries(status.targets).map(([key, s]) => [key, s.open, s.failed24h]).sort()],
        [3, 0, { id: waiting, target: 'webhook:1', createdAt: now }, [['webhook:1', 1, 0], ['webhook:2', 1, 1]]]);
});

onBoth('the clean-up of the queue takes the oldest first, and rows of the same time by their Id', (_at, open) => {
    const db = open(), ids = (table: string): unknown[] => all(db, `SELECT Id FROM ${table} ORDER BY Id`).map((r) => r['Id']);
    for (const [id, at] of [[5, 20], [3, 20], [9, 10], [4, 20], [1, 99]] as const) {
        run(db, "INSERT INTO Notifications (Id, Kind, Name, Payload, CreatedAt) VALUES (?, 'event', 'a', '{}', ?)", id, at);
        run(db, `INSERT INTO NotificationDeliveries (Id, NotificationId, Key, Channel, Target, State, Attempts, NextAt, NotAfter, CreatedAt, DoneAt)
            VALUES (?, ?, ?, 'webhook', '1', ?, 1, 0, 0, 0, ?)`, id, id, `k${id}`, id === 4 ? 'failed' : 'sent', at);
    }
    run(db, "INSERT INTO NodeState (Key, Value) VALUES ('notify.expanded-to', '100') ON CONFLICT (Key) DO UPDATE SET Value = excluded.Value");
    const cuts = { sent: 50, failed: 50, notifications: 50 };
    assert.deepEqual([cleanUpBatch(db, { ...cuts, notifications: 0 }, 3), ids('NotificationDeliveries')], [3, [1, 5]], 'the failed one, then 9 and 3');
    assert.deepEqual([cleanUpBatch(db, { ...cuts, sent: 0, failed: 0 }, 2), ids('Notifications')], [2, [1, 4, 5]]);
    assert.deepEqual([cleanUpBatch(db, cuts, 10), ids('NotificationDeliveries'), ids('Notifications')], [3, [1], [1]]);
});

onBoth('the sign-ins of a database that is put back end: a new stamp for each account, and another secret', (_at, open) => {
    const db = open(), stamps = (): unknown[] => all(db, 'SELECT SecurityStamp FROM Users ORDER BY Id').map((r) => r['SecurityStamp']);
    for (const name of ['alex', 'sam']) insert(db, "INSERT INTO Users (Username, PasswordHash, Role, IsActive, CreatedAt, SecurityStamp) VALUES (?, 'x', 0, 1, '2026-01-01 00:00:00', 'S')", name);
    const secret = ensureSecret(db);
    assert.deepEqual([ensureSecret(db), readSecret(db)], [secret, secret]);
    assert.deepEqual(endSignIns(db), { accounts: 2, sessions: 0 });
    const [first, second] = stamps() as [string, string];
    assert.match(`${first} ${second}`, /^[0-9A-F]{32} [0-9A-F]{32}$/);
    assert.notEqual(first, second);
    assert.equal(readSecret(db), null);
});

test('what only SQLite has says so on PostgreSQL, and nothing opens before connectTo', onPostgres, (t) => {
    const place = NEW.postgres(t), db = openDb(place) as PostgresDb;
    assert.deepEqual([journalMode(db), walNormal(db), db.postgres], [null, false, db]);
    assert.throws(() => asSqlite(db), /Only a SQLite file has this, not PostgreSQL/);
    assert.throws(() => fileOf(placeAt(place)), /Only a SQLite database is a file, not PostgreSQL/);
    assert.equal(folderOf(placeAt(place), '/var/lib/x'), '/var/lib/x');
    assert.throws(() => openDb({ ...placeAt(place), database: 'another' } as At), /connectTo comes first/);
    assert.throws(() => insert(db, "INSERT INTO AuditValues (EntryId, Data) VALUES (1, '{}')"), /Id/, 'a table without an Id takes run()');
    db.close();
});

test('a file: asSqlite is the same connection, a missing one is not there, and the folder is its own', (t) => {
    const file = NEW.sqlite(t) as string, db = openDb(file);
    assert.deepEqual([asSqlite(db) === db, journalMode(db), db.postgres, get(db, 'SELECT 1 AS n')!['n']], [true, 'wal', undefined, 1]);
    db.close();
    assert.deepEqual([isThere(placeAt(`${file}.none`)), folderOf(placeAt(file)), folderOf(placeAt(file), '/data')], [false, dirname(file), '/data']);
});
