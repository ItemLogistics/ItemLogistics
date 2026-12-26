// Reports > Inventory Valuation: fills the totals and the table from /api/cost/valuation. Loaded by
// server/src/modules/reports/view/page.ts on that tab only, while the cost module is on.
(async () => {
    const part = (name: string) => document.getElementById(`val-${name}`)!, show = (name: string) => part(name).classList.remove('d-none');
    let costs: Valuation;
    try { costs = await apiGet<Valuation>('/api/cost/valuation'); }
    catch { part('error').textContent = t('Could not load valuation.'); show('error'); return; }

    const sign = escHtml(costs.currency || '$'), decimals = { minimumFractionDigits: 2, maximumFractionDigits: 2 };
    const money = (amount: number) => sign + amount.toLocaleString(APP_LOCALE, decimals);
    const total = (name: string, value: string | number) => `<div class="col-auto"><div class="text-muted small">${name}</div><div class="fs-5 fw-semibold">${value}</div></div>`;
    part('summary').innerHTML = total(t('Total value'), money(costs.totalValue)) + total(t('Book value'), money(costs.totalBookValue)) + total(t('Items costed'), costs.itemsCosted);
    if (costs.items.length === 0) { show('empty'); return; }
    part('tbody').innerHTML = costs.items.map(({ name, category, quantity, unitCost, lineValue, bookValue }) => {
        const numbers = [quantity, money(unitCost), money(lineValue), money(bookValue)].map(number => `<td class="text-end">${number}</td>`);
        return `<tr><td>${escHtml(name)}</td><td>${escHtml(category)}</td>${numbers.join('')}</tr>`;
    }).join('');
})();
