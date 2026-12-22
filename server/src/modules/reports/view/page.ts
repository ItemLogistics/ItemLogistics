// The Reports page around its tab (#65 step 9), a 1:1 port of Index.cshtml: the title with the export and print
// buttons, the navigation (a select on a phone), the lines only the print shows, and the scripts. The tab's own markup
// comes in pieces from the file of the tab, so a page with many rows is rendered and sent in parts (pages/html.ts).
import { efDate } from '../../../db/sqlite.ts';
import { urlEncode } from '../../../lib/url-encode.ts';
import type { PageContext } from '../../../pages/context.ts';
import { attrs, html, join, type Html } from '../../../pages/html.ts';
import { layout } from '../../../pages/layout/index.ts';
import { utcTime } from '../../../pages/utc-time.ts';
import { ACTIVITY_LIMIT } from '../data/activity.ts';
import type { ReportQuery } from '../query.ts';
import { TABS, type Gates, type Tab } from '../tabs.ts';
import { periodText } from './pagers.ts';

/** QueryString.Create: each key with its value, a null one as "key=". */
const queryString = (values: Readonly<Record<string, string | null>>): string =>
    Object.entries(values).map(([name, value]) => `${urlEncode(name)}=${urlEncode(value ?? '')}`).join('&');

/** The query of the export link: the file shows the same rows as the tab. */
export function exportQuery({ tab, checkouts, jobs, lost }: ReportQuery): string {
    const handler = tab.export;
    if (handler === 'ExportJobsCsv')
        return queryString({ handler, client: jobs.client, job: jobs.jobNumber, item: jobs.item, show: jobs.show });
    if (handler === 'ExportCheckoutsCsv') return queryString({
        handler, show: checkouts.show, client: checkouts.clientId === null ? null : String(checkouts.clientId), q: checkouts.text,
        from: checkouts.from, to: checkouts.to, overdue: checkouts.onlyOverdue ? 'true' : null,
    });
    return handler === 'ExportLostCsv' && lost.writtenOff
        ? queryString({ handler, show: 'writtenoff', from: lost.from, to: lost.to }) : queryString({ handler });
}

const titleOf = (ctx: PageContext, { tab, checkouts, lost }: ReportQuery): string =>
    tab.title(ctx.texts, { onlyOut: checkouts.show === 'Out', writtenOff: lost.writtenOff });

function head(ctx: PageContext, query: ReportQuery, tabs: readonly Tab[], now: number): Html {
    const { t } = ctx.texts;
    const { tab } = query;
    return html`
<div class="d-flex justify-content-between align-items-center mb-4 no-print">
    <h1 class="h3 mb-0">${t('Reports')}</h1>
    <div class="d-flex gap-2">
        <a href="/Reports?${exportQuery(query)}" class="btn btn-sm btn-outline-success">
            <i class="bi bi-download me-1"></i> ${tab.export === 'ExportCsv' ? t('Export inventory (CSV)') : t('Export CSV')}
        </a>
        <button id="print-report" class="btn btn-sm btn-outline-secondary" onclick="printReport()">
            <i class="bi bi-printer me-1"></i> ${t('Print')}
        </button>
    </div>
</div>

<select class="form-select page-sidenav-select no-print" onchange="location.href=this.value">${join(tabs.map((entry) => html`
    <option value="/Reports?tab=${entry.name}"${attrs({ selected: entry === tab ? 'selected' : null })}>${entry.label(ctx.texts)}</option>`))}
</select>

<div class="page-layout">
<nav class="page-sidenav no-print">${join(tabs.map((entry) => html`
    <a href="/Reports?tab=${entry.name}" class="nav-link ${entry === tab ? 'active' : ''}"><i class="bi ${entry.icon}"></i> ${entry.label(ctx.texts)}</a>`))}
</nav>
<div class="page-content">

<div class="print-title">${titleOf(ctx, query)} - ${utcTime(efDate(new Date(now)), tab.name === 'inventory' || tab.name === 'kits' ? 'datetime' : 'date')}</div>${tab.name === 'activity' ? html`
<p class="d-none d-print-block small mb-2">${periodText(ctx.texts, query.activity) ?? t('Latest {0} entries', ACTIVITY_LIMIT)}</p>` : ''}
<p class="d-none d-print-block small mb-2" id="print-filter" data-unit="${
    tab.name === 'activity' ? 'entries' : tab.name === 'barcodes' && query.labels.locations ? 'locations' : 'items'}"></p>
`;
}

/** The script a tab brings, then the page's own. */
function scripts(ctx: PageContext, tab: Tab): Html {
    return html`${tab.name === 'reconcile' ? html`
<script src="${ctx.assets.asset('/js/reports-reconcile.js')}"></script>` : tab.name === 'valuation' ? html`
<script src="${ctx.assets.asset('/js/reports-valuation.js')}"></script>` : tab.name === 'forecast' ? html`
<script src="${ctx.assets.asset('/js/reports-forecast.js')}"></script>` : ''}
<script src="${ctx.assets.asset('/js/reports.js')}"></script>
`;
}

/** The page in the frame of the layout, for renderParts: body goes where the frame has its place. */
export const reportsFrame = (ctx: PageContext, query: ReportQuery) => (body: Html): Html =>
    layout(ctx, { title: titleOf(ctx, query), active: 'Reports', body, scripts: scripts(ctx, query.tab) });

/** Everything between the bar and the scripts, in pieces; content is the tab's own markup. */
export function* reportsBody(ctx: PageContext, query: ReportQuery, gates: Gates, now: number, content: Iterable<Html>): Generator<Html> {
    yield head(ctx, query, TABS.filter((tab) => tab.shown(gates)), now);
    yield* content;
    yield html`

</div>
</div>
`;
}
