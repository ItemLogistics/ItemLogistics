// Mail (#65 step 6, #12): what a mail and its result are, whether mail is set up, one send through the mail server of the
// settings (smtp.ts), and what the result means for the queue. Used by the test mail of the Settings page
// (modules/email/mail-routes.ts, never stored), by the sign-in and forgot pages (#65 steps 8h and 8i; the sends through send-one.ts)
// and by the queue (deliver.ts, for #13).
import { fingerprint, type Outcome } from '../../rules.ts';
import type { MailSettings } from '../../settings.ts';
import { smtpReady, smtpSend, type MailCode, type SmtpOptions } from './smtp.ts';

export type { MailCode } from './smtp.ts';

export interface Message {
    readonly to: string;
    readonly subject: string;
    readonly html: string;
    readonly text: string;
}

/** sent; not-configured (a field missing); refused (an address not sent to, send-one.ts); auth (the login refused);
 * rejected (another answer); no answer. */
export type MailReason = 'sent' | 'not-configured' | 'refused' | 'auth' | 'rejected' | 'unreachable' | 'timeout';

export interface MailResult {
    readonly reason: MailReason;
    /** The number of the server's answer, 0 without one. */
    readonly status: number;
    /** The server's words (masked, smtp.ts), or the class of a network error. */
    readonly message: string | null;
    /** Why it was not sent; null for a mail that was sent or never tried. */
    readonly code: MailCode | null;
}

/** Whether mail is set up: the forgot-password link shows and mails go out. */
export const mailReady = smtpReady;

/** One mail, never thrown. timeoutMs: a shorter limit than the usual 15 s (the forgot page's budget, the test mail). */
export async function sendMail(s: MailSettings, m: Message, options: SmtpOptions): Promise<MailResult> {
    return mailReady(s) ? smtpSend(s, m, options) : { reason: 'not-configured', status: 0, message: null, code: null };
}

/** A paused mail server opens when this changes. */
export const mailFingerprint = (s: MailSettings): string =>
    fingerprint(['smtp', s.smtp.host, String(s.smtp.port), s.smtp.security, s.smtp.user, s.fromAddress], [s.smtp.password]);

/**
 * What a result means for the row and for the mail server as the queue's one mail target. It is not read as an HTTP
 * answer (rules.ts classify): with SMTP a 4xx asks for a later try and a 5xx is final. Only what happens before the
 * login is done is an outage: a server that hangs on one recipient or mail costs that row an attempt, and the others go
 * on. The outcome's result is the code, never the server's text.
 */
export function mailOutcome(r: MailResult): Outcome {
    if (r.reason === 'sent') return { kind: 'sent', result: '250' };
    const result = r.code ?? 'error';
    switch (result) {
        case 'auth':
        case 'sender': // every mail would be refused alike
            return { kind: 'auth', result, reason: result };
        case 'later':
        case 'stalled':
            return { kind: 'retry', result, retryAfter: null };
        case 'recipient':
        case 'rejected':
        case 'error':
            return { kind: 'failed', result };
        default:
            return { kind: 'unreachable', result };
    }
}
