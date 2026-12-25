// Reports > Take Inventory (#65 step 9), a 1:1 port of its part of Index.cshtml: a sheet to print, a row for each item
// by location, with boxes for what was counted.
import type { PageContext } from '../../../pages/context.ts';
import { attrs, html, join, type Html } from '../../../pages/html.ts';
import { cultureCompare, sortBy } from '../../../lib/collate.ts';
import type { ReportItem } from '../../../stock/items.ts';
import type { Above } from '../../../stock/place-tree.ts';
import { typeName } from '../data/stock.ts';
import { kind, placeCell } from './marks.ts';
import { inCheckLine, kitOption, pager, PAGERS, placeOptions } from './pagers.ts';

export interface CountRow {
    readonly item: ReportItem;
    readonly available: number;
}

/** The pieces with a shelf of their own (#10), by its name. */
type Shelves = ReadonlyMap<string, number>;
const NO_SHELVES: Shelves = new Map();

function row(ctx: PageContext, { item, available }: CountRow, inCheck: number, own: Shelves, around: readonly string[]): Html {
    const out = item.checkedOut - inCheck;
    const type = typeName(item.type);
    const byText = cultureCompare(ctx.lang), shelves = sortBy(own, ([a], [b]) => byText(a, b));
    return html`
                    <tr data-type="${type}"
                        data-location="${item.location ?? ''}"${attrs({ 'data-shelves': own.size === 0 ? null : JSON.stringify([...own.keys()]), 'data-within': around.length === 0 ? null : JSON.stringify(around) })}
                        data-search="${[item.name, item.sku ?? '', ctx.place(item.location), ...own.keys().map((shelf) => ctx.place(shelf))].join(' ')}">
                        <td class="fw-semibold">${item.name}</td>
                        <td class="text-muted small d-none d-md-table-cell">${item.sku ?? '-'}</td>
                        <td class="text-muted small d-none d-md-table-cell">${placeCell(ctx, item.location)}${join(shelves.map(([shelf, pieces]) => html`<div>${ctx.place(shelf)}: ${pieces}</div>`))}</td>
                        <td class="d-none d-md-table-cell">${kind(ctx, type)}</td>
                        <td class="text-end d-none d-sm-table-cell">${item.quantity}</td>
                        <td class="text-end">${available}${inCheckLine(ctx.texts, inCheck)}</td>
                        <td class="text-end d-none d-lg-table-cell">${out > 0 ? out : '-'}</td>
                        <td class="text-end d-none d-lg-table-cell">${item.lost > 0 ? item.lost : '-'}</td>
                        <td class="d-none d-print-table-cell"><div class="print-input-box"></div></td>
                        <td class="d-none d-print-table-cell"><div class="print-input-box wide"></div></td>
                    </tr>`;
}

/**
 * inCheck: the pieces in check by the Id of the item: they are in the house, but not available and not out. own: how many
 * pieces have which shelf of their own, by the Id of the item; the filter by location finds them there too. above: the places each
 * location is in; the filter finds what is in a box by its shelf as well (data-within).
 */
export function* inventoryTab(ctx: PageContext, rows: readonly CountRow[], inCheck: ReadonlyMap<number, number>, own: ReadonlyMap<number, Shelves>, above: Above): Generator<Html> {
    const { t, tn } = ctx.texts, shelvesOf = (item: ReportItem): Shelves => own.get(item.id) ?? NO_SHELVES;
    const around = (item: ReportItem): string[] => [...new Set([item.location ?? '', ...shelvesOf(item).keys()].flatMap((place) => above.get(place) ?? []).map((p) => p.name))];
    const places = placeOptions(ctx, [...rows.flatMap((r) => [r.item.location, ...around(r.item)]), ...own.values().flatMap((shelves) => shelves.keys())]);
    yield html`
    <p class="text-muted small no-print">${t('Print this page and walk the warehouse to confirm quantities.')}</p>

    <div class="il-sheet">
        <div class="il-rep-bar no-print">
            <input type="search" id="f-inv-q" aria-label="${t('Search')}" class="form-control" placeholder="${t('Search name or SKU...')}">
            <select id="f-inv-type" aria-label="${t('Type')}" class="form-select">
                <option value="">${t('All Types')}</option>
                <option value="Reusable">${t('Reusable')}</option>
                <option value="Consumable">${t('Consumable')}</option>${kitOption(ctx, rows.values().map((r) => r.item))}
            </select>${places.length === 0 ? '' : html`
            <select id="f-inv-location" aria-label="${t('Location')}" class="form-select">
                <option value="">${t('All Locations')}</option>${join(places)}
            </select>`}
            <span id="f-inv-count"></span>
        </div>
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
                        <th class="text-end d-none d-lg-table-cell">${t('Checked Out')}</th>
                        <th class="text-end d-none d-lg-table-cell">${t('Lost')}</th>
                        <th class="d-none d-print-table-cell" style="width:90px">${t('Actual Count')}</th>
                        <th class="d-none d-print-table-cell" style="width:100px">${t('Notes')}</th>
                    </tr>
                </thead>
                <tbody id="rinv-tbody">`;
    yield* rows.values().map((r) => row(ctx, r, inCheck.get(r.item.id) ?? 0, shelvesOf(r.item), around(r.item)));
    yield html`
                </tbody>
            </table>
        </div>${pager(ctx, PAGERS.inventory)}
    </div>
    <p class="text-muted small mt-3 no-print" id="f-inv-count-bottom">${tn(rows.length, 'Total: {0} item', 'Total: {0} items')}</p>`;
}
