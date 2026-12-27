// An endpoint that is changed or switched off (src/modules/webhooks/endpoints.ts, POST /api/webhooks/{id}): each field alone, what is
// refused, and what happens to the messages that wait for it, in the queue and at a receiver that is down or answers 503.
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { createServer, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import test, { type TestContext } from 'node:test';
import { createApp } from '../src/app.ts';
import { TARGETS } from '../src/db/notify-queue.ts';
import { accessTo, type At } from './any-db.ts';
import { freePort, newKey } from './helpers.ts';
import { addEndpoint, deliveries, fact, harness, MINUTE, notify, notifyDb, NOW, receiver, rows, setting, sql, until, type LogLine, type Received } from './notify-helpers.ts';
import { repositoryTexts } from './texts-helpers.ts';

const KEY = newKey(), JSON_TYPE = 'application/json; charset=utf-8', OK = [200, JSON_TYPE, '{"success":true}'];

type More = { readonly roles?: string; readonly culture?: string; readonly key?: string; readonly type?: string };

/** The app on this file; edit sends a body to an endpoint, the answer as status, content type and text. */
function app(file: At, now: () => number = () => NOW) {
    const lines: LogLine[] = [], log = (level: string, msg: string, fields = {}) => void lines.push({ level, msg, ...fields });
    const hono = createApp(KEY, repositoryTexts(), log, { notify: { place: file, second: 1_000, outbound: 'loopback', now, log }, db: accessTo(file) });
    const edit = async (id: number | string, body: unknown, more: More = {}): Promise<[number, string | null, string]> => {
        const res = await hono.request(`/api/webhooks/${id}`, { method: 'POST', body: typeof body === 'string' ? body : JSON.stringify(body), headers: {
            'X-Internal-Key': more.key ?? KEY, 'X-Internal-Roles': more.roles ?? 'Admin', 'X-Internal-Culture': more.culture ?? 'en', 'Content-Type': more.type ?? 'application/json' } });
        return [res.status, res.headers.get('content-type'), await res.text()];
    };
    return { edit, lines };
}
const URL = 'https://hooks.example.test/a', SECRET = 'hook-secret-0815';
const stored = (file: At, id: number): unknown[] => Object.values(rows(file, 'SELECT Url, Events, Secret, Enabled, LastStatus, LastSentAt FROM WebhookEndpoints WHERE Id = ?', id)[0]!);
const sentOnce = (file: At, id: number): void => sql(file, "UPDATE WebhookEndpoints SET LastStatus = '503', LastSentAt = '2026-12-15 11:00:00' WHERE Id = ?", id);
const LAST = ['503', '2026-12-15 11:00:00'];

test('each field alone: what is missing or null stays; a blank secret removes it, blank events are all', async (t) => {
    const file = notifyDb(t), id = addEndpoint(file, URL), other = addEndpoint(file, URL), { edit, lines } = app(file), was = stored(file, other);
    sentOnce(file, id);
    for (const nothing of [{}, { url: null, events: null, secret: null, enabled: null }]) {
        assert.deepEqual(await edit(id, nothing), OK);
        assert.deepEqual(stored(file, id), [URL, 'all', SECRET, 1, ...LAST]);
    }
    const steps: [Record<string, unknown>, unknown[]][] = [
        [{ events: ' item.lost,item.found ' }, [URL, 'item.lost,item.found', SECRET, 1, ...LAST]],
        [{ events: ' ' }, [URL, 'all', SECRET, 1, ...LAST]],
        [{ secret: ' new\u00a0' }, [URL, 'all', 'new', 1, ...LAST]],
        [{ secret: '' }, [URL, 'all', null, 1, ...LAST]],
        [{ secret: 'again' }, [URL, 'all', 'again', 1, ...LAST]],
        [{ url: ` ${URL} ` }, [URL, 'all', 'again', 1, ...LAST]],
        // The status is that of the address before
        [{ url: `${URL}2` }, [`${URL}2`, 'all', 'again', 1, null, null]],
        [{ enabled: false }, [`${URL}2`, 'all', 'again', 0, null, null]],
        [{ enabled: true }, [`${URL}2`, 'all', 'again', 1, null, null]],
        [{ URL, Events: 'item.lost', SECRET: ' ', Enabled: false }, [URL, 'item.lost', null, 0, null, null]],
    ];
    for (const [body, row] of steps) {
        assert.deepEqual(await edit(id, body), OK, JSON.stringify(body));
        assert.deepEqual(stored(file, id), row, JSON.stringify(body));
    }
    assert.deepEqual([stored(file, other), lines], [was, []]);
});

test('refused: an address that cannot be saved, an endpoint that is gone, a body that does not bind, and whoever is no admin; nothing is written', async (t) => {
    const file = notifyDb(t), id = addEndpoint(file, URL), { edit } = app(file), was = stored(file, id);
    const says = { absolute: { en: 'A valid absolute URL is required.', de: 'Eine gültige, vollständige URL ist erforderlich.' },
        http: { en: 'The URL must start with http:// or https://.', de: 'Die URL muss mit http:// oder https:// beginnen.' }, gone: { en: 'Endpoint not found.', de: 'Endpunkt nicht gefunden.' } };
    for (const culture of ['en', 'de'] as const) {
        for (const [url, why] of [['', 'absolute'], [' ', 'absolute'], ['/hook', 'http'], ['hooks.example.test', 'absolute'], ['ftp://hooks.example.test/', 'http']] as const)
            assert.deepEqual(await edit(id, { url, events: 'item.lost', enabled: false }, { culture }), [400, JSON_TYPE, JSON.stringify({ error: says[why][culture] })], url);
        assert.deepEqual(await edit(999, { enabled: false }, { culture }), [404, JSON_TYPE, JSON.stringify({ error: says.gone[culture] })]);
    }
    for (const bad of ['abc', '1.5', '99999999999', '0x1']) assert.deepEqual(await edit(bad, {}), [404, null, ''], bad);
    for (const body of ['', 'null', '[]', '{"enabled":"yes"}', '{"enabled":1}', '{"url":5}']) assert.deepEqual(await edit(id, body), [400, null, ''], body);
    assert.deepEqual(await edit(id, { enabled: false }, { type: 'text/plain' }), [415, null, '']);
    for (const roles of ['', 'Staff', 'Manager,Staff', 'Viewer', 'admin']) assert.deepEqual(await edit(id, { enabled: false }, { roles }), [403, null, ''], roles);
    assert.equal((await edit(id, { enabled: false }, { key: 'wrong' }))[0], 401);
    setting(file, 'module.webhooks.enabled', 'false');
    for (const body of [{ enabled: false }, '{"url":5}']) assert.deepEqual(await edit(id, body), [404, null, '']);
    assert.deepEqual(stored(file, id), was);
});

const down = { state: 'down', reason: 'refused', since: 1, retryAt: NOW + MINUTE, step: 2, fingerprint: null };
/** Two endpoints whose target is down, each with a row that is due, one that waits, one that is being sent and one that was sent. */
function queued(t: TestContext) {
    const file = notifyDb(t), id = addEndpoint(file, URL), other = addEndpoint(file, URL);
    for (const target of [id, other]) for (const [n, [state, nextAt, token, lease]] of ([['pending', NOW - 5, null, null], ['pending', NOW + 60 * MINUTE, null, null],
        ['sending', NOW - 5, 'claim', NOW + 30_000], ['sent', NOW - 5, null, null]] as const).entries())
        sql(file, `INSERT INTO NotificationDeliveries (NotificationId, Key, Channel, Target, Body, State, Attempts, NextAt, NotAfter, ClaimToken, LeaseUntil, CreatedAt)
            VALUES (?, ?, 'webhook', ?, '{}', ?, 2, ?, ?, ?, ?, ?)`, n, newKey(), String(target), state, nextAt, NOW + 1_440 * MINUTE, token, lease, NOW - 1_000);
    const targets = { [`webhook:${id}`]: down, [`webhook:${other}`]: down, 'mail:server': down };
    sql(file, 'INSERT INTO NodeState (Key, Value) VALUES (?, ?)', TARGETS, JSON.stringify(targets));
    const of = (target: number): unknown[][] => deliveries(file).filter((d) => d['Target'] === String(target)).map((d) => [d['State'], Number(d['NextAt']) - NOW, d['Attempts'], d['LastResult']]);
    return { file, id, other, of, targets: (): string[] => Object.keys(JSON.parse(fact(file, TARGETS)!) as object), ...app(file) };
}
const WAS = [['pending', -5, 2, null], ['pending', 60 * MINUTE, 2, null], ['sending', -5, 2, null], ['sent', -5, 2, null]];
const NOW_DUE = [['pending', 0, 2, null], ['pending', 0, 2, null], ['sending', -5, 2, null], ['sent', -5, 2, null]];

test('switched off, all that waits is dropped, also what is not yet due; the one being sent and other endpoints are left', async (t) => {
    const { file, id, other, of, targets, edit, lines } = queued(t);
    assert.deepEqual(await edit(id, { enabled: false }), OK);
    const gone = ['dropped', 'endpoint-gone'];
    assert.deepEqual(of(id).map(([state, , , result]) => [state, result]), [gone, gone, ['sending', null], ['sent', null]]);
    assert.deepEqual([of(other), targets().sort()], [WAS, ['mail:server', `webhook:${other}`]]);
    assert.deepEqual(lines.map((l) => [l.level, l.msg, l['reason'], l['count']]), [['info', 'notify-dropped', 'endpoint-gone', 2]]);
    // Off already: nothing more to say
    await edit(id, { url: `${URL}2` });
    assert.equal(lines.length, 1);
    assert.equal(rows(file, 'SELECT Enabled FROM WebhookEndpoints WHERE Id = ?', id)[0]!['Enabled'], 0);
});

test('a new address or secret makes all that waits due now; the same one, or other events, only when the target was down', async (t) => {
    for (const body of [{ url: `${URL}2` }, { secret: 'new' }, { secret: '' }]) for (const isDown of [true, false]) {
        const { file, id, other, of, targets, edit } = queued(t);
        if (!isDown) sql(file, 'DELETE FROM NodeState WHERE Key = ?', TARGETS);
        assert.deepEqual(await edit(id, body), OK);
        assert.deepEqual([of(id), of(other)], [NOW_DUE, WAS], JSON.stringify([body, isDown]));
        if (isDown) assert.ok(!targets().includes(`webhook:${id}`) && targets().length === 2);
    }
    for (const body of [{ events: 'item.lost' }, { url: URL, secret: SECRET }, { enabled: true }]) for (const isDown of [true, false]) {
        const { file, id, of, edit } = queued(t);
        if (!isDown) sql(file, 'DELETE FROM NodeState WHERE Key = ?', TARGETS);
        assert.deepEqual(await edit(id, body), OK);
        assert.deepEqual(of(id), isDown ? NOW_DUE : WAS, JSON.stringify([body, isDown]));
    }
});

const signed = ({ headers, body }: Received, secret: string): boolean => headers['x-itemlogistics-signature'] === `sha256=${createHmac('sha256', secret).update(body).digest('hex')}`;
const itemOf = ({ body }: Received): number => (JSON.parse(body) as { data: { n: number } }).data.n;

test('the address is corrected while the receiver is down or answers 503: what waited arrives at once, in order, with the new signature and the same keys', async (t) => {
    for (const answer of ['down', 503] as const) {
        const file = notifyDb(t), old = answer === 'down' ? null : await receiver(t, [{ status: 503 }, { status: 503 }, { status: 503 }]), right = await receiver(t);
        const id = addEndpoint(file, `${old === null ? `http://127.0.0.1:${await freePort()}` : old.base}/wrong`), h = harness(t, file), { edit } = app(file, () => h.clock.now());
        for (const n of [1, 2, 3]) notify(file, 'event', 'item.checkout', { n });
        for (let i = 0; i < 4; i++) await h.run();
        const waiting = deliveries(file);
        assert.deepEqual(waiting.map((d) => d['State']), Array(3).fill('pending'), String(answer));
        if (old !== null) assert.ok(waiting.every((d) => Number(d['NextAt']) > h.clock.now()), 'each waits for its next try');
        assert.deepEqual(await edit(id, { url: `${right.base}/right`, secret: 'new-secret' }), OK);
        assert.deepEqual(stored(file, id).slice(4), [null, null]);
        for (let i = 0; i < 3; i++) await h.run();
        assert.deepEqual(right.got.map(itemOf), [1, 2, 3], `${answer}: in order`);
        assert.ok(right.got.every((r) => r.path === '/right' && signed(r, 'new-secret') && !signed(r, SECRET)));
        assert.deepEqual(right.got.map((r) => r.headers['x-itemlogistics-delivery']), waiting.map((d) => d['Key']));
        assert.equal(stored(file, id)[4], '200');
    }
});

test('refused with 404 before the change, or switched off and on again: nothing old arrives, only what happens after it', async (t) => {
    const file = notifyDb(t), wrong = await receiver(t, [{ status: 404 }]), right = await receiver(t);
    const id = addEndpoint(file, `${wrong.base}/wrong`), h = harness(t, file), { edit } = app(file, () => h.clock.now());
    const event = (n: number): void => void notify(file, 'event', 'item.checkout', { n });
    event(1);
    await h.run();
    assert.deepEqual(deliveries(file).map((d) => d['State']), ['failed']);
    await edit(id, { url: `${right.base}/right` });
    event(2);
    await h.run();
    assert.deepEqual(right.got.map(itemOf), [2]);
    // One waits as the receiver is busy, then the endpoint is off: that one is dropped, and what comes meanwhile is for nobody
    right.replies = [{ status: 503 }];
    event(3);
    await h.run();
    await edit(id, { enabled: false });
    event(4);
    await h.run();
    await edit(id, { enabled: true });
    h.clock.add(120 * MINUTE);
    event(5);
    for (let i = 0; i < 3; i++) await h.run();
    assert.deepEqual(right.got.map(itemOf), [2, 3, 5]);
});

test('changed while a message is being sent: the answer from before says nothing about the new address or secret, and all arrives at once, in order', async (t) => {
    for (const change of ['url', 'secret', 'events'] as const) for (const answer of ['cut', 503, 200] as const) {
        const file = notifyDb(t), right = await receiver(t), held: ServerResponse[] = [], says = `${change}, ${answer}`;
        // Answers when the test says so, and sends on what comes after that
        const old = createServer((_, res) => void held.push(res));
        await new Promise<void>((done) => old.listen(0, '127.0.0.1', done));
        t.after(() => { old.closeAllConnections(); old.close(); });
        const wrong = `http://127.0.0.1:${(old.address() as AddressInfo).port}/wrong`, id = addEndpoint(file, wrong), h = harness(t, file), { edit } = app(file, () => h.clock.now());
        for (const n of [1, 2, 3]) notify(file, 'event', 'item.checkout', { n });
        h.sender.tick();
        await until(() => held.length === 1);
        assert.deepEqual(await edit(id, { url: { url: `${right.base}/right` }, secret: { secret: 'new-secret' }, events: { events: 'item.checkout' } }[change]), OK);
        const [first] = held as [ServerResponse];
        if (answer === 'cut') first.destroy(); else first.writeHead(answer).end();
        if (change !== 'url') {
            // The same address still: whether it can be reached is known after this send only if the secret is the same, too
            await until(() => deliveries(file)[0]!['State'] !== 'sending' || held.length > 1);
            const targets = fact(file, TARGETS), isDown = targets !== undefined && Object.hasOwn(JSON.parse(targets) as object, `webhook:${id}`);
            assert.equal(isDown, change === 'events' && answer === 'cut', says);
            const [row] = deliveries(file), due = Number(row!['NextAt']) - h.clock.now();
            if (answer !== 200) assert.equal(due > 0, change === 'events', `${says}: ${due}`);
            assert.equal(stored(file, id)[4], change === 'events' ? String(answer === 'cut' ? 'error' : answer) : null, says);
            for (const res of held.slice(1)) res.destroy();
            continue;
        }
        await h.sender.idle();
        for (let i = 0; i < 3; i++) await h.run();
        assert.deepEqual(right.got.map(itemOf), answer === 200 ? [2, 3] : [1, 2, 3], says);
        assert.deepEqual([held.length, fact(file, TARGETS) ?? '{}', stored(file, id)[4]], [1, '{}', '200'], says);
    }
});
