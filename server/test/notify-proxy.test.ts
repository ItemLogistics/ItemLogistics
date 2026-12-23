// The proxy of the notifications (src/lib/outbound/proxy.ts, http.ts) against local proxies: the variables as HttpClient
// read them, the way of each hop (https direct without an https proxy, NO_PROXY as HttpClient matched it), for fetch and
// for the node:http(s) hop to a port fetch refuses alike, and the time limit while a proxy is asked for its tunnel.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createServer as createHttpServer } from 'node:http';
import { createServer as createNetServer, type AddressInfo, type Socket } from 'node:net';
import test from 'node:test';
import { promisify } from 'node:util';
import { post } from '../src/lib/outbound/http.ts';
import { bypassed, bypassList, proxyEnv, useProxy } from '../src/lib/outbound/proxy.ts';
import { freePort, PATIENT_MS, timed } from './helpers.ts';
import { receiver } from './notify-helpers.ts';

const run = promisify(execFile);
type T = { after(fn: () => Promise<void> | void): void };

/** A proxy that answers every plain request with 200 and refuses every tunnel (502), and what it was asked. */
async function proxy(t: T): Promise<{ url: string; got: string[] }> {
    const got: string[] = [];
    const server = createHttpServer((req, res) => {
        got.push(`${req.method} ${req.url}`);
        req.resume();
        req.on('end', () => res.end('proxied'));
    });
    server.on('connect', (req, socket: Socket) => {
        got.push(`CONNECT ${req.url}`);
        socket.end('HTTP/1.1 502 Bad Gateway\r\n\r\n');
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    t.after(() => new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
    }));
    return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, got };
}

/** A proxy that takes the connection and then says nothing, or only the first line of its answer. */
async function stalled(t: T, first: string): Promise<string> {
    const sockets = new Set<Socket>();
    const server = createNetServer((socket) => {
        sockets.add(socket);
        socket.on('error', () => {});
        socket.write(first);
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    t.after(() => new Promise<void>((resolve) => {
        for (const s of sockets) s.destroy();
        server.close(() => resolve());
    }));
    return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

/** Sets the proxy of this process from env for one test; the log lines of useProxy. */
function use(t: T, env: Record<string, string>): string[][] {
    const lines: string[][] = [];
    useProxy({ ...env }, (level, _msg, fields) => void lines.push([level, String(fields?.['variable'] ?? fields?.['error'])]));
    t.after(() => useProxy({}, () => {}));
    return lines;
}

const send = (url: string, timeoutMs = PATIENT_MS): ReturnType<typeof post> => post({ url, headers: {}, body: 'x', timeoutMs }, 'any');
const failed = (answer: Awaited<ReturnType<typeof post>>): string => ('error' in answer ? answer.error : `status ${answer.status}`);

test('the proxy variables as HttpClient read them: lower case first, no scheme is http, ALL_PROXY for a missing one', () => {
    assert.deepEqual(proxyEnv({ HTTPS_PROXY: 'proxy.local:3128' }), { env: { HTTPS_PROXY: 'http://proxy.local:3128/' }, ignored: [] });
    assert.deepEqual(proxyEnv({ http_proxy: 'http://a:1', HTTP_PROXY: 'http://b:2', https_proxy: 'https://c:3/' }).env,
        { HTTP_PROXY: 'http://a:1/', HTTPS_PROXY: 'https://c:3/' });
    assert.deepEqual(proxyEnv({ HTTP_PROXY: 'http://b:2', GATEWAY_INTERFACE: 'CGI/1.1' }).env, {}, 'not HTTP_PROXY under CGI');
    assert.deepEqual(proxyEnv({ http_proxy: 'http://a:1', HTTP_PROXY: 'http://b:2', GATEWAY_INTERFACE: 'CGI/1.1' }).env, { HTTP_PROXY: 'http://a:1/' },
        'http_proxy under CGI');
    assert.deepEqual(proxyEnv({ ALL_PROXY: 'http://c:3', HTTPS_PROXY: 'http://d:4' }).env, { HTTP_PROXY: 'http://c:3/', HTTPS_PROXY: 'http://d:4/' });
    assert.deepEqual(proxyEnv({ HTTP_PROXY: 'http://', https_proxy: 'http://%E0%A4%A@p:1', HTTPS_PROXY: 'p:2', all_proxy: 'http://q:3' }),
        { env: { HTTP_PROXY: 'http://q:3/', HTTPS_PROXY: 'http://p:2/' }, ignored: ['HTTP_PROXY', 'https_proxy'] }, 'a value that does not parse: the next one');
    assert.deepEqual(proxyEnv({ HTTP_PROXY: 'http://user:p%40ss@p:3', no_proxy: '', NO_PROXY: 'x' }).env, { HTTP_PROXY: 'http://user:p%40ss@p:3/', NO_PROXY: '' });
});

test('a SOCKS value ends the search for its protocol, which goes direct, with one warning; ALL_PROXY is not read for it', () => {
    assert.deepEqual(proxyEnv({ https_proxy: 'socks5://s:1080', HTTPS_PROXY: 'http://d:4', ALL_PROXY: 'http://c:3' }),
        { env: { HTTP_PROXY: 'http://c:3/' }, ignored: ['https_proxy'] });
    assert.deepEqual(proxyEnv({ HTTP_PROXY: 'SOCKS4a://s:1080', all_proxy: 'http://c:3', HTTPS_PROXY: 'socks5h://s:1080' }),
        { env: {}, ignored: ['HTTP_PROXY', 'HTTPS_PROXY'] });
    assert.deepEqual(proxyEnv({ all_proxy: 'socks4://s:1080', ALL_PROXY: 'http://c:3' }), { env: {}, ignored: ['all_proxy'] });
    assert.deepEqual(proxyEnv({ HTTPS_PROXY: 'socks5://u:p@[::1]:1080/x' }), { env: {}, ignored: ['HTTPS_PROXY'] }, 'user, IPv6, a path after the port');
});

test('a SOCKS value HttpClient could not read (no host, a port too large or without digits) does not end the search', () => {
    for (const socks of ['socks5://h:99999', 'socks5://:1080', 'socks4://h:', 'socks5://u@', 'socks4a://h:x1']) {
        assert.deepEqual(proxyEnv({ https_proxy: socks, HTTPS_PROXY: 'http://d:4' }), { env: { HTTPS_PROXY: 'http://d:4/' }, ignored: ['https_proxy'] }, socks);
    }
    assert.deepEqual(proxyEnv({ https_proxy: 'socks5://h:1080x', HTTPS_PROXY: 'http://d:4' }), { env: {}, ignored: ['https_proxy'] },
        'characters after the port are cut off, as in HttpClient');
});

test('NO_PROXY as HttpClient matched it: a leading dot for the domain and below, ranges, else the same host; no port, no wildcard', () => {
    const list = bypassList(' .Sub.Test ,exact.test,, a.test:8080 ,*,*.star.test,10.0.0.0/8,fd00::1/8,192.168.1.7/40,[::1]');
    const hit = (host: string): boolean => bypassed(host, list);
    assert.deepEqual(['sub.test', 'x.sub.test', 'a.b.sub.test', 'exact.test', '10.20.30.40', '[fdab::1]', '[::1]'].filter((h) => !hit(h)), []);
    assert.deepEqual(['xsub.test', 'x.exact.test', 'a.test', 'other.test', 'x.star.test', 'star.test', '11.0.0.1', '[fe00::1]', '192.168.1.7']
        .filter(hit), [], 'an entry with a port, "*", "*.domain" and a prefix that is too long match nothing');
    assert.equal(bypassed('anything.test', bypassList(undefined)), false);
});

test('only an http proxy: http goes through it, https goes direct (fetch and the node:https hop), as with HttpClient', async (t) => {
    const p = await proxy(t);
    const lines = use(t, { HTTP_PROXY: p.url });
    assert.deepEqual([failed(await send('https://hooks.example.invalid/in')), failed(await send('https://hooks.example.invalid:6697/in'))], ['dns', 'dns']);
    assert.deepEqual(p.got, [], 'no https request went to the http proxy');
    assert.deepEqual([failed(await send('http://hooks.example.invalid/in')), failed(await send('http://hooks.example.invalid:6000/in'))],
        ['status 200', 'status 200']);
    assert.deepEqual(p.got, ['POST http://hooks.example.invalid/in', 'POST http://hooks.example.invalid:6000/in']);
    assert.deepEqual(lines, []);
});

test('https_proxy socks5 before a dead HTTPS_PROXY: https goes direct, not to the dead proxy; one warning', async (t) => {
    const p = await proxy(t);
    const dead = await freePort();
    const lines = use(t, { HTTP_PROXY: p.url, https_proxy: 'socks5://127.0.0.1:1', HTTPS_PROXY: `http://127.0.0.1:${dead}` });
    assert.deepEqual([failed(await send('https://ntfy.example.invalid/topic')), failed(await send('https://ntfy.example.invalid:6697/topic'))], ['dns', 'dns']);
    assert.deepEqual(p.got, []);
    assert.deepEqual(lines, [['warn', 'https_proxy']]);
});

test('NO_PROXY decides the same for fetch and for the node:http(s) hop: subdomains, host:port, "*" and ranges', async (t) => {
    const p = await proxy(t);
    const direct = await receiver(t);
    use(t, { HTTP_PROXY: p.url, HTTPS_PROXY: p.url, NO_PROXY: '.sub.example.invalid, a.example.invalid:8080,*,127.0.0.0/8' });
    for (const port of ['', ':6000']) {
        assert.equal(failed(await send(`http://x.sub.example.invalid${port}/in`)), 'dns', `a subdomain is direct${port}`);
        assert.equal(failed(await send(`http://sub.example.invalid${port}/in`)), 'dns', `the domain itself is direct${port}`);
        assert.equal(failed(await send(`http://a.example.invalid${port === '' ? ':8080' : port}/in`)), 'status 200', `host:port matches nothing${port}`);
        assert.equal(failed(await send(`http://other.example.invalid${port}/in`)), 'status 200', `"*" matches nothing${port}`);
        assert.equal(failed(await send(`https://x.sub.example.invalid${port === '' ? '' : ':6697'}/in`)), 'dns', `https to a subdomain is direct${port}`);
        assert.equal(failed(await send(`https://other.example.invalid${port === '' ? '' : ':6697'}/in`)), 'unreachable', `the proxy refused the tunnel${port}`);
    }
    assert.equal(failed(await send(`${direct.base}/in`)), 'status 200', 'a range');
    assert.deepEqual(p.got, ['POST http://a.example.invalid:8080/in', 'POST http://other.example.invalid/in', 'CONNECT other.example.invalid:443',
        'POST http://a.example.invalid:6000/in', 'POST http://other.example.invalid:6000/in', 'CONNECT other.example.invalid:6697']);
    assert.deepEqual(direct.got.map((g) => g.path), ['/in']);
});

test('without fetch\'s dispatcher of the proxy (a Node that keeps it elsewhere) the proxied hops go through node:http(s), not direct', async (t) => {
    const p = await proxy(t);
    const lines: string[][] = [];
    useProxy({ HTTP_PROXY: p.url, HTTPS_PROXY: p.url, NO_PROXY: '.direct.example.invalid' },
        (level, _msg, fields) => void lines.push([level, String(fields?.['error'])]), Symbol('no dispatcher here'));
    t.after(() => useProxy({}, () => {}));
    assert.deepEqual([failed(await send('http://hooks.example.invalid/in')), failed(await send('https://hooks.example.invalid/in')),
        failed(await send('http://x.direct.example.invalid/in'))], ['status 200', 'unreachable', 'dns']);
    assert.deepEqual(p.got, ['POST http://hooks.example.invalid/in', 'CONNECT hooks.example.invalid:443']);
    assert.deepEqual(lines, [['warn', 'ERR_PROXY_DISPATCHER']]);
});

test('the time limit holds while a proxy is asked for its tunnel: a silent proxy, a proxy that stops after its first line', async (t) => {
    for (const first of ['', 'HTTP/1.1 200 Connection established\r\n']) {
        const url = await stalled(t, first);
        useProxy({ HTTPS_PROXY: url }, () => {});
        for (const target of ['https://hooks.example.invalid/in', 'https://hooks.example.invalid:6697/in']) {
            const took = await timed(5_000, async () => assert.equal(failed(await send(target, 300)), 'timeout', `${JSON.stringify(first)} ${target}`));
            assert.ok(took.at(-1)! < 5_000, `${took.join(', ')} ms`); // ends at the time limit, with room for a loaded machine
        }
    }
    useProxy({}, () => {});
});

test('the proxy on this Node from the environment: a dead HTTPS_PROXY fails at once, HTTP_PROXY without a scheme carries http, NO_PROXY hosts are reached', async (t) => {
    const p = await receiver(t, [{ status: 202 }, { status: 203 }]);
    const direct = await receiver(t);
    const dead = await freePort();
    const script = `
        import { post } from ${JSON.stringify(new URL('../src/lib/outbound/http.ts', import.meta.url).href)};
        import { useProxy } from ${JSON.stringify(new URL('../src/lib/outbound/proxy.ts', import.meta.url).href)};
        const lines = [];
        useProxy(process.env, (level, msg, fields) => lines.push([level, fields.event, fields.variable]));
        const send = (url) => post({ url, headers: {}, body: 'x', timeoutMs: ${PATIENT_MS} }, 'any');
        const began = performance.now();
        const external = await send('https://ntfy.example.invalid/topic');
        const took = performance.now() - began;
        console.log(JSON.stringify({ external, took, blockedTls: await send('https://ntfy.example.invalid:6697/topic'), proxied: await send('http://hooks.example.invalid/in'),
            blocked: await send('http://hooks.example.invalid:6000/in'), local: await send(process.argv[1]), lines, env: Object.keys(process.env).filter((k) => /proxy/i.test(k)).sort() }));`;
    const env = { PATH: process.env['PATH'] ?? '', HTTPS_PROXY: `http://127.0.0.1:${dead}`, HTTP_PROXY: `127.0.0.1:${p.port}`, no_proxy: '127.0.0.1,localhost' };
    const { stdout } = await run(process.execPath, ['--use-system-ca', '--input-type=module', '-e', script, `${direct.base}/local`], { env });
    const out = JSON.parse(stdout) as { external: { error?: string }; blockedTls: { error?: string }; took: number; proxied: { status?: number };
        blocked: { status?: number }; local: { status?: number }; lines: unknown[]; env: string[] };
    for (const f of [out.external, out.blockedTls]) assert.ok(f.error !== undefined && ['refused', 'unreachable'].includes(f.error), JSON.stringify(f));
    assert.ok(out.took < PATIENT_MS / 2, `${out.took} ms`); // at once: not the time limit
    assert.deepEqual([out.proxied.status, out.blocked.status], [202, 203]);
    assert.deepEqual(p.got.map((g) => [g.method, g.path]), [['POST', 'http://hooks.example.invalid/in'], ['POST', 'http://hooks.example.invalid:6000/in']],
        'absolute form: the proxy carried both');
    assert.equal(out.local.status, 200);
    assert.deepEqual(direct.got.map((g) => g.path), ['/local']);
    assert.deepEqual(out.lines, []);
    assert.deepEqual(out.env, ['HTTPS_PROXY', 'HTTP_PROXY', 'NO_PROXY'], 'the variables replaced by what was read');
});
