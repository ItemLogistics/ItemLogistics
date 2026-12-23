// The upload of a route and the reload header (#65 step 11), as processes: the app on a fresh database of its own, run by
// run.sh after the other files; Linux only. The entries of the table with an upload are the backup and the restore; the limits
// are tried on a throw-away one (ITEMLOGISTICS_TEST_ROUTES, read in Development only) and Node answers it from upload-route.mjs.
//   - a body of 40 MB, over the usual limit of 30,000,000 bytes, passes only with the handler and a role of the upload,
//     and not over its maxBody; for everybody else it is 413 with no body
//   - an answer that comes after 20 s, over the usual 15 s, arrives only there; otherwise it is the 503 of the stand-in
//   - X-Internal-Reload with "timezone, tunnels": the app shows the stored zone at once, and a running tunnel is stopped
//     when the answer arrives; the header never reaches the visitor
//   - "updates", from the real Settings page: the notice about a newer version goes at once when the update check is switched
//     off. The app asks a stand-in for GitHub on 127.0.0.1 (its https proxy, with a test CA only this app trusts)
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer, request } from 'node:http';
import { createServer as createNetServer } from 'node:net';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { TLSSocket, createSecureContext } from 'node:tls';
import { afToken, send } from '../contract/lib/http.mjs';
import { signIn } from '../contract/lib/identities.mjs';
import { USERS } from '../contract/lib/fixtures.mjs';
import { makeCa } from '../contract/lib/upstream.mjs';

const root = new URL('../..', import.meta.url).pathname.replace(/\/$/, '');
const port = process.env.PORT ?? '7155';
const base = `http://127.0.0.1:${port}`;
const data = join(root, 'tests/e2e/.data', port);
const MB = 1024 * 1024;
const ROUTES = JSON.stringify([
    { method: 'POST', pattern: '/test/node-upload', roles: '*', handlers: ['Take', 'Other'], upload: { handler: 'Take', roles: 'Admin,Staff', maxBody: 50 * MB } },
]);

function run(file, args, env = {}) {
    const done = spawnSync(file, args, { env: { ...process.env, ...env }, encoding: 'utf8' });
    assert.equal(done.status, 0, `${file} ${args.join(' ')}: ${done.stdout}${done.stderr}`);
}
const app = (command, env = {}, ...rest) => run(join(root, 'tests/e2e/app.sh'), [command, ...(command === 'start' ? [root, port, ...rest] : [port])], env);
const contract = (script, ...args) => run(process.execPath, [join(root, 'tests/contract', script), ...args], { BASE_URL: base });

// The stand-in for GitHub: a proxy that takes CONNECT to its API only and names a release newer than the app
const RELEASE = '99.1231.2359-rc';
let github;
async function startGithub() {
    const { ca, cert, key } = makeCa(join(data, 'github-ca'), ['api.github.com']);
    const secureContext = createSecureContext({ cert: readFileSync(cert), key: readFileSync(key) }), sockets = new Set();
    const web = createServer((req, res) => res.end(JSON.stringify({ tag_name: `v${RELEASE}`, html_url: 'https://example.invalid/release', body: '' })));
    github = createNetServer(socket => {
        sockets.add(socket.on('error', () => {}).on('close', () => sockets.delete(socket)));
        socket.once('data', head => {
            if (!head.toString().startsWith('CONNECT api.github.com:443 ')) return socket.destroy();
            socket.write('HTTP/1.1 200 Connection established\r\n\r\n');
            web.emit('connection', new TLSSocket(socket, { isServer: true, secureContext }).on('error', () => socket.destroy()));
        });
    });
    github.stop = () => { github.close(); for (const socket of sockets) socket.destroy(); };
    await new Promise(done => github.listen(0, '127.0.0.1', done));
    return { APP_HTTPS_PROXY: `http://127.0.0.1:${github.address().port}`, APP_CA_FILE: ca, AppVersion: '26.1201.0000' };
}

const who = {};
test.before(async () => {
    app('start', {}, 'fresh');
    contract('first-admin.mjs');
    app('stop');
    contract('seed-contract.mjs', data);
    // A stand-in for cloudflared: names an address and stays
    mkdirSync(join(data, 'tools'), { recursive: true });
    writeFileSync(join(data, 'tools/cloudflared'), '#!/bin/sh\necho "https://demo-test.trycloudflare.com" >&2\nexec sleep 300\n', { mode: 0o755 });
    app('start', {
        REAL_NODE: process.env.ITEMLOGISTICS_NODE_EXE, ITEMLOGISTICS_NODE_EXE: join(root, 'tests/node-host/upload-node.sh'),
        ITEMLOGISTICS_TEST_ROUTES: ROUTES, ...await startGithub(),
    });
    for (const role of ['admin', 'manager', 'staff']) {
        const jar = await signIn(base, USERS[role].username);
        const token = afToken((await send(base, { path: '/', jar })).text);
        assert.ok(token, `${role}: no token on the dashboard`);
        who[role] = { jar, headers: { Cookie: jar.header, RequestVerificationToken: token, 'Accept-Language': 'en' } };
    }
});
test.after(() => { app('stop'); github?.stop(); });

// One POST of so many bytes. With declared, a refused one: the length in the header only and one byte sent, as the app
// answers from the header and closes, which would break off a body still on its way (EPIPE); on a connection of its own.
function post(role, query, bytes = 0, declared = undefined) {
    return new Promise((resolve, reject) => {
        const started = Date.now();
        const req = request(`${base}/test/node-upload${query}`, {
            method: 'POST', headers: { ...who[role].headers, 'Content-Type': 'application/octet-stream', 'Content-Length': declared ?? bytes },
            ...(declared ? { agent: false } : {}),
        }, res => {
            const chunks = [];
            res.on('data', chunk => chunks.push(chunk));
            res.on('error', reject);
            res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text: Buffer.concat(chunks).toString(), ms: Date.now() - started }));
        });
        req.on('error', reject);
        req.end(Buffer.alloc(bytes, 'u'));
    });
}
const said = ({ status, text }) => `${status} ${text}`;

test('a large body passes only with the handler and a role of the upload', async () => {
    const large = 40 * MB;
    assert.equal(said(await post('admin', '?handler=Take', large)), `200 ${large}`);
    assert.equal(said(await post('staff', '?handler=take', large)), `200 ${large}`, 'the second role, the name in another case');
    for (const [role, query] of [['manager', '?handler=Take'], ['admin', '?handler=Other'], ['admin', ''], ['admin', '?handler=Other&handler=Take']])
        assert.equal(said(await post(role, query, 1, large)), '413 ', `${role} ${query}`);
    assert.equal(said(await post('admin', '?handler=Take', 1, 51 * MB)), '413 ', 'over its maxBody');
    assert.equal(said(await post('manager', '?handler=Take', MB)), `200 ${MB}`, 'a small body passes for everybody the route lets in');
});

test('a late answer arrives only with the handler and a role of the upload', async () => {
    const [upload, otherHandler, otherRole] = await Promise.all([
        post('admin', '?handler=Take&wait=20000', 5), post('admin', '?handler=Other&wait=20000', 5), post('manager', '?handler=Take&wait=20000', 5)]);
    assert.equal(said(upload), '200 5');
    assert.ok(upload.ms >= 20_000, `${upload.ms} ms`);
    for (const late of [otherHandler, otherRole]) {
        assert.equal(said(late), '503 Node server unavailable');
        assert.ok(late.ms >= 14_000 && late.ms < 20_000, `${late.ms} ms`);
    }
});

test('the reload header takes several values and never reaches the visitor', async () => {
    const admin = path => send(base, { path, jar: who.admin.jar });
    const zone = async () => JSON.parse((await admin('/Inventory')).text.match(/<script type="application\/json" id="app-config">([^<]*)<\/script>/)[1]).tz;
    const tunnel = async () => JSON.parse((await admin('/api/tunnel/status')).text).state;
    const started = async () => {
        const res = await send(base, { method: 'POST', path: '/api/tunnel/start-quick', jar: who.admin.jar, headers: { RequestVerificationToken: who.admin.headers.RequestVerificationToken } });
        assert.equal(res.status, 200);
        for (let i = 0; i < 100 && await tunnel() !== 'Running'; i++) await new Promise(done => setTimeout(done, 100));
        assert.equal(await tunnel(), 'Running');
    };
    const stored = id => {
        const db = new DatabaseSync(join(data, 'inventory-dev.db'), { timeout: 5000 });
        try { db.prepare("INSERT OR REPLACE INTO AppSettings (Key, Value, UpdatedAt) VALUES ('general.timezone', ?, '2026-01-01 00:00:00')").run(id); } finally { db.close(); }
    };
    const reload = async (value, state) => {
        const res = await post('admin', `?handler=Other&reload=${encodeURIComponent(value)}`);
        assert.equal(await tunnel(), state, value);
        assert.equal(res.status, 200);
        assert.equal(res.headers['x-upload-test'], 'node', 'the answer is that of the route');
        assert.deepEqual(Object.keys(res.headers).filter(name => name.startsWith('x-internal-')), []);
    };

    await started();
    const before = await zone();
    stored('Pacific/Chatham');
    assert.equal(await zone(), before, 'the app keeps the zone in memory');
    await reload('something, else', 'Running');
    assert.equal(await zone(), before);
    await reload('timezone, tunnels', 'Stopped');
    assert.equal(await zone(), 'Pacific/Chatham');
    await started();
    stored('Asia/Tokyo');
    await reload('timezone', 'Running');
    assert.equal(await zone(), 'Asia/Tokyo');
    await reload('tunnels', 'Stopped');
});

test('switching the update check off takes the notice about a newer version away at once', async () => {
    const noticed = async () => (await send(base, { path: '/', jar: who.admin.jar })).text.includes(`v${RELEASE} available`);
    const save = async updates => {
        const form = { __RequestVerificationToken: who.admin.headers.RequestVerificationToken, maps: 'true', updates, tunnels: 'true' };
        const res = await send(base, { method: 'POST', path: '/Settings?handler=SaveInternet', jar: who.admin.jar, form });
        assert.equal(res.status, 302);
    };
    // The app asks 15 s after its start
    for (let i = 0; i < 300 && !await noticed(); i++) await new Promise(done => setTimeout(done, 100));
    assert.ok(await noticed(), 'the notice is there');
    await save('true');
    assert.ok(await noticed(), 'the check stays on, so does the notice');
    await save('false');
    assert.equal(await noticed(), false);
});
