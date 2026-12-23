// The card of the item on the Terminal: its numbers, warnings and who has it. What it shows is in terminal.js, which comes
// after this file: here are only functions.

function loadItem(item) {
    currentItem = lastItem = cardItem = item;
    hideAllCards();
    $('term-result').classList.remove('d-none');
    $('term-item-name').textContent = item.name;
    $('term-item-meta').textContent = (item.location || '') + (item.sku ? ' · ' + item.sku : '');

    // Scan warning
    if (item.scanWarning) {
        $('term-warning-text').textContent = item.scanWarning;
        $('term-warning').classList.remove('d-none');
    } else {
        $('term-warning').classList.add('d-none');
    }

    var mw = maintenanceWarning(item);
    $('term-maintenance-warning').classList.add('d-none');
    if (mw) {
        $('term-maintenance-text').textContent = mw.text;
        $('term-maintenance-warning').className = 'alert ' + mw.cls + ' py-2 px-3 fs-6';
    }

    updateStockBadge(item);

    var statsEl = $('term-stats');
    var isReusable = item.itemType === 1;
    var isKit = item.itemType === 2;
    var avail = (isReusable || isKit) ? item.availableQuantity : item.quantity;
    var outOfStock = avail <= 0;

    // Prominent out-of-stock banner at the top of the card.
    if (outOfStock) {
        $('term-stock-warning-text').textContent = isKit
            ? t('No complete kits available right now.')
            : isReusable
                ? t('Out of stock - no units are available to check out.')
                : t('Out of stock - there is nothing left to use.');
        $('term-stock-warning').classList.remove('d-none');
    } else {
        $('term-stock-warning').classList.add('d-none');
    }

    if (isKit) {
        statsEl.innerHTML =
            statCell(item.buildableQuantity, t('Kits'), item.buildableQuantity > 0 ? 'text-success' : 'text-danger') +
            statCell((item.components || []).length, t('Items'), 'text-muted');
        $('term-reusable').classList.add('d-none');
        $('term-consumable').classList.add('d-none');
        // With the kits module off the panel is only there to bring back kits that are still out
        $('term-kit').classList.toggle('d-none', !kitsOn() && !(item.activeKitCheckouts || []).length);
        renderKitTerminal(item);
    } else if (isReusable) {
        var html =
            statCell(item.quantity, t('Total'), '') +
            statCell(item.availableQuantity, t('Available'), 'text-success') +
            statCell(outCount(item), t('Out'), 'text-warning');
        if (item.lostCount > 0) html += statCell(item.lostCount, t('Lost'), 'text-danger');
        statsEl.innerHTML = html + checkLine(item);
        $('term-reusable').classList.remove('d-none');
        $('term-consumable').classList.add('d-none');
        $('term-kit').classList.add('d-none');
        renderActive(item);
        resetCheckoutInputs();
        // Nothing available means nothing to hand out.
        $('term-checkout-btn').disabled = outOfStock;
    } else {
        var healthCls = item.quantity <= 0 ? 'text-danger' : (item.isLowStock ? 'text-warning' : '');
        statsEl.innerHTML =
            statCell(item.quantity, t('In Stock'), healthCls) +
            statCell(item.minimumQuantity, t('Min Qty'), 'text-muted');
        $('term-reusable').classList.add('d-none');
        $('term-consumable').classList.remove('d-none');
        $('term-kit').classList.add('d-none');
        $('term-adjust-qty').value = '1';
        clearJobNumber('term-adjust-job');
        // Can't use stock that isn't there; restock (+) stays enabled.
        $('term-consume-btn').disabled = outOfStock;
    }
}

function statCell(value, label, cls) {
    return '<div class="col-4"><div class="term-stat border">' +
        '<div class="term-stat-value ' + cls + '">' + value + '</div>' +
        '<div class="term-stat-label text-muted">' + label + '</div></div></div>';
}

function updateStockBadge(item) {
    var badge = $('term-stock-badge');
    var avail = (item.itemType === 1 || item.itemType === 2) ? item.availableQuantity : item.quantity;
    if (avail <= 0) { badge.className = 'badge fs-6 bg-danger'; badge.textContent = t('Out of stock'); }
    else if (item.isLowStock) { badge.className = 'badge fs-6 bg-warning text-dark'; badge.textContent = t('Low stock'); }
    else { badge.className = 'badge fs-6 d-none'; badge.textContent = ''; }
}

function renderActive(item) {
    var checkouts = item.activeCheckouts || [];
    var box = $('term-active');
    var list = $('term-active-list');
    if (!checkouts.length) { box.classList.add('d-none'); list.innerHTML = ''; return; }
    box.classList.remove('d-none');
    list.innerHTML = checkouts.map(function (c) {
        return '<div class="d-flex align-items-center justify-content-between border rounded p-2 mb-2 term-co-item">' +
            '<div><span class="fw-semibold">' + esc(holderText(c)) + '</span>' +
            '<span class="text-muted ms-1">×' + c.quantity + '</span>' +
            '<div class="text-muted small">' + window.fmtUtc(c.checkedOutAt, 'date') + '</div></div>' +
            '<button class="btn btn-success term-btn px-3" onclick="termCheckin(' + c.id + ',' + !!c.check + ')">' +
            '<i class="bi bi-box-arrow-in-down me-1"></i>' + returnText(c) + '</button>' +
            '</div>';
    }).join('');
}

function resetCheckoutInputs() {
    $('term-client-input').value = '';
    $('term-client-id').value = '';
    $('term-client-dd').classList.add('d-none');
    $('term-co-qty').value = '1';
    clearJobNumber('term-co-job');
    clearJobNumber('term-adjust-job');
}
