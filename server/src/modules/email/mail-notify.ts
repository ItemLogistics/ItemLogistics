// The settings of the card "Email notifications" (#13, routes in mail-notify-routes.ts): what the card shows, the check of
// what it sends, and the save. What the settings mean is in notify/mail-options.ts, their keys are in
// modules/email/module.ts. No answer names the address of a user:
// the card only learns how many people of a role have one.
import { all, get, int, run, type Db } from '../../db/db.ts';
import { MAIL_TARGET, readTargets } from '../../db/notify-queue.ts';
import { setValue } from '../../lib/settings.ts';
import { email } from './module.ts';
import { isOption, switchText } from '../manifest.ts';
import type { Translate } from '../texts/catalog.ts';
import { ROLES } from '../../signin/rules.ts';
import { mailReady } from '../../notify/adapters/mail/index.ts';
import { isFullAddress } from './mail-config.ts';
import { statusText } from './mail-errors.ts';
import { extraAddresses, mailEvents, offeredEvents, summaryMode, type MailEvent } from '../../notify/mail-options.ts';
import { isMailAddress, mailRoles } from '../../notify/mail-people.ts';
import { KEEP_SENT_MS } from '../../notify/rules.ts';
import { mailSettings } from '../../notify/settings.ts';

/** The most extra addresses. */
export const MAX_ADDRESSES = 20;

/** What the card sends, every field each time, but software only while its module is on: null leaves what is stored, as does a page from before. */
export interface NotifyForm extends Readonly<Record<Exclude<MailEvent, 'software'>, boolean>> {
    readonly software: boolean | null;
    /** The ticked roles, separated by commas. */
    readonly roles: string;
    /** More addresses, separated by commas. */
    readonly recipients: string;
    readonly summary: string;
}

/**
 * How the mails do: why the mail server is down or paused, else what became of the newest mail that was sent or failed;
 * null before the first one. A failure counts only as long as sent mails are kept (notify/rules.ts): later the clean-up may have
 * dropped a newer mail that was sent, and the failure would look like the last one. A sentence made from a fixed code (mail-errors.ts): no address and no words of the server,
 * and for a locked visitor, who may not see the mail server (mail-routes.ts), not its name and port either.
 */
function lastMail(db: Db, t: Translate, locked: boolean, now: number): { readonly at: string | null; readonly error: string | null } | null {
    const settings = locked ? null : mailSettings(db);
    const server = readTargets(db)[MAIL_TARGET];
    if (server !== undefined && server.state !== 'up') return { at: null, error: statusText(t, server.reason, settings) };
    const row = get(db, `SELECT State, LastResult, DoneAt FROM NotificationDeliveries WHERE Channel = 'mail'
        AND (State = 'sent' OR (State = 'failed' AND DoneAt >= ?)) ORDER BY DoneAt DESC NULLS LAST, Id DESC LIMIT 1`, int(now - KEEP_SENT_MS));
    if (row === undefined) return null;
    if (row['State'] === 'failed') return { at: null, error: statusText(t, String(row['LastResult']), settings) };
    const at = new Date(Number(row['DoneAt']));
    return Number.isNaN(at.getTime()) ? null : { at: at.toISOString(), error: null };
}

/** What the card shows; locked: the visitor may not change the extra addresses, nor see the mail server. */
export function notifyCard(db: Db, t: Translate, locked: boolean, now: number) {
    const ticked = mailRoles(db);
    const people = all(db, 'SELECT Role, Email FROM Users WHERE IsActive = 1 -- any order');
    const events = mailEvents(db);
    return {
        ready: mailReady(mailSettings(db)),
        roles: ROLES.map((role, number) => {
            const those = people.filter((user) => Number(user['Role']) === number);
            return {
                role, on: ticked.includes(number), people: those.length,
                withAddress: those.filter((user) => user['Email'] !== null && isMailAddress(String(user['Email']))).length,
            };
        }),
        recipients: extraAddresses(db).join(', '),
        recipientsLocked: locked,
        events: Object.fromEntries(offeredEvents(db).map((event) => [event, events.has(event)])),
        summary: summaryMode(db),
        last: lastMail(db, t, locked, now),
    };
}

export interface Refusal {
    readonly status: 400 | 403;
    readonly error: string;
}

const listed = (text: string): string[] => text.split(',').map((part) => part.trim()).filter((part) => part !== '');
const sorted = (addresses: readonly string[]): string => JSON.stringify([...new Set(addresses.map((a) => a.toLowerCase()))].sort());

/**
 * Checks and writes a form in the caller's transaction; the refusal, or null when it is saved. The mails are from then on
 * in the language of whoever saved. Personal switches of accounts that are gone go too.
 */
export function saveNotify(db: Db, form: NotifyForm, locked: boolean, lang: string, t: Translate, now: number): Refusal | null {
    const fail = (error: string, status: 400 | 403 = 400): Refusal => ({ status, error });
    const own = email.own, at = new Date(now), roles = listed(form.roles), addresses = listed(form.recipients);
    if (form.recipients.length > own.recipients.max || !isOption(own.summary, form.summary)
        || roles.some((role) => !(ROLES as readonly string[]).includes(role))) return fail(t('The request is not valid.'));
    if (locked) {
        if (sorted(addresses) !== sorted(extraAddresses(db))) return fail(t('Only the system administrator can change these addresses.'), 403);
    } else {
        const wrong = addresses.find((address) => !isFullAddress(address));
        if (wrong !== undefined) return fail(t('{0} is not a valid email address.', wrong));
        const each = addresses.filter((address, i) => addresses.findIndex((other) => other.toLowerCase() === address.toLowerCase()) === i);
        if (each.length > MAX_ADDRESSES) return fail(t('Enter at most {0} addresses.', MAX_ADDRESSES));
        setValue(db, own.recipients.key, each.join(','), at);
    }
    setValue(db, own.roles.key, ROLES.filter((role) => roles.includes(role)).join(','), at);
    for (const event of offeredEvents(db)) {
        const isWanted = form[event];
        if (isWanted !== null) setValue(db, own[event].key, switchText(own[event], isWanted), at);
    }
    setValue(db, own.summary.key, form.summary, at);
    setValue(db, own.language.key, lang, at);
    run(db, "DELETE FROM AppSettings WHERE substr(Key, 1, 10) = 'email.off.' AND substr(Key, 11) NOT IN (SELECT CAST(Id AS TEXT) FROM Users)");
    return null;
}
