// The tab "Vendors" of the Settings page (#65 step 11): the empty table and the two windows,
// which js/settings-vendors.js fills and saves through /api/vendors (modules/maintenance). It is there while the
// maintenance module is on (modules/settings/tabs.ts) and has no handler of its own.
import { html, type Html } from '../../../pages/html.ts';
import { tabHead, windowHead } from '../../../pages/sheet.ts';
import type { PageTexts } from '../../../pages/texts.ts';
import type { TabContent } from '../../settings/types.ts';

const editWindow = (texts: PageTexts): Html => {
    const { t } = texts;
    return html`
    <div class="modal fade il-win" id="vendorEditModal" tabindex="-1" aria-labelledby="vendor-edit-title">
        <div class="modal-dialog">
            <div class="modal-content">${windowHead(texts, 'vendor-edit-title', t('Vendor'))}
                <div class="modal-body">
                    <div id="vendor-edit-alert" class="d-none alert" role="alert"></div>
                    <div class="il-form">
                        <label for="vendor-name">${t('Name')} <span class="text-danger">*</span></label>
                        <div>
                            <input id="vendor-name" type="text" class="form-control" aria-describedby="vendor-name-err" />
                            <div id="vendor-name-err" class="text-danger small d-none mt-1">${t('Required.')}</div>
                        </div>
                        <label for="vendor-phone">${t('Phone')}</label>
                        <input id="vendor-phone" type="tel" class="form-control" />
                        <label for="vendor-email">${t('Email')}</label>
                        <input id="vendor-email" type="email" class="form-control" />
                        <label for="vendor-address">${t('Address')}</label>
                        <input id="vendor-address" type="text" class="form-control" />
                        <label for="vendor-notes">${t('Notes')}</label>
                        <textarea id="vendor-notes" class="form-control" rows="3"></textarea>
                    </div>
                </div>
                <div class="modal-footer">
                    <button type="button" class="btn il-btn" data-bs-dismiss="modal">${t('Cancel')}</button>
                    <button type="button" class="btn il-btn il-btn-go" id="vendor-save-btn" onclick="saveVendor()">${t('Save')}</button>
                </div>
            </div>
        </div>
    </div>`;
};

const deleteWindow = (texts: PageTexts): Html => {
    const { t, THtml } = texts;
    return html`
    <div class="modal fade il-win" id="vendorDeleteModal" tabindex="-1" aria-labelledby="vendor-delete-title">
        <div class="modal-dialog">
            <div class="modal-content">${windowHead(texts, 'vendor-delete-title', t('Delete Vendor'))}
                <div class="modal-body">${THtml('Delete <strong id="vendor-delete-name"></strong>?')} ${t('This cannot be undone.')}</div>
                <div class="modal-footer">
                    <button type="button" class="btn il-btn" data-bs-dismiss="modal">${t('Cancel')}</button>
                    <button type="button" class="btn il-btn il-btn-risk" onclick="deleteVendor()">${t('Delete')}</button>
                </div>
            </div>
        </div>
    </div>`;
};

export const vendorsTab: TabContent = {
    scripts: ['/js/settings-vendors.js'],
    body: ({ ctx: { texts } }) => {
        const { t } = texts;
        return html`${tabHead(t('Maintenance Vendors'), html`<button type="button" class="btn il-btn il-btn-go" onclick="openVendorEdit(null)"><i class="bi bi-plus-lg" aria-hidden="true"></i>${t('Add Vendor')}</button>`)}
    <p class="il-set-say">${t('Organizations that service items sent out for maintenance.')}</p>
    <div class="il-sheet il-set-sheet">
        <div class="il-inv-order">
            <input type="search" id="vendor-search" class="form-control" aria-label="${t('Search vendors…')}"
                   placeholder="${t('Search vendors…')}" oninput="filterVendorRows(this.value)" />
        </div>
        <div class="table-responsive">
            <table class="table">
                <thead>
                    <tr>
                        <th>${t('Name')}</th>
                        <th class="d-none d-md-table-cell">${t('Phone')}</th>
                        <th class="d-none d-lg-table-cell">${t('Email')}</th>
                        <th></th>
                    </tr>
                </thead>
                <tbody id="vendors-tbody">
                    <tr><td colspan="4" class="text-center py-4"><span class="spinner-border spinner-border-sm"></span></td></tr>
                </tbody>
            </table>
        </div>
    </div>
${editWindow(texts)}
${deleteWindow(texts)}`;
    },
};
