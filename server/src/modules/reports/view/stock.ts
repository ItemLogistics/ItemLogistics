// Reports > Stock Levels (#65 step 9), a 1:1 port of its part of Index.cshtml: the three counts, the filters reports.js
// applies, and a row for each item, one that is low on stock marked.
import { dayMonth, shortDate } from '../../../pages/dates.ts';
import type { PageContext } from '../../../pages/context.ts';
import { html, type Html } from '../../../pages/html.ts';
import { daysBetween } from '../../../lib/zone.ts';
import { typeName, type StockReport, type StockRow } from '../data/stock.ts';
import { inCheckLine, kitOption, pager, PAGERS, typeText } from './pagers.ts';

/** An expiry up to so many days ahead is marked. */
const SOON_DAYS = 30;

function expiry(ctx: PageContext, day: string | null, today: string): Html | string {
    if (day === null) return html`<span class="text-muted">-</span>`;
    const days = daysBetween(today, day);
    if (days < 0) return html`<span class="badge bg-danger">${ctx.texts.t('Expired')}</span>`;
    return days <= SOON_DAYS ? html`<span class="badge bg-warning text-dark">${dayMonth(ctx.texts, day)}</span>` : shortDate(ctx.texts, day);
}

function row(ctx: PageContext, { item, available, low }: StockRow, today: string, inCheck: number): Html {
    const { t } = ctx.texts;
    const out = item.checkedOut - inCheck;
    const type = typeName(item.type);
    return html`
                    <tr class="${low ? 'table-warning' : ''}"
                        data-type="${type}"
                        data-low="${low ? 'true' : 'false'}"
                        data-search="${item.name} ${item.sku ?? ''} ${item.location ?? ''}">
                        <td class="fw-semibold">${item.name}</td>
                        <td class="d-none d-md-table-cell"><span class="badge ${type === 'Reusable' ? 'bg-info' : 'bg-secondary'}">${typeText(ctx.texts, type)}</span></td>
                        <td class="text-muted small d-none d-lg-table-cell">${item.sku ?? '-'}</td>
                        <td class="text-muted small d-none d-md-table-cell">${item.location ?? '-'}</td>
                        <td class="text-end d-none d-lg-table-cell">${item.quantity}</td>
                        <td class="text-end fw-semibold ${low ? 'text-danger' : 'text-success'}">${available}${inCheckLine(ctx.texts, inCheck)}</td>
                        <td class="text-end text-warning d-none d-lg-table-cell">${out > 0 ? out : '-'}</td>
                        <td class="text-end text-danger d-none d-lg-table-cell">${item.lost > 0 ? item.lost : '-'}</td>
                        <td class="small text-nowrap d-none d-md-table-cell">${expiry(ctx, item.expiry, today)}</td>
                        <td><span class="${low ? 'badge bg-warning text-dark' : 'badge bg-success'}">${low ? t('Low Stock') : t('OK')}</span></td>
                    </tr>`;
}

/** inCheck: the pieces in check by the Id of the item, which are not shown as out. */
export function* stockTab(ctx: PageContext, report: StockReport, today: string, inCheck: ReadonlyMap<number, number>): Generator<Html> {
    const { t } = ctx.texts;
    yield html`
    <div class="row g-2 g-sm-3 mb-4 no-print">
        <div class="col-4"><div class="card text-center p-2 p-sm-3"><div class="fs-4 fs-sm-1 fw-bold text-primary">${report.totalItems}</div><div class="text-muted small">${t('Total Items')}</div></div></div>
        <div class="col-4"><div class="card text-center p-2 p-sm-3"><div class="fs-4 fw-bold text-success">${report.totalQuantity}</div><div class="text-muted small">${t('In Stock')}</div></div></div>
        <div class="col-4"><div class="card text-center p-2 p-sm-3"><div class="fs-4 fw-bold text-warning">${report.lowStockCount}</div><div class="text-muted small">${t('Low Stock')}</div></div></div>
    </div>

    <div class="row g-2 mb-3 no-print">
        <div class="col-12 col-sm-auto flex-sm-grow-1">
            <input type="search" id="f-stock-q" aria-label="${t('Search')}" class="form-control form-control-sm w-100"
                   placeholder="${t('Search name, SKU, location...')}">
        </div>
        <div class="col-6 col-sm-auto">
            <select id="f-stock-type" aria-label="${t('Type')}" class="form-select form-select-sm w-100">
                <option value="">${t('All Types')}</option>
                <option value="Reusable">${t('Reusable')}</option>
                <option value="Consumable">${t('Consumable')}</option>${kitOption(ctx, report.rows.values().map((r) => r.item))}
            </select>
        </div>
        <div class="col-6 col-sm-auto d-flex align-items-center">
            <div class="form-check mb-0">
                <input class="form-check-input" type="checkbox" id="f-stock-low">
                <label class="form-check-label small" for="f-stock-low">${t('Low Stock Only')}</label>
            </div>
        </div>
        <div class="col-12 col-sm-auto ms-sm-auto">
            <span class="text-muted small" id="f-stock-count"></span>
        </div>
    </div>

    <div class="card">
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
                        <th class="text-end d-none d-lg-table-cell">${t('Out')}</th>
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
