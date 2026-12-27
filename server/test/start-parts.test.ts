// The parts both commands start (start-parts.ts, #65 step 12): nothing is sent or planned before begin, nothing new after
// stop, and a begin that comes after stop starts nothing (a signal while the ports are still being opened). lost: the end when the database is away.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { test, type TestContext } from 'node:test';
import { setTimeout as pause } from 'node:timers/promises';
import type { CleanUpTimes } from '../src/signin/store.ts';
import { inOthers } from '../src/activity/text.ts';
import { readNote } from '../src/db/audit-head-file.ts';
import { openParts, type Parts } from '../src/start-parts.ts';
import { execute, folderOf, openDb, type At } from './any-db.ts';
import { lines, recording, tamper } from './audit-restore-helpers.ts';
import { indexState } from './db-helpers.ts';
import { addEndpoint, deliveries, fact, notify, notifyDb, receiver, setting, sql, until, type Receiver } from './notify-helpers.ts';
import { repositoryTexts } from './texts-helpers.ts';

/** The parts on a database with a webhook and one notification waiting; a second lasts 100 ms by default, so the plan ticks every 500 ms. */
async function waiting(t: TestContext, cleanUp?: CleanUpTimes, second = 100): Promise<{ file: At; parts: Parts; hook: Receiver }> {
    const file = notifyDb(t);
    const hook = await receiver(t);
    addEndpoint(file, `${hook.base}/hook`);
    checkout(file);
    const parts = openParts({
        db: file, dataDir: folderOf(file), version: 'test', env: {}, texts: repositoryTexts(), log: () => {}, cleanUp, notify: { second, outbound: 'loopback' },
    });
    t.after(parts.stop);
    assert.ok(parts.sessions !== null && parts.notify !== null && parts.db !== null);
    return { file, parts, hook };
}

const checkout = (file: At): number => notify(file, 'event', 'item.checkout', { item: { id: 1 } }, Date.now());
/** The deliveries it got: one whose answer came too late is sent again under the same key. */
const got = (hook: Receiver): number => new Set(hook.got.map((r) => r.headers['x-itemlogistics-delivery'])).size;
const planned = (file: At): boolean => fact(file, 'mail.planned-to') !== undefined;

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

test('the translations reach the sender and the search: a push in German, an entry of the log found by its German words', async (t) => {
    const { file, parts } = await waiting(t), phone = await receiver(t);
    for (const [key, value] of [['ntfy.server', phone.base], ['ntfy.topic', 'shop'], ['ntfy.language', 'de'], ['ntfy.notify.checkout', 'true']] as const) setting(file, key, value);
    notify(file, 'notice', 'checkout', { item: 'Bohrer', by: 'Max', client: null }, Date.now());
    parts.begin();
    await until(() => phone.got.length > 0);
    assert.deepEqual([phone.got[0]!.headers['title'], phone.got[0]!.body], ['Artikel ausgeliehen', 'Max hat Bohrer ausgeliehen']);
    assert.deepEqual(inOthers('CheckOut', "'Max' checked out 1x 'Bohrer'"), ['„Max“ hat 1x „Bohrer“ ausgeliehen']);
});

test('begin begins the index of the search, without a booking or a search', async (t) => {
    // The first write of the clean-up or of the mail plan would begin it as well: both come after an hour here
    const { file, parts } = await waiting(t, { firstMs: 3_600_000, everyMs: 3_600_000 }, 720_000);
    assert.deepEqual(indexState(file).parts, []);
    parts.begin();
    await until(() => indexState(file).parts.join() === 'items');
});

test('without the database: only the results that came are tried to be written, up to the moment given, and nothing begins any more', async (t) => {
    for (const held of [true, false]) {
        const file = notifyDb(t), writer = openDb(file);
        t.after(() => writer.close());
        let asked = 0;
        // Another writer comes between the claim and the result, so that the result stays in memory
        const hook = createServer((request, response) => {
            asked++;
            execute(writer, 'BEGIN IMMEDIATE');
            request.resume();
            response.end();
        }).listen(0, '127.0.0.1');
        await once(hook, 'listening');
        t.after(() => { hook.closeAllConnections(); hook.close(); });
        addEndpoint(file, `http://127.0.0.1:${(hook.address() as AddressInfo).port}/hook`);
        checkout(file);
        const parts = openParts({ db: file, dataDir: folderOf(file), version: 'test', env: {}, texts: repositoryTexts(), log: () => {}, cleanUp: undefined, notify: { second: 100, outbound: 'loopback' } });
        t.after(parts.stop);
        parts.begin();
        await until(() => asked > 0);
        // The answer is read by this same process: its event loop goes round that often at least
        for (let turn = 0; turn < 20; turn++) await pause(20);
        assert.equal(deliveries(file)[0]!['State'], 'sending', 'not written yet');

        if (!held) execute(writer, 'ROLLBACK');
        const from = performance.now();
        parts.lost(from + 400);
        const took = performance.now() - from;
        if (held) {
            assert.ok(took >= 380, `it tried for ${took} ms`);
            execute(writer, 'ROLLBACK');
        }
        assert.equal(deliveries(file)[0]!['State'], held ? 'sending' : 'sent');

        sql(file, "DELETE FROM NodeState WHERE Key = 'mail.planned-to'");
        checkout(file);
        parts.begin();
        await pause(700);
        assert.deepEqual([asked, deliveries(file).length, planned(file)], [1, 1, false], 'nothing new');
    }
});

test('a begin after stop starts nothing', async (t) => {
    const { file, parts, hook } = await waiting(t);
    parts.stop();
    parts.begin();
    await pause(700);
    assert.deepEqual([hook.got.length, deliveries(file).length, planned(file)], [0, 0, false]);
});

test('the end of the audit history is compared, noted and logged from the start to after the last request', async (t) => {
    const s = await recording(t), log: { event: unknown; id: unknown }[] = [];
    const start = (version: string): Parts => {
        const parts = openParts({
            db: s.live, dataDir: s.folder, version, env: {}, texts: repositoryTexts(), log: (_, __, fields = {}) => void log.push({ event: fields['event'], id: fields['id'] }), cleanUp: undefined,
            // The timers of the parts are run by hand here
            notify: { second: 3_600_000, outbound: 'loopback' },
        });
        t.after(parts.stop);
        parts.begin();
        return parts;
    };
    const logged = () => log.filter((l) => l.event === 'audit-head').map((l) => l.id);
    const last = (): number => lines(s.live).at(-1)!.id;
    t.mock.timers.enable({ apis: ['setInterval'] });
    const parts = start('2.0');
    // HistoryStarted, the switch, ServerUpdated
    await until(() => logged().length === 1);
    assert.deepEqual([logged(), last(), readNote(s.live, s.folder)?.id], [[3], 3, 3]);
    await s.rename(s.screws, 'A');
    t.mock.timers.tick(60_000);
    await until(() => readNote(s.live, s.folder)?.id === 4);
    t.mock.timers.tick(24 * 3_600_000);
    assert.deepEqual(logged(), [3, 4]);
    // The comparison of this minute ends before the next entry, which only the stop notes then
    await pause(20);
    await s.rename(s.screws, 'B');
    parts.stop();
    assert.equal(readNote(s.live, s.folder)?.id, 5);
    // A request that was still open
    await s.rename(s.screws, 'C');
    parts.ended();
    assert.equal(readNote(s.live, s.folder)?.id, 6);
    await s.rename(s.screws, 'D');
    t.mock.timers.tick(24 * 3_600_000);
    await pause(100);
    assert.deepEqual([logged(), readNote(s.live, s.folder)?.id], [[3, 4], 6]);

    // The end is cut off while the server is stopped, and another version starts: first the gap, then its own entry
    tamper(s.live, 'DELETE FROM AuditValues WHERE EntryId > 4; DELETE FROM AuditEntries WHERE Id > 4');
    start('3.0');
    await until(() => logged().length === 3);
    assert.deepEqual(lines(s.live).slice(4).map((line) => [line.action, line.data.values!['expected'], line.data.values!['last']]),
        [['HistoryGap', 6, 4], ['ServerUpdated', undefined, undefined]]);
    assert.deepEqual([logged(), readNote(s.live, s.folder)?.id], [[3, 4, 6], 6]);
});
