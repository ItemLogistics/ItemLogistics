// No secret leaves the sender (#65 step 6, server/README.md "Notifications"): a run through every outcome of the queue,
// the two Test buttons, the mail settings and the test mail captures every log line, every LastResult, the target states and the CLI's
// status, and none holds a topic, a token, a secret, a password, a URL's path or query, a body or a recipient address.
// The mail server repeats the login and the recipient in its answers (masked, smtp.ts).
import assert from 'node:assert/strict';
import test from 'node:test';
import { createApp } from '../src/app.ts';
import { notifyCommand } from '../src/notify/cli.ts';
import { accessTo, commandFor } from './any-db.ts';
import { freePort, newKey } from './helpers.ts';
import {
    addEndpoint, harness, MINUTE, notify, notifyDb, NOW, receiver, rows, SECOND, setting, sql, type LogLine,
} from './notify-helpers.ts';
import { smtpOn, smtpServer, trust } from './smtp-helpers.ts';
import { addressCertificate } from './tls-helpers.ts';
import { repositoryTexts } from './texts-helpers.ts';

const SECRETS = {
    topic: 'topic-S3CR3T-a1', token: 'tk_S3CR3T-b2', path: 'path-S3CR3T-c3', query: 'query-S3CR3T-d4', hookSecret: 'hook-S3CR3T-e5',
    item: 'Body-S3CR3T-f6', person: 'Person-S3CR3T-g7', recipient: 'anna-S3CR3T-h8', mailUser: 'mailer-S3CR3T-i9', mailPassword: 'mailpw-S3CR3T-j0',
    subject: 'Subject-S3CR3T-k1', reply: 'Reply-S3CR3T-l2',
};

// One second of the sender in ms in this test (the default is SECOND): 10 s of a send's time limit are 2 s
const SCALE = 200;
const HOUR = 60 * MINUTE;
/** A duration of the sender (in real ms) on the harness's clock. */
const scaled = (ms: number): number => ms * SCALE / SECOND;

test('every log line, LastResult, target state and status line is free of secrets', async (t) => {
    const file = notifyDb(t);
    const KEY = newKey();
    // Every receiver echoes a secret in its answer body, which must not be kept either
    const ok = await receiver(t, Array.from({ length: 40 }, () => ({ status: 200, body: SECRETS.reply })));
    const flaky = await receiver(t, [{ status: 503, body: SECRETS.reply }, { status: 404, body: SECRETS.reply }, { hang: true }]);
    const push = await receiver(t, [{ status: 401, body: SECRETS.reply }]);
    const own = addressCertificate('127.0.0.1');
    trust(t, own.cert);
    const login = { user: SECRETS.mailUser, password: SECRETS.mailPassword };
    const base64 = (text: string): string => Buffer.from(text).toString('base64');
    const echo = `${login.password} ${login.user} ${base64(login.password)} ${base64(`\0${login.user}\0${login.password}`)} ${SECRETS.recipient}@example.test`;
    const mailer = await smtpServer(t, { security: 'starttls', ...own, login, on: { RCPT: `550 5.1.1 ${echo}` } });
    const dead = await freePort();
    setting(file, 'ntfy.server', push.base);
    setting(file, 'ntfy.topic', SECRETS.topic);
    setting(file, 'ntfy.token', SECRETS.token);
    for (const name of ['checkout', 'checkin', 'lost', 'lowstock', 'login']) setting(file, `ntfy.notify.${name}`, 'true');
    const good = addEndpoint(file, `${ok.base}/${SECRETS.path}?k=${SECRETS.query}`, { secret: SECRETS.hookSecret });
    addEndpoint(file, `${flaky.base}/${SECRETS.path}?k=${SECRETS.query}`, { secret: SECRETS.hookSecret });
    addEndpoint(file, `http://127.0.0.1:${dead}/${SECRETS.path}?k=${SECRETS.query}`, { secret: SECRETS.hookSecret });
    addEndpoint(file, `http://192.0.2.1/${SECRETS.path}?k=${SECRETS.query}`, { secret: SECRETS.hookSecret });
    smtpOn(file, { port: String(mailer.port), security: 'starttls', ...login });

    const payload = { item: { id: 1, name: SECRETS.item }, actor: SECRETS.person };
    // The pushes first: a claim takes the oldest row of each target, and the webhook targets that keep failing would
    // otherwise hold the 3 places until the pushes expire
    notify(file, 'notice', 'checkout', { item: SECRETS.item, by: SECRETS.person, client: null });
    notify(file, 'notice', 'login', { user: SECRETS.person });
    for (let i = 0; i < 3; i++) notify(file, 'event', 'item.checkout', payload);
    notify(file, 'notice', 'nonsense', { item: SECRETS.item });
    notify(file, 'event', 'item.lost', `{"broken": ${JSON.stringify(SECRETS.item)}`);
    notify(file, 'event', 'item.old', payload, NOW - 2 * 24 * 3_600_000);

    // The clock is the harness's, but the time limit of a send is real: one second is SCALE ms, so a webhook or a push
    // that hangs times out after 2 s and one that answers has that long to be heard, also on a loaded machine
    const h = harness(t, file, { second: SCALE });
    sql(file, `INSERT INTO NotificationDeliveries (NotificationId, Key, Channel, Target, Body, State, Attempts, NextAt, NotAfter, CreatedAt)
        VALUES (999, ?, 'mail', ?, ?, 'pending', 0, 0, ?, 0)`, 'm'.repeat(32), `${SECRETS.recipient}@example.test`,
    JSON.stringify({ to: `${SECRETS.recipient}@example.test`, subject: SECRETS.subject, html: SECRETS.item, text: SECRETS.item }), h.clock.now() + scaled(100 * HOUR));
    for (let i = 0; i < 12; i++) {
        await h.run();
        h.clock.add(scaled(61 * MINUTE));
    }
    // A stale lease after more than 5 claims: crashed
    sql(file, "UPDATE NotificationDeliveries SET State = 'sending', Attempts = 6, LeaseUntil = 1 WHERE Id = (SELECT min(Id) FROM NotificationDeliveries)");
    await h.run();
    h.clock.add(scaled(2 * MINUTE));
    h.sender.tick();
    h.sender.cleanUp();

    // The Test buttons and the test mail, each failing once
    const lines: LogLine[] = [...h.lines];
    const open = (second: number) => createApp(KEY, repositoryTexts(), (level, msg, fields = {}) => void lines.push({ level, msg, ...fields }), { notify: { ...h.ctx, second, log: () => {} }, db: accessTo(file) });
    // The test mail does not hang, so it has the time it has in the server
    const app = open(SCALE), mailApp = open(SECOND);
    const call = (path: string, body = '') => (path.startsWith('/api/mail/') ? mailApp : app).request(path, { method: 'POST', body,
        headers: { 'X-Internal-Key': KEY, 'X-Internal-Roles': 'Admin', 'X-Internal-Culture': 'en', 'Content-Type': 'application/json' } });
    push.replies = [{ hang: true }];
    mailer.on = { AUTH: `535 5.7.8 ${echo}` };
    // Together: the two that hang wait for their time limits at the same time
    const paths = ['/api/ntfy/test', `/api/webhooks/${good + 2}/test`, `/api/webhooks/${good + 3}/test`];
    const [buttons, mail] = await Promise.all([Promise.all(paths.map((path) => call(path))),
        call('/api/mail/test', JSON.stringify({ to: `${SECRETS.recipient}@example.test` }))]);
    buttons.forEach((res, i) => assert.equal(res.status, 200, paths[i]));
    assert.equal(mail.status, 200);
    const told = [await mail.text(), await (await mailApp.request('/api/mail/settings', { headers: { 'X-Internal-Key': KEY, 'X-Internal-Roles': 'Admin' } })).text()];
    assert.match(told[0]!, /refused the user name or password: 535 5\.7\.8 <password>/);
    assert.match(told[1]!, /"passwordSet":true/);
    for (const text of told) assert.ok(!text.includes(login.password) && !text.includes(base64(login.password)), 'no answer holds the password');

    const status: string[] = [];
    const { args, env } = commandFor(file);
    assert.equal(notifyCommand(['status', ...args], { out: (s) => status.push(s), err: (s) => status.push(s), now: h.clock.now, uid: () => 1000 }, env), 0);

    const results = rows(file, 'SELECT DISTINCT LastResult FROM NotificationDeliveries').map((r) => r['LastResult']);
    const state = rows(file, "SELECT Key, Value FROM NodeState WHERE substr(Key, 1, 7) = 'notify.'");
    const endpoints = rows(file, 'SELECT LastStatus FROM WebhookEndpoints');
    const seen = JSON.stringify({ lines, results, state, endpoints, status });

    // The run went through the outcomes it is meant to cover
    const events = new Set(lines.map((l) => l.msg));
    for (const event of ['notify-failed', 'notify-target-down', 'notify-target-paused', 'notify-dropped', 'notify-bad-row', 'ntfy test failed',
        'webhook test failed', 'mail-failed']) assert.ok(events.has(event), `${event} in ${[...events].join(', ')}`);
    for (const result of ['200', '503', '404', 'recipient', 'timeout', 'refused', 'blocked (test)', 'crashed', 'expired', 'too-old']) {
        const where = JSON.stringify([lines, results]);
        assert.ok(where.includes(`"${result}"`), `${result} in ${where.slice(0, 400)}`);
    }
    assert.ok(ok.got.some((g) => g.body.includes(SECRETS.item)), 'the secrets went where they belong');
    assert.ok(mailer.seen.logins.includes(`${login.user}:${login.password}`));
    for (const [name, secret] of [...Object.entries(SECRETS), ['the login as sent', base64(`\0${login.user}\0${login.password}`)], ['the password as sent', base64(login.password)]] as const) assert.ok(!seen.includes(secret), `${name} leaked: ${seen.slice(Math.max(0, seen.indexOf(secret) - 200), seen.indexOf(secret) + 50)}`);
});
