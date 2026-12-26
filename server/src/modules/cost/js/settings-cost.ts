// Settings > Modules > Cost & Valuation (admins only): what the stock is worth, in all and for each item (../panel.ts). Loaded by the
// Settings page in that section only, while the module is on.

const valuationPart = (name: 'summary' | 'tbody' | 'error' | 'empty') => document.getElementById(`val-${name}`)!;

function drawValuation({ currency, totalValue, totalBookValue, itemsCosted, items }: Valuation): void {
    const money = (amount: number) => escHtml(currency || '$') + amount.toLocaleString(APP_LOCALE, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    const sums = [[t('Total value'), money(totalValue)], [t('Book value (after depreciation)'), money(totalBookValue)], [t('Items costed'), itemsCosted]];
    valuationPart('summary').innerHTML = sums.map(([name, sum]) => `<div class="col-auto"><div class="text-muted small">${name}</div><div class="fs-5 fw-semibold">${sum}</div></div>`).join('');
    // On a small screen the columns that have no room stand below the name
    valuationPart('tbody').innerHTML = items.map(({ name, category, quantity, unitCost, lineValue, bookValue }) => `<tr>
        <td>${escHtml(name)}<small class="d-sm-none">${escHtml(category)}</small><small class="d-sm-none">${t('Unit Cost')}: ${money(unitCost)}</small></td>
        <td class="d-none d-sm-table-cell">${escHtml(category)}</td>
        <td class="text-end">${quantity}</td>
        <td class="text-end d-none d-sm-table-cell">${money(unitCost)}</td>
        <td class="text-end">${money(lineValue)}</td>
        <td class="text-end">${money(bookValue)}</td>
    </tr>`).join('');
}

async function loadValuation(): Promise<void> {
    const show = (name: 'error' | 'empty', isShown: boolean) => valuationPart(name).classList.toggle('d-none', !isShown);
    show('error', false);
    show('empty', false);
    for (const name of ['summary', 'tbody'] as const) valuationPart(name).replaceChildren();
    try {
        const answer = await fetch('/api/cost/valuation');
        if (!answer.ok) throw new Error(`HTTP ${answer.status}`);
        const valuation = await answer.json() as Valuation;
        drawValuation(valuation);
        show('empty', valuation.items.length === 0);
    } catch {
        valuationPart('error').textContent = t('Could not load valuation.');
        show('error', true);
    }
}

void loadValuation();
