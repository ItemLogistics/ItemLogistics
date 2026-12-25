// The window that adds an item. inventory-add.js fills its lists from GET /api/inventory/form-data and sends it; a kit can be
// chosen only with the kits module, the product lookup only with the lookup module. What most items do not need is under
// "More details", which inventory-add.js opens when a field in it is refused.
import type { PageContext } from '../../../pages/context.ts';
import { html, type Html } from '../../../pages/html.ts';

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
                            <div id="add-kit-options" class="mt-2 d-none">
                                <div class="form-check form-switch">
                                    <input class="form-check-input" type="checkbox" id="add-kit-allow-partial" />
                                    <label class="form-check-label" for="add-kit-allow-partial">
                                        ${t('Allow checking out / using a partial kit when some items are short')}
                                    </label>
                                </div>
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
                            <div id="add-sku-scanner-area" class="mt-2 d-none">
                                <div id="add-sku-scanner-viewport" class="scanner-viewport">
                                    <video id="add-sku-scanner-video" autoplay muted playsinline></video>
                                </div>
                                <div class="d-flex align-items-center gap-2 mt-2">
                                    <small class="text-muted flex-grow-1" id="add-sku-scan-hint">${t('Point the camera at the barcode')}</small>
                                    <button type="button" class="btn il-btn" id="add-sku-scan-cancel">${t('Cancel')}</button>
                                </div>
                            </div>
                            <input type="file" id="add-sku-capture-input" accept="image/*" capture="environment" class="d-none" />
                            <div id="add-own-number" class="mt-2 d-none"></div>
                            <input type="hidden" id="add-metadata-id" value="" />
                            <span id="add-match-badge" class="il-st il-st-ok mt-2 d-none"><i class="bi bi-check-lg"></i>${t('Product matched')}</span>
                        </div>`;

const stock = (t: T): Html => html`
                        <div class="il-f il-half" id="add-quantity-col">
                            <label for="add-quantity" id="add-quantity-label">${t('In Stock')} <span class="text-danger">*</span></label>
                            <input type="number" id="add-quantity" class="form-control" value="0" min="0" />
                        </div>
                        <div class="il-f il-half">
                            <label for="add-min-quantity">${t('Minimum Quantity')} <span class="text-muted">${t('(low-stock alert)')}</span></label>
                            <input type="number" id="add-min-quantity" class="form-control" value="0" min="0" />
                        </div>`;

const place = (t: T): Html => html`
                        <div class="il-f">
                            <label for="add-location">${t('Location')} <span id="add-location-star" class="text-danger d-none">*</span></label>
                            <input type="text" id="add-location" class="form-control" placeholder="${t('e.g. Shelf A3, Bin 12')}"
                                   list="add-location-list" autocomplete="off" />
                            <datalist id="add-location-list"></datalist>
                        </div>
                        <div class="il-f">
                            <label for="add-category">${t('Category')}</label>
                            <div class="il-join">
                                <select id="add-category" class="form-select" onchange="updateLocationRequired('add')"></select>
                                <button type="button" class="btn il-btn il-btn-sq" id="add-new-cat-btn" title="${t('Create new category')}" aria-label="${t('Create new category')}">
                                    <i class="bi bi-plus-lg"></i>
                                </button>
                            </div>
                        </div>
                        <div id="add-new-cat-form" class="il-box il-full d-none">
                            <div class="il-f">
                                <label for="add-new-cat-name">${t('Category name')} <span class="text-danger">*</span></label>
                                <input type="text" id="add-new-cat-name" class="form-control" autocomplete="off" />
                            </div>
                            <div class="il-f">
                                <span class="il-label">${t('Color')} <span class="text-muted">${t('(optional)')}</span></span>
                                <input type="hidden" id="add-new-cat-color" value="" />
                                <div class="d-flex flex-wrap gap-1" id="add-new-cat-swatches"></div>
                            </div>
                            <div class="d-flex gap-2">
                                <button type="button" class="btn il-btn" id="add-new-cat-save">${t('Create')}</button>
                                <button type="button" class="btn il-btn il-btn-quiet" id="add-new-cat-cancel">${t('Cancel')}</button>
                            </div>
                            <div id="add-new-cat-error" class="il-err d-none" role="alert"></div>
                        </div>`;

/** data-more: the name of a field in the line below "More details", which inventory-add.js writes from those that are there. */
const more = (t: T): Html => html`
                    <details id="add-more" class="il-more">
                        <summary><i class="bi bi-chevron-right"></i><b>${t('More details')}</b><span id="add-more-names"></span></summary>
                        <div class="il-form il-fields">
                            <div class="il-f" id="add-expiry-col" data-more="${t('Expiry Date')}">
                                <label for="add-expiry">${t('Expiry Date')}</label>
                                <input type="date" id="add-expiry" class="form-control" aria-describedby="add-expiry-error" />
                                <div id="add-expiry-error" class="il-err d-none" role="alert"></div>
                            </div>
                            <div class="il-f il-full" data-more="${t('Tags')}">
                                <span class="il-label">${t('Tags')} <span class="text-muted">${t('(type to search, Enter to add)')}</span></span>
                                <div id="add-tags"></div>
                            </div>
                            <div class="il-f il-full" data-more="${t('Scan Warning')}">
                                <label for="add-scan-warning">${t('Scan Warning')} <span class="text-muted">${t('(shown when this item is scanned)')}</span></label>
                                <input type="text" id="add-scan-warning" class="form-control" placeholder="${t('e.g. Requires PPE, Handle with care')}" />
                            </div>
                            <div class="il-f il-full" data-more="${t('Description')}">
                                <label for="add-description">${t('Description')}</label>
                                <textarea id="add-description" class="form-control" rows="3"></textarea>
                            </div>
                            <div class="il-f il-full d-none" id="add-sds-section" data-more="${t('Safety Data Sheet')}">
                                <label for="add-sds-name">${t('Safety Data Sheet')}</label>
                                <div class="il-join il-join-wrap">
                                    <input type="text" id="add-sds-name" class="form-control" placeholder="${t('Chemical name, e.g. Acetone')}" />
                                    <button type="button" class="btn il-btn" id="add-sds-lookup-btn" onclick="lookupAddSds()">
                                        <i class="bi bi-eyedropper"></i>${t('Look up SDS')}
                                    </button>
                                </div>
                                <div class="form-text">${t('Searches PubChem; the hazard data is attached to the item when you save.')}</div>
                                <div id="add-sds-status" class="small mb-1"></div>
                                <div id="add-sds-result"></div>
                            </div>
                            <div class="form-check il-check il-full" id="add-location-required-wrap" data-more="${t('Location required')}">
                                <input class="form-check-input" type="checkbox" id="add-location-required" onchange="updateLocationRequired('add')" />
                                <label class="form-check-label" for="add-location-required">${t('Location required')}</label>
                            </div>
                        </div>
                    </details>`;

export const addWindow = ({ texts: { t }, modules }: PageContext): Html => html`
<div class="modal fade il-win il-win-full" id="addItemModal" tabindex="-1" aria-labelledby="add-title">
    <div class="modal-dialog modal-dialog-scrollable">
        <div class="modal-content">
            <div class="modal-header">
                <h2 class="modal-title" id="add-title">${t('Add Item')}</h2>
                <button type="button" class="btn-close" data-bs-dismiss="modal" aria-label="${t('Close')}"></button>
            </div>
            <div class="modal-body">
                <div id="add-alert" class="alert d-none mb-3" role="alert"></div>
                <div id="add-loading" class="text-center py-4 d-none">
                    <div class="spinner-border text-primary" role="status"></div>
                </div>
                <div id="add-form">
                    <div class="il-form il-fields">
                        <div class="il-f il-full">
                            <label for="add-name">${t('Name')} <span class="text-danger">*</span></label>
                            <input type="text" id="add-name" class="form-control" autocomplete="off" />
                        </div>${kinds(t, modules['kits'] === true)}${sku(t, modules['lookup'] === true)}${stock(t)}${place(t)}
                    </div>${more(t)}
                </div>
            </div>
            <div class="modal-footer">
                <button type="button" class="btn il-btn" data-bs-dismiss="modal">${t('Cancel')}</button>
                <button type="button" class="btn il-btn il-btn-go" id="add-save-btn" onclick="saveAddItem()">${t('Add Item')}</button>
            </div>
        </div>
    </div>
</div>`;
