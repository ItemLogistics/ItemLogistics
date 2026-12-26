// The certificate of the server, https.pfx in the data folder (#65 step 11): whether a file and a password belong together,
// and its exchange together with a save of the settings. The server reads the file at its start with the password
// https.cert.password, so a pair that does not fit must never get there.
//
// The exchange: the new file is written whole beside the old one (https.pfx.new, only for the service user, on the disk).
// As the last step of the write the old one is moved to https.pfx.old and the new one into its place, then the write is
// committed. If the commit fails, the old file comes back; else https.pfx.old goes. (https.pfx.prev is itemlogistics-cert's.)
// Two things leave both files: a power cut within the few milliseconds between the two moves and the commit, and a connection to
// PostgreSQL that breaks at the commit when nobody can say whether it was saved. The saved password then says which one counts, at the
// next start of the server (certificate.ts httpsAtStart) and before the next exchange (settleCertificate).
import { X509Certificate } from 'node:crypto';
import { closeSync, existsSync, fsyncSync, openSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { NotKnown } from '../db/postgres/errors.ts';
import { Pkcs12Error, readPkcs12 } from '../tls/pkcs12-read.ts';

const CERT_FILE = 'https.pfx';
/** The largest file the form takes */
export const CERT_MAX_BYTES = 1_048_576;
/** The rounds of hashing that one file may ask for: one from OpenSSL needs a few thousand, one from Firefox up to 2.4 million. */
const MAX_ITERATIONS = 2_500_000;

export const certPath = (dataDir: string): string => join(dataDir, CERT_FILE);
/** The file from before an exchange */
export const oldCertPath = (dataDir: string): string => `${certPath(dataDir)}.old`;
export const hasCertificate = (dataDir: string): boolean => existsSync(certPath(dataDir));

/** The file in place, null without one. */
export function readCertificate(dataDir: string): Buffer | null {
    try {
        return readFileSync(certPath(dataDir));
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
        throw error;
    }
}

/** 'no certificate': none for a server with its private key, or a form that cannot be read */
export type Fit = 'fits' | 'wrong password' | 'no certificate';

/** A certificate file read with a password. names and until: of the certificate it holds for a server; empty when it cannot be read here. */
export interface ReadFit {
    readonly fit: Fit;
    readonly names: readonly string[];
    readonly until: Date | null;
}

/** The names a certificate is for, as it writes them, without their kind. */
const namesOf = ({ subjectAltName, subject }: X509Certificate): string[] =>
    (subjectAltName ?? subject.split('\n').find((line) => line.startsWith('CN=')) ?? '').split(', ').map((name) => name.replace(/^(?:DNS:|IP Address:|CN=)/, '')).filter((name) => name !== '');

const SERVER_AUTH = '1.3.6.1.5.5.7.3.1';
/** A certificate that names its uses has to name this one: the server does not start with another. */
const forServers = ({ keyUsage }: X509Certificate): boolean => (keyUsage as string[] | undefined)?.includes(SERVER_AUTH) ?? true;

/** The server does not start with a key of another kind (Ed25519, RSA-PSS, DSA), and browsers take no other either. */
const SERVED_KEYS: readonly (string | undefined)[] = ['rsa', 'ec'];

/**
 * Whether the server can serve this file with this password (null: none): a certificate for servers with its own private key.
 * What is in the old RC2 encryption cannot be opened here, but the server opens it: with a key and the right password it fits.
 */
export const certificateFit = (file: Uint8Array, password: string | null): Fit => readFit(file, password).fit;

/** certificateFit, and what the certificate says of itself. */
export function readFit(file: Uint8Array, password: string | null): ReadFit {
    const says = (fit: Fit): ReadFit => ({ fit, names: [], until: null });
    try {
        const { key, certs } = readPkcs12(Buffer.from(file), password ?? '', { needsMac: false, maxIterations: MAX_ITERATIONS });
        const own = key === null || !SERVED_KEYS.includes(key.asymmetricKeyType) ? undefined : certs.map(({ der }) => new X509Certificate(der)).find((cert) => cert.checkPrivateKey(key));
        return own !== undefined && forServers(own) ? { fit: 'fits', names: namesOf(own), until: own.validToDate } : says('no certificate');
    } catch (error) {
        if (error instanceof Pkcs12Error && error.rc2) return says(error.keyType === null || SERVED_KEYS.includes(error.keyType) ? 'fits' : 'no certificate');
        return says(error instanceof Pkcs12Error && error.wrongPassword ? 'wrong password' : 'no certificate');
    }
}

/**
 * Puts a file into the place of the certificate: the last step of the body of a write. The body may run more than once, so a
 * run that saves nothing puts null: the file from before is in place again.
 */
export type PutCertificate = (file: Uint8Array | null) => void;

let last: Promise<unknown> = Promise.resolve();
/** One change of the certificate after the other: the file of one must not get between the settings of another. */
function inTurn<T>(change: () => Promise<T>): Promise<T> {
    const mine = last.then(change);
    last = mine.catch(() => {});
    return mine;
}

/**
 * Puts the file from before an exchange back when it fits the saved password (null: none) and the one in place does not. Only after an
 * exchange whose end nobody knows is there one.
 */
export function settleCertificate(dataDir: string, password: string | null): void {
    const old = oldCertPath(dataDir);
    if (!existsSync(old)) return;
    const inPlace = readCertificate(dataDir);
    if ((inPlace === null || certificateFit(inPlace, password) !== 'fits') && certificateFit(readFileSync(old), password) === 'fits') renameSync(old, certPath(dataDir));
}

/** Runs a write that may put a new file; when it fails, the file from before is in place again, and with NotKnown both stay. */
export function exchangeCertificate<T>(dataDir: string, write: (put: PutCertificate) => Promise<T>): Promise<T> {
    const path = certPath(dataDir);
    const [fresh, old] = [`${path}.new`, oldCertPath(dataDir)];
    // What put has done so far, for the way back
    let hadOne = false, moved = false, placed = false;
    const back = (): void => {
        if (placed && !hadOne) rmSync(path, { force: true });
        if (moved) renameSync(old, path);
        moved = placed = false;
        rmSync(fresh, { force: true });
    };
    const put: PutCertificate = (file) => {
        back();
        if (file === null) return;
        const fd = openSync(fresh, 'wx', 0o600);
        try {
            writeFileSync(fd, file);
            fsyncSync(fd);
        } finally {
            closeSync(fd);
        }
        hadOne = existsSync(path);
        if (hadOne) renameSync(path, old);
        moved = hadOne;
        renameSync(fresh, path);
        placed = true;
    };
    return inTurn(async () => {
        let result: T;
        try {
            result = await write(put);
        } catch (error) {
            // The new settings can be saved: then the old file would not fit them
            if (!(error instanceof NotKnown)) back();
            throw error;
        }
        // Without a new file, what a power cut left stays: it may be the only copy
        if (placed) rmSync(old, { force: true });
        return result;
    });
}

/** Runs the write that switches HTTPS off, then removes the certificate, with what a power cut left of an exchange. */
export function removeCertificate(dataDir: string, write: () => Promise<void>): Promise<void> {
    return inTurn(async () => {
        await write();
        for (const end of ['', '.new', '.old']) rmSync(certPath(dataDir) + end, { force: true });
    });
}
