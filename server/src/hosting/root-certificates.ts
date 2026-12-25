// What root wrote about the certificates (#103, docs/https-local-ca.md, "What the app learns"): the names a new certificate may
// have, the authority that waits for the change, and what there is to warn about, from status.json of the updater. The app only
// reads it, field by field, as the updater may be of another age; root checks every request again.
import type { X509Certificate } from 'node:crypto';
import { WARNING_CODES, type CertCode } from '../update/cert-warnings.ts';
import { MAX_STATUS } from '../update/web-files.ts';
import { authorityIn, type ServedHttps } from './ca-file.ts';
import type { HostState } from './host-state.ts';
import { look, type Look } from './look.ts';
import type { UpdaterState } from './updater.ts';

export interface RootCertificates {
    /** Whether an authority of this server issued the certificate in the data folder */
    readonly local: boolean;
    /** What may be asked for in the browser */
    readonly names: { readonly dns: readonly string[]; readonly ips: readonly string[] };
    /** The last day of the authority that issues, as an ISO time */
    readonly caEnd: string | null;
    /** The authority that waits until every device has its certificate */
    readonly next: X509Certificate | null;
    readonly codes: readonly CertCode[];
}

const object = (value: unknown): Record<string, unknown> => (typeof value === 'object' && value !== null ? value as Record<string, unknown> : {});
const texts = (value: unknown): string[] => (Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string' && /^[0-9a-z.:-]{1,253}$/.test(v)) : []);

function parse(bytes: Buffer): RootCertificates | null {
    let details: unknown;
    try {
        details = object(object(JSON.parse(bytes.toString('utf8')))['certificates'])['details'];
    } catch {
        return null;
    }
    if (typeof details !== 'object' || details === null) return null;
    const { issuer, names, ca, next, codes } = object(details);
    const { dns, ips } = object(names), { notAfter } = object(ca), { pem } = object(next);
    return {
        local: issuer === 'local', names: { dns: texts(dns), ips: texts(ips) },
        caEnd: typeof notAfter === 'string' && !Number.isNaN(Date.parse(notAfter)) ? new Date(notAfter).toISOString() : null,
        next: typeof pem === 'string' ? authorityIn(pem) : null,
        codes: WARNING_CODES.filter((code) => Array.isArray(codes) && codes.includes(code)),
    };
}

/** Asked for each request; null: nothing is known, as from an updater of an older version. */
export function rootCertificates(statusFile: string): () => RootCertificates | null {
    let seen: Look<RootCertificates> | null = null;
    return () => (seen = look(statusFile, MAX_STATUS, parse, seen))?.value ?? null;
}

/**
 * What the app takes from it. Without an updater of its own the file, if there is one, tells of another server. The authority that
 * waits is offered as the one in use is (ca-file.ts): not while HTTPS is off, or a proxy has it.
 */
export function certificatesHere(statusFile: string, updates: () => UpdaterState, https: ServedHttps | null): Required<Pick<HostState, 'certificates' | 'nextCa'>> {
    const known = rootCertificates(statusFile);
    const certificates = (): RootCertificates | null => (['dev', 'none'].includes(updates()) ? null : known());
    return { certificates, nextCa: () => (https === null ? null : certificates()?.next ?? null) };
}
