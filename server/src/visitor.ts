// Who the visitor is, as the .NET app in front tells it. The .NET app removes every X-Internal-* header the client sent
// and sets these itself on every forwarded request (NodeHostRules, NodeForwarding), until sign-in moves here (#65 step 5).

import type { Context } from 'hono';
import { DEFAULT_LANGUAGE, LANGUAGES } from './modules/texts/catalog.ts';

// The visitor's language as the .NET app resolved it (cookie, then Accept-Language): en or de.
export const CULTURE_HEADER = 'X-Internal-Culture';
// Only for a signed-in visitor: the roles of the sign-in, separated by commas (Admin, Manager, Staff, Viewer). A
// visitor who is not signed in gets no such header.
export const ROLES_HEADER = 'X-Internal-Roles';

export function language(c: Context): string {
    const code = c.req.header(CULTURE_HEADER);
    return code !== undefined && LANGUAGES.includes(code) ? code : DEFAULT_LANGUAGE;
}

// null: not signed in. Role names are compared exactly, as ClaimsPrincipal.IsInRole does.
export function roles(c: Context): readonly string[] | null {
    const header = c.req.header(ROLES_HEADER);
    return header === undefined ? null : header.split(',').map((r) => r.trim()).filter((r) => r !== '');
}
