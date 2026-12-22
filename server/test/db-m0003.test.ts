// m0003_signin (#65 step 5): the tables of the sign-ins, the owner of a conversation, what a restore and a run of an
// older release do to the sign-ins (src/db/signin-data.ts), and converge()'s new nullable columns. The conversations
// are checked with the migrations before m0006, which drops them (#65 step 7b).
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { headSchema, migrate, type Log } from '../src/db/migrator.ts';
import { MIGRATIONS } from '../src/db/migrations/index.ts';
import { m0001 } from '../src/db/migrations/m0001-adopt.ts';
import { m0002 } from '../src/db/migrations/m0002-normalize.ts';
import { converge, RefusedError } from '../src/db/rebuild.ts';
import { readSchema } from '../src/db/schema.ts';
import { run, runScript } from '../src/db/sqlite.ts';
import { currentShape, events, historyDb, migrateProcess, shapeOf, tempFolder } from './db-helpers.ts';

const quiet: Log = () => {};
/** The migrations of a release of step 7a, before the assistant's tables went (m0006). */
const BEFORE_M0006 = MIGRATIONS.slice(0, MIGRATIONS.findIndex((m) => m.id === 'm0006_no_assistant'));
/** migrate as a start with those migrations: the exit code and the log lines. */
function migrateBefore6(file: string): { status: number; lines: Record<string, unknown>[] } {
    const lines: Record<string, unknown>[] = [];
    const status = migrate(file, { mode: 'start', log: (_level, event, fields = {}) => lines.push({ event, ...fields }), migrations: BEFORE_M0006 });
    return { status, lines };
}
const shapeBefore6 = (): string => headSchema(BEFORE_M0006).map((o) => `${o.sql};`).join('\n');
const open = (file: string): DatabaseSync => new DatabaseSync(file, { enableForeignKeyConstraints: false });
const rows = (db: DatabaseSync, sql: string): string[] =>
    db.prepare(sql).all().map((r) => Object.values(r).map((v) => String(v)).join(' '));
/** Rows of a file, read and closed again. */
function read(file: string, sql: string): string[] {
    const db = new DatabaseSync(file, { readOnly: true });
    try {
        return rows(db, sql);
    } finally {
        db.close();
    }
}
function write(file: string, ...statements: string[]): void {
    const db = open(file);
    try {
        for (const statement of statements) run(db, statement);
    } finally {
        db.close();
    }
}

/** A database a release of step 4 left (m0001 and m0002), with conversations, the last one deleted. */
function stepFourDb(t: { after(fn: () => void): void }): string {
    const file = join(tempFolder(t), 'inventory.db');
    historyDb('05923f4', file);
    assert.equal(migrate(file, { mode: 'start', log: quiet, migrations: [m0001, m0002] }), 0);
    write(file,
        "INSERT INTO ChatConversations (Id, CreatedAt, LastMessageAt) VALUES (1, '2026-01-01 00:00:00', '2026-01-01 00:00:01'), "
            + "(2, '2026-01-02 00:00:00', '2026-01-02 00:00:01'), (3, '2026-01-03 00:00:00', '2026-01-03 00:00:00')",
        "INSERT INTO ChatMessages (ConversationId, Role, Content, CreatedAt) VALUES (1, 0, 'How many?', '2026-01-01 00:00:00'), "
            + "(1, 1, 'Seven.', '2026-01-01 00:00:01'), (2, 0, 'Where?', '2026-01-02 00:00:00')",
        'DELETE FROM ChatConversations WHERE Id = 3');
    return file;
}

/** A database of this release with the seed's accounts (alex 1, sam 2). */
function headDb(t: { after(fn: () => void): void }): string {
    const file = join(tempFolder(t), 'inventory.db');
    historyDb('05923f4', file);
    assert.equal(migrateProcess(['--db', file]).status, 0);
    return file;
}

const session = (id: string, user: number, ended: number | null, bridged = 0): string =>
    'INSERT INTO Sessions (Id, UserId, UserCreatedAt, Stamp, Persistent, CreatedAt, ExpiresAt, RenewedAt, EndedAt, Bridged) '
    + `VALUES ('${id}', ${user}, '2026-01-02 03:04:05', 'S1', 1, 1000, 9000000000000, 1000, ${ended ?? 'NULL'}, ${bridged})`;

/** Sign-ins live, ended and bridged, and two facts of Node's. */
function addSessions(file: string): void {
    write(file, session('a-live', 1, null), session('a-ended', 1, 5000), session('b-live-bridged', 2, null, 1),
        session('b-ended-bridged', 2, 6000, 1), "INSERT INTO NodeState (Key, Value) VALUES ('signin.bridge-until', '1000'), ('other.fact', 'x')");
}

test('m0003 on a database of step 4: conversations and messages kept with their ids, no owner, sequence kept', (t) => {
    const file = stepFourDb(t);
    const result = migrateBefore6(file);
    assert.equal(result.status, 0, JSON.stringify(result.lines.at(-1)));
    assert.ok(result.lines.some((l) => l.event === 'rebuilt' && l.table === 'ChatConversations' && l.rows === 2));
    assert.ok(!result.lines.some((l) => l.event === 'drift-repaired'));
    const db = new DatabaseSync(file, { readOnly: true });
    try {
        assert.equal(shapeOf(db), shapeBefore6());
        assert.deepEqual(rows(db, 'SELECT Id, CreatedAt, LastMessageAt, UserId FROM ChatConversations ORDER BY Id'),
            ['1 2026-01-01 00:00:00 2026-01-01 00:00:01 null', '2 2026-01-02 00:00:00 2026-01-02 00:00:01 null']);
        assert.deepEqual(rows(db, 'SELECT ConversationId, Content FROM ChatMessages ORDER BY Id'), ['1 How many?', '1 Seven.', '2 Where?']);
        assert.deepEqual(rows(db, "SELECT seq FROM sqlite_sequence WHERE name = 'ChatConversations'"), ['3']);
        assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
        // NodeState holds only the mark of the notifications (m0004)
        assert.deepEqual(rows(db, 'SELECT count(*) FROM Sessions UNION ALL SELECT Key FROM NodeState'), ['0', 'notify.expanded-to']);
    } finally {
        db.close();
    }
});

test('deleting a user deletes their sign-ins and conversations with their messages (foreign keys on, as EF)', (t) => {
    const file = join(tempFolder(t), 'inventory.db');
    historyDb('05923f4', file);
    assert.equal(migrateBefore6(file).status, 0);
    addSessions(file);
    write(file, "INSERT INTO ChatConversations (Id, CreatedAt, LastMessageAt, UserId) VALUES (1, 'x', 'x', 2), (2, 'x', 'x', 1), (3, 'x', 'x', NULL)",
        "INSERT INTO ChatMessages (ConversationId, Role, Content, CreatedAt) VALUES (1, 0, 'mine', 'x'), (2, 0, 'yours', 'x')",
        // The seed's other rows that name sam, so the delete is only about the sign-ins and the conversations
        'DELETE FROM StockMovements WHERE UserId = 2');
    const db = new DatabaseSync(file, { enableForeignKeyConstraints: true });
    try {
        run(db, 'DELETE FROM Users WHERE Id = 2');
        assert.deepEqual(rows(db, 'SELECT Id FROM Sessions ORDER BY Id'), ['a-ended', 'a-live']);
        assert.deepEqual(rows(db, 'SELECT Id FROM ChatConversations ORDER BY Id'), ['2', '3']);
        assert.deepEqual(rows(db, 'SELECT Content FROM ChatMessages'), ['yours']);
    } finally {
        db.close();
    }
});

test('--for-restore: every account a new stamp, every sign-in ended, a new known-browser key; also for a backup older than the sign-ins', (t) => {
    const file = headDb(t);
    addSessions(file);
    // The known-browser key of the backup goes: the backup may be in other hands (#65 step 8h)
    const keep = new DatabaseSync(file);
    try {
        keep.prepare("INSERT OR REPLACE INTO NodeState (Key, Value) VALUES ('signin.known.secret', 'x'), ('other.fact', 'y')").run();
    } finally {
        keep.close();
    }
    const result = migrateProcess(['--for-restore', '--db', file]);
    assert.equal(result.status, 0, JSON.stringify(result.lines.at(-1)));
    assert.deepEqual(read(file, "SELECT Key FROM NodeState WHERE Key IN ('signin.known.secret', 'other.fact')"), ['other.fact']);
    const ended = result.lines.find((l) => l.event === 'signins-ended');
    assert.deepEqual([ended?.accounts, ended?.sessions], [2, 2]);
    const stamps = read(file, 'SELECT SecurityStamp FROM Users ORDER BY Id');
    assert.equal(stamps.length, 2);
    for (const stamp of stamps) assert.match(stamp, /^[0-9A-F]{32}$/);
    assert.notEqual(stamps[0], stamps[1]);
    assert.deepEqual(read(file, 'SELECT count(*) FROM Sessions WHERE EndedAt IS NULL'), ['0']);
    // Rows ended before keep their time
    assert.deepEqual(read(file, "SELECT EndedAt FROM Sessions WHERE Id IN ('a-ended', 'b-ended-bridged') ORDER BY Id"), ['5000', '6000']);

    const old = join(tempFolder(t), 'backup.db');
    historyDb('05923f4', old);
    const before = read(old, 'SELECT SecurityStamp FROM Users ORDER BY Id');
    // --check changes nothing, also not the stamps
    assert.equal(migrateProcess(['--check', '--db', old]).status, 3);
    assert.deepEqual(read(old, 'SELECT SecurityStamp FROM Users ORDER BY Id'), before);
    const restored = migrateProcess(['--for-restore', '--db', old]);
    assert.equal(restored.status, 0, JSON.stringify(restored.lines.at(-1)));
    assert.deepEqual(read(old, 'SELECT count(*) FROM Sessions'), ['0']);
    for (const stamp of read(old, 'SELECT SecurityStamp FROM Users')) assert.match(stamp, /^[0-9A-F]{32}$/);
});

test('after an older release ran (MetadataSource is back): live sign-ins deleted, ended ones kept, the bridge date restarts', (t) => {
    const file = headDb(t);
    addSessions(file);
    write(file, 'ALTER TABLE InventoryItems ADD COLUMN MetadataSource TEXT NULL');
    const result = migrateProcess(['--db', file]);
    assert.equal(result.status, 0, JSON.stringify(result.lines.at(-1)));
    const cleared = result.lines.find((l) => l.event === 'sessions-cleared');
    assert.equal(cleared?.count, 2);
    assert.match(String(cleared?.reason), /older release/);
    assert.ok(events(result).includes('drift-repaired'));
    const db = new DatabaseSync(file, { readOnly: true });
    assert.equal(shapeOf(db), currentShape());
    db.close();
    assert.deepEqual(read(file, 'SELECT Id FROM Sessions ORDER BY Id'), ['a-ended', 'b-ended-bridged']);
    assert.deepEqual(read(file, 'SELECT Key FROM NodeState ORDER BY Key'), ['mail.planned-to', 'notify.expanded-to', 'other.fact']);
    // The next start has nothing to do and deletes nothing
    write(file, session('c-live', 1, null));
    assert.deepEqual(events(migrateProcess(['--db', file])), ['migrate-start', 'up-to-date']);
    assert.deepEqual(read(file, 'SELECT count(*) FROM Sessions'), ['3']);
});

test('another repair (a lost index) touches no sign-in', (t) => {
    const file = headDb(t);
    addSessions(file);
    write(file, 'DROP INDEX IX_Sessions_EndedAt');
    const result = migrateProcess(['--db', file]);
    assert.equal(result.status, 0, JSON.stringify(result.lines.at(-1)));
    assert.ok(events(result).includes('drift-repaired'));
    assert.ok(!events(result).includes('sessions-cleared'));
    const db = new DatabaseSync(file, { readOnly: true });
    assert.equal(shapeOf(db), currentShape());
    db.close();
    // Two facts of the test's and the mark of the notifications (m0004)
    assert.deepEqual(read(file, 'SELECT count(*) FROM Sessions UNION ALL SELECT count(*) FROM NodeState'), ['4', '3']);
});

test('m0003 pending on a database an older release ran on since step 4: migrated and repaired in one go', (t) => {
    const file = stepFourDb(t);
    write(file, 'ALTER TABLE InventoryItems ADD COLUMN MetadataSource TEXT NULL');
    const result = migrateBefore6(file);
    assert.equal(result.status, 0, JSON.stringify(result.lines.at(-1)));
    assert.ok(result.lines.some((l) => l.event === 'drift-repaired'));
    const db = new DatabaseSync(file, { readOnly: true });
    assert.equal(shapeOf(db), shapeBefore6());
    db.close();
    assert.deepEqual(read(file, 'SELECT count(*) FROM ChatConversations'), ['2']);
});

/** converge() of a table "T" with two rows to the given target text. */
function convergeT(target: string, mayAdd: string[]): DatabaseSync {
    const goal = new DatabaseSync(':memory:');
    runScript(goal, target);
    const tables = readSchema(goal).filter((o) => o.type === 'table');
    goal.close();
    const db = new DatabaseSync(':memory:');
    runScript(db, 'CREATE TABLE "T" ("Id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT, "A" TEXT NULL)');
    run(db, "INSERT INTO T (Id, A) VALUES (1, 'one'), (5, 'five')");
    converge(db, { tables, indexes: [] }, { mayDrop: new Set(), orphansToNull: new Set(), mayAdd: new Set(mayAdd), note: () => {} });
    return db;
}

test('converge: a missing column is added only when it may be, nullable and without a default; NULL in every row', () => {
    const target = (b: string): string => `CREATE TABLE "T" ("Id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT, "A" TEXT NULL, ${b})`;
    const db = convergeT(target('"B" INTEGER NULL'), ['T.B']);
    assert.deepEqual(rows(db, 'SELECT Id, A, B FROM T ORDER BY Id'), ['1 one null', '5 five null']);
    db.close();
    // Without mayAdd, as m0002 and every repair: refused as before
    assert.throws(() => convergeT(target('"B" INTEGER NULL'), []), (e) => e instanceof RefusedError && /T lacks the column\(s\) B/.test(e.message));
    for (const column of ['"B" INTEGER NOT NULL', '"B" INTEGER NULL DEFAULT 0']) {
        assert.throws(() => convergeT(target(column), ['T.B']), (e) => e instanceof RefusedError && /cannot be added/.test(e.message));
    }
});
