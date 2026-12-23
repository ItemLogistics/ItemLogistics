// The page "not found" in the frame (#170): what a signed-in visitor sees at an address without a page, and at a page
// whose module is off. The front asks for it (front/not-found.ts), so it knows the visitor by the headers of every page.
// The address itself is only in the language links, escaped as on every page (shell.returnUrl).
import type { Hono } from 'hono';
import { SIGNED_IN, refused } from '../lib/guard.ts';
import { MODULES } from '../modules/registry.ts';
import { mark } from './brand.ts';
import { isInRole, pageContext, type PageContext, type PageDeps } from './context.ts';
import { tokenHeaders } from './headers.ts';
import { html, pageResponse, type Html } from './html.ts';
import { layout } from './layout/index.ts';

const PATH = '/internal/not-found';

/** The path the front asks the app for; module: the one the page belongs to, null for an address without a page. */
export const notFoundPath = (module: string | null): string => (module === null ? PATH : `${PATH}/${module}`);

/** key: the module of the page. It is named only while it is off. */
export function notFoundPage(ctx: PageContext, key: string | null): Html {
    const { t } = ctx.texts;
    const module = MODULES.find((m) => m.key === key && ctx.modules[m.key] === false);
    const admin = isInRole(ctx, 'Admin');
    const body = html`
<div class="text-center py-5" id="page-not-found">
    ${mark(112)}
    <h1 class="mt-3">${t('Page not found')}</h1>
    <p class="text-muted">${module === undefined ? t('There is no page at this address.') : t('The {0} module is disabled.', t(module.name))}${
    module !== undefined && !admin ? html` ${t('An administrator can enable the module.')}` : ''}</p>${module === undefined ? html`
    <p class="text-muted">${t('Nothing here but the cat.')}</p>` : ''}
    <a href="/" class="btn btn-primary mt-2">${t('Go to Dashboard')}</a>${module !== undefined && admin ? html`
    <a href="/Settings?tab=modules" class="btn btn-outline-secondary mt-2">${t('Settings → Modules')}</a>` : ''}
</div>
`;
    return layout(ctx, { title: t('Page not found'), active: null, body });
}

export function registerNotFoundPage(app: Hono, deps: PageDeps): void {
    app.get(`${PATH}/:module?`, (c) => {
        const no = refused(c, deps.db, SIGNED_IN);
        if (no !== null) return no;
        const page = notFoundPage(pageContext(c, deps), c.req.param('module') ?? null);
        tokenHeaders(c);
        return pageResponse(c, page, { status: 404 });
    });
}
