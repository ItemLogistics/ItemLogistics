// What goes over the wire (src/lib/outbound/http.ts and the adapters) against local node:http servers: the headers of ntfy,
// webhooks and Mailjet, the time limit, redirects, Retry-After, Mailjet's errors, the ports fetch refuses, and the
// loopback guard of the tests. The proxy: notify-proxy.test.ts.
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { execFile } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:https';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';
import { sendMail } from '../src/notify/adapters/mail/index.ts';
import { mailjetError, mailjetPost } from '../src/notify/adapters/mail/mailjet.ts';
import { ntfyPost } from '../src/notify/adapters/ntfy.ts';
import { webhookPost } from '../src/notify/adapters/webhook.ts';
import { post } from '../src/lib/outbound/http.ts';
import { TEST_PUSH } from '../src/notify/render.ts';
import { classify, retryAfterMs, retryAt } from '../src/notify/rules.ts';
import type { MailSettings } from '../src/notify/settings.ts';
import { pem } from '../src/tls/x509.ts';
import { freePort } from './helpers.ts';
import { issue, makeCa } from './tls-helpers.ts';
import { addEndpoint, deliveries, harness, MINUTE, notify, notifyDb, NOW, receiver, SECOND } from './notify-helpers.ts';

const run = promisify(execFile);
const ntfy = (server: string, token: string | null) => ({ server, topic: 'alerts-7f3', token, on: {} as never });
const MAIL: MailSettings = { transport: 'mailjet', apiKey: 'mj-key', secretKey: 'mj-secret', fromAddress: 'store@example.test', fromName: null };
const MESSAGE = { to: 'anna@example.test', subject: 'Reset', html: '<p>Code</p>', text: 'Code' };

test('ntfy: the path is the topic, the text plain, Title, Priority, Tags, and Bearer only with a token', async (t) => {
    const r = await receiver(t);
    assert.deepEqual(await post(ntfyPost(ntfy(r.base, 'tk_1'), TEST_PUSH, SECOND), 'loopback'), { status: 200, retryAfter: null, body: '' });
    await post(ntfyPost(ntfy(r.base, ' '), TEST_PUSH, SECOND), 'loopback');
    const [first, second] = r.got;
    assert.equal(first!.method, 'POST');
    assert.equal(first!.path, '/alerts-7f3');
    assert.equal(first!.headers['content-type'], 'text/plain; charset=utf-8');
    assert.deepEqual([first!.headers['title'], first!.headers['priority'], first!.headers['tags']], ['Test Notification', 'default', 'bell']);
    assert.equal(first!.headers['authorization'], 'Bearer tk_1');
    assert.equal(first!.body, 'This is a test notification from Inventory Store.');
    assert.equal(second!.headers['authorization'], undefined, 'a blank token is no token');
});

test('webhook: JSON, the user agent, the event, the HMAC of the body, and the delivery key', async (t) => {
    const r = await receiver(t);
    const body = '{"event":"item.checkout","timestamp":"2026-12-19T09:00:00Z","data":{"name":"Säge"}}';
    const endpoint = { id: 3, url: `${r.base}/in?x=1`, events: 'all', secret: 'hook-secret', enabled: true };
    await post(webhookPost(endpoint, 'item.checkout', body, 'a'.repeat(32), SECOND), 'loopback');
    await post(webhookPost({ ...endpoint, secret: null }, 'item.checkout', body, 'b'.repeat(32), SECOND), 'loopback');
    const [signed, plain] = r.got;
    assert.equal(signed!.path, '/in?x=1');
    assert.equal(signed!.body, body);
    assert.equal(signed!.headers['content-type'], 'application/json; charset=utf-8');
    assert.equal(signed!.headers['user-agent'], 'InventoryStore/1.0 (webhooks)');
    assert.equal(signed!.headers['x-inventorystore-event'], 'item.checkout');
    assert.equal(signed!.headers['x-inventorystore-signature'], `sha256=${createHmac('sha256', 'hook-secret').update(body).digest('hex')}`);
    assert.equal(signed!.headers['x-itemlogistics-delivery'], 'a'.repeat(32));
    assert.equal(plain!.headers['x-inventorystore-signature'], undefined);
});

test('a server that takes the request and never answers: timeout after 10 s, scaled', async (t) => {
    const r = await receiver(t, [{ hang: true }]);
    const began = performance.now();
    // One second is 10 ms here, as ITEMLOGISTICS_NODE_NOTIFY_MS=10 would make it: 10 s are 100 ms
    assert.deepEqual(await post(ntfyPost(ntfy(r.base, null), TEST_PUSH, 10), 'loopback'), { error: 'timeout' });
    const took = performance.now() - began;
    assert.ok(took >= 90 && took < 5_000, `${took} ms`); // the 100 ms, not the 10 s unscaled
    assert.equal(classify('ntfy', { error: 'timeout' }).kind, 'unreachable');
});

test('network errors are classes; nothing of the address is kept', async () => {
    const port = await freePort();
    assert.deepEqual(await post({ url: `http://127.0.0.1:${port}/secret-path`, headers: {}, body: '', timeoutMs: 2_000 }, 'loopback'), { error: 'refused' });
    assert.deepEqual(await post({ url: 'ftp://127.0.0.1/x', headers: {}, body: '', timeoutMs: 2_000 }, 'any'), { error: 'invalid-url' });
    assert.deepEqual(await post({ url: 'not a url', headers: {}, body: '', timeoutMs: 2_000 }, 'any'), { error: 'invalid-url' });
    assert.deepEqual(await post({ url: 'http://host.invalid/x', headers: {}, body: '', timeoutMs: 5_000 }, 'any'), { error: 'dns' });
});

test('the loopback guard: only 127.0.0.0/8 and ::1, checked before connecting and on every redirect', async (t) => {
    const r = await receiver(t, [{ status: 307, headers: { Location: 'http://192.0.2.1/elsewhere' } }]);
    const send = (url: string) => post({ url, headers: {}, body: 'x', timeoutMs: 2_000 }, 'loopback');
    for (const url of ['http://192.0.2.1/', 'https://ntfy.sh/topic', 'http://localhost:9/', 'http://[::ffff:127.0.0.1]/', 'http://10.0.0.1/'])
        assert.deepEqual(await send(url), { error: 'blocked (test)' }, url);
    assert.deepEqual(await send(`${r.base}/hop`), { error: 'blocked (test)' });
    assert.equal(r.got.length, 1);
    // 127.0.0.2 passes the guard (nobody listens there: refused, not blocked)
    assert.deepEqual(await send(`http://127.0.0.2:${r.port}/`), { error: 'refused' });
    assert.equal(classify('webhook', { error: 'blocked (test)' }).kind, 'unreachable');
});

test('redirects: 307 sends the POST again without Authorization; 303 and 302 become a GET without a body', async (t) => {
    const target = await receiver(t);
    const r = await receiver(t, [{ status: 307, headers: { Location: `${target.base}/b` } }, { status: 303, headers: { Location: `${target.base}/c` } },
        { status: 302, headers: { Location: '/d' } }]);
    const request = { headers: { Authorization: 'Bearer tk', 'Content-Type': 'text/plain' }, body: 'text', timeoutMs: 2_000 };
    for (const path of ['/a', '/a', '/a']) assert.equal(await post({ ...request, url: `${r.base}${path}` }, 'loopback').then((a) => 'status' in a && a.status), 200);
    assert.deepEqual(target.got.map((g) => [g.method, g.path, g.body, g.headers['authorization'] ?? null, g.headers['content-type'] ?? null]),
        [['POST', '/b', 'text', null, 'text/plain'], ['GET', '/c', '', null, null]]);
    assert.deepEqual(r.got.slice(3).map((g) => [g.method, g.path, g.body]), [['GET', '/d', '']], 'a relative Location');
    assert.equal(r.got[0]!.headers['authorization'], 'Bearer tk', 'the first hop has it');
});

test('a redirect from https to http is not followed: the redirect is the answer', async (t) => {
    const ca = makeCa({ domains: ['localhost'] });
    const leaf = issue(ca, { dns: ['localhost'], ips: [] });
    const plain = await receiver(t);
    const server = createServer({ cert: pem('CERTIFICATE', leaf.cert), key: leaf.key.export({ type: 'pkcs8', format: 'pem' }) },
        (_, res) => res.writeHead(307, { Location: `${plain.base}/down` }).end());
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
    const dir = mkdtempSync(join(tmpdir(), 'notify-ca-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    writeFileSync(join(dir, 'ca.pem'), pem('CERTIFICATE', ca.cert));
    const script = `const { post } = await import(${JSON.stringify(new URL('../src/lib/outbound/http.ts', import.meta.url).href)});
        console.log(JSON.stringify(await post({ url: process.argv[1], headers: {}, body: 'b', timeoutMs: 5000 }, 'any')));`;
    const url = `https://localhost:${(server.address() as AddressInfo).port}/up`;
    const env = { PATH: process.env['PATH'] ?? '', SSL_CERT_FILE: join(dir, 'ca.pem'), HOME: tmpdir() };
    const { stdout } = await run(process.execPath, ['--use-system-ca', '--input-type=module', '-e', script, url], { env });
    assert.deepEqual(JSON.parse(stdout), { status: 307, retryAfter: null, body: '' });
    assert.equal(plain.got.length, 0, 'nothing went to plain http');
});

test('user information in a URL is left out, as HttpClient left it out; a port fetch refuses is tried through node:http', async (t) => {
    const r = await receiver(t, [{ status: 307 }]);
    const send = (url: string) => post({ url, headers: {}, body: 'x', timeoutMs: 2_000 }, 'loopback');
    assert.deepEqual(await send(`http://hook:pw@127.0.0.1:${r.port}/in`), { status: 307, retryAfter: null, body: '' });
    r.replies = [{ status: 307, headers: { Location: `http://hop:secret@127.0.0.1:${r.port}/next` } }];
    assert.deepEqual(await send(`http://hook:pw@127.0.0.1:${r.port}/in`), { status: 200, retryAfter: null, body: '' });
    assert.deepEqual(r.got.map((g) => [g.path, g.headers['authorization'] ?? null]), [['/in', null], ['/in', null], ['/next', null]]);
    // fetch's block list (6000, 6665-6669, 10080, ...): HttpClient has none, so such a hop goes through node:http; nothing
    // listens there, so it is refused, not 'bad-port'. A redirect to such a port is followed the same way.
    assert.deepEqual(await send('http://127.0.0.1:10080/hook'), { error: 'refused' });
    r.replies = [{ status: 307, headers: { Location: 'http://127.0.0.1:6669/next' } }];
    assert.deepEqual(await send(`${r.base}/in`), { error: 'refused' });
    assert.deepEqual(await send('http://192.0.2.1:6000/x'), { error: 'blocked (test)' }, 'the loopback guard first');
    for (const code of ['timeout', 'dns', 'refused', 'reset', 'unreachable', 'tls', 'blocked (test)'] as const)
        assert.equal(classify('webhook', { error: code }).kind, 'unreachable', code);
    for (const code of ['invalid-url', 'bad-port', 'error'] as const) assert.equal(classify('ntfy', { error: code }).kind, 'failed', code);
});

test('Retry-After: seconds or a date, at most an hour, never shorter than 1, 5, 15, 60 minutes; failed after the 5th attempt', () => {
    assert.equal(retryAfterMs('120', NOW, SECOND), 120 * SECOND);
    assert.equal(retryAfterMs(new Date(NOW + 30 * SECOND).toUTCString(), NOW, SECOND), 30 * SECOND);
    assert.equal(retryAfterMs(new Date(NOW - 30 * SECOND).toUTCString(), NOW, SECOND), 0);
    assert.equal(retryAfterMs('soon', NOW, SECOND), null);
    assert.equal(retryAfterMs('-5', NOW, SECOND), null);
    assert.equal(retryAt(1, '7200', NOW, SECOND), NOW + 60 * MINUTE, 'capped at an hour');
    assert.equal(retryAt(1, '600', NOW, 10), NOW + 6_000, 'scaled');
    // 0 or a date in the past does not shorten the wait: 5 attempts are not used up within seconds
    assert.equal(retryAt(1, '0', NOW, SECOND), NOW + MINUTE);
    assert.equal(retryAt(2, new Date(NOW - MINUTE).toUTCString(), NOW, SECOND), NOW + 5 * MINUTE);
    assert.equal(retryAt(3, '30', NOW, SECOND), NOW + 15 * MINUTE);
    assert.deepEqual([1, 2, 3, 4].map((a) => retryAt(a, null, NOW, SECOND)! - NOW), [1, 5, 15, 60].map((m) => m * MINUTE));
    assert.equal(retryAt(5, null, NOW, SECOND), null);
    for (const [status, kind] of [[200, 'sent'], [204, 'sent'], [408, 'retry'], [425, 'retry'], [429, 'retry'], [500, 'retry'], [599, 'retry'],
        [400, 'failed'], [404, 'failed'], [410, 'failed'], [301, 'failed'], [600, 'failed']] as const)
        assert.equal(classify('webhook', { status, retryAfter: null, body: '' }).kind, kind, String(status));
    assert.equal(classify('ntfy', { status: 401, retryAfter: null, body: '' }).kind, 'auth');
    assert.equal(classify('mail', { status: 403, retryAfter: null, body: '' }).kind, 'auth');
    assert.equal(classify('webhook', { status: 401, retryAfter: null, body: '' }).kind, 'failed', 'a receiver cannot lock itself out');
});

test('through the sender: 500 then 200 is sent on the 2nd attempt with the same key; 404 fails at once; Retry-After is used', async (t) => {
    const file = notifyDb(t);
    const r = await receiver(t, [{ status: 500 }, { status: 200 }]);
    addEndpoint(file, `${r.base}/a`);
    notify(file, 'event', 'item.checkin', { item: { id: 1 } });
    const h = harness(t, file);
    await h.run();
    h.clock.add(MINUTE);
    await h.run();
    assert.deepEqual(deliveries(file).map((d) => [d['State'], d['Attempts'], d['LastResult']]), [['sent', 2, '200']]);
    assert.equal(r.got[0]!.headers['x-itemlogistics-delivery'], r.got[1]!.headers['x-itemlogistics-delivery']);
    assert.equal(JSON.parse(r.got[0]!.body).event, 'item.checkin');

    r.replies = [{ status: 404 }, { status: 503, headers: { 'Retry-After': '120' } }];
    notify(file, 'event', 'item.lost', {});
    notify(file, 'event', 'item.lost', {});
    // A failed row leaves its target up: the next row is sent right after it, in the same tick
    await h.run();
    assert.deepEqual(deliveries(file).slice(1).map((d) => [d['State'], d['Attempts'], d['LastResult']]), [['failed', 1, '404'], ['pending', 1, '503']]);
    const third = deliveries(file)[2]!;
    assert.deepEqual([third['State'], third['LastResult'], third['NextAt']], ['pending', '503', h.clock.now() + 120 * SECOND]);
});

test('Mailjet: the request as EmailSender sent it', async (t) => {
    const r = await receiver(t, [{ status: 200, body: '{"Messages":[]}' }]);
    assert.deepEqual(await sendMail(MAIL, MESSAGE, { second: SECOND, outbound: 'loopback', mailUrl: `${r.base}/v3.1/send` }),
        { reason: 'sent', status: 200, message: null, field: null });
    const [got] = r.got;
    assert.equal(got!.headers['authorization'], `Basic ${Buffer.from('mj-key:mj-secret').toString('base64')}`);
    assert.equal(got!.headers['user-agent'], 'InventoryStore/1.0 (email)');
    assert.equal(got!.headers['content-type'], 'application/json; charset=utf-8');
    assert.equal(got!.body, '{"Messages":[{"From":{"Email":"store@example.test","Name":"store@example.test"},"To":[{"Email":"anna@example.test"}],'
        + '"Subject":"Reset","TextPart":"Code","HTMLPart":"\\u003Cp\\u003ECode\\u003C/p\\u003E"}]}');
    assert.equal(mailjetPost(MAIL, MESSAGE, SECOND).url, 'https://api.mailjet.com/v3.1/send');
    assert.equal(mailjetPost(MAIL, MESSAGE, SECOND).timeoutMs, 15 * SECOND);
    assert.equal(JSON.parse(mailjetPost({ ...MAIL, fromName: 'Store' }, MESSAGE, SECOND).body).Messages[0].From.Name, 'Store');
});

test('Mailjet errors: 401, the root ErrorMessage, Messages[0].Errors[0] with its field, a body that is no JSON, one over 4 KiB', async (t) => {
    const r = await receiver(t, [
        { status: 401, body: '{"ErrorIdentifier":"x","StatusCode":401,"ErrorMessage":"API key authentication/authorization failure"}' },
        { status: 400, body: '{"Messages":[{"Status":"error","Errors":[{"ErrorCode":"mj-0013","ErrorMessage":"\\"anna@\\" is an invalid email address.","ErrorRelatedTo":["To[0].Email"]}]}]}' },
        { status: 502, body: '<html>Bad gateway</html>' },
        { status: 400, body: JSON.stringify({ Messages: [{ Errors: Array.from({ length: 40 }, (_, i) => ({ ErrorMessage: `e${i} ${'x'.repeat(200)}`, ErrorRelatedTo: [`To[${i}].Email`] })) }] }) },
    ]);
    const send = () => sendMail(MAIL, MESSAGE, { second: SECOND, outbound: 'loopback', mailUrl: `${r.base}/v3.1/send` });
    assert.deepEqual(await send(), { reason: 'auth', status: 401, message: 'API key authentication/authorization failure', field: null });
    assert.deepEqual(await send(), { reason: 'rejected', status: 400, message: '"anna@" is an invalid email address.', field: 'To[0].Email' });
    assert.deepEqual(await send(), { reason: 'rejected', status: 502, message: null, field: null });
    // an error body over 4 KiB is read whole (EmailSender read it whole), so its first entry still comes back
    assert.deepEqual(await send(), { reason: 'rejected', status: 400, message: `e0 ${'x'.repeat(200)}`, field: 'To[0].Email' });
    assert.deepEqual(await sendMail({ ...MAIL, secretKey: ' ' }, MESSAGE, { second: SECOND, outbound: 'loopback' }),
        { reason: 'not-configured', status: 0, message: null, field: null });
    assert.deepEqual(await sendMail({ ...MAIL, transport: 'smtp' }, MESSAGE, { second: SECOND, outbound: 'loopback' }).then((m) => m.reason), 'not-configured');
    assert.deepEqual(await sendMail(MAIL, MESSAGE, { second: SECOND, outbound: 'loopback' }), { reason: 'unreachable', status: 0, message: 'blocked (test)', field: null });
    assert.deepEqual(mailjetError('{"ErrorMessage":null}'), { message: '', field: null });
    assert.deepEqual(mailjetError('{"ErrorMessage":5}'), { message: null, field: null });
    assert.deepEqual(mailjetError('{"Messages":[{"Errors":[{"ErrorMessage":"m"}]}]}'), { message: 'm', field: null });
    assert.deepEqual(mailjetError('[]'), { message: null, field: null });
});

test('--use-system-ca on this Node: a CA in the system store (here SSL_CERT_FILE) is trusted with the flag, not without', async (t) => {
    const ca = makeCa({ domains: ['localhost'] });
    const leaf = issue(ca, { dns: ['localhost'], ips: [] });
    const server = createServer({ cert: pem('CERTIFICATE', leaf.cert), key: leaf.key.export({ type: 'pkcs8', format: 'pem' }) }, (_, res) => res.end('ok'));
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
    const dir = mkdtempSync(join(tmpdir(), 'notify-ca-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const store = join(dir, 'ca.pem');
    writeFileSync(store, pem('CERTIFICATE', ca.cert));
    const script = `const { post } = await import(${JSON.stringify(new URL('../src/lib/outbound/http.ts', import.meta.url).href)});
        console.log(JSON.stringify([process.execArgv.filter((a) => a.startsWith('--use-')), await post({ url: process.argv[1], headers: {}, body: '', timeoutMs: 5000 }, 'any')]));`;
    const url = `https://localhost:${(server.address() as AddressInfo).port}/`;
    const env = { PATH: process.env['PATH'] ?? '', SSL_CERT_FILE: store, HOME: tmpdir() };
    const flagged = await run(process.execPath, ['--use-system-ca', '--input-type=module', '-e', script, url], { env });
    assert.deepEqual(JSON.parse(flagged.stdout), [['--use-system-ca'], { status: 200, retryAfter: null, body: '' }]);
    const bare = await run(process.execPath, ['--input-type=module', '-e', script, url], { env });
    assert.deepEqual(JSON.parse(bare.stdout), [[], { error: 'tls' }]);
    t.diagnostic(`node ${process.version}`);
});
