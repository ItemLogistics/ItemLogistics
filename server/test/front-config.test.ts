// The settings of `start` (front/config.ts): the names, their order and what counts as a value, as the .NET app's
// ProxyOptions and .NET's configuration read them.
// Runs on both databases: it reads settings only, and the name of the file is the default
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import type { IncomingMessage } from 'node:http';
import { join } from 'node:path';
import { test } from 'node:test';
import { ConfigError } from '../src/config.ts';
import { requestAddress } from '../src/front/addresses.ts';
import { cleanEnvironment, frontConfig, singleAddress } from '../src/front/config.ts';
import { placeText } from '../src/db/place.ts';
import { tempFolder } from './db-helpers.ts';

const read = (env: Record<string, string>) => frontConfig({ ITEMLOGISTICS_DATA: '/data/x', ...env }, '/nowhere/node');

test('with the data folder alone: port 5050, no proxy', () => {
    const c = read({});
    assert.equal(c.dataDir, '/data/x');
    assert.equal(placeText(c.database), '/data/x/inventory.db');
    assert.equal(c.development, false);
    assert.deepEqual(c.proxy, { enabled: false, redirectToTls: false, trusted: [] });
    assert.equal(c.commit, '');
    assert.deepEqual({ ...c.info, supervised: false }, {
        version: 'dev', proxy: { enabled: false, redirectToTls: false }, httpPort: 5050, supervised: false,
    });
});

test('the database: an address of PostgreSQL, else the file; a wrong one ends the start and never falls back to the file', () => {
    const at = (address: string) => read({ ITEMLOGISTICS_DATABASE: address });
    for (const none of ['', '  ']) assert.equal(placeText(at(none).database), '/data/x/inventory.db');
    const set = at('postgres://store@db.example/stock');
    assert.deepEqual([placeText(set.database), set.file, set.dataDir], ['PostgreSQL stock on db.example:5432', '/data/x/inventory.db', '/data/x']);
    assert.equal(placeText(at('postgres:///stock?host=/run/postgresql').database), 'PostgreSQL stock on /run/postgresql:5432');
    for (const wrong of ['x', '/data/other.db', 'mysql://db/stock', 'postgres://db.example', 'postgres://store:MARKER@db.example/stock', 'postgres://store@db.example/stock?password=MARKER',
        'postgres://store@db.example/stock?sslmode=off', 'postgres://store@db.example:0/stock', 'postgres://store@db.example/stock?tls=maybe', 'postgres:///stock?host=/run/postgresql&tls=verify'])
        assert.throws(() => at(wrong), (error) => error instanceof ConfigError && error.message.startsWith('ITEMLOGISTICS_DATABASE ') && !error.message.includes('MARKER'), wrong);
});

test('the data folder and Development', () => {
    for (const env of [{}, { ITEMLOGISTICS_DATA: '' }, { ITEMLOGISTICS_DATA: '  ' }] as Record<string, string>[])
        assert.throws(() => frontConfig(env, '/nowhere/node'), (error) => error instanceof ConfigError && /^ITEMLOGISTICS_DATA is not set/.test(error.message));
    const dev = read({ ITEMLOGISTICS_ENVIRONMENT: 'Development' });
    assert.deepEqual([dev.file, dev.info.httpPort, dev.development], ['/data/x/inventory-dev.db', 5051, true]);
});

test('the proxy: a port turns it on, a value that does not parse is passed over, and no other name counts', () => {
    const port = (env: Record<string, string>) => { const { info } = read(env); return [info.httpPort, info.proxy.enabled]; };
    assert.deepEqual(port({ ITEMLOGISTICS_PROXY_PORT: '8080' }), [8080, true]);
    assert.deepEqual(port({ ITEMLOGISTICS_PROXY_PORT: ' 8080 ' }), [8080, true]);
    for (const none of ['', 'x', '0', '-5']) assert.deepEqual(port({ ITEMLOGISTICS_PROXY_PORT: none }), [5050, false], `'${none}'`);
    assert.deepEqual(port({ ITEMLOGISTICS_PROXY_ENABLED: 'True' }), [5050, true]);
    for (const none of ['', '1', 'yes', 'false']) assert.deepEqual(port({ ITEMLOGISTICS_PROXY_ENABLED: none }), [5050, false], `'${none}'`);
    assert.deepEqual(port({ ITEMLOGISTICS_PROXY_ENABLED: 'false', ITEMLOGISTICS_PROXY_PORT: '8080' }), [8080, true]);
    assert.throws(() => read({ ITEMLOGISTICS_PROXY_PORT: '65536' }), (error) => error instanceof ConfigError && error.message === 'the port 65536 of ITEMLOGISTICS_PROXY_PORT is above 65535');
    assert.equal(read({ ITEMLOGISTICS_PROXY_REDIRECT_TO_TLS: ' TRUE ' }).proxy.redirectToTls, true);
    // The names of releases from before 1.0
    const before = read({ Proxy__Port: '8081', Proxy__Enabled: 'true', Proxy__RedirectToTls: 'true', Proxy__TrustedProxies: 'proxy',
        itemlogistics_proxy_port: '8083', ASPNETCORE_ENVIRONMENT: 'Development' });
    assert.deepEqual([before.info.httpPort, before.proxy, before.development], [5050, { enabled: false, redirectToTls: false, trusted: [] }, false]);
});

const trusted = (value: string) => read({ ITEMLOGISTICS_PROXY_TRUSTED_PROXIES: value }).proxy.trusted;

test('the trusted proxies: split at comma, semicolon and space, an empty list is one without an entry', () => {
    assert.deepEqual(trusted('10.0.0.1, 10.0.0.2;::1 fd00::1'), ['10.0.0.1', '10.0.0.2', '::1', 'fd00::1']);
    for (const empty of ['', '  ', ' , ;']) assert.deepEqual(trusted(empty), [], `'${empty}'`);
});

test('an entry of the trusted proxies that is no single address is refused, with the setting and the entry in the message', () => {
    for (const [value, entries] of [
        ['10.0.0.0/8', "'10.0.0.0/8'"], ['fd00::/8', "'fd00::/8'"], ['10.0.0.1-10.0.0.9', "'10.0.0.1-10.0.0.9'"], ['proxy', "'proxy'"], ['10.0.0.1:80', "'10.0.0.1:80'"],
        // A good entry beside it, before or after, does not help
        ['10.0.0.1, 10.0.0.0/8', "'10.0.0.0/8'"], ['proxy.example;10.0.0.1', "'proxy.example'"], ['proxy, 300.1.1.1;192.0.2.0/24 ::1', "'proxy', '300.1.1.1', '192.0.2.0/24'"],
    ] as const) {
        assert.throws(() => trusted(value), (error) => error instanceof ConfigError
            && error.message === `ITEMLOGISTICS_PROXY_TRUSTED_PROXIES must be single addresses with commas between them, no ranges and no names, not ${entries}`, value);
    }
});

// What IPAddress.TryParse of .NET 11 gave for each
test('an address is read as .NET read it, and the front takes each one for the address of a sender', () => {
    const cases: [string, string | null][] = [
        ['1', '0.0.0.1'], ['1.2', '1.0.0.2'], ['1.2.3', '1.2.0.3'], ['0x7f.1', '127.0.0.1'], ['010.0.0.1', '8.0.0.1'], ['08.0.0.1', null],
        ['4294967295', '255.255.255.255'], ['4294967296', null], ['1.256', '1.0.1.0'], ['256.1', null], ['1.2.3.256', null], ['1.2.3.4.5', null],
        ['1..2', null], ['0x', null], ['127.0.0.1:80', null], ['[127.0.0.1]', null], ['-1', null], ['1e3', null], ['', null],
        ['[::1]', '::1'], ['[::1]:80', '::1'], ['[::1]:0x50', '::1'], ['[::1]x', null], ['[::1', null], ['::1%', '::1'], ['::1/128', null],
        ['fe80::1%2', 'fe80::1%2'], ['::ffff:127.0.0.1', '::ffff:127.0.0.1'], ['fe80::1%a:b', 'fe80::1%a:b'], ['::1.2.3.4', '::1.2.3.4'],
    ];
    const incoming = { socket: { remoteAddress: '192.0.2.99' }, headers: {}, headersDistinct: { 'x-forwarded-for': ['203.0.113.7'] } } as unknown as IncomingMessage;
    const client = (list: readonly string[]) => requestAddress(incoming, { enabled: true, redirectToTls: false, trusted: list }).remote;
    assert.equal(client([]), '203.0.113.7');
    for (const [text, expected] of cases) {
        assert.equal(singleAddress(text), expected, text);
        // With this one address in the list, another sender is not trusted
        if (expected !== null) assert.equal(client(trusted(text)), '192.0.2.99', text);
    }
});

test('version and commit come from the files of the package beside the server folder', (t) => {
    const app = tempFolder(t);
    mkdirSync(join(app, 'node'));
    writeFileSync(join(app, 'VERSION'), '1.0.1-dev.12.g0be5171e\n');
    writeFileSync(join(app, 'COMMIT'), 'abc123\n');
    const c = frontConfig({ ITEMLOGISTICS_DATA: '/data/x' }, join(app, 'node'));
    assert.deepEqual([c.info.version, c.commit], ['1.0.1-dev.12.g0be5171e', 'abc123']);
});

test('systemd starts the server again only when it started this process', (t) => {
    const folder = tempFolder(t);
    const supervised = (name: string | null): boolean => {
        const file = join(folder, name === null ? 'none' : 'comm');
        if (name !== null) writeFileSync(file, `${name}\n`);
        return frontConfig({ ITEMLOGISTICS_DATA: '/data/x' }, '/nowhere/node', file).info.supervised;
    };
    assert.deepEqual(['systemd', 'bash', 'systemd-run', '', null].map(supervised), [true, false, false, false, false]);
    // systemd names the process it started; a name a program inherited is another one's
    const named = (pid: number): boolean => frontConfig({ ITEMLOGISTICS_DATA: '/data/x', SYSTEMD_EXEC_PID: String(pid) }, '/nowhere/node', '/nowhere').info.supervised;
    assert.deepEqual([named(process.pid), named(process.ppid)], [true, false]);
});

test('every NODE_ name leaves the environment, in any case', () => {
    const env: Record<string, string | undefined> = { NODE_OPTIONS: '--x', node_path: '/x', PATH: '/bin', ITEMLOGISTICS_NODE_EXE: '/n', NODE: '1' };
    assert.deepEqual(cleanEnvironment(env), ['NODE_OPTIONS', 'node_path']);
    assert.deepEqual(env, { PATH: '/bin', ITEMLOGISTICS_NODE_EXE: '/n', NODE: '1' });
});
