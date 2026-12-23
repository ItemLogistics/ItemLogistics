// The restart and the local API of the hosting (hosting/restart.ts, hosting/local-status.ts, #65 step 12g), asked through the
// front's own checks and headers. The answers are those of the group "local" in tests/contract/expected/hosting.json; the
// cases about making the key file are those of LocalApiSecretTests.cs.
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { mock, test, type TestContext } from 'node:test';
import { Hono } from 'hono';
import { LOCAL_KEY_FILE, readLocalKey } from '../src/accounts/local-key.ts';
import { createApp, KEY_HEADER } from '../src/app.ts';
import { FORWARDED } from '../src/routes/forwarded.ts';
import { HOSTING } from '../src/routes/hosting.ts';
import { matcher } from '../src/front/match.ts';
import { checkVisitor, visitorHeaders } from '../src/front/visitor.ts';
import type { HostState } from '../src/hosting/host-state.ts';
import { makeLocalKey, networkAddress, registerLocalStatus } from '../src/hosting/local-status.ts';
import { registerRestart } from '../src/hosting/restart.ts';
import { dbAccess } from '../src/lib/db-access.ts';
import type { AppInfo } from '../src/lib/app-info.ts';
import { tempFolder } from './db-helpers.ts';
import { call, cookieOf, parts, signIn, type LogLine } from './front-call-helpers.ts';
import { newKey } from './helpers.ts';
import { texts } from './pages-helpers.ts';
import { signinDb } from './signin-helpers.ts';

const HERE = '127.0.0.1';
const info = (supervised = false): AppInfo => ({ version: 'dev', repository: '', proxy: { enabled: false, redirectToTls: false }, httpPort: 5077, supervised });
const hostOf = (tunnel: ReturnType<HostState['tunnel']>, supervised = false): HostState =>
    ({ app: info(supervised), tunnel: () => tunnel, stopTunnel: () => Promise.resolve() });
const STOPPED = hostOf({ state: 'Stopped', url: null, error: null });

/** A database, its key file, and the app of `start` behind the front's match, sign-in check and headers. */
function served(t: TestContext, host: HostState = STOPPED) {
    const file = signinDb(t);
    makeLocalKey(dirname(file), () => {});
    const p = parts(file);
    const key = newKey();
    const app = createApp(key, texts, () => {}, { sessions: p.sessions, db: p.db, host, hosting: true });
    const match = matcher([...FORWARDED, ...HOSTING]);
    const ask = async (method: string, path: string, remote: string, headers: Record<string, string> = {}): Promise<[number, string | null, string]> => {
        const asked = call({ method, path, match: match(method, path), headers, address: { remote } });
        let answer = await checkVisitor(asked, p);
        if (answer === null && asked.match!.kind === 'route')
            answer = await app.request(asked.match!.path, { method, headers: { ...headers, ...visitorHeaders(asked, p), [KEY_HEADER]: key } });
        assert.ok(answer !== null, `${method} ${path} is no route`);
        return [answer.status, answer.headers.get('Content-Type'), await answer.text()];
    };
    return { file, folder: dirname(file), ask, secret: readLocalKey(dirname(file))! };
}

test('GET /api/local/status answers this computer with the key, and nobody else', async (t) => {
    const { ask, secret, folder } = served(t);
    const status = async (remote: string, header?: string, path = '/api/local/status'): Promise<number> =>
        (await ask('GET', path, remote, header === undefined ? {} : { 'X-Local-Secret': header }))[0];
    const [code, type, body] = await ask('GET', '/api/local/status', HERE, { 'X-Local-Secret': secret });
    assert.deepEqual([code, type], [200, 'application/json; charset=utf-8']);
    assert.match(body, /^\{"networkUrl":"http:\/\/(localhost|\d+(\.\d+){3}):5077","tunnelState":"Stopped","tunnelUrl":null\}$/);
    assert.deepEqual(await ask('GET', '/api/local/status', HERE), [403, null, '']);
    for (const wrong of ['', 'x', '0'.repeat(64), `${secret}, ${secret}`, secret.slice(1)]) assert.equal(await status(HERE, wrong), 403, wrong);
    for (const [remote, wanted] of [['::1', 200], ['::ffff:127.0.0.1', 200], ['192.168.1.20', 403], ['::ffff:192.168.1.20', 403], ['', 403]] as const)
        assert.equal(await status(remote, secret), wanted, remote);
    assert.equal(await status(HERE, secret, '/API/Local/Status/'), 200);
    // The file is read for each request
    writeFileSync(join(folder, LOCAL_KEY_FILE), 'a'.repeat(64));
    assert.deepEqual([await status(HERE, secret), await status(HERE, 'a'.repeat(64))], [403, 200]);
    rmSync(join(folder, LOCAL_KEY_FILE));
    for (const header of [undefined, '', secret]) assert.equal(await status(HERE, header), 403);
});

test('the status names the tunnel that runs', async (t) => {
    const { ask, secret } = served(t, hostOf({ state: 'Running', url: 'https://shop.example.test', error: null }));
    const [, , body] = await ask('GET', '/api/local/status', HERE, { 'X-Local-Secret': secret });
    assert.ok(body.endsWith('"tunnelState":"Running","tunnelUrl":"https://shop.example.test"}'), body);
});

test('the status without a database is 503, and nothing says who asks: an error, never an answer', async (t) => {
    const app = new Hono();
    registerLocalStatus(app, null, STOPPED);
    assert.equal((await app.request('/api/local/status')).status, 503);
    const { file, secret } = served(t);
    const bare = new Hono();
    bare.onError((_error, c) => c.body(null, 500));
    registerLocalStatus(bare, dbAccess(file), STOPPED, () => Promise.resolve('192.0.2.1'));
    assert.equal((await bare.request('/api/local/status', { headers: { 'X-Local-Secret': secret } })).status, 500);
});

test('the address of this computer in its network is an IPv4 address or localhost', async () => {
    assert.match(await networkAddress(), /^(localhost|\d{1,3}(\.\d{1,3}){3})$/);
});

test('the key file: 64 hex digits for this user only; a key that is there stays', (t) => {
    const folder = join(tempFolder(t), 'data');
    const lines: LogLine[] = [];
    const make = (): string | null => {
        makeLocalKey(folder, (level, msg, fields = {}) => void lines.push({ level, msg, fields }));
        return readLocalKey(folder);
    };
    const first = make();
    assert.match(first!, /^[0-9A-F]{64}$/);
    assert.equal(statSync(join(folder, LOCAL_KEY_FILE)).mode & 0o777, 0o600);
    assert.equal(make(), first);
    rmSync(join(folder, LOCAL_KEY_FILE));
    assert.notEqual(make(), first);
    // NUL bytes are what a power cut can leave behind
    for (const broken of ['', '1234', '\0'.repeat(64), 'x'.repeat(64)]) {
        writeFileSync(join(folder, LOCAL_KEY_FILE), broken, { mode: 0o644 });
        writeFileSync(join(folder, `${LOCAL_KEY_FILE}.new`), 'left behind', { mode: 0o644 });
        const made = make();
        assert.match(made!, /^[0-9A-F]{64}$/, JSON.stringify(broken));
        assert.equal(statSync(join(folder, LOCAL_KEY_FILE)).mode & 0o777, 0o600);
    }
    assert.deepEqual(lines, []);
});

test('a key file that cannot be made: one warning without the key, and the server goes on', (t) => {
    const folder = tempFolder(t);
    writeFileSync(join(folder, 'file'), '');
    mkdirSync(join(folder, 'taken', LOCAL_KEY_FILE, 'x'), { recursive: true });
    for (const data of [join(folder, 'file'), join(folder, 'taken')]) {
        const lines: LogLine[] = [];
        makeLocalKey(data, (level, msg, fields = {}) => void lines.push({ level, msg, fields }));
        assert.deepEqual(lines.map(({ level, fields }) => [level, fields['file']]), [['warn', join(data, LOCAL_KEY_FILE)]]);
        assert.ok(!/[0-9a-f]{32}/i.test(JSON.stringify(lines)));
        assert.equal(readLocalKey(data), null);
    }
    assert.throws(() => readFileSync(join(folder, 'taken', `${LOCAL_KEY_FILE}.new`)), 'no draft stays');
});

test('POST /api/admin/restart: for admins, and only where systemd starts the server again', async (t) => {
    const { ask, file } = served(t);
    const restart = async (headers?: Record<string, string>): Promise<[number, string | null, string]> => ask('POST', '/api/admin/restart', HERE, headers);
    assert.deepEqual(await restart(), [401, null, '']);
    assert.deepEqual(await restart(cookieOf(signIn(file, { id: 2, username: 'sam' }))), [403, null, '']);
    assert.deepEqual(await restart(cookieOf(signIn(file))), [409, null, '']);
});

test('the restart answers 200 first and stops the server after it', async (t) => {
    mock.timers.enable({ apis: ['setTimeout'] });
    t.after(() => mock.timers.reset());
    let stopped = 0;
    const lines: LogLine[] = [];
    const app = new Hono();
    registerRestart(app, true, (level, msg, fields = {}) => void lines.push({ level, msg, fields }), () => void stopped++);
    const ask = (roles?: string): Promise<Response> => Promise.resolve(app.request('/api/admin/restart', { method: 'POST', headers: roles === undefined ? {} : { 'X-Internal-Roles': roles } }));
    for (const roles of [undefined, 'Manager', 'Viewer']) assert.equal((await ask(roles)).status, 403);
    mock.timers.tick(10_000);
    assert.deepEqual([stopped, lines.length], [0, 0]);
    const answer = await ask('Admin');
    assert.deepEqual([answer.status, answer.headers.get('Content-Length'), await answer.text()], [200, '0', '']);
    mock.timers.tick(799);
    assert.equal(stopped, 0);
    mock.timers.tick(1);
    assert.deepEqual([stopped, lines.map((line) => line.level)], [1, ['info']]);
});

test('the app of start, begun by systemd: the restart ends this process with SIGTERM, the ordered stop', async (t) => {
    const { ask, file } = served(t, hostOf({ state: 'Stopped', url: null, error: null }, true));
    const admin = cookieOf(signIn(file));
    const kill = t.mock.method(process, 'kill', () => true);
    t.mock.timers.enable({ apis: ['setTimeout'] });
    assert.deepEqual(await ask('POST', '/api/admin/restart', HERE, admin), [200, null, '']);
    assert.equal(kill.mock.callCount(), 0, 'the answer comes first');
    t.mock.timers.tick(800);
    assert.deepEqual(kill.mock.calls.map((made) => made.arguments), [[process.pid, 'SIGTERM']]);
});
