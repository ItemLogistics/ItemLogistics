// Reports > Consumption Forecast: fills the table from /api/forecast. Loaded by server/src/modules/reports/view/page.ts
// on that tab only, while the forecast module is on.
(async () => {
    const SOON_DAYS = 14, part = (name: string) => document.getElementById(`fc-${name}`)!;
    const perDay = new Intl.NumberFormat(APP_LOCALE, { minimumFractionDigits: 2, useGrouping: false });

    function rowHtml({ name, quantity, avgDailyUse, daysRemaining, runOutDate }: ForecastItem): string {
        const isSoon = daysRemaining <= SOON_DAYS, days = Math.round(daysRemaining);
        const left = isSoon ? `<span class="il-st il-st-bad"><i class="bi bi-exclamation-triangle" aria-hidden="true"></i>${days}</span>` : days;
        const numbers = [quantity, perDay.format(Number(avgDailyUse.toFixed(2))), left].map(number => `<td class="text-end">${number}</td>`).join('');
        return `<tr${isSoon ? ' class="fw-semibold"' : ''}><td>${escHtml(name)}</td>${numbers}<td>${new Date(runOutDate).toLocaleDateString(APP_LOCALE)}</td></tr>`;
    }

    let items: ForecastItem[];
    try { items = await apiGet<ForecastItem[]>('/api/forecast'); }
    catch { part('error').textContent = t('Could not load forecast.'); part('error').classList.remove('d-none'); return; }
    if (items.length === 0) part('empty').classList.remove('d-none');
    else part('tbody').innerHTML = items.map(rowHtml).join('');
})();
