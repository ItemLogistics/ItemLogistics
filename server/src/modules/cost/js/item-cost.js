// Costs in the item window (server/wwwroot/js/inventory-detail.js) and the edit window (inventory-edit.js beside it). The page
// loads it only while the module is on.
itemParts.push({ module: 'cost', view: setupViewCost, edit: setupEditCost });

function moduleCurrency() { return window.costCurrency || '$'; }

function fmtMoney(n) {
    if (n == null || isNaN(n)) return '-';
    return moduleCurrency() + Number(n).toLocaleString(APP_LOCALE, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function setupEditCost(item) {
    setTabVisible('edit-tab-cost', true);
    document.getElementById('edit-cost-currency').textContent = moduleCurrency();
    document.getElementById('edit-cost-status').innerHTML = '';
    document.getElementById('edit-cost-unit').value = '';
    document.getElementById('edit-cost-purchase').value = '';
    document.getElementById('edit-cost-life').value = '';
    fetch(`/api/cost/item/${_editItemId}`).then(r => r.ok ? r.json() : null).then(c => {
        if (!c) return;
        document.getElementById('edit-cost-unit').value = c.unitCost ?? '';
        document.getElementById('edit-cost-purchase').value = c.purchaseDate || '';
        document.getElementById('edit-cost-life').value = c.usefulLifeMonths ?? '';
    }).catch(() => {});
}

async function saveCost() {
    const status = document.getElementById('edit-cost-status');
    const btn    = document.getElementById('edit-cost-save-btn');
    const unit   = parseFloat(document.getElementById('edit-cost-unit').value);
    if (isNaN(unit) || unit < 0) { status.innerHTML = `<span class="text-danger">${t('Enter a valid unit cost.')}</span>`; return; }
    const payload = {
        unitCost: unit,
        purchaseDate: document.getElementById('edit-cost-purchase').value || null,
        usefulLifeMonths: parseInt(document.getElementById('edit-cost-life').value) || null
    };
    btn.disabled = true;
    status.innerHTML = '';
    try {
        const res = await fetch(`/api/cost/item/${_editItemId}`, {
            method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload)
        });
        status.innerHTML = res.ok
            ? `<span class="text-success"><i class="bi bi-check-lg me-1"></i>${t('Saved.')}</span>`
            : `<span class="text-danger">${t('Save failed.')}</span>`;
    } catch {
        status.innerHTML = `<span class="text-danger">${t('Network error.')}</span>`;
    } finally {
        btn.disabled = false;
    }
}

// View modal: the cost tab is there when this item has a unit cost on file.
function setupViewCost(s) {
    const block = document.getElementById('modal-cost-block');
    block.classList.add('d-none');
    setTabVisible('view-tab-cost', false);
    fetch(`/api/cost/item/${s.id}`).then(r => r.ok ? r.json() : null).then(c => {
        if (!c || c.unitCost == null || s.id !== _currentItemId) return;    // another item is open by now
        document.getElementById('modal-cost-unit').textContent = fmtMoney(c.unitCost);
        document.getElementById('modal-cost-line').textContent = fmtMoney(c.unitCost * (s.quantity || 0));
        block.classList.remove('d-none');
        setTabVisible('view-tab-cost', true);
    }).catch(() => {});
}
