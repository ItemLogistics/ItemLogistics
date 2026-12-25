// The scan window and the product details window; scanner.js and its parts (scanner-*.js) fill them. "Scan several" is for the
// roles that may book a list (BOOK_LIST_ROLES in flags.ts); to refill, edit and add an item is for Admin and Manager, as on the
// server; the job number fields only while the jobs module is on, the online lookup button only while the lookup module is on.
import { html, type Html } from '../html.ts';
import type { PageContext } from '../context.ts';
import { scanKeepKey, type FrameFlags } from './flags.ts';

type T = PageContext['texts']['t'];

/** The code or the name to look for, and the switch to "Scan several". */
const search = (t: T, canBookList: boolean): Html => html`<div class="mb-3">
                        <div class="btn-group w-100 mb-2" role="group" aria-label="${t('Search')}">
                            <input type="radio" class="btn-check" name="modal-search-type" id="modal-search-sku" value="sku" checked>
                            <label class="btn il-btn" for="modal-search-sku"><i class="bi bi-upc"></i>${t('SKU / Barcode')}</label>
                            <input type="radio" class="btn-check" name="modal-search-type" id="modal-search-name" value="name">
                            <label class="btn il-btn" for="modal-search-name"><i class="bi bi-fonts"></i>${t('Name')}</label>
                        </div>
                        <div class="il-join">
                            <input type="text" id="modal-manual-sku" class="form-control" placeholder="${t('Type or scan…')}" aria-label="${t('Type or scan…')}" autocomplete="off" />
                            <button type="button" class="btn il-btn il-btn-sq" onclick="doManualSearch()" aria-label="${t('Search')}"><i class="bi bi-search"></i></button>
                        </div>
                        ${canBookList ? html`
                            <button type="button" id="scan-list-btn" class="btn il-btn w-100 mt-2" aria-pressed="false" onclick="toggleScanList()">
                                <i class="bi bi-list-check"></i><span id="scan-list-text">${t('Scan several')}</span>
                            </button>
                        ` : ''}
                    </div>`;

const camera = (t: T): Html => html`<div id="scanner-idle" class="text-center text-muted py-2 mb-2">
                        <span id="scanner-idle-label">${t('Click Start to activate camera')}</span>
                        <div class="mt-2">
                            <button id="scanBtn" class="btn il-btn il-btn-go" type="button">
                                <i class="bi bi-camera"></i>${t('Start Camera')}
                            </button>
                        </div>
                    </div>

                    <div id="scanner-active" class="d-none mb-2">
                        <div id="scanner-viewport" class="scanner-viewport">
                            <video id="scanner-video" autoplay muted playsinline></video>
                        </div>
                        <div class="d-flex justify-content-between align-items-center gap-2 mt-2">
                            <span class="text-muted small" id="scanner-hint">${t('Point the camera at the barcode')}</span>
                            <button id="scanStopBtn" class="btn il-btn il-btn-risk" type="button">
                                <i class="bi bi-stop-circle"></i>${t('Stop')}
                            </button>
                        </div>
                    </div>

                    <div id="scanner-processing" class="d-none text-center py-3">
                        <div class="spinner-border spinner-border-sm text-primary me-2"></div>
                        <span class="text-muted">${t('Reading barcode…')}</span>
                    </div>

                    <div id="scanner-error" class="d-none">
                        <p class="il-err mb-2" id="scanner-error-msg" role="alert"></p>
                    </div>

                    <input type="file" id="capture-input" accept="image/*" capture="environment" class="d-none" />`;

/** The item that was found: its picture and name, what to know before it is handed out, its numbers (scanner-item.js). */
const card = (t: T, canWrite: boolean): Html => html`<div class="il-scan-head">
                            <button type="button" id="item-image-container" class="il-item-pic d-none" onclick="showMetadataInfo()" aria-label="${t('Product Details')}">
                                <img id="item-image" src="" alt="">
                            </button>
                            <div class="flex-grow-1 text-break">
                                <h3 id="item-name"></h3>
                                <div id="item-meta" class="text-muted"></div>
                                <span id="item-stock-badge" class="il-st d-none"></span>
                            </div>${canWrite ? html`
                            <a id="item-edit-link" href="#" class="btn il-btn il-btn-sq" title="${t('Edit')}" aria-label="${t('Edit')}">
                                <i class="bi bi-pencil"></i>
                            </a>` : ''}
                        </div>

                        <div id="scan-sds-section" class="il-note d-none" role="group" aria-label="${t('Safety')}">
                            <span id="scan-sds-pictograms" class="d-flex align-items-center gap-1"></span>
                            <span id="scan-sds-signal" class="badge d-none"></span>
                        </div>

                        <div id="scan-warning" class="il-note d-none">
                            <i class="bi bi-exclamation-triangle-fill il-st-warn"></i>
                            <span id="scan-warning-text"></span>
                        </div>

                        <div id="scan-maintenance-warning" class="il-note d-none">
                            <i class="bi bi-tools"></i>
                            <span id="scan-maintenance-text"></span>
                        </div>

                        <dl id="item-stats" class="il-figs"></dl>`;

const jobField = (t: T, id: string): Html =>
    html`<div class="il-f"><label for="${id}">${t('Job number')}</label><input type="text" id="${id}" class="form-control" maxlength="50" placeholder="${t('Optional')}" autocomplete="off"></div>`;

const numberField = (t: T, id: string, jobsOn: boolean): Html =>
    html`<div class="il-f${jobsOn ? '' : ' il-full'}"><label for="${id}">${t('Qty')}</label><input id="${id}" type="number" class="form-control" value="1" min="1" /></div>`;

const notesField = (t: T, id: string): Html =>
    html`<div class="il-f il-full"><label for="${id}">${t('Notes')}</label><input id="${id}" type="text" class="form-control" placeholder="${t('Optional')}" /></div>`;

/** What is booked on the item (scanner-book.js): hand out and take back, or use and refill. For a Viewer scanner-item.js shows no form. */
const bookings = (t: T, jobsOn: boolean, canWrite: boolean): Html => html`<div id="reusable-actions" class="d-none">
                            <div class="il-book">
                                <div id="checkout-client" class="il-f il-full">
                                    <label for="checkout-client-input">${t('Client')}</label>
                                    <div class="position-relative">
                                        <input id="checkout-client-input" type="text" class="form-control"
                                               placeholder="${t('Search by name…')}" autocomplete="off" />
                                        <input type="hidden" id="checkout-client-id" />
                                        <div id="checkout-client-dd" class="client-list d-none"></div>
                                    </div>
                                    <div id="checkout-client-err" class="il-err d-none" role="alert">${t('Please enter a name.')}</div>
                                </div>
                                ${numberField(t, 'action-qty', jobsOn)}
                                ${jobsOn ? jobField(t, 'action-job') : ''}
                                ${notesField(t, 'action-notes')}
                                <button type="button" id="btn-checkout" class="btn il-btn il-btn-go il-full" onclick="doCheckout()"><i class="bi bi-box-arrow-up-right"></i><span id="checkout-text" class="text-break">${t('Check Out')}</span></button>
                            </div>
                            <div id="active-checkouts" class="mt-4 d-none">
                                <h4>${t('Active Checkouts')}</h4>
                                <div id="checkout-list"></div>
                            </div>
                        </div>

                        <div id="consumable-actions" class="d-none">
                            <div class="il-book">
                                ${numberField(t, 'consume-qty', jobsOn)}
                                ${jobsOn ? jobField(t, 'consume-job') : ''}
                                ${notesField(t, 'consume-notes')}
                                <button type="button" id="btn-consume" class="btn il-btn il-btn-go${canWrite ? '' : ' il-full'}" onclick="doConsume()"><i class="bi bi-dash-lg"></i>${t('Consume stock')}</button>${canWrite ? html`
                                <button type="button" id="btn-restock" class="btn il-btn" onclick="doRestock()"><i class="bi bi-plus-lg"></i>${t('Refill')}</button>` : ''}
                            </div>
                        </div>`;

/** Nothing or more than one was found, and for those who may add one the short form for a new item (scanner-add.js). */
const others = (t: T, lookupOn: boolean, canWrite: boolean): Html => html`<div id="search-results-picker" class="d-none">
                            <h4>${t('Multiple items found - select one:')}</h4>
                            <div id="search-results-list" class="il-picks"></div>${canWrite ? html`
                            <button type="button" id="picker-add-item" class="btn il-btn w-100 mt-2 d-none" onclick="showQuickAddForm()"><i class="bi bi-plus-lg"></i>${t('Add New Item Instead')}</button>` : ''}
                        </div>

                        <div id="not-found" class="d-none text-center py-2">
                            <p class="text-muted mb-2">${t('No item found.')}</p>${canWrite ? html`
                            <button type="button" class="btn il-btn" onclick="showQuickAddForm()"><i class="bi bi-plus-lg"></i>${t('Add Item')}</button>` : ''}
                        </div>${canWrite ? html`
                        <div id="scanner-lookup-matched" style="display:none"></div>
                        <input type="hidden" id="scanner-lookup-name" />
                        <input type="hidden" id="scanner-lookup-source" />

                        <div id="quick-add-form" class="d-none">
                            <h4>${t('New Item')}</h4>
                            <div class="il-book">
                                <div class="il-f il-full">
                                    <label for="qa-name">${t('Name')} <span class="text-danger">*</span></label>
                                    <input id="qa-name" type="text" class="form-control" autocomplete="off" />
                                    <div id="qa-name-error" class="il-err d-none" role="alert">${t('Name is required.')}</div>
                                </div>
                                <div class="il-f il-full">
                                    <label for="qa-sku">${t('SKU / Barcode')}</label>
                                    <div class="il-join">
                                        <input id="qa-sku" type="text" class="form-control" placeholder="${t('Optional')}" autocomplete="off" />
                                        ${lookupOn ? html`
                                            <button type="button" class="btn il-btn il-btn-sq" onclick="lookupQaBarcode()" title="${t('Lookup barcode')}" aria-label="${t('Lookup barcode')}"><i class="bi bi-search"></i></button>
                                        ` : ''}
                                    </div>
                                </div>
                                <input type="hidden" id="qa-metadata-source" />
                                <input type="hidden" id="qa-metadata-matched" />
                                <input type="hidden" id="qa-metadata-id" />
                                <div class="il-f">
                                    <label for="qa-type">${t('Item Type')}</label>
                                    <select id="qa-type" class="form-select">
                                        <option value="1">${t('Reusable')}</option>
                                        <option value="0">${t('Consumable')}</option>
                                    </select>
                                </div>
                                <div class="il-f">
                                    <label for="qa-qty">${t('Qty')}</label>
                                    <input id="qa-qty" type="number" class="form-control" value="1" min="1" />
                                </div>
                                <div class="il-f il-full">
                                    <label for="qa-location">${t('Location')}</label>
                                    <input id="qa-location" type="text" class="form-control" placeholder="${t('Optional')}" autocomplete="off" />
                                </div>
                                <button type="button" id="btn-quick-add" class="btn il-btn il-btn-go il-full" onclick="doQuickAdd()">
                                    <i class="bi bi-plus-lg"></i>${t('Add & Continue')}
                                </button>
                            </div>
                        </div>` : ''}`;

/** The picture and what the lookup knows about a product, opened from the item window and the scan window. */
const productWindow = (t: T): Html => html`
    <div class="modal fade il-win" id="metadataInfoModal" tabindex="-1" aria-labelledby="metadata-info-title">
        <div class="modal-dialog modal-dialog-centered">
            <div class="modal-content">
                <div class="modal-header">
                    <h2 class="modal-title" id="metadata-info-title">${t('Product Details')}</h2>
                    <button type="button" class="btn-close" data-bs-dismiss="modal" aria-label="${t('Close')}"></button>
                </div>
                <div class="modal-body">
                    <div class="il-pic">
                        <i id="metadata-info-placeholder" class="bi bi-image"></i>
                        <img id="metadata-info-image" src="" alt="${t('Product image')}" style="display:none"
                             onload="this.style.display='block';var p=document.getElementById('metadata-info-placeholder');if(p)p.style.display='none';"
                             onerror="this.style.display='none';var p=document.getElementById('metadata-info-placeholder');if(p)p.style.display='block';">
                    </div>
                    <dl class="il-kv">
                        <dt>${t('Brand')}</dt><dd id="metadata-info-brand"></dd>
                        <dt>${t('Category')}</dt><dd id="metadata-info-category"></dd>
                        <dt>${t('Description')}</dt><dd id="metadata-info-description"></dd>
                    </dl>
                </div>
                <div class="modal-footer">
                    <button type="button" class="btn il-btn" data-bs-dismiss="modal">${t('Close')}</button>
                </div>
            </div>
        </div>
    </div>
`;

export function scanModals(ctx: PageContext, { canWrite, canBookList, jobsOn, lookupOn }: FrameFlags): Html {
    const { t } = ctx.texts;
    const user = ctx.shell.user!;
    return html`
    <!-- Global scanner modal -->
    <div class="modal fade il-win il-win-full il-scan" id="scannerModal" tabindex="-1" data-bs-backdrop="static" aria-labelledby="scanner-title">
        <div class="modal-dialog modal-dialog-scrollable">
            <div class="modal-content">
                <div class="modal-header">
                    <h2 class="modal-title" id="scanner-title">${t('Scan Item')}</h2>
                    <button type="button" class="btn-close" data-bs-dismiss="modal" onclick="closeModal()" aria-label="${t('Close')}"></button>
                </div>
                <div class="modal-body">
                    <div id="scan-for" class="mb-2"></div>
                    ${search(t, canBookList)}

                    ${camera(t)}

                    <div id="scanner-action-alert" class="d-none alert py-2 px-3 mb-2" role="alert"></div>

                    <div id="scanner-result" class="d-none">
                        ${card(t, canWrite)}

                        ${bookings(t, jobsOn, canWrite)}

                        <div id="scan-location" class="d-none"></div>

                        ${others(t, lookupOn, canWrite)}

                        <button type="button" class="btn il-btn il-btn-quiet mt-3 w-100" onclick="resetScanner()">
                            <i class="bi bi-arrow-left"></i>${t('Scan Another Item')}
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
${productWindow(t)}`;
}
