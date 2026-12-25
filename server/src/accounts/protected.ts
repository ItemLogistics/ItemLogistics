// Whether an admin may change the protected settings, and which these are; one rule for every place that asks.
import { firstAdmin, isHosted } from '../activity/recent.ts';
import type { Db } from '../db/sqlite.ts';
import { email } from '../modules/email/module.ts';
import { PUBLIC_BASE_URL_KEY } from '../signin/reset-mail.ts';

/** null: nobody is known to ask. The role is checked before. */
export const mayManageProtected = (db: Db, userId: number | null, hosted = isHosted()): boolean =>
    !hosted || (userId !== null && userId === firstAdmin(db));

/** The mail server and the public base URL. Who gets mails about what is for every admin (modules/email/panel.ts). */
export function isProtectedSetting(key: string): boolean {
    const { host, port, security, user, password, fromAddress, fromName } = email.own;
    return key === PUBLIC_BASE_URL_KEY || [host, port, security, user, password, fromAddress, fromName].some((setting) => setting.key === key);
}
