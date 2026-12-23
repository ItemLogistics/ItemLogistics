// One mail, sent at once and never stored (#65 step 8i): the test mail of the Settings page (modules/email/mail-routes.ts) and the mail
// of the forgot page, so both refuse the same recipients and log the same line.
// One recipient only (brief 6.2): not blank, no second address, no line break. Anything else goes to the mail server,
// and its error comes back. A refused address is answered after the check that mail is set up. A failure is logged with
// its reason, its code and the server's words, masked in smtp.ts (no login, no recipient).
import { newKey } from '../db/notify-queue.ts';
import type { Log } from '../signin/store.ts';
import { sendMail, mailReady, type MailResult, type Message } from './adapters/mail/index.ts';
import { isBlank } from './render.ts';
import type { NotifyContext } from './sender.ts';
import type { MailSettings } from './settings.ts';

/** The address at most 320 characters, one address only. */
export const MAX_ADDRESS = 320;

const REFUSED: MailResult = { reason: 'refused', status: 0, message: null, code: null };
/** Whether a mail may go to this text at all: not blank, at most MAX_ADDRESS characters, no second address, no line break. */
export const isAddress = (to: string): boolean => to.length <= MAX_ADDRESS && !isBlank(to) && !/[\r\n,;]/.test(to);

/** timeoutMs: the most the send may take (the forgot page's budget), else the mail limit (rules.ts TIMEOUT_S). */
export async function sendOne(ctx: Pick<NotifyContext, 'second' | 'limitMs' | 'outbound'>, settings: MailSettings, mail: Message, log: Log,
    timeoutMs?: number, key = newKey()): Promise<MailResult> {
    const result = !isAddress(mail.to) && mailReady(settings) ? REFUSED
        : await sendMail(settings, mail, { second: ctx.second, limitMs: ctx.limitMs, outbound: ctx.outbound, timeoutMs, key });
    if (result.reason !== 'sent') {
        const { reason, status, message, code } = result;
        log('error', 'mail-failed', { event: 'mail-failed', reason, status, message, code });
    }
    return result;
}
