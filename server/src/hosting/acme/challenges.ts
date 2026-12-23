// The open challenges of Let's Encrypt (#65 step 12, PR 12e): how the certificate authority finds out that the name leads to
// this server. There are some only while an order runs.
//   HTTP-01      GET /.well-known/acme-challenge/{token}, on port 80: the answer of that token
//   TLS-ALPN-01  a handshake on the HTTPS port that asks for the protocol "acme-tls/1": a certificate made for it (RFC 8737)
import { createSecureContext, type SecureContext, type TlsOptions, type TLSSocket } from 'node:tls';
import { pem } from '../../tls/x509.ts';
import type { OwnCertificate } from './csr.ts';

const ACME_TLS = 'acme-tls/1';
const PATH = /^\/\.well-known\/acme-challenge(?:\/(.*))?$/i;

let answering = false;
const answers = new Map<string, string>();
const certificates = new Map<string, SecureContext>();

/** Whether this server orders certificates: only then the addresses of the challenges are its own. */
export function answerChallenges(on: boolean): void {
    answering = on;
}

/** Opens a HTTP-01 challenge; what comes back ends it. */
export function openHttpChallenge(token: string, authorization: string): () => void {
    answers.set(token, authorization);
    return () => void answers.delete(token);
}

/** Opens a TLS-ALPN-01 challenge for a name in small letters; what comes back ends it. */
export function openTlsChallenge(domain: string, { key, cert }: OwnCertificate): () => void {
    certificates.set(domain, createSecureContext({ key: key.export({ type: 'pkcs8', format: 'pem' }), cert: pem('CERTIFICATE', cert) }));
    return () => void certificates.delete(domain);
}

/** The answer to a request for a challenge, 404 for one that is not open; null: another address. Asked before every other step. */
export function challengeAnswer(method: string, path: string): Response | null {
    const asked = answering ? PATH.exec(path) : null;
    if (asked === null) return null;
    const answer = method === 'GET' ? answers.get(asked[1] ?? '') : undefined;
    if (answer === undefined) return new Response(null, { status: 404, headers: { 'Content-Length': '0' } });
    return new Response(answer, { headers: { 'Content-Type': 'application/octet-stream' } });
}

/**
 * Chooses the protocol of a handshake on the HTTPS port, and with it the certificate: the one of the challenge only for a
 * client that asks for it by protocol and name. undefined ends the handshake: none of the client's protocols is spoken here.
 */
export function chooseProtocol(this: TLSSocket, { servername, protocols }: Parameters<NonNullable<TlsOptions['ALPNCallback']>>[0]): string | undefined {
    const challenge = protocols.includes(ACME_TLS) ? certificates.get((servername || '').toLowerCase()) : undefined;
    if (challenge !== undefined) {
        this.setKeyCert(challenge);
        return ACME_TLS;
    }
    return protocols.includes('http/1.1') ? 'http/1.1' : undefined;
}

/** The handshake is all the authority wants: such a connection is closed as soon as it is done, and true says to serve nothing over it. */
export function endChallenge(socket: TLSSocket): boolean {
    const mine = socket.alpnProtocol === ACME_TLS;
    if (mine) socket.destroySoon();
    return mine;
}
