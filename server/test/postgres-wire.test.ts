// What goes between the thread and PostgreSQL (#50), seen and slowed down on its way: the state of a transaction after an error, and the
// settings that end a dead connection. Run with tests/postgres/run.sh. The clients run in processes of their own, as each sleeps while it waits.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { connect, createServer, type AddressInfo, type Socket } from 'node:net';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { inProcess, onPostgres, placeOf, testDatabase } from './postgres-helpers.ts';

const READY = 6;
interface Line { readonly address: string; readonly port: number; readonly said: () => string }

/**
 * A port in front of the socket of PostgreSQL. The end of each answer (ReadyForQuery, 6 bytes that begin with Z) comes 30 ms after the
 * rest, as it can on a network. hold is awaited before a part of the client goes on.
 */
async function slowLine(t: TestContext, address: string, hold: (part: string, port: number) => Promise<void> = async () => {}): Promise<Line> {
    const { host, port, database } = placeOf(address), open = new Set<Socket>(), said: string[] = [];
    const server = createServer((socket) => {
        const on = connect(join(host, `.s.PGSQL.${port}`));
        for (const [one, other] of [[socket, on], [on, socket]] as const) open.add(one.on('error', () => other.destroy()).on('close', () => other.destroy()));
        socket.on('data', (part: Buffer) => {
            said.push(part.toString('latin1'));
            void hold(said.at(-1)!, socket.remotePort!).then(() => on.write(part));
        });
        on.on('data', (part: Buffer) => {
            if (part.length <= READY || part.at(-READY) !== 0x5a) { socket.write(part); return; }
            socket.write(part.subarray(0, -READY));
            setTimeout(() => socket.write(part.subarray(-READY)), 30);
        });
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    t.after(() => { for (const socket of open) socket.destroy(); server.close(); });
    const own = (server.address() as AddressInfo).port;
    return { address: `postgres://postgres@127.0.0.1:${own}/${database}?tls=off`, port: own, said: () => said.join('') };
}

test('the state of the transaction after an error is the one after it, and the next borrower gets no transaction of another', onPostgres, async (t) => {
    const { address } = await slowLine(t, testDatabase(t));
    const work = `const server = new Postgres(placeOf(args[0]), null), seen = {};
        const pid = (db) => db.own('SELECT pg_backend_pid() AS n').get().n;
        const fails = (db, text) => { try { db.own(text).run(); return ['done', db.isTransaction]; } catch (error) { return [error.code, db.isTransaction]; } };
        // The connection goes back, and whoever gets it next has a sound one with limits of its own
        const next = (db, was) => { db.close(); const then = server.open({ timeoutMs: 777 }), same = pid(then) === was, limit = then.own('SHOW lock_timeout').get().lock_timeout; then.close(); return [same, limit]; };
        const other = server.open(), a = server.open({ timeoutMs: 50 }), first = pid(a);
        a.own('CREATE TABLE "P" ("Id" bigint PRIMARY KEY); CREATE TABLE "C" ("P" bigint REFERENCES "P" DEFERRABLE INITIALLY DEFERRED)').run();
        seen.text = [...fails(a, 'BEGIN; SELECT 1 / 0'), ...next(a, first)];
        other.own('BEGIN; SELECT pg_advisory_xact_lock(1)').run();
        const b = server.open({ timeoutMs: 50 });
        seen.busy = [...fails(b, 'BEGIN; SELECT pg_advisory_xact_lock(1)'), ...next(b, first)];
        const c = server.open();
        c.own('BEGIN').run();
        c.own('INSERT INTO "C" VALUES (1)').run();
        seen.commit = [...fails(c, 'COMMIT'), ...next(c, first)];
        const d = server.open();
        seen.alone = [...fails(d, 'SELECT 1 / 0'), ...next(d, first)];
        return seen;`;
    assert.deepEqual(JSON.parse((await inProcess(work, [address])).stdout), {
        text: ['22012', true, true, '777ms'], busy: ['55P03', true, true, '777ms'], commit: ['23503', false, true, '777ms'], alone: ['22012', false, true, '777ms'],
    });
});

test('both sides notice within half a minute that the other computer is gone', onPostgres, async (t) => {
    let timer: number | undefined;
    const line = await slowLine(t, testDatabase(t), async (part, port) => {
        if (!part.includes('MARKER')) return;
        // The connection of the client as Linux has it: timer 02 is the one of the keepalive, with its time in 1/100 s
        const end = (n: number): string => `0100007F:${n.toString(16).toUpperCase().padStart(4, '0')}`;
        for (const until = Date.now() + 10_000; timer === undefined && Date.now() < until;) {
            const row = readFileSync('/proc/net/tcp', 'utf8').split('\n').map((l) => l.trim().split(/\s+/)).find((l) => l[1] === end(port) && l[2] === end(line.port));
            const [kind, when] = row?.[5]?.split(':') ?? [];
            if (kind === '02') timer = parseInt(when!, 16);
            else await new Promise((go) => { setTimeout(go, 50); });
        }
    });
    await inProcess(`return new Postgres(placeOf(args[0]), null).open().own("SELECT 'MARKER' AS a").get();`, [line.address]);
    assert.ok(timer !== undefined && timer <= 1_000, `the keepalive of the client: ${timer}`);
    // PostgreSQL shows these as 0 on the socket this test has, so what counts is what it was told
    for (const setting of ["tcp_keepalives_idle = '10'", "tcp_keepalives_interval = '5'", "tcp_keepalives_count = '3'", "tcp_user_timeout = '30000'"]) assert.ok(line.said().includes(`SET ${setting}`), setting);
});
