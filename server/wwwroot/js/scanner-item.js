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
        document.getElementById('scan-maintenance-warning').className = 'il-note' + (mw.cls === 'alert-danger' ? ' il-note-alarm' : '');
    }

    var isKit = item.itemType === 2, isReusable = item.itemType === 1, stock = isReusable || isKit ? item.availableQuantity : item.quantity;
    var tone = stock <= 0 ? 'text-danger' : item.isLowStock ? 'text-warning' : isReusable ? 'text-success' : '';
    // A kit has no stock of its own, and it is handed out on the Terminal or in the item window
    var figures = isKit ? [[t('Available'), stock]]
        : isReusable ? [[t('Total'), item.quantity], [t('Available'), stock, tone], [t('Out'), outCount(item)]].concat(item.lostCount > 0 ? [[t('Lost'), item.lostCount, 'text-danger']] : [])
        : [[t('In Stock'), stock, tone], [t('Min Qty'), item.minimumQuantity]];
    document.getElementById('item-stats').innerHTML = figures.map(function (f) {
        return '<div><dt>' + f[0] + '</dt><dd' + (f[2] ? ' class="' + f[2] + '"' : '') + '>' + f[1] + '</dd></div>';
    }).join('') + (isReusable ? checkLine(item) : '');
    updateScanStockBadge(item);
    if (isReusable) renderReusableActions(item);
    else if (!isKit) document.getElementById('consumable-actions').classList.remove('d-none');
}

function updateScanStockBadge(item) {
    var badge = document.getElementById('item-stock-badge');
    if (!badge) return;
    var isEmpty = (item.itemType === 0 ? item.quantity : item.availableQuantity) <= 0;
    badge.className = 'il-st ' + (isEmpty ? 'il-st-bad' : item.isLowStock ? 'il-st-warn' : 'd-none');
    badge.innerHTML = '<i class="bi bi-exclamation-triangle"></i>' + (isEmpty ? t('Out of Stock') : t('Low Stock'));
}

function renderReusableActions(item) {
    document.getElementById('reusable-actions').classList.remove('d-none');
    var checkouts = item.activeCheckouts || [];
    document.getElementById('active-checkouts').classList.toggle('d-none', !checkouts.length);
    document.getElementById('checkout-list').innerHTML = checkouts.map(function (c) {
        return '<div class="il-out"><div class="il-out-say"><p><b>' + escHtml(holderText(c)) + '</b> <span>x' + c.quantity + '</span> ' +
            '<span class="text-muted">' + window.fmtUtc(c.checkedOutAt, 'date') + '</span></p></div>' +
            '<div class="il-out-do">' +
            '<button type="button" class="btn il-btn il-btn-quiet il-btn-risk" onclick="doMarkLost(' + c.id + ')">' + t('Mark Lost') + '</button>' +
            '<button type="button" class="btn il-btn" onclick="doCheckin(' + c.id + ',' + !!c.check + ')"><i class="bi bi-box-arrow-in-down"></i>' + escHtml(returnText(c)) + '</button>' +
            '</div></div>';
    }).join('');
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
