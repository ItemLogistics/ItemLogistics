// Reports > Barcode Sheet (#65 step 9), a 1:1 port of _BarcodeSheet.cshtml: a card for each item with an SKU or for
// each location; labels.js draws the codes and prints them as a list, as labels on A4 or on a label printer. Since #14 also
// the shared label sizes (modules/labels): a select and a line of buttons once there are any, and for Admin and Manager
// the window that edits them (label-sizes.js).
import type { Label, SheetSizes } from '../data/labels.ts';
import type { PageContext } from '../../../pages/context.ts';
import { attrs, html, join, jsonData, type Html } from '../../../pages/html.ts';
import { placeOptions } from './pagers.ts';

export interface BarcodeData {
    /** Labels of locations instead of items */
    readonly locations: boolean;
    readonly labels: readonly Label[];
    /** The items that have no SKU and so no label */
    readonly withoutSku: number;
    readonly shared: SheetSizes;
}

const card = (ctx: PageContext, label: Label): Html => html`
        <div class="barcode-card"
             data-name="${label.name}"
             data-sku-val="${label.code}" data-location="${label.place ?? ''}" data-pick="${label.ticked ? '1' : ''}"${attrs({ 'data-size': label.size })}>
            <input type="checkbox" class="form-check-input barcode-tick no-print" aria-label="${label.name}" autocomplete="off" />
            <div class="barcode-name">${label.name}</div>${label.place === null || label.place === '' ? '' : html`
            <div class="barcode-location">${label.place}</div>`}
            <div class="barcode-picture"></div>
            <div class="barcode-missing small text-danger d-none">${ctx.texts.t('Does not fit')}</div>
            <div class="barcode-sku">${label.code}</div>
        </div>`;

/** The select of the shared sizes; its numbers for the script have a dot, those a person reads are of the language. */
function sizeSelect(ctx: PageContext, { sizes: { sizes } }: SheetSizes): Html {
    const { t } = ctx.texts;
    const mm = new Intl.NumberFormat(ctx.lang, { maximumFractionDigits: 1 });
    const options = sizes.map(({ name, width, height }) => html`
                    <option value="${name}" data-width="${width}" data-height="${height}">${name} (${mm.format(width)} × ${mm.format(height)} mm)</option>`);
    return html`
            <div class="label-size d-none">
                <label for="label-format">${t('Label size')}</label>
                <select id="label-format" class="form-select" autocomplete="off">
                    <option value="">${t('Own size')}</option>${join(options)}
                </select>
            </div>`;
}

function settings(ctx: PageContext, shared: SheetSizes): Html {
    const { t } = ctx.texts;
    return html`
        <div class="il-rep-form">
            <div>
                <label for="label-paper">${t('Print as')}</label>
                <select id="label-paper" class="form-select" autocomplete="off">
                    <option value="list">${t('List on A4')}</option>
                    <option value="a4">${t('Labels on A4')}</option>
                    <option value="printer">${t('Label printer')}</option>
                </select>
            </div>
            <div>
                <label for="label-code">${t('Code')}</label>
                <select id="label-code" class="form-select" autocomplete="off">
                    <option value="barcode">${t('Barcode')}</option>
                    <option value="qr">${t('QR code')}</option>
                </select>
            </div>${shared.sizes.sizes.length === 0 ? '' : sizeSelect(ctx, shared)}
            <div class="label-size d-none">
                <label for="label-width">${t('Width (mm)')}</label>
                <input type="number" id="label-width" class="form-control" style="width:6.5rem" min="15" max="200" step="any" autocomplete="off" />
            </div>
            <div class="label-size d-none">
                <label for="label-height">${t('Height (mm)')}</label>
                <input type="number" id="label-height" class="form-control" style="width:6.5rem" min="15" max="200" step="any" autocomplete="off" />
            </div>${shared.categoryList === null ? '' : html`
            <div class="label-size d-none">
                <button type="button" id="label-sizes-edit" class="btn il-btn">${t('Edit label sizes')}</button>
            </div>`}
        </div>
        <div class="il-bad il-rep-wrong d-none" id="label-size-error" role="alert"></div>`;
}

export function* barcodesTab(ctx: PageContext, { locations, labels, withoutSku, shared }: BarcodeData): Generator<Html> {
    const { t, tn, THtml } = ctx.texts;
    yield html`
<div class="il-chips no-print" role="group" aria-label="${t('Labels for')}">
    <a href="/Reports?tab=barcodes" class="il-chip"${attrs({ 'aria-current': locations ? null : 'true' })}><i class="bi bi-box-seam" aria-hidden="true"></i>${t('Items')}</a>
    <a href="/Reports?tab=barcodes&show=locations" class="il-chip"${attrs({ 'aria-current': locations ? 'true' : null })}><i class="bi bi-geo-alt" aria-hidden="true"></i>${t('Locations')}</a>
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
    // labels.js fills #label-groups and shows it by taking d-none away
    yield html`
    <div class="il-sheet mb-3 no-print">${settings(ctx, shared)}
        <div class="il-rep-bar">
            <input type="search" id="f-bc-q" aria-label="${t('Search')}" class="form-control" placeholder="${locations ? t('Search by name…') : t('Search name or SKU...')}">${places.length === 0 ? '' : html`
            <select id="f-bc-location" aria-label="${t('Location')}" class="form-select">
                <option value="">${t('All Locations')}</option>${join(places)}
            </select>`}
            <div class="d-none" id="label-ticked">
                <span id="label-ticked-text"></span>
                <button type="button" class="btn btn-link" id="label-clear">${t('Clear selection')}</button>
            </div>
            <span id="f-bc-count"></span>
        </div>
    </div>
    <div class="il-note align-items-center mb-3 d-none no-print" id="label-missing">
        <i class="bi bi-exclamation-triangle il-warn" aria-hidden="true"></i>
        <span id="label-missing-text"></span>
        <button type="button" class="btn il-btn" id="label-use-qr">${t('Use QR codes')}</button>
    </div>${labels.some((label) => label.size !== null) ? html`
    <div id="label-groups" class="d-none d-flex gap-2 mb-3 align-items-center flex-wrap no-print"></div>` : ''}${withoutSku === 0 ? '' : html`
    <p class="text-muted small no-print">${tn(withoutSku, '{0} item has no SKU and is not shown.', '{0} items have no SKU and are not shown.')}</p>`}
    <div id="barcode-grid" class="barcode-grid">`;
    yield* labels.values().map((label) => card(ctx, label));
    yield html`
    </div>
    <script src="/lib/jsbarcode/JsBarcode.all.min.js"></script>
    <script src="/lib/qrcode/qrcode.js"></script>
    <script src="${ctx.assets.asset('/js/labels.js')}"></script>`;
    const { sizes: { sizes, locations: ofLocations, uncategorized, categories }, rev, categoryList } = shared;
    if (categoryList !== null) yield html`
    ${jsonData('label-sizes', {
        rev, sizes: sizes.map(({ name, width, height }) => ({ name, width, height })), locations: ofLocations, uncategorized, categories,
        categoryList: categoryList.map(({ id, name }) => ({ id, name })),
    })}
    <script src="${ctx.assets.asset('/js/label-sizes.js')}"></script>`;
}
