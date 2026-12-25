// Certificates from Let's Encrypt (#65 step 12, PR 12e): at the start the stored one, or one the server signs itself until a
// real one is there; then, once the ports are open, a look at the start and every day whether a new one is due. A new one is
// served at once, without a restart. An error is one log line and a later try (schedule.ts); it never stops the server.
//
// In the environment, for a certificate authority of one's own and for tests, not shown in the settings:
//   Https__AcmeDirectory         the address of its directory, https only; else Let's Encrypt
//   Https__AcmeCheckInterval     a time span (1.00:00:00): at least an hour against Let's Encrypt
//   Https__AcmeRetryAfterError   a time span, the first wait after an error: only for another directory, at least 5 minutes
import { X509Certificate } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { domainToASCII } from 'node:url';
import { section } from '../../front/config.ts';
import type { Outbound } from '../../lib/outbound/http.ts';
import { errorText } from '../../log.ts';
import type { Log } from '../../signin/store.ts';
import { dnsName } from '../../tls/names.ts';
import { certificateOf, type Certificate } from '../certificate.ts';
import type { Listeners, TlsConfig } from '../listen.ts';
import type { HttpsSettings } from '../settings.ts';
import { answerChallenges, chooseProtocol, endChallenge } from './challenges.ts';
import { acmeClient, AcmeError, type AcmeClient, type Account } from './client.ts';
import { newKey, temporaryCertificate } from './csr.ts';
import { acmeFiles, contextOf, pickCurrent, thumbprintOf, type AcmeCertificate, type AcmeFiles, type StoredAccount } from './files.ts';
import { findAccount, makeAccount, orderCertificate, wasRefused, type AccountState } from './order.ts';
import { checkInterval, DAY, endsSoon, firstRetry, retryDelay, timeSpan } from './schedule.ts';

export const LETS_ENCRYPT = 'https://acme-v02.api.letsencrypt.org/directory';
const POLL_MS = 2_000;
/** A certificate of its own lasts a day (csr.ts); it is made anew after this time. */
const TEMPORARY_MS = DAY / 2;

export interface AcmeOptions {
    readonly dataDir: string;
    readonly env: Readonly<Record<string, string | undefined>>;
    readonly version: string;
    readonly outbound: Outbound;
    readonly log: Log;
    /** Called with the names and the end of a new certificate once it is served, for the audit history; a failure is a warning. */
    readonly issued?: (names: readonly string[], until: Date) => Promise<void>;
    /** The tests set their own: the time between two questions how far an order is, and the waits between two checks */
    readonly poll?: number;
    readonly wait?: (ms: number, signal: AbortSignal) => Promise<void>;
}

export interface Acme {
    /** What the HTTPS port is opened with */
    readonly tls: TlsConfig & Certificate;
    /** What is served now: the certificate, then those sent with it; the same list until another one is served */
    chain(): readonly X509Certificate[];
    /** Looks after the certificate from now on, as the ports are open; resolves after stop. */
    begin(listeners: Pick<Listeners, 'swapCertificate'>): Promise<void>;
    /** Ends what runs: a request, an open challenge, the wait for the next check. */
    stop(): void;
}

/** A timer takes at most 24 days. */
async function pause(ms: number, signal: AbortSignal): Promise<void> {
    for (let left = ms; left > 0; left -= DAY) await sleep(Math.min(left, DAY), undefined, { signal });
}

/** The name as certificates carry it, in small letters and with an umlaut as xn--; null for one that no certificate can be ordered for. */
function certificateName(domain: string): string | null {
    try {
        return dnsName(domainToASCII(domain.trim()));
    } catch {
        return null;
    }
}

function readSettings({ env, log }: AcmeOptions): { directory: URL; interval: number; retry: number } {
    const read = <T>(name: string, take: (text: string) => T | null, wanted: string): T | null => {
        const text = section(env, name)?.trim() ?? '';
        const value = text === '' ? null : take(text);
        if (text !== '' && value === null) log('warn', `Let's Encrypt: ${name} is no ${wanted}, so it is left out`);
        return value;
    };
    const directory = read('Https__AcmeDirectory', (text) => {
        const url = URL.parse(text);
        return url?.protocol === 'https:' ? url : null;
    }, 'https address') ?? new URL(LETS_ENCRYPT);
    const testServer = directory.href !== LETS_ENCRYPT;
    return {
        directory,
        interval: checkInterval(read('Https__AcmeCheckInterval', timeSpan, 'time span'), testServer),
        retry: firstRetry(read('Https__AcmeRetryAfterError', timeSpan, 'time span'), testServer),
    };
}

/** The account at the authority: the stored one if it is still known there, else a new one. */
function accountKeeper(files: AcmeFiles, directory: URL, email: string | null, log: Log) {
    const emails = [email?.trim() ?? ''].filter((e) => e !== '');
    const contact = emails.map((e) => `mailto:${e}`);
    const same = (a: readonly string[], b: readonly string[]): boolean => a.join('\n').toLowerCase() === b.join('\n').toLowerCase();
    // One whose file could not be written: a new one for every try would pile up at the authority
    let unsaved: StoredAccount | null = null;

    function save(account: StoredAccount): void {
        try {
            const file = files.saveAccount(directory, account);
            unsaved = null;
            log('info', "Let's Encrypt: account saved", { account: account.id, file });
        } catch (error) {
            unsaved = account;
            log('warn', "Let's Encrypt: the account could not be saved, it is kept in memory and saved later", { account: account.id, error: errorText(error) });
        }
    }

    /** The address in the settings may have changed. The certificate does not need it, so a failure waits for the next order. */
    async function updateContact(client: AcmeClient, found: AccountState, stored: StoredAccount): Promise<void> {
        if (!same(found.contact, contact)) {
            try {
                await client.post(found.account.url!, found.account, { contact });
                log('info', "Let's Encrypt: the contact of the account was changed", { account: stored.id });
            } catch (error) {
                if (!(error instanceof AcmeError)) throw error;
                log('warn', "Let's Encrypt: the contact of the account could not be changed", { account: stored.id, error: errorText(error) });
                if (unsaved !== null) save(unsaved);
                return;
            }
        }
        if (unsaved !== null || !same(stored.emails, emails)) save({ ...stored, emails });
    }

    return async (client: AcmeClient): Promise<Account> => {
        const stored = unsaved ?? files.account(directory, (file, error) => log('warn', "Let's Encrypt: an account file cannot be read", { file, error: errorText(error) }));
        if (stored !== null) {
            try {
                const found = await findAccount(client, stored.key);
                if (found.status === 'valid') {
                    log('info', "Let's Encrypt: using the stored account", { account: stored.id });
                    await updateContact(client, found, stored);
                    return found.account;
                }
                log('warn', "Let's Encrypt: the stored account is not valid any more, making a new one", { account: stored.id, status: found.status });
            } catch (error) {
                // Every other error is tried again later
                if (!(error instanceof AcmeError && error.accountGone)) throw error;
                log('warn', "Let's Encrypt: the stored account was not accepted, making a new one", { account: stored.id, error: errorText(error) });
            }
        }
        const key = newKey();
        const { account } = await makeAccount(client, key, contact);
        const number = Number(/\/(\d{1,10})$/.exec(account.url!)?.[1] ?? 0);
        const id = number <= 2_147_483_647 ? number : 0;
        log('info', "Let's Encrypt: made an account", { account: id });
        save({ id, emails, key });
        return account;
    };
}

/** The newest valid stored certificate for the name, as it can be served, or null. */
async function loadStored(files: AcmeFiles, domain: string, log: Log): Promise<{ stored: AcmeCertificate; served: Certificate } | null> {
    try {
        const all = files.certificates((file, error) => log('warn', "Let's Encrypt: a certificate file cannot be read", { file, error: errorText(error) }));
        const stored = pickCurrent(all, domain, Date.now());
        if (stored !== null) {
            const served = await certificateOf(contextOf(stored));
            log('info', "Let's Encrypt: using the stored certificate", { domain, thumbprint: thumbprintOf(stored.cert), until: stored.cert.validToDate.toISOString() });
            return { stored, served };
        }
        log('info', "Let's Encrypt: no stored certificate yet, serving one of its own until a real one is there", { domain });
    } catch (error) {
        // It must not keep the server from starting; a new certificate is ordered then
        log('warn', "Let's Encrypt: the stored certificates cannot be used", { error: errorText(error) });
    }
    return null;
}

/** null: certificates are not ordered, as HTTPS is off, has a file of its own, or lacks the name or the consent. */
export async function openAcme({ enabled, mode, port, certPassword, domain: typed, letsencrypt }: HttpsSettings, o: AcmeOptions): Promise<Acme | null> {
    if (!enabled || mode !== 'letsencrypt' || typed === null || typed.trim() === '' || !letsencrypt.tos) return null;
    const { log } = o;
    const domain = certificateName(typed);
    if (domain === null) {
        log('warn', "Let's Encrypt: no certificate can be ordered for this name", { domain: typed });
        return null;
    }
    const { directory, interval, retry } = readSettings(o);
    const files = acmeFiles(o.dataDir, certPassword);
    const signIn = accountKeeper(files, directory, letsencrypt.email, log);
    const temporary = (): Pick<Certificate, 'certificate' | 'chain'> => {
        const { key, cert } = temporaryCertificate(domain);
        const own = new X509Certificate(cert);
        return { certificate: contextOf({ key, cert: own, issuers: [] }), chain: [own] };
    };
    const stop = new AbortController();
    const wait = o.wait ?? pause;

    const loaded = await loadStored(files, domain, log);
    let current = loaded?.stored.cert ?? null;
    const first = loaded?.served ?? temporary();
    let { chain } = first;
    /** A file from a release that did not save the chain: phones refuse the certificate alone, so a new one is due */
    let chainMissing = loaded !== null && loaded.served.missingIssuer !== null;
    answerChallenges(true);

    const check = async (listeners: Pick<Listeners, 'swapCertificate'>): Promise<void> => {
        if (current !== null && !chainMissing && !endsSoon(current.validToDate, Date.now())) return;
        log('info', current === null ? "Let's Encrypt: ordering a certificate" : "Let's Encrypt: renewing the certificate",
            { domain, until: current?.validToDate.toISOString() ?? null, chainMissing });
        const client = acmeClient({ directory, version: o.version, outbound: o.outbound, signal: stop.signal });
        const account = await signIn(client);
        const fresh = await orderCertificate({
            client, account, domain, log, poll: o.poll ?? POLL_MS, pause: (ms) => sleep(ms, undefined, { signal: stop.signal }),
        });
        listeners.swapCertificate(contextOf(fresh));
        current = fresh.cert;
        chain = [fresh.cert, ...fresh.issuers];
        chainMissing = false;
        log('info', "Let's Encrypt: a new certificate is served", { domain, thumbprint: thumbprintOf(current), until: current.validToDate.toISOString() });
        try {
            log('info', "Let's Encrypt: certificate saved", { file: files.saveCertificate(fresh) });
        } catch (error) {
            // It is served all the same; not ordering it again keeps clear of the limits of Let's Encrypt
            log('warn', "Let's Encrypt: the certificate could not be saved, it is ordered again after the next restart", { error: errorText(error) });
        }
        try {
            await o.issued?.([domain], current.validToDate);
        } catch (error) {
            log('warn', "Let's Encrypt: the new certificate is not in the audit history", { domain, error: errorText(error) });
        }
    };

    async function begin(listeners: Pick<Listeners, 'swapCertificate'>): Promise<void> {
        const renew = setInterval(() => {
            if (current !== null) return;
            const next = temporary();
            listeners.swapCertificate(next.certificate);
            ({ chain } = next);
        }, TEMPORARY_MS);
        log('info', "Let's Encrypt: looking after the certificate", { directory: directory.href, everyMinutes: interval / 60_000 });
        try {
            for (let failures = 0; ;) {
                let next = interval;
                try {
                    await check(listeners);
                    failures = 0;
                } catch (error) {
                    if (stop.signal.aborted) return;
                    const refused = wasRefused(error);
                    next = retryDelay(++failures, retry, interval, refused);
                    log('warn', "Let's Encrypt: no certificate this time",
                        { domain, directory: directory.href, error: errorText(error), failures, refused, nextTryInMinutes: Math.round(next / 60_000) });
                }
                await wait(next, stop.signal);
            }
        } catch (error) {
            if (!stop.signal.aborted) throw error;
        } finally {
            clearInterval(renew);
        }
    }

    return {
        // The issuer that is missing is for the file of the settings page; here a new certificate is ordered instead
        tls: { port, ...first, missingIssuer: null, challenges: { choose: chooseProtocol, end: endChallenge } },
        chain: () => chain,
        begin,
        stop: () => {
            stop.abort();
            answerChallenges(false);
        },
    };
}
