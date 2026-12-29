// What writes the mails of #13 as deliveries: the plan (mail-plan.ts, on its timer) and "Send summary now" of the card
// "Email notifications" (modules/email/mail-notify-routes.ts). Each function runs on the caller's connection, those that write inside
// the caller's BEGIN IMMEDIATE; the sender (sender.ts) then sends, retries, expires and drops the rows.
import { recordEvent } from '../audit/events.ts';
import type { Who } from '../audit/who.ts';
import { enqueue, newKey } from '../db/notify-queue.ts';
import { insertMany, int, type Db } from '../db/db.ts';
import { toJson } from '../lib/dotnet-json.ts';
import type { DbAccess } from '../lib/db-access.ts';
import { setting, settingsTogether } from '../lib/settings.ts';
import { isOn } from '../modules/registry.ts';
import type { Texts } from '../modules/texts/catalog.ts';
import { PUBLIC_BASE_URL_KEY } from '../signin/reset-mail.ts';
import { isBlank } from '../signin/rules.ts';
import { mailReady } from './adapters/mail/index.ts';
import { mailLanguage, mailRecipients, type MailRecipient } from './mail-options.ts';
import { localTime, summaryData, type SummaryData } from './mail-summary.ts';
import { accountLink, MAX_ROWS, summaryMail, type Footer, type MailTexts, type Rendered } from './mail-text.ts';
import { MAX_AGE_S, ms } from './rules.ts';
import { mailSettings } from './settings.ts';
import { keyOf, valueOf } from './software-lines.ts';

const COLUMNS = ['NotificationId', 'Key', 'Channel', 'Target', 'Recipient', 'GroupKey', 'Body', 'State', 'Attempts', 'NextAt', 'NotAfter', 'CreatedAt'];

/** Whether a mail can go out at all: the module on, the mail server set up. */
export const canSend = (db: Db): boolean => isOn(db, 'email') && mailReady(mailSettings(db));
export const zoneOf = (db: Db): string | null => setting(db, 'general.timezone')?.trim() ?? null;

/** The end of a mail to a user: the link to the personal switches needs a public base URL. */
export function footerOf(db: Db): Footer {
    const base = setting(db, PUBLIC_BASE_URL_KEY);
    return { link: isBlank(base) ? null : accountLink(base!) };
}

export function mailTexts(db: Db, texts: Texts): MailTexts {
    const lang = mailLanguage(db);
    return { lang, t: texts.translator(lang), tn: texts.plural(lang) };
}

/** One mail to one address. */
export interface NewMail {
    readonly group: string;
    readonly to: MailRecipient;
    readonly mail: Rendered;
}
/** Queues the mails about one notification; second: the length of the sender's second (rules.ts). */
export function insertMails(db: Db, notification: number, mails: readonly NewMail[], now: number, second: number): void {
    insertMany(db, 'NotificationDeliveries', COLUMNS, mails.map(({ group, to, mail }) => [int(notification), newKey(), 'mail', to.target, to.user === null ? null : int(to.user), group,
        JSON.stringify({ to: to.address, ...mail }), 'pending', 0n, int(now), int(now + ms(MAX_AGE_S.mail, second)), int(now)]), 'ON CONFLICT DO NOTHING');
}

/** Who gets the summary: nobody while mail is off or not set up. */
export const summaryPeople = (db: Db): MailRecipient[] => (canSend(db) ? mailRecipients(db).filter((to) => !to.off.has('summary')) : []);

/** Queues the summary for these people, with a row of its own in Notifications; how many get it, 0 with nothing to report. */
export function writeSummary(db: Db, data: SummaryData, date: string, people: readonly MailRecipient[], texts: Texts, now: number, second: number): number {
    const p = mailTexts(db, texts);
    const [withFooter, without] = [summaryMail(p, data, footerOf(db)), summaryMail(p, data, null)];
    if (withFooter === null || without === null || people.length === 0) return 0;
    // Which software and licences it lists, not those it only counts: whoever has it gets no second mail about them that morning (due-plan.ts)
    const software = data.software.slice(0, MAX_ROWS).map((row) => `${keyOf(row)} ${valueOf(row)}`);
    const id = enqueue(db, 'mail', 'summary', software.length === 0 ? '{}' : toJson({ software }, 'default'), now);
    insertMails(db, id, people.map((to) => ({ group: `summary:${date}`, to, mail: to.user === null ? without : withFooter })), now, second);
    return people.length;
}

/** How long "Send summary now" waits for the write lock, before it answers 503. */
const NOW_LOCK_MS = 5_000;

/**
 * The summary at once, whatever its mode and without moving the mark of the regular one: how many addresses get it, 0
 * with nothing to report, null when nobody would get it.
 */
export async function summaryNow(access: DbAccess, who: Who, texts: Texts, now: number, second: number): Promise<number | null> {
    const read = await access.readPaged(async (db) => {
        if (summaryPeople(db).length === 0) return null;
        const { date } = localTime(now, zoneOf(db));
        return { date, data: await summaryData(db, date, isOn(db, 'maintenance'), isOn(db, 'software')) };
    });
    if (read === null) return null;
    return access.write(who, (db) => {
        settingsTogether(db);
        const people = summaryPeople(db); // again: a role or the module can be off since
        if (people.length === 0) return null;
        const sent = writeSummary(db, read.data, read.date, people, texts, now, second);
        // Data somebody has sent out of the app, as a file is; the regular summary is the server's own work
        if (sent > 0) recordEvent(db, { action: 'Exported', values: { list: 'summary', recipients: sent } });
        return sent;
    }, { deadlineMs: NOW_LOCK_MS });
}
