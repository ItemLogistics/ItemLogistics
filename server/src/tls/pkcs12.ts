// A PKCS#12 (.pfx) writer for the server certificate (docs/offline-updates.md, section 7.1; RFC 7292): the key in a
// shrouded key bag under PBES2 (PBKDF2 with HMAC-SHA256, AES-256-CBC), the leaf and the CA certificate in plain
// certificate bags (certificates are public), a SHA-256 MAC over the whole. That is the modern profile OpenSSL 3
// writes and reads without its legacy provider and .NET loads on Linux. No password means the empty password, with a
// MAC, as `openssl pkcs12 -export -passout pass:` writes it; .NET (Kestrel with a null password), OpenSSL and node:tls
// try that form.
import { createCipheriv, createHash, createHmac, pbkdf2Sync, randomBytes, type KeyObject } from 'node:crypto';
import { explicit, int, nul, octets, oid, seq, set } from './der.ts';

export const OID = {
    data: '1.2.840.113549.1.7.1',
    keyBag: '1.2.840.113549.1.12.10.1.2',
    certBag: '1.2.840.113549.1.12.10.1.3',
    x509Certificate: '1.2.840.113549.1.9.22.1',
    localKeyId: '1.2.840.113549.1.9.21',
    pbes2: '1.2.840.113549.1.5.13',
    pbkdf2: '1.2.840.113549.1.5.12',
    hmacWithSHA256: '1.2.840.113549.2.9',
    aes256Cbc: '2.16.840.1.101.3.4.1.42',
    sha256: '2.16.840.1.101.3.4.2.1',
} as const;

/** OpenSSL 3's default count; with an empty password the count protects nothing, it only has to load everywhere. */
export const ITERATIONS = 2048;

/** The random inputs, fixed only by the self test's vector. */
export interface Salts {
    readonly key: Buffer;
    readonly iv: Buffer;
    readonly mac: Buffer;
}

export const newSalts = (): Salts => ({ key: randomBytes(16), iv: randomBytes(16), mac: randomBytes(16) });

/** The password as PKCS#12's key derivation takes it: UTF-16BE with a final 0x0000 (two zero bytes when empty). */
export function bmpPassword(password: string): Buffer {
    const bytes = Buffer.alloc(password.length * 2 + 2);
    for (let i = 0; i < password.length; i++) bytes.writeUInt16BE(password.charCodeAt(i), i * 2);
    return bytes;
}

/** The key derivation of RFC 7292, appendix B.2: SHA-256 (u = 32, v = 64 bytes) unless another hash is named. */
export function pkcs12Kdf(password: Buffer, salt: Buffer, id: number, iterations: number, length: number, hash = 'sha256'): Buffer {
    const u = { sha1: 20, sha256: 32, sha384: 48, sha512: 64 }[hash];
    const v = hash === 'sha384' || hash === 'sha512' ? 128 : 64;
    if (!u) throw new Error(`PKCS#12: the hash ${hash} is not supported`);
    const fill = (source: Buffer): Buffer => {
        if (source.length === 0) return Buffer.alloc(0);
        const out = Buffer.alloc(v * Math.ceil(source.length / v));
        for (let i = 0; i < out.length; i++) out[i] = source[i % source.length]!;
        return out;
    };
    const d = Buffer.alloc(v, id);
    const input = Buffer.concat([fill(salt), fill(password)]);
    const out: Buffer[] = [];
    for (let produced = 0; produced < length; produced += u) {
        let a = createHash(hash).update(d).update(input).digest();
        for (let r = 1; r < iterations; r++) a = createHash(hash).update(a).digest();
        out.push(a);
        // I_j = (I_j + B + 1) mod 2^(8v), B = A repeated to v bytes.
        const b = Buffer.alloc(v);
        for (let i = 0; i < v; i++) b[i] = a[i % u]!;
        for (let j = 0; j < input.length; j += v) {
            let carry = 1;
            for (let k = v - 1; k >= 0; k--) {
                const sum = input[j + k]! + b[k]! + carry;
                input[j + k] = sum & 0xff;
                carry = sum >> 8;
            }
        }
    }
    return Buffer.concat(out).subarray(0, length);
}

function shroudedKey(key: KeyObject, password: string, salts: Salts, iterations: number): Buffer {
    const info = key.export({ type: 'pkcs8', format: 'der' });
    const derived = pbkdf2Sync(Buffer.from(password, 'utf8'), salts.key, iterations, 32, 'sha256');
    const cipher = createCipheriv('aes-256-cbc', derived, salts.iv);
    const encrypted = Buffer.concat([cipher.update(info), cipher.final()]);
    const algorithm = seq(oid(OID.pbes2), seq(
        seq(oid(OID.pbkdf2), seq(octets(salts.key), int(iterations), seq(oid(OID.hmacWithSHA256), nul()))),
        seq(oid(OID.aes256Cbc), octets(salts.iv)),
    ));
    return seq(algorithm, octets(encrypted));
}

const attributes = (keyId: Buffer): Buffer => set(seq(oid(OID.localKeyId), set(octets(keyId))));

const certBag = (cert: Buffer, keyId?: Buffer): Buffer =>
    seq(oid(OID.certBag), explicit(0, seq(oid(OID.x509Certificate), explicit(0, octets(cert)))), ...(keyId ? [attributes(keyId)] : []));

const data = (content: Buffer): Buffer => seq(oid(OID.data), explicit(0, octets(content)));

export interface PfxOptions {
    /** The private key of cert. */
    readonly key: KeyObject;
    readonly cert: Buffer;
    /** The CA certificates to add after the leaf. */
    readonly chain: readonly Buffer[];
    /** Empty by default. */
    readonly password?: string;
    readonly salts?: Salts;
    /** The count of both key derivations: ITERATIONS by default, more for a file that a passphrase protects. */
    readonly iterations?: number;
}

/** The .pfx file: version 3, the bags in one plain data content, the SHA-256 MAC. */
export function pkcs12(o: PfxOptions): Buffer {
    const password = o.password ?? '';
    const salts = o.salts ?? newSalts();
    const iterations = o.iterations ?? ITERATIONS;
    // localKeyId pairs the key with its certificate: the SHA-1 of the certificate, as OpenSSL sets it.
    const keyId = createHash('sha1').update(o.cert).digest();
    const keyBag = seq(oid(OID.keyBag), explicit(0, shroudedKey(o.key, password, salts, iterations)), attributes(keyId));
    const contents = seq(keyBag, certBag(o.cert, keyId), ...o.chain.map((c) => certBag(c)));
    const authSafe = seq(data(contents));
    const macKey = pkcs12Kdf(bmpPassword(password), salts.mac, 3, iterations, 32);
    const mac = createHmac('sha256', macKey).update(authSafe).digest();
    const macData = seq(seq(seq(oid(OID.sha256), nul()), octets(mac)), octets(salts.mac), int(iterations));
    return seq(int(3), data(authSafe), macData);
}
