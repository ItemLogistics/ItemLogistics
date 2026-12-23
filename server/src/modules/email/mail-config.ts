// The mail settings of the card "Email Delivery" (#12, routes in mail-routes.ts): what the card reads, the check of what
// it sends, and the save. The stored password never leaves the server: the card only learns whether there is one, and an
// empty password field keeps it. It is kept only for the server it was entered for: with another server name it has to be
// entered again, so nobody can have a stored password sent to a server of their choice.
import { isIP } from 'node:net';
import { run, type Db } from '../../db/sqlite.ts';
import { trimNet } from '../../lib/dotnet-case.ts';
import { setValue } from '../../lib/settings.ts';
import { email } from './module.ts';
import { isOption } from '../manifest.ts';
import type { Translate } from '../texts/catalog.ts';
import { mailUp } from '../../db/notify-queue.ts';
import { isMailAddress } from '../../notify/mail-people.ts';
import { isBlank } from '../../notify/render.ts';
import { mailSettings, type MailSettings } from '../../notify/settings.ts';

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
        smtp: { host: s.smtp.host ?? '', port: s.smtp.port ?? own.port.default, security: s.smtp.security ?? own.security.default, user: s.smtp.user ?? '', passwordSet: !isBlank(s.smtp.password) },
        fromAddress: s.fromAddress ?? '', fromName: s.fromName ?? '',
    };
}

/** The rows to write; null deletes one. */
export type Rows = readonly (readonly [key: string, value: string | null])[];

/** The settings of the mail server and the sender: their keys, limits and what the card proposes */
const own = email.own;
/** A server name longer than this is no typing mistake: refused as an invalid request, without the sentence about the name */
const MAX_HOST_TEXT = 1_024;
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
    if (!isOption(own.security, security)) return invalid;
    if (host.length > MAX_HOST_TEXT || user.length > own.user.max || password.length > own.password.max || fromAddress.length > own.fromAddress.max
        || fromName.length > own.fromName.max || [host, user, password, fromAddress, fromName].some((v) => CONTROL.test(v))) return invalid;
    if (host.length > own.host.max || (isIP(host) === 0 && !HOST.test(host))) return fail(t('Enter a server name without a port, for example mail.example.com.'));
    if (port < own.port.min || port > own.port.max) return fail(t('Enter a port between 1 and 65535.'));
    if (user !== '' && security === 'none') return fail(t('A user name needs an encrypted connection. Choose STARTTLS or TLS.'));
    if (user !== '' && isBlank(password)) {
        if (isBlank(stored.smtp.password)) return fail(t('Enter the password.'));
        if (host.toLowerCase() !== (stored.smtp.host ?? '').toLowerCase()) return fail(t('The server name has changed. Enter the password again.'));
    }
    if (!isFullAddress(fromAddress)) return fail(t('Enter a valid email address.'));
    return [[own.fromAddress.key, fromAddress], [own.fromName.key, orNull(fromName)], [own.host.key, host], [own.port.key, String(port)], [own.security.key, security],
        ...(user === '' ? [[own.user.key, null], [own.password.key, null]] as const : [[own.user.key, user] as const]),
        ...(user === '' || isBlank(password) ? [] : [[own.password.key, password] as const])];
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
