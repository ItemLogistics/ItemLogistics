// The frame of every page but the few that stand alone (terminal, public stock, offline), a 1:1 port of
// _Layout.cshtml (#65 step 8c). A page calls layout() with its body and its Scripts part. The body comes after the
// opening <main ...> (head.ts, nav.ts); the frame goes on with </main> through scanner.js (signed in) or pwa.js
// (anonymous) in tail.ts, then come the page's scripts and the end of the page.
// A signed-in visitor's frame holds two masks of the sign-in's token, each new on every render: the sign-out field and
// #af-token, which site.js reads first.
import { html, type Html } from '../html.ts';
import type { PageContext } from '../context.ts';
import { decodeRaw } from '../../signin/csrf.ts';
import { head } from './head.ts';
import { nav } from './nav.ts';
import { tail } from './tail.ts';

/** The link of the frame the page belongs to: Dashboard, Inventory, Clients, Reports, Settings, UserGuide (ViewData["Active"]). */
export type Active = 'Dashboard' | 'Inventory' | 'Clients' | 'Reports' | 'Settings' | 'UserGuide';

export interface Frame {
    /** ViewData["Title"]: the page's title before " - ItemLogistics" */
    readonly title: string | null;
    readonly active: Active | null;
}

export interface Page extends Frame {
    readonly body: Html;
    /** The page's Scripts section: after scanner.js (signed in) or pwa.js */
    readonly scripts?: Html;
}

export function layout(ctx: PageContext, page: Page): Html {
    const raw = ctx.shell.user === null ? null : decodeRaw(ctx.shell.user.csrf);
    const top = ctx.shell.user === null
        ? html`
    <main class="container-fluid">`
        : nav(ctx, page.active, raw);
    return html`${head(ctx, page.title)}${top}${page.body}${tail(ctx, page.active, raw)}${page.scripts ?? ''}</body>
</html>
`;
}
