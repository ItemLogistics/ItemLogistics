// The hand-written part of the module's screen in the settings: the forecast of each item, filled by
// wwwroot/js/settings-forecast.js from /api/forecast.
import { html, type Html } from '../../pages/html.ts';
import type { View } from '../settings/types.ts';

export function forecastPanel(v: View): Html {
    const { t } = v.ctx.texts;
    return html`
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
    </div>`;
}
