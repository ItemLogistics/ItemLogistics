// The end of `start` (front/stop.ts): its order and its limits, a webhook on its way, a name server that never answers,
// a client that sends half a request, an error nobody caught.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { copyFileSync, writeFileSync } from 'node:fs';
import { connect } from 'node:net';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as pause } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { crash, endWithoutDatabase, stopServer, type Running as Stopping } from '../src/front/stop.ts';
import { openListeners } from '../src/hosting/listen.ts';
import type { Log } from '../src/signin/store.ts';
import { fileOf } from './any-db.ts';
import { endsFirst, tempFolder } from './db-helpers.ts';
import type { LogLine } from './front-helpers.ts';
import { exitWithin, freePort, PATIENT_MS, start, START_MS, type Exit } from './helpers.ts';
import { addEndpoint, deliveries, notify, receiver, rows, until } from './notify-helpers.ts';
import { signinDb } from './signin-helpers.ts';

const CHILD = fileURLToPath(new URL('./front-start-child.ts', import.meta.url));
const STOP = new URL('../src/front/stop.ts', import.meta.url).href;

function dataFolder(t: { after(fn: () => void): void }): { data: string; db: string } {
    const data = tempFolder(t);
    const db = join(data, 'inventory.db');
    copyFileSync(fileOf(signinDb(t)), db);
    return { data, db };
}

const settings = (data: string, port: number): Record<string, string> => ({
    ITEMLOGISTICS_DATA: data, ITEMLOGISTICS_PROXY_PORT: String(port), ITEMLOGISTICS_NODE_NOTIFY_MS: '1000', ITEMLOGISTICS_LOG_DIR: data,
});

test('the order: no new requests, the sender; open connections are cut after a moment, what they wrote is noted, the database last', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const steps: string[] = [];
    let release = (): void => {};
    const listeners: Stopping['listeners'] = {
        closeIdleConnections: () => void steps.push('idle'),
        close: () => new Promise((resolve) => { steps.push('close'); release = resolve; }),
        closeAllConnections: () => { steps.push('cut'); release(); },
    };
    const codes: number[] = [];
    const stopped = stopServer({ listeners, parts: { stop: () => void steps.push('sender'), ended: () => void steps.push('ended') }, closeDatabase: () => void steps.push('database') }, 'SIGTERM', () => {}, (c) => void codes.push(c));
    const first = ['close', 'sender', 'idle'];
    assert.deepEqual(steps, first);
    t.mock.timers.tick(499);
    assert.deepEqual(steps, first, 'the moment is 500 ms');
    t.mock.timers.tick(1);
    assert.deepEqual(steps, [...first, 'cut']);
    await stopped;
    assert.deepEqual(steps, [...first, 'cut', 'ended', 'database']);
    assert.deepEqual(codes, [0]);
});

test('a stop that hangs ends after 5 s with 1', (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const never = new Promise<void>(() => {});
    const listeners: Stopping['listeners'] = { close: () => never, closeIdleConnections() {}, closeAllConnections() {} };
    const codes: number[] = [];
    void stopServer({ listeners, parts: { stop() {}, ended() {} }, closeDatabase() {} }, 'SIGTERM', () => {}, (c) => void codes.push(c));
    t.mock.timers.tick(4_999);
    assert.deepEqual(codes, []);
    t.mock.timers.tick(1);
    assert.deepEqual(codes, [1]);
});

test('the database is away: its connections are cut, only the results are tried, open requests get a moment, and it ends with 1, after 5 s at the latest', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const steps: string[] = [], codes: number[] = [], events: unknown[] = [];
    let release = (): void => {};
    const listeners: Stopping['listeners'] = { closeIdleConnections: () => void steps.push('idle'), close: () => new Promise((resolve) => { steps.push('close'); release = resolve; }), closeAllConnections: () => void steps.push('cut all') };
    const ends = endWithoutDatabase({ listeners, parts: { lost: (until) => void steps.push(`lost ${until > performance.now()}`) } }, { cut: (forGood) => void steps.push(`cut ${forGood}`) },
        (_level, _msg, fields = {}) => void events.push(fields['event']), (code) => void codes.push(code));
    assert.deepEqual(steps, ['cut false', 'lost true', 'cut true', 'close', 'idle']);
    t.mock.timers.tick(500);
    assert.deepEqual([steps.at(-1), codes], ['cut all', []]);
    t.mock.timers.tick(4_500);
    assert.deepEqual(codes, [1], 'it hangs');
    release();
    await ends;
    assert.deepEqual([codes, events], [[1, 1], ['database-lost', undefined]]);
});

test('the database is away: a request that is still open gets its answer on the real ports, and only then it ends', async (t) => {
    let came = 0;
    const listeners = await openListeners(async () => { came++; await pause(200); return new Response('not now', { status: 503 }); }, { httpPort: 0, addresses: ['127.0.0.1'] }, () => {});
    t.after(() => listeners.closeAllConnections());
    const codes: number[] = [], open = Array.from({ length: 5 }, async () => { const res = await fetch(`http://127.0.0.1:${listeners.httpPort}/`); return [res.status, await res.text()]; });
    await until(() => came === 5);
    await endWithoutDatabase({ listeners, parts: { lost() {} } }, { cut() {} }, () => {}, (code) => void codes.push(code));
    assert.deepEqual(await Promise.all(open), Array(5).fill([503, 'not now']));
    assert.deepEqual(codes, [1]);
});

test('the last step: the exit code, or SIGKILL while a name lookup is open', () => {
    const run = (code: string) => {
        const { status, signal } = spawnSync(process.execPath, ['--input-type=module', '-e', `import { endProcess } from '${STOP}';\n${code}`], { encoding: 'utf8', timeout: 30_000 });
        return [status, signal];
    };
    assert.deepEqual(run('endProcess(3);'), [3, null]);
    assert.deepEqual(run("import { lookup } from 'node:dns';\nlookup('localhost', () => {}); endProcess(0);"), [null, 'SIGKILL']);
});

test('an error nobody caught is one line with its place, and ends the process with 1', () => {
    const lines: LogLine[] = [];
    const log: Log = (level, msg, fields = {}) => void lines.push({ level, msg, ...fields });
    const codes: number[] = [];
    crash(new TypeError('no such thing'), 'unhandledRejection', log, (c) => void codes.push(c));
    crash('a text', 'uncaughtException', log, (c) => void codes.push(c));
    assert.deepEqual(codes, [1, 1]);
    assert.equal(lines.length, 2);
    assert.match(String(lines[0]!['at']), /^at .*front-stop\.test\.ts/);
    assert.deepEqual([lines[0]!['error'], lines[1]!['error'], lines[1]!['at']], ['no such thing', 'a text', null]);
});

test('an error nobody caught in the running server: one line, no stack, 1', async (t) => {
    for (const [path, origin, error] of [['/throw', 'uncaughtException', 'thrown later'], ['/reject', 'unhandledRejection', 'rejected later']] as const) {
        const { data } = dataFolder(t);
        const port = await freePort();
        const running = endsFirst(t, start(CHILD, { args: [], env: { ...settings(data, port), ITEMLOGISTICS_NODE_OUTBOUND: 'loopback' } }));
        await running.ready;
        assert.equal((await fetch(`http://127.0.0.1:${port}${path}`)).status, 404);
        assert.deepEqual(await exitWithin(running), { code: 1, signal: null });
        const said = running.lines().filter((l) => l['level'] === 'error');
        assert.deepEqual(said.map((l) => [l['msg'], l['origin'], l['error']]), [['the server ends after an error nobody caught', origin, error]]);
        assert.equal(running.stderr(), '');
    }
});

test('SIGTERM with a webhook on its way and a client that sent half a request: gone in time, no row lost', async (t) => {
    const { data, db } = dataFolder(t);
    const target = await receiver(t, [{ hang: true }]);
    addEndpoint(db, `${target.base}/hook`);
    const port = await freePort();
    const running = endsFirst(t, start(CHILD, { args: [], env: { ...settings(data, port), ITEMLOGISTICS_NODE_OUTBOUND: 'loopback' } }));
    await running.ready;
    notify(db, 'event', 'item.checkout', { item: { id: 1 } }, Date.now());
    await until(() => target.got.length > 0);
    assert.equal(target.got.length, 1, running.stdout());
    const half = connect(port, '127.0.0.1', () => half.write('POST /api/vendors HTTP/1.1\r\nHost: h\r\nContent-Length: 100\r\n\r\nhalf'));
    half.on('error', () => {});
    await new Promise((resolve) => half.once('connect', resolve));
    running.child.kill('SIGTERM');
    assert.deepEqual(await exitWithin(running), { code: 0, signal: null });
    const left = deliveries(db);
    assert.equal(left.length, 1);
    assert.ok(['pending', 'sending'].includes(String(left[0]!['State'])), JSON.stringify(left));
});

// A network of its own with nothing but loopback, and resolv.conf naming the child's silent name server (SILENT_DNS)
const NAMESPACE = 'ip link set lo up && mount --bind "$1" /etc/resolv.conf && mount --bind "$2" /etc/nsswitch.conf && shift 2 && exec "$@"';
const inNamespace = (folder: string, ...command: string[]): string[] =>
    ['-rnm', 'sh', '-c', NAMESPACE, 'sh', join(folder, 'resolv.conf'), join(folder, 'nsswitch.conf'), ...command];

test('SIGTERM while a name server never answers a webhook: it does not wait for the lookup, no row lost', async (t) => {
    const folder = tempFolder(t);
    writeFileSync(join(folder, 'resolv.conf'), 'nameserver 127.0.0.1\noptions timeout:30 attempts:5\n');
    writeFileSync(join(folder, 'nsswitch.conf'), 'hosts: files dns\n');
    if (spawnSync('unshare', inNamespace(folder, 'true'), { stdio: 'ignore' }).status !== 0) {
        t.skip('user, network and mount namespaces (unshare -rnm) are not allowed here');
        return;
    }
    const { data, db } = dataFolder(t);
    addEndpoint(db, 'http://hook.example.test/hook');
    const child = spawn('unshare', inNamespace(folder, process.execPath, CHILD), {
        env: { ...process.env, ...settings(data, 5050), SILENT_DNS: '1' }, stdio: ['ignore', 'pipe', 'inherit'],
    });
    let out = '';
    child.stdout.setEncoding('utf8').on('data', (s: string) => (out += s));
    const exited = new Promise<Exit>((resolve) => child.once('exit', (code, signal) => resolve({ code, signal })));
    endsFirst(t, { kill: () => void child.kill('SIGKILL'), exited });
    await until(() => out.includes('"event":"ready"') || child.exitCode !== null, START_MS);
    assert.ok(out.includes('"event":"ready"'), out);
    notify(db, 'event', 'item.checkout', { item: { id: 1 } }, Date.now());
    await until(() => deliveries(db)[0]?.['State'] === 'sending');
    assert.equal(deliveries(db)[0]?.['State'], 'sending', out);
    const from = performance.now();
    child.kill('SIGTERM');
    const end = await exited;
    const took = performance.now() - from;
    assert.ok(took < PATIENT_MS, `${took} ms`); // the lookup takes 150 s (resolv.conf above)
    assert.deepEqual(end, { code: null, signal: 'SIGKILL' }, out);
    assert.match(out, /"msg":"stopped"/);
    assert.equal(deliveries(db).length, 1);
    assert.equal(rows(db, 'PRAGMA integrity_check')[0]!['integrity_check'], 'ok');
});
