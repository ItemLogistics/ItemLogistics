// The tab "Vendors" of the Settings page (#65 step 11), a 1:1 port of its part of Index.cshtml: the empty table and the two windows,
// which wwwroot/js/settings-vendors.js fills and saves through /api/vendors (modules/maintenance). It is there while the
// maintenance module is on (modules/settings/tabs.ts) and has no handler of its own.
import { html, type Html } from '../../../pages/html.ts';
import type { PageTexts } from '../../../pages/texts.ts';
import type { TabContent } from '../../settings/types.ts';

const editWindow = ({ t }: PageTexts): Html => html`
    <div class="modal fade" id="vendorEditModal" tabindex="-1">
        <div class="modal-dialog">
            <div class="modal-content">
                <div class="modal-header py-2">
                    <h5 class="modal-title fs-6" id="vendor-edit-title">${t('Vendor')}</h5>
                    <button type="button" class="btn-close" data-bs-dismiss="modal"></button>
                </div>
                <div class="modal-body">
                    <div id="vendor-edit-alert" class="d-none alert py-2 px-3 mb-3"></div>
                    <div class="row g-2">
                        <div class="col-12">
                            <label class="form-label small mb-1">${t('Name')} <span class="text-danger">*</span></label>
                            <input id="vendor-name" type="text" class="form-control form-control-sm" />
                            <div id="vendor-name-err" class="text-danger small d-none mt-1">${t('Required.')}</div>
                        </div>
                        <div class="col-6">
                            <label class="form-label small mb-1">${t('Phone')}</label>
                            <input id="vendor-phone" type="tel" class="form-control form-control-sm" />
                        </div>
                        <div class="col-6">
                            <label class="form-label small mb-1">${t('Email')}</label>
                            <input id="vendor-email" type="email" class="form-control form-control-sm" />
                        </div>
                        <div class="col-12">
                            <label class="form-label small mb-1">${t('Address')}</label>
                            <input id="vendor-address" type="text" class="form-control form-control-sm" />
                        </div>
                        <div class="col-12">
                            <label class="form-label small mb-1">${t('Notes')}</label>
                            <textarea id="vendor-notes" class="form-control form-control-sm" rows="3"></textarea>
                        </div>
                    </div>
                </div>
                <div class="modal-footer py-2">
                    <button class="btn btn-sm btn-primary" id="vendor-save-btn" onclick="saveVendor()"><i class="bi bi-floppy me-1"></i>${t('Save')}</button>
                    <button class="btn btn-sm btn-secondary" data-bs-dismiss="modal">${t('Cancel')}</button>
                </div>
            </div>
        </div>
    </div>`;

const deleteWindow = ({ t, THtml }: PageTexts): Html => html`
    <div class="modal fade" id="vendorDeleteModal" tabindex="-1">
        <div class="modal-dialog modal-sm">
            <div class="modal-content">
                <div class="modal-header py-2">
                    <h5 class="modal-title fs-6">${t('Delete Vendor')}</h5>
                    <button type="button" class="btn-close" data-bs-dismiss="modal"></button>
                </div>
                <div class="modal-body small">${THtml('Delete <strong id="vendor-delete-name"></strong>?')} ${t('This cannot be undone.')}</div>
                <div class="modal-footer py-2">
                    <button class="btn btn-sm btn-danger" onclick="deleteVendor()">${t('Delete')}</button>
                    <button class="btn btn-sm btn-secondary" data-bs-dismiss="modal">${t('Cancel')}</button>
                </div>
            </div>
        </div>
    </div>`;

export const vendorsTab: TabContent = {
    scripts: ['/js/settings-vendors.js'],
    body: ({ ctx: { texts } }) => {
        const { t } = texts;
        return html`
    <div class="d-flex justify-content-between align-items-center mb-3 flex-wrap gap-2">
        <h5 class="mb-0">${t('Maintenance Vendors')}</h5>
        <button class="btn btn-primary btn-sm" onclick="openVendorEdit(null)">
            <i class="bi bi-plus-lg me-1"></i> ${t('Add Vendor')}
        </button>
    </div>
    <p class="text-muted small">${t('Organizations that service items sent out for maintenance.')}</p>

    <div class="card mb-3">
        <div class="card-body py-2">
            <input type="search" id="vendor-search" class="form-control" style="max-width:300px"
                   placeholder="${t('Search vendors…')}" oninput="filterVendorRows(this.value)" />
        </div>
    </div>

    <div class="card">
        <div class="table-responsive">
            <table class="table table-hover align-middle mb-0">
                <thead class="table-light">
                    <tr>
                        <th>${t('Name')}</th>
                        <th class="d-none d-md-table-cell">${t('Phone')}</th>
                        <th class="d-none d-lg-table-cell">${t('Email')}</th>
                        <th></th>
                    </tr>
                </thead>
                <tbody id="vendors-tbody">
                    <tr><td colspan="4" class="text-center text-muted py-4"><span class="spinner-border spinner-border-sm"></span></td></tr>
                </tbody>
            </table>
        </div>
    </div>
${editWindow(texts)}
${deleteWindow(texts)}`;
    },
};
