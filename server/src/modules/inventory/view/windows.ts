// The other windows of the Inventory page for Admin and Manager: the import, the stored product data, the question before a delete.
// The import and the delete form have no address and no token: inventory-import.js and inventory-list.js send them.
// metadata-explorer.js fills the list of the stored product data.
import type { PageContext } from '../../../pages/context.ts';
import { html, type Html } from '../../../pages/html.ts';

/** ownNumbers: entries without a SKU can get the next number of a template. */
export const importWindow = ({ texts: { t, THtml } }: PageContext, ownNumbers: boolean): Html => html`
<div class="modal fade il-win" id="importModal" tabindex="-1" aria-labelledby="import-title">
    <div class="modal-dialog">
        <div class="modal-content">
            <div class="modal-header">
                <h2 class="modal-title" id="import-title">${t('Import from CSV')}</h2>
                <button type="button" class="btn-close" data-bs-dismiss="modal" aria-label="${t('Close')}"></button>
            </div>
            <form id="importForm">
                <div class="modal-body">
                    <div id="import-alert" class="alert d-none mb-3" role="alert"></div>
                    <p class="mb-3">
                        ${t('CSV columns (header row required):')}<br/>
                        <code>Type, Name, Quantity, MinimumQuantity, SKU, Location, Category, ExpiryDate, Description, ScanWarning, Tags, SerialNumbers</code><br/>
                        ${t('A comma or a semicolon separates the columns.')} ${t('German column names work too, and the message after the import names the columns that were not used.')} ${t('A semicolon separates several serial numbers.')}<br/>
                        ${THtml('Type must be <strong>Consumable</strong> or <strong>Reusable</strong>.')} ${t('Categories are created automatically if they don\'t exist.')}
                    </p>
                    <div class="il-f mb-3">
                        <label for="import-file">${t('CSV File')} <span class="text-danger">*</span></label>
                        <input type="file" name="csvFile" id="import-file" class="form-control" accept=".csv,text/csv" required />
                    </div>${ownNumbers ? html`
                    <div class="form-check">
                        <input class="form-check-input" type="checkbox" name="giveNumbers" value="true" id="import-give-numbers" />
                        <label class="form-check-label" for="import-give-numbers">${t('Give a number to entries without one')}</label>
                        <div class="form-text">${t('Items without a SKU get the next number of the template of their category.')}</div>
                    </div>` : ''}
                </div>
                <div class="modal-footer">
                    <button type="button" class="btn il-btn" data-bs-dismiss="modal">${t('Cancel')}</button>
                    <button type="submit" class="btn il-btn il-btn-go">${t('Import')}</button>
                </div>
            </form>
        </div>
    </div>
</div>`;

export const metadataWindow = ({ texts: { t, THtml } }: PageContext): Html => html`
<div class="modal fade il-win" id="metadataExplorerModal" tabindex="-1" aria-labelledby="md-explorer-title">
    <div class="modal-dialog modal-xl modal-dialog-scrollable">
        <div class="modal-content">
            <div class="modal-header">
                <h2 class="modal-title" id="md-explorer-title">${t('Product Metadata')}</h2>
                <div class="il-win-btns">
                    <button type="button" class="btn il-btn il-btn-sq" onclick="loadMetadataExplorer()" title="${t('Reload list')}" aria-label="${t('Reload list')}">
                        <i class="bi bi-arrow-clockwise"></i>
                    </button>
                    <button type="button" class="btn-close" data-bs-dismiss="modal" aria-label="${t('Close')}"></button>
                </div>
            </div>
            <div class="modal-body">
                <p class="text-muted">
                    ${t('Cached product info fetched from barcode lookups.')}
                    ${THtml('<strong>Refresh</strong> re-fetches from the source API; <strong>delete</strong> unlinks it from any items and removes it from storage.')}
                </p>
                <div id="md-explorer-loading" class="text-center py-5">
                    <div class="spinner-border text-primary" role="status"></div>
                </div>
                <div id="md-explorer-empty" class="text-center py-5 text-muted d-none">
                    <i class="bi bi-database display-6 d-block mb-2 opacity-50"></i>
                    ${t('No stored metadata yet.')} ${t('It is created automatically when you look up a barcode.')}
                </div>
                <div id="md-explorer-error" class="alert alert-danger d-none"></div>
                <div id="md-explorer-table-wrap" class="table-responsive d-none">
                    <table class="table table-hover align-middle mb-0">
                        <thead class="table-light">
                            <tr>
                                <th style="width:96px"></th>
                                <th style="width:48px"></th>
                                <th>${t('Barcode')}</th>
                                <th>${t('Source')}</th>
                                <th>${t('Name')}</th>
                                <th>${t('Brand')}</th>
                                <th>${t('Category')}</th>
                                <th>${t('Size')}</th>
                                <th>${t('Weight')}</th>
                                <th class="text-end">${t('Linked')}</th>
                                <th class="text-nowrap">${t('Fetched')}</th>
                            </tr>
                        </thead>
                        <tbody id="md-explorer-tbody"></tbody>
                    </table>
                </div>
            </div>
            <div class="modal-footer">
                <button type="button" class="btn il-btn" data-bs-dismiss="modal">${t('Close')}</button>
            </div>
        </div>
    </div>
</div>`;

export const deleteWindow = ({ texts: { t, THtml } }: PageContext): Html => html`
<div class="modal fade il-win" id="deleteModal" tabindex="-1" aria-labelledby="delete-title">
    <div class="modal-dialog">
        <div class="modal-content">
            <div class="modal-header">
                <h2 class="modal-title" id="delete-title">${t('Delete Item')}</h2>
                <button type="button" class="btn-close" data-bs-dismiss="modal" aria-label="${t('Close')}"></button>
            </div>
            <div class="modal-body">
                <div id="delete-alert" class="alert d-none mb-3" role="alert"></div>
                <p class="mb-0 text-break">${THtml('Delete {0}? This cannot be undone.', html`<strong id="deleteItemName"></strong>`)}</p>
            </div>
            <div class="modal-footer">
                <button type="button" class="btn il-btn" data-bs-dismiss="modal">${t('Cancel')}</button>
                <form id="deleteForm">
                    <input type="hidden" name="id" id="deleteItemId" />
                    <button type="submit" class="btn il-btn il-btn-risk"><i class="bi bi-trash"></i>${t('Delete')}</button>
                </form>
            </div>
        </div>
    </div>
</div>`;
