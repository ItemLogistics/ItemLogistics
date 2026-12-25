// The cards of the scan window: that of the scanned item with its numbers, picture, safety data and who has it, and that of a
// scanned location. What they show is in scanner.js, which comes after this file: here are only functions.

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
    if (!samePiece(currentItem, item)) {
        clearJobNumber('action-job');
        clearJobNumber('consume-job');
        ['action-qty', 'consume-qty'].forEach(function (id) { document.getElementById(id).value = '1'; });
        ['action-notes', 'consume-notes', 'checkout-client-input', 'checkout-client-id'].forEach(function (id) { document.getElementById(id).value = ''; });
    }
    clearCard(item.name);
    currentItem = lastItem = cardItem = item;
    currentScannedSku = item.sku || null;
    document.getElementById('item-meta').textContent =
        item.unit ? item.sku || '' : placeText(item) + (item.sku ? ' · ' + item.sku : '');
    var editLink = document.getElementById('item-edit-link');
    if (editLink) {
        editLink.href = '/Inventory/Edit?id=' + item.id;
        editLink.classList.remove('d-none');
    }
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
        : isReusable ? [[t('Total'), item.quantity], [t('Available'), stock, tone], [t('Checked Out'), outCount(item)]].concat(item.lostCount > 0 ? [[t('Lost'), item.lostCount, 'text-danger']] : [])
        : [[t('In Stock'), stock, tone], [t('Min Qty'), item.minimumQuantity]];
    document.getElementById('item-stats').innerHTML = figures.map(function (f) {
        return '<div><dt>' + f[0] + '</dt><dd' + (f[2] ? ' class="' + f[2] + '"' : '') + '>' + f[1] + '</dd></div>';
    }).join('') + (isReusable ? checkLine(item) : '');
    updateScanStockBadge(item);
    if (isReusable) renderReusableActions(item);
    else if (!isKit && scans) document.getElementById('consumable-actions').classList.remove('d-none');
    cameraScan.no = -1;    // the label was read for this card: drawn again after a booking, or stopped by hand, the camera stays off
}

function updateScanStockBadge(item) {
    var badge = document.getElementById('item-stock-badge');
    if (!badge) return;
    if (item.unit) { badge.className = 'il-st d-none'; return; }    // its own card says where the piece is
    var isEmpty = (item.itemType === 0 ? item.quantity : item.availableQuantity) <= 0;
    badge.className = 'il-st ' + (isEmpty ? 'il-st-bad' : item.isLowStock ? 'il-st-warn' : 'd-none');
    badge.innerHTML = '<i class="bi bi-exclamation-triangle"></i>' + (isEmpty ? t('Out of Stock') : t('Low Stock'));
}

function renderReusableActions(item) {
    var actions = document.getElementById('reusable-actions'), unit = item.unit, quantity = document.getElementById('action-qty');
    actions.classList.remove('d-none');
    actions.querySelectorAll('[data-unit], [data-need]').forEach(function (el) { el.remove(); });
    // Whoever may not book reads who has it, and nothing else. A piece (#10) is handed out alone, and only while it is there. Its
    // card has its own checkout and no other
    actions.querySelector('.il-book').classList.toggle('d-none', !scans || (unit ? !canTake(unit) || item.availableQuantity < 1 : needsSerial(item)));
    quantity.disabled = !!unit;    // one piece is one: nothing to choose, and the job number has the row to itself
    quantity.parentElement.classList.toggle('d-none', !!unit);
    document.getElementById('action-job')?.closest('.il-f').classList.toggle('il-full', !!unit);
    if (unit) {
        quantity.value = '1';
        actions.prepend(unitCard(item, { book: !!scans, manage: !!window.canManage }, { btn: 'btn il-btn', risk: 'btn il-btn il-btn-quiet il-btn-risk', row: 'btn il-btn' }, {
            open: lookupById,
            back: function (r, isLinked) { doCheckin(r.id, !!r.check, isLinked ? unit.id : null); },
            lost: function (r) { doMarkLost(r.id); }, found: function (r) { doMarkFound(r.id); }, link: function (r) { doLinkPiece(r.id, unit.id); }
        }));
    } else if (needsSerial(item) && scans) askSerial(item, actions);
    var checkouts = unit ? [] : partsLast(item.activeCheckouts || []);
    document.getElementById('active-checkouts').classList.toggle('d-none', !checkouts.length);
    document.getElementById('checkout-list').innerHTML = checkouts.map(function (c) {
        return '<div class="il-out"' + (c.installed ? ' data-record="' + c.id + '"' : '') + '><div class="il-out-say"><p><b>' + escHtml(holderText(c)) + '</b> <span>' + (c.unit ? escHtml(serialText(c)) : 'x' + c.quantity) + '</span> ' +
            '<span class="text-muted">' + window.fmtUtc(c.checkedOutAt, 'date') + '</span></p></div>' +
            (scans ? '<div class="il-out-do">' +
            (window.canManage ? '<button type="button" class="btn il-btn il-btn-quiet il-btn-risk" onclick="doMarkLost(' + c.id + ')">' + t('Mark Lost') + '</button>' : '') +
            '<button type="button" class="btn il-btn" onclick="doCheckin(' + c.id + ',' + !!c.check + ')"><i class="bi bi-box-arrow-in-down"></i>' + escHtml(returnText(c)) + '</button>' +
            '</div>' : '') + '</div>';
    }).join('');
    if (window.machineForm) machineForm.card(item, document.getElementById('active-checkouts'), { btn: 'btn il-btn', chosen: 'btn il-btn il-btn-go', input: 'form-control' }, function () { _scannerDidAction = true; });
}

// The label of the item was scanned, and every piece left has a serial number (#10). The next scan is that number: the cursor goes into
// the field, but no keyboard of a screen opens for it (sendScansTo takes the keys there), and a camera that read the label goes on
function askSerial(item, actions) {
    var note = document.createElement('p');
    note.className = 'il-note';
    note.dataset.need = '';
    note.textContent = needsSerialText(item);
    actions.prepend(note);
    if (window.matchMedia('(pointer: fine)').matches) { skuInput.focus(); skuInput.select(); }
    if (cameraScan.no === lookupNo && !scanning) startLive(cameraScan.code);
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

function showLocation(location) {
    var no = lookupNo;
    trail.show(location, function (box) { if (no === lookupNo) drawLocation(location, box); });
}
// before: the location scanned directly before this one, or null (box-card.js)
function drawLocation(location, before) {
    clearCard('');
    var box = document.getElementById('scan-location');
    box.classList.remove('d-none');
    var item = lastItem, no = lookupNo, mine = unbooked;
    showLocationCard(box, location, item,
        { title: 'fw-bold fs-5', move: 'btn il-btn il-btn-go w-100', second: 'btn il-btn w-100', row: 'btn il-btn text-start' },
        {
            open: lookupById, scans: scans, box: before,
            openBox: function (inner) { trail.end(); lookUp(t('Loading…'), inner.code, function () { return findLocation(inner.code); }); },
            sending: function () { trail.used(location); },
            moved: function (message) {
                if (lastItem === item) lastItem = null;
                if (unbooked === mine) unbooked = nothingUnbooked;
                trail.changed();
                done(message || t('{0} moved to {1}.', scanPieces.title(item), location.name));
            },
            boxMoved: done,
            failed: function (message) { showActionAlert(message || t('Action failed.')); }
        });
    // Said, and the card is drawn with what is there now
    function done(message) {
        _scannerDidAction = true;
        showActionAlert(message, 'success');
        if (no !== lookupNo) return;    // the next item was scanned meanwhile
        findLocation(location.code)
            .then(function (now) { if (no === lookupNo && now) showLocation(now); })
            .catch(function () {});
    }
}

// The number of a client's machine was scanned (#11): what is in it now
function showMachine(machine) {
    var no = lookupNo;
    apiGet('/api/machines/client/' + machine.id).then(function (now) {
        if (no !== lookupNo) return;
        clearCard('');
        var box = document.getElementById('scan-location');
        box.classList.remove('d-none');
        machineCard(box, now, { title: 'fw-bold fs-5', row: 'btn il-btn' }, { open: lookupById });
    }).catch(function (message) { if (no === lookupNo) { clearCard(''); showActionAlert(message || t('Action failed.')); } });
}
