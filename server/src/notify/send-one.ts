// One mail, sent at once and never stored (#65 step 8i): the body of POST /internal/mail/send (routes.ts, the .NET
// app's test mail) and the mail of the forgot page, so both refuse the same recipients and log the same line.
// One recipient only (brief 6.2): not blank, no second address, no line break. Anything else goes to Mailjet, as
// EmailSender sent it, and Mailjet's error comes back. A refused address is answered after the check that mail is set
// up, which EmailSender made first. A failure is logged with its reason and Mailjet's message, in which the recipient
// is replaced by <recipient> (Mailjet's messages quote it).
import type { Log } from '../signin/store.ts';
import { sendMail, mailReady, type MailResult, type Message } from './adapters/mail/index.ts';
import { isBlank } from './render.ts';
import { shortResult } from './rules.ts';
import type { NotifyContext } from './sender.ts';
import type { MailSettings } from './settings.ts';

/** The address at most 320 characters, one address only. */
export const MAX_ADDRESS = 320;

const REFUSED: MailResult = { reason: 'refused', status: 0, message: null, field: null };
const isAddress = (to: string): boolean => to.length <= MAX_ADDRESS && !isBlank(to) && !/[\r\n,;]/.test(to);

/** timeoutMs: the most the send may take (the forgot page's budget), else Mailjet's own limit (rules.ts TIMEOUT_S). */
export async function sendOne(ctx: Pick<NotifyContext, 'second' | 'outbound' | 'mailUrl'>, settings: MailSettings, mail: Message, log: Log,
    timeoutMs?: number): Promise<MailResult> {
    const result = !isAddress(mail.to) && mailReady(settings) ? REFUSED
        : await sendMail(settings, mail, { second: ctx.second, outbound: ctx.outbound, mailUrl: ctx.mailUrl, timeoutMs });
    if (result.reason !== 'sent') {
        const message = result.message === null ? null : shortResult(result.message.replaceAll(mail.to, '<recipient>'));
        log('error', 'mail-failed', { event: 'mail-failed', reason: result.reason, status: result.status, message, field: result.field });
    }
    return result;
}
