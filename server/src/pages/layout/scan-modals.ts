// The scan window and the product details window; scanner.js and its parts (scanner-*.js) fill them. "Scan several" is for the
// roles that may book a list (BOOK_LIST_ROLES in flags.ts); to refill, edit and add an item is for Admin and Manager, as on the
// server; the job number fields only while the jobs module is on, the online lookup button only while the lookup module is on.
import { attrs, html, join, type Html } from '../html.ts';
import type { PageContext } from '../context.ts';
import { cameraView, kept, photo, slot, slotInline } from '../parts.ts';
import { windowHead } from '../sheet.ts';
import { leave, popup, popupBody, popupFoot } from '../window.ts';
import { scanKeepKey, type FrameFlags } from './flags.ts';
import { hazardSigns, signalWord } from './item-parts.ts';
import { serviceField } from './service-field.ts';
import { cardBack, scanViewPicker } from '../../modules/scan-views/view.ts';

type T = PageContext['texts']['t'];

/** Whether the code or the name is looked for. */
const searchBy = (what: 'sku' | 'name', icon: string, text: string): Html =>
    html`<input${attrs({ type: 'radio', class: 'btn-check', name: 'modal-search-type', id: `modal-search-${what}`, value: what, checked: what === 'sku' })}>
                            <label class="btn il-btn" for="modal-search-${what}"><i class="bi ${icon}"></i>${text}</label>`;

/** What to look for, and the switch to "Scan several". */
const search = (t: T, canBookList: boolean): Html => html`<div class="mb-3">
                        <div class="btn-group w-100 mb-2" role="group" aria-label="${t('Search')}">
                            ${searchBy('sku', 'bi-upc', t('SKU / Barcode'))} ${searchBy('name', 'bi-fonts', t('Name'))}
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

/** One part is shown at a time (scanner.js): the button that starts the camera, its picture, the wait for a photo, what went wrong. */
const camera = (t: T): Html => html`<div id="scanner-idle" class="text-center text-muted py-2 mb-2">
                        <span id="scanner-idle-label">${t('Click Start to activate camera')}</span>
                        <div class="mt-2"><button id="scanBtn" class="btn il-btn il-btn-go" type="button"><i class="bi bi-camera"></i>${t('Start Camera')}</button></div>
                    </div>
                    <div class="d-none mb-2" id="scanner-active">${cameraView('scanner')}
                        <div class="d-flex justify-content-between align-items-center gap-2 mt-2">
                            <span class="text-muted small" id="scanner-hint">${t('Point the camera at the barcode')}</span>
                            <button id="scanStopBtn" class="btn il-btn il-btn-risk" type="button"><i class="bi bi-stop-circle"></i>${t('Stop')}</button>
                        </div>
                    </div>
                    <div class="d-none text-center py-3" id="scanner-processing"><div class="spinner-border spinner-border-sm text-primary me-2"></div>
                        <span class="text-muted">${t('Reading barcode…')}</span></div>
                    <div id="scanner-error" class="d-none"><p class="il-err mb-2" id="scanner-error-msg" role="alert"></p></div>
                    ${photo('capture-input')}`;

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
                            ${hazardSigns('scan')} ${signalWord('scan')}
                        </div>

                        <div id="scan-warning" class="il-note d-none">
                            <i class="bi bi-exclamation-triangle-fill il-st-warn"></i>
                            ${slotInline('scan-warning-text')}
                        </div>

                        <div id="scan-maintenance-warning" class="il-note d-none">
                            <i class="bi bi-tools"></i>
                            ${slotInline('scan-maintenance-text')}
                        </div>

                        <dl id="item-stats" class="il-figs"></dl>`;

const jobField = (t: T, id: string): Html =>
    html`<div class="il-f"><label for="${id}">${t('Job number')}</label><input type="text" id="${id}" class="form-control" maxlength="50" placeholder="${t('Optional')}" autocomplete="off"></div>`;

const numberField = (t: T, id: string, jobsOn: boolean): Html =>
    html`<div class="il-f${jobsOn ? '' : ' il-full'}"><label for="${id}">${t('Qty')}</label><input id="${id}" type="number" class="form-control" value="1" min="1" /></div>`;

const notesField = (t: T, id: string): Html =>
    html`<div class="il-f il-full"><label for="${id}">${t('Notes')}</label><input id="${id}" type="text" class="form-control" placeholder="${t('Optional')}" /></div>`;

/** What is booked on the item (scanner-book.js): hand out and take back, or use and refill. For a Viewer scanner-item.js shows no form. */
const bookings = (ctx: PageContext, jobsOn: boolean, canWrite: boolean, { t } = ctx.texts): Html => html`<div id="reusable-actions" class="d-none">
                            <div class="il-book">
                                <div id="checkout-client" class="il-f il-full">
                                    <label for="checkout-client-input">${t('Client')}</label>
                                    <div class="position-relative">
                                        <input id="checkout-client-input" type="text" class="form-control"
                                               placeholder="${t('Search by name…')}" autocomplete="off" />
                                        ${kept('checkout-client-id')}
                                        <div id="checkout-client-dd" class="client-list d-none"></div>
                                    </div>
                                    <div id="checkout-client-err" class="il-err d-none" role="alert">${t('Please enter a name.')}</div>
                                </div>${serviceField(ctx, 'checkout-service', { box: 'il-f il-full', select: 'form-select' })}
                                ${numberField(t, 'action-qty', jobsOn)}
                                ${jobsOn ? jobField(t, 'action-job') : ''}
                                ${notesField(t, 'action-notes')}
                                <button type="button" id="btn-checkout" class="btn il-btn il-btn-go il-full" onclick="doCheckout()"><i class="bi bi-box-arrow-up-right"></i><span id="checkout-text" class="text-break">${t('Check Out')}</span></button>
                            </div>
                            <div id="active-checkouts" class="mt-4 d-none">
                                <h4>${t('Active Checkouts')}</h4>${slot('checkout-list')}
                            </div>
                        </div>

                        <div class="d-none" id="consumable-actions"><div class="il-book">
                                ${numberField(t, 'consume-qty', jobsOn)}
                                ${jobsOn ? jobField(t, 'consume-job') : ''}
                                ${notesField(t, 'consume-notes')}
                                <button type="button" id="btn-consume" class="btn il-btn il-btn-go${canWrite ? '' : ' il-full'}" onclick="doConsume()"><i class="bi bi-dash-lg"></i>${t('Consume stock')}</button>${canWrite ? html`
                                <button type="button" id="btn-restock" class="btn il-btn" onclick="doRestock()"><i class="bi bi-plus-lg"></i>${t('Refill')}</button>` : ''}
                        </div></div>`;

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
                        ${slot('scanner-lookup-matched', undefined, { style: 'display:none' })}${kept('scanner-lookup-name')}${kept('scanner-lookup-source')}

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
                                ${join(['source', 'matched', 'id'].map((what) => kept(`qa-metadata-${what}`)))}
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

/**
 * The picture and what the lookup knows about a product, opened from the item window and the scan window (scanner-item.js). The icon
 * stands in the place of the picture until that is loaded, and when it cannot be.
 */
const productWindow = (ctx: PageContext): Html => {
    const { t } = ctx.texts;
    const fact = (name: string, id: string): Html => html`<dt>${name}</dt><dd id="metadata-info-${id}"></dd>`;
    return popup({ id: 'metadataInfoModal', name: 'metadata-info-title', stands: 'centered' }, html`${windowHead(ctx.texts, 'metadata-info-title', t('Product Details'))}${popupBody(html`
            <div class="il-pic"><i id="metadata-info-placeholder" class="bi bi-image"></i>
                <img id="metadata-info-image" alt="${t('Product image')}" hidden></div>
            <dl class="il-kv">${fact(t('Brand'), 'brand')}${fact(t('Category'), 'category')}${fact(t('Description'), 'description')}</dl>`)}${popupFoot(leave(t('Close')))}`);
};

/** closeModal() stops the camera as well. */
const scanHead = (t: T): Html => html`<div class="modal-header"><h2 class="modal-title" id="scanner-title">${t('Scan Item')}</h2>
            <button type="button" class="btn-close" data-bs-dismiss="modal" onclick="closeModal()" aria-label="${t('Close')}"></button></div>`;

/** The place of "Scan several", which scan-list.js fills, and what it keeps its list under. */
const several = ({ account, name }: { readonly account: string; readonly name: string }): Html =>
    html`<div id="scan-list" class="d-none"><div id="scan-list-box" data-keep="${scanKeepKey(account)}" data-account="${account}" data-name="${name}"></div></div>`;

export function scanModals(ctx: PageContext, { canWrite, canBookList, jobsOn, lookupOn }: FrameFlags): Html {
    const { t } = ctx.texts;
    return html`${popup({ id: 'scannerModal', name: 'scanner-title', look: 'il-win il-win-full il-scan', stands: 'scrollable', more: { 'data-bs-backdrop': 'static' } }, html`${scanHead(t)}${popupBody(html`
                    ${canBookList ? scanViewPicker(ctx) : ''}${slot('scan-for', 'mb-2')}
                    ${search(t, canBookList)}
                    ${camera(t)}
                    ${slot('scanner-action-alert', 'd-none alert py-2 px-3 mb-2', { role: 'alert' })}${canBookList ? cardBack(ctx, 'btn il-btn w-100 mb-3') : ''}
                    <div class="d-none" id="scanner-result">
                        ${card(t, canWrite)}
                        ${bookings(ctx, jobsOn, canWrite)}
                        ${slot('scan-location', 'd-none')}
                        ${others(t, lookupOn, canWrite)}
                        <button type="button" class="btn il-btn il-btn-quiet mt-3 w-100" onclick="resetScanner()"><i class="bi bi-arrow-left"></i>${t('Scan Another Item')}</button>
                    </div>
                    ${canBookList ? several(ctx.shell.user!) : ''}
                `)}`)}
${productWindow(ctx)}`;
}
