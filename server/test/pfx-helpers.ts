// .pfx files in the forms of other programs, for the tests of the reader and of the check of a certificate file: 3DES as
// .NET writes it, encrypted certificates, BER as Firefox writes it, no integrity check, any count of rounds.
import { createCipheriv, createDecipheriv, createHash, createHmac, pbkdf2Sync, type KeyObject } from 'node:crypto';
import { children, explicit, implicit, int, nul, octets, oid, read, seq, set } from '../src/tls/der.ts';
import { bmpPassword, OID, pkcs12Kdf } from '../src/tls/pkcs12.ts';

export interface PfxForm {
    readonly key?: KeyObject | null;
    readonly cert: Buffer;
    /** null: no password as .NET writes it, no bytes at all in the key derivation of PKCS#12 */
    readonly password: string | null;
    /** The encryption of the key: 3DES of PKCS#12 or AES under PBES2 */
    readonly scheme?: '3des' | 'aes';
    /** Rounds of hashing for the key, for the certificate (0: not encrypted) and for the integrity check (0: none) */
    readonly keyRounds?: number;
    readonly certRounds?: number;
    readonly macRounds?: number;
    /** Another length of the digest than the 32 bytes of SHA-256 */
    readonly digest?: number;
    readonly ber?: boolean;
    readonly salt?: Buffer;
}

const SALT = Buffer.alloc(16, 7);
/** With more rounds than a test should wait for a file is only there to be refused: it is made with fewer. PBKDF2 is quick. */
const TOO_MANY = 100_000, TOO_MANY_AES = 1_300_000;

function encrypted(scheme: '3des' | 'aes', data: Buffer, password: string | null, rounds: number, salt: Buffer): { algorithm: Buffer; data: Buffer } {
    if (scheme === '3des') {
        const form = password === null ? Buffer.alloc(0) : bmpPassword(password), did = Math.min(rounds, TOO_MANY);
        const cipher = createCipheriv('des-ede3-cbc', pkcs12Kdf(form, salt, 1, did, 24, 'sha1'), pkcs12Kdf(form, salt, 2, did, 8, 'sha1'));
        return { algorithm: seq(oid('1.2.840.113549.1.12.1.3'), seq(octets(salt), int(rounds))), data: Buffer.concat([cipher.update(data), cipher.final()]) };
    }
    const cipher = createCipheriv('aes-256-cbc', pbkdf2Sync(password ?? '', SALT, Math.min(rounds, TOO_MANY_AES), 32, 'sha256'), SALT);
    const kdf = seq(oid(OID.pbkdf2), seq(octets(SALT), int(rounds), seq(oid(OID.hmacWithSHA256), nul())));
    return { algorithm: seq(oid(OID.pbes2), seq(kdf, seq(oid(OID.aes256Cbc), octets(SALT)))), data: Buffer.concat([cipher.update(data), cipher.final()]) };
}

/**
 * A salt with which the key in 3DES, written without a password, also ends in a valid padding under the other form of the empty
 * password, the one that is tried first: about one in 256 does.
 */
export function misleadingSalt(key: KeyObject): Buffer {
    const plain = key.export({ type: 'pkcs8', format: 'der' }), first = bmpPassword('');
    for (let n = 0; ; n++) {
        const salt = Buffer.alloc(16);
        salt.writeUInt32BE(n);
        const decipher = createDecipheriv('des-ede3-cbc', pkcs12Kdf(first, salt, 1, 1, 24, 'sha1'), pkcs12Kdf(first, salt, 2, 1, 8, 'sha1'));
        try {
            decipher.update(encrypted('3des', plain, null, 1, salt).data);
            decipher.final();
            return salt;
        } catch {
            // The next salt
        }
    }
}

/** Every length indefinite, the texts of an OCTET STRING and of [0] IMPLICIT in two pieces */
function toBer(der: Buffer): Buffer {
    const { tag, content } = read(der);
    const open = (as: number, parts: Buffer[]): Buffer => Buffer.concat([Buffer.from([as, 0x80]), ...parts, Buffer.alloc(2)]);
    if ((tag & 0x20) !== 0) return open(tag, children(read(der)).map(({ bytes }) => toBer(bytes)));
    if (tag !== 0x04 && tag !== 0x80) return der;
    const half = content.length >> 1;
    return open(tag === 0x04 ? 0x24 : 0xa0, [octets(content.subarray(0, half)), octets(content.subarray(half))]);
}

export function pfxForm({ key = null, cert, password, scheme = 'aes', keyRounds = 1, certRounds = 0, macRounds = 1, digest = 32, ber = false, salt = SALT }: PfxForm): Buffer {
    const as = ber ? toBer : (der: Buffer): Buffer => der;
    const data = (content: Buffer): Buffer => seq(oid(OID.data), explicit(0, octets(content)));
    const id = seq(oid(OID.localKeyId), set(octets(createHash('sha1').update(cert).digest())));
    const infos: Buffer[] = [];
    const certs = as(seq(seq(oid(OID.certBag), explicit(0, seq(oid(OID.x509Certificate), explicit(0, octets(cert)))), set(id))));
    if (certRounds === 0) infos.push(data(certs));
    else {
        const { algorithm, data: text } = encrypted(scheme, certs, password, certRounds, salt);
        infos.push(seq(oid('1.2.840.113549.1.7.6'), explicit(0, seq(int(0), seq(oid(OID.data), algorithm, implicit(0, text))))));
    }
    if (key !== null) {
        const { algorithm, data: text } = encrypted(scheme, key.export({ type: 'pkcs8', format: 'der' }), password, keyRounds, salt);
        infos.push(data(as(seq(seq(oid(OID.keyBag), explicit(0, seq(algorithm, octets(text))), set(id))))));
    }
    const authSafe = as(seq(...infos)), parts = [int(3), data(authSafe)];
    if (macRounds > 0) {
        const macKey = pkcs12Kdf(password === null ? Buffer.alloc(0) : bmpPassword(password), SALT, 3, Math.min(macRounds, TOO_MANY), digest);
        const mac = Buffer.concat([createHmac('sha256', macKey).update(authSafe).digest(), Buffer.alloc(Math.max(0, digest - 32))]).subarray(0, digest);
        parts.push(seq(seq(seq(oid(OID.sha256), nul()), octets(mac)), octets(SALT), int(macRounds)));
    }
    return as(seq(...parts));
}
