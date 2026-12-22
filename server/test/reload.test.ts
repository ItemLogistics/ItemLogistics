// What the .NET app is told to read again (lib/reload.ts, #65 step 11), with a real server: a value waits until an answer that
// carried it was sent completely, whoever asked for that answer, also when the visitor of the save went away; the tunnels only
// while their switch is off; /internal/ never carries one; createApp has it for every route. And accounts/protected.ts.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { request, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { test, type TestContext } from 'node:test';
import { serve } from '@hono/node-server';
import { Hono } from 'hono';
import { mayManageProtected } from '../src/accounts/protected.ts';
import { createApp, KEY_HEADER } from '../src/app.ts';
import { dbAccess, type DbAccess } from '../src/lib/db-access.ts';
import { askReload, registerReload, RELOAD_HEADER, TUNNELS_KEY, waitingReloads } from '../src/lib/reload.ts';
import { notifyDb, setting, sql } from './notify-helpers.ts';
import { texts } from './pages-helpers.ts';

/** A server with the middleware; wait: an answer that is held back until go() */
function setUp(t: TestContext, wrap: (db: DbAccess) => DbAccess = (db) => db) {
    const file = notifyDb(t);
    setting(file, TUNNELS_KEY, 'false');
    const app = new Hono();
    registerReload(app, wrap(dbAccess(file)));
    app.get('/page', (c) => c.text('page'));
    app.get('/moved', (c) => c.redirect('/page'));
    app.get('/internal/health', (c) => c.text('ok'));
    app.get('/setup', () => new Response(null, { status: 302, headers: { Location: '/', [RELOAD_HEADER]: 'timezone' } }));
    let go = (): void => {}, reached = (): void => {};
    const begun = new Promise<void>((resolve) => void (reached = resolve));
    app.get('/restore', async (c) => {
        reached();
        await new Promise<void>((resolve) => void (go = resolve));
        askReload('timezone');
        askReload('tunnels');
        return c.text('restored');
    });
    // Its first part goes out, the rest never comes
    app.get('/held', () => new Response(new ReadableStream({ start: (out) => out.enqueue(new TextEncoder().encode('first')) })));
    const server = serve({ fetch: app.fetch, hostname: '127.0.0.1', port: 0 }) as Server;
    t.after(async () => {
        server.closeAllConnections();
        server.close();
        await dropAll();
    });
    const url = async (path: string): Promise<string> => {
        if (!server.listening) await once(server, 'listening');
        return `http://127.0.0.1:${(server.address() as AddressInfo).port}${path}`;
    };
    const header = async (path: string, method = 'GET'): Promise<string | null> => {
        const res = await fetch(await url(path), { method, redirect: 'manual' });
        await res.arrayBuffer();
        return res.headers.get(RELOAD_HEADER);
    };
    return { file, url, header, begun, go: () => go() };
}

/** Leaves nothing for the next test: the values are kept for the whole process. */
async function dropAll(): Promise<void> {
    const app = new Hono();
    const off = { read: () => false } as unknown as DbAccess;
    registerReload(app, off);
    app.get('/', (c) => c.body(null));
    const server = serve({ fetch: app.fetch, hostname: '127.0.0.1', port: 0 }) as Server;
    await once(server, 'listening');
    await (await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/`)).arrayBuffer();
    server.close();
    await until(() => waitingReloads().length === 0);
}

async function until(done: () => boolean): Promise<void> {
    for (let i = 0; i < 200 && !done(); i++) await new Promise((resolve) => setTimeout(resolve, 10));
    assert.ok(done());
}

test('nothing asked: no header; asked: the next answer carries it, the one after it not; /internal/ never', async (t) => {
    const { header } = setUp(t);
    assert.equal(await header('/page'), null);
    askReload('timezone');
    assert.equal(await header('/internal/health'), null);
    assert.deepEqual(waitingReloads(), ['timezone']);
    assert.equal(await header('/moved'), 'timezone', 'also with a redirect');
    await until(() => waitingReloads().length === 0);
    assert.equal(await header('/page'), null);
    askReload('tunnels');
    askReload('timezone');
    assert.equal(await header('/nowhere', 'HEAD'), 'tunnels, timezone', 'also with a 404, and without a body');
    await until(() => waitingReloads().length === 0);
});

test('the client goes away during a restore: the next request of anybody carries both values', async (t) => {
    const { url, header, begun, go } = setUp(t);
    const client = request(await url('/restore'));
    client.on('error', () => {});
    client.end();
    await begun;
    client.destroy();
    await new Promise((resolve) => setTimeout(resolve, 100)); // the server has seen the end of the connection
    go();
    await until(() => waitingReloads().length === 2);
    await new Promise((resolve) => setTimeout(resolve, 100)); // its answer is thrown away, which must not count as sent
    assert.deepEqual(waitingReloads(), ['timezone', 'tunnels']);
    assert.equal(await header('/page'), 'timezone, tunnels');
    await until(() => waitingReloads().length === 0);
});

test('an answer cut off while it is being sent does not count as sent', async (t) => {
    const { url, header } = setUp(t);
    askReload('timezone');
    const client = request(await url('/held'));
    client.on('error', () => {});
    client.end();
    const [res] = await once(client, 'response') as [IncomingMessage];
    res.on('error', () => {});
    assert.equal(res.headers[RELOAD_HEADER.toLowerCase()], 'timezone');
    assert.equal(String((await once(res, 'data'))[0]), 'first');
    client.destroy();
    await new Promise((resolve) => setTimeout(resolve, 100)); // the server has seen the end of the connection
    assert.deepEqual(waitingReloads(), ['timezone']);
    assert.equal(await header('/page'), 'timezone');
    await until(() => waitingReloads().length === 0);
});

test('createApp adds the values to its answers, but only for a request with the key', async (t) => {
    const file = notifyDb(t);
    setting(file, TUNNELS_KEY, 'false');
    const key = 'reload-test-'.padEnd(43, 'k');
    const app = createApp(key, texts, () => {}, { db: dbAccess(file) });
    const header = async (path: string, sent = key) => (await app.request(path, { headers: { [KEY_HEADER]: sent } })).headers.get(RELOAD_HEADER);
    askReload('timezone');
    askReload('tunnels');
    assert.equal(await header('/manifest.webmanifest'), 'timezone, tunnels');
    assert.equal(await header('/internal/health'), null);
    assert.equal(await header('/manifest.webmanifest', 'wrong'), null);
    await dropAll();
});

test('the tunnels: dropped when they are switched on again, kept while the database cannot be read', async (t) => {
    let broken = true;
    const { file, header } = setUp(t, (db) => ({ ...db, read: (body) => {
        if (broken) throw new Error('unreadable');
        return db.read(body);
    } }));
    askReload('tunnels');
    askReload('timezone');
    assert.equal(await header('/page'), 'timezone');
    await until(() => waitingReloads().length === 1);
    broken = false;
    setting(file, TUNNELS_KEY, 'true');
    assert.equal(await header('/page'), null);
    assert.deepEqual(waitingReloads(), []);
    // Never switched counts as on
    sql(file, 'DELETE FROM AppSettings WHERE Key = ?', TUNNELS_KEY);
    askReload('tunnels');
    assert.equal(await header('/page'), null);
    setting(file, TUNNELS_KEY, 'false');
    askReload('tunnels');
    assert.equal(await header('/page'), 'tunnels');
});

test('an answer that names a value itself keeps it, once', async (t) => {
    const { header } = setUp(t);
    assert.equal(await header('/setup'), 'timezone');
    askReload('timezone');
    askReload('tunnels');
    assert.equal(await header('/setup'), 'timezone, tunnels');
});

test('asked again while an answer is on its way: that answer does not count for it', async (t) => {
    const app = new Hono();
    registerReload(app, dbAccess(notifyDb(t)));
    app.get('/', (c) => c.text('x'));
    askReload('timezone');
    let finish = (): void => {};
    const env = { outgoing: { once: (_: string, done: () => void) => void (finish = done) } };
    assert.equal((await app.request('/', {}, env)).headers.get(RELOAD_HEADER), 'timezone');
    askReload('timezone');
    finish();
    assert.deepEqual(waitingReloads(), ['timezone']);
    await dropAll();
});

test('mayManageProtected: by account and environment', (t) => {
    const before = process.env['PROFESSIONAL_SERVICES_HOSTED'];
    t.after(() => {
        if (before === undefined) delete process.env['PROFESSIONAL_SERVICES_HOSTED'];
        else process.env['PROFESSIONAL_SERVICES_HOSTED'] = before;
    });
    const file = notifyDb(t);
    sql(file, "INSERT INTO Users (Id, Username, PasswordHash, Role, IsActive, CreatedAt) VALUES (90, 'second', 'x', 0, 1, '2026-01-05 00:00:00')");
    const may = (id: number | null): boolean => dbAccess(file).read((db) => mayManageProtected(db, id));
    delete process.env['PROFESSIONAL_SERVICES_HOSTED'];
    assert.deepEqual([may(1), may(90), may(null)], [true, true, true]);
    process.env['PROFESSIONAL_SERVICES_HOSTED'] = 'true';
    assert.deepEqual([may(1), may(90), may(null)], [true, false, false]);
});
