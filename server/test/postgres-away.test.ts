// The server while PostgreSQL is away (#50): the start waits for it and says so on every page, a running server answers 503 and ends with
// 1, the next start waits again, and nothing that was sent goes out twice. A real PostgreSQL that is stopped and started again: run with
// tests/postgres/run.sh.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { writeFileSync } from 'node:fs';
import { createServer, type AddressInfo } from 'node:net';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { connectTo } from '../src/db/open.ts';
import { Postgres } from '../src/db/postgres/client.ts';
import { holdsDatabase, SERVER_LOCK, ServerLock } from '../src/db/postgres/server-lock.ts';
import { WRITER_LOCK } from '../src/db/postgres/writer.ts';
import { reachable } from '../src/front/health.ts';
import { endWithoutDatabase } from '../src/front/stop.ts';
import { reachDatabase } from '../src/front/waiting.ts';
import { tempFolder } from './db-helpers.ts';
import { exitWithin, freePort, runs, START_MS } from './helpers.ts';
import { addEndpoint, deliveries, harness, notify, NOW, receiver, until, type LogLine } from './notify-helpers.ts';
import { texts } from './pages-helpers.ts';
import { headDatabase, onPostgres, ourDatabase, placeOf, psql, testDatabase } from './postgres-helpers.ts';
import { below, comes, errors, firstAdmin, health, onDatabase, ownCluster, said, untilHealth, type Server } from './postgres-start-helpers.ts';
import { REPOSITORY_TEXTS } from './texts-helpers.ts';

/** The lock in pg_locks, which has those of every database of the cluster. */
const HERE = 'database = (SELECT oid FROM pg_database WHERE datname = current_database())';
const HELD = `locktype = 'advisory' AND ${HERE} AND (classid::bigint << 32 | objid::bigint) = ${SERVER_LOCK}`;
const AWAY = 'The database cannot be reached just now. Try again in a minute.';

test('PostgreSQL is stopped and started again: the start waits, a running server ends with 1, and every booking that was answered is there', { ...onPostgres, timeout: 600_000 }, async (t) => {
    const cluster = await ownCluster(t), { host } = placeOf(cluster.address), address = `postgres:///store?host=${host}&user=postgres`;
    cluster.psql('CREATE DATABASE store');
    await cluster.stop();

    // Before anything is there it waits, with one line, and every page says so
    let server: Server = await onDatabase(t, address);
    const again = (): Promise<Server> => onDatabase(t, address, { data: server.data, port: server.port });
    await untilHealth(server, 503);
    assert.deepEqual(await health(server), [503, 'Database unavailable']);
    for (const [path, type, body] of [['/', 'text/plain', 'Die Datenbank ist gerade nicht erreichbar. In einer Minute noch einmal versuchen.'], ['/Settings?tab=database', 'text/plain', 'Die Datenbank ist gerade nicht erreichbar. In einer Minute noch einmal versuchen.'],
        ['/api/vendors', 'application/json', '{"error":"Die Datenbank ist gerade nicht erreichbar. In einer Minute noch einmal versuchen."}'],
        ['/api/v1/consumables', 'application/json', `{"error":{"code":"DATABASE_BUSY","message":"${AWAY}"}}`]] as const) {
        const res = await fetch(`${server.url}${path}`, { headers: { 'Accept-Language': 'de', Cookie: 'inv_auth=x' } });
        assert.deepEqual([res.status, res.headers.get('Content-Type'), res.headers.get('Retry-After'), res.headers.get('Cache-Control'), res.headers.getSetCookie(), await res.text()], [503, `${type}; charset=utf-8`, '5', 'no-store', [], body], path);
    }
    // A stop while it waits
    server.child.kill('SIGTERM');
    assert.deepEqual(await exitWithin(server), { code: 0, signal: null });
    server = await again();
    await comes(server, 'database-waiting');
    await cluster.start();
    await server.ready;
    assert.deepEqual([said(server, 'database-waiting').length, said(server, 'database-reached').length, errors(server)], [1, 1, []], server.stdout());
    assert.deepEqual(await health(server), [200, 'Healthy']);

    const admin = await firstAdmin(server);
    const { id } = await (await admin.post('/api/inventory/create', { name: 'Screw', quantity: 1_000, itemType: 'Consumable' })).json() as { id: number };
    // 50 requests, half of them bookings, and the database goes in their middle: the server stands still from the fifth answer until it is gone
    const cookie = admin.cookie();
    let answered = 0;
    const ask = async (n: number): Promise<number> => {
        try {
            const res = n % 2 === 0 ? await admin.post('/api/inventory/consume', { itemId: id, quantity: 1, notes: null }) : await admin.get('/Inventory');
            await res.arrayBuffer();
            if (++answered === 5) server.child.kill('SIGSTOP');
            return res.status;
        } catch { return 0; }
    };
    const all = Array.from({ length: 50 }, (_, n) => ask(n));
    await until(() => answered >= 5);
    await cluster.stop();
    server.child.kill('SIGCONT');
    const statuses = await Promise.all(all), booked = statuses.filter((status, n) => n % 2 === 0 && status === 200).length;
    // 0: the server had not read that one yet, as it answers one after the other. Those that it has are below
    assert.ok(statuses.every((status) => [0, 200, 503].includes(status)) && statuses.includes(503), statuses.join());
    // Nobody asks for anything now: it notices by itself
    assert.deepEqual(await exitWithin(server), { code: 1, signal: null });
    assert.deepEqual([said(server, 'database-lost').length, server.lines().at(-1)!['msg']], [1, 'stopped'], server.stdout());

    // What systemd does then
    server = await again();
    await untilHealth(server, 503);
    await cluster.start();
    await server.ready;
    assert.equal((await admin.get('/Inventory')).status, 200);
    assert.equal(admin.cookie(), cookie, 'nobody was signed out, and no answer changed a cookie');
    const left = Number(cluster.psql(`SELECT "Quantity" FROM "InventoryItems" WHERE "Id" = ${id}`, address)), log = Number(cluster.psql(`SELECT count(*) FROM "ActivityLogs" WHERE "Action" = 'Consume'`, address));
    // A booking whose COMMIT was sent when the database went can be saved, and was answered with 503
    assert.ok(1_000 - left >= booked && 1_000 - left <= 25, `${left} left, ${booked} booked`);
    assert.equal(1_000 - left, log, 'the stock and its log say the same');

    // Bookings the server has and cannot make yet, as another writer is at work: each of them is answered when the database goes
    const other = new Postgres(placeOf(address), null);
    t.after(() => other.close());
    other.open().own(`SELECT pg_advisory_lock(${WRITER_LOCK})`).run();
    const open = Array.from({ length: 10 }, async () => (await admin.post('/api/inventory/consume', { itemId: id, quantity: 1, notes: null })).status);
    for (let n = 0; n < 3; n++) assert.equal((await admin.get('/Inventory')).status, 200, 'sent after them, and read');
    await cluster.stop();
    assert.deepEqual(await Promise.all(open), Array(10).fill(503));
    assert.deepEqual(await exitWithin(server), { code: 1, signal: null }, server.stdout());
});

test('the connection breaks while `migrate` runs: the start ends with 1, and `migrate` with it', onPostgres, async (t) => {
    const address = testDatabase(t), other = new Postgres(placeOf(address), null), holds = other.open();
    t.after(() => other.close());
    // `migrate` waits for this writer, for up to 30 s
    holds.own(`SELECT pg_advisory_lock(${WRITER_LOCK})`).run();
    const server = await onDatabase(t, address), migrate = (): number[] => below(server.child.pid!).filter((c) => c.line.includes('migrate')).map((c) => c.pid);
    await until(() => psql(address, `SELECT count(*) FROM pg_locks WHERE locktype = 'advisory' AND NOT granted AND ${HERE}`).trim() === '1' || server.child.exitCode !== null, START_MS);
    const [pid] = migrate();
    assert.ok(pid !== undefined, server.stdout());
    psql(address, `SELECT pg_terminate_backend(pid) FROM pg_locks WHERE ${HELD}`);
    assert.deepEqual(await exitWithin(server), { code: 1, signal: null });
    assert.deepEqual([errors(server), said(server, 'ready')], [['the connection to the database broke while the server started'], []]);
    await until(() => !runs(pid), 10_000);
});

test('a start that cannot read the database after `migrate` ends with 1, and never runs without the sign-ins, the sender or HTTPS', onPostgres, async (t) => {
    const nothing = join(tempFolder(t), 'migrate.mjs');
    writeFileSync(nothing, '');
    for (const [table, env] of [['Sessions', {}], ['WebhookEndpoints', {}], ['AppSettings', { ITEMLOGISTICS_PROXY_PORT: '' }]] as const) {
        const { address } = ourDatabase(t);
        // The sign-ins and the sender look for their tables, HTTPS reads its settings
        psql(address, table === 'AppSettings' ? `ALTER TABLE "${table}" RENAME COLUMN "Value" TO "Other"` : `DROP TABLE "${table}" CASCADE`);
        const server = await onDatabase(t, address, { env: { ...env, FRONT_ENTRY: nothing, ITEMLOGISTICS_NODE_TEXTS: REPOSITORY_TEXTS }, entry: fileURLToPath(new URL('./front-start-child.ts', import.meta.url)) });
        await until(() => server.child.exitCode !== null || said(server, 'ready').length > 0, START_MS);
        assert.deepEqual([server.child.exitCode, errors(server).at(-1), said(server, 'ready')], [1, 'the database could not be read, so the server does not start', []], `${table}: ${server.stdout()}`);
    }
});

test('the state of /health comes from the connection of the lock, and nothing is asked for it', onPostgres, async (t) => {
    const { place, address } = ourDatabase(t), server = connectTo(place, null);
    assert.equal(holdsDatabase(), null);
    assert.equal(reachable(place), true, 'without a lock it asks');
    const lock = new ServerLock(server);
    assert.ok(lock.take() && reachable(place));
    const held = (): string => psql(address, `SELECT count(*) FROM pg_locks WHERE ${HELD}`).trim();
    assert.equal(held(), '1');
    assert.equal(lock.take(), true, 'the same connection');
    const second = new Postgres(place, null);
    t.after(() => second.close());
    assert.equal(new ServerLock(second).take(), false);
    psql(address, `SELECT pg_terminate_backend(pid) FROM pg_locks WHERE ${HELD}`);
    await until(() => !lock.stands);
    assert.equal(reachable(place), false);
    assert.ok(new ServerLock(second).take(), 'the lock is free again');
});

test('the wait: one line for each reason, the page only from the first wait on, a lock that comes free, and one that does not', onPostgres, async (t) => {
    const mine = headDatabase(t), theirs = new Postgres(mine.place, null), port = await freePort(), lines: LogLine[] = [];
    t.after(() => theirs.close());
    const options = { server: mine, port, texts, log: (level: string, msg: string, fields = {}) => void lines.push({ level, msg, ...fields }), times: { retryMs: 100, lockMs: 60_000, lockRetryMs: 50 } };
    const at = { url: `http://127.0.0.1:${port}` };
    const free = await reachDatabase(options);
    assert.deepEqual([lines, (await health(at))[0]], [[], 0], 'nothing to wait for');
    await free.endPage();
    const other = new Postgres(mine.place, null), waits = reachDatabase({ ...options, server: other });
    t.after(() => other.close());
    await untilHealth(at, 503);
    mine.close();
    const reached = await waits;
    assert.deepEqual(lines.splice(0).map((l) => l['event']), ['database-waiting', 'database-reached']);
    await reached.endPage();
    assert.equal((await health(at))[0], 0, 'the port is free for the server');
    await assert.rejects(reachDatabase({ ...options, server: theirs, times: { ...options.times, lockMs: 300 } }), /^Error: another ItemLogistics server uses PostgreSQL t_/);
});

test('something that takes the connection and never answers is waited for as well', onPostgres, async (t) => {
    const silent = createServer((socket) => void socket.on('error', () => {}).resume()).listen(0, '127.0.0.1');
    await once(silent, 'listening');
    t.after(() => void silent.close());
    const server = await onDatabase(t, `postgres://store@127.0.0.1:${(silent.address() as AddressInfo).port}/store`);
    await untilHealth(server, 503);
    assert.match(String(said(server, 'database-waiting')[0]!['reason']), /did not answer within 5 s$/);
    server.child.kill('SIGTERM');
    assert.deepEqual(await exitWithin(server), { code: 0, signal: null });
});

test('the results of the sends that ended are written on a new connection before the end, and nothing after it', onPostgres, async (t) => {
    const { place, address } = ourDatabase(t), server = connectTo(place, null), hook = await receiver(t), h = harness(t, place);
    addEndpoint(place, `${hook.base}/x`);
    notify(place, 'event', 'item.created', {}, NOW);
    // Another writer has the lock when the answer comes
    h.sender.tick();
    const writer = new Postgres(place, null), blocks = writer.open();
    t.after(() => writer.close());
    blocks.own(`SELECT pg_advisory_lock(${WRITER_LOCK})`).run();
    await until(() => hook.got.length > 0);
    await h.sender.idle();
    assert.equal(deliveries(place)[0]!['State'], 'sending', 'not written yet');
    psql(address, 'SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = current_database() AND pid <> pg_backend_pid()');

    const codes: number[] = [], steps: string[] = [], states: unknown[] = [];
    await endWithoutDatabase({ listeners: { close: async () => void steps.push('close'), closeIdleConnections: () => void steps.push('idle'), closeAllConnections: () => void steps.push('cut') },
        parts: { lost: (until) => { steps.push('lost'); h.sender.stop(until); states.push(deliveries(place)[0]!['State']); } } }, server, h.ctx.log, (code) => void codes.push(code));
    assert.deepEqual([codes, steps, states], [[1], ['lost', 'close', 'idle'], ['sent']]);
    assert.throws(() => server.open(), /this server uses it no more/);
    const after = new Postgres(place, null);
    t.after(() => after.close());
    assert.equal(after.open().own('SELECT "State" FROM "NotificationDeliveries"').get()!['State'], 'sent');
});
