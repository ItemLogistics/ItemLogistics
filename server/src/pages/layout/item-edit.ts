// The edit window of an item and the two windows it opens, the product lookup and the safety data; inventory-edit.js, the parts of the modules that are on (item-*.js) and
// upc-lookup.js fill them. The online lookup button only while the lookup module is on.
import { html, type Html } from '../html.ts';
import type { PageContext } from '../context.ts';
import type { FrameFlags } from './flags.ts';

export function itemEdit(ctx: PageContext, { lookupOn }: FrameFlags): Html {
    const { t } = ctx.texts;
    return html`
    <!-- Edit item modal -->
    <div class="modal fade il-win il-win-full" id="editItemModal" tabindex="-1" aria-labelledby="edit-title">
      <div class="modal-dialog modal-dialog-scrollable">
        <div class="modal-content">
          <div class="modal-header">
            <h2 class="modal-title" id="edit-title">${t('Edit Item')}</h2>
            <button type="button" class="btn-close" data-bs-dismiss="modal" aria-label="${t('Close')}"></button>
          </div>
          <div class="modal-body">
            <div id="edit-alert" class="alert d-none mb-3" role="alert"></div>
            <div id="edit-loading" class="text-center py-4">
              <div class="spinner-border text-primary" role="status"></div>
            </div>
            <div id="edit-form" class="d-none">
              <div id="edit-type-display"></div>

              <ul class="nav nav-tabs il-tabs" role="tablist">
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
                  <div class="il-form il-fields">
                    <div class="il-f il-full">
                      <label for="edit-name">${t('Name')} <span class="text-danger">*</span></label>
                      <input type="text" id="edit-name" class="form-control" />
                    </div>
                    <div class="il-f il-half" id="edit-quantity-col">
                      <label for="edit-quantity" id="edit-quantity-label">${t('Total Quantity')}</label>
                      <input type="number" id="edit-quantity" class="form-control" min="0" />
                      <div class="form-text d-none" id="edit-quantity-help"></div>
                    </div>
                    <div class="il-f il-half">
                      <label for="edit-min-quantity">${t('Minimum Quantity')} <span class="text-muted">${t('(low-stock alert)')}</span></label>
                      <input type="number" id="edit-min-quantity" class="form-control" min="0" />
                    </div>
                    <!-- The serial numbers of a reusable item (filled by item-units.js) -->
                    <div class="il-f il-full d-none" id="edit-units-block">
                      <label for="edit-serial">${t('Serial numbers')}</label>
                      <div class="il-join">
                        <input type="text" id="edit-serial" class="form-control" autocomplete="off" autocapitalize="off" spellcheck="false" enterkeyhint="done" aria-describedby="edit-serial-help" />
                        <button type="button" class="btn il-btn" id="edit-serial-add">${t('Add')}</button>
                      </div>
                      <div class="form-text" id="edit-serial-help">${t('Scan or type a number and press Enter. It is saved at once.')}</div>
                      <div id="edit-serial-ask" role="alert"></div>
                      <div id="edit-serial-refused" role="log"></div>
                      <div id="edit-serials"></div>
                    </div>
                    <div class="il-f">
                      <label for="edit-location">${t('Location')} <span id="edit-location-star" class="text-danger d-none">*</span></label>
                      <input type="text" id="edit-location" class="form-control" list="edit-location-list" autocomplete="off" />
                      <datalist id="edit-location-list"></datalist>
                      <div class="form-check mt-1" id="edit-location-required-wrap">
                        <input class="form-check-input" type="checkbox" id="edit-location-required" onchange="updateLocationRequired('edit')" />
                        <label class="form-check-label" for="edit-location-required">${t('Location required')}</label>
                      </div>
                    </div>
                    <div class="il-f">
                      <label for="edit-category">${t('Category')}</label>
                      <div class="il-join">
                        <select id="edit-category" class="form-select" onchange="updateLocationRequired('edit')"></select>
                        <button type="button" class="btn il-btn il-btn-sq" id="edit-new-cat-btn" title="${t('Create new category')}" aria-label="${t('Create new category')}">
                          <i class="bi bi-plus-lg"></i>
                        </button>
                      </div>
                    </div>
                    <div id="edit-new-cat-form" class="il-box il-full d-none">
                      <div class="il-f">
                        <label for="edit-new-cat-name">${t('Category name')} <span class="text-danger">*</span></label>
                        <input type="text" id="edit-new-cat-name" class="form-control" autocomplete="off" />
                      </div>
                      <div class="il-f">
                        <span class="il-label">${t('Color')} <span class="text-muted">${t('(optional)')}</span></span>
                        <input type="hidden" id="edit-new-cat-color" value="" />
                        <div class="d-flex flex-wrap gap-1" id="edit-new-cat-swatches"></div>
                      </div>
                      <div class="d-flex gap-2">
                        <button type="button" class="btn il-btn" id="edit-new-cat-save">${t('Create')}</button>
                        <button type="button" class="btn il-btn il-btn-quiet" id="edit-new-cat-cancel">${t('Cancel')}</button>
                      </div>
                      <div id="edit-new-cat-error" class="il-err d-none" role="alert"></div>
                    </div>
                    <!-- Kit contents editor - shown only when editing a Kit (filled by item-kits.js). -->
                    <div class="il-f il-full d-none" id="edit-kit-block">
                      <div class="form-check form-switch mb-2">
                        <input class="form-check-input" type="checkbox" id="edit-kit-allow-partial" />
                        <label class="form-check-label" for="edit-kit-allow-partial">
                          ${t('Allow checking out / using a partial kit when some items are short')}
                        </label>
                      </div>
                      <div class="form-text mb-2">${t('When off, the kit must be complete (every item in stock) to be checked out or used.')}</div>
                      <label for="edit-kit-search">${t('Kit Items')}</label>
                      <div class="position-relative mb-2">
                        <input type="text" id="edit-kit-search" class="form-control"
                               placeholder="${t('Search items to add…')}" autocomplete="off" oninput="onKitSearchInput()" />
                        <div id="edit-kit-dd" class="d-none position-absolute w-100 border rounded bg-body shadow-sm"
                             style="top:100%;z-index:1060;max-height:200px;overflow-y:auto;font-size:.875rem"></div>
                      </div>
                      <div id="edit-kit-members" class="small"></div>
                    </div>
                  </div>
                </div>

                <div class="tab-pane fade" id="edit-pane-details" role="tabpanel">
                  <div class="il-form il-fields">
                    <div class="il-f">
                      <label for="edit-sku">${t('SKU / Barcode')}</label>
                      <div class="il-join">
                        <input type="text" id="edit-sku" class="form-control" />
                        ${lookupOn ? html`
                          <button type="button" class="btn il-btn il-btn-sq" onclick="openUpcLookup('edit-sku','edit-name',null,null,'edit-match-badge','edit-metadata-id')" title="${t('Look up product by barcode')}" aria-label="${t('Look up product by barcode')}">
                            <i class="bi bi-search"></i>
                          </button>
                        ` : ''}
                      </div>
                      <div id="edit-own-number" class="mt-2 d-none"></div>
                      <input type="hidden" id="edit-metadata-id" value="" />
                      <span id="edit-match-badge" class="il-st il-st-ok mt-2 d-none"><i class="bi bi-check-lg"></i>${t('Product matched')}</span>
                    </div>
                    <div class="il-f" id="edit-expiry-col">
                      <label for="edit-expiry">${t('Expiry Date')} <span class="text-muted">${t('(optional)')}</span></label>
                      <input type="date" id="edit-expiry" class="form-control" />
                    </div>
                    <div class="il-f il-full">
                      <span class="il-label">${t('Tags')} <span class="text-muted">${t('(type to search, Enter to add)')}</span></span>
                      <div id="edit-tags"></div>
                    </div>
                    <div class="il-f il-full">
                      <label for="edit-scan-warning">${t('Scan Warning')}</label>
                      <input type="text" id="edit-scan-warning" class="form-control" placeholder="${t('e.g. Requires PPE, Handle with care')}" />
                    </div>
                    <div class="il-f il-full">
                      <label for="edit-description">${t('Description')}</label>
                      <textarea id="edit-description" class="form-control" rows="3"></textarea>
                    </div>
                  </div>
                </div>

                <div class="tab-pane fade" id="edit-pane-safety" role="tabpanel">
                  <div class="il-form il-fields">
                    <div class="il-f il-full">
                      <label for="edit-sds-name">${t('Chemical name')} <span class="text-muted">${t('(for SDS lookup)')}</span></label>
                      <div class="il-join il-join-wrap">
                        <input type="text" id="edit-sds-name" class="form-control" placeholder="${t('e.g. Acetone')}" />
                        <button type="button" class="btn il-btn" id="edit-sds-lookup-btn"
                                onclick="lookupSds()" title="${t('Look up safety data from PubChem')}">
                          <i class="bi bi-eyedropper"></i>${t('Look up SDS')}
                        </button>
                      </div>
                      <div class="form-text">${t('Searches PubChem for GHS hazard data and attaches it to this item.')}</div>
                    </div>
                    <div class="il-f il-full">
                      <div id="edit-sds-status" class="small mb-2"></div>
                      <div id="edit-sds-result"></div>
                    </div>
                  </div>
                </div>

                <div class="tab-pane fade" id="edit-pane-cost" role="tabpanel">
                  <div class="il-form il-fields">
                    <div class="il-f">
                      <label for="edit-cost-unit">${t('Unit Cost')}</label>
                      <div class="input-group">
                        <span class="input-group-text" id="edit-cost-currency">$</span>
                        <input type="number" id="edit-cost-unit" class="form-control" min="0" step="0.01" />
                      </div>
                    </div>
                    <div class="il-f">
                      <label for="edit-cost-purchase">${t('Purchase Date')} <span class="text-muted">${t('(optional)')}</span></label>
                      <input type="date" id="edit-cost-purchase" class="form-control" />
                    </div>
                    <div class="il-f">
                      <label for="edit-cost-life">${t('Useful Life')} <span class="text-muted">${t('(months, reusables)')}</span></label>
                      <input type="number" id="edit-cost-life" class="form-control" min="0" step="1" />
                    </div>
                    <div class="il-f il-full">
                      <button type="button" class="btn il-btn" id="edit-cost-save-btn" onclick="saveCost()">
                        <i class="bi bi-cash-coin"></i>${t('Save Cost')}
                      </button>
                      <span id="edit-cost-status" class="small ms-2"></span>
                    </div>
                  </div>
                </div>

                <div class="tab-pane fade" id="edit-pane-maintenance" role="tabpanel">
                  <div class="il-form il-fields">
                    <div class="il-f">
                      <label for="edit-maint-last">${t('Last Maintained')} <span class="text-muted">${t('(optional)')}</span></label>
                      <input type="date" id="edit-maint-last" class="form-control" oninput="updateEditMaintNext()" />
                    </div>
                    <div class="il-f">
                      <label for="edit-maint-interval">${t('Service Every')}</label>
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
                    <div class="il-f il-full">
                      <label for="edit-maint-notes">${t('Maintenance Notes')} <span class="text-muted">${t('(optional)')}</span></label>
                      <textarea id="edit-maint-notes" class="form-control" rows="2"></textarea>
                    </div>
                    <div class="il-f il-full">
                      <div class="text-muted small mb-2" id="edit-maint-next"></div>
                      <button type="button" class="btn il-btn" id="edit-maint-save-btn" onclick="saveMaintenance()">
                        <i class="bi bi-tools"></i>${t('Save Schedule')}
                      </button>
                      <span id="edit-maint-status" class="small ms-2"></span>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
          <div class="modal-footer">
            <button type="button" class="btn il-btn" data-bs-dismiss="modal">${t('Cancel')}</button>
            <button type="button" class="btn il-btn il-btn-go" id="edit-save-btn" onclick="saveEditItem()">${t('Save')}</button>
          </div>
        </div>
      </div>
    </div>

    <!-- UPC Product Lookup Modal -->
    <div class="modal fade il-win" id="upcLookupModal" tabindex="-1" aria-labelledby="upc-lookup-title" style="z-index: 1070">
      <div class="modal-dialog modal-dialog-scrollable">
        <div class="modal-content">
          <div class="modal-header">
            <h2 class="modal-title" id="upc-lookup-title">${t('Product Lookup')}</h2>
            <button type="button" class="btn-close" data-bs-dismiss="modal" aria-label="${t('Close')}"></button>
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
            <button type="button" class="btn il-btn" data-bs-dismiss="modal">${t('Cancel')}</button>
          </div>
        </div>
      </div>
    </div>

    <!-- Safety Data Sheet info modal (read-only view) -->
    <div class="modal fade il-win" id="sdsInfoModal" tabindex="-1" aria-labelledby="sds-info-title" style="z-index: 1070">
      <div class="modal-dialog modal-dialog-scrollable">
        <div class="modal-content">
          <div class="modal-header">
            <h2 class="modal-title" id="sds-info-title">${t('Safety Data Sheet Info')}</h2>
            <button type="button" class="btn-close" data-bs-dismiss="modal" aria-label="${t('Close')}"></button>
          </div>
          <div class="modal-body" id="sds-info-body"></div>
          <div class="modal-footer">
            <button type="button" class="btn il-btn" data-bs-dismiss="modal">${t('Close')}</button>
          </div>
        </div>
      </div>
    </div>`;
}
