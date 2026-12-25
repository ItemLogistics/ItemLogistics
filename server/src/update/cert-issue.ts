// `itemlogistics-cert issue` (docs/https-local-ca.md): a new key and server certificate of the local CA, written into
// a new folder ca/issued/<serial>/; also the first half of renew-if-due and rollover --activate, which then switch it
// into the app (cert-switch.ts).
import { generateKeyPairSync, X509Certificate } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { NameRefused, defaultNames, dnsPermitted, inRange, ipAddress, type DefaultNames } from '../tls/names.ts';
import { pkcs12 } from '../tls/pkcs12.ts';
import { fingerprint, issuerOf, newSerial, pem, SERVER_DAYS, serverTbs, signCertificate, subjectAltNames } from '../tls/x509.ts';
import { createSecureContext } from 'node:tls';
import { day, hostFacts, type CertContext, type Options } from './cert-args.ts';
import { locked } from './cert-lock.ts';
import { approval, type Names } from './cert-names.ts';
import { checkFolder, loadCa, readCaState, WEB_MARK, writeCaState, writeNew, type Ca } from './cert-store.ts';
import { syncDir } from './files.ts';
import type { Io } from './log.ts';
import type { Layout } from './paths.ts';

export interface Issued {
    readonly serial: string;
    readonly dir: string;
    readonly der: Buffer;
    readonly pfx: Buffer;
    readonly ca: Ca;
}

/** The names of an issue without --dns and --ip: the server's own, those inside the CA's names. */
function defaultsInside(defaults: DefaultNames, ca: Ca, io: Io): Names {
    const issuer = issuerOf(ca.cert);
    const dns = [defaults.shortName, defaults.fqdn].filter((n): n is string => n !== null);
    const inside = dns.filter((n) => dnsPermitted(n, issuer.dns));
    for (const n of dns) if (!inside.includes(n)) io.out(`  left out: ${n} (outside the CA's names ${issuer.dns.join(', ')})`);
    for (const s of defaults.skipped) io.out(`  left out: ${s}`);
    const ips = defaults.addresses.map(ipAddress).filter((ip) => issuer.ranges.some((r) => inRange(ip, r)));
    return { dns: inside, ips };
}

/** The names given with --dns and --ip; null when neither was given. */
export const givenNames = (o: Options): Names | null =>
    (o.values.has('--dns') || o.values.has('--ip')
        ? { dns: o.values.get('--dns') ?? [], ips: (o.values.get('--ip') ?? []).map(ipAddress) }
        : null);

/** The names of the certificate: --dns and --ip, else the host's own (those inside the CA's names). */
export async function namesFor(o: Options, ca: Ca, context: CertContext): Promise<Names> {
    return givenNames(o) ?? defaultsInside(defaultNames(await hostFacts(context)), ca, context.io);
}

export function daysOf(o: Options): number {
    const text = o.values.get('--days')?.at(-1) ?? String(SERVER_DAYS.default);
    if (!/^\d{1,4}$/.test(text)) throw new NameRefused(`--days ${JSON.stringify(text)}: a whole number of days`);
    return Number(text);
}

/**
 * Issues a server certificate of ca for names, checks it against the CA and writes issued/<serial>/; records it as the
 * last issued. The caller holds the update lock. web: it was asked for in the browser. Its folder is marked first, so that
 * it never counts as approved at the terminal, and the caller records it as the last issued once the app serves it: that
 * one is what `use` takes, and its addresses are kept at a renewal.
 */
export async function issueCert(ca: Ca, names: Names, days: number, context: CertContext, { web = false } = {}): Promise<Issued> {
    const now = context.now ?? new Date();
    if (!ca.key) throw new Error('the CA key was not loaded');
    const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
    const serial = newSerial();
    const plan = serverTbs({ issuer: issuerOf(ca.cert), publicKey, dns: names.dns, ips: names.ips, days, now, serial });
    const der = signCertificate(plan.tbs, ca.key);
    const leaf = new X509Certificate(der);
    const caX509 = new X509Certificate(ca.cert);
    if (!leaf.checkIssued(caX509) || !leaf.verify(caX509.publicKey) || !leaf.checkPrivateKey(privateKey)) {
        throw new Error('the new server certificate does not check out against the CA');
    }
    const pfx = pkcs12({ key: privateKey, cert: der, chain: [ca.cert] });
    createSecureContext({ pfx });

    await checkFolder(ca.paths.issued, { create: true });
    const hex = serial.toString('hex');
    const dir = ca.paths.serial(hex);
    await mkdir(dir, { mode: 0o700 });
    if (web) {
        await writeNew(join(dir, WEB_MARK), '', 0o600);
        await syncDir(dir);
    }
    await writeNew(join(dir, 'server.crt'), pem('CERTIFICATE', der), 0o644);
    await writeNew(join(dir, 'server.key'), privateKey.export({ type: 'pkcs8', format: 'pem' }), 0o600);
    await writeNew(join(dir, 'https.pfx'), pfx, 0o600);
    await syncDir(dir);
    await syncDir(ca.paths.issued);
    // The state as it is now (the CA may have been loaded with an older one), with this certificate as the last issued one.
    const state = await readCaState(ca.paths.dir, now.toISOString());
    await writeCaState(ca.paths, { ...state, lastIssued: web ? state.lastIssued : hex, lastSeen: now.toISOString() });

    const san = subjectAltNames(der);
    const { io } = context;
    io.out(`issued ${leaf.subject.replace(/^CN=/, '')} (serial ${hex}${ca.generation > 1 ? `, CA ${ca.generation}` : ''})`);
    io.out(`  names: ${[...san.dns, ...san.ips].join(', ')}`);
    io.out(`  valid ${day(plan.notBefore)} to ${day(plan.notAfter)}`);
    if (plan.clipped) io.out('  ends with the CA: the CA ends before the days asked for; plan the CA change');
    io.out(`  SHA-256 fingerprint ${fingerprint(der)}`);
    io.out(`  in ${dir} (server.crt, server.key, https.pfx without a password)`);
    return { serial: hex, dir, der, pfx, ca };
}

/** `issue`: under the update lock (without waiting), from the CA that issues. All names of the new certificate are approved with it. */
export async function issue(o: Options, context: CertContext, l: Layout): Promise<number> {
    const days = daysOf(o);
    // The update lock (init stays without it, for install.sh): an apply that started meanwhile would back up
    // half-written files of issued/, and a rollback would put them back.
    return await locked(l, 'issue', context, async () => {
        const ca = await loadCa(l, { withKey: true });
        const names = await namesFor(o, ca, context);
        const approve = await approval(l, names.dns, context.now ?? new Date());
        await issueCert(ca, names, days, context);
        await approve();
        context.io.out('  next: sudo itemlogistics-cert use   (switches it into the app; the app restarts)');
        return 0;
    });
}
