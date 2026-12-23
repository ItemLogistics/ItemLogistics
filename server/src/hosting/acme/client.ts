// The requests to a certificate authority (#65 step 12, PR 12e; RFC 8555, 6 and 7): its directory, the nonces, the signed
// POSTs and the errors it answers with. One request at a time, each through the proxy of the environment (lib/outbound) and
// over https only, also to the addresses the authority names. Its own certificate is checked as usual.
import type { KeyObject } from 'node:crypto';
import { allowed, errorCode, hop, type Hop, type Outbound } from '../../lib/outbound/http.ts';
import { signedBody } from './jws.ts';

const REQUEST_MS = 30_000;
const MAX_BYTES = 1_048_576;
const JOSE = 'application/jose+json';

const ERROR = 'urn:ietf:params:acme:error:';
const BAD_NONCE = `${ERROR}badNonce`;
/** The authority does not know the key of the account, or does not take it any more. */
const ACCOUNT_GONE: readonly string[] = [`${ERROR}accountDoesNotExist`, `${ERROR}unauthorized`];

/** The authority said no: its problem document (RFC 7807). type and detail are its own words. */
export class AcmeError extends Error {
    readonly type: string;
    readonly status: number;
    readonly detail: string;
    constructor(status: number, type: string, detail: string) {
        super(`${detail || 'no reason given'} (${status}${type === '' ? '' : ` ${type.replace(ERROR, '')}`})`);
        this.type = type;
        this.status = status;
        this.detail = detail;
    }

    /** Asking again soon would not help, and counts against the limits of Let's Encrypt. */
    get refused(): boolean {
        return this.status >= 400 && this.status < 500 && this.type !== BAD_NONCE;
    }

    get accountGone(): boolean {
        return ACCOUNT_GONE.includes(this.type);
    }
}

export interface Account {
    readonly key: KeyObject;
    /** The address of the account at the authority; null: not known yet */
    readonly url: string | null;
}

export type Json = Readonly<Record<string, unknown>>;

export interface Answer {
    readonly body: Buffer;
    readonly location: string | null;
    /** In seconds; null: none, or a date */
    readonly retryAfter: number | null;
    /** The body as a JSON object; throws when it is none. */
    json(): Json;
}

export interface Directory {
    readonly newNonce: string;
    readonly newAccount: string;
    readonly newOrder: string;
}

export interface AcmeClient {
    directory(): Promise<Directory>;
    /** A signed POST; payload null only reads. Rejects with an AcmeError for every answer but 2xx. */
    post(url: string, account: Account, payload: object | null, accept?: string): Promise<Answer>;
}

export interface ClientOptions {
    readonly directory: URL;
    readonly version: string;
    readonly outbound: Outbound;
    /** Ends the requests when the server stops */
    readonly signal: AbortSignal;
}

function object(text: string): Json | null {
    try {
        const value = JSON.parse(text) as unknown;
        return typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Json : null;
    } catch {
        return null;
    }
}

export const textOf = (json: Json, name: string): string => (typeof json[name] === 'string' ? json[name] as string : '');

/** The problem document of an answer or of a failed challenge as an error. */
export function problem(status: number, json: Json | null): AcmeError {
    return new AcmeError(status, textOf(json ?? {}, 'type').slice(0, 200), textOf(json ?? {}, 'detail').slice(0, 1_000));
}

export function acmeClient({ directory: start, version, outbound, signal }: ClientOptions): AcmeClient {
    let known: Directory | null = null;
    let nonce: string | null = null;

    async function send(address: string, method: string, headers: Record<string, string> = {}, body?: string): Promise<{ hop: Hop; body: Buffer }> {
        const url = URL.parse(address);
        if (url?.protocol !== 'https:') throw new Error('the certificate authority named an address that is no https URL');
        if (!allowed(url, outbound)) throw new Error(`${url.host} is not on this computer (test)`);
        const limit = AbortSignal.any([signal, AbortSignal.timeout(REQUEST_MS)]);
        try {
            const answer = await hop(url, { method, headers: { 'User-Agent': `ItemLogistics/${version}`, ...headers }, body, signal: limit });
            nonce = answer.header('replay-nonce') ?? nonce;
            const bytes = await answer.bytes(MAX_BYTES);
            if (bytes === null) throw new Error(`the answer of ${url.host} is too large`);
            return { hop: answer, body: Buffer.from(bytes) };
        } catch (error) {
            signal.throwIfAborted();
            const code = errorCode(error);
            // Only the kind of a network error: its text could name a proxy with its password
            throw code === 'error' ? error : new Error(`${url.host} cannot be reached: ${code}`);
        }
    }

    const good = ({ status }: Hop): boolean => status >= 200 && status < 300;

    async function directory(): Promise<Directory> {
        if (known !== null) return known;
        const { hop: answer, body } = await send(start.href, 'GET');
        const json = object(body.toString());
        if (!good(answer)) throw problem(answer.status, json);
        const [newNonce, newAccount, newOrder] = ['newNonce', 'newAccount', 'newOrder'].map((name) => textOf(json ?? {}, name)) as [string, string, string];
        if (newNonce === '' || newAccount === '' || newOrder === '') throw new Error(`${start.host} did not answer with an ACME directory`);
        return known = { newNonce, newAccount, newOrder };
    }

    /** Each one is used once: the one of the last answer, else a new one. */
    async function takeNonce(): Promise<string> {
        if (nonce === null) await send((await directory()).newNonce, 'HEAD');
        const taken = nonce;
        nonce = null;
        if (taken === null) throw new Error('the certificate authority gave no nonce');
        return taken;
    }

    async function post(url: string, { key, url: kid }: Account, payload: object | null, accept?: string): Promise<Answer> {
        for (let again = true; ; again = false) {
            const headers = { 'Content-Type': JOSE, ...(accept === undefined ? {} : { Accept: accept }) };
            const { hop: answer, body } = await send(url, 'POST', headers, signedBody(key, { url, nonce: await takeNonce(), kid }, payload));
            if (good(answer)) {
                const after = answer.header('retry-after') ?? '';
                return {
                    body, location: answer.header('location'), retryAfter: /^\d{1,9}$/.test(after) ? Number(after) : null,
                    json: () => {
                        const json = object(body.toString());
                        if (json === null) throw new Error('the certificate authority answered with no JSON object');
                        return json;
                    },
                };
            }
            const error = problem(answer.status, object(body.toString()));
            // It gave the next one with this answer
            if (error.type !== BAD_NONCE || !again) throw error;
        }
    }
    return { directory, post };
}
