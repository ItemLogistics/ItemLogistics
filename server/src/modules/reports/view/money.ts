// Reports > Valuation and Forecast (#65 step 9), a 1:1 port of their parts of Index.cshtml: empty tables that
// reports-valuation.js and reports-forecast.js fill from /api/cost/valuation and /api/forecast.
import type { PageContext } from '../../../pages/context.ts';
import { html, type Html } from '../../../pages/html.ts';

export function* valuationTab(ctx: PageContext): Generator<Html> {
    const { t } = ctx.texts;
    yield html`
    <div id="val-error" class="alert alert-danger d-none"></div>
    <div id="val-summary" class="row g-3 mb-3"></div>
    <div id="val-empty" class="text-center text-muted py-3 d-none">${t('No item costs recorded yet.')}</div>
    <div class="il-sheet il-open table-responsive">
        <table class="table table-sm align-middle">
            <thead class="table-light"><tr><th>${t('Item')}</th><th>${t('Category')}</th><th class="text-end">${t('Qty')}</th><th class="text-end">${t('Unit Cost')}</th><th class="text-end">${t('Line Value')}</th><th class="text-end">${t('Book Value')}</th></tr></thead>
            <tbody id="val-tbody"></tbody>
        </table>
    </div>`;
}

export function* forecastTab(ctx: PageContext): Generator<Html> {
    const { t } = ctx.texts;
    yield html`
    <div id="fc-error" class="alert alert-danger d-none"></div>
    <div id="fc-empty" class="text-center text-muted py-3 d-none">${t('No consumption recorded yet in the forecast window.')}</div>
    <div class="il-sheet il-open table-responsive">
        <table class="table table-sm align-middle">
            <thead class="table-light"><tr><th>${t('Item')}</th><th class="text-end">${t('In Stock')}</th><th class="text-end">${t('Avg/Day')}</th><th class="text-end">${t('Days Left')}</th><th>${t('Projected Run-out')}</th></tr></thead>
            <tbody id="fc-tbody"></tbody>
        </table>
    </div>`;
}
