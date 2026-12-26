// Reports > Stock Levels (#65 step 9): the three counts, the filters reports.js
// applies, and a row for each item, one that is low on stock marked.
import { dayMonth, shortDate } from '../../../pages/dates.ts';
import type { PageContext } from '../../../pages/context.ts';
import { html, type Html } from '../../../pages/html.ts';
import { tick } from '../../../pages/parts.ts';
import { FROM_LG, FROM_MD, NUMBER, tableSheet } from '../../../pages/table.ts';
import { daysBetween } from '../../../lib/zone.ts';
import { typeName, type StockReport, type StockRow } from '../data/stock.ts';
import { figures, kind, mark, placeCell } from './marks.ts';
import { kitOption, outAndHeld, pager, PAGERS, type Held } from './pagers.ts';

/** An expiry up to so many days ahead is marked. */
const SOON_DAYS = 30;

function expiry(ctx: PageContext, day: string | null, today: string): Html | string {
    if (day === null) return html`<span class="text-muted">-</span>`;
    const days = daysBetween(today, day);
    if (days < 0) return mark('bad', 'calendar-x', ctx.texts.t('Expired'));
    return days <= SOON_DAYS ? mark('warn', 'clock-history', dayMonth(ctx.texts, day)) : shortDate(ctx.texts, day);
}

function row(ctx: PageContext, { item, available, low }: StockRow, today: string, held: Held): Html {
    const { t } = ctx.texts;
    const { out, lines } = outAndHeld(ctx.texts, item, held);
    const type = typeName(item.type);
    return html`
                    <tr class="${low ? 'il-paper-warn' : ''}"
                        data-type="${type}"
                        data-low="${low ? 'true' : 'false'}"
                        data-search="${item.name} ${item.sku ?? ''} ${ctx.place(item.location)}">
                        <td class="fw-semibold">${item.name}</td>
                        <td class="d-none d-md-table-cell">${kind(ctx, type)}</td>
                        <td class="text-muted small d-none d-lg-table-cell">${item.sku ?? '-'}</td>
                        <td class="text-muted small d-none d-md-table-cell">${placeCell(ctx, item.location)}</td>
                        <td class="text-end d-none d-lg-table-cell">${item.quantity}</td>
                        <td class="text-end fw-semibold ${low ? 'il-warn il-paper-bad' : 'il-paper-ok'}">${available}${lines}</td>
                        <td class="text-end il-paper-warn d-none d-lg-table-cell">${out > 0 ? out : '-'}</td>
                        <td class="text-end il-paper-bad d-none d-lg-table-cell">${item.lost > 0 ? item.lost : '-'}</td>
                        <td class="small text-nowrap d-none d-md-table-cell">${expiry(ctx, item.expiry, today)}</td>
                        <td>${low ? mark('warn', 'exclamation-triangle', t('Low Stock')) : mark('ok', 'check-circle', t('OK'))}</td>
                    </tr>`;
}

/** held: the pieces in check and in machines, which are not shown as out. */
export function* stockTab(ctx: PageContext, report: StockReport, today: string, held: Held): Generator<Html> {
    const { t } = ctx.texts;
    yield figures([report.totalItems, t('Total Items')], [report.totalQuantity, t('Total Quantity')], [report.lowStockCount, t('Low Stock')]);
    const bar = html`
        <div class="il-rep-bar no-print">
            <input type="search" id="f-stock-q" aria-label="${t('Search')}" class="form-control" placeholder="${t('Search name, SKU, location...')}">
            <select id="f-stock-type" aria-label="${t('Type')}" class="form-select">
                <option value="">${t('All Types')}</option>
                <option value="Reusable">${t('Reusable')}</option>
                <option value="Consumable">${t('Consumable')}</option>${kitOption(ctx, report.rows.values().map((r) => r.item))}
            </select>
            ${tick('f-stock-low', t('Low Stock Only'))}
            <span id="f-stock-count"></span>
        </div>`;
    yield* tableSheet([
        [t('Name')], [t('Type'), FROM_MD], [t('SKU'), FROM_LG], [t('Location'), FROM_MD], [t('Qty'), `${NUMBER} ${FROM_LG}`], [t('Available'), NUMBER],
        [t('Checked Out'), `${NUMBER} ${FROM_LG}`], [t('Lost'), `${NUMBER} ${FROM_LG}`], [t('Expiry'), FROM_MD], [t('Status')],
    ], report.rows.values().map((r) => row(ctx, r, today, held)), { id: 'stock-table', rows: 'stock-tbody', bar, foot: pager(ctx, PAGERS.stock) });
}
