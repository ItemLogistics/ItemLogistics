// Mail through an SMTP server (#12), an own one or a provider's, with two parts of nodemailer: its connection and its
// composer. Not its transport: only separate connect, login and send calls tell how far a session got, and that decides
// whether an error stops the whole mail server for the queue or only the one mail (mailOutcome in index.ts).
//
// - The certificate is always checked against the name (or IP address) typed in the settings, with the CAs of Node and
//   of the system store (--use-system-ca, see lib/outbound/http.ts). Nothing turns that off. "starttls" needs the upgrade: without
//   it the session ends before the login and the mail, never in clear text. "none" has no login (mailReady).
// - The socket is opened here: Node's own lookup reads /etc/hosts first, so a site without DNS works, and several
//   addresses are tried in turn, each for at most 3 s, also one that stays silent.
// - One time limit covers lookup, connection, login and send; then the socket is destroyed.
// - Nothing of nodemailer is logged. The server's own words leave this file masked: a server may repeat the login or
//   the recipient in its answer.
// - The loopback guard of the tests (lib/outbound/http.ts) holds here too: a typed address and every looked-up one.
// - The proxy variables of the environment do not apply to SMTP.
import { lookup as dnsLookup } from 'node:dns';
import { connect, isIP, isIPv4, type LookupFunction, type Socket } from 'node:net';
import { domainToASCII } from 'node:url';
import MailComposer from 'nodemailer/lib/mail-composer';
import SMTPConnection from 'nodemailer/lib/smtp-connection';
import type { Outbound } from '../../../lib/outbound/http.ts';
import { isBlank } from '../../render.ts';
import { sendMs, shortResult } from '../../rules.ts';
import type { MailSettings, SmtpSettings } from '../../settings.ts';
import type { MailReason, MailResult, Message } from './index.ts';

/** Why a mail did not go out through SMTP; also its LastResult and the reason of a paused or waiting mail server. */
export type MailCode = 'auth' | 'auth-later' | 'sender' | 'recipient' | 'later' | 'rejected' | 'stalled' | 'greeting' | 'timeout' | 'dns'
    | 'no-starttls' | 'cert-name' | 'cert-date' | 'cert-untrusted' | 'not-tls' | 'no-server' | 'closed' | 'error';

/** How far the session got: no connection yet, connected (greeting, TLS, login), or handing over the mail. */
export type Stage = 'connect' | 'login' | 'mail';

export interface SmtpOptions {
    readonly second: number;
    readonly outbound: Outbound;
    /** The Message-ID's first part: the delivery's Key, so a mail sent twice is recognised as one. */
    readonly key: string;
    readonly timeoutMs?: number;
    /** How long one send may take instead of the 15 s (config.ts notifyLimit, tests only). */
    readonly limitMs?: number | undefined;
    /** Tests only: another lookup than Node's. */
    readonly lookup?: LookupFunction;
}

/** What an error of nodemailer or of a socket may carry. */
interface SmtpError extends Error {
    readonly code?: string;
    readonly originalCode?: string;
    readonly responseCode?: number;
    readonly response?: string;
    readonly command?: string;
}

/** Host, port, security and sender set; a user name needs a password and an encrypted connection. */
export function smtpReady(s: MailSettings): boolean {
    const { host, port, security, user, password } = s.smtp;
    return !isBlank(host) && port !== null && port >= 1 && port <= 65_535 && !isBlank(s.fromAddress)
        && (security === 'starttls' || security === 'tls' || security === 'none')
        && (isBlank(user) || (!isBlank(password) && security !== 'none'));
}

const LOST = new Set(['ESOCKET', 'ETIMEDOUT', 'ECONNECTION', 'ECONNRESET', 'EPIPE', 'EPROTOCOL']);

/** The code and reason of an error; the first match wins. */
export function smtpFailure(error: SmtpError, stage: Stage, security: string): { code: MailCode; reason: MailReason } {
    const rc = error.responseCode ?? 0;
    const code = error.code ?? '';
    const oc = error.originalCode ?? code;
    const refused = rc >= 500 && rc <= 599;
    const of = (c: MailCode, reason: MailReason = 'unreachable') => ({ code: c, reason });
    if ((code === 'EAUTH' && refused) || rc === 530 || rc === 534 || rc === 535) return of('auth', 'auth');
    if (code === 'EAUTH') return of('auth-later');
    if (code === 'EENVELOPE' && error.command === 'MAIL FROM' && refused && rc !== 552) return of('sender', 'rejected');
    if (code === 'EENVELOPE' && error.command === 'RCPT TO' && refused && rc !== 503) return of('recipient', 'rejected');
    if ((code === 'EENVELOPE' || code === 'EMESSAGE') && rc > 0) return of(refused && rc !== 503 ? 'rejected' : 'later', 'rejected');
    // The login is done: whatever breaks now is this mail's trouble, not an outage of the server
    if (stage === 'mail' && LOST.has(code)) return of('stalled', 'timeout');
    if (code === 'EPROTOCOL') return of('greeting');
    if (code === 'ETIMEDOUT' || oc === 'ETIMEDOUT') return of('timeout', 'timeout');
    if (oc === 'ENOTFOUND' || oc.startsWith('EAI_')) return of('dns');
    // Without an answer the connection ended during the handshake
    if (code === 'ETLS') return of(security === 'starttls' && rc > 0 ? 'no-starttls' : 'closed');
    if (oc === 'ERR_TLS_CERT_ALTNAME_INVALID') return of('cert-name');
    if (oc === 'CERT_HAS_EXPIRED' || oc === 'CERT_NOT_YET_VALID') return of('cert-date');
    if (/^(UNABLE_TO_|CERT_|INVALID_|PATH_LENGTH_)|SELF_SIGNED|_VIOLATION$/.test(oc)) return of('cert-untrusted');
    if (oc.startsWith('ERR_SSL_') || oc === 'EPROTO') return of(security === 'tls' ? 'not-tls' : 'closed');
    if (stage === 'connect') return of('no-server');
    if (stage === 'login' && (code === 'ECONNECTION' || oc === 'ECONNRESET' || oc === 'EPIPE')) return of('closed');
    return of('error');
}

const base64 = (text: string): string => Buffer.from(text, 'utf8').toString('base64').replace(/=+$/, '');

/** A server's text without the login (plain or as it was sent) and the recipient in each spelling, on one line, at most 200 characters. */
export function maskedText(text: string, s: Pick<SmtpSettings, 'user' | 'password'>, to: readonly string[]): string {
    const user = s.user ?? '', password = s.password ?? '';
    const hidden = new Map<string, string>();
    const hide = (value: string, name: string): void => void (value !== '' && !hidden.has(value.toLowerCase()) && hidden.set(value.toLowerCase(), name));
    hide(password, '<password>');
    if (password !== '') {
        hide(base64(password), '<password>');
        hide(base64(`\0${user}\0${password}`), '<password>');
    }
    for (const address of to) hide(address, '<recipient>');
    hide(user, '<user>');
    hide(base64(user), '<user>');
    // The longest first, in one pass, so no part of a longer one stays and no name put in is replaced again
    const parts = [...hidden.keys()].sort((a, b) => b.length - a.length).map((v) => v.replace(/[\\^$.*+?()[\]{}|/-]/g, '\\$&'));
    const masked = parts.length === 0 ? text : text.replace(new RegExp(parts.join('|'), 'gi'), (found) => hidden.get(found.toLowerCase()) ?? '<hidden>');
    return shortResult(masked.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, ' ').trim());
}

const isLoopback = (address: string): boolean => address === '::1' || (isIPv4(address) && address.startsWith('127.'));
const blocked = (): Error => new Error('blocked (test)');

/** Node's lookup, or the test's; with the loopback guard it refuses a name that has any other address. */
const guarded = (inner: LookupFunction, outbound: Outbound): LookupFunction => (name, options, done) =>
    inner(name, options, (error, address, family) => {
        const all = Array.isArray(address) ? address.map((a) => a.address) : [address];
        if (error === null && outbound === 'loopback' && !all.every(isLoopback)) return done(blocked(), '', 0);
        done(error, address, family);
    });

const domainOf = (address: string): string => domainToASCII(address.slice(address.lastIndexOf('@') + 1)) || 'localhost';

/** Sends one mail; never throws. The settings are ready (smtpReady). */
export function smtpSend(s: MailSettings, m: Message, o: SmtpOptions): Promise<MailResult> {
    const { host, port, security, user, password } = s.smtp;
    const limit = Math.max(1, Math.min(sendMs('mail', o.second, o.limitMs), o.timeoutMs ?? Infinity));
    let stage: Stage = 'connect';
    return new Promise((resolve) => {
        let socket: Socket | undefined;
        let smtp: SMTPConnection | undefined;
        // As stored, and as the server gets it: trimmed, the domain in ASCII, the part before the @ quoted where it needs it
        let recipients = [m.to];
        let done = false;
        const end = (error?: SmtpError | null): void => {
            if (done) return;
            done = true;
            clearTimeout(timer);
            smtp?.close();
            if (!error) return resolve({ reason: 'sent', status: 250, message: null, code: null });
            socket?.destroy();
            const text = error.response ?? (stage === 'mail' ? error.message : (error.originalCode ?? error.code ?? error.message));
            resolve({ ...smtpFailure(error, stage, security!), status: error.responseCode ?? 0, message: maskedText(text, s.smtp, recipients) });
        };
        const timer = setTimeout(() => end(Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' })), limit);

        const send = (): void => {
            stage = 'mail';
            const mail = new MailComposer({
                from: { name: isBlank(s.fromName) ? '' : s.fromName!, address: s.fromAddress! }, to: { name: '', address: m.to },
                subject: m.subject, text: m.text, html: m.html, messageId: `<${o.key}@${domainOf(s.fromAddress!)}>`,
                disableFileAccess: true, disableUrlAccess: true,
            }).compile();
            const envelope = mail.getEnvelope();
            recipients = [m.to, ...envelope.to];
            smtp!.send(envelope, mail.createReadStream(), (error) => end(error));
        };
        const session = (connection: Socket): void => {
            stage = 'login';
            smtp = new SMTPConnection({
                host: host!, port: port!, connection, secure: security === 'tls', requireTLS: security === 'starttls', ignoreTLS: security === 'none',
                connectionTimeout: limit, greetingTimeout: limit, socketTimeout: limit,
            });
            smtp.on('error', end);
            // Later in the turn: a 421 that ends the session is given to its own callback right after this event
            smtp.once('end', () => setImmediate(() => end(Object.assign(new Error('Connection closed'), { code: 'ECONNECTION' }))));
            smtp.connect(step(() => {
                // A server that offers no login gets the mail without one; it decides
                if (isBlank(user) || !smtp!.allowsAuth) return send();
                smtp!.login({ user: user!, pass: password! }, step(send));
            }));
        };
        // The next step after a callback without an error; an error thrown on the way ends the send as well
        const step = (next: () => void) => (error?: SmtpError | null): void => {
            if (error) return end(error);
            if (done) return;
            try {
                next();
            } catch (thrown) {
                end(thrown as SmtpError);
            }
        };

        step(() => {
            if (o.outbound === 'loopback' && isIP(host!) !== 0 && !isLoopback(host!)) throw blocked();
            const opened = connect({
                host: host!, port: port!, lookup: guarded(o.lookup ?? dnsLookup, o.outbound), autoSelectFamily: true,
                autoSelectFamilyAttemptTimeout: Math.max(10, Math.min(3_000, Math.floor(limit / 4))),
            });
            socket = opened;
            opened.once('error', end);
            opened.once('connect', () => {
                // From here nodemailer tells the errors, with the server's last answers; none may go unhandled
                opened.off('error', end);
                opened.on('error', () => {});
                step(() => session(opened))();
            });
        })();
    });
}
