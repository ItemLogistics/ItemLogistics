// The frame of every page but the few that stand alone (terminal, public stock, offline), a 1:1 port of
// _Layout.cshtml (#65 step 8c). A Node page calls layout() with its body and its Scripts part; a Razor page gets the
// same frame in three parts from POST /internal/layout (layout-route.ts), so that
// head + body + tail + scripts + end is exactly the page:
//   head: from <!DOCTYPE html> through the opening <main ...>
//   tail: from </main> through scanner.js (signed in) or pwa.js (anonymous)
//   end:  </body></html>
// A signed-in visitor's frame holds two masks of the sign-in's token, each new on every render: the sign-out field and
// #af-token, which site.js reads first.
import { html, type Html } from '../html.ts';
import type { PageContext } from '../context.ts';
import { decodeRaw } from '../../signin/csrf.ts';
import { head } from './head.ts';
import { nav } from './nav.ts';
import { tail } from './tail.ts';

/** The link of the bar the page belongs to: Dashboard, Inventory, Clients, Reports, Settings, UserGuide (ViewData["Active"]). */
export type Active = 'Dashboard' | 'Inventory' | 'Clients' | 'Reports' | 'Settings' | 'UserGuide';
export const ACTIVE: readonly Active[] = ['Dashboard', 'Inventory', 'Clients', 'Reports', 'Settings', 'UserGuide'];

export interface Frame {
    /** ViewData["Title"]: the page's title before " - Inventory Store" */
    readonly title: string | null;
    readonly active: Active | null;
}

export interface LayoutParts {
    readonly head: Html;
    readonly tail: Html;
    readonly end: Html;
}

const END = html`</body>
</html>
`;

export function layoutParts(ctx: PageContext, frame: Frame): LayoutParts {
    const raw = ctx.shell.user === null ? null : decodeRaw(ctx.shell.user.csrf);
    const top = ctx.shell.user === null
        ? html`
    <main class="container-fluid">`
        : nav(ctx, frame.active, raw);
    return { head: html`${head(ctx, frame.title)}${top}`, tail: tail(ctx, raw), end: END };
}

export interface Page extends Frame {
    readonly body: Html;
    /** The page's Scripts section: after scanner.js (signed in) or pwa.js */
    readonly scripts?: Html;
}

export function layout(ctx: PageContext, page: Page): Html {
    const parts = layoutParts(ctx, page);
    return html`${parts.head}${page.body}${parts.tail}${page.scripts ?? ''}${parts.end}`;
}
