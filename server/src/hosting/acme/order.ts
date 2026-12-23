// The way to a certificate at the certificate authority (#65 step 12, PR 12e; RFC 8555, 7): the account, and the order with
// its challenge. The challenge on the HTTPS port (TLS-ALPN-01) has the first turn; when it fails the whole order is lost, so
// the one on port 80 (HTTP-01) gets a new order.
import { X509Certificate } from 'node:crypto';
import { errorText } from '../../log.ts';
import type { Log } from '../../signin/store.ts';
import { AcmeError, problem, textOf, type Account, type AcmeClient, type Answer, type Json } from './client.ts';
import { openHttpChallenge, openTlsChallenge } from './challenges.ts';
import { certificateRequest, challengeCertificate, newKey } from './csr.ts';
import { chainOf, type AcmeCertificate } from './files.ts';
import { keyAuthorization } from './jws.ts';

const POLLS = 60;
const PEM = /-----BEGIN CERTIFICATE-----[^-]+-----END CERTIFICATE-----/g;

export interface OrderOptions {
    readonly client: AcmeClient;
    readonly account: Account;
    /** In small letters */
    readonly domain: string;
    readonly log: Log;
    /** Between two questions how far it is, in ms */
    readonly poll: number;
    /** Waits; rejects when the server stops */
    readonly pause: (ms: number) => Promise<void>;
}

/** The order or the check of the name ended without a certificate, and it would end so again. */
export class Refused extends Error {}
class Late extends Error {}
class TlsChallengeFailed extends Error {}

export interface AccountState {
    readonly account: Account;
    readonly status: string;
    readonly contact: readonly string[];
}

const strings = (value: unknown): string[] => (Array.isArray(value) ? value.filter((v) => typeof v === 'string') : []);

function accountOf(key: Account['key'], answer: Answer): AccountState {
    if (answer.location === null) throw new Error('the certificate authority gave no address of the account');
    const json = answer.json();
    return { account: { key, url: answer.location }, status: textOf(json, 'status') || 'valid', contact: strings(json['contact']) };
}

/** The account of this key; rejects with an AcmeError whose accountGone is set when there is none. */
export async function findAccount(client: AcmeClient, key: Account['key']): Promise<AccountState> {
    return accountOf(key, await client.post((await client.directory()).newAccount, { key, url: null }, { onlyReturnExisting: true }));
}

export async function makeAccount(client: AcmeClient, key: Account['key'], contact: readonly string[]): Promise<AccountState> {
    return accountOf(key, await client.post((await client.directory()).newAccount, { key, url: null }, { contact, termsOfServiceAgreed: true }));
}

type Challenge = { readonly url: string; readonly token: string };

function challengeOf(authorization: Json, type: string): Challenge | null {
    const all = Array.isArray(authorization['challenges']) ? authorization['challenges'] as Json[] : [];
    const found = all.find((one) => textOf(one, 'type') === type);
    if (found === undefined) return null;
    const token = textOf(found, 'token');
    // RFC 8555, 8.3: nothing but the letters of base64url
    if (!/^[\w-]+$/.test(token)) throw new Error('the certificate authority gave a token that is none');
    return { url: textOf(found, 'url'), token };
}

/** Why the name was not confirmed, without the token, which the authority may quote. */
const reasons = (authorization: Json, token: string): string => (Array.isArray(authorization['challenges']) ? authorization['challenges'] as Json[] : [])
    .flatMap((one) => (typeof one['error'] === 'object' && one['error'] !== null ? [problem(0, one['error'] as Json)] : []))
    .map(({ type, detail }) => `${type}: ${detail}`.replaceAll(token, '<token>')).join('; ');

async function confirm(o: OrderOptions, authorization: string, { url, token }: Challenge, type: string): Promise<void> {
    const { client, account, domain, log, poll, pause } = o;
    log('info', "Let's Encrypt: confirming the name", { domain, challenge: type });
    await client.post(url, account, {});
    for (let i = 0; i < POLLS; i++) {
        const now = (await client.post(authorization, account, null)).json();
        const status = textOf(now, 'status');
        if (status === 'valid') return;
        if (status !== 'pending') throw new Refused(`${domain} was not confirmed with ${type} (${status}): ${reasons(now, token)}`);
        await pause(poll);
    }
    throw new Late(`${domain} was not confirmed with ${type} in time`);
}

/** Proves that the name leads here, with one of the two challenges; what was opened for it is closed again in every case. */
async function authorize(o: OrderOptions, url: string, overTls: boolean): Promise<void> {
    const authorization = (await o.client.post(url, o.account, null)).json();
    if (textOf(authorization, 'status') === 'valid') return;
    const tls = overTls ? challengeOf(authorization, 'tls-alpn-01') : null;
    if (tls !== null) {
        const close = openTlsChallenge(o.domain, challengeCertificate(o.domain, keyAuthorization(tls.token, o.account.key)));
        try {
            return await confirm(o, url, tls, 'TLS-ALPN-01');
        } catch (error) {
            throw error instanceof Refused || error instanceof Late ? new TlsChallengeFailed(error.message) : error;
        } finally {
            close();
        }
    }
    const http = challengeOf(authorization, 'http-01');
    if (http === null) throw new Refused('the certificate authority offers neither TLS-ALPN-01 nor HTTP-01');
    const close = openHttpChallenge(http.token, keyAuthorization(http.token, o.account.key));
    try {
        await confirm(o, url, http, 'HTTP-01');
    } finally {
        close();
    }
}

/** Waits while the authority works on the order; it has to end with this status. */
async function settled({ client, account, domain, poll, pause }: OrderOptions, url: string, first: Answer, wanted: 'ready' | 'valid'): Promise<Json> {
    let answer = first;
    for (let i = 0; i < POLLS; i++) {
        const order = answer.json(), status = textOf(order, 'status');
        if (status === wanted) return order;
        if (status !== 'pending' && status !== 'processing' && status !== 'ready') {
            const error = typeof order['error'] === 'object' && order['error'] !== null ? `: ${problem(0, order['error'] as Json).detail}` : '';
            throw new Refused(`the order for ${domain} is ${status}${error}`);
        }
        await pause(answer.retryAfter === null ? poll : Math.min(Math.max(answer.retryAfter, 1), 10) * 1_000);
        answer = await client.post(url, account, null);
    }
    throw new Late(`the order for ${domain} was not done in time`);
}

/** The certificate of an answer with its chain; it has to be one for this key and this name. */
function received(text: string, key: AcmeCertificate['key'], domain: string): AcmeCertificate {
    const [cert, ...others] = (text.match(PEM) ?? []).map((one) => new X509Certificate(one));
    if (cert === undefined || !cert.checkPrivateKey(key) || cert.checkHost(domain) === undefined)
        throw new Error(`the certificate authority sent no certificate for ${domain} and the key of this server`);
    return { key, cert, issuers: chainOf(cert, others) };
}

async function orderOnce(o: OrderOptions, overTls: boolean): Promise<AcmeCertificate> {
    const { client, account, domain } = o;
    const made = await client.post((await client.directory()).newOrder, account, { identifiers: [{ type: 'dns', value: domain }] });
    const url = made.location;
    if (url === null) throw new Error('the certificate authority gave no address of the order');
    for (const authorization of strings(made.json()['authorizations'])) await authorize(o, authorization, overTls);
    const ready = await settled(o, url, await client.post(url, account, null), 'ready');
    const key = newKey();
    const csr = certificateRequest(domain, key).toString('base64url');
    const done = await settled(o, url, await client.post(textOf(ready, 'finalize'), account, { csr }), 'valid');
    const chain = await client.post(textOf(done, 'certificate'), account, null, 'application/pem-certificate-chain');
    return received(chain.body.toString('latin1'), key, domain);
}

export async function orderCertificate(o: OrderOptions): Promise<AcmeCertificate> {
    try {
        return await orderOnce(o, true);
    } catch (error) {
        if (!(error instanceof TlsChallengeFailed)) throw error;
        o.log('info', "Let's Encrypt: the check on port 443 did not confirm the name, trying port 80", { domain: o.domain, error: errorText(error) });
        return orderOnce(o, false);
    }
}

/** Trying again soon would not help: the authority said no. */
export const wasRefused = (error: unknown): boolean => error instanceof Refused || (error instanceof AcmeError && error.refused);
