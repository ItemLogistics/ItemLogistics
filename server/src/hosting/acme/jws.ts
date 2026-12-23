// What an ACME request is signed with (#65 step 12, PR 12e): RFC 8555, 6.2 (JWS with ES256, the flattened JSON form), RFC
// 7638 (the thumbprint of a key) and RFC 8555, 8.1 (the key authorization of a challenge).
import { createHash, createPublicKey, sign, type KeyObject } from 'node:crypto';

export const base64url = (data: Buffer | string): string => Buffer.from(data).toString('base64url');

type Jwk = Readonly<Record<string, unknown>>;

/** The members that count for the thumbprint, in the order of the alphabet. */
const MEMBERS: Readonly<Record<string, readonly string[]>> = { EC: ['crv', 'kty', 'x', 'y'], RSA: ['e', 'kty', 'n'] };

/** The public half of a key as a JSON Web Key with the members that must be there, and no other. */
export function publicJwk(key: KeyObject): Jwk {
    const jwk = (key.type === 'public' ? key : createPublicKey(key)).export({ format: 'jwk' }) as Jwk;
    const members = MEMBERS[String(jwk['kty'])];
    if (members === undefined) throw new Error(`a key of the kind ${String(jwk['kty'])} has no thumbprint here`);
    return Object.fromEntries(members.map((name) => [name, jwk[name]]));
}

export const thumbprint = (key: KeyObject): string => base64url(createHash('sha256').update(JSON.stringify(publicJwk(key))).digest());

/** The answer to a challenge: its token with the thumbprint of the account key. */
export const keyAuthorization = (token: string, accountKey: KeyObject): string => `${token}.${thumbprint(accountKey)}`;

export interface JwsHeader {
    readonly url: string;
    readonly nonce: string;
    /** The address of the account; null: the request carries the key itself */
    readonly kid: string | null;
}

/** The body of a request, signed with the P-256 key of the account; payload null: a POST that only reads. */
export function signedBody(key: KeyObject, { url, nonce, kid }: JwsHeader, payload: object | null): string {
    const head = base64url(JSON.stringify({ alg: 'ES256', ...(kid === null ? { jwk: publicJwk(key) } : { kid }), nonce, url }));
    const content = payload === null ? '' : base64url(JSON.stringify(payload));
    const signature = sign('sha256', Buffer.from(`${head}.${content}`), { key, dsaEncoding: 'ieee-p1363' });
    return JSON.stringify({ protected: head, payload: content, signature: base64url(signature) });
}
