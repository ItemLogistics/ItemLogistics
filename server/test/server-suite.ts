// The tests of the running server. test/server.test.ts runs them on src/main.ts, test/bundle.smoke.ts on the bundle.
// texts: the folder the server must find its translations in without being told. The start and the stop themselves, with
// other steps in front, are in front-start.test.ts and front-stop.test.ts.
import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';
import { commandFor, emptyPlace, folderOf, openDb, serverEnv, type At } from './any-db.ts';
import { exitWithin, freePort, newKey, PATIENT_MS, start, type Running } from './helpers.ts';
import { addEndpoint, deliveries, notify, receiver, until } from './notify-helpers.ts';
import { STATIC_TYPES } from '../src/front/static.ts';
import { ACCENT_ICONS, ASSETS, MANIFEST_ICONS } from '../src/pages/assets.ts';
import { encodeShell } from '../src/pages/context.ts';
import { shell } from './pages-helpers.ts';
import { addSession, DAY, sessions, signinDb } from './signin-helpers.ts';

const recordedAssets = JSON.parse(readFileSync(new URL('../../tests/contract/expected/assets.json', import.meta.url), 'utf8')) as Record<string, string>;
// No page of the recorded accounts links these (pages-assets.test.ts)
const UNRECORDED: readonly string[] = [...MANIFEST_ICONS, ...ACCENT_ICONS, '/js/item-audit.js', '/js/settings-certificates.js', '/js/settings-update.js', '/js/update-notice.js', '/js/update-wait.js'];

export function serverTests(entry: string, texts: string): void {
    // One after hook per test: its servers are stopped first, then its folders removed. In the order of t.after the
    // folder of a database made before its server would go first, while the server still writes there (the sign-in
    // clean-up, the notification sender), and a removal that failed would skip the stop and leave the run hanging.
    const ends = new WeakMap<TestContext, { servers: Running[]; folders: (() => void)[] }>();
    const end = (t: TestContext): { servers: Running[]; folders: (() => void)[] } => {
        const known = ends.get(t);
        if (known !== undefined) return known;
        const made = { servers: [] as Running[], folders: [] as (() => void)[] };
        ends.set(t, made);
        t.after(async () => {
            for (const server of made.servers) server.kill();
            await Promise.all(made.servers.map((server) => server.exited));
            for (const remove of made.folders) remove();
        });
        return made;
    };
    const folder = (t: TestContext): string => {
        const made = mkdtempSync(join(tmpdir(), 'il-server-'));
        end(t).folders.push(() => rmSync(made, { recursive: true, force: true }));
        return made;
    };
    /** A database of the sign-in tests whose folder is removed after the test's servers have stopped. */
    const removed = (t: TestContext) => ({ after: (remove: () => void) => void end(t).folders.push(remove) });
    const database = (t: TestContext): At => signinDb(removed(t));
    /** The server on this database, or on one it sets up itself, and its address. */
    const run = async (t: TestContext, options: { file?: At; env?: Record<string, string> } = {}): Promise<{ server: Running; base: string }> => {
        const at = options.file ?? emptyPlace(removed(t));
        const port = await freePort();
        const server = start(entry, { env: {
            ...serverEnv(at), ITEMLOGISTICS_PROXY_PORT: String(port), ITEMLOGISTICS_LOG_DIR: join(folderOf(at), 'logs'), ITEMLOGISTICS_NODE_OUTBOUND: 'loopback', ...options.env,
        } });
        end(t).servers.push(server);
        return { server, base: `http://127.0.0.1:${port}` };
    };
    const stop = async (server: Running): Promise<void> => {
        server.child.kill('SIGTERM');
        assert.deepEqual(await exitWithin(server), { code: 0, signal: null });
    };
    const loud = (server: Running) => server.lines().filter((l) => l['level'] === 'warn' || l['level'] === 'error');

    test('one ready line with the port and the process; every line has a time, a level and a text; a database in order is quiet', async (t) => {
        const { server, base } = await run(t, { file: database(t) });
        const ready = await server.ready;
        assert.deepEqual([`http://127.0.0.1:${ready.port}`, ready.pid], [base, server.child.pid]);
        const lines = server.lines();
        assert.equal(lines.filter((l) => l['event'] === 'ready').length, 1);
        for (const line of lines) {
            assert.equal(typeof line['time'], 'string');
            assert.match(String(line['level']), /^(debug|info|warn|error)$/);
            assert.equal(typeof line['msg'], 'string');
        }
        assert.deepEqual(loud(server).filter((l) => l['names'] === undefined), []);
        await stop(server);
    });

    test('finds its files without being told: the translations, the scripts of the pages, the zones', async (t) => {
        const { server, base } = await run(t);
        await server.ready;
        const loaded = server.lines().find((l) => l['msg'] === 'files loaded')!;
        assert.equal(loaded['texts'], texts);
        assert.match(String(loaded['webroot']), /wwwroot$/);
        for (const [what, least] of [['zones', 400], ['docs', 1], ['statics', 50]] as const) assert.ok(Number(loaded[what]) >= least, `${what}: ${String(loaded[what])}`);
        assert.match(await (await fetch(`${base}/i18n/de.js`)).text(), /^window\.I18N = \{"/);
        // No account yet: every page goes to the setup
        assert.match(await (await fetch(`${base}/`)).text(), /<form[^]*\/js\/pwa\.js\?v=[\w-]{43}"/);
    });

    test('every script, style sheet and icon the pages and manifests link is served', async (t) => {
        const { server, base } = await run(t);
        await server.ready;
        for (const path of ASSETS) {
            const res = await fetch(base + path);
            assert.deepEqual([res.status, res.headers.get('content-type')], [200, STATIC_TYPES[extname(path)]], path);
            const version = createHash('sha256').update(Buffer.from(await res.arrayBuffer())).digest('base64url');
            if (!UNRECORDED.includes(path)) assert.equal(version, recordedAssets[path], path);
        }
    });

    test('the scripts of the pages come from ITEMLOGISTICS_NODE_WEBROOT', async (t) => {
        const webroot = folder(t);
        mkdirSync(join(webroot, 'js'));
        writeFileSync(join(webroot, 'js', 'pwa.js'), '// pwa\n');
        const { server, base } = await run(t, { file: database(t), env: { ITEMLOGISTICS_NODE_WEBROOT: webroot } });
        await server.ready;
        const version = createHash('sha256').update('// pwa\n').digest('base64url');
        assert.ok((await (await fetch(`${base}/Auth/Login`)).text()).includes(`/js/pwa.js?v=${version}"`));
        assert.equal(await (await fetch(`${base}/js/pwa.js`)).text(), '// pwa\n');
    });

    // The front calls the app in this process with X-Internal-* headers (front/steps.ts). A client that sends them gets nothing by it.
    test('a client cannot act as the front: its internal headers count for nothing, and no internal path answers', async (t) => {
        const { server, base } = await run(t, { file: database(t) });
        await server.ready;
        const forged = {
            'X-Internal-Key': newKey(), 'X-Internal-Roles': 'Admin', 'x-internal-culture': 'de', 'X-Internal-Sent': String(process.hrtime.bigint()),
            'X-Internal-User': Buffer.from(JSON.stringify({ id: 1, username: 'alex', account: '1-1' })).toString('base64url'),
            'X-Internal-Shell': encodeShell(shell({})),
        };
        const ask = async (path: string, init: RequestInit = {}): Promise<[number, string]> => {
            const res = await fetch(base + path, { redirect: 'manual', ...init, headers: { ...forged, ...init.headers } });
            assert.deepEqual([...res.headers.keys()].filter((name) => name.startsWith('x-internal-')), [], path);
            return [res.status, await res.text()];
        };
        assert.deepEqual(await ask('/api/webhooks'), [401, '']);
        assert.equal((await ask('/Settings'))[0], 302);
        assert.equal((await ask('/api/admin/restart', { method: 'POST' }))[0], 401);
        const login = await ask('/Auth/Login');
        assert.equal(login[0], 200);
        assert.match(login[1], /<html lang="en"/);
        assert.ok(!login[1].includes('data-account='), 'the frame of nobody');
        for (const path of ['/internal/health', '/internal/layout', '/internal/session/check', '/test/node-echo'])
            for (const method of ['GET', 'POST']) assert.equal((await ask(path, { method }))[0], 404, `${method} ${path}`);
        await stop(server);
        assert.ok(!/internal key/.test(server.stdout()), 'the app was called with the right key only');
    });

    test('exits 2 when the translations are missing', async (t) => {
        const { server } = await run(t, { env: { ITEMLOGISTICS_NODE_TEXTS: '/nonexistent/texts' } });
        assert.equal((await exitWithin(server, 60_000)).code, 2);
        assert.match(server.stdout(), /no translations at \/nonexistent\/texts\/de\.json/);
        assert.ok(!server.stdout().includes('"event":"ready"'));
    });

    test('exits 2 on a wrong setting of the tests', async (t) => {
        const wrong: [string, string[]][] = [['ITEMLOGISTICS_NODE_CLEANUP_MS', ['0', '86400001']], ['ITEMLOGISTICS_NODE_NOTIFY_MS', ['x', '60001']],
            ['ITEMLOGISTICS_NODE_OUTBOUND', ['none', 'Loopback']]];
        for (const [name, values] of wrong) for (const value of values) {
            const { server } = await run(t, { env: { [name]: value } });
            assert.equal((await exitWithin(server, 60_000)).code, 2, `${name}=${value}`);
            assert.match(server.stdout(), new RegExp(name));
        }
    });

    test('the clean-up and the prune of the saved lookups run on their timer', async (t) => {
        const file = database(t);
        addSession(file, { Id: 'ended-long-ago', UserId: 1, EndedAt: Date.now() - 2 * DAY });
        addSession(file, { Id: 'live', UserId: 1, ExpiresAt: Date.now() + DAY });
        const db = openDb(file);
        db.prepare("INSERT INTO LookupCache (Service, Query, Version, Outcome, Result, FetchedAt, ExpiresAt) VALUES ('pubchem', 'expired', 1, 'miss', NULL, '2020-01-01 00:00:00', '2020-01-02 00:00:00')").run();
        db.close();
        const { server } = await run(t, { file, env: { ITEMLOGISTICS_NODE_CLEANUP_MS: '50' } });
        await server.ready;
        const seen = (event: string): Record<string, unknown>[] => server.lines().filter((l) => l['event'] === event);
        await until(() => seen('sessions-cleaned').length > 0 && seen('lookup-cache-pruned').length > 0);
        assert.deepEqual(seen('sessions-cleaned').map((l) => [l['deleted'], l['batches']]), [[1, 1]]);
        assert.deepEqual(sessions(file).map((r) => r.Id), ['live']);
        assert.deepEqual(seen('lookup-cache-pruned').map((l) => l['deleted']), [1]);
    });

    test('sends what is queued, and a stop during a send that hangs exits at once', async (t) => {
        const file = database(t);
        const r = await receiver(t, [{ status: 200 }, { hang: true }]);
        addEndpoint(file, `${r.base}/hook`);
        notify(file, 'event', 'item.checkout', { item: { id: 1 } }, Date.now());
        // Real seconds here: the send that hangs must still be in flight when the stop comes (20 ms would end it after 200 ms)
        const { server } = await run(t, { file, env: { ITEMLOGISTICS_NODE_NOTIFY_MS: '1000' } });
        await server.ready;
        await until(() => deliveries(file)[0]?.['State'] === 'sent');
        assert.equal(r.got.length, 1);
        assert.deepEqual(server.lines().filter((l) => l['event'] === 'notify-started').map((l) => [l['level'], l['second'], l['outbound']]), [['info', 1000, 'loopback']]);
        notify(file, 'event', 'item.checkin', { item: { id: 1 } }, Date.now());
        await until(() => r.got.length === 2);
        const began = Date.now();
        await stop(server);
        // Code 0 (stop) is the proof: a stop that waited for the send, which hangs for 10 s, would run into its own limit and end with 1
        assert.ok(Date.now() - began < PATIENT_MS, `stopped after ${Date.now() - began} ms`);
        assert.deepEqual(deliveries(file).map((d) => d['State']), ['sent', 'sending'], 'the cut send keeps its lease');
        assert.deepEqual(loud(server).filter((l) => l['names'] === undefined), []);
    });

    // Node's --use-env-proxy would stop the server before its first line on both values; HttpClient took the first one.
    test('a proxy variable without a scheme is used, one that cannot be used is said once, and the server starts', async (t) => {
        const { server } = await run(t, { env: { HTTPS_PROXY: 'proxy.local:3128', HTTP_PROXY: 'http://' } });
        await server.ready;
        assert.deepEqual(server.lines().filter((l) => l['event'] === 'notify-proxy').map((l) => [l['level'], l['variable']]), [['warn', 'HTTP_PROXY']]);
        assert.ok(!server.stdout().includes('proxy.local'), 'never the value');
        await stop(server);
    });

    test('migrate never sends', async (t) => {
        const file = database(t);
        const r = await receiver(t);
        addEndpoint(file, `${r.base}/hook`);
        notify(file, 'event', 'item.checkout', {}, Date.now());
        const migrate = start(entry, { args: ['migrate', ...commandFor(file).args], env: { ...serverEnv(file), ITEMLOGISTICS_NODE_OUTBOUND: 'loopback', ITEMLOGISTICS_NODE_NOTIFY_MS: '20' } });
        end(t).servers.push(migrate);
        assert.equal((await exitWithin(migrate, 60_000)).code, 0, migrate.stdout() + migrate.stderr());
        assert.deepEqual([r.got.length, deliveries(file).length], [0, 0]);
    });
}
