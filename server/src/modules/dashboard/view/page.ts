// The overview (#199), the first page after the sign-in: what there is to do today at the left, beside it what can be checked
// out, what else is out and what is lost, and the newest activity. After a booking dashboard-todo.js reads this page again
// and puts every part with data-fresh in place of the one that is shown. Its style sheet is first in the body: no other page
// loads it, and its rules come after those every page has.
import type { PageContext } from '../../../pages/context.ts';
import { mark } from '../../../pages/brand.ts';
import { html, join, type Html } from '../../../pages/html.ts';
import { layout } from '../../../pages/layout/index.ts';
import type { UpdateNotice } from '../../updates/notice.ts';
import type { DashboardSummary } from '../summary.ts';
import { figures } from './figures.ts';
import { activity, noItems, side } from './side.ts';
import { todo } from './todo.ts';

/** today: yyyy-MM-dd in the site's zone. wanted: which kind of what there is to do (chips.ts) */
export const dashboardBody = (ctx: PageContext, s: DashboardSummary, today: string, wanted?: string): Html => html`${figures(ctx.texts, s, today)}
${s.totalItems === 0 ? html`<div class="il-over">${noItems(ctx, mark(84))}${s.activity.length === 0 ? '' : activity(ctx, s)}
</div>` : html`<div class="il-cols il-over">${todo(ctx, s, today, wanted)}${side(ctx, s)}${activity(ctx, s)}
</div>`}
`;

/** How the last update from the browser ended (modules/updates/notice.ts); its script writes it, unless it was closed on this device. */
const updateLine = ({ texts: { t } }: PageContext, { last, version }: UpdateNotice): Html => html`
<div class="il-note il-upd-note" id="update-notice" data-last="${JSON.stringify(last)}" data-version="${version}" hidden>
    <div id="update-notice-text" role="status"></div>
    <button type="button" class="btn-close" aria-label="${t('Close')}"></button>
</div>`;

/** What is wrong with the certificate of the app (modules/updates/cert-notice.ts), with the way to its tab. */
const certificateLine = ({ texts: { t } }: PageContext, warnings: readonly string[]): Html => html`
<div class="il-note il-note-alarm il-upd-note" id="certificate-notice">
    <div>${join(warnings.map((text) => html`
        <p>${text}</p>`))}
    </div>
    <a href="/Settings?tab=certificates">${t('Certificates')}</a>
</div>`;

export function dashboardPage(ctx: PageContext, s: DashboardSummary, today: string, notice: UpdateNotice | null = null, warnings: readonly string[] = [], wanted?: string): Html {
    const a = ctx.assets;
    return layout(ctx, {
        title: ctx.texts.t('Dashboard'), active: 'Dashboard',
        body: html`<link rel="stylesheet" href="${a.asset('/css/dashboard.css')}" />${warnings.length === 0 ? '' : certificateLine(ctx, warnings)}${notice === null ? '' : updateLine(ctx, notice)}${dashboardBody(ctx, s, today, wanted)}`,
        scripts: html`
<script src="${a.asset('/js/dashboard.js')}"></script>
<script src="${a.asset('/js/dashboard-todo.js')}"></script>${notice === null ? '' : html`
<script src="${a.asset('/js/update-notice.js')}"></script>`}
`,
    });
}
