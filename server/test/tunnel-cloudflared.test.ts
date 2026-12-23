// The tunnels of Cloudflare (hosting/tunnel/cloudflared.ts, manager.ts) with a stand-in for the program: quick and named,
// good, late and failing; one at a time; a stop at any moment; the download of the program.
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { createServer, type RequestListener } from 'node:http';
import { createServer as createHttps } from 'node:https';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { useProxy } from '../src/lib/outbound/proxy.ts';
import { setting, until } from './notify-helpers.ts';
import { texts } from './pages-helpers.ts';
import { certificate, trust } from './smtp-helpers.ts';
import { DEMO, gone, pidsIn, standIn, testTunnels, type TestTunnels } from './tunnel-helpers.ts';

const TOKEN = 'eyJhIjoidGVzdC10b2tlbi00NzExIn0=';
const program = (tunnels: TestTunnels): string => join(tunnels.data, 'tools', 'cloudflared');
/** It writes down itself and a program it started, prints the address and stays. */
const good = (tunnels: TestTunnels, before = ''): string => {
    const pids = join(tunnels.data, 'pids');
    standIn(program(tunnels), `sleep 300 &\necho $$ >>'${pids}'\necho $! >>'${pids}'\n${before}\necho "INF |  ${DEMO}  |" >&2\nwait`);
    return pids;
};
const waits = (file: string): string => `while [ ! -e '${file}' ]; do sleep 0.02; done`;

test('a quick tunnel: starting, then running with the printed address; a stop ends the program and what it started', async (t) => {
    const tunnels = testTunnels(t);
    const pids = good(tunnels, `tr '\\0' '\\n' </proc/$$/environ >'${tunnels.data}/env'; echo "$@" >'${tunnels.data}/args'`);
    assert.deepEqual(tunnels.host.tunnel(), { state: 'Stopped', url: null, error: null });
    tunnels.host.tunnels.start({ kind: 'quick' });
    assert.equal(tunnels.host.tunnel().state, 'Starting');
    assert.deepEqual(await tunnels.is('Running'), { state: 'Running', url: DEMO, error: null });
    assert.equal(readFileSync(join(tunnels.data, 'args'), 'utf8'), 'tunnel --no-autoupdate --url http://localhost:5077\n');
    // Only what a program needs
    const names = readFileSync(join(tunnels.data, 'env'), 'utf8').split('\n').map((l) => l.split('=')[0]!).filter((n) => /^[A-Z]/.test(n) && n !== 'PWD' && n !== 'OLDPWD' && n !== 'SHLVL');
    assert.deepEqual(names.sort(), ['HOME', 'PATH']);
    const running = await pidsIn(pids, 2);
    await tunnels.host.stopTunnel();
    assert.deepEqual(tunnels.host.tunnel(), { state: 'Stopped', url: null, error: null });
    await gone(running);
});

test('while a tunnel starts or runs another start does nothing', async (t) => {
    const tunnels = testTunnels(t);
    const pids = good(tunnels, waits(join(tunnels.data, 'go')));
    tunnels.host.tunnels.start({ kind: 'quick' });
    tunnels.host.tunnels.start({ kind: 'named', token: TOKEN, url: 'shop.example.test' });
    await pidsIn(pids, 2);
    standIn(join(tunnels.data, 'go'), '');
    await tunnels.is('Running');
    tunnels.host.tunnels.start({ kind: 'localtunnel', subdomain: 'shop' });
    assert.equal(tunnels.host.tunnel().url, DEMO);
    assert.equal((await pidsIn(pids, 2)).length, 2);
});

test('a stop during a start counts, and the next start is not touched by the one before', async (t) => {
    const tunnels = testTunnels(t);
    const pids = good(tunnels, waits(join(tunnels.data, 'go')));
    tunnels.host.tunnels.start({ kind: 'quick' });
    const first = await pidsIn(pids, 2);
    await tunnels.host.stopTunnel();
    await gone(first);
    tunnels.host.tunnels.start({ kind: 'quick' });
    assert.equal(tunnels.host.tunnel().state, 'Starting');
    standIn(join(tunnels.data, 'go'), '');
    await tunnels.is('Running');
    await tunnels.host.stopTunnel();
    await gone(await pidsIn(pids, 4));
    assert.ok(!tunnels.lines.some((l) => l.level === 'error'));
});

test('no address in time, or the program ends without one: an error in the language of the reader, and nothing keeps running', async (t) => {
    const late = testTunnels(t, { times: { address: 300 } });
    const pids = join(late.data, 'pids');
    standIn(program(late), `echo $$ >>'${pids}'; exec sleep 300`);
    late.host.tunnels.start({ kind: 'quick' });
    assert.equal((await late.is('Error')).error, 'Tunnel did not return a URL within 30 seconds.');
    assert.equal(late.host.tunnels.status(texts.translator('de')).error, 'Der Tunnel hat innerhalb von 30 Sekunden keine URL geliefert.');
    await gone(await pidsIn(pids, 1));
    // From an error the next start goes on
    const failing = testTunnels(t);
    standIn(program(failing), 'echo "failed to request quick Tunnel" >&2; exit 1');
    failing.host.tunnels.start({ kind: 'quick' });
    assert.equal((await failing.is('Error')).error, 'Tunnel did not return a URL within 30 seconds.');
    good(failing);
    failing.host.tunnels.start({ kind: 'quick' });
    assert.deepEqual([failing.host.tunnel().state, failing.host.tunnel().error], ['Starting', null]);
    await failing.is('Running');
});

test('a program that writes much more than a pipe holds goes on, and one that ends by itself is an error', async (t) => {
    const tunnels = testTunnels(t);
    const [done, go] = [join(tunnels.data, 'done'), join(tunnels.data, 'go')];
    standIn(program(tunnels), `echo "${DEMO}" >&2; i=0; while [ $i -lt 4000 ]; do echo "a line of the log of the program, as it writes them all day long" >&2; i=$((i+1)); done; : >'${done}'; ${waits(go)}`);
    tunnels.host.tunnels.start({ kind: 'quick' });
    await tunnels.is('Running');
    await until(() => existsSync(done), 20_000);
    assert.ok(existsSync(done), 'it stands still');
    assert.equal(tunnels.host.tunnel().state, 'Running');
    standIn(go, '');
    assert.deepEqual(await tunnels.is('Error'), { state: 'Error', url: null, error: 'The tunnel has ended by itself.' });
});

test('a program that ends by itself takes along what it started', async (t) => {
    const tunnels = testTunnels(t);
    const pids = join(tunnels.data, 'pids'), go = join(tunnels.data, 'go');
    // What it leaves behind holds its output open
    standIn(program(tunnels), `sleep 300 &\necho $! >'${pids}'; echo "${DEMO}" >&2; ${waits(go)}`);
    tunnels.host.tunnels.start({ kind: 'quick' });
    await tunnels.is('Running');
    const left = await pidsIn(pids, 1);
    standIn(go, '');
    assert.equal((await tunnels.is('Error')).error, 'The tunnel has ended by itself.');
    await gone(left);
});

test('a named tunnel: the token is in the environment only, never in an argument, the log or an error', async (t) => {
    const tunnels = testTunnels(t);
    const pids = join(tunnels.data, 'pids'), seen = join(tunnels.data, 'seen');
    standIn(program(tunnels), `echo "$TUNNEL_TOKEN" >'${seen}'; echo "$@" >>'${seen}'; echo $$ >>'${pids}'; exec sleep 300`);
    tunnels.host.tunnels.start({ kind: 'named', token: ` ${TOKEN}\n`, url: 'shop.example.test' });
    assert.deepEqual(await tunnels.is('Running'), { state: 'Running', url: 'https://shop.example.test', error: null });
    const [pid] = await pidsIn(pids, 1);
    assert.equal(readFileSync(seen, 'utf8'), `${TOKEN}\ntunnel --no-autoupdate run\n`);
    assert.ok(!readFileSync(`/proc/${pid}/cmdline`, 'utf8').includes(TOKEN));
    await tunnels.host.stopTunnel();
    // An address that has its scheme stays as it is
    tunnels.host.tunnels.start({ kind: 'named', token: TOKEN, url: 'https://shop.example.test/x' });
    assert.equal((await tunnels.is('Running')).url, 'https://shop.example.test/x');
    await tunnels.host.stopTunnel();

    standIn(program(tunnels), 'echo "Provided Tunnel token is not valid." >&2; exit 1');
    tunnels.host.tunnels.start({ kind: 'named', token: TOKEN, url: 'shop.example.test' });
    assert.equal((await tunnels.is('Error')).error, 'Tunnel process exited early — check your token.');
    // Text that cannot stand in the environment
    tunnels.host.tunnels.start({ kind: 'named', token: `${TOKEN}\0x`, url: null });
    assert.equal((await tunnels.is('Error')).error, 'Tunnel process exited early — check your token.');
    // Without its address it waits for a printed one
    tunnels.host.tunnels.start({ kind: 'named', token: TOKEN, url: ' ' });
    assert.equal((await tunnels.is('Error')).error, 'Tunnel did not return a URL within 30 seconds.');
    assert.ok(!JSON.stringify(tunnels.lines).includes(TOKEN));
});

test('nothing starts while tunnels are switched off, also not with the server', async (t) => {
    const tunnels = testTunnels(t);
    const pids = good(tunnels);
    setting(tunnels.file, 'privacy.tunnels', 'false');
    setting(tunnels.file, 'tunnel.autostart', 'quick');
    for (const what of [{ kind: 'quick' }, { kind: 'localtunnel', subdomain: 'shop' }, { kind: 'serveo', subdomain: 'shop' }] as const) tunnels.host.tunnels.start(what);
    tunnels.host.begin();
    assert.equal(tunnels.host.tunnel().state, 'Stopped');
    assert.deepEqual([existsSync(pids), tunnels.lookups, tunnels.lines], [false, [], []]);
    setting(tunnels.file, 'privacy.tunnels', 'true');
    tunnels.host.begin();
    await tunnels.is('Running');
});

test('the tunnel that starts with the server, and none when what it needs is missing', async (t) => {
    const tunnels = testTunnels(t);
    good(tunnels);
    for (const kind of ['named', 'localtunnel', 'serveo', 'other', '']) {
        setting(tunnels.file, 'tunnel.autostart', kind);
        tunnels.host.begin();
        assert.equal(tunnels.host.tunnel().state, 'Stopped', kind);
    }
    setting(tunnels.file, 'tunnel.token', TOKEN);
    setting(tunnels.file, 'tunnel.url', 'shop.example.test');
    setting(tunnels.file, 'tunnel.autostart', 'named');
    tunnels.host.begin();
    assert.equal((await tunnels.is('Running')).url, 'https://shop.example.test');
    // A server that was stopped before it was ready starts none
    await tunnels.host.stopTunnel();
    tunnels.host.begin();
    assert.equal(tunnels.host.tunnel().state, 'Stopped');
});

async function web(t: TestContext, answer: RequestListener): Promise<string> {
    const server = createServer(answer);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    t.after(() => { server.closeAllConnections(); server.close(); });
    return `http://program.test:${(server.address() as AddressInfo).port}`;
}
const SCRIPT = `#!/bin/sh\necho "${DEMO}" >&2\nexec sleep 300\n`;

test('the program is fetched when it is missing: downloading, starting, running; whole, for everybody to run, once', async (t) => {
    const asked: string[] = [];
    let release = (): void => {};
    const base = await web(t, (req, res) => {
        asked.push(req.url!);
        if (req.url === '/latest') return void res.writeHead(302, { Location: '/file' }).end();
        res.writeHead(200, { 'Content-Length': SCRIPT.length }).write(SCRIPT.slice(0, 10));
        release = () => void res.end(SCRIPT.slice(10));
    });
    const tunnels = testTunnels(t, { services: { cloudflared: `${base}/latest`, localtunnel: 'http://127.0.0.1:9/' } });
    tunnels.host.tunnels.start({ kind: 'quick' });
    assert.equal(tunnels.host.tunnel().state, 'Downloading');
    await until(() => asked.length === 2, 20_000);
    // Until it is whole there is none under its name
    assert.ok(!existsSync(program(tunnels)));
    release();
    assert.equal((await tunnels.is('Running')).url, DEMO);
    assert.equal(statSync(program(tunnels)).mode & 0o777, 0o755);
    assert.deepEqual(readdirSync(join(tunnels.data, 'tools')), ['cloudflared']);
    await tunnels.host.stopTunnel();
    tunnels.host.tunnels.start({ kind: 'quick' });
    await tunnels.is('Running');
    assert.deepEqual(asked, ['/latest', '/file']);
    assert.deepEqual(tunnels.lookups, ['program.test', 'program.test']);
});

test('a download that is stopped, breaks off, stands still or is refused leaves nothing behind', async (t) => {
    let kind = 'wait';
    let begun = 0;
    const base = await web(t, (_req, res) => {
        if (kind === 'refused') return void res.writeHead(404).end();
        res.writeHead(200, { 'Content-Length': 1000 }).write('half', () => begun++);
        if (kind === 'broken') setTimeout(() => res.destroy(), 50);
    });
    const tunnels = testTunnels(t, { times: { silence: 1_500 }, services: { cloudflared: `${base}/file`, localtunnel: 'http://127.0.0.1:9/' } });
    const files = (): string[] => readdirSync(join(tunnels.data, 'tools'));
    tunnels.host.tunnels.start({ kind: 'quick' });
    await until(() => begun === 1);
    await tunnels.host.stopTunnel();
    assert.deepEqual([tunnels.host.tunnel().state, files()], ['Stopped', []]);
    for (const [next, error] of [['wait', /^no answer from program\.test:\d+$/], ['broken', /./], ['refused', /^program\.test:\d+ answered 404$/]] as const) {
        kind = next;
        tunnels.host.tunnels.start({ kind: 'quick' });
        assert.match((await tunnels.is('Error')).error!, error, next);
        assert.deepEqual(files(), [], next);
    }
    assert.ok(!tunnels.lines.some((l) => l.msg === 'the tunnel runs'));
});

test('a slow download goes on for as long as something comes', async (t) => {
    const base = await web(t, (_req, res) => {
        res.writeHead(200, { 'Content-Length': SCRIPT.length });
        let sent = 0;
        const timer = setInterval(() => {
            const part = SCRIPT.slice(sent, sent += 8);
            if (sent < SCRIPT.length) return void res.write(part);
            clearInterval(timer);
            res.end(part);
        }, 400);
        res.once('close', () => clearInterval(timer));
    });
    // In all about 3 s
    assert.ok(SCRIPT.length / 8 * 400 > 2_500);
    const tunnels = testTunnels(t, { times: { silence: 2_000 }, services: { cloudflared: `${base}/file`, localtunnel: 'http://127.0.0.1:9/' } });
    tunnels.host.tunnels.start({ kind: 'quick' });
    assert.equal((await tunnels.is('Running')).url, DEMO);
});

test('no program that is too big, none after more than ten redirects, and none over http once it was https', async (t) => {
    let asked: string[] = [];
    const answer: RequestListener = (req, res) => {
        asked.push(req.url!);
        const hops = Number(req.url!.match(/^\/hops\/(\d+)$/)?.[1] ?? 0);
        if (hops > 0) return void res.writeHead(302, { Location: `/hops/${hops - 1}` }).end();
        // Without its length, so that only counting shows it
        res.write(SCRIPT);
        res.end();
    };
    const base = await web(t, answer);
    const { ca, key, cert } = certificate(['program.test']);
    trust(t, ca.cert);
    const secure = createHttps({ key, cert }, (req, res) => void (req.url === '/file' ? answer(req, res) : res.writeHead(302, { Location: req.url === '/down' ? `${base}/file` : '/file' }).end()));
    await new Promise<void>((resolve) => secure.listen(0, '127.0.0.1', resolve));
    t.after(() => { secure.closeAllConnections(); secure.close(); });
    const https = `https://program.test:${(secure.address() as AddressInfo).port}`;
    const get = async (cloudflared: string, size: number, state: 'Running' | 'Error') => {
        asked = [];
        const tunnels = testTunnels(t, { times: { size }, services: { cloudflared, localtunnel: 'http://127.0.0.1:9/' } });
        tunnels.host.tunnels.start({ kind: 'quick' });
        const { error } = await tunnels.is(state);
        assert.deepEqual(readdirSync(join(tunnels.data, 'tools')), state === 'Running' ? ['cloudflared'] : [], cloudflared);
        return error;
    };
    const size = SCRIPT.length;
    assert.equal(await get(`${base}/file`, size, 'Running'), null);
    assert.equal(await get(`${base}/file`, size - 1, 'Error'), 'the program is too big');
    assert.equal(await get(`${base}/hops/10`, size, 'Running'), null);
    assert.match((await get(`${base}/hops/11`, size, 'Error'))!, /^program\.test:\d+ answered 302$/);
    assert.equal(asked.length, 11);
    assert.equal(await get(`${https}/same`, size, 'Running'), null);
    assert.match((await get(`${https}/down`, size, 'Error'))!, /^program\.test:\d+ answered 302$/);
    assert.deepEqual(asked, [], 'nothing is asked for over http');
});

test('the download goes through the proxy of the environment, and the loopback guard of the tests lets nothing else out', async (t) => {
    const asked: string[] = [];
    const proxy = await web(t, (req, res) => {
        asked.push(req.url!);
        res.end(SCRIPT);
    });
    useProxy({ HTTP_PROXY: proxy.replace('program.test', '127.0.0.1') }, () => {});
    t.after(() => useProxy({}, () => {}));
    const services = { cloudflared: 'http://elsewhere.test/file', localtunnel: 'http://127.0.0.1:9/' };
    const tunnels = testTunnels(t, { services, outbound: 'loopback' });
    tunnels.host.tunnels.start({ kind: 'quick' });
    await tunnels.is('Running');
    assert.deepEqual([asked, tunnels.lookups], [['http://elsewhere.test/file'], []]);
    await tunnels.host.stopTunnel();
    rmSync(program(tunnels));
    useProxy({}, () => {});
    tunnels.host.tunnels.start({ kind: 'quick' });
    assert.equal((await tunnels.is('Error')).error, 'blocked (test)');
    assert.deepEqual(tunnels.lookups, []);
});
