// tests/postgres/run.sh gives a command a PostgreSQL of its own and leaves nothing behind (#50). The tests that start one are skipped where
// there is neither PostgreSQL nor a Docker that can start the image; with TEST_POSTGRES_REQUIRED=1 that is a fault.
// Run with: node --test tests/scripts/postgres-run.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('../postgres/run.sh', import.meta.url));
const image = /postgres@sha256:[0-9a-f]{64}/.exec(readFileSync(script, 'utf8'))[0];
const { TEST_POSTGRES, TEST_POSTGRES_PSQL, ...env } = process.env;
// As run.sh looks for it: a computer with only psql has a /usr/lib/postgresql too
const installed = spawnSync('sh', ['-c', 'command -v initdb || ls /usr/lib/postgresql/*/bin/initdb']).status === 0;
const skip = installed || env.TEST_POSTGRES_REQUIRED === '1' || dockerCan() ? false : 'neither PostgreSQL nor a Docker with its image that sees the folders here';

/** Whether Docker has the image and sees the folders of this process: that of a CI job in a container is the one outside, which does not. */
function dockerCan() {
    if (spawnSync('docker', ['image', 'inspect', image]).status !== 0) return false;
    const folder = mkdtempSync('/tmp/postgres-seen-'), name = basename(folder);
    try {
        return spawnSync('docker', ['create', '--pull=never', '--network', 'none', '--name', name, '--mount', `type=bind,source=${folder},target=${folder}`, image]).status === 0;
    } finally {
        spawnSync('docker', ['rm', '-f', name]);
        rmSync(folder, { recursive: true, force: true });
    }
}

const run = (args, options = {}) => spawnSync(script, args, { encoding: 'utf8', timeout: 180_000, env, ...options });
const containers = (name) => spawnSync('docker', ['ps', '-a', '--filter', `name=${name}`, '--format', '{{.Names}}'], { encoding: 'utf8' }).stdout ?? '';
/** Waits until what must come is there; the limit only ends the wait for what never comes. */
async function until(what, done) {
    for (const end = Date.now() + 120_000; !done();) {
        assert.ok(Date.now() < end, what);
        await new Promise((resolve) => setTimeout(resolve, 50));
    }
}

test('one that is there already is used as it is, and a wrong use says how', () => {
    const own = run(['sh', '-c', 'echo "$TEST_POSTGRES"; exit 7'], { env: { ...env, TEST_POSTGRES: 'postgres:///x?host=/nowhere' } });
    assert.deepEqual([own.status, own.stdout, own.stderr], [7, 'postgres:///x?host=/nowhere\n', '']);
    const none = run([]);
    assert.equal(none.status, 2);
    assert.match(none.stderr, /^usage: /);
});

test('without PostgreSQL and without its image it ends with 2 and does not run the command', { skip: installed && 'PostgreSQL is installed here' }, (t) => {
    const folder = mkdtempSync(join(tmpdir(), 'postgres-run-'));
    t.after(() => rmSync(folder, { recursive: true, force: true }));
    // A docker without the image: it writes down what it is asked
    writeFileSync(join(folder, 'docker'), '#!/bin/sh\necho "$@" >>"$0.log"\nexit 1\n', { mode: 0o755 });
    const result = run(['echo', 'ran'], { env: { ...env, PATH: `${folder}:${env.PATH}` } });
    assert.equal(result.status, 2);
    assert.equal(result.stdout, '');
    assert.match(result.stderr, /neither PostgreSQL nor the image/);
    assert.equal(readFileSync(join(folder, 'docker.log'), 'utf8'), `image inspect ${image}\n`, 'nothing is downloaded or started');
});

test('the command gets a PostgreSQL that sorts as German does, and its end is the end of it', { skip }, async () => {
    const sql = `SELECT current_setting('server_version_num')::int >= 150000, current_setting('fsync'), current_setting('max_connections'), current_setting('listen_addresses') = '',
        current_setting('server_encoding'), 'ä' < 'z', 'ä' COLLATE "C" < 'z' COLLATE "C", lower('Ä'), lower('Ä' COLLATE "C")`;
    const psql = '"$TEST_POSTGRES_PSQL" -X -A -t -d "$TEST_POSTGRES"; echo "$TEST_POSTGRES_PSQL"; exit 5';
    for (const [args, fsync, most] of [[[], 'off', '500'], [['--usual'], 'on', '100']]) {
        const result = run([...args, 'sh', '-c', psql], { input: sql, env: { ...env, ...(args.length > 0 ? { TEST_POSTGRES: 'not looked at' } : {}) } });
        assert.equal(result.status, 5, result.stderr);
        const [row, program] = result.stdout.split('\n');
        assert.equal(row, `t|${fsync}|${most}|t|UTF8|t|f|ä|Ä`);
        const folder = dirname(program);
        assert.ok(!existsSync(folder), 'its folder is still there');
        // Docker removes what has ended by itself
        await until('its container is still there', () => containers(basename(folder)) === '');
    }
});

test('stopped while it starts, it leaves nothing behind either', { skip }, async () => {
    // At each step of the start, as Docker makes the container some time after it was asked to
    const steps = { folder: () => true, started: (folder) => existsSync(join(folder, 'log')), container: (folder) => installed || containers(basename(folder)) !== '' };
    for (const [step, reached] of Object.entries(steps)) for (const wait of [0, 150, 300]) {
        const name = `${env.TEST_POSTGRES_NAME ?? 'il-postgres'}-${process.pid}-${step}-${wait}`;
        const folders = () => ['/tmp', '/dev/shm'].flatMap((base) => readdirSync(base).filter((f) => f.startsWith(`${name}-`)).map((f) => join(base, f)));
        const child = spawn(script, ['sleep', '600'], { env: { ...env, TEST_POSTGRES_NAME: name }, stdio: 'inherit' });
        const ended = new Promise((resolve) => child.once('exit', resolve));
        await until(`${step} did not come`, () => folders().some(reached));
        // Not a wait for something: the signal shall come at other moments of the same step
        await new Promise((resolve) => setTimeout(resolve, wait));
        child.kill('SIGTERM');
        assert.equal(await ended, 143, name);
        assert.deepEqual(folders(), [], 'its folder is still there');
        await until('its container is still there', () => containers(name) === '');
    }
});

test('stopped or killed, it leaves no PostgreSQL behind', { skip }, async (t) => {
    for (const signal of ['SIGTERM', 'SIGKILL']) {
        let out = '';
        const child = spawn(script, ['sh', '-c', 'echo "$$ $TEST_POSTGRES_PSQL"; exec sleep 600'], { env, stdio: ['ignore', 'pipe', 'inherit'] });
        const ended = new Promise((resolve) => child.once('exit', (code, by) => resolve(code ?? by)));
        child.stdout.setEncoding('utf8').on('data', (text) => (out += text));
        await until('the command did not start', () => out.includes('\n') || child.exitCode !== null);
        const [pid, program] = out.trim().split(' '), folder = dirname(program), name = basename(folder);
        t.after(() => { try { process.kill(Number(pid), 'SIGKILL'); } catch { /* it has ended */ } rmSync(folder, { recursive: true, force: true }); });
        assert.ok(existsSync(join(folder, '.s.PGSQL.5432')), 'it runs before the signal');
        child.kill(signal);
        assert.equal(await ended, signal === 'SIGTERM' ? 143 : 'SIGKILL');
        // Killed it cannot clear up, but the end of its input stops PostgreSQL
        await until(`PostgreSQL still runs after ${signal}`, () => containers(name) === '' && !existsSync(join(folder, '.s.PGSQL.5432')));
        if (signal === 'SIGTERM') {
            assert.ok(!existsSync(folder), 'its folder is still there');
            assert.throws(() => process.kill(Number(pid), 0), 'the command still runs');
        }
    }
});
