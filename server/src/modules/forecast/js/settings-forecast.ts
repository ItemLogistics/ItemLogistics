// Settings > Modules > Consumption Forecasting (admins only): how long each item will last (../panel.ts). Loaded by the Settings page in
// that section only, while the module is on.

const forecastPart = (name: 'tbody' | 'error' | 'empty') => document.getElementById(`fc-${name}`)!;

function forecastRow({ name, quantity, avgDailyUse, daysRemaining, runOutDate }: ForecastItem): string {
    const perDay = avgDailyUse.toLocaleString(APP_LOCALE, { minimumFractionDigits: 2, maximumFractionDigits: 2, useGrouping: false }), days = Math.round(daysRemaining);
    // In two weeks or less: the mark beside the number says so, too
    const marked = `<span class="il-st il-st-bad"><i class="bi bi-exclamation-triangle" aria-hidden="true"></i>${days}</span>`;
    return `<tr>
        <td>${escHtml(name)}</td>
        <td class="text-end">${quantity}</td>
        <td class="text-end">${perDay}</td>
        <td class="text-end">${daysRemaining <= 14 ? marked : days}</td>
        <td>${new Date(runOutDate).toLocaleDateString(APP_LOCALE)}</td>
    </tr>`;
}

async function loadForecast(): Promise<void> {
    const show = (name: 'error' | 'empty', isShown: boolean) => forecastPart(name).classList.toggle('d-none', !isShown);
    show('error', false);
    show('empty', false);
    forecastPart('tbody').replaceChildren();
    try {
        const answer = await fetch('/api/forecast');
        if (!answer.ok) throw new Error(`HTTP ${answer.status}`);
        const items = await answer.json() as ForecastItem[];
        forecastPart('tbody').innerHTML = items.map(forecastRow).join('');
        show('empty', items.length === 0);
    } catch {
        forecastPart('error').textContent = t('Could not load forecast.');
        show('error', true);
    }
}

void loadForecast();
