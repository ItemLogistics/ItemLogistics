// Reports > Valuation and Forecast (#65 step 9): empty tables that
// reports-valuation.js and reports-forecast.js fill from /api/cost/valuation and /api/forecast.
import type { PageContext } from '../../../pages/context.ts';
import { html, type Html } from '../../../pages/html.ts';
import { failure, slot } from '../../../pages/parts.ts';
import { NUMBER, tableToFill, type Column } from '../../../pages/table.ts';

const sheetToFill = (columns: readonly Column[], rows: string): Html => html`
    <div class="il-sheet il-open table-responsive">${tableToFill(columns, rows, 'table-sm align-middle')}
    </div>`;
const nothing = (id: string, text: string): Html => html`<div id="${id}" class="text-center text-muted py-3 d-none">${text}</div>`;

export function* valuationTab(ctx: PageContext): Generator<Html> {
    const { t } = ctx.texts;
    yield html`${failure('val-error')}${slot('val-summary', 'row g-3 mb-3')}${nothing('val-empty', t('No item costs recorded yet.'))}`;
    yield sheetToFill([[t('Item')], [t('Category')], [t('Qty'), NUMBER], [t('Unit Cost'), NUMBER], [t('Line Value'), NUMBER], [t('Book Value'), NUMBER]], 'val-tbody');
}

export function* forecastTab(ctx: PageContext): Generator<Html> {
    const { t } = ctx.texts;
    yield html`${failure('fc-error')}${nothing('fc-empty', t('No consumption recorded yet in the forecast window.'))}`;
    yield sheetToFill([[t('Item')], [t('In Stock'), NUMBER], [t('Avg/Day'), NUMBER], [t('Days Left'), NUMBER], [t('Projected Run-out')]], 'fc-tbody');
}
