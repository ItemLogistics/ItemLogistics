// `use [<serial>]` switches a certificate of the local CA into the app, `import` a company certificate, and
// `renew-if-due` (the nightly timer) a new one of the local CA when the served one has under 60 days left
// (docs/https-local-ca.md). All three hold the update lock and refuse while an update run is open; renew-if-due skips
// then instead (it waits for a request from the browser to end first), leaves an imported certificate alone, changes
// nothing while the app's settings have HTTPS off or on Let's Encrypt, and does not restart the app for a certificate
// that cannot get longer (it ends with the CA already).
import { createPrivateKey, X509Certificate, type KeyObject } from 'node:crypto';
import { join } from 'node:path';
import { createSecureContext } from 'node:tls';
import { ipAddress, NameRefused } from '../tls/names.ts';
import { pkcs12 } from '../tls/pkcs12.ts';
import { Pkcs12Error, readPkcs12 } from '../tls/pkcs12-read.ts';
import { fingerprint, SERVER_DAYS, serialOf, subjectAltNames, validity } from '../tls/x509.ts';
import { DAY, daysLeft, daysText, type CertContext, type Options } from './cert-args.ts';
import { issueCert } from './cert-issue.ts';
import { fillLocked, locked, noteLocked } from './cert-lock.ts';
import { approval, onlyApproved } from './cert-names.ts';
import { cn, leafOf, servedCertificate } from './cert-served.ts';
import {
    caFolder, CertRefused, issuerAmong, loadAllCas, loadCa, pemBody, readBytes, readCaState, refuseWhileUpdating, WEB_MARK, writeCaState, type Ca, type CaState,
} from './cert-store.ts';
import { httpsStatus, switchIn, type Switched } from './cert-switch.ts';
import { terminalPrompt } from './cert-tty.ts';
import { lstatOrNull, readSmall } from './files.ts';
import { takeLockAfterWeb } from './lock.ts';
import type { Layout } from './paths.ts';
import { systemctl } from './service.ts';
import { UpdateRefused } from './verify.ts';

/** Days before the end from which renew-if-due renews (docs/offline-updates.md, section 7.2). */
export const RENEW_DAYS = 60;
const SERVER_AUTH = '1.3.6.1.5.5.7.3.1';

/** --port, checked before anything stops (server.mjs checks it again). */
export function portOf(o: Options): string | null {
    const text = o.values.get('--port')?.[0];
    if (text === undefined) return null;
    const n = Number(text);
    if (!/^\d{1,5}$/.test(text) || n < 1 || n > 65535 || n === 80 || n === 5050) {
        throw new NameRefused(`--port ${JSON.stringify(text)}: a port from 1 to 65535 other than 80 and 5050 (the app's plain HTTP)`);
    }
    return String(n);
}

const done = (context: CertContext, what: string, der: Buffer, switched: Switched): void => {
    const { port } = switched;
    const { notAfter } = validity(der);
    context.io.out(`the app serves ${what} on port ${port}: ${cn(new X509Certificate(der).subject)}, valid to ${notAfter.toISOString().slice(0, 10)}`);
    const kept = switched.keptPrev ? '; the earlier certificate is kept as https.pfx.prev' : '';
    context.io.out(`  SHA-256 fingerprint ${fingerprint(der)}${kept}`);
};

/**
 * Forgets what a night noted, a failed renewal or a certificate not in use: over once another one is served or none is due.
 * inUse: the certificate of the local CA that is served from now on.
 */
export async function forgetNight(l: Layout, now: Date, inUse?: string): Promise<void> {
    if ((await lstatOrNull(l.ca)) === null) return;
    const paths = await caFolder(l);
    const state = await readCaState(paths.dir, now.toISOString());
    if (state.renewFailed || state.notUsed || (inUse !== undefined && state.inUse !== inUse)) {
        await writeCaState(paths, { ...state, renewFailed: null, notUsed: null, ...(inUse === undefined ? {} : { inUse }) });
    }
}

/** The same after a switch, which is done and stays done when the record cannot be written. */
const noteAfterSwitch = (context: CertContext, l: Layout, inUse?: string): Promise<void> =>
    forgetNight(l, context.now ?? new Date(), inUse).catch((error: unknown) =>
        context.io.err(`the switch was not recorded in state.json: ${(error as Error).message}`));

/**
 * `use [<serial>]`: an issued certificate (default: the last) into the app. Naming the serial approves its names, also one
 * that was taken out since, but not those of a certificate that was asked for in the browser.
 */
export async function use(o: Options, context: CertContext, l: Layout): Promise<number> {
    const port = portOf(o);
    return await locked(l, 'use', context, async () => {
        const cas = await loadAllCas(l);
        const active = await loadCa(l);
        const serial = o.words[0]?.toLowerCase() ?? active.state.lastIssued;
        if (!serial) throw new CertRefused('nothing issued yet: sudo itemlogistics-cert issue');
        const dir = active.paths.serial(serial);
        const text = await readSmall(join(dir, 'server.crt')).catch(() => null);
        if (text === null) throw new CertRefused(`${dir} holds no certificate`);
        const der = pemBody(text);
        const issuer = issuerAmong(der, cas);
        if (!issuer) throw new CertRefused(`the certificate in ${dir} was not issued by this server's CA`);
        if (issuer.generation === active.state.next) {
            throw new CertRefused(`it was issued by CA ${issuer.generation}, which waits: sudo itemlogistics-cert rollover --activate`);
        }
        if (validity(der).notAfter <= (context.now ?? new Date())) throw new CertRefused(`it ended on ${validity(der).notAfter.toISOString()}`);
        const pfx = await readBytes(join(dir, 'https.pfx'));
        const approves = o.words[0] !== undefined && await lstatOrNull(join(dir, WEB_MARK)) === null;
        const approve = approves ? await approval(l, subjectAltNames(der).dns, context.now ?? new Date()) : null;
        const switched = await switchIn({ pfx, leaf: der, caCert: issuer.cert, port }, context, l);
        done(context, `the local CA's certificate ${serial}`, der, switched);
        await approve?.().catch((error: unknown) => context.io.err(`its names were not approved: ${(error as Error).message}`));
        await noteAfterSwitch(context, l, serial);
        return 0;
    });
}

/** The DER certificates of a PEM text, in order. */
function pemCerts(text: string, file: string): Buffer[] {
    const blocks = [...text.matchAll(/-----BEGIN CERTIFICATE-----\r?\n([A-Za-z0-9+/=\r\n]+?)-----END CERTIFICATE-----/g)];
    if (blocks.length === 0) throw new CertRefused(`${file} holds no PEM certificate`);
    return blocks.map((m) => Buffer.from(m[1]!.replace(/\s/g, ''), 'base64'));
}

/** The private key of a PEM text; an encrypted one asks for its passphrase on the terminal. */
async function pemKey(text: string, file: string, context: CertContext): Promise<KeyObject> {
    // An encrypted key (BEGIN ENCRYPTED PRIVATE KEY, or Proc-Type: 4,ENCRYPTED) needs its passphrase.
    if (!/-----BEGIN ENCRYPTED PRIVATE KEY-----|Proc-Type: 4,ENCRYPTED/.test(text)) {
        try {
            return createPrivateKey(text);
        } catch {
            throw new CertRefused(`${file} holds no private key that can be read`);
        }
    }
    const passphrase = await (context.prompt ?? terminalPrompt)(`Passphrase of ${file}: `);
    if (passphrase === null) throw new CertRefused(`${file} is encrypted and its passphrase is asked on the terminal only`);
    try {
        return createPrivateKey({ key: text, passphrase });
    } catch {
        throw new CertRefused(`the passphrase does not fit ${file}`);
    }
}

/** Key, leaf and chain of the files given: a .pfx, or cert.pem key.pem [chain.pem]. */
async function importFiles(files: readonly string[], context: CertContext): Promise<{ key: KeyObject; leaf: Buffer; chain: Buffer[] }> {
    if (files.length === 1) {
        const bytes = await readBytes(files[0]!);
        let content;
        try {
            content = readPkcs12(bytes, '');
        } catch (error) {
            if (!(error instanceof Pkcs12Error)) throw error;
            if (!error.wrongPassword) throw new CertRefused(`${files[0]}: ${error.message}`);
            const password = await (context.prompt ?? terminalPrompt)(`Password of ${files[0]}: `);
            if (password === null) throw new CertRefused(`${files[0]} has a password, which is asked on the terminal only`);
            try {
                content = readPkcs12(bytes, password);
            } catch (again) {
                throw new CertRefused(again instanceof Pkcs12Error && again.wrongPassword ? `the password does not fit ${files[0]}` : `${files[0]}: ${(again as Error).message}`);
            }
        }
        const leaf = leafOf(content.certs);
        if (!content.key || !leaf) throw new CertRefused(`${files[0]} does not hold a certificate with its private key`);
        return { key: content.key, leaf, chain: content.certs.map((c) => c.der).filter((d) => !d.equals(leaf)) };
    }
    const certs = pemCerts((await readBytes(files[0]!)).toString('utf8'), files[0]!);
    const key = await pemKey((await readBytes(files[1]!)).toString('utf8'), files[1]!, context);
    const chain = files[2] ? pemCerts((await readBytes(files[2])).toString('utf8'), files[2]) : [];
    return { key, leaf: certs[0]!, chain: [...certs.slice(1), ...chain] };
}

const selfSigned = (x: X509Certificate): boolean => x.ca && x.checkIssued(x) && x.verify(x.publicKey);

/** `import <pfx | cert.pem key.pem [chain.pem]> [--ca] [--port <n>]`: a company certificate into the app. */
export async function importCert(o: Options, context: CertContext, l: Layout): Promise<number> {
    const port = portOf(o);
    const now = context.now ?? new Date();
    const { key, leaf, chain } = await importFiles(o.words, context);
    const x = new X509Certificate(leaf);
    if (!x.checkPrivateKey(key)) throw new CertRefused('the private key does not belong to the certificate');
    if (x.ca) throw new CertRefused('that is a CA certificate, not a server certificate');
    const san = subjectAltNames(leaf);
    if (san.dns.length + san.ips.length === 0) throw new CertRefused('the certificate has no DNS name or address (subjectAltName); browsers refuse it');
    if (!(x.keyUsage ?? []).includes(SERVER_AUTH)) throw new CertRefused('the certificate is not for TLS servers (extended key usage serverAuth missing)');
    const { notBefore, notAfter } = validity(leaf);
    if (now < notBefore) throw new CertRefused(`the certificate starts only on ${notBefore.toISOString()} (or the server clock is wrong)`);
    if (now >= notAfter) throw new CertRefused(`the certificate ended on ${notAfter.toISOString()}`);
    const xs = chain.map((d) => new X509Certificate(d));
    if (!xs.some((c) => x.checkIssued(c) && x.verify(c.publicKey))) {
        context.io.out('  note: the files hold no certificate of its issuer; clients must have it (or its intermediate) already');
    }
    if ((notAfter.getTime() - notBefore.getTime()) / DAY > 825) {
        context.io.out('  note: valid for more than 825 days; Apple devices refuse such a certificate');
    }
    const root = xs.find(selfSigned);
    if (o.switches.has('--ca') && !root) throw new CertRefused('--ca: the files hold no root CA certificate (self-signed) to offer');
    const pfx = pkcs12({ key, cert: leaf, chain: xs.filter((c) => !selfSigned(c)).map((c) => Buffer.from(c.raw)) });
    createSecureContext({ pfx });
    return await locked(l, 'import', context, async () => {
        const switched = await switchIn({ pfx, leaf, caCert: o.switches.has('--ca') ? Buffer.from(root!.raw) : null, port }, context, l);
        done(context, 'the imported certificate', leaf, switched);
        context.io.out(`  it is only watched here, never renewed: import a new one before ${notAfter.toISOString().slice(0, 10)}`
            + `${o.switches.has('--ca') ? `; ca.crt is now the company root ${cn(root!.subject)}` : ''}`);
        await noteAfterSwitch(context, l);
        return 0;
    });
}

/** `renew-if-due`: what the nightly timer runs. 0 also when it skipped or had nothing to do. */
export async function renewIfDue(context: CertContext, l: Layout): Promise<number> {
    const { io } = context;
    const now = context.now ?? new Date();
    const cas = await loadAllCas(l).catch(() => []);
    if (cas.length === 0) {
        io.out('renew-if-due: no local CA here; nothing to renew');
        return 0;
    }
    let lock;
    try {
        lock = await takeLockAfterWeb(l, 'cert renew-if-due', (line) => io.err(line), context.webWaitMs);
    } catch (error) {
        if (!(error instanceof UpdateRefused)) throw error;
        io.out(`renew-if-due: skipped: ${error.message}`);
        return 0;
    }
    try {
        try {
            await refuseWhileUpdating(l);
        } catch (error) {
            if (!(error instanceof CertRefused)) throw error;
            io.out(`renew-if-due: skipped: ${error.message}`);
            return 0;
        }
        try {
            await fillLocked(l, context);
            return await renewLocked(context, l, now, cas);
        } finally {
            await noteLocked(l, context);
        }
    } finally {
        await lock.release();
    }
}

/** The renewal itself, under the lock; a failure (or a renewal the CA's end makes useless) is recorded for status. */
async function renewLocked(context: CertContext, l: Layout, now: Date, cas: readonly Ca[]): Promise<number> {
    const { io } = context;
    const active = await loadCa(l, { withKey: true });
    const at = now.toISOString();
    const note = async (night: Pick<CaState, 'renewFailed' | 'notUsed' | 'inUse'>): Promise<void> =>
        writeCaState(active.paths, { ...await readCaState(active.paths.dir, at), renewFailed: null, notUsed: null, ...night });
    const record = (message: string): Promise<void> => note({ renewFailed: { at, message: message.slice(0, 500) } });
    const served = await servedCertificate(l, cas);
    if (served.kind !== 'cert' || !served.issuer) {
        io.out(`renew-if-due: nothing to renew: ${served.kind === 'none' ? 'the app serves no certificate (sudo itemlogistics-cert use)'
            : served.kind === 'unreadable' ? served.why : `the served certificate was issued by ${cn(new X509Certificate(served.der).issuer)}, `
                + 'not by the local CA: it is only watched'}`);
        await forgetNight(l, now);
        return 0;
    }
    try {
        const left = daysLeft(now, validity(served.der).notAfter);
        if (left >= RENEW_DAYS) {
            io.out(`renew-if-due: not due: the served certificate ${serialOf(served.der)} has ${daysText(left)} left (renewal from ${RENEW_DAYS})`);
            await forgetNight(l, now);
            return 0;
        }
        // use-local would turn HTTPS on and set it to manual, whatever an admin chose since.
        const settings = await httpsStatus(l, context.systemctl ?? systemctl(l));
        if (settings && (!settings.enabled || settings.mode !== 'manual')) {
            const why = settings.enabled ? "HTTPS uses Let's Encrypt" : 'HTTPS is off in the settings';
            io.out(`renew-if-due: nothing to renew: ${why}`);
            await note({ notUsed: { at, why } });
            return 0;
        }
        // A certificate ends with its CA at the latest: once the served one does, a new one would only restart the app.
        const caEnd = validity(active.cert).notAfter;
        if (caEnd <= validity(served.der).notAfter) {
            const message = `the CA ends on ${caEnd.toISOString().slice(0, 10)}: renewal cannot extend the certificate; `
                + `${active.state.next ? '' : 'sudo itemlogistics-cert rollover, then '}sudo itemlogistics-cert rollover --activate`;
            io.out(`renew-if-due: not renewed: ${message}`);
            await record(message);
            return 0;
        }
        const san = subjectAltNames(served.der);
        io.out(`renew-if-due: the served certificate has ${left < 0 ? 'ended' : `${daysText(left)} left`}; renewing`);
        const names = await onlyApproved({ dns: san.dns, ips: san.ips.map(ipAddress) }, l, context);
        const issued = await issueCert(active, names, SERVER_DAYS.default, context);
        const switched = await switchIn({ pfx: issued.pfx, leaf: issued.der, caCert: active.cert, port: null }, context, l);
        await note({ inUse: issued.serial });
        done(context, `the renewed certificate ${issued.serial}`, issued.der, switched);
        return 0;
    } catch (error) {
        await record((error as Error).message).catch(() => {});
        throw error;
    }
}
