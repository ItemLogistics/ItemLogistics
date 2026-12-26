// The HTTPS port and port 80 (hosting/listen.ts, hosting/redirects.ts): what is served over TLS, the swap of the
// certificate, the end of open connections, a port that is taken, and `start` with the settings of the database.
import assert from 'node:assert/strict';
import { execFile, spawnSync } from 'node:child_process';
import { X509Certificate } from 'node:crypto';
import { subscribe, unsubscribe } from 'node:diagnostics_channel';
import { once } from 'node:events';
import { copyFileSync, writeFileSync } from 'node:fs';
import type { Server } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { connect, createServer, type AddressInfo } from 'node:net';
import { join } from 'node:path';
import { test } from 'node:test';
import { connect as connectTls, type ConnectionOptions, type SecureContextOptions, type TLSSocket } from 'node:tls';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { createFront, type Front } from '../src/front/pipeline.ts';
import { openListeners, type Listeners } from '../src/hosting/listen.ts';
import { redirectToHttps } from '../src/hosting/redirects.ts';
import { pkcs12 } from '../src/tls/pkcs12.ts';
import { pem, serialOf } from '../src/tls/x509.ts';
import { fileOf } from './any-db.ts';
import { tempFolder } from './db-helpers.ts';
import { KEY, openSteps, raw } from './front-helpers.ts';
import { freePort, START_MS } from './helpers.ts';
import { rows, until } from './notify-helpers.ts';
import { texts } from './pages-helpers.ts';
import { DOMAIN } from './fake-acme.ts';
import { OLD_FILES, OLD_PASSWORD } from './pfx-old-forms.ts';
import { signinDb, write } from './signin-helpers.ts';
import { issue, makeCa, type TestLeaf } from './tls-helpers.ts';

type Test = { after(fn: () => Promise<void> | void): void };
const NAME = 'inventar.example.lan';
const ca = makeCa();
const CA = pem('CERTIFICATE', ca.cert);
const pfxOf = (leaf: TestLeaf): SecureContextOptions => ({ pfx: pkcs12({ key: leaf.key, cert: leaf.cert, chain: [ca.cert] }) });
const first = issue(ca);
const serial = (leaf: TestLeaf): string => serialOf(leaf.cert);

interface Open { readonly listeners: Listeners; readonly http: number; readonly https: number; readonly from80: number }

async function open(t: Test, front: Front, certificate = pfxOf(first)): Promise<Open> {
    const from80 = await freePort();
    const listeners = await openListeners(front, { httpPort: 0, tls: { port: 0, certificate, redirectPort: from80 }, addresses: ['127.0.0.1'] }, () => {});
    t.after(async () => {
        const closed = listeners.close();
        listeners.closeAllConnections();
        await closed;
    });
    return { listeners, http: listeners.httpPort, https: listeners.httpsPort!, from80 };
}

/** The pipeline with the redirect alone, behind it the address the app would see. */
const pipeline = (httpsPort: number, from: number): Front => createFront({
    info: { version: 'test', proxy: { enabled: false, redirectToTls: false }, httpPort: 0, supervised: false },
    sessions: null, db: null, texts, log: () => {}, proxy: { enabled: false, redirectToTls: false, trusted: [] }, commit: '', app: () => new Response(), key: KEY,
}, openSteps({ portRedirect: redirectToHttps(httpsPort, from), statics: ({ address }) => new Response(`${address.scheme} ${address.host} ${address.remote}`) }));

function tls(t: Test, port: number, own: ConnectionOptions = {}): Promise<TLSSocket> {
    return new Promise((resolve, reject) => {
        const socket = connectTls({ port, host: '127.0.0.1', servername: NAME, ca: CA, ...own }, () => resolve(socket));
        socket.on('error', reject);
        t.after(() => void socket.destroy());
    });
}

async function get(t: Test, port: number, own: ConnectionOptions = {}): Promise<{ answer: string; alpn: string | false | null }> {
    const socket = await tls(t, port, own);
    const { alpnProtocol: alpn } = socket;
    socket.setEncoding('latin1').write(`GET /x HTTP/1.1\r\nHost: ${NAME}:8443\r\nConnection: close\r\n\r\n`);
    let answer = '';
    for await (const text of socket) answer += text as string;
    return { answer, alpn };
}

test('HTTPS: the scheme and the address reach the front, HTTP/1.1 whatever is offered, the chain is sent, TLS 1.2 and 1.3 only', async (t) => {
    const { https } = await open(t, pipeline(8443, 1));
    for (const [ALPNProtocols, alpn] of [[undefined, false], [['http/1.1'], 'http/1.1'], [['h2', 'http/1.1'], 'http/1.1']] as const) {
        const got = await get(t, https, ALPNProtocols === undefined ? {} : { ALPNProtocols: [...ALPNProtocols] });
        assert.match(got.answer, new RegExp(`^HTTP/1\\.1 200 [^]*https ${NAME}:8443 127\\.0\\.0\\.1`));
        assert.equal(got.alpn, alpn);
    }
    const socket = await tls(t, https);
    assert.ok(socket.getPeerCertificate(true).issuerCertificate.raw.equals(ca.cert));
    for (const version of ['TLSv1.2', 'TLSv1.3'] as const) assert.equal((await tls(t, https, { minVersion: version, maxVersion: version })).getProtocol(), version);
    await assert.rejects(tls(t, https, { minVersion: 'TLSv1', maxVersion: 'TLSv1.1', ciphers: 'DEFAULT@SECLEVEL=0' }));
    // Without TLS on this port: the connection ends without an answer
    assert.doesNotMatch(await raw(https, `GET / HTTP/1.1\r\nHost: ${NAME}\r\n\r\n`), /HTTP\/1\.1 200/);
});

test('the limits of the HTTPS server are those of the plain one', async (t) => {
    const { https } = await open(t, () => new Response('here'));
    let server: Server | undefined;
    const seen = (message: unknown): void => {
        const from = message as { request: { socket: { localPort?: number } }; server: Server };
        if (from.request.socket.localPort === https) server = from.server;
    };
    subscribe('http.server.request.start', seen);
    t.after(() => void unsubscribe('http.server.request.start', seen));
    await get(t, https);
    assert.ok(server !== undefined);
    assert.deepEqual([server.headersTimeout, server.requestTimeout, server.keepAliveTimeout], [30_000, 14_400_000, 130_000]);
});

test('port 80 leads to the HTTPS port; the plain port, the challenges and the certificate for the devices stay', async (t) => {
    const from80 = await freePort(), httpPort = await freePort();
    for (const [port, suffix] of [[443, ''], [8443, ':8443']] as const) {
        const front = pipeline(port, from80);
        const listeners = await openListeners(front, { httpPort, tls: { port: 0, certificate: pfxOf(first), redirectPort: from80 }, addresses: ['127.0.0.1'] }, () => {});
        try {
            const ask = async (target: string, host = 'stock.example:80', at = from80, method = 'GET'): Promise<string> => {
                const answer = await raw(at, `${method} ${target} HTTP/1.1\r\nHost: ${host}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
                return /^HTTP\/1\.1 302 /.test(answer) ? /\r\nlocation: (.*)\r\n/i.exec(answer)![1]! : answer.slice(-60);
            };
            assert.equal(await ask('/x%20y/%C3%A4?a=b%20c'), `https://stock.example${suffix}/x%20y/%C3%A4?a=b%20c`);
            assert.equal(await ask('/', '[::1]:80'), `https://[::1]${suffix}/`);
            assert.equal(await ask('/', '[::1]'), `https://[::1]${suffix}/`);
            assert.equal(await ask('/health', 'stock.example'), `https://stock.example${suffix}/health`);
            assert.equal(await ask('/Auth/Login', 'stock.example', from80, 'POST'), `https://stock.example${suffix}/Auth/Login`);
            assert.equal(await ask('/.well-known/acme-challengex'), `https://stock.example${suffix}/.well-known/acme-challengex`);
            for (const target of ['/.well-known/acme-challenge/x', '/.WELL-known/acme-challenge']) assert.match(await ask(target), /http stock\.example:80 127\.0\.0\.1/);
            for (const target of ['/ca.crt', '/ca.pem', '/CA.CRT', '/ca%2Ecrt', '/ca.crt?a=1', '/ca-new.crt']) assert.match(await ask(target), /http stock\.example:80 127\.0\.0\.1/, target);
            for (const target of ['/ca.crtx', '/ca.crt/x', '/ca.crt/', '/x/ca.crt', '/ca.key', '/ca-crt', '/ca', '/ca-new.pem', '/ca-new', '/ca.crt-new.crt']) assert.equal(await ask(target), `https://stock.example${suffix}${target}`);
            assert.match(await ask('/x', 'stock.example', httpPort), /http stock\.example 127\.0\.0\.1/);
        } finally {
            const closed = listeners.close();
            listeners.closeAllConnections();
            await closed;
        }
    }
});

test('a client that resets its connection right after a request: the address is still known', async (t) => {
    let served = (_: string): void => {};
    // The first answer does not ask for the address, so only the server itself can have kept it
    const { https } = await open(t, (_, { incoming }) => {
        if (incoming.headers['x-last'] !== undefined) served(String(incoming.socket.remoteAddress));
        return new Response('here');
    });
    for (let i = 0; i < 5; i++) {
        const plain = connect(https, '127.0.0.1');
        const secure = connectTls({ socket: plain, servername: NAME, ca: CA });
        for (const socket of [plain, secure]) socket.on('error', () => {});
        await once(secure, 'secureConnect');
        secure.write(`GET / HTTP/1.1\r\nHost: ${NAME}\r\n\r\n`);
        await once(secure, 'data');
        const address = new Promise<string>((resolve) => (served = resolve));
        secure.write(`GET / HTTP/1.1\r\nHost: ${NAME}\r\nX-Last: 1\r\n\r\n`, () => plain.resetAndDestroy());
        assert.equal(await address, '127.0.0.1');
    }
});

test('another certificate without a restart: a download over the old connection goes on', async (t) => {
    let more = (): void => {};
    const { listeners, https } = await open(t, () => new Response(new ReadableStream({
        start: (c) => {
            c.enqueue(Buffer.from('first,'));
            more = () => { c.enqueue(Buffer.from('second')); c.close(); };
        },
    })));
    const got: string[] = [];
    const done = new Promise<void>((resolve, reject) => httpsRequest({ port: https, host: '127.0.0.1', servername: NAME, ca: CA, agent: false }, (answer) => {
        answer.setEncoding('utf8').on('data', (s: string) => void got.push(s)).on('end', resolve).on('error', reject);
    }).on('error', reject).end());
    await until(() => got.length > 0);
    assert.deepEqual(got, ['first,']);
    const second = issue(ca);
    listeners.swapCertificate(pfxOf(second));
    const socket = await tls(t, https);
    assert.equal(socket.getPeerCertificate().serialNumber.toLowerCase(), serial(second));
    assert.notEqual(serial(first), serial(second));
    await assert.rejects(tls(t, https, { minVersion: 'TLSv1', maxVersion: 'TLSv1.1', ciphers: 'DEFAULT@SECLEVEL=0' }));
    more();
    await done;
    assert.equal(got.join(''), 'first,second');
});

test('a client that never ends its handshake is cut: with the others at a stop, by itself after 10 s', async (t) => {
    const { listeners, https } = await open(t, () => new Response('here'));
    const mute = (port: number): Promise<{ closed: Promise<number> }> => new Promise((resolve) => {
        const from = performance.now();
        const socket = connect(port, '127.0.0.1', () => resolve({ closed }));
        const closed = new Promise<number>((done) => socket.on('error', () => {}).on('close', () => done(performance.now() - from)).resume());
    });
    const took = await (await mute(https)).closed;
    assert.ok(took > 9_000 && took < 60_000, `${took} ms`);
    await listeners.close();
    // The stop cuts it before its own 10 s are over; a machine that stands still spoils one try
    const cut: number[] = [];
    while (cut.length < 5 && !cut.some((ms) => ms < 9_000)) {
        const next = await open(t, () => new Response('here'));
        const { closed } = await mute(next.https);
        // Its connection has to be known to the server
        await get(t, next.https);
        const ended = next.listeners.close();
        next.listeners.closeAllConnections();
        await ended;
        cut.push(await closed);
    }
    assert.ok(cut.at(-1)! < 9_000, `${cut.join(', ')} ms`);
});

test('a port that is taken closes the others again, and one port cannot be both', async (t) => {
    const holder = createServer();
    await new Promise<void>((resolve) => holder.listen(0, '127.0.0.1', resolve));
    t.after(() => void holder.close());
    const taken = (holder.address() as AddressInfo).port;
    const [httpPort, other] = [await freePort(), await freePort()];
    const start = (port: number, redirectPort: number): Promise<Listeners> =>
        openListeners(() => new Response(), { httpPort, tls: { port, certificate: pfxOf(first), redirectPort }, addresses: ['127.0.0.1'] }, () => {});
    await assert.rejects(start(taken, other), new RegExp(`^Error: port ${taken} is taken by another program$`));
    await assert.rejects(start(other, taken), new RegExp(`^Error: port ${taken} is taken by another program$`));
    await assert.rejects(start(httpPort, other), new RegExp(`^Error: port ${httpPort} is set for HTTPS, but plain HTTP needs it$`));
    // None is left open: all of them can be opened now
    const listeners = await start(other, 0);
    await listeners.close();
});

// `start` opens the ports 5050, 80 and 443, so it runs in a network of its own (https-start-child.ts). A CI container has
// one already and allows no other; there it runs as it is.
const CHILD = fileURLToPath(new URL('./https-start-child.ts', import.meta.url));
const NAMESPACE = ['-rn', 'sh', '-c', 'ip link set lo up && exec "$@"', 'sh'];
const NO_NETWORK = 'needs user and network namespaces (unshare -rn) with ip, or a CI container';
const START: readonly [string, string[]] | null = spawnSync('unshare', [...NAMESPACE, 'true'], { stdio: 'ignore' }).status === 0
    ? ['unshare', [...NAMESPACE, process.execPath, CHILD]] : process.env['CI'] && process.getuid?.() === 0 ? [process.execPath, [CHILD]] : null;
const setTo = (db: string, settings: Record<string, string>): void => {
    for (const [key, value] of Object.entries(settings))
        write(db, ['DELETE FROM AppSettings WHERE Key = ?', key], ['INSERT INTO AppSettings (Key, Value, UpdatedAt) VALUES (?, ?, ?)', key, value, '2026-01-01 00:00:00']);
};

test('start: HTTPS by the settings of the database; without a usable certificate, or behind a proxy, the plain port alone', async (t) => {
    if (START === null) return t.skip(NO_NETWORK);
    const [program, args] = START;
    // What the audit history says of the certificate, after each run
    let audited: string[][] = [];
    const run = async (settings: Record<string, string>, env: Record<string, string> = {}) => {
        const data = tempFolder(t), db = join(data, 'inventory.db');
        copyFileSync(fileOf(signinDb(t)), db);
        setTo(db, { 'https.enabled': 'true', ...settings });
        writeFileSync(join(data, 'https.pfx'), OLD_FILES.rc2);
        const { stdout } = await promisify(execFile)(program, args, {
            env: { ...process.env, ITEMLOGISTICS_DATA: data, ITEMLOGISTICS_LOG_DIR: tempFolder(t), ITEMLOGISTICS_NODE_OUTBOUND: 'loopback', ...env }, timeout: START_MS,
        });
        assert.ok(!stdout.includes(OLD_PASSWORD) && !stdout.includes('Another-Test-Only'), stdout);
        audited = rows(db, "SELECT Data FROM AuditValues WHERE EntryId IN (SELECT Id FROM AuditEntries WHERE Action = 'CertificateChanged')")
            .map((row) => (JSON.parse(String(row['Data'])) as { values: { change: string; names: string[] } }).values).map(({ change, names }) => [change, ...names]);
        return JSON.parse(stdout) as { plain: string; from80: string; tls: string; certificates: number; said: string[]; code: number };
    };
    const password = { 'https.cert.password': OLD_PASSWORD };
    const off = { plain: '200 Healthy', from80: 'closed', tls: 'closed', certificates: 0, code: 0 };
    // The authority of the file made it: nothing is missing, so nothing is said
    assert.deepEqual(await run(password), { plain: '200 Healthy', from80: '302 https://127.0.0.1/health', tls: '200 Healthy', certificates: 2, said: [], code: 0 });
    assert.deepEqual(await run({ 'https.cert.password': 'Another-Test-Only-2!' }), { ...off, said: ['error the certificate file cannot be loaded: HTTPS is off: the password does not fit'] });
    // Without the consent to order certificates the file is served
    assert.equal((await run({ ...password, 'https.mode': 'letsencrypt', 'https.domain': DOMAIN })).certificates, 2);
    const ordered = { ...password, 'https.mode': 'letsencrypt', 'https.domain': DOMAIN, 'https.letsencrypt.tos': 'true' };
    // The authority of the test connects back on the ports 443 and 80; nothing but the certificate changed for the others
    const said = ['info no stored certificate yet, serving one of its own until a real one is there', 'info looking after the certificate', 'info ordering a certificate',
        'info a new certificate is served', 'info certificate saved'].map((line) => line.replace('info ', "info Let's Encrypt: "));
    assert.deepEqual(await run({ ...ordered, 'module.audit.enabled': 'true' }, { FAKE_ACME: 'http-01' }),
        { plain: '200 Healthy', from80: '302 https://127.0.0.1/health', tls: '200 Healthy', certificates: 2, said, code: 0, challenge: '404', tried: ['tls-alpn-01', 'http-01'] });
    assert.deepEqual(audited, [['saved', DOMAIN]]);
    assert.deepEqual(await run(ordered, { ITEMLOGISTICS_PROXY_PORT: '5050' }), { ...off, said: [] });
    assert.deepEqual(await run(password, { ITEMLOGISTICS_PROXY_PORT: '5050' }), { ...off, said: [] });
});

test('start: the certificate for the devices over the ports 80, 5050 and 443 with the own authority, not with Let\'s Encrypt, and again after the way back', async (t) => {
    if (START === null) return t.skip(NO_NETWORK);
    const [program, args] = START;
    const data = tempFolder(t), db = join(data, 'inventory.db');
    copyFileSync(fileOf(signinDb(t)), db);
    writeFileSync(join(data, 'https.pfx'), pkcs12({ key: first.key, cert: first.cert, chain: [ca.cert] }));
    writeFileSync(join(data, 'ca.crt'), ca.cert);
    const run = async (settings: Record<string, string>, env: Record<string, string> = {}): Promise<string[]> => {
        setTo(db, settings);
        const { stdout } = await promisify(execFile)(program, args, {
            env: { ...process.env, ITEMLOGISTICS_DATA: data, ITEMLOGISTICS_LOG_DIR: tempFolder(t), ITEMLOGISTICS_NODE_OUTBOUND: 'loopback', CA_FILES: '1', ...env }, timeout: START_MS,
        });
        return (JSON.parse(stdout) as { files: string[] }).files;
    };
    const der = `200 application/x-x509-ca-cert ${ca.cert.toString('base64')}`;
    const elsewhere = ['302 https://127.0.0.1/ca.crtx', '302 https://127.0.0.1/ca.crt/x'];
    const text = `200 application/x-pem-file ${Buffer.from(new X509Certificate(ca.cert).toString()).toString('base64')}`;
    const answers = [der, der, text, ...elsewhere, der, text];
    assert.deepEqual(await run({ 'https.enabled': 'true', 'https.mode': 'manual' }), answers);
    assert.deepEqual(await run({ 'https.mode': 'letsencrypt', 'https.domain': DOMAIN, 'https.letsencrypt.tos': 'true' }, { FAKE_ACME: 'http-01' }), ['404', '404', '404', ...elsewhere, '404', '404']);
    assert.deepEqual(await run({ 'https.mode': 'manual' }), answers);
});
