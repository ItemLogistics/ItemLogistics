// What a restore, and nothing else the migrator does, makes of the sign-ins in the database (src/db/signin-data.ts, #65 step 5).
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { migrate } from '../src/db/migrator.ts';
import { run } from '../src/db/sqlite.ts';
import { currentDb, currentShape, events, later, migrateProcess, otherText, shapeOf, tempFolder } from './db-helpers.ts';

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

/** A database of this release with the seed's accounts (alex 1, sam 2). */
function headDb(t: { after(fn: () => void): void }): string {
    const file = join(tempFolder(t), 'inventory.db');
    currentDb(file);
    return file;
}

const session = (id: string, user: number, ended: number | null): string =>
    'INSERT INTO Sessions (Id, UserId, UserCreatedAt, Stamp, Persistent, CreatedAt, ExpiresAt, RenewedAt, EndedAt) '
    + `VALUES ('${id}', ${user}, '2026-01-02 03:04:05', 'S1', 1, 1000, 9000000000000, 1000, ${ended ?? 'NULL'})`;

/** Sign-ins live and ended of both accounts, and a fact of Node's. */
function addSessions(file: string): void {
    write(file, session('a-live', 1, null), session('a-ended', 1, 5000), session('b-live', 2, null), session('b-ended', 2, 6000),
        "INSERT INTO NodeState (Key, Value) VALUES ('other.fact', 'x')");
}

test('deleting a user deletes their sign-ins (with foreign keys on, as another program may have them)', (t) => {
    const file = headDb(t);
    addSessions(file);
    // The seed's other rows that name sam, so the delete is only about the sign-ins
    write(file, 'DELETE FROM StockMovements WHERE UserId = 2');
    const db = new DatabaseSync(file, { enableForeignKeyConstraints: true });
    try {
        run(db, 'DELETE FROM Users WHERE Id = 2');
        assert.deepEqual(rows(db, 'SELECT Id FROM Sessions ORDER BY Id'), ['a-ended', 'a-live']);
    } finally {
        db.close();
    }
});

test('--for-restore: every account a new stamp, every sign-in ended, a new known-browser key; also for a backup that has to be brought up to date', (t) => {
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
    assert.deepEqual(read(file, "SELECT EndedAt FROM Sessions WHERE Id IN ('a-ended', 'b-ended') ORDER BY Id"), ['5000', '6000']);

    const old = headDb(t);
    addSessions(old);
    const before = read(old, 'SELECT SecurityStamp FROM Users ORDER BY Id');
    // A check changes nothing, also not the stamps
    assert.equal(migrate(old, { mode: 'check', log: () => {}, migrations: later() }), 3);
    assert.deepEqual(read(old, 'SELECT SecurityStamp FROM Users ORDER BY Id'), before);
    const said: string[] = [];
    assert.equal(migrate(old, { mode: 'restore', log: (_level, event) => void said.push(event), migrations: later() }), 0);
    assert.ok(said.indexOf('migrated') >= 0 && said.indexOf('migrated') < said.indexOf('signins-ended'), said.join());
    assert.deepEqual(read(old, 'SELECT count(*) FROM Sessions WHERE EndedAt IS NULL'), ['0']);
    for (const stamp of read(old, 'SELECT SecurityStamp FROM Users')) assert.match(stamp, /^[0-9A-F]{32}$/);
});

test('a repair, of an index or of a whole table, touches no sign-in; a start with nothing to do neither', (t) => {
    const file = headDb(t);
    addSessions(file);
    for (const [change, event] of [[() => write(file, 'DROP INDEX IX_Sessions_EndedAt'), 'drift-repaired'], [() => otherText(file, 'Sessions'), 'rebuilt'],
        [() => {}, 'up-to-date']] as const) {
        change();
        const result = migrateProcess(['--db', file]);
        assert.equal(result.status, 0, JSON.stringify(result.lines.at(-1)));
        assert.ok(events(result).includes(event), event);
        const db = new DatabaseSync(file, { readOnly: true });
        assert.equal(shapeOf(db), currentShape());
        db.close();
        // A fact of the test's and the mark of the notifications
        assert.deepEqual(read(file, 'SELECT count(*) FROM Sessions WHERE EndedAt IS NULL UNION ALL SELECT count(*) FROM NodeState'), ['2', '2']);
        assert.deepEqual(read(file, 'SELECT SecurityStamp FROM Users ORDER BY Id'), ['S1', 'null']);
    }
});
