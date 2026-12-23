// The fake upstream of phase L (#65 step 7c): the lookups of the server answered from fixture files, so that what the
// server does with a source that answers is recorded without leaving the machine. It is an HTTP proxy on 127.0.0.1
// that the app gets as HTTPS_PROXY (app.sh, APP_HTTPS_PROXY): it accepts CONNECT only for the four hosts of the lookups
// (UPSTREAM_HOSTS), ends TLS there with a certificate of a test CA that the app trusts through SSL_CERT_FILE
// (APP_CA_FILE, for that process only, with an empty SSL_CERT_DIR so the system CAs are left out), and answers each request from fixtures/lookups/index.json by host, path and
// query. A request without a fixture gets 404 with an empty JSON object; a CONNECT to any other host is closed at once.
// Every request is logged (host, path, query, User-Agent); phase L keeps that log in its records (upstream, a sorted
// list, lib/writes.mjs).
//
// The CA and the certificate are made by openssl at the start of phase L (makeCa), in a folder of the run that run.sh
// removes at its end. The key and the CA exist only for that run and its throwaway data; they are no secret.
import { createServer as createHttpServer } from 'node:http';
import { createServer as createNetServer } from 'node:net';
import { TLSSocket, createSecureContext } from 'node:tls';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { steadyClock } from './steady-clock.mjs';

export const UPSTREAM_HOSTS = ['openlibrary.org', 'api.upcitemdb.com', 'world.openfoodfacts.org', 'pubchem.ncbi.nlm.nih.gov'];

const FIXTURES = new URL('../fixtures/lookups/', import.meta.url);

// makeCa(dir, hosts): a test CA and a certificate for the hosts (the four of the lookups) signed by it, in dir (made if missing): ca.pem (what the
// app trusts), host.pem and host.key (what the proxy serves). Returns their paths.
export function makeCa(dir, hosts = UPSTREAM_HOSTS) {
    mkdirSync(dir, { recursive: true });
    const at = name => join(dir, name);
    const openssl = (...args) => execFileSync('openssl', args, { cwd: dir, stdio: ['ignore', 'ignore', 'pipe'] });
    openssl('req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', at('ca.key'), '-out', at('ca.pem'), '-days', '2',
        '-subj', '/CN=Contract Test CA', '-addext', 'basicConstraints=critical,CA:TRUE', '-addext', 'keyUsage=critical,keyCertSign,cRLSign');
    openssl('req', '-newkey', 'rsa:2048', '-nodes', '-keyout', at('host.key'), '-out', at('host.csr'), '-subj', '/CN=contract-upstream');
    writeFileSync(at('host.ext'), [
        'basicConstraints=CA:FALSE', 'keyUsage=critical,digitalSignature,keyEncipherment', 'extendedKeyUsage=serverAuth',
        `subjectAltName=${hosts.map(h => `DNS:${h}`).join(',')}`, '',
    ].join('\n'));
    openssl('x509', '-req', '-in', at('host.csr'), '-CA', at('ca.pem'), '-CAkey', at('ca.key'), '-CAcreateserial',
        '-out', at('host.pem'), '-days', '2', '-sha256', '-extfile', at('host.ext'));
    return { ca: at('ca.pem'), cert: at('host.pem'), key: at('host.key') };
}

// The fixtures: "<host> <path>?<query>" -> { status, file } (a file of fixtures/lookups/, sent as JSON).
export function readFixtures() {
    const index = JSON.parse(readFileSync(new URL('index.json', FIXTURES), 'utf8'));
    for (const [target, { status, file }] of Object.entries(index)) {
        if (!UPSTREAM_HOSTS.includes(target.split(' ')[0])) throw new Error(`fixtures/lookups/index.json: ${target}: not a lookup host`);
        if (!Number.isInteger(status) || !existsSync(new URL(file, FIXTURES))) throw new Error(`fixtures/lookups/index.json: ${target}`);
    }
    return index;
}

// startUpstream({ cert, key, port, hang }): { port, take(), dropped(), close() } with the proxy listening on
// 127.0.0.1:port (0: any free port). take() returns the requests logged since the last take ({ host, path, query,
// userAgent } each, in arrival order) and forgets them. hang lists targets ("<host> <path>?<query>", as in index.json)
// that are logged but never answered, a source that hangs (tests/e2e/t-lookup.mjs); dropped() returns { at, steady } for
// each of them that the app gave up so far, and forgets them: at is when the app closed the connection
// (performance.now()), steady the milliseconds from its arrival until then in which the computer worked
// (steady-clock.mjs); close() ends the rest.
export async function startUpstream({ cert, key, port = 0, hang = [] }) {
    const fixtures = readFixtures();
    const log = [];
    const gaveUp = [];
    const clock = hang.length ? await steadyClock() : null;
    const context = createSecureContext({ cert: readFileSync(cert), key: readFileSync(key) });
    const sockets = new Set();
    const web = createHttpServer((req, res) => {
        const host = req.socket.upstreamHost;
        const url = new URL(req.url, `https://${host}`);
        log.push({ host, path: url.pathname, query: url.search, userAgent: req.headers['user-agent'] ?? null });
        if (hang.includes(`${host} ${url.pathname}${url.search}`)) {
            const took = clock.watch();
            req.socket.once('close', () => gaveUp.push({ at: performance.now(), steady: Math.round(took().steady) }));
            return;
        }
        const hit = fixtures[`${host} ${url.pathname}${url.search}`];
        const body = hit ? readFileSync(new URL(hit.file, FIXTURES)) : Buffer.from('{}');
        req.resume();
        res.writeHead(hit?.status ?? 404, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': body.length }).end(body);
    });
    const proxy = createNetServer(socket => {
        sockets.add(socket);
        socket.on('close', () => sockets.delete(socket));
        socket.on('error', () => socket.destroy());
        let head = '';
        const onData = chunk => {
            head += chunk.toString('latin1');
            const end = head.indexOf('\r\n\r\n');
            if (end < 0) {
                if (head.length > 8192) socket.destroy();
                return;
            }
            socket.off('data', onData);
            const [method, target] = head.slice(0, head.indexOf('\r\n')).split(' ');
            const [host, hostPort] = (target ?? '').split(':');
            if (method !== 'CONNECT' || hostPort !== '443' || !UPSTREAM_HOSTS.includes(host)) {
                socket.destroy();
                return;
            }
            socket.write('HTTP/1.1 200 Connection established\r\n\r\n');
            const tls = new TLSSocket(socket, { isServer: true, secureContext: context });
            tls.upstreamHost = host;
            tls.on('error', () => socket.destroy());
            web.emit('connection', tls);
        };
        socket.on('data', onData);
    });
    await new Promise((resolve, reject) => {
        proxy.once('error', reject);
        proxy.listen(port, '127.0.0.1', resolve);
    });
    const bound = proxy.address().port;
    return {
        port: bound,
        take: () => log.splice(0),
        dropped: () => gaveUp.splice(0),
        close: () => new Promise(resolve => {
            for (const s of sockets) s.destroy();
            web.close();
            proxy.close(resolve);
        }),
    };
}

// phaseUpstream(env): the fake upstream of a phase L run, on the port the app was started with (UPSTREAM_PORT), with
// the certificate of UPSTREAM_DIR (made by `node lib/upstream.mjs ca <dir>`), see run.sh.
export function phaseUpstream(env = process.env) {
    const { UPSTREAM_PORT: port, UPSTREAM_DIR: dir } = env;
    if (!/^\d+$/.test(port ?? '') || !dir) throw new Error('phase L needs UPSTREAM_PORT and UPSTREAM_DIR (tests/contract/run.sh)');
    return startUpstream({ cert: join(dir, 'host.pem'), key: join(dir, 'host.key'), port: Number(port) });
}

// recordUpstream(requests): what a record keeps of the requests a case made the server send: each as it came, sorted
// by host, path, query and User-Agent (the order of parallel calls is no behaviour); a request made twice stays twice.
export function recordUpstream(requests) {
    const key = r => [r.host, r.path, r.query, r.userAgent ?? ''].join('\n');
    return requests.map(({ host, path, query, userAgent }) => ({ host, path, query, userAgent }))
        .sort((a, b) => (key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0));
}

// node lib/upstream.mjs ca <dir>: makes the CA and the certificate (run.sh, before the app starts for phase L). The
// paths are compared resolved, so a checkout behind a symlink or with a space in its path runs it too.
const isMain = () => {
    try {
        return !!process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
    } catch {
        return false;
    }
};
if (isMain()) {
    if (process.argv[2] !== 'ca' || !process.argv[3]) {
        console.error('usage: node lib/upstream.mjs ca <dir>');
        process.exit(2);
    }
    const made = makeCa(process.argv[3]);
    for (const file of Object.values(made)) if (!existsSync(file)) throw new Error(`lib/upstream.mjs ca: ${file} was not made`);
    console.log(`test CA for phase L: ${made.ca}`);
}
