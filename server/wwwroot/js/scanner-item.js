// The card of the scanned item in the scan window: its numbers, picture, safety data and who has it. What it shows is in
// scanner.js, which comes after this file: here are only functions.

// SDS ("hazmat") module: show a Safety section (signal word + GHS pictograms) for the scanned item.
function clearScanSafety() {
    var section = document.getElementById('scan-sds-section');
    if (section) section.classList.add('d-none');
    var sig = document.getElementById('scan-sds-signal');
    if (sig) { sig.classList.add('d-none'); sig.textContent = ''; }
    var pic = document.getElementById('scan-sds-pictograms');
    if (pic) pic.innerHTML = '';
}

function loadScanSafety(itemId) {
    clearScanSafety();
    var section = document.getElementById('scan-sds-section');
    if (!section || !(window.modules && window.modules.sds)) return;
    fetch('/api/sds/item/' + itemId, { credentials: 'include' })
        .then(function (r) { return r.ok ? r.json() : []; })
        .then(function (rows) {
            rows = rows || [];
            if (!rows.length || !currentItem || currentItem.id !== itemId) return;
            var signal = (rows.find(function (r) { return r.signalWord; }) || {}).signalWord;
            var pics = rows.map(function (r) { return r.pictograms || ''; }).filter(Boolean).join('; ');
            window.applySignalBadge(document.getElementById('scan-sds-signal'), signal);
            var n = window.renderPictograms(document.getElementById('scan-sds-pictograms'), pics, 28);
            if (signal || n > 0) section.classList.remove('d-none');
        })
        .catch(function () {});
}

function loadItemStatus(item) {
    // What was typed for one item must not be booked on the next one
    if (!currentItem || currentItem.id !== item.id) {
        clearJobNumber('action-job');
        clearJobNumber('consume-job');
        ['action-qty', 'consume-qty'].forEach(function (id) { document.getElementById(id).value = '1'; });
        ['action-notes', 'consume-notes', 'checkout-client-input', 'checkout-client-id'].forEach(function (id) { document.getElementById(id).value = ''; });
    }
    clearCard(item.name);
    currentItem = lastItem = cardItem = item;
    currentScannedSku = item.sku || null;
    document.getElementById('item-meta').textContent =
        (item.location || '') + (item.sku ? ' · ' + item.sku : '');
    var editLink = document.getElementById('item-edit-link');
    editLink.href = '/Inventory/Edit?id=' + item.id;
    editLink.classList.remove('d-none');
    loadScanSafety(item.id);
    updateItemImage(item);

    if (item.scanWarning) {
        document.getElementById('scan-warning-text').textContent = item.scanWarning;
        document.getElementById('scan-warning').classList.remove('d-none');
    }

    var mw = maintenanceWarning(item);
    if (mw) {
        document.getElementById('scan-maintenance-text').textContent = mw.text;
        document.getElementById('scan-maintenance-warning').className = 'alert ' + mw.cls + ' py-2 px-3 mb-2';
    }

    var stats = document.getElementById('item-stats');
    if (item.itemType === 1) {
        stats.className = 'row g-2 text-center small';
        var statsHtml =
            '<div class="col-4"><div class="border rounded p-1"><div class="fw-bold">' + item.quantity + '</div><div class="text-muted">' + t('Total') + '</div></div></div>' +
            '<div class="col-4"><div class="border rounded p-1 border-success"><div class="fw-bold text-success">' + item.availableQuantity + '</div><div class="text-muted">' + t('Available') + '</div></div></div>' +
            '<div class="col-4"><div class="border rounded p-1 border-warning"><div class="fw-bold text-warning">' + outCount(item) + '</div><div class="text-muted">' + t('Out') + '</div></div></div>';
        if (item.lostCount > 0) {
            statsHtml += '<div class="col-4"><div class="border rounded p-1 border-danger"><div class="fw-bold text-danger">' + item.lostCount + '</div><div class="text-muted">' + t('Lost') + '</div></div></div>';
        }
        stats.innerHTML = statsHtml + checkLine(item);
        updateScanStockBadge(item);
        renderReusableActions(item);
    } else if (item.itemType === 2) {
        // A kit has no stock of its own, and it is handed out on the Terminal or in the inventory list
        stats.className = 'd-flex flex-wrap gap-2';
        stats.innerHTML = '<div class="stat-cell text-center"><div class="stat-cell-value">' + item.availableQuantity + '</div><div class="stat-cell-label">' + t('Available') + '</div></div>';
        updateScanStockBadge(item);
    } else {
        // Mimic the consumable detail view: stat cells + a single − / + stepper.
        var healthCls = item.quantity <= 0 ? 'text-danger' : (item.isLowStock ? 'text-warning' : '');
        stats.className = 'd-flex flex-wrap gap-2';
        stats.innerHTML =
            '<div class="stat-cell text-center"><div class="stat-cell-value ' + healthCls + '">' + item.quantity + '</div><div class="stat-cell-label">' + t('In Stock') + '</div></div>' +
            '<div class="stat-cell text-center"><div class="stat-cell-value text-muted">' + item.minimumQuantity + '</div><div class="stat-cell-label">' + t('Min Qty') + '</div></div>';
        updateScanStockBadge(item);
        document.getElementById('consumable-actions').classList.remove('d-none');
    }
}

function updateScanStockBadge(item) {
    var badge = document.getElementById('item-stock-badge');
    if (!badge) return;
    var avail = item.itemType === 0 ? item.quantity : item.availableQuantity;
    if (avail <= 0) {
        badge.className = 'badge bg-danger';
        badge.textContent = t('Out of Stock');
    } else if (item.isLowStock) {
        badge.className = 'badge bg-warning text-dark';
        badge.textContent = t('Low Stock');
    } else {
        badge.className = 'badge d-none';
        badge.textContent = '';
    }
}

function renderReusableActions(item) {
    document.getElementById('reusable-actions').classList.remove('d-none');
    var checkouts = item.activeCheckouts || [];
    var listEl    = document.getElementById('checkout-list');
    var activeEl  = document.getElementById('active-checkouts');
    if (checkouts.length > 0) {
        activeEl.classList.remove('d-none');
        listEl.innerHTML = checkouts.map(function (c) {
            return '<div class="d-flex align-items-center justify-content-between border rounded p-1 mb-1 small">' +
                '<div><span class="fw-semibold">' + escHtml(holderText(c)) + '</span>' +
                '<span class="text-muted ms-1">x' + c.quantity + '</span>' +
                '<div class="text-muted" style="font-size:0.7rem">' + window.fmtUtc(c.checkedOutAt, 'date') + '</div></div>' +
                '<div class="d-flex gap-1">' +
                '<button class="btn btn-xs btn-outline-success py-0 px-1" onclick="doCheckin(' + c.id + ',' + !!c.check + ')" title="' + escHtml(returnText(c)) + '"><i class="bi bi-box-arrow-in-down"></i></button>' +
                '<button class="btn btn-xs btn-outline-danger py-0 px-1" onclick="doMarkLost(' + c.id + ')" title="' + escHtml(t('Mark Lost')) + '"><i class="bi bi-x-circle"></i></button>' +
                '</div></div>';
        }).join('');
    } else {
        activeEl.classList.add('d-none');
    }
}

window.showMetadataInfo = function () {
    if (!(window.modules && window.modules.lookup)) return;
    // The window it is asked for in: the scan window keeps its item when it is closed
    var item = modalEl.classList.contains('show') ? currentItem : _currentItemData;
    if (!item) return;
    var img = document.getElementById('metadata-info-image');
    var placeholder = document.getElementById('metadata-info-placeholder');
    var brand = document.getElementById('metadata-info-brand');
    var category = document.getElementById('metadata-info-category');
    var desc = document.getElementById('metadata-info-description');

    if (item.metadataImageUrl) {
        img.src = item.metadataImageUrl;
        img.style.display = 'block';
        if (placeholder) placeholder.style.display = 'none';
    } else {
        img.style.display = 'none';
        if (placeholder) placeholder.style.display = 'block';
    }

    brand.textContent = item.metadataBrand || t('Not available');
    category.textContent = item.metadataCategory || t('Not available');
    desc.textContent = item.metadataDescription || t('Not available');

    bootstrap.Modal.getOrCreateInstance(document.getElementById('metadataInfoModal')).show();
};

function updateItemImage(item) {
    var container = document.getElementById('item-image-container');
    var img = document.getElementById('item-image');

    if (window.modules && window.modules.lookup && item.metadataImageUrl) {
        img.src = item.metadataImageUrl;
        container.classList.remove('d-none');
    } else {
        container.classList.add('d-none');
    }
}
