// What the order of a certificate needs in DER (#65 step 12, PR 12e): the request for it (PKCS#10, RFC 2986), and the two
// certificates the server signs itself, the one that answers a TLS-ALPN-01 challenge (RFC 8737) and the one it serves until
// it has a real one. All of them are for one DNS name, with keys of P-256.
import { createHash, createPublicKey, generateKeyPairSync, sign, type KeyObject } from 'node:crypto';
import { bits, implicit, int, octets, oid, seq, set } from '../../tls/der.ts';
import { commonName, extension, newSerial, OID, signCertificate, spki, tbs } from '../../tls/x509.ts';

const EXTENSION_REQUEST = '1.2.840.113549.1.9.14';
const ACME_IDENTIFIER = '1.3.6.1.5.5.7.1.31';
/** ub-common-name of RFC 5280: a longer name stands in the subjectAltName only */
const UB_COMMON_NAME = 64;
const HOUR = 3_600_000;

export const newKey = (): KeyObject => generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey;

export interface OwnCertificate {
    readonly key: KeyObject;
    readonly cert: Buffer;
}

const subject = (domain: string): Buffer => (domain.length <= UB_COMMON_NAME ? commonName(domain) : seq());
/** RFC 5280, 4.2.1.6: without a subject the names have to be understood. */
const names = (domain: string): Buffer => extension(OID.subjectAltName, domain.length > UB_COMMON_NAME, seq(implicit(2, Buffer.from(domain, 'latin1'))));

export function certificateRequest(domain: string, key: KeyObject): Buffer {
    const info = seq(int(0), subject(domain), spki(key), implicit(0, seq(oid(EXTENSION_REQUEST), set(seq(names(domain)))), true));
    return seq(info, seq(oid(OID.ecdsaWithSHA256)), bits(sign('sha256', info, { key, dsaEncoding: 'der' })));
}

/** Valid from an hour ago, for clocks that are behind, until a day from now. */
function selfSigned(domain: string, now: number, more: Buffer): OwnCertificate {
    const key = newKey();
    const name = subject(domain);
    const content = tbs({
        serial: newSerial(), issuer: name, subject: name, notBefore: new Date(now - HOUR), notAfter: new Date(now + 24 * HOUR),
        spki: spki(createPublicKey(key)), extensions: [names(domain), more],
    });
    return { key, cert: signCertificate(content, key) };
}

export const temporaryCertificate = (domain: string, now = Date.now()): OwnCertificate =>
    selfSigned(domain, now, extension(OID.extKeyUsage, false, seq(oid(OID.serverAuth))));

/** The certificate whose critical extension carries the hash of the key authorization. */
export const challengeCertificate = (domain: string, authorization: string, now = Date.now()): OwnCertificate =>
    selfSigned(domain, now, extension(ACME_IDENTIFIER, true, octets(createHash('sha256').update(authorization).digest())));
