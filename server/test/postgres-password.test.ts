// The password of the database in the running server (#50): it is in no log, page or answer and in no command line, and no program the
// server starts gets it but `migrate`, which needs it. Run with tests/postgres/run.sh. The connection itself: postgres-secret.test.ts.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { chmodSync, existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer, type AddressInfo } from 'node:net';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { DATABASE, PASSWORD } from '../src/db/place.ts';
import { takeDatabase } from '../src/front/config.ts';
import { tempFolder } from './db-helpers.ts';
import { exitWithin } from './helpers.ts';
import { onPostgres, placeOf } from './postgres-helpers.ts';
import { below, comes, errors, firstAdmin, health, onDatabase, ownCluster, said, type Server } from './postgres-start-helpers.ts';

const SECRET = 'MARKER-pass word/9';
/** As it is, and as addresses, JSON and base64 write it. */
const SHAPES = [SECRET, 'MARKER', encodeURIComponent(SECRET), Buffer.from(SECRET).toString('base64').slice(0, 16)];
const clean = (what: string, text: string): void => { for (const shape of SHAPES) assert.ok(!text.includes(shape), `${what} shows the password`); };

test('both variables are taken out of the environment, and an empty one counts as none', () => {
    const env: Record<string, string | undefined> = { [DATABASE]: 'postgres:///x', [PASSWORD]: SECRET, PATH: '/bin' };
    assert.deepEqual(takeDatabase(env), { [DATABASE]: 'postgres:///x', [PASSWORD]: SECRET });
    assert.deepEqual([env, takeDatabase({ [DATABASE]: '', [PASSWORD]: '' })], [{ PATH: '/bin' }, {}]);
});

test('a server with a password: a wrong one, a wrong address, none, no TLS, work, an error of the SQL, a crash and a broken connection never show it', { ...onPostgres, timeout: 600_000 }, async (t) => {
    const cluster = await ownCluster(t), { host } = placeOf(cluster.address), hba = cluster.psql('SHOW hba_file').trim();
    cluster.psql(`CREATE ROLE app LOGIN PASSWORD '${SECRET}'`);
    cluster.psql('CREATE DATABASE store OWNER app');
    cluster.psql(`COPY (VALUES ('local all app scram-sha-256'), ('local all all trust')) TO '${hba}'`);
    await cluster.stop();
    await cluster.start();
    const address = `postgres:///store?host=${host}&user=app`, data = tempFolder(t), tools = tempFolder(t), told = join(tools, 'told');
    // The one other program a start runs: it tells systemd that the server is ready
    writeFileSync(join(tools, 'systemd-notify'), `#!/bin/sh\nenv >"${told}"\n`);
    chmodSync(join(tools, 'systemd-notify'), 0o755);
    const withPassword = (at: string, password: string, more: Record<string, string> = {}): Promise<Server> => onDatabase(t, at, { data, env: { [PASSWORD]: password, ...more } });
    const all: Server[] = [];
    const ends = async (server: Server, why: RegExp): Promise<void> => {
        all.push(server);
        assert.equal((await exitWithin(server)).code, 1, server.stdout());
        assert.match(errors(server).join(), why);
    };
    await ends(await withPassword(address, `${SECRET}x`), /does not take this account with this password/);
    await ends(await withPassword(`postgres:///none?host=${host}&user=app`, SECRET), /cannot be used: /);
    await ends(await onDatabase(t, address, { data }), new RegExp(`${PASSWORD} is not set`));
    // Something that says it has no TLS, as PostgreSQL does without a certificate, and gets nothing more
    const heard: Buffer[] = [], plain = createServer((socket) => void socket.on('error', () => {}).on('data', (part: Buffer) => { heard.push(part); socket.write('N'); })).listen(0, '127.0.0.1');
    await once(plain, 'listening');
    t.after(() => void plain.close());
    await ends(await withPassword(`postgres://app@127.0.0.1:${(plain.address() as AddressInfo).port}/store?tls=require`, SECRET), /it has no TLS/);
    assert.deepEqual(heard.map((part) => part.length), [8], 'only the question for TLS');

    const server = await withPassword(address, SECRET, { NOTIFY_SOCKET: '/run/none', PATH: `${tools}:${process.env['PATH']}` }), children = new Map<number, { line: string; env: string }>();
    all.push(server);
    const pid = server.child.pid!, look = setInterval(() => { for (const child of below(pid)) children.set(child.pid, child); }, 20);
    t.after(() => clearInterval(look));
    await server.ready;
    clearInterval(look);
    const migrate = [...children.values()].filter((c) => c.line.includes('migrate'));
    assert.ok(migrate.length > 0 && migrate.some((c) => c.env.includes(`${PASSWORD}=${SECRET}`)), `migrate gets it: ${children.size} programs seen, ${migrate.length} of them migrate, with an environment of ${migrate.map((c) => c.env.length).join(', ')} signs`);
    for (const child of children.values()) {
        clean('a command line', child.line);
        if (!child.line.includes('migrate')) clean(`the environment of ${child.line}`, child.env);
    }
    assert.ok(existsSync(told));
    clean('the environment of systemd-notify', readFileSync(told, 'utf8'));
    clean('the command line of the server', readFileSync(`/proc/${pid}/cmdline`, 'utf8'));

    const admin = await firstAdmin(server);
    clean('/health', (await health(server))[1]);
    // The information page has the kind and the place of the database
    for (const path of ['/Settings?tab=database', '/Settings?tab=info', '/', '/api/vendors', '/api/v1/consumables']) {
        const res = await admin.get(path);
        clean(path, JSON.stringify([...res.headers]) + await res.text());
    }
    // An error of the SQL: a table is gone
    cluster.psql('ALTER TABLE "InventoryItems" RENAME TO "Gone"', address.replace('user=app', 'user=postgres'));
    const broken = await admin.get('/Inventory');
    assert.equal(broken.status, 500);
    clean('the error page', await broken.text());
    cluster.psql('ALTER TABLE "Gone" RENAME TO "InventoryItems"', address.replace('user=app', 'user=postgres'));
    // The connection breaks
    await cluster.stop();
    assert.equal((await exitWithin(server)).code, 1);
    const waits = await withPassword(address, SECRET);
    all.push(waits);
    await comes(waits, 'database-waiting');
    clean('the page of the wait', await (await fetch(`${waits.url}/`).catch(() => new Response(''))).text());
    await cluster.start();
    await waits.ready;
    assert.equal(said(waits, 'database-reached').length, 1);

    waits.child.kill('SIGTERM');
    assert.equal((await exitWithin(waits)).code, 0);
    // An error nobody caught
    const crashes = await onDatabase(t, address, { data, env: { [PASSWORD]: SECRET }, entry: fileURLToPath(new URL('./front-start-child.ts', import.meta.url)) });
    await crashes.ready;
    await fetch(`${crashes.url}/throw`);
    await ends(crashes, /the server ends after an error nobody caught/);

    for (const one of all) clean('the output', one.stdout() + one.stderr());
    for (const entry of readdirSync(data, { recursive: true, withFileTypes: true })) if (entry.isFile()) clean(entry.name, readFileSync(join(entry.parentPath, entry.name), 'latin1'));
});
