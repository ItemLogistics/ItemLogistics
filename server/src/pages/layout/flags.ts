// What the parts of a signed-in visitor's frame show or hide, worked out once per page (_Layout.cshtml's _canWrite,
// _canBookList and the module map), and the two signs of the stock buttons' help text.
import { html } from '../html.ts';
import { isInRole, type PageContext } from '../context.ts';

export interface FrameFlags {
    /** Admin or Manager: the booking and editing fields */
    readonly canWrite: boolean;
    /** The roles that may book a list: "Scan several" */
    readonly canBookList: boolean;
    readonly jobsOn: boolean;
    readonly lookupOn: boolean;
    /** The numbers module (NumberTemplateService.ModuleKey): own-number.js */
    readonly numbersOn: boolean;
    readonly reportsOn: boolean;
}

/** The roles that may check out, return, use and move one item: they may book a list (modules/stock/scan-routes.ts), and SessionCsrf.cs asks them for the token. */
export const BOOK_LIST_ROLES = ['Admin', 'Manager', 'Staff'] as const;

export function frameFlags(ctx: PageContext): FrameFlags {
    return {
        canWrite: isInRole(ctx, 'Admin') || isInRole(ctx, 'Manager'),
        canBookList: BOOK_LIST_ROLES.some((role) => isInRole(ctx, role)),
        jobsOn: ctx.modules['jobs'] === true,
        lookupOn: ctx.modules['lookup'] === true,
        numbersOn: ctx.modules['numbers'] === true,
        reportsOn: ctx.modules['reports'] === true,
    };
}

/** The key under which a device keeps the account's open "Scan several" bookings (scan-list-core.js); the sign-out forms name it, so that signing out forgets them. */
export const scanKeepKey = (account: string): string => `it-scan-open-${account}`;

/** The minus and plus of "Tap {0} to consume, {1} to add stock." */
export const MINUS = html`<span class="text-danger fw-semibold">−</span>`;
export const PLUS = html`<span class="text-success fw-semibold">+</span>`;
