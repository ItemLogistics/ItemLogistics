// The times only the tests set apart from the pace of the sender: ITEMLOGISTICS_NODE_NOTIFY_TIMEOUT_MS, how long one send
// may take, and ITEMLOGISTICS_NODE_LOOKUP_MS, a second of the online lookups (config.ts notifyLimit and lookupSecond).
// Without them nothing changes.
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { createServer as httpServer } from 'node:http';
import { createServer } from 'node:net';
import type { AddressInfo } from 'node:net';
import { test, type TestContext } from 'node:test';
import { ConfigError, lookupSecond, notifyLimit } from '../src/config.ts';
import { post } from '../src/lib/outbound/http.ts';
import { sendMail } from '../src/notify/adapters/mail/index.ts';
import { ntfyPost } from '../src/notify/adapters/ntfy.ts';
import { webhookPost } from '../src/notify/adapters/webhook.ts';
import { TEST_PUSH } from '../src/notify/render.ts';
import { leaseMs, maxLeaseMs, sendMs, type Channel } from '../src/notify/rules.ts';
import { createSender } from '../src/notify/sender.ts';
import { openParts, type Parts } from '../src/start-parts.ts';
import { MAIN, tempFolder } from './db-helpers.ts';
import { START_MS, exitWithin, freePort, start } from './helpers.ts';
import { addEndpoint, deliveries, NOW, notify, notifyDb, receiver, until } from './notify-helpers.ts';
import { repositoryTexts } from './texts-helpers.ts';

const NOTIFY = 'ITEMLOGISTICS_NODE_NOTIFY_TIMEOUT_MS', LOOKUP = 'ITEMLOGISTICS_NODE_LOOKUP_MS';
const CHANNELS: readonly Channel[] = ['ntfy', 'webhook', 'mail'];
const ntfyTo = (server: string) => ({ server, topic: 'alerts', token: null, on: {} as never });
const hookTo = (url: string) => ({ id: 1, url, events: 'all', secret: null, enabled: true });

test('unset or empty: no value; whole milliseconds up to the limit; anything else is a wrong setting', () => {
    for (const [name, read, max] of [[NOTIFY, notifyLimit, 600_000], [LOOKUP, lookupSecond, 60_000]] as const) {
        assert.equal(read({}), undefined, name);
        assert.equal(read({ [name]: '' }), undefined, name);
        assert.deepEqual([read({ [name]: '1' }), read({ [name]: String(max) })], [1, max], name);
        for (const bad of ['0', String(max + 1), '-1', '1.5', 'x', ' 1', '1e3', '9999999'])
            assert.throws(() => read({ [name]: bad }), (e: Error) => e instanceof ConfigError && e.message.includes(name), `${name}=${bad}`);
    }
});

test('both commands of the server exit with 2 on a wrong value', async (t) => {
    for (const name of [NOTIFY, LOOKUP])
        for (const command of ['serve', 'start']) {
            // A folder and a port of its own, should it start after all: without them `start` takes those of an installation
            const data = tempFolder(t);
            const env = { INVENTORYSTORE_DATA: data, COZART_LOG_DIR: data, INVENTORYSTORE_PROXY_PORT: String(await freePort()), ITEMLOGISTICS_NODE_OUTBOUND: 'loopback' };
            const server = start(MAIN, { args: [command], env: { ...env, [name]: '0' } });
            t.after(server.kill);
            assert.equal((await exitWithin(server, START_MS)).code, 2, `${command} ${name}`);
            assert.ok(server.stdout().includes(name) || server.stderr().includes(name), `${command} names ${name}`);
            assert.deepEqual(readdirSync(data), [], `${command} ${name}: nothing was set up`);
        }
});

test('without the limit a send and its lease keep the pace; with it only the send is set, and the lease follows', () => {
    assert.deepEqual(CHANNELS.map((c) => sendMs(c, 1_000)), [10_000, 10_000, 15_000]);
    assert.deepEqual(CHANNELS.map((c) => leaseMs(c, 1_000)), [70_000, 70_000, 75_000]);
    assert.deepEqual([maxLeaseMs(1_000), maxLeaseMs(100)], [75_000, 7_500]);
    assert.deepEqual(CHANNELS.map((c) => sendMs(c, 100, 30_000)), [30_000, 30_000, 30_000]);
    assert.deepEqual(CHANNELS.map((c) => leaseMs(c, 100, 30_000)), [36_000, 36_000, 36_000]);
    assert.equal(maxLeaseMs(100, 30_000), 36_000);
});

test('the limit holds for a push, a webhook and a mail, whatever the pace', async (t) => {
    assert.equal(ntfyPost(ntfyTo('http://127.0.0.1:1'), TEST_PUSH, 10, 60_000).timeoutMs, 60_000);
    assert.equal(webhookPost(hookTo('http://127.0.0.1:1'), 'test', '{}', 'k', 10, 60_000).timeoutMs, 60_000);
    const r = await receiver(t, [{ hang: true }, { hang: true }]);
    // At the installed pace these would take 10 and 15 s
    assert.deepEqual(await post(ntfyPost(ntfyTo(r.base), TEST_PUSH, 60_000, 50), 'loopback'), { error: 'timeout' });
    assert.deepEqual(await post(webhookPost(hookTo(r.base), 'test', '{}', 'k', 60_000, 50), 'loopback'), { error: 'timeout' });
    const mute = await silentServer(t);
    const settings = { smtp: { host: '127.0.0.1', port: mute, security: 'none', user: null, password: null }, fromAddress: 'store@example.test', fromName: null };
    const mail = { to: 'mona@example.test', subject: 's', html: '<p>h</p>', text: 't' };
    assert.equal((await sendMail(settings as never, mail, { second: 60_000, limitMs: 50, outbound: 'loopback', key: 'k' })).reason, 'timeout');
});

test('the sender claims for the limit and a minute of its pace, and a slow answer still counts', async (t) => {
    const file = notifyDb(t);
    let answer = (): void => {};
    const held = new Promise<void>((resolve) => (answer = resolve));
    const { base, got } = await heldReceiver(t, held);
    addEndpoint(file, `${base}/hook`);
    notify(file, 'event', 'item.checkout', { item: { id: 1 } });
    // One second is 1 ms: without the limit the send would end after 10 ms
    const sender = createSender({ file, second: 1, limitMs: 60_000, outbound: 'loopback', now: () => NOW, log: () => {} }, { tick: false });
    t.after(() => sender.stop());
    sender.tick();
    await until(() => got() === 1, 60_000);
    await new Promise((r) => setTimeout(r, 100));
    assert.deepEqual(deliveries(file).map((d) => [d['State'], Number(d['LeaseUntil']) - NOW]), [['sending', 60_060]]);
    answer();
    await sender.idle();
    assert.deepEqual(deliveries(file).map((d) => [d['State'], Number(d['Attempts'])]), [['sent', 1]]);
    assert.equal(got(), 1);
});

test('the parts of the server get both', (t) => {
    const file = notifyDb(t);
    const parts = (more: object): Parts => {
        const p = openParts({ db: file, env: {}, texts: repositoryTexts(), log: () => {}, cleanUp: undefined, notify: { second: 100, outbound: 'loopback' }, ...more });
        t.after(p.stop);
        return p;
    };
    const set = parts({ notify: { second: 100, limitMs: 30_000, outbound: 'loopback' }, lookups: { second: 6_000 } });
    assert.deepEqual([set.notify!.limitMs, set.notify!.second, set.outbound.second], [30_000, 100, 6_000]);
    const usual = parts({ lookups: { second: undefined } });
    assert.deepEqual([usual.notify!.limitMs, usual.outbound.second], [undefined, 1_000]);
});

/** A mail server that takes the connection and says nothing; its port. */
async function silentServer(t: TestContext): Promise<number> {
    const server = createServer((socket) => void socket.on('error', () => {}).resume());
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    t.after(() => void server.close());
    return (server.address() as AddressInfo).port;
}

/** A receiver that answers 200 once the test lets it. */
async function heldReceiver(t: TestContext, held: Promise<void>): Promise<{ base: string; got: () => number }> {
    let got = 0;
    const server = httpServer((req, res) => {
        got += 1;
        req.resume();
        void held.then(() => res.end());
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    t.after(() => {
        server.closeAllConnections();
        server.close();
    });
    return { base: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, got: () => got };
}
