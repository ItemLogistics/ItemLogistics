// The timer of the mails' plan (notify/mail-plan.ts startMailPlan, #13) and that the server starts it (start-parts.ts).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setTimeout as pause } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { PAUSED } from '../src/db/notify-queue.ts';
import { startMailPlan } from '../src/notify/mail-plan.ts';
import { commandFor, folderOf } from './any-db.ts';
import { exitWithin, freePort, start } from './helpers.ts';
import { mailReady, mailServer, person } from './mail-helpers.ts';
import { deliveries, fact, harness, notify, notifyDb, setting, sql, until } from './notify-helpers.ts';
import { repositoryTexts } from './texts-helpers.ts';

const MAIN = fileURLToPath(new URL('../src/main.ts', import.meta.url));

test('the plan runs by itself until it is stopped, and its timer keeps no process alive', async (t) => {
    const file = notifyDb(t);
    const timers = (): number => process.getActiveResourcesInfo().filter((name) => name === 'Timeout').length;
    const before = timers();
    const plan = startMailPlan(harness(t, file, { second: 10 }).ctx, repositoryTexts());
    t.after(plan.stop);
    assert.equal(timers(), before);
    const planned = (): boolean => fact(file, 'mail.planned-to') !== undefined;
    await until(planned);
    assert.ok(planned(), 'a tick every 5 s, here 50 ms');
    const forget = (): void => sql(file, "DELETE FROM NodeState WHERE Key = 'mail.planned-to'");
    forget();
    await until(planned);
    assert.ok(planned(), 'and again');
    plan.stop();
    await pause(50); // a tick that was going
    forget();
    await pause(200);
    assert.equal(planned(), false);
});

test('the server plans the mails', async (t) => {
    const file = notifyDb(t);
    mailReady(file);
    await mailServer(t, file);
    setting(file, 'email.roles', 'Manager');
    person(file, 4, 1, 'mona@example.test');
    sql(file, "INSERT INTO NodeState (Key, Value) VALUES (?, '1')", PAUSED); // the sender sends nothing
    const server = start(MAIN, { env: { ...commandFor(file).env, ITEMLOGISTICS_DATA: folderOf(file), ITEMLOGISTICS_PROXY_PORT: String(await freePort()), ITEMLOGISTICS_LOG_DIR: folderOf(file), ITEMLOGISTICS_NODE_NOTIFY_MS: '10', ITEMLOGISTICS_NODE_OUTBOUND: 'loopback' } });
    t.after(server.kill);
    await server.ready;
    await until(() => fact(file, 'mail.planned-to') !== undefined);
    notify(file, 'notice', 'lost', { item: 'Drill', by: 'Sam', quantity: 1 }, Date.now());
    await until(() => deliveries(file).length > 0);
    assert.deepEqual(deliveries(file).map((d) => [d['Channel'], d['Target'], d['State']]), [['mail', 'mona@example.test', 'pending']]);
    server.child.kill('SIGTERM');
    assert.equal((await exitWithin(server)).code, 0);
});
