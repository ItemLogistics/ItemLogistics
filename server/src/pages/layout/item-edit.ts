// The edit window of an item and the two windows it opens (_Layout.cshtml, "Edit item modal", "UPC Product Lookup
// Modal", "Safety Data Sheet info modal"); inventory-detail.js and upc-lookup.js fill them. The online lookup button
// only while the lookup module is on.
import { html, type Html } from '../html.ts';
import type { PageContext } from '../context.ts';
import type { FrameFlags } from './flags.ts';

export function itemEdit(ctx: PageContext, { lookupOn }: FrameFlags): Html {
    const { t } = ctx.texts;
    return html`
    <!-- Edit item modal -->
    <div class="modal fade" id="editItemModal" tabindex="-1">
      <div class="modal-dialog modal-lg modal-dialog-scrollable">
        <div class="modal-content">
          <div class="modal-header">
            <h5 class="modal-title">${t('Edit Item')}</h5>
            <button type="button" class="btn-close" data-bs-dismiss="modal"></button>
          </div>
          <div class="modal-body">
            <div id="edit-alert" class="alert d-none mb-3" role="alert"></div>
            <div id="edit-loading" class="text-center py-4">
              <div class="spinner-border text-primary" role="status"></div>
            </div>
            <div id="edit-form" class="d-none">
              <div class="mb-3" id="edit-type-display"></div>

              <ul class="nav nav-tabs mb-3" role="tablist">
                <li class="nav-item" role="presentation">
                  <button class="nav-link active" id="edit-tab-general-btn" data-bs-toggle="tab"
                          data-bs-target="#edit-pane-general" type="button" role="tab">${t('General')}</button>
                </li>
                <li class="nav-item" role="presentation">
                  <button class="nav-link" id="edit-tab-details-btn" data-bs-toggle="tab"
                          data-bs-target="#edit-pane-details" type="button" role="tab">${t('Details')}</button>
                </li>
                <li class="nav-item d-none" id="edit-tab-safety" role="presentation">
                  <button class="nav-link" id="edit-tab-safety-btn" data-bs-toggle="tab"
                          data-bs-target="#edit-pane-safety" type="button" role="tab">${t('Safety')}</button>
                </li>
                <li class="nav-item d-none" id="edit-tab-cost" role="presentation">
                  <button class="nav-link" id="edit-tab-cost-btn" data-bs-toggle="tab"
                          data-bs-target="#edit-pane-cost" type="button" role="tab">${t('Cost')}</button>
                </li>
                <li class="nav-item d-none" id="edit-tab-maintenance" role="presentation">
                  <button class="nav-link" id="edit-tab-maintenance-btn" data-bs-toggle="tab"
                          data-bs-target="#edit-pane-maintenance" type="button" role="tab">${t('Maintenance')}</button>
                </li>
              </ul>

              <div class="tab-content">
                <div class="tab-pane fade show active" id="edit-pane-general" role="tabpanel">
                  <div class="row g-3">
                    <div class="col-12">
                      <label class="form-label">${t('Name')} <span class="text-danger">*</span></label>
                      <input type="text" id="edit-name" class="form-control" />
                    </div>
                    <div class="col-md-6" id="edit-quantity-col">
                      <label class="form-label" id="edit-quantity-label">${t('Total Quantity')}</label>
                      <input type="number" id="edit-quantity" class="form-control" min="0" />
                      <div class="form-text d-none" id="edit-quantity-help"></div>
                    </div>
                    <div class="col-md-6">
                      <label class="form-label">${t('Minimum Quantity')} <span class="text-muted small">${t('(low-stock alert)')}</span></label>
                      <input type="number" id="edit-min-quantity" class="form-control" min="0" />
                    </div>
                    <div class="col-md-6">
                      <label class="form-label" for="edit-location">${t('Location')} <span id="edit-location-star" class="text-danger d-none">*</span></label>
                      <input type="text" id="edit-location" class="form-control" list="edit-location-list" autocomplete="off" />
                      <datalist id="edit-location-list"></datalist>
                      <div class="form-check mt-1" id="edit-location-required-wrap">
                        <input class="form-check-input" type="checkbox" id="edit-location-required" onchange="updateLocationRequired('edit')" />
                        <label class="form-check-label" for="edit-location-required">${t('Location required')}</label>
                      </div>
                    </div>
                    <div class="col-md-6">
                      <label class="form-label">${t('Category')}</label>
                      <div class="d-flex gap-2">
                        <select id="edit-category" class="form-select" onchange="updateLocationRequired('edit')"></select>
                        <button type="button" class="btn btn-outline-secondary" id="edit-new-cat-btn" title="${t('Create new category')}">
                          <i class="bi bi-plus-lg"></i>
                        </button>
                      </div>
                      <div id="edit-new-cat-form" class="mt-2 border rounded p-2 d-none">
                        <div class="mb-2">
                          <label class="form-label small mb-1">${t('Name')} <span class="text-danger">*</span></label>
                          <input type="text" id="edit-new-cat-name" class="form-control form-control-sm" placeholder="${t('Category name')}" />
                        </div>
                        <div class="mb-2">
                          <label class="form-label small mb-1">${t('Color')} <span class="text-muted small">${t('(optional)')}</span></label>
                          <input type="hidden" id="edit-new-cat-color" value="" />
                          <div class="d-flex flex-wrap gap-1" id="edit-new-cat-swatches"></div>
                        </div>
                        <div class="d-flex gap-2">
                          <button type="button" class="btn btn-sm btn-primary" id="edit-new-cat-save">${t('Create')}</button>
                          <button type="button" class="btn btn-sm btn-outline-secondary" id="edit-new-cat-cancel">${t('Cancel')}</button>
                        </div>
                        <div id="edit-new-cat-error" class="text-danger small mt-1 d-none"></div>
                      </div>
                    </div>
                    <!-- Kit contents editor - shown only when editing a Kit (filled by inventory-detail.js). -->
                    <div class="col-12 d-none" id="edit-kit-block">
                      <hr class="my-1" />
                      <div class="form-check form-switch mb-2">
                        <input class="form-check-input" type="checkbox" id="edit-kit-allow-partial" />
                        <label class="form-check-label" for="edit-kit-allow-partial">
                          ${t('Allow checking out / using a partial kit when some items are short')}
                        </label>
                      </div>
                      <div class="form-text mb-2">${t('When off, the kit must be complete (every item in stock) to be checked out or used.')}</div>
                      <label class="form-label">${t('Kit Items')}</label>
                      <div class="position-relative mb-2">
                        <input type="text" id="edit-kit-search" class="form-control form-control-sm"
                               placeholder="${t('Search items to add…')}" autocomplete="off" oninput="onKitSearchInput()" />
                        <div id="edit-kit-dd" class="d-none position-absolute w-100 border rounded bg-body shadow-sm"
                             style="top:100%;z-index:1060;max-height:200px;overflow-y:auto;font-size:.875rem"></div>
                      </div>
                      <div id="edit-kit-members" class="small"></div>
                    </div>
                  </div>
                </div>

                <div class="tab-pane fade" id="edit-pane-details" role="tabpanel">
                  <div class="row g-3">
                    <div class="col-md-6">
                      <label class="form-label">${t('SKU / Barcode')}</label>
                      <div class="input-group">
                        <input type="text" id="edit-sku" class="form-control" />
                        ${lookupOn ? html`
                          <button type="button" class="btn btn-outline-secondary" onclick="openUpcLookup('edit-sku','edit-name',null,null,'edit-match-badge','edit-metadata-id')" title="${t('Look up product by barcode')}">
                            <i class="bi bi-search"></i>
                          </button>
                        ` : ''}
                      </div>
                      <div id="edit-own-number" class="mt-1 d-none"></div>
                      <input type="hidden" id="edit-metadata-id" value="" />
                      <span id="edit-match-badge" class="badge bg-success mt-1 d-none"><i class="bi bi-check-lg me-1"></i>${t('Product matched')}</span>
                    </div>
                    <div class="col-md-6" id="edit-expiry-col">
                      <label class="form-label">${t('Expiry Date')} <span class="text-muted small">${t('(optional)')}</span></label>
                      <input type="date" id="edit-expiry" class="form-control" />
                    </div>
                    <div class="col-12">
                      <label class="form-label">${t('Tags')} <span class="text-muted small">${t('(type to search, Enter to add)')}</span></label>
                      <div id="edit-tags"></div>
                    </div>
                    <div class="col-12">
                      <label class="form-label">${t('Scan Warning')}</label>
                      <input type="text" id="edit-scan-warning" class="form-control" placeholder="${t('e.g. Requires PPE, Handle with care')}" />
                    </div>
                    <div class="col-12">
                      <label class="form-label">${t('Description')}</label>
                      <textarea id="edit-description" class="form-control" rows="3"></textarea>
                    </div>
                  </div>
                </div>

                <div class="tab-pane fade" id="edit-pane-safety" role="tabpanel">
                  <div id="edit-sds-section">
                    <div class="row g-3">
                      <div class="col-12">
                        <label class="form-label">${t('Chemical name')} <span class="text-muted small">${t('(for SDS lookup)')}</span></label>
                        <div class="input-group">
                          <input type="text" id="edit-sds-name" class="form-control" placeholder="${t('e.g. Acetone')}" />
                          <button type="button" class="btn btn-outline-warning" id="edit-sds-lookup-btn"
                                  onclick="lookupSds()" title="${t('Look up safety data from PubChem')}">
                            <i class="bi bi-eyedropper me-1"></i>${t('Look up SDS')}
                          </button>
                        </div>
                        <div class="form-text">${t('Searches PubChem for GHS hazard data and attaches it to this item.')}</div>
                      </div>
                      <div class="col-12">
                        <div id="edit-sds-status" class="small mb-2"></div>
                        <div id="edit-sds-result"></div>
                      </div>
                    </div>
                  </div>
                </div>

                <div class="tab-pane fade" id="edit-pane-cost" role="tabpanel">
                  <div id="edit-cost-section">
                    <div class="row g-3">
                      <div class="col-md-4">
                        <label class="form-label">${t('Unit Cost')}</label>
                        <div class="input-group">
                          <span class="input-group-text" id="edit-cost-currency">$</span>
                          <input type="number" id="edit-cost-unit" class="form-control" min="0" step="0.01" />
                        </div>
                      </div>
                      <div class="col-md-4">
                        <label class="form-label">${t('Purchase Date')} <span class="text-muted small">${t('(optional)')}</span></label>
                        <input type="date" id="edit-cost-purchase" class="form-control" />
                      </div>
                      <div class="col-md-4">
                        <label class="form-label">${t('Useful Life')} <span class="text-muted small">${t('(months, reusables)')}</span></label>
                        <input type="number" id="edit-cost-life" class="form-control" min="0" step="1" />
                      </div>
                      <div class="col-12">
                        <button type="button" class="btn btn-sm btn-outline-primary" id="edit-cost-save-btn" onclick="saveCost()">
                          <i class="bi bi-cash-coin me-1"></i>${t('Save Cost')}
                        </button>
                        <span id="edit-cost-status" class="small ms-2"></span>
                      </div>
                    </div>
                  </div>
                </div>

                <div class="tab-pane fade" id="edit-pane-maintenance" role="tabpanel">
                  <div id="edit-maintenance-section">
                    <div class="row g-3">
                      <div class="col-md-6">
                        <label class="form-label">${t('Last Maintained')} <span class="text-muted small">${t('(optional)')}</span></label>
                        <input type="date" id="edit-maint-last" class="form-control" oninput="updateEditMaintNext()" />
                      </div>
                      <div class="col-md-6">
                        <label class="form-label">${t('Service Every')}</label>
                        <div class="input-group">
                          <input type="number" id="edit-maint-interval" class="form-control" min="0" step="1" placeholder="0" oninput="updateEditMaintNext()" />
                          <select id="edit-maint-unit" class="form-select" style="max-width:120px" onchange="updateEditMaintNext()">
                            <option value="0">${t('Days')}</option>
                            <option value="1" selected>${t('Months')}</option>
                            <option value="2">${t('Years')}</option>
                          </select>
                        </div>
                        <div class="form-text">${t('Set 0 for no recurring schedule.')}</div>
                      </div>
                      <div class="col-12">
                        <label class="form-label">${t('Maintenance Notes')} <span class="text-muted small">${t('(optional)')}</span></label>
                        <textarea id="edit-maint-notes" class="form-control" rows="2"></textarea>
                      </div>
                      <div class="col-12">
                        <div class="text-muted small mb-2" id="edit-maint-next"></div>
                        <button type="button" class="btn btn-sm btn-outline-primary" id="edit-maint-save-btn" onclick="saveMaintenance()">
                          <i class="bi bi-tools me-1"></i>${t('Save Schedule')}
                        </button>
                        <span id="edit-maint-status" class="small ms-2"></span>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
          <div class="modal-footer">
            <button type="button" class="btn btn-secondary" data-bs-dismiss="modal">${t('Cancel')}</button>
            <button type="button" class="btn btn-primary" id="edit-save-btn" onclick="saveEditItem()">${t('Save')}</button>
          </div>
        </div>
      </div>
    </div>

    <!-- UPC Product Lookup Modal -->
    <div class="modal fade" id="upcLookupModal" tabindex="-1" style="z-index: 1070">
      <div class="modal-dialog modal-lg modal-dialog-scrollable">
        <div class="modal-content">
          <div class="modal-header">
            <h5 class="modal-title"><i class="bi bi-search me-2"></i>${t('Product Lookup')}</h5>
            <button type="button" class="btn-close" data-bs-dismiss="modal"></button>
          </div>
          <div class="modal-body">
            <div id="upc-lookup-spinner" class="text-center py-4 d-none">
              <div class="spinner-border text-primary" role="status"></div>
              <div class="mt-2 text-muted small">${t('Searching product databases...')}</div>
            </div>
            <div id="upc-lookup-empty" class="text-center py-4 text-muted d-none">
              <i class="bi bi-search fs-2 opacity-25 d-block mb-2"></i>
              ${t('No products found for this barcode.')}
            </div>
            <div id="upc-lookup-results"></div>
          </div>
          <div class="modal-footer">
            <button type="button" class="btn btn-secondary" data-bs-dismiss="modal">${t('Cancel')}</button>
          </div>
        </div>
      </div>
    </div>

    <!-- Safety Data Sheet info modal (read-only view) -->
    <div class="modal fade" id="sdsInfoModal" tabindex="-1" style="z-index: 1070">
      <div class="modal-dialog modal-lg modal-dialog-scrollable">
        <div class="modal-content">
          <div class="modal-header">
            <h5 class="modal-title"><i class="bi bi-eyedropper me-2"></i>${t('Safety Data Sheet Info')}</h5>
            <button type="button" class="btn-close" data-bs-dismiss="modal"></button>
          </div>
          <div class="modal-body" id="sds-info-body"></div>
          <div class="modal-footer">
            <button type="button" class="btn btn-secondary" data-bs-dismiss="modal">${t('Close')}</button>
          </div>
        </div>
      </div>
    </div>`;
}
