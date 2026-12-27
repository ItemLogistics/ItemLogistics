// The lists known by their request id (src/stock/scan-requests.ts, #65 step 10c): what ScanRequestTests checked in the .NET app. A
// list sent again is booked once, also after a restart and at the same time; a question either finds it booked or discards it.
import assert from 'node:assert/strict';
import test from 'node:test';
import type { Who } from '../src/audit/who.ts';
import { Worker } from 'node:worker_threads';
import { ListDiscarded } from '../src/stock/move.ts';
import { accessTo, folderOf } from './any-db.ts';
import { list, row, scans } from './scan-helpers.ts';
import { NOW, patient } from './step7-helpers.ts';
import { rows } from './stock-helpers.ts';
import { open } from './signin-helpers.ts';

const SAM: Who = { id: 2, username: 'sam', origin: 'page' };
const DAY = 86_400_000;
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

test('sent again, also after a restart: the saved answer, nothing booked, no message; another user with the same id books', async (t) => {
    const s = scans(t);
    const drill = s.drill(), saw = s.drill('Saw'), { kit } = s.kitOut('Koffer für "Süd" & <Nord>', [saw]);
    const first = await s.move(list([row(drill, 2)], { requestId: 'lost-1', to: 'Anna' }));
    const back = await s.move(list([row(saw)], { requestId: 'lost-2' }));
    assert.deepEqual(back, { rows: 1, kitsBack: [{ kitId: kit, name: 'Koffer für "Süd" & <Nord>' }] });
    // Saved as the .NET app wrote it, so its rows and Node's read the same
    assert.deepEqual(rows(s.file, 'SELECT UserId, CreatedAt, Result, Discarded FROM ScanRequests ORDER BY Id'), [
        { UserId: 1, CreatedAt: '2026-12-15 12:00:00', Result: '{"rows":1,"kitsBack":[]}', Discarded: 0 },
        { UserId: 1, CreatedAt: '2026-12-15 12:00:00', Result: `{"rows":1,"kitsBack":[{"kitId":${kit},"name":"Koffer f\\u00FCr \\u0022S\\u00FCd\\u0022 \\u0026 \\u003CNord\\u003E"}]}`, Discarded: 0 }]);
    s.clear();
    const before = s.everything(), restarted = { access: accessTo(s.file) };
    assert.deepEqual(await s.move(list([row(drill, 2)], { requestId: 'lost-1', to: 'Anna' }), restarted), first);
    assert.deepEqual(await s.move(list([row(saw)], { requestId: 'lost-2' }), restarted), back);
    assert.deepEqual(await s.find('lost-2', restarted), back);
    assert.equal(await s.find('lost-2', { ...restarted, actor: SAM }), null);
    assert.equal(s.everything(), before);
    await s.move(list([row(drill)], { requestId: 'lost-1', to: 'Cem' }), { ...restarted, actor: SAM });
    assert.deepEqual([s.out(drill), s.differences()], [3, []]);
});

test('asked and not booked: the list is discarded, a late request books nothing, also after a restart', async (t) => {
    const s = scans(t);
    const drill = s.drill();
    const send = (requestId: string, options = {}) => s.move(list([row(drill)], { requestId, to: 'Anna' }), options);
    assert.equal(await s.find('late'), null);
    for (const options of [{}, { access: accessTo(s.file) }]) {
        await assert.rejects(send('late', options), (e: Error) => e instanceof ListDiscarded && e.message === 'This list was discarded.');
        assert.equal(await s.find('late', options), null);
    }
    assert.deepEqual([s.out(drill), s.saved(), rows(s.file, 'SELECT Result, Discarded FROM ScanRequests')], [0, [], [{ Result: '', Discarded: 1 }]]);
    // With a new id it books, once; only the list of this user was discarded
    await send('late-new');
    await send('late-new');
    assert.deepEqual([s.out(drill), s.saved()], [1, ['late-new']]);
    await send('late', { actor: SAM });
    assert.deepEqual([s.out(drill), await s.find('late-new'), s.differences()], [2, { rows: 1, kitsBack: [] }, []]);
    for (const id of ['', ' ', 'x'.repeat(101)]) await assert.rejects(s.find(id), /The request has no valid id\./);
});

test('equal lists at the same time wait for the lock and book once, and so does asking; a refused list can be sent again', async (t) => {
    const s = scans(t);
    const drill = s.drill();
    const other = open(s.file);
    other.prepare('BEGIN IMMEDIATE').run();
    let done = 0;
    const count = <T>(work: Promise<T>): Promise<T> => work.finally(() => done++);
    const moves = Array.from({ length: 6 }, (_, i) => count(s.move(list([row(drill, 2)], { requestId: 'twice', to: 'Anna' }), { access: patient(i % 2 ? accessTo(s.file) : s.access) })));
    await wait(150);
    const early = done;
    other.prepare('COMMIT').run();
    other.close();
    assert.equal(early, 0);
    for (const answer of await Promise.all(moves)) assert.deepEqual(answer, { rows: 1, kitsBack: [] });
    assert.deepEqual([await s.find('twice'), s.out(drill), s.recordsOf(drill).length, s.saved()], [{ rows: 1, kitsBack: [] }, 2, 1, ['twice']]);

    await assert.rejects(s.move(list([row(drill, 99)], { requestId: 'too-many', to: 'Anna' })), /Only 8 available/);
    assert.equal(rows(s.file, "SELECT 1 FROM ScanRequests WHERE RequestId = 'too-many'").length, 0);
    await s.move(list([row(drill)], { requestId: 'too-many', to: 'Anna' }));
    assert.equal(s.out(drill), 3);
});

test('threads that send and ask at the same time: each list has one final answer for all, and is booked once or never', async (t) => {
    const s = scans(t);
    const COUNT = 60, drill = s.drill('Drill', COUNT);
    const ids = Array.from({ length: COUNT }, (_, i) => `race-${i}`);
    const start = new SharedArrayBuffer(8), gate = new Int32Array(start), outs: Int32Array[] = [];
    const ends = [false, false, true, true].map((ask) => {
        const out = new SharedArrayBuffer(4 * COUNT);
        outs.push(new Int32Array(out));
        const worker = new Worker(new URL('./scan-worker.ts', import.meta.url), { workerData: { file: s.file, folder: folderOf(s.file), item: drill, ids, ask, start, out } });
        t.after(() => worker.terminate());
        return new Promise<void>((resolve, reject) => { worker.once('error', reject); worker.once('exit', () => resolve()); });
    });
    while (Atomics.load(gate, 1) < 4) await wait(5);
    Atomics.store(gate, 0, 1);
    Atomics.notify(gate, 0);
    await Promise.all(ends);
    const booked = new Set(s.saved());
    ids.forEach((id, i) => assert.deepEqual(outs.map((o) => o[i]), Array.from({ length: 4 }, () => booked.has(id) ? 1 : 2), id));
    assert.deepEqual([s.out(drill), s.recordsOf(drill).length, s.differences()], [booked.size, booked.size, []]);
});

test('lists older than 30 days are forgotten when the next one is saved', async (t) => {
    const s = scans(t);
    const drill = s.drill();
    const send = (requestId: string, now: number) => s.move(list([row(drill)], { requestId, to: 'Anna' }), { now });
    await send('old', NOW);
    await send('younger', NOW + 29 * DAY);
    await send('at the limit', NOW + 30 * DAY);
    assert.deepEqual(s.saved(), ['old', 'younger', 'at the limit']);
    await send('new', NOW + 30 * DAY + 60_000);
    assert.deepEqual(s.saved(), ['younger', 'at the limit', 'new']);
    assert.notEqual(await s.find('younger', { now: NOW + 30 * DAY + 60_000 }), null);
});
