// The certificates of Let's Encrypt and the account there, in the data folder (#65 step 12, PR 12e). Places and forms are the
// ones the .NET releases wrote, so each finds what the other one saved:
//   certs/<thumbprint>.pfx                          certificate, its issuers and its key, with https.cert.password
//   accounts/<host>/<path of the directory>/<id>.json   the account and its key
// Both hold a private key: only the service user may read them. Each is written whole under a second name first.
import { createPrivateKey, X509Certificate, type KeyObject } from 'node:crypto';
import { closeSync, fsyncSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { SecureContextOptions } from 'node:tls';
import { pkcs12 } from '../../tls/pkcs12.ts';
import { readPkcs12 } from '../../tls/pkcs12-read.ts';
import { pem } from '../../tls/x509.ts';

export interface AcmeCertificate {
    readonly key: KeyObject;
    readonly cert: X509Certificate;
    /** What is sent along: the certificate of its issuer, then that of the next one; without a chain, none */
    readonly issuers: readonly X509Certificate[];
}

export interface StoredAccount {
    /** The number at the end of its address; 0 when that is none of 32 bits, the most the file can hold */
    readonly id: number;
    readonly emails: readonly string[];
    readonly key: KeyObject;
}

/** Told of a file that is left out, and why. */
export type Skipped = (file: string, error: unknown) => void;

/** The name of its file: SHA-1 of the certificate in capitals. */
export const thumbprintOf = (cert: X509Certificate): string => cert.fingerprint.replaceAll(':', '');

/** From the certificate up, each issued by the next one; what does not belong to the chain is left out. */
export function chainOf(cert: X509Certificate, others: readonly X509Certificate[]): X509Certificate[] {
    const left = [...others], chain: X509Certificate[] = [];
    for (let at = cert; ;) {
        const next = left.findIndex((other) => at.checkIssued(other) && at.verify(other.publicKey));
        if (next < 0) return chain;
        at = left.splice(next, 1)[0]!;
        chain.push(at);
    }
}

/** What a TLS server serves it with. */
export const contextOf = ({ key, cert, issuers }: AcmeCertificate): SecureContextOptions =>
    ({ key: key.export({ type: 'pkcs8', format: 'pem' }), cert: [cert, ...issuers].map(({ raw }) => pem('CERTIFICATE', raw)).join('') });

/** The certificate to serve for a name: of those valid now, the one that is valid longest. */
export const pickCurrent = (all: readonly AcmeCertificate[], domain: string, now: number): AcmeCertificate | null =>
    all.filter(({ cert }) => cert.validFromDate.getTime() <= now && now < cert.validToDate.getTime() && cert.checkHost(domain) !== undefined)
        .sort((a, b) => b.cert.validToDate.getTime() - a.cert.validToDate.getTime())[0] ?? null;

function readCertificate(file: string, password: string | null): AcmeCertificate {
    const { key, certs } = readPkcs12(readFileSync(file), password ?? '');
    const all = certs.map(({ der }) => new X509Certificate(der));
    const cert = key === null ? undefined : all.find((one) => one.checkPrivateKey(key));
    if (key === null || cert === undefined) throw new Error('no certificate with its private key in the file');
    return { key, cert, issuers: chainOf(cert, all.filter((one) => one !== cert)) };
}

interface AccountJson { readonly id?: unknown; readonly emailAddresses?: unknown; readonly privateKey?: unknown }

function accountJson(text: string): AccountJson | null {
    try {
        return JSON.parse(text) as AccountJson | null;
    } catch {
        // The message of this error quotes the file, which holds a key
        throw new Error('the file is no JSON');
    }
}

function readAccount(file: string): StoredAccount {
    const json = accountJson(readFileSync(file, 'utf8'));
    if (typeof json?.privateKey !== 'string' || json.privateKey === '') throw new Error('no account key in the file');
    const key = createPrivateKey({ key: Buffer.from(json.privateKey, 'base64'), format: 'der', type: 'pkcs8' });
    if (key.asymmetricKeyDetails?.namedCurve !== 'prime256v1') throw new Error('the account key is none of P-256');
    const emails = Array.isArray(json.emailAddresses) ? json.emailAddresses.filter((e) => typeof e === 'string') : [];
    return { id: typeof json.id === 'number' ? json.id : 0, emails, key };
}

/** The files of a folder with this ending, their whole path; a folder that is not there has none. */
function filesIn(folder: string, ending: string): string[] {
    try {
        return readdirSync(folder).filter((name) => name.endsWith(ending)).sort().map((name) => join(folder, name));
    } catch (error) {
        if (['ENOENT', 'ENOTDIR'].includes((error as NodeJS.ErrnoException).code ?? '')) return [];
        throw error;
    }
}

/** What the files hold, one after the other; one that cannot be read is left out. */
function* readEach<T>(files: readonly string[], read: (file: string) => T, skipped: Skipped): Generator<T, null> {
    for (const file of files) {
        let content: T;
        try {
            content = read(file);
        } catch (error) {
            skipped(file, error);
            continue;
        }
        yield content;
    }
    return null;
}

function writePrivate(file: string, content: Uint8Array | string): string {
    mkdirSync(dirname(file), { recursive: true });
    const fresh = `${file}.tmp`;
    // One that a power cut left may have other rights
    rmSync(fresh, { force: true });
    const fd = openSync(fresh, 'wx', 0o600);
    try {
        writeFileSync(fd, content);
        fsyncSync(fd);
    } finally {
        closeSync(fd);
    }
    renameSync(fresh, file);
    return file;
}

export interface AcmeFiles {
    certificates(skipped: Skipped): AcmeCertificate[];
    /** Writes the file and gives its path, as saveAccount does. */
    saveCertificate(certificate: AcmeCertificate): string;
    /** The newest account at this authority that can be read, or null. */
    account(directory: URL, skipped: Skipped): StoredAccount | null;
    saveAccount(directory: URL, account: StoredAccount): string;
}

/** password: https.cert.password, null for none; it is in no message. */
export function acmeFiles(dataDir: string, password: string | null): AcmeFiles {
    const accounts = (directory: URL): string => join(dataDir, 'accounts', directory.host, directory.pathname);
    return {
        certificates: (skipped) => [...readEach(filesIn(join(dataDir, 'certs'), '.pfx'), (file) => readCertificate(file, password), skipped)],
        saveCertificate: ({ key, cert, issuers }) => writePrivate(join(dataDir, 'certs', `${thumbprintOf(cert)}.pfx`),
            pkcs12({ key, cert: cert.raw, chain: issuers.map(({ raw }) => raw), password: password ?? '' })),
        account: (directory, skipped) => {
            const newest = filesIn(accounts(directory), '.json').map((file) => ({ file, at: statSync(file).mtimeMs })).sort((a, b) => b.at - a.at);
            return readEach(newest.map(({ file }) => file), readAccount, skipped).next().value;
        },
        saveAccount: (directory, { id, emails, key }) => writePrivate(join(accounts(directory), `${id}.json`),
            JSON.stringify({ id, emailAddresses: emails, privateKey: key.export({ type: 'pkcs8', format: 'der' }).toString('base64') })),
    };
}
