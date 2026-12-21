// The app with the Node server beside it (#65 step 3), as processes: the real app started by tests/e2e/app.sh, Node
// from ITEMLOGISTICS_NODE_EXE and ITEMLOGISTICS_NODE_SERVER (the bundle, see run.sh). Linux only: it reads /proc.
// The tests run in order and share one database: the first one creates the admin, so no request is sent to setup.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { request } from 'node:http';
import { connect } from 'node:net';
import { DatabaseSync } from 'node:sqlite';
import { afToken, Jar, send } from '../contract/lib/http.mjs';
import { sendWithToken, signIn } from '../contract/lib/identities.mjs';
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

test('Node starts clean, listens on loopback only and answers through the app', async () => {
    app('start', { ITEMLOGISTICS_NODE_MODE: undefined, ...POISON }, 'fresh');
    const first = spawnSync(process.execPath, [join(root, 'tests/contract/first-admin.mjs')], {
        env: { ...process.env, BASE_URL: base }, encoding: 'utf8',
    });
    assert.equal(first.status, 0, first.stdout + first.stderr);
    const node = await theNode();
    // The notifications trust the system's CAs, as HttpClient (#65 step 6; the proxy variables are read in
    // lib/outbound/proxy.ts); app.sh sets the loopback guard, which passes the app. The pages' ?v= from its wwwroot (8d).
    const flags = ['--disable-sigusr1', '--use-system-ca'], wwwroot = join(root, 'src/InventoryStore.App/wwwroot');
    assert.deepEqual(cmdline(node), [nodeExe, ...flags, nodeServer, 'serve', '--db', join(data, port, 'inventory-dev.db'), '--wwwroot', wwwroot]);
    assert.deepEqual(environ(node).filter(v => /^NODE_/i.test(v)), []);
    assert.ok(environ(node).includes('ITEMLOGISTICS_NODE_OUTBOUND=loopback'));
    // libuv's pool of 8: a lookup's DNS that hangs leaves room for the notification sender's (#65 step 7f)
    assert.ok(environ(node).includes('UV_THREADPOOL_SIZE=8'), 'UV_THREADPOOL_SIZE=8 arrives');
    assert.equal(await health(), '200 Healthy');
    assert.equal(await health('/health?node=1'), '200 Healthy');
    const addresses = listening(node);
    assert.ok(addresses.length > 0, 'Node listens somewhere');
    assert.deepEqual(addresses.filter(a => !a.startsWith('127.0.0.1:')), [], 'only on 127.0.0.1');

    // The client's internal and proxy headers (the shell context too) are replaced or removed; the language is the app's.
    const spoof = { 'X-Internal-Key': 'spoofed-key-spoofed-key-spoofed-key', 'X-Internal-Culture': 'xx', 'X-Internal-User': '1',
        'X-Internal-Shell': 'eyJ2IjoxfQ', 'X-Forwarded-For': '10.9.8.7', 'X-Forwarded-Host': 'evil.test', Forwarded: 'for=10.9.8.7' };
    for (const [headers, culture] of [[{ 'Accept-Language': 'de' }, 'de'], [{ 'Accept-Language': 'en' }, 'en'],
        [{ 'Accept-Language': 'en', Cookie: '.AspNetCore.Culture=c%3Dde%7Cuic%3Dde' }, 'de']]) {
        const res = await get('/test/node-echo', { ...spoof, ...headers });
        assert.equal(res.status, 200, res.text);
        // execArgv: the flags reached the Node the app started, and this Node took them (a flag it did not know would
        // have stopped it)
        assert.deepEqual(JSON.parse(res.text),
            { server: 'node', culture, internal: ['x-internal-culture', 'x-internal-key'], proxy: [], execArgv: flags });
        assert.deepEqual([...res.headers.keys()].filter(h => h.startsWith('x-internal-')), [], 'Node\'s internal header');
    }
    assert.equal((await get('/internal/health')).status, 404, 'Node\'s own routes are not forwarded');
    // .NET logs no forwarded URL (Yarp at Warning, #65 step 7d): the query strings of later routes carry barcodes and names
    const marker = `query-marker-${process.pid}`;
    assert.equal((await get(`/i18n/de.js?v=${marker}`)).status, 200);
    await sleep(1_000);
    assert.ok(!appLog().includes(marker), 'a forwarded query string in .NET\'s log');
    assert.doesNotMatch(appLog(), /no longer read/);
});

// The routes Node answers have no .NET handler since #65 step 3g, only a stand-in that answers this while Node cannot.
const UNAVAILABLE = ['/test/node-echo', '/i18n/de.js?v=x', '/language/de?returnUrl=/Inventory', '/manifest.webmanifest',
    '/terminal.webmanifest'];
async function unavailable() {
    const answers = await Promise.all(UNAVAILABLE.map(path => get(path)));
    return answers.map(a => `${a.status} ${a.text.slice(0, 40)} ${a.headers.get('cache-control')}`);
}
const DOWN = UNAVAILABLE.map(() => '503 Node server unavailable no-store');
// Node writes the frame of the pages since #65 step 8d: without it they answer the 503 at once, but the error page.
async function withoutNode(started = Date.now()) {
    const [login, error] = [await get('/Auth/Login', { 'Accept-Language': 'de' }), await get('/Error', { 'Accept-Language': 'de' })];
    assert.equal(`${login.status} ${login.text} ${login.headers.get('cache-control')} ${login.headers.get('content-type')}`, `${DOWN[0]} text/plain; charset=utf-8`);
    assert.match(`${error.status} ${error.text}`, /^200 <!DOCTYPE html>\n<html lang="de">\n<head>.*<title>Fehler - Inventory Store<\/title>.*<main class="container-fluid">/s);
    assert.ok(Date.now() - started < 4_000 && (await get('/css/site.css')).status === 200, 'in time, and a static file');
}

test('Node killed: the moved routes answer 503 until Node is back, the rest of the app keeps answering', async () => {
    const first = await theNode();
    for (const path of ['/Auth/Login', '/Error']) await get(path, { 'Accept-Language': 'de' }); // warm: Node is back in 1 s
    process.kill(first, 'SIGKILL');
    await withoutNode();
    assert.deepEqual(await unavailable(), DOWN, 'never cached: /i18n/ is cached for a year when it works');
    assert.equal(await health(), '200 Healthy');
    assert.equal(await health('/health?node=1'), '503 Node server unavailable');

    const second = await theNode();
    assert.notEqual(second, first);
    await waitFor('/health?node=1 healthy again', async () => (await health('/health?node=1')) === '200 Healthy');
    assert.equal(JSON.parse((await get('/test/node-echo')).text).server, 'node');
    assert.equal((await get('/manifest.webmanifest')).status, 200);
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
    app('start');
    const node = await theNode();
    process.kill(appPid(), 'SIGKILL');
    await waitFor('Node gone after the app was killed', () => !alive(node), 6_000);
    app('stop');
});

test('the key: new at every start of Node, only on its stdin, never in a log', async () => {
    const keys = join(spyDir, 'keys.txt'); // not under logs, which appLog reads
    const spy = { SPY_NODE: nodeExe, SPY_KEYS: keys, ITEMLOGISTICS_NODE_EXE: join(root, 'tests/node-host/spy-node.sh') };
    app('start', spy);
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
    app('start', { ...noisy, APP_HEALTH: '/health' });
    // Unread, the 300 kB would fill the pipe: the shim would block and Node would never be ready.
    await waitFor('/health?node=1 healthy', async () => (await health('/health?node=1')) === '200 Healthy');
    assert.match(appLog(), /warn: InventoryStore\.App\.Node\.NodeServer\[0\]\n\s+Node: node-host stderr marker\n/);
    app('stop');
});

test('ITEMLOGISTICS_NODE_MODE is no longer read (#65 step 3g): with off, Node starts too, and the log says so', async () => {
    app('start', { ITEMLOGISTICS_NODE_MODE: 'off' });
    await theNode();
    assert.equal(await health('/health?node=1'), '200 Healthy');
    assert.equal(JSON.parse((await get('/test/node-echo')).text).server, 'node');
    assert.match(appLog(), /ITEMLOGISTICS_NODE_MODE is no longer read: the Node server always runs/);
    app('stop');
});

test('a hung Node: a forwarded GET gets the 503 after 15 s, not 100 s', async () => {
    const hung = { REAL_NODE: nodeExe, ITEMLOGISTICS_NODE_EXE: join(root, 'tests/node-host/hang-node.sh') };
    app('start', hung);
    const started = Date.now();
    const res = await get('/test/node-echo');
    const seconds = (Date.now() - started) / 1000;
    assert.equal(`${res.status} ${res.text} ${res.headers.get('cache-control')}`, DOWN[0]);
    assert.ok(seconds >= 14 && seconds < 30, `answered after ${seconds} s`);
    assert.equal(await health('/health?node=1'), '200 Healthy', 'Node itself still answers');
    app('stop');
});

// Node sets up the database before the start (#65 step 4): without it the app cannot know its tables are right.
test('a missing Node: the app does not start, and the log says why', () => {
    const run = spawnSync(appSh, ['start', root, port], {
        env: { ...process.env, COZART_LOG_DIR: logs, ITEMLOGISTICS_NODE_EXE: '/nonexistent/node', APP_HEALTH: '/health' },
        encoding: 'utf8',
    });
    assert.notEqual(run.status, 0, run.stdout);
    assert.match(run.stderr, /app\.sh: the app ended/);
    assert.match(appLog(), /The database could not be set up, so the app does not start: \/nonexistent\/node could not be started/);
    assert.ok(!existsSync(join(data, `pid-${port}`)));
});

// A Node that dies while the app runs: see 'Node killed' above. One that is there at the start and gone later (removed
// by an update, say) gives what a missing Node gave before #65 step 4: the moved routes answer 503, the rest answers.
test('Node gone after the start: the moved routes answer 503, the rest of the app answers, the deep check and the log say why', async () => {
    const gone = join(spyDir, 'gone-node.sh');
    writeFileSync(gone, `#!/bin/sh\n[ "$3" = migrate ] && exec "${nodeExe}" "$@"\necho 'node-host: gone' >&2\nexit 127\n`, { mode: 0o755 });
    app('start', { ITEMLOGISTICS_NODE_EXE: gone, APP_HEALTH: '/health' });
    assert.equal(await health(), '200 Healthy');
    assert.equal(await health('/health?node=1'), '503 Node server unavailable');
    assert.deepEqual(await unavailable(), DOWN);
    await withoutNode();
    await waitFor('the reason in the log', () => /node-host: gone/.test(appLog()));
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
const RECORDED = join(root, 'tests/node-host/moved.json');
const sha256 = data => createHash('sha256').update(data).digest('hex');

// The version of the German texts the pages link (/i18n/de.js?v=<version>), computed by .NET from its own copy of the
// texts (English links no file), read from the Terminal (Admin, Manager, Staff), whose head .NET writes still (8d).
async function germanVersion(jar) {
    const page = await get('/Terminal', { 'Accept-Language': 'de', Cookie: jar.header });
    const version = page.text.match(/src="\/i18n\/de\.js\?v=([0-9a-f]{12})"/)?.[1];
    assert.ok(version, 'the Terminal links the German texts');
    return version;
}

// Every moved request as anonymous (en, de, the culture cookie) and as a signed-in admin and viewer (de): status, the
// header names and values a browser acts on, and the SHA-256 of the body. The German translation file changes with
// every text, so it is kept as <texts de> when it has the version the pages link (the first 12 hex characters of the
// SHA-256 of the JSON): with another version a browser would keep an old file for a year.
async function movedAnswers() {
    const jars = { admin: await signIn(base, USERS.admin.username), viewer: await signIn(base, USERS.viewer.username) };
    const version = await germanVersion(jars.admin);
    const who = [['anonymous', { 'Accept-Language': 'en' }], ['anonymous', { 'Accept-Language': 'de' }],
        ['anonymous', { 'Accept-Language': 'en', Cookie: '.AspNetCore.Culture=c%3Dde%7Cuic%3Dde' }],
        ['admin', { 'Accept-Language': 'de' }], ['viewer', { 'Accept-Language': 'de' }]];
    const answers = {};
    for (const path of MOVED)
        for (const [identity, headers] of who) {
            const cookie = jars[identity] ? { Cookie: jars[identity].header } : {};
            const res = await fetch(base + path, { headers: { ...headers, ...cookie }, redirect: 'manual' });
            const pick = n => res.headers.get(n);
            const bytes = Buffer.from(await res.arrayBuffer());
            const texts = res.status === 200 && pick('content-type')?.startsWith('text/javascript')
                && sha256(bytes.toString().match(/^window\.I18N = (\{.*\});$/s)?.[1] ?? '').slice(0, 12) === version;
            answers[`${path} ${identity} ${JSON.stringify(headers)}`] = {
                status: res.status, served: pick(MARK), contentType: pick('content-type'),
                length: texts ? '<texts>' : pick('content-length'),
                cacheControl: pick('cache-control'), vary: pick('vary'), location: pick('location'),
                setCookie: res.headers.getSetCookie(),
                body: texts ? 'window.I18N = <texts de>;' : sha256(bytes),
                names: [...res.headers.keys()].filter(n => n !== 'date' && !n.startsWith('x-node-host-')).sort(),
            };
        }
    return answers;
}

// moved.json was recorded from the .NET handlers before #65 step 3g deleted them (Node gave the same bytes then).
// RECORD_MOVED=1 tests/node-host/run.sh records it again, from Node: needed only when a text of a manifest changes.
test('the moved routes: Node gives the answers recorded from the .NET handlers (moved.json)', async () => {
    const seed = spawnSync(process.execPath, [join(root, 'tests/contract/seed-contract.mjs'), join(data, port)], { encoding: 'utf8' });
    assert.equal(seed.status, 0, seed.stdout + seed.stderr); // the users of every role

    app('start', { REAL_NODE: nodeExe, ITEMLOGISTICS_NODE_EXE: join(root, 'tests/node-host/mark-node.sh') });
    const answers = await movedAnswers();
    assert.deepEqual(Object.entries(answers).filter(([, a]) => a.served !== 'node').map(([k]) => k), [], 'answered by Node');
    for (const answer of Object.values(answers)) delete answer.served;
    assert.deepEqual([...new Set(Object.values(answers).map(a => a.status))].sort(), [200, 302, 404]);
    const terminal = who => answers[`/manifest.webmanifest ${who} {"Accept-Language":"de"}`].body;
    assert.equal(terminal('anonymous'), terminal('admin'));
    assert.notEqual(terminal('admin'), terminal('viewer'), 'a Viewer has no Terminal shortcut');
    if (process.env.RECORD_MOVED)
        writeFileSync(RECORDED, `{\n${Object.entries(answers).map(([k, v]) => `${JSON.stringify(k)}: ${JSON.stringify(v)}`).join(',\n')}\n}\n`);
    const recorded = JSON.parse(readFileSync(RECORDED, 'utf8'));
    assert.deepEqual(Object.keys(answers), Object.keys(recorded));
    for (const key of Object.keys(recorded)) assert.deepEqual(answers[key], recorded[key], key);
    assert.ok(Object.values(answers).some(a => a.body === 'window.I18N = <texts de>;'), 'the German texts');
    assert.match(appLog(), new RegExp(`"msg":"texts loaded".*"version_de":"${await germanVersion(await signIn(base, USERS.admin.username))}"`));

    // A client cannot pass roles on: a Viewer would lose the Terminal shortcut.
    const spoofed = await get('/manifest.webmanifest', { 'X-Internal-Roles': 'Viewer' });
    assert.equal(spoofed.headers.get(MARK), 'node');
    assert.ok(JSON.parse(spoofed.text).shortcuts.some(s => s.url === '/Terminal'), 'not signed in: the Terminal is there');
    app('stop');
});

// While Node does not answer the sign-in check (#65 step 5c) nobody is signed out: what needs a sign-in answers 503 with
// Retry-After once NodeSessions gives up (3 s), no cookie is touched, and the same cookie counts again when Node answers.
test('a hung Node: a signed-in page, API call and sign-out get 503 with Retry-After, not a sign-out', async () => {
    const flag = join(spyDir, 'hang-check');
    app('start', { REAL_NODE: nodeExe, ITEMLOGISTICS_NODE_EXE: join(root, 'tests/node-host/hang-node.sh'), HANG_CHECK: flag });
    const jar = await signIn(base, USERS.admin.username);
    assert.match(jar.header, /(^|; )inv_session=[A-Za-z0-9_-]{43}(;|$)/);
    const asAdmin = path => get(path, { Cookie: jar.header, 'Accept-Language': 'en' });
    assert.equal((await asAdmin('/Inventory')).status, 200);

    writeFileSync(flag, '');
    // The sign-out's token is not what matters: without an answer from Node nothing is signed in to check it against
    const signOut = () => fetch(base + '/Auth/Logout', { method: 'POST', redirect: 'manual', body: new URLSearchParams({ __RequestVerificationToken: 'x' }),
        headers: { Cookie: jar.header, 'Accept-Language': 'en' } }).then(async r => ({ status: r.status, headers: r.headers, text: await r.text() }));
    for (const path of ['/Inventory', '/api/inventory/status', 'POST /Auth/Logout']) {
        const started = Date.now();
        const res = path.startsWith('POST') ? await signOut() : await asAdmin(path);
        const seconds = (Date.now() - started) / 1000;
        assert.equal(`${res.status} ${res.text}`, '503 Signing in is not possible just now. Try again in a minute.', path);
        assert.equal(res.headers.get('retry-after'), '5', path);
        assert.equal(res.headers.get('cache-control'), 'no-store', path);
        assert.deepEqual(res.headers.getSetCookie(), [], `${path}: no cookie is set or deleted`);
        assert.ok(seconds >= 2.5 && seconds < 10, `${path} answered after ${seconds} s`);
    }
    assert.equal((await get('/Auth/Login')).status, 200, 'what needs no sign-in still answers');

    rmSync(flag);
    assert.equal((await asAdmin('/Inventory')).status, 200, 'still signed in once Node answers');
    app('stop');
});

// While Node takes the notification and mail routes and never answers (#65 step 6c): the Test buttons of ntfy and
// webhooks and the webhook endpoints (step 6d) get the 503 of a forwarded route (after 15 s), the test mail says
// Mailjet cannot be reached, the forgot-password link still shows (Node reads the mail settings itself since step 8h)
// but its page sends back to the sign-in (EmailSender waits 3 s for /internal/mail/ready), and a stock change still
// saves and queues its messages, which wait in the database until Node sends them.
test('a hung Node: the notification tests get 503, the test mail cannot reach Mailjet, a stock change still queues', async () => {
    const flag = join(spyDir, 'hang-notify');
    app('start', { REAL_NODE: nodeExe, ITEMLOGISTICS_NODE_EXE: join(root, 'tests/node-host/hang-node.sh'), HANG_NOTIFY: flag });
    const db = new DatabaseSync(join(data, port, 'inventory-dev.db'), { timeout: 5000 });
    const sql = (text, ...values) => db.prepare(text).all(...values);
    try {
        for (const [key, value] of [['module.email.enabled', 'true'], ['module.email.mailjetApiKey', 'node-host-key'],
            ['module.email.mailjetSecretKey', 'node-host-secret'], ['module.email.fromAddress', 'inventory@example.test'],
            ['module.webhooks.enabled', 'true'], ['ntfy.notify.lowstock', 'true']]) {
            sql('DELETE FROM AppSettings WHERE Key = ?', key);
            sql("INSERT INTO AppSettings (Key, Value, UpdatedAt) VALUES (?, ?, '2026-01-01 00:00:00')", key, value);
        }
        const jar = await signIn(base, USERS.admin.username);
        const as = (request, owner = '/Settings') => sendWithToken(base, jar, {}, { owner, ...request });
        const hook = await as({ method: 'POST', path: '/api/webhooks', json: { url: 'http://127.0.0.1:9/hook', events: 'all' } });
        assert.equal(hook.status, 200, hook.text);
        const id = JSON.parse(hook.text).id;
        assert.match((await get('/Auth/Login')).text, /\/Auth\/ForgotPassword/, 'the link shows while Node answers');

        const endpoints = () => sql('SELECT Id FROM WebhookEndpoints ORDER BY Id').map(r => r.Id);
        const hooksBefore = endpoints();
        // The body as Kestrel framed it (step 6d): none skips the JSON check (400), an empty chunked one does not (415);
        // more than Kestrel's 30 MB is refused while it is forwarded: 413, as the body binding answered, not the 503; so is a
        // chunked body Kestrel cannot read (a chunk size that is no number): 400, empty
        const token = afToken((await send(base, { path: '/Settings', jar })).text);
        const raw = (headers, body) => new Promise((resolve, reject) => {
            const req = request(`${base}/api/webhooks`, { method: 'POST', headers: { Cookie: jar.header, RequestVerificationToken: token, ...headers } },
                res => resolve(res.statusCode) || res.resume());
            req.on('error', reject);
            req.end(body);
        });
        assert.equal((await as({ method: 'POST', path: '/api/webhooks' })).status, 400, 'no body');
        assert.equal(await raw({ 'Transfer-Encoding': 'chunked' }, ''), 415, 'an empty chunked body');
        assert.equal(await raw({ 'Content-Type': 'application/json', 'Content-Length': 31_000_000 }, '{'), 413, 'too large');
        const framed = await new Promise((resolve, reject) => {
            const socket = connect(Number(port), '127.0.0.1', () => socket.write(`POST /api/webhooks HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\n`
                + `Cookie: ${jar.header}\r\nRequestVerificationToken: ${token}\r\nContent-Type: application/json\r\n`
                + 'Transfer-Encoding: chunked\r\nConnection: close\r\n\r\nzz\r\n{}\r\n0\r\n\r\n'));
            let text = '';
            socket.on('data', chunk => { text += chunk; }).on('end', () => resolve(text)).on('error', reject);
        });
        assert.match(framed, /^HTTP\/1\.1 400 /, 'badly framed');
        assert.match(framed, /\r\nContent-Length: 0\r\n/i, 'empty');
        assert.deepEqual(endpoints(), hooksBefore, 'nothing created');
        writeFileSync(flag, '');
        // At once: each waits the 15 s of a Node that does not answer
        const hung = [{ method: 'POST', path: '/api/ntfy/test' }, { method: 'POST', path: `/api/webhooks/${id}/test` },
            { method: 'GET', path: '/api/webhooks' }, { method: 'POST', path: '/api/webhooks', json: { url: 'http://127.0.0.1:9/other' } },
            { method: 'POST', path: `/api/webhooks/${id}/delete` }];
        await Promise.all(hung.map(async request => {
            const started = Date.now();
            const res = await as(request);
            const seconds = (Date.now() - started) / 1000;
            assert.equal(`${res.status} ${res.text}`, '503 Node server unavailable', `${request.method} ${request.path}`);
            assert.ok(seconds >= 14 && seconds < 30, `${request.method} ${request.path} answered after ${seconds} s`);
        }));
        assert.deepEqual(endpoints(), hooksBefore, 'nothing created or deleted');
        let started = Date.now();
        const mail = await as({ method: 'POST', path: '/Settings?handler=SendTestEmail', form: { testAddress: 'admin@example.test' } });
        assert.equal(mail.status, 302);
        assert.match(decodeURIComponent(mail.headers.get('location').replace(/\+/g, ' ')), /error=Could not reach Mailjet: Node server unavailable/);
        assert.ok((Date.now() - started) / 1000 < 25, 'the test mail waits at most 20 s');
        started = Date.now();
        assert.match((await get('/Auth/Login')).text, /\/Auth\/ForgotPassword/, 'the link shows: Node decides in process');
        const forgot = await get('/Auth/ForgotPassword');
        assert.equal(`${forgot.status} ${forgot.headers.get('location')}`, '302 /Auth/Login', 'GET');
        const post = await sendWithToken(base, new Jar(), {}, { method: 'POST', path: '/Auth/ForgotPassword', owner: '/Auth/Login',
            form: { 'Input.UsernameOrEmail': USERS.admin.username } });
        assert.equal(`${post.status} ${post.headers.get('location')}`, '302 /Auth/Login', 'POST');
        assert.ok((Date.now() - started) / 1000 < 15, 'each within the 3 s of /internal/mail/ready');

        sql(`INSERT INTO InventoryItems (Name, Quantity, MinimumQuantity, LocationRequired, IsPublic, IsMetadataMatched, CreatedAt,
            UpdatedAt, CreatedByUserId, ItemType) VALUES ('node-host glue', 5, 4, 0, 0, 0, '2026-01-01 00:00:00',
            '2026-01-01 00:00:00', 1, 0)`);
        const item = sql("SELECT Id FROM InventoryItems WHERE Name = 'node-host glue'")[0].Id;
        const before = sql('SELECT coalesce(max(Id), 0) AS id FROM Notifications')[0].id;
        const consume = await as({ method: 'POST', path: '/api/inventory/consume', json: { itemId: item, quantity: 2 } }, '/');
        assert.equal(consume.status, 200, consume.text);
        assert.equal(sql('SELECT Quantity FROM InventoryItems WHERE Id = ?', item)[0].Quantity, 3, 'the change is saved');
        assert.deepEqual(sql('SELECT Kind, Name FROM Notifications WHERE Id > ? ORDER BY Id', before).map(r => `${r.Kind} ${r.Name}`),
            ['event item.consumed', 'notice lowstock', 'event item.lowstock'], 'and its messages are queued with it');
    } finally {
        db.close();
        rmSync(flag, { force: true });
        app('stop');
    }
});
