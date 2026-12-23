// Reports > Take Inventory (#65 step 9), a 1:1 port of its part of Index.cshtml: a sheet to print, a row for each item
// by location, with boxes for what was counted.
import type { PageContext } from '../../../pages/context.ts';
import { html, join, type Html } from '../../../pages/html.ts';
import type { ReportItem } from '../../../stock/items.ts';
import { typeName } from '../data/stock.ts';
import { inCheckLine, kitOption, pager, PAGERS, placeOptions, typeText } from './pagers.ts';

export interface CountRow {
    readonly item: ReportItem;
    readonly available: number;
}

function row(ctx: PageContext, { item, available }: CountRow, inCheck: number): Html {
    const out = item.checkedOut - inCheck;
    const type = typeName(item.type);
    return html`
                    <tr data-type="${type}"
                        data-location="${item.location ?? ''}"
                        data-search="${item.name} ${item.sku ?? ''} ${item.location ?? ''}">
                        <td class="fw-semibold">${item.name}</td>
                        <td class="text-muted small d-none d-md-table-cell">${item.sku ?? '-'}</td>
                        <td class="text-muted small d-none d-md-table-cell">${item.location ?? '-'}</td>
                        <td class="d-none d-md-table-cell"><span class="badge ${type === 'Reusable' ? 'bg-info' : 'bg-secondary'} small">${typeText(ctx.texts, type)}</span></td>
                        <td class="text-end d-none d-sm-table-cell">${item.quantity}</td>
                        <td class="text-end">${available}${inCheckLine(ctx.texts, inCheck)}</td>
                        <td class="text-end d-none d-lg-table-cell">${out > 0 ? out : '-'}</td>
                        <td class="text-end d-none d-lg-table-cell">${item.lost > 0 ? item.lost : '-'}</td>
                        <td class="d-none d-print-table-cell"><div class="print-input-box"></div></td>
                        <td class="d-none d-print-table-cell"><div class="print-input-box wide"></div></td>
                    </tr>`;
}

/** inCheck: the pieces in check by the Id of the item: they are in the house, but not available and not out. */
export function* inventoryTab(ctx: PageContext, rows: readonly CountRow[], inCheck: ReadonlyMap<number, number>): Generator<Html> {
    const { t, tn } = ctx.texts;
    const places = placeOptions(ctx, rows.map((r) => r.item.location));
    yield html`
    <p class="text-muted small no-print">${t('Print this page and walk the warehouse to confirm quantities.')}</p>

    <div class="row g-2 mb-3 no-print">
        <div class="col-12 col-sm-auto flex-sm-grow-1">
            <input type="search" id="f-inv-q" aria-label="${t('Search')}" class="form-control form-control-sm w-100"
                   placeholder="${t('Search name or SKU...')}">
        </div>
        <div class="col-6 col-sm-auto">
            <select id="f-inv-type" aria-label="${t('Type')}" class="form-select form-select-sm w-100">
                <option value="">${t('All Types')}</option>
                <option value="Reusable">${t('Reusable')}</option>
                <option value="Consumable">${t('Consumable')}</option>${kitOption(ctx, rows.values().map((r) => r.item))}
            </select>
        </div>${places.length === 0 ? '' : html`
        <div class="col-6 col-sm-auto">
            <select id="f-inv-location" aria-label="${t('Location')}" class="form-select form-select-sm w-100">
                <option value="">${t('All Locations')}</option>${join(places)}
            </select>
        </div>`}
        <div class="col-12 col-sm-auto ms-sm-auto">
            <span class="text-muted small" id="f-inv-count"></span>
        </div>
    </div>

    <div class="card">
        <div class="table-responsive">
            <table class="table table-sm mb-0 take-inventory-table" id="inventory-table">
                <thead class="table-light">
                    <tr>
                        <th>${t('Name')}</th>
                        <th class="d-none d-md-table-cell">${t('SKU')}</th>
                        <th class="d-none d-md-table-cell">${t('Location')}</th>
                        <th class="d-none d-md-table-cell">${t('Type')}</th>
                        <th class="text-end d-none d-sm-table-cell">${t('Expected')}</th>
                        <th class="text-end">${t('Available')}</th>
                        <th class="text-end d-none d-lg-table-cell">${t('Out')}</th>
                        <th class="text-end d-none d-lg-table-cell">${t('Lost')}</th>
                        <th class="d-none d-print-table-cell" style="width:90px">${t('Actual Count')}</th>
                        <th class="d-none d-print-table-cell" style="width:100px">${t('Notes')}</th>
                    </tr>
                </thead>
                <tbody id="rinv-tbody">`;
    yield* rows.values().map((r) => row(ctx, r, inCheck.get(r.item.id) ?? 0));
    yield html`
                </tbody>
            </table>
        </div>${pager(ctx, PAGERS.inventory)}
    </div>
    <p class="text-muted small mt-3 no-print" id="f-inv-count-bottom">${tn(rows.length, 'Total: {0} item', 'Total: {0} items')}</p>`;
}
