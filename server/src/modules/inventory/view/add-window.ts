// The window that adds an item. inventory-add.js fills its lists from GET /api/inventory/form-data and sends it; a kit can be
// chosen only with the kits module, the product lookup only with the lookup module. What most items do not need is under
// "More details", which inventory-add.js opens when a field in it is refused.
import type { PageContext } from '../../../pages/context.ts';
import { html, type Html } from '../../../pages/html.ts';
import { categoryFields, partialKit, placeField } from '../../../pages/layout/item-parts.ts';
import { cameraView, field, group, input, kept, message, needed, photo, remarked, slot, textarea, waiting } from '../../../pages/parts.ts';
import { windowHead } from '../../../pages/sheet.ts';
import { leave, popup, popupBody, popupFoot } from '../../../pages/window.ts';

type T = PageContext['texts']['t'];

const kind = (value: string, name: string, what: string, checked = false): Html => html`
                            <div>
                                <input class="btn-check" type="radio" name="add-item-type" id="add-type-${value.toLowerCase()}" value="${value}"${checked ? html` checked` : ''} autocomplete="off" onchange="applyAddItemType()" />
                                <label class="il-kind" for="add-type-${value.toLowerCase()}">${name}<span>${what}</span></label>
                            </div>`;

const kinds = (t: T, kits: boolean): Html => html`
                        <div class="il-f il-full" role="radiogroup" aria-labelledby="add-kind-label">
                            <span class="il-label" id="add-kind-label">${t('Item Type')}</span>
                            <div class="il-kinds">${kind('Consumable', t('Consumable'), t('Stock is depleted when used'), true)}${
    kind('Reusable', t('Reusable'), t('Checked out and returned'))}${kits ? kind('Kit', t('Kit'), t('Bundles other items together')) : ''}
                            </div>
                            <div class="mt-2 d-none" id="add-kit-options">${partialKit(t, 'add')}
                                <div class="form-text"><i class="bi bi-info-circle me-1"></i>${t('Save the kit first, then add items to it from its Edit screen.')}</div>
                            </div>
                        </div>`;

/** The number, typed, scanned with the camera, looked up or the next one of a template (own-number.js fills #add-own-number). */
const sku = (t: T, lookup: boolean): Html => html`
                        <div class="il-f il-full">
                            <label for="add-sku">${t('SKU / Barcode')}</label>
                            <div class="il-join il-join-wrap">
                                <input type="text" id="add-sku" class="form-control" placeholder="${t('Scan or type')}" autocomplete="off" />
                                <button type="button" class="btn il-btn il-btn-sq" id="add-sku-scan-btn" title="${t('Scan barcode')}" aria-label="${t('Scan barcode')}">
                                    <i class="bi bi-camera"></i>
                                </button>${lookup ? html`
                                <button type="button" class="btn il-btn"
                                        onclick="openUpcLookup('add-sku','add-name',null,null,'add-match-badge','add-metadata-id')">
                                    <i class="bi bi-search"></i>${t('Lookup Product')}
                                </button>` : ''}
                            </div>
                            <div class="mt-2 d-none" id="add-sku-scanner-area">${cameraView('add-sku-scanner')}
                                <div class="d-flex align-items-center gap-2 mt-2">
                                    <small class="text-muted flex-grow-1" id="add-sku-scan-hint">${t('Point the camera at the barcode')}</small>
                                    <button type="button" class="btn il-btn" id="add-sku-scan-cancel">${t('Cancel')}</button>
                                </div>
                            </div>
                            ${photo('add-sku-capture-input')}
                            ${slot('add-own-number', 'mt-2 d-none')}${kept('add-metadata-id', '')}
                            <span id="add-match-badge" class="il-st il-st-ok mt-2 d-none"><i class="bi bi-check-lg"></i>${t('Product matched')}</span>
                        </div>`;

const quantities = (t: T): Html => html`${
    field('add-quantity', needed(t('In Stock')), input('add-quantity', 'number', { value: 0, min: 0 }), { width: 'half', id: 'add-quantity-col', labelId: 'add-quantity-label' })}${
    field('add-min-quantity', remarked(t('Minimum Quantity'), t('(low-stock alert)')), input('add-min-quantity', 'number', { value: 0, min: 0 }), { width: 'half' })}`;

/** The place of a field below "More details", with its name for the line inventory-add.js writes from those that are there (data-more). */
const under = (name: string, width?: 'full'): { width?: 'full'; more: Record<string, string> } => ({ ...(width === undefined ? {} : { width }), more: { 'data-more': name } });

const safetySheet = (t: T): Html => field('add-sds-name', t('Safety Data Sheet'), html`<div class="il-join il-join-wrap">
                ${input('add-sds-name', 'text', { placeholder: t('Chemical name, e.g. Acetone') })}
                <button type="button" class="btn il-btn" id="add-sds-lookup-btn" onclick="lookupAddSds()"><i class="bi bi-eyedropper"></i>${t('Look up SDS')}</button>
            </div>
            <div class="form-text">${t('Searches PubChem; the hazard data is attached to the item when you save.')}</div>
            ${slot('add-sds-status', 'small mb-1')}${slot('add-sds-result')}`, { ...under(t('Safety Data Sheet'), 'full'), id: 'add-sds-section', hidden: true });

const more = (t: T): Html => html`
                    <details id="add-more" class="il-more">
                        <summary><i class="bi bi-chevron-right"></i><b>${t('More details')}</b><span id="add-more-names"></span></summary>
                        <div class="il-form il-fields">${
    field('add-expiry', t('Expiry Date'), html`${input('add-expiry', 'date', { 'aria-describedby': 'add-expiry-error' })}${slot('add-expiry-error', 'il-err d-none', { role: 'alert' })}`,
        { ...under(t('Expiry Date')), id: 'add-expiry-col' })}${
    group(remarked(t('Tags'), t('(type to search, Enter to add)')), slot('add-tags'), under(t('Tags'), 'full'))}${
    field('add-scan-warning', remarked(t('Scan Warning'), t('(shown when this item is scanned)')),
        input('add-scan-warning', 'text', { placeholder: t('e.g. Requires PPE, Handle with care') }), under(t('Scan Warning'), 'full'))}${
    field('add-description', t('Description'), textarea('add-description', 3), under(t('Description'), 'full'))}${safetySheet(t)}
                            <div class="form-check il-check il-full" id="add-location-required-wrap" data-more="${t('Location required')}">
                                <input class="form-check-input" type="checkbox" id="add-location-required" onchange="updateLocationRequired('add')" />
                                <label class="form-check-label" for="add-location-required">${t('Location required')}</label>
                            </div>
                        </div>
                    </details>`;

/** The fields every item has, in the order they are asked for. */
const first = (t: T, kits: boolean, lookup: boolean): Html => html`<div class="il-form il-fields">${
    field('add-name', needed(t('Name')), input('add-name', 'text', { autocomplete: 'off' }), { width: 'full' })}${kinds(t, kits)}${sku(t, lookup)}${quantities(t)}${
    placeField(t, 'add', t('e.g. Shelf A3, Bin 12'))}${
    categoryFields(t, 'add', html`<select id="add-category" class="form-select" onchange="updateLocationRequired('add')"></select>`)}</div>`;

export const addWindow = ({ texts, modules }: PageContext): Html => {
    const { t } = texts;
    return popup({ id: 'addItemModal', name: 'add-title', look: 'il-win il-win-full', stands: 'scrollable' }, html`${windowHead(texts, 'add-title', t('Add Item'))}${
        popupBody(html`${message('add-alert')}${waiting('add-loading', { later: true })}
            <div id="add-form">${first(t, modules['kits'] === true, modules['lookup'] === true)}${more(t)}</div>`)}${
        popupFoot(html`${leave(t('Cancel'))}
            <button type="button" class="btn il-btn il-btn-go" id="add-save-btn" onclick="saveAddItem()">${t('Add Item')}</button>`)}`);
};
