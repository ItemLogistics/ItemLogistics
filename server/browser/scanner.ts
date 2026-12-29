// The scan window: camera, search, what was found and "Scan several". Its parts come before this file: the cards of an item and
// of a location (scanner-item.js), what is booked on an item (scanner-book.js) and a new item (scanner-add.js). They use what is
// declared here, so these names are global, and no other script of a page may declare one of them.

const modalEl = scanPart('scannerModal'), skuInput = scanField('modal-manual-sku'), actionAlert = scanPart('scanner-action-alert');
const scannerIdle = scanPart('scanner-idle'), scannerResult = scanPart('scanner-result');    // for desk-scan.js as well
let bsModal: BootstrapPart | null = null;
let currentItem: ItemStatus | null = null;     // the one on the card
let lastItem: ItemStatus | null = null;        // stays after its card is gone, so that a location scanned next can take it
let cardItem: ItemStatus | null = null;        // the item the fields were filled in for
let currentScannedSku: string | null = null;   // the barcode for a new item, when nothing has it
const trail = placeTrail();                    // the locations scanned one after the other (box-card.js)
let unbooked = nothingUnbooked;                // the item scanned last if nothing was done with it yet
let listed: ScannerListed = {};                // the location and the client in the list of matches, with the item of before
let _scannerDidAction = false;                 // something was booked or saved: the page is loaded again once nothing is open
let actionSays: string | null | undefined = null;    // what the page says after the reload, if not that an action was completed
let lookupNo = 0;                              // the answer to an earlier lookup is ignored
let passedNo = -1;                             // the lookup after which a scan of the desk field was only named (passOver)
let lookupCode = '';                           // what the last lookup was for, until the window opens anew or its mode is switched
let pickNo = 0;                                // the lookup the picked client is from
let cameraScan = { no: -1, code: '' };         // the last lookup of a code the camera read, which stopped it
let windowUsed = -Infinity;                    // when it last looked something up or had a key or a press (performance.now(), desk-scan.js)

// The scans nothing is shown for, each on a line of its own above the message, which the next scan hides or replaces. A line goes
// when its code is looked up again, all of them when the window opens or its mode is switched.
var missedBox = document.createElement('div');
missedBox.id = 'scanner-missed';
missedBox.className = 'alert alert-warning py-2 px-3 mb-2 overflow-auto d-none';
missedBox.style.maxHeight = '10rem';
missedBox.setAttribute('role', 'alert');
actionAlert.before(missedBox);
function nameMissed(code: string, message: unknown): void {
    forgetMissed(code);
    var line = document.createElement('div');
    line.dataset.code = code;
    line.textContent = code + ': ' + message;
    missedBox.appendChild(line);
    missedBox.classList.remove('d-none');
    missedBox.scrollTop = missedBox.scrollHeight;
}
function forgetMissed(code?: string): void {
    Array.from(missedBox.children as HTMLCollectionOf<HTMLElement>).forEach(function (line) { if (code === undefined || line.dataset.code === code) line.remove(); });
    missedBox.classList.toggle('d-none', !missedBox.children.length);
}
modalEl.addEventListener('show.bs.modal', function () { forgetMissed(); });

// A scan that is only named was the last one all the same: the location or the client scanned next is not for the item before
// it. The label of a location changes nothing about that item. That item may still be on its way, so it is let go of later.
function passOver(code: string): void { if (!isLocationLabel(code)) passedNo = lookupNo; }
function letGoPassed(): void {
    if (passedNo !== lookupNo) return;
    lastItem = null;
    trail.end();
    unbooked = nothingUnbooked;
}

// from.item: the item that was shown when the code was scanned, which the label of a location can take
window.openScannerModal = function (sku, from) {
    resetScanner();
    lastItem = from?.item || null;
    trail.end();
    unbooked = nothingUnbooked;
    showWindow();
    opening(!!sku);
    if (!sku) return;
    const code = sku.trim();
    skuInput.value = code;
    lookupBarcode(code);
    if (scans) scans.held();
};
function showWindow(): void {
    bsModal = bsModal || new bootstrap.Modal(modalEl);
    bsModal.show();
}

modalEl.addEventListener('shown.bs.modal', function () {
    if (!window.matchMedia('(pointer: fine)').matches) return;
    skuInput.focus();
    if (!scannerResult.classList.contains('d-none')) skuInput.select();
});

// In "Scan several" the list takes the keys of a scanner itself (scan-several.js)
function isOnTop(): boolean { return modalEl.classList.contains('show') && document.querySelectorAll('.modal.show').length === 1; }
sendScansTo(skuInput, function () { return isOnTop() && !listOn(); });

modalEl.addEventListener('hidden.bs.modal', function () {
    cameraOff(true);
    pickNo = ++lookupNo;    // a number that was scanned last must not pick a client for the next time
    picked.redraw();        // nor one that is still looked for
    afterAction();
});

// Something was booked in the scan window: the page shows it after a reload, once the window closes with no list, no scans
// being looked up (they may go into it) and none named as not taken. Those stay in the page for when it opens again.
// After another window (reloadPage) as well.
function afterAction(): void {
    if (!_scannerDidAction || modalEl.classList.contains('show')) return;
    if (scans && scans.waiting()) { scans.settled().then(afterAction); return; }
    if (scans && (scans.list.size() || scans.list.locked() || scans.listing())) return;
    // The next scan came into the desk field already, or another window was opened meanwhile
    if (deskBusy() || document.querySelector('.modal.show, body.modal-open')) { setTimeout(afterAction, 200); return; }
    _scannerDidAction = false;
    showFlashToast(actionSays || t('Action completed.'));
    location.reload();
}

// The same for what was booked or saved in the window of an item, which is closed now (inventory-detail.js): a scan made while
// it closed opens the scan window first.
function reloadPage(message?: string | null): void {
    pageIsOld();
    actionSays = message;
    afterAction();
}
function pageIsOld(): void { _scannerDidAction = true; }

// ── The camera. Over HTTP a browser gives none: there the button asks for a photo ──
const cameraVideo = scanPart('scanner-video') as HTMLVideoElement, photoField = scanField('capture-input');
let cameraReading: BarcodeReading | null = null;    // while it is on

if (!window.isSecureContext) {
    scanPart('scanner-idle-label').textContent = t('Tap to take a photo of the barcode');
    scanPart('scanBtn').innerHTML = `<i class="bi bi-camera"></i>${t('Open Camera')}`;
}
scanPart('scanBtn').addEventListener('click', () => {
    if (window.isSecureContext) cameraOn();
    else { photoField.value = ''; photoField.click(); }    // so that the same photo can be chosen again
});
scanPart('scanStopBtn').addEventListener('click', () => cameraOff(true));
window.closeModal = () => cameraOff(true);

// ignored: a code in front of the camera that was read already (askSerial, scanner-item.js)
function cameraOn(ignored?: string): void {
    for (const id of ['scanner-idle', 'scanner-error']) showScanPart(id, false);
    showScanPart('scanner-active', true);
    cameraReading = BarcodeScanner.scanFromVideo(cameraVideo, {
        // In the list the camera stays on: one label after the other, each counted once while it is in the picture
        continuous: listOn, ignore: ignored,
        onResult: function (text, picture, near, format, counted) {
            if (listOn()) { scans!.camera(text, picture, near, format, counted); return; }
            cameraOff(false);
            codeRead(text);
            cameraScan = { no: lookupNo, code: text };
        },
        onError: function (error) {
            cameraOff(true);
            cameraFailed(t('Camera unavailable: {0}', (error as Error).message || error));
        }
    });
    showScanPart('scanBtn', false);
}

function cameraOff(isIdle: boolean): void {
    cameraReading?.stop();
    cameraReading = null;
    const picture = cameraVideo.srcObject as MediaStream | null;
    if (picture) {
        for (const track of picture.getTracks()) track.stop();
        cameraVideo.srcObject = null;
    }
    showScanPart('scanBtn', true);
    showScanPart('scanner-active', false);
    if (isIdle) showScanPart('scanner-idle', true);
}

photoField.addEventListener('change', async () => {
    const photo = photoField.files![0];
    photoField.value = '';
    if (!photo) return;
    showScanPart('scanner-idle', false);
    showScanPart('scanner-processing', true);
    const code = await BarcodeScanner.scanFromImageFile(photo).catch(() => null);
    showScanPart('scanner-processing', false);
    if (code !== null) { codeRead(code); return; }
    cameraFailed(t('Could not read barcode - try again with the barcode clearly in frame.'));
    showScanPart('scanner-idle', true);
});

function codeRead(code: string): void {
    skuInput.value = codeInField = code;
    lookupBarcode(code);
}
function cameraFailed(message: string): void {
    scanPart('scanner-error-msg').textContent = message;
    showScanPart('scanner-error', true);
}

window.resetScanner = () => {
    letGoPassed();
    lookupNo++;
    clearCard('');
    lookupCode = '';
    currentScannedSku = null;
    for (const id of ['scanner-result', 'scanner-error']) showScanPart(id, false);
    showScanPart('scanner-idle', true);
    if (!listOn() || !scans!.listing()) showScanPart('scanner-action-alert', false);    // scans not taken stay named
    for (const id of ['modal-manual-sku', 'checkout-client-input', 'checkout-client-id']) scanField(id).value = '';
    window.servicePick?.check();
};

// ── The client everything is booked on: the one that is kept, in the desk as well (kept-client.js) ──
const picked = keptClient;
picked.view(scanPart('scan-for'), {
    button: 'btn btn-link p-0', bar: 'mb-0 py-2 px-3', ask: 'il-join', input: 'form-control', close: 'btn il-btn il-btn-sq'
}, {
    changed: function (client) {
        if (client) pickNo = lookupNo;
        // A list begun before its window was closed keeps its "Where to", a shelf, a name or nobody, as when it is switched on again
        var where = listOn() && scans!.list.target();
        if (listOn() && modalEl.classList.contains('show')) scans!.client(client);
        else if (listOn()) scans!.list.setClient(client, scans!.list.size() > 0 || !!where && !where.clientId);
        ['checkout-client-input', 'checkout-client-id'].forEach(function (id) { scanField(id).value = ''; });
        ['checkout-client-dd', 'checkout-client-err'].forEach(function (id) { showScanPart(id, false); });
        showScanPart('checkout-client', !client);    // asks for a name only if nobody is picked
        scanPart('checkout-text').textContent = client ? t('Check out to {0}', client.displayName) : t('Check Out');
    },
    failed: function (message) { showToast(message, 'danger'); }
});

// What is agreed with the client (#461), for the item on the card. The client kept has it, else the one of the card's own field
window.servicePick?.keeps(picked.get, document.getElementById('desk-for')?.dataset.keep);
for (const select of document.querySelectorAll<HTMLSelectElement>('#checkout-service'))
    window.servicePick?.add(select, () => picked.get()?.id ?? (parseInt(scanField('checkout-client-id').value) || null), { field: skuInput, scan: codeRead });

// A customer number was scanned. If an item was scanned just before, it is for this client. Let go of by hand (×) meanwhile: named (#51).
// Whoever may not book has nothing to do for the client here, and gets the client itself.
function takeClient(client: FoundClient, no: number, before: Promise<ItemStatus | null>, since?: number, code?: string): void {
    if (!scans) { location.href = '/Clients?open=' + client.id; return; }
    if (no > pickNo && picked.late(since)) showActionAlert(t('{0}: ignored, the client was removed.', code || client.displayName), 'warning');
    else if (no > pickNo) { picked.set(client); pickNo = no; }
    if (no !== lookupNo) return;
    clearCard('');
    showResult(false);
    before.then(function (item) {
        if (!item || no !== lookupNo) return;
        unbooked = Promise.resolve(item);
        showResult(true);
        if (cardItem === item) currentItem = item;    // what was already typed for it stays
        loadItemStatus(item);
    });
}

// What was found takes the place of the button for the camera
function showResult(isShown: boolean): void {
    showScanPart('scanner-result', isShown);
    showScanPart('scanner-idle', !isShown);
}

// A scanner typed a code into the client field of a card. Gives back what takes the client, once found: kept like one scanned into the
// search field, and as there (takeClient) not over a client that was scanned later or changed by hand meanwhile.
function scanIntoField(): (client: ClientChosen) => void {
    var no = lookupNo, since = picked.hand();
    showScanPart('scanner-action-alert', false);
    return function (client: ClientChosen) {
        if (no < pickNo) return;
        if (picked.late(since)) { showActionAlert(t('{0}: ignored, the client was removed.', client.number), 'warning'); return; }
        picked.set(client);
        pickNo = no;
    };
}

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

// The code in the field that a scanner typed or the camera read: also by name it is compared as a whole, never word by word.
let codeInField: string | null = null;
const codeEnded = scanEnds(skuInput);

skuInput.addEventListener('keydown', function (e) {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    codeInField = codeEnded(e.timeStamp) ? skuInput.value.trim() : null;
    doManualSearch();
    skuInput.select();    // the next scan replaces this code
});

for (const id of ['modal-search-sku', 'modal-search-name']) scanField(id).addEventListener('change', () => {
    if (!listOn()) doManualSearch();    // in the list it would be added once more
});

window.doManualSearch = () => {
    const typed = skuInput.value.trim();
    if (!typed) return;
    if (scanField('modal-search-name').checked && !isLocationLabel(typed)) searchByName(typed, codeInField === typed);
    else lookupBarcode(typed);
};

// Shows what `find` returns: one item, a list to choose from, or "not found". barcode: what a new item gets if nothing has it
function lookUp(title: string, query: string, search: () => Promise<Found | null>, barcode: string | null = null): void {
    if (listOn()) { scans!.take(search(), query); return; }
    picked.touch();
    windowUsed = performance.now();
    letGoPassed();
    var no = ++lookupNo, at = switches(), since = picked.hand();
    var before = unbooked, find = search();
    lookupCode = query;
    currentScannedSku = barcode;
    forgetMissed(query);
    unbooked = unbookedAfter(find, before);
    // Now, because a label can be scanned before the answer is here
    if (isLocationLabel(query)) trail.scanned(query, find); else { lastItem = null; trail.end(); }
    clearCard(title);
    showResult(true);
    showScanPart('scanner-action-alert', false);
    find.then(function (found) {
        // Also if the next item was scanned meanwhile, otherwise it is booked on the client of before
        if (found && found.displayName && !scans && no !== lookupNo) { missed(t('Not taken. Scan it again.')); return; }
        if (found && found.displayName) { takeClient(found, no, before, since, query); return; }
        if (no !== lookupNo && at !== switches()) { scans!.switchedAway(query || found && (found.sku || found.name)); return; }
        if (no !== lookupNo) { if (!found || !found.id && !found.machine) missed(found && found.length && !found[0]!.similar ? t('Several matches. Scan it again.') : t('No item found.')); return; }
        if (found && found.contents) { showLocation(found); return; }
        if (found && found.machine) { showMachine(found.machine); return; }
        if (found && found.id) { loadItemStatus(found as FoundItem); return; }
        if (found && found.length) showPickDialog(found, query, before);
        else showNotFound();
        if (!listed.location) lastItem = null;
    }).catch(function (msg) {
        if (no !== lookupNo) { missed(msg); return; }
        lastItem = null;
        clearCard('');
        showActionAlert(msg);
    });

    // Not if the same code was looked up again meanwhile, which says what it is
    function missed(msg: unknown): void { if (query && query !== lookupCode) nameMissed(query, msg); }
}

function searchByName(query: string, code: boolean): void {
    lookUp(t('Searching…'), query, function () {
        // A scanned customer number works in this mode too, the number of a client's machine (#11), and a serial number, which stands for its piece (#10)
        return apiGet<ScanAnswer>('/api/scan?code=' + encodeURIComponent(query)).then(function (found) {
            return found.client || found.machines || found.items.some(function (item) { return item.unit; }) ? findItems(query) : findItemsByName(query, !code);
        });
    });
}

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
            '<span>' + escHtml(item.name) + '</span>' + (item.unit ? '<span class="il-pick-say">' + escHtml([serialText(item), assetText(item.unit)].filter(Boolean).join(' · ')) + '</span>' : '') + (item.location ? '<span class="il-pick-say">' + escHtml(placeText(item)) + '</span>' : '') +
            '<span class="il-pick-say ms-auto">' + t('{0} avail', Math.max(0, item.availableQuantity)) + '</span></button>';
    }).join('') + (results.first ? '<p class="small text-muted mt-2 mb-0">' + escHtml(t('These are the first {0} hits. More words narrow the search down.', results.first)) + '</p>' : '');
}

// unit: the piece of the item that was scanned (itemStatus)
window.lookupById = function (id, unit) {
    // A choice in the list of matches goes into the list. Opened for one item: one at a time.
    if (listOn() && modalEl.classList.contains('show')) {
        var chosen = (listed.items || []).find(function (r) { return r.id === id && !r.contents && !r.displayName; });
        scans!.take(itemStatus(id, unit), chosen && chosen.name, { chosen: true });
        return;
    }
    var one = !modalEl.classList.contains('show');
    if (one) { resetScanner(); opening(true); }
    showWindow();
    lookUp(t('Loading…'), '', function () { return itemStatus(id, unit); });
    if (one && scans) scans.held();
};

window.lookupBarcode = (code) => { if (code) lookUp(t('Looking up…'), code, () => findItems(code), isLocationLabel(code) ? null : code); };

// After an action: new numbers, but the message stays. A lookup that was started meanwhile wins.
function refreshCurrentItem(no: number): void {
    picked.touch();
    if (!currentItem || no !== lookupNo) return;
    itemStatus(currentItem.id, currentItem.unit)
        .then(function (item) { if (no === lookupNo && item && item.id) loadItemStatus(item); })
        .catch(function () { /* the card shows what it did */ });
}

// A return was undone, or could not be any more (check-in-undo.js): the card says who has the piece now. The page follows when the window closes
['checkin-undone', 'checkin-not-undone'].forEach(function (name) {
    document.addEventListener(name, function (e) {
        if (!modalEl.classList.contains('show')) return;
        e.preventDefault();
        pageIsOld();
        if (actionAlert.classList.contains('alert-success')) showScanPart('scanner-action-alert', false);    // what it says is no longer so
        refreshCurrentItem(lookupNo);
    });
});

let alertTimer: number | undefined;
function showActionAlert(message: unknown, type?: string): void {
    clearTimeout(alertTimer);
    actionAlert.className = `alert alert-${type || 'danger'} py-2 px-3 mb-2`;
    fillAlert(actionAlert, message);
    // On a card it stays until the next scan or booking: gone by itself it moved the buttons away under the finger
    if (type === 'success' && listOn()) alertTimer = setTimeout(() => showScanPart('scanner-action-alert', false), 3000);
}

clientField(scanField('checkout-client-input'), scanField('checkout-client-id'), scanPart('checkout-client-dd'),
    { scan: scanIntoField, failed: function (message) { showActionAlert(message); } });

// ── Scan several (scan-several.js), for those who may book ──────────────────
var listBox = document.getElementById('scan-list-box');
var scans: ScanSeveral | null = listBox && scanSeveral!(listBox,
    { btn: 'btn il-btn', chosen: 'btn il-btn il-btn-go', remove: 'btn il-btn il-btn-sq il-btn-risk',
      input: 'form-control', big: 'btn il-btn il-btn-go w-100 mt-2', close: 'btn il-btn il-btn-sq' },
    {
        alert: showActionAlert, hide: function () { showScanPart('scanner-action-alert', false); }, alertBox: actionAlert,
        picked: picked, field: skuInput, active: isOnTop,
        begin: function () { lookupNo++; },
        pick: function (found, query) { showScanPart('scanner-result', true); showPickDialog(found, query, nothingUnbooked); },
        clear: function () { clearCard(''); showScanPart('scanner-result', false); },
        openKit: function (kitId) { lookupById(kitId); },
        done: stockChanged,
        switched: function (on) {
            lookupNo++;
            clearCard('');
            for (const id of ['scanner-result', 'scanner-action-alert']) showScanPart(id, false);
            lookupCode = '';
            forgetMissed();
            lastItem = null;
            trail.end();
            unbooked = nothingUnbooked;
            if (!cameraReading) showScanPart('scanner-idle', true);
            showScanPart('scan-list', on);
            modalEl.classList.toggle('scan-listing', on);
            showScanPart('scan-for', !on);    // "Where to" of the list says to whom
            var button = scanPart('scan-list-btn');
            button.className = 'btn il-btn w-100 mt-2' + (on ? ' il-btn-go' : '');
            button.setAttribute('aria-pressed', String(on));
            scanPart('scan-list-text').textContent = on ? t('One at a time') : t('Scan several');
            scanPart('scanner-hint').textContent = on ? t('Hold the labels in front of the camera one after the other. Each counts once while it stays in the picture. For one more piece, take it out of the picture briefly.') : t('Point the camera at the barcode');
        }
    });
function listOn(): boolean { return !!scans && scans.on(); }
function switches(): number { return scans ? scans.switches() : 0; }
// Switched on: a booking left open by an earlier page is shown locked
window.toggleScanList = function () { if (!scans) return; scans.toggle(); if (scans.on()) scans.start(); };
// The scan window opens: as when switched on. Opened for one item: one at a time, the booking is only named (held).
function opening(one: boolean): void {
    if (!scans) return;
    if (!one) scans.start();
    else scans.one();
}
