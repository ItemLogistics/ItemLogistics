// The key check of the Public API in Node (src/modules/public-api/check.ts, #65 step 7h): the order (key, disabled,
// rate, module; decision 8), the key as PublicApiFilter read it, the touch of LastUsedAt (at most once a minute, only
// once the module check passed, never failing the request), and every answer shape of /internal/apikey/check, which the
// .NET app's two stock POSTs ask (fail closed on their side, PublicApiFilter.cs CheckAnswer).
import assert from 'node:assert/strict';
import test from 'node:test';
import { readKey } from '../src/modules/public-api/check.ts';
import { BURST } from '../src/modules/public-api/rate.ts';
import { open } from './signin-helpers.ts';
import { addConsumable, addKey, DISABLED, INVALID, keyRow, MISSING, OFF_TEXT, sql, stepApp, stepDb } from './public-api-helpers.ts';
import { answer, JSON_TYPE, NOW, setting } from './step7-helpers.ts';

const efText = (ms: number) => new Date(ms).toISOString().replace('T', ' ').replace('Z', '').replace(/\.?0+$/, '');
const CHECK = '/internal/apikey/check';
const json = (status: number, body: unknown) => [status, JSON_TYPE, JSON.stringify(body)];

test('the key: X-Api-Key trimmed, else a Bearer token in any letter case; blank is none', () => {
    const cases: [string | null, string | null, string | null][] = [
        [' inv_a ', null, 'inv_a'], ['inv_a', 'Bearer inv_b', 'inv_a'], ['', 'Bearer inv_b', 'inv_b'], [' \t', 'bearer  inv_b ', 'inv_b'],
        ['　', 'BEARER inv_b', 'inv_b'], [null, 'Bearer    ', null], [null, 'Bearer', null], [null, 'Basic inv_b', null],
        [null, 'Bearerinv_b', null], [null, null, null], ['inv_a,inv_a', null, 'inv_a,inv_a'], [null, 'Bearer  inv_b ', 'inv_b'],
    ];
    for (const [apiKey, authorization, expected] of cases) assert.equal(readKey(apiKey, authorization), expected, `${apiKey} ${authorization}`);
});

test('the order: no key 401, unknown 401, disabled 403, then the module: 404 only for a valid key', async (t) => {
    const file = stepDb(t, 'api', false);
    const { call } = stepApp(file);
    const item = addConsumable(file, 'Glue');
    const good = addKey(file, 'good'), off = addKey(file, 'off', { enabled: false });
    const inside = addKey(file, 'new1', { previous: 'inv_old-inside', expires: efText(NOW + 1_000) });
    addKey(file, 'new2', { previous: 'inv_old-past', expires: efText(NOW) });
    const get = (headers: Record<string, string>) => call(`/api/v1/consumables/${item}`, { headers }).then(answer);
    const checks = async (on: boolean) => {
        assert.deepEqual(await get({}), json(401, MISSING));
        assert.deepEqual(await get({ Authorization: 'Bearer   ' }), json(401, MISSING));
        assert.deepEqual(await get({ 'X-Api-Key': 'inv_unknown' }), json(401, INVALID));
        assert.deepEqual(await get({ 'X-Api-Key': 'inv_old-past' }), json(401, INVALID), 'a previous key past its grace');
        assert.deepEqual(await get({ 'X-Api-Key': `${good.key}, ${good.key}` }), json(401, INVALID), 'two headers in one');
        assert.deepEqual(await get({ 'X-Api-Key': off.key }), json(403, DISABLED));
        const working: Record<string, string>[] = [{ 'X-Api-Key': good.key }, { Authorization: `bearer ${good.key}` },
            { 'X-Api-Key': 'inv_old-inside' }, { 'X-Api-Key': ` ${inside.key}\t` }];
        for (const headers of working)
            assert.equal((await get(headers))[0], on ? 200 : 404, JSON.stringify(headers));
    };
    await checks(false);
    assert.deepEqual(await get({ 'X-Api-Key': good.key }), [404, JSON_TYPE, OFF_TEXT]);
    setting(file, 'module.api.enabled', 'true');
    await checks(true);
});

test('LastUsedAt: touched when empty or older than a minute, never with the module off', async (t) => {
    const file = stepDb(t, 'api', false);
    const { call, time } = stepApp(file);
    const item = addConsumable(file, 'Glue');
    const { id, key } = addKey(file, 'touch');
    const get = () => call(`/api/v1/consumables/${item}`, { headers: { 'X-Api-Key': key } });
    const used = () => keyRow(file, id)!['LastUsedAt'];
    assert.equal((await get()).status, 404);
    assert.equal((await call(CHECK, { method: 'POST', body: { apiKey: key, authorization: '' } })).status, 404);
    assert.equal((await call('/api/v1/consumables', { headers: { 'X-Api-Key': key } })).status, 404);
    assert.equal(used(), null, 'the module was off');
    setting(file, 'module.api.enabled', 'true');
    assert.equal((await get()).status, 200);
    assert.equal(used(), efText(NOW));
    time.add(60_000);
    await get();
    assert.equal(used(), efText(NOW), 'a minute is not more than a minute');
    time.add(1);
    await call(CHECK, { method: 'POST', body: { apiKey: key, authorization: null } });
    assert.equal(used(), efText(NOW + 60_001), 'the check of a stock POST touches too');
    sql(file, "UPDATE ApiKeys SET LastUsedAt = 'garbage' WHERE Id = ?", id);
    await get();
    assert.equal(used(), efText(NOW + 60_001), 'a date that cannot be read is written anew');
});

test('a busy database does not fail the request: the touch gives up after 200 ms, the next request touches', async (t) => {
    const file = stepDb(t, 'api');
    const { call } = stepApp(file);
    const item = addConsumable(file, 'Glue');
    const { id, key } = addKey(file, 'busy');
    const db = open(file);
    db.prepare('BEGIN IMMEDIATE').run();
    const started = performance.now();
    const res = await call(`/api/v1/consumables/${item}`, { headers: { 'X-Api-Key': key } });
    const ms = performance.now() - started;
    db.prepare('ROLLBACK').run();
    db.close();
    assert.equal(res.status, 200);
    assert.ok(ms >= 150 && ms < 1_500, `answered after ${ms} ms`);
    assert.equal(keyRow(file, id)!['LastUsedAt'], null);
    await call(`/api/v1/consumables/${item}`, { headers: { 'X-Api-Key': key } });
    assert.equal(keyRow(file, id)!['LastUsedAt'], efText(NOW));
});

test('/internal/apikey/check: 200 {ok, name} or the v1 refusal itself; a broken body 400; no database 503', async (t) => {
    const file = stepDb(t, 'api');
    const { call } = stepApp(file);
    const good = addKey(file, 'Lager "Süd"'), off = addKey(file, 'off', { enabled: false });
    const check = (body: unknown) => call(CHECK, { method: 'POST', body }).then(answer);
    const yes = [200, JSON_TYPE, '{"ok":true,"name":"Lager \\u0022S\\u00FCd\\u0022"}'];
    assert.deepEqual(await check({ apiKey: good.key, authorization: '' }), yes);
    assert.deepEqual(await check({ apiKey: '', authorization: `Bearer ${good.key}` }), yes);
    assert.deepEqual(await check({ apiKey: '', authorization: '' }), json(401, MISSING));
    assert.deepEqual(await check({}), json(401, MISSING));
    assert.deepEqual(await check({ apiKey: 'inv_nope' }), json(401, INVALID));
    assert.deepEqual(await check({ apiKey: off.key }), json(403, DISABLED));
    setting(file, 'module.api.enabled', 'false');
    assert.deepEqual(await check({ apiKey: good.key }), [404, JSON_TYPE, OFF_TEXT]);
    setting(file, 'module.api.enabled', 'true');
    // Three were taken above (the refusal of the module counts too); the clock stands still
    for (let i = 3; i < BURST; i++) assert.equal((await check({ apiKey: good.key }))[0], 200, String(i));
    const limited = await call(CHECK, { method: 'POST', body: { apiKey: good.key } });
    assert.deepEqual([limited.status, limited.headers.get('retry-after'), await limited.json()], [429, '1',
        { error: { code: 'RATE_LIMITED', message: 'Too many requests for this API key. Wait 1 seconds and try again.' } }]);
    for (const body of ['{', '[]', 'null', '"x"', { apiKey: 5 }, { authorization: {} }])
        assert.deepEqual(await check(body), [400, null, ''], JSON.stringify(body));
    assert.deepEqual(await answer(await call(CHECK, { method: 'POST', body: {}, key: 'wrong' })), [401, null, ''], 'the internal key');
    assert.deepEqual(await answer(await stepApp(null).call(CHECK, { method: 'POST', body: { apiKey: good.key } })), [503, null, '']);
});
