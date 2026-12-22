// The bookings Node makes for the app, as processes (#65 step 10a): the Public API's two stock changes and the bookings of
// one item. With Node stopped (SIGSTOP) or killed (no connection) a booking answers 503 "Node server unavailable",
// no-store, and the quantity stays, also once a stopped Node goes on: it does not book what the app gave up on, neither a
// request that came while it stood still nor one that was waiting for the database's lock before (X-Internal-Sent). Node's 429
// reaches the client of a stock POST with its Retry-After, and a repeated X-Api-Key or Authorization reads the same on a
// GET as on a stock POST (empty values left out, as .NET reads it). A booking is made by the account of the sign-in,
// whatever internal headers the client sends. Run by run.sh beside host.test.mjs (one file at a time), on a fresh
// database of its own; Linux only (reads /proc).
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { request } from 'node:http';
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

function app(command, env = {}, ...rest) {
    const run = spawnSync(join(root, 'tests/e2e/app.sh'), [command, ...(command === 'start' ? [root, port, ...rest] : [port])],
        { env: { ...process.env, ...env }, encoding: 'utf8' });
    assert.equal(run.status, 0, `app.sh ${command}: ${run.stdout}${run.stderr}`);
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
test.before(() => {
    app('start', {}, 'fresh');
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

for (const [name, key] of [['X-Api-Key', KEY], ['Authorization', `Bearer ${KEY}`]])
    test(`a repeated ${name}: the same answer on a forwarded GET and on a stock POST`, async () => {
        const both = async (headers) => [await send('GET', `/api/v1/consumables/${item}`, headers),
            await send('POST', `/api/v1/consumables/${item}/consume`, headers, '{"quantity":1}')];
        const before = quantity();
        for (const [get, post] of [await both([name, key, name, '']), await both([name, '', name, key])]) {
            assert.equal(get.status, 200, get.text);
            assert.equal(post.status, 200, post.text);
        }
        assert.equal(quantity(), before - 2);
        for (const [headers, code] of [[[name, key, name, key], 'INVALID_API_KEY'], [[name, '', name, ''], 'MISSING_API_KEY']])
            for (const res of await both(headers)) {
                assert.equal(res.status, 401, res.text);
                assert.equal(JSON.parse(res.text).error.code, code);
            }
        assert.equal(quantity(), before - 2);
    });

test('over the key\'s rate: a stock POST gets Node\'s 429 with its Retry-After, nothing booked', async () => {
    const key = ['X-Api-Key', KEY];
    // The reads and the POSTs share the key's bucket (600 at once, then 20 a second): read until it is empty, 100 reads
    // at a time, so that it empties however long one read takes
    let read;
    for (let i = 0; i < 30 && read?.status !== 429; i++) {
        const reads = await Promise.all(Array.from({ length: 100 }, () => send('GET', `/api/v1/consumables/${item}`, key)));
        read = reads.find(r => r.status !== 200) ?? reads[0];
    }
    assert.equal(read.status, 429, read.text);
    const before = quantity();
    // A POST that gets a token meanwhile is for no item (404, nothing booked); the bucket stays empty
    let post;
    for (let i = 0; i < 200 && (post = await send('POST', '/api/v1/consumables/999999/consume', key, '{"quantity":1}')).status === 404; i++);
    assert.deepEqual([post.status, post.type], [429, 'application/json; charset=utf-8'], post.text);
    assert.match(post.retry ?? '', /^[1-9]\d*$/);
    assert.deepEqual(JSON.parse(post.text), { error: { code: 'RATE_LIMITED',
        message: `Too many requests for this API key. Wait ${post.retry} seconds and try again.` } });
    const consume = await send('POST', `/api/v1/consumables/${item}/consume`, key, '{"quantity":1}');
    if (consume.status === 429) assert.ok(consume.retry, 'Retry-After on every 429');
    else assert.equal(consume.status, 200, consume.text);
    assert.equal(quantity(), before - (consume.status === 200 ? 1 : 0));
});

test('a booking is made by the account of the sign-in; the internal headers of the client never arrive', async () => {
    const jar = await signIn(base, USERS.admin.username);
    const forged = Buffer.from('{"id":999,"username":"forged","account":"x"}').toString('base64url');
    for (const headers of [{}, { 'X-Internal-Sent': '1' }, { 'X-Internal-User': forged, 'X-Internal-Roles': 'Viewer', 'X-Internal-Key': 'x' }, { 'x-internal-user': '%%%' }]) {
        const before = quantity();
        const res = await sendWithToken(base, jar, {}, { method: 'POST', path: '/api/inventory/consume', json: { itemId: item, quantity: 1, notes: null }, headers });
        assert.deepEqual([res.status, res.text], [200, '']);
        assert.equal(quantity(), before - 1);
        const admin = sql('SELECT Id FROM Users WHERE Username = ?', USERS.admin.username)[0].Id;
        const log = sql('SELECT UserId, Username FROM ActivityLogs ORDER BY Id DESC LIMIT 1')[0];
        assert.deepEqual({ ...log }, { UserId: admin, Username: USERS.admin.username });
    }
    // Not signed in, the headers give nothing either
    const res = await send('POST', '/api/inventory/consume', ['X-Internal-User', forged, 'X-Internal-Roles', 'Admin'], `{"itemId":${item},"quantity":1}`);
    assert.equal(res.status, 401);
});
