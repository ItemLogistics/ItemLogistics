// The API keys in Node (src/modules/public-api/keys.ts, #65 step 7h): the key format, its hash and prefix, the
// management routes with .NET's binding answers (Production: 415 and 400 without a body, after the module check), the
// texts, the grace of a rotation and its edges, and the list, as ApiKeyEndpoints and ApiKeyRepository answered (the
// records of tests/contract/expected hold the answers .NET gave).
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { hashKey, newKey } from '../src/modules/public-api/keys.ts';
import { addKey, keyRow, rows, stepApp, stepDb, STAMP } from './public-api-helpers.ts';
import { answer, JSON_TYPE, NOW, setting } from './step7-helpers.ts';

const HOUR = 3_600_000;
const efText = (ms: number) => new Date(ms).toISOString().replace('T', ' ').replace('Z', '').replace(/\.?0+$/, '');
const ROUTES: [string, string, unknown][] = [
    ['GET', '/api/apikeys', undefined], ['POST', '/api/apikeys', { name: 'n' }], ['POST', '/api/apikeys/1/rotate', {}],
    ['POST', '/api/apikeys/1/enabled', { enabled: true }], ['POST', '/api/apikeys/1/delete', undefined],
];

test('a key: inv_ and 32 random bytes in base64url (47 characters), its SHA-256 in hex, its first 8 characters', () => {
    const seen = new Set<string>();
    for (let i = 0; i < 50; i++) {
        const { key, hash, prefix } = newKey();
        assert.match(key, /^inv_[A-Za-z0-9_-]{43}$/);
        assert.equal(Buffer.from(key.slice(4), 'base64url').length, 32);
        assert.equal(hash, createHash('sha256').update(Buffer.from(key, 'utf8')).digest('hex'));
        assert.match(hash, /^[0-9a-f]{64}$/);
        assert.equal(prefix, key.slice(0, 8));
        seen.add(key);
    }
    assert.equal(seen.size, 50);
    // UTF-8, as Encoding.UTF8.GetBytes
    assert.equal(hashKey('inv_ä'), createHash('sha256').update(Buffer.from([0x69, 0x6e, 0x76, 0x5f, 0xc3, 0xa4])).digest('hex'));
});

test('every route: Admin only, the key of the .NET app, 503 without a database', async (t) => {
    const file = stepDb(t, 'api');
    const { call } = stepApp(file);
    for (const [method, path, body] of ROUTES) {
        const m = method as 'GET' | 'POST';
        assert.equal((await call(path, { method: m, body, key: null })).status, 401, path);
        for (const roles of ['Manager', 'Staff', 'Viewer', '', 'admin', null])
            assert.deepEqual(await answer(await call(path, { method: m, body, roles })), [403, null, ''], `${path} ${roles}`);
        assert.ok((await call(path, { method: m, body, roles: 'Viewer,Admin' })).status < 500, path);
        assert.equal((await stepApp(null).call(path, { method: m, body })).status, 503, path);
    }
});

test('module off: 404 without a body, whatever is sent; module on: 415 or 400 without a body for one that does not bind', async (t) => {
    const file = stepDb(t, 'api', false);
    const { call } = stepApp(file);
    for (const on of [false, true]) {
        setting(file, 'module.api.enabled', String(on));
        const status = (bound: number): [number, null, string] => [on ? bound : 404, null, ''];
        for (const [, path, body] of ROUTES.filter(([m, p]) => m === 'POST' && !p.endsWith('delete'))) {
            assert.deepEqual(await answer(await call(path, { method: 'POST', body, type: 'text/plain' })), status(415), path);
            for (const bad of ['', 'null', '{']) assert.deepEqual(await answer(await call(path, { method: 'POST', body: bad })), status(400), `${path} "${bad}"`);
            if (!on) assert.deepEqual(await answer(await call(path, { method: 'POST', body })), [404, null, ''], path);
        }
    }
    setting(file, 'module.api.enabled', 'false');
    assert.deepEqual(await answer(await call('/api/apikeys', {})), [404, null, '']);
    assert.deepEqual(await answer(await call('/api/apikeys/1/delete', { method: 'POST' })), [404, null, '']);
    assert.deepEqual(rows(file, 'SELECT * FROM ApiKeys'), []);
});

test('create: the name trimmed, required and at most 60 characters; the key answered once, only its hash stored', async (t) => {
    const file = stepDb(t, 'api');
    const { call } = stepApp(file);
    const create = (body: unknown, culture = 'en') => call('/api/apikeys', { method: 'POST', body, culture }).then(answer);
    const required = { error: 'Give the key a name so you can tell it apart later.' };
    for (const body of [{}, { name: null }, { name: '' }, { name: ' \t　' }, { NAME: '  ' }])
        assert.deepEqual(await create(body), [400, JSON_TYPE, JSON.stringify(required)], JSON.stringify(body));
    assert.deepEqual(await create({ name: 'x'.repeat(61) }), [400, JSON_TYPE, JSON.stringify({ error: 'Name must be 60 characters or fewer.' })]);
    // German, and written with the minimal API's relaxed encoder (ü as it is), as Results.BadRequest wrote it
    const de = await create({ name: '' }, 'de');
    assert.deepEqual([de[0], JSON.parse(de[2])], [400, { error: 'Dem Schlüssel einen Namen geben, um ihn später wiederzuerkennen.' }]);
    assert.match(de[2], /Schlüssel/);
    assert.deepEqual(await create({ name: 'x'.repeat(61) }, 'de'), [400, JSON_TYPE, '{"error":"Der Name darf höchstens 60 Zeichen lang sein."}']);
    assert.equal((await create({ name: 5 }))[0], 400, 'a number is no string');
    const [status, type, text] = await create({ name: `  ${'y'.repeat(60)} ` });
    assert.deepEqual([status, type], [200, JSON_TYPE]);
    const body = JSON.parse(text) as { success: boolean; id: number; key: string };
    assert.deepEqual(Object.keys(body), ['success', 'id', 'key']);
    assert.deepEqual([body.success, body.id], [true, 1]);
    assert.deepEqual(rows(file, 'SELECT * FROM ApiKeys'), [{ Id: 1, Name: 'y'.repeat(60), KeyHash: hashKey(body.key), Prefix: body.key.slice(0, 8),
        Enabled: 1, CreatedAt: efText(NOW), LastUsedAt: null, RotatedAt: null, PreviousKeyHash: null, PreviousKeyExpiresAt: null }]);
});

test('rotate: grace clamped to 0 to 720 hours, from a number or a string; the old hash kept for it; an unknown key 404', async (t) => {
    const file = stepDb(t, 'api');
    const { call, time } = stepApp(file);
    const rotate = (id: number, body: unknown) => call(`/api/apikeys/${id}/rotate`, { method: 'POST', body }).then(answer);
    for (const [hours, kept] of [[24, 24], ['24', 24], [-5, 0], [0, 0], [721, 720], [100_000, 720]] as const) {
        const { id, hash } = addKey(file, `rot${String(hours)}`);
        time.add(1_000);
        const [status, type, text] = await rotate(id, { GraceHours: hours });
        assert.deepEqual([status, type], [200, JSON_TYPE], String(hours));
        const body = JSON.parse(text) as Record<string, unknown>;
        assert.deepEqual(Object.keys(body), ['success', 'id', 'key', 'oldKeyValidUntil']);
        const until = kept > 0 ? new Date(time.now() + kept * HOUR).toISOString() : null;
        assert.deepEqual([body['success'], body['id'], body['oldKeyValidUntil']], [true, id, until], String(hours));
        const row = keyRow(file, id)!;
        assert.deepEqual([row['KeyHash'], row['Prefix'], row['RotatedAt']], [hashKey(String(body['key'])), String(body['key']).slice(0, 8), efText(time.now())]);
        assert.deepEqual([row['PreviousKeyHash'], row['PreviousKeyExpiresAt']], kept > 0 ? [hash, efText(time.now() + kept * HOUR)] : [null, null]);
    }
    // A rotation without grace ends the grace of an earlier one
    const { id } = addKey(file, 'twice');
    await rotate(id, { graceHours: 1 });
    await rotate(id, {});
    assert.deepEqual([keyRow(file, id)!['PreviousKeyHash'], keyRow(file, id)!['PreviousKeyExpiresAt']], [null, null]);
    for (const body of [{ graceHours: '2147483648' }, { graceHours: 1.5 }, { graceHours: null }, { graceHours: true }])
        assert.deepEqual(await rotate(id, body), [400, null, ''], JSON.stringify(body));
    assert.deepEqual(await rotate(999, {}), [404, JSON_TYPE, JSON.stringify({ error: 'Key not found.' })]);
});

test('enabled: {} switches off, an unknown key answers success; delete too', async (t) => {
    const file = stepDb(t, 'api');
    const { call } = stepApp(file);
    const { id } = addKey(file, 'switch');
    const enabled = (body: unknown, to = id) => call(`/api/apikeys/${to}/enabled`, { method: 'POST', body }).then(answer);
    const success = [200, JSON_TYPE, '{"success":true}'];
    assert.deepEqual(await enabled({}), success);
    assert.equal(keyRow(file, id)!['Enabled'], 0);
    assert.deepEqual(await enabled({ ENABLED: true }), success);
    assert.equal(keyRow(file, id)!['Enabled'], 1);
    assert.deepEqual(await enabled({ enabled: 'true' }), [400, null, ''], 'a bool is never a string');
    assert.deepEqual(await enabled({ enabled: false }, 999), success);
    assert.deepEqual(await answer(await call('/api/apikeys/999/delete', { method: 'POST' })), success);
    assert.deepEqual(await answer(await call(`/api/apikeys/${id}/delete`, { method: 'POST' })), success);
    assert.deepEqual(rows(file, 'SELECT * FROM ApiKeys'), []);
});

test('the list: in Id order, the dates as the API writes them, the grace only while it runs', async (t) => {
    const file = stepDb(t, 'api');
    const { call } = stepApp(file);
    addKey(file, 'plain', { lastUsedAt: '2026-12-15 11:59:00.1234567' });
    addKey(file, 'inside', { previous: 'old', expires: efText(NOW + 1) });
    addKey(file, 'past', { previous: 'old2', expires: efText(NOW), enabled: false });
    const [status, type, text] = await answer(await call('/api/apikeys'));
    assert.deepEqual([status, type], [200, JSON_TYPE]);
    const created = `${STAMP.replace(' ', 'T')}.000Z`;
    assert.deepEqual(JSON.parse(text), [
        { id: 1, name: 'plain', prefix: 'inv_plai', enabled: true, createdAt: created, lastUsedAt: '2026-12-15T11:59:00.123Z', rotatedAt: null,
            graceActive: false, graceExpiresAt: null },
        { id: 2, name: 'inside', prefix: 'inv_insi', enabled: true, createdAt: created, lastUsedAt: null, rotatedAt: null, graceActive: true,
            graceExpiresAt: new Date(NOW + 1).toISOString() },
        { id: 3, name: 'past', prefix: 'inv_past', enabled: false, createdAt: created, lastUsedAt: null, rotatedAt: null, graceActive: false,
            graceExpiresAt: null },
    ]);
});
