// Tests for linux/system/reset-admin-password.sh against a stand-in for the app's local API on 127.0.0.1: the key goes
// in the X-Local-Secret header, the password in a JSON body, neither on a command line, and every refusal stops it
// before it changes anything. The real app is tested with it in tests/e2e/t-local.sh.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('../../linux/system/reset-admin-password.sh', import.meta.url));
const KEY = 'a1'.repeat(32);

// A stand-in for the app: answer(request, body) gives [status, body, headers]; every request is kept.
async function withService(answer, fn) {
    const seen = [];
    const server = createServer((req, res) => {
        let body = '';
        req.on('data', (chunk) => { body += chunk; });
        req.on('end', () => {
            seen.push({ method: req.method, url: req.url, headers: req.headers, body });
            const [status, text, headers] = answer(req, body);
            res.writeHead(status, { 'Content-Type': 'application/json', ...headers });
            res.end(text);
        });
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const dir = mkdtempSync(join(tmpdir(), 'reset-admin-'));
    try {
        return await fn({ port: server.address().port, dir, seen });
    } finally {
        server.close();
        rmSync(dir, { recursive: true, force: true });
    }
}

// Runs the script with DATA_DIR and PORT (so systemctl plays no part) and the given standard input.
function run({ port, dir }, input) {
    return new Promise((resolve) => {
        const child = spawn('bash', [script], { env: { ...process.env, DATA_DIR: dir, PORT: String(port) } });
        let stdout = '';
        let stderr = '';
        child.stdout.on('data', (d) => { stdout += d; });
        child.stderr.on('data', (d) => { stderr += d; });
        child.on('close', (status) => resolve({ status, stdout, stderr }));
        // A run refused early ends before it reads the password; its exit code and message are what counts
        child.stdin.on('error', (error) => { if (error.code !== 'EPIPE') throw error; });
        child.stdin.end(input);
    });
}

const app = (req, body) => {
    if (req.headers['x-local-secret'] !== KEY) return [403, ''];
    if (req.url === '/api/local/status') return [200, '{"networkUrl":"http://10.0.0.2:5050"}'];
    if (req.url === '/api/local/reset-admin' && req.method === 'POST') {
        const password = JSON.parse(body).newPassword;
        return password.length >= 8 ? [200, '{"username":"admin"}'] : [400, '"Password must be at least 8 characters."'];
    }
    return [404, ''];
};

test('it sends the key from the data folder and the password from stdin, as JSON', async () => {
    await withService(app, async (service) => {
        writeFileSync(join(service.dir, 'local-api.key'), `${KEY}\n`);
        const password = 'new "pass" \\ wörd';
        const result = await run(service, `${password}\nsecond line\n`);
        assert.equal(result.status, 0, result.stderr);
        assert.match(result.stdout, /admin account 'admin' is set/);
        assert.deepEqual(service.seen.map((r) => `${r.method} ${r.url}`), ['GET /api/local/status', 'POST /api/local/reset-admin']);
        const reset = service.seen[1];
        assert.equal(reset.headers['content-type'], 'application/json');
        assert.equal(reset.headers['x-forwarded-proto'], 'https', 'a redirect to TLS would refuse plain HTTP');
        assert.deepEqual(JSON.parse(reset.body), { newPassword: password });
    });
});

test('it says when the account was suspended and is active again, and only then', async () => {
    for (const [answer, says] of [['{"username":"admin","reactivated":true}', true], ['{"username":"\\"reactivated\\":true"}', false]]) {
        await withService((req, body) => (req.url.endsWith('/reset-admin') ? [200, answer] : app(req, body)), async (service) => {
            writeFileSync(join(service.dir, 'local-api.key'), KEY);
            const result = await run(service, 'long enough password\n');
            assert.equal(result.status, 0, result.stderr);
            assert.equal(result.stdout.includes('Every admin account was suspended, so this one was reactivated.'), says, answer);
        });
    }
});

test('nothing is sent without a key, and a short or broken password is refused before the reset', async () => {
    await withService(app, async (service) => {
        let result = await run(service, 'long enough password\n');
        assert.notEqual(result.status, 0);
        assert.match(result.stderr, /local-api\.key/);
        assert.equal(service.seen.length, 0);

        writeFileSync(join(service.dir, 'local-api.key'), 'not a key');
        result = await run(service, 'long enough password\n');
        assert.match(result.stderr, /does not hold a key/);
        assert.equal(service.seen.length, 0);

        writeFileSync(join(service.dir, 'local-api.key'), KEY);
        for (const bad of ['short\n', '\n', '', 'tab\tinside the password\n']) {
            result = await run(service, bad);
            assert.notEqual(result.status, 0, JSON.stringify(bad));
            assert.match(result.stderr, /Nothing was changed|no password/);
        }
        assert.ok(service.seen.every((r) => r.url === '/api/local/status'), 'no reset was asked for');
    });
});

test('a refused key, a redirect and a service that does not run are each named', async () => {
    await withService((req) => (req.url === '/api/local/status' ? [302, '', { Location: 'https://x/' }] : [500, '']), async (service) => {
        writeFileSync(join(service.dir, 'local-api.key'), KEY);
        const result = await run(service, 'long enough password\n');
        assert.match(result.stderr, /Proxy__RedirectToTls/);
        assert.equal(service.seen.length, 1, 'the redirect is not followed');
    });
    await withService(() => [302, '', { Location: '/Auth/Setup' }], async (service) => {
        writeFileSync(join(service.dir, 'local-api.key'), KEY);
        const result = await run(service, 'long enough password\n');
        assert.match(result.stderr, /no admin account yet/);
        assert.equal(service.seen.length, 1);
    });
    await withService(() => [403, ''], async (service) => {
        writeFileSync(join(service.dir, 'local-api.key'), KEY);
        const result = await run(service, 'long enough password\n');
        assert.match(result.stderr, /did not take the key/);
        assert.equal(service.seen.length, 1);
    });
    await withService(app, async (service) => {
        writeFileSync(join(service.dir, 'local-api.key'), KEY);
        const result = await run({ ...service, port: 1 }, 'long enough password\n');
        assert.match(result.stderr, /does not answer on 127\.0\.0\.1:1/);
    });
});

test('it finds the data folder and the port of the running release under the names that release reads', async () => {
    await withService(app, async ({ port, dir, seen }) => {
        const bin = join(dir, 'bin');
        mkdirSync(bin);
        const stub = (name, body) => { writeFileSync(join(bin, name), `#!/bin/sh\n${body}\n`); chmodSync(join(bin, name), 0o755); };
        stub('ss', 'echo "LISTEN 0 512 *:1 *:* users:((node,pid=4242,fd=20))"');
        writeFileSync(join(dir, 'local-api.key'), KEY);
        const { DATA_DIR, PORT, ...env } = process.env;
        const reset = async (environment) => {
            seen.length = 0;
            stub('systemctl', `case "$*" in *LoadState*) echo loaded ;; *MainPID*) echo 4242 ;; is-active*) echo active ;; *Environment*) echo '${environment}' ;; esac`);
            const child = spawn('bash', [script], { env: { ...env, PATH: `${bin}:${process.env.PATH}` }, stdio: ['pipe', 'ignore', 'pipe'] });
            let stderr = '';
            child.stderr.on('data', (d) => { stderr += d; });
            child.stdin.on('error', (error) => { if (error.code !== 'EPIPE') throw error; });
            child.stdin.end('long enough password\n');
            const status = await new Promise((resolve) => child.on('close', resolve));
            return [status, stderr, seen.length];
        };
        const done = [0, '', 2];
        assert.deepEqual(await reset(`ITEMLOGISTICS_DATA=${dir} ITEMLOGISTICS_PROXY_PORT=${port}`), done);
        assert.deepEqual(await reset(`INVENTORYSTORE_DATA=${dir} INVENTORYSTORE_PROXY_PORT=${port}`), done, 'a release from before #344');
        assert.deepEqual(await reset(`INVENTORYSTORE_DATA=${dir} INVENTORYSTORE_PROXY_PORT=${port} ITEMLOGISTICS_PROXY_PORT=1`), done, 'which does not read the new name');
        assert.deepEqual(await reset(`INVENTORYSTORE_DATA=/nowhere ITEMLOGISTICS_DATA=${dir} INVENTORYSTORE_PROXY_PORT=1 ITEMLOGISTICS_PROXY_PORT=${port}`), done, 'both names: the new ones count');
        assert.deepEqual(await reset(`INVENTORYSTORE_DATA=${dir} Proxy__Port=${port}`), done);
        const [status, stderr, asked] = await reset('Proxy__Port=1');
        assert.deepEqual([status, asked], [1, 0]);
        assert.match(stderr, /sets no ITEMLOGISTICS_DATA/);
    });
});

test('without DATA_DIR and PORT it needs a known service', async () => {
    const result = await new Promise((resolve) => {
        const { DATA_DIR, PORT, ...env } = process.env;
        const child = spawn('bash', [script, 'no-such-unit-for-this-test'], { env });
        let stderr = '';
        child.stderr.on('data', (d) => { stderr += d; });
        child.on('close', (status) => resolve({ status, stderr }));
        child.stdin.end();
    });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /no service 'no-such-unit-for-this-test'|systemctl is missing/);
});
