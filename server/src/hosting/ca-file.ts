// The certificate of the authority that issued what this server serves over HTTPS (#103, docs/https-local-ca.md): ca.crt in the
// data folder, where itemlogistics-cert puts it. Devices fetch it once (ca-routes.ts), and the tab "Certificates" shows it. What
// leaves this file is a certificate that was read and is written anew, never the bytes of the file: by its type it holds no key.
import { X509Certificate } from 'node:crypto';
import { closeSync, constants, fstatSync, openSync, readSync } from 'node:fs';
import { isIP } from 'node:net';
import { join } from 'node:path';
import { isLoopback } from '../lib/loopback.ts';
import { dnsName, ipAddress, ipText } from '../tls/names.ts';
import { readPkcs12 } from '../tls/pkcs12-read.ts';
import { readCertificate } from './cert-file.ts';
import { commonName, issued } from './certificate.ts';

export const CA_FILE = 'ca.crt';
const MAX_BYTES = 65_536;

/** What the HTTPS port serves; it is there only while HTTPS is on in this server. */
export interface ServedHttps {
    readonly mode: 'manual' | 'letsencrypt';
    /** The certificate of the server, then those sent with it; the same list until another one is served */
    readonly chain: () => readonly X509Certificate[];
}

interface Look {
    /** Which file it was, and its state */
    readonly stamp: string;
    /** null: it is no certificate of an authority */
    readonly ca: X509Certificate | null;
}

function parse(bytes: Buffer): X509Certificate | null {
    try {
        const cert = new X509Certificate(bytes);
        return cert.ca ? cert : null;
    } catch {
        return null;
    }
}

/** The file as it is now; before: how it was at the last look. null: none, a link, no regular file, or too large. */
function look(path: string, before: Look | null): Look | null {
    let fd: number;
    try {
        // A link is not followed, and a pipe in its place does not hold up the server
        fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    } catch {
        return null;
    }
    try {
        const stat = fstatSync(fd, { bigint: true });
        if (!stat.isFile() || stat.size > MAX_BYTES) return null;
        const stamp = [stat.dev, stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs].join(' ');
        if (stamp === before?.stamp) return before;
        const bytes = Buffer.alloc(Number(stat.size));
        let length = 0;
        for (let read = -1; read !== 0 && length < bytes.length; length += read) read = readSync(fd, bytes, length, bytes.length - length, null);
        return { stamp, ca: parse(bytes.subarray(0, length)) };
    } catch {
        return null;
    } finally {
        closeSync(fd);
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
    let seen: Look | null = null;
    let last: { readonly look: Look; readonly chain: readonly X509Certificate[]; readonly fits: boolean } | null = null;
    return () => {
        if (served === null) return null;
        seen = look(path, seen);
        if (seen === null || seen.ca === null) return null;
        const chain = served.chain();
        if (last?.look !== seen || last.chain !== chain) last = { look: seen, chain, fits: leadsTo(seen.ca, chain) };
        return last.fits ? seen.ca : null;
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
 * address of the certificate, else its first name; null: it has none.
 */
export function caAddress(cert: X509Certificate, site: string): string | null {
    const asked = site.replace(/:\d+$/, '').replace(/^\[(.*)\]$/, '$1');
    const has = isIP(asked) === 0 ? cert.checkHost(asked) !== undefined : cert.checkIP(asked) !== undefined;
    const names = certNames(cert);
    const host = [...(has ? [asked] : []), ...names.filter((name) => isIP(name) !== 0), ...names].map(hostOf).find((name) => name !== null);
    return host === undefined ? null : `http://${host}/${CA_FILE}`;
}
