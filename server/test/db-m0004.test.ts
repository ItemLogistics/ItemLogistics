// m0004_notify (#65 step 6): the queue of notifications, and what the migrator does to it when data comes back that
// another run may have sent from (src/db/notify-data.ts): open deliveries dropped with the reason, the mark moved past
// every notification, done rows as they were; on a restore, inside the transaction that applies a carry file (or ends
// the sign-ins instead), and after an older release ran. A migrator of step 5 leaves a database with the queue alone.
import assert from 'node:assert/strict';
import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { finishRestore, migrate, type Log, type Mode } from '../src/db/migrator.ts';
import { MIGRATIONS } from '../src/db/migrations/index.ts';
import { m0001 } from '../src/db/migrations/m0001-adopt.ts';
import { m0002 } from '../src/db/migrations/m0002-normalize.ts';
import { m0003 } from '../src/db/migrations/m0003-signin.ts';
import type { Migration } from '../src/db/migrations/types.ts';
import { dropOpen, EXPANDED_TO, logDropped, MAIL_PLANNED_TO, MAIL_SUMMARY_DAY } from '../src/db/notify-data.ts';
import { applyCarry, CARRY_APPLYING, CARRY_FILE, carryText } from '../src/db/sessions-carry-file.ts';
import { int, openDb, run } from '../src/db/sqlite.ts';
import { onDb, session, sid, signInDb, signInsOf, type Account } from './carry-helpers.ts';
import { currentShape, HISTORY, historyDb, shapeOf, tempFolder } from './db-helpers.ts';

const STEP5 = [m0001, m0002, m0003];
const USERS: Account[] = [{ Id: 1, Username: 'alex', SecurityStamp: 'S1' }, { Id: 2, Username: 'sam', SecurityStamp: 'S2' }];
type Line = Record<string, unknown>;

interface Run {
    /** Another list of migrations: STEP5 is the migrator of a release of step 5. */
    readonly migrations?: readonly Migration[];
    /** Called with each log line as it is written. */
    readonly onLine?: (line: Line) => void;
}

/** migrate in-process; the exit code and its log lines. */
function migrateIn(file: string, mode: Mode = 'start', options: Run = {}): { code: number; lines: Line[] } {
    const lines: Line[] = [];
    const log: Log = (level, event, fields = {}) => {
        const line = { level, event, ...fields };
        lines.push(line);
        options.onLine?.(line);
    };
    return { code: migrate(file, { mode, log, ...(options.migrations ? { migrations: options.migrations } : {}) }), lines };
}

/** Rows of a file, read through a connection of its own. */
function read(file: string, sql: string): Line[] {
    const db = new DatabaseSync(file, { readOnly: true });
    try {
        return db.prepare(sql).all().map((r) => ({ ...r }));
    } finally {
        db.close();
    }
}

const deliveries = (file: string): Line[] => read(file, 'SELECT * FROM NotificationDeliveries ORDER BY Id');
const markOf = (file: string): unknown => read(file, `SELECT Value FROM NodeState WHERE Key = '${EXPANDED_TO}'`)[0]?.Value;

const mailMarks = (file: string): Line[] =>
    read(file, `SELECT Key, Value FROM NodeState WHERE Key IN ('${MAIL_PLANNED_TO}', '${MAIL_SUMMARY_DAY}') ORDER BY Key`);

// Four notifications, the first two fanned out (mark 2), and deliveries in every state and channel: ids 1-4 open
// (pending or sending, two of them mails), 5-8 done.
const NOTIFICATIONS = [1, 2, 3, 4].map((id) => [id, id % 2 ? 'notice' : 'event', id % 2 ? 'checkout' : 'item.checkout', '{}', 'dotnet', 1_000 * id]);
const DELIVERIES: [number, number, string, string, string | null, string, string | null, number | null, string | null][] = [
    // Id, NotificationId, Channel, Target, Body, State, ClaimToken, LeaseUntil, LastResult
    [1, 1, 'ntfy', 'ntfy', '{"title":"t"}', 'pending', null, null, 'timeout'],
    [2, 1, 'webhook', '1', '{"event":"item.checkout"}', 'sending', 'claim-2', 9_000, null],
    [3, 1, 'mail', 'a@example.test', 'mail to a', 'pending', null, null, null],
    [4, 2, 'mail', 'b@example.test', 'mail to b', 'sending', 'claim-4', 9_000, null],
    [5, 2, 'ntfy', 'ntfy', '{"title":"u"}', 'sent', null, null, '200'],
    [6, 2, 'webhook', '1', '{"event":"item.checkout"}', 'failed', null, null, '500'],
    [7, 1, 'mail', 'c@example.test', null, 'sent', null, null, '200'],
    [8, 2, 'webhook', '2', '{"event":"item.checkout"}', 'dropped', null, null, 'expired'],
];
const OPEN = [1, 2, 3, 4];

/** Puts the queue above into an open database of this release. */
function seedQueue(db: DatabaseSync): void {
    for (const n of NOTIFICATIONS) {
        db.prepare('INSERT INTO Notifications (Id, Kind, Name, Payload, Source, CreatedAt) VALUES (?, ?, ?, ?, ?, ?)')
            .run(...n.map((v) => (typeof v === 'number' ? int(v) : v)));
    }
    for (const [id, notification, channel, target, body, state, claim, lease, result] of DELIVERIES) {
        const done = ['sent', 'failed', 'dropped'].includes(state) ? int(5_000 + id) : null;
        db.prepare('INSERT INTO NotificationDeliveries (Id, NotificationId, Key, Channel, Target, Recipient, Body, State, Attempts, '
            + 'NextAt, NotAfter, ClaimToken, LeaseUntil, CreatedAt, DoneAt, LastResult) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
            .run(int(id), int(notification), `${id}`.padStart(32, '0'), channel, target, channel === 'mail' ? int(1) : null, body, state,
                int(id % 3), int(1_000), int(99_000), claim, lease === null ? null : int(lease), int(1_000), done, result);
    }
    db.prepare('UPDATE NodeState SET Value = ? WHERE Key = ?').run('2', EXPANDED_TO);
}

/** Every combination of the three marks a drop moves or deletes. */
const ALL_MARKS = [EXPANDED_TO, MAIL_PLANNED_TO, MAIL_SUMMARY_DAY]
    .reduce<string[][]>((sets, key) => [...sets, ...sets.map((set) => [...set, key])], [[]]);

function seedMailMarks(db: DatabaseSync, marks: readonly string[]): void {
    const add = db.prepare('INSERT INTO NodeState (Key, Value) VALUES (?, ?)');
    if (marks.includes(MAIL_PLANNED_TO)) add.run(MAIL_PLANNED_TO, '1');
    if (marks.includes(MAIL_SUMMARY_DAY)) add.run(MAIL_SUMMARY_DAY, 'daily 2026-12-22');
}

/** A database of this release with two accounts, a live sign-in and the queue; its folder. */
function queueDb(t: { after(fn: () => void): void }): { file: string; folder: string } {
    const folder = tempFolder(t);
    const file = join(folder, 'inventory.db');
    signInDb(file, { users: USERS, sessions: [session('restored-live', 1, 'S1')] });
    onDb(file, seedQueue);
    return { file, folder };
}

/** The open rows dropped with the reason at about `now`, everything else as before; the mark at the highest id. */
function assertDropped(file: string, before: Line[], reason: string, from: number, lines: Line[]): void {
    const after = deliveries(file);
    assert.equal(after.length, before.length);
    for (const [i, row] of after.entries()) {
        const was = before[i]!;
        if (!OPEN.includes(Number(row.Id))) {
            assert.deepEqual(row, was, `delivery ${row.Id} is done and stays as it was`);
            continue;
        }
        assert.equal(row.State, 'dropped', `delivery ${row.Id}`);
        assert.equal(row.LastResult, reason);
        assert.ok(Number(row.DoneAt) >= from && Number(row.DoneAt) <= Date.now(), `delivery ${row.Id}: DoneAt is now`);
        assert.deepEqual([row.ClaimToken, row.LeaseUntil], [null, null]);
        assert.equal(row.Body, row.Channel === 'mail' ? null : was.Body, `delivery ${row.Id}: only a mail's body goes`);
        for (const column of ['NotificationId', 'Key', 'Channel', 'Target', 'Recipient', 'Attempts', 'NextAt', 'NotAfter', 'CreatedAt']) {
            assert.equal(row[column], was[column], `delivery ${row.Id}: ${column} kept`);
        }
    }
    assert.equal(markOf(file), '4');
    assert.deepEqual(mailMarks(file), [{ Key: MAIL_PLANNED_TO, Value: '4' }], 'no old event is mailed, no second summary');
    assert.equal(read(file, 'SELECT count(*) AS n FROM Notifications')[0]?.n, 4, 'no notification is deleted');
    const dropped = lines.filter((l) => l.event === 'notify-dropped' && l.reason === reason);
    assert.deepEqual(dropped.map((l) => [l.level, l.deliveries, l.notifications]), [['warn', 4, 2]]);
}

for (const name of [...HISTORY, 'empty']) {
    test(`${name}: migrate gives the shape of current.sql with an empty queue and the mark 0`, (t) => {
        const file = join(tempFolder(t), 'inventory.db');
        if (name !== 'empty') historyDb(name, file);
        const { code, lines } = migrateIn(file);
        assert.equal(code, 0, JSON.stringify(lines.at(-1)));
        const db = new DatabaseSync(file, { readOnly: true });
        try {
            assert.equal(shapeOf(db), currentShape());
        } finally {
            db.close();
        }
        assert.deepEqual(read(file, 'SELECT (SELECT count(*) FROM Notifications) AS n, (SELECT count(*) FROM NotificationDeliveries) AS d'),
            [{ n: 0, d: 0 }]);
        assert.deepEqual(read(file, 'SELECT Key, Value FROM NodeState'), [{ Key: EXPANDED_TO, Value: '0' }]);
    });
}

/** A database of step 5 (head m0003) with a live sign-in and two facts. */
function step5Db(t: { after(fn: () => void): void }): string {
    const file = join(tempFolder(t), 'inventory.db');
    historyDb('05923f4', file);
    assert.equal(migrateIn(file, 'start', { migrations: STEP5 }).code, 0);
    onDb(file, (db) => {
        run(db, "INSERT INTO NodeState (Key, Value) VALUES ('signin.bridge-until', '1000'), ('other.fact', 'x')");
        run(db, "INSERT INTO Sessions VALUES ('s', 1, 'c', 'S1', 1, 1000, 9000000000000, 1000, NULL, 0)");
    });
    return file;
}

test('a database of step 5 gets the queue and the mark, and keeps its sign-ins and facts', (t) => {
    const file = step5Db(t);
    const { code, lines } = migrateIn(file);
    assert.equal(code, 0, JSON.stringify(lines.at(-1)));
    assert.ok(lines.some((l) => l.event === 'migration' && l.id === 'm0004_notify'));
    assert.deepEqual(read(file, 'SELECT Key, Value FROM NodeState ORDER BY Key'), [
        { Key: EXPANDED_TO, Value: '0' }, { Key: 'other.fact', Value: 'x' }, { Key: 'signin.bridge-until', Value: '1000' },
    ]);
    assert.equal(read(file, 'SELECT count(*) AS n FROM Sessions WHERE EndedAt IS NULL')[0]?.n, 1);
});

test('a restore of a backup of step 5: m0004 runs first, then the sign-ins end and the drop finds an empty queue', (t) => {
    const file = step5Db(t);
    const { code, lines } = migrateIn(file, 'restore');
    assert.equal(code, 0, JSON.stringify(lines.at(-1)));
    const at = (event: string): number => lines.findIndex((l) => l.event === event && (event !== 'migration' || l.id === 'm0004_notify'));
    assert.ok(at('migration') >= 0 && at('migration') < at('signins-ended') && at('signins-ended') < at('notify-dropped'),
        JSON.stringify(lines.map((l) => l.event)));
    assert.deepEqual(lines.filter((l) => l.event === 'notify-dropped').map((l) => [l.level, l.reason, l.deliveries, l.notifications]),
        [['info', 'restore', 0, 0]]);
    assert.equal(markOf(file), '0');
    assert.equal(read(file, 'SELECT count(*) AS n FROM Sessions WHERE EndedAt IS NULL')[0]?.n, 0);
});

test('AUTOINCREMENT: an id is never used again after the newest rows are deleted', (t) => {
    const { file } = queueDb(t);
    for (const table of ['Notifications', 'NotificationDeliveries']) {
        assert.match(String(read(file, `SELECT sql FROM sqlite_master WHERE name = '${table}'`)[0]?.sql), /PRIMARY KEY AUTOINCREMENT/);
    }
    onDb(file, (db) => {
        run(db, 'DELETE FROM Notifications WHERE Id >= 3');
        run(db, "INSERT INTO Notifications (Kind, Name, Payload, Source, CreatedAt) VALUES ('notice', 'login', '{}', 'node', 9)");
    });
    assert.deepEqual(read(file, 'SELECT Id FROM Notifications ORDER BY Id').map((r) => r.Id), [1, 2, 5]);
});

test('--for-restore drops the open deliveries of the copy and moves the mark, with the sign-ins ended', (t) => {
    const { file } = queueDb(t);
    const before = deliveries(file);
    const from = Date.now();
    const { code, lines } = migrateIn(file, 'restore');
    assert.equal(code, 0, JSON.stringify(lines.at(-1)));
    assertDropped(file, before, 'restore', from, lines);
    assert.ok(lines.findIndex((l) => l.event === 'signins-ended') < lines.findIndex((l) => l.event === 'notify-dropped'));
    // A second restore finds nothing open: an info line with zeros
    const again = migrateIn(file, 'restore').lines.filter((l) => l.event === 'notify-dropped');
    assert.deepEqual(again.map((l) => [l.level, l.deliveries, l.notifications]), [['info', 0, 0]]);
});

test('a restore ends the sign-ins and drops in one transaction: when either fails, neither happened and nothing is logged', (t) => {
    const { file } = queueDb(t);
    const now = (): { users: Line[]; sessions: Line[]; deliveries: Line[] } => ({
        users: read(file, 'SELECT * FROM Users ORDER BY Id'), sessions: read(file, 'SELECT * FROM Sessions'), deliveries: deliveries(file),
    });
    const before = now();
    // The drop fails after the sign-ins were ended; then the COMMIT fails (as on a full disk)
    const failures: ((sql: string) => boolean)[] = [(sql) => sql.startsWith('UPDATE NotificationDeliveries'), (sql) => sql === 'COMMIT'];
    for (const fails of failures) {
        const lines: Line[] = [];
        const db = openDb(file);
        try {
            assert.throws(() => finishRestore(broken(db, fails), (level, event) => lines.push({ level, event })), /disk is full/);
        } finally {
            db.close();
        }
        assert.deepEqual(lines, []);
        assert.deepEqual(now(), before);
        assert.equal(markOf(file), '2');
    }
    const db = openDb(file);
    const lines: Line[] = [];
    try {
        finishRestore(db, (level, event, fields) => lines.push({ level, event, ...fields }));
    } finally {
        db.close();
    }
    assert.deepEqual(lines.map((l) => l.event), ['signins-ended', 'notify-dropped']);
    assert.equal(read(file, 'SELECT count(*) AS n FROM Sessions WHERE EndedAt IS NULL')[0]?.n, 0);
    assertDropped(file, before.deliveries, 'restore', 0, lines);
});

/** The connection with every statement `fails` names failing (as on a full disk); `commits` counts COMMITs that ran. */
function broken(db: DatabaseSync, fails: (sql: string, commits: number) => boolean): DatabaseSync {
    let commits = 0;
    return new Proxy(db, {
        get(target, name) {
            if (name === 'prepare') {
                return (sql: string) => {
                    if (fails(sql, commits)) throw Object.assign(new Error('database or disk is full'), { errcode: 13 });
                    const statement = target.prepare(sql);
                    if (sql !== 'COMMIT') return statement;
                    return {
                        run: () => {
                            const result = statement.run();
                            commits++;
                            return result;
                        },
                    };
                };
            }
            const value: unknown = Reflect.get(target, name, target);
            return typeof value === 'function' ? value.bind(target) : value;
        },
    });
}

const carryOne = (folder: string): void =>
    writeFileSync(join(folder, CARRY_FILE), carryText({ sessions: [session('kept', 2, 'S2')], facts: [] }), { mode: 0o600 });

test('a carry file drops the open deliveries in the transaction that puts the carried sign-ins in', (t) => {
    const { file, folder } = queueDb(t);
    carryOne(folder);
    const before = deliveries(file);
    const from = Date.now();
    const { code, lines } = migrateIn(file);
    assert.equal(code, 0, JSON.stringify(lines.at(-1)));
    assertDropped(file, before, 'rollback', from, lines);
    assert.deepEqual(signInsOf(file).sessions.map((s) => s.Id), [sid('kept')]);
    assert.equal(existsSync(join(folder, CARRY_FILE)) || existsSync(join(folder, CARRY_APPLYING)), false);
    // No file at the next start: nothing more is dropped
    onDb(file, (db) => run(db, "UPDATE NotificationDeliveries SET State = 'pending', DoneAt = NULL WHERE Id = 1"));
    assert.ok(!migrateIn(file).lines.some((l) => l.event === 'notify-dropped'));
    assert.equal(deliveries(file)[0]?.State, 'pending');
});

test('a kill after the carry\'s COMMIT and before the file is removed cannot lose the drop: it committed with the sign-ins', (t) => {
    const { file, folder } = queueDb(t);
    carryOne(folder);
    const db = openDb(file);
    try {
        // As after a kill: nothing reaches the database after the first COMMIT, and the start ends at its next log line.
        const killed = broken(db, (_sql, commits) => commits > 0);
        const log: Log = (_level, event) => {
            if (event === 'sessions-carried') throw new Error('killed');
        };
        assert.throws(() => applyCarry(killed, folder, log));
    } finally {
        db.close();
    }
    assert.ok(existsSync(join(folder, CARRY_APPLYING)), 'the file is still there');
    assert.deepEqual(signInsOf(file).sessions.map((s) => s.Id), [sid('kept')]);
    assert.deepEqual(deliveries(file).filter((r) => OPEN.includes(Number(r.Id))).map((r) => `${r.State} ${r.LastResult}`),
        OPEN.map(() => 'dropped rollback'));
    assert.equal(markOf(file), '4');
    // The next start finds the file cut short, ends the sign-ins, and has nothing left to drop
    const next = migrateIn(file);
    assert.equal(next.code, 0, JSON.stringify(next.lines.at(-1)));
    assert.ok(next.lines.some((l) => l.event === 'sessions-carry-cut-short'));
    assert.deepEqual(next.lines.filter((l) => l.event === 'notify-dropped').map((l) => [l.level, l.deliveries, l.notifications]),
        [['info', 0, 0]]);
});

test('a carry file whose transaction did not commit drops nothing; the next start ends the sign-ins and drops then', (t) => {
    const { file, folder } = queueDb(t);
    carryOne(folder);
    const before = deliveries(file);
    const db = openDb(file);
    try {
        // COMMIT and the fallback fail as on a full disk
        const full = broken(db, (sql) => sql === 'COMMIT' || sql.startsWith('UPDATE Sessions SET EndedAt'));
        assert.throws(() => applyCarry(full, folder, () => {}), /disk is full/);
    } finally {
        db.close();
    }
    assert.deepEqual(deliveries(file), before, 'the drop went back with the carried sign-ins');
    assert.equal(markOf(file), '2');
    const from = Date.now();
    const { code, lines } = migrateIn(file);
    assert.equal(code, 0, JSON.stringify(lines.at(-1)));
    assert.ok(lines.some((l) => l.event === 'sessions-carry-cut-short'));
    assertDropped(file, before, 'rollback', from, lines);
});

test('a carry file cut short at a start before, and one that is refused, drop the open deliveries too', (t) => {
    for (const how of ['cut short', 'refused'] as const) {
        const { file, folder } = queueDb(t);
        if (how === 'cut short') writeFileSync(join(folder, CARRY_APPLYING), carryText({ sessions: [], facts: [] }));
        else writeFileSync(join(folder, CARRY_FILE), 'not a carry file\n');
        const before = deliveries(file);
        const from = Date.now();
        const { code, lines } = migrateIn(file);
        assert.equal(code, 0, `${how}: ${JSON.stringify(lines.at(-1))}`);
        assert.ok(lines.some((l) => l.event === (how === 'cut short' ? 'sessions-carry-cut-short' : 'sessions-carry-refused')), how);
        assertDropped(file, before, 'rollback', from, lines);
        assert.equal(signInsOf(file).sessions.filter((s) => s.EndedAt === null).length, 0, `${how}: the sign-ins ended`);
    }
});

test('no carry file, no drop: a start of this release leaves the open deliveries to the sender', (t) => {
    const { file } = queueDb(t);
    const before = deliveries(file);
    const { code, lines } = migrateIn(file);
    assert.equal(code, 0);
    assert.ok(!lines.some((l) => l.event === 'notify-dropped'));
    assert.deepEqual(deliveries(file), before);
    assert.equal(markOf(file), '2');
});

test('after an older release ran (MetadataSource is back): the open deliveries are dropped with the repair', (t) => {
    // With and without each of the marks: the migrator refuses a change in NodeState it was not told of
    for (const marks of ALL_MARKS) {
        const markLost = !marks.includes(EXPANDED_TO);
        const { file } = queueDb(t);
        onDb(file, (db) => {
            run(db, 'ALTER TABLE InventoryItems ADD COLUMN MetadataSource TEXT NULL');
            // A mark that is gone comes back (declared as a row more, or the migrator would refuse the change)
            if (markLost) run(db, 'DELETE FROM NodeState WHERE Key = ?', EXPANDED_TO);
            seedMailMarks(db, marks);
        });
        const before = deliveries(file);
        // --check rolls the repair back: no drop is reported for it
        const check = migrateIn(file, 'check');
        assert.equal(check.code, 3, JSON.stringify(check.lines.at(-1)));
        assert.ok(!check.lines.some((l) => l.event === 'notify-dropped'));
        const from = Date.now();
        const { code, lines } = migrateIn(file);
        assert.equal(code, 0, JSON.stringify(lines.at(-1)));
        assert.ok(lines.some((l) => l.event === 'sessions-cleared'));
        assert.ok(lines.some((l) => l.event === 'drift-repaired'));
        const dropped = lines.filter((l) => l.event === 'notify-dropped');
        assert.deepEqual(dropped.map((l) => [l.reason, l.deliveries, l.notifications]), [['older-release', 4, markLost ? 4 : 2]]);
        if (!markLost) assertDropped(file, before, 'older-release', from, lines);
        assert.equal(markOf(file), '4');
        assert.deepEqual(mailMarks(file), [{ Key: MAIL_PLANNED_TO, Value: '4' }], marks.join());
    }
});

test('a restore moves the mark of the mails to the highest notification and forgets the day of the summary', (t) => {
    for (const marks of ALL_MARKS) {
        const { file } = queueDb(t);
        onDb(file, (db) => {
            if (!marks.includes(EXPANDED_TO)) run(db, 'DELETE FROM NodeState WHERE Key = ?', EXPANDED_TO);
            seedMailMarks(db, marks);
            const before = Number(db.prepare('SELECT count(*) AS n FROM NodeState').get()!['n']);
            const dropped = dropOpen(db, 'restore')!;
            assert.equal(Number(db.prepare('SELECT count(*) AS n FROM NodeState').get()!['n']) - before, dropped.rows.get('NodeState'), marks.join());
        });
        assert.deepEqual([markOf(file), mailMarks(file)], ['4', [{ Key: MAIL_PLANNED_TO, Value: '4' }]], marks.join());
        assert.equal(migrateIn(file, 'restore').code, 0, marks.join());
    }
});

test('dropOpen changes nothing and logs nothing on a database without the queue', (t) => {
    const file = join(tempFolder(t), 'inventory.db');
    historyDb('05923f4', file);
    assert.equal(migrateIn(file, 'start', { migrations: STEP5 }).code, 0);
    onDb(file, (db) => run(db, "INSERT INTO NodeState (Key, Value) VALUES ('other.fact', 'x')"));
    const db = openDb(file);
    try {
        assert.equal(dropOpen(db, 'restore'), null);
    } finally {
        db.close();
    }
    const lines: Line[] = [];
    logDropped((level, event) => lines.push({ level, event }), null);
    assert.deepEqual(lines, []);
    assert.deepEqual(read(file, 'SELECT Key FROM NodeState'), [{ Key: 'other.fact' }]);
});

test('a migrator of step 5 (head m0003) finds a database with the queue newer: it starts and changes nothing', (t) => {
    const { file, folder } = queueDb(t);
    const shape = (): string => {
        const db = new DatabaseSync(file, { readOnly: true });
        try {
            return shapeOf(db);
        } finally {
            db.close();
        }
    };
    const before = { shape: shape(), deliveries: deliveries(file), mark: markOf(file) };
    writeFileSync(join(folder, CARRY_FILE), carryText({ sessions: [], facts: [] }));
    const start = migrateIn(file, 'start', { migrations: STEP5 });
    assert.equal(start.code, 0, JSON.stringify(start.lines.at(-1)));
    const newer = start.lines.find((l) => l.event === 'newer');
    // m0004 and every migration after it, exactly
    assert.equal(newer?.unknown, MIGRATIONS.slice(STEP5.length).map((m) => m.id).join(','));
    assert.equal(String(newer?.unknown).split(',')[0], 'm0004_notify');
    assert.ok(!start.lines.some((l) => l.event === 'notify-dropped' || String(l.event).startsWith('sessions-carr')));
    assert.deepEqual({ shape: shape(), deliveries: deliveries(file), mark: markOf(file) }, before);
    assert.ok(existsSync(join(folder, CARRY_FILE)), 'the carry file waits for this release');
    // Its restore refuses such a backup
    const restore = migrateIn(file, 'restore', { migrations: STEP5 });
    assert.equal(restore.code, 1);
    assert.match(String(restore.lines.at(-1)?.reason), /newer release/);
});
