// GET / (alias /Index), the dashboard (#65 step 8g; Index.cshtml before): for any signed-in visitor, in the frame of
// the layout, read only (summary.ts). The page holds the sign-in's token (the layout), so tokenHeaders. 403 without
// roles and 503 without the database, as every page; a failure after the context is read shows the error page in the
// frame (500).
import type { Context, Hono } from 'hono';
import { isHosted } from '../../activity/recent.ts';
import { refused, SIGNED_IN } from '../../lib/guard.ts';
import { pageContext, type PageDeps } from '../../pages/context.ts';
import { markPage } from '../../pages/error-page.ts';
import { tokenHeaders } from '../../pages/headers.ts';
import { pageResponse } from '../../pages/html.ts';
import { holderIn } from '../../stock/check-places.ts';
import { dashboardSummary } from './summary.ts';
import { dashboardPage } from './view.ts';

export function registerDashboardPage(app: Hono, deps: PageDeps, now: () => number): void {
    app.get('/', async (c: Context) => {
        const no = refused(c, deps.db, SIGNED_IN);
        if (no !== null) return no;
        markPage(c, (failed) => pageContext(failed, deps));
        const ctx = pageContext(c, deps);
        const summary = await dashboardSummary(deps.db!, { now: now(), hosted: isHosted(), unknown: ctx.texts.t('Unknown'), holder: holderIn(ctx.texts.t) });
        const page = dashboardPage(ctx, summary);
        tokenHeaders(c);
        return pageResponse(c, page);
    });
}
