// The address, scheme and host of a request, the redirect behind a proxy and the headers of a client that reach the app
// (src/front/addresses.ts, #65 step 12). The table holds what the .NET server took the same headers for.
import assert from 'node:assert/strict';
import { createServer, type IncomingMessage } from 'node:http';
import { connect, type AddressInfo } from 'node:net';
import type { networkInterfaces } from 'node:os';
import { test } from 'node:test';
import { clientHeaders, isHost, isInternal, isKeptFromApp, keepAddress, redirectToTls, requestAddress, type ProxySettings, type RequestAddress } from '../src/front/addresses.ts';
import type { FrontCall, FrontParts } from '../src/front/pipeline.ts';

type Lines = readonly (readonly [string, string])[];
const FOR = 'X-Forwarded-For', PROTO = 'X-Forwarded-Proto', HOST = 'X-Forwarded-Host';
const CLIENT = '203.0.113.7', NAME = 'inventar.example.test';

function incoming(lines: Lines, remoteAddress: string | undefined = '::ffff:127.0.0.1', tls = false): IncomingMessage {
    const headersDistinct: Record<string, string[]> = {};
    for (const [name, value] of lines) (headersDistinct[name.toLowerCase()] ??= []).push(value);
    return { headers: { host: 'x:5050' }, headersDistinct, socket: { remoteAddress, ...(tls ? { encrypted: true } : {}) } } as unknown as IncomingMessage;
}
const proxy = (...trusted: string[]): ProxySettings => ({ enabled: true, redirectToTls: false, trusted });
const show = (a: RequestAddress): string => `${a.scheme}://${a.host} ${a.remote}`;
const OWN = 'http://x:5050 ::ffff:127.0.0.1';

test('without proxy mode the connection counts alone', () => {
    const all: Lines = [[FOR, CLIENT], [PROTO, 'https'], [HOST, NAME]];
    const off = { ...proxy(), enabled: false };
    assert.equal(show(requestAddress(incoming(all), off)), OWN);
    assert.equal(show(requestAddress(incoming(all, '192.0.2.1', true), off)), 'https://x:5050 192.0.2.1');
    assert.equal(requestAddress({ headers: {}, headersDistinct: {}, socket: {} } as unknown as IncomingMessage, off).remote, '');
});

test('the last entry of each header counts, whatever their numbers', () => {
    const self = '::ffff:127.0.0.1';
    for (const [name, lines, want] of [
        ['none', [], OWN],
        ['one each', [[FOR, CLIENT], [PROTO, 'https'], [HOST, NAME]], `https://${NAME} ${CLIENT}`],
        ['two each', [[FOR, `203.0.113.1, ${CLIENT}`], [PROTO, 'http, https'], [HOST, 'first.example.test, second.example.test']], `https://second.example.test ${CLIENT}`],
        ['two addresses, one scheme', [[FOR, `203.0.113.1, ${CLIENT}`], [PROTO, 'https']], `https://x:5050 ${CLIENT}`],
        ['one address, two hosts', [[FOR, CLIENT], [HOST, `first.example.test, ${NAME}`]], `http://${NAME} ${CLIENT}`],
        ['two lines', [[FOR, '203.0.113.1'], [FOR, CLIENT]], `http://x:5050 ${CLIENT}`],
        ['names in lower case', [['x-forwarded-for', CLIENT], ['x-forwarded-proto', 'https']], `https://x:5050 ${CLIENT}`],
        ['comma at the end', [[FOR, `${CLIENT},`], [PROTO, 'https']], `https://x:5050 ${CLIENT}`],
        ['empty entries', [[FOR, `${CLIENT}, ,"",`]], `http://x:5050 ${CLIENT}`],
        ['quotes', [[FOR, `"${CLIENT}"`], [HOST, '"a.test"']], `http://a.test ${CLIENT}`],
        ['comma in quotes', [[FOR, `"unknown, ${CLIENT}"`], [PROTO, 'https']], OWN],
        ['no address', [[FOR, ''], [PROTO, 'https']], `https://x:5050 ${self}`],
        ['scheme alone', [[PROTO, 'https']], `https://x:5050 ${self}`],
        ['last address cannot be read', [[FOR, `${CLIENT}, unknown`], [PROTO, 'https'], [HOST, NAME]], OWN],
        ['first address cannot be read', [[FOR, `unknown, ${CLIENT}`], [PROTO, 'https']], `https://x:5050 ${CLIENT}`],
        ['other headers', [['Forwarded', `for=${CLIENT};proto=https`], ['X-Real-IP', CLIENT], ['X-Original-For', CLIENT], ['X-Original-Host', NAME]], OWN],
    ] as const) assert.equal(show(requestAddress(incoming(lines), proxy())), want, name);
});

test('addresses, with a port or without', () => {
    for (const [text, want] of [
        ['203.0.113.7:4711', CLIENT], ['203.0.113.7:', null], ['203.0.113.7:99999', null], ['203.0.113.7:-1', null], ['300.1.1.1', null], ['10.1', '10.0.0.1'], ['42', '0.0.0.42'],
        ['2001:DB8:1:2::9', '2001:db8:1:2::9'], ['[2001:db8:1:2::9]', '2001:db8:1:2::9'], ['[2001:db8:1:2::9]:4711', '2001:db8:1:2::9'], ['[::1]:', null], ['[::1', null], ['::1]', null],
        ['::ffff:203.0.113.7', CLIENT], ['fe80::1%2', 'fe80::1'], ['[fe80::1%eth0]:80', 'fe80::1'], ['2001:db8::9/64', null], ['[]', null], ['[1.2.3.4]', null], ['localhost', null]] as const)
        assert.equal(show(requestAddress(incoming([[FOR, text], [PROTO, 'https']]), proxy())), want === null ? OWN : `https://x:5050 ${want}`, text);
});

test('a scheme or host that is not well formed does not count', () => {
    for (const [text, scheme] of [['HTTPS', 'https'], ['https, http', 'http'], ['a b', 'http'], ['wss', 'http'], ['', 'http'], ['https:', 'http']] as const)
        assert.equal(requestAddress(incoming([[PROTO, text]]), proxy()).scheme, scheme, text);
    assert.equal(requestAddress(incoming([[PROTO, 'a b']], '192.0.2.1', true), proxy()).scheme, 'https');
    for (const host of ['a.test:8443', '[2001:db8::9]:8443', 'a_b', 'A.TEST']) assert.equal(requestAddress(incoming([[HOST, host]]), proxy()).host, host);
    for (const host of ['a b', 'a/x', '', ':80', 'a:x', 'a:', '[::1', '[g::1]', 'a@b', 'invent\u00e4r.test']) assert.equal(requestAddress(incoming([[HOST, host]]), proxy()).host, 'x:5050', host);
    assert.deepEqual(['a', 'a:99999', '[::1]', '[::1]:81', "a!$&'()-._~b"].filter((h) => !isHost(h)), []);
    assert.deepEqual(['', '::1', 'a,b', 'a;b', 'a*b', 'a%41', 'a:1:2', '[1]', '<b>', '[::1]x'].filter(isHost), []);
});

test('only a sender in the list counts, or every sender when the list has no address', () => {
    const lines: Lines = [[FOR, CLIENT], [PROTO, 'https'], [HOST, NAME]];
    const all = `https://${NAME} ${CLIENT}`;
    for (const [sender, list, counts] of [
        ['::ffff:127.0.0.1', ['127.0.0.1'], true], ['127.0.0.1', ['127.0.0.1'], true], ['127.0.0.1', ['::ffff:127.0.0.1'], true], ['127.0.0.1', ['rubbish', '127.0.0.1'], true],
        ['2001:db8::1', ['2001:DB8:0::1'], true], ['127.0.0.1', ['192.0.2.1'], false], ['127.0.0.1', ['::1'], false], ['fe80::1%eth0', ['fe80::1%eth0'], true], ['fe80::1%eth0', ['fe80::1'], false],
        ['127.0.0.1', ['rubbish', '127.0.0.0/8'], true], ['127.0.0.1', [], true]] as const)
        assert.equal(show(requestAddress(incoming(lines, sender), proxy(...list))), counts ? all : `http://x:5050 ${sender}`, `${sender} ${list}`);
});

test('a sender without an address is not in the list', () => {
    const lines: Lines = [[FOR, CLIENT], [PROTO, 'https'], [HOST, NAME]];
    const nobody = { ...incoming(lines), socket: {} } as unknown as IncomingMessage;
    assert.equal(show(requestAddress(nobody, proxy('192.0.2.1'))), 'http://x:5050 ');
    assert.equal(show(requestAddress(nobody, proxy('rubbish'))), `https://${NAME} ${CLIENT}`);
});

test('a connection that is reset after its request: the address is kept, the headers of a sender outside the list do not count', async () => {
    const seen: string[] = [];
    let served = (): void => {};
    const server = createServer((request, response) => {
        seen.push(show(requestAddress(request, proxy('192.0.2.1'))));
        response.end();
        served();
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const head = `POST /Auth/Login HTTP/1.1\r\nHost: x:5050\r\n${FOR}: ${CLIENT}\r\n${PROTO}: https\r\nContent-Length: 0\r\n\r\n`;
    const send = (): Promise<void> => new Promise((resolve) => {
        served = resolve;
        const socket = connect((server.address() as AddressInfo).port, '127.0.0.1', () => socket.write(head, () => socket.resetAndDestroy()));
        socket.on('error', () => {});
    });
    try {
        await send();
        server.on('connection', keepAddress);
        await send();
    } finally {
        server.close();
    }
    assert.ok(['http://x:5050 ', 'http://x:5050 127.0.0.1'].includes(seen[0]!), seen[0]);
    assert.equal(seen[1], 'http://x:5050 127.0.0.1');
});

test('the zone of a proxy, by the name of the interface or by its number', () => {
    const lines: Lines = [[PROTO, 'https']];
    const v6 = (address: string, scopeid: number): object => ({ address, family: 'IPv6', scopeid });
    const interfaces = (() => ({ lo: [{ address: '127.0.0.1', family: 'IPv4' }, v6('::1', 0)], eth0: [v6('2001:db8::5', 0), v6('fe80::5', 2)], eth1: [v6('fe80::6', 3)] })) as unknown as typeof networkInterfaces;
    for (const [sender, listed, counts] of [
        ['fe80::1%eth0', 'fe80::1%eth0', true], ['fe80::1%eth0', 'fe80::1%2', true], ['fe80::1%eth0', '[FE80:0::1%02]', true], ['fe80::1%eth0', 'fe80::1%3', false], ['fe80::1%eth0', 'fe80::1%eth1', false],
        ['fe80::1%eth1', 'fe80::1%2', false], ['fe80::1%eth0', 'fe80::1', false], ['fe80::1%eth0', 'fe80::1%0', false], ['fe80::1%eth0', 'fe80::1%constructor', false], ['fe80::1%gone', 'fe80::1%gone', true],
        ['fe80::2%eth0', 'fe80::1%2', false], ['2001:db8::1', '2001:db8::1%0', true], ['2001:db8::1', '2001:db8::1%2', false]] as const)
        assert.equal(requestAddress(incoming(lines, sender), proxy(listed), interfaces).scheme, counts ? 'https' : 'http', `${sender} ${listed}`);
});

test('behind a proxy that asks for it, http goes to https, but for /health', () => {
    const go = (path: string, query = '', more: { scheme?: 'http' | 'https'; enabled?: boolean; redirectToTls?: boolean } = {}): string | null => {
        const call = { path, query, address: { remote: '', host: 'a.test:81', scheme: more.scheme ?? 'http' } } as unknown as FrontCall;
        const parts = { info: { proxy: { enabled: more.enabled ?? true, redirectToTls: more.redirectToTls ?? true } } } as unknown as FrontParts;
        const answer = redirectToTls(call, parts) as Response | null;
        if (answer !== null) assert.equal(answer.status, 302);
        return answer?.headers.get('location') ?? null;
    };
    for (const [path, query, to] of [['/', '', '/'], ['/Reports', '?a=b%20c&x=%C3%A4', '/Reports?a=b%20c&x=%C3%A4'], ['/x%20y/%C3%A4%2Fz', '?', '/x%20y/%C3%A4%2Fz?'], ['/a%ZZ', '?b=%', '/a%25ZZ?b=%'],
        ['/health/', '', '/health/'], ['/health/x', '', '/health/x'], ['/.well-known/acme-challenge/x', '', '/.well-known/acme-challenge/x']] as const)
        assert.equal(go(path, query), `https://a.test:81${to}`, path);
    for (const path of ['/health', '/HEALTH', '/%68ealth']) assert.equal(go(path, '?node=1'), null, path);
    assert.equal(go('/', '', { scheme: 'https' }), null);
    assert.equal(go('/', '', { enabled: false }), null);
    assert.equal(go('/', '', { redirectToTls: false }), null);
});

test('internal headers and those of a proxy do not reach the app', () => {
    for (const name of ['X-Internal-Key', 'x-internal-culture', 'X-Internal-User', 'X-INTERNAL-Anything', 'X-Forwarded-For', 'x-forwarded-proto', 'X-Original-For', 'Forwarded', 'X_Internal_Key', 'X_Forwarded_For'])
        assert.ok(isKeptFromApp(name), name);
    for (const name of ['Cookie', 'Accept-Language', 'X-Api-Key', 'X-Local-Secret', 'X-Internals', 'Forwarded-For']) assert.ok(!isKeptFromApp(name), name);
    // Only the internal ones are kept from the app's answers
    assert.deepEqual(['X-Internal-Echo', 'x-internal-key', 'X-Forwarded-For', 'Cache-Control'].map(isInternal), [true, true, false, false]);
    const got = clientHeaders(['Host', 'x', 'X-Internal-Key', 'a', 'X-INTERNAL-Key', 'b', 'x_internal_roles', 'Admin', 'X-Forwarded-For', CLIENT, 'Forwarded', 'for=x', 'X-Original-Host', 'y', 'Cookie', 'a=b', 'Cookie', 'c=d']);
    assert.deepEqual([...got], [['cookie', 'a=b; c=d'], ['host', 'x']]);
});

test('a key header that comes twice is joined with a comma, empty values left out', () => {
    const headers = (...raw: string[]): (string | null)[] => { const h = clientHeaders(raw); return [h.get('x-api-key'), h.get('authorization')]; };
    assert.deepEqual(headers('X-Api-Key', 'a', 'x-api-key', '', 'X-API-KEY', 'b', 'Authorization', 'Bearer a', 'authorization', 'Bearer b'), ['a,b', 'Bearer a,Bearer b']);
    assert.deepEqual(headers('X-Api-Key', '', 'Authorization', 'Bearer a'), ['', 'Bearer a']);
    assert.deepEqual(headers('X-Api-Key', '', 'X-Api-Key', ''), ['', null]);
    assert.deepEqual(headers('Host', 'x'), [null, null]);
});
