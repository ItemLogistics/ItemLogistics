// The settings of `start` (front/config.ts): the names, their order and what counts as a value, as the .NET app's
// ProxyOptions and .NET's configuration read them.
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import type { IncomingMessage } from 'node:http';
import { join } from 'node:path';
import { test } from 'node:test';
import { ConfigError } from '../src/config.ts';
import { requestAddress } from '../src/front/addresses.ts';
import { cleanEnvironment, frontConfig, singleAddress } from '../src/front/config.ts';
import { tempFolder } from './db-helpers.ts';

const read = (env: Record<string, string>) => frontConfig({ ITEMLOGISTICS_DATA: '/data/x', ...env }, '/nowhere/node');

test('with the data folder alone: port 5050, no proxy, no update check', () => {
    const c = read({});
    assert.equal(c.dataDir, '/data/x');
    assert.equal(c.database, '/data/x/inventory.db');
    assert.equal(c.development, false);
    assert.deepEqual(c.proxy, { enabled: false, redirectToTls: false, trusted: [] });
    assert.equal(c.commit, '');
    assert.deepEqual({ ...c.info, supervised: false }, {
        version: 'dev', repository: '', proxy: { enabled: false, redirectToTls: false }, httpPort: 5050, supervised: false,
    });
});

test('the data folder and Development', () => {
    for (const env of [{}, { ITEMLOGISTICS_DATA: '' }, { ITEMLOGISTICS_DATA: '  ' }] as Record<string, string>[])
        assert.throws(() => frontConfig(env, '/nowhere/node'), (error) => error instanceof ConfigError && /^ITEMLOGISTICS_DATA is not set/.test(error.message));
    const dev = read({ ASPNETCORE_ENVIRONMENT: 'Development' });
    assert.deepEqual([dev.database, dev.info.httpPort, dev.development], ['/data/x/inventory-dev.db', 5051, true]);
});

test('the proxy: a port turns it on, ITEMLOGISTICS_* comes first, a value that does not parse is passed over', () => {
    const port = (env: Record<string, string>) => { const { info } = read(env); return [info.httpPort, info.proxy.enabled]; };
    assert.deepEqual(port({ ITEMLOGISTICS_PROXY_PORT: '8080' }), [8080, true]);
    assert.deepEqual(port({ Proxy__Port: '8081' }), [8081, true]);
    assert.deepEqual(port({ PROXY__PORT: '8082' }), [8082, true]);
    assert.deepEqual(port({ itemlogistics_proxy_port: '8083' }), [5050, false]);
    assert.deepEqual(port({ ITEMLOGISTICS_PROXY_PORT: '8080', Proxy__Port: '8081' }), [8080, true]);
    assert.deepEqual(port({ ITEMLOGISTICS_PROXY_PORT: '', Proxy__Port: '8081' }), [8081, true]);
    assert.deepEqual(port({ ITEMLOGISTICS_PROXY_PORT: 'x', Proxy__Port: ' 8081 ' }), [8081, true]);
    // 0 parses, so the next name has no turn, and it is no port
    assert.deepEqual(port({ ITEMLOGISTICS_PROXY_PORT: '0', Proxy__Port: '8081' }), [5050, false]);
    assert.deepEqual(port({ ITEMLOGISTICS_PROXY_PORT: '-5' }), [5050, false]);
    assert.deepEqual(port({ ITEMLOGISTICS_PROXY_ENABLED: 'True' }), [5050, true]);
    assert.deepEqual(port({ ITEMLOGISTICS_PROXY_ENABLED: '1' }), [5050, false]);
    assert.deepEqual(port({ ITEMLOGISTICS_PROXY_ENABLED: 'yes', Proxy__Enabled: 'true' }), [5050, true]);
    assert.deepEqual(port({ ITEMLOGISTICS_PROXY_ENABLED: 'false', Proxy__Enabled: 'true' }), [5050, false]);
    assert.deepEqual(port({ ITEMLOGISTICS_PROXY_ENABLED: 'false', ITEMLOGISTICS_PROXY_PORT: '8080' }), [8080, true]);
    assert.throws(() => read({ ITEMLOGISTICS_PROXY_PORT: '65536' }), ConfigError);
    assert.equal(read({ ITEMLOGISTICS_PROXY_REDIRECT_TO_TLS: ' TRUE ' }).proxy.redirectToTls, true);
    assert.equal(read({ proxy__redirecttotls: 'true' }).proxy.redirectToTls, true);
    assert.equal(read({ GitHub__Repository: ' owner/name ' }).info.repository, 'owner/name');
});

test('an old name alone is refused with the name to write instead; beside the new one it does not count', () => {
    const refusal = (env: Record<string, string>) => {
        try {
            read(env);
        } catch (error) {
            assert.ok(error instanceof ConfigError);
            return error.message;
        }
        return null;
    };
    assert.equal(refusal({ INVENTORYSTORE_PROXY_PORT: '8080' }), 'the setting INVENTORYSTORE_PROXY_PORT has a new name: write ITEMLOGISTICS_PROXY_PORT with the same value');
    // Set to nothing is set: an empty list of proxies trusts every sender
    assert.match(refusal({ INVENTORYSTORE_PROXY_TRUSTED_PROXIES: '', COZART_LOG_DIR: '/logs' })!,
        /^the setting INVENTORYSTORE_PROXY_TRUSTED_PROXIES .*; the setting COZART_LOG_DIR has a new name: write ITEMLOGISTICS_LOG_DIR with the same value$/);
    assert.throws(() => frontConfig({ INVENTORYSTORE_DATA: '/data/x' }, '/nowhere/node'), /write ITEMLOGISTICS_DATA with the same value/);
    const both = read({ INVENTORYSTORE_DATA: '/data/old', INVENTORYSTORE_PROXY_PORT: '8080', ITEMLOGISTICS_PROXY_PORT: '8081' });
    assert.deepEqual([both.dataDir, both.info.httpPort], ['/data/x', 8081]);
});

const trusted = (value: string) => read({ ITEMLOGISTICS_PROXY_TRUSTED_PROXIES: value }).proxy.trusted;

test('the trusted proxies: split at comma, semicolon and space, an empty list is one without an entry', () => {
    assert.deepEqual(trusted('10.0.0.1, 10.0.0.2;::1 fd00::1'), ['10.0.0.1', '10.0.0.2', '::1', 'fd00::1']);
    for (const empty of ['', '  ', ' , ;']) assert.deepEqual(trusted(empty), [], `'${empty}'`);
    assert.deepEqual(read({ Proxy__TrustedProxies: '10.0.0.3' }).proxy.trusted, ['10.0.0.3']);
    assert.deepEqual(read({ ITEMLOGISTICS_PROXY_TRUSTED_PROXIES: '', Proxy__TrustedProxies: '10.0.0.3' }).proxy.trusted, []);
});

test('an entry of the trusted proxies that is no single address is refused, with the setting and the entry in the message', () => {
    const refused = (env: Record<string, string>, name: string, entries: string) => assert.throws(() => read(env), (error) => error instanceof ConfigError
        && error.message === `${name} must be single addresses with commas between them, no ranges and no names, not ${entries}`, JSON.stringify(env));
    for (const [value, entries] of [
        ['10.0.0.0/8', "'10.0.0.0/8'"], ['fd00::/8', "'fd00::/8'"], ['10.0.0.1-10.0.0.9', "'10.0.0.1-10.0.0.9'"], ['proxy', "'proxy'"], ['10.0.0.1:80', "'10.0.0.1:80'"],
        // A good entry beside it, before or after, does not help
        ['10.0.0.1, 10.0.0.0/8', "'10.0.0.0/8'"], ['proxy.example;10.0.0.1', "'proxy.example'"], ['proxy, 300.1.1.1;192.0.2.0/24 ::1', "'proxy', '300.1.1.1', '192.0.2.0/24'"],
    ] as const) {
        refused({ ITEMLOGISTICS_PROXY_TRUSTED_PROXIES: value }, 'ITEMLOGISTICS_PROXY_TRUSTED_PROXIES', entries);
        refused({ Proxy__TrustedProxies: value, Proxy__Port: '8080' }, 'Proxy__TrustedProxies', entries);
    }
    // The name that does not count is not read
    assert.deepEqual(read({ ITEMLOGISTICS_PROXY_TRUSTED_PROXIES: '10.0.0.1', Proxy__TrustedProxies: 'proxy' }).proxy.trusted, ['10.0.0.1']);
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
