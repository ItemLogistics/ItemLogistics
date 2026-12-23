// The app while its Node server stands still, is gone or never started, as processes (#65 steps 8f, 9 and 10a). With Node
// stopped (SIGSTOP) or killed (no connection) a booking answers 503 "Node server unavailable", no-store, and the quantity
// stays, also once a stopped Node goes on: it does not book what the app gave up on, neither a request that came while it
// stood still nor one that was waiting for the database's lock before (X-Internal-Sent). A page or guide file is the
// sign-in redirect for a visitor and the 503 of the sign-in check for a signed-in one. Run by run.sh beside host.test.mjs
// (one file at a time), on a fresh database of its own; Linux only (reads /proc). It goes with the last C#: Node is then
// the only process. What outlives it is in tests/contract/live/fresh-*.test.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { USERS } from '../contract/lib/fixtures.mjs';
import { sendWithToken, signIn } from '../contract/lib/identities.mjs';

const root = new URL('../..', import.meta.url).pathname.replace(/\/$/, '');
const data = join(root, 'tests/e2e/.data');
const port = process.env.PORT ?? '7155';
const base = `http://127.0.0.1:${port}`;
const { ITEMLOGISTICS_NODE_SERVER: nodeServer } = process.env;
const KEY = `inv_${'nodehost'.padEnd(43, 'k')}`;
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

// Not spawnSync: while that blocks, this process does not see that the stopped app closed its connections, and the next
// fetch would take one of them ("other side closed")
async function app(command, env = {}, ...rest) {
    const args = [command, ...(command === 'start' ? [root, port, ...rest] : [port])];
    await new Promise((done, failed) => execFile(join(root, 'tests/e2e/app.sh'), args, { env: { ...process.env, ...env }, encoding: 'utf8' },
        (error, stdout, stderr) => (error ? failed(new Error(`app.sh ${command}: ${stdout}${stderr}`)) : done())));
}
test.after(() => app('stop'));

// The Node child of the app
function theNode() {
    const pid = Number(readFileSync(join(data, `pid-${port}`), 'utf8'));
    for (const entry of readdirSync('/proc').filter(e => /^\d+$/.test(e))) {
        try {
            const stat = readFileSync(`/proc/${entry}/stat`, 'utf8');
            const cmd = readFileSync(`/proc/${entry}/cmdline`, 'utf8').split('\0');
            if (Number(stat.slice(stat.lastIndexOf(')') + 2).split(' ')[1]) === pid && cmd.includes(nodeServer)) return Number(entry);
        } catch {
            // gone meanwhile
        }
    }
    return null;
}

async function until(what, check, ms = 20_000) {
    for (const end = Date.now() + ms; ; await sleep(100)) {
        if (await check()) return;
        if (Date.now() > end) assert.fail(`${what}: not within ${ms} ms`);
    }
}

// A request with header lines as given (['name', 'value', ...], repeated names kept)
function send(method, path, headers, body) {
    return new Promise((resolve, reject) => {
        const lines = ['Host', `127.0.0.1:${port}`, ...headers, ...(body === undefined ? [] : ['Content-Type', 'application/json'])];
        const req = request(`${base}${path}`, { method, headers: lines }, (res) => {
            let text = '';
            res.setEncoding('utf8').on('data', (chunk) => { text += chunk; }).on('end', () => resolve({
                status: res.statusCode, type: res.headers['content-type'] ?? null, retry: res.headers['retry-after'] ?? null, text,
            }));
        });
        req.on('error', reject).end(body);
    });
}

let db, sql, item, quantity;
test.before(async () => {
    await app('start', {}, 'fresh');
    const first = spawnSync(process.execPath, [join(root, 'tests/contract/first-admin.mjs')], { env: { ...process.env, BASE_URL: base }, encoding: 'utf8' });
    assert.equal(first.status, 0, first.stdout + first.stderr);
    db = new DatabaseSync(join(data, port, 'inventory-dev.db'), { timeout: 5000 });
    sql = (text, ...values) => db.prepare(text).all(...values);
    sql("DELETE FROM AppSettings WHERE Key = 'module.api.enabled'");
    sql("INSERT INTO AppSettings (Key, Value, UpdatedAt) VALUES ('module.api.enabled', 'true', '2026-01-01 00:00:00')");
    sql(`INSERT INTO ApiKeys (Name, KeyHash, Prefix, Enabled, CreatedAt) VALUES ('node-host', ?, ?, 1, '2026-01-01 00:00:00')`,
        createHash('sha256').update(KEY).digest('hex'), KEY.slice(0, 8));
    sql(`INSERT INTO InventoryItems (Name, Quantity, MinimumQuantity, LocationRequired, IsPublic, IsMetadataMatched, CreatedAt,
        UpdatedAt, CreatedByUserId, ItemType) VALUES ('node-host tape', 100, 0, 0, 0, 0, '2026-01-01 00:00:00', '2026-01-01 00:00:00', 1, 0)`);
    item = sql("SELECT Id FROM InventoryItems WHERE Name = 'node-host tape'")[0].Id;
    quantity = () => sql('SELECT Quantity FROM InventoryItems WHERE Id = ?', item)[0].Quantity;
});
test.after(() => db?.close());

test('a v1 consume: booked on Node\'s yes, refused as Node refuses, 503 and unchanged while Node is stopped or gone', async () => {
    const consume = async (key = KEY) => {
        const res = await fetch(`${base}/api/v1/consumables/${item}/consume`, {
            method: 'POST', headers: { 'X-Api-Key': key, 'Content-Type': 'application/json' }, body: '{"quantity":1}',
        });
        return { status: res.status, type: res.headers.get('content-type'), cache: res.headers.get('cache-control'), text: await res.text() };
    };

    const yes = await consume();
    assert.equal(yes.status, 200, yes.text);
    assert.equal(JSON.parse(yes.text).quantity, 99);
    assert.equal(quantity(), 99);
    const no = await consume('inv_wrong');
    assert.deepEqual([no.status, no.type, no.text], [401, 'application/json; charset=utf-8',
        '{"error":{"code":"INVALID_API_KEY","message":"The API key is not valid. It may have been rotated or deleted."}}']);
    assert.equal(quantity(), 99);

    const unavailable = { status: 503, type: 'text/plain; charset=utf-8', cache: 'no-store', text: 'Node server unavailable' };
    const node = theNode();
    assert.ok(node, 'Node runs beside the app');
    process.kill(node, 'SIGSTOP');
    try {
        const started = Date.now();
        // Several at once: the app answers some of them before it closes their connections to Node
        for (const answer of await Promise.all(Array.from({ length: 20 }, () => consume()))) assert.deepEqual(answer, unavailable, 'Node stopped');
        const seconds = (Date.now() - started) / 1000;
        assert.ok(seconds >= 14 && seconds < 30, `answered after ${seconds} s`);
    } finally {
        process.kill(node, 'SIGCONT');
    }
    await until('Node goes on', async () => (await fetch(`${base}/health?node=1`)).status === 200);
    await sleep(500);
    assert.equal(quantity(), 99, 'nothing booked for a request the app had given up on');

    await until('Node answers again', async () => (await consume()).status === 200);
    assert.equal(quantity(), 98);
    process.kill(theNode(), 'SIGKILL');
    assert.deepEqual(await consume(), unavailable, 'Node gone');
    assert.equal(quantity(), 98, 'nothing booked while Node was gone');
    await until('Node is back', async () => (await consume()).status === 200);
    assert.equal(quantity(), 97);
});

test('Node stops while bookings wait for the lock: 503, and nothing is booked when it goes on with the lock free', async () => {
    const jar = await signIn(base, USERS.admin.username);
    const before = quantity(), node = theNode();
    // The first use of the token, and the key's LastUsedAt, are done before the lock is taken
    const book = () => sendWithToken(base, jar, {}, { method: 'POST', path: '/api/inventory/consume', json: { itemId: item, quantity: 1, notes: null } });
    const api = () => send('POST', `/api/v1/consumables/${item}/consume`, ['X-Api-Key', KEY], '{"quantity":1}');
    assert.deepEqual([(await book()).status, (await api()).status], [200, 200]);
    db.exec('BEGIN IMMEDIATE');
    let waiting;
    try {
        waiting = Promise.all([book(), api()]);
        await sleep(1500);
        process.kill(node, 'SIGSTOP');
    } finally {
        db.exec('ROLLBACK');
    }
    try {
        for (const answer of await waiting) assert.deepEqual([answer.status, answer.text], [503, 'Node server unavailable']);
    } finally {
        process.kill(node, 'SIGCONT');
    }
    await until('Node goes on', async () => (await fetch(`${base}/health?node=1`)).status === 200);
    await sleep(500);
    assert.equal(quantity(), before - 2, 'only the two bookings before the lock');
    assert.deepEqual([(await book()).status, (await api()).status], [200, 200]);
    assert.equal(quantity(), before - 4);
});

test('while Node cannot answer: the guide and the Reports page signed in are the sign-in check\'s 503, not signed in the sign-in redirect', async () => {
    const jar = await signIn(base, USERS.admin.username);
    const ask = async (path, headers = {}) => {
        const res = await fetch(`${base}${path}`, { headers: { 'Accept-Language': 'en', ...headers }, redirect: 'manual' });
        return { status: res.status, location: res.headers.get('location'), body: await res.text() };
    };
    const work = mkdtempSync(join(tmpdir(), 'node-host-gone-'));
    test.after(() => rmSync(work, { recursive: true, force: true }));
    const gone = join(work, 'gone-node.sh');
    writeFileSync(gone, `#!/bin/sh\n[ "$3" = migrate ] && exec "${process.env.ITEMLOGISTICS_NODE_EXE}" "$@"\nexit 127\n`, { mode: 0o755 });
    await app('stop');
    await app('start', { ITEMLOGISTICS_NODE_EXE: gone, APP_HEALTH: '/health' });
    for (const path of ['/guide/index.html', '/guide/theme.css', '/Reports?tab=activity', '/Reports?handler=ExportCsv']) {
        const anonymous = await ask(path);
        assert.equal(`${anonymous.status} ${anonymous.location}`, `302 http://127.0.0.1:${port}/Auth/Login?ReturnUrl=${encodeURIComponent(path)}`, path);
        const signed = await ask(path, { Cookie: jar.header });
        assert.equal(`${signed.status} ${signed.body}`, '503 Signing in is not possible just now. Try again in a minute.', path);
    }
    await app('stop');
});
