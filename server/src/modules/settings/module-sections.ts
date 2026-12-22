// The sections of the tab "Modules" but Webhooks and Public API of the Settings page (#65 step 11), 1:1 ports of their parts of
// Index.cshtml, and the frame all sections share: the way back to the list, and while the module is off only a line that says so.
// The tables of the safety data sheets, the valuation and the forecast are filled by wwwroot/js/settings-modules.js, the mail
// card by mail-settings.js, both from routes of this server.
import { mayManageProtected } from '../../accounts/protected.ts';
import { tryParseInt } from '../../lib/dotnet-number.ts';
import { setting } from '../../lib/settings.ts';
import { attrs, html, type Html } from '../../pages/html.ts';
import { tokenField } from '../../pages/layout/nav.ts';
import type { View } from './types.ts';

/** The days the forecast looks back when nothing else is set. */
export const DEFAULT_WINDOW_DAYS = 30;

/** A section: the way back, then its content while its module is on. off: how the line of a module that is off ends. */
export function section(v: View, key: string, name: string, content: () => Html, off?: Html): Html {
    const { t, THtml } = v.ctx.texts;
    return html`
    <div class="mb-3">
        <a href="/Settings?tab=modules" class="text-decoration-none small"><i class="bi bi-arrow-left me-1"></i>${t('Modules')}</a>
    </div>${v.ctx.modules[key] === true ? content() : html`
    <div class="alert alert-warning" style="max-width: 1080px;">
        ${t('The {0} module is disabled.', name)} ${off ?? THtml('<a href="/Settings?tab=modules">Enable it</a> to configure.')}
    </div>`}`;
}

export function sdsSection(v: View): Html {
    const { t, THtml } = v.ctx.texts;
    return section(v, 'sds', t('Safety Data Sheets'), () => html`
    <div class="card" style="max-width: 1080px;">
        <div class="card-header d-flex align-items-center justify-content-between">
            <span class="fw-semibold"><i class="bi bi-eyedropper me-2"></i>${t('Safety Data Sheets — Metadata')}</span>
            <button type="button" class="btn btn-sm btn-outline-secondary" onclick="loadSdsTable()" title="${t('Reload list')}">
                <i class="bi bi-arrow-repeat"></i>
            </button>
        </div>
        <div class="card-body">
            <p class="text-muted small">
                ${t('Safety data attached to inventory items. Deleting a row removes the SDS info from that item.')}
            </p>
            <div id="sds-table-error" class="alert alert-danger d-none"></div>
            <div id="sds-table-empty" class="text-center text-muted py-4 d-none">
                ${t("No safety data sheets yet. Attach one from an item's edit panel.")}
            </div>
            <div class="table-responsive">
                <table class="table table-sm align-middle">
                    <thead>
                        <tr>
                            <th>${t('Item')}</th>
                            <th>${t('Chemical')}</th>
                            <th>CAS</th>
                            <th>${t('Signal')}</th>
                            <th>${t('Hazards')}</th>
                            <th>${t('Source')}</th>
                            <th class="text-end">${t('Fetched')}</th>
                            <th></th>
                        </tr>
                    </thead>
                    <tbody id="sds-table-tbody"></tbody>
                </table>
            </div>
        </div>
    </div>`, THtml('<a href="/Settings?tab=modules">Enable it</a> to manage safety data sheets.'));
}

export function costSection(v: View): Html {
    const { t } = v.ctx.texts;
    return section(v, 'cost', t('Cost & Valuation'), () => html`
    <div class="card mb-3" style="max-width: 720px;">
        <div class="card-header fw-semibold"><i class="bi bi-cash-coin me-2"></i>${t('Cost & Valuation')}</div>
        <div class="card-body">
            <form method="post" class="row g-2 align-items-end" action="/Settings?handler=SaveCostSettings">
                <div class="col-auto">
                    <label class="form-label small mb-1">${t('Currency symbol')}</label>
                    <input type="text" name="currency" value="${v.ctx.currency}" maxlength="8" class="form-control" style="width:120px" />
                </div>
                <div class="col-auto">
                    <button type="submit" class="btn btn-primary">${t('Save')}</button>
                </div>
            ${tokenField(v.raw)}</form>
        </div>
    </div>

    <div class="card" style="max-width: 1080px;">
        <div class="card-header d-flex align-items-center justify-content-between">
            <span class="fw-semibold">${t('Valuation summary')}</span>
            <button type="button" class="btn btn-sm btn-outline-secondary" onclick="loadValuation()" title="${t('Reload')}"><i class="bi bi-arrow-repeat"></i></button>
        </div>
        <div class="card-body">
            <div id="val-error" class="alert alert-danger d-none"></div>
            <div id="val-summary" class="row g-3 mb-3"></div>
            <div id="val-empty" class="text-center text-muted py-3 d-none">${t("No item costs recorded yet. Add a unit cost on an item's edit panel.")}</div>
            <div class="table-responsive">
                <table class="table table-sm align-middle">
                    <thead><tr><th>${t('Item')}</th><th>${t('Category')}</th><th class="text-end">${t('Qty')}</th><th class="text-end">${t('Unit Cost')}</th><th class="text-end">${t('Line Value')}</th><th class="text-end">${t('Book Value')}</th></tr></thead>
                    <tbody id="val-tbody"></tbody>
                </table>
            </div>
        </div>
    </div>`);
}

export function maintenanceSection(v: View): Html {
    const { t, THtml } = v.ctx.texts;
    return section(v, 'maintenance', t('Maintenance'), () => html`
    <div class="card mb-3" style="max-width: 720px;">
        <div class="card-header fw-semibold"><i class="bi bi-tools me-2"></i>${t('Maintenance')}</div>
        <div class="card-body">
            <p class="text-muted small mb-2">
                ${THtml("Set a service schedule on a reusable item under its <strong>Edit &rsaquo; Maintenance</strong> tab, then send it out for service from the item's view.")}
                ${t('Due and overdue items show a warning on scan, checkout, and the Terminal.')}
            </p>
            <a href="/Settings?tab=vendors" class="btn btn-sm btn-outline-secondary"><i class="bi bi-truck me-1"></i>${t('Manage Vendors')}</a>${v.ctx.modules['reports'] === true ? html`
            <a href="/Reports?tab=maintenance" class="btn btn-sm btn-outline-secondary"><i class="bi bi-bar-chart me-1"></i>${t('Maintenance Due Report')}</a>` : ''}
        </div>
    </div>`);
}

function windowDays(v: View): number {
    const days = tryParseInt(setting(v.db, 'module.forecast.windowdays'));
    return days !== null && days > 0 ? days : DEFAULT_WINDOW_DAYS;
}

export function forecastSection(v: View): Html {
    const { t } = v.ctx.texts;
    return section(v, 'forecast', t('Consumption Forecasting'), () => html`
    <div class="card mb-3" style="max-width: 720px;">
        <div class="card-header fw-semibold"><i class="bi bi-graph-down-arrow me-2"></i>${t('Consumption Forecasting')}</div>
        <div class="card-body">
            <form method="post" class="row g-2 align-items-end" action="/Settings?handler=SaveForecastSettings">
                <div class="col-auto">
                    <label class="form-label small mb-1">${t('Usage window (days)')}</label>
                    <input type="number" name="windowDays" value="${windowDays(v)}" min="1" class="form-control" style="width:120px" />
                </div>
                <div class="col-auto"><button type="submit" class="btn btn-primary">${t('Save')}</button></div>
                <div class="col-12"><span class="form-text">${t('Run-out dates are projected from average daily use over this many recent days.')}</span></div>
            ${tokenField(v.raw)}</form>
        </div>
    </div>

    <div class="card" style="max-width: 1080px;">
        <div class="card-header d-flex align-items-center justify-content-between">
            <span class="fw-semibold">${t('Forecast')}</span>
            <button type="button" class="btn btn-sm btn-outline-secondary" onclick="loadForecast()" title="${t('Reload')}"><i class="bi bi-arrow-repeat"></i></button>
        </div>
        <div class="card-body">
            <div id="fc-error" class="alert alert-danger d-none"></div>
            <div id="fc-empty" class="text-center text-muted py-3 d-none">${t('No consumption recorded yet in this window.')}</div>
            <div class="table-responsive">
                <table class="table table-sm align-middle">
                    <thead><tr><th>${t('Item')}</th><th class="text-end">${t('In Stock')}</th><th class="text-end">${t('Avg/Day')}</th><th class="text-end">${t('Days Left')}</th><th>${t('Projected Run-out')}</th></tr></thead>
                    <tbody id="fc-tbody"></tbody>
                </table>
            </div>
        </div>
    </div>`);
}

export function kitsSection(v: View): Html {
    const { t, THtml } = v.ctx.texts;
    return section(v, 'kits', t('Kits & Bundles'), () => {
        const remain = setting(v.db, 'module.kits.reconcile.mode') === 'remain';
        return html`
    <div class="card" style="max-width: 720px;">
        <div class="card-header fw-semibold"><i class="bi bi-box-seam me-2"></i>${t('Kits & Bundles')}</div>
        <div class="card-body">
            <form method="post" action="/Settings?handler=SaveKitsSettings">
                <div class="form-check form-switch mb-3">
                    <input class="form-check-input" type="checkbox" role="switch" id="kits-reconcile"
                           name="reconcileEnabled" value="true"${attrs({ checked: setting(v.db, 'module.kits.reconcile') === 'true' })} />
                    <label class="form-check-label" for="kits-reconcile">${t('Reconcile consumables at check-in')}</label>
                    <div class="form-text">${t('When a kit is checked in, ask how many consumables were used and return the unused remainder to stock.')} ${THtml('A kit can be checked in without counting; it is then flagged on the <strong>Reports &rarr; Reconciliation</strong> tab to count later.')}</div>
                </div>
                <div class="mb-3">
                    <label class="form-label small mb-1">${t('At check-in, count items that were…')}</label>
                    <div class="form-check">
                        <input class="form-check-input" type="radio" name="mode" id="kits-mode-used" value="used"${attrs({ checked: !remain })} />
                        <label class="form-check-label" for="kits-mode-used">${THtml('<strong>Used</strong> &mdash; count up what got used')}</label>
                    </div>
                    <div class="form-check">
                        <input class="form-check-input" type="radio" name="mode" id="kits-mode-remain" value="remain"${attrs({ checked: remain })} />
                        <label class="form-check-label" for="kits-mode-remain">${THtml('<strong>Remaining</strong> &mdash; count up what came back unused')}</label>
                    </div>
                    <div class="form-text">${t('Reconciling a skipped kit later always counts what remains.')}</div>
                </div>
                <button type="submit" class="btn btn-primary">${t('Save')}</button>
            ${tokenField(v.raw)}</form>
        </div>
    </div>`;
    });
}

export function emailSection(v: View): Html {
    const { ctx } = v;
    const { t, THtml } = ctx.texts;
    return section(v, 'email', t('Email Delivery'), () => (mayManageProtected(v.db, v.visitor.id) ? html`
    <div id="mail-settings" style="max-width: 720px;">
        <div class="form-text mb-3 d-none">${THtml('Password-reset emails link back using the <strong>Public base URL</strong> set in <a href="/Settings?tab=general">Settings → General</a>.')}</div>
    </div>
    <script src="${ctx.assets.asset('/js/mail-settings.js')}"></script>` : html`
    <div class="alert alert-info" style="max-width: 1080px;">
        ${t('Email delivery is managed by the system administrator on this hosted instance.')}
    </div>`));
}
