// The parts both commands start (start-parts.ts, #65 step 12): nothing is sent or planned before begin, nothing new after
// stop, and a begin that comes after stop starts nothing (a signal while the ports are still being opened).
import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { setTimeout as pause } from 'node:timers/promises';
import type { CleanUpTimes } from '../src/signin/store.ts';
import { openParts, type Parts } from '../src/start-parts.ts';
import { indexState } from './db-helpers.ts';
import { addEndpoint, deliveries, fact, notify, notifyDb, receiver, sql, until, type Receiver } from './notify-helpers.ts';
import { repositoryTexts } from './texts-helpers.ts';

/** The parts on a database with a webhook and one notification waiting; a second lasts 100 ms by default, so the plan ticks every 500 ms. */
async function waiting(t: TestContext, cleanUp?: CleanUpTimes, second = 100): Promise<{ file: string; parts: Parts; hook: Receiver }> {
    const file = notifyDb(t);
    const hook = await receiver(t);
    addEndpoint(file, `${hook.base}/hook`);
    checkout(file);
    const parts = openParts({
        db: file, version: 'test', env: {}, texts: repositoryTexts(), log: () => {}, cleanUp, notify: { second, outbound: 'loopback' },
    });
    t.after(parts.stop);
    assert.ok(parts.sessions !== null && parts.notify !== null && parts.db !== null);
    return { file, parts, hook };
}

const checkout = (file: string): number => notify(file, 'event', 'item.checkout', { item: { id: 1 } }, Date.now());
/** The deliveries it got: one whose answer came too late is sent again under the same key. */
const got = (hook: Receiver): number => new Set(hook.got.map((r) => r.headers['x-itemlogistics-delivery'])).size;
const planned = (file: string): boolean => fact(file, 'mail.planned-to') !== undefined;

test('nothing is sent or planned before begin, and nothing new after stop', async (t) => {
    const { file, parts, hook } = await waiting(t);
    await pause(700);
    assert.deepEqual([hook.got.length, deliveries(file).length, planned(file)], [0, 0, false]);

    parts.begin();
    await until(() => planned(file) && deliveries(file)[0]?.['State'] === 'sent');
    assert.deepEqual([got(hook), deliveries(file).length, planned(file)], [1, 1, true]);

    parts.stop();
    await pause(100); // a tick that was going
    sql(file, "DELETE FROM NodeState WHERE Key = 'mail.planned-to'");
    checkout(file);
    await pause(700);
    assert.deepEqual([got(hook), deliveries(file).length, planned(file)], [1, 1, false]);
});

test('begin begins the index of the search, without a booking or a search', async (t) => {
    // The first write of the clean-up or of the mail plan would begin it as well: both come after an hour here
    const { file, parts } = await waiting(t, { firstMs: 3_600_000, everyMs: 3_600_000 }, 720_000);
    assert.deepEqual(indexState(file).parts, []);
    parts.begin();
    await until(() => indexState(file).parts.join() === 'items');
});

test('a begin after stop starts nothing', async (t) => {
    const { file, parts, hook } = await waiting(t);
    parts.stop();
    parts.begin();
    await pause(700);
    assert.deepEqual([hook.got.length, deliveries(file).length, planned(file)], [0, 0, false]);
});
