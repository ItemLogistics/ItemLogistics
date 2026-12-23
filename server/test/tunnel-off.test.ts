// The routes of the tunnels (hosting/tunnel/routes.ts, #65 step 12) on a server that has no tunnels: the network tab gets
// its state, every start is refused, and a stop does nothing.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createApp, CULTURE_HEADER, KEY_HEADER } from '../src/app.ts';
import type { HostState } from '../src/hosting/host-state.ts';
import { dbAccess } from '../src/lib/db-access.ts';
import { parts } from './front-call-helpers.ts';
import { newKey } from './helpers.ts';
import { texts } from './pages-helpers.ts';
import { signinDb } from './signin-helpers.ts';

test('a server without tunnels says "Stopped", refuses each start and makes no key', async (t) => {
    const file = signinDb(t);
    const info = { version: 'dev', repository: '', proxy: { enabled: true, redirectToTls: false }, httpPort: 5050, supervised: false };
    const host: HostState = { app: info, tunnel: () => ({ state: 'Stopped', url: null, error: null }), stopTunnel: async () => {} };
    const key = newKey();
    const app = createApp(key, texts, () => {}, { sessions: parts(file).sessions, db: dbAccess(file), host, hosting: true });
    const ask = async (method: string, name: string, roles = 'Admin'): Promise<[number, string]> => {
        const answer = await app.request(`/api/tunnel/${name}`, { method, headers: {
            [KEY_HEADER]: key, [CULTURE_HEADER]: 'en', 'X-Internal-User-Id': '1', 'X-Internal-User': 'admin', 'X-Internal-Roles': roles, 'Content-Type': 'application/json',
        }, ...(method === 'POST' ? { body: '{"token":"x","subdomain":"y"}' } : {}) });
        return [answer.status, await answer.text()];
    };
    assert.deepEqual(await ask('GET', 'status'), [200, '{"state":"Stopped","url":null,"error":null}']);
    for (const name of ['start-quick', 'start-named', 'start-localtunnel', 'start-serveo'])
        assert.deepEqual(await ask('POST', name), [403, '{"error":"Tunnels are turned off."}'], name);
    assert.deepEqual(await ask('POST', 'stop'), [200, '']);
    assert.deepEqual(await ask('POST', 'generate-serveo-key'), [503, '']);
    assert.deepEqual(await ask('GET', 'status', 'Staff'), [403, '']);
});
