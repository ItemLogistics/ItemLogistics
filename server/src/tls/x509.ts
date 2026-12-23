// The two certificate templates of the local CA (docs/offline-updates.md, section 7.2; docs/https-local-ca.md), as
// X.509 v3 in DER, signed with ECDSA P-256 and SHA-256 by node:crypto. The exact profiles are listed in
// docs/https-local-ca.md; server/test/tls-*.test.ts checks every field with node:crypto and, where present, openssl.
import { createHash, createPublicKey, randomBytes, sign, type KeyObject } from 'node:crypto';
import { bits, bool, child, children, explicit, implicit, int, octets, oid, oidText, read, seq, set, time, utf8, type Node } from './der.ts';
import { dnsName, dnsPermitted, inRange, ipText, NameRefused, PRIVATE_RANGES, rangeText, type IpRange } from './names.ts';

export const OID = {
    ecdsaWithSHA256: '1.2.840.10045.4.3.2',
    commonName: '2.5.4.3',
    subjectKeyIdentifier: '2.5.29.14',
    keyUsage: '2.5.29.15',
    subjectAltName: '2.5.29.17',
    basicConstraints: '2.5.29.19',
    nameConstraints: '2.5.29.30',
    authorityKeyIdentifier: '2.5.29.35',
    extKeyUsage: '2.5.29.37',
    serverAuth: '1.3.6.1.5.5.7.3.1',
} as const;

const DAY = 86_400_000;
/** ub-common-name of RFC 5280. */
const UB_COMMON_NAME = 64;
/** The subject of a server certificate whose DNS names are all too long for it, or that has addresses only. */
export const SERVER_LABEL = 'ItemLogistics server';
export const CA_YEARS = 10;
export const SERVER_DAYS = { min: 30, max: 825, default: 397 } as const;

const signatureAlgorithm = (): Buffer => seq(oid(OID.ecdsaWithSHA256));
export const commonName = (cn: string): Buffer => seq(set(seq(oid(OID.commonName), utf8(cn))));
export const extension = (id: string, critical: boolean, value: Buffer): Buffer =>
    seq(oid(id), ...(critical ? [bool(true)] : []), octets(value));

/** Whole seconds: certificate times carry no fractions. */
const seconds = (date: Date): Date => new Date(Math.floor(date.getTime() / 1000) * 1000);

function checkP256(key: KeyObject): void {
    if (key.asymmetricKeyType !== 'ec' || key.asymmetricKeyDetails?.namedCurve !== 'prime256v1') {
        throw new Error('the local CA uses ECDSA P-256 keys only');
    }
}

/** The SubjectPublicKeyInfo of a P-256 key (either half), as node:crypto encodes it. */
export function spki(key: KeyObject): Buffer {
    checkP256(key);
    return (key.type === 'public' ? key : createPublicKey(key)).export({ type: 'spki', format: 'der' });
}

/** The key identifier of RFC 5280 4.2.1.2, method 1: SHA-1 of the subjectPublicKey bits. */
export function keyIdentifier(publicKeyInfo: Buffer): Buffer {
    const key = child(read(publicKeyInfo), 1, 0x03).content.subarray(1);
    return createHash('sha1').update(key).digest();
}

/** A random serial of exactly 16 bytes, positive (top bit clear) and without a leading zero byte. */
export function newSerial(): Buffer {
    const serial = randomBytes(16);
    serial[0] = (serial[0]! & 0x3f) | 0x40;
    return serial;
}

/** The fields of a certificate; the two validity times are cut to whole seconds. */
export interface Fields {
    readonly serial: Buffer;
    readonly issuer: Buffer;
    readonly subject: Buffer;
    readonly notBefore: Date;
    readonly notAfter: Date;
    readonly spki: Buffer;
    readonly extensions: readonly Buffer[];
}

export const tbs = (o: Fields): Buffer =>
    seq(explicit(0, int(2)), int(o.serial), signatureAlgorithm(), o.issuer, seq(time(o.notBefore), time(o.notAfter)),
        o.subject, o.spki, explicit(3, seq(...o.extensions)));

/** The certificate: the TBS part, the algorithm and the DER ECDSA signature of node:crypto. */
export function signCertificate(tbsDer: Buffer, privateKey: KeyObject): Buffer {
    checkP256(privateKey);
    const signature = sign('sha256', tbsDer, { key: privateKey, dsaEncoding: 'der' });
    return seq(tbsDer, signatureAlgorithm(), bits(signature));
}

/** A site name: 1 to 30 of letters, digits, space, ".", "_" and "-", starting and ending with no space. */
export const SITE = /^[A-Za-z0-9](?:[A-Za-z0-9 ._-]{0,28}[A-Za-z0-9._-])?$/;

export interface CaOptions {
    /** The CA's key, either half (the TBS part needs the public one only). */
    readonly key: KeyObject;
    readonly site: string;
    readonly now: Date;
    /** Permitted DNS names: the site's domain suffixes and the server's short names. */
    readonly domains: readonly string[];
    /** Whether the name constraints are marked critical (the default; D11 waits for the device test). */
    readonly critical: boolean;
    readonly serial: Buffer;
}

/** The subject of the CA: "ItemLogistics local CA <site> <YYYY-MM-DD>". */
export const caName = (site: string, now: Date): string => `ItemLogistics local CA ${site} ${now.toISOString().slice(0, 10)}`;

export function caValidity(now: Date): { notBefore: Date; notAfter: Date } {
    const start = seconds(now);
    const notAfter = new Date(start);
    notAfter.setUTCFullYear(notAfter.getUTCFullYear() + CA_YEARS);
    return { notBefore: new Date(start.getTime() - DAY), notAfter };
}

/** The TBS part of the CA certificate (deterministic for a given key, time and serial: the self test's vector). */
export function caTbs(o: CaOptions): Buffer {
    if (!SITE.test(o.site)) throw new NameRefused(`site ${JSON.stringify(o.site)}: 1 to 30 of A-Z, a-z, 0-9, space, ".", "_" and "-"`);
    const domains = [...new Set(o.domains.map(dnsName))];
    if (domains.length === 0) throw new NameRefused('the CA needs at least one domain suffix or short name');
    const name = commonName(caName(o.site, o.now));
    const publicKey = spki(o.key);
    const { notBefore, notAfter } = caValidity(o.now);
    const permitted = [
        ...domains.map((d) => seq(implicit(2, Buffer.from(d, 'latin1')))),
        ...PRIVATE_RANGES.map((r) => seq(implicit(7, Buffer.concat([r.address, r.mask])))),
    ];
    return tbs({
        serial: o.serial, issuer: name, subject: name, notBefore, notAfter, spki: publicKey,
        extensions: [
            extension(OID.basicConstraints, true, seq(bool(true), int(0))),
            // keyCertSign (bit 5) and cRLSign (bit 6): 0000 0110, the last bit unused.
            extension(OID.keyUsage, true, bits(Buffer.from([0x06]), 1)),
            extension(OID.subjectKeyIdentifier, false, octets(keyIdentifier(publicKey))),
            extension(OID.nameConstraints, o.critical, seq(implicit(0, Buffer.concat(permitted), true))),
        ],
    });
}

/** The CA certificate; o.key must be the private half. */
export const caCertificate = (o: CaOptions): Buffer => signCertificate(caTbs(o), o.key);

/** What a server certificate needs from its CA, read from the CA certificate itself. */
export interface Issuer {
    readonly subject: Buffer;
    readonly keyId: Buffer;
    readonly notBefore: Date;
    readonly notAfter: Date;
    readonly dns: readonly string[];
    readonly ranges: readonly IpRange[];
}

function readTime(node: Node): Date {
    const text = node.content.toString('latin1');
    const m = node.tag === 0x17 ? text.match(/^(\d{2})(\d{10})Z$/) : node.tag === 0x18 ? text.match(/^(\d{4})(\d{10})Z$/) : null;
    if (!m) throw new Error('DER: not a certificate time');
    const year = node.tag === 0x17 ? (Number(m[1]) < 50 ? 2000 : 1900) + Number(m[1]) : Number(m[1]);
    const r = m[2]!;
    const at = (i: number) => Number(r.slice(i, i + 2));
    return new Date(Date.UTC(year, at(0) - 1, at(2), at(4), at(6), at(8)));
}

/** The validity of a certificate. */
export function validity(cert: Buffer): { notBefore: Date; notAfter: Date } {
    const times = children(children(child(read(cert), 0, 0x30))[4]!);
    return { notBefore: readTime(times[0]!), notAfter: readTime(times[1]!) };
}

/** The extensions of a certificate by object identifier: critical flag and the value's bytes. */
export function extensions(cert: Buffer): Map<string, { critical: boolean; value: Buffer }> {
    const fields = children(child(read(cert), 0, 0x30));
    const map = new Map<string, { critical: boolean; value: Buffer }>();
    const block = fields.find((f) => f.tag === 0xa3);
    for (const ext of block ? children(child(block, 0, 0x30)) : []) {
        const parts = children(ext);
        const critical = parts.length === 3 && parts[1]!.tag === 0x01 && parts[1]!.content[0] === 0xff;
        map.set(oidText(parts[0]!), { critical, value: parts[parts.length - 1]!.content });
    }
    return map;
}

/** Subject, validity, key identifier and name constraints of a CA certificate made by caCertificate. */
export function issuerOf(caCert: Buffer): Issuer {
    const fields = children(child(read(caCert), 0, 0x30));
    const ext = extensions(caCert);
    const ski = ext.get(OID.subjectKeyIdentifier);
    const nc = ext.get(OID.nameConstraints);
    if (!ski || !nc) throw new Error('the CA certificate lacks its key identifier or name constraints');
    const dns: string[] = [];
    const ranges: IpRange[] = [];
    for (const subtree of children(child(read(nc.value), 0, 0xa0))) {
        const name = child(subtree, 0);
        if (name.tag === 0x82) dns.push(name.content.toString('latin1'));
        else if (name.tag === 0x87) {
            const half = name.content.length / 2;
            ranges.push({ address: name.content.subarray(0, half), mask: name.content.subarray(half) });
        }
    }
    return { subject: fields[5]!.bytes, keyId: read(ski.value).content, ...validity(caCert), dns, ranges };
}

/** The DNS names and addresses of a certificate's subjectAltName, as text. */
export function subjectAltNames(cert: Buffer): { dns: string[]; ips: string[] } {
    const san = extensions(cert).get(OID.subjectAltName);
    const out = { dns: [] as string[], ips: [] as string[] };
    for (const name of san ? children(read(san.value)) : []) {
        if (name.tag === 0x82) out.dns.push(name.content.toString('latin1'));
        else if (name.tag === 0x87) out.ips.push(ipText(name.content));
    }
    return out;
}

/** The serial number of a certificate, as lower-case hex without a sign byte. */
export function serialOf(cert: Buffer): string {
    const serial = children(child(read(cert), 0, 0x30))[1]!.content;
    return (serial[0] === 0 && serial.length > 1 ? serial.subarray(1) : serial).toString('hex');
}

export interface ServerOptions {
    readonly issuer: Issuer;
    readonly publicKey: KeyObject;
    readonly dns: readonly string[];
    readonly ips: readonly Buffer[];
    readonly days: number;
    readonly now: Date;
    readonly serial: Buffer;
}

export interface ServerPlan {
    readonly tbs: Buffer;
    readonly notBefore: Date;
    readonly notAfter: Date;
    /** The CA ends before the days asked for: the certificate ends with it. */
    readonly clipped: boolean;
}

/** Checks the names against the CA's constraints and builds the TBS part of a server certificate. */
export function serverTbs(o: ServerOptions): ServerPlan {
    if (!Number.isInteger(o.days) || o.days < SERVER_DAYS.min || o.days > SERVER_DAYS.max) {
        throw new NameRefused(`--days ${o.days}: a server certificate lasts ${SERVER_DAYS.min} to ${SERVER_DAYS.max} days `
            + '(Apple devices refuse longer ones)');
    }
    const dns = [...new Set(o.dns.map(dnsName))];
    const ips = o.ips.filter((ip, i) => o.ips.findIndex((other) => other.equals(ip)) === i);
    if (dns.length + ips.length === 0) throw new NameRefused('a server certificate needs at least one DNS name or address');
    for (const name of dns) {
        if (!dnsPermitted(name, o.issuer.dns)) {
            throw new NameRefused(`${name} lies outside the CA's names (${o.issuer.dns.join(', ')}); clients would refuse it`);
        }
    }
    for (const ip of ips) {
        if (!o.issuer.ranges.some((r) => inRange(ip, r))) {
            throw new NameRefused(`${ipText(ip)} lies outside the CA's ranges (${o.issuer.ranges.map(rangeText).join(', ')})`);
        }
    }
    // RFC 5280's upper bound for a common name is 64 characters: the first DNS name that fits, else a fixed label. Never
    // an address: without a DNS name in the SAN, OpenSSL 3 checks a CN that looks like a host name against the CA's DNS
    // constraints, and "10.1.2.3" is in none of them; a label with a space is no host name, so it is not checked.
    const cn = dns.find((d) => d.length <= UB_COMMON_NAME) ?? SERVER_LABEL;
    const notBefore = new Date(seconds(o.now).getTime() - DAY);
    // The validity counts both ends (RFC 5280), so `days` days in all, as Apple's 825-day cap measures it.
    let notAfter = new Date(notBefore.getTime() + o.days * DAY - 1000);
    const clipped = notAfter > o.issuer.notAfter;
    if (clipped) notAfter = o.issuer.notAfter;
    if (notAfter <= new Date(seconds(o.now))) throw new NameRefused('the CA has expired; it cannot issue any more');
    const publicKey = spki(o.publicKey);
    const san = [...dns.map((d) => implicit(2, Buffer.from(d, 'latin1'))), ...ips.map((ip) => implicit(7, ip))];
    const der = tbs({
        serial: o.serial, issuer: o.issuer.subject, subject: commonName(cn), notBefore, notAfter, spki: publicKey,
        extensions: [
            extension(OID.basicConstraints, true, seq()),
            // digitalSignature (bit 0): 1000 0000, seven bits unused.
            extension(OID.keyUsage, true, bits(Buffer.from([0x80]), 7)),
            extension(OID.extKeyUsage, false, seq(oid(OID.serverAuth))),
            extension(OID.subjectAltName, false, seq(...san)),
            extension(OID.subjectKeyIdentifier, false, octets(keyIdentifier(publicKey))),
            extension(OID.authorityKeyIdentifier, false, seq(implicit(0, o.issuer.keyId))),
        ],
    });
    return { tbs: der, notBefore, notAfter, clipped };
}

export const pem = (label: string, der: Buffer): string =>
    `-----BEGIN ${label}-----\n${der.toString('base64').replace(/.{1,64}/g, '$&\n')}-----END ${label}-----\n`;

/** The SHA-256 fingerprint as devices show it: upper-case hex pairs with colons. */
export const fingerprint = (der: Buffer): string =>
    createHash('sha256').update(der).digest('hex').toUpperCase().replace(/(..)(?!$)/g, '$1:');
