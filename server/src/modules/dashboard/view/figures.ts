// The top of the overview (#199): what the page is, the day it is about, and the four figures. "Low Stock" and "Checked Out"
// lead to those items in the inventory list, which everybody may open.
import type { PageContext } from '../../../pages/context.ts';
import { html, type Html } from '../../../pages/html.ts';
import type { DashboardSummary } from '../summary.ts';

/** "Thursday, December 24" of a day yyyy-MM-dd. */
const dayName = (lang: string, day: string): string =>
    new Intl.DateTimeFormat(lang, { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long' }).format(Date.parse(day));

export function figures({ lang, t }: PageContext['texts'], s: DashboardSummary, day: string): Html {
    return html`
<div class="il-day">
    <div>
        <h1>${t('To do today')}</h1>
        <p><time id="day" datetime="${day}">${dayName(lang, day)}</time></p>
    </div>
    <div class="il-sums" data-fresh="figures">
        <div><b class="il-num">${s.totalItems}</b><span>${t('Items')}</span></div>
        <div><b class="il-num">${s.totalQuantity}</b><span>${t('Total Quantity')}</span></div>
        <a href="/Inventory?state=low"><b class="il-num">${s.lowStock.count}</b><span>${t('Low Stock')}</span></a>
        <a href="/Inventory?state=out"><b class="il-num">${s.checkedOutCount}</b><span>${t('Checked Out')}</span>${s.inCheckCount === 0 ? '' : html`<small>${t('In check: {0}', s.inCheckCount)}</small>`}${s.setAsideCount === 0 ? '' : html`<small>${t('Set aside: {0}', s.setAsideCount)}</small>`}${s.installedCount === 0 ? '' : html`<small>${t('Installed: {0}', s.installedCount)}</small>`}</a>
    </div>
</div>`;
}
