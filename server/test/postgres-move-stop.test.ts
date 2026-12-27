// A `database move` that is stopped (src/db/postgres/move.ts, #50): killed at every step, or with an answer that never came. Each time the data is
// wholly in one of the two databases, the start knows which, and the same command does what is left.
import assert from 'node:assert/strict';
import { copyFileSync, existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import type { PostgresDb } from '../src/db/postgres/client.ts';
import { connectTo } from '../src/db/open.ts';
import { refusedPlace, settleMove } from '../src/db/place-note.ts';
import type { Place } from '../src/db/place.ts';
import { Lost, PostgresError } from '../src/db/postgres/errors.ts';
import { ServerLock } from '../src/db/postgres/server-lock.ts';
import { write } from '../src/db/postgres/writer.ts';
import { tempFolder } from './db-helpers.ts';
import { exitWithin, START_MS } from './helpers.ts';
import { until } from './notify-helpers.ts';
import { command, dataFolder, moveIt, noteOf, onFile, rowsAt, rowsOf, type Moved } from './postgres-move-cases.ts';
import { inProcess, onPostgres, placeOf, testDatabase } from './postgres-helpers.ts';
import { comes, errors, onDatabase, said } from './postgres-start-helpers.ts';
import { valuesOf } from './postgres-migrate-cases.ts';

const TABLES = "SELECT count(*) FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relkind = 'r'";
/** What the command does with the two databases, in its order; it is killed right before the step. */
const STEPS: readonly (readonly [step: string, where: 'file' | 'server', begins: string, nth: number, saved: boolean])[] = [
    ['the transaction of PostgreSQL', 'server', 'BEGIN', 1, false],
    ['the tables', 'server', 'CREATE TABLE', 1, false],
    ['the first rows', 'server', 'INSERT INTO', 1, false],
    ['the rows of the users', 'server', 'INSERT INTO "Users"', 1, false],
    ['the numbers', 'server', 'SELECT setval', 1, false],
    ['the mark in PostgreSQL', 'server', 'INSERT INTO NodeState', 1, false],
    ['the first mark in the file', 'file', 'INSERT INTO NodeState', 1, false],
    ['the COMMIT of the first mark', 'file', 'COMMIT', 2, false],
    ['the COMMIT of PostgreSQL', 'server', 'COMMIT', 1, false],
    ['the last mark in the file', 'file', 'INSERT INTO NodeState', 2, true],
    ['the first mark goes', 'file', 'DELETE FROM NodeState', 1, true],
    ['the COMMIT of the last mark', 'file', 'COMMIT', 3, true],
];
/** Counts the statements of both databases by how they begin, and gives its own process the signal: SIGKILL ends it as a power cut would. */
const SIGNALLED = `const { DatabaseSync } = await import('node:sqlite'), server = new Postgres(placeOf(args[0]), null), open = server.open.bind(server);
    const { move } = await import(${JSON.stringify(new URL('../src/db/postgres/move.ts', import.meta.url).href)}), { checkHistoryNow } = await import(${JSON.stringify(new URL('../src/audit/check.ts', import.meta.url).href)});
    const [address, from, where, begins, nth, dataDir, signal] = args;
    let left = Number(nth);
    const before = (kind, make) => function (text, ...rest) { if (kind === where && text.trimStart().startsWith(begins) && --left === 0) process.kill(process.pid, signal); return make.call(this, text, ...rest); };
    DatabaseSync.prototype.prepare = before('file', DatabaseSync.prototype.prepare);
    server.open = (options) => { const db = open(options); for (const name of ['own', 'prepare']) db[name] = before('server', db[name]); return db; };
    return move(server, { from, check: checkHistoryNow, dataDir, log: () => {} });`;

/** Runs the command until PostgreSQL has noticed that the last one is gone. */
async function finish(address: string, file: string, dataDir: string): Promise<Moved> {
    for (let left = 100; ; left--) {
        const done = moveIt(address, file, { dataDir });
        if (left === 0 || !/^a server is using this database/.test(done.reason)) return done;
        await sleep(100);
    }
}
/** What the start does with a copy of the folder: a note for the log, and why it refuses. */
function startWith(t: TestContext, place: 'file' | string, data: string): { settled: string | null; refused: string | null; marks: unknown[] } {
    const dataDir = tempFolder(t), file = join(dataDir, 'inventory.db');
    for (const end of ['', '-wal']) if (existsSync(join(data, `inventory.db${end}`))) copyFileSync(join(data, `inventory.db${end}`), `${file}${end}`);
    const at: Place = place === 'file' ? { kind: 'sqlite', file } : placeOf(place), settled = settleMove(at, file);
    return { settled, refused: refusedPlace(at, file, dataDir), marks: onFile(file, (db) => db.prepare("SELECT Key FROM NodeState WHERE Key LIKE 'database.%'").all().map((row) => row['Key'])) };
}

for (const [step, where, begins, nth, saved] of STEPS) test(`killed right before: ${step}`, onPostgres, async (t) => {
    const { data, file } = dataFolder(t), address = testDatabase(t), rows = rowsOf(file), server = connectTo(placeOf(address), null);
    t.after(() => server.close());
    await assert.rejects(inProcess(SIGNALLED, [address, file, where, begins, String(nth), data, 'SIGKILL']), { signal: 'SIGKILL' });
    assert.equal(valuesOf(address, TABLES)[0] !== '0', saved, 'all of it or nothing');

    // The start with the file goes on with it; one with PostgreSQL waits, or has all of it and closes the file
    assert.deepEqual(rowsOf(file), rows);
    const alone = startWith(t, 'file', data), moved = startWith(t, address, data);
    assert.deepEqual([alone.refused, alone.marks], [null, []]);
    if (saved) {
        assert.match(moved.settled!, /was stopped after everything was saved, and is done now$/);
        assert.deepEqual([moved.refused, moved.marks, rowsAt(address)], [null, ['database.moved-to'], rows]);
    } else {
        assert.equal(moved.settled, null);
        assert.match(moved.refused!, /^the data is still in /);
    }
    const { code, reason, said: line } = await finish(address, file, data);
    assert.equal(code, 0, reason);
    assert.deepEqual([rowsAt(address), rowsOf(file)], [rows, rows]);
    if (saved) assert.match(String(line('moved')!['note']), /^an earlier run was stopped after everything was saved/);
    assert.match(startWith(t, 'file', data).refused!, /^the data was moved to /);
    assert.deepEqual(startWith(t, address, data), { settled: null, refused: null, marks: ['database.moved-to'] });
});

test('the server itself after a move that was killed between the two COMMITs: with the address it ends the move and has everything, also the note of the end of the history', { ...onPostgres, timeout: 300_000 }, async (t) => {
    const { data, file } = dataFolder(t, "INSERT INTO AppSettings (Key, Value, UpdatedAt) VALUES ('module.audit.enabled', 'true', '2026-01-01 00:00:00') ON CONFLICT (Key) DO UPDATE SET Value = 'true'"), address = testDatabase(t);
    // The last entry was cut off in the file already
    noteOf(file, 1);
    const last = Number(onFile(file, (db) => db.prepare('SELECT max(Id) AS n FROM AuditEntries').get()!['n']));
    await assert.rejects(inProcess(SIGNALLED, [address, file, 'file', 'INSERT INTO NodeState', '2', data, 'SIGKILL']), { signal: 'SIGKILL' });
    const server = await onDatabase(t, address, { data });
    await server.ready;
    assert.equal(said(server, 'move-settled').length, 1);
    await comes(server, 'audit-gap');
    assert.deepEqual(said(server, 'audit-gap').map(({ expected, last: there }) => [expected, there]), [[last + 1, last]]);
    server.child.kill('SIGTERM');
    assert.equal((await exitWithin(server)).code, 0, server.stdout());
    const old = await onDatabase(t, '', { data });
    assert.equal((await exitWithin(old)).code, 1);
    assert.match(errors(old).join(), /the data was moved to PostgreSQL/);
    assert.equal((await command(['audit', 'check'], { ITEMLOGISTICS_DATABASE: address, ITEMLOGISTICS_DATA: data })).code, 0);
});

test('a COMMIT without an answer, one that fails, and a file that takes no mark', { ...onPostgres, timeout: 120_000 }, async (t) => {
    const atCommit = (what: (run: () => void) => void) => (db: PostgresDb): void => {
        const own = db.own.bind(db);
        db.own = (text) => { const statement = own(text); if (text === 'COMMIT') { const run = statement.run.bind(statement); statement.run = () => { what(run); return { changes: 0, lastInsertRowid: 0 }; }; } return statement; };
    };
    const marks = (file: string): unknown[] => onFile(file, (db) => db.prepare("SELECT Key FROM NodeState WHERE Key LIKE 'database.%'").all().map((row) => row['Key']));
    // Saved, and the answer got lost: PostgreSQL is asked
    const one = dataFolder(t), first = testDatabase(t), asked = moveIt(first, one.file, {}, atCommit((run) => { run(); throw new Lost('LOST', 'the connection broke'); }));
    assert.deepEqual([asked.code, marks(one.file)], [0, ['database.moved-to']], asked.reason);

    // Nobody can say it: the mark stays for the next run
    const two = dataFolder(t), second = testDatabase(t), unknown = moveIt(second, two.file, {}, atCommit(() => { throw new Lost('LOST', 'the connection broke'); }));
    assert.deepEqual([unknown.code, marks(two.file)], [1, ['database.moving']], unknown.reason);
    assert.match(String(unknown.said('refused')!['note']), /^whether the data was saved is not known; run the same command again/);
    assert.equal((await finish(second, two.file, two.data)).code, 0);

    // Saved, and nobody can say it. A move to another address that fails after that does not take the way back to the first one
    const five = dataFolder(t), saved = testDatabase(t);
    const lost = moveIt(saved, five.file, {}, (db) => {
        atCommit((run) => { run(); throw new Lost('LOST', 'the connection broke'); })(db);
        db.writeAlone = (body, retries) => write(db, () => { throw new PostgresError('22023', 'PostgreSQL does not know the number any more'); }, body, retries);
    });
    assert.deepEqual([lost.code, marks(five.file)], [1, ['database.moving']], lost.reason);
    const wrong = moveIt(testDatabase(t), five.file, {}, atCommit(() => { throw new PostgresError('53100', 'the disk is full'); }));
    assert.deepEqual([wrong.code, marks(five.file)], [1, ['database.moving']], wrong.reason);
    const ended = await finish(saved, five.file, five.data);
    assert.deepEqual([ended.code, marks(five.file)], [0, ['database.moved-to']], ended.reason);
    assert.match(String(ended.said('moved')!['note']), /^an earlier run was stopped after everything was saved/);

    // It says no
    const three = dataFolder(t), third = testDatabase(t), failed = moveIt(third, three.file, {}, atCommit(() => { throw new PostgresError('53100', 'the disk is full'); }));
    assert.deepEqual([failed.code, marks(three.file), valuesOf(third, TABLES)], [1, [], ['0']]);
    assert.match(String(failed.said('refused')!['note']), /^nothing was moved: the server can go on with the file/);

    // Everything is in PostgreSQL, and the disk of the file is full
    const four = dataFolder(t, `CREATE TRIGGER Full BEFORE INSERT ON NodeState WHEN new.Key = 'database.moved-to' BEGIN SELECT RAISE(ABORT, 'disk full'); END`), fourth = testDatabase(t), half = moveIt(fourth, four.file);
    assert.deepEqual([half.code, marks(four.file)], [1, ['database.moving']], half.reason);
    assert.match(String(half.said('refused')!['note']), /^everything is saved in PostgreSQL, but the file could not be marked as moved: run the same command again$/);
    onFile(four.file, (db) => db.exec('DROP TRIGGER Full'));
    const rest = moveIt(fourth, four.file);
    assert.deepEqual([rest.code, marks(four.file)], [0, ['database.moved-to']], rest.reason);
});

/** The command, which stands still right before a step until go. */
async function standing(t: TestContext, address: string, file: string, data: string, step: readonly [where: 'file' | 'server', begins: string, nth: number]): Promise<{ go: () => Promise<number> }> {
    const run = inProcess(SIGNALLED, [address, file, ...step.map(String), data, 'SIGSTOP']), { child } = run;
    t.after(() => void child.kill('SIGKILL'));
    run.catch(() => {});
    const state = (): string => { const stat = readFileSync(`/proc/${child.pid}/stat`, 'utf8'); return stat.slice(stat.lastIndexOf(')') + 2)[0]!; };
    await until(() => child.exitCode !== null || state() === 'T', START_MS);
    assert.equal(child.exitCode, null, 'it ended before the step');
    return { go: async () => { child.kill('SIGCONT'); return JSON.parse((await run).stdout) as number; } };
}

test('a start while the move copies: with the file it ends, with the address it waits for the move and then has everything', { ...onPostgres, timeout: 300_000 }, async (t) => {
    const { data, file } = dataFolder(t), address = testDatabase(t), rows = rowsOf(file), move = await standing(t, address, file, data, ['server', 'INSERT INTO "Users"', 1]);
    const old = await onDatabase(t, '', { data });
    assert.equal((await exitWithin(old)).code, 1);
    assert.match(errors(old).join(), /the server cannot start: database is locked/);
    const next = await onDatabase(t, address, { data });
    await comes(next, 'database-waiting');
    assert.equal(said(next, 'database-waiting')[0]?.['reason'], 'another server holds its lock');
    assert.equal(await move.go(), 0);
    await next.ready;
    assert.deepEqual(rows.filter((row) => /^row (Users|InventoryItems|CheckoutRecords|StockMovements|Tags) /.test(row) && !rowsAt(address).includes(row)), []);
});

test('no server gets PostgreSQL before the file has its last mark', onPostgres, async (t) => {
    const { data, file } = dataFolder(t), address = testDatabase(t), move = await standing(t, address, file, data, ['file', 'INSERT INTO NodeState', 2]), server = connectTo(placeOf(address), null);
    t.after(() => server.close());
    assert.equal(valuesOf(address, 'SELECT count(*) FROM "Users"')[0], '2', 'everything is saved');
    assert.equal(new ServerLock(server).take(), false);
    assert.equal(await move.go(), 0);
    const lock = new ServerLock(server);
    await until(() => lock.take());
    assert.ok(lock.stands);
});
