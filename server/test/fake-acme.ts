// A certificate authority for the tests of hosting/acme (RFC 8555), an https server on 127.0.0.1. It checks every signature,
// address and nonce, really connects back for both challenges (to the two ports it is given, whatever the name), reads the
// request for the certificate and signs one with the test CA of tls-helpers.ts. What it shall do wrong is set in `faults`.
import { createHash, createPublicKey, verify, X509Certificate, type JsonWebKeyInput, type KeyObject } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { request } from 'node:http';
import { createServer } from 'node:https';
import type { AddressInfo } from 'node:net';
import { connect } from 'node:tls';
import { thumbprint } from '../src/hosting/acme/jws.ts';
import { children, child, implicit, oidText, read, seq } from '../src/tls/der.ts';
import { ipAddress } from '../src/tls/names.ts';
import { commonName, extension, extensions, issuerOf, newSerial, OID, pem, serverTbs, signCertificate, spki, subjectAltNames, tbs } from '../src/tls/x509.ts';
import { makeCa, newKey, type TestCa } from './tls-helpers.ts';

export const DOMAIN = 'stock.example.lan';
const ERROR = 'urn:ietf:params:acme:error:';
const CHALLENGES = ['tls-alpn-01', 'http-01'];

export interface Faults {
    /** So many requests get badNonce, whatever their nonce */
    badNonces: number;
    /** These challenges fail */
    refuse: readonly string[];
    /** The order becomes invalid when it is finalized */
    orderInvalid: boolean;
    /** newOrder answers 429 */
    rateLimited: boolean;
    /** Every request is answered 503 without a body */
    down: boolean;
    /** Every request is taken and never answered */
    mute: boolean;
    /** These challenges are checked for ever */
    stuck: readonly string[];
    /** The certificate is for another key, or for another name */
    otherKey: boolean;
    otherName: boolean;
    /** The name was confirmed before: a new order needs no challenge */
    confirmed: boolean;
    /** So many questions find the order still at work after it was finalized */
    slow: number;
    /** Retry-After of every answer */
    retryAfter: string | null;
    /** The token of the challenges, in place of a good one */
    token: string | null;
    /** The address for new orders is an http one */
    plainHttp: boolean;
    /** A new contact address is refused */
    badContact: boolean;
}

interface Account { readonly url: string; readonly key: KeyObject; status: string; contact: readonly string[] }
interface Order { status: string; readonly domain: string; readonly token: string; authorization: string; tried: string | null; reason: string; cert: Buffer | null; polls: number }

export interface FakeAcme {
    readonly directory: string;
    /** Its own certificate, which the client has to trust */
    readonly root: string;
    readonly ca: TestCa;
    readonly faults: Faults;
    readonly accounts: Map<string, Account>;
    readonly orders: Order[];
    /** The path of each request, and "badNonce" and the like for each refusal */
    readonly seen: string[];
    /** The days of the certificates */
    days: number;
    close(): Promise<void>;
}

class Problem extends Error {
    readonly status: number;
    readonly type: string;
    constructor(status: number, type: string, detail: string) {
        super(detail);
        this.status = status;
        this.type = type;
    }
}

/** A certificate for 127.0.0.1 that signed itself; each has a name of its own, by which a client finds it among its roots. */
function ownCertificate(): { key: string; cert: string } {
    const { privateKey, publicKey } = newKey();
    const serial = newSerial(), name = commonName(`Test authority ${serial.toString('hex')}`);
    const der = signCertificate(tbs({
        serial, issuer: name, subject: name, notBefore: new Date(Date.now() - 86_400_000), notAfter: new Date(Date.now() + 86_400_000), spki: spki(publicKey),
        extensions: [extension(OID.subjectAltName, false, seq(implicit(7, ipAddress('127.0.0.1'))))],
    }), privateKey);
    return { key: privateKey.export({ type: 'pkcs8', format: 'pem' }) as string, cert: pem('CERTIFICATE', der) };
}

const json = (text: string): Record<string, unknown> => JSON.parse(text) as Record<string, unknown>;
const decoded = (part: unknown): string => Buffer.from(String(part), 'base64url').toString();

/** The answer to HTTP-01, as the authority asks for it on port 80. */
const askHttp = (port: number, domain: string, token: string): Promise<string> => new Promise((resolve, reject) => {
    request({ port, host: '127.0.0.1', path: `/.well-known/acme-challenge/${token}`, headers: { Host: domain } }, (answer) => {
        let text = '';
        answer.setEncoding('utf8').on('data', (s: string) => (text += s)).on('end', () => resolve(`${answer.statusCode} ${text}`));
    }).on('error', reject).end();
});

/** What a handshake for TLS-ALPN-01 shows (RFC 8737, 3): the protocol, and the certificate. */
const askTls = (port: number, domain: string): Promise<{ protocol: string; cert: X509Certificate }> => new Promise((resolve, reject) => {
    let done = false;
    const socket = connect({ port, host: '127.0.0.1', servername: domain, ALPNProtocols: ['acme-tls/1'], rejectUnauthorized: false }, () => {
        done = true;
        const got = { protocol: String(socket.alpnProtocol), cert: socket.getPeerX509Certificate()! };
        // Nothing is served over it
        socket.on('close', () => resolve(got)).resume().write(`GET /health HTTP/1.1\r\nHost: ${domain}\r\n\r\n`);
        socket.on('data', () => reject(new Error('an answer over the connection of a challenge')));
    });
    // After the handshake it may be a reset, as nobody reads the request
    socket.on('error', (error) => { if (!done) reject(error); });
});

/** ports: where the server under test listens, its plain port and its HTTPS port. */
export async function fakeAcme(ports: () => { http: number; https: number }, ca = makeCa()): Promise<FakeAcme> {
    const nonces = new Set<string>();
    const accounts = new Map<string, Account>(), orders: Order[] = [], seen: string[] = [];
    const faults: Faults = {
        badNonces: 0, refuse: [], orderInvalid: false, rateLimited: false, down: false, mute: false, stuck: [], otherKey: false, otherName: false,
        confirmed: false, slow: 1, retryAfter: null, token: null, plainHttp: false, badContact: false,
    };
    const own = ownCertificate();
    let base = '', count = 0;

    async function check(order: Order, type: string, account: Account): Promise<void> {
        order.tried = type;
        const wanted = `${order.token}.${thumbprint(account.key)}`;
        let good = false;
        try {
            if (type === 'http-01') good = await askHttp(ports().http, order.domain, order.token) === `200 ${wanted}`;
            else {
                const { protocol, cert } = await askTls(ports().https, order.domain);
                const acme = extensions(cert.raw).get('1.3.6.1.5.5.7.1.31');
                good = protocol === 'acme-tls/1' && cert.verify(cert.publicKey) && subjectAltNames(cert.raw).dns.join() === order.domain && acme?.critical === true
                    && read(acme.value).content.equals(createHash('sha256').update(wanted).digest());
            }
        } catch (error) {
            order.reason = String(error);
        }
        if (faults.stuck.includes(type)) return;
        if (good && !faults.refuse.includes(type)) {
            order.authorization = 'valid';
            order.status = 'ready';
        } else {
            order.authorization = order.status = 'invalid';
            order.reason ||= `wrong answer of http://${order.domain}/.well-known/acme-challenge/${order.token}`;
        }
    }

    function issue(order: Order, csr: Buffer): void {
        const [info, , signature] = children(read(csr));
        const [, , publicInfo, attributes] = children(info!);
        const publicKey = createPublicKey({ key: publicInfo!.bytes, format: 'der', type: 'spki' });
        if (!verify('sha256', info!.bytes, publicKey, signature!.content.subarray(1))) throw new Problem(400, 'badCSR', 'the signature is wrong');
        const asked = child(attributes!, 0);
        const names = child(child(child(child(asked, 1), 0), 0), 1);
        if (oidText(child(asked, 0)) !== '1.2.840.113549.1.9.14' || children(read(names.content)).map((n) => n.content.toString()).join() !== order.domain)
            throw new Problem(400, 'badCSR', 'the names are not those of the order');
        const plan = serverTbs({
            issuer: issuerOf(ca.cert), publicKey: faults.otherKey ? newKey().publicKey : publicKey, dns: [faults.otherName ? `other.${order.domain}` : order.domain], ips: [], days: api.days, now: new Date(), serial: newSerial(),
        });
        order.cert = signCertificate(plan.tbs, ca.key);
        // It takes a moment: the next question finds it done
        order.status = 'processing';
    }

    function show(order: Order): object {
        const at = `${base}/order/${orders.indexOf(order)}`;
        if (order.status === 'processing' && order.polls++ >= faults.slow) order.status = 'valid';
        return { status: order.status, authorizations: [`${at}/authz`], finalize: `${at}/finalize`, ...(order.status === 'valid' && { certificate: `${at}/cert` }) };
    }

    /** Checks the envelope; what was sent, and by whom. */
    function open(path: string, text: string): { header: Record<string, unknown>; key: KeyObject; account: Account | undefined; payload: string } {
        const body = json(text), header = json(decoded(body['protected']));
        if (header['alg'] !== 'ES256' || header['url'] !== base + path) throw new Problem(400, 'malformed', 'wrong header');
        if (!nonces.delete(String(header['nonce'])) || faults.badNonces > 0) {
            faults.badNonces--;
            throw new Problem(400, 'badNonce', 'the nonce is not known');
        }
        const byKey = header['jwk'] !== undefined;
        if (byKey === (header['kid'] !== undefined) || byKey !== (path === '/new-account')) throw new Problem(400, 'malformed', 'jwk or kid');
        const account = [...accounts.values()].find(({ url }) => url === header['kid']);
        if (!byKey && account?.status !== 'valid') throw new Problem(403, 'unauthorized', 'the account is not valid');
        const key = byKey ? createPublicKey({ key: header['jwk'], format: 'jwk' } as JsonWebKeyInput) : account!.key;
        if (!verify('sha256', Buffer.from(`${String(body['protected'])}.${String(body['payload'])}`), { key, dsaEncoding: 'ieee-p1363' }, Buffer.from(String(body['signature']), 'base64url')))
            throw new Problem(400, 'malformed', 'the signature is wrong');
        return { header, key, account, payload: decoded(body['payload']) };
    }

    function answer(path: string, text: string): { status?: number; location?: string; body: object | string } {
        const { key, account, payload } = open(path, text);
        if (path === '/new-account') {
            const known = accounts.get(thumbprint(key)), wish = json(payload);
            if (known !== undefined) return { location: known.url, body: { status: known.status, contact: known.contact } };
            if (wish['onlyReturnExisting'] === true) throw new Problem(400, 'accountDoesNotExist', 'no such account');
            if (wish['termsOfServiceAgreed'] !== true) throw new Problem(403, 'userActionRequired', 'the terms');
            const contact = wish['contact'] as string[];
            const made = { url: `${base}/account/${41 + ++count}`, key, status: 'valid', contact };
            accounts.set(thumbprint(key), made);
            return { status: 201, location: made.url, body: { status: 'valid', contact } };
        }
        if (path.startsWith('/account/')) {
            if (faults.badContact) throw new Problem(400, 'invalidContact', 'no such address');
            account!.contact = json(payload)['contact'] as string[];
            return { body: { status: 'valid', contact: account!.contact } };
        }
        if (path === '/new-order') {
            if (faults.rateLimited) throw new Problem(429, 'rateLimited', 'too many certificates');
            const domain = (json(payload)['identifiers'] as { value: string }[])[0]!.value;
            const [status, authorization] = faults.confirmed ? ['ready', 'valid'] : ['pending', 'pending'];
            const order: Order = { status, domain, token: faults.token ?? `token-${++count}_x`, authorization, tried: null, reason: '', cert: null, polls: 0 };
            orders.push(order);
            return { status: 201, location: `${base}/order/${orders.length - 1}`, body: show(order) };
        }
        const [, , number, part, type] = path.split('/');
        const order = orders[Number(number)]!;
        if (part === undefined) return { body: show(order) };
        if (part === 'authz') {
            const error = { type: `${ERROR}unauthorized`, detail: order.reason };
            return { body: { status: order.authorization, challenges: CHALLENGES.map((name) => ({
                type: name, url: `${base}/order/${number}/challenge/${name}`, token: order.token, ...(order.authorization === 'invalid' && name === order.tried && { error }),
            })) } };
        }
        if (part === 'challenge') {
            if (payload !== '{}') throw new Problem(400, 'malformed', 'an empty object starts the check');
            void check(order, type!, account!);
            return { body: {} };
        }
        if (part === 'finalize') {
            if (order.status !== 'ready') throw new Problem(403, 'orderNotReady', order.status);
            if (faults.orderInvalid) order.status = 'invalid';
            else issue(order, Buffer.from(String(json(payload)['csr']), 'base64url'));
            return { body: show(order) };
        }
        return { body: pem('CERTIFICATE', order.cert!) + pem('CERTIFICATE', ca.cert) };
    }

    async function serve(req: IncomingMessage, res: ServerResponse): Promise<void> {
        const path = req.url!;
        seen.push(path);
        if (faults.mute) return;
        if (faults.down) return void res.writeHead(503).end();
        let text = '';
        try {
            for await (const part of req.setEncoding('utf8')) text += part as string;
        } catch {
            // The client went away in the middle of it
            return;
        }
        const nonce = `nonce-${++count}`;
        nonces.add(nonce);
        res.setHeader('Replay-Nonce', nonce);
        if (faults.retryAfter !== null) res.setHeader('Retry-After', faults.retryAfter);
        if (path === '/dir') return void res.end(JSON.stringify({ newNonce: `${base}/new-nonce`, newAccount: `${base}/new-account`, newOrder: `${faults.plainHttp ? base.replace('https', 'http') : base}/new-order` }));
        if (path === '/new-nonce') return void res.end();
        try {
            if (req.method !== 'POST' || req.headers['content-type'] !== 'application/jose+json' || !/^ItemLogistics\/./.test(req.headers['user-agent'] ?? ''))
                throw new Problem(400, 'malformed', 'headers');
            const { status = 200, location, body } = answer(path, text);
            res.writeHead(status, location === undefined ? {} : { Location: location }).end(typeof body === 'string' ? body : JSON.stringify(body));
        } catch (error) {
            const { status, type } = error instanceof Problem ? error : { status: 500, type: 'serverInternal' };
            seen.push(type);
            res.writeHead(status, { 'Content-Type': 'application/problem+json' }).end(JSON.stringify({ type: ERROR + type, detail: (error as Error).message }));
        }
    }

    const server = createServer(own, (req, res) => void serve(req, res));
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    base = `https://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const api: FakeAcme = {
        directory: `${base}/dir`, root: own.cert, ca, faults, accounts, orders, seen, days: 90,
        close: () => new Promise((resolve) => {
            server.close(() => resolve());
            server.closeAllConnections();
        }),
    };
    return api;
}
