// The scan window: camera, search, what was found and "Scan several". Its parts come before this file: the card of an item
// (scanner-item.js), what is booked on it (scanner-book.js) and a new item (scanner-add.js). They use what is declared here, so
// these names are global, and no other script of a page may declare one of them.

var scanBtn       = document.getElementById('scanBtn');
var scanStopBtn   = document.getElementById('scanStopBtn');
var scannerIdle   = document.getElementById('scanner-idle');
var scannerActive = document.getElementById('scanner-active');
var scannerError  = document.getElementById('scanner-error');
var scannerProc   = document.getElementById('scanner-processing');
var scannerResult = document.getElementById('scanner-result');
var captureInput  = document.getElementById('capture-input');
var videoEl       = document.getElementById('scanner-video');
var bsModal           = null;
var scanCtl           = null;
var scanning          = false;
var currentItem       = null;
var lastItem          = null; // stays after its card is gone, so that a location scanned next can take it
var unbooked          = nothingUnbooked; // the item scanned last if nothing was done with it yet
var cardItem          = null; // the item the fields were filled in for
var listed            = {};   // the location and the client in the list of matches, with the item of before
window.currentScannedSku = null;
var pendingAddQuery   = '';
var _scannerDidAction = false;
var actionSays        = null;  // what the page says after the reload, if not that an action was completed
var lookupNo          = 0;    // the answer to an earlier lookup is ignored
var passedNo          = -1;   // the lookup after which a scan of the desk field was only named (passOver)
var lookupCode        = '';   // what the last lookup was for, until the window opens anew or its mode is switched
var pickNo            = 0;    // the lookup the picked client is from
var cameraScan        = { no: -1, code: '' };    // the last lookup of a code the camera read, which stopped it
var skuInput          = document.getElementById('modal-manual-sku');
var modalEl           = document.getElementById('scannerModal');
var windowUsed        = -Infinity; // when it last looked something up or had a key or a press (performance.now(), desk-scan.js)

// The scans nothing is shown for, each on a line of its own above the message, which the next scan hides or replaces. A line goes
// when its code is looked up again, all of them when the window opens or its mode is switched.
var missedBox = document.createElement('div');
missedBox.id = 'scanner-missed';
missedBox.className = 'alert alert-warning py-2 px-3 mb-2 overflow-auto d-none';
missedBox.style.maxHeight = '10rem';
missedBox.setAttribute('role', 'alert');
document.getElementById('scanner-action-alert').before(missedBox);
function nameMissed(code, message) {
    forgetMissed(code);
    var line = document.createElement('div');
    line.dataset.code = code;
    line.textContent = code + ': ' + message;
    missedBox.appendChild(line);
    missedBox.classList.remove('d-none');
    missedBox.scrollTop = missedBox.scrollHeight;
}
function forgetMissed(code) {
    Array.from(missedBox.children).forEach(function (line) { if (code === undefined || line.dataset.code === code) line.remove(); });
    missedBox.classList.toggle('d-none', !missedBox.children.length);
}
modalEl.addEventListener('show.bs.modal', function () { forgetMissed(); });

// A scan that is only named was the last one all the same: the location or the client scanned next is not for the item before
// it. The label of a location changes nothing about that item. That item may still be on its way, so it is let go of later.
function passOver(code) { if (!isLocationLabel(code)) passedNo = lookupNo; }
function letGoPassed() {
    if (passedNo !== lookupNo) return;
    lastItem = null;
    unbooked = nothingUnbooked;
}

if (!window.isSecureContext) {
    document.getElementById('scanner-idle-label').textContent = t('Tap to take a photo of the barcode');
    scanBtn.innerHTML = '<i class="bi bi-camera"></i>' + t('Open Camera');
}

// from.item: the item that was shown when the code was scanned, which the label of a location can take
window.openScannerModal = function (sku, from) {
    resetScanner();
    lastItem = from && from.item || null;
    unbooked = nothingUnbooked;
    bsModal = bsModal || new bootstrap.Modal(modalEl);
    bsModal.show();
    opening(!!sku);
    if (sku) {
        skuInput.value = sku.trim();
        lookupBarcode(sku.trim());
        if (scans) scans.held();
    }
};

modalEl.addEventListener('shown.bs.modal', function () {
    if (!window.matchMedia('(pointer: fine)').matches) return;
    skuInput.focus();
    if (!scannerResult.classList.contains('d-none')) skuInput.select();
});

// In "Scan several" the list takes the keys of a scanner itself (scan-several.js)
function isOnTop() { return modalEl.classList.contains('show') && document.querySelectorAll('.modal.show').length === 1; }
sendScansTo(skuInput, function () { return isOnTop() && !listOn(); });

window.closeModal = function () { stopLive(true); };

modalEl.addEventListener('hidden.bs.modal', function () {
    stopLive(true);
    pickNo = ++lookupNo;    // a number that was scanned last must not pick a client for the next time
    picked.redraw();        // nor one that is still looked for
    afterAction();
});

// Something was booked in the scan window: the page shows it after a reload, once the window closes with no list, no scans
// being looked up (they may go into it) and none named as not taken. Those stay in the page for when it opens again.
// After another window (reloadPage) as well.
function afterAction() {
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
function reloadPage(message) {
    _scannerDidAction = true;
    actionSays = message;
    afterAction();
}

scanBtn.addEventListener('click', function () {
    if (window.isSecureContext) { startLive(); }
    else { captureInput.value = ''; captureInput.click(); }
});

scanStopBtn && scanStopBtn.addEventListener('click', function () { stopLive(true); });

captureInput.addEventListener('change', function () {
    var file = captureInput.files[0];
    captureInput.value = '';
    if (!file) return;
    scannerIdle.classList.add('d-none');
    scannerProc.classList.remove('d-none');
    BarcodeScanner.scanFromImageFile(file)
        .then(function (text) {
            scannerProc.classList.add('d-none');
            skuInput.value = codeInField = text;
            lookupBarcode(text);
        })
        .catch(function () {
            scannerProc.classList.add('d-none');
            document.getElementById('scanner-error-msg').textContent =
                t('Could not read barcode - try again with the barcode clearly in frame.');
            scannerError.classList.remove('d-none');
            scannerIdle.classList.remove('d-none');
        });
});

// ignored: a code in front of the camera that was read already (askSerial, scanner-item.js)
function startLive(ignored) {
    scannerIdle.classList.add('d-none');
    scannerError.classList.add('d-none');
    scannerActive.classList.remove('d-none');
    scanCtl = BarcodeScanner.scanFromVideo(videoEl, {
        // In the list the camera stays on: one label after the other, each counted once while it is in the picture
        continuous: listOn, ignore: ignored,
        onResult: function (text, picture, near, format, counted) {
            if (listOn()) { scans.camera(text, picture, near, format, counted); return; }
            stopLive(false); skuInput.value = codeInField = text; lookupBarcode(text);
            cameraScan = { no: lookupNo, code: text };
        },
        onError: function (err) {
            stopLive(true);
            document.getElementById('scanner-error-msg').textContent = t('Camera unavailable: {0}', err.message || err);
            scannerError.classList.remove('d-none');
        }
    });
    scanning = true;
    scanBtn.classList.add('d-none');
}

function stopLive(showIdle) {
    scanning = false;
    scanBtn.classList.remove('d-none');
    if (scanCtl) { scanCtl.stop(); scanCtl = null; }
    if (videoEl.srcObject) {
        videoEl.srcObject.getTracks().forEach(function (t) { t.stop(); });
        videoEl.srcObject = null;
    }
    scannerActive.classList.add('d-none');
    if (showIdle) scannerIdle.classList.remove('d-none');
}

window.resetScanner = function () {
    letGoPassed();
    lookupNo++;
    clearCard('');
    lookupCode = '';
    scannerResult.classList.add('d-none');
    scannerError.classList.add('d-none');
    scannerIdle.classList.remove('d-none');
    if (!listOn() || !scans.listing()) document.getElementById('scanner-action-alert').classList.add('d-none');    // scans not taken stay named
    skuInput.value = '';
    document.getElementById('checkout-client-input').value = '';
    document.getElementById('checkout-client-id').value = '';
    currentScannedSku = null;
};

// ── The client everything is booked on: the one that is kept, in the desk as well (kept-client.js) ──
var picked = keptClient;
picked.view(document.getElementById('scan-for'), {
    button: 'btn btn-link p-0', bar: 'mb-0 py-2 px-3', ask: 'il-join', input: 'form-control', close: 'btn il-btn il-btn-sq'
}, {
    changed: function (client) {
        if (client) pickNo = lookupNo;
        // A list begun before its window was closed keeps its "Where to", a shelf, a name or nobody, as when it is switched on again
        var where = listOn() && scans.list.target();
        if (listOn() && modalEl.classList.contains('show')) scans.client(client);
        else if (listOn()) scans.list.setClient(client, scans.list.size() > 0 || !!where && !where.clientId);
        ['checkout-client-input', 'checkout-client-id'].forEach(function (id) { document.getElementById(id).value = ''; });
        ['checkout-client-dd', 'checkout-client-err'].forEach(function (id) { document.getElementById(id).classList.add('d-none'); });
        document.getElementById('checkout-client').classList.toggle('d-none', !!client);    // asks for a name only if nobody is picked
        document.getElementById('checkout-text').textContent = client ? t('Check out to {0}', client.displayName) : t('Check Out');
    },
    failed: function (message) { showToast(message, 'danger'); }
});

// A customer number was scanned. If an item was scanned just before, it is for this client. Let go of by hand (×) meanwhile: named (#51).
// Whoever may not book has nothing to do for the client here, and gets the client itself.
function takeClient(client, no, before, since, code) {
    if (!scans) { location.href = '/Clients?open=' + client.id; return; }
    if (no > pickNo && picked.late(since)) showActionAlert(t('{0}: ignored, the client was removed.', code || client.displayName), 'warning');
    else if (no > pickNo) { picked.set(client); pickNo = no; }
    if (no !== lookupNo) return;
    clearCard('');
    scannerResult.classList.add('d-none');
    scannerIdle.classList.remove('d-none');
    before.then(function (item) {
        if (!item || no !== lookupNo) return;
        unbooked = Promise.resolve(item);
        scannerResult.classList.remove('d-none');
        scannerIdle.classList.add('d-none');
        if (cardItem === item) currentItem = item;    // what was already typed for it stays
        loadItemStatus(item);
    });
}

// Empties the item card, so nothing of the item before stays visible.
function clearCard(title) {
    currentItem = null;
    listed = {};
    document.getElementById('item-name').textContent = title;
    document.getElementById('item-meta').textContent = '';
    document.getElementById('item-stats').innerHTML = '';
    ['item-stock-badge', 'item-edit-link', 'item-image-container', 'scan-warning', 'scan-maintenance-warning',
     'reusable-actions', 'consumable-actions', 'not-found', 'search-results-picker', 'quick-add-form',
     'checkout-client-dd', 'checkout-client-err', 'scan-location'].forEach(function (id) {
        var el = document.getElementById(id);
        if (el) el.classList.add('d-none');
    });
    clearScanSafety();
}

// The code in the field that a scanner typed or the camera read: also by name it is compared as a whole, never word by word.
// A scan as in scan-keys.js, which not every visitor's page has: at least three keys less than 50 ms apart, then Enter.
var codeInField = null;
var codeEnded = (function () {
    var GAP = 50, LEAST = 3, count = 0, last = -Infinity, ended = -Infinity;
    window.addEventListener('keydown', function (e) {
        if (e.ctrlKey || e.altKey || e.metaKey || !e.key || e.key.length !== 1 && e.key !== 'Enter') return;
        var fast = e.timeStamp - last < GAP;
        if (e.key === 'Enter') {
            if (fast && count >= LEAST) ended = e.timeStamp;
            count = 0;
        } else { count = fast ? count + 1 : 1; last = e.timeStamp; }
    }, true);
    skuInput.addEventListener('input', function () { ended = -Infinity; });
    // sendScansTo sends the Enter of a scan into a number field on to the search field, a moment later
    return function (at) { return at - ended < 200; };
}());

skuInput.addEventListener('keydown', function (e) {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    codeInField = codeEnded(e.timeStamp) ? skuInput.value.trim() : null;
    doManualSearch();
    skuInput.select();    // the next scan replaces this code
});

document.querySelectorAll('input[name="modal-search-type"]').forEach(function (radio) {
    radio.addEventListener('change', function () {
        if (skuInput.value.trim() && !listOn()) doManualSearch();    // in the list it would be added once more
    });
});

window.doManualSearch = function () {
    var val = skuInput.value.trim();
    if (!val) return;
    var byName = document.getElementById('modal-search-name') && document.getElementById('modal-search-name').checked;
    if (byName && !isLocationLabel(val)) { searchByName(val, codeInField === val); } else { lookupBarcode(val); }
};

// Shows what `find` returns: one item, a list to choose from, or "not found".
function lookUp(title, query, search) {
    if (listOn()) { scans.take(search(), query); return; }
    picked.touch();
    windowUsed = performance.now();
    letGoPassed();
    var no = ++lookupNo, at = switches(), since = picked.hand();
    var before = unbooked, find = search();
    lookupCode = query;
    forgetMissed(query);
    unbooked = unbookedAfter(find, before);
    if (!isLocationLabel(query)) lastItem = null;    // now, because a label can be scanned before the answer is here
    clearCard(title);
    scannerIdle.classList.add('d-none');
    scannerResult.classList.remove('d-none');
    document.getElementById('scanner-action-alert').classList.add('d-none');
    find.then(function (found) {
        // Also if the next item was scanned meanwhile, otherwise it is booked on the client of before
        if (found && found.displayName && !scans && no !== lookupNo) { missed(t('Not taken. Scan it again.')); return; }
        if (found && found.displayName) { takeClient(found, no, before, since, query); return; }
        if (no !== lookupNo && at !== switches()) { scans.switchedAway(query || found && (found.sku || found.name)); return; }
        if (no !== lookupNo) { if (!found || !found.id) missed(found && found.length ? t('Several matches. Scan it again.') : t('No item found.')); return; }
        if (found && found.contents) { showLocation(found); return; }
        if (found && found.id) { loadItemStatus(found); return; }
        if (found && found.length) showPickDialog(found, query, before);
        else showNotFound(query);
        if (!listed.location) lastItem = null;
    }).catch(function (msg) {
        if (no !== lookupNo) { missed(msg); return; }
        lastItem = null;
        clearCard('');
        showActionAlert(msg);
    });

    // Not if the same code was looked up again meanwhile, which says what it is
    function missed(msg) { if (query && query !== lookupCode) nameMissed(query, msg); }
}

function searchByName(query, code) {
    currentScannedSku = null;
    lookUp(t('Searching…'), query, function () {
        // A scanned customer number works in this mode too, and a serial number, which stands for its piece (#10)
        return apiGet('/api/scan?code=' + encodeURIComponent(query)).then(function (found) {
            return found.client || found.items.some(function (item) { return item.unit; }) ? findItems(query) : findItemsByName(query, !code);
        });
    });
}

function showNotFound(query) {
    pendingAddQuery = query || '';
    clearCard(t('Item not found'));
    document.getElementById('not-found').classList.remove('d-none');
}

function showLocation(location) {
    clearCard('');
    var box = document.getElementById('scan-location');
    box.classList.remove('d-none');
    var item = lastItem, no = lookupNo, mine = unbooked;
    showLocationCard(box, location, item,
        { title: 'fw-bold fs-5', move: 'btn il-btn il-btn-go w-100', row: 'btn il-btn text-start' },
        {
            open: lookupById, scans: scans,
            moved: function (message) {
                _scannerDidAction = true;
                showActionAlert(message || t('{0} moved to {1}.', scanPieces.title(item), location.name), 'success');
                if (lastItem === item) lastItem = null;
                if (unbooked === mine) unbooked = nothingUnbooked;
                if (no !== lookupNo) return;    // the next item was scanned meanwhile
                findLocation(location.code)
                    .then(function (now) { if (no === lookupNo && now) showLocation(now); })
                    .catch(function () {});
            },
            failed: function (message) { showActionAlert(message || t('Action failed.')); }
        });
}
window.pickListedLocation = function () { if (listed.location) listOn() ? scans.take(Promise.resolve(listed.location), listed.location.name, { chosen: true }) : showLocation(listed.location); };
window.pickListedClient = function () { if (listed.client) listOn() ? scans.take(Promise.resolve(listed.client), listed.client.displayName, { chosen: true }) : takeClient(listed.client, ++lookupNo, listed.before); };

function showPickDialog(results, query, before) {
    pendingAddQuery = query || '';
    clearCard(results[0].similar ? t('Nothing found for "{0}". These items have similar words.', query) : t('Select an item'));
    listed = { location: results.find(function (r) { return r.contents; }), client: results.find(function (r) { return r.displayName; }), before: before, items: results };
    // The label of a location must not become the SKU of a new item. The list takes only items that are there.
    document.getElementById('picker-add-item').classList.toggle('d-none', !window.canManage || isLocationLabel(query) || listOn());
    var picker = document.getElementById('search-results-picker');
    picker.classList.remove('d-none');
    document.getElementById('search-results-list').innerHTML = results.map(function (r) {
        if (r.contents) return '<button type="button" class="btn il-btn text-start" onclick="pickListedLocation()">' +
            '<i class="bi bi-geo-alt"></i><span>' + escHtml(r.name) + '</span></button>';
        if (r.displayName) return '<button type="button" class="btn il-btn text-start" onclick="pickListedClient()">' +
            '<i class="bi bi-person"></i><span>' + escHtml(r.displayName) + '</span></button>';
        return '<button type="button" class="btn il-btn text-start" onclick="lookupById(' + r.id + (r.unit ? ', { id: ' + r.unit.id + ' }' : '') + ')">' +
            '<span>' + escHtml(r.name) + '</span>' + (r.unit ? '<span class="il-pick-say">' + escHtml(serialText(r)) + '</span>' : '') + (r.location ? '<span class="il-pick-say">' + escHtml(placeText(r)) + '</span>' : '') +
            '<span class="il-pick-say ms-auto">' + t('{0} avail', Math.max(0, r.availableQuantity)) + '</span></button>';
    }).join('') + (results.first ? '<p class="small text-muted mt-2 mb-0">' + escHtml(t('These are the first {0} hits. More words narrow the search down.', results.first)) + '</p>' : '');
}

// unit: the piece of the item that was scanned (itemStatus)
window.lookupById = function (id, unit) {
    // A choice in the list of matches goes into the list. Opened for one item: one at a time.
    if (listOn() && modalEl.classList.contains('show')) {
        var chosen = (listed.items || []).find(function (r) { return r.id === id && !r.contents && !r.displayName; });
        scans.take(itemStatus(id, unit), chosen && chosen.name, { chosen: true });
        return;
    }
    var one = !modalEl.classList.contains('show');
    if (one) { resetScanner(); opening(true); }
    bsModal = bsModal || new bootstrap.Modal(modalEl);
    bsModal.show();
    currentScannedSku = null;
    lookUp(t('Loading…'), '', function () { return itemStatus(id, unit); });
    if (one && scans) scans.held();
};

window.lookupBarcode = function (query) {
    if (!query) return;
    currentScannedSku = isLocationLabel(query) ? null : query;
    lookUp(t('Looking up…'), query, function () { return findItems(query); });
};

// After an action: new numbers, but the message stays. A lookup that was started meanwhile wins.
function refreshCurrentItem(no) {
    picked.touch();
    if (!currentItem || no !== lookupNo) return;
    itemStatus(currentItem.id, currentItem.unit)
        .then(function (item) { if (no === lookupNo && item && item.id) loadItemStatus(item); })
        .catch(function () {});
}

// A return was undone, or could not be any more (check-in-undo.js): the card says who has the piece now. The page follows when the window closes
['checkin-undone', 'checkin-not-undone'].forEach(function (name) {
    document.addEventListener(name, function (e) {
        if (!modalEl.classList.contains('show')) return;
        e.preventDefault();
        _scannerDidAction = true;
        if (actionAlert.classList.contains('alert-success')) actionAlert.classList.add('d-none');    // what it says is no longer so
        refreshCurrentItem(lookupNo);
    });
});

var alertTimer = null;
function showActionAlert(msg, type) {
    var el = document.getElementById('scanner-action-alert');
    clearTimeout(alertTimer);
    el.className = 'alert alert-' + (type || 'danger') + ' py-2 px-3 mb-2';
    fillAlert(el, msg);
    // On a card it stays until the next scan or booking: gone by itself it moved the buttons away under the finger
    if (type === 'success' && listOn()) alertTimer = setTimeout(function () { el.classList.add('d-none'); }, 3000);
}

clientField(document.getElementById('checkout-client-input'), document.getElementById('checkout-client-id'), document.getElementById('checkout-client-dd'),
    { failed: function (message) { showActionAlert(message); } });

// ── Scan several (scan-several.js), for those who may book ──────────────────
var listBox = document.getElementById('scan-list-box'), actionAlert = document.getElementById('scanner-action-alert');
var scans = listBox && scanSeveral(listBox,
    { btn: 'btn il-btn', chosen: 'btn il-btn il-btn-go', remove: 'btn il-btn il-btn-sq il-btn-risk',
      input: 'form-control', big: 'btn il-btn il-btn-go w-100 mt-2', close: 'btn il-btn il-btn-sq' },
    {
        alert: showActionAlert, hide: function () { actionAlert.classList.add('d-none'); }, alertBox: actionAlert,
        picked: picked, field: skuInput, active: isOnTop,
        begin: function () { lookupNo++; },
        pick: function (found, query) { scannerResult.classList.remove('d-none'); showPickDialog(found, query, nothingUnbooked); },
        clear: function () { clearCard(''); scannerResult.classList.add('d-none'); },
        openKit: function (kitId) { lookupById(kitId); },
        done: function () { _scannerDidAction = true; if (typeof loadAvailableItems === 'function') loadAvailableItems(); },
        switched: function (on) {
            lookupNo++;
            clearCard('');
            scannerResult.classList.add('d-none');
            actionAlert.classList.add('d-none');
            lookupCode = '';
            forgetMissed();
            lastItem = null;
            unbooked = nothingUnbooked;
            if (!scanning) scannerIdle.classList.remove('d-none');
            document.getElementById('scan-list').classList.toggle('d-none', !on);
            modalEl.classList.toggle('scan-listing', on);
            document.getElementById('scan-for').classList.toggle('d-none', on);    // "Where to" of the list says to whom
            var button = document.getElementById('scan-list-btn');
            button.className = 'btn il-btn w-100 mt-2' + (on ? ' il-btn-go' : '');
            button.setAttribute('aria-pressed', String(on));
            document.getElementById('scan-list-text').textContent = on ? t('One at a time') : t('Scan several');
            document.getElementById('scanner-hint').textContent = on ? t('Hold the labels in front of the camera one after the other. Each counts once while it stays in the picture. For one more piece, take it out of the picture briefly.') : t('Point the camera at the barcode');
        }
    });
function listOn() { return !!scans && scans.on(); }
function switches() { return scans ? scans.switches() : 0; }
// Switched on: a booking left open by an earlier page is shown locked
window.toggleScanList = function () { if (!scans) return; scans.toggle(); if (scans.on()) scans.start(); };
// The scan window opens: as when switched on. Opened for one item: one at a time, the booking is only named (held).
function opening(one) {
    if (!scans) return;
    if (!one) scans.start();
    else scans.one();
}
