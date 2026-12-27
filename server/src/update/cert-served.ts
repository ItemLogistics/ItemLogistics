// What the app serves and what to warn about (docs/https-local-ca.md): the certificate in <data>/https.pfx, read
// without its key and without following a link, and whether one of the local CAs issued it (checkIssued and its
// signature). Only those are renewed; an imported one, or a .pfx with a password from the Settings page (its
// certificates are encrypted), is only watched. The same report feeds `cert status`, `itemlogistics-update status`
// and status.json, which also gets the details for the app: never a key, a path or the folder of a certificate.
import { X509Certificate } from 'node:crypto';
import { join } from 'node:path';
import { readPkcs12 } from '../tls/pkcs12-read.ts';
import type { HostFacts } from '../tls/names.ts';
import { fingerprint, pem, serialOf, subjectAltNames, validity } from '../tls/x509.ts';
import { DAY, daysLeft, daysText, hostFacts } from './cert-args.ts';
import { allowedNames, approvedNames } from './cert-names.ts';
import { issuerAmong, loadAllCas, loadCa, pemBody, type Ca } from './cert-store.ts';
import { certWarnings, type CertCode } from './cert-warnings.ts';
import { lstatOrNull, openForReading, readSmall } from './files.ts';
import type { Layout } from './paths.ts';

export type Served =
    | { readonly kind: 'none' }
    | { readonly kind: 'unreadable'; readonly why: string }
    | { readonly kind: 'cert'; readonly der: Buffer; readonly issuer: Ca | null };

/** The leaf of a .pfx's certificates: the one paired with the key (localKeyId), else the first that is no CA. */
export function leafOf(certs: readonly { der: Buffer; keyId: Buffer | null }[]): Buffer | null {
    const paired = certs.find((c) => c.keyId !== null);
    if (paired) return paired.der;
    return certs.find((c) => !new X509Certificate(c.der).ca)?.der ?? null;
}

/** The certificate in <data>/https.pfx and its issuer among cas. */
export async function servedCertificate(l: Layout, cas: readonly Ca[]): Promise<Served> {
    const path = join(l.data, 'https.pfx');
    const found = await lstatOrNull(path).catch(() => null);
    if (found === null) return { kind: 'none' };
    if (!found.isFile()) return { kind: 'unreadable', why: `${path} is not a regular file (a link is not followed)` };
    let bytes: Buffer;
    try {
        const { handle, stat } = await openForReading(path);
        try {
            if (stat.size > 1024 * 1024) return { kind: 'unreadable', why: `${path} is bigger than 1 MB` };
            bytes = await handle.readFile();
        } finally {
            await handle.close();
        }
    } catch (error) {
        return { kind: 'unreadable', why: (error as Error).message };
    }
    try {
        const der = leafOf(readPkcs12(bytes, '', { withKey: false }).certs);
        if (!der) return { kind: 'unreadable', why: 'its certificates are encrypted (a .pfx with a password): only the app reads it' };
        return { kind: 'cert', der, issuer: issuerAmong(der, cas) };
    } catch (error) {
        return { kind: 'unreadable', why: (error as Error).message };
    }
}

/** The CN of a subject or issuer as node:crypto prints it ("C=DE\nO=...\nCN=name"), else the whole of it. */
export const cn = (name: string): string => name.match(/(?:^|\n)CN=([^\n]+)/)?.[1] ?? name.replace(/\n/g, ', ');
/** So much of a name, and so many names, of the served certificate go into status.json: the app can put any certificate there. */
const NAME_LENGTH = 253;
const SERVED_NAMES = 100;
const subject = (der: Buffer): string => cn(new X509Certificate(der).subject).slice(0, NAME_LENGTH);
const issuerName = (der: Buffer): string => cn(new X509Certificate(der).issuer).slice(0, NAME_LENGTH);

/**
 * How long the note of a night counts that the app does not use the certificate. The nightly renewal renews the note, so
 * an older one means that the renewal does not run, and then the end of the certificate is warned about again.
 */
const NOT_USED_DAYS = 3;

export interface CaDetails {
    readonly name: string;
    readonly fingerprint: string;
    readonly notAfter: string;
}

/** What the app may know (docs/https-local-ca.md). Fields may be added, never changed: the app may be of another age than the updater. */
export interface CertDetails {
    /** Who issued the served certificate: a CA of this server or somebody else; null when none is served or it cannot be read. */
    readonly issuer: 'local' | 'other' | null;
    readonly fingerprint: string | null;
    readonly notAfter: string | null;
    readonly dns: readonly string[];
    readonly ips: readonly string[];
    /** The CA that issues. */
    readonly ca: CaDetails | null;
    /** The CA that waits for rollover --activate, with its certificate for the devices. */
    readonly next: CaDetails & { readonly pem: string } | null;
    /** The names and addresses a new certificate may have without somebody at the terminal. */
    readonly names: { readonly dns: readonly string[]; readonly ips: readonly string[] };
    /** What the warnings are about. */
    readonly codes: readonly CertCode[];
}

export interface CertReport {
    /** The served certificate in one line, or why there is none. */
    readonly served: string;
    readonly warnings: string[];
    /** Whether a local CA exists. */
    readonly hasCa: boolean;
    readonly details: CertDetails;
}

const caDetails = ({ cert }: Ca): CaDetails =>
    ({ name: subject(cert), fingerprint: fingerprint(cert), notAfter: validity(cert).notAfter.toISOString() });

function servedDetails(served: Served): Pick<CertDetails, 'issuer' | 'fingerprint' | 'notAfter' | 'dns' | 'ips'> {
    if (served.kind !== 'cert') return { issuer: null, fingerprint: null, notAfter: null, dns: [], ips: [] };
    let san: { dns: string[]; ips: string[] } = { dns: [], ips: [] };
    try {
        san = subjectAltNames(served.der);
    } catch { /* The certificate of somebody else with names nobody can read */ }
    return {
        issuer: served.issuer ? 'local' : 'other', fingerprint: fingerprint(served.der), notAfter: validity(served.der).notAfter.toISOString(),
        dns: san.dns.filter((n) => n.length <= NAME_LENGTH && /^[\x21-\x7e]+$/.test(n)).slice(0, SERVED_NAMES), ips: san.ips.slice(0, SERVED_NAMES),
    };
}

/** The served certificate, the warnings and the details for the app; a broken CA folder becomes a warning. host: for tests. */
export async function certReport(l: Layout, now: Date, host?: HostFacts): Promise<CertReport> {
    let cas: Ca[] = [];
    let active: Ca | null = null;
    const warnings: string[] = [];
    try {
        cas = await loadAllCas(l);
        if (cas.length > 0) active = await loadCa(l);
    } catch (error) {
        warnings.push(`the local CA cannot be read: ${(error as Error).message}`);
    }
    const served = await servedCertificate(l, cas);
    let line: string;
    let leaf: { notBefore: Date; notAfter: Date } | null = null;
    let leafName: string | undefined;
    let leafAction: string | undefined;
    let unused = false;
    if (served.kind === 'cert') {
        leaf = validity(served.der);
        const left = daysLeft(now, leaf.notAfter);
        line = `${subject(served.der)}, ${served.issuer ? `local CA${served.issuer.generation > 1 ? ` ${served.issuer.generation}` : ''}, serial `
            + `${serialOf(served.der)}` : `issued by ${issuerName(served.der)} (only watched, never renewed here)`}, valid to `
            + `${leaf.notAfter.toISOString().slice(0, 10)} (${left < 0 ? 'ended' : daysText(left)})`;
        const note = served.issuer ? active?.state.notUsed : null;
        unused = !!note && Math.abs(now.getTime() - Date.parse(note.at)) <= NOT_USED_DAYS * DAY;
        if (note && unused) line += `; not in use: ${note.why} (looked at on ${note.at.slice(0, 10)})`;
        leafName = 'the served certificate';
        leafAction = served.issuer
            ? 'the nightly renewal renews it from 60 days left; check: systemctl status itemlogistics-cert-renew.timer'
            : 'it is not from the local CA, so import a new one (sudo itemlogistics-cert import)';
    } else if (served.kind === 'none') {
        line = 'none (no https.pfx; the app serves plain HTTP)';
    } else {
        line = `unknown: ${served.why}`;
    }
    if (!leaf && active?.state.lastIssued) {
        const text = await readSmall(join(active.paths.serial(active.state.lastIssued), 'server.crt')).catch(() => null);
        if (text) leaf = validity(pemBody(text));
    }
    const found = certWarnings({
        now, ca: active ? validity(active.cert) : null, leaf: unused ? null : leaf, leafName, leafAction,
        lastSeen: active ? new Date(active.state.lastSeen) : null, renewFailed: active?.state.renewFailed ?? null,
    });
    warnings.push(...found.map((w) => w.text));
    let names: CertDetails['names'] = { dns: [], ips: [] };
    if (active) {
        const facts = await hostFacts({ root: l.root, host });
        // Without the list only the server's own names are left
        const approved = await approvedNames(l, cas, now).catch((error: Error) => {
            warnings.push(`the approved names cannot be read: ${error.message}`);
            return [];
        });
        names = allowedNames(active, approved, facts);
    }
    const next = cas.find((ca) => ca.generation === active?.state.next);
    const details: CertDetails = {
        ...servedDetails(served), ca: active && caDetails(active), next: next ? { ...caDetails(next), pem: pem('CERTIFICATE', next.cert) } : null,
        names, codes: found.map((w) => w.code),
    };
    return { served: line, warnings, hasCa: active !== null, details };
}
