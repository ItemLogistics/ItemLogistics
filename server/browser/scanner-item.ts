// The cards of the scan window: that of the scanned item with its numbers, picture, safety data and who has it, and that of a
// scanned location. What they show is in scanner.js, which comes after this file: here are only functions. The first three are for
// all scripts of the window.

function scanPart(id: string): HTMLElement { return document.getElementById(id)!; }
function scanField(id: string): HTMLInputElement { return document.getElementById(id) as HTMLInputElement; }
// Some parts are only on the pages of those who may use them
function showScanPart(id: string, isShown: boolean): void { document.getElementById(id)?.classList.toggle('d-none', !isShown); }

// ── What the safety data sheets of the item warn of, while the module sds is on: one signal word and the signs of all sheets ──
function clearScanSafety(): void { drawScanSafety([]); }

function drawScanSafety(sheets: SafetySheet[]): void {
    const signal = sheets.map((sheet) => sheet.signalWord).find(Boolean);
    applySignalBadge(document.getElementById('scan-sds-signal'), signal);
    const signs = renderPictograms(document.getElementById('scan-sds-pictograms'), sheets.map((sheet) => sheet.pictograms).filter(Boolean).join(';'), 28);
    showScanPart('scan-sds-section', !!signal || signs > 0);
}

async function loadScanSafety(itemId: number): Promise<void> {
    clearScanSafety();
    if (!window.modules?.sds) return;
    try {
        const answer = await fetch(`/api/sds/item/${itemId}`);
        // The next item may be on the card by now
        if (answer.ok) { const sheets = await answer.json() as SafetySheet[]; if (currentItem?.id === itemId) drawScanSafety(sheets); }
    } catch { /* the card is complete without it */ }
}

// ── The item ──
function loadItemStatus(item: ItemStatus): void {
    // What was typed for one item must not be booked on the next one
    if (!samePiece(currentItem, item)) emptyScanForms();
    clearCard(item.name);
    currentItem = lastItem = cardItem = item;
    currentScannedSku = item.sku;
    // The place of a piece is on its own card
    const place = item.unit ? '' : placeText(item) + (item.sku ? ' · ' : '');
    scanPart('item-meta').textContent = place + (item.sku || '');
    const edit = document.getElementById('item-edit-link') as HTMLAnchorElement | null;    // for Admin and Manager only
    if (edit) edit.href = `/Inventory?open=${item.id}`;
    showScanPart('item-edit-link', true);
    void loadScanSafety(item.id);
    updateItemImage(item);
    scanPart('scan-warning-text').textContent = item.scanWarning;
    showScanPart('scan-warning', !!item.scanWarning);
    const due = maintenanceWarning(item);
    if (due) {
        scanPart('scan-maintenance-text').textContent = due.text;
        scanPart('scan-maintenance-warning').className = 'il-note' + (due.cls === 'alert-danger' ? ' il-note-alarm' : '');
    }

    var isKit = item.itemType === 2, isReusable = item.itemType === 1, stock = isReusable || isKit ? item.availableQuantity : item.quantity;
    var tone = stock <= 0 ? 'text-danger' : item.isLowStock ? 'text-warning' : isReusable ? 'text-success' : '';
    // A kit has no stock of its own, and it is handed out on the Terminal or in the item window
    var figures: [string, number, string?][] = isKit ? [[t('Available'), stock]]
        : isReusable ? [[t('Total'), item.quantity], [t('Available'), stock, tone], [t('Checked Out'), outCount(item)]]
        : [[t('In Stock'), stock, tone], [t('Min Qty'), item.minimumQuantity]];
    if (isReusable && item.lostCount > 0) figures.push([t('Lost'), item.lostCount, 'text-danger']);
    scanPart('item-stats').innerHTML = figures.map(function (f) {
        return '<div><dt>' + f[0] + '</dt><dd' + (f[2] ? ' class="' + f[2] + '"' : '') + '>' + f[1] + '</dd></div>';
    }).join('') + (isReusable ? checkLine(item) : asideLines(item, 'btn il-btn'));
    updateScanStockBadge(item);
    if (isReusable) renderReusableActions(item);
    else if (!isKit && scans) showScanPart('consumable-actions', true);
    cameraScan.no = -1;    // the label was read for this card: drawn again after a booking, or stopped by hand, the camera stays off
}

function emptyScanForms(): void {
    for (const id of ['action-job', 'consume-job']) clearJobNumber(id);
    for (const id of ['action-qty', 'consume-qty']) scanField(id).value = '1';
    for (const id of ['action-notes', 'consume-notes', 'checkout-client-input', 'checkout-client-id']) scanField(id).value = '';
    window.servicePick?.check();
}

// "Out of Stock" or "Low Stock" below the name. Of a piece its own card says where it is
function updateScanStockBadge(item: ItemStatus): void {
    const isEmpty = (item.itemType === 0 ? item.quantity : item.availableQuantity) <= 0, isSaid = !item.unit && (isEmpty || item.isLowStock), badge = scanPart('item-stock-badge');
    badge.className = 'il-st ' + (!isSaid ? 'd-none' : isEmpty ? 'il-st-bad' : 'il-st-warn');
    badge.innerHTML = isSaid ? `<i class="bi bi-exclamation-triangle"></i>${isEmpty ? t('Out of Stock') : t('Low Stock')}` : '';
}

function renderReusableActions(item: ItemStatus): void {
    var actions = scanPart('reusable-actions'), unit = item.unit, quantity = scanField('action-qty');
    actions.classList.remove('d-none');
    actions.querySelectorAll('[data-unit], [data-need]').forEach(function (el) { el.remove(); });
    // Whoever may not book reads who has it, and nothing else. A piece (#10) is handed out alone, and only while it is there. Its
    // card has its own checkout and no other
    actions.querySelector('.il-book')!.classList.toggle('d-none', !scans || (unit ? !canTake(unit) || item.availableQuantity < 1 : needsSerial(item)));
    quantity.disabled = !!unit;    // one piece is one: nothing to choose, and the job number has the row to itself
    quantity.parentElement!.classList.toggle('d-none', !!unit);
    document.getElementById('action-job')?.closest('.il-f')!.classList.toggle('il-full', !!unit);
    if (unit) {
        quantity.value = '1';
        actions.prepend(unitCard(item, { book: !!scans, manage: !!window.canManage }, { btn: 'btn il-btn', risk: 'btn il-btn il-btn-quiet il-btn-risk', set: 'btn il-btn', put: 'btn il-btn w-100 mt-2', row: 'btn il-btn', off: WRITE_OFF }, {
            open: lookupById,
            back: function (r, isLinked) { doCheckin(r.id, !!r.check, isLinked ? unit!.id : null); },
            lost: function (r) { doMarkLost(r.id); }, found: function (r) { doMarkFound(r.id); }, link: function (r) { doLinkPiece(r.id, unit!.id); },
            condition: function (id) { doSetCondition(item, unit!.id, id); }, writeOff: doWriteOff,
            software: scans && { run: function (_what, send) { changePiece(item, send); }, scan: codeRead },
            put: function (url, body, said) { void bookOne(url, body, said, t('Action failed.')); }, scans: scans
        }));
    } else if (needsSerial(item) && scans) askSerial(item, actions);
    var checkouts = unit ? [] : partsLast(item.activeCheckouts || []);
    showScanPart('active-checkouts', checkouts.length > 0);
    scanPart('checkout-list').innerHTML = checkouts.map(function (c) {
        return '<div class="il-out"' + (c.installed || c.check ? ' data-record="' + c.id + '"' : '') + '><div class="il-out-say"><p><b>' + escHtml(holderText(c)) + '</b> <span>' + (c.unit ? escHtml(serialText(c)) : 'x' + c.quantity) + '</span> ' +
            '<span class="text-muted">' + window.fmtUtc(c.checkedOutAt, 'date') + '</span></p></div>' +
            (c.check && c.check.order ? '<div class="il-out-do">' + orderLink(c.check.order, 'btn il-btn') + '</div>' : scans ? '<div class="il-out-do">' +
            (window.canManage ? '<button type="button" class="btn il-btn il-btn-quiet il-btn-risk" onclick="doMarkLost(' + c.id + ')">' + t('Mark Lost') + '</button>' : '') +
            '<button type="button" class="btn il-btn" onclick="doCheckin(' + c.id + ',' + !!c.check + ')"><i class="bi bi-box-arrow-in-down"></i>' + escHtml(returnText(c)) + '</button>' +
            '</div>' : '') + '</div>';
    }).join('');
    if (window.canManage) checkouts.filter(function (c) { return !!c.check && !c.check.order; }).forEach(function (c) {
        var buttons = document.querySelector('#checkout-list [data-record="' + c.id + '"] .il-out-do');
        if (buttons) buttons.prepend(writeOffButton(item, { record: c }, WRITE_OFF, function () { return buttons!; }, { book: doWriteOff }));
    });
    if (window.machineForm) machineForm!.card(item, scanPart('active-checkouts'), { btn: 'btn il-btn', chosen: 'btn il-btn il-btn-go', input: 'form-control' }, pageIsOld);
}

// The label of the item was scanned, and every piece left has a serial number (#10). The next scan is that number: the cursor goes into
// the field, but no keyboard of a screen opens for it (sendScansTo takes the keys there), and a camera that read the label goes on
function askSerial(item: ItemStatus, actions: HTMLElement): void {
    var note = document.createElement('p');
    note.className = 'il-note';
    note.dataset.need = '';
    note.textContent = needsSerialText(item);
    actions.prepend(note);
    if (window.matchMedia('(pointer: fine)').matches) { skuInput.focus(); skuInput.select(); }
    if (cameraScan.no === lookupNo && !cameraReading) cameraOn(cameraScan.code);
}

// ── What the online lookup knows about the product: its picture on the card, the rest in a window of its own ──
function updateItemImage(item: ItemStatus): void {
    const address = window.modules?.lookup ? item.metadataImageUrl : null;
    if (address) (scanPart('item-image') as HTMLImageElement).src = address;
    showScanPart('item-image-container', !!address);
}

window.showMetadataInfo = () => {
    // The window it is asked for in: the scan window keeps its item when it is closed
    const item = modalEl.classList.contains('show') ? currentItem : _currentItemData;
    if (!item || !window.modules?.lookup) return;
    const picture = scanPart('metadata-info-image') as HTMLImageElement, icon = scanPart('metadata-info-placeholder');
    // The icon until the picture is there, and when it cannot be loaded. Without an address nothing is loaded any more: a picture
    // that comes late belongs to the product before
    const loaded = (is: boolean) => { picture.hidden = !is; icon.hidden = is; };
    loaded(false);
    picture.onload = () => loaded(true);
    picture.onerror = () => loaded(false);
    if (item.metadataImageUrl) picture.src = item.metadataImageUrl; else picture.removeAttribute('src');
    const facts = { brand: item.metadataBrand, category: item.metadataCategory, description: item.metadataDescription };
    for (const [name, fact] of Object.entries(facts)) scanPart(`metadata-info-${name}`).textContent = fact || t('Not available');
    bootstrap.Modal.getOrCreateInstance(scanPart('metadataInfoModal')).show();
};

// ── A location, and the machine of a client ──
function showLocation(location: LocationFound): void {
    var no = lookupNo;
    trail.show(location, function (box) { if (no === lookupNo) drawLocation(location, box); });
}
// The place of the card that both use
function locationBox(): HTMLElement {
    clearCard('');
    showScanPart('scan-location', true);
    return scanPart('scan-location');
}
// before: the location scanned directly before this one, or null (box-card.js)
function drawLocation(location: LocationFound, before: LocationFound | null): void {
    var box = locationBox(), item = lastItem, no = lookupNo, mine = unbooked;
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
                done(message || t('{0} moved to {1}.', scanPieces!.title(item!), location.name));
            },
            boxMoved: done,
            failed: function (message) { showActionAlert(message || t('Action failed.')); }
        });
    // Said, and the card is drawn with what is there now
    function done(message: string): void {
        pageIsOld();
        showActionAlert(message, 'success');
        if (no !== lookupNo) return;    // the next item was scanned meanwhile
        findLocation(location.code)
            .then(function (now) { if (no === lookupNo && now) showLocation(now); })
            .catch(function () { /* the card stays as it is */ });
    }
}

// The number of a client's machine was scanned (#11): what is in it now
function showMachine(machine: ClientMachine): void {
    var no = lookupNo;
    apiGet<ClientMachine>('/api/machines/client/' + machine.id).then(function (now) {
        if (no === lookupNo) machineCard(locationBox(), now, { title: 'fw-bold fs-5', row: 'btn il-btn' }, { open: lookupById });
    }).catch(function (message) { if (no === lookupNo) { clearCard(''); showActionAlert(message || t('Action failed.')); } });
}
