// The fake upstream of phase L (lib/upstream.mjs), without the app: the fixtures are complete, the log is recorded
// sorted, and a Node process started with --use-system-ca trusts the test CA through SSL_CERT_FILE, and reads the
// folder of CAs from SSL_CERT_DIR instead of OpenSSL's default one, so that the empty folder app.sh gives leaves the
// system CAs out (#65 step 7c, "prove first": Node's lookups go through the same proxy from 7f on; .NET's trust is
// proven by phase L itself). Needs openssl for the CA and a Node that knows --use-system-ca; without them the test is
// skipped and says why, and with UPSTREAM_TEST_REQUIRED=1 (the contract job of e2e.yml, the pinned Node) it fails.
// node --test tests/contract/*.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { UPSTREAM_HOSTS, makeCa, readFixtures, recordUpstream, startUpstream } from './lib/upstream.mjs';

const run = promisify(execFile);
const openssl = (...args) => execFileSync('openssl', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
const hasOpenssl = (() => {
    try {
        openssl('version');
        return true;
    } catch {
        return false;
    }
})();
const cannotProve = !hasOpenssl ? 'no openssl'
    : !process.allowedNodeEnvironmentFlags.has('--use-system-ca') ? `Node ${process.version} knows no --use-system-ca` : false;

test('fixtures/lookups: every file is in index.json, every entry names a lookup host and a file', () => {
    const index = readFixtures();
    const files = readdirSync(new URL('fixtures/lookups/', import.meta.url)).filter(f => f !== 'index.json').sort();
    assert.deepEqual([...new Set(Object.values(index).map(e => e.file))].sort(), files);
    for (const target of Object.keys(index)) assert.ok(UPSTREAM_HOSTS.includes(target.split(' ')[0]), target);
});

test('recordUpstream: sorted by host, path, query and User-Agent, a request asked twice stays twice', () => {
    const r = (host, path, query = '', userAgent = 'ua') => ({ host, path, query, userAgent, extra: 1 });
    assert.deepEqual(recordUpstream([r('b.test', '/x'), r('a.test', '/y', '?2'), r('a.test', '/y', '?1'), r('b.test', '/x')]), [
        { host: 'a.test', path: '/y', query: '?1', userAgent: 'ua' }, { host: 'a.test', path: '/y', query: '?2', userAgent: 'ua' },
        { host: 'b.test', path: '/x', query: '', userAgent: 'ua' }, { host: 'b.test', path: '/x', query: '', userAgent: 'ua' },
    ]);
});

// A child Node process that asks host for path through the proxy (CONNECT), as a lookup through HTTPS_PROXY does, and
// prints the status line or the TLS error code.
const child = (port, host, path) => `
import { request } from 'node:http';
import { connect } from 'node:tls';
const req = request({ host: '127.0.0.1', port: ${port}, method: 'CONNECT', path: '${host}:443' });
req.on('connect', (res, socket) => {
    const tls = connect({ socket, servername: '${host}' }, () =>
        tls.write('GET ${path} HTTP/1.1\\r\\nHost: ${host}\\r\\nUser-Agent: upstream-test\\r\\nConnection: close\\r\\n\\r\\n'));
    let out = '';
    tls.on('data', d => { out += d; });
    tls.on('end', () => console.log(out.split('\\r\\n')[0] + ' ' + out.split('\\r\\n\\r\\n')[1].length));
    tls.on('error', e => console.log('error ' + e.code));
});
req.on('error', e => console.log('error ' + e.code));
req.end();`;

test('the trust of the test CA can be proven here', { skip: process.env.UPSTREAM_TEST_REQUIRED !== '1' }, () => {
    assert.equal(cannotProve, false);
});

test('a Node process with --use-system-ca trusts the test CA through SSL_CERT_FILE or SSL_CERT_DIR, and only then', { skip: cannotProve }, async () => {
    const dir = mkdtempSync(join(tmpdir(), 'contract-upstream-'));
    let upstream;
    // The folder holds the test CA's private key: it goes even when the setup below fails
    try {
        const ca = makeCa(join(dir, 'ca'));
        // A folder with the CA under its hash name, as OpenSSL looks it up, and an empty one (app.sh's SSL_CERT_DIR)
        const hashed = join(dir, 'hashed');
        const empty = join(dir, 'empty');
        mkdirSync(hashed);
        mkdirSync(empty);
        copyFileSync(ca.ca, join(hashed, `${openssl('x509', '-hash', '-noout', '-in', ca.ca).trim()}.0`));
        upstream = await startUpstream(ca);
        const path = '/api/books?bibkeys=ISBN:9780000000002&format=json&jscmd=data';
        const ask = async (args, env, host = 'openlibrary.org') => (await run(process.execPath, [...args, '--input-type=module', '-e',
            child(upstream.port, host, path)], { env: { PATH: process.env.PATH, ...env }, timeout: 20000 })).stdout.trim();
        const ok = /^HTTP\/1\.1 200 OK \d+$/;
        assert.match(await ask(['--use-system-ca'], { SSL_CERT_FILE: ca.ca }), ok);
        assert.deepEqual(upstream.take(), [{
            host: 'openlibrary.org', path: '/api/books', query: '?bibkeys=ISBN:9780000000002&format=json&jscmd=data', userAgent: 'upstream-test',
        }]);
        // As app.sh starts the app: the CA file and an empty folder
        assert.match(await ask(['--use-system-ca'], { SSL_CERT_FILE: ca.ca, SSL_CERT_DIR: empty }), ok);
        // SSL_CERT_DIR is the folder that is read in place of the default one: the CA found there alone is trusted, so
        // the empty folder leaves the default folder of the system CAs out
        assert.match(await ask(['--use-system-ca'], { SSL_CERT_FILE: join(empty, 'none.pem'), SSL_CERT_DIR: hashed }), ok);
        assert.equal(upstream.take().length, 2);
        // Without the CA the certificate is not trusted, and another host is not let through at all
        assert.match(await ask(['--use-system-ca'], {}), /^error /);
        assert.match(await ask(['--use-system-ca'], { SSL_CERT_FILE: join(empty, 'none.pem'), SSL_CERT_DIR: empty }), /^error /);
        assert.match(await ask(['--use-system-ca'], { SSL_CERT_FILE: ca.ca }, 'example.com'), /^error /);
        assert.deepEqual(upstream.take(), []);
    } finally {
        await upstream?.close();
        rmSync(dir, { recursive: true, force: true });
    }
});
