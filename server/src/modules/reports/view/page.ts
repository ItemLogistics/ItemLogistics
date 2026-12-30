// The Reports page around its tab (#65 step 9), a 1:1 port of Index.cshtml: the title with the export and print
// buttons, the list of the tabs (pages/side-list.ts), the lines only the print shows, and the scripts. The tab's own markup
// comes in pieces from the file of the tab, so a page with many rows is rendered and sent in parts (pages/html.ts).
import { efDate } from '../../../db/db.ts';
import { urlEncode } from '../../../lib/url-encode.ts';
import type { PageContext } from '../../../pages/context.ts';
import { html, type Html } from '../../../pages/html.ts';
import { layout } from '../../../pages/layout/index.ts';
import { sideList } from '../../../pages/side-list.ts';
import { utcTime } from '../../../pages/utc-time.ts';
import { ACTIVITY_LIMIT } from '../data/activity.ts';
import { auditAsk, isInstalled, isOpen, type ReportQuery } from '../query.ts';
import { TABS, type Gates, type Tab } from '../tabs.ts';
import { periodText } from './pagers.ts';

/** QueryString.Create: each key with its value, a null one as "key=". */
export const queryString = (values: Readonly<Record<string, string | null>>): string =>
    Object.entries(values).map(([name, value]) => `${urlEncode(name)}=${urlEncode(value ?? '')}`).join('&');

/** The query of the export link: the file shows the same rows as the tab. */
export function exportQuery({ tab, checkouts, jobs, lost, pieces, software, audit }: ReportQuery): string {
    const handler = tab.export;
    if (handler === 'ExportAuditCsv') return queryString({ handler, ...auditAsk(audit) });
    if (handler === 'ExportJobsCsv')
        return queryString({ handler, client: jobs.client, job: jobs.jobNumber, item: jobs.item, show: jobs.show });
    if (handler === 'ExportCheckoutsCsv') return queryString({
        handler, show: checkouts.show, client: checkouts.clientId === null ? null : String(checkouts.clientId), q: checkouts.text,
        from: checkouts.from, to: checkouts.to, overdue: checkouts.onlyOverdue ? 'true' : null,
        ...(checkouts.service === undefined ? {} : { service: String(checkouts.service) }),
    });
    if (handler === 'ExportPiecesCsv') return queryString({ handler, q: pieces.text, numbered: pieces.onlyNumbered ? 'true' : null, ...(pieces.condition === null ? {} : { condition: String(pieces.condition) }) });
    if (handler === 'ExportSoftwareCsv') return queryString({ handler, q: software.text, kind: software.kind, show: software.show });
    return handler === 'ExportLostCsv' && lost.writtenOff
        ? queryString({ handler, show: 'writtenoff', from: lost.from, to: lost.to }) : queryString({ handler });
}

const titleOf = (ctx: PageContext, { tab, checkouts, lost }: ReportQuery): string =>
    tab.title(ctx.texts, { onlyOut: isOpen(checkouts.show), installed: isInstalled(checkouts.show), writtenOff: lost.writtenOff });

function head(ctx: PageContext, query: ReportQuery, tabs: readonly Tab[], now: number): Html {
    const { t } = ctx.texts;
    const { tab } = query;
    return html`
<link rel="stylesheet" href="${ctx.assets.asset('/css/reports.css')}" />
<div class="il-inv-head no-print">
    <h1 class="mb-0">${t('Reports')}</h1>
    <div>
        <a href="/Reports?${exportQuery(query)}" class="btn il-btn">
            <i class="bi bi-download" aria-hidden="true"></i>${tab.export === 'ExportCsv' ? t('Export inventory (CSV)') : t('Export CSV')}
        </a>${tab.name === 'audit' ? html`
        <a id="print-report" href="/Reports?${queryString({ tab: tab.name, ...auditAsk(query.audit), print: 'true' })}" class="btn il-btn">
            <i class="bi bi-printer" aria-hidden="true"></i>${t('Print')}
        </a>` : html`
        <button type="button" id="print-report" class="btn il-btn" onclick="printReport()">
            <i class="bi bi-printer" aria-hidden="true"></i>${t('Print')}
        </button>`}
    </div>
</div>

<div class="page-layout">${sideList(t('Reports'), [{ title: null, links: tabs.map((entry) => ({
        href: `/Reports?tab=${entry.name}`, icon: entry.icon, label: entry.label(ctx.texts), active: entry === tab,
    })) }])}
<div class="page-content il-rep">

<div class="print-title">${titleOf(ctx, query)} - ${utcTime(efDate(new Date(now)), tab.name === 'inventory' || tab.name === 'kits' ? 'datetime' : 'date')}</div>${tab.name === 'activity' ? html`
<p class="d-none d-print-block small mb-2">${periodText(ctx.texts, query.activity) ?? t('Latest {0} entries', ACTIVITY_LIMIT)}</p>` : ''}
<p class="d-none d-print-block small mb-2" id="print-filter" data-unit="${
    tab.name === 'activity' || tab.name === 'audit' ? 'entries' : tab.name === 'barcodes' ? query.labels.show : 'items'}"></p>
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
