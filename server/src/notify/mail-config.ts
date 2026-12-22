// The mail settings of the card "Email Delivery" (#12, routes in mail-routes.ts): what the card reads, the check of what
// it sends, and the save. The stored password never leaves the server: the card only learns whether there is one, and an
// empty password field keeps it. It is kept only for the server it was entered for: with another server name it has to be
// entered again, so nobody can have a stored password sent to a server of their choice.
import { isIP } from 'node:net';
import { run, type Db } from '../db/sqlite.ts';
import { trimNet } from '../lib/dotnet-case.ts';
import { setValue } from '../lib/settings.ts';
import type { Translate } from '../modules/texts/catalog.ts';
import { mailUp } from '../db/notify-queue.ts';
import { isMailAddress } from './mail-people.ts';
import { isBlank } from './render.ts';
import { MAIL_KEYS, mailSettings, type MailSettings } from './settings.ts';

/** What the card sends, every field each time. */
export interface MailForm {
    readonly host: string;
    readonly port: number;
    readonly security: string;
    readonly user: string;
    readonly password: string;
    readonly fromAddress: string;
    readonly fromName: string;
}

/** What the card shows: no password, only whether one is stored; without settings the usual port and encryption. */
export function mailCard(db: Db) {
    const s = mailSettings(db);
    return {
        smtp: { host: s.smtp.host ?? '', port: s.smtp.port ?? 587, security: s.smtp.security ?? 'starttls', user: s.smtp.user ?? '', passwordSet: !isBlank(s.smtp.password) },
        fromAddress: s.fromAddress ?? '', fromName: s.fromName ?? '',
    };
}

/** The rows to write; null deletes one. */
export type Rows = readonly (readonly [key: string, value: string | null])[];

const MAX = { host: 253, user: 320, other: 1_024 } as const;
const HOST = /^[A-Za-z0-9.-]*[A-Za-z0-9][A-Za-z0-9.-]*$/;
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/;
/** One address with text on both sides of its @, as a person enters it (isMailAddress takes "a@", as accounts may hold it). */
export const isFullAddress = (text: string): boolean => isMailAddress(text) && !CONTROL.test(text) && /^[^\s<>]+@[^\s<>]+$/.test(text);
const orNull = (text: string): string | null => (text === '' ? null : text);

/** Checks a form against the stored settings: the rows to write, or the sentence for the card. */
export function checkMail(form: MailForm, stored: MailSettings, t: Translate): Rows | { readonly error: string } {
    const fail = (error: string) => ({ error });
    const invalid = fail(t('The request is not valid.'));
    const [host, user, fromAddress, fromName] = [form.host, form.user, form.fromAddress, form.fromName].map(trimNet) as [string, string, string, string];
    const { port, security, password } = form;
    if (!['starttls', 'tls', 'none'].includes(security)) return invalid;
    if (user.length > MAX.user || [host, user, password, fromAddress, fromName].some((v) => v.length > MAX.other || CONTROL.test(v))) return invalid;
    if (host.length > MAX.host || (isIP(host) === 0 && !HOST.test(host))) return fail(t('Enter a server name without a port, for example mail.example.com.'));
    if (port < 1 || port > 65_535) return fail(t('Enter a port between 1 and 65535.'));
    if (user !== '' && security === 'none') return fail(t('A user name needs an encrypted connection. Choose STARTTLS or TLS.'));
    if (user !== '' && isBlank(password)) {
        if (isBlank(stored.smtp.password)) return fail(t('Enter the password.'));
        if (host.toLowerCase() !== (stored.smtp.host ?? '').toLowerCase()) return fail(t('The server name has changed. Enter the password again.'));
    }
    if (!isFullAddress(fromAddress)) return fail(t('Enter a valid email address.'));
    return [[MAIL_KEYS.fromAddress, fromAddress], [MAIL_KEYS.fromName, orNull(fromName)], [MAIL_KEYS.smtpHost, host], [MAIL_KEYS.smtpPort, String(port)], [MAIL_KEYS.smtpSecurity, security],
        ...(user === '' ? [[MAIL_KEYS.smtpUser, null], [MAIL_KEYS.smtpPassword, null]] as const : [[MAIL_KEYS.smtpUser, user] as const]),
        ...(user === '' || isBlank(password) ? [] : [[MAIL_KEYS.smtpPassword, password] as const])];
}

/** Checks and writes a form in the caller's transaction, and opens the mail server for the queue; the error's sentence, or null. */
export function saveMail(db: Db, form: MailForm, t: Translate, now: number): string | null {
    const rows = checkMail(form, mailSettings(db), t);
    if ('error' in rows) return rows.error;
    for (const [key, value] of rows) {
        if (value === null) run(db, 'DELETE FROM AppSettings WHERE Key = ?', key);
        else setValue(db, key, value, new Date(now));
    }
    mailUp(db, now);
    return null;
}
