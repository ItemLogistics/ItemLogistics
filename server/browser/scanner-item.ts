// The cards of the scan window: that of the scanned item with its numbers, picture, safety data and who has it, that of a
// scanned location, and the list of matches to choose from. What they show is in scanner.js, which comes after this file: here are
// only functions. The first three are for all scripts of the window.

function scanPart(id: string): HTMLElement { return document.getElementById(id)!; }
function scanField(id: string): HTMLInputElement { return document.getElementById(id) as HTMLInputElement; }
// Some parts are only on the pages of those who may use them
function showScanPart(id: string, isShown: boolean): void { document.getElementById(id)?.classList.toggle('d-none', !isShown); }

// Empties the item card, so nothing of the item before stays visible.
function clearCard(title: string): void {
    currentItem = null;
    listed = {};
    scanPart('item-name').textContent = title;
    for (const id of ['item-meta', 'item-stats']) scanPart(id).replaceChildren();
    for (const id of ['item-stock-badge', 'item-edit-link', 'item-image-container', 'scan-warning', 'scan-maintenance-warning', 'reusable-actions', 'consumable-actions',
        'not-found', 'search-results-picker', 'quick-add-form', 'checkout-client-dd', 'checkout-client-err', 'scan-location']) showScanPart(id, false);
    clearScanSafety();
}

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
            back: function (r, isLinked, at) { doCheckin(r.id, !!r.check, isLinked ? unit!.id : null, at); },
            lost: function (r, at) { doMarkLost(r.id, at); }, found: function (r) { doMarkFound(r.id); }, link: function (r) { doLinkPiece(r.id, unit!.id); },
            condition: function (id) { doSetCondition(item, unit!.id, id); }, writeOff: doWriteOff,
            software: scans && { run: function (_what, send) { changePiece(item, send); }, scan: codeRead },
            seal: scans && { manages: !!window.canManage, run: function (_what, send) { changePiece(item, send); } },
            put: function (url, body, said, at) { void bookOne(url, body, said, t('Action failed.'), at); }, scans: scans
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

// ── Nothing was found, or several matches to choose from ──
function showNotFound(): void {
    clearCard('');
    showScanPart('not-found', true);
}

window.pickListedLocation = function () { if (listed.location) listOn() ? scans!.take(Promise.resolve(listed.location), listed.location.name, { chosen: true }) : showLocation(listed.location); };
window.pickListedClient = function () { if (listed.client) listOn() ? scans!.take(Promise.resolve(listed.client), listed.client.displayName, { chosen: true }) : takeClient(listed.client, ++lookupNo, listed.before!); };
window.pickListedMachine = function (id) {
    var found = (listed.items || []).find(function (r) { return r.machine && r.machine.id === id; }) as FoundMachine | undefined;
    if (found && listOn()) scans!.take(Promise.resolve(found), found.machine.name, { chosen: true });
    else if (found) lookUp(t('Loading…'), found.machine.name, function () { return Promise.resolve(found!); });
};

function showPickDialog(results: FoundChoices, query: string, before: Promise<ItemStatus | null>): void {
    clearCard(results[0]!.similar ? t('Nothing found for "{0}". These items have similar words.', query) : t('Select an item'));
    listed = { location: results.find(function (r) { return r.contents; }) as FoundLocation | undefined, client: results.find(function (r) { return r.displayName; }) as FoundClient | undefined, before: before, items: results };
    // The label of a location must not become the SKU of a new item. The list takes only items that are there.
    showScanPart('picker-add-item', !isLocationLabel(query) && !listOn());
    showScanPart('search-results-picker', true);
    scanPart('search-results-list').innerHTML = results.map((r) => {
        if (r.contents) return '<button type="button" class="btn il-btn text-start" onclick="pickListedLocation()">' +
            '<i class="bi bi-geo-alt"></i><span>' + escHtml(r.name) + '</span></button>';
        if (r.displayName) return '<button type="button" class="btn il-btn text-start" onclick="pickListedClient()">' +
            '<i class="bi bi-person"></i><span>' + escHtml(r.displayName) + '</span></button>';
        if (r.machine) return '<button type="button" class="btn il-btn text-start" onclick="pickListedMachine(' + r.machine.id + ')">' +
            '<i class="bi bi-pc-display"></i><span>' + escHtml(r.machine.name) + '</span><span class="il-pick-say">' + escHtml(machineSays(r.machine)) + '</span></button>';
        const item = r as FoundAs<ItemRow>;
        return '<button type="button" class="btn il-btn text-start" onclick="lookupById(' + item.id + (item.unit ? ', { id: ' + item.unit.id + ' }' : '') + ')">' +
            '<span>' + escHtml(item.name) + '</span>' + (item.unit ? '<span class="il-pick-say">' + escHtml([serialText(item), assetText(item.unit)].filter(Boolean).join(' · ')) + '</span>' + (window.unitSeal?.badge(item.unit) ?? '') + (window.sealAsk?.hint(item.unit) ? '<span class="il-pick-say">' + escHtml(sealAsk!.hint(item.unit)) + '</span>' : '') : '') + (item.location ? '<span class="il-pick-say">' + escHtml(placeText(item)) + '</span>' : '') +
            '<span class="il-pick-say ms-auto">' + t('{0} avail', Math.max(0, item.availableQuantity)) + '</span></button>';
    }).join('') + (results.first ? '<p class="small text-muted mt-2 mb-0">' + escHtml(t('These are the first {0} hits. More words narrow the search down.', results.first)) + '</p>' : '');
}
