// The queue of notifications, and what the migrator does to it when data comes back that
// another run may have sent from (src/db/notify-data.ts): open deliveries dropped with the reason, the mark moved past
// every notification, done rows as they were; on a restore, and inside the transaction that applies a carry file (or ends
// the sign-ins instead). A release before a migration leaves the queue and a carry file alone.
import assert from 'node:assert/strict';
import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { finishRestore, migrate, type Log, type Mode } from '../src/db/migrator.ts';
import type { Migration } from '../src/db/migration.ts';
import { dropOpen, EXPANDED_TO, MAIL_PLANNED_TO, MAIL_SUMMARY_DAY, SOFTWARE_DAY, SOFTWARE_TOLD } from '../src/db/notify-data.ts';
import { applyCarry, CARRY_APPLYING, CARRY_FILE, carryText } from '../src/db/sessions-carry-file.ts';
import { int, openDb, run } from '../src/db/sqlite.ts';
import { onDb, session, sid, signInDb, signInsOf, type Account } from './carry-helpers.ts';
import { later, nextId, shapeOf, tempFolder } from './db-helpers.ts';

const USERS: Account[] = [{ Id: 1, Username: 'alex', SecurityStamp: 'S1' }, { Id: 2, Username: 'sam', SecurityStamp: 'S2' }];
type Line = Record<string, unknown>;

interface Run {
    /** Another list of migrations, as of a later release */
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
const NOTIFICATIONS = [1, 2, 3, 4].map((id) => [id, id % 2 ? 'notice' : 'event', id % 2 ? 'checkout' : 'item.checkout', '{}', 1_000 * id]);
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
        db.prepare('INSERT INTO Notifications (Id, Kind, Name, Payload, CreatedAt) VALUES (?, ?, ?, ?, ?)')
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

test('an id is never used again after the newest rows are deleted', (t) => {
    const { file } = queueDb(t);
    for (const table of ['Notifications', 'NotificationDeliveries']) {
        assert.match(String(read(file, `SELECT sql FROM sqlite_master WHERE name = '${table}'`)[0]?.sql), /PRIMARY KEY AUTOINCREMENT/);
    }
    onDb(file, (db) => {
        run(db, 'DELETE FROM Notifications WHERE Id >= 3');
        run(db, "INSERT INTO Notifications (Kind, Name, Payload, CreatedAt) VALUES ('notice', 'login', '{}', 9)");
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
    writeFileSync(join(folder, CARRY_FILE), carryText([session('kept', 2, 'S2')]), { mode: 0o600 });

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
        if (how === 'cut short') writeFileSync(join(folder, CARRY_APPLYING), carryText([]));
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

test('a restore moves the mark of the mails to the highest notification and forgets the day of the summary', (t) => {
    for (const marks of ALL_MARKS) {
        const { file } = queueDb(t);
        onDb(file, (db) => {
            if (!marks.includes(EXPANDED_TO)) run(db, 'DELETE FROM NodeState WHERE Key = ?', EXPANDED_TO);
            seedMailMarks(db, marks);
            dropOpen(db, 'restore');
        });
        assert.deepEqual([markOf(file), mailMarks(file)], ['4', [{ Key: MAIL_PLANNED_TO, Value: '4' }]], marks.join());
        assert.equal(migrateIn(file, 'restore').code, 0, marks.join());
    }
});

test('a restore forgets the day of the message about software and licences, but not what it told (#459)', (t) => {
    const { file } = queueDb(t), told = '{"3 end":{"value":"2026-12-31 soon","in":[2]}}';
    onDb(file, (db) => {
        const add = db.prepare('INSERT INTO NodeState (Key, Value) VALUES (?, ?)');
        add.run(SOFTWARE_DAY, 'daily 2026-12-22');
        add.run(SOFTWARE_TOLD, told);
    });
    assert.equal(migrateIn(file, 'restore').code, 0);
    assert.deepEqual(read(file, "SELECT Key, Value FROM NodeState WHERE Key LIKE 'software.%'"), [{ Key: SOFTWARE_TOLD, Value: told }]);
});

test('a backup that has to be brought up to date first: its migration, then the sign-ins end, then the drop', (t) => {
    const { file } = queueDb(t);
    const before = deliveries(file), from = Date.now();
    const { code, lines } = migrateIn(file, 'restore', { migrations: later() });
    assert.equal(code, 0, JSON.stringify(lines.at(-1)));
    const order = ['migration', 'migrated', 'signins-ended', 'notify-dropped', 'restore-ready'];
    assert.deepEqual(lines.map((l) => l.event).filter((e) => order.includes(String(e))), order);
    assertDropped(file, before, 'restore', from, lines);
});

test('a database of a newer release: the start changes nothing, and a carry file waits for that release', (t) => {
    const { file, folder } = queueDb(t);
    assert.equal(migrateIn(file, 'start', { migrations: later() }).code, 0);
    const shape = (): string => {
        const db = new DatabaseSync(file, { readOnly: true });
        try {
            return shapeOf(db);
        } finally {
            db.close();
        }
    };
    const before = { shape: shape(), deliveries: deliveries(file), mark: markOf(file) };
    writeFileSync(join(folder, CARRY_FILE), carryText([]));
    const start = migrateIn(file);
    assert.equal(start.code, 0, JSON.stringify(start.lines.at(-1)));
    const newer = start.lines.find((l) => l.event === 'newer');
    assert.equal(newer?.unknown, nextId('next'));
    assert.ok(!start.lines.some((l) => l.event === 'notify-dropped' || String(l.event).startsWith('sessions-carr')));
    assert.deepEqual({ shape: shape(), deliveries: deliveries(file), mark: markOf(file) }, before);
    assert.ok(existsSync(join(folder, CARRY_FILE)), 'the carry file waits for that release');
    // Its restore refuses such a backup
    const restore = migrateIn(file, 'restore');
    assert.equal(restore.code, 1);
    assert.match(String(restore.lines.at(-1)?.reason), /newer release/);
});
