// What the mails about events and the summary go by (#13), read from AppSettings on the caller's connection, each time:
//   email.roles               the ticked roles (mail-people.ts)
//   email.recipients          more addresses, separated by commas; they get every event that is on, and the summary
//   email.notify.<event>      "true" or "false"; no row: on for lost and lowstock, else off
//   email.summary.mode        "daily" or "weekly", anything else: off
//   email.language            the language of every mail, "en" without a known one
//   email.off.<Users.Id>      what this person turned off, separated by commas ("lost,summary"); no row: nothing. A list
//                             of what is off, so an event added later is on for everybody.
import type { Db } from '../db/sqlite.ts';
import { setting } from '../lib/settings.ts';
import { DEFAULT_LANGUAGE, LANGUAGES } from '../modules/texts/catalog.ts';
import { isMailAddress, mailUsers } from './mail-people.ts';

export const MAIL_EVENTS = ['checkout', 'checkin', 'lost', 'lowstock', 'login'] as const;
export type MailEvent = (typeof MAIL_EVENTS)[number];
/** What a person can turn off for itself. */
export const MAIL_TOPICS = [...MAIL_EVENTS, 'summary'] as const;
export type MailTopic = (typeof MAIL_TOPICS)[number];
export type SummaryMode = 'off' | 'daily' | 'weekly';

export const MAIL_RECIPIENTS_KEY = 'email.recipients';
export const MAIL_SUMMARY_KEY = 'email.summary.mode';
export const MAIL_LANGUAGE_KEY = 'email.language';
export const mailEventKey = (event: MailEvent): string => `email.notify.${event}`;
export const mailOffKey = (userId: number): string => `email.off.${userId}`;

const ON_BY_DEFAULT: ReadonlySet<MailEvent> = new Set(['lost', 'lowstock']);

/** The events that are on for the site. */
export function mailEvents(db: Db): ReadonlySet<MailEvent> {
    return new Set(MAIL_EVENTS.filter((event) => {
        const stored = setting(db, mailEventKey(event));
        return ON_BY_DEFAULT.has(event) ? stored !== 'false' : stored === 'true';
    }));
}

export function summaryMode(db: Db): SummaryMode {
    const stored = setting(db, MAIL_SUMMARY_KEY);
    return stored === 'daily' || stored === 'weekly' ? stored : 'off';
}

export function mailLanguage(db: Db): string {
    const stored = setting(db, MAIL_LANGUAGE_KEY);
    return LANGUAGES.find((code) => code === stored) ?? DEFAULT_LANGUAGE;
}

/** What this person turned off; unknown names are ignored. */
export function mailOff(db: Db, userId: number): ReadonlySet<MailTopic> {
    const names = (setting(db, mailOffKey(userId)) ?? '').split(',').map((name) => name.trim());
    return new Set(MAIL_TOPICS.filter((topic) => names.includes(topic)));
}

/** The usable addresses of email.recipients, as written, each once (compared without case). */
export function extraAddresses(db: Db): string[] {
    const found = new Map<string, string>();
    for (const part of (setting(db, MAIL_RECIPIENTS_KEY) ?? '').split(',')) {
        const address = part.trim();
        if (isMailAddress(address) && !found.has(address.toLowerCase())) found.set(address.toLowerCase(), address);
    }
    return [...found.values()];
}

/** One address that gets one mail. */
export interface MailRecipient {
    /** The delivery's Target: the address in lower case, so one address never gets two mails. */
    readonly target: string;
    /** The address as it was entered. */
    readonly address: string;
    /** The user the mail is for, the lowest id of those who share the address; null for an extra address. */
    readonly user: number | null;
    /** What nobody at this address wants. */
    readonly off: ReadonlySet<MailTopic>;
}

/**
 * Everybody who gets mails: the users of the ticked roles, then the extra addresses. An address in both lists is an
 * extra one. Users who share an address get one mail, with what at least one of them wants.
 */
export function mailRecipients(db: Db): MailRecipient[] {
    const found = new Map<string, MailRecipient>();
    for (const { id, address } of mailUsers(db)) {
        const target = address.toLowerCase(), off = mailOff(db, id), first = found.get(target);
        found.set(target, first === undefined ? { target, address, user: id, off }
            : { ...first, off: new Set([...first.off].filter((topic) => off.has(topic))) });
    }
    for (const address of extraAddresses(db)) {
        const target = address.toLowerCase();
        found.set(target, { target, address, user: null, off: new Set() });
    }
    return [...found.values()];
}
