// The certificate of the server, https.pfx in the data folder (#65 step 12, PR 12d). It is loaded once at the start and
// tried out: a handshake inside the process shows which certificates a client gets. When the file cannot be loaded, HTTPS
// stays off with an error line, and the plain HTTP port answers.
//
// Phones refuse a certificate whose issuer they do not know and that comes without it. So the issuer the file lacks is named:
// in one warning, and to the pages by HostState.missingIssuer.
import { createHmac, randomBytes, X509Certificate } from 'node:crypto';
import { once } from 'node:events';
import { readFileSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { duplexPair } from 'node:stream';
import { connect, createSecureContext, getCACertificates, TLSSocket, type SecureContextOptions } from 'node:tls';
import { errorText } from '../log.ts';
import type { Translate } from '../modules/texts/catalog.ts';
import type { Log } from '../signin/store.ts';
import { child, children, int, nul, octets, oid, read, seq } from '../tls/der.ts';
import { bmpPassword, OID, pkcs12Kdf } from '../tls/pkcs12.ts';
import { oldCertPath } from './cert-file.ts';
import type { TlsConfig } from './listen.ts';
import type { HttpsSettings } from './settings.ts';

export const CERT_FILE = 'https.pfx';

export interface Certificate {
    readonly certificate: SecureContextOptions;
    /** The name of the server certificate's issuer when its certificate is not sent and it is no root of this computer; null: none missing */
    readonly missingIssuer: string | null;
    /** What a client gets: the certificate of the server, then those sent with it */
    readonly chain: readonly X509Certificate[];
}

const HANDSHAKE_MS = 5_000;

/** The certificates a client gets, the one of the server first: what the server does with them, asked without a network. */
async function sentCertificates(certificate: SecureContextOptions): Promise<X509Certificate[]> {
    const secureContext = createSecureContext(certificate);
    const [ours, theirs] = duplexPair();
    const server = new TLSSocket(ours, { isServer: true, secureContext });
    // It is asked what it was sent, not whether it trusts it: no root, and any strength of key
    const client = connect({ socket: theirs, ca: [], rejectUnauthorized: false, ciphers: 'DEFAULT@SECLEVEL=0' });
    server.on('error', (error) => client.destroy(error));
    try {
        await once(client, 'secureConnect', { signal: AbortSignal.timeout(HANDSHAKE_MS) });
        const sent: X509Certificate[] = [];
        // Each one is followed by the next that was sent, whoever issued it. (getPeerCertificate looks for the issuers and
        // leaves out some, depending on their order in the file.)
        for (let at = client.getPeerX509Certificate(); at !== undefined; at = at.issuerCertificate) sent.push(at);
        return sent;
    } finally {
        client.on('error', () => {}).destroy();
        server.destroy();
    }
}

/** Whether by issued cert: its name and its key */
export const issued = (by: X509Certificate, cert: X509Certificate): boolean => cert.checkIssued(by) && cert.verify(by.publicKey);
// Not by checkIssued, which refuses a certificate that may not sign others, as that of a server mostly may not
const selfSigned = (cert: X509Certificate): boolean => cert.subject === cert.issuer && cert.verify(cert.publicKey);

/**
 * The CN of a subject or an issuer, else the whole of it in one line. Node writes a backslash before some characters (RFC 2253: a
 * comma, a quote), which is no part of the name; a control character stays as Node writes it, a backslash with two digits.
 */
export const commonName = (name: string): string => (/(?:^|\n)CN=([^\n]+)/.exec(name)?.[1] ?? name.replaceAll('\n', ', ')).replace(/\\([^0-9A-F])/g, '$1');

/**
 * Only the certificate of the server counts: when that of its issuer is sent too, the root above need not be, as clients
 * have it. Whether the issuer of the issuer is such a root cannot be told from the file.
 */
function missingIssuer([own, ...others]: readonly X509Certificate[]): string | null {
    if (own === undefined || selfSigned(own) || others.some((cert) => issued(cert, own))) return null;
    // Of the roots of Node and, with --use-system-ca, of the system. One that did not sign itself is no root: clients need it
    const known = getCACertificates('default').map((pem) => new X509Certificate(pem)).some((root) => issued(root, own) && selfSigned(root));
    return known ? null : commonName(own.issuer);
}

/** A certificate with its key, from a .pfx or as key and cert, as another reader of such files gives them. Rejects when it cannot be served. */
export async function certificateOf(certificate: SecureContextOptions): Promise<Certificate> {
    const chain = await sentCertificates(certificate);
    return { certificate, missingIssuer: missingIssuer(chain), chain };
}

/**
 * The same .pfx with an integrity check of the empty password, or null when it has one. PKCS#12 knows two forms of the empty
 * password, and OpenSSL finds the one of a file by its check alone: without a check it takes the form without bytes, and a
 * file in 3DES or RC2 with the other form, two zero bytes, does not open.
 */
function withCheck(pfx: Buffer): Buffer | null {
    try {
        const [version, content, check] = children(read(pfx));
        if (version === undefined || content === undefined || check !== undefined) return null;
        const salt = randomBytes(16);
        const key = pkcs12Kdf(bmpPassword(''), salt, 3, 1, 32);
        const mac = createHmac('sha256', key).update(child(child(content, 1, 0xa0), 0, 0x04).content).digest();
        return seq(version.bytes, content.bytes, seq(seq(seq(oid(OID.sha256), nul()), octets(mac)), octets(salt), int(1)));
    } catch {
        return null; // Not a file in DER
    }
}

function reason(error: unknown): string {
    if ((error as NodeJS.ErrnoException).code === 'ERR_CRYPTO_UNSUPPORTED_OPERATION') return 'its encryption is not supported';
    const text = errorText(error);
    return /mac verify failure|bad decrypt/.test(text) ? 'the password does not fit' : text;
}

/** Loads a .pfx; password null: none. Rejects with the reason, in which the password never is. */
export async function loadPfx(file: string, password: string | null): Promise<Certificate> {
    const pfx = readFileSync(file);
    const passphrase = password ?? '';
    try {
        return await certificateOf({ pfx, passphrase });
    } catch (error) {
        const checked = passphrase === '' ? withCheck(pfx) : null;
        const second = checked === null ? null : await certificateOf({ pfx: checked, passphrase }).catch(() => null);
        if (second !== null) return second;
        throw new Error(reason(error), { cause: error });
    }
}

/** What the server serves HTTPS with from the certificate file, or null for none; each reason why it is off although it is switched on is one line. */
export async function httpsAtStart({ enabled, port, certPassword }: HttpsSettings, dataDir: string, log: Log): Promise<TlsConfig & Certificate | null> {
    if (!enabled) return null;
    const file = join(dataDir, CERT_FILE), old = oldCertPath(dataDir);
    try {
        const loaded = await loadPfx(file, certPassword).catch(async (error: unknown) => {
            // After an exchange whose end nobody knows (cert-file.ts) the file from before can be the one that belongs to the settings
            const before = await loadPfx(old, certPassword).catch(() => null);
            if (before === null) throw error;
            renameSync(old, file);
            log('warn', 'the certificate file did not fit the saved settings: the one from before is in place again', { file });
            return before;
        });
        if (loaded.missingIssuer !== null)
            log('warn', 'the certificate file lacks the certificate of its issuer: some devices will refuse the connection', { file, issuer: loaded.missingIssuer });
        return { port, ...loaded };
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') log('warn', 'there is no certificate file: HTTPS is off', { file });
        else log('error', 'the certificate file cannot be loaded: HTTPS is off', { file, error: errorText(error) });
        return null;
    }
}

/** The text of the network tab for HostState.missingIssuer */
export const issuerNotice = (t: Translate, issuer: string): string =>
    t('The certificate file does not contain the certificate of its issuer, {0}. Some devices, phones above all, refuse the connection. The file has to contain the whole chain.', issuer);
