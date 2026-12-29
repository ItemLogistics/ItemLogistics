// What the mails about events and the summary go by (#13), read from AppSettings on the caller's connection, each time
// (their keys and defaults: modules/email/module.ts):
//   email.roles               the ticked roles (mail-people.ts)
//   email.recipients          more addresses, separated by commas; they get every event that is on, and the summary
//   email.notify.<event>      "true" or "false"; no row: on for lost, lowstock and software, else off. software (#459) only while its module is on
//   email.summary.mode        "daily" or "weekly", anything else: off
//   email.language            the language of every mail, "en" without a known one
//   email.off.<Users.Id>      what this person turned off, separated by commas ("lost,summary"); no row: nothing. A list
//                             of what is off, so an event added later is on for everybody.
import type { Db } from '../db/db.ts';
import { setting } from '../lib/settings.ts';
import { email } from '../modules/email/module.ts';
import { read, type Value } from '../modules/manifest.ts';
import { isOn } from '../modules/registry.ts';
import { isMailAddress, mailUsers } from './mail-people.ts';

export const MAIL_EVENTS = ['checkout', 'checkin', 'lost', 'lowstock', 'login', 'software'] as const;
export type MailEvent = (typeof MAIL_EVENTS)[number];
/** What a person can turn off for itself. */
export const MAIL_TOPICS = [...MAIL_EVENTS, 'summary'] as const;
export type MailTopic = (typeof MAIL_TOPICS)[number];
export type SummaryMode = Value<typeof email.own.summary>;

export const mailOffKey = (userId: number): string => `email.off.${userId}`;

/** The events there are: software and licences only while their module is on. */
export const offeredEvents = (db: Db): readonly MailEvent[] => MAIL_EVENTS.filter((event) => event !== 'software' || isOn(db, 'software'));
/** The events that are on for the site. */
export function mailEvents(db: Db): ReadonlySet<MailEvent> {
    return new Set(offeredEvents(db).filter((event) => read(db, email.own[event])));
}

export const summaryMode = (db: Db): SummaryMode => read(db, email.own.summary);

export const mailLanguage = (db: Db): string => read(db, email.own.language);

/** What this person turned off; unknown names are ignored. */
export function mailOff(db: Db, userId: number): ReadonlySet<MailTopic> {
    const names = (setting(db, mailOffKey(userId)) ?? '').split(',').map((name) => name.trim());
    return new Set(MAIL_TOPICS.filter((topic) => names.includes(topic)));
}

/** The usable addresses of email.recipients, as written, each once (compared without case). */
export function extraAddresses(db: Db): string[] {
    const found = new Map<string, string>();
    for (const part of read(db, email.own.recipients).split(',')) {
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
