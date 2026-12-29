// GET /, the overview (#199): for any signed-in visitor, in the frame of the layout, read only (summary.ts). ?todo= shows one kind
// of what there is to do (view/chips.ts); everything else on the page stays the same.
// The page holds the sign-in's token (the layout), so tokenHeaders. 403 without roles and 503 without the database, as every
// page; a failure after the context is read shows the error page in the frame (500).
import type { Context, Hono } from 'hono';
import { isHosted } from '../../activity/recent.ts';
import type { HostState } from '../../hosting/host-state.ts';
import { queryValues } from '../../lib/aspnet-query.ts';
import { refused, SIGNED_IN } from '../../lib/guard.ts';
import { today, zoneOfPage } from '../../lib/zone.ts';
import { pageContext, type PageDeps } from '../../pages/context.ts';
import { markPage } from '../../pages/error-page.ts';
import { tokenHeaders } from '../../pages/headers.ts';
import { pageResponse } from '../../pages/html.ts';
import { holderIn } from '../../stock/check-places.ts';
import { user } from '../../visitor.ts';
import { certificateWarnings } from '../updates/cert-notice.ts';
import { updateNotice } from '../updates/notice.ts';
import { dashboardSummary } from './summary.ts';
import { dashboardPage } from './view/page.ts';

export function registerDashboardPage(app: Hono, deps: PageDeps & { readonly host: HostState }, now: () => number): void {
    app.get('/', async (c: Context) => {
        const no = refused(c, deps.db, SIGNED_IN);
        if (no !== null) return no;
        markPage(c, (failed) => pageContext(failed, deps));
        const ctx = pageContext(c, deps);
        const { t } = ctx.texts, time = now(), zone = zoneOfPage(ctx.shell);
        const summary = await dashboardSummary(deps.db!, {
            now: time, zone, hosted: isHosted(), maintenance: ctx.modules['maintenance'] === true, software: ctx.modules['software'] === true, unknown: t('Unknown'), holder: holderIn(t),
        });
        const notice = await updateNotice({ host: deps.host, db: deps.db!, roles: ctx.roles, userId: user(c)?.id ?? null, now: time });
        const warnings = ctx.roles.includes('Admin') ? certificateWarnings(ctx.texts, deps.host, time) : [];
        const page = dashboardPage(ctx, summary, today(zone, time), notice, warnings, queryValues(c.req.url, 'todo')[0]);
        tokenHeaders(c);
        return pageResponse(c, page);
    });
}
