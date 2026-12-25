// itemlogistics-cert (docs/offline-updates.md, section 7; docs/https-local-ca.md): the local CA of an air-gapped
// server. The wrapper runs `update.mjs cert ...` as root with an empty environment. The commands live in cert-ca.ts
// (init, rollover, export --with-key), cert-issue.ts (issue), cert-use.ts (use, import, renew-if-due) and here
// (names, status, export-ca); switching a certificate into the app is cert-switch.ts.
import { createHash, X509Certificate } from 'node:crypto';
import { stat } from 'node:fs/promises';
import { join } from 'node:path';
import { NameRefused } from '../tls/names.ts';
import { fingerprint, issuerOf, pem, SERVER_DAYS, subjectAltNames, validity } from '../tls/x509.ts';
import { day, hostFacts, parse, type CertContext, type Options } from './cert-args.ts';
import { exportWithKey, init, rollover } from './cert-ca.ts';
import { issue } from './cert-issue.ts';
import { locked } from './cert-lock.ts';
import { approvedNames, ownNames, removeName } from './cert-names.ts';
import { certReport } from './cert-served.ts';
import { CertRefused, loadAllCas, loadCa, pemBody, writeNew, type Ca } from './cert-store.ts';
import { PassphraseRefused } from './cert-tty.ts';
import { importCert, renewIfDue, use } from './cert-use.ts';
import { errno, lstatOrNull, readSmall, syncDir } from './files.ts';
import { layout, type Layout } from './paths.ts';
import { UpdateRefused } from './verify.ts';

export type { CertContext } from './cert-args.ts';

export const CERT_USAGE = `usage: itemlogistics-cert init [--site <name>] [--domain <suffix or short name>]... [--constraints-not-critical]
       itemlogistics-cert init --from <ca.p12>
       itemlogistics-cert issue [--dns <name>]... [--ip <address>]... [--days <${SERVER_DAYS.min}-${SERVER_DAYS.max}>]
       itemlogistics-cert use [<serial>] [--port <https port>]
       itemlogistics-cert import <file.pfx | cert.pem key.pem [chain.pem]> [--ca] [--port <https port>]
       itemlogistics-cert renew-if-due
       itemlogistics-cert rollover [--site <name>] [--domain <suffix>]... [--constraints-not-critical]
       itemlogistics-cert rollover --activate [--dns <name>]... [--ip <address>]... [--port <https port>]
       itemlogistics-cert names [--remove <name>]
       itemlogistics-cert status
       itemlogistics-cert export-ca <folder>
       itemlogistics-cert export --with-key <folder>
  init          makes the local CA once (ECDSA P-256, 10 years), limited to the given domains and the server's short
                name and to the private address ranges; --from restores an exported CA on a new server
  issue         issues a server certificate for the names given (default: the host name, its full name and the
                server's private addresses) into the CA folder; ${SERVER_DAYS.default} days by default
  use           switches an issued certificate (default: the last) into the app: stops it, writes https.pfx and
                ca.crt, sets manual HTTPS, starts it and checks that it serves the certificate, else goes back
  import        switches a company certificate into the app the same way (never renewed here); --ca offers its root
  renew-if-due  issues and switches in a new certificate when the served one has under 60 days left (the timer)
  rollover      makes the next CA beside the current one; --activate moves the server certificate to it
  names         lists the approved names: a renewal keeps only these and the server's own; issue and use <serial>
                approve the names of their certificate, --remove takes one out
  status        shows the CAs, the last issued and the served certificate, with warnings
  export-ca     writes ca.crt, ca.pem and ca-fingerprint.txt into the folder (a USB stick), for the client devices
  export        --with-key: the CA with its key in a .p12 under a passphrase asked on the terminal`;

const name = (der: Buffer): string => new X509Certificate(der).subject.replace(/^CN=/, '');

function caLines(io: CertContext['io'], label: string, ca: Ca): void {
    const times = validity(ca.cert);
    io.out(`${label.padEnd(11)}${name(ca.cert)}`);
    io.out(`           valid ${day(times.notBefore)} to ${day(times.notAfter)}`);
    io.out(`           names ${issuerOf(ca.cert).dns.join(', ')}; addresses 10.0.0.0/8, 172.16.0.0/12, 192.168.0.0/16, fc00::/7`
        + `${ca.info.critical ? '' : ' (constraints not critical)'}`);
    io.out(`           SHA-256 ${fingerprint(ca.cert)}`);
}

/** `names`: the approved names; `names --remove <name>` takes one out. */
async function names(o: Options, context: CertContext, l: Layout): Promise<number> {
    const { io } = context;
    const now = context.now ?? new Date();
    await loadCa(l);
    const own = ownNames(await hostFacts(context));
    const remove = o.values.get('--remove')?.[0];
    if (remove === undefined) {
        const approved = await approvedNames(l, await loadAllCas(l), now);
        io.out(approved.length > 0 ? 'approved names:' : 'approved names: none');
        for (const n of approved) io.out(`  ${n}`);
        io.out(`the server's own, without approval: ${own.join(', ') || 'none'}`);
        return 0;
    }
    return await locked(l, 'names', context, async () => {
        const gone = await removeName(l, remove, now);
        io.out(`${gone} is no longer approved`);
        io.out('  a served certificate with this name keeps it until a new one is issued: sudo itemlogistics-cert issue, then use');
        if (own.includes(gone)) io.out('  it is also the server\'s own name, which needs no approval: a renewal keeps it');
        return 0;
    });
}

async function status(context: CertContext, l: Layout): Promise<number> {
    const { io } = context;
    const now = context.now ?? new Date();
    const ca = await loadCa(l);
    caLines(io, ca.generation > 1 ? `CA ${ca.generation}:` : 'CA:', ca);
    if (ca.state.next) {
        caLines(io, `new CA ${ca.state.next}:`, await loadCa(l, { generation: ca.state.next }));
        io.out('           waits: put it on every device (export-ca), then sudo itemlogistics-cert rollover --activate');
    }
    const last = ca.state.lastIssued;
    const text = last ? await readSmall(join(ca.paths.serial(last), 'server.crt')) : null;
    if (last && text === null) {
        io.out(`issued:    serial ${last} (state.json), but ${join(ca.paths.serial(last), 'server.crt')} is missing`);
    } else if (last && text) {
        const leaf = pemBody(text);
        const times = validity(leaf);
        const san = subjectAltNames(leaf);
        io.out(`issued:    ${name(leaf)} (serial ${last})`);
        io.out(`           names ${[...san.dns, ...san.ips].join(', ')}`);
        io.out(`           valid ${day(times.notBefore)} to ${day(times.notAfter)}`);
        io.out(`           SHA-256 ${fingerprint(leaf)}`);
        io.out(`           in ${ca.paths.serial(last)}`);
    } else {
        io.out('issued:    none yet (sudo itemlogistics-cert issue)');
    }
    const report = await certReport(l, now, context.host);
    io.out(`served:    ${report.served}`);
    for (const line of report.warnings) io.err(`WARNING:   ${line}`);
    return 0;
}

async function exportCa(folder: string, context: CertContext, l: Layout): Promise<number> {
    const ca = await loadCa(l);
    const next = ca.state.next ? await loadCa(l, { generation: ca.state.next }) : null;
    const s = await stat(folder).catch((error: unknown) => {
        throw new CertRefused(`${folder}: ${errno(error) === 'ENOENT' ? 'no such folder' : (error as Error).message}`);
    });
    if (!s.isDirectory()) throw new CertRefused(`${folder} is not a folder`);
    const files = { crt: join(folder, 'ca.crt'), pem: join(folder, 'ca.pem'), fp: join(folder, 'ca-fingerprint.txt') };
    const newFiles = { crt: join(folder, 'ca-new.crt'), pem: join(folder, 'ca-new.pem') };
    for (const path of [...Object.values(files), ...(next ? Object.values(newFiles) : [])]) {
        if (await lstatOrNull(path)) throw new CertRefused(`${path} exists already; remove it or choose another folder`);
    }
    const lines = (der: Buffer, file: string) =>
        `${name(der)}\nSHA-256 fingerprint of ${file}, to compare on each device:\n${fingerprint(der)}\n`
        + `${createHash('sha256').update(der).digest('hex')}  ${file}\n`;
    await writeNew(files.crt, ca.cert, 0o644);
    await writeNew(files.pem, pem('CERTIFICATE', ca.cert), 0o644);
    if (next) {
        await writeNew(newFiles.crt, next.cert, 0o644);
        await writeNew(newFiles.pem, pem('CERTIFICATE', next.cert), 0o644);
    }
    await writeNew(files.fp, lines(ca.cert, 'ca.crt') + (next
        ? `\nThe new CA (rollover): put it on every device beside the one above.\n${lines(next.cert, 'ca-new.crt')}` : ''), 0o644);
    await syncDir(folder).catch(() => {});
    context.io.out(`wrote ${files.crt}, ${files.pem} and ${files.fp}`);
    context.io.out(`  SHA-256 fingerprint ${fingerprint(ca.cert)}`);
    if (next) context.io.out(`  and the new CA ${next.generation}: ${newFiles.crt}, ${newFiles.pem} (SHA-256 ${fingerprint(next.cert)})`);
    return 0;
}

const ALLOWED: Record<string, { flags: string[]; words: [number, number] }> = {
    init: { flags: ['--site', '--domain', '--constraints-not-critical', '--from'], words: [0, 0] },
    issue: { flags: ['--dns', '--ip', '--days'], words: [0, 0] },
    use: { flags: ['--port'], words: [0, 1] },
    import: { flags: ['--ca', '--port'], words: [1, 3] },
    'renew-if-due': { flags: [], words: [0, 0] },
    rollover: { flags: ['--site', '--domain', '--constraints-not-critical', '--activate', '--dns', '--ip', '--days', '--port'], words: [0, 0] },
    names: { flags: ['--remove'], words: [0, 0] },
    status: { flags: [], words: [0, 0] },
    'export-ca': { flags: [], words: [1, 1] },
    export: { flags: ['--with-key'], words: [1, 1] },
};

/** Combinations the table above cannot say. */
function wrongCombination(command: string, o: Options): boolean {
    const has = (f: string) => o.values.has(f) || o.switches.has(f);
    if ((o.values.get('--site')?.length ?? 0) > 1 || (o.values.get('--port')?.length ?? 0) > 1
        || (o.values.get('--remove')?.length ?? 0) > 1) return true;
    if (command === 'init' && has('--from') && ['--site', '--domain', '--constraints-not-critical'].some(has)) return true;
    if (command === 'import' && o.words.length === 2 && o.words.every((w) => /\.(pfx|p12)$/i.test(w))) return true;
    if (command === 'rollover') {
        const making = ['--site', '--domain', '--constraints-not-critical'].some(has);
        const activating = ['--dns', '--ip', '--days', '--port'].some(has);
        if (has('--activate') ? making : activating) return true;
    }
    return command === 'export' && !has('--with-key');
}

/** Runs `cert <command>`; 0 done, 1 refused or failed, 2 wrong use. */
export async function certCommand(args: readonly string[], context: CertContext): Promise<number> {
    const [command = '', ...rest] = args;
    const o = parse(rest);
    const rule = ALLOWED[command];
    if (!o || !rule || o.words.length < rule.words[0] || o.words.length > rule.words[1]
        || [...o.values.keys(), ...o.switches].some((f) => !rule.flags.includes(f)) || wrongCombination(command, o)) {
        context.io.err(CERT_USAGE);
        return 2;
    }
    const l = layout(context.root);
    try {
        switch (command) {
            case 'init': return await init(o, context, l);
            case 'issue': return await issue(o, context, l);
            case 'use': return await use(o, context, l);
            case 'import': return await importCert(o, context, l);
            case 'renew-if-due': return await renewIfDue(context, l);
            case 'rollover': return await rollover(o, context, l);
            case 'names': return await names(o, context, l);
            case 'status': return await status(context, l);
            case 'export': return await exportWithKey(o.words[0]!, context, l);
            default: return await exportCa(o.words[0]!, context, l);
        }
    } catch (error) {
        const refused = error instanceof CertRefused || error instanceof NameRefused || error instanceof UpdateRefused
            || error instanceof PassphraseRefused;
        context.io.err(`itemlogistics-cert: ${refused ? 'refused' : 'failed'}: ${(error as Error).message ?? String(error)}`);
        return 1;
    }
}
