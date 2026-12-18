// itemlogistics-cert (docs/offline-updates.md, section 7; docs/https-local-ca.md): the local CA of an air-gapped
// server. The wrapper runs `update.mjs cert ...` as root with an empty environment. This version makes the CA, issues
// server certificates into the CA folder and shows and exports them; switching a certificate into the app, renewal,
// import and the CA change come later (PH1b).
import { createHash, generateKeyPairSync, X509Certificate } from 'node:crypto';
import { mkdir, readFile as readTextFile, stat } from 'node:fs/promises';
import { hostname, networkInterfaces } from 'node:os';
import { join } from 'node:path';
import { createSecureContext } from 'node:tls';
import { NameRefused, defaultNames, dnsPermitted, ipAddress, inRange, type DefaultNames, type HostFacts } from '../tls/names.ts';
import { pkcs12 } from '../tls/pkcs12.ts';
import {
    caCertificate, fingerprint, issuerOf, newSerial, pem, SERVER_DAYS, serverTbs, signCertificate, SITE, subjectAltNames, validity,
} from '../tls/x509.ts';
import {
    caFolder, CertRefused, checkFolder, loadCa, pemBody, refuseWhileUpdating, writeCaState, writeNew, type Ca, type CaInfo,
} from './cert-store.ts';
import { certWarnings } from './cert-warnings.ts';
import { errno, lstatOrNull, readSmall, syncDir } from './files.ts';
import { takeLock } from './lock.ts';
import type { Io } from './log.ts';
import { layout, type Layout } from './paths.ts';
import { UpdateRefused } from './verify.ts';

export const CERT_USAGE = `usage: itemlogistics-cert init [--site <name>] [--domain <suffix or short name>]... [--constraints-not-critical]
       itemlogistics-cert issue [--dns <name>]... [--ip <address>]... [--days <${SERVER_DAYS.min}-${SERVER_DAYS.max}>]
       itemlogistics-cert status
       itemlogistics-cert export-ca <folder>
  init       makes the local CA once (ECDSA P-256, 10 years), limited to the given domains and the server's short
             name and to the private address ranges; defaults: the host name as site, the domain of its full name
  issue      issues a server certificate for the names given (default: the host name, its full name and the
             server's private addresses) into the CA folder, with the .pfx for the app; ${SERVER_DAYS.default} days by default
  status     shows the CA and the last issued certificate, with warnings before they end
  export-ca  writes ca.crt, ca.pem and ca-fingerprint.txt into the folder (a USB stick), for the client devices`;

export interface CertContext {
    readonly root: string;
    readonly io: Io;
    /** Test builds only (IL_TEST_NOW): the clock. */
    readonly now?: Date;
    /** Tests only: the host's name, /etc/hosts and interfaces. */
    readonly host?: HostFacts;
}

interface Options {
    readonly words: string[];
    readonly values: Map<string, string[]>;
    readonly switches: Set<string>;
}

const VALUED = new Set(['--site', '--domain', '--dns', '--ip', '--days']);

function parse(args: readonly string[]): Options | null {
    const words: string[] = [];
    const values = new Map<string, string[]>();
    const switches = new Set<string>();
    for (let i = 0; i < args.length; i++) {
        const arg = args[i]!;
        const [flag = '', inline] = arg.startsWith('--') && arg.includes('=') ? [arg.slice(0, arg.indexOf('=')), arg.slice(arg.indexOf('=') + 1)] : [arg];
        if (VALUED.has(flag)) {
            const value = inline ?? args[++i];
            if (value === undefined) return null;
            const given = flag === '--site' ? [value] : value.split(',').filter(Boolean);
            // An empty value (--domain=) is wrong use, not "none": it would drop the default silently.
            if (given.length === 0 || given[0] === '') return null;
            values.set(flag, [...(values.get(flag) ?? []), ...given]);
        } else if (arg.startsWith('-')) {
            switches.add(arg);
        } else {
            words.push(arg);
        }
    }
    return { words, values, switches };
}

async function hostFacts(context: CertContext): Promise<HostFacts> {
    if (context.host) return context.host;
    const hosts = await readTextFile(join(context.root, 'etc/hosts'), 'utf8').catch(() => null);
    return { hostname: hostname(), hosts, interfaces: networkInterfaces() };
}

/**
 * Single-label suffixes init takes from the host's full name without asking: private-use names only. Any other one
 * (inventar.de gives "de") would let a stolen CA key pose as every site under a public suffix.
 */
const PRIVATE_SUFFIXES: ReadonlySet<string> = new Set(['lan', 'local', 'home', 'internal', 'localdomain', 'intranet', 'corp', 'private']);

/** The default site: the short host name, cut to the 30 characters a site name may have. */
const defaultSite = (shortName: string | null): string => shortName?.slice(0, 30).replace(/-+$/, '') || 'server';

const day = (date: Date): string => date.toISOString().replace('T', ' ').replace(/\.\d+Z$/, ' UTC');

async function init(o: Options, context: CertContext, l: Layout): Promise<number> {
    const { io } = context;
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
    const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
    const serial = newSerial();
    const der = caCertificate({ key: privateKey, site, now, domains, critical, serial });
    const x509 = new X509Certificate(der);
    if (!x509.ca || !x509.verify(publicKey) || !x509.checkPrivateKey(privateKey)) throw new Error('the new CA certificate does not check out');

    // ca.key first and with O_EXCL: a second init stops here, before anything else is written.
    await writeNew(paths.key, privateKey.export({ type: 'pkcs8', format: 'pem' }), 0o600).catch((error: unknown) => {
        if (error instanceof CertRefused) {
            throw new CertRefused('a local CA exists here already (ca.key); init makes one CA only. A CA change comes with '
                + 'cert rollover in a later version (docs/https-local-ca.md)');
        }
        throw error;
    });
    await writeNew(paths.crt, der, 0o644);
    await writeNew(paths.pem, pem('CERTIFICATE', der), 0o644);
    const info: CaInfo = {
        format: 1, site, created: now.toISOString(), domains, critical, serial: serial.toString('hex'), fingerprint: fingerprint(der),
    };
    await writeCaState(paths, { format: 1, lastIssued: null, lastSeen: now.toISOString() });
    // ca.json last: the CA counts as made once it is there (loadCa).
    await writeNew(paths.info, `${JSON.stringify(info, null, 2)}\n`, 0o644);
    await syncDir(paths.dir);

    const { notBefore, notAfter } = validity(der);
    io.out(`made the local CA: ${x509.subject.replace(/^CN=/, '')}`);
    io.out(`  valid ${day(notBefore)} to ${day(notAfter)}`);
    io.out(`  names: ${domains.join(', ')} and below them; addresses 10.0.0.0/8, 172.16.0.0/12, 192.168.0.0/16, fc00::/7`
        + `${critical ? '' : ' (constraints not critical)'}`);
    io.out(`  SHA-256 fingerprint ${info.fingerprint}`);
    io.out(`  in ${paths.dir}; next: sudo itemlogistics-cert issue`);
    return 0;
}

/** The names of an issue without --dns and --ip: the server's own, those inside the CA's names. */
function defaultsInside(defaults: DefaultNames, ca: Ca, io: Io): { dns: string[]; ips: Buffer[] } {
    const issuer = issuerOf(ca.cert);
    const dns = [defaults.shortName, defaults.fqdn].filter((n): n is string => n !== null);
    const inside = dns.filter((n) => dnsPermitted(n, issuer.dns));
    for (const n of dns) if (!inside.includes(n)) io.out(`  left out: ${n} (outside the CA's names ${issuer.dns.join(', ')})`);
    for (const s of defaults.skipped) io.out(`  left out: ${s}`);
    const ips = defaults.addresses.map(ipAddress).filter((ip) => issuer.ranges.some((r) => inRange(ip, r)));
    return { dns: inside, ips };
}

async function issue(o: Options, context: CertContext, l: Layout): Promise<number> {
    const daysText = o.values.get('--days')?.at(-1) ?? String(SERVER_DAYS.default);
    if (!/^\d{1,4}$/.test(daysText)) throw new NameRefused(`--days ${JSON.stringify(daysText)}: a whole number of days`);
    // The update lock, taken without waiting (init stays without it, for install.sh): an apply that started meanwhile
    // would back up half-written files of issued/, and a rollback would put them back.
    const lock = await takeLock(l, 'cert issue', (line) => context.io.err(line));
    try {
        await refuseWhileUpdating(l);
        return await issueLocked(o, Number(daysText), context, l);
    } finally {
        await lock.release();
    }
}

async function issueLocked(o: Options, days: number, context: CertContext, l: Layout): Promise<number> {
    const { io } = context;
    const now = context.now ?? new Date();
    const ca = await loadCa(l, { withKey: true });
    const given = o.values.has('--dns') || o.values.has('--ip');
    const names = given
        ? { dns: o.values.get('--dns') ?? [], ips: (o.values.get('--ip') ?? []).map(ipAddress) }
        : defaultsInside(defaultNames(await hostFacts(context)), ca, io);

    const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
    const serial = newSerial();
    const plan = serverTbs({ issuer: issuerOf(ca.cert), publicKey, dns: names.dns, ips: names.ips, days, now, serial });
    const der = signCertificate(plan.tbs, ca.key!);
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
    await writeNew(join(dir, 'server.crt'), pem('CERTIFICATE', der), 0o644);
    await writeNew(join(dir, 'server.key'), privateKey.export({ type: 'pkcs8', format: 'pem' }), 0o600);
    await writeNew(join(dir, 'https.pfx'), pfx, 0o600);
    await syncDir(dir);
    await syncDir(ca.paths.issued);
    await writeCaState(ca.paths, { format: 1, lastIssued: hex, lastSeen: now.toISOString() });

    const san = subjectAltNames(der);
    io.out(`issued ${leaf.subject.replace(/^CN=/, '')} (serial ${hex})`);
    io.out(`  names: ${[...san.dns, ...san.ips].join(', ')}`);
    io.out(`  valid ${day(plan.notBefore)} to ${day(plan.notAfter)}`);
    if (plan.clipped) io.out('  ends with the CA: the CA ends before the days asked for; plan the CA change');
    io.out(`  SHA-256 fingerprint ${fingerprint(der)}`);
    io.out(`  in ${dir} (server.crt, server.key, https.pfx without a password)`);
    io.out('  the app does not use it yet: switching it in comes with a later version (docs/https-local-ca.md)');
    return 0;
}

/** The last issued certificate; 'missing' when state.json names one whose server.crt is gone. */
async function lastIssued(ca: Ca): Promise<Buffer | null | 'missing'> {
    if (!ca.state.lastIssued) return null;
    const text = await readSmall(join(ca.paths.serial(ca.state.lastIssued), 'server.crt'));
    return text === null ? 'missing' : pemBody(text);
}

async function status(context: CertContext, l: Layout): Promise<number> {
    const { io } = context;
    const now = context.now ?? new Date();
    const ca = await loadCa(l);
    const caTimes = validity(ca.cert);
    const issuer = issuerOf(ca.cert);
    io.out(`CA:        ${new X509Certificate(ca.cert).subject.replace(/^CN=/, '')}`);
    io.out(`           valid ${day(caTimes.notBefore)} to ${day(caTimes.notAfter)}`);
    io.out(`           names ${issuer.dns.join(', ')}; addresses 10.0.0.0/8, 172.16.0.0/12, 192.168.0.0/16, fc00::/7`
        + `${ca.info.critical ? '' : ' (constraints not critical)'}`);
    io.out(`           SHA-256 ${fingerprint(ca.cert)}`);
    const found = await lastIssued(ca);
    const leaf = found === 'missing' ? null : found;
    if (found === 'missing') {
        io.out(`issued:    serial ${ca.state.lastIssued} (state.json), but ${join(ca.paths.serial(ca.state.lastIssued!), 'server.crt')} is missing`);
    } else if (leaf) {
        const times = validity(leaf);
        const san = subjectAltNames(leaf);
        io.out(`issued:    ${new X509Certificate(leaf).subject.replace(/^CN=/, '')} (serial ${ca.state.lastIssued})`);
        io.out(`           names ${[...san.dns, ...san.ips].join(', ')}`);
        io.out(`           valid ${day(times.notBefore)} to ${day(times.notAfter)}`);
        io.out(`           SHA-256 ${fingerprint(leaf)}`);
        io.out(`           in ${ca.paths.serial(ca.state.lastIssued!)}`);
    } else {
        io.out('issued:    none yet (sudo itemlogistics-cert issue)');
    }
    for (const line of certWarnings({ now, ca: caTimes, leaf: leaf ? validity(leaf) : null, lastSeen: new Date(ca.state.lastSeen) })) {
        io.err(`WARNING:   ${line}`);
    }
    return 0;
}

async function exportCa(folder: string, context: CertContext, l: Layout): Promise<number> {
    const ca = await loadCa(l);
    const s = await stat(folder).catch((error: unknown) => {
        throw new CertRefused(`${folder}: ${errno(error) === 'ENOENT' ? 'no such folder' : (error as Error).message}`);
    });
    if (!s.isDirectory()) throw new CertRefused(`${folder} is not a folder`);
    const files = { crt: join(folder, 'ca.crt'), pem: join(folder, 'ca.pem'), fp: join(folder, 'ca-fingerprint.txt') };
    for (const path of Object.values(files)) {
        if (await lstatOrNull(path)) throw new CertRefused(`${path} exists already; remove it or choose another folder`);
    }
    const sha = createHash('sha256').update(ca.cert).digest('hex');
    await writeNew(files.crt, ca.cert, 0o644);
    await writeNew(files.pem, pem('CERTIFICATE', ca.cert), 0o644);
    await writeNew(files.fp, `${new X509Certificate(ca.cert).subject.replace(/^CN=/, '')}\n`
        + `SHA-256 fingerprint of ca.crt, to compare on each device:\n${fingerprint(ca.cert)}\n${sha}  ca.crt\n`, 0o644);
    await syncDir(folder).catch(() => {});
    context.io.out(`wrote ${files.crt}, ${files.pem} and ${files.fp}`);
    context.io.out(`  SHA-256 fingerprint ${fingerprint(ca.cert)}`);
    return 0;
}

/** Runs `cert <command>`; 0 done, 1 refused or failed, 2 wrong use. */
export async function certCommand(args: readonly string[], context: CertContext): Promise<number> {
    const [command = '', ...rest] = args;
    const o = parse(rest);
    const wrong = (): number => {
        context.io.err(CERT_USAGE);
        return 2;
    };
    const allowed: Record<string, { flags: string[]; words: number }> = {
        init: { flags: ['--site', '--domain', '--constraints-not-critical'], words: 0 },
        issue: { flags: ['--dns', '--ip', '--days'], words: 0 },
        status: { flags: [], words: 0 },
        'export-ca': { flags: [], words: 1 },
    };
    const rule = allowed[command];
    if (!o || !rule || o.words.length !== rule.words) return wrong();
    if ([...o.values.keys(), ...o.switches].some((f) => !rule.flags.includes(f))) return wrong();
    if (command === 'init' && (o.values.get('--site')?.length ?? 0) > 1) return wrong();
    const l = layout(context.root);
    try {
        switch (command) {
            case 'init': return await init(o, context, l);
            case 'issue': return await issue(o, context, l);
            case 'status': return await status(context, l);
            default: return await exportCa(o.words[0]!, context, l);
        }
    } catch (error) {
        const refused = error instanceof CertRefused || error instanceof NameRefused || error instanceof UpdateRefused;
        context.io.err(`itemlogistics-cert: ${refused ? 'refused' : 'failed'}: ${(error as Error).message ?? String(error)}`);
        return 1;
    }
}
