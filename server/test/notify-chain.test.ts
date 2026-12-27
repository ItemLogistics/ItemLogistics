// The claim after a send (src/notify/sender.ts): a target that stays up sends its rows one after the other, not one a
// tick, still one at a time and at most 3 targets at once; the places go round all busy targets, however many; a slow
// target holds only its own place; a target that goes down or is paused stops at once, one that answers 'busy' waits
// for the next tick.
// Runs on both databases: the journal of a SQLite file is a case of its own
import assert from 'node:assert/strict';
import { createServer, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import test from 'node:test';
import { TARGETS } from '../src/db/notify-queue.ts';
import { createSender } from '../src/notify/sender.ts';
import { type At, onlySqlite } from './any-db.ts';
import {
    addEndpoint, deliveries, fact, harness, MINUTE, notify, notifyDb, NOW, ntfyOn, receiver, rows, SECOND, sql, until,
} from './notify-helpers.ts';
import { freePort, measured, PATIENT_MS } from './helpers.ts';

const HOUR = 60 * MINUTE;
/** Ten times the usual limits, so that a send lasts through a machine that stands still. */
const LONG = { second: 10 * SECOND };
const pause = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/** A receiver that answers after `delayMs`, or (held) only when the test answers; it notes the order and the overlap. */
async function tracker(t: { after(fn: () => Promise<void>): void }, options: { delayMs?: number; held?: boolean } = {}) {
    const started: string[] = [];
    const open = new Map<string, ServerResponse[]>();
    let most = 0;
    let mostPerPath = 0;
    const count = (): number => [...open.values()].reduce((n, list) => n + list.length, 0);
    const server = createServer((req, res) => {
        req.resume();
        req.on('end', () => {
            const path = req.url ?? '';
            started.push(path);
            const list = open.get(path) ?? [];
            list.push(res);
            open.set(path, list);
            most = Math.max(most, count());
            mostPerPath = Math.max(mostPerPath, list.length);
            if (!options.held) setTimeout(() => answer(path), options.delayMs ?? 0);
        });
    });
    const answer = (path: string): void => {
        const res = open.get(path)?.shift();
        res?.writeHead(200).end();
    };
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    t.after(() => new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
    }));
    return {
        base: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, started, answer,
        /** The paths waiting for an answer, oldest first. */
        waiting: (): string[] => started.filter((_, i) => i >= started.length - count()),
        get most() {
            return most;
        },
        get mostPerPath() {
            return mostPerPath;
        },
    };
}

// Deliveries written directly, oldest first; the mark is moved past every notification, so the sender only claims.
function deliveriesFor(file: At, target: number, n: number): void {
    for (let i = 0; i < n; i++) {
        sql(file, `INSERT INTO NotificationDeliveries (NotificationId, Key, Channel, Target, Body, State, Attempts, NextAt, NotAfter, CreatedAt)
            VALUES (?, ?, 'webhook', ?, '{"event":"x"}', 'pending', 0, ?, ?, ?)`, target * 100 + i, `${target}-${i}`.padEnd(32, 'k'), String(target), NOW, NOW + HOUR, NOW);
    }
    sql(file, "UPDATE NodeState SET Value = '999' WHERE Key = 'notify.expanded-to'");
}

// Also in another journal mode than WAL, where the claim after a send keeps synchronous FULL (sqlite.ts walNormal)
for (const wal of [true, false]) {
    test(`20 rows to one webhook go in one tick, oldest first and one at a time (${wal ? 'WAL' : 'rollback journal'})`, onlySqlite(!wal && 'the journal is of a SQLite file'), async (t) => {
        const file = notifyDb(t, { wal });
        const r = await tracker(t, { delayMs: 2 });
        addEndpoint(file, `${r.base}/hook`);
        for (let i = 0; i < 20; i++) notify(file, 'event', 'item.checkout', { item: { id: i } });
        const h = harness(t, file, LONG);
        await h.run();
        assert.equal(r.started.length, 20);
        assert.equal(r.mostPerPath, 1, 'one send at a time');
        const sent = deliveries(file);
        assert.deepEqual(sent.map((d) => d['State']), Array(20).fill('sent'));
        assert.deepEqual(rows(file, 'SELECT LastStatus FROM WebhookEndpoints'), [{ LastStatus: '200' }]);
    });
}

// One send a tick would take about 20 s here; the bounds leave a slow machine room and still catch that clearly. It runs
// again when a time was missed, as a machine that stands still misses it once.
test('at the installed pace (a tick each second) 20 rows to one webhook are all sent in a few ticks, not one a tick', (t) => measured(t, async () => {
    const file = notifyDb(t);
    const r = await receiver(t);
    addEndpoint(file, `${r.base}/hook`);
    for (let i = 0; i < 20; i++) notify(file, 'event', 'item.checkout', { item: { id: i } }, Date.now());
    const begun = performance.now();
    const at: number[] = [];
    const sender = createSender({ place: file, second: SECOND, outbound: 'loopback', now: Date.now, log: () => {} }, { tick: true });
    t.after(() => sender.stop());
    for (let seen = 0; seen < 20 && performance.now() - begun < 10_000; await pause(2)) for (; seen < r.got.length; seen++) at.push(performance.now() - begun);
    await sender.idle();
    sender.stop();
    assert.equal(r.got.length, 20);
    const spread = at.at(-1)! - at[0]!;
    t.diagnostic(`first send after ${Math.round(at[0]!)} ms (the first tick), the last ${Math.round(spread)} ms later`);
    assert.ok(at.at(-1)! < 8_000, `the last send ${at.at(-1)} ms after the start`);
    assert.ok(spread < 5_000, `20 sends took ${spread} ms`);
    assert.deepEqual(r.got.map((g) => JSON.parse(g.body).data.item.id), Array.from({ length: 20 }, (_, i) => i), 'oldest first');
}));

for (const [n, each] of [[4, 5], [5, 5], [6, 4]] as const) {
    test(`with ${n} busy targets the 3 places go round: each target that waits gets one before any sends again`, async (t) => {
        const file = notifyDb(t);
        const r = await tracker(t, { held: true });
        const names = 'abcdef'.slice(0, n);
        const ids = [...names].map((name) => addEndpoint(file, `${r.base}/${name}`));
        // a's rows are all older than b's, and so on: oldest first alone would send a's rows before any of the last target
        for (const id of ids) deliveriesFor(file, id, each);
        const h = harness(t, file, LONG);
        h.sender.tick();
        await until(() => r.started.length === 3);
        for (let i = 3; i < n * each; i++) {
            r.answer(r.waiting()[0]!);
            await until(() => r.started.length === i + 1);
        }
        while (r.waiting().length > 0) r.answer(r.waiting()[0]!);
        await h.sender.idle();
        assert.deepEqual(r.started, Array.from({ length: n * each }, (_, i) => `/${names[i % n]}`));
        assert.deepEqual([r.most, r.mostPerPath], [3, 1]);
        assert.deepEqual(new Set(deliveries(file).map((d) => d['State'])), new Set(['sent']));
    });
}

test('a slow target holds only its own place: the others go on', async (t) => {
    const file = notifyDb(t);
    const slow = await tracker(t, { held: true });
    const fast = await receiver(t);
    const one = addEndpoint(file, `${slow.base}/one`);
    const two = addEndpoint(file, `${slow.base}/two`);
    const quick = addEndpoint(file, `${fast.base}/quick`);
    for (const id of [one, two]) deliveriesFor(file, id, 3);
    deliveriesFor(file, quick, 15);
    const h = harness(t, file, LONG);
    h.sender.tick();
    await until(() => fast.got.length === 15);
    assert.deepEqual([fast.got.length, slow.started], [15, ['/one', '/two']]);
    slow.answer('/one');
    await until(() => slow.started.length === 3);
    assert.deepEqual(slow.started, ['/one', '/two', '/one']);
    for (const end = performance.now() + PATIENT_MS; (slow.waiting().length > 0 || slow.started.length < 6) && performance.now() < end; await pause(5))
        for (const path of slow.waiting()) slow.answer(path);
    assert.deepEqual([slow.started.length, slow.waiting()], [6, []]);
    await h.sender.idle();
    assert.equal(deliveries(file).filter((d) => d['State'] === 'sent').length, 21);
});

test('a target that goes down or is paused stops at once; one that answers busy waits for the next tick; a row error does not stop its target', async (t) => {
    const file = notifyDb(t);
    const down = addEndpoint(file, `http://127.0.0.1:${await freePort()}/hook`);
    deliveriesFor(file, down, 5);
    const flaky = await receiver(t, [{ status: 503 }, { status: 404 }]);
    const shaky = addEndpoint(file, `${flaky.base}/hook`);
    deliveriesFor(file, shaky, 4);
    const ntfy = await receiver(t, [{ status: 401 }]);
    ntfyOn(file, ntfy.base, { on: ['checkin'] });
    for (let i = 0; i < 3; i++) notify(file, 'notice', 'checkin', { item: 'Drill', by: 'Anna' });
    sql(file, "UPDATE NodeState SET Value = '0' WHERE Key = 'notify.expanded-to'");
    const h = harness(t, file, LONG);
    await h.run();
    const of = (target: string, channel = 'webhook') => rows(file, 'SELECT State, Attempts, LastResult FROM NotificationDeliveries WHERE Channel = ? AND Target = ? ORDER BY Id', channel, target)
        .map((d) => [d['State'], d['Attempts'], d['LastResult']]);
    assert.deepEqual(of(String(down)), [['pending', 0, 'refused'], ...Array(4).fill(['pending', 0, null])], 'one try, then the target is down');
    // A 503 says the receiver is busy: its next row waits for the next tick, not sent back to back
    assert.deepEqual([of(String(shaky)), flaky.got.length], [[['pending', 1, '503'], ...Array(3).fill(['pending', 0, null])], 1]);
    await h.run();
    // A 404 is an error of the row alone: the target goes on in the same run
    assert.deepEqual(of(String(shaky)), [['pending', 1, '503'], ['failed', 1, '404'], ['sent', 1, '200'], ['sent', 1, '200']]);
    assert.equal(flaky.got.length, 4);
    assert.equal(ntfy.got.length, 1);
    assert.deepEqual(of('ntfy', 'ntfy'), [['pending', 0, '401'], ['pending', 0, null], ['pending', 0, null]]);
    const targets = JSON.parse(fact(file, TARGETS)!);
    assert.deepEqual([targets[`webhook:${down}`].state, targets['ntfy:ntfy'].state], ['down', 'paused']);
});
