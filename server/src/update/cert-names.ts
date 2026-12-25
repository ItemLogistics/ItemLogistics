// The approved names (docs/https-local-ca.md): ca/names.json, root's own record of the DNS names that somebody at the
// terminal approved for certificates of the local CA. `issue`, `use <serial>` and `rollover --activate --dns` add to it,
// `names --remove` takes out. Never a name that a command read from the certificate the app serves: https.pfx lies in the
// data folder, which the app can write. The server's own names, its short and its full one, need no approval. Addresses
// do not stand here either: they are compared with those the server has now and those of the certificate put into use last.
//
// A server from before this file gets it from the first command that holds the lock (fillNames): the names of the
// certificates in issued/ that a CA of this server signed and that have not ended, and of the last issued one.
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { defaultNames, dnsName, dnsPermitted, inRange, ipAddress, ipText, type HostFacts } from '../tls/names.ts';
import { issuerOf, subjectAltNames, validity } from '../tls/x509.ts';
import { hostFacts, type CertContext } from './cert-args.ts';
import { caPaths, CertRefused, issuerAmong, loadAllCas, pemBody, readCaFile, SERIAL, WEB_MARK, type Ca } from './cert-store.ts';
import { errno, lstatOrNull, readSmall, writeAtomic } from './files.ts';
import { printable } from './log.ts';
import type { Layout } from './paths.ts';

export const MAX_NAMES = 200;
/** So many names left out get a line of their own; a certificate of the app can have thousands. */
const SHOWN = 10;

/** The names and addresses of a certificate to be issued. */
export interface Names {
    readonly dns: readonly string[];
    readonly ips: readonly Buffer[];
}

/** The server's own names: the short and the full one. */
export function ownNames(host: HostFacts): string[] {
    const { shortName, fqdn } = defaultNames(host);
    return [shortName, fqdn].filter((n): n is string => n !== null);
}

function parseNames(text: string): string[] | null {
    try {
        const o = JSON.parse(text) as { format?: unknown; dns?: unknown } | null;
        if (o?.format !== 1 || !Array.isArray(o.dns) || Object.keys(o).length !== 2 || o.dns.length > MAX_NAMES) return null;
        return o.dns.every((n) => typeof n === 'string' && dnsName(n) === n) ? o.dns as string[] : null;
    } catch {
        return null;
    }
}

/**
 * The certificate file of an entry in issued/, null for one that this tool did not make (no file, a link, no folder, too
 * big): it approved nothing. A disk that cannot be read stays an error, or names would be lost for good.
 */
const issuedText = (path: string): Promise<string | null> =>
    readSmall(path).catch((error: unknown) => {
        if ([undefined, 'ENOTDIR', 'ELOOP', 'ENXIO'].includes(errno(error))) return null;
        throw error;
    });

/** The names of the certificates issued before there was a names.json, the newest first when there are too many. */
async function namesInIssued(l: Layout, cas: readonly Ca[], now: Date): Promise<string[]> {
    const paths = caPaths(l);
    const last = cas[0]?.state.lastIssued;
    const found: { from: number; dns: string[] }[] = [];
    const serials = await readdir(paths.issued).catch((error: unknown) => {
        if (errno(error) === 'ENOENT') return [] as string[];
        throw error;
    });
    for (const serial of serials.filter((name) => SERIAL.test(name))) {
        const text = await issuedText(join(paths.serial(serial), 'server.crt'));
        if (text === null || await lstatOrNull(join(paths.serial(serial), WEB_MARK))) continue;
        try {
            const der = pemBody(text);
            const { notBefore, notAfter } = validity(der);
            if (issuerAmong(der, cas) && (notAfter > now || serial === last)) {
                found.push({ from: notBefore.getTime(), dns: subjectAltNames(der).dns.map(dnsName) });
            }
        } catch {
            // No certificate of this tool: it approved nothing
        }
    }
    found.sort((a, b) => b.from - a.from);
    return [...new Set(found.flatMap((f) => f.dns))].slice(0, MAX_NAMES).sort();
}

/** The approved names; without a names.json those it would be made from. Refuses a file that is no list of names. */
export async function approvedNames(l: Layout, cas: readonly Ca[], now: Date): Promise<string[]> {
    const { names } = caPaths(l);
    const text = await readCaFile(names);
    if (text === null) return await namesInIssued(l, cas, now);
    const dns = parseNames(text);
    if (!dns) {
        throw new CertRefused(`${names} is not a list of approved names; put it back from a backup set, or remove it: `
            + 'it is then made again from the certificates that were issued here, also with names that were taken out since '
            + '(sudo itemlogistics-cert names lists them, names --remove takes them out again)');
    }
    return dns;
}

const save = (l: Layout, dns: readonly string[]): Promise<void> =>
    writeAtomic(caPaths(l).names, `${JSON.stringify({ format: 1, dns }, null, 2)}\n`, 0o600);

/** Makes names.json when it is not there yet and a CA is. The caller holds the update lock, as for all that write it. */
export async function fillNames(l: Layout, now: Date): Promise<void> {
    if (await lstatOrNull(caPaths(l).names)) return;
    const cas = await loadAllCas(l);
    if (cas.length > 0) await save(l, await namesInIssued(l, cas, now));
}

/**
 * Checks that dns can be approved, before anything is issued or stopped, and gives the function that approves them, for
 * the time after it worked.
 */
export async function approval(l: Layout, dns: readonly string[], now: Date): Promise<() => Promise<void>> {
    const before = await approvedNames(l, await loadAllCas(l), now);
    const all = [...new Set([...before, ...dns.map(dnsName)])].sort();
    if (all.length > MAX_NAMES) {
        throw new CertRefused(`that would be ${all.length} approved names, at most ${MAX_NAMES} are kept; `
            + 'take one out first: sudo itemlogistics-cert names --remove <name>');
    }
    return async () => {
        if (all.length > before.length) await save(l, all);
    };
}

/** Takes an approved name out; refuses one that is not approved. */
export async function removeName(l: Layout, text: string, now: Date): Promise<string> {
    const name = text.toLowerCase();
    const before = await approvedNames(l, await loadAllCas(l), now);
    if (!before.includes(name)) throw new CertRefused(`${JSON.stringify(text)} is no approved name; sudo itemlogistics-cert names lists them`);
    await save(l, before.filter((n) => n !== name));
    return name;
}

/**
 * The addresses of the certificate that this tool put into use last (before there was a record of that: of the last issued one), from
 * root's own folder, as the app can change the file it serves: an address given with --ip need not be on this server.
 */
async function usedAddresses(l: Layout, cas: readonly Ca[]): Promise<string[]> {
    const last = cas[0]?.state.inUse ?? cas[0]?.state.lastIssued;
    const text = last ? await issuedText(join(caPaths(l).serial(last), 'server.crt')) : null;
    if (text === null) return [];
    try {
        const der = pemBody(text);
        return issuerAmong(der, cas) ? subjectAltNames(der).ips : [];
    } catch {
        return [];
    }
}

/**
 * Names and addresses that were read from the certificate the app serves and not given at the terminal, without the DNS
 * names that are neither approved nor the server's own, and without the addresses that neither the server has now nor the
 * certificate put into use last: an old certificate, or one that the app made, could otherwise bring them in.
 */
export async function onlyApproved(names: Names, l: Layout, context: CertContext): Promise<Names> {
    const cas = await loadAllCas(l);
    const host = await hostFacts(context);
    const allowedDns = new Set([...ownNames(host), ...await approvedNames(l, cas, context.now ?? new Date())]);
    const allowedIps = new Set([...defaultNames(host).addresses, ...await usedAddresses(l, cas)]);
    const dns = names.dns.filter((n) => allowedDns.has(n));
    const ips = names.ips.filter((ip) => allowedIps.has(ipText(ip)));
    const out = [
        ...names.dns.filter((n) => !allowedDns.has(n))
            .map((n) => `${printable(n.slice(0, 253))} (neither approved nor the server's own; see sudo itemlogistics-cert names)`),
        ...names.ips.map(ipText).filter((ip) => !allowedIps.has(ip)).map((ip) => `${ip} (neither an address of this server nor in the certificate put into use last)`),
    ];
    for (const line of out.slice(0, SHOWN)) context.io.out(`  left out: ${line}`);
    if (out.length > SHOWN) context.io.out(`  left out: ${out.length - SHOWN} more`);
    if (dns.length + ips.length === 0) {
        throw new CertRefused('none of the names of the certificate from before is approved, and none of its addresses is one of this server: '
            + 'issue one with sudo itemlogistics-cert issue, then sudo itemlogistics-cert use');
    }
    return { dns, ips };
}

/** What a request from the browser may ask for now: the approved and the own names and the addresses, inside the CA's limits. */
export function allowedNames(ca: Ca, approved: readonly string[], host: HostFacts): { dns: string[]; ips: string[] } {
    const issuer = issuerOf(ca.cert);
    return {
        dns: [...new Set([...ownNames(host), ...approved])].filter((n) => dnsPermitted(n, issuer.dns)),
        ips: defaultNames(host).addresses.filter((ip) => issuer.ranges.some((r) => inRange(ipAddress(ip), r))),
    };
}
