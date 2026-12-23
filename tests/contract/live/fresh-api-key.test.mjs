// Bookings with an API key and with a sign-in (#65 step 10a), on the fresh app of run-fresh.sh: a repeated X-Api-Key or
// Authorization reads the same on a GET as on a stock POST (empty values left out), the 429 reaches the client of a
// stock POST with its Retry-After, and a booking is made by the account of the sign-in, whatever internal headers the
// client sends. The answers of one key and its refusals: expected/api-v1.json, expected/writes-v1.json.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { request } from 'node:http';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { USERS } from '../lib/fixtures.mjs';
import { sendWithToken, signIn } from '../lib/identities.mjs';

const { BASE_URL: base, DATA_DIR: data } = process.env;
const KEY = `inv_${'freshrun'.padEnd(43, 'k')}`;

// A request with header lines as given (['name', 'value', ...], repeated names kept)
function send(method, path, headers, body) {
    return new Promise((resolve, reject) => {
        const lines = ['Host', new URL(base).host, ...headers, ...(body === undefined ? [] : ['Content-Type', 'application/json'])];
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
    db = new DatabaseSync(join(data, 'inventory-dev.db'), { timeout: 5000 });
    sql = (text, ...values) => db.prepare(text).all(...values);
    sql("DELETE FROM AppSettings WHERE Key = 'module.api.enabled'");
    sql("INSERT INTO AppSettings (Key, Value, UpdatedAt) VALUES ('module.api.enabled', 'true', '2026-01-01 00:00:00')");
    sql(`INSERT INTO ApiKeys (Name, KeyHash, Prefix, Enabled, CreatedAt) VALUES ('fresh-run', ?, ?, 1, '2026-01-01 00:00:00')`,
        createHash('sha256').update(KEY).digest('hex'), KEY.slice(0, 8));
    sql(`INSERT INTO InventoryItems (Name, Quantity, MinimumQuantity, LocationRequired, IsPublic, IsMetadataMatched, CreatedAt,
        UpdatedAt, CreatedByUserId, ItemType) VALUES ('fresh-run tape', 100, 0, 0, 0, 0, '2026-01-01 00:00:00', '2026-01-01 00:00:00', 1, 0)`);
    item = sql("SELECT Id FROM InventoryItems WHERE Name = 'fresh-run tape'")[0].Id;
    quantity = () => sql('SELECT Quantity FROM InventoryItems WHERE Id = ?', item)[0].Quantity;
});
test.after(() => db?.close());

for (const [name, key] of [['X-Api-Key', KEY], ['Authorization', `Bearer ${KEY}`]])
    test(`a repeated ${name}: the same answer on a GET and on a stock POST`, async () => {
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

test('over the key\'s rate: a stock POST gets the 429 with its Retry-After, nothing booked', async () => {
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
    // A POST that gets a token meanwhile is for no item (404, nothing booked). 100 at a time too: a computer that stood
    // still, or is slow, has given the bucket tokens again, faster than one POST after the other would take them
    let post;
    for (const end = Date.now() + 60_000; post?.status !== 429 && Date.now() < end;) {
        const posts = await Promise.all(Array.from({ length: 100 }, () => send('POST', '/api/v1/consumables/999999/consume', key, '{"quantity":1}')));
        post = posts.find(r => r.status === 429);
        const others = posts.filter(r => r.status !== 429 && r.status !== 404);
        assert.deepEqual(others.map(r => [r.status, r.text]), [], 'a POST for no item: 404 or 429');
    }
    assert.ok(post, 'the bucket is empty within a minute');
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
