// POST /api/updates/check (lib/update-check.ts, #65 step 11): the answers with the switch on and off, for whom, and that nothing
// goes out for them. createApp has the route once the route table does.
import assert from 'node:assert/strict';
import dgram from 'node:dgram';
import dns from 'node:dns';
import net from 'node:net';
import { test } from 'node:test';
import { Hono } from 'hono';
import { createApp, CULTURE_HEADER, KEY_HEADER, ROLES_HEADER } from '../src/app.ts';
import { hostUnderDotnet } from '../src/hosting/under-dotnet.ts';
import type { AppInfo } from '../src/lib/app-info.ts';
import { dbAccess, type DbAccess } from '../src/lib/db-access.ts';
import { registerUpdateCheck, UPDATE_CHECK_PATH, UPDATES_KEY, updatesConfigured } from '../src/lib/update-check.ts';
import { FORWARDED, type Forwarded } from '../src/routes/forwarded.ts';
import { setting } from './notify-helpers.ts';
import { texts } from './pages-helpers.ts';
import { signinDb } from './signin-helpers.ts';
import { answer, JSON_TYPE } from './step7-helpers.ts';

const APP: AppInfo = { version: '26.1222.0735-il', repository: 'someone/app', proxy: { enabled: false, redirectToTls: false }, httpPort: 5050, supervised: true };
const NONE = '{"hasUpdate":false,"latestVersion":null,"releaseUrl":null,"currentVersion":"26.1222.0735-il"}';

function check(db: DbAccess | null, app = APP) {
    const hono = new Hono();
    registerUpdateCheck(hono, db, texts, app);
    return async (roles: string | null = 'Admin', lang = 'en') => answer(await hono.request(UPDATE_CHECK_PATH, {
        method: 'POST', headers: { [CULTURE_HEADER]: lang, ...(roles === null ? {} : { [ROLES_HEADER]: roles }) },
    }));
}

test('the answer with the switch on and off, with and without a repository; nothing goes out', async (t) => {
    const outgoing = [
        t.mock.method(net.Socket.prototype, 'connect'), t.mock.method(dgram.Socket.prototype, 'connect'), t.mock.method(dgram.Socket.prototype, 'send'),
        t.mock.method(dns, 'lookup'), t.mock.method(globalThis, 'fetch'),
    ];
    const file = signinDb(t);
    for (const app of [APP, { ...APP, repository: '' }]) {
        const ask = check(dbAccess(file), app);
        for (const stored of [null, 'true']) {
            setting(file, UPDATES_KEY, stored);
            assert.deepEqual(await ask(), [200, JSON_TYPE, NONE]);
        }
        setting(file, UPDATES_KEY, 'false');
        assert.deepEqual(await ask(), [403, JSON_TYPE, '{"error":"The update check is turned off."}']);
        assert.deepEqual(await ask('Admin', 'de'), [403, JSON_TYPE, JSON.stringify({ error: texts.translator('de')('The update check is turned off.') })]);
    }
    assert.notEqual(texts.translator('de')('The update check is turned off.'), 'The update check is turned off.');
    assert.deepEqual(outgoing.map((m) => m.mock.callCount()), [0, 0, 0, 0, 0]);
    assert.deepEqual([updatesConfigured(APP), updatesConfigured({ ...APP, repository: '' })], [true, false]);
});

test('any signed-in visitor may ask; 403 without a sign-in, 503 without a database', async (t) => {
    const ask = check(dbAccess(signinDb(t)));
    for (const role of ['Admin', 'Manager', 'Viewer', 'Staff']) assert.equal((await ask(role))[0], 200, role);
    assert.deepEqual(await ask(null), [403, null, '']);
    assert.deepEqual(await check(null)(), [503, null, '']);
});

test('createApp answers it, with the version of its host, once the route table has it', async (t) => {
    const key = 'update-check-test-'.padEnd(43, 'k');
    const db = dbAccess(signinDb(t));
    const ask = async () => answer(await createApp(key, texts, () => {}, { db, host: hostUnderDotnet(APP) })
        .request(UPDATE_CHECK_PATH, { method: 'POST', headers: { [KEY_HEADER]: key, [ROLES_HEADER]: 'Viewer' } }));
    const table = FORWARDED as Forwarded[];
    const before = [...table];
    t.after(() => void table.splice(0, table.length, ...before));
    table.splice(0, table.length, ...before.filter((r) => r.pattern !== UPDATE_CHECK_PATH));
    assert.equal((await ask())[0], 404);
    table.push({ method: 'POST', pattern: UPDATE_CHECK_PATH, roles: '*' });
    assert.deepEqual(await ask(), [200, JSON_TYPE, NONE]);
});
