// The window of an item, shown on every signed-in page (_Layout.cshtml, "Global item detail modal"); inventory-detail.js
// and inventory-book.js fill it, with the parts of the modules that are on (item-*.js in their folders). The booking fields are for Admin and
// Manager; the job number fields only while the jobs module is on.
import { html, type Html } from '../html.ts';
import type { PageContext } from '../context.ts';
import { MINUS, PLUS, type FrameFlags } from './flags.ts';

export function itemDetail(ctx: PageContext, { canWrite, jobsOn }: FrameFlags): Html {
    const { t, THtml } = ctx.texts;
    return html`
    <!-- Global item detail modal -->
    <div class="modal fade" id="itemDetailModal" tabindex="-1" data-can-write="${canWrite ? '1' : '0'}">
      <div class="modal-dialog modal-lg modal-dialog-scrollable">
        <div class="modal-content">
          <div class="modal-header">
            <div>
              <span class="fw-semibold fs-5" id="modal-item-name">${t('Loading...')}</span>
              <span id="modal-type-badge" class="badge ms-2"></span>
              <span id="modal-stock-badge" class="badge bg-warning text-dark ms-1 d-none">${t('Low Stock')}</span>
            </div>
            <div class="d-flex gap-2 align-items-center ms-auto">
              <a id="btn-switch-edit" class="btn btn-sm btn-outline-primary text-nowrap d-none" href="#">
                <i class="bi bi-pencil me-1"></i>${t('Edit')}
              </a>
              <button type="button" class="btn-close" data-bs-dismiss="modal"></button>
            </div>
          </div>
          <div id="modal-view-body" class="modal-body">
            <div id="modal-alert" class="alert d-none mb-3" role="alert"></div>
            <div id="modal-loading">
              <div class="row g-2 mb-4">
                <div class="col"><div class="skeleton-block" style="height:62px"></div></div>
                <div class="col"><div class="skeleton-block" style="height:62px"></div></div>
                <div class="col"><div class="skeleton-block" style="height:62px"></div></div>
                <div class="col"><div class="skeleton-block" style="height:62px"></div></div>
                <div class="col"><div class="skeleton-block" style="height:62px"></div></div>
              </div>
              <div class="skeleton-block mb-2" style="height:14px;width:55%"></div>
              <div class="skeleton-block mb-4" style="height:14px;width:38%"></div>
              <div class="skeleton-block mb-3" style="height:1px"></div>
              <div class="skeleton-block mb-2" style="height:14px;width:25%"></div>
              <div class="skeleton-block" style="height:56px"></div>
            </div>
            <div id="modal-content" class="d-none">
              <div id="modal-warning-banner" class="alert alert-warning d-none d-flex align-items-start gap-2 mb-3" role="alert">
                <i class="bi bi-exclamation-triangle-fill mt-1"></i>
                <div><strong>${t('Warning:')}</strong> <span id="modal-warning-text"></span></div>
              </div>
              <div id="modal-maintenance-banner" class="alert d-none d-flex align-items-start gap-2 mb-3" role="alert">
                <i class="bi bi-tools mt-1"></i>
                <div><span id="modal-maintenance-text"></span></div>
              </div>

              <ul class="nav nav-tabs mb-3" role="tablist">
                <li class="nav-item" role="presentation">
                  <button class="nav-link active" id="view-tab-general-btn" data-bs-toggle="tab"
                          data-bs-target="#view-pane-general" type="button" role="tab">${t('General')}</button>
                </li>
                <li class="nav-item" role="presentation">
                  <button class="nav-link" id="view-tab-details-btn" data-bs-toggle="tab"
                          data-bs-target="#view-pane-details" type="button" role="tab">${t('Details')}</button>
                </li>
                <li class="nav-item d-none" id="view-tab-safety" role="presentation">
                  <button class="nav-link" id="view-tab-safety-btn" data-bs-toggle="tab"
                          data-bs-target="#view-pane-safety" type="button" role="tab">${t('Safety')}</button>
                </li>
                <li class="nav-item d-none" id="view-tab-cost" role="presentation">
                  <button class="nav-link" id="view-tab-cost-btn" data-bs-toggle="tab"
                          data-bs-target="#view-pane-cost" type="button" role="tab">${t('Cost')}</button>
                </li>
                <li class="nav-item d-none" id="view-tab-maintenance" role="presentation">
                  <button class="nav-link" id="view-tab-maintenance-btn" data-bs-toggle="tab"
                          data-bs-target="#view-pane-maintenance" type="button" role="tab">${t('Maintenance')}</button>
                </li>
                <li class="nav-item d-none" id="view-tab-jobs" role="presentation">
                  <button class="nav-link" id="view-tab-jobs-btn" data-bs-toggle="tab"
                          data-bs-target="#view-pane-jobs" type="button" role="tab">${t('Jobs')}</button>
                </li>
              </ul>

              <div class="tab-content">
                <div class="tab-pane fade show active" id="view-pane-general" role="tabpanel">
                  <div class="row g-3 mb-3 align-items-start">
                    <div class="col-12 col-md-4 d-none" id="modal-image-col">
                      <img id="modal-item-image" src="" alt="${t('Product image')}" class="img-fluid rounded border w-100"
                           style="max-height:200px;object-fit:contain;background:var(--bs-tertiary-bg)">
                      <button type="button" class="more-info-btn mt-2" onclick="showMetadataInfo()">
                        <i class="bi bi-info-circle me-1"></i>${t('Product Details')}
                      </button>
                    </div>
                    <div class="col-12" id="modal-info-col">
                      <div id="modal-stats" class="d-flex flex-wrap gap-2 mb-3">
                        <div class="stat-cell text-center" id="stat-qty-col"><div class="stat-cell-value" id="modal-stat-qty">-</div><div class="stat-cell-label" id="modal-stat-qty-label">${t('In Stock')}</div></div>
                        <div class="stat-cell text-center d-none" id="stat-available-col"><div class="stat-cell-value text-success" id="modal-stat-available">-</div><div class="stat-cell-label">${t('Available')}</div></div>
                        <div class="stat-cell text-center d-none" id="stat-out-col"><div class="stat-cell-value text-warning" id="modal-stat-out">-</div><div class="stat-cell-label">${t('Checked Out')}</div></div>
                        <div class="stat-cell text-center d-none" id="stat-lost-col"><div class="stat-cell-value text-danger" id="modal-stat-lost">-</div><div class="stat-cell-label">${t('Lost')}</div></div>
                        <div class="stat-cell text-center" id="stat-min-col"><div class="stat-cell-value text-muted" id="modal-stat-min">-</div><div class="stat-cell-label">${t('Min Qty')}</div></div>
                      </div>
                      <dl class="row mb-0 small">
                        <dt class="col-4 col-sm-3 text-muted fw-normal">${t('Location')}</dt><dd class="col-8 col-sm-9 mb-1" id="modal-detail-location">-</dd>
                        <dt class="col-4 col-sm-3 text-muted fw-normal d-none" id="lbl-category">${t('Category')}</dt><dd class="col-8 col-sm-9 mb-1 d-none" id="modal-detail-category"></dd>
                      </dl>
                    </div>
                  </div>
                  <hr>
                  <div id="actions-reusable" class="d-none">
                <h6 class="fw-semibold mb-2">${t('Active Checkouts')}</h6>
                <div id="active-checkouts-list" class="mb-3"></div>
                <div id="lost-checkouts-section" class="d-none mb-3">
                  <h6 class="fw-semibold mb-2 text-danger"><i class="bi bi-x-circle me-1"></i>${t('Lost Items')}</h6>
                  <div id="lost-checkouts-list"></div>
                </div>
                ${canWrite ? html`
                  <h6 class="fw-semibold mb-2">${t('Check Out')}</h6>
                  <div class="mb-2">
                    <label class="form-label small mb-1">${t('Client')}</label>
                    <div class="position-relative">
                      <input type="text" id="co-by" class="form-control form-control-sm" placeholder="${t('Search by name…')}" autocomplete="off" />
                      <input type="hidden" id="co-client-id" />
                      <div id="co-client-dd" class="client-list d-none"></div>
                      <div id="co-client-err" class="text-danger small d-none mt-1">${t('Please enter a name.')}</div>
                    </div>
                  </div>
                  ${jobsOn ? html`
                    <div class="mb-2"><label class="form-label small mb-1" for="co-job">${t('Job number')}</label><input type="text" id="co-job" class="form-control form-control-sm" maxlength="50" placeholder="${t('Optional')}" autocomplete="off"></div>
                  ` : ''}
                  <div class="row g-2 mb-1 align-items-end">
                    <div class="col-2"><label class="form-label small mb-1">${t('Qty')}</label><input type="number" id="co-qty" class="form-control form-control-sm" value="1" min="1"></div>
                    <div class="col"><label class="form-label small mb-1">${t('Notes')}</label><input type="text" id="co-notes" class="form-control form-control-sm" placeholder="${t('Optional')}"></div>
                    <div class="col-auto"><button class="btn btn-sm btn-primary" onclick="handleCheckOut()"><i class="bi bi-box-arrow-up-right me-1"></i>${t('Check Out')}</button></div>
                  </div>
                ` : ''}
              </div>
              <div id="actions-consumable" class="d-none">
                ${canWrite ? html`
                  <h6 class="fw-semibold mb-2">${t('Adjust Stock')}</h6>
                  <div class="d-flex gap-2 align-items-center flex-wrap">
                    <div class="input-group stock-stepper" style="width:150px">
                      <button class="btn btn-outline-danger" type="button" onclick="handleConsume()" title="${t('Consume (use stock)')}"><i class="bi bi-dash-lg"></i></button>
                      <input type="number" id="adjust-qty" class="form-control text-center" value="1" min="1">
                      <button class="btn btn-outline-success" type="button" onclick="handleRestock()" title="${t('Restock (add stock)')}"><i class="bi bi-plus-lg"></i></button>
                    </div>
                    <input type="text" id="adjust-notes" class="form-control" style="max-width:240px" placeholder="${t('Notes (optional)')}">
                    ${jobsOn ? html`
                      <input type="text" id="adjust-job" class="form-control" maxlength="50" placeholder="${t('Job number (optional)')}" aria-label="${t('Job number')}" autocomplete="off" style="max-width:200px">
                    ` : ''}
                  </div>
                  <div class="form-text">${THtml('Tap {0} to consume stock, {1} to add stock.', MINUS, PLUS)}</div>
                ` : ''}
              </div>
              <!-- Kit actions are built dynamically by inventory-book.js (populateKitView). -->
              <div id="actions-kit" class="d-none" data-can-write="${canWrite ? '1' : '0'}"></div>
                </div>

                <div class="tab-pane fade" id="view-pane-jobs" role="tabpanel">
                  <input type="search" id="jobs-filter" class="form-control form-control-sm mb-2"
                         placeholder="${t('Filter by job number or name')}" aria-label="${t('Filter job history')}" oninput="renderJobHistory()">
                  <div id="jobs-summary" class="d-flex flex-wrap gap-1 mb-2"></div>
                  <div id="jobs-list" class="table-responsive"></div>
                </div>

                <div class="tab-pane fade" id="view-pane-details" role="tabpanel">
                  <dl class="row mb-3 small">
                    <dt class="col-4 col-sm-3 text-muted fw-normal">${t('SKU')}</dt><dd class="col-8 col-sm-9 mb-1" id="modal-detail-sku">-</dd>
                    <dt class="col-4 col-sm-3 text-muted fw-normal d-none" id="lbl-expiry">${t('Expiry')}</dt><dd class="col-8 col-sm-9 mb-1 d-none" id="modal-detail-expiry"></dd>
                  </dl>
                  <div id="modal-tags-block" class="mb-3 d-none">
                    <div class="text-muted text-uppercase small fw-semibold mb-1">${t('Tags')}</div>
                    <div id="modal-detail-tags" class="d-flex flex-wrap gap-1"></div>
                  </div>
                  <div id="modal-desc-block" class="mb-3 d-none">
                    <div class="text-muted text-uppercase small fw-semibold mb-1">${t('Description')}</div>
                    <div id="modal-detail-desc"></div>
                  </div>
                </div>

                <div class="tab-pane fade" id="view-pane-safety" role="tabpanel">
                  <div id="modal-sds-block" class="d-none">
                    <div class="d-flex align-items-center gap-2 flex-wrap mb-2">
                      <span id="modal-sds-signal" class="badge d-none"></span>
                      <span id="modal-sds-pictograms" class="d-flex align-items-center gap-1"></span>
                    </div>
                    <button type="button" class="btn btn-sm btn-outline-warning" onclick="viewSds()">
                      <i class="bi bi-eyedropper me-1"></i>${t('View SDS Info')}
                    </button>
                  </div>
                </div>

                <div class="tab-pane fade" id="view-pane-cost" role="tabpanel">
                  <div id="modal-cost-block" class="d-none">
                    <dl class="row mb-0 small">
                      <dt class="col-4 col-sm-3 text-muted fw-normal">${t('Unit Cost')}</dt><dd class="col-8 col-sm-9 mb-1" id="modal-cost-unit">-</dd>
                      <dt class="col-4 col-sm-3 text-muted fw-normal">${t('Line Value')}</dt><dd class="col-8 col-sm-9 mb-1" id="modal-cost-line">-</dd>
                    </dl>
                  </div>
                </div>

                <div class="tab-pane fade" id="view-pane-maintenance" role="tabpanel" data-can-write="${canWrite ? '1' : '0'}">
                  <dl class="row mb-3 small">
                    <dt class="col-5 col-sm-4 text-muted fw-normal">${t('Last Maintained')}</dt>
                    <dd class="col-7 col-sm-8 mb-1" id="modal-maint-last">-</dd>
                    <dt class="col-5 col-sm-4 text-muted fw-normal">${t('Next Due')}</dt>
                    <dd class="col-7 col-sm-8 mb-1" id="modal-maint-next">-</dd>
                  </dl>
                  <!-- Out / return action panel built dynamically by item-maintenance.js. -->
                  <div id="modal-maintenance-actions"></div>
                </div>
              </div>
            </div>
          </div>
          <div class="modal-footer d-none" id="modal-view-footer">
            <button type="button" class="btn btn-secondary" data-bs-dismiss="modal">${t('Close')}</button>
          </div>
        </div>
      </div>
    </div>
`;
}
