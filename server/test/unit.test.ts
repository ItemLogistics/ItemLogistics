// In-process tests of the parts: settings, the internal key, the app.

import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp, KEY_HEADER } from '../src/app.ts';
import { cleanUpTimes, ConfigError } from '../src/config.ts';
import { keyCheck } from '../src/key.ts';
import { repositoryTexts } from './texts-helpers.ts';

const KEY = 'k'.repeat(43);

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

test('the app answers with the key, 401 without it and 404 for an unknown path', async () => {
    const lines: string[] = [];
    const app = createApp(KEY, repositoryTexts(), (_level, msg) => lines.push(msg));
    const withKey = { headers: { [KEY_HEADER]: KEY } };
    assert.equal((await app.request('/i18n/de.js', withKey)).status, 200);
    assert.equal((await app.request('/i18n/de.js')).status, 401);
    assert.equal((await app.request('/i18n/de.js', { headers: { [KEY_HEADER]: 'x' } })).status, 401);
    assert.equal((await app.request('/i18n/de.js', { headers: { [KEY_HEADER]: KEY.toUpperCase() } })).status, 401);
    // What earlier versions had for the program in front
    for (const path of ['/Nothing', '/internal/health', '/internal/layout', '/internal/session/check', '/test/node-echo']) for (const method of ['GET', 'POST']) {
        const missing = await app.request(path, { method, ...withKey });
        assert.deepEqual([missing.status, await missing.text()], [404, ''], `${method} ${path}`);
    }
    assert.equal((await app.request('/Nothing', { method: 'HEAD' })).status, 401);
    assert.equal(lines.length, 4);
    assert.ok(lines.every((l) => !l.includes(KEY)));
});
