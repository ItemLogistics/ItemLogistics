// The app with the Node server beside it (#65 step 3), as processes: the real app started by tests/e2e/app.sh, Node
// from ITEMLOGISTICS_NODE_EXE and ITEMLOGISTICS_NODE_SERVER (the bundle, see run.sh). Linux only: it reads /proc.
// The tests run in order and share one database: the first one creates the admin, so no request is sent to setup.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { signIn } from '../contract/lib/identities.mjs';
import { USERS } from '../contract/lib/fixtures.mjs';

const root = new URL('../..', import.meta.url).pathname.replace(/\/$/, '');
const appSh = join(root, 'tests/e2e/app.sh');
const data = join(root, 'tests/e2e/.data');
const port = process.env.PORT ?? '7155';
const base = `http://127.0.0.1:${port}`;
const { ITEMLOGISTICS_NODE_EXE: nodeExe, ITEMLOGISTICS_NODE_SERVER: nodeServer } = process.env;
assert.ok(nodeExe && nodeServer, 'ITEMLOGISTICS_NODE_EXE and ITEMLOGISTICS_NODE_SERVER must be set, see run.sh');
const logs = mkdtempSync(join(tmpdir(), 'node-host-logs-'));
const spyDir = mkdtempSync(join(tmpdir(), 'node-host-spy-'));
const ON = { ITEMLOGISTICS_NODE_MODE: 'on' };
const OFF = { ITEMLOGISTICS_NODE_MODE: 'off' };
const DEFAULT = { ITEMLOGISTICS_NODE_MODE: undefined }; // not set at all: on since #65 step 3f
// Would stop Node at once if it reached Node: the app must remove every NODE_* variable.
const POISON = { NODE_OPTIONS: '--require /nonexistent/node-host-poison.js', NODE_PATH: '/nonexistent' };
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

test.after(() => {
    app('stop');
    for (const dir of [logs, spyDir]) rmSync(dir, { recursive: true, force: true });
});

// Runs app.sh; a variable given as undefined is removed from the environment.
function app(command, env = {}, ...rest) {
    const merged = { ...process.env, COZART_LOG_DIR: logs, ...env };
    for (const [name, value] of Object.entries(merged)) if (value === undefined) delete merged[name];
    const run = spawnSync(appSh, [command, ...(command === 'start' ? [root, port, ...rest] : [port])], {
        env: merged, encoding: 'utf8',
    });
    assert.equal(run.status, 0, `app.sh ${command}: ${run.stdout}${run.stderr}`);
}
const appPid = () => Number(readFileSync(join(data, `pid-${port}`), 'utf8'));
const alive = pid => existsSync(`/proc/${pid}`) && !/\) Z /.test(readFileSync(`/proc/${pid}/stat`, 'utf8'));
const cmdline = pid => readFileSync(`/proc/${pid}/cmdline`, 'utf8').split('\0').filter(Boolean);
const environ = pid => readFileSync(`/proc/${pid}/environ`, 'utf8').split('\0').filter(Boolean);

// The direct children of pid that run the Node server.
function nodeChildren(pid) {
    const found = [];
    for (const entry of readdirSync('/proc')) {
        if (!/^\d+$/.test(entry)) continue;
        try {
            const stat = readFileSync(`/proc/${entry}/stat`, 'utf8');
            if (Number(stat.slice(stat.lastIndexOf(')') + 2).split(' ')[1]) === pid && cmdline(entry).includes(nodeServer))
                found.push(Number(entry));
        } catch {
            // gone meanwhile
        }
    }
    return found;
}

async function waitFor(what, check, ms = 15_000) {
    const until = Date.now() + ms;
    for (;;) {
        const value = await check();
        if (value) return value;
        if (Date.now() > until) assert.fail(`${what}: not within ${ms} ms`);
        await sleep(100);
    }
}
const theNode = () => waitFor('one Node child of the app', () => {
    const nodes = nodeChildren(appPid());
    return nodes.length === 1 && nodes[0];
});

// The addresses the process listens on, as "address:port", from /proc (IPv4 and IPv6).
function listening(pid) {
    const sockets = new Set();
    for (const fd of readdirSync(`/proc/${pid}/fd`)) {
        try {
            const target = readlinkSync(`/proc/${pid}/fd/${fd}`);
            if (target.startsWith('socket:[')) sockets.add(target.slice(8, -1));
        } catch {
            // closed meanwhile
        }
    }
    const result = [];
    for (const table of ['tcp', 'tcp6'])
        for (const line of readFileSync(`/proc/${pid}/net/${table}`, 'utf8').trim().split('\n').slice(1)) {
            const fields = line.trim().split(/\s+/);
            if (fields[3] !== '0A' || !sockets.has(fields[9])) continue; // 0A: LISTEN
            const [hex, portHex] = fields[1].split(':');
            const address = table === 'tcp' ? hex.match(/../g).reverse().map(b => parseInt(b, 16)).join('.') : hex;
            result.push(`${address}:${parseInt(portHex, 16)}`);
        }
    return result;
}

async function get(path, headers = {}) {
    const res = await fetch(base + path, { headers, redirect: 'manual' });
    return { status: res.status, headers: res.headers, text: await res.text() };
}
const health = async (path = '/health') => {
    const res = await get(path);
    return `${res.status} ${res.text}`;
};
const appLog = () => [join(data, `log-${port}`), ...files(logs)].map(f => readFileSync(f, 'utf8')).join('\n');
function files(dir) {
    return readdirSync(dir).flatMap(name => {
        const path = join(dir, name);
        return statSync(path).isDirectory() ? files(path) : [path];
    });
}

test('mode off: no Node, /health and /health?node=1 answer as before, the test route does not exist', async () => {
    app('start', OFF, 'fresh');
    const first = spawnSync(process.execPath, [join(root, 'tests/contract/first-admin.mjs')], {
        env: { ...process.env, BASE_URL: base }, encoding: 'utf8',
    });
    assert.equal(first.status, 0, first.stdout + first.stderr);
    await sleep(500);
    assert.deepEqual(nodeChildren(appPid()), []);
    assert.equal(await health(), '200 Healthy');
    assert.equal(await health('/health?node=1'), '200 Healthy');
    assert.equal((await get('/test/node-echo')).status, 404);
    assert.doesNotMatch(appLog(), /Node server/);
    app('stop');
});

test('mode not set: Node starts, as on is the default; a value other than on or off counts as on and is logged', async () => {
    app('start', DEFAULT);
    await theNode();
    assert.equal(await health('/health?node=1'), '200 Healthy');
    assert.equal(JSON.parse((await get('/test/node-echo')).text).server, 'node');
    assert.doesNotMatch(appLog(), /neither on nor off/);
    app('stop');

    app('start', { ITEMLOGISTICS_NODE_MODE: 'yes' });
    await theNode();
    assert.match(appLog(), /ITEMLOGISTICS_NODE_MODE is neither on nor off: the Node server runs, as by default/);
    app('stop');
});

test('mode on: Node starts clean, listens on loopback only and answers through the app', async () => {
    app('start', { ...ON, ...POISON });
    const node = await theNode();
    assert.deepEqual(cmdline(node), [nodeExe, '--disable-sigusr1', nodeServer, 'serve']);
    assert.deepEqual(environ(node).filter(v => /^NODE_/i.test(v)), []);
    assert.equal(await health(), '200 Healthy');
    assert.equal(await health('/health?node=1'), '200 Healthy');
    const addresses = listening(node);
    assert.ok(addresses.length > 0, 'Node listens somewhere');
    assert.deepEqual(addresses.filter(a => !a.startsWith('127.0.0.1:')), [], 'only on 127.0.0.1');

    // The client's internal and proxy headers are replaced or removed; the language is the one the app chose.
    const spoof = { 'X-Internal-Key': 'spoofed-key-spoofed-key-spoofed-key', 'X-Internal-Culture': 'xx',
        'X-Internal-User': '1', 'X-Forwarded-For': '10.9.8.7', 'X-Forwarded-Host': 'evil.test', Forwarded: 'for=10.9.8.7' };
    for (const [headers, culture] of [[{ 'Accept-Language': 'de' }, 'de'], [{ 'Accept-Language': 'en' }, 'en'],
        [{ 'Accept-Language': 'en', Cookie: '.AspNetCore.Culture=c%3Dde%7Cuic%3Dde' }, 'de']]) {
        const res = await get('/test/node-echo', { ...spoof, ...headers });
        assert.equal(res.status, 200, res.text);
        assert.deepEqual(JSON.parse(res.text),
            { server: 'node', culture, internal: ['x-internal-culture', 'x-internal-key'], proxy: [] });
        assert.deepEqual([...res.headers.keys()].filter(h => h.startsWith('x-internal-')), [], 'Node\'s internal header');
    }
    assert.equal((await get('/internal/health')).status, 404, 'Node\'s own routes are not forwarded');
});

test('Node killed: the app keeps answering, the deep check fails until Node is back', async () => {
    const first = await theNode();
    process.kill(first, 'SIGKILL');
    assert.equal(await health(), '200 Healthy');
    assert.equal(await health('/health?node=1'), '503 Node server unavailable');
    const fallback = await get('/test/node-echo');
    assert.equal(`${fallback.status} ${fallback.text}`, '200 dotnet', 'the .NET handler answers meanwhile');

    const second = await theNode();
    assert.notEqual(second, first);
    await waitFor('/health?node=1 healthy again', async () => (await health('/health?node=1')) === '200 Healthy');
    assert.equal(JSON.parse((await get('/test/node-echo')).text).server, 'node');
    assert.match(appLog(), /The Node server stopped, exit code 137/);
    assert.match(appLog(), /The Node server is started again in 1 s/);
});

test('app stopped: Node stops with it', async () => {
    const node = await theNode();
    app('stop'); // waits until the app and its children are gone, else kills them and says so
    assert.equal(alive(node), false);
    assert.match(appLog(), /"reason":"stdin closed"/);
    assert.match(appLog(), /The Node server stopped\n/);
});

test('app killed: Node stops when its stdin closes', async () => {
    app('start', ON);
    const node = await theNode();
    process.kill(appPid(), 'SIGKILL');
    await waitFor('Node gone after the app was killed', () => !alive(node), 6_000);
    app('stop');
});

test('the key: new at every start of Node, only on its stdin, never in a log', async () => {
    const keys = join(spyDir, 'keys.txt'); // not under logs, which appLog reads
    const spy = { SPY_NODE: nodeExe, SPY_KEYS: keys, ITEMLOGISTICS_NODE_EXE: join(root, 'tests/node-host/spy-node.sh') };
    app('start', { ...ON, ...spy });
    const read = () => (existsSync(keys) ? readFileSync(keys, 'utf8').trim().split('\n') : []);
    const node = await theNode();
    process.kill(node, 'SIGKILL');
    await theNode();
    await waitFor('/health?node=1 healthy again', async () => (await health('/health?node=1')) === '200 Healthy');
    const [one, two] = read();
    assert.equal(read().length, 2);
    assert.match(one, /^[0-9A-F]{64}$/);
    assert.notEqual(one, two);
    const now = await theNode();
    assert.ok(!cmdline(now).join(' ').includes(two) && !environ(now).join(' ').includes(two));
    app('stop');
    const log = appLog();
    assert.match(log, /The Node server is ready/);
    for (const key of [one, two]) {
        assert.ok(!log.includes(key), 'a key in the log');
        assert.ok(!log.includes(key.toLowerCase()), 'a key in the log');
    }
});

test('much on stderr before Node starts: the app reads it from the start and logs it as warnings', async () => {
    const noisy = { REAL_NODE: nodeExe, ITEMLOGISTICS_NODE_EXE: join(root, 'tests/node-host/noisy-node.sh') };
    app('start', { ...ON, ...noisy, APP_HEALTH: '/health' });
    // Unread, the 300 kB would fill the pipe: the shim would block and Node would never be ready.
    await waitFor('/health?node=1 healthy', async () => (await health('/health?node=1')) === '200 Healthy');
    assert.match(appLog(), /warn: InventoryStore\.App\.Node\.NodeServer\[0\]\n\s+Node: node-host stderr marker\n/);
    app('stop');
});

test('a hung Node: a forwarded GET gets the .NET answer after 15 s, not 100 s', async () => {
    const hung = { REAL_NODE: nodeExe, ITEMLOGISTICS_NODE_EXE: join(root, 'tests/node-host/hang-node.sh') };
    app('start', { ...ON, ...hung });
    const started = Date.now();
    const res = await get('/test/node-echo');
    const seconds = (Date.now() - started) / 1000;
    assert.equal(`${res.status} ${res.text}`, '200 dotnet');
    assert.ok(seconds >= 14 && seconds < 30, `answered after ${seconds} s`);
    assert.equal(await health('/health?node=1'), '200 Healthy', 'Node itself still answers');
    app('stop');
});

test('a missing Node: the app answers, the deep check says why', async () => {
    app('start', { ...ON, ITEMLOGISTICS_NODE_EXE: '/nonexistent/node', APP_HEALTH: '/health' });
    assert.equal(await health(), '200 Healthy');
    assert.equal(await health('/health?node=1'), '503 Node server unavailable');
    assert.equal(`${(await get('/test/node-echo')).text}`, 'dotnet');
    await waitFor('the reason in the log', () => /could not be started .*\/nonexistent\/node does not exist/.test(appLog()));
    assert.deepEqual(nodeChildren(appPid()), []);
    app('stop');
});

// The routes Node answers (NodeHostRules.Routes, #65 step 3c), with the paths ASP.NET matches loosely (case, a trailing
// slash, encoded characters) and query values it reads in its own way.
const MOVED = [
    '/i18n/de.js?v=x', '/i18n/en.js', '/I18N/de.js', '/i18n/de.js/', '/i18n/%64e.js', '/i18n/DE.js', '/i18n/xx.js',
    '/i18n/a%2Fb.js', '/language/de?returnUrl=%2FInventory%3Ftab%3Dx', '/language/en', '/LANGUAGE/de/',
    '/language/xx?returnUrl=%2FReports', '/language/de?returnUrl=%2F%2Fevil.test', '/language/a%2Fb?returnUrl=/x',
    '/language/%C3?returnUrl=/x', '/language/de?returnUrl=/X%20Y', '/language/de?ReturnUrl=/a&RETURNURL=/b',
    '/language/de?returnUrl=%C3%28', '/language/de?returnUrl=/a%E2%82%AC', '/language/de?returnUrl=&returnUrl=/x',
    '/language/de?returnUrl=/%5Cevil', '/language/de?return%55rl=/a+b%2Bc', '/language/de?returnUrl=/x%ZZ',
    '/manifest.webmanifest', '/terminal.webmanifest', '/Manifest.WebManifest/',
];
const MARK = 'x-node-host-served'; // set by mark-node.sh on everything Node answers

// Every moved request as anonymous (en, de, the culture cookie) and as a signed-in admin and viewer (de): status, the
// header names and values a browser acts on, and the body as bytes.
async function movedAnswers() {
    const jars = { admin: await signIn(base, USERS.admin.username), viewer: await signIn(base, USERS.viewer.username) };
    const who = [['anonymous', { 'Accept-Language': 'en' }], ['anonymous', { 'Accept-Language': 'de' }],
        ['anonymous', { 'Accept-Language': 'en', Cookie: '.AspNetCore.Culture=c%3Dde%7Cuic%3Dde' }],
        ['admin', { 'Accept-Language': 'de' }], ['viewer', { 'Accept-Language': 'de' }]];
    const answers = {};
    for (const path of MOVED)
        for (const [identity, headers] of who) {
            const cookie = jars[identity] ? { Cookie: jars[identity].header } : {};
            const res = await fetch(base + path, { headers: { ...headers, ...cookie }, redirect: 'manual' });
            const pick = n => res.headers.get(n);
            answers[`${path} ${identity} ${JSON.stringify(headers)}`] = {
                status: res.status, served: pick(MARK), contentType: pick('content-type'), length: pick('content-length'),
                cacheControl: pick('cache-control'), vary: pick('vary'), location: pick('location'),
                setCookie: res.headers.getSetCookie(), body: Buffer.from(await res.arrayBuffer()).toString('base64'),
                names: [...res.headers.keys()].filter(n => n !== 'date' && !n.startsWith('x-node-host-')).sort(),
            };
        }
    return answers;
}

test('the moved routes: from .NET while Node is missing, from Node when it is ready, the same bytes', async () => {
    const seed = spawnSync(process.execPath, [join(root, 'tests/contract/seed-contract.mjs'), join(data, port)], { encoding: 'utf8' });
    assert.equal(seed.status, 0, seed.stdout + seed.stderr); // the users of every role

    app('start', { ...ON, ITEMLOGISTICS_NODE_EXE: '/nonexistent/node', APP_HEALTH: '/health' });
    const dotnet = await movedAnswers();
    assert.deepEqual(Object.values(dotnet).filter(a => a.served !== null), [], 'Node is not there');
    assert.deepEqual([...new Set(Object.values(dotnet).map(a => a.status))].sort(), [200, 302, 404]);
    const terminal = who => JSON.parse(Buffer.from(dotnet[`/manifest.webmanifest ${who} {"Accept-Language":"de"}`].body,
        'base64').toString()).shortcuts.some(s => s.url === '/Terminal');
    assert.deepEqual([terminal('anonymous'), terminal('admin'), terminal('viewer')], [true, true, false]);
    app('stop');

    app('start', { ...ON, REAL_NODE: nodeExe, ITEMLOGISTICS_NODE_EXE: join(root, 'tests/node-host/mark-node.sh') });
    const node = await movedAnswers();
    assert.deepEqual(Object.entries(node).filter(([, a]) => a.served !== 'node').map(([k]) => k), [], 'answered by Node');
    for (const key of Object.keys(dotnet)) assert.deepEqual({ ...node[key], served: null }, dotnet[key], key);

    // The pages link /i18n/de.js?v=<version>, computed by .NET from its own copy of the texts; what Node serves under
    // that address must have that version (the first 12 hex characters of the SHA-256 of the JSON), or a browser would
    // keep an old file for a year.
    const page = await get('/Auth/Login', { 'Accept-Language': 'de' });
    const version = page.text.match(/src="\/i18n\/de\.js\?v=([0-9a-f]{12})"/)?.[1];
    assert.ok(version, 'the login page links the German texts');
    const script = await get(`/i18n/de.js?v=${version}`);
    assert.equal(script.headers.get(MARK), 'node');
    const json = script.text.slice('window.I18N = '.length, -1);
    assert.equal(createHash('sha256').update(json).digest('hex').slice(0, 12), version);
    assert.match(appLog(), new RegExp(`"msg":"texts loaded".*"version_de":"${version}"`));

    // A client cannot pass roles on: a Viewer would lose the Terminal shortcut.
    const spoofed = await get('/manifest.webmanifest', { 'X-Internal-Roles': 'Viewer' });
    assert.equal(spoofed.headers.get(MARK), 'node');
    assert.ok(JSON.parse(spoofed.text).shortcuts.some(s => s.url === '/Terminal'), 'not signed in: the Terminal is there');
    app('stop');
});
