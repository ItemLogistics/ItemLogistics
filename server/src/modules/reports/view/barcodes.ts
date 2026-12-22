// Reports > Barcode Sheet (#65 step 9), a 1:1 port of _BarcodeSheet.cshtml: a card for each item with an SKU or for
// each location; labels.js draws the codes and prints them as a list, as labels on A4 or on a label printer.
import type { Label } from '../data/labels.ts';
import type { PageContext } from '../../../pages/context.ts';
import { html, join, type Html } from '../../../pages/html.ts';
import { placeOptions } from './pagers.ts';

export interface BarcodeData {
    /** Labels of locations instead of items */
    readonly locations: boolean;
    readonly labels: readonly Label[];
    /** The items that have no SKU and so no label */
    readonly withoutSku: number;
}

const card = (ctx: PageContext, label: Label): Html => html`
        <div class="barcode-card"
             data-name="${label.name}"
             data-sku-val="${label.code}" data-location="${label.place ?? ''}" data-pick="${label.ticked ? '1' : ''}">
            <input type="checkbox" class="form-check-input barcode-tick no-print" aria-label="${label.name}" autocomplete="off" />
            <div class="barcode-name">${label.name}</div>${label.place === null || label.place === '' ? '' : html`
            <div class="barcode-location">${label.place}</div>`}
            <div class="barcode-picture"></div>
            <div class="barcode-missing small text-danger d-none">${ctx.texts.t('Does not fit')}</div>
            <div class="barcode-sku">${label.code}</div>
        </div>`;

function settings(ctx: PageContext): Html {
    const { t } = ctx.texts;
    return html`
    <div class="card card-body py-2 mb-3 no-print">
        <div class="d-flex gap-3 align-items-end flex-wrap">
            <div>
                <label class="form-label small mb-1" for="label-paper">${t('Print as')}</label>
                <select id="label-paper" class="form-select form-select-sm" autocomplete="off">
                    <option value="list">${t('List on A4')}</option>
                    <option value="a4">${t('Labels on A4')}</option>
                    <option value="printer">${t('Label printer')}</option>
                </select>
            </div>
            <div>
                <label class="form-label small mb-1" for="label-code">${t('Code')}</label>
                <select id="label-code" class="form-select form-select-sm" autocomplete="off">
                    <option value="barcode">${t('Barcode')}</option>
                    <option value="qr">${t('QR code')}</option>
                </select>
            </div>
            <div class="label-size d-none">
                <label class="form-label small mb-1" for="label-width">${t('Width (mm)')}</label>
                <input type="number" id="label-width" class="form-control form-control-sm" style="width:6.5rem" min="15" max="200" step="any" autocomplete="off" />
            </div>
            <div class="label-size d-none">
                <label class="form-label small mb-1" for="label-height">${t('Height (mm)')}</label>
                <input type="number" id="label-height" class="form-control form-control-sm" style="width:6.5rem" min="15" max="200" step="any" autocomplete="off" />
            </div>
        </div>
        <div class="text-danger small mt-1 d-none" id="label-size-error" role="alert"></div>
    </div>
    <div class="alert alert-warning py-2 d-none no-print" id="label-missing">
        <span id="label-missing-text"></span>
        <button type="button" class="btn btn-sm btn-outline-dark ms-2" id="label-use-qr">${t('Use QR codes')}</button>
    </div>`;
}

export function* barcodesTab(ctx: PageContext, { locations, labels, withoutSku }: BarcodeData): Generator<Html> {
    const { t, tn, THtml } = ctx.texts;
    yield html`
<div class="btn-group btn-group-sm mb-3 no-print" role="group" aria-label="${t('Labels for')}">
    <a href="/Reports?tab=barcodes" class="btn ${locations ? 'btn-outline-primary' : 'btn-primary'}"><i class="bi bi-box-seam me-1"></i>${t('Items')}</a>
    <a href="/Reports?tab=barcodes&show=locations" class="btn ${locations ? 'btn-primary' : 'btn-outline-primary'}"><i class="bi bi-geo-alt me-1"></i>${t('Locations')}</a>
</div>`;
    if (labels.length === 0) {
        yield html`
    <div class="alert alert-info">
        ${locations ? t('There are no locations yet.')
        : THtml('No items have SKUs assigned. <a href="/Inventory">Add SKUs to inventory items</a> to generate barcodes.')}
    </div>`;
        return;
    }
    const places = placeOptions(ctx, labels.map((label) => label.place));
    yield html`${settings(ctx)}
    <div class="d-flex gap-2 mb-3 align-items-center flex-wrap no-print">
        <input type="search" id="f-bc-q" aria-label="${t('Search')}" class="form-control form-control-sm" style="max-width:220px"
               placeholder="${locations ? t('Search by name…') : t('Search name or SKU...')}">${places.length === 0 ? '' : html`
        <select id="f-bc-location" aria-label="${t('Location')}" class="form-select form-select-sm" style="max-width:180px">
            <option value="">${t('All Locations')}</option>${join(places)}
        </select>`}
        <span class="small d-none" id="label-ticked">
            <span id="label-ticked-text"></span>
            <button type="button" class="btn btn-sm btn-link py-0" id="label-clear">${t('Clear selection')}</button>
        </span>
        <span class="text-muted small ms-auto" id="f-bc-count"></span>
    </div>${withoutSku === 0 ? '' : html`
    <p class="text-muted small no-print">${tn(withoutSku, '{0} item has no SKU and is not shown.', '{0} items have no SKU and are not shown.')}</p>`}
    <div id="barcode-grid" class="barcode-grid">`;
    yield* labels.values().map((label) => card(ctx, label));
    yield html`
    </div>
    <script src="/lib/jsbarcode/JsBarcode.all.min.js"></script>
    <script src="/lib/qrcode/qrcode.js"></script>
    <script src="${ctx.assets.asset('/js/labels.js')}"></script>`;
}
