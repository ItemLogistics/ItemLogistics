// The view of an item: its head, the warnings, the stock and the tabs, in one of two frames: the window that every signed-in page
// opens over itself, or on /Inventory the panel beside the list. A page has one of them, so that no id is there twice. The tab
// "General" is in item-general.ts. inventory-detail.js and inventory-book.js fill the view, with the parts of the modules that are on
// (item-*.js in their folders); item-panel.js knows where it is shown.
import { html, type Html } from '../html.ts';
import { isInRole, type PageContext } from '../context.ts';
import type { FrameFlags } from './flags.ts';
import { itemGeneral } from './item-general.ts';

type Texts = PageContext['texts'];

/** Closes the window. */
const windowButtons = ({ t }: Texts): Html => html`<button type="button" class="btn-close" data-bs-dismiss="modal" aria-label="${t('Close')}"></button>`;

/** The panel shows the item over the whole width and back; the window that asks before an item is deleted is on its page only. */
const panelButtons = ({ t }: Texts, canWrite: boolean): Html => html`${canWrite ? html`<button type="button" id="btn-delete-item" class="btn il-btn il-btn-sq d-none" onclick="confirmDelete(this)" title="${t('Delete')}" aria-label="${t('Delete')}"><i class="bi bi-trash" aria-hidden="true"></i></button>
              ` : ''}<button type="button" id="btn-item-wide" class="btn il-btn il-btn-sq" onclick="itemView.wide()" title="${t('Show wide')}" aria-label="${t('Show wide')}"><i class="bi bi-arrows-angle-expand" aria-hidden="true"></i></button>
              <button type="button" id="btn-item-beside" class="btn il-btn il-btn-sq" onclick="itemView.back()" title="${t('Show beside the list')}" aria-label="${t('Show beside the list')}"><i class="bi bi-arrows-angle-contract" aria-hidden="true"></i></button>`;

/** The picture with the way to the product data, the name, the buttons, and one line: kind, place, category, SKU, tags. */
const itemHead = ({ t }: Texts, buttons: Html): Html => html`<div class="modal-header il-item-head">
            <button type="button" id="modal-image-col" class="il-item-pic d-none" onclick="showMetadataInfo()" aria-label="${t('Product Details')}">
              <img id="modal-item-image" src="" alt="">
            </button>
            <h2 id="modal-item-name">${t('Loading...')}</h2>
            <div class="il-item-btns">
              <a id="btn-switch-edit" class="btn il-btn d-none" href="#"><i class="bi bi-pencil"></i><span>${t('Edit')}</span></a>
              ${buttons}
            </div>
            <div id="modal-info-col" class="il-item-line d-none">
              <span id="modal-stock-badge" class="il-st d-none"></span>
              <span id="modal-type-badge"></span>
              <span id="item-line"></span>
              <button type="button" id="item-product" class="btn btn-link p-0 d-none" onclick="showMetadataInfo()">${t('Product Details')}</button>
            </div>
          </div>`;

/** What to know before the item is handed out, each shown by the script that knows it. */
const itemWarnings = ({ t }: Texts): Html => html`<div id="modal-warning-banner" class="il-note d-none">
                <i class="bi bi-exclamation-triangle-fill il-st-warn"></i>
                <div><strong>${t('Warning:')}</strong> <span id="modal-warning-text"></span></div>
              </div>
              <div id="modal-hazard-banner" class="il-note d-none"></div>
              <div id="modal-maintenance-banner" class="il-note d-none">
                <i class="bi bi-tools"></i>
                <div id="modal-maintenance-text"></div>
              </div>
              <div id="modal-expiry-banner" class="il-note d-none"></div>`;

/** One number of the stock, with the pattern its pieces have in the bar above (item-level.js). */
const figure = (id: string, pattern: string, label: string, hidden: boolean): Html =>
    html`<div id="stat-${id}-col"${hidden ? html` class="d-none"` : ''}><dt id="modal-stat-${id}-label">${label}</dt><dd>${pattern === '' ? '' : html`<i class="il-sw il-level-${pattern}"></i>`}<span id="modal-stat-${id}">-</span></dd></div>
              `;

const itemStock = ({ t }: Texts): Html => html`<div id="modal-level"></div>
              <dl id="modal-stats" class="il-figs">
              ${figure('qty', '', t('In Stock'), false)}${figure('available', 'on', t('Available'), true)}${figure('out', 'out', t('Checked Out'), true)}${
    figure('check', 'check', t('In check'), true)}${figure('inst', 'inst', t('Installed'), true)}${figure('maint', 'maint', t('In maintenance'), true)}${
    figure('lost', 'lost', t('Lost'), true)}${figure('min', 'min', t('Min Qty'), false)}</dl>`;

/** What the scripts read of the role: Admin and Manager may write, they and Staff may book. */
const rights = (flags: FrameFlags): Html => html`data-can-write="${flags.canWrite ? '1' : '0'}" data-can-book="${flags.canBookList ? '1' : '0'}"`;

/** What happened to the item (#236), filled by item-audit.js when it is opened. The report is for an admin only. */
const historyPane = (ctx: PageContext, flags: FrameFlags): Html => html`

                <div class="tab-pane fade" id="view-pane-audit" role="tabpanel">
                  <div id="audit-list"></div>
                  <div class="d-flex flex-wrap gap-2 mt-2">
                    <button type="button" id="audit-show-more" class="btn il-btn d-none" onclick="showMoreAudit()">${ctx.texts.t('Show more')}</button>${flags.reportsOn && isInRole(ctx, 'Admin') ? html`
                    <a id="audit-report" class="btn il-btn" href="/Reports?tab=audit"><i class="bi bi-shield-check" aria-hidden="true"></i>${ctx.texts.t('Show in the report')}</a>` : ''}
                  </div>
                </div>`;

/** Below the head, the same in both frames. */
function itemBody(ctx: PageContext, flags: FrameFlags): Html {
    const { t } = ctx.texts, canWrite = flags.canWrite ? '1' : '0';
    return html`<div id="modal-view-body" class="modal-body">
            <div id="modal-alert" class="alert d-none" role="alert"></div>
            <div id="item-typed" class="il-note d-none" role="alert"><i class="bi bi-pencil-square" aria-hidden="true"></i>
              <div>${t('What was typed for this item is not booked yet.')}
                <div class="d-flex flex-wrap gap-2 mt-2"><button type="button" id="item-keep" class="btn il-btn">${t('Keep editing')}</button><button type="button" id="item-discard" class="btn il-btn il-btn-quiet">${t('Discard')}</button></div>
              </div>
            </div>
            <div id="modal-loading">
              <div class="skeleton-block mb-3" style="height:18px"></div>
              <div class="skeleton-block mb-4" style="height:52px"></div>
              <div class="skeleton-block mb-2" style="height:14px;width:55%"></div>
              <div class="skeleton-block mb-4" style="height:14px;width:38%"></div>
              <div class="skeleton-block" style="height:56px"></div>
            </div>
            <div id="modal-content" class="d-none">
              ${itemWarnings(ctx.texts)}
              ${itemStock(ctx.texts)}

              <ul class="nav nav-tabs il-tabs" role="tablist">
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
                </li>${flags.itemHistory ? html`
                <li class="nav-item" role="presentation">
                  <button class="nav-link" id="view-tab-audit-btn" data-bs-toggle="tab"
                          data-bs-target="#view-pane-audit" type="button" role="tab">${t('History')}</button>
                </li>` : ''}
              </ul>

              <div class="tab-content">
                <div class="tab-pane fade show active" id="view-pane-general" role="tabpanel">
                ${itemGeneral(ctx, flags)}
                </div>

                <div class="tab-pane fade" id="view-pane-jobs" role="tabpanel">
                  <input type="search" id="jobs-filter" class="form-control mb-2"
                         placeholder="${t('Filter by job number or name')}" aria-label="${t('Filter job history')}" oninput="renderJobHistory()">
                  <div id="jobs-summary" class="d-flex flex-wrap gap-1 mb-2"></div>
                  <div id="jobs-list" class="table-responsive"></div>
                </div>

                <div class="tab-pane fade" id="view-pane-details" role="tabpanel">
                  <dl class="il-kv">
                    <dt>${t('SKU')}</dt><dd id="modal-detail-sku">-</dd>
                    <dt>${t('Location')}</dt><dd id="modal-detail-location">-</dd>
                    <dt class="d-none" id="lbl-category">${t('Category')}</dt><dd class="d-none" id="modal-detail-category"></dd>
                    <dt class="d-none" id="lbl-expiry">${t('Expiry')}</dt><dd class="d-none" id="modal-detail-expiry"></dd>
                  </dl>
                  <dl id="modal-tags-block" class="il-kv d-none"><dt>${t('Tags')}</dt><dd id="modal-detail-tags" class="d-flex flex-wrap gap-1"></dd></dl>
                  <dl id="modal-desc-block" class="il-kv d-none"><dt>${t('Description')}</dt><dd id="modal-detail-desc"></dd></dl>
                </div>

                <div class="tab-pane fade" id="view-pane-safety" role="tabpanel">
                  <div id="modal-sds-block" class="d-none">
                    <div class="d-flex align-items-center gap-2 flex-wrap mb-3">
                      <span id="modal-sds-signal" class="badge d-none"></span>
                      <span id="modal-sds-pictograms" class="d-flex align-items-center gap-1"></span>
                    </div>
                    <button type="button" class="btn il-btn" onclick="viewSds()">
                      <i class="bi bi-eyedropper"></i>${t('View SDS Info')}
                    </button>
                  </div>
                </div>

                <div class="tab-pane fade" id="view-pane-cost" role="tabpanel">
                  <div id="modal-cost-block" class="d-none">
                    <dl class="il-kv">
                      <dt>${t('Unit Cost')}</dt><dd id="modal-cost-unit">-</dd>
                      <dt>${t('Line Value')}</dt><dd id="modal-cost-line">-</dd>
                    </dl>
                  </div>
                </div>

                <div class="tab-pane fade" id="view-pane-maintenance" role="tabpanel" data-can-write="${canWrite}">
                  <dl class="il-kv mb-3">
                    <dt>${t('Last Maintained')}</dt><dd id="modal-maint-last">-</dd>
                    <dt>${t('Next Due')}</dt><dd id="modal-maint-next">-</dd>
                  </dl>
                  <!-- Out / return action panel built dynamically by item-maintenance.js. -->
                  <div id="modal-maintenance-actions"></div>
                </div>${flags.itemHistory ? historyPane(ctx, flags) : ''}
              </div>
            </div>
          </div>`;
}

export function itemWindow(ctx: PageContext, flags: FrameFlags): Html {
    return html`
    <!-- Global item detail modal -->
    <div class="modal fade il-item" id="itemDetailModal" tabindex="-1" aria-labelledby="modal-item-name" ${rights(flags)}>
      <div class="modal-dialog modal-dialog-scrollable">
        <div class="modal-content">
          <div class="il-item-back">
            <button type="button" class="btn il-btn il-btn-quiet" data-bs-dismiss="modal"><i class="bi bi-chevron-left"></i>${ctx.texts.t('Back')}</button>
          </div>
          ${itemHead(ctx.texts, windowButtons(ctx.texts))}
          ${itemBody(ctx, flags)}
        </div>
      </div>
    </div>
`;
}

/** Beside the list of /Inventory. Until an item is chosen it says so; without the list (up to 899px) its first line leads back. */
export function itemPanel(ctx: PageContext, flags: FrameFlags): Html {
    const { t } = ctx.texts;
    return html`
    <section class="il-sheet il-item il-item-panel is-empty" id="item-panel" tabindex="-1" aria-label="${t('Item')}" ${rights(flags)}>
          <div class="il-item-back">
            <button type="button" class="btn il-btn il-btn-quiet" onclick="itemView.back()"><i class="bi bi-chevron-left"></i>${t('Back to the list')}</button>
          </div>
          <p class="il-item-none">${t('Choose an item from the list.')}</p>
          ${itemHead(ctx.texts, panelButtons(ctx.texts, flags.canWrite))}
          ${itemBody(ctx, flags)}
    </section>`;
}
