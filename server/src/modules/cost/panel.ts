// The hand-written part of the module's screen in the settings: the valuation, filled by js/settings-cost.js from
// /api/cost/valuation.
import { html, type Html } from '../../pages/html.ts';
import { listSheet } from '../../pages/sheet.ts';
import type { View } from '../settings/types.ts';

export function costPanel(v: View): Html {
    const { t } = v.ctx.texts;
    return listSheet(t('Valuation summary'), html`
        <div id="val-error" class="alert alert-danger d-none" role="alert"></div>
        <div id="val-summary" class="row g-3"></div>
        <div id="val-empty" class="il-inv-none d-none">${t("No item costs recorded yet. Add a unit cost on an item's edit panel.")}</div>
        <div class="table-responsive">
            <table class="table">
                <thead><tr><th>${t('Item')}</th><th class="d-none d-sm-table-cell">${t('Category')}</th><th class="text-end">${t('Qty')}</th><th class="text-end d-none d-sm-table-cell">${t('Unit Cost')}</th><th class="text-end">${t('Line Value')}</th><th class="text-end">${t('Book Value')}</th></tr></thead>
                <tbody id="val-tbody"></tbody>
            </table>
        </div>`, html`<button type="button" class="btn il-btn il-btn-quiet il-btn-sq" onclick="loadValuation()" title="${t('Reload')}"><i class="bi bi-arrow-repeat" aria-hidden="true"></i></button>`);
}
