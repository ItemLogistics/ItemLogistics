// A request from the browser for a certificate with other names (docs/https-local-ca.md, "Names from the browser"). It
// names DNS names and addresses, nothing else, and gets a certificate only for those this server has already: the DNS
// names somebody at the terminal approved (cert-names.ts), the server's own ones, and the addresses it has now. Making,
// changing or exporting a CA, a certificate by its serial, an import, the days, the port and the approved names
// themselves are for the terminal. web-run.ts takes the request, holds the lock and gives the answer.
import { readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { defaultNames, dnsName, ipAddress, ipText } from '../tls/names.ts';
import { fingerprint, SERVER_DAYS, serialOf, subjectAltNames, validity } from '../tls/x509.ts';
import { DAY, daysLeft, hostFacts, type CertContext } from './cert-args.ts';
import { issueCert } from './cert-issue.ts';
import { noteWhenFree } from './cert-lock.ts';
import { allowedNames, approvedNames, ownNames } from './cert-names.ts';
import { servedCertificate } from './cert-served.ts';
import { caPaths, loadAllCas, loadCa, pemBody, readCaState, SERIAL, WEB_MARK, writeCaState } from './cert-store.ts';
import { httpsStatus, refuseProxyMode, SwitchFailed, switchIn } from './cert-switch.ts';
import { forgetNight, RENEW_DAYS } from './cert-use.ts';
import { lstatOrNull, readSmall, syncDir } from './files.ts';
import type { Layout } from './paths.ts';
import { systemctl } from './service.ts';
import { refuseOpen } from './state.ts';
import { readStatus } from './status.ts';
import { refusalOf, UpdateRefused } from './verify.ts';
import type { End } from './web-close.ts';
import { runningAnswer, type Asked, type Code } from './web-files.ts';

/** With no more days left than these the CA has to be changed first: a certificate ends with its CA. */
const CA_DAYS = 30;
/** So many of the certificates made by requests stay in issued/, beside the served and the last issued one. */
export const KEPT = 10;

const refuse = (code: Code, message: string): never => {
    throw new UpdateRefused(0, message, { code });
};

/** The names in the form the certificates carry them; wildcards, wrong labels and zones are refused. */
function namesOf(asked: Asked | null): { dns: string[]; ips: string[] } {
    if (asked === null) return refuse('request', 'the request does not have the form of one for a certificate');
    try {
        return { dns: asked.dns.map(dnsName), ips: asked.ips.map((ip) => ipText(ipAddress(ip))) };
    } catch (error) {
        return refuse('request', (error as Error).message);
    }
}

const setOf = (dns: readonly string[], ips: readonly string[]): string => [...new Set([...dns, ...ips])].sort().join(' ');

/**
 * What the certificate asked for would carry, in the order of the server's own list. Refuses everything else, the first
 * check that fails names the reason. Only what it finds with the lock held counts.
 */
export async function checkCertRequest(asked: Asked | null, context: CertContext, l: Layout): Promise<{ dns: string[]; ips: string[] }> {
    const { dns, ips } = namesOf(asked);
    const now = context.now ?? new Date();

    const cas = await loadAllCas(l);
    const served = await servedCertificate(l, cas);
    if (cas.length === 0) refuse('no-ca', 'there is no local CA here (sudo itemlogistics-cert init makes one)');
    if (served.kind !== 'cert' || !served.issuer) return refuse('no-ca', 'the served certificate is not from the local CA');

    const sc = context.systemctl ?? systemctl(l);
    await refuseProxyMode(sc).catch((error: Error) => refuse('settings', error.message));
    const settings = await httpsStatus(l, sc);
    if (settings === null) refuse('settings', 'the installed version cannot say whether HTTPS is on');
    else if (!settings.enabled) refuse('settings', 'HTTPS is off in the settings');
    else if (settings.mode !== 'manual') refuse('settings', "HTTPS uses Let's Encrypt");

    const host = await hostFacts(context);
    const { addresses } = defaultNames(host);
    for (const ip of ips) if (!addresses.includes(ip)) refuse('address', `${ip} is no private address of this server`);

    const approved = await approvedNames(l, cas, now);
    const known = [...ownNames(host), ...approved];
    for (const name of dns) {
        if (!known.includes(name)) {
            refuse('name', `${name} is neither the server's own name nor approved; at the server: sudo itemlogistics-cert issue --dns ${name}`);
        }
    }
    const ca = await loadCa(l);
    const allowed = allowedNames(ca, approved, host);
    for (const name of [...dns, ...ips]) {
        if (!allowed.dns.includes(name) && !allowed.ips.includes(name)) refuse('name', `${name} lies outside the CA's names and ranges`);
    }

    const san = subjectAltNames(served.der);
    if (setOf(dns, ips) === setOf(san.dns, san.ips) && !ca.state.renewFailed && daysLeft(now, validity(served.der).notAfter) >= RENEW_DAYS) {
        refuse('same', 'the served certificate has just these names and no renewal is due');
    }
    const caEnd = validity(ca.cert).notAfter;
    if (caEnd.getTime() - now.getTime() <= CA_DAYS * DAY) {
        refuse('ca-end', `the CA ends on ${caEnd.toISOString().slice(0, 10)}; change it first: sudo itemlogistics-cert rollover`);
    }
    return { dns: allowed.dns.filter((n) => dns.includes(n)), ips: allowed.ips.filter((ip) => ips.includes(ip)) };
}

/**
 * Issues the certificate asked for and switches it into the app. The caller holds the update lock; beforeStop and
 * afterStop of the context are called on the way. Throws only before the stop: then the app was not touched.
 */
export async function changeCertificate(asked: Asked | null, context: CertContext, l: Layout): Promise<End> {
    const { dns, ips } = await checkCertRequest(asked, context, l);
    const ca = await loadCa(l, { withKey: true });
    const failed = (what: string) => (error: unknown) => context.io.err(`${what}: ${(error as Error).message}`);
    const issued = await issueCert(ca, { dns, ips: ips.map(ipAddress) }, SERVER_DAYS.default, context, { web: true });
    try {
        await switchIn({ pfx: issued.pfx, leaf: issued.der, caCert: ca.cert, port: null }, context, l);
        // The switch is done and stays done when the record cannot be written. With it a failed renewal is over.
        await readCaState(ca.paths.dir, ca.state.lastSeen)
            .then((state) => writeCaState(ca.paths, { ...state, lastIssued: issued.serial, inUse: issued.serial, renewFailed: null, notUsed: null }))
            .catch(failed('the new certificate was not recorded as the last issued one and the one in use'));
        return { result: 'changed', message: `the app serves a new certificate for ${[...dns, ...ips].join(', ')}` };
    } catch (error) {
        if (!(error instanceof SwitchFailed)) throw error;
        const { back, started, refusal, message } = error;
        const reason = refusal ? refusalOf(refusal) : { code: started ? 'start' as const : 'other' as const };
        return { result: !back ? 'failed' : refusal ? 'refused' : 'rolled-back', message, ...reason };
    } finally {
        await pruneWebCertificates(l).catch(failed('older certificates were not removed'));
    }
}

/**
 * After a request that was killed while the app was stopped, before its answer is ended: status.json gets the certificate that
 * is in place now, and when that is another one than before, a failed renewal is over. Not while somebody holds the lock. booting: as for noteLocked.
 */
export async function noteKilled(l: Layout, context: CertContext, booting = false): Promise<void> {
    const answer = await runningAnswer(l.webFile);
    if (answer?.kind !== 'cert' || !answer.stopped) return;
    await noteWhenFree(l, context, 'cert web', async () => {
        await refuseOpen(l);
        const before = (await readStatus(l))?.certificates?.details?.fingerprint;
        const served = await servedCertificate(l, await loadAllCas(l));
        if (before && served.kind === 'cert' && served.issuer && fingerprint(served.der) !== before) await forgetNight(l, context.now ?? new Date());
    }, booting);
}

/**
 * Removes the older certificates that requests from the browser made (the mark in their folder), all but the served one,
 * the last issued one, the one put into use last and the KEPT newest. What was issued at the terminal stays, also when nobody has used it yet.
 */
export async function pruneWebCertificates(l: Layout): Promise<void> {
    const paths = caPaths(l);
    const cas = await loadAllCas(l);
    const served = await servedCertificate(l, cas);
    const keep = [cas[0]?.state.lastIssued, cas[0]?.state.inUse, served.kind === 'cert' ? serialOf(served.der) : null];
    const made: { serial: string; from: number }[] = [];
    for (const serial of (await readdir(paths.issued)).filter((name) => SERIAL.test(name))) {
        const dir = paths.serial(serial);
        if (!(await lstatOrNull(dir))?.isDirectory() || await lstatOrNull(join(dir, WEB_MARK)) === null) continue;
        // One whose run was killed before it had a certificate is the oldest
        const from = await readSmall(join(dir, 'server.crt')).then((text) => (text === null ? 0 : validity(pemBody(text)).notBefore.getTime())).catch(() => 0);
        made.push({ serial, from });
    }
    made.sort((a, b) => b.from - a.from);
    for (const { serial } of made.slice(KEPT).filter((m) => !keep.includes(m.serial))) {
        const dir = paths.serial(serial);
        // The certificate first, and on the disk: without the mark a half removed folder must not look like one of the terminal
        await rm(join(dir, 'server.crt'), { force: true });
        await syncDir(dir);
        await rm(dir, { recursive: true, force: true });
    }
}
