// Reports > Maintenance Due (#65 step 9), a 1:1 port of its part of Index.cshtml: the three counts and a row for each
// item with a schedule or out for service.
import type { MaintenanceReport, MaintenanceRow } from '../data/maintenance.ts';
import type { PageContext } from '../../../pages/context.ts';
import { shortDate } from '../../../pages/dates.ts';
import { html, type Html } from '../../../pages/html.ts';
import { figures, mark, placeCell } from './marks.ts';

function status(ctx: PageContext, row: MaintenanceRow): Html {
    const { t } = ctx.texts;
    if (row.out) return mark('info', 'tools', t('Out for maintenance'));
    if (row.overdue) return mark('bad', 'exclamation-triangle', t('Overdue'));
    return row.dueSoon ? mark('warn', 'clock-history', t('Due soon')) : mark('ok', 'check-circle', t('OK'));
}

function itemRow(ctx: PageContext, row: MaintenanceRow): Html {
    const { texts } = ctx;
    const { t } = texts;
    return html`
                        <tr>
                            <td class="fw-semibold">${row.name}</td>
                            <td class="text-muted small d-none d-lg-table-cell">${row.sku ?? '-'}</td>
                            <td class="text-muted small d-none d-md-table-cell">${placeCell(ctx, row.location)}</td>
                            <td class="text-muted small d-none d-md-table-cell">${row.lastMaintained === null ? t('Never') : shortDate(texts, row.lastMaintained)}</td>
                            <td class="small">${row.nextDue === null ? t('Not scheduled') : shortDate(texts, row.nextDue)}</td>
                            <td>${status(ctx, row)}</td>
                            <td class="text-muted small d-none d-lg-table-cell">${row.vendor ?? '-'}</td>
                        </tr>`;
}

export function* maintenanceTab(ctx: PageContext, report: MaintenanceReport): Generator<Html> {
    const { t, tn } = ctx.texts;
    yield figures([report.overdueCount, t('Overdue')], [report.dueSoonCount, t('Due Soon')], [report.outCount, t('Out for Maintenance')]);
    if (report.rows.length === 0) {
        yield html`
        <div class="text-center py-5 text-muted">
            <i class="bi bi-tools display-4"></i>
            <p class="mt-2">${t('No items have a maintenance schedule or are out for service.')}</p>
        </div>`;
        return;
    }
    yield html`
        <div class="il-sheet">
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
