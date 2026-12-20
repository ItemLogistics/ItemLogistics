// The notification routes of Node (src/notify/routes.ts): the two Test buttons, answered as the .NET handlers answer
// them (the shapes recorded in tests/contract/expected), and the internal mail routes with their checks.
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { createApp } from '../src/app.ts';
import { routeInt } from '../src/lib/answers.ts';
import type { NotifyContext } from '../src/notify/sender.ts';
import { freePort, newKey } from './helpers.ts';
import { addEndpoint, fact, notifyDb, NOW, receiver, rows, SECOND, setting, sql, type LogLine } from './notify-helpers.ts';
import { contractRecords, repositoryTexts } from './texts-helpers.ts';

const KEY = newKey();
const JSON_TYPE = 'application/json; charset=utf-8';

function app(t: { after(fn: () => void): void }, file: string | null, mailUrl?: string) {
    const lines: LogLine[] = [];
    const log = (level: string, msg: string, fields = {}) => void lines.push({ level, msg, ...fields });
    const ctx: NotifyContext | null = file === null ? null : { file, second: SECOND, outbound: 'loopback', now: () => NOW, log, mailUrl };
    const hono = createApp(KEY, repositoryTexts(), log, { notify: ctx });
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
    assert.deepEqual(r.got.map((g) => [g.path, g.headers['title'], g.body]), [['/push-me', 'Test Notification', 'This is a test notification from Inventory Store.']]);
    assert.deepEqual(await json(await call('/api/ntfy/test')), { ok: false, code: 500 });
    setting(file, 'ntfy.server', `http://127.0.0.1:${await freePort()}`);
    assert.deepEqual(await json(await call('/api/ntfy/test')), { ok: false, code: 0 }, 'no answer');
    assert.deepEqual(lines.filter((l) => l.level !== 'debug').map((l) => [l.level, l.msg, l['result']]), [['warn', 'ntfy test failed', 'refused']]);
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
    assert.deepEqual(JSON.parse(got!.body), { event: 'test', timestamp: '2026-12-15T12:00:00Z', data: { message: 'Test delivery from Inventory Store.' } });
    assert.equal(got!.headers['x-inventorystore-event'], 'test');
    assert.match(String(got!.headers['x-inventorystore-signature']), /^sha256=[0-9a-f]{64}$/);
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
    r.replies = [{ status: 200 }];
    sql(file, 'UPDATE WebhookEndpoints SET Url = ?', `${r.base}/hook`);
    const lock = new DatabaseSync(file);
    t.after(() => lock.close());
    lock.prepare('BEGIN IMMEDIATE').run();
    const began = performance.now();
    let last = began;
    let gap = 0;
    const beat = setInterval(() => {
        gap = Math.max(gap, performance.now() - last);
        last = performance.now();
    }, 10);
    assert.deepEqual(await json(await call(`/api/webhooks/${id}/test`)), { ok: true, status: 200, error: null });
    clearInterval(beat);
    assert.ok(performance.now() - began > 1_500 && performance.now() - began < 5_000, `${performance.now() - began} ms`);
    // A blocked loop would show a gap of the whole 2 s wait; a slow machine with one CPU shared by several tests gives
    // a few hundred ms
    assert.ok(gap < 1_000, `the event loop stays free while the status waits: longest gap ${gap} ms`);
    lock.prepare('COMMIT').run();
    assert.equal(rows(file, 'SELECT LastStatus FROM WebhookEndpoints')[0]!['LastStatus'], '503', 'left out');
    assert.deepEqual(lines.filter((l) => l.msg === 'webhook status not written').map((l) => l.level), ['warn']);
});

test('mail ready: {ready} for Mailjet with key, secret key and sender; nothing but {} is a body', async (t) => {
    const file = notifyDb(t);
    const { call } = app(t, file);
    const ready = async (): Promise<unknown> => (await call('/internal/mail/ready', { body: '{}' })).json();
    assert.deepEqual(await ready(), { ready: false });
    for (const [key, value] of [['module.email.mailjetApiKey', 'k'], ['module.email.mailjetSecretKey', 's'], ['module.email.fromAddress', 'a@b.test']] as const)
        setting(file, key, value);
    assert.deepEqual(await ready(), { ready: true }, 'the email module is not checked');
    setting(file, 'module.email.transport', 'smtp');
    assert.deepEqual(await ready(), { ready: false }, 'SMTP is #12');
    for (const body of ['', '[]', '{"x":1}', 'null']) assert.equal((await call('/internal/mail/ready', { body })).status, 400, body);
    assert.equal((await call('/internal/mail/ready', { body: '{}', key: null })).status, 401);
});

test('mail send: the checks of the body, the reasons, and a log line without the address', async (t) => {
    const file = notifyDb(t);
    const quoted = '{"Messages":[{"Errors":[{"ErrorMessage":"\\"anna.mueller\\" is an invalid email address.","ErrorRelatedTo":["To[0].Email"]}]}]}';
    const r = await receiver(t, [{ status: 200 }, { status: 400, body: '{"ErrorMessage":"Invalid sender"}' }, { status: 400, body: quoted }]);
    const { call, lines } = app(t, file, `${r.base}/v3.1/send`);
    const mail = { to: 'anna@example.test', subject: 'S', html: '<p>H</p>', text: 'H' };
    const send = (body: unknown) => call('/internal/mail/send', { body: typeof body === 'string' ? body : JSON.stringify(body) });
    for (const bad of [{ ...mail, extra: 'x' }, { to: 'a@b.test', subject: 'S', html: 'H' }, { ...mail, text: 5 }, { ...mail, subject: null }, 'not json',
        [mail], { ...mail, html: 'x'.repeat(1024 * 1024) }])
        assert.equal((await send(bad)).status, 400, JSON.stringify(bad).slice(0, 80));
    const addresses = ['a@b.test\r\nBcc: x@y.test', 'a@b.test\n', 'a@b.test,c@d.test', 'a@b.test;c@d.test', '', ' \u0085', `${'a'.repeat(314)}@b.test`];
    // Not set up comes first, as EmailSender checked it before it sent; then an address Node does not send to is refused
    for (const to of [mail.to, addresses[0]!]) assert.deepEqual(await (await send({ ...mail, to })).json(), { reason: 'not-configured', status: 0, message: null, field: null });
    for (const [key, value] of [['module.email.mailjetApiKey', 'k'], ['module.email.mailjetSecretKey', 's'], ['module.email.fromAddress', 'a@b.test']] as const)
        setting(file, key, value);
    for (const to of addresses) assert.deepEqual(await (await send({ ...mail, to })).json(), { reason: 'refused', status: 0, message: null, field: null }, JSON.stringify(to));
    assert.equal(r.got.length, 0);
    assert.deepEqual(await (await send(mail)).json(), { reason: 'sent', status: 200, message: null, field: null });
    assert.equal(JSON.parse(r.got[0]!.body).Messages[0].To[0].Email, 'anna@example.test');
    assert.deepEqual(await (await send({ ...mail, to: `${'a'.repeat(300)}@b.test` })).json(), { reason: 'rejected', status: 400, message: 'Invalid sender', field: null });
    // An address Mailjet refuses goes to Mailjet, as EmailSender sent it; its message comes back whole, the log masks it
    assert.deepEqual(await (await send({ ...mail, to: 'anna.mueller' })).json(),
        { reason: 'rejected', status: 400, message: '"anna.mueller" is an invalid email address.', field: 'To[0].Email' });
    const dead = app(t, file, `http://127.0.0.1:${await freePort()}/v3.1/send`);
    const answer = await dead.call('/internal/mail/send', { body: JSON.stringify(mail) });
    assert.deepEqual(await answer.json(), { reason: 'unreachable', status: 0, message: 'refused', field: null });
    lines.push(...dead.lines);
    const failed = lines.filter((l) => l.msg === 'mail-failed');
    assert.deepEqual(failed.map((l) => [l.level, l['reason'], l['status'], l['message']]),
        [['error', 'not-configured', 0, null], ['error', 'not-configured', 0, null], ...addresses.map(() => ['error', 'refused', 0, null]),
            ['error', 'rejected', 400, 'Invalid sender'], ['error', 'rejected', 400, '"<recipient>" is an invalid email address.'],
            ['error', 'unreachable', 0, 'refused']]);
    assert.ok(!/anna@|aaaa@|anna\.mueller/.test(JSON.stringify(lines)), 'no address in the log');
});
