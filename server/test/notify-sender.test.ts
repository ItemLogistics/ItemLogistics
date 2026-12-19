// The sender's rules over time (src/notify/sender.ts with src/db/notify-queue.ts): one send per target (a mail domain
// is one target), the limit of 3 with the hold after a timeout, the operator's pause, the clock rule for leases and log
// intervals, the lease lengths, the whole back-off of a target, a TLS error, the backlog rule, no write lock for a tick
// with nothing to do, the timer's tries while the database is busy, stop() writing what came, and the rate of the log lines.
import assert from 'node:assert/strict';
import { createServer } from 'node:https';
import type { AddressInfo } from 'node:net';
import { DatabaseSync } from 'node:sqlite';
import test, { type TestContext } from 'node:test';
import { dueRows, PAUSED, queueStatus, TARGETS, targetKey } from '../src/db/notify-queue.ts';
import { openDb } from '../src/db/sqlite.ts';
import { ntfyPost } from '../src/notify/adapters/ntfy.ts';
import { TEST_PUSH } from '../src/notify/render.ts';
import { createSender, LOCK_TRY_MS } from '../src/notify/sender.ts';
import { ntfySettings } from '../src/notify/settings.ts';
import { pem } from '../src/tls/x509.ts';
import { freePort } from './helpers.ts';
import {
    addEndpoint, deliveries, fact, harness, MINUTE, type Harness, type LogLine, notify, notifyDb, NOW, ntfyOn, receiver, rows, SECOND, setting, sql,
    until,
} from './notify-helpers.ts';
import { issue, makeCa } from './tls-helpers.ts';

const HOUR = 60 * MINUTE;
const event = (file: string, createdAt = NOW): number => notify(file, 'event', 'item.checkout', { item: { id: 1 } }, createdAt);
const pause = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
const lines = (h: Harness, msg: string): LogLine[] => h.lines.filter((l) => l.msg === msg);

// A delivery written directly; the mark is moved past every notification, so the sender only claims.
function delivery(file: string, row: Record<string, string | number | null>): void {
    const full = { NotificationId: 1, Key: 'k'.repeat(32), Channel: 'webhook', Target: '1', Body: '{"event":"x"}', State: 'pending', Attempts: 0,
        NextAt: NOW, NotAfter: NOW + 24 * HOUR, CreatedAt: NOW, ...row };
    const names = Object.keys(full);
    sql(file, `INSERT INTO NotificationDeliveries (${names.join(', ')}) VALUES (${names.map(() => '?').join(', ')})`, ...Object.values(full));
    sql(file, "UPDATE NodeState SET Value = '999' WHERE Key = 'notify.expanded-to'");
}

function mailOn(file: string): void {
    for (const [key, value] of [['module.email.enabled', 'true'], ['module.email.mailjetApiKey', 'mj-key'], ['module.email.mailjetSecretKey', 'mj-secret'],
        ['module.email.fromAddress', 'store@example.test']] as const) setting(file, key, value);
}
const mail = (file: string, n: number, to: string): void =>
    delivery(file, { NotificationId: n, Key: String(n).padEnd(32, 'm'), Channel: 'mail', Target: to, Body: JSON.stringify({ to, subject: 'S', html: 'H', text: 'H' }) });

test('mail to one domain is one target: one send at a time, also after a restart, and never more than 3 in flight', async (t) => {
    const file = notifyDb(t);
    const hung = await receiver(t, Array.from({ length: 20 }, () => ({ hang: true })));
    mailOn(file);
    mail(file, 1, 'anna@Example.test');
    mail(file, 2, 'bert@example.test');
    mail(file, 3, 'cora@example.test');
    mail(file, 4, 'dora@other.test');
    const h = harness(t, file, { mailUrl: `${hung.base}/v3.1/send` });
    h.sender.tick();
    await until(() => hung.got.length >= 2);
    await pause(100);
    assert.deepEqual(hung.got.map((g) => JSON.parse(g.body).Messages[0].To[0].Email).sort(), ['anna@Example.test', 'dora@other.test']);
    assert.deepEqual(deliveries(file).map((d) => d['State']), ['sending', 'pending', 'pending', 'sending']);
    // Two endpoints and an event: one more place is free, not two
    addEndpoint(file, `${hung.base}/hook1`);
    addEndpoint(file, `${hung.base}/hook2`);
    event(file);
    sql(file, "UPDATE NodeState SET Value = '0' WHERE Key = 'notify.expanded-to'");
    h.sender.tick();
    await until(() => hung.got.length >= 3);
    await pause(100);
    assert.equal(hung.got.length, 3);
    // A sender started anew (the claims still hold): nothing more to example.test or other.test
    const again = harness(t, file, { mailUrl: `${hung.base}/v3.1/send` });
    again.sender.tick();
    await pause(200);
    assert.deepEqual(hung.got.filter((g) => g.path === '/v3.1/send').length, 2);
});

test('a recipient without a domain is never named or kept: key "mail:", name "mail (no domain)"', async (t) => {
    const file = notifyDb(t);
    const r = await receiver(t, [{ status: 400, body: '{"ErrorMessage":"bad"}' }]);
    mailOn(file);
    mail(file, 1, 'anna.mueller');
    assert.equal(targetKey('mail', 'anna.mueller'), 'mail:');
    assert.equal(targetKey('mail', 'a@B.test'), 'mail:b.test');
    const h = harness(t, file, { mailUrl: `${r.base}/v3.1/send` });
    await h.run();
    assert.deepEqual(lines(h, 'notify-failed').map((l) => l['target']), ['mail (no domain)']);
    const db = openDb(file);
    t.after(() => db.close());
    sql(file, "UPDATE NotificationDeliveries SET State = 'pending'");
    const status = queueStatus(db, NOW);
    assert.deepEqual(Object.keys(status.targets), ['mail:']);
    assert.equal(status.oldestOpen?.target, 'mail:');
    assert.ok(!JSON.stringify([status, h.lines]).includes('anna'), 'no address anywhere');
});

test('the pause: a paused sender fans out and sends nothing; resumed, it goes on', async (t) => {
    const file = notifyDb(t);
    const r = await receiver(t);
    addEndpoint(file, `${r.base}/hook`);
    event(file);
    sql(file, 'INSERT INTO NodeState (Key, Value) VALUES (?, ?)', PAUSED, '1');
    const h = harness(t, file);
    await h.run();
    h.clock.add(HOUR);
    await h.run();
    assert.deepEqual([r.got.length, deliveries(file).length, fact(file, 'notify.expanded-to')], [0, 0, '0']);
    sql(file, 'DELETE FROM NodeState WHERE Key = ?', PAUSED);
    await h.run();
    assert.deepEqual([r.got.length, deliveries(file).map((d) => d['State'])], [1, ['sent']]);
    // Paused with an open row: it waits
    event(file);
    sql(file, 'INSERT INTO NodeState (Key, Value) VALUES (?, ?)', PAUSED, '1');
    await h.run();
    sql(file, "UPDATE NodeState SET Value = '0' WHERE Key = ?", PAUSED);
    await h.run();
    assert.equal(r.got.length, 2, 'only "1" pauses');
});

test('leases: the timeout and 60 s (ntfy 70 s, webhook 70 s, mail 75 s); a lease far ahead (a clock set back) counts as ended', async (t) => {
    const file = notifyDb(t);
    const hung = await receiver(t, Array.from({ length: 5 }, () => ({ hang: true })));
    ntfyOn(file, hung.base);
    notify(file, 'notice', 'checkin', { item: 'Drill', by: 'Anna' });
    addEndpoint(file, `${hung.base}/hook`);
    event(file);
    mailOn(file);
    sql(file, `INSERT INTO NotificationDeliveries (NotificationId, Key, Channel, Target, Body, State, Attempts, NextAt, NotAfter, CreatedAt)
        VALUES (9, ?, 'mail', 'a@b.test', '{"to":"a@b.test","subject":"S","html":"H","text":"H"}', 'pending', 0, ?, ?, ?)`, 'm'.repeat(32), NOW, NOW + HOUR, NOW);
    const h = harness(t, file, { mailUrl: `${hung.base}/v3.1/send` });
    h.sender.tick();
    assert.deepEqual(deliveries(file).map((d) => [d['Channel'], d['State'], (d['LeaseUntil'] as number) - NOW]).sort(),
        [['mail', 'sending', 75 * SECOND], ['ntfy', 'sending', 70 * SECOND], ['webhook', 'sending', 70 * SECOND]]);

    const other = notifyDb(t);
    const r = await receiver(t);
    const id = addEndpoint(other, `${r.base}/hook`);
    delivery(other, { Target: String(id), State: 'sending', Attempts: 1, ClaimToken: 'old', LeaseUntil: NOW + 5 * HOUR,
        Body: '{"event":"a","timestamp":"x","data":{}}' });
    const db = openDb(other);
    t.after(() => db.close());
    assert.deepEqual(dueRows(db, { now: NOW, nextMaxMs: HOUR, leaseMaxMs: 75 * SECOND }).map((d) => d.State), ['sending']);
    await harness(t, other).run();
    assert.equal(r.got.length, 1, 'not held for hours');
    assert.deepEqual(deliveries(other).map((d) => [d['State'], d['Attempts']]), [['sent', 2]]);
});

test('a target that stays unreachable is probed after 1, 5, 15, 60, 60 minutes; no backlog warning for its rows', async (t) => {
    const file = notifyDb(t);
    const port = await freePort();
    const id = addEndpoint(file, `http://127.0.0.1:${port}/hook`);
    event(file);
    const h = harness(t, file);
    await h.run();
    const waits: number[] = [];
    for (let i = 0; i < 5; i++) {
        const state = JSON.parse(fact(file, TARGETS)!)[`webhook:${id}`];
        waits.push(state.retryAt - h.clock.now());
        h.clock.set(state.retryAt - 1);
        await h.run();
        assert.equal(JSON.parse(fact(file, TARGETS)!)[`webhook:${id}`].retryAt, state.retryAt, 'not before its time');
        h.clock.add(1);
        await h.run();
    }
    assert.deepEqual(waits, [1, 5, 15, 60, 60].map((m) => m * MINUTE));
    assert.equal(deliveries(file)[0]!['Attempts'], 0);
    assert.deepEqual(lines(h, 'notify-backlog'), []);
    assert.equal(h.lines.filter((l) => l.level === 'warn').length, 1, 'one warning: the target is down');
});

test('a row that waits for the sender more than 10 minutes: notify-backlog, at most every 10 minutes', async (t) => {
    const file = notifyDb(t);
    const hung = await receiver(t, Array.from({ length: 5 }, () => ({ hang: true })));
    for (let i = 0; i < 4; i++) addEndpoint(file, `${hung.base}/hook${i}`);
    event(file);
    const h = harness(t, file);
    h.sender.tick();
    h.clock.add(10 * MINUTE);
    h.sender.tick();
    assert.deepEqual(lines(h, 'notify-backlog'), []);
    h.clock.add(SECOND);
    h.sender.tick();
    h.clock.add(9 * MINUTE);
    h.sender.tick();
    assert.deepEqual(lines(h, 'notify-backlog').map((l) => [l.level, l['open'], l['oldestS']]), [['warn', 4, 601]]);
    h.clock.add(MINUTE);
    h.sender.tick();
    assert.equal(lines(h, 'notify-backlog').length, 2);
});

test('a send that timed out keeps its place among the 3 a minute longer (its lookup may still run)', async (t) => {
    const file = notifyDb(t);
    const hung = await receiver(t, Array.from({ length: 5 }, () => ({ hang: true })));
    const ok = await receiver(t);
    for (let i = 0; i < 3; i++) addEndpoint(file, `${hung.base}/hook${i}`);
    addEndpoint(file, `${ok.base}/hook`);
    event(file);
    // 10 s are 200 ms, a minute 1.2 s: the hold is long enough to tick within it, also on a loaded machine
    const h = harness(t, file, { second: 20 });
    const began = performance.now();
    await h.run();
    assert.deepEqual(deliveries(file).map((d) => d['LastResult']), ['timeout', 'timeout', 'timeout', null]);
    h.sender.tick();
    assert.equal(deliveries(file)[3]!['State'], 'pending', 'three places held');
    for (let i = 0; i < 400 && ok.got.length === 0; i++) {
        await pause(25);
        await h.run();
    }
    assert.equal(ok.got.length, 1);
    // Each hold began after its send's time limit: no sooner than 200 ms + 1.2 s after the first tick
    assert.ok(performance.now() - began >= 1_390, `held ${performance.now() - began} ms`);
});

test('busy, lost and stop: notify-busy after 60 s without the lock; a result whose claim was taken is lease-lost; stop() writes what came', async (t) => {
    const file = notifyDb(t);
    const r = await receiver(t);
    for (let i = 0; i < 3; i++) addEndpoint(file, `${r.base}/hook${i}`);
    event(file);
    const h = harness(t, file);
    const lock = new DatabaseSync(file);
    t.after(() => lock.close());
    h.sender.tick();
    lock.prepare('BEGIN IMMEDIATE').run();
    await h.sender.idle();
    assert.equal(r.got.length, 3);
    h.clock.add(59 * SECOND);
    h.sender.tick();
    assert.deepEqual(lines(h, 'notify-busy'), []);
    h.clock.add(SECOND);
    h.sender.tick();
    h.sender.tick();
    assert.deepEqual(lines(h, 'notify-busy').map((l) => [l.level, l['seconds']]), [['warn', 60]], 'said once');
    // The claim of the first row was taken meanwhile (a restore, a lease that ran out): its result is not written
    lock.prepare("UPDATE NotificationDeliveries SET ClaimToken = 'other' WHERE Id = 1").run();
    lock.prepare('COMMIT').run();
    h.sender.tick();
    assert.deepEqual(lines(h, 'notify-lease-lost').map((l) => [l.level, l['id']]), [['warn', 1]]);
    assert.deepEqual(deliveries(file).map((d) => d['State']), ['sending', 'sent', 'sent']);
    // Results that come while the database is locked, then the server stops: stop() writes them
    event(file);
    h.sender.tick();
    lock.prepare('BEGIN IMMEDIATE').run();
    await h.sender.idle();
    assert.equal(r.got.length, 5);
    lock.prepare('COMMIT').run();
    assert.deepEqual(deliveries(file).slice(3).map((d) => d['State']), ['pending', 'sending', 'sending']);
    h.sender.stop();
    assert.deepEqual(deliveries(file).slice(3).map((d) => d['State']), ['pending', 'sent', 'sent'], 'written by stop()');
});

// One round of a tick that finds the database locked. The lock goes right after the tick's first try, in a microtask,
// so before any timer or answer runs. When the first two tries began (the first call of the sender's clock in a
// synchronous run is a try), how long the first blocked, and the deliveries after each.
async function busyTick(t: TestContext): Promise<{ began: number[]; blocked: number; seen: number[]; got: () => number }> {
    const file = notifyDb(t);
    const r = await receiver(t);
    addEndpoint(file, `${r.base}/hook`);
    event(file, Date.now()); // on the real clock: the timer's sender has no test clock
    const lock = new DatabaseSync(file);
    t.after(() => lock.close());
    lock.prepare('BEGIN IMMEDIATE').run();
    const began: number[] = [];
    const seen: number[] = [];
    let blocked = NaN;
    let inTry = false;
    let armed = false;
    let done = (): void => {};
    const twoTries = new Promise<void>((resolve) => (done = resolve));
    const now = (): number => {
        if (armed && !inTry && began.length < 2) {
            inTry = true;
            const at = performance.now();
            began.push(at);
            queueMicrotask(() => {
                inTry = false;
                if (began.length === 1) blocked = performance.now() - at;
                seen.push(deliveries(file).length);
                if (began.length === 1) lock.prepare('COMMIT').run();
                else done();
            });
        }
        return Date.now();
    };
    // The first tick comes after one "second" (500 ms), the next one 500 ms later
    const sender = createSender({ file, second: 500, outbound: 'loopback', now, log: () => {} }, { tick: true });
    armed = true;
    t.after(() => sender.stop());
    await Promise.race([twoTries, pause(5_000)]);
    return { began, blocked, seen, got: () => r.got.length };
}

// A try waits LOCK_TRY_MS for the lock: had it waited the whole LOCK_WAIT_MS, the tick's tries would be over after it
// and the next try would be the next tick, 500 ms later. A round counts when the second try came well before that
// tick and fanned out; a slow machine can stall one round for the 50 ms, so up to 3 rounds are tried.
test('the timer\'s tick tries a busy database again after 5 ms within its 50 ms of tries, each try blocking the event loop only briefly', async (t) => {
    const said: string[] = [];
    for (let round = 0; round < 3; round++) {
        const { began, blocked, seen, got } = await busyTick(t);
        const gap = (began[1] ?? Infinity) - began[0]!;
        said.push(`round ${round}: second try after ${gap} ms, the first blocked ${blocked} ms, deliveries after each ${JSON.stringify(seen)}`);
        assert.equal(seen[0], 0, 'the first try found the database locked');
        if (began.length === 2 && gap >= LOCK_TRY_MS - 1 && gap < 250 && seen[1] === 1) {
            t.diagnostic(said.join('; '));
            await until(() => got() === 1);
            assert.equal(got(), 1);
            return;
        }
    }
    assert.fail(`no round fanned out in a later try of the same tick: ${said.join('; ')}`);
});

test('rates: notify-dropped at most once a minute; the same notify-error at most once a minute, with the count', async (t) => {
    const file = notifyDb(t);
    const h = harness(t, file);
    notify(file, 'notice', 'checkin', {}, NOW - 25 * HOUR);
    h.sender.tick();
    h.clock.add(MINUTE);
    h.sender.tick();
    notify(file, 'notice', 'checkin', {}, NOW - 25 * HOUR);
    h.clock.add(30 * SECOND);
    h.sender.tick();
    assert.deepEqual(lines(h, 'notify-dropped').map((l) => [l['reason'], l['count']]), [['too-old', 1]]);
    h.clock.add(30 * SECOND);
    h.sender.tick();
    assert.deepEqual(lines(h, 'notify-dropped').map((l) => [l['reason'], l['count']]), [['too-old', 1], ['too-old', 1]]);

    sql(file, 'DROP TABLE NodeState');
    for (let i = 0; i < 3; i++) h.sender.tick();
    h.clock.add(MINUTE);
    h.sender.tick();
    assert.deepEqual(lines(h, 'notify-error').map((l) => [l.level, l['repeated']]),
        [['error', 0], ['error', 2]]);
    // The clock set back 3 hours: the interval counts as passed, the error is said again at once
    h.clock.add(-3 * HOUR);
    h.sender.tick();
    assert.equal(lines(h, 'notify-error').length, 3);
});

test('notify-backlog counts from when a row became due: a row retried on its schedule, or one whose target was down, is no backlog', async (t) => {
    const file = notifyDb(t);
    const r = await receiver(t, Array.from({ length: 5 }, () => ({ status: 503 })));
    addEndpoint(file, `${r.base}/hook`);
    event(file);
    const h = harness(t, file);
    for (const wait of [0, MINUTE, 5 * MINUTE, 15 * MINUTE, HOUR]) {
        h.clock.add(wait);
        await h.run();
    }
    assert.deepEqual([r.got.length, deliveries(file)[0]!['State']], [5, 'failed']);
    // Down for 21 minutes with two rows; once up, the second row waited for its target, not for the sender
    const port = await freePort();
    const id = addEndpoint(file, `http://127.0.0.1:${port}/down`, { events: 'item.lost' });
    notify(file, 'event', 'item.lost', {});
    notify(file, 'event', 'item.lost', {});
    for (const wait of [0, MINUTE, 5 * MINUTE]) {
        h.clock.add(wait);
        await h.run();
    }
    sql(file, 'UPDATE WebhookEndpoints SET Url = ? WHERE Id = ?', `${r.base}/up`, id);
    h.clock.add(15 * MINUTE);
    await h.run();
    await h.run();
    assert.deepEqual(deliveries(file).filter((d) => d['Target'] === String(id)).map((d) => [d['State'], d['Attempts']]), [['sent', 1], ['sent', 1]]);
    assert.deepEqual(lines(h, 'notify-backlog'), []);
});

test('a TLS handshake error is no answer: the attempt is given back and the target backs off', async (t) => {
    const ca = makeCa({ domains: ['localhost'] });
    const leaf = issue(ca, { dns: ['localhost'], ips: [] });
    const server = createServer({ cert: pem('CERTIFICATE', leaf.cert), key: leaf.key.export({ type: 'pkcs8', format: 'pem' }) }, (_, res) => res.end());
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
    const file = notifyDb(t);
    const id = addEndpoint(file, `https://127.0.0.1:${(server.address() as AddressInfo).port}/hook`);
    event(file);
    const h = harness(t, file);
    await h.run();
    assert.deepEqual(deliveries(file).map((d) => [d['State'], d['Attempts'], d['LastResult']]), [['pending', 0, 'tls']]);
    assert.deepEqual(lines(h, 'notify-target-down').map((l) => [l['target'], l['reason']]), [[`endpoint ${id} (127.0.0.1:${(server.address() as AddressInfo).port})`, 'tls']]);
});

test('a tick with nothing to do takes no write lock: no rows, rows waiting for their time or for a target that is down', async (t) => {
    const file = notifyDb(t);
    const down = addEndpoint(file, `http://127.0.0.1:${await freePort()}/hook`);
    const waiting = addEndpoint(file, `http://127.0.0.1:${await freePort()}/hook`);
    const h = harness(t, file);
    const lock = new DatabaseSync(file);
    t.after(() => lock.close());
    // Another program holds the write lock while the sender ticks for 3 minutes: a tick that tried to write would
    // say notify-busy after one
    const locked = (): void => {
        lock.prepare('BEGIN IMMEDIATE').run();
        for (let i = 0; i < 4; i++) {
            h.sender.tick();
            h.clock.add(MINUTE);
        }
        lock.prepare('COMMIT').run();
    };
    locked();
    delivery(file, { Target: String(down), Key: 'd'.repeat(32) });
    delivery(file, { Target: String(waiting), Key: 'w'.repeat(32), NotificationId: 2, NextAt: h.clock.now() + 30 * MINUTE, Attempts: 2 });
    sql(file, 'INSERT INTO NodeState (Key, Value) VALUES (?, ?)', TARGETS,
        JSON.stringify({ [`webhook:${down}`]: { state: 'down', reason: 'refused', since: NOW, retryAt: h.clock.now() + HOUR, step: 3, fingerprint: null } }));
    locked();
    assert.deepEqual([lines(h, 'notify-busy'), lines(h, 'notify-error')], [[], []]);
    // The same with a notification to fan out: that needs the lock, and says so
    event(file);
    sql(file, "UPDATE NodeState SET Value = '0' WHERE Key = 'notify.expanded-to'");
    locked();
    assert.deepEqual(lines(h, 'notify-busy').map((l) => l.level), ['warn']);
});

test('ntfy without a server row goes to https://ntfy.sh; a stale claim past its maximum age is dropped, not sent', async (t) => {
    const file = notifyDb(t);
    setting(file, 'ntfy.topic', 'alerts');
    const db = openDb(file);
    t.after(() => db.close());
    const settings = ntfySettings(db);
    assert.equal(settings.server, 'https://ntfy.sh');
    assert.equal(ntfyPost(settings, TEST_PUSH, SECOND).url, 'https://ntfy.sh/alerts');

    const r = await receiver(t);
    const id = addEndpoint(file, `${r.base}/hook`);
    delivery(file, { Target: String(id), State: 'sending', Attempts: 1, ClaimToken: 'cut', LeaseUntil: NOW - 1, NotAfter: NOW - 1 });
    await harness(t, file).run();
    assert.equal(r.got.length, 0);
    assert.deepEqual(rows(file, 'SELECT State, LastResult, ClaimToken FROM NotificationDeliveries'), [{ State: 'dropped', LastResult: 'expired', ClaimToken: null }]);
});
