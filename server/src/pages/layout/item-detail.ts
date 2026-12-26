// The view of an item: its head, the warnings, the stock and the tabs, in one of two frames: the window that every signed-in page
// opens over itself, or on /Inventory the panel beside the list. A page has one of them, so that no id is there twice. The tab
// "General" is in item-general.ts. inventory-detail.js and inventory-book.js fill the view, with the parts of the modules that are on
// (item-*.js in their folders); item-panel.js knows where it is shown.
import { attrs, html, join, type Html } from '../html.ts';
import { isInRole, type PageContext } from '../context.ts';
import { slot, type Attributes } from '../parts.ts';
import { popup } from '../window.ts';
import type { FrameFlags } from './flags.ts';
import { itemGeneral } from './item-general.ts';
import { hazardSigns, signalWord, tabBar, tabPane } from './item-parts.ts';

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
const rights = (flags: FrameFlags): Attributes => ({ 'data-can-write': flags.canWrite ? '1' : '0', 'data-can-book': flags.canBookList ? '1' : '0' });

/** A name and its value, which inventory-detail.js or the script of a module writes; a dash until then. */
const line = (name: string, id: string): Html => html`<dt>${name}</dt><dd id="${id}">-</dd>`;

/** One that is only there while the item has a value for it: id "category" gives lbl-category and modal-detail-category. */
const lineIfSet = (name: string, id: string): Html => html`<dt class="d-none" id="lbl-${id}">${name}</dt><dd class="d-none" id="modal-detail-${id}"></dd>`;

const detailsPane = ({ t }: Texts): Html => html`<dl class="il-kv">${line(t('SKU'), 'modal-detail-sku')}${line(t('Location'), 'modal-detail-location')}${lineIfSet(t('Category'), 'category')}${lineIfSet(t('Expiry'), 'expiry')}</dl>
        <dl id="modal-tags-block" class="il-kv d-none"><dt>${t('Tags')}</dt><dd id="modal-detail-tags" class="d-flex flex-wrap gap-1"></dd></dl>
        <dl id="modal-desc-block" class="il-kv d-none"><dt>${t('Description')}</dt><dd id="modal-detail-desc"></dd></dl>`;

/** Filled by item-jobs.js: the sums of the jobs and each booking of them. */
const jobsPane = ({ t }: Texts): Html => html`<input type="search" id="jobs-filter" class="form-control mb-2" placeholder="${t('Filter by job number or name')}" aria-label="${t('Filter job history')}" oninput="renderJobHistory()">
        ${slot('jobs-summary', 'd-flex flex-wrap gap-1 mb-2')}${slot('jobs-list', 'table-responsive')}`;

const safetyPane = ({ t }: Texts): Html => html`<div class="d-none" id="modal-sds-block">
            <div class="d-flex align-items-center gap-2 flex-wrap mb-3">${signalWord('modal')} ${hazardSigns('modal')}</div>
            <button type="button" class="btn il-btn" onclick="viewSds()"><i class="bi bi-eyedropper"></i>${t('View SDS Info')}</button>
        </div>`;

const costPane = ({ t }: Texts): Html => html`<div class="d-none" id="modal-cost-block">
            <dl class="il-kv">${line(t('Unit Cost'), 'modal-cost-unit')}${line(t('Line Value'), 'modal-cost-line')}</dl>
        </div>`;

/** item-maintenance.js puts the form to send the item away, or to take it back, below the two days. */
const maintenancePane = ({ t }: Texts): Html => html`<dl class="il-kv mb-3">${line(t('Last Maintained'), 'modal-maint-last')}${line(t('Next Due'), 'modal-maint-next')}</dl>
        ${slot('modal-maintenance-actions')}`;

/** What happened to the item (#236), filled by item-audit.js when it is opened. The report is for an admin only. */
const historyPane = (ctx: PageContext, flags: FrameFlags): Html => html`<div id="audit-list"></div>
        <div class="d-flex flex-wrap gap-2 mt-2">
            <button type="button" id="audit-show-more" class="btn il-btn d-none" onclick="showMoreAudit()">${ctx.texts.t('Show more')}</button>${flags.reportsOn && isInRole(ctx, 'Admin') ? html`
            <a id="audit-report" class="btn il-btn" href="/Reports?tab=audit"><i class="bi bi-shield-check" aria-hidden="true"></i>${ctx.texts.t('Show in the report')}</a>` : ''}
        </div>`;

/** Grey bars in the place of the item while it is loaded: the height, the space below and the width of each. */
const PENDING: readonly (readonly [height: number, below?: number, width?: number])[] = [[18, 3], [52, 4], [14, 2, 55], [14, 4, 38], [56]];
const pending = (): Html => html`<div id="modal-loading">${join(PENDING.map(([height, below, width]) => html`
            <div${attrs({ class: `skeleton-block${below === undefined ? '' : ` mb-${below}`}`, style: `height:${height}px${width === undefined ? '' : `;width:${width}%`}` })}></div>`))}
        </div>`;

const itemTabs = (ctx: PageContext, flags: FrameFlags): Html => {
    const { texts } = ctx, { t } = texts;
    return html`${tabBar('view', [{ key: 'general', name: t('General') }, { key: 'details', name: t('Details') }, { key: 'safety', name: t('Safety'), later: true },
        { key: 'cost', name: t('Cost'), later: true }, { key: 'maintenance', name: t('Maintenance'), later: true }, { key: 'jobs', name: t('Jobs'), later: true },
        ...(flags.itemHistory ? [{ key: 'audit', name: t('History') }] : [])])}
        <div class="tab-content">${tabPane('view', 'general', itemGeneral(ctx, flags), { open: true })}${tabPane('view', 'jobs', jobsPane(texts))}${
        tabPane('view', 'details', detailsPane(texts))}${tabPane('view', 'safety', safetyPane(texts))}${tabPane('view', 'cost', costPane(texts))}${
        tabPane('view', 'maintenance', maintenancePane(texts), { more: { 'data-can-write': flags.canWrite ? '1' : '0' } })}${
        flags.itemHistory ? tabPane('view', 'audit', historyPane(ctx, flags)) : ''}
        </div>`;
};

/** Below the head, the same in both frames. */
function itemBody(ctx: PageContext, flags: FrameFlags): Html {
    const { t } = ctx.texts;
    return html`<div id="modal-view-body" class="modal-body">
            <div id="modal-alert" class="alert d-none" role="alert"></div>
            <div id="item-typed" class="il-note d-none" role="alert"><i class="bi bi-pencil-square" aria-hidden="true"></i>
              <div>${t('What was typed for this item is not booked yet.')}
                <div class="d-flex flex-wrap gap-2 mt-2"><button type="button" id="item-keep" class="btn il-btn">${t('Keep editing')}</button><button type="button" id="item-discard" class="btn il-btn il-btn-quiet">${t('Discard')}</button></div>
              </div>
            </div>
            ${pending()}
            <div class="d-none" id="modal-content">${itemWarnings(ctx.texts)}
              ${itemStock(ctx.texts)}
              ${itemTabs(ctx, flags)}
            </div>
          </div>`;
}

export function itemWindow(ctx: PageContext, flags: FrameFlags): Html {
    return html`${popup({ id: 'itemDetailModal', name: 'modal-item-name', look: 'il-item', stands: 'scrollable', more: rights(flags) }, html`<div class="il-item-back">
            <button type="button" class="btn il-btn il-btn-quiet" data-bs-dismiss="modal"><i class="bi bi-chevron-left"></i>${ctx.texts.t('Back')}</button>
          </div>
          ${itemHead(ctx.texts, windowButtons(ctx.texts))}
          ${itemBody(ctx, flags)}`)}
`;
}

/** Beside the list of /Inventory. Until an item is chosen it says so; without the list (up to 899px) its first line leads back. */
export function itemPanel(ctx: PageContext, flags: FrameFlags): Html {
    const { t } = ctx.texts;
    return html`
    <section class="il-sheet il-item il-item-panel is-empty" id="item-panel" tabindex="-1" aria-label="${t('Item')}"${attrs(rights(flags))}>
          <div class="il-item-back">
            <button type="button" class="btn il-btn il-btn-quiet" onclick="itemView.back()"><i class="bi bi-chevron-left"></i>${t('Back to the list')}</button>
          </div>
          <p class="il-item-none">${t('Choose an item from the list.')}</p>
          ${itemHead(ctx.texts, panelButtons(ctx.texts, flags.canWrite))}
          ${itemBody(ctx, flags)}
    </section>`;
}
