// Mail (#65 step 6): the transport the settings choose (module.email.transport; absent or blank: Mailjet; SMTP comes
// with #12), whether it is ready, and one send. Used by /internal/mail/send (the test mail of the .NET app,
// synchronous, never stored), by the sign-in and forgot pages (#65 steps 8h and 8i; the sends through send-one.ts) and
// later by the queue (#13).
import { post, type Outbound } from '../../../lib/outbound/http.ts';
import type { MailSettings } from '../../settings.ts';
import { mailjetError, mailjetPost, mailjetReady, type Message } from './mailjet.ts';

export type { Message } from './mailjet.ts';

/** sent; not-configured (unknown transport or a field missing); refused (an address not sent to, routes.ts); auth
 * (401/403); rejected (other answer); no answer. */
export type MailReason = 'sent' | 'not-configured' | 'refused' | 'auth' | 'rejected' | 'unreachable' | 'timeout';

export interface MailResult {
    readonly reason: MailReason;
    /** The HTTP status, 0 without an answer. */
    readonly status: number;
    /** Mailjet's error message (rejected, auth: null when the answer had none), or the class of a network error. */
    readonly message: string | null;
    /** The field Mailjet's message names, if any. */
    readonly field: string | null;
}

export const mailReady = (s: MailSettings): boolean => s.transport === 'mailjet' && mailjetReady(s);

/**
 * mailUrl: only the tests send elsewhere than Mailjet (a receiver on 127.0.0.1). timeoutMs: a shorter limit than
 * Mailjet's own (the forgot page's budget, #65 step 8i); a send cut off by it is a timeout.
 */
export async function sendMail(s: MailSettings, m: Message, options: { second: number; outbound: Outbound; mailUrl?: string; timeoutMs?: number }): Promise<MailResult> {
    if (!mailReady(s)) return { reason: 'not-configured', status: 0, message: null, field: null };
    const own = mailjetPost(s, m, options.second);
    const request = options.timeoutMs === undefined ? own : { ...own, timeoutMs: Math.min(own.timeoutMs, options.timeoutMs) };
    const answer = await post(options.mailUrl === undefined ? request : { ...request, url: options.mailUrl }, options.outbound);
    if ('error' in answer) return { reason: answer.error === 'timeout' ? 'timeout' : 'unreachable', status: 0, message: answer.error, field: null };
    if (answer.status >= 200 && answer.status <= 299) return { reason: 'sent', status: answer.status, message: null, field: null };
    const { message, field } = mailjetError(answer.body);
    return { reason: answer.status === 401 || answer.status === 403 ? 'auth' : 'rejected', status: answer.status, message, field };
}
