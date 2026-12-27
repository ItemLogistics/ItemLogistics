// What a request gets while PostgreSQL cannot be reached (src/lib/db-access.ts notNow, #50): 503 with a sentence that says whether to try
// again, on pages, the app's own routes and the Public API; and a message is not thrown away because its settings could not be read.
import assert from 'node:assert/strict';
import test from 'node:test';
import { createApp, KEY_HEADER, ROLES_HEADER } from '../src/app.ts';
import { ConnectError, Lost, NotKnown, PostgresError } from '../src/db/postgres/errors.ts';
import { fanOut } from '../src/db/notify-queue.ts';
import { withImmediate } from '../src/db/db.ts';
import { dbAccess, notNow, type DbAccess } from '../src/lib/db-access.ts';
import { setValue } from '../src/lib/settings.ts';
import type { Handler, Request } from '../src/modules/settings/types.ts';
import { encodeShell, SHELL_HEADER } from '../src/pages/context.ts';
import { markPage } from '../src/pages/error-page.ts';
import { openDb } from './any-db.ts';
import { notify } from './notify-helpers.ts';
import { assets, context, shell, texts } from './pages-helpers.ts';
import { addConsumable, addKey, stepApp, stepDb } from './public-api-helpers.ts';
import { settingsApp } from './settings-helpers.ts';
import { answer, JSON_TYPE } from './step7-helpers.ts';

const LATER = 'The data is in use right now. Try again.', AWAY = 'The database cannot be reached just now. Try again in a minute.';
const CHECK = 'The connection to the database broke while saving. Check whether the change was saved before repeating it.';
const lost = new Lost('LOST', 'the connection broke'), notKnown = new NotKnown('LOST', 'the connection broke');
const none = new ConnectError('ECONNREFUSED', 'nothing answers there'), busy = new PostgresError('BUSY', 'no connection was free');

test('which errors are answered as "not now"', () => {
    assert.deepEqual([lost, none, busy, new PostgresError('55P03', 'lock timeout'), notKnown].map(notNow), [AWAY, AWAY, LATER, LATER, CHECK]);
    // Neither a fault of a statement nor anything of SQLite, whose routes say it themselves
    assert.deepEqual([new PostgresError('23505', 'twice'), Object.assign(new Error('database is locked'), { errcode: 5 }), new Error('x'), undefined].map(notNow), [null, null, null, null]);
});

test('a page gets the error page and any other route the sentence, in the language of the visitor, both with 503', async () => {
    const key = 'away-test-'.padEnd(43, 'k'), lines: string[] = [], app = createApp(key, texts, (level, msg) => void lines.push(`${level} ${msg}`));
    let error: Error = lost;
    app.get('/page', (c) => { markPage(c, () => context({ lang: 'de', path: '/page', user: null })); throw error; });
    app.post('/api/x', () => { throw error; });
    const headers = { [KEY_HEADER]: key, 'X-Internal-Culture': 'de' };
    const [page, short] = [await app.request('/page', { headers }), await app.request('/api/x', { method: 'POST', headers })];
    assert.deepEqual([page.status, (await page.text()).includes(texts.translator('de')('Something went wrong'))], [503, true]);
    assert.deepEqual(await answer(short), [503, JSON_TYPE, '{"error":"Die Datenbank ist gerade nicht erreichbar. In einer Minute noch einmal versuchen."}']);
    error = notKnown;
    assert.deepEqual(await answer(await app.request('/api/x', { method: 'POST', headers })),
        [503, JSON_TYPE, '{"error":"Die Verbindung zur Datenbank ist beim Speichern abgebrochen. Vor einem neuen Versuch prüfen, ob die Änderung gespeichert wurde."}']);
    assert.deepEqual(lines, Array(3).fill('error request failed'));
});

test('a page of a signed-in visitor, whose frame needs the database too: the error page without that frame, with the request id', async (t) => {
    const key = 'away-test-'.padEnd(43, 'k'), lines: unknown[] = [], file = stepDb(t, 'reports');
    const db: DbAccess = { ...dbAccess(file), read: () => { throw none; }, readPaged: async () => { throw none; } };
    const app = createApp(key, texts, (level, msg, fields = {}) => void lines.push([level, msg, fields['requestId']]), { db, assets });
    app.get('/api/x', () => { throw none; });
    // The page itself, the guard of its module, and one that is no page
    for (const path of ['/Inventory', '/Reports']) {
        const headers = { [KEY_HEADER]: key, 'X-Internal-Culture': 'de', [ROLES_HEADER]: 'Admin', [SHELL_HEADER]: encodeShell(shell({ user: {}, trace: 'TRACE-9', path })) };
        const page = await app.request(path, { headers }), text = await page.text();
        assert.deepEqual([page.status, page.headers.get('Content-Type'), page.headers.get('Cache-Control')], [503, 'text/html; charset=utf-8', 'no-cache,no-store'], path);
        assert.ok(text.includes(texts.translator('de')('Something went wrong')) && text.includes('<code>TRACE-9</code>') && !text.includes('id="app-wrapper"'), path);
        assert.deepEqual(lines.splice(0), [['error', 'request failed', 'TRACE-9']]);
    }
    assert.deepEqual(await answer(await app.request('/api/x', { headers: { [KEY_HEADER]: key } })), [503, JSON_TYPE, `{"error":"${AWAY}"}`]);
});

test('a change of the settings that is saved, and then the database is gone: never the sentence to try again', async (t) => {
    for (const error of [lost, none, busy]) {
        const handler = { roles: ['Admin'], refusal: 'page', body: 'form', run: async (r: Request) => { await r.write((db) => setValue(db, 'k', 'v', new Date())); throw error; } } as unknown as Handler;
        const { app, request, lines } = settingsApp(t, { tables: { tabs: [], get: {}, post: { Try: handler } } });
        const answers: (string | null)[] = [];
        app.onError((thrown, c) => { answers.push(notNow(thrown)); return c.body(null, 500); });
        assert.equal((await app.request(request('?handler=Try', { form: {} }))).status, 500);
        assert.deepEqual([answers, lines.map((l) => l['event'])], [[null], ['settings-after-save']]);
    }
});

test('the Public API: DATABASE_BUSY only when nothing was booked, another code when nobody knows', async (t) => {
    const file = stepDb(t, 'api'), item = addConsumable(file, 'Glue', { quantity: 9 }), { key } = addKey(file, 'shop');
    const said = async (error: Error, what: 'write' | 'read' = 'write') => {
        const fails = (): never => { throw error; }, { call } = stepApp(file, undefined, (db): DbAccess => ({ ...db, ...(what === 'write' ? { write: async () => fails() } : { read: fails }) }));
        const [status, , body] = await answer(await call(`/api/v1/consumables/${item}/consume`, { method: 'POST', body: { quantity: 1 }, headers: { 'X-Api-Key': key } }));
        return [status, (JSON.parse(body) as { error: unknown }).error];
    };
    const nothing = { code: 'DATABASE_BUSY', message: 'The data is in use right now. Nothing was booked. Try again.' }, later = { code: 'DATABASE_BUSY', message: AWAY };
    assert.deepEqual([await said(busy), await said(lost), await said(none), await said(notKnown)], [[503, nothing], [503, later], [503, later], [503, { code: 'RESULT_UNKNOWN', message: CHECK }]]);
    assert.deepEqual(await said(none, 'read'), [503, later], 'the key could not be looked up');
});

test('the queue: an error of the database is no fault of the message, so its fan-out is taken back whole', (t) => {
    const file = stepDb(t, 'webhooks');
    notify(file, 'event', 'item.created', {});
    const db = openDb(file);
    t.after(() => db.close());
    const out = (error: Error) => withImmediate(db, () => fanOut(db, 0, () => { throw error; }, 200, 100));
    assert.throws(() => out(lost), (error) => error === lost);
    assert.equal(out(new Error('a bad row')).bad.length, 1);
});
