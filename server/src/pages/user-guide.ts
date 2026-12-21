// GET /UserGuide (alias /UserGuide/Index), a 1:1 port of UserGuide/Index.cshtml (#65 step 8f): the user guide in a frame
// of the layout, for any signed-in visitor. The frame loads /guide/index.html (modules/guide), guide-frame.js opens the
// part a /UserGuide#part address names. The page holds the sign-in's token (the layout), so tokenHeaders.
import type { Context, Hono } from 'hono';
import { refused, SIGNED_IN } from '../lib/guard.ts';
import { pageContext, type PageContext, type PageDeps } from './context.ts';
import { markPage } from './error-page.ts';
import { tokenHeaders } from './headers.ts';
import { html, pageResponse, type Html } from './html.ts';
import { layout } from './layout/index.ts';

export function userGuideBody(ctx: PageContext): Html {
    const { t } = ctx.texts;
    return html`
<style>
    /* Remove main padding so the iframe fills edge to edge */
    #content-wrapper > main {
        padding: 0 !important;
        overflow: hidden;
        display: flex;
        flex-direction: column;
    }
    .user-guide-frame {
        display: block;
        width: 100%;
        height: 100%;
        min-height: 0;
        border: none;
    }
    /* content-wrapper needs to stretch to fill remaining space */
    #content-wrapper {
        flex: 1;
        min-height: 0;
    }
</style>
${ctx.lang === 'en' ? '' : html`
    <div class="small text-muted px-3 py-2 border-bottom">${t('The user guide is in English.')}</div>`}
<iframe class="user-guide-frame"
        src="/guide/index.html"
        title="${t('User Guide')}"
        loading="lazy">
</iframe>
<script src="${ctx.assets.asset('/js/guide-frame.js')}"></script>
`;
}

export function userGuidePage(ctx: PageContext): Html {
    return layout(ctx, { title: ctx.texts.t('User Guide'), active: 'UserGuide', body: userGuideBody(ctx) });
}

export function registerUserGuidePage(app: Hono, deps: PageDeps): void {
    app.get('/UserGuide', (c: Context) => {
        const no = refused(c, deps.db, SIGNED_IN);
        if (no !== null) return no;
        markPage(c, (failed) => pageContext(failed, deps));
        const page = userGuidePage(pageContext(c, deps));
        tokenHeaders(c);
        return pageResponse(c, page);
    });
}
