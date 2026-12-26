// The hand-written part of the module's screen in the settings: the forecast of each item, filled by
// js/settings-forecast.ts from /api/forecast.
import { html, type Html } from '../../pages/html.ts';
import { listSheet } from '../../pages/sheet.ts';
import type { View } from '../settings/types.ts';

export function forecastPanel(v: View): Html {
    const { t } = v.ctx.texts;
    return listSheet(t('Forecast'), html`
        <div id="fc-error" class="alert alert-danger d-none" role="alert"></div>
        <div id="fc-empty" class="il-inv-none d-none">${t('No consumption recorded yet in this window.')}</div>
        <div class="table-responsive">
            <table class="table">
                <thead><tr><th>${t('Item')}</th><th class="text-end">${t('In Stock')}</th><th class="text-end">${t('Avg/Day')}</th><th class="text-end">${t('Days Left')}</th><th>${t('Projected Run-out')}</th></tr></thead>
                <tbody id="fc-tbody"></tbody>
            </table>
        </div>`, html`<button type="button" class="btn il-btn il-btn-quiet il-btn-sq" onclick="loadForecast()" title="${t('Reload')}"><i class="bi bi-arrow-repeat" aria-hidden="true"></i></button>`);
}
