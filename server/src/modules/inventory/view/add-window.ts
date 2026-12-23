// The window that adds an item (#65 step 10h), a 1:1 port of its part of Index.cshtml. inventory-add.js fills its lists
// from GET /api/inventory/form-data and sends it; a kit can be chosen only with the kits module, the product lookup only
// with the lookup module.
import type { PageContext } from '../../../pages/context.ts';
import { html, type Html } from '../../../pages/html.ts';

export function addWindow({ texts: { t }, modules }: PageContext): Html {
    const kits = modules['kits'] === true, lookup = modules['lookup'] === true;
    const column = kits ? 'col-sm-4' : 'col-sm-6';
    return html`
<div class="modal fade" id="addItemModal" tabindex="-1">
    <div class="modal-dialog modal-lg modal-dialog-scrollable">
        <div class="modal-content">
            <div class="modal-header">
                <h5 class="modal-title"><i class="bi bi-plus-lg me-2"></i>${t('Add Inventory Item')}</h5>
                <button type="button" class="btn-close" data-bs-dismiss="modal"></button>
            </div>
            <div class="modal-body">
                <div id="add-alert" class="alert d-none mb-3" role="alert"></div>
                <div id="add-loading" class="text-center py-4 d-none">
                    <div class="spinner-border text-primary" role="status"></div>
                </div>
                <div id="add-form">
                    <div class="row g-3">
                        <div class="col-12">
                            <label class="form-label">${t('Name')} <span class="text-danger">*</span></label>
                            <input type="text" id="add-name" class="form-control" />
                        </div>
                        <div class="col-12">
                            <label class="form-label">${t('Item Type')} <span class="text-danger">*</span></label>
                            <div class="row g-2">
                                <div class="${column}">
                                    <input class="btn-check" type="radio" name="add-item-type" id="add-type-consumable" value="Consumable" checked autocomplete="off" onchange="applyAddItemType()" />
                                    <label class="type-option" for="add-type-consumable">
                                        <i class="bi bi-box"></i>
                                        <div>
                                            <div class="fw-semibold">${t('Consumable')}</div>
                                            <div class="text-muted small">${t('Stock is depleted when used')}</div>
                                        </div>
                                    </label>
                                </div>
                                <div class="${column}">
                                    <input class="btn-check" type="radio" name="add-item-type" id="add-type-reusable" value="Reusable" autocomplete="off" onchange="applyAddItemType()" />
                                    <label class="type-option" for="add-type-reusable">
                                        <i class="bi bi-arrow-repeat"></i>
                                        <div>
                                            <div class="fw-semibold">${t('Reusable')}</div>
                                            <div class="text-muted small">${t('Checked out and returned')}</div>
                                        </div>
                                    </label>
                                </div>${kits ? html`
                                <div class="col-sm-4">
                                    <input class="btn-check" type="radio" name="add-item-type" id="add-type-kit" value="Kit" autocomplete="off" onchange="applyAddItemType()" />
                                    <label class="type-option" for="add-type-kit">
                                        <i class="bi bi-box-seam"></i>
                                        <div>
                                            <div class="fw-semibold">${t('Kit')}</div>
                                            <div class="text-muted small">${t('Bundles other items together')}</div>
                                        </div>
                                    </label>
                                </div>` : ''}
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
                        </div>
                        <div class="col-md-6">
                            <label class="form-label" id="add-quantity-label">${t('In Stock')} <span class="text-danger">*</span></label>
                            <input type="number" id="add-quantity" class="form-control" value="0" min="0" />
                        </div>
                        <div class="col-md-6">
                            <label class="form-label">${t('Minimum Quantity')} <span class="text-muted small">${t('(low-stock alert)')}</span></label>
                            <input type="number" id="add-min-quantity" class="form-control" value="0" min="0" />
                        </div>
                        <div class="col-md-6">
                            <label class="form-label">${t('SKU / Barcode')}</label>
                            <div class="input-group">
                                <input type="text" id="add-sku" class="form-control" placeholder="${t('Scan or type')}" />
                                <button type="button" class="btn btn-outline-secondary" id="add-sku-scan-btn" title="${t('Scan barcode')}">
                                    <i class="bi bi-upc-scan"></i>
                                </button>
                            </div>
                            <div id="add-sku-scanner-area" class="mt-2 d-none">
                                <div id="add-sku-scanner-viewport" class="scanner-viewport">
                                    <video id="add-sku-scanner-video" autoplay muted playsinline></video>
                                </div>
                                <div class="d-flex gap-2 mt-1">
                                    <small class="text-muted flex-grow-1" id="add-sku-scan-hint">${t('Point the camera at the barcode')}</small>
                                    <button type="button" class="btn btn-sm btn-outline-danger" id="add-sku-scan-cancel">${t('Cancel')}</button>
                                </div>
                            </div>
                            <input type="file" id="add-sku-capture-input" accept="image/*" capture="environment" class="d-none" />
                            <div class="mt-1 d-flex align-items-center gap-2">${lookup ? html`
                                <button type="button" class="btn btn-sm btn-outline-primary"
                                        onclick="openUpcLookup('add-sku','add-name','add-is-matched','add-metadata-source','add-match-badge')">
                                    <i class="bi bi-search me-1"></i>${t('Lookup Product')}
                                </button>` : ''}
                                <span id="add-match-badge" class="badge d-none"></span>
                            </div>
                            <div id="add-own-number" class="mt-1 d-none"></div>
                            <input type="hidden" id="add-is-matched" value="false" />
                            <input type="hidden" id="add-metadata-source" value="" />
                        </div>
                        <div class="col-md-6">
                            <label class="form-label" for="add-location">${t('Location')} <span id="add-location-star" class="text-danger d-none">*</span></label>
                            <input type="text" id="add-location" class="form-control" placeholder="${t('e.g. Shelf A3, Bin 12')}"
                                   list="add-location-list" autocomplete="off" />
                            <datalist id="add-location-list"></datalist>
                            <div class="form-check mt-1" id="add-location-required-wrap">
                                <input class="form-check-input" type="checkbox" id="add-location-required" onchange="updateLocationRequired('add')" />
                                <label class="form-check-label" for="add-location-required">${t('Location required')}</label>
                            </div>
                        </div>
                        <div class="col-md-6">
                            <label class="form-label">${t('Category')}</label>
                            <div class="d-flex gap-2">
                                <select id="add-category" class="form-select" onchange="updateLocationRequired('add')"></select>
                                <button type="button" class="btn btn-outline-secondary" id="add-new-cat-btn" title="${t('Create new category')}">
                                    <i class="bi bi-plus-lg"></i>
                                </button>
                            </div>
                            <div id="add-new-cat-form" class="mt-2 border rounded p-2 d-none">
                                <div class="mb-2">
                                    <label class="form-label small mb-1">${t('Name')} <span class="text-danger">*</span></label>
                                    <input type="text" id="add-new-cat-name" class="form-control form-control-sm" placeholder="${t('Category name')}" />
                                </div>
                                <div class="mb-2">
                                    <label class="form-label small mb-1">${t('Color')} <span class="text-muted small">${t('(optional)')}</span></label>
                                    <input type="hidden" id="add-new-cat-color" value="" />
                                    <div class="d-flex flex-wrap gap-1" id="add-new-cat-swatches"></div>
                                </div>
                                <div class="d-flex gap-2">
                                    <button type="button" class="btn btn-sm btn-primary" id="add-new-cat-save">${t('Create')}</button>
                                    <button type="button" class="btn btn-sm btn-outline-secondary" id="add-new-cat-cancel">${t('Cancel')}</button>
                                </div>
                                <div id="add-new-cat-error" class="text-danger small mt-1 d-none"></div>
                            </div>
                        </div>
                        <div class="col-12">
                            <label class="form-label">${t('Tags')} <span class="text-muted small">${t('(type to search, Enter to add)')}</span></label>
                            <div id="add-tags"></div>
                        </div>
                        <div class="col-md-6" id="add-expiry-col">
                            <label class="form-label">${t('Expiry Date')} <span class="text-muted small">${t('(optional)')}</span></label>
                            <input type="date" id="add-expiry" class="form-control" />
                        </div>
                        <div class="col-12">
                            <label class="form-label">${t('Scan Warning')} <span class="text-muted small">${t('(shown when this item is scanned)')}</span></label>
                            <input type="text" id="add-scan-warning" class="form-control" placeholder="${t('e.g. Requires PPE, Handle with care')}" />
                        </div>
                        <div class="col-12">
                            <label class="form-label">${t('Description')}</label>
                            <textarea id="add-description" class="form-control" rows="3"></textarea>
                        </div>
                        <div class="col-12 d-none" id="add-sds-section">
                            <hr class="my-1" />
                            <label class="form-label">${t('Safety Data Sheet')} <span class="text-muted small">${t('(optional)')}</span></label>
                            <div class="input-group">
                                <input type="text" id="add-sds-name" class="form-control" placeholder="${t('Chemical name, e.g. Acetone')}" />
                                <button type="button" class="btn btn-outline-warning" id="add-sds-lookup-btn" onclick="lookupAddSds()">
                                    <i class="bi bi-eyedropper me-1"></i>${t('Look up SDS')}
                                </button>
                            </div>
                            <div class="form-text">${t('Searches PubChem; the hazard data is attached to the item when you save.')}</div>
                            <div id="add-sds-status" class="small mb-1"></div>
                            <div id="add-sds-result"></div>
                        </div>
                    </div>
                </div>
            </div>
            <div class="modal-footer">
                <button type="button" class="btn btn-secondary" data-bs-dismiss="modal">${t('Cancel')}</button>
                <button type="button" class="btn btn-primary" id="add-save-btn" onclick="saveAddItem()">${t('Save')}</button>
            </div>
        </div>
    </div>
</div>`;
}
