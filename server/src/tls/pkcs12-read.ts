// A PKCS#12 (.pfx, .p12) reader (docs/https-local-ca.md). For the certificate tool: `cert import` of a company certificate,
// `cert init --from` of an exported CA, and reading the certificate the app serves. For the web form that takes a certificate
// file (hosting/cert-file.ts): it runs in the only thread of the server, so whatever a file can make it do needs a limit.
// RFC 7292 as current tools write it, in DER or BER (ber.ts): the MAC with SHA-1 or SHA-2; bags in plain data or in encrypted data; keys and contents
// under PBES2 (PBKDF2 with HMAC-SHA-1 or SHA-2, AES-CBC or 3DES-CBC) or the PKCS#12 3DES scheme. RC2 and RC4 (legacy
// exports) are refused with a hint: node:crypto lacks them without OpenSSL's legacy provider. Node's own modules only,
// as the writer (pkcs12.ts).
import { createDecipheriv, createHmac, createPrivateKey, pbkdf2Sync, timingSafeEqual, type Decipheriv, type KeyObject } from 'node:crypto';
import { joined, readBer } from './ber.ts';
import { child, children, oidText, type Node } from './der.ts';
import { bmpPassword, OID, pkcs12Kdf } from './pkcs12.ts';

/**
 * The file cannot be read: damaged, an unsupported form, or (wrongPassword) a password that does not fit. rc2: the password
 * fits and there is a private key, only the old encryption of a part cannot be read here; other programs can. keyType: the
 * kind of that key, null when it is in the old encryption itself.
 */
export class Pkcs12Error extends Error {
    readonly wrongPassword: boolean;
    readonly rc2: boolean;
    readonly keyType: string | null;
    constructor(message: string, { wrongPassword = false, rc2 = false, keyType = null as string | null } = {}) {
        super(message);
        this.wrongPassword = wrongPassword;
        this.rc2 = rc2;
        this.keyType = keyType;
    }
}

const MORE = {
    encryptedData: '1.2.840.113549.1.7.6',
    plainKeyBag: '1.2.840.113549.1.12.10.1.1',
    pbe3Des: '1.2.840.113549.1.12.1.3',
    pbeRc2: ['1.2.840.113549.1.12.1.5', '1.2.840.113549.1.12.1.6', '1.2.840.113549.1.12.1.1', '1.2.840.113549.1.12.1.2'],
    pbmac1: '1.2.840.113549.1.5.14',
} as const;

const HASHES: Record<string, string> = {
    '1.3.14.3.2.26': 'sha1', [OID.sha256]: 'sha256', '2.16.840.1.101.3.4.2.2': 'sha384', '2.16.840.1.101.3.4.2.3': 'sha512',
};
const HASH_BYTES: Record<string, number> = { sha1: 20, sha256: 32, sha384: 48, sha512: 64 };
const HMACS: Record<string, string> = {
    '1.2.840.113549.2.7': 'sha1', [OID.hmacWithSHA256]: 'sha256', '1.2.840.113549.2.10': 'sha384', '1.2.840.113549.2.11': 'sha512',
};
const CIPHERS: Record<string, { name: string; key: number }> = {
    '2.16.840.1.101.3.4.1.2': { name: 'aes-128-cbc', key: 16 },
    '2.16.840.1.101.3.4.1.22': { name: 'aes-192-cbc', key: 24 },
    [OID.aes256Cbc]: { name: 'aes-256-cbc', key: 32 },
    '1.2.840.113549.3.7': { name: 'des-ede3-cbc', key: 24 },
};
const RC2: readonly string[] = MORE.pbeRc2.slice(0, 2);
/** Rounds of hashing for a whole file: more would let a crafted one keep the tool busy for minutes. */
const MAX_ITERATIONS = 10_000_000;
/** What the file being read may still use (readPkcs12 awaits nothing, so there is only one). */
let iterationsLeft = 0;

const intValue = (node: Node): number => {
    if (node.tag !== 0x02 || node.content.length > 4 || (node.content[0]! & 0x80) !== 0) throw new Pkcs12Error('not a small positive integer');
    return node.content.reduce((n, b) => n * 256 + b, 0);
};

const iterationCount = (node: Node): number => {
    const n = intValue(node);
    if (n < 1) throw new Pkcs12Error(`an iteration count of ${n}`);
    return n;
};

/** Before a key derivation: it does its iterations once for each block of the hash that the key needs. */
function spend(iterations: number, blocks: number): void {
    if ((iterationsLeft -= iterations * blocks) < 0) throw new Pkcs12Error(`an iteration count of ${iterations} is too much work`);
}

/** The password, and its forms for the PKCS#12 key derivation: an empty one has two, .NET writes no bytes for none. */
interface Password {
    readonly text: string;
    readonly forms: readonly Buffer[];
}

/** The content of a data ContentInfo: SEQUENCE { OID data, [0] EXPLICIT OCTET STRING }. */
function dataContent(info: Node): Buffer {
    const parts = children(info);
    if (oidText(parts[0]!) !== OID.data) throw new Pkcs12Error(`a content of type ${oidText(parts[0]!)}, not data`);
    return child(child(info, 1, 0xa0), 0, 0x04).content;
}

/** Whether a decrypted text is one: the bags and a private key are each one SEQUENCE. */
function isSequence(plain: Buffer): boolean {
    try {
        return readBer(plain).tag === 0x30;
    } catch {
        return false;
    }
}

/** Decrypts with a password-based scheme: PBES2 or the PKCS#12 3DES scheme. */
function decrypt(algorithm: Node, data: Buffer, password: Password): Buffer {
    const id = oidText(child(algorithm, 0, 0x06));
    const params = child(algorithm, 1);
    let deciphers: Iterable<Decipheriv>;
    if (id === OID.pbes2) {
        const [kdf, scheme] = children(params) as [Node, Node];
        if (oidText(child(kdf, 0, 0x06)) !== OID.pbkdf2) throw new Pkcs12Error('PBES2 without PBKDF2');
        const kdfParams = children(child(kdf, 1, 0x30));
        const salt = kdfParams[0]!;
        if (salt.tag !== 0x04) throw new Pkcs12Error('PBKDF2 with a salt that is not an OCTET STRING');
        const iterations = iterationCount(kdfParams[1]!);
        const prfNode = kdfParams.slice(2).find((n) => n.tag === 0x30);
        const prf = prfNode ? HMACS[oidText(child(prfNode, 0, 0x06))] : 'sha1';
        if (!prf) throw new Pkcs12Error('PBKDF2 with an unknown hash');
        const cipher = CIPHERS[oidText(child(scheme, 0, 0x06))];
        if (!cipher) throw new Pkcs12Error(`the cipher ${oidText(child(scheme, 0, 0x06))} is not supported`);
        spend(iterations, Math.ceil(cipher.key / HASH_BYTES[prf]!));
        const key = pbkdf2Sync(Buffer.from(password.text, 'utf8'), salt.content, iterations, cipher.key, prf);
        deciphers = [createDecipheriv(cipher.name, key, child(scheme, 1, 0x04).content)];
    } else if (id === MORE.pbe3Des) {
        const [salt, count] = children(params) as [Node, Node];
        const iterations = iterationCount(count);
        deciphers = password.forms.values().map((form) => {
            spend(iterations, 3);
            const key = pkcs12Kdf(form, salt.content, 1, iterations, 24, 'sha1');
            return createDecipheriv('des-ede3-cbc', key, pkcs12Kdf(form, salt.content, 2, iterations, 8, 'sha1'));
        });
    } else if ((MORE.pbeRc2 as readonly string[]).includes(id)) {
        throw new Pkcs12Error('the file uses RC2 or RC4, which are no longer supported; convert it to PEM first: openssl pkcs12 '
            + '-legacy -in <file> -nokeys -out cert.pem and -nocerts -noenc -out key.pem, then import those', { rc2: RC2.includes(id) });
    } else {
        throw new Pkcs12Error(`the encryption ${id} is not supported`);
    }
    // One wrong key in 256 ends in a valid padding too: its nonsense must not keep the next form from its turn
    let nonsense: Buffer | null = null;
    for (const decipher of deciphers) {
        try {
            const plain = Buffer.concat([decipher.update(data), decipher.final()]);
            if (isSequence(plain)) return plain;
            nonsense ??= plain;
        } catch {
            // The next form
        }
    }
    // The caller says what is wrong with it
    if (nonsense !== null) return nonsense;
    throw new Pkcs12Error('the password does not fit', { wrongPassword: true });
}

/** Checks the MAC with each form of the password; the one that fits. */
function checkMac(macData: Node, authSafe: Buffer, { forms }: Password): Buffer {
    const parts = children(macData);
    const digestInfo = parts[0]!;
    const algorithm = oidText(child(child(digestInfo, 0, 0x30), 0, 0x06));
    if (algorithm === MORE.pbmac1) throw new Pkcs12Error('a PBMAC1 integrity check (RFC 9579) is not supported yet; export without it');
    const hash = HASHES[algorithm];
    if (!hash) throw new Pkcs12Error(`the MAC hash ${algorithm} is not supported`);
    const expected = child(digestInfo, 1, 0x04).content;
    const salt = child(macData, 1, 0x04).content;
    const iterations = parts[2] ? iterationCount(parts[2]) : 1;
    // Also the length of the key that is derived, so the file must not choose it
    if (expected.length !== HASH_BYTES[hash]) throw new Pkcs12Error('an integrity check of the wrong length');
    for (const form of forms) {
        spend(iterations, 1);
        const key = pkcs12Kdf(form, salt, 3, iterations, expected.length, hash);
        const mac = createHmac(hash, key).update(authSafe).digest();
        if (timingSafeEqual(mac, expected)) return form;
    }
    throw new Pkcs12Error('the password does not fit (the integrity check failed)', { wrongPassword: true });
}

export interface Pkcs12Cert {
    readonly der: Buffer;
    /** The localKeyId attribute, which pairs a certificate with its key. */
    readonly keyId: Buffer | null;
}

export interface Pkcs12Content {
    readonly key: KeyObject | null;
    readonly keyId: Buffer | null;
    readonly certs: readonly Pkcs12Cert[];
}

function localKeyId(bag: Node): Buffer | null {
    const attrs = children(bag)[2];
    if (!attrs) return null;
    for (const attr of children(attrs)) {
        if (oidText(child(attr, 0, 0x06)) === OID.localKeyId) return child(child(attr, 1, 0x31), 0, 0x04).content;
    }
    return null;
}

/**
 * Reads a .pfx: the private key (one at most) and the certificates. password '' tries the empty password; a wrong
 * one throws a Pkcs12Error with wrongPassword set. withKey false reads certificates only, from plain data contents (the
 * app's https.pfx as the tool writes it), and never decrypts. needsMac false takes a file without an integrity check.
 * maxIterations: how much work the file may ask for.
 */
export function readPkcs12(file: Buffer, password = '', { withKey = true, needsMac = true, maxIterations = MAX_ITERATIONS } = {}): Pkcs12Content {
    iterationsLeft = maxIterations;
    let pfx: Node;
    try {
        pfx = readBer(file);
    } catch (error) {
        throw new Pkcs12Error(`not a DER PKCS#12 file (${(error as Error).message})`);
    }
    // Without an integrity check a wrong password can also show as nonsense after the decryption
    let unproven = false;
    try {
        const parts = children(pfx);
        if (intValue(parts[0]!) !== 3) throw new Pkcs12Error('not a PKCS#12 file of version 3');
        const authSafe = dataContent(parts[1]!);
        let pass: Password = { text: password, forms: password === '' ? [bmpPassword(''), Buffer.alloc(0)] : [bmpPassword(password)] };
        if (withKey) {
            if (parts[2]) pass = { text: password, forms: [checkMac(parts[2], authSafe, pass)] };
            else if (needsMac) throw new Pkcs12Error('the file has no integrity check (MAC); it is not taken');
        }
        const open = (algorithm: Node, data: Buffer): Buffer => {
            const plain = decrypt(algorithm, data, pass);
            unproven = !parts[2];
            return plain;
        };
        let key: KeyObject | null = null;
        let keyId: Buffer | null = null;
        let keys = 0;
        // A part in the old encryption: the rest is still read, to know whether there is a key
        let old: Pkcs12Error | null = null;
        const openOrOld = (algorithm: Node, data: Buffer): Buffer | null => {
            try {
                return open(algorithm, data);
            } catch (error) {
                if (!(error instanceof Pkcs12Error && error.rc2)) throw error;
                old = error;
                return null;
            }
        };
        const certs: Pkcs12Cert[] = [];
        for (const info of children(readBer(authSafe))) {
            const type = oidText(child(info, 0, 0x06));
            let contents: Buffer | null;
            if (type === OID.data) contents = dataContent(info);
            else if (type === MORE.encryptedData) {
                if (!withKey) continue;
                const encrypted = child(child(child(info, 1, 0xa0), 0, 0x30), 1, 0x30);
                const data = children(encrypted)[2];
                // [0] IMPLICIT OCTET STRING, in BER also in pieces
                if (!data || (data.tag !== 0x80 && data.tag !== 0xa0)) throw new Pkcs12Error('an encrypted content without data');
                contents = openOrOld(child(encrypted, 1, 0x30), data.tag === 0x80 ? data.content : joined(children(data)));
            } else throw new Pkcs12Error(`a content of type ${type}`);
            if (contents === null) continue;
            for (const bag of children(readBer(contents))) {
                const id = oidText(child(bag, 0, 0x06));
                const value = child(child(bag, 1, 0xa0), 0);
                if (id === OID.certBag) {
                    if (oidText(child(value, 0, 0x06)) !== OID.x509Certificate) continue;
                    certs.push({ der: Buffer.from(child(child(value, 1, 0xa0), 0, 0x04).content), keyId: localKeyId(bag) });
                } else if ((id === OID.keyBag || id === MORE.plainKeyBag) && withKey) {
                    if (++keys > 1) throw new Pkcs12Error('the file holds more than one private key');
                    const info8 = id === OID.keyBag ? openOrOld(child(value, 0, 0x30), child(value, 1, 0x04).content) : value.bytes;
                    if (info8 === null) continue;
                    key = createPrivateKey({ key: Buffer.from(info8), format: 'der', type: 'pkcs8' });
                    keyId = localKeyId(bag);
                }
            }
        }
        if (old !== null) {
            // Only a key that was opened, or the integrity check, has proved the password
            throw new Pkcs12Error((old as Pkcs12Error).message, {
                rc2: keys > 0 && (key !== null || parts[2] !== undefined), keyType: key?.asymmetricKeyType ?? null,
            });
        }
        return { key, keyId, certs };
    } catch (error) {
        if (error instanceof Pkcs12Error) throw error;
        throw new Pkcs12Error(`the PKCS#12 file is damaged or in a form not supported here (${(error as Error).message})`, { wrongPassword: unproven });
    }
}
