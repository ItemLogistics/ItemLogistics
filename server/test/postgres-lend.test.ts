// The connections to PostgreSQL are lent and given back (#50), and every wait has an end. Run with tests/postgres/run.sh.
import assert from 'node:assert/strict';
import test from 'node:test';
import { Lost, MOST, MOST_PAGED, Postgres, PostgresError, type PostgresDb } from '../src/db/postgres/client.ts';
import { falseWorker, inProcess, NOWHERE, onPostgres, placeOf, psql, testServer } from './postgres-helpers.ts';

const pid = (db: PostgresDb): number => Number(db.own('SELECT pg_backend_pid() AS n').get()!['n']);
const isBusy = (error: unknown): boolean => { assert.ok(error instanceof PostgresError, String(error)); assert.deepEqual([error.code, error.errcode], ['BUSY', 5]); return true; };
const TAGS = 'CREATE TABLE "Tags" ("Id" bigint PRIMARY KEY, "Name" text COLLATE "C" NOT NULL)';
const names = (db: PostgresDb): unknown[] => db.prepare('SELECT Name FROM Tags ORDER BY Id').all().map((r) => r['Name']);
/** An answer to every statement, for what needs no database. */
const ANSWERS = `if (ask.do === 'run') say({ id: ask.id, columns: ['n'], rows: [[1]], changes: 0, tag: 'SELECT', status: 'I' });`;

test('20 connections of each group, and one more is the error of a busy database', onPostgres, (t) => {
    const { server } = testServer(t);
    for (const readOnly of [false, true]) {
        const lent = Array.from({ length: MOST }, () => server.open({ readOnly })), pids = lent.map(pid);
        assert.equal(new Set(pids).size, MOST);
        assert.throws(() => server.open({ readOnly }), isBusy);
        lent[7]!.close();
        const again = server.open({ readOnly });
        assert.equal(pid(again), pids[7], 'the connection stays open');
        for (const db of [...lent.filter((_, i) => i !== 7), again]) db.close();
    }
});

test('a transaction somebody forgot is rolled back, also one with an error', onPostgres, (t) => {
    const { server } = testServer(t), db = server.open();
    db.own(TAGS).run();
    const first = pid(db);
    db.prepare('BEGIN').run();
    db.prepare('INSERT INTO Tags (Id, Name) VALUES (?, ?)').run(1, 'a');
    db.close();
    const next = server.open();
    assert.deepEqual([pid(next), next.isTransaction, names(next)], [first, false, []]);
    next.prepare('BEGIN').run();
    assert.throws(() => next.own('SELECT 1 / 0').get(), PostgresError);
    next.close();
    const last = server.open();
    assert.deepEqual([pid(last), last.isTransaction, names(last)], [first, false, []]);
});

test('100,000 rows in one answer', onPostgres, (t) => {
    const rows = testServer(t).server.open({ readOnly: true }).own("SELECT n, 'row ' || n AS text FROM generate_series(1, 100000) AS n ORDER BY n").all();
    assert.equal(rows.length, 100_000);
    assert.deepEqual({ ...rows.at(-1) }, { n: 100_000, text: 'row 100000' });
});

test('the limits of one borrower do not stay for the next', onPostgres, (t) => {
    const { server } = testServer(t);
    const limits = (db: PostgresDb): unknown[] => [pid(db), ...['statement_timeout', 'idle_in_transaction_session_timeout', 'lock_timeout'].map((name) => db.own(`SELECT current_setting('${name}') AS s`).get()!['s'])];
    const command = server.open({ limits: 'command', timeoutMs: 123 }), [first, ...rest] = limits(command);
    assert.deepEqual(rest, ['0', '0', '123ms']);
    command.close();
    for (const [options, lock] of [[{}, '2s'], [{ timeoutMs: 0 }, '1ms'], [{}, '2s']] as const) {
        const db = server.open(options);
        assert.deepEqual(limits(db), [first, '14s', '1min', lock]);
        db.close();
    }
    // Refused before a connection is lent, so none is missing afterwards
    for (const timeoutMs of [-1, NaN, 2 ** 31, ...Array<number>(MOST).fill(1.5)]) assert.throws(() => server.open({ timeoutMs }), RangeError);
    for (const db of Array.from({ length: MOST }, () => server.open())) db.close();
    const own = Object.fromEntries(['client_connection_check_interval', 'jit', 'plan_cache_mode', 'default_transaction_isolation'].map((name) => [name, server.open({ readOnly: true }).own(`SHOW ${name}`).get()![name]]));
    assert.deepEqual([own['client_connection_check_interval'], own['jit'], own['plan_cache_mode'], own['default_transaction_isolation']], ['10s', 'off', 'force_custom_plan', 'repeatable read']);
});

test('settings PostgreSQL refused go once more with the next statement, and others do not', (t) => {
    // It answers with the settings it got; "refused" is an error outside a transaction, "failed" one in it
    const server = new Postgres(NOWHERE, null, falseWorker(`if (ask.do !== 'run') return;
        if (ask.text === 'refused' || ask.text === 'failed') say({ id: ask.id, fault: { kind: 'statement', code: '22023', text: ask.text }, status: ask.text === 'failed' ? 'E' : 'I' });
        else say({ id: ask.id, columns: ['set'], rows: [[ask.settings]], changes: 0, tag: 'SELECT', status: 'I' });`));
    t.after(() => server.close());
    const db = server.open(), sent = (): boolean => db.own('SELECT 1').get()!['set'] !== null;
    assert.throws(() => db.own('refused').get(), PostgresError);
    assert.deepEqual([sent(), sent()], [true, false]);
    db.close();
    const next = server.open({ timeoutMs: 5 });
    // PostgreSQL would take nothing but the end of the transaction
    assert.throws(() => next.own('failed').get(), PostgresError);
    assert.equal(next.own('ROLLBACK').get()!['set'], null);
    next.close();
});

test('two servers on one database: a lock the other holds is the error of a busy database', onPostgres, (t) => {
    const { server, address } = testServer(t), other = new Postgres(placeOf(address), null);
    t.after(() => other.close());
    const [a, b] = [server.open(), other.open({ timeoutMs: 100 })], change = 'UPDATE Tags SET Name = ? WHERE Id = 1';
    a.own(TAGS).run();
    a.prepare('INSERT INTO Tags (Id, Name) VALUES (?, ?)').run(1, 'a');
    a.prepare('BEGIN').run();
    a.prepare(change).run('from a');
    assert.throws(() => b.prepare(change).run('from b'), (error) => { assert.ok(error instanceof PostgresError); assert.deepEqual([error.code, error.errcode], ['55P03', 5]); return true; });
    a.prepare('COMMIT').run();
    assert.equal(b.prepare(change).run('from b').changes, 1);
    assert.deepEqual(names(a), ['from b']);
});

test('a reading connection sees one state in a transaction and can change nothing', onPostgres, (t) => {
    const { server } = testServer(t), writer = server.open(), reader = server.open({ readOnly: true });
    writer.own(TAGS).run();
    const add = writer.prepare('INSERT INTO Tags (Id, Name) VALUES (?, ?)');
    add.run(1, 'a');
    reader.prepare('BEGIN').run();
    assert.deepEqual(names(reader), ['a']);
    add.run(2, 'b');
    assert.deepEqual(names(reader), ['a']);
    reader.prepare('COMMIT').run();
    assert.deepEqual(names(reader), ['a', 'b']);
    assert.throws(() => reader.prepare('INSERT INTO Tags (Id, Name) VALUES (?, ?)').run(3, 'c'), (error) => error instanceof PostgresError && error.code === '25006');
    // A writing one reads what others have saved in the meantime
    const second = server.open();
    second.prepare('BEGIN').run();
    assert.deepEqual(names(second), ['a', 'b']);
    add.run(3, 'c');
    assert.deepEqual(names(second), ['a', 'b', 'c']);
});

/** paged reads that wait for the test: each is started, and goes on when its end is called. */
function pagedReads(server: Postgres): { start(waitMs?: number): { end: () => void; done: Promise<number>; number: number }; begun: number[] } {
    const begun: number[] = [];
    let count = 0;
    return { begun, start: (waitMs) => {
        const number = count++, { promise, resolve } = Promise.withResolvers<void>();
        const done = server.paged(async (db) => { begun.push(number); await promise; db.own('SELECT 1').get(); return number; }, {}, waitMs);
        done.catch(() => { /* looked at where it is awaited */ });
        return { end: resolve, done, number };
    } };
}
const turn = (): Promise<void> => new Promise((go) => { setImmediate(go); });

test('16 paged reads at once, the next ones wait in their order, and open() still has four', async (t) => {
    const server = new Postgres(NOWHERE, null, falseWorker(ANSWERS));
    t.after(() => server.close());
    const reads = pagedReads(server), all = Array.from({ length: MOST_PAGED + 3 }, () => reads.start());
    await turn();
    assert.deepEqual(reads.begun, all.slice(0, MOST_PAGED).map((r) => r.number));
    const lent = Array.from({ length: MOST - MOST_PAGED }, () => server.open({ readOnly: true }));
    assert.throws(() => server.open({ readOnly: true }), isBusy);
    server.open().close();
    all[5]!.end();
    assert.equal(await all[5]!.done, 5);
    await turn();
    assert.equal(reads.begun.at(-1), MOST_PAGED);
    // One that waits too long gets the error, and the others keep their order
    const late = reads.start(20);
    await assert.rejects(late.done, isBusy);
    for (const db of lent) db.close();
    for (const read of all) read.end();
    assert.deepEqual(await Promise.all(all.map((r) => r.done)), all.map((r) => r.number));
    assert.deepEqual(reads.begun.slice(-3), [MOST_PAGED, MOST_PAGED + 1, MOST_PAGED + 2]);
    assert.ok(!reads.begun.includes(late.number));
    // Every connection is free again
    for (const db of Array.from({ length: MOST }, () => server.open({ readOnly: true }))) db.close();
});

test('a paged read waits also when open() has all reading connections, and begins when one comes back', async (t) => {
    const server = new Postgres(NOWHERE, null, falseWorker(ANSWERS));
    t.after(() => server.close());
    const lent = Array.from({ length: MOST }, () => server.open({ readOnly: true })), reads = pagedReads(server), read = reads.start();
    await turn();
    assert.deepEqual(reads.begun, []);
    lent[0]!.close();
    await turn();
    assert.deepEqual(reads.begun, [0]);
    read.end();
    await read.done;
});

test('a paged read inside of one is refused at once, and one after it is not', async (t) => {
    const server = new Postgres(NOWHERE, null, falseWorker(ANSWERS));
    t.after(() => server.close());
    const one = (): Promise<unknown> => server.paged(async (db) => { await turn(); return db.own('SELECT 1').get()!['n']; });
    await assert.rejects(server.paged(async () => { await turn(); return one(); }), /inside a paged read/);
    assert.equal(await one(), 1);
    // What a read has started and not waited for goes on after it, and may read for itself then
    let later: Promise<unknown> | undefined;
    await server.paged(async () => { later = turn().then(turn).then(turn).then(one); });
    assert.equal(await later, 1);
    // An error of the work gives the connection back
    for (let i = 0; i < MOST + 1; i++) await assert.rejects(server.paged(async () => { throw new Error('of the work'); }), /of the work/);
    // The end of the server ends those that wait
    const reads = pagedReads(server), all = Array.from({ length: MOST_PAGED + 1 }, () => reads.start());
    await turn();
    server.close();
    await assert.rejects(all.at(-1)!.done, Lost);
});

/** Asks PostgreSQL until it has so many sessions of this kind in the database of the test; gives the time in ms. */
async function sessions(address: string, like: string, count: number, withinMs: number): Promise<number> {
    const from = performance.now(), ask = `SELECT count(*) FROM pg_stat_activity WHERE datname = current_database() AND query LIKE '${like}' AND pid <> pg_backend_pid()`;
    for (;;) {
        if (Number(psql(address, ask)) === count) return performance.now() - from;
        if (performance.now() - from > withinMs) throw new Error(`After ${withinMs} ms there are not ${count} sessions with ${like}`);
        await new Promise((go) => { setTimeout(go, 200); });
    }
}

// The first statement takes the start of the thread out of the second between the limit of PostgreSQL and the one of the client
const WORK = `const server = new Postgres(placeOf(args[0]), null, args[3] === undefined ? undefined : new URL(args[3])), from = performance.now(), db = server.open({ limits: args[1] });
    let end; try { db.own('SELECT 1').get(); end = db.own(args[2]).get() ? 'done' : 'nothing'; } catch (error) { end = error.code; }
    return { end, seconds: Math.floor((performance.now() - from) / 1000) };`;
const slow = (seconds: number): string => `SELECT count(*) AS n FROM (SELECT pg_sleep(${seconds})) AS s`;
/** A statement without an answer in time, in a transaction with a lock; then whether its session, and the lock with it, is gone while the client goes on. */
const GIVEN_UP = `const server = new Postgres(placeOf(args[0]), null), db = server.open(), pid = db.own('SELECT pg_backend_pid() AS n').get().n, code = (run) => { try { run(); return 'done'; } catch (error) { return error.code; } };
    db.own('SET statement_timeout = 0').run();
    db.own('BEGIN; SELECT pg_advisory_xact_lock(5)').run();
    const end = code(() => db.own('SELECT pg_sleep(300)').get()), other = server.open(), until = performance.now() + 40_000;
    const there = () => other.own('SELECT count(*) AS n FROM pg_stat_activity WHERE pid = ' + pid).get().n;
    while (there() > 0 && performance.now() < until) await new Promise((go) => { setTimeout(go, 200); });
    return { end, there: there(), lock: code(() => other.own('SELECT pg_advisory_lock(5)').get()) };`;

test('a statement of a request ends after 14 s, one of a command goes on, and one without an answer or a client ends', { ...onPostgres, timeout: 180_000 }, async (t) => {
    const { address } = testServer(t), run = async (...args: string[]): Promise<{ end: string; seconds: number }> => JSON.parse((await inProcess(WORK, args)).stdout) as { end: string; seconds: number };
    const killed = inProcess(WORK, [address, 'command', 'SELECT pg_sleep(90)']), ends = assert.rejects(killed);
    const [request, command, silent, silentCommand, givenUp, gone] = await Promise.all([
        run(address, 'request', slow(16)), run(address, 'command', slow(34)), run(address, 'request', 'SELECT 1', falseWorker('').href), run(address, 'command', 'SELECT 1', falseWorker('').href),
        inProcess(GIVEN_UP, [address]).then(({ stdout }) => JSON.parse(stdout) as unknown),
        (async () => {
            await sessions(address, '%pg_sleep(90)%', 1, 30_000);
            killed.child.kill('SIGKILL');
            await ends;
            return sessions(address, '%pg_sleep(90)%', 0, 40_000);
        })(),
    ]);
    assert.equal(request.end, '57014');
    assert.ok(request.seconds >= 14 && request.seconds < 40, `${request.seconds} s`);
    // Longer than the 30 s a client waits for a thread that says nothing
    assert.equal(command.end, 'done');
    assert.ok(command.seconds >= 34, `${command.seconds} s`);
    assert.equal(silent.end, 'ETIMEDOUT');
    assert.ok(silent.seconds >= 15 && silent.seconds < 30, `${silent.seconds} s`);
    assert.equal(silentCommand.end, 'ETIMEDOUT');
    assert.ok(silentCommand.seconds >= 30, `${silentCommand.seconds} s`);
    assert.deepEqual(givenUp, { end: 'ETIMEDOUT', there: 0, lock: 'done' });
    t.diagnostic(`the statement of a killed client was gone after ${Math.round(gone / 1000)} s`);
});
