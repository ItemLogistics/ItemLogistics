// The dashboard's body, a 1:1 port of Index.cshtml (#65 step 8g): the quick SKU field, the four counts, the card of
// the items available to check out (dashboard.js fills it from /api/inventory/available), and the cards of low stock,
// the open checkouts, the lost items and the recent activity, each with the pager dashboard.js drives. "Add Item" in
// the empty card is for Admin and Manager.
import { isInRole, type PageContext } from '../../pages/context.ts';
import { html, join, num, type Html } from '../../pages/html.ts';
import { frameFlags } from '../../pages/layout/flags.ts';
import { layout } from '../../pages/layout/index.ts';
import { utcTime } from '../../pages/utc-time.ts';
import { isOverdueAfter } from '../../stock/due.ts';
import { REPORT_READERS } from '../reports/tabs.ts';
import type { DashboardSummary } from './summary.ts';

/** The handlers of a card's pager, each written whole (no value inside an on* handler, test/pages-lint.test.ts). */
interface PagerTags { readonly id: string; readonly select: Html; readonly prev: Html; readonly next: Html }
const PAGERS = {
    ls: { id: 'ls-pg',
        select: html`<select class="form-select form-select-sm py-0" style="width:auto" onchange="pgSz('ls-pg',this.value)">`,
        prev: html`<button class="btn btn-sm btn-outline-secondary py-0 px-2" id="ls-pg-prev" onclick="pgGo('ls-pg',-1)">`,
        next: html`<button class="btn btn-sm btn-outline-secondary py-0 px-2" id="ls-pg-next" onclick="pgGo('ls-pg',1)">` },
    co: { id: 'co-pg',
        select: html`<select class="form-select form-select-sm py-0" style="width:auto" onchange="pgSz('co-pg',this.value)">`,
        prev: html`<button class="btn btn-sm btn-outline-secondary py-0 px-2" id="co-pg-prev" onclick="pgGo('co-pg',-1)">`,
        next: html`<button class="btn btn-sm btn-outline-secondary py-0 px-2" id="co-pg-next" onclick="pgGo('co-pg',1)">` },
    lost: { id: 'lost-pg',
        select: html`<select class="form-select form-select-sm py-0" style="width:auto" onchange="pgSz('lost-pg',this.value)">`,
        prev: html`<button class="btn btn-sm btn-outline-secondary py-0 px-2" id="lost-pg-prev" onclick="pgGo('lost-pg',-1)">`,
        next: html`<button class="btn btn-sm btn-outline-secondary py-0 px-2" id="lost-pg-next" onclick="pgGo('lost-pg',1)">` },
    act: { id: 'act-pg',
        select: html`<select class="form-select form-select-sm py-0" style="width:auto" onchange="pgSz('act-pg',this.value)">`,
        prev: html`<button class="btn btn-sm btn-outline-secondary py-0 px-2" id="act-pg-prev" onclick="pgGo('act-pg',-1)">`,
        next: html`<button class="btn btn-sm btn-outline-secondary py-0 px-2" id="act-pg-next" onclick="pgGo('act-pg',1)">` },
} as const satisfies Record<string, PagerTags>;

/** The page sizes of a card's pager, 5 selected, and its buttons, as each card of Index.cshtml writes them. */
function pager(ctx: PageContext, p: PagerTags): Html {
    const { t } = ctx.texts;
    return html`
                    <div class="d-flex align-items-center justify-content-between px-3 py-2 border-top small text-muted" id="${p.id}-bar">
                        <span id="${p.id}-range"></span>
                        <div class="d-flex align-items-center gap-1">
                            ${p.select}
                                <option value="5" selected>${t('{0} / page', 5)}</option>
                                <option value="10">${t('{0} / page', 10)}</option>
                                <option value="50">${t('{0} / page', 50)}</option>
                                <option value="100">${t('{0} / page', 100)}</option>
                            </select>
                            ${p.prev}&#8249;</button>
                            <span class="px-1" id="${p.id}-lbl"></span>
                            ${p.next}&#8250;</button>
                        </div>
                    </div>`;
}

/** A location under an item's name, when it has one (!string.IsNullOrEmpty). */
const location = (value: string | null): Html | string =>
    value === null || value === '' ? '' : html`
                                            <div class="text-muted" style="font-size:0.75rem">${value}</div>`;

/** The links to the reports are there while the Reports module is on, for the roles that may open them. */
const reports = (ctx: PageContext): boolean => frameFlags(ctx).reportsOn && REPORT_READERS.some((role) => isInRole(ctx, role));

function counts(ctx: PageContext, s: DashboardSummary): Html {
    const { t } = ctx.texts;
    return html`
<div class="row g-3 mb-4">
    <div class="col-6 col-md-3 col-xl-2">
        <div class="stat-card h-100 border-start border-primary border-4">
            <div class="stat-icon text-primary"><i class="bi bi-boxes"></i></div>
            <div><div class="stat-value">${s.totalItems}</div><div class="stat-label text-wrap">${t('Items')}</div></div>
        </div>
    </div>
    <div class="col-6 col-md-3 col-xl-2">
        <div class="stat-card h-100 border-start border-success border-4">
            <div class="stat-icon text-success"><i class="bi bi-stack"></i></div>
            <div><div class="stat-value">${s.totalQuantity}</div><div class="stat-label text-wrap">${t('In Stock')}</div></div>
        </div>
    </div>
    <div class="col-6 col-md-3 col-xl-2">
        ${reports(ctx) ? html`<a href="/Reports?tab=stock" class="text-decoration-none d-block h-100">
        <div class="stat-card h-100 border-start border-warning border-4" style="cursor:pointer" title="${t('View low stock report')}">` : html`<div class="stat-card h-100 border-start border-warning border-4">`}
            <div class="stat-icon text-warning"><i class="bi bi-exclamation-triangle"></i></div>
            <div><div class="stat-value">${s.lowStockCount}</div><div class="stat-label text-wrap">${t('Low Stock')}</div></div>
        </div>
        ${reports(ctx) ? html`</a>` : ''}
    </div>
    <div class="col-6 col-md-3 col-xl-2">
        ${reports(ctx) ? html`<a href="/Reports?tab=checkout" class="text-decoration-none d-block h-100">
        <div class="stat-card h-100 border-start border-info border-4" style="cursor:pointer" title="${t('View checked out report')}">` : html`<div class="stat-card h-100 border-start border-info border-4">`}
            <div class="stat-icon text-info"><i class="bi bi-box-arrow-up-right"></i></div>
            <div><div class="stat-value">${s.checkedOutCount}</div><div class="stat-label text-wrap">${t('Checked Out')}</div>${s.inCheckCount === 0 ? '' : html`<div class="text-muted small text-wrap">${t('In check: {0}', s.inCheckCount)}</div>`}</div>
        </div>
        ${reports(ctx) ? html`</a>` : ''}
    </div>
</div>`;
}

function available(ctx: PageContext): Html {
    const { t } = ctx.texts;
    const canManage = isInRole(ctx, 'Admin') || isInRole(ctx, 'Manager');
    return html`
<div class="card mb-3">
    <div class="card-header d-flex align-items-center flex-wrap gap-2">
        <i class="bi bi-box-arrow-up-right text-success me-1"></i>
        <strong>${t('Available to Checkout')}</strong>
        <span id="avail-count-badge" class="badge bg-success ms-1 d-none"></span>
        <div class="ms-auto input-group input-group-sm" style="max-width:240px">
            <input type="text" id="avail-filter" class="form-control" placeholder="${t('Filter by name or category…')}" oninput="filterAvailItems()" />
            <button class="btn btn-outline-secondary" onclick="filterAvailItems()"><i class="bi bi-search"></i></button>
        </div>
    </div>
    <div class="card-body p-0">
        <div id="avail-loading" class="text-muted p-3 small"><span class="spinner-border spinner-border-sm me-2"></span>${t('Loading…')}</div>
        <div id="avail-error" class="d-none text-danger p-3 small"><i class="bi bi-exclamation-circle me-1"></i>${t('Could not load items.')}</div>
        <div id="avail-empty" class="d-none p-3 small d-flex align-items-center gap-2 flex-wrap">
            <span class="text-muted"><i class="bi bi-inbox me-1"></i>${t('No reusable items match the filter.')}</span>
            ${canManage ? html`
                <button class="btn btn-sm btn-outline-primary" onclick="openScannerModal(document.getElementById('avail-filter').value.trim() || null)">
                    <i class="bi bi-plus-lg me-1"></i> ${t('Add Item')}
                </button>` : ''}
        </div>
        <div id="avail-results" class="d-none">
            <table class="table table-sm mb-0">
                <thead class="table-light"><tr><th>${t('Item')}</th><th>${t('Category')}</th><th class="text-end">${t('Available')}</th><th></th></tr></thead>
                <tbody id="avail-tbody"></tbody>
            </table>
            <div class="d-flex align-items-center justify-content-between px-3 py-2 border-top small text-muted">
                <span id="avail-range-label"></span>
                <div class="d-flex align-items-center gap-1">
                    <select id="avail-page-size" class="form-select form-select-sm py-0" style="width:auto" onchange="changeAvailPageSize(this.value)">
                        <option value="5" selected>${t('{0} / page', 5)}</option>
                        <option value="10">${t('{0} / page', 10)}</option>
                        <option value="50">${t('{0} / page', 50)}</option>
                        <option value="100">${t('{0} / page', 100)}</option>
                    </select>
                    <button id="avail-prev" class="btn btn-sm btn-outline-secondary py-0 px-2" onclick="changeAvailPage(-1)">&#8249;</button>
                    <span id="avail-page-label" class="px-1"></span>
                    <button id="avail-next" class="btn btn-sm btn-outline-secondary py-0 px-2" onclick="changeAvailPage(1)">&#8250;</button>
                </div>
            </div>
        </div>
    </div>
</div>`;
}

/** A card of the lower row: its header (icon, title, a badge when count > 0, the report link) and its body. */
function card(icon: string, title: string, badge: Html | string, link: Html | string, body: Html): Html {
    return html`
    <div class="col-lg-6">
        <div class="card h-100">
            <div class="card-header d-flex align-items-center">
                <i class="${icon} me-2"></i>
                <strong>${title}</strong>
                ${badge}
                ${link}
            </div>
            <div class="card-body p-0">${body}
            </div>
        </div>
    </div>`;
}

const badge = (cls: string, count: number): Html | string => (count > 0 ? html`<span class="${cls} ms-2">${count}</span>` : '');
const report = (ctx: PageContext, tab: string, text: string): Html | string =>
    (reports(ctx) ? html`<a href="/Reports?tab=${tab}" class="ms-auto btn btn-sm btn-outline-secondary">${text}</a>` : '');
const allGood = (text: string): Html => html`
                    <p class="text-muted p-3 mb-0 small"><i class="bi bi-check-circle me-1"></i>${text}</p>`;

function lowStock(ctx: PageContext, s: DashboardSummary): Html {
    const { t } = ctx.texts;
    const body = s.lowStock.length === 0 ? allGood(t('All stock levels OK.')) : html`
                    <table class="table table-sm mb-0">
                        <thead class="table-light"><tr><th>${t('Item')}</th><th class="text-end">${t('Avail')}</th><th class="text-end">${t('Min')}</th></tr></thead>
                        <tbody id="ls-tbody">${join(s.lowStock.map((item) => html`
                                <tr>
                                    <td>
                                        <button type="button" onclick="openItemModal(${num(item.id)})" class="btn btn-link p-0 fw-semibold text-start text-decoration-none">${item.name}</button>${location(item.location)}
                                    </td>
                                    <td class="text-end fw-bold text-danger">${item.available}</td>
                                    <td class="text-end text-muted">${item.minimum}</td>
                                </tr>`))}
                        </tbody>
                    </table>${pager(ctx, PAGERS.ls)}`;
    return card('bi bi-exclamation-triangle-fill text-warning', t('Low Stock'), badge('badge bg-warning text-dark', s.lowStockCount),
        report(ctx, 'stock', t('View report')), body);
}

function checkedOut(ctx: PageContext, s: DashboardSummary): Html {
    const { t } = ctx.texts;
    const body = s.checkedOut.length === 0 ? allGood(t('No items currently checked out.')) : html`
                    <table class="table table-sm mb-0">
                        <thead class="table-light"><tr><th>${t('Item')}</th><th>${t('With')}</th><th class="d-none d-md-table-cell">${t('Client')}</th><th class="text-end">${t('Qty')}</th><th class="text-end">${t('Days')} <span class="text-muted fw-normal" title="${t('Rows highlighted yellow are overdue (>7 days)')}" style="font-size:.75rem">ⓘ</span></th></tr></thead>
                        <tbody id="co-tbody">${join(s.checkedOut.map((row) => {
        const overdue = isOverdueAfter(row.daysOut);
        return html`
                                <tr class="${overdue ? 'table-warning' : ''}"
                                    style="cursor:pointer" onclick="openItemModal(${num(row.itemId)})">
                                    <td>
                                        <div class="fw-semibold">${row.itemName}</div>${location(row.itemLocation)}
                                    </td>
                                    <td class="small">${row.checkedOutBy}</td>
                                    <td class="small text-muted d-none d-md-table-cell">${row.clientName ?? '—'}</td>
                                    <td class="text-end">${row.quantity}</td>
                                    <td class="text-end ${overdue ? 'text-warning fw-bold' : 'text-muted'}">${row.daysOut}</td>
                                </tr>`;
    }))}
                        </tbody>
                    </table>${pager(ctx, PAGERS.co)}`;
    return card('bi bi-box-arrow-up-right text-info', t('Checked Out'), badge('badge bg-info text-dark', s.checkedOutCount),
        report(ctx, 'checkout', t('View report')), body);
}

function lost(ctx: PageContext, s: DashboardSummary): Html {
    const { t } = ctx.texts;
    const body = s.lost.length === 0 ? allGood(t('No lost items recorded.')) : html`
                    <table class="table table-sm mb-0">
                        <thead class="table-light"><tr><th>${t('Item')}</th><th>${t('Last With')}</th><th class="text-end">${t('Qty')}</th><th>${t('Date')}</th></tr></thead>
                        <tbody id="lost-tbody">${join(s.lost.map((row) => html`
                                <tr>
                                    <td>
                                        <button type="button" onclick="openItemModal(${num(row.itemId)})" class="btn btn-link p-0 fw-semibold text-start text-decoration-none">${row.itemName}</button>${location(row.itemLocation)}
                                    </td>
                                    <td class="small">${row.lastCheckedOutBy}</td>
                                    <td class="text-end text-danger fw-bold">${row.quantity}</td>
                                    <td class="small text-muted text-nowrap">${utcTime(row.lostAt, 'date')}</td>
                                </tr>`))}
                        </tbody>
                    </table>${pager(ctx, PAGERS.lost)}`;
    return card('bi bi-x-circle-fill text-danger', t('Lost Items'), badge('badge bg-danger', s.lostItemCount),
        report(ctx, 'lost', t('View report')), body);
}

function activity(ctx: PageContext, s: DashboardSummary): Html {
    const { t } = ctx.texts;
    const body = s.activity.length === 0 ? html`
                    <p class="text-muted p-3 mb-0">${t('No activity recorded yet.')}</p>` : html`
                    <div class="activity-list" id="act-list">${join(s.activity.map((log) => html`
                            <div class="activity-item d-flex align-items-start px-3 py-2 border-bottom">
                                <i class="bi bi-dot fs-4 text-primary me-1 mt-n1"></i>
                                <div class="flex-grow-1 small">
                                    <span class="fw-semibold">${log.username}</span>
                                    <span class="text-muted">: ${log.details ?? ''}</span>
                                    <div class="text-muted" style="font-size:0.75rem">${utcTime(log.timestamp, 'datetime-short')}</div>
                                </div>
                            </div>`))}
                    </div>${pager(ctx, PAGERS.act)}`;
    return card('bi bi-activity', t('Recent Activity'), '', report(ctx, 'activity', t('Full log')), body);
}

export function dashboardBody(ctx: PageContext, s: DashboardSummary): Html {
    const { t } = ctx.texts;
    return html`
<div class="d-flex justify-content-between align-items-center mb-3 flex-wrap gap-2">
    <h1 class="h3 mb-0">${t('Dashboard')}</h1>
    <div class="d-flex gap-2 align-items-center quick-sku-bar">
        <div class="input-group input-group-sm quick-sku" style="width:220px">
            <input type="text" id="quick-sku" class="form-control" placeholder="${t('Enter SKU / scan')}" />
            <button class="btn btn-outline-secondary" onclick="openScannerModal(document.getElementById('quick-sku').value)">
                <i class="bi bi-search"></i>
            </button>
        </div>
        <button class="btn btn-sm btn-primary" onclick="openScannerModal(null)" title="${t('Scan barcode')}">
            <i class="bi bi-upc-scan me-1"></i> ${t('Scan')}
        </button>
    </div>
</div>
${counts(ctx, s)}
${available(ctx)}

<div class="row g-3">${lowStock(ctx, s)}
${checkedOut(ctx, s)}
${lost(ctx, s)}
${activity(ctx, s)}
</div>
`;
}

export function dashboardPage(ctx: PageContext, s: DashboardSummary): Html {
    return layout(ctx, {
        title: ctx.texts.t('Dashboard'), active: 'Dashboard', body: dashboardBody(ctx, s),
        scripts: html`
<script src="${ctx.assets.asset('/js/dashboard.js')}"></script>
`,
    });
}
