// Reports > Maintenance Due (#65 step 9): the three counts and a row for each
// item with a schedule or out for service.
import type { MaintenanceReport, MaintenanceRow } from '../data/maintenance.ts';
import type { PageContext } from '../../../pages/context.ts';
import { shortDate } from '../../../pages/dates.ts';
import { html, type Html } from '../../../pages/html.ts';
import { FROM_LG, FROM_MD, tableSheet } from '../../../pages/table.ts';
import { figures, mark, nothingYet, placeCell } from './marks.ts';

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
        yield nothingYet('tools', t('No items have a maintenance schedule or are out for service.'));
        return;
    }
    yield* tableSheet([[t('Name')], [t('SKU'), FROM_LG], [t('Location'), FROM_MD], [t('Last Maintained'), FROM_MD], [t('Next Due')], [t('Status')], [t('Vendor'), FROM_LG]],
        report.rows.values().map((row) => itemRow(ctx, row)));
    yield html`
        <div class="text-muted small mt-2">${tn(report.rows.length, '{0} item', '{0} items')}</div>`;
}
