// The rate limit of the Public API (src/modules/public-api/rate.ts, #65 step 7h, decision 9): 600 at once, then 20 a
// second per key; 429 RATE_LIMITED with Retry-After, counted after the key and before the module; invalid keys are not
// counted; the v1 reads and the check of the stock POSTs share one bucket per key.
import assert from 'node:assert/strict';
import test from 'node:test';
import { BURST, PER_SECOND, RateLimit } from '../src/modules/public-api/rate.ts';
import { addConsumable, addKey, stepApp, stepDb } from './public-api-helpers.ts';
import { clock } from './signin-helpers.ts';
import { JSON_TYPE, setting } from './step7-helpers.ts';

test('a bucket: the burst at once, then one token every 50 ms; the wait rounded up to whole seconds', () => {
    const time = clock();
    const rate = new RateLimit(time.now);
    for (let i = 0; i < BURST; i++) assert.equal(rate.take(1), 0, String(i));
    assert.equal(rate.take(1), 1);
    assert.equal(rate.take(2), 0, 'another key has its own bucket');
    time.add(1_000 / PER_SECOND);
    assert.equal(rate.take(1), 0, 'one token after 50 ms');
    assert.equal(rate.take(1), 1);
    time.add(1_000);
    for (let i = 0; i < PER_SECOND; i++) assert.equal(rate.take(1), 0, `second ${i}`);
    assert.equal(rate.take(1), 1);
    // A refill never goes above the burst
    time.add(3_600_000);
    for (let i = 0; i < BURST; i++) rate.take(1);
    assert.equal(rate.take(1), 1);
    // A clock that went back gives nothing
    time.add(-10_000);
    assert.equal(rate.take(1), 1);
});

test('refused takes cost nothing: the wait stays one second', () => {
    const time = clock();
    const rate = new RateLimit(time.now);
    for (let i = 0; i < BURST; i++) rate.take(7);
    // Refused takes cost nothing, so the wait stays 1 s
    for (let i = 0; i < 100; i++) assert.equal(rate.take(7), 1);
    time.add(49);
    assert.equal(rate.take(7), 1);
    time.add(1);
    assert.equal(rate.take(7), 0);
});

test('prune forgets only the full buckets; many keys stay bounded', () => {
    const time = clock();
    const rate = new RateLimit(time.now);
    rate.take(1);
    for (let i = 0; i < BURST; i++) rate.take(2);
    time.add(1_000 / PER_SECOND);
    rate.prune();
    // Key 1 was full again and starts from a full bucket; key 2 still owes
    for (let i = 0; i < BURST; i++) assert.equal(rate.take(1), 0);
    assert.equal(rate.take(2), 0);
    assert.equal(rate.take(2), 1, 'key 2 was kept');
    // Deleted keys do not stay: past 1,000 buckets the full ones go before another is added
    const many = new RateLimit(time.now);
    const size = () => (many as unknown as { buckets: Map<number, unknown> }).buckets.size;
    for (let id = 0; id < 1_000; id++) many.take(id);
    assert.equal(size(), 1_000);
    time.add(1_000 / PER_SECOND);
    many.take(5_000);
    assert.equal(size(), 1);
});

test('the app: the module refusal counts, invalid keys do not; GETs and the stock check share the bucket', async (t) => {
    const file = stepDb(t, 'api', false);
    const { call, time } = stepApp(file);
    const item = addConsumable(file, 'Glue');
    const { key } = addKey(file, 'busy');
    const headers = { 'X-Api-Key': key };
    for (let i = 0; i < 1_000; i++) assert.equal((await call('/api/v1/consumables', { headers: { 'X-Api-Key': 'inv_wrong' } })).status, 401);
    for (let i = 0; i < 300; i++) assert.equal((await call(`/api/v1/consumables/${item}`, { headers })).status, 404, 'module off');
    setting(file, 'module.api.enabled', 'true');
    for (let i = 0; i < 299; i++) assert.equal((await call('/api/v1/consumables', { headers })).status, 200, String(i));
    assert.equal((await call('/internal/apikey/check', { method: 'POST', body: { apiKey: key } })).status, 200);
    const limited = await call(`/api/v1/consumables/by-sku/x`, { headers });
    assert.deepEqual([limited.status, limited.headers.get('content-type'), limited.headers.get('retry-after'), await limited.text()],
        [429, JSON_TYPE, '1', '{"error":{"code":"RATE_LIMITED","message":"Too many requests for this API key. Wait 1 seconds and try again."}}']);
    assert.equal((await call('/internal/apikey/check', { method: 'POST', body: { apiKey: key } })).status, 429);
    time.add(1_000);
    assert.equal((await call(`/api/v1/consumables/${item}`, { headers })).status, 200);
});
