// Reports > Stock Levels (#65 step 9), a 1:1 port of its part of Index.cshtml: the three counts, the filters reports.js
// applies, and a row for each item, one that is low on stock marked.
import { dayMonth, shortDate } from '../../../pages/dates.ts';
import type { PageContext } from '../../../pages/context.ts';
import { html, type Html } from '../../../pages/html.ts';
import { daysBetween } from '../../../lib/zone.ts';
import { typeName, type StockReport, type StockRow } from '../data/stock.ts';
import { figures, kind, mark, placeCell } from './marks.ts';
import { inCheckLine, kitOption, pager, PAGERS } from './pagers.ts';

/** An expiry up to so many days ahead is marked. */
const SOON_DAYS = 30;

function expiry(ctx: PageContext, day: string | null, today: string): Html | string {
    if (day === null) return html`<span class="text-muted">-</span>`;
    const days = daysBetween(today, day);
    if (days < 0) return mark('bad', 'calendar-x', ctx.texts.t('Expired'));
    return days <= SOON_DAYS ? mark('warn', 'clock-history', dayMonth(ctx.texts, day)) : shortDate(ctx.texts, day);
}

function row(ctx: PageContext, { item, available, low }: StockRow, today: string, inCheck: number): Html {
    const { t } = ctx.texts;
    const out = item.checkedOut - inCheck;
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
                        <td class="text-end fw-semibold ${low ? 'il-warn il-paper-bad' : 'il-paper-ok'}">${available}${inCheckLine(ctx.texts, inCheck)}</td>
                        <td class="text-end il-paper-warn d-none d-lg-table-cell">${out > 0 ? out : '-'}</td>
                        <td class="text-end il-paper-bad d-none d-lg-table-cell">${item.lost > 0 ? item.lost : '-'}</td>
                        <td class="small text-nowrap d-none d-md-table-cell">${expiry(ctx, item.expiry, today)}</td>
                        <td>${low ? mark('warn', 'exclamation-triangle', t('Low Stock')) : mark('ok', 'check-circle', t('OK'))}</td>
                    </tr>`;
}

/** inCheck: the pieces in check by the Id of the item, which are not shown as out. */
export function* stockTab(ctx: PageContext, report: StockReport, today: string, inCheck: ReadonlyMap<number, number>): Generator<Html> {
    const { t } = ctx.texts;
    yield figures([report.totalItems, t('Total Items')], [report.totalQuantity, t('Total Quantity')], [report.lowStockCount, t('Low Stock')]);
    yield html`
    <div class="il-sheet">
        <div class="il-rep-bar no-print">
            <input type="search" id="f-stock-q" aria-label="${t('Search')}" class="form-control" placeholder="${t('Search name, SKU, location...')}">
            <select id="f-stock-type" aria-label="${t('Type')}" class="form-select">
                <option value="">${t('All Types')}</option>
                <option value="Reusable">${t('Reusable')}</option>
                <option value="Consumable">${t('Consumable')}</option>${kitOption(ctx, report.rows.values().map((r) => r.item))}
            </select>
            <div class="form-check">
                <input class="form-check-input" type="checkbox" id="f-stock-low">
                <label class="form-check-label" for="f-stock-low">${t('Low Stock Only')}</label>
            </div>
            <span id="f-stock-count"></span>
        </div>
        <div class="table-responsive">
            <table class="table table-sm mb-0" id="stock-table">
                <thead class="table-light">
                    <tr>
                        <th>${t('Name')}</th>
                        <th class="d-none d-md-table-cell">${t('Type')}</th>
                        <th class="d-none d-lg-table-cell">${t('SKU')}</th>
                        <th class="d-none d-md-table-cell">${t('Location')}</th>
                        <th class="text-end d-none d-lg-table-cell">${t('Qty')}</th>
                        <th class="text-end">${t('Available')}</th>
                        <th class="text-end d-none d-lg-table-cell">${t('Checked Out')}</th>
                        <th class="text-end d-none d-lg-table-cell">${t('Lost')}</th>
                        <th class="d-none d-md-table-cell">${t('Expiry')}</th>
                        <th>${t('Status')}</th>
                    </tr>
                </thead>
                <tbody id="stock-tbody">`;
    yield* report.rows.values().map((r) => row(ctx, r, today, inCheck.get(r.item.id) ?? 0));
    yield html`
                </tbody>
            </table>
        </div>${pager(ctx, PAGERS.stock)}
    </div>`;
}
