// The tunnels of the running server (`start`): the one that starts with it, what other programs of this computer can see of
// it, its end with the server however that ends, and a name server that never answers.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { copyFileSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { tempFolder } from './db-helpers.ts';
import { exitWithin, freePort, start, START_MS } from './helpers.ts';
import { setting, sql, until } from './notify-helpers.ts';
import { ALEX, signinDb } from './signin-helpers.ts';
import { gone, pidsIn, standIn } from './tunnel-helpers.ts';

const CHILD = fileURLToPath(new URL('./front-start-child.ts', import.meta.url));
const DNS_CHILD = fileURLToPath(new URL('./tunnel-dns-child.ts', import.meta.url));
// Made here, so that no command line has it from the test itself
const TOKEN = randomBytes(24).toString('base64');
const [{ password: PASSWORD, hash: HASH }] = JSON.parse(readFileSync(new URL('../../tests/fixtures/password-hashes.json', import.meta.url), 'utf8')) as
    [{ password: string; hash: string }];

type Timed = [result: unknown, ms: number];

/** The command lines of every process this user can see. */
const commandLines = (): string => readdirSync('/proc').filter((name) => /^\d+$/.test(name)).map((pid) => {
    try {
        return readFileSync(`/proc/${pid}/cmdline`, 'utf8');
    } catch {
        return '';
    }
}).join('\n');

test('the tunnel starts with the server and ends with it, after a signal as after an error; its token is seen nowhere', async (t) => {
    for (const how of ['SIGTERM', 'error'] as const) {
        const data = tempFolder(t);
        const db = join(data, 'inventory.db'), pids = join(data, 'pids'), got = join(data, 'got'), steps = join(data, 'steps');
        copyFileSync(signinDb(t), db);
        for (const [key, value] of [['tunnel.autostart', 'named'], ['tunnel.token', TOKEN], ['tunnel.url', 'shop.example.test']] as const) setting(db, key, value);
        standIn(join(data, 'tools', 'cloudflared'), `echo tunnel >>'${steps}'; echo "$TUNNEL_TOKEN" >'${got}'; sleep 300 &\necho $$ >>'${pids}'; echo $! >>'${pids}'; wait`);
        standIn(join(data, 'bin', 'systemd-notify'), `sleep 1; echo ready >>'${steps}'`);
        const port = await freePort();
        const running = start(CHILD, { key: null, args: [], env: { INVENTORYSTORE_DATA: data, INVENTORYSTORE_PROXY_PORT: String(port), ITEMLOGISTICS_NODE_OUTBOUND: 'loopback', COZART_LOG_DIR: data,
            NOTIFY_SOCKET: join(data, 'none'), PATH: `${join(data, 'bin')}:${process.env['PATH']}` } });
        t.after(() => running.kill());
        await running.ready;
        await until(() => running.stdout().includes('the tunnel runs'), START_MS);
        const order = running.lines().map((l) => l['msg']);
        assert.ok(order.indexOf('ready') < order.indexOf('the tunnel runs'), running.stdout());
        // The program too, not only the line about it: systemd-notify takes its time here
        assert.deepEqual(readFileSync(steps, 'utf8').split('\n').slice(0, 2), ['ready', 'tunnel']);
        const programs = await pidsIn(pids, 2);
        assert.equal(readFileSync(got, 'utf8').trim(), TOKEN);
        assert.ok(!commandLines().includes(TOKEN));
        if (how === 'SIGTERM') running.child.kill('SIGTERM');
        else await fetch(`http://127.0.0.1:${port}/throw`);
        assert.deepEqual(await exitWithin(running, 6_000), { code: how === 'SIGTERM' ? 0 : 1, signal: null });
        await gone(programs);
        const logs = readFileSync(join(data, 'inventorystore', 'inventorystore.log'), 'utf8');
        assert.ok(logs.includes('the tunnel runs'));
        for (const text of [running.stdout(), running.stderr(), logs]) assert.ok(!text.includes(TOKEN));
    }
});

test('the program of the tunnel ends with the server also while a name lookup is open, which ends the server with SIGKILL', async (t) => {
    const pids = join(tempFolder(t), 'pids');
    const url = (path: string): string => JSON.stringify(new URL(`../src/${path}`, import.meta.url).href);
    const { signal, stderr } = spawnSync(process.execPath, ['--input-type=module', '-e', `
        import { lookup } from 'node:dns';
        import { existsSync } from 'node:fs';
        import { endProcess } from ${url('front/stop.ts')};
        import { runProgram } from ${url('hosting/tunnel/program.ts')};
        void runProgram('/bin/sh', ['-c', 'echo $$ >"$0"; exec sleep 300', ${JSON.stringify(pids)}], { env: { PATH: process.env.PATH }, signal: new AbortController().signal });
        while (!existsSync(${JSON.stringify(pids)})) await new Promise((resolve) => setTimeout(resolve, 10));
        lookup('localhost', () => {});
        endProcess(1);`], { encoding: 'utf8', timeout: START_MS, killSignal: 'SIGTERM' });
    assert.equal(signal, 'SIGKILL', stderr);
    await gone(await pidsIn(pids, 1));
});

// A network of its own with nothing but loopback, and resolv.conf naming the child's silent name server
const NAMESPACE = 'ip link set lo up && mount --bind "$1" /etc/resolv.conf && mount --bind "$2" /etc/nsswitch.conf && shift 2 && exec "$@"';

test('a name server that never answers holds up the tunnel only: a sign-in, a webhook, /health and the stop go on', async (t) => {
    const folder = tempFolder(t);
    writeFileSync(join(folder, 'resolv.conf'), 'nameserver 127.0.0.1\noptions timeout:30 attempts:5\n');
    writeFileSync(join(folder, 'nsswitch.conf'), 'hosts: files dns\n');
    const inside = (...command: string[]) => spawnSync('unshare', ['-rnm', 'sh', '-c', NAMESPACE, 'sh', join(folder, 'resolv.conf'), join(folder, 'nsswitch.conf'), ...command],
        { encoding: 'utf8', timeout: 2 * START_MS, killSignal: 'SIGKILL' });
    if (inside('true').status !== 0) {
        t.skip('user, network and mount namespaces (unshare -rnm) are not allowed here');
        return;
    }
    const data = join(folder, 'data');
    const db = signinDb(t);
    sql(db, 'UPDATE Users SET PasswordHash = ?', HASH);
    setting(db, 'tunnel.autostart', 'localtunnel');
    setting(db, 'tunnel.lt.subdomain', 'shop');
    mkdirSync(data);
    copyFileSync(db, join(data, 'inventory.db'));
    const { stdout, stderr } = inside(process.execPath, DNS_CHILD, data, ALEX.username, PASSWORD);
    const { health, signIn, webhook, stop, questions, failed } = JSON.parse(stdout || JSON.stringify({ questions: 0 })) as
        { health: Timed; signIn: Timed; webhook: Timed; stop: Timed; questions: number; failed: string[] };
    assert.ok(questions > 0, stdout + stderr);
    assert.deepEqual([health[0], signIn[0], webhook[0], failed], [200, true, 1, []], stdout);
    for (const [, ms] of [health, signIn, webhook, stop]) assert.ok(ms < 6_000, stdout);
    // The lookup is still open: nothing can end it but the end of the process
    assert.deepEqual(stop[0], [null, 'SIGKILL'], stdout);
});
