// Who gets the mails about events and the summary (#13): the active accounts whose role is ticked in email.roles and
// that have one usable address. Read each time on the caller's connection, as settings.ts reads its rows: when mails
// are planned, and again before one is sent, so a suspended account or a role no longer ticked counts at once.
import { all, int, type Db } from '../db/sqlite.ts';
import { setting } from '../lib/settings.ts';
import { ROLES } from '../signin/rules.ts';
import { isAddress } from './send-one.ts';

/** AppSettings: the names of the ticked roles, separated by commas ("Admin,Manager"); no row: nobody. */
export const MAIL_ROLES_KEY = 'email.roles';

export interface MailUser {
    readonly id: number;
    /** As stored: compare addresses without case. */
    readonly address: string;
}

/** An address a mail of #13 may go to: one address (send-one.ts isAddress) with exactly one @. */
export const isMailAddress = (text: string): boolean => isAddress(text) && text.split('@').length === 2;

/** The ticked roles by their stored numbers (Users.Role), each once, in the order of ROLES; unknown names are ignored. */
export function mailRoles(db: Db): number[] {
    const names = (setting(db, MAIL_ROLES_KEY) ?? '').split(',').map((name) => name.trim());
    return ROLES.flatMap((role, number) => (names.includes(role) ? [number] : []));
}

/** The active accounts with a ticked role and a usable address, by id. Two of them may share an address. */
export function mailUsers(db: Db): MailUser[] {
    const roles = mailRoles(db);
    if (roles.length === 0) return [];
    return all(db, `SELECT Id, Email FROM Users WHERE IsActive = 1 AND Email IS NOT NULL
        AND Role IN (${roles.map(() => '?').join(', ')}) ORDER BY Id`, ...roles.map(int))
        .map((row) => ({ id: Number(row['Id']), address: String(row['Email']) }))
        .filter((user) => isMailAddress(user.address));
}
