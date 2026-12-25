// The card of the item on the Terminal: its numbers, warnings and who has it. What it shows is in terminal.js, which comes
// after this file: here are only functions.

function loadItem(item) {
    currentItem = lastItem = cardItem = item;
    hideAllCards();
    $('term-result').classList.remove('d-none');
    $('term-item-name').textContent = item.name;
    $('term-item-meta').textContent = item.unit ? item.sku || '' : placeText(item) + (item.sku ? ' · ' + item.sku : '');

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
    if (outOfStock && !item.unit) {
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
        // The stock bar (item-level.js), and the figures with its patterns, which say the same
        var bar = levelHtml(item), sw = function (part) { return bar && '<i class="il-sw il-level-' + part + '"></i>'; };
        var html = bar && '<div class="col-12 term-level">' + bar + (item.minimumQuantity > 0 ? '<span>' + sw('min') + t('Min Qty') + ' ' + item.minimumQuantity + '</span>' : '') + '</div>';
        html += statCell(item.quantity, t('Total'), '') +
            statCell(sw('on') + item.availableQuantity, t('Available'), outOfStock ? 'text-danger' : item.isLowStock ? 'text-warning' : 'text-success') +
            statCell(sw('out') + outCount(item), t('Checked Out'), '');
        if (item.outForMaintenanceCount > 0) html += statCell(sw('maint') + item.outForMaintenanceCount, t('In maintenance'), '');
        if (item.lostCount > 0) html += statCell(sw('lost') + item.lostCount, t('Lost'), 'text-danger');
        statsEl.innerHTML = html + checkLine(item);
        $('term-reusable').classList.remove('d-none');
        $('term-consumable').classList.add('d-none');
        $('term-kit').classList.add('d-none');
        renderActive(item);
        resetCheckoutInputs();
        showPiece(item);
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
    cameraScan.no = -1;    // the label was read for this card: drawn again after a booking, or stopped by hand, the camera stays off
}

function statCell(value, label, cls) {
    return '<div class="col-4"><div class="term-stat border">' +
        '<div class="term-stat-value ' + cls + '">' + value + '</div>' +
        '<div class="term-stat-label text-muted">' + label + '</div></div></div>';
}

function updateStockBadge(item) {
    var badge = $('term-stock-badge');
    var avail = (item.itemType === 1 || item.itemType === 2) ? item.availableQuantity : item.quantity;
    if (item.unit) { badge.className = 'badge fs-6 d-none'; badge.textContent = ''; }    // its own card says where the piece is
    else if (avail <= 0) { badge.className = 'badge fs-6 bg-danger'; badge.textContent = t('Out of stock'); }
    else if (item.isLowStock) { badge.className = 'badge fs-6 bg-warning text-dark'; badge.textContent = t('Low stock'); }
    else { badge.className = 'badge fs-6 d-none'; badge.textContent = ''; }
}

function renderActive(item) {
    var checkouts = item.unit ? [] : partsLast(item.activeCheckouts || []);    // a piece has its own card
    var box = $('term-active');
    var list = $('term-active-list');
    if (!checkouts.length) { box.classList.add('d-none'); list.innerHTML = ''; return; }
    box.classList.remove('d-none');
    list.innerHTML = checkouts.map(function (c) {
        return '<div class="d-flex align-items-center justify-content-between border rounded p-2 mb-2 term-co-item' + (c.installed ? ' flex-wrap gap-2" data-record="' + c.id : '') + '">' +
            '<div><span class="fw-semibold">' + esc(holderText(c)) + '</span>' +
            '<span class="text-muted ms-1">' + (c.unit ? esc(serialText(c)) : '×' + c.quantity) + '</span>' +
            '<div class="text-muted small">' + window.fmtUtc(c.checkedOutAt, 'date') + '</div></div>' +
            '<button class="btn btn-success term-btn px-3" onclick="termCheckin(' + c.id + ',' + !!c.check + ')">' +
            '<i class="bi bi-box-arrow-in-down me-1"></i>' + returnText(c) + '</button>' +
            '</div>';
    }).join('');
}

// One piece with a serial number (#10): its card, and the checkout for it alone while it is there. On the card of an item whose
// pieces on the shelf all have a number: ask for one. The next scan is that number: the cursor goes into the field, but no keyboard of a
// screen opens for it (sendScansTo takes the keys there), and a camera that read the label goes on
function showPiece(item) {
    var box = $('term-reusable'), unit = item.unit, manage = !!$('term-restock-btn');
    box.querySelectorAll('[data-unit], [data-need]').forEach(function (el) { el.remove(); });
    if (window.machineForm) machineForm.card(item, $('term-active'), { btn: 'btn btn-outline-secondary term-btn', chosen: 'btn btn-primary term-btn', input: 'form-control term-input' }, function () {});
    $('term-checkout-box').classList.toggle('d-none', unit ? !canTake(unit) || item.availableQuantity < 1 : needsSerial(item));
    var stepper = $('term-co-qty').parentElement;    // one piece is one: nothing to choose
    stepper.parentElement.classList.toggle('d-none', !!unit);
    stepper.querySelectorAll('button, input').forEach(function (el) { el.disabled = !!unit; });
    if (unit) {
        box.prepend(unitCard(item, { book: true, manage: manage }, { btn: 'btn btn-success term-btn px-3', row: 'btn btn-outline-secondary term-btn' }, {
            open: termPick,
            back: function (r, isLinked) { termCheckin(r.id, !!r.check, isLinked ? unit.id : null); },
            found: function (r) { termOnPiece('/api/inventory/found', { recordId: r.id, notes: null }, t('Marked as found.')); },
            link: function (r) { termOnPiece('/api/inventory/units/link', { id: unit.id, recordId: r.id }, t('Changes saved.')); }
        }));
        return;
    }
    if (!needsSerial(item)) return;
    var note = document.createElement('div');
    note.className = 'alert alert-info py-3 px-3 fs-5';
    note.dataset.need = '';
    note.textContent = needsSerialText(item);
    box.prepend(note);
    if (window.matchMedia('(pointer: fine)').matches) { searchInput.focus(); searchInput.select(); }
    if (cameraScan.no === lookupNo) termStartScan(cameraScan.code);
}

function resetCheckoutInputs() {
    $('term-client-input').value = '';
    $('term-client-id').value = '';
    $('term-client-dd').classList.add('d-none');
    $('term-co-qty').value = '1';
    clearJobNumber('term-co-job');
    clearJobNumber('term-adjust-job');
}

// The number of a client's machine was scanned (#11): what is in it now
function showMachine(machine) {
    var no = lookupNo;
    apiGet('/api/machines/client/' + machine.id).then(function (now) {
        if (no !== lookupNo) return;
        hideAllCards();
        $('term-location').classList.remove('d-none');
        machineCard($('term-location-box'), now, { title: 'fw-bold fs-3 lh-sm', row: 'btn btn-outline-secondary term-btn' }, { open: termPick });
    }).catch(function (message) { if (no === lookupNo) { hideAllCards(); showAlert(message || t('Action failed.')); } });
}
