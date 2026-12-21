// In-process tests of the parts: settings, key handling, the HTTP app.

import test from 'node:test';
import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import { createApp, CULTURE_HEADER, KEY_HEADER, TEST_PATH } from '../src/app.ts';
import { cleanUpTimes, ConfigError, HOSTNAME, loadConfig } from '../src/config.ts';
import { KeyError, keyCheck, watchStdin } from '../src/key.ts';
import { repositoryTexts } from './texts-helpers.ts';

const KEY = 'k'.repeat(43);

test('the port is 0 unless ITEMLOGISTICS_NODE_PORT is set', () => {
    assert.deepEqual(loadConfig({}), { hostname: HOSTNAME, port: 0 });
    assert.deepEqual(loadConfig({ ITEMLOGISTICS_NODE_PORT: '' }), { hostname: '127.0.0.1', port: 0 });
    assert.deepEqual(loadConfig({ ITEMLOGISTICS_NODE_PORT: '7160' }), { hostname: '127.0.0.1', port: 7160 });
    assert.equal(loadConfig({ ITEMLOGISTICS_NODE_PORT: '0' }).port, 0);
    for (const bad of ['x', '1.5', '-1', '65536', '123456', ' 80', '5050', '5051'])
        assert.throws(() => loadConfig({ ITEMLOGISTICS_NODE_PORT: bad }), ConfigError, bad);
});

test('the session clean-up keeps its times unless ITEMLOGISTICS_NODE_CLEANUP_MS is set', () => {
    assert.equal(cleanUpTimes({}), undefined);
    assert.equal(cleanUpTimes({ ITEMLOGISTICS_NODE_CLEANUP_MS: '' }), undefined);
    assert.deepEqual(cleanUpTimes({ ITEMLOGISTICS_NODE_CLEANUP_MS: '50' }), { firstMs: 50, everyMs: 50 });
    assert.deepEqual(cleanUpTimes({ ITEMLOGISTICS_NODE_CLEANUP_MS: '86400000' }), { firstMs: 86_400_000, everyMs: 86_400_000 });
    for (const bad of ['0', '-1', '1.5', 'x', ' 5', '86400001', '123456789'])
        assert.throws(() => cleanUpTimes({ ITEMLOGISTICS_NODE_CLEANUP_MS: bad }), ConfigError, bad);
});

test('the key check accepts only the exact key, whatever the length of the guess', () => {
    const matches = keyCheck(KEY);
    assert.equal(matches(KEY), true);
    for (const wrong of [undefined, '', 'k', KEY.slice(1), KEY + 'k', KEY.replace(/k$/, 'K'), 'x'.repeat(10_000)])
        assert.equal(matches(wrong), false, String(wrong).slice(0, 12));
});

async function readKey(chunks: (string | null)[], timeoutMs = 1000): Promise<string> {
    const input = new PassThrough();
    const stdin = watchStdin(input, timeoutMs);
    for (const chunk of chunks) chunk === null ? input.end() : input.write(chunk);
    return stdin.key;
}

test('the key is the first stdin line, also when it comes in pieces', async () => {
    assert.equal(await readKey([`${KEY}\n`]), KEY);
    assert.equal(await readKey([KEY.slice(0, 5), KEY.slice(5), '\r\n', 'more input\n']), KEY);
    assert.equal(await readKey([`${KEY}\n`, null]), KEY);
});

test('a missing, short, long or late key is refused', async () => {
    await assert.rejects(readKey([null]), KeyError);
    await assert.rejects(readKey([KEY], 100), KeyError); // the line never ends
    await assert.rejects(readKey(['short\n']), KeyError);
    await assert.rejects(readKey([`${'k'.repeat(257)}\n`]), KeyError);
    await assert.rejects(readKey(['x'.repeat(2000)]), /too long/);
    await assert.rejects(readKey([`${KEY.slice(0, 20)} ${KEY.slice(20)}\n`]), KeyError);
    await assert.rejects(readKey([], 50), /within 50 ms/);
});

test('stdin end is reported after the key', async () => {
    const input = new PassThrough();
    const stdin = watchStdin(input, 1000);
    input.end(`${KEY}\n`);
    assert.equal(await stdin.key, KEY);
    await stdin.closed;
});

test('the app answers /internal/health with the key, 401 without it and 404 elsewhere', async () => {
    const lines: string[] = [];
    const app = createApp(KEY, repositoryTexts(), (_level, msg) => lines.push(msg));
    const withKey = { headers: { [KEY_HEADER]: KEY } };
    const ok = await app.request('/internal/health', withKey);
    assert.equal(ok.status, 200);
    assert.equal(await ok.text(), 'ok');
    assert.equal((await app.request('/internal/health')).status, 401);
    assert.equal((await app.request('/internal/health', { headers: { [KEY_HEADER]: 'x' } })).status, 401);
    assert.equal((await app.request('/internal/health', { method: 'POST', ...withKey })).status, 404);
    // Not a route of Node (/ is the dashboard since #65 step 8g)
    const missing = await app.request('/Nothing', withKey);
    assert.equal(missing.status, 404);
    assert.equal(await missing.text(), '');
    assert.equal((await app.request('/Nothing', { method: 'HEAD' })).status, 401);
    assert.equal(lines.length, 3);
    assert.ok(lines.every((l) => !l.includes(KEY)));
});

test('the test route names what reached it, never a header value, and needs the key', async () => {
    const app = createApp(KEY, repositoryTexts(), () => {});
    assert.equal((await app.request(TEST_PATH)).status, 401);
    const res = await app.request(TEST_PATH, {
        headers: { [KEY_HEADER]: KEY, [CULTURE_HEADER]: 'de', 'X-Forwarded-For': '10.0.0.1', Accept: 'text/plain' },
    });
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('X-Internal-Echo'), 'node');
    const body = await res.text();
    assert.deepEqual(JSON.parse(body), {
        server: 'node', culture: 'de', internal: ['x-internal-culture', 'x-internal-key'], proxy: ['x-forwarded-for'], execArgv: process.execArgv,
    });
    assert.ok(!body.includes(KEY));
    assert.equal((await app.request(TEST_PATH, { method: 'POST', headers: { [KEY_HEADER]: KEY } })).status, 404);
});
