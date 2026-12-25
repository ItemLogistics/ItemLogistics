// The certificate of the authority that issued what this server serves over HTTPS (#103, docs/https-local-ca.md): ca.crt in the
// data folder, where itemlogistics-cert puts it. Devices fetch it once (ca-routes.ts), and the tab "Certificates" shows it. What
// leaves this file is a certificate that was read and is written anew, never the bytes of the file: by its type it holds no key.
import { X509Certificate } from 'node:crypto';
import { isIP } from 'node:net';
import { join } from 'node:path';
import { isLoopback } from '../lib/loopback.ts';
import { dnsName, ipAddress, ipText } from '../tls/names.ts';
import { readPkcs12 } from '../tls/pkcs12-read.ts';
import { readCertificate } from './cert-file.ts';
import { commonName, issued } from './certificate.ts';
import { look, type Look } from './look.ts';

export const CA_FILE = 'ca.crt';
/** The address of the certificate of the next authority; there is no such file (root-certificates.ts). */
export const NEXT_CA_FILE = 'ca-new.crt';
const MAX_BYTES = 65_536;

/** What the HTTPS port serves; it is there only while HTTPS is on in this server. */
export interface ServedHttps {
    readonly mode: 'manual' | 'letsencrypt';
    /** The certificate of the server, then those sent with it; the same list until another one is served */
    readonly chain: () => readonly X509Certificate[];
}

/** The certificate of an authority, or null: it is none. */
export function authorityIn(bytes: Buffer | string): X509Certificate | null {
    try {
        const cert = new X509Certificate(bytes);
        return cert.ca ? cert : null;
    } catch {
        return null;
    }
}

/** Whether ca issued the first certificate of a chain, or one of those that lead up from it. */
function leadsTo(ca: X509Certificate, [own, ...others]: readonly X509Certificate[]): boolean {
    const way = own === undefined ? [] : [own];
    const left = new Set(others);
    try {
        for (const cert of way) {
            if (issued(ca, cert)) return true;
            for (const next of left) if (issued(next, cert)) {
                left.delete(next);
                way.push(next);
            }
        }
    } catch {
        // A key that Node cannot check with
    }
    return false;
}

/**
 * The certificate for the devices, asked for each request: null without HTTPS, without a usable file, and when it did not issue
 * what is served, as one from before a certificate of the company. served: null while HTTPS is off or a proxy has it.
 */
export function caForDevices(dataDir: string, served: ServedHttps | null): () => X509Certificate | null {
    const path = join(dataDir, CA_FILE);
    let seen: Look<X509Certificate> | null = null;
    let last: { readonly look: Look<X509Certificate>; readonly chain: readonly X509Certificate[]; readonly fits: boolean } | null = null;
    return () => {
        if (served === null) return null;
        seen = look(path, MAX_BYTES, authorityIn, seen);
        if (seen === null || seen.value === null) return null;
        const chain = served.chain();
        if (last?.look !== seen || last.chain !== chain) last = { look: seen, chain, fits: leadsTo(seen.value, chain) };
        return last.fits ? seen.value : null;
    };
}

/** Whether an authority made by itemlogistics-cert issued it (tls/x509.ts caName): such a certificate is renewed at night. */
export const fromLocalCa = (cert: X509Certificate): boolean => commonName(cert.issuer).startsWith('ItemLogistics local CA ');

/**
 * Whether https.pfx in the data folder, which may be another one than what is served, holds a certificate of such an authority.
 * itemlogistics-cert writes it without encrypting the certificates, so nothing is decrypted here; one saved anew with a password
 * is not found, and not renewed either (update/cert-served.ts).
 */
export function fileOfLocalCa(dataDir: string): boolean {
    try {
        const file = readCertificate(dataDir);
        return file !== null && readPkcs12(file, '', { withKey: false }).certs.map(({ der }) => new X509Certificate(der)).some((cert) => !cert.ca && fromLocalCa(cert));
    } catch {
        return false;
    }
}

/** The DNS names and the addresses a certificate is for, an address in its short form. */
export function certNames(cert: X509Certificate): string[] {
    const names = (cert.subjectAltName ?? '').split(', ').flatMap((entry) => /^(?:DNS|IP Address):(.+)$/.exec(entry)?.[1] ?? []);
    return (names.length > 0 ? names : [commonName(cert.subject)]).map((name) => (isIP(name) === 0 ? name : ipText(ipAddress(name))));
}

/** A name as part of an address, or null: a wildcard, what is no name of a server, or one by which every device finds itself. */
function hostOf(name: string): string | null {
    if (isIP(name) !== 0) return isLoopback(name) ? null : name.includes(':') ? `[${name}]` : name;
    try {
        const host = dnsName(name);
        return /(?:^|\.)localhost$/.test(host) ? null : host;
    } catch {
        return null;
    }
}

/**
 * Where a device gets the file: over plain HTTP on port 80, which is open whenever HTTPS is on, as it does not trust the server
 * yet. Under the name the browser of the admin uses (site, the Host header), if the certificate has it, else under the first
 * address of the certificate, else its first name; null: it has none. file: the certificate of the authority in use, or of the next one.
 */
export function caAddress(cert: X509Certificate, site: string, file = CA_FILE): string | null {
    const asked = site.replace(/:\d+$/, '').replace(/^\[(.*)\]$/, '$1');
    const has = isIP(asked) === 0 ? cert.checkHost(asked) !== undefined : cert.checkIP(asked) !== undefined;
    const names = certNames(cert);
    const host = [...(has ? [asked] : []), ...names.filter((name) => isIP(name) !== 0), ...names].map(hostOf).find((name) => name !== null);
    return host === undefined ? null : `http://${host}/${file}`;
}
