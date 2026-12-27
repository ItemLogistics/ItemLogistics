// The notification routes of Node (src/notify/routes.ts): the two Test buttons, answered as the .NET handlers answered
// them (the shapes recorded in tests/contract/expected). The mail routes: mail-routes.test.ts.
import assert from 'node:assert/strict';
import test from 'node:test';
import { createApp } from '../src/app.ts';
import { routeInt } from '../src/lib/answers.ts';
import type { NotifyContext } from '../src/notify/sender.ts';
import { accessTo, openDb, type At } from './any-db.ts';
import { freePort, newKey } from './helpers.ts';
import { addEndpoint, fact, notifyDb, NOW, receiver, rows, SECOND, setting, sql, type LogLine } from './notify-helpers.ts';
import { contractRecords, repositoryTexts } from './texts-helpers.ts';

const KEY = newKey();
const JSON_TYPE = 'application/json; charset=utf-8';

function app(t: { after(fn: () => void): void }, file: At | null) {
    const lines: LogLine[] = [];
    const log = (level: string, msg: string, fields = {}) => void lines.push({ level, msg, ...fields });
    const ctx: NotifyContext | null = file === null ? null : { place: file, second: SECOND, outbound: 'loopback', now: () => NOW, log };
    const hono = createApp(KEY, repositoryTexts(), log, { notify: ctx, db: file === null ? null : accessTo(file) });
    const call = (path: string, options: { roles?: string; culture?: string; body?: string; key?: string | null } = {}) => {
        const headers: Record<string, string> = { 'X-Internal-Roles': options.roles ?? 'Admin', 'X-Internal-Culture': options.culture ?? 'en' };
        if (options.key !== null) headers['X-Internal-Key'] = options.key ?? KEY;
        return hono.request(path, { method: 'POST', headers, body: options.body ?? '' });
    };
    return { call, lines };
}

const json = async (res: Response): Promise<unknown> => {
    assert.equal(res.headers.get('content-type'), JSON_TYPE);
    return JSON.parse(await res.text());
};

test('the Test buttons need the key and the Admin role; without a database 503', async (t) => {
    const file = notifyDb(t);
    const { call } = app(t, file);
    for (const path of ['/api/ntfy/test', '/api/webhooks/1/test']) {
        assert.equal((await call(path, { key: null })).status, 401, path);
        assert.equal((await call(path, { key: 'wrong' })).status, 401, path);
        for (const roles of ['', 'Staff', 'Manager,Staff', 'admin']) assert.equal((await call(path, { roles })).status, 403, `${path} ${roles}`);
        assert.equal((await app(t, null).call(path)).status, 503, path);
    }
    assert.equal((await call('/api/ntfy/test', { roles: 'Manager,Admin' })).status, 200);
});

test('ntfy test: no topic, an answer, no answer; the shape .NET recorded; a success opens a paused target', async (t) => {
    const file = notifyDb(t);
    const r = await receiver(t, [{ status: 200 }, { status: 500 }]);
    const { call, lines } = app(t, file);
    assert.deepEqual(await json(await call('/api/ntfy/test')), { ok: false, code: 0 }, 'no topic');
    setting(file, 'ntfy.topic', '  ');
    assert.deepEqual(await json(await call('/api/ntfy/test')), { ok: false, code: 0 }, 'a blank topic');
    setting(file, 'ntfy.server', `${r.base}/`);
    setting(file, 'ntfy.topic', 'push-me');
    sql(file, "INSERT INTO NodeState (Key, Value) VALUES ('notify.targets', ?)",
        JSON.stringify({ 'ntfy:ntfy': { state: 'paused', reason: 'auth', since: 1, retryAt: 1, step: 0, fingerprint: 'x' } }));
    const recorded = contractRecords('writes-ntfy')['ntfy-test|admin|en'] as unknown as { answer: { body: unknown } };
    assert.deepEqual(await json(await call('/api/ntfy/test')), recorded.answer.body);
    assert.equal(fact(file, 'notify.targets'), '{}', 'opened again');
    assert.deepEqual(r.got.map((g) => [g.path, g.headers['title'], g.body]), [['/push-me', 'Test Notification', 'This is a test notification from ItemLogistics.']]);
    assert.deepEqual(await json(await call('/api/ntfy/test')), { ok: false, code: 500 });
    setting(file, 'ntfy.server', `http://127.0.0.1:${await freePort()}`);
    assert.deepEqual(await json(await call('/api/ntfy/test')), { ok: false, code: 0 }, 'no answer');
    assert.deepEqual(lines.filter((l) => l.level !== 'debug').map((l) => [l.level, l.msg, l['result']]), [['warn', 'ntfy test failed', 'refused']]);
});

test('ntfy test: in the language the settings were saved in, whatever that of the page', async (t) => {
    const file = notifyDb(t), r = await receiver(t), { call } = app(t, file);
    setting(file, 'ntfy.server', r.base);
    setting(file, 'ntfy.topic', 'push-me');
    for (const [language, culture] of [['de', 'en'], ['en', 'de'], ['xx', 'de']] as const) {
        setting(file, 'ntfy.language', language);
        await call('/api/ntfy/test', { culture });
    }
    assert.deepEqual(r.got.map((g) => g.body), ['Das ist eine Testnachricht von ItemLogistics.', 'This is a test notification from ItemLogistics.', 'This is a test notification from ItemLogistics.']);
});

test('webhook test: module off 404 without a body; unknown id in the visitor\'s language; the event "test"; LastStatus', async (t) => {
    const file = notifyDb(t);
    const r = await receiver(t, [{ status: 200 }, { status: 503 }]);
    const { call, lines } = app(t, file);
    const id = addEndpoint(file, `${r.base}/hook`, { secret: 's3', enabled: false });
    setting(file, 'module.webhooks.enabled', 'false');
    const off = await call(`/api/webhooks/${id}/test`);
    assert.deepEqual([off.status, off.headers.get('content-type'), await off.text()], [404, null, '']);
    setting(file, 'module.webhooks.enabled', 'true');
    for (const bad of ['abc', '1.5', '99999999999', '0x1']) assert.equal((await call(`/api/webhooks/${bad}/test`)).status, 404, bad);
    assert.deepEqual(await json(await call('/api/webhooks/77/test')), { ok: false, status: 0, error: 'Endpoint not found.' });
    assert.deepEqual(await json(await call('/api/webhooks/77/test', { culture: 'de' })), { ok: false, status: 0, error: 'Endpunkt nicht gefunden.' });

    // A disabled endpoint is tested too, as in .NET; one that gets through opens its target if it was down
    sql(file, "INSERT INTO NodeState (Key, Value) VALUES ('notify.targets', ?)",
        JSON.stringify({ [`webhook:${id}`]: { state: 'down', reason: 'refused', since: 1, retryAt: NOW + 60_000, step: 2, fingerprint: null } }));
    const recorded = contractRecords('writes-webhooks')['webhook-test|admin|en'] as unknown as { answer: { body: unknown } };
    assert.deepEqual(await json(await call(`/api/webhooks/+${id}/test`)), recorded.answer.body);
    const [got] = r.got;
    assert.deepEqual(JSON.parse(got!.body), { event: 'test', timestamp: '2026-12-15T12:00:00Z', data: { message: 'Test delivery from ItemLogistics.' } });
    assert.equal(got!.headers['x-itemlogistics-event'], 'test');
    assert.match(String(got!.headers['x-itemlogistics-signature']), /^sha256=[0-9a-f]{64}$/);
    assert.match(String(got!.headers['x-itemlogistics-delivery']), /^[0-9a-f]{32}$/);
    assert.deepEqual(rows(file, 'SELECT LastStatus, LastSentAt FROM WebhookEndpoints')[0], { LastStatus: '200', LastSentAt: '2026-12-15 12:00:00' });
    assert.equal(fact(file, 'notify.targets'), '{}', 'opened again');
    assert.deepEqual(await json(await call(`/api/webhooks/${id}/test`)), { ok: false, status: 503, error: null });
    assert.equal(rows(file, 'SELECT LastStatus FROM WebhookEndpoints')[0]!['LastStatus'], '503');

    // No answer: a short reason, the row untouched
    sql(file, 'UPDATE WebhookEndpoints SET Url = ?', `http://127.0.0.1:${await freePort()}/x`);
    assert.deepEqual(await json(await call(`/api/webhooks/${id}/test`)), { ok: false, status: 0, error: 'refused' });
    assert.equal(rows(file, 'SELECT LastStatus FROM WebhookEndpoints')[0]!['LastStatus'], '503');
    assert.deepEqual([routeInt(' 7'), routeInt('-3'), routeInt('2147483648'), routeInt('')], [7, -3, null, null]);

    // A database another program holds: the status is tried for 2 s, as a sign-in's write waits, with the event loop
    // free between the tries, and is then left out
    sql(file, 'UPDATE WebhookEndpoints SET Url = ?', `${r.base}/hook`);
    const lock = openDb(file);
    t.after(() => lock.close());
    lock.prepare('BEGIN IMMEDIATE').run();
    // A blocked loop would show a gap of the whole 2 s wait each time; a machine that stands still spoils one round
    const rounds: { took: number; gap: number }[] = [];
    const free = (): boolean => rounds.some(({ took, gap }) => took < 5_000 && gap < 1_000);
    while (rounds.length < 5 && !free()) {
        const began = performance.now();
        let last = began, gap = 0;
        const beat = setInterval(() => {
            gap = Math.max(gap, performance.now() - last);
            last = performance.now();
        }, 10);
        assert.deepEqual(await json(await call(`/api/webhooks/${id}/test`)), { ok: true, status: 200, error: null });
        clearInterval(beat);
        gap = Math.max(gap, performance.now() - last); // the beat has no turn between a blocked loop and the answer
        const took = performance.now() - began;
        assert.ok(took > 1_500, `${took} ms`);
        rounds.push({ took, gap });
    }
    assert.ok(free(), `the event loop stays free while the status waits: ${JSON.stringify(rounds)}`);
    lock.prepare('COMMIT').run();
    assert.equal(rows(file, 'SELECT LastStatus FROM WebhookEndpoints')[0]!['LastStatus'], '503', 'left out');
    assert.deepEqual(lines.filter((l) => l.msg === 'webhook status not written').map((l) => l.level), rounds.map(() => 'warn'));
});
