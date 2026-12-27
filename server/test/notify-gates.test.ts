// What the sender lets through and what it stops (src/notify/deliver.ts, sender.ts, db/notify-queue.ts): the gates of
// the fan-out (topic, switches, module, enabled endpoints), the drops at send time with their counts, the limits
// of the queue, rows Node cannot read, and target states another release wrote.
import assert from 'node:assert/strict';
import test from 'node:test';
import { TARGETS } from '../src/db/notify-queue.ts';
import {
    CLEANUP_BATCH, CLEANUP_BATCHES, DROP_BATCH, EXPIRE_BATCH, FAN_OUT_BATCH, MAX_PAYLOAD_CHARS, OPEN_CAP, RESULTS_KEPT,
} from '../src/notify/rules.ts';
import { type At, onlySqlite } from './any-db.ts';
import { freePort } from './helpers.ts';
import {
    addEndpoint, deliveries, fact, harness, type Harness, MINUTE, notify, notifyDb, NOW, ntfyOn, receiver, rows, setting, sql,
} from './notify-helpers.ts';

const HOUR = 60 * MINUTE;
const MARK = 'notify.expanded-to';
const event = (file: At, name = 'item.checkout'): number => notify(file, 'event', name, { item: { id: 1 } });
const channels = (file: At): unknown[] => deliveries(file).map((d) => [d['Channel'], d['Target']]);
const dropped = (h: Harness): [unknown, unknown][] =>
    h.lines.filter((l) => l.msg === 'notify-dropped').map((l): [unknown, unknown] => [l['reason'], l['count']]).sort();

// A delivery written directly, the mark past every notification, so the sender only claims.
function delivery(file: At, row: Record<string, string | number | null>): void {
    const full = { NotificationId: 1, Key: 'k'.repeat(32), Channel: 'webhook', Target: '1', Body: '{"event":"x"}', State: 'pending', Attempts: 0,
        NextAt: NOW, NotAfter: NOW + 24 * HOUR, CreatedAt: NOW, ...row };
    const names = Object.keys(full);
    sql(file, `INSERT INTO NotificationDeliveries (${names.join(', ')}) VALUES (${names.map(() => '?').join(', ')})`, ...Object.values(full));
    sql(file, `UPDATE NodeState SET Value = '999' WHERE Key = '${MARK}'`);
}

test('fan-out: no push without a topic or with its switch off; no webhook unless the module is "true", none to a disabled endpoint', async (t) => {
    const file = notifyDb(t);
    const r = await receiver(t);
    ntfyOn(file, r.base, { topic: ' \u0085', on: ['checkout'] }); // blank as .NET counts it
    const h = harness(t, file);
    notify(file, 'notice', 'checkout', { item: 'Drill', by: 'Anna', client: null });
    await h.run();
    setting(file, 'ntfy.topic', 'alerts');
    notify(file, 'notice', 'checkin', { item: 'Drill', by: 'Anna' });
    await h.run();
    assert.deepEqual(channels(file), [], 'no topic; then a switch that is off');
    notify(file, 'notice', 'checkout', { item: 'Drill', by: 'Anna', client: null });
    await h.run();
    assert.deepEqual(channels(file), [['ntfy', 'ntfy']]);

    const on = addEndpoint(file, `${r.base}/a`);
    addEndpoint(file, `${r.base}/b`, { enabled: false });
    for (const value of ['True', 'false', '1', '', null]) {
        setting(file, 'module.webhooks.enabled', value);
        event(file);
        await h.run();
    }
    sql(file, "DELETE FROM AppSettings WHERE Key = 'module.webhooks.enabled'");
    event(file);
    await h.run();
    assert.deepEqual(channels(file), [['ntfy', 'ntfy']], 'the module is on with "true" only');
    setting(file, 'module.webhooks.enabled', 'true');
    event(file);
    await h.run();
    assert.deepEqual(channels(file), [['ntfy', 'ntfy'], ['webhook', String(on)]], 'the disabled endpoint gets none');
    assert.deepEqual(r.got.map((g) => g.path), ['/alerts', '/a']);
});

test('at send time: an endpoint deleted or disabled, a module off, a topic cleared, mail not set up: dropped and counted', async (t) => {
    const file = notifyDb(t);
    const r = await receiver(t);
    ntfyOn(file, r.base);
    const gone = addEndpoint(file, `${r.base}/gone`);
    const off = addEndpoint(file, `${r.base}/off`);
    const later = addEndpoint(file, `${r.base}/later`);
    const mail = (n: number, to: string): void => delivery(file, { NotificationId: n, Key: String(n).padEnd(32, 'm'), Channel: 'mail', Target: to,
        Body: JSON.stringify({ to, subject: 'S', html: 'H', text: 'H' }) });
    delivery(file, { NotificationId: 1, Channel: 'ntfy', Target: 'ntfy', Body: '{"title":"T","body":"B","tags":"x","priority":"low"}' });
    delivery(file, { NotificationId: 2, Target: String(gone), Key: 'g'.repeat(32) });
    delivery(file, { NotificationId: 3, Target: String(off), Key: 'o'.repeat(32) });
    mail(4, 'anna@example.test');
    setting(file, 'ntfy.topic', '');
    sql(file, 'DELETE FROM WebhookEndpoints WHERE Id = ?', gone);
    sql(file, 'UPDATE WebhookEndpoints SET Enabled = 0 WHERE Id = ?', off);
    const h = harness(t, file);
    await h.run();
    assert.deepEqual(deliveries(file).map((d) => [d['Channel'], d['State'], d['LastResult'], d['Body']]), [
        ['ntfy', 'dropped', 'not-configured', '{"title":"T","body":"B","tags":"x","priority":"low"}'],
        ['webhook', 'dropped', 'endpoint-gone', '{"event":"x"}'], ['webhook', 'dropped', 'endpoint-gone', '{"event":"x"}'],
        ['mail', 'dropped', 'module-off', null]]);
    // The webhooks module switched off with a row queued; mail on, but without its keys
    delivery(file, { NotificationId: 5, Target: String(later), Key: 'l'.repeat(32) });
    mail(6, 'bert@example.test');
    setting(file, 'module.webhooks.enabled', 'false');
    setting(file, 'module.email.enabled', 'true');
    await h.run();
    assert.deepEqual(deliveries(file).slice(4).map((d) => [d['State'], d['LastResult']]), [['dropped', 'module-off'], ['dropped', 'not-configured']]);
    assert.equal(r.got.length, 0);
    h.clock.add(MINUTE);
    h.sender.tick();
    assert.deepEqual(dropped(h), [['endpoint-gone', 2], ['module-off', 2], ['not-configured', 2]]);
});

test('a backlog of 10,000 rows of a deleted endpoint is dropped in a few ticks, bounded per tick; a row not yet due stays', async (t) => {
    const file = notifyDb(t);
    setting(file, 'module.webhooks.enabled', 'true');
    sql(file, `WITH RECURSIVE "n" ("i") AS (SELECT 1 UNION ALL SELECT "i" + 1 FROM "n" WHERE "i" < 10000)
        INSERT INTO NotificationDeliveries (NotificationId, Key, Channel, Target, Body, State, NextAt, NotAfter, CreatedAt)
        SELECT "i", 'k' || "i", 'webhook', '7', '{"event":"x"}', 'pending', ${NOW}, ${NOW + 24 * HOUR}, ${NOW} FROM "n"`);
    delivery(file, { NotificationId: 20_000, Target: '7', Key: 'later'.padEnd(32, 'x'), NextAt: NOW + HOUR });
    const h = harness(t, file);
    const open = (): number => Number(rows(file, "SELECT count(*) AS n FROM NotificationDeliveries WHERE State = 'pending'")[0]!['n']);
    const left: number[] = [];
    for (let tick = 0; tick < 10 && open() > 1; tick++) {
        await h.run();
        left.push(open() - 1);
    }
    assert.deepEqual(left, [10_000 - DROP_BATCH, 10_000 - 2 * DROP_BATCH, 10_000 - 3 * DROP_BATCH, 10_000 - 4 * DROP_BATCH, 0]);
    assert.deepEqual(rows(file, "SELECT Key FROM NotificationDeliveries WHERE State = 'pending'").map((r) => r['Key']), ['later'.padEnd(32, 'x')]);
    assert.deepEqual(rows(file, 'SELECT DISTINCT State, LastResult FROM NotificationDeliveries WHERE Key <> ?', 'later'.padEnd(32, 'x')),
        [{ State: 'dropped', LastResult: 'endpoint-gone' }]);
    h.clock.add(MINUTE);
    h.sender.tick();
    assert.deepEqual(dropped(h), [['endpoint-gone', 10_000]]);
});

test('a row past its maximum age behind the head of a deleted endpoint is recorded as expired, not as endpoint-gone', async (t) => {
    const file = notifyDb(t);
    setting(file, 'module.webhooks.enabled', 'true');
    for (const [n, notAfter] of [[1, NOW + HOUR], [2, NOW], [3, NOW + HOUR]] as const) {
        delivery(file, { NotificationId: n, Target: '8', Key: String(n).padEnd(32, 'e'), NotAfter: notAfter });
    }
    const h = harness(t, file);
    await h.run();
    await h.run();
    assert.deepEqual(deliveries(file).map((d) => [d['NotificationId'], d['State'], d['LastResult']]),
        [[1, 'dropped', 'endpoint-gone'], [2, 'dropped', 'expired'], [3, 'dropped', 'endpoint-gone']]);
    h.clock.add(MINUTE);
    h.sender.tick();
    assert.deepEqual(dropped(h), [['endpoint-gone', 2], ['expired', 1]]);
});

test('limits: 200 notifications per fan-out, a payload above 256 KiB is a bad row, 10,000 open deliveries per target', async (t) => {
    assert.deepEqual([FAN_OUT_BATCH, RESULTS_KEPT, OPEN_CAP, MAX_PAYLOAD_CHARS, EXPIRE_BATCH, CLEANUP_BATCH, CLEANUP_BATCHES],
        [200, 500, 10_000, 256 * 1024, 500, 500, 20]);
    const file = notifyDb(t);
    sql(file, `WITH RECURSIVE "n" ("i") AS (SELECT 1 UNION ALL SELECT "i" + 1 FROM "n" WHERE "i" < 201)
        INSERT INTO Notifications (Kind, Name, Payload, CreatedAt) SELECT 'event', 'item.checkout', '{}', ${NOW} FROM "n"`);
    const h = harness(t, file);
    h.sender.tick();
    assert.equal(fact(file, MARK), '200');
    h.sender.tick();
    assert.equal(fact(file, MARK), '201');

    const r = await receiver(t);
    const id = addEndpoint(file, `${r.base}/hook`);
    const text = (chars: number): string => `"${'x'.repeat(chars - 2)}"`;
    notify(file, 'event', 'item.checkout', text(MAX_PAYLOAD_CHARS));
    const big = notify(file, 'event', 'item.checkout', text(MAX_PAYLOAD_CHARS + 1));
    await h.run();
    assert.equal(deliveries(file).length, 1);
    assert.equal(r.got[0]!.body.length > MAX_PAYLOAD_CHARS, true, 'the largest payload went out');
    assert.deepEqual(h.lines.filter((l) => l.msg === 'notify-bad-row').map((l) => l['id']), [big]);

    // A target with 10,000 open deliveries (its target down, so they wait): the next one is written as dropped
    sql(file, `WITH RECURSIVE "n" ("i") AS (SELECT 1 UNION ALL SELECT "i" + 1 FROM "n" WHERE "i" < ${OPEN_CAP})
        INSERT INTO NotificationDeliveries (NotificationId, Key, Channel, Target, State, Attempts, NextAt, NotAfter, CreatedAt)
        SELECT 100000 + "i", 'cap' || "i", 'webhook', '${id}', 'pending', 0, ${NOW}, ${NOW + HOUR}, ${NOW} FROM "n"`);
    sql(file, 'INSERT INTO NodeState (Key, Value) VALUES (?, ?)', TARGETS,
        JSON.stringify({ [`webhook:${id}`]: { state: 'down', reason: 'refused', since: NOW, retryAt: NOW + HOUR, step: 3, fingerprint: null } }));
    const last = event(file);
    await h.run();
    assert.deepEqual(rows(file, 'SELECT State, LastResult FROM NotificationDeliveries WHERE NotificationId = ?', last), [{ State: 'dropped', LastResult: 'overflow' }]);
});

test('a row Node cannot read (a CreatedAt with a fraction or as text) gets no delivery, the mark moves past it, retention takes it', onlySqlite('a column of PostgreSQL for numbers takes nothing else'), async (t) => {
    const file = notifyDb(t);
    const r = await receiver(t);
    addEndpoint(file, `${r.base}/hook`);
    sql(file, `INSERT INTO Notifications (Kind, Name, Payload, CreatedAt) VALUES ('notice', 'checkin', '{}', ${NOW} + 0.5)`);
    sql(file, "INSERT INTO Notifications (Kind, Name, Payload, CreatedAt) VALUES ('event', 'item.lost', '{}', 'yesterday')");
    const good = event(file);
    const h = harness(t, file);
    await h.run();
    assert.deepEqual(deliveries(file).map((d) => [d['NotificationId'], d['State']]), [[good, 'sent']]);
    assert.equal(fact(file, MARK), String(good));
    assert.deepEqual(h.lines.filter((l) => l.level !== 'debug').map((l) => [l.msg, l['id']]), [['notify-bad-row', 1], ['notify-bad-row', 2]]);
    h.clock.add(8 * 24 * HOUR);
    h.sender.cleanUp();
    assert.deepEqual(rows(file, 'SELECT Id FROM Notifications'), []);
});

test('a target state this release does not write (a "down" without its step) counts as none: the sender goes on', async (t) => {
    const file = notifyDb(t);
    const id = addEndpoint(file, `http://127.0.0.1:${await freePort()}/hook`);
    sql(file, 'INSERT INTO NodeState (Key, Value) VALUES (?, ?)', TARGETS,
        JSON.stringify({ [`webhook:${id}`]: { state: 'down', reason: 'dns', since: 1, retryAt: 1 }, other: { state: 'paused', reason: 'auth', since: 1, retryAt: 1, step: 0 } }));
    event(file);
    const h = harness(t, file);
    await h.run();
    const state = JSON.parse(fact(file, TARGETS)!);
    assert.deepEqual(Object.keys(state).sort(), ['other', `webhook:${id}`]);
    assert.deepEqual([state[`webhook:${id}`].state, state[`webhook:${id}`].step, state[`webhook:${id}`].reason], ['down', 0, 'refused']);
    assert.equal(state['other'].fingerprint, null, 'a missing fingerprint reads as none');
    assert.deepEqual(h.lines.filter((l) => l.msg === 'notify-error'), []);
});

test('rows past their maximum age at the head of a target are dropped one after the other, and the next fresh one is sent', async (t) => {
    const file = notifyDb(t);
    const r = await receiver(t);
    const id = addEndpoint(file, `${r.base}/hook`);
    for (let n = 1; n <= 3; n++) delivery(file, { NotificationId: n, Target: String(id), Key: String(n).padEnd(32, 'x'), NotAfter: NOW - n });
    delivery(file, { NotificationId: 4, Target: String(id), Key: 'f'.repeat(32) });
    const h = harness(t, file);
    await h.run();
    assert.deepEqual(deliveries(file).map((d) => [d['State'], d['LastResult']]), [['dropped', 'expired'], ['dropped', 'expired'], ['dropped', 'expired'], ['sent', '200']]);
    assert.equal(r.got.length, 1);
});

test('retention: a run deletes at most 20 batches of 500 and says whether more is left; the totals are logged once', (t) => {
    const file = notifyDb(t);
    sql(file, `WITH RECURSIVE "n" ("i") AS (SELECT 1 UNION ALL SELECT "i" + 1 FROM "n" WHERE "i" < 10600)
        INSERT INTO NotificationDeliveries (NotificationId, Key, Channel, Target, State, NextAt, NotAfter, CreatedAt, DoneAt)
        SELECT "i", 'k' || "i", 'webhook', '1', 'sent', 0, 0, 0, ${NOW - 8 * 24 * HOUR} FROM "n"`);
    const h = harness(t, file);
    assert.equal(h.sender.cleanUp(), CLEANUP_BATCHES * CLEANUP_BATCH);
    assert.deepEqual(h.lines.filter((l) => l.msg === 'notifications cleaned up'), [], 'not yet: more is left');
    assert.equal(h.sender.cleanUp(), 600);
    assert.deepEqual(h.lines.filter((l) => l.msg === 'notifications cleaned up').map((l) => [l['deleted'], l['batches']]), [[10_600, 23]]);
});
