// The window that edits an item, with a tab for what belongs to a module, and the two windows it opens over itself: the products
// found for a barcode, and the safety data of an item. inventory-edit.js fills the form and sends it, upc-lookup.js the products;
// each tab after "Details" is shown, filled and saved by the script of its module (item-*.js), "Safety" only when it has something.
import { html, type Html } from '../html.ts';
import type { PageContext } from '../context.ts';
import { field, group, input, kept, message, needed, remarked, slot, slotInline, textarea, waiting } from '../parts.ts';
import { windowHead } from '../sheet.ts';
import { leave, OVER_ANOTHER, popup, popupBody, popupFoot } from '../window.ts';
import type { FrameFlags } from './flags.ts';
import { categoryFields, partialKit, placeField, tabBar, tabPane } from './item-parts.ts';

type T = PageContext['texts']['t'];

const form = (...fields: Html[]): Html => html`<div class="il-form il-fields">${fields}</div>`;

/** A button that saves its tab alone, and beside it what came of it. */
const saving = (button: Html, status: string): Html => html`${button}
            ${slotInline(status, 'small ms-2')}`;

const quantities = (t: T): Html => html`${
    field('edit-quantity', t('Total Quantity'), html`${input('edit-quantity', 'number', { min: 0 })}${slot('edit-quantity-help', 'form-text d-none')}`,
        { width: 'half', id: 'edit-quantity-col', labelId: 'edit-quantity-label' })}${
    field('edit-min-quantity', remarked(t('Minimum Quantity'), t('(low-stock alert)')), input('edit-min-quantity', 'number', { min: 0 }), { width: 'half' })}`;

/** The serial numbers of a reusable item, which item-units.js lists and saves one by one. */
const serials = (t: T): Html => field('edit-serial', t('Serial numbers'), html`<div class="il-join">
            <input type="text" id="edit-serial" class="form-control" autocomplete="off" autocapitalize="off" spellcheck="false" enterkeyhint="done" aria-describedby="edit-serial-help" />
            <button type="button" class="btn il-btn" id="edit-serial-add">${t('Add')}</button>
        </div>
        <div class="form-text" id="edit-serial-help">${t('Scan or type a number and press Enter. It is saved at once.')}</div>
        ${slot('edit-serial-ask', undefined, { role: 'alert' })}${slot('edit-serial-refused', undefined, { role: 'log' })}${slot('edit-serials')}`,
{ width: 'full', id: 'edit-units-block', hidden: true });

const locationRequired = (t: T): Html => html`<div class="form-check mt-1" id="edit-location-required-wrap">
            <input class="form-check-input" type="checkbox" id="edit-location-required" onchange="updateLocationRequired('edit')" />
            <label class="form-check-label" for="edit-location-required">${t('Location required')}</label>
        </div>`;

/** What is in a kit, with the search that puts more into it (item-kits.js). */
const kitItems = (t: T): Html => html`
    <div class="il-f il-full d-none" id="edit-kit-block">${partialKit(t, 'edit', 'mb-2')}
        <div class="form-text mb-2">${t('When off, the kit must be complete (every item in stock) to be checked out or used.')}</div>
        <label for="edit-kit-search">${t('Kit Items')}</label>
        <div class="position-relative mb-2">
            <input type="text" id="edit-kit-search" class="form-control" placeholder="${t('Search items to add…')}" autocomplete="off" oninput="onKitSearchInput()" />
            ${slot('edit-kit-dd', 'd-none position-absolute w-100 border rounded bg-body shadow-sm', { style: 'top:100%;z-index:1060;max-height:200px;overflow-y:auto;font-size:.875rem' })}
        </div>${slot('edit-kit-members', 'small')}
    </div>`;

const general = (t: T): Html => form(
    field('edit-name', needed(t('Name')), input('edit-name', 'text'), { width: 'full' }), quantities(t), serials(t),
    placeField(t, 'edit', undefined, locationRequired(t)),
    categoryFields(t, 'edit', html`<select id="edit-category" class="form-select" onchange="updateLocationRequired('edit')"></select>`), kitItems(t),
);

const lookupButton = (t: T): Html => html`
            <button type="button" class="btn il-btn il-btn-sq" onclick="openUpcLookup('edit-sku','edit-name',null,null,'edit-match-badge','edit-metadata-id')" title="${t('Look up product by barcode')}" aria-label="${t('Look up product by barcode')}">
                <i class="bi bi-search"></i>
            </button>`;

const details = (t: T, lookupOn: boolean): Html => form(
    field('edit-sku', t('SKU / Barcode'), html`<div class="il-join">
            ${input('edit-sku', 'text')}${lookupOn ? lookupButton(t) : ''}
        </div>
        ${slot('edit-own-number', 'mt-2 d-none')}${kept('edit-metadata-id', '')}
        <span id="edit-match-badge" class="il-st il-st-ok mt-2 d-none"><i class="bi bi-check-lg"></i>${t('Product matched')}</span>`),
    field('edit-expiry', remarked(t('Expiry Date'), t('(optional)')), input('edit-expiry', 'date'), { id: 'edit-expiry-col' }),
    group(remarked(t('Tags'), t('(type to search, Enter to add)')), slot('edit-tags'), { width: 'full' }),
    field('edit-scan-warning', t('Scan Warning'), input('edit-scan-warning', 'text', { placeholder: t('e.g. Requires PPE, Handle with care') }), { width: 'full' }),
    field('edit-description', t('Description'), textarea('edit-description', 3), { width: 'full' }),
);

const safety = (t: T): Html => form(
    field('edit-sds-name', remarked(t('Chemical name'), t('(for SDS lookup)')), html`<div class="il-join il-join-wrap">
            ${input('edit-sds-name', 'text', { placeholder: t('e.g. Acetone') })}
            <button type="button" class="btn il-btn" id="edit-sds-lookup-btn" onclick="lookupSds()" title="${t('Look up safety data from PubChem')}"><i class="bi bi-eyedropper"></i>${t('Look up SDS')}</button>
        </div>
        <div class="form-text">${t('Searches PubChem for GHS hazard data and attaches it to this item.')}</div>`, { width: 'full' }),
    html`<div class="il-f il-full">${slot('edit-sds-status', 'small mb-2')}${slot('edit-sds-result')}</div>`,
);

const costSign = html`<span class="input-group-text" id="edit-cost-currency">$</span>`;
/** The sign of the currency stands where the language has it. A text field, as a browser in another language than the page reads "12,50" in one for numbers as 1250. */
const cost = (t: T, lang: string): Html => form(
    field('edit-cost-unit', t('Unit Cost'), html`<div class="input-group">${lang === 'de' ? '' : costSign}
            ${input('edit-cost-unit', 'text', { inputmode: 'decimal', autocomplete: 'off' })}${lang === 'de' ? costSign : ''}</div>`),
    field('edit-cost-purchase', remarked(t('Purchase Date'), t('(optional)')), input('edit-cost-purchase', 'date')),
    field('edit-cost-life', remarked(t('Useful Life'), t('(months, reusables)')), input('edit-cost-life', 'number', { min: 0, step: 1 })),
    html`<div class="il-f il-full">${saving(html`<button type="button" class="btn il-btn" id="edit-cost-save-btn" onclick="saveCost()"><i class="bi bi-cash-coin"></i>${t('Save Cost')}</button>`, 'edit-cost-status')}</div>`,
);

/** The numbers of the units are those of the interval in the database. */
const schedule = (t: T): Html => form(
    field('edit-maint-last', remarked(t('Last Maintained'), t('(optional)')), html`<input class="form-control" type="date" id="edit-maint-last" oninput="updateEditMaintNext()" />`),
    field('edit-maint-interval', t('Service Every'), html`<div class="input-group">
            <input class="form-control" type="number" id="edit-maint-interval" min="0" step="1" placeholder="0" oninput="updateEditMaintNext()" />
            <select class="form-select" id="edit-maint-unit" style="max-width:120px" onchange="updateEditMaintNext()">
                <option value="0">${t('Days')}</option><option value="1" selected>${t('Months')}</option><option value="2">${t('Years')}</option>
            </select>
        </div>
        <div class="form-text">${t('Set 0 for no recurring schedule.')}</div>`),
    field('edit-maint-notes', remarked(t('Maintenance Notes'), t('(optional)')), textarea('edit-maint-notes', 2), { width: 'full' }),
    html`<div class="il-f il-full">${slot('edit-maint-next', 'text-muted small mb-2')}
        ${saving(html`<button type="button" class="btn il-btn" id="edit-maint-save-btn" onclick="saveMaintenance()"><i class="bi bi-tools"></i>${t('Save Schedule')}</button>`, 'edit-maint-status')}</div>`,
);

const editForm = ({ lang, texts: { t } }: PageContext, lookupOn: boolean): Html => html`<div id="edit-form" class="d-none">
        ${slot('edit-type-display')}
        ${tabBar('edit', [{ key: 'general', name: t('General') }, { key: 'details', name: t('Details') }, { key: 'safety', name: t('Safety'), later: true },
        { key: 'cost', name: t('Cost'), later: true }, { key: 'maintenance', name: t('Maintenance'), later: true }])}
        <div class="tab-content">${tabPane('edit', 'general', general(t), { open: true })}${tabPane('edit', 'details', details(t, lookupOn))}${
    tabPane('edit', 'safety', safety(t))}${tabPane('edit', 'cost', cost(t, lang))}${tabPane('edit', 'maintenance', schedule(t))}
        </div>
    </div>`;

/** The products the online lookup found for a barcode, to choose one (upc-lookup.js). */
const products = (ctx: PageContext): Html => {
    const { t } = ctx.texts;
    return popup({ id: 'upcLookupModal', name: 'upc-lookup-title', stands: 'scrollable', more: OVER_ANOTHER }, html`${windowHead(ctx.texts, 'upc-lookup-title', t('Product Lookup'))}${
        popupBody(html`${waiting('upc-lookup-spinner', { later: true, text: t('Searching product databases...') })}
            <div id="upc-lookup-empty" class="text-center py-4 text-muted d-none"><i class="bi bi-search fs-2 opacity-25 d-block mb-2"></i>
                ${t('No products found for this barcode.')}</div>
            ${slot('upc-lookup-results')}`)}${popupFoot(leave(t('Cancel')))}`);
};

/** The safety data sheet of an item, to read (item-sds.js). */
const safetyData = (ctx: PageContext): Html => {
    const { t } = ctx.texts;
    return popup({ id: 'sdsInfoModal', name: 'sds-info-title', stands: 'scrollable', more: OVER_ANOTHER },
        html`${windowHead(ctx.texts, 'sds-info-title', t('Safety Data Sheet Info'))}${popupBody(html``, { id: 'sds-info-body' })}${popupFoot(leave(t('Close')))}`);
};

export function itemEdit(ctx: PageContext, { lookupOn }: FrameFlags): Html {
    const { t } = ctx.texts;
    return html`${popup({ id: 'editItemModal', name: 'edit-title', look: 'il-win il-win-full', stands: 'scrollable' }, html`${windowHead(ctx.texts, 'edit-title', t('Edit Item'))}${
        popupBody(html`${message('edit-alert')}${waiting('edit-loading')}${editForm(ctx, lookupOn)}`)}${
        popupFoot(html`${leave(t('Cancel'))}
            <button type="button" class="btn il-btn il-btn-go" id="edit-save-btn" onclick="saveEditItem()">${t('Save')}</button>`)}`)}
${products(ctx)}
${safetyData(ctx)}`;
}
