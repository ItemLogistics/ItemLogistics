// The table of the Inventory page (#65 step 10h), a 1:1 port of its part of Index.cshtml: a row for each item, the bar
// that inventory-list.js pages it with, and what is said without any item. The rows come one by one, so that a long list
// is rendered in parts (pages/html.ts renderParts).
import { daysBetween } from '../../../lib/zone.ts';
import { mark } from '../../../pages/brand.ts';
import type { PageContext } from '../../../pages/context.ts';
import { dayMonth, shortDate } from '../../../pages/dates.ts';
import { html, join, type Html } from '../../../pages/html.ts';
import type { PageTexts } from '../../../pages/texts.ts';
import { byCulture } from '../../../stock/item-row.ts';
import { KIT, REUSABLE, type ItemType } from '../../../stock/items.ts';
import type { InventoryRow } from '../data.ts';
import { pictureOf } from '../pictograms.ts';

/** An expiry date is told as a warning from this many days before it. */
const WARN_DAYS = 30;

function pictogram({ t }: PageTexts, name: string): Html | null {
    const picture = pictureOf(name);
    return picture === null ? null : html`<img src="/img/ghs/${picture}.svg" alt="${t(name)}" title="${t(name)}" width="22" height="22" class="ghs-pictogram" />`;
}

const typeBadge = ({ t }: PageTexts, type: ItemType): Html => (type === REUSABLE ? html`<span class="badge bg-info">${t('Reusable')}</span>`
    : type === KIT ? html`<span class="badge bg-dark">${t('Kit')}</span>` : html`<span class="badge bg-secondary">${t('Consumable')}</span>`);

/** The expiry date of an item (yyyy-MM-dd), seen on the day today. */
export function expiryText(texts: PageTexts, expiry: string | null, today: string): Html | string {
    const { t } = texts;
    if (expiry === null) return '-';
    const daysLeft = daysBetween(today, expiry);
    if (daysLeft < 0) return html`<span class="badge bg-danger">${t('Expired')}</span>`;
    return daysLeft <= WARN_DAYS ? html`<span class="badge bg-warning text-dark">${t('Exp {0}', dayMonth(texts, expiry))}</span>` : shortDate(texts, expiry);
}

/** The first that applies: low, lost, out, in check (pieces in maintenance do not count), else OK. */
export const statusBadge = ({ t }: PageTexts, { item, low, inCheck }: InventoryRow): Html => (low ? html`<span class="badge bg-warning text-dark">${t('Low Stock')}</span>`
    : item.lost > 0 ? html`<span class="badge bg-danger">${t('Lost')}</span>`
    : item.checkedOut > inCheck ? html`<span class="badge bg-info text-dark">${t('Out')}</span>`
    : inCheck > 0 ? html`<span class="badge bg-info text-dark">${t('In check')}</span>` : html`<span class="badge bg-success">${t('OK')}</span>`);

const deleteCell = ({ t }: PageTexts, id: number, name: string): Html => html`<td class="text-end" onclick="event.stopPropagation()">
                                <button type="button" class="btn btn-sm btn-outline-danger" data-item-id="${id}" data-item-name="${name}"
                                        onclick="confirmDelete(this)" title="${t('Delete {0}', name)}" aria-label="${t('Delete {0}', name)}">
                                    <i class="bi bi-trash"></i>
                                </button>
                            </td>`;

function row(texts: PageTexts, shown: InventoryRow, { canWrite, today }: Shown): Html {
    const { item } = shown;
    const tags = [...shown.tags].sort(byCulture).join(' ');
    return html`
                    <tr class="inventory-row" data-item-id="${item.id}" style="cursor:pointer"
                        data-search="${item.name} ${item.sku ?? ''} ${item.location ?? ''} ${item.category ?? ''} ${tags}">
                        <td class="fw-semibold">
                            <div class="d-flex align-items-center gap-1">
                                <span class="cell-truncate" title="${item.name}">${item.name}</span>
                                ${shown.pictograms.length === 0 ? '' : join(shown.pictograms.map((name) => pictogram(texts, name)).filter((p) => p !== null))}
                            </div>
                        </td>
                        <td class="d-none d-md-table-cell">${typeBadge(texts, item.type)}</td>
                        <td class="text-muted small d-none d-md-table-cell">${item.category === null ? '-'
                            : html`<span class="badge bg-light text-dark border">${item.category}</span>`}</td>
                        <td class="text-muted small d-none d-lg-table-cell">${item.sku ?? '-'}</td>
                        <td class="text-muted small d-none d-lg-table-cell">${item.location ?? '-'}</td>
                        <td class="text-end d-none d-lg-table-cell">${item.quantity}</td>
                        <td class="text-end">${shown.available}</td>
                        <td class="text-end text-muted d-none d-lg-table-cell">${item.minimum}</td>
                        <td class="text-muted small text-nowrap d-none d-md-table-cell" data-sort="${item.expiry?.replaceAll('-', '') ?? ''}">${expiryText(texts, item.expiry, today)}</td>
                        <td>${statusBadge(texts, shown)}</td>
                        ${canWrite ? deleteCell(texts, item.id, item.name) : html`<td></td>`}
                    </tr>`;
}

export interface Shown {
    readonly canWrite: boolean;
    /** The day in the site's zone, yyyy-MM-dd */
    readonly today: string;
}

/** There is no item at all yet; who may add one gets the button that opens the window. */
export const emptyInventory = ({ t }: PageTexts, canWrite: boolean): Html => html`
<div class="text-center py-5 text-muted" id="inventory-empty">
    ${mark(84)}
    <p class="mt-3">${t('No items yet. The cat is waiting.')}</p>${canWrite ? html`
    <button type="button" class="btn btn-primary" onclick="openAddItemModal()">
        <i class="bi bi-plus-lg me-1"></i> ${t('Add Item')}
    </button>` : ''}
</div>`;

/** The search or the category has no item; who may add one gets the link that opens the window. */
export const noItems = ({ t }: PageTexts, canWrite: boolean): Html => html`
<div class="text-center py-5 text-muted">
    <i class="bi bi-inbox display-4"></i>
    <p class="mt-2">${t('No items found.')}${canWrite ? html` <a href="#" onclick="openAddItemModal();return false;">${t('Add your first item.')}</a>` : ''}</p>
</div>`;

/** The card with the table and its bar. */
export function* itemTable({ texts }: PageContext, rows: readonly InventoryRow[], shown: Shown): Generator<Html> {
    const { t } = texts;
    yield html`
<div class="card">
    <div class="table-responsive">
        <table class="table table-hover mb-0">
            <thead class="table-light">
                <tr>
                    <th class="sortable">${t('Name')}</th>
                    <th class="sortable d-none d-md-table-cell">${t('Type')}</th>
                    <th class="sortable d-none d-md-table-cell">${t('Category')}</th>
                    <th class="sortable d-none d-lg-table-cell">${t('SKU')}</th>
                    <th class="sortable d-none d-lg-table-cell">${t('Location')}</th>
                    <th class="text-end sortable d-none d-lg-table-cell">${t('Qty')}</th>
                    <th class="text-end sortable">${t('Available')}</th>
                    <th class="text-end sortable d-none d-lg-table-cell">${t('Min')}</th>
                    <th class="sortable d-none d-md-table-cell">${t('Expiry')}</th>
                    <th class="sortable">${t('Status')}</th>
                    <th></th>
                </tr>
            </thead>
            <tbody id="inv-tbody">`;
    for (const r of rows) yield row(texts, r, shown);
    yield html`
            </tbody>
        </table>
    </div>
    <div class="d-flex align-items-center justify-content-between px-3 py-2 border-top small text-muted" id="inv-pg-bar">
        <span id="inv-pg-range"></span>
        <div class="d-flex align-items-center gap-1">
            <select class="form-select form-select-sm py-0" style="width:auto" onchange="pgSz('inv-pg',this.value)">
                <option value="5">${t('{0} / page', 5)}</option>
                <option value="10" selected>${t('{0} / page', 10)}</option>
                <option value="50">${t('{0} / page', 50)}</option>
                <option value="100">${t('{0} / page', 100)}</option>
            </select>
            <button class="btn btn-sm btn-outline-secondary py-0 px-2" id="inv-pg-prev" onclick="pgGo('inv-pg',-1)">&#8249;</button>
            <span class="px-1" id="inv-pg-lbl"></span>
            <button class="btn btn-sm btn-outline-secondary py-0 px-2" id="inv-pg-next" onclick="pgGo('inv-pg',1)">&#8250;</button>
        </div>
    </div>
</div>`;
}
