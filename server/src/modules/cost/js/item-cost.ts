// Costs in the item window (inventory-detail) and the edit window (inventory-edit). The page loads it only while the module is on.
itemParts.push({ module: 'cost', view: showItemCost, edit: editItemCost });

const costField = (name: string) => document.getElementById(`edit-cost-${name}`) as HTMLInputElement;

/** An amount as the language of the page writes it, with the sign as it was entered: 1.234,50 € or €1,234.50. */
function costText(amount: number, sign = window.costCurrency): string {
    const number = amount.toLocaleString(APP_LOCALE, { minimumFractionDigits: 2, maximumFractionDigits: 2 }), shown = sign || '$';
    return /^de\b/.test(APP_LOCALE) ? `${number}\u00a0${shown}` : shown + number;
}

const decimalPoint = () => (1.5).toLocaleString(APP_LOCALE).charAt(1);
/**
 * The number somebody typed; NaN when it is none, or could be meant as another one: both a comma and a point stand before decimals, but the
 * one the page itself does not use for them not before exactly three digits, which could be thousands (1.234 on a German page).
 */
function typedCost(text: string): number {
    const m = /^(\d*)(?:([.,])(\d*))?$/.exec(text.trim());
    if (m === null || !/\d/.test(text) || (m[2] !== undefined && m[2] !== decimalPoint() && m[3]!.length === 3)) return NaN;
    return Number(`${m[1]}.${m[3] ?? ''}`);
}

/** The cost on file of an item; null: there is none, or no answer. */
async function readItemCost(itemId: number | null): Promise<ItemCost | null> {
    try {
        const answer = await fetch(`/api/cost/item/${itemId}`);
        return answer.ok ? await answer.json() as ItemCost | null : null;
    } catch { return null; }    // also an answer without a body
}

/** The tab is there for an item with a cost: that of one piece, and of all there are, with what is set aside of a consumable (#454), as the valuation counts it. */
async function showItemCost({ id, quantity, setAside }: ItemDetails): Promise<void> {
    const show = (isOn: boolean) => {
        document.getElementById('modal-cost-block')!.classList.toggle('d-none', !isOn);
        setTabVisible('view-tab-cost', isOn);
    };
    show(false);
    const unit = (await readItemCost(id))?.unitCost;
    if (unit == null || id !== _currentItemId) return;    // another item is open by now
    document.getElementById('modal-cost-unit')!.textContent = costText(unit);
    document.getElementById('modal-cost-line')!.textContent = costText(unit * (quantity + (setAside ? asideCount({ setAside }) : 0)));
    show(true);
}

async function editItemCost(): Promise<void> {
    const itemId = _editItemId;
    const fillIn = (cost: ItemCost | null) => {
        costField('unit').value = cost?.unitCost.toLocaleString(APP_LOCALE, { useGrouping: false, maximumFractionDigits: 20 }) ?? '';
        costField('purchase').value = cost?.purchaseDate ?? '';
        costField('life').value = String(cost?.usefulLifeMonths ?? '');
    };
    setTabVisible('edit-tab-cost', true);
    costField('currency').textContent = window.costCurrency || '$';
    sayCost('');
    fillIn(null);
    const cost = await readItemCost(itemId);
    if (cost && itemId === _editItemId) fillIn(cost);
}

/** Beside the button; look: danger or success */
function sayCost(text: string, look = ''): void {
    const mark = look === 'success' ? '<i class="bi bi-check-lg me-1"></i>' : '';
    costField('status').innerHTML = text && `<span class="text-${look}">${mark}${text}</span>`;
}

async function saveCost(): Promise<void> {
    const button = costField('save-btn'), unitCost = typedCost(costField('unit').value);
    if (Number.isNaN(unitCost)) { sayCost(t('Enter the unit cost as a number without thousands separators, such as {0}.', `1234${decimalPoint()}50`), 'danger'); return; }
    if (isWrongDate(costField('purchase'))) { sayCost(t('The purchase date is not a valid date.'), 'danger'); return; }
    button.disabled = true;
    sayCost('');
    try {
        const { ok } = await fetch(`/api/cost/item/${_editItemId}`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ unitCost, purchaseDate: costField('purchase').value || null, usefulLifeMonths: parseInt(costField('life').value) || null }) });
        if (ok) sayCost(t('Saved.'), 'success'); else sayCost(t('Save failed.'), 'danger');
    } catch { sayCost(t('Network error.'), 'danger'); }
    button.disabled = false;
}
