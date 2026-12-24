// The scan window and the product details window (_Layout.cshtml, "Global scanner modal", "Metadata Info Modal");
// scanner.js and its parts (scanner-*.js) fill them. "Scan several" is for the roles that may book a list (BOOK_LIST_ROLES in flags.ts); the job number
// fields only while the jobs module is on, the online lookup button only while the lookup module is on.
import { html, type Html } from '../html.ts';
import type { PageContext } from '../context.ts';
import { MINUS, PLUS, scanKeepKey, type FrameFlags } from './flags.ts';

export function scanModals(ctx: PageContext, { canBookList, jobsOn, lookupOn }: FrameFlags): Html {
    const { t, THtml } = ctx.texts;
    const user = ctx.shell.user!;
    return html`
    <!-- Global scanner modal -->
    <div class="modal fade" id="scannerModal" tabindex="-1" data-bs-backdrop="static">
        <div class="modal-dialog modal-dialog-scrollable" style="max-width:480px">
            <div class="modal-content">
                <div class="modal-header py-2">
                    <h5 class="modal-title fs-6"><i class="bi bi-upc-scan me-2"></i>${t('Scan Item')}</h5>
                    <button type="button" class="btn-close" data-bs-dismiss="modal" onclick="closeModal()"></button>
                </div>
                <div class="modal-body">
                    <div id="scan-for" class="mb-2"></div>
                    <div class="mb-3">
                        <div class="btn-group btn-group-sm w-100 mb-1" role="group">
                            <input type="radio" class="btn-check" name="modal-search-type" id="modal-search-sku" value="sku" checked>
                            <label class="btn btn-outline-secondary" for="modal-search-sku"><i class="bi bi-upc me-1"></i>${t('SKU / Barcode')}</label>
                            <input type="radio" class="btn-check" name="modal-search-type" id="modal-search-name" value="name">
                            <label class="btn btn-outline-secondary" for="modal-search-name"><i class="bi bi-fonts me-1"></i>${t('Name')}</label>
                        </div>
                        <div class="input-group input-group-sm">
                            <input type="text" id="modal-manual-sku" class="form-control" placeholder="${t('Type or scan…')}" />
                            <button class="btn btn-outline-secondary" onclick="doManualSearch()"><i class="bi bi-search"></i></button>
                        </div>
                        ${canBookList ? html`
                            <button type="button" id="scan-list-btn" class="btn btn-sm btn-outline-primary w-100 mt-2" aria-pressed="false" onclick="toggleScanList()">
                                <i class="bi bi-list-check"></i> <span id="scan-list-text">${t('Scan several')}</span>
                            </button>
                        ` : ''}
                    </div>

                    <div id="scanner-idle" class="text-center text-muted py-2 mb-2">
                        <i class="bi bi-upc-scan fs-1 d-block mb-1 opacity-25"></i>
                        <span class="small" id="scanner-idle-label">${t('Click Start to activate camera')}</span>
                        <div class="mt-2">
                            <button id="scanBtn" class="btn btn-sm btn-primary" type="button">
                                <i class="bi bi-camera me-1"></i> ${t('Start Camera')}
                            </button>
                        </div>
                    </div>

                    <div id="scanner-active" class="d-none mb-2">
                        <div id="scanner-viewport" class="scanner-viewport">
                            <video id="scanner-video" autoplay muted playsinline></video>
                        </div>
                        <div class="d-flex justify-content-between align-items-center mt-1">
                            <span class="text-muted small" id="scanner-hint">${t('Point the camera at the barcode')}</span>
                            <button id="scanStopBtn" class="btn btn-sm btn-danger" type="button">
                                <i class="bi bi-stop-circle me-1"></i> ${t('Stop')}
                            </button>
                        </div>
                    </div>

                    <div id="scanner-processing" class="d-none text-center py-3">
                        <div class="spinner-border spinner-border-sm text-primary me-2"></div>
                        <span class="small text-muted">${t('Reading barcode…')}</span>
                    </div>

                    <div id="scanner-error" class="d-none">
                        <p class="text-danger small mb-2" id="scanner-error-msg"></p>
                    </div>

                    <input type="file" id="capture-input" accept="image/*" capture="environment" class="d-none" />

                    <div id="scanner-action-alert" class="d-none alert py-2 px-3 mb-2" role="alert"></div>

                    <div id="scanner-result" class="d-none">
                        <div class="d-flex align-items-start justify-content-between mb-2">
                            <div>
                                <div><span id="item-name" class="fw-bold"></span> <span id="item-stock-badge" class="badge d-none"></span></div>
                                <div id="item-meta" class="small text-muted"></div>
                            </div>
                            <a id="item-edit-link" href="#" class="btn btn-sm btn-outline-secondary ms-2">
                                <i class="bi bi-pencil"></i>
                            </a>
                        </div>

                        <div id="scan-sds-section" class="d-none mb-2">
                            <div class="text-muted text-uppercase small fw-semibold mb-1">${t('Safety')}</div>
                            <div class="d-flex align-items-center gap-2 flex-wrap">
                                <span id="scan-sds-signal" class="badge d-none"></span>
                                <span id="scan-sds-pictograms" class="d-flex align-items-center gap-1"></span>
                            </div>
                        </div>

                        <div id="scan-warning" class="d-none alert alert-warning py-2 px-3 mb-2">
                            <i class="bi bi-exclamation-triangle-fill me-1"></i>
                            <span id="scan-warning-text"></span>
                        </div>

                        <div id="scan-maintenance-warning" class="d-none alert alert-warning py-2 px-3 mb-2">
                            <i class="bi bi-tools me-1"></i>
                            <span id="scan-maintenance-text"></span>
                        </div>

                        <!-- Compact 2-column layout mirroring the item view modal: image left, stats right -->
                        <div class="row g-2 mb-3 align-items-center">
                            <div id="item-image-container" class="col-auto d-none text-center">
                                <img id="item-image" src="" alt="${t('Product image')}" class="rounded border" style="max-width:84px;max-height:84px;object-fit:contain;background:var(--bs-tertiary-bg)">
                                <button type="button" class="more-info-btn mt-1" style="font-size:.7rem;padding:.15rem .4rem" onclick="showMetadataInfo()"><i class="bi bi-info-circle me-1"></i>${t('Details')}</button>
                            </div>
                            <div class="col">
                                <div id="item-stats"></div>
                            </div>
                        </div>

                        <div id="reusable-actions" class="d-none">
                            <div id="checkout-client" class="mb-2">
                                <label class="form-label small mb-1">${t('Client')}</label>
                                <div class="position-relative">
                                    <input id="checkout-client-input" type="text" class="form-control form-control-sm"
                                           placeholder="${t('Search by name…')}" autocomplete="off" />
                                    <input type="hidden" id="checkout-client-id" />
                                    <div id="checkout-client-dd" class="client-list d-none"></div>
                                    <div id="checkout-client-err" class="text-danger small d-none mt-1">${t('Please enter a name.')}</div>
                                </div>
                            </div>
                            <div class="row g-1 mb-2">
                                <div class="col-5"><input id="action-qty" type="number" class="form-control form-control-sm" value="1" min="1" /></div>
                                <div class="col-7"><input id="action-notes" type="text" class="form-control form-control-sm" placeholder="${t('Notes (optional)')}" /></div>
                            </div>
                            ${jobsOn ? html`
                                <input type="text" id="action-job" class="form-control form-control-sm mb-2" maxlength="50" placeholder="${t('Job number (optional)')}" aria-label="${t('Job number')}" autocomplete="off">
                            ` : ''}
                            <div class="d-grid gap-1">
                                <button id="btn-checkout" class="btn btn-sm btn-success" onclick="doCheckout()"><i class="bi bi-box-arrow-up-right me-1"></i> <span id="checkout-text" class="text-break">${t('Check Out')}</span></button>
                            </div>
                            <div id="active-checkouts" class="mt-3 d-none">
                                <div class="small fw-semibold mb-1">${t('Currently Out')}</div>
                                <div id="checkout-list"></div>
                            </div>
                        </div>

                        <div id="consumable-actions" class="d-none">
                            <h6 class="fw-semibold mb-2">${t('Adjust Stock')}</h6>
                            <div class="d-flex gap-2 align-items-center flex-wrap">
                                <div class="input-group stock-stepper" style="width:140px">
                                    <button id="btn-consume" class="btn btn-outline-danger" type="button" onclick="doConsume()" title="${t('Consume (use stock)')}"><i class="bi bi-dash-lg"></i></button>
                                    <input id="consume-qty" type="number" class="form-control text-center" value="1" min="1" />
                                    <button id="btn-restock" class="btn btn-outline-success" type="button" onclick="doRestock()" title="${t('Restock (add stock)')}"><i class="bi bi-plus-lg"></i></button>
                                </div>
                                <input id="consume-notes" type="text" class="form-control" style="max-width:180px" placeholder="${t('Notes (optional)')}" />
                                ${jobsOn ? html`
                                    <input type="text" id="consume-job" class="form-control" maxlength="50" placeholder="${t('Job number (optional)')}" aria-label="${t('Job number')}" autocomplete="off" style="max-width:180px">
                                ` : ''}
                            </div>
                            <div class="form-text">${THtml('Tap {0} to consume, {1} to add stock.', MINUS, PLUS)}</div>
                        </div>

                        <div id="scan-location" class="d-none"></div>

                        <div id="search-results-picker" class="d-none mt-2">
                            <div class="small fw-semibold mb-2 text-muted">${t('Multiple items found - select one:')}</div>
                            <div id="search-results-list"></div>
                            <button id="picker-add-item" class="btn btn-sm btn-outline-primary w-100 mt-1 d-none" onclick="showQuickAddForm()"><i class="bi bi-plus-lg me-1"></i> ${t('Add New Item Instead')}</button>
                        </div>

                        <div id="not-found" class="d-none text-center py-2">
                            <div class="text-muted small mb-2">${t('No item found.')}</div>
                            <button class="btn btn-sm btn-outline-primary mt-2" onclick="showQuickAddForm()"><i class="bi bi-plus-lg me-1"></i> ${t('Add Item')}</button>
                        </div>
                        <div id="scanner-lookup-matched" style="display:none"></div>
                        <input type="hidden" id="scanner-lookup-name" />
                        <input type="hidden" id="scanner-lookup-source" />

                        <div id="quick-add-form" class="d-none mt-2">
                            <div class="border rounded p-2 bg-body-secondary">
                                <div class="small fw-semibold mb-2">${t('New Item')}</div>
                                <div class="mb-2">
                                    <input id="qa-name" type="text" class="form-control form-control-sm" placeholder="${t('Item name (required)')}" />
                                    <div id="qa-name-error" class="text-danger small d-none mt-1">${t('Name is required.')}</div>
                                </div>
                                <div class="mb-2">
                                    <div class="d-flex gap-1">
                                        <input id="qa-sku" type="text" class="form-control form-control-sm" placeholder="${t('SKU (optional)')}" />
                                        ${lookupOn ? html`
                                            <button type="button" class="btn btn-sm btn-outline-secondary" onclick="lookupQaBarcode()" title="${t('Lookup barcode')}"><i class="bi bi-search"></i></button>
                                        ` : ''}
                                    </div>
                                </div>
                                <input type="hidden" id="qa-metadata-source" />
                                <input type="hidden" id="qa-metadata-matched" />
                                <input type="hidden" id="qa-metadata-id" />
                                <div class="row g-1 mb-1">
                                    <div class="col-6">
                                        <select id="qa-type" class="form-select form-select-sm">
                                            <option value="1">${t('Reusable')}</option>
                                            <option value="0">${t('Consumable')}</option>
                                        </select>
                                    </div>
                                    <div class="col-6">
                                        <input id="qa-qty" type="number" class="form-control form-control-sm" value="1" min="1" placeholder="${t('Qty')}" />
                                    </div>
                                </div>
                                <div class="mb-2">
                                    <input id="qa-location" type="text" class="form-control form-control-sm" placeholder="${t('Location (optional)')}" />
                                </div>
                                <button id="btn-quick-add" class="btn btn-sm btn-primary w-100" onclick="doQuickAdd()">
                                    <i class="bi bi-plus-lg me-1"></i> ${t('Add & Continue')}
                                </button>
                            </div>
                        </div>

                        <button class="btn btn-sm btn-outline-secondary mt-3 w-100" onclick="resetScanner()">
                            <i class="bi bi-arrow-left me-1"></i> ${t('Scan Another Item')}
                        </button>
                    </div>

                    ${canBookList ? html`
                        <!-- Scan several: filled by scan-list.js -->
                        <div id="scan-list" class="d-none">
                            <div id="scan-list-box" data-keep="${scanKeepKey(user.account)}"
                                 data-account="${user.account}" data-name="${user.name}"></div>
                        </div>
                    ` : ''}
                </div>
            </div>
        </div>
    </div>

    <!-- Metadata Info Modal -->
    <div class="modal fade" id="metadataInfoModal" tabindex="-1">
        <div class="modal-dialog modal-dialog-centered">
            <div class="modal-content overflow-hidden">
                <div class="modal-header border-0 pb-0">
                    <h5 class="modal-title"><i class="bi bi-box-seam me-2 text-primary"></i>${t('Product Details')}</h5>
                    <button type="button" class="btn-close" data-bs-dismiss="modal"></button>
                </div>
                <div class="modal-body">
                    <div class="metadata-hero text-center mb-3">
                        <i id="metadata-info-placeholder" class="bi bi-image metadata-hero-placeholder"></i>
                        <img id="metadata-info-image" src="" alt="${t('Product image')}" class="metadata-hero-img" style="display:none"
                             onload="this.style.display='block';var p=document.getElementById('metadata-info-placeholder');if(p)p.style.display='none';"
                             onerror="this.style.display='none';var p=document.getElementById('metadata-info-placeholder');if(p)p.style.display='block';">
                    </div>
                    <div class="row g-2 mb-2">
                        <div class="col-6">
                            <div class="metadata-field">
                                <div class="metadata-field-label"><i class="bi bi-tag me-1"></i>${t('Brand')}</div>
                                <div class="metadata-field-value" id="metadata-info-brand"></div>
                            </div>
                        </div>
                        <div class="col-6">
                            <div class="metadata-field">
                                <div class="metadata-field-label"><i class="bi bi-collection me-1"></i>${t('Category')}</div>
                                <div class="metadata-field-value" id="metadata-info-category"></div>
                            </div>
                        </div>
                        <div class="col-12">
                            <div class="metadata-field">
                                <div class="metadata-field-label"><i class="bi bi-card-text me-1"></i>${t('Description')}</div>
                                <div class="metadata-field-value" id="metadata-info-description" style="max-height:200px;overflow-y:auto"></div>
                            </div>
                        </div>
                    </div>
                </div>
                <div class="modal-footer border-0 pt-0">
                    <button type="button" class="btn btn-secondary btn-sm" data-bs-dismiss="modal">${t('Close')}</button>
                </div>
            </div>
        </div>
    </div>
`;
}
