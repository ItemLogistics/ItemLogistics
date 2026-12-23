// The hand-written part of the module's screen in the settings: the valuation, filled by wwwroot/js/settings-cost.js from
// /api/cost/valuation.
import { html, type Html } from '../../pages/html.ts';
import type { View } from '../settings/types.ts';

export function costPanel(v: View): Html {
    const { t } = v.ctx.texts;
    return html`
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
    </div>`;
}
