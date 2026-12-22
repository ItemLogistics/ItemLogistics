// Reports > Maintenance Due (#65 step 9), a 1:1 port of its part of Index.cshtml: the three counts and a row for each
// item with a schedule or out for service.
import type { MaintenanceReport, MaintenanceRow } from '../data/maintenance.ts';
import type { PageContext } from '../../../pages/context.ts';
import { shortDate } from '../../../pages/dates.ts';
import { html, type Html } from '../../../pages/html.ts';

function status(ctx: PageContext, row: MaintenanceRow): Html {
    const { t } = ctx.texts;
    if (row.out) return html`<span class="badge bg-info text-dark">${t('Out for maintenance')}</span>`;
    if (row.overdue) return html`<span class="badge bg-danger">${t('Overdue')}</span>`;
    return row.dueSoon ? html`<span class="badge bg-warning text-dark">${t('Due soon')}</span>` : html`<span class="badge bg-success">${t('OK')}</span>`;
}

function itemRow(ctx: PageContext, row: MaintenanceRow): Html {
    const { texts } = ctx;
    const { t } = texts;
    return html`
                        <tr>
                            <td class="fw-semibold">${row.name}</td>
                            <td class="text-muted small d-none d-lg-table-cell">${row.sku ?? '-'}</td>
                            <td class="text-muted small d-none d-md-table-cell">${row.location ?? '-'}</td>
                            <td class="text-muted small d-none d-md-table-cell">${row.lastMaintained === null ? t('Never') : shortDate(texts, row.lastMaintained)}</td>
                            <td class="small">${row.nextDue === null ? t('Not scheduled') : shortDate(texts, row.nextDue)}</td>
                            <td>${status(ctx, row)}</td>
                            <td class="text-muted small d-none d-lg-table-cell">${row.vendor ?? '-'}</td>
                        </tr>`;
}

export function* maintenanceTab(ctx: PageContext, report: MaintenanceReport): Generator<Html> {
    const { t, tn } = ctx.texts;
    yield html`
    <div class="row g-2 g-sm-3 mb-4 no-print">
        <div class="col-4"><div class="card text-center p-2 p-sm-3"><div class="fs-4 fw-bold text-danger">${report.overdueCount}</div><div class="text-muted small">${t('Overdue')}</div></div></div>
        <div class="col-4"><div class="card text-center p-2 p-sm-3"><div class="fs-4 fw-bold text-warning">${report.dueSoonCount}</div><div class="text-muted small">${t('Due Soon')}</div></div></div>
        <div class="col-4"><div class="card text-center p-2 p-sm-3"><div class="fs-4 fw-bold text-info">${report.outCount}</div><div class="text-muted small">${t('Out for Maintenance')}</div></div></div>
    </div>`;
    if (report.rows.length === 0) {
        yield html`
        <div class="text-center py-5 text-muted">
            <i class="bi bi-tools display-4"></i>
            <p class="mt-2">${t('No items have a maintenance schedule or are out for service.')}</p>
        </div>`;
        return;
    }
    yield html`
        <div class="card">
            <div class="table-responsive">
                <table class="table table-sm mb-0">
                    <thead class="table-light">
                        <tr>
                            <th>${t('Name')}</th>
                            <th class="d-none d-lg-table-cell">${t('SKU')}</th>
                            <th class="d-none d-md-table-cell">${t('Location')}</th>
                            <th class="d-none d-md-table-cell">${t('Last Maintained')}</th>
                            <th>${t('Next Due')}</th>
                            <th>${t('Status')}</th>
                            <th class="d-none d-lg-table-cell">${t('Vendor')}</th>
                        </tr>
                    </thead>
                    <tbody>`;
    yield* report.rows.values().map((row) => itemRow(ctx, row));
    yield html`
                    </tbody>
                </table>
            </div>
        </div>
        <div class="text-muted small mt-2">${tn(report.rows.length, '{0} item', '{0} items')}</div>`;
}
