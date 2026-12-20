// The key check of the Public API's stock POSTs fails closed (#65 step 7h, decision 55): the app runs the consume and
// restock handlers only on Node's explicit yes from POST /internal/apikey/check (PublicApiFilter.cs, CheckAnswer). With
// Node stopped (SIGSTOP: the check gets no answer within its 2 s) or killed (no connection), a v1 consume answers 503
// "Node server unavailable", no-store, and the quantity stays. Node's 429 reaches the client of a stock POST with its
// Retry-After, and a repeated X-Api-Key or Authorization reads the same on a forwarded GET as on a stock POST (empty
// values left out, as .NET read it). Last, a Node that answers the check wrongly (answer-node.sh): every answer other than
// a well-formed yes or refusal is 503 for consume and restock, nothing booked. Run by run.sh beside host.test.mjs (one
// file at a time), on a fresh database of its own; Linux only (reads /proc).
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const root = new URL('../..', import.meta.url).pathname.replace(/\/$/, '');
const data = join(root, 'tests/e2e/.data');
const port = process.env.PORT ?? '7155';
const base = `http://127.0.0.1:${port}`;
const { ITEMLOGISTICS_NODE_EXE: nodeExe, ITEMLOGISTICS_NODE_SERVER: nodeServer } = process.env;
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
        UpdatedAt, CreatedByUserId, ItemType) VALUES ('node-host tape', 10, 0, 0, 0, 0, '2026-01-01 00:00:00', '2026-01-01 00:00:00', 1, 0)`);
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
    assert.equal(JSON.parse(yes.text).quantity, 9);
    assert.equal(quantity(), 9);
    const no = await consume('inv_wrong');
    assert.deepEqual([no.status, no.type, no.text], [401, 'application/json; charset=utf-8',
        '{"error":{"code":"INVALID_API_KEY","message":"The API key is not valid. It may have been rotated or deleted."}}']);
    assert.equal(quantity(), 9);

    const unavailable = { status: 503, type: 'text/plain; charset=utf-8', cache: 'no-store', text: 'Node server unavailable' };
    const node = theNode();
    assert.ok(node, 'Node runs beside the app');
    process.kill(node, 'SIGSTOP');
    try {
        const started = Date.now();
        assert.deepEqual(await consume(), unavailable, 'Node stopped');
        const seconds = (Date.now() - started) / 1000;
        assert.ok(seconds >= 1.5 && seconds < 10, `answered after ${seconds} s`);
    } finally {
        process.kill(node, 'SIGCONT');
    }
    assert.equal(quantity(), 9, 'nothing booked while Node was stopped');

    await until('Node answers again', async () => (await consume()).status === 200);
    assert.equal(quantity(), 8);
    process.kill(theNode(), 'SIGKILL');
    assert.deepEqual(await consume(), unavailable, 'Node gone');
    assert.equal(quantity(), 8, 'nothing booked while Node was gone');
    await until('Node is back', async () => (await consume()).status === 200);
    assert.equal(quantity(), 7);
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

// CheckAnswer.Decide in PublicApiFilter.cs, through the app: Node's answers that are neither a yes (200, application/json,
// "ok": true and a string "name") nor a refusal (401, 403, 404 or 429 with the v1 envelope, a 429 with Retry-After).
test('a Node that answers the check wrongly: consume and restock get 503, nothing booked', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'node-host-answer-'));
    const file = join(dir, 'answer.json');
    app('stop');
    app('start', { REAL_NODE: nodeExe, ITEMLOGISTICS_NODE_EXE: join(root, 'tests/node-host/answer-node.sh'), APIKEY_ANSWER: file });
    try {
        const post = async (what) => {
            const res = await send('POST', `/api/v1/consumables/${item}/${what}`, ['X-Api-Key', KEY], '{"quantity":1}');
            return [res.status, res.type, res.retry, res.text];
        };
        const answer = (status, type, body, retry = null) => writeFileSync(file, JSON.stringify({ status, type, retry, body }));
        const JSON_TYPE = 'application/json; charset=utf-8';
        const envelope = '{"error":{"code":"INVALID_API_KEY","message":"No."}}';
        // The fake is reached: its yes books, its refusals pass as they are
        answer(200, JSON_TYPE, '{"ok":true,"name":"fake"}');
        const before = quantity();
        assert.equal((await post('consume'))[0], 200);
        assert.equal(quantity(), before - 1, 'booked on the fake yes');
        answer(429, JSON_TYPE, envelope, '7');
        assert.deepEqual(await post('restock'), [429, JSON_TYPE, '7', envelope]);
        answer(401, 'application/json', envelope);
        assert.deepEqual(await post('consume'), [401, JSON_TYPE, null, envelope]);

        const unavailable = [503, 'text/plain; charset=utf-8', null, 'Node server unavailable'];
        const yes = '{"ok":true,"name":"fake"}';
        const wrong = [
            // Not a yes nor a refusal: an error, or a status the filter does not pass on
            [500, null, ''], [500, JSON_TYPE, ''], [500, JSON_TYPE, envelope], [503, JSON_TYPE, envelope], [400, JSON_TYPE, envelope],
            // A 200 that is not JSON, or not as JSON
            [200, JSON_TYPE, 'not json'], [200, JSON_TYPE, ''], [200, 'text/plain', yes], [200, null, yes],
            // A 200 without "ok": true or without a string "name"
            [200, JSON_TYPE, '{"name":"fake"}'], [200, JSON_TYPE, '{"ok":"true","name":"fake"}'], [200, JSON_TYPE, '{"ok":1,"name":"fake"}'],
            [200, JSON_TYPE, '{"ok":true}'], [200, JSON_TYPE, '{"ok":true,"name":5}'], [200, JSON_TYPE, '{"ok":true,"name":null}'],
            [200, JSON_TYPE, `[${yes}]`], [200, JSON_TYPE, '"fake"'], [200, JSON_TYPE, '{}'],
            // A 429 without Retry-After, and refusals that are not the envelope
            [429, JSON_TYPE, envelope], [429, JSON_TYPE, '{"error":{"code":"RATE_LIMITED"}}', '5'],
            [401, 'text/plain', 'Unauthorized'], [401, JSON_TYPE, 'Unauthorized'], [401, JSON_TYPE, '{"error":"INVALID_API_KEY"}'],
            [403, JSON_TYPE, '{"code":"API_DISABLED","message":"Off."}'], [404, JSON_TYPE, '{"error":{"code":1,"message":"x"}}'],
        ];
        const stays = quantity();
        const sent = () => readFileSync(`${file}.sent`, 'utf8').split('\n').length - 1;
        const fakes = sent();
        for (const [status, type, body, retry = null] of wrong) {
            answer(status, type, body, retry);
            for (const what of ['consume', 'restock'])
                assert.deepEqual(await post(what), unavailable, `${what} on ${status} ${type} ${JSON.stringify(body)} Retry-After ${retry}`);
        }
        assert.equal(quantity(), stays, 'nothing booked on a wrong answer');
        assert.equal(sent() - fakes, wrong.length * 2, 'each answer came from the fake');
        rmSync(file);
        assert.equal((await post('restock'))[0], 200, 'the real check again once the file is gone');
        assert.equal(quantity(), stays + 1);
    } finally {
        app('stop');
        rmSync(dir, { recursive: true, force: true });
    }
});
