// No API key leaves the Public API (#65 step 7h, server/README.md "Public API"): a run through every key route, every
// v1 read and stock POST, with a known key and with keys that fail every way, captures every log line
// and every answer but the ones that create or rotate a key and the list of prefixes, and none holds a key, its hash, its base64 body
// or its prefix.
import assert from 'node:assert/strict';
import test from 'node:test';
import { hashKey } from '../src/modules/public-api/keys.ts';
import { open } from './signin-helpers.ts';
import { addConsumable, addKey, rows, sql, stepApp, stepDb } from './public-api-helpers.ts';
import { setting } from './step7-helpers.ts';

test('no log line and no answer but the one that makes it holds a key, its hash, its body or its prefix', async (t) => {
    const file = stepDb(t, 'api');
    const lines: string[] = [];
    const { call, time } = stepApp(file, undefined, undefined, { log: (level, msg, fields) => lines.push(JSON.stringify([level, msg, fields])) });
    const item = addConsumable(file, 'Glue', { sku: 'G-1' });
    const known = addKey(file, 'known');
    const off = addKey(file, 'off', { enabled: false });
    const secrets = [known.key, off.key];
    const answers: string[] = [];
    const keep = async (res: Response) => answers.push(`${res.status} ${JSON.stringify([...res.headers])} ${await res.text()}`);

    // Made and rotated by the routes: their answers hold the key once, by design
    const made = await (await call('/api/apikeys', { method: 'POST', body: { name: 'made' } })).json() as { id: number; key: string };
    const rotated = await (await call(`/api/apikeys/${made.id}/rotate`, { method: 'POST', body: { graceHours: 1 } })).json() as { key: string };
    secrets.push(made.key, rotated.key);
    // The list shows each key's prefix by design (the Settings page); never a key or a hash
    const list = await (await call('/api/apikeys')).text();
    for (const key of secrets) assert.ok(!list.includes(key) && !list.includes(hashKey(key)) && !list.includes(key.slice(4)));
    await keep(await call(`/api/apikeys/${known.id}/enabled`, { method: 'POST', body: { enabled: true } }));

    const tries = [...secrets, `${known.key}x`, `${known.key},${known.key}`, 'inv_' + 'z'.repeat(43)];
    for (let round = 0; round < 2; round++) {
        for (const key of tries) {
            for (const path of ['/api/v1/consumables?q=gl', `/api/v1/consumables/${item}`, '/api/v1/consumables/by-sku/G-1', '/api/v1/consumables/999'])
                for (const headers of [{ 'X-Api-Key': key }, { Authorization: `Bearer ${key}` }] as Record<string, string>[]) await keep(await call(path, { headers }));
            await keep(await call(`/api/v1/consumables/${item}/consume`, { method: 'POST', body: { quantity: 1, notes: 'n' }, headers: { 'X-Api-Key': key } }));
        }
        // Then with the module off, a lock that makes the touch give up, and a minute later
        setting(file, 'module.api.enabled', round === 0 ? 'false' : 'true');
        time.add(61_000);
    }
    const db = open(file);
    db.prepare('BEGIN IMMEDIATE').run();
    await keep(await call(`/api/v1/consumables/${item}`, { headers: { 'X-Api-Key': known.key } }));
    db.prepare('ROLLBACK').run();
    db.close();
    for (let i = 0; i < 700; i++) await call(`/api/v1/consumables/${item}`, { headers: { 'X-Api-Key': known.key } });
    await keep(await call(`/api/v1/consumables/${item}`, { headers: { 'X-Api-Key': known.key } }));
    // The table holds the hashes and the prefixes, never a key or its body
    const stored = JSON.stringify(rows(file, 'SELECT * FROM ApiKeys'));
    for (const key of secrets) assert.ok(!stored.includes(key) && !stored.includes(key.slice(4)));
    sql(file, 'DELETE FROM ApiKeys');
    await keep(await call(`/api/v1/consumables/${item}`, { headers: { 'X-Api-Key': known.key } }));

    assert.ok(lines.length > 0, 'the invalid keys were logged');
    assert.ok(answers.some((a) => a.startsWith('429 ')), 'the rate was reached');
    const needles = secrets.flatMap((key) => [key, key.slice(4), hashKey(key), key.slice(0, 8)]);
    for (const text of [...lines, ...answers])
        for (const needle of needles) assert.ok(!text.includes(needle), `${needle.slice(0, 6)}... in ${text.slice(0, 200)}`);
});

test('the warning about invalid keys: one a minute, with the count', async (t) => {
    const file = stepDb(t, 'api');
    const lines: unknown[] = [];
    const { call, time } = stepApp(file, undefined, undefined, { log: (level, msg, fields) => lines.push([level, msg, fields]) });
    const get = () => call('/api/v1/consumables', { headers: { 'X-Api-Key': 'inv_nope' } });
    for (let i = 0; i < 5; i++) await get();
    time.add(59_999);
    await get();
    time.add(1);
    await get();
    await get();
    const warn = 'Public API requests with a key that is not valid';
    assert.deepEqual(lines, [['warn', warn, { count: 1 }], ['warn', warn, { count: 6 }]]);
});
