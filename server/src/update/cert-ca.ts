// The local CA itself (docs/https-local-ca.md): `init` makes it once, `init --from <p12>` restores an exported one on
// a new server, `rollover` makes the next CA beside it and `rollover --activate` moves the server certificate to it,
// `export --with-key` writes the CA key into a .p12 that a passphrase protects. A new CA enables the renewal timer.
import { createPrivateKey, generateKeyPairSync, X509Certificate, type KeyObject } from 'node:crypto';
import { stat } from 'node:fs/promises';
import { join } from 'node:path';
import { NameRefused, defaultNames, ipAddress } from '../tls/names.ts';
import { pkcs12 } from '../tls/pkcs12.ts';
import { Pkcs12Error, readPkcs12 } from '../tls/pkcs12-read.ts';
import { caCertificate, extensions, fingerprint, issuerOf, newSerial, pem, serialOf, SITE, subjectAltNames, validity } from '../tls/x509.ts';
import { day, hostFacts, type CertContext, type Options } from './cert-args.ts';
import { daysOf, givenNames, issueCert } from './cert-issue.ts';
import { locked, noteWhenFree } from './cert-lock.ts';
import { approval, onlyApproved, type Names } from './cert-names.ts';
import { servedCertificate } from './cert-served.ts';
import {
    caFolder, CertRefused, generations, loadAllCas, loadCa, pemBody, readBytes, readCaState, refuseWhileUpdating, writeCaState,
    writeNew, type CaInfo, type CaPaths,
} from './cert-store.ts';
import { switchIn } from './cert-switch.ts';
import { portOf } from './cert-use.ts';
import { newPassphrase, terminalPrompt } from './cert-tty.ts';
import { errno, lstatOrNull, readSmall, syncDir } from './files.ts';
import { DOCS, RENEW_TIMER, type Layout } from './paths.ts';
import { systemctl } from './service.ts';

/** PBKDF2 and MAC count of an exported CA key: the passphrase is all that protects it. */
export const EXPORT_ITERATIONS = 600_000;
const NAME_CONSTRAINTS = '2.5.29.30';

/**
 * Single-label suffixes init takes from the host's full name without asking: private-use names only. Any other one
 * (inventar.de gives "de") would let a stolen CA key pose as every site under a public suffix.
 */
const PRIVATE_SUFFIXES: ReadonlySet<string> = new Set(['lan', 'local', 'home', 'internal', 'localdomain', 'intranet', 'corp', 'private']);

/** The default site: the short host name, cut to the 30 characters a site name may have. */
const defaultSite = (shortName: string | null): string => shortName?.slice(0, 30).replace(/-+$/, '') || 'server';

/** Writes a CA's files: ca.key first with O_EXCL (a second one stops there), ca.json last (it counts as made then). */
async function writeCa(paths: CaPaths, key: KeyObject, der: Buffer, info: CaInfo): Promise<void> {
    await writeNew(paths.key, key.export({ type: 'pkcs8', format: 'pem' }), 0o600).catch((error: unknown) => {
        if (error instanceof CertRefused) {
            throw new CertRefused('a local CA exists here already (ca.key); init makes one CA only. A new CA comes with '
                + `sudo itemlogistics-cert rollover (docs/https-local-ca.md at ${DOCS})`);
        }
        throw error;
    });
    await writeNew(paths.crt, der, 0o644);
    await writeNew(paths.pem, pem('CERTIFICATE', der), 0o644);
    await writeNew(paths.info, `${JSON.stringify(info, null, 2)}\n`, 0o644);
    await syncDir(paths.own);
}

/** Enables the nightly renewal once a CA exists; a failure is only reported. */
async function enableRenewal(context: CertContext, l: Layout): Promise<void> {
    const r = await (context.systemctl ?? systemctl(l))('enable', '--now', RENEW_TIMER);
    context.io.out(r.code === 0
        ? `  renewal: ${RENEW_TIMER} enabled (daily at night; renews from 60 days left)`
        : `  renewal: ${RENEW_TIMER} could not be enabled (${(r.stderr || r.stdout).trim() || r.code}); `
            + `run: sudo systemctl enable --now ${RENEW_TIMER}`);
}

const caLines = (context: CertContext, der: Buffer, domains: readonly string[], critical: boolean, dir: string): void => {
    const { notBefore, notAfter } = validity(der);
    context.io.out(`  valid ${day(notBefore)} to ${day(notAfter)}`);
    context.io.out(`  names: ${domains.join(', ')} and below them; addresses 10.0.0.0/8, 172.16.0.0/12, 192.168.0.0/16, fc00::/7`
        + `${critical ? '' : ' (constraints not critical)'}`);
    context.io.out(`  SHA-256 fingerprint ${fingerprint(der)}`);
    context.io.out(`  in ${dir}`);
};

interface CaPlan {
    readonly site: string;
    readonly domains: string[];
    readonly critical: boolean;
}

/** Makes a CA from the plan into paths; the subject carries " <n>" after the site for CA n > 1. */
async function makeCa(paths: CaPaths, plan: CaPlan, context: CertContext): Promise<Buffer> {
    const now = context.now ?? new Date();
    const suffix = paths.generation > 1 ? ` ${paths.generation}` : '';
    const site = `${plan.site.slice(0, 30 - suffix.length).trimEnd()}${suffix}`;
    const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
    const serial = newSerial();
    const der = caCertificate({ key: privateKey, site, now, domains: plan.domains, critical: plan.critical, serial });
    const x509 = new X509Certificate(der);
    if (!x509.ca || !x509.verify(publicKey) || !x509.checkPrivateKey(privateKey)) throw new Error('the new CA certificate does not check out');
    await writeCa(paths, privateKey, der, {
        format: 1, site: plan.site, created: now.toISOString(), domains: plan.domains, critical: plan.critical,
        serial: serial.toString('hex'), fingerprint: fingerprint(der),
    });
    return der;
}

export async function init(o: Options, context: CertContext, l: Layout): Promise<number> {
    if (o.values.has('--from')) return await initFrom(o.values.get('--from')![0]!, context, l);
    const now = context.now ?? new Date();
    const defaults = defaultNames(await hostFacts(context));
    const siteGiven = o.values.get('--site')?.[0];
    const site = siteGiven ?? defaultSite(defaults.shortName);
    if (!SITE.test(site)) {
        throw new NameRefused(`${siteGiven === undefined ? `the site taken from the host name, ${JSON.stringify(site)}` : `--site ${JSON.stringify(site)}`}`
            + ': 1 to 30 of A-Z, a-z, 0-9, space, ".", "_" and "-"; give --site <name>');
    }
    const given = o.values.get('--domain');
    const suffix = defaults.fqdn && defaults.shortName ? defaults.fqdn.slice(defaults.shortName.length + 1) : null;
    if (!given && suffix && !suffix.includes('.') && !PRIVATE_SUFFIXES.has(suffix)) {
        throw new CertRefused(`the host's full name ${defaults.fqdn} gives the domain "${suffix}", a single label: the CA would be `
            + `valid for every name under it. Give --domain <your site's domain> (or --domain ${defaults.shortName} for the short name only)`);
    }
    const domains = [...new Set([...(given ?? (suffix ? [suffix] : [])), ...(defaults.shortName ? [defaults.shortName] : [])])];
    if (domains.length === 0) throw new CertRefused('no domain and no valid host name: give --domain <your site\'s domain>');
    const critical = !o.switches.has('--constraints-not-critical');

    await refuseWhileUpdating(l);
    const paths = await caFolder(l, true);
    const der = await makeCa(paths, { site, domains, critical }, context);
    await writeCaState(paths, { format: 1, lastIssued: null, lastSeen: now.toISOString(), active: 1, next: null });
    await syncDir(paths.dir);
    context.io.out(`made the local CA: ${new X509Certificate(der).subject.replace(/^CN=/, '')}`);
    caLines(context, der, domains, critical, paths.dir);
    await enableRenewal(context, l);
    await noteWhenFree(l, context);
    context.io.out('  next: sudo itemlogistics-cert issue, then sudo itemlogistics-cert use');
    return 0;
}

/** `init --from <p12>`: the CA of an exported .p12 (export --with-key), on a server without a CA. */
async function initFrom(file: string, context: CertContext, l: Layout): Promise<number> {
    const now = context.now ?? new Date();
    await refuseWhileUpdating(l);
    const paths = await caFolder(l, true);
    if (await lstatOrNull(paths.key)) throw new CertRefused('a local CA exists here already (ca.key); init --from needs a server without one');
    const bytes = await readBytes(file);
    const passphrase = await (context.prompt ?? terminalPrompt)(`Passphrase of ${file}: `);
    if (passphrase === null) throw new CertRefused('the passphrase is asked on the terminal only; run this at a terminal');
    let content;
    try {
        content = readPkcs12(bytes, passphrase);
    } catch (error) {
        if (error instanceof Pkcs12Error) throw new CertRefused(error.wrongPassword ? 'the passphrase does not fit this file' : error.message);
        throw error;
    }
    const key = content.key;
    const cert = content.certs.map((c) => c.der).find((der) => {
        const x = new X509Certificate(der);
        return key !== null && x.ca && x.checkPrivateKey(key) && x.checkIssued(x) && x.verify(x.publicKey);
    });
    if (!key || !cert) throw new CertRefused(`${file} holds no CA certificate with its key`);
    const issuer = issuerOf(cert);
    const subject = new X509Certificate(cert).subject.replace(/^CN=/, '');
    const site = subject.match(/^ItemLogistics local CA (.+) \d{4}-\d{2}-\d{2}$/)?.[1];
    if (!site) throw new CertRefused(`${file} holds a CA of another kind (${subject}); import a company certificate with cert import`);
    const critical = extensions(cert).get(NAME_CONSTRAINTS)?.critical ?? true;
    await writeCa(paths, createPrivateKey(key.export({ type: 'pkcs8', format: 'pem' })), cert, {
        format: 1, site, created: now.toISOString(), domains: [...issuer.dns], critical, serial: serialOf(cert), fingerprint: fingerprint(cert),
    });
    await writeCaState(paths, { format: 1, lastIssued: null, lastSeen: now.toISOString(), active: 1, next: null });
    await syncDir(paths.dir);
    context.io.out(`restored the local CA: ${subject}`);
    caLines(context, cert, issuer.dns, critical, paths.dir);
    await enableRenewal(context, l);
    await noteWhenFree(l, context);
    context.io.out('  next: sudo itemlogistics-cert issue, then sudo itemlogistics-cert use (devices that trust this CA trust the new certificate)');
    return 0;
}

/** The names of the certificate the app serves, else of the last issued one; null when neither is known. */
async function currentNames(l: Layout): Promise<Names | null> {
    const served = await servedCertificate(l, await loadAllCas(l));
    let der = served.kind === 'cert' ? served.der : null;
    if (!der) {
        const ca = await loadCa(l);
        const text = ca.state.lastIssued ? await readSmall(join(ca.paths.serial(ca.state.lastIssued), 'server.crt')) : null;
        der = text ? pemBody(text) : null;
    }
    if (!der) return null;
    const san = subjectAltNames(der);
    return { dns: san.dns, ips: san.ips.map(ipAddress) };
}

/** `rollover`: the next CA beside the one that issues; `rollover --activate`: the server certificate moves to it. */
export async function rollover(o: Options, context: CertContext, l: Layout): Promise<number> {
    // --port is checked before anything is issued or stopped (server.mjs checks it again).
    const port = o.switches.has('--activate') ? portOf(o) : null;
    return await locked(l, 'rollover', context, () => (o.switches.has('--activate') ? activate(o, port, context, l) : makeNext(o, context, l)));
}

async function makeNext(o: Options, context: CertContext, l: Layout): Promise<number> {
    const now = context.now ?? new Date();
    const active = await loadCa(l);
    if (active.state.next) {
        throw new CertRefused(`CA ${active.state.next} waits already: put it on every device (export-ca), then `
            + 'sudo itemlogistics-cert rollover --activate');
    }
    const site = o.values.get('--site')?.[0] ?? active.info.site;
    if (!SITE.test(site)) throw new NameRefused(`--site ${JSON.stringify(site)}: 1 to 30 of A-Z, a-z, 0-9, space, ".", "_" and "-"`);
    const domains = o.values.get('--domain') ?? [...active.info.domains];
    const critical = o.switches.has('--constraints-not-critical') ? false : active.info.critical;
    const number = Math.max(...await generations(l)) + 1;
    const paths = await caFolder(l, true, number);
    const der = await makeCa(paths, { site, domains, critical }, context);
    const state = await readCaState(paths.dir, now.toISOString());
    await writeCaState(paths, { ...state, active: active.generation, next: number, lastSeen: now.toISOString() });
    context.io.out(`made CA ${number}: ${new X509Certificate(der).subject.replace(/^CN=/, '')}`);
    caLines(context, der, domains, critical, paths.own);
    context.io.out(`  CA ${active.generation} still issues and the app keeps its certificate. Next: sudo itemlogistics-cert export-ca <folder>`);
    context.io.out('  gives ca-new.crt; put it on every device beside the current one, then: sudo itemlogistics-cert rollover --activate');
    return 0;
}

async function activate(o: Options, port: string | null, context: CertContext, l: Layout): Promise<number> {
    const now = context.now ?? new Date();
    const active = await loadCa(l);
    if (!active.state.next) throw new CertRefused('no new CA waits: sudo itemlogistics-cert rollover makes one');
    const next = await loadCa(l, { withKey: true, generation: active.state.next });
    const given = givenNames(o), before = given ? null : await currentNames(l);
    if (!given && !before) throw new CertRefused('no certificate to take the names from: give --dns and --ip');
    // Only names given here are approved, never those read from the certificate the app serves
    const names = given ?? await onlyApproved(before!, l, context);
    const approve = await approval(l, given?.dns ?? [], now);
    const issued = await issueCert(next, names, daysOf(o), context);
    const switched = await switchIn({ pfx: issued.pfx, leaf: issued.der, caCert: next.cert, port }, context, l);
    const state = await readCaState(active.paths.dir, now.toISOString());
    await writeCaState(active.paths, { ...state, active: next.generation, next: null, inUse: issued.serial, renewFailed: null, notUsed: null });
    context.io.out(`CA ${next.generation} issues from now on; the app serves its certificate on port ${switched.port}`);
    context.io.out(`  CA ${active.generation} stays in ${active.paths.own}; devices may drop it once nothing it issued is in use`);
    // The CA change is done and stays done
    await approve().catch((error: unknown) => context.io.err(`the names given were not approved: ${(error as Error).message}; `
        + `once that is repaired: sudo itemlogistics-cert use ${issued.serial}`));
    return 0;
}

/** `export --with-key <folder>`: the CA that issues, with its key, in a .p12 under a passphrase from the terminal. */
export async function exportWithKey(folder: string, context: CertContext, l: Layout): Promise<number> {
    const ca = await loadCa(l, { withKey: true });
    const s = await stat(folder).catch((error: unknown) => {
        throw new CertRefused(`${folder}: ${errno(error) === 'ENOENT' ? 'no such folder' : (error as Error).message}`);
    });
    if (!s.isDirectory()) throw new CertRefused(`${folder} is not a folder`);
    const file = join(folder, `itemlogistics-ca-${ca.generation}.p12`);
    if (await lstatOrNull(file)) throw new CertRefused(`${file} exists already; remove it or choose another folder`);
    const passphrase = await newPassphrase(context.prompt ?? terminalPrompt, 'the CA key export');
    if (passphrase === null) throw new CertRefused('the passphrase is asked on the terminal only; run this at a terminal');
    const p12 = pkcs12({ key: ca.key!, cert: ca.cert, chain: [], password: passphrase, iterations: EXPORT_ITERATIONS });
    const back = readPkcs12(p12, passphrase);
    if (!back.key || !new X509Certificate(ca.cert).checkPrivateKey(back.key)) throw new Error('the export does not read back');
    await writeNew(file, p12, 0o600);
    await syncDir(folder).catch(() => {});
    context.io.out(`wrote ${file}: the key of CA ${ca.generation} (${fingerprint(ca.cert)}) under the passphrase`);
    context.io.out('  keep it offline and the passphrase apart from it; restore on a new server: sudo itemlogistics-cert init --from <file>');
    if (ca.state.next) context.io.out(`  CA ${ca.state.next} waits for --activate and is not in this file; export again after it`);
    return 0;
}
