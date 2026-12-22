// lib/guard.ts moduleRefused (#65 step 9): a route of a module that is off answers an empty 404.
import assert from 'node:assert/strict';
import test from 'node:test';
import { Hono } from 'hono';
import { dbAccess, type DbAccess } from '../src/lib/db-access.ts';
import { moduleRefused } from '../src/lib/guard.ts';
import { MODULES } from '../src/modules/registry.ts';
import { reportDb } from './report-helpers.ts';

async function ask(db: DbAccess | null, key: string): Promise<Response> {
    const app = new Hono();
    app.get('/', (c) => moduleRefused(c, db, key) ?? c.text('on'));
    return app.request('/');
}

test('without the database the answer is 503, never on', async () => {
    const response = await ask(null, 'lookup');
    assert.deepEqual([response.status, await response.text()], [503, '']);
});

test('a module without a stored switch counts as the registry says', async (t) => {
    const db = dbAccess(reportDb(t).file);
    for (const { key, enabledByDefault } of MODULES) assert.equal((await ask(db, key)).status, enabledByDefault ? 200 : 404, key);
    assert.ok(MODULES.some((m) => m.enabledByDefault) && MODULES.some((m) => !m.enabledByDefault));
});

test('a stored switch decides: off is an empty 404 without a type, on goes on', async (t) => {
    const seed = reportDb(t);
    const db = dbAccess(seed.file);
    for (const { key } of MODULES) seed.add('AppSettings', { Key: `module.${key}.enabled`, Value: 'false' });
    for (const { key } of MODULES) {
        const response = await ask(db, key);
        assert.deepEqual([response.status, await response.text(), response.headers.get('Content-Type'), response.headers.get('Content-Length')], [404, '', null, '0'], key);
    }
    seed.run("UPDATE AppSettings SET Value = 'true'");
    for (const { key } of MODULES) assert.equal(await (await ask(db, key)).text(), 'on', key);
});
