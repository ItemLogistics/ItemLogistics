// The queue in the database and the sender's rules (src/db/notify-queue.ts, src/notify/sender.ts) on a database file of
// this release, with receivers on 127.0.0.1 and a clock the test moves: claims, leases, results, the back-off of rows
// and targets, the pause by a rejected token, the maximum ages, the clock rule, the cap, retention, a busy database.
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { claim, cleanUpBatch, crashed, dueRows, fanOut, finish, TARGETS } from '../src/db/notify-queue.ts';
import { int, openDb, withImmediate } from '../src/db/sqlite.ts';
import { freePort } from './helpers.ts';
import {
    addEndpoint, deliveries, fact, harness, MINUTE, notify, notifyDb, NOW, ntfyOn, receiver, rows, SECOND, setting, sql, until,
} from './notify-helpers.ts';

const HOUR = 60 * MINUTE;
const event = (file: string, createdAt = NOW): number => notify(file, 'event', 'item.checkout', { item: { id: 1 } }, createdAt);
const window = (now: number) => ({ now, nextMaxMs: HOUR, leaseMaxMs: 75 * SECOND });

// A delivery written directly, for states the sender reaches only over time.
function delivery(file: string, row: Record<string, string | number | null>): void {
    const full = { NotificationId: 1, Key: 'k'.repeat(32), Channel: 'webhook', Target: '1', Body: '{"event":"x"}', State: 'pending', Attempts: 0,
        NextAt: NOW, NotAfter: NOW + 24 * HOUR, CreatedAt: NOW, ...row };
    const names = Object.keys(full);
    sql(file, `INSERT INTO NotificationDeliveries (${names.join(', ')}) VALUES (${names.map(() => '?').join(', ')})`, ...Object.values(full));
}

test('a claim takes the oldest due row per target, one in flight per target, at most 3 targets', (t) => {
    const file = notifyDb(t);
    for (const target of ['1', '2', '3', '4']) {
        delivery(file, { NotificationId: 1, Target: target, Key: `${target}`.padEnd(32, 'a') });
        delivery(file, { NotificationId: 2, Target: target, Key: `${target}`.padEnd(32, 'b') });
    }
    delivery(file, { NotificationId: 3, Target: '5', NextAt: NOW + MINUTE, Key: 'c'.repeat(32) });
    const db = openDb(file);
    t.after(() => db.close());
    const due = dueRows(db, window(NOW));
    assert.deepEqual(due.map((d) => [d.Target, d.NotificationId]), [['1', 1], ['2', 1], ['3', 1], ['4', 1]], 'row 5 waits for its NextAt');
    assert.ok(claim(db, due[0]!.Id, 't1', NOW + 70 * SECOND));
    assert.deepEqual(dueRows(db, window(NOW)).map((d) => d.Target), ['2', '3', '4'], 'a target with a live claim has nothing due');
    // A stale claim (the lease ran out: a crash or a stop) is due again, with its row first
    assert.deepEqual(dueRows(db, window(NOW + 71 * SECOND)).map((d) => [d.Target, d.NotificationId, d.State]),
        [['1', 1, 'sending'], ['2', 1, 'pending'], ['3', 1, 'pending'], ['4', 1, 'pending'], ['5', 3, 'pending']]);
    // finish with another token changes nothing
    const result = { id: due[0]!.Id, token: 'other', state: 'sent' as const, attempts: 0 as const, nextAt: NOW, lastResult: '200', at: NOW };
    assert.equal(finish(db, result), false);
    assert.equal(rows(file, 'SELECT State FROM NotificationDeliveries WHERE Id = ?', due[0]!.Id)[0]!['State'], 'sending');
    assert.equal(finish(db, { ...result, token: 't1' }), true);
    assert.deepEqual(rows(file, 'SELECT State, Attempts, ClaimToken, LeaseUntil, DoneAt FROM NotificationDeliveries WHERE Id = ?', due[0]!.Id)[0],
        { State: 'sent', Attempts: 1, ClaimToken: null, LeaseUntil: null, DoneAt: NOW });
});

test('the sender keeps 3 targets in flight and one send per target', async (t) => {
    const file = notifyDb(t);
    const hung = await receiver(t, Array.from({ length: 10 }, () => ({ hang: true })));
    for (let i = 0; i < 4; i++) addEndpoint(file, `${hung.base}/hook${i}`);
    event(file);
    event(file);
    const h = harness(t, file);
    h.sender.tick();
    await until(() => hung.got.length >= 3);
    await new Promise((r) => setTimeout(r, 100));
    assert.equal(hung.got.length, 3);
    assert.deepEqual(deliveries(file).map((d) => d['State']).sort(), ['pending', 'pending', 'pending', 'pending', 'pending', 'sending', 'sending', 'sending']);
    h.sender.tick();
    await new Promise((r) => setTimeout(r, 100));
    assert.equal(hung.got.length, 3, 'nothing more while 3 are in flight');
});

test('a row answered 5xx waits 1, 5, 15, 60 minutes, then fails; the key stays; warn on the first and the last', async (t) => {
    const file = notifyDb(t);
    const r = await receiver(t, Array.from({ length: 5 }, () => ({ status: 503 })));
    const id = addEndpoint(file, `${r.base}/hook`);
    event(file);
    const h = harness(t, file);
    const waits = [MINUTE, 5 * MINUTE, 15 * MINUTE, HOUR];
    for (let attempt = 1; attempt <= 5; attempt++) {
        await h.run();
        assert.equal(r.got.length, attempt);
        const [d] = deliveries(file);
        assert.equal(d!['Attempts'], attempt);
        assert.equal(d!['LastResult'], '503');
        if (attempt < 5) {
            assert.equal(d!['State'], 'pending');
            assert.equal(d!['NextAt'], h.clock.now() + waits[attempt - 1]!);
            h.clock.add(waits[attempt - 1]! - 1);
            await h.run();
            assert.equal(r.got.length, attempt, 'not before its time');
            h.clock.add(1);
        } else assert.equal(d!['State'], 'failed');
    }
    assert.equal(new Set(r.got.map((g) => g.headers['x-itemlogistics-delivery'])).size, 1, 'the same key on every attempt');
    assert.match(String(r.got[0]!.headers['x-itemlogistics-delivery']), /^[0-9a-f]{32}$/);
    const failed = h.lines.filter((l) => l.msg === 'notify-failed');
    assert.deepEqual(failed.map((l) => [l.level, l['attempt'], l['final']]), [['warn', 1, false], ['debug', 2, false], ['debug', 3, false], ['debug', 4, false], ['warn', 5, true]]);
    assert.equal(failed[0]!['target'], `endpoint ${id} (127.0.0.1:${r.port})`);
    // LastStatus and LastSentAt as EF writes them
    const endpoint = rows(file, 'SELECT LastStatus, LastSentAt FROM WebhookEndpoints WHERE Id = ?', id)[0]!;
    assert.equal(endpoint['LastStatus'], '503');
    assert.match(String(endpoint['LastSentAt']), /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d(\.\d{1,7})?$/);
});

test('an unreachable target backs off as a whole, gives the attempt back, and comes up again', async (t) => {
    const file = notifyDb(t);
    const port = await freePort();
    const id = addEndpoint(file, `http://127.0.0.1:${port}/hook`);
    event(file);
    event(file);
    const h = harness(t, file);
    await h.run();
    let [first, second] = deliveries(file);
    assert.deepEqual([first!['State'], first!['Attempts'], first!['LastResult'], first!['NextAt']], ['pending', 0, 'refused', NOW + MINUTE]);
    assert.deepEqual([second!['State'], second!['Attempts']], ['pending', 0]);
    assert.equal(rows(file, 'SELECT LastStatus FROM WebhookEndpoints')[0]!['LastStatus'], 'error');
    const state = JSON.parse(fact(file, TARGETS)!)[`webhook:${id}`];
    assert.deepEqual([state.state, state.step, state.retryAt], ['down', 0, NOW + MINUTE]);
    assert.deepEqual(h.lines.filter((l) => l.level !== 'debug').map((l) => [l.level, l.msg, l['reason']]), [['warn', 'notify-target-down', 'refused']]);
    // Within the window nothing is tried; then one probe, which fails again: 5 minutes, no attempt used, no new warning
    h.clock.add(MINUTE - 1);
    await h.run();
    assert.equal(deliveries(file)[0]!['LastResult'], 'refused');
    h.clock.add(1);
    await h.run();
    assert.equal(JSON.parse(fact(file, TARGETS)!)[`webhook:${id}`].step, 1);
    assert.equal(deliveries(file)[0]!['NextAt'], h.clock.now() + 5 * MINUTE);
    assert.equal(h.lines.filter((l) => l.level === 'warn').length, 1);
    // The receiver is back: the rows go in order and the target is up
    const r = await receiver(t);
    sql(file, 'UPDATE WebhookEndpoints SET Url = ? WHERE Id = ?', `${r.base}/hook`, id);
    h.clock.add(5 * MINUTE);
    await h.run();
    await h.run();
    [first, second] = deliveries(file);
    assert.deepEqual([first!['State'], first!['Attempts'], second!['State'], second!['Attempts']], ['sent', 1, 'sent', 1]);
    assert.deepEqual(r.got.map((g) => JSON.parse(g.body).event), ['item.checkout', 'item.checkout']);
    assert.deepEqual(JSON.parse(fact(file, TARGETS)!), {});
    assert.ok(h.lines.some((l) => l.msg === 'notify-target-up' && l.level === 'info'));
});

test('401 from ntfy pauses the target, also across ticks, until its settings change', async (t) => {
    const file = notifyDb(t);
    const r = await receiver(t, [{ status: 401 }]);
    ntfyOn(file, r.base);
    notify(file, 'notice', 'checkout', { item: 'Drill', by: 'Anna', client: null });
    const h = harness(t, file);
    await h.run();
    assert.deepEqual(deliveries(file).map((d) => [d['State'], d['Attempts'], d['LastResult']]), [['pending', 0, '401']]);
    assert.equal(JSON.parse(fact(file, TARGETS)!)['ntfy:ntfy'].state, 'paused');
    assert.deepEqual(h.lines.filter((l) => l.level === 'error').map((l) => [l.msg, l['reason'], l['target']]), [['notify-target-paused', 'auth', `ntfy (127.0.0.1:${r.port})`]]);
    h.clock.add(2 * HOUR);
    await h.run();
    assert.equal(r.got.length, 1, 'paused: nothing sent, however long');
    setting(file, 'ntfy.token', 'tk_new_token');
    await h.run();
    assert.equal(r.got.length, 2);
    assert.equal(r.got[1]!.headers['authorization'], 'Bearer tk_new_token');
    assert.deepEqual(deliveries(file).map((d) => [d['State'], d['Attempts']]), [['sent', 1]], 'the paused attempt was given back');
    assert.ok(h.lines.some((l) => l.msg === 'notify-target-up' && l['reason'] === 'settings changed'));
});

test('a lease that runs out after more than 5 claims fails the row as crashed; a cut 5th attempt is sent once more', async (t) => {
    const file = notifyDb(t);
    delivery(file, { State: 'sending', Attempts: 6, LeaseUntil: NOW - 1 });
    delivery(file, { State: 'sending', Attempts: 5, LeaseUntil: NOW - 1, Target: '2', NotificationId: 2 });
    const db = openDb(file);
    t.after(() => db.close());
    assert.deepEqual(crashed(db, window(NOW), 5, false).map((c) => c.Id), [1], 'the look changes nothing');
    assert.deepEqual(withImmediate(db, () => crashed(db, window(NOW), 5, true)).map((c) => [c.Id, c.Attempts]), [[1, 6]]);
    assert.deepEqual(deliveries(file).map((d) => [d['State'], d['LastResult']]), [['failed', 'crashed'], ['sending', null]]);
    // The second row's 5th attempt was cut: it is due again, and a 6th claim that is cut too is its last
    assert.deepEqual(dueRows(db, window(NOW)).map((d) => d.Id), [2]);
    assert.ok(claim(db, 2, 'x', NOW + 70 * SECOND));
    assert.equal(withImmediate(db, () => crashed(db, window(NOW + 71 * SECOND), 5, true)).length, 1);

    // Through the sender: 503 four times, then the 5th attempt cut by a stop; after the restart it is sent once more
    const other = notifyDb(t);
    const r = await receiver(t);
    const id = addEndpoint(other, `${r.base}/hook`);
    delivery(other, { Target: String(id), State: 'sending', Attempts: 5, ClaimToken: 'cut', LeaseUntil: NOW - 1, LastResult: '503',
        Body: '{"event":"a","timestamp":"x","data":{}}' });
    sql(other, "UPDATE NodeState SET Value = '99' WHERE Key = 'notify.expanded-to'");
    const h = harness(t, other);
    await h.run();
    assert.deepEqual(deliveries(other).map((d) => [d['State'], d['Attempts'], d['LastResult']]), [['sent', 6, '200']]);
    assert.equal(r.got.length, 1);
});

test('maximum ages: ntfy 6 h, webhook 24 h; a row past it is dropped at the claim; a notification older than 24 h gets none', async (t) => {
    const file = notifyDb(t);
    const r = await receiver(t);
    ntfyOn(file, r.base);
    addEndpoint(file, `${r.base}/hook`);
    notify(file, 'notice', 'checkin', { item: 'Drill', by: 'Anna' }, NOW - 10);
    event(file, NOW - 10);
    notify(file, 'notice', 'checkin', { item: 'Old', by: 'Anna' }, NOW - 24 * HOUR - 1);
    const h = harness(t, file);
    h.sender.tick(); // fan-out and claim of both
    await h.sender.idle();
    assert.deepEqual(deliveries(file).map((d) => [d['Channel'], d['NotAfter'] as number - (NOW - 10)]), [['ntfy', 6 * HOUR], ['webhook', 24 * HOUR]]);
    // Two more, then the clock passes 6 h: the push is dropped unsent, the webhook still goes
    sql(file, "UPDATE NotificationDeliveries SET State = 'pending', DoneAt = NULL");
    h.clock.add(6 * HOUR);
    const before = r.got.length;
    await h.run();
    assert.deepEqual(deliveries(file).map((d) => [d['Channel'], d['State'], d['LastResult']]), [['ntfy', 'dropped', 'expired'], ['webhook', 'sent', '200']]);
    assert.equal(r.got.length, before + 1);
    // Dropped counts go out at most once a minute
    h.clock.add(MINUTE);
    h.sender.tick();
    assert.deepEqual(h.lines.filter((l) => l.msg === 'notify-dropped').map((l) => [l['reason'], l['count']]).sort(), [['expired', 1], ['too-old', 1]]);
});

test('the clock rule: a NextAt or retryAt further ahead than it can be counts as now', async (t) => {
    const file = notifyDb(t);
    const r = await receiver(t);
    const id = addEndpoint(file, `${r.base}/hook`);
    delivery(file, { Target: String(id), NextAt: NOW + 3 * HOUR, Body: '{"event":"a","timestamp":"x","data":{}}' });
    sql(file, 'INSERT INTO NodeState (Key, Value) VALUES (?, ?)', TARGETS,
        JSON.stringify({ [`webhook:${id}`]: { state: 'down', reason: 'refused', since: NOW, retryAt: NOW + 5 * HOUR, step: 3, fingerprint: null } }));
    sql(file, "UPDATE NodeState SET Value = '99' WHERE Key = 'notify.expanded-to'");
    const h = harness(t, file);
    await h.run();
    assert.equal(r.got.length, 1, 'neither the row nor the target waits hours after the clock stepped back');
    assert.equal(deliveries(file)[0]!['State'], 'sent');
});

test('fan-out: the cap writes rows above it as dropped (overflow); a second fan-out of the same rows adds nothing', (t) => {
    const file = notifyDb(t);
    for (let i = 0; i < 4; i++) event(file);
    const db = new DatabaseSync(file);
    t.after(() => db.close());
    const plan = () => ({ deliveries: [{ channel: 'webhook', target: '1', body: 'b', notAfter: NOW + HOUR }] });
    const done = withImmediate(db, () => fanOut(db, NOW, plan, 10, 2));
    assert.deepEqual([done.read, done.inserted, [...done.dropped]], [4, 4, [['overflow', 2]]]);
    assert.deepEqual(deliveries(file).map((d) => [d['State'], d['LastResult'], d['Body']]),
        [['pending', null, 'b'], ['pending', null, 'b'], ['dropped', 'overflow', null], ['dropped', 'overflow', null]]);
    db.prepare("UPDATE NodeState SET Value = '0' WHERE Key = 'notify.expanded-to'").run();
    const again = withImmediate(db, () => fanOut(db, NOW, plan, 10, 2));
    assert.deepEqual([again.read, again.inserted], [4, 0], 'INSERT OR IGNORE on (NotificationId, Channel, Target)');
    assert.equal(deliveries(file).length, 4);
});

test('retention: sent after 7 days, failed and dropped after 30, notifications after 7 days once fanned out; in batches', (t) => {
    const file = notifyDb(t);
    const DAY = 24 * HOUR;
    const db = new DatabaseSync(file);
    t.after(() => db.close());
    const insert = db.prepare(`INSERT INTO NotificationDeliveries (NotificationId, Key, Channel, Target, State, NextAt, NotAfter, CreatedAt, DoneAt)
        VALUES (?, ?, 'webhook', '1', ?, 0, 0, 0, ?)`);
    db.prepare('BEGIN').run();
    for (let i = 0; i < 1_200; i++) insert.run(int(i), `k${i}`, 'sent', int(NOW - 8 * DAY));
    insert.run(int(5_000), 'fresh-sent', 'sent', int(NOW - 6 * DAY));
    insert.run(int(5_001), 'failed-20', 'failed', int(NOW - 20 * DAY));
    insert.run(int(5_002), 'dropped-31', 'dropped', int(NOW - 31 * DAY));
    insert.run(int(5_003), 'pending', 'pending', null);
    db.prepare('COMMIT').run();
    notify(file, 'event', 'a', {}, NOW - 8 * DAY);
    notify(file, 'event', 'b', {}, NOW - 8 * DAY);
    sql(file, "UPDATE NodeState SET Value = '1' WHERE Key = 'notify.expanded-to'");
    const h = harness(t, file);
    assert.equal(h.sender.cleanUp(), 1_202);
    assert.equal(h.sender.cleanUp(), 0, 'nothing left');
    assert.deepEqual(rows(file, 'SELECT Key FROM NotificationDeliveries ORDER BY Id').map((r) => r['Key']), ['fresh-sent', 'failed-20', 'pending']);
    assert.deepEqual(rows(file, 'SELECT Name FROM Notifications').map((r) => r['Name']), ['b'], 'above the mark: kept');
    assert.deepEqual(h.lines.filter((l) => l.msg === 'notifications cleaned up').map((l) => [l['deleted'], l['batches']]), [[1_202, 4]]);
});

test('retention batch: failed and dropped first, then sent, together at most the batch; notifications by CreatedAt, then text and blobs', (t) => {
    const file = notifyDb(t);
    const DAY = 24 * HOUR;
    for (const [i, state, age] of [[1, 'sent', 8], [2, 'failed', 31], [3, 'sent', 9], [4, 'dropped', 40], [5, 'failed', 20], [6, 'sent', 6]] as const)
        delivery(file, { NotificationId: i, Key: `${i}`.padEnd(32, 'r'), State: state, DoneAt: NOW - age * DAY });
    for (const at of [`${NOW - 8 * DAY}`, `${NOW - 8 * DAY} + 0.5`, "'yesterday'", "x'00'", `${NOW}`, `${NOW - 9 * DAY}`])
        sql(file, `INSERT INTO Notifications (Kind, Name, Payload, Source, CreatedAt) VALUES ('event', 'x', '{}', 'dotnet', ${at})`);
    sql(file, "UPDATE NodeState SET Value = '5' WHERE Key = 'notify.expanded-to'");
    const db = openDb(file, { timeoutMs: 2_000 });
    t.after(() => db.close());
    const cuts = { sent: NOW - 7 * DAY, failed: NOW - 30 * DAY, notifications: NOW - 7 * DAY };
    const keys = (): unknown[] => rows(file, 'SELECT NotificationId FROM NotificationDeliveries ORDER BY Id').map((r) => r['NotificationId']);
    const ids = (): unknown[] => rows(file, 'SELECT Id FROM Notifications ORDER BY Id').map((r) => r['Id']);
    assert.equal(withImmediate(db, () => cleanUpBatch(db, cuts, 3), 0), 6);
    assert.deepEqual([keys(), ids()], [[1, 5, 6], [4, 5, 6]], 'the old failed and dropped, then the oldest sent; two old notifications, then a text one');
    assert.equal(withImmediate(db, () => cleanUpBatch(db, cuts, 3), 0), 2);
    assert.deepEqual([keys(), ids()], [[5, 6], [5, 6]], 'above the mark: kept');
    assert.equal(withImmediate(db, () => cleanUpBatch(db, cuts, 3), 0), 0);
});

test('a busy database: a tick gives up within about 50 ms, the result waits in memory and is written later', async (t) => {
    const file = notifyDb(t);
    const r = await receiver(t);
    const id = addEndpoint(file, `${r.base}/hook`);
    event(file);
    const h = harness(t, file);
    h.sender.tick();
    const lock = new DatabaseSync(file);
    t.after(() => lock.close());
    lock.prepare('BEGIN IMMEDIATE').run();
    await h.sender.idle();
    assert.equal(r.got.length, 1);
    const began = performance.now();
    h.sender.tick();
    // Well below the 2 s a connection waits by default, with room for a loaded machine
    assert.ok(performance.now() - began < 1_500, `tick took ${performance.now() - began} ms`);
    assert.equal(deliveries(file)[0]!['State'], 'sending');
    lock.prepare('COMMIT').run();
    h.sender.tick();
    assert.equal(deliveries(file)[0]!['State'], 'sent');
    assert.equal(rows(file, 'SELECT LastStatus FROM WebhookEndpoints WHERE Id = ?', id)[0]!['LastStatus'], '200');
});

test('a mail delivery: sent through the transport, its body set NULL once done', async (t) => {
    const file = notifyDb(t);
    const r = await receiver(t, [{ status: 200, body: '{"Messages":[{"Status":"success"}]}' }]);
    for (const [key, value] of [['module.email.enabled', 'true'], ['module.email.mailjetApiKey', 'mj-key'], ['module.email.mailjetSecretKey', 'mj-secret'],
        ['module.email.fromAddress', 'store@example.test']] as const) setting(file, key, value);
    delivery(file, { Channel: 'mail', Target: 'anna@example.test', Body: JSON.stringify({ to: 'anna@example.test', subject: 'S', html: '<b>H</b>', text: 'H' }) });
    sql(file, "UPDATE NodeState SET Value = '99' WHERE Key = 'notify.expanded-to'");
    const h = harness(t, file, { mailUrl: `${r.base}/v3.1/send` });
    await h.run();
    assert.deepEqual(deliveries(file).map((d) => [d['State'], d['Body'], d['LastResult']]), [['sent', null, '200']]);
    assert.equal(JSON.parse(r.got[0]!.body).Messages[0].To[0].Email, 'anna@example.test');
});
