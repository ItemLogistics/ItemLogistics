// The table of the Inventory page (#199): a row for each item, the bar that inventory-list.js pages it with, and what is said
// without any item. It has all ten columns, for paper; on a screen the style sheet shows those that fit into the list, and on
// a phone each row as two lines (ui.css). The rows come one by one, so that a long list is rendered in parts (pages/html.ts renderParts).
import { mark } from '../../../pages/brand.ts';
import type { PageContext } from '../../../pages/context.ts';
import { shortDate } from '../../../pages/dates.ts';
import { attrs, html, join, type Html } from '../../../pages/html.ts';
import type { PageTexts } from '../../../pages/texts.ts';
import { isBlank } from '../../../lib/dotnet-case.ts';
import { KIT, REUSABLE, type ItemType } from '../../../stock/items.ts';
import { listQuery, rowText, type InventoryQuery, type InventoryRow } from '../data.ts';
import { pictureOf } from '../pictograms.ts';
import { SORT_KEYS, sortOf, sortText, typeWord, type RowState } from '../sort.ts';
import { columnWords, KIND_ICON } from './filters.ts';

function pictogram({ t }: PageTexts, name: string): Html | null {
    const picture = pictureOf(name);
    return picture === null ? null : html`<img src="/img/ghs/${picture}.svg" alt="${t(name)}" title="${t(name)}" width="20" height="20" class="ghs-pictogram" />`;
}

const icon = (type: ItemType): string => KIND_ICON[type === REUSABLE ? 'reusable' : type === KIT ? 'kit' : 'consumable'];

/** The word, the icon and the colour of each state. */
const stateWords = ({ t }: PageTexts): Readonly<Record<RowState, readonly [string, string, string]>> => ({
    expired: [t('Expired'), 'calendar-x', 'il-st-bad'], low: [t('Low Stock'), 'exclamation-triangle', 'il-st-warn'],
    incomplete: [t('Incomplete'), 'exclamation-triangle', 'il-st-bad'], lost: [t('Lost'), 'x-circle', 'il-st-bad'],
    expiring: [t('Expiring soon'), 'clock-history', 'il-st-warn'], check: [t('In check'), 'clipboard-check', 'il-st-info'],
    maintenance: [t('Out for maintenance'), 'tools', 'il-st-info'], out: [t('Checked Out'), 'box-arrow-up-right', ''],
});
const MOST_STATES = 2;

/** The states of a row, the most urgent two; the others as a number, and all of them in the title. */
function stateCell(texts: PageTexts, states: readonly RowState[]): Html {
    if (states.length === 0) return html`<td class="il-c-st"></td>`;
    const words = stateWords(texts), more = states.length - MOST_STATES;
    return html`<td class="il-c-st" title="${states.map((state) => words[state][0]).join(', ')}">${join(states.slice(0, MOST_STATES).map((state) => {
        const [word, sign, colour] = words[state];
        return html`<span class="il-st ${colour}"><i class="bi bi-${sign}" aria-hidden="true"></i>${word}</span> `;
    }))}${more > 0 ? html`<small>+${more}</small>` : ''}</td>`;
}

function availableCell({ THtml }: PageTexts, { item, available, states }: InventoryRow): Html {
    const colour = states.includes('incomplete') ? 'il-num il-bad' : states.includes('low') ? 'il-num il-warn' : 'il-num';
    const figure = html`<b class="${colour}">${available}</b>`;
    return html`<td class="il-c-av">${item.type === REUSABLE ? THtml('{0} of {1} available', figure, item.quantity) : THtml('{0} available', figure)}</td>`;
}

const deleteCell = ({ t }: PageTexts, id: number, name: string): Html => html`<td class="il-c-del" onclick="event.stopPropagation()">
                                <button type="button" class="btn il-btn il-btn-sq il-btn-quiet" data-item-id="${id}" data-item-name="${name}"
                                        onclick="confirmDelete(this)" title="${t('Delete {0}', name)}" aria-label="${t('Delete {0}', name)}">
                                    <i class="bi bi-trash" aria-hidden="true"></i>
                                </button>
                            </td>`;

const joined = (...texts: (string | null)[]): string => texts.filter((text) => !isBlank(text)).join(' · ');

function row(texts: PageTexts, shown: InventoryRow, canWrite: boolean): Html {
    const { item } = shown;
    const type = typeWord(texts, item.type);
    return html`
                    <tr class="inventory-row il-row" data-item-id="${item.id}"
                        data-search="${rowText(item, shown.tags, shown.serials)}">
                        <td class="il-c-name"><button type="button" class="il-inv-name">
                            <span class="il-inv-kind" title="${type}"><i class="bi bi-${icon(item.type)}" aria-hidden="true"></i><span class="visually-hidden">${type}</span></span>
                            <span class="il-inv-text">
                                <span class="il-inv-title"><b title="${item.name}">${item.name}</b>${shown.pictograms.length === 0 ? '' : join(shown.pictograms.map((name) => pictogram(texts, name)).filter((p) => p !== null))}</span>
                                <small class="il-inv-wide">${joined(item.sku, item.category)}</small><small class="il-inv-short">${joined(item.location, item.sku)}</small>
                            </span>
                        </button></td>
                        <td class="il-c-type">${type}</td>
                        <td class="il-c-cat">${item.category ?? '-'}</td>
                        <td class="il-c-sku">${item.sku ?? '-'}</td>
                        <td class="il-c-loc">${item.location ?? '-'}</td>
                        <td class="il-c-qty">${item.quantity}</td>
                        ${availableCell(texts, shown)}
                        <td class="il-c-min">${item.minimum}</td>
                        <td class="il-c-exp">${item.expiry === null ? '-' : shortDate(texts, item.expiry)}</td>
                        ${stateCell(texts, shown.states)}
                        ${canWrite ? deleteCell(texts, item.id, item.name) : html`<td class="il-c-del"></td>`}
                    </tr>`;
}

/** There is no item at all yet; who may add one gets the button that opens the window. */
export const emptyInventory = ({ t }: PageTexts, canWrite: boolean): Html => html`
<div class="text-center py-5 text-muted" id="inventory-empty">
    ${mark(84)}
    <p class="mt-3">${t('No items yet. The cat is waiting.')}</p>${canWrite ? html`
    <button type="button" class="btn il-btn il-btn-go" onclick="openAddItemModal()">
        <i class="bi bi-plus-lg" aria-hidden="true"></i>${t('Add Item')}
    </button>` : ''}
</div>`;

/** The filters have no item. inventory-list.js opens the window with what stands in the search field as the name. */
export const noItems = ({ t }: PageTexts, canWrite: boolean): Html => html`
    <div class="il-inv-none no-match" role="status">
        <p>${t('No items found.')}</p>
        <div class="no-print">
            <a class="btn il-btn" href="/Inventory">${t('Clear filters')}</a>${canWrite ? html`
            <button type="button" class="btn il-btn il-btn-go" data-add-searched><i class="bi bi-plus-lg" aria-hidden="true"></i>${t('Add Item')}</button>` : ''}
        </div>
    </div>`;

/** The table and its bar, and what the search field shows instead when no row has its text. */
export function* itemTable({ texts }: PageContext, query: InventoryQuery, rows: readonly InventoryRow[], canWrite: boolean): Generator<Html> {
    const { t } = texts, sort = sortOf(query.sort), words = columnWords(texts);
    const head = SORT_KEYS.map((key) => {
        const on = key === sort.key;
        return html`
                    <th scope="col" class="sortable il-c-${key}"${attrs({ 'aria-sort': on ? (sort.down ? 'descending' : 'ascending') : null })}><a href="/Inventory${listQuery(query, { sort: sortText({ key, down: on && !sort.down }) })}" data-keep-search>${words[key]}</a></th>`;
    });
    yield html`
    <table class="table il-inv-table">
        <thead>
            <tr>${join(head)}
                <th class="il-c-del"></th>
            </tr>
        </thead>
        <tbody id="inv-tbody">`;
    for (const r of rows) yield row(texts, r, canWrite);
    yield html`
        </tbody>
    </table>
    <template id="inv-none">${noItems(texts, canWrite)}
    </template>
    <div class="il-inv-pager" id="inv-pg-bar">
        <span id="inv-pg-range"></span>
        <div>
            <select class="form-select" onchange="pgSz('inv-pg',this.value)">
                <option value="5">${t('{0} / page', 5)}</option>
                <option value="10">${t('{0} / page', 10)}</option>
                <option value="50" selected>${t('{0} / page', 50)}</option>
                <option value="100">${t('{0} / page', 100)}</option>
            </select>
            <button type="button" class="btn il-btn il-btn-sq" id="inv-pg-prev" title="${t('Previous page')}" aria-label="${t('Previous page')}" onclick="pgGo('inv-pg',-1)"><i class="bi bi-chevron-left" aria-hidden="true"></i></button>
            <span id="inv-pg-lbl"></span>
            <button type="button" class="btn il-btn il-btn-sq" id="inv-pg-next" title="${t('Next page')}" aria-label="${t('Next page')}" onclick="pgGo('inv-pg',1)"><i class="bi bi-chevron-right" aria-hidden="true"></i></button>
        </div>
    </div>`;
}
