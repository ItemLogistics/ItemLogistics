// The hash turns of the sign-in pages (#65 step 8h, signin/hash-turns.ts), with a hash that only waits (no CPU): at
// most 6 at once, a free turn to the waiting sources in rotation, a known-browser source of its own, and NoTurn for
// the 65th waiting try of one source and for a try that waited too long.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { HashTurns, MAX_AT_ONCE, MAX_WAIT_MS, MAX_WAITING, NoTurn } from '../src/signin/hash-turns.ts';

/** A turn of the event loop, also while the timers stand still. */
const turn = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

/** A hash the test ends by hand, in the order it started. */
function gate() {
    const started: string[] = [];
    const ends: (() => void)[] = [];
    const work = (name: string) => () => new Promise<string>((resolve) => {
        started.push(name);
        ends.push(() => resolve(name));
    });
    const finish = async (n = 1) => {
        for (let i = 0; i < n; i++) {
            ends.shift()!();
            await turn();
        }
    };
    return { started, work, finish };
}

test('the limits are 6 at once, 64 waiting per source, 4 s', () => {
    assert.deepEqual([MAX_AT_ONCE, MAX_WAITING, MAX_WAIT_MS], [6, 64, 4_000]);
});

test('at most 6 at once; a free turn goes to the waiting sources in rotation', async () => {
    const turns = new HashTurns({ waitMs: 60_000 });
    const g = gate();
    const all: Promise<string>[] = [];
    for (let i = 0; i < 10; i++) all.push(turns.run('flood', g.work(`flood${i}`)));
    for (const s of ['b', 'known:nonce']) for (let i = 0; i < 2; i++) all.push(turns.run(s, g.work(`${s}${i}`)));
    await turn();
    assert.equal(g.started.length, 6);
    assert.deepEqual(turns.state, { running: 6, waiting: 8 });
    await g.finish(3);
    // flood, b and the known browser in turn, not the four flood tries that came first
    assert.deepEqual(g.started.slice(6), ['flood6', 'b0', 'known:nonce0']);
    await g.finish(3);
    assert.deepEqual(g.started.slice(9), ['flood7', 'b1', 'known:nonce1']);
    await g.finish(8);
    assert.equal((await Promise.all(all)).length, 14);
    assert.deepEqual(turns.state, { running: 0, waiting: 0 });
});

test('the 65th waiting try of one source and a try that waited too long get NoTurn; other sources go on', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const turns = new HashTurns({ waitMs: 200 });
    const g = gate();
    const running = Array.from({ length: 6 }, (_, i) => turns.run('a', g.work(`r${i}`)));
    const waiting = Array.from({ length: 64 }, (_, i) => turns.run('a', g.work(`w${i}`)).catch((e: unknown) => e));
    let over: unknown;
    turns.run('a', g.work('over')).catch((e: unknown) => (over = e));
    await turn();
    assert.ok(over instanceof NoTurn, 'refused at once');
    t.mock.timers.tick(100);
    const other = turns.run('b', g.work('b'));
    t.mock.timers.tick(99);
    assert.deepEqual(turns.state, { running: 6, waiting: 65 });
    t.mock.timers.tick(1);
    assert.deepEqual(turns.state, { running: 6, waiting: 1 });
    assert.ok((await Promise.all(waiting)).every((e) => e instanceof NoTurn));
    await g.finish(1);
    assert.equal(g.started.at(-1), 'b', 'the other source still had its try waiting');
    await g.finish(6);
    assert.deepEqual((await Promise.all([...running, other])).length, 7);
});

test('a hash that throws gives its turn back', async () => {
    const turns = new HashTurns({ atOnce: 1, waitMs: 1_000 });
    await assert.rejects(turns.run('a', () => Promise.reject(new Error('broken'))), /broken/);
    await assert.rejects(turns.run('a', () => { throw new Error('sync'); }), /sync/);
    assert.equal(await turns.run('a', async () => 'fine'), 'fine');
    assert.deepEqual(turns.state, { running: 0, waiting: 0 });
});
