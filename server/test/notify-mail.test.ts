// Mail in the queue (#12; notify/sender.ts, deliver.ts and db/notify-queue.ts) against a fake SMTP server and a clock the
// test moves: the mail server is one target whatever the address, a refused login or sender pauses it until the settings
// change, an outage holds every mail and new settings or a test mail let them go at once, a server that hangs on one
// recipient does not hold up the others, and a mail of somebody who no longer gets any is dropped alone.
import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { withImmediate } from '../src/db/db.ts';
import { mailUp, queueStatus, TARGETS, targetKey } from '../src/db/notify-queue.ts';
import { fileOf, openDb, type At } from './any-db.ts';
import { freePort } from './helpers.ts';
import {
    addEndpoint, deliveries, fact, harness, MINUTE, notify, notifyDb, NOW, receiver, rows, SECOND, setting, sql, until, type Harness, type LogLine,
} from './notify-helpers.ts';
import { ALEX, KIM } from './signin-helpers.ts';
import { noteTimers, smtpOn, smtpServer, trust, type SmtpServer } from './smtp-helpers.ts';
import { addressCertificate } from './tls-helpers.ts';

const HOUR = 60 * MINUTE;
const pause = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
const lines = (h: Harness, msg: string): LogLine[] => h.lines.filter((l) => l.msg === msg);
const target = (file: At) => JSON.parse(fact(file, TARGETS) ?? '{}')['mail:server'] as { state: string; reason: string; retryAt: number } | undefined;
const states = (file: At) => deliveries(file).map((d) => [d['State'], d['Attempts'], d['LastResult']]);

function mail(file: At, n: number, to: string, more: { recipient?: number; nextAt?: number; attempts?: number } = {}): void {
    sql(file, `INSERT INTO NotificationDeliveries (NotificationId, Key, Channel, Target, Recipient, Body, State, Attempts, NextAt, NotAfter, CreatedAt)
        VALUES (?, ?, 'mail', ?, ?, ?, 'pending', ?, ?, ?, ?)`, n, String(n).padEnd(32, 'm'), to, more.recipient ?? null,
    JSON.stringify({ to, subject: 'S', html: '<p>H</p>', text: 'H' }), more.attempts ?? 0, more.nextAt ?? NOW, NOW + 24 * HOUR, NOW);
    sql(file, "UPDATE NodeState SET Value = '999' WHERE Key = 'notify.expanded-to'");
}

async function setUp(t: TestContext, on: SmtpServer['on'] = {}): Promise<{ file: string; server: SmtpServer; h: Harness }> {
    const file = notifyDb(t);
    const server = await smtpServer(t, { on });
    smtpOn(file, { port: String(server.port) });
    return { file: fileOf(file), server, h: harness(t, file) };
}

/** What saving the settings does to the queue (mail-config.ts saveMail). */
function opened(file: string, now: number): boolean {
    const db = openDb(file);
    try {
        return withImmediate(db, () => mailUp(db, now));
    } finally {
        db.close();
    }
}

test('a mail delivery is sent with its key as Message-ID, its body set NULL once done', async (t) => {
    const { file, server, h } = await setUp(t);
    mail(file, 1, 'anna@example.test');
    await h.run();
    assert.deepEqual(deliveries(file).map((d) => [d['State'], d['Attempts'], d['Body'], d['LastResult']]), [['sent', 1, null, '250']]);
    assert.deepEqual(server.mails.map((m) => [m.to, /^Message-ID: (.*)$/m.exec(m.text)![1]]), [['anna@example.test', `<${'1'.padEnd(32, 'm')}@example.test>`]]);
});

test('the mail server is one target: one mail at a time, also after a restart, and never more than 3 sends in flight', async (t) => {
    const { file, server, h } = await setUp(t, { greeting: 'hang' });
    const hung = await receiver(t, Array.from({ length: 20 }, () => ({ hang: true })));
    mail(file, 1, 'anna@Example.test');
    mail(file, 2, 'bert@example.test');
    mail(file, 3, 'dora@other.test');
    h.sender.tick();
    await until(() => server.seen.connections >= 1);
    await pause(100);
    assert.deepEqual([server.seen.connections, deliveries(file).map((d) => d['State'])], [1, ['sending', 'pending', 'pending']]);
    // Three endpoints and an event: two more places are free
    for (let i = 0; i < 3; i++) addEndpoint(file, `${hung.base}/hook${i}`);
    notify(file, 'event', 'item.checkout', { item: { id: 1 } });
    sql(file, "UPDATE NodeState SET Value = '0' WHERE Key = 'notify.expanded-to'");
    h.sender.tick();
    await until(() => hung.got.length >= 2);
    await pause(100);
    assert.deepEqual([hung.got.length, server.seen.connections], [2, 1]);
    // A sender started anew (the claims still hold): no second mail
    harness(t, file).sender.tick();
    await pause(200);
    assert.equal(server.seen.connections, 1);
});

test('no address in the target states, the status or the log', async (t) => {
    const { file, h } = await setUp(t, { RCPT: '550 5.1.1 anna.mueller unknown' });
    mail(file, 1, 'anna.mueller');
    assert.deepEqual([targetKey('mail', 'anna.mueller'), targetKey('mail', 'a@B.test'), targetKey('webhook', '1')], ['mail:server', 'mail:server', 'webhook:1']);
    await h.run();
    assert.deepEqual(lines(h, 'notify-failed').map((l) => [l['target'], l['result'] ?? l['reason']]), [['mail', 'recipient']]);
    sql(file, "UPDATE NotificationDeliveries SET State = 'pending'");
    const db = openDb(file);
    t.after(() => db.close());
    const status = queueStatus(db, NOW);
    assert.deepEqual([Object.keys(status.targets), status.oldestOpen?.target], [['mail:server'], 'mail:server']);
    assert.ok(!JSON.stringify([status, h.lines, rows(file, 'SELECT LastResult FROM NotificationDeliveries')]).includes('anna'));
});

test('a wrong password: one login for all mails, whatever their domains; a new password sends them all', async (t) => {
    const file = notifyDb(t);
    const own = addressCertificate('127.0.0.1');
    trust(t, own.cert);
    const server = await smtpServer(t, { security: 'starttls', ...own, login: { user: 'store', password: 'right' } });
    smtpOn(file, { port: String(server.port), security: 'starttls', user: 'store', password: 'wrong' });
    const h = harness(t, file);
    mail(file, 1, 'anna@example.test');
    mail(file, 2, 'bert@other.test');
    for (let i = 0; i < 4; i++) {
        await h.run();
        h.clock.add(HOUR);
    }
    assert.deepEqual(server.seen.logins, ['store:wrong'], 'the account is not locked by more tries');
    assert.deepEqual(states(file), [['pending', 0, 'auth'], ['pending', 0, null]]);
    assert.deepEqual([target(file)?.state, target(file)?.reason], ['paused', 'auth']);
    assert.deepEqual(lines(h, 'notify-target-paused').map((l) => [l.level, l['target'], l['reason']]), [['error', 'mail', 'auth']]);
    setting(file, 'module.email.smtpPassword', 'right');
    await h.run();
    await h.run();
    assert.deepEqual(states(file), [['sent', 1, '250'], ['sent', 1, '250']]);
    assert.deepEqual(server.mails.map((m) => m.to), ['anna@example.test', 'bert@other.test']);
});

test('a refused sender address pauses the mail server with the reason "sender" until the address changes', async (t) => {
    const { file, server, h } = await setUp(t, { MAIL: '553 5.7.1 not yours' });
    mail(file, 1, 'anna@example.test');
    await h.run();
    h.clock.add(2 * HOUR);
    await h.run();
    assert.deepEqual([server.seen.connections, states(file), target(file)?.state, target(file)?.reason], [1, [['pending', 0, 'sender']], 'paused', 'sender']);
    server.on = {};
    setting(file, 'module.email.fromAddress', 'lager@example.test');
    await h.run();
    assert.deepEqual([states(file), server.mails.map((m) => m.from)], [[['sent', 1, '250']], ['lager@example.test']]);
});

test('a server that hangs on one recipient: the next tick sends the other mail; the first fails after 5 attempts', async (t) => {
    const file = notifyDb(t);
    const second = 10 * SECOND;
    // Every send's limit is far away; for the first mail it is run by hand once the server hangs on its recipient
    const timers = noteTimers(t);
    const server = await smtpServer(t, { on: { RCPT: (line) => {
        if (!line.includes('anna')) return undefined;
        timers.set.findLast((timer) => timer.delay === 15 * second)!.run();
        return 'hang';
    } } });
    smtpOn(file, { port: String(server.port) });
    const h = harness(t, file, { second });
    mail(file, 1, 'anna@example.test');
    mail(file, 2, 'bert@example.test');
    sql(file, 'UPDATE NotificationDeliveries SET NotAfter = ?', NOW + 240 * HOUR);
    await h.run();
    assert.deepEqual([states(file)[0], target(file)], [['pending', 1, 'stalled'], undefined], 'no outage');
    await h.run();
    assert.deepEqual(server.mails.map((m) => m.to), ['bert@example.test']);
    for (const wait of [1, 5, 15, 60]) {
        h.clock.add(wait * 60 * second);
        await h.run();
    }
    assert.deepEqual(states(file), [['failed', 5, 'stalled'], ['sent', 1, '250']]);
});

test('an outage holds every mail; saved settings or a test mail that got through send the waiting ones at the next tick', async (t) => {
    const { file, server, h } = await setUp(t);
    setting(file, 'module.email.smtpPort', String(await freePort()));
    mail(file, 1, 'anna@example.test');
    mail(file, 2, 'bert@example.test');
    for (let i = 0; i < 3; i++) {
        await h.run();
        h.clock.set(target(file)!.retryAt);
    }
    await h.run(); // the 60-minute step
    assert.deepEqual([states(file), target(file)?.reason], [[['pending', 0, 'no-server'], ['pending', 0, null]], 'no-server']);
    assert.equal(deliveries(file)[0]!['NextAt'], h.clock.now() + HOUR);
    assert.equal(lines(h, 'notify-target-down').length, 1);
    setting(file, 'module.email.smtpPort', String(server.port));
    h.clock.add(1);
    await h.run();
    assert.equal(server.mails.length, 0, 'it waits for its time');
    assert.equal(opened(file, h.clock.now()), true);
    await h.run();
    await h.run();
    assert.deepEqual(server.mails.map((m) => m.to), ['anna@example.test', 'bert@example.test']);
});

test('with the mail server up, opening it again moves no waiting mail', async (t) => {
    const { file, h } = await setUp(t, { RCPT: '451 4.7.1 greylisted' });
    mail(file, 1, 'anna@example.test');
    await h.run();
    const [before] = deliveries(file);
    assert.deepEqual([before!['State'], before!['LastResult'], before!['NextAt']], ['pending', 'later', NOW + MINUTE]);
    assert.equal(opened(file, h.clock.now()), false);
    assert.deepEqual(deliveries(file), [before]);
});

test('a mail of a user who no longer gets any is dropped alone; one of two users with the same address is enough', async (t) => {
    const { file, server, h } = await setUp(t);
    const users = (kim: number): void => {
        sql(file, "UPDATE Users SET Email = 'Shared@example.test', IsActive = ? WHERE Id = ?", kim, KIM.id);
        sql(file, "UPDATE Users SET Email = 'shared@example.test' WHERE Id = ?", ALEX.id);
    };
    setting(file, 'email.roles', 'Viewer');
    users(0);
    // kim is suspended and alex's role is not ticked: nobody left for the first; the second goes to an address of the settings
    mail(file, 1, 'shared@example.test', { recipient: KIM.id });
    mail(file, 2, 'shared@example.test');
    await h.run();
    await h.run();
    assert.deepEqual(states(file), [['dropped', 0, 'recipient-gone'], ['sent', 1, '250']]);
    // alex has the address and a ticked role: kim's mail goes
    setting(file, 'email.roles', 'Viewer,Admin');
    mail(file, 3, 'shared@example.test', { recipient: KIM.id });
    await h.run();
    assert.deepEqual([states(file)[2], server.mails.length], [['sent', 1, '250'], 2]);
});

test('a row of kind mail in Notifications makes no delivery by itself', async (t) => {
    const { file, server, h } = await setUp(t);
    addEndpoint(file, `http://127.0.0.1:${await freePort()}/hook`);
    notify(file, 'mail', 'events', {});
    await h.run();
    assert.deepEqual([deliveries(file), server.seen.connections, fact(file, 'notify.expanded-to'), lines(h, 'notify-bad-row')], [[], 0, '1', []]);
});

test('mail switched off or not set up: the open mails are dropped', async (t) => {
    for (const [key, value, reason] of [['module.email.enabled', 'false', 'module-off'], ['module.email.smtpHost', '', 'not-configured']] as const) {
        const { file, server, h } = await setUp(t);
        setting(file, key, value);
        mail(file, 1, 'anna@example.test');
        await h.run();
        assert.deepEqual([states(file), server.seen.connections], [[['dropped', 0, reason]], 0]);
    }
});
