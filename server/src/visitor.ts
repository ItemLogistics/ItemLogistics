// Who the visitor is, as the front tells the app (front/visitor.ts). The front removes every X-Internal-* header the client
// sent (front/addresses.ts) and sets these itself on every request it passes on.

import type { Context } from 'hono';
import { DEFAULT_LANGUAGE, LANGUAGES } from './modules/texts/catalog.ts';

// The visitor's language as the front resolved it (cookie, then Accept-Language): en or de.
export const CULTURE_HEADER = 'X-Internal-Culture';
// Only for a signed-in visitor: the roles of the sign-in, separated by commas (Admin, Manager, Staff, Viewer). A
// visitor who is not signed in gets no such header.
export const ROLES_HEADER = 'X-Internal-Roles';

// Only for a signed-in visitor: who it is, base64url of the UTF-8 JSON {"id", "username", "account"} (#65 step 10).
export const USER_HEADER = 'X-Internal-User';

// When the front sent the request on: nanoseconds of the machine's monotonic clock (process.hrtime).
export const SENT_HEADER = 'X-Internal-Sent';

// The host the visitor's browser asked for, with its port, as the front resolved it behind a proxy too.
export const SITE_HEADER = 'X-Internal-Site';

/** How long ago the front sent the request on, in ms, however long the server stood still since; null: no readable header. */
export function sentMsAgo(c: Context): number | null {
    const header = c.req.header(SENT_HEADER);
    return header !== undefined && /^\d{1,19}$/.test(header) ? Number(process.hrtime.bigint() - BigInt(header)) / 1e6 : null;
}

/** The signed-in account: its Id, its login name, and the key that tells it from a later account with the same Id. */
export interface Visitor {
    readonly id: number;
    readonly username: string;
    readonly account: string;
}

export function language(c: Context): string {
    const code = c.req.header(CULTURE_HEADER);
    return code !== undefined && LANGUAGES.includes(code) ? code : DEFAULT_LANGUAGE;
}

// null: not signed in. Role names are compared exactly, as ClaimsPrincipal.IsInRole does.
export function roles(c: Context): readonly string[] | null {
    const header = c.req.header(ROLES_HEADER);
    return header === undefined ? null : header.split(',').map((r) => r.trim()).filter((r) => r !== '');
}

// null: the header is missing or cannot be read exactly. A booking is not made then: nobody would be known to have made it.
export function user(c: Context): Visitor | null {
    const header = c.req.header(USER_HEADER);
    if (header === undefined || !/^[A-Za-z0-9_-]+$/.test(header)) return null;
    let value: unknown;
    try {
        value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.from(header, 'base64url')));
    } catch {
        return null;
    }
    if (typeof value !== 'object' || value === null) return null;
    const { id, username, account } = value as Record<string, unknown>;
    return Number.isSafeInteger(id) && (id as number) > 0 && typeof username === 'string' && username !== '' && typeof account === 'string'
        ? { id: id as number, username, account } : null;
}
