// Costs in the item window (inventory-detail) and the edit window (inventory-edit). The page loads it only while the module is on.
itemParts.push({ module: 'cost', view: showItemCost, edit: editItemCost });

const costField = (name: string) => document.getElementById(`edit-cost-${name}`) as HTMLInputElement;
const costSign = () => window.costCurrency || '$';

/** The cost on file of an item; null: there is none, or no answer. */
async function readItemCost(itemId: number | null): Promise<ItemCost | null> {
    try {
        const answer = await fetch(`/api/cost/item/${itemId}`);
        return answer.ok ? await answer.json() as ItemCost | null : null;
    } catch { return null; }    // also an answer without a body
}

/** The tab is there for an item with a cost: that of one piece, and of all there are. */
async function showItemCost({ id, quantity }: ItemDetails): Promise<void> {
    const show = (isOn: boolean) => {
        document.getElementById('modal-cost-block')!.classList.toggle('d-none', !isOn);
        setTabVisible('view-tab-cost', isOn);
    };
    show(false);
    const unit = (await readItemCost(id))?.unitCost;
    if (unit == null || id !== _currentItemId) return;    // another item is open by now
    const money = (amount: number) => costSign() + amount.toLocaleString(APP_LOCALE, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    document.getElementById('modal-cost-unit')!.textContent = money(unit);
    document.getElementById('modal-cost-line')!.textContent = money(unit * quantity);
    show(true);
}

async function editItemCost(): Promise<void> {
    const itemId = _editItemId;
    const fillIn = (cost: ItemCost | null) => {
        costField('unit').value = String(cost?.unitCost ?? '');
        costField('purchase').value = cost?.purchaseDate ?? '';
        costField('life').value = String(cost?.usefulLifeMonths ?? '');
    };
    setTabVisible('edit-tab-cost', true);
    costField('currency').textContent = costSign();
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
    const button = costField('save-btn'), unitCost = parseFloat(costField('unit').value);
    if (!(unitCost >= 0)) { sayCost(t('Enter a valid unit cost.'), 'danger'); return; }
    button.disabled = true;
    sayCost('');
    try {
        const { ok } = await fetch(`/api/cost/item/${_editItemId}`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ unitCost, purchaseDate: costField('purchase').value || null, usefulLifeMonths: parseInt(costField('life').value) || null }) });
        if (ok) sayCost(t('Saved.'), 'success'); else sayCost(t('Save failed.'), 'danger');
    } catch { sayCost(t('Network error.'), 'danger'); }
    button.disabled = false;
}
