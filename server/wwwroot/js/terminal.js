// Terminal - a self-contained, touch-first checkout/consume screen.
// Talks to the same JSON /api/inventory endpoints as the in-app scanner, but with its own
// large-button DOM. Admin and Manager also get a Restock button, Staff do not.
// Its parts come before this file: the card of an item (terminal-item.js) and kits (terminal-kits.js). They use what is declared
// here, so these names are global, and no other script of the page may declare one of them.

var currentItem = null;
var lastItem = null;       // stays after its card is gone, so that a location scanned next can take it
var trail = placeTrail();  // the locations scanned one after the other (box-card.js)
var unbooked = nothingUnbooked;    // the item scanned last if nothing was done with it yet
var cardItem = null;       // the item the fields were filled in for
var listed = {};           // the location and the client in the list of matches, with the item of before
var scanCtl = null;
var videoEl = document.getElementById('term-scan-video');

function $(id) { return document.getElementById(id); }
var esc = window.escHtml;

var alertTimer = null;
function showAlert(msg, type) {
    var el = $('term-alert');
    clearTimeout(alertTimer);
    el.className = 'alert term-card fs-5 py-3 alert-' + (type || 'danger');
    fillAlert(el, msg);
    // On a card it stays until the next scan or booking: gone by itself it moved the buttons away under the finger
    if (type === 'success' && scans.on()) alertTimer = setTimeout(hideAlert, 2500);
}
function hideAlert() { $('term-alert').classList.add('d-none'); }
function hideDone() { if ($('term-alert').classList.contains('alert-success')) hideAlert(); }    // what it says is no longer so

function hideAllCards() {
    listed = {};
    ['term-result', 'term-notfound', 'term-picker', 'term-location'].forEach(function (id) { $(id).classList.add('d-none'); });
}

// ── Search / lookup ───────────────────────────────────────────────
// One omni search box: try an exact SKU match first, then fall back to a name search. What is typed by hand is searched for as in the
// field at the top of the other pages, a code from a scanner or the camera is compared as a whole.
var searchInput = $('term-search-input');
var codeEnded = scanEnds(searchInput), codeInField = null;    // the code in the field that a scanner typed or the camera read
var liveTimer = null;
var lookupNo = 0;    // the answer to an earlier lookup is ignored
var pickNo = 0;      // the lookup the picked client is from
var cameraScan = { no: -1, code: '' };    // the last lookup of a code the camera read, which stopped it

window.termSearch = function () {
    var val = searchInput.value.trim();
    clearTimeout(liveTimer);
    if (!val) return;
    lookUp(findItems(val, codeInField !== val), val);
};

searchInput.addEventListener('keydown', function (e) {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    codeInField = codeEnded(e.timeStamp) ? searchInput.value.trim() : null;
    termSearch();
    searchInput.select();    // the next scan replaces this code
});

// In "Scan several" the list takes the keys of a scanner itself (scan-several.js)
sendScansTo(searchInput, function () { return !document.querySelector('.modal.show') && !scans.on(); });

// Live results as you type: show name/SKU matches in the picker without auto-opening,
// so typing "hyd" surfaces "Hydrogen peroxide" before you finish.
searchInput.addEventListener('input', function () {
    clearTimeout(liveTimer);
    var v = searchInput.value.trim();
    if (v.length < 2) { hideAllCards(); return; }
    liveTimer = setTimeout(function () { liveSearch(v); }, 250);
});

function liveSearch(q) {
    var no = lookupNo;
    searchItems(q, true)
        .then(function (results) {
            // Too late: the box changed or Enter started the real lookup.
            if (no !== lookupNo || searchInput.value.trim() !== q) return;
            lookupNo++;
            currentItem = null;
            if (results && results.length) {
                showPicker(results, null, q);
                // While a label is typed by hand, the item before it is still needed
                if (!/^LOC?\d*$/i.test(q)) { lastItem = null; trail.end(); }
            }
            else { hideAllCards(); }
        })
        .catch(function () {});
}

// Shows what was found: one item, a list to choose from, or "not found".
function lookUp(find, query) {
    if (scans.on()) { scans.take(find, query); return; }
    picked.touch();
    var no = ++lookupNo, at = scans.switches(), since = picked.hand();
    var before = unbooked;
    unbooked = unbookedAfter(find, before);
    // Now, because a label can be scanned before the answer is here
    if (isLocationLabel(query)) trail.scanned(query, find); else { lastItem = null; trail.end(); }
    hideAlert();
    currentItem = null;    // an action that is still being sent must not bring the old card back
    find.then(function (found) {
        // Also if the next item was scanned meanwhile, otherwise it is booked on the client of before
        if (found && found.displayName) { takeClient(found, no, before, since, query); return; }
        if (no !== lookupNo && at !== scans.switches()) { scans.switchedAway(query || found && (found.sku || found.name)); return; }
        if (no !== lookupNo) { if (!found || !found.id && !found.machine) missed(found && found.length && !found[0].similar ? t('Several matches. Scan it again.') : t('No item found.')); return; }
        if (found && found.contents) { showLocation(found); return; }
        if (found && found.machine) { showMachine(found.machine); return; }
        if (found && found.id) { loadItem(found); return; }
        if (found && found.length) showPicker(found, before, query);
        else showNotFound();
        if (!listed.location) lastItem = null;
    }).catch(function (msg) {
        if (no !== lookupNo) { missed(msg); return; }
        hideAllCards();
        lastItem = null;
        showAlert(msg);
    });

    // It could have been the number of the next client, so it must not go unnoticed under the next item
    function missed(msg) { if (query) showAlert(query + ': ' + msg); }
}

// After an action. A lookup that was started meanwhile wins.
function refresh(no) {
    picked.touch();
    if (!currentItem || no !== lookupNo) return;
    itemStatus(currentItem.id, currentItem.unit)
        .then(function (item) { if (no === lookupNo && item && item.id) loadItem(item); })
        .catch(function () {});
}

// After a request without an answer: new numbers, and what was typed stays for another try.
function refreshKeepingTyped(no) {
    if (!currentItem || no !== lookupNo) return;
    var before = currentItem;
    itemStatus(before.id, before.unit)
        .then(function (item) { if (no === lookupNo && samePiece(currentItem, before) && item && item.id) loadItemKeepingTyped(item); })
        .catch(function () {});
}

// ── Rendering ─────────────────────────────────────────────────────
function showNotFound() {
    hideAllCards();
    currentItem = null;
    $('term-notfound').classList.remove('d-none');
}

function showPicker(results, before, query) {
    hideAllCards();
    $('term-picker-title').textContent = results[0].similar ? t('Nothing found for "{0}". These items have similar words.', query) : t('Select an item');
    listed = { location: results.find(function (r) { return r.contents; }), client: results.find(function (r) { return r.displayName; }), before: before, items: results };
    $('term-picker-list').innerHTML = results.map(function (r) {
        if (r.contents) return '<button class="btn btn-outline-secondary term-btn text-start" onclick="termPickLocation()"><i class="bi bi-geo-alt"></i>' +
            '<span class="fw-semibold">' + esc(r.name) + '</span></button>';
        if (r.displayName) return '<button class="btn btn-outline-secondary term-btn text-start" onclick="termPickClient()"><i class="bi bi-person"></i>' +
            '<span class="fw-semibold">' + esc(r.displayName) + '</span></button>';
        if (r.machine) return '<button class="btn btn-outline-secondary term-btn text-start" onclick="termPickMachine(' + r.machine.id + ')"><i class="bi bi-pc-display"></i>' +
            '<span class="fw-semibold">' + esc(r.machine.name) + '</span><span class="text-muted">' + esc(machineSays(r.machine)) + '</span></button>';
        var avail = r.availableQuantity > 0
            ? '<span class="badge bg-success">' + t('{0} avail', r.availableQuantity) + '</span>'
            : '<span class="badge bg-secondary">' + t('{0} avail', 0) + '</span>';
        var tags = (r.tags && r.tags.length && window.tagPillHtml)
            ? '<div class="d-flex flex-wrap gap-1 mt-1">' +
                r.tags.map(function (t) { return window.tagPillHtml(t); }).join('') + '</div>'
            : '';
        return '<button class="btn btn-outline-secondary term-btn text-start" onclick="termPick(' + r.id + (r.unit ? ', { id: ' + r.unit.id + ' }' : '') + ')">' +
            '<span class="fw-semibold">' + esc(r.name) + '</span>' + (r.unit ? '<span>' + esc(serialText(r)) + '</span>' : '') + avail +
            (r.location ? '<span class="text-muted">' + esc(placeText(r)) + '</span>' : '') +
            tags +
            '</button>';
    }).join('') + (results.first ? '<p class="text-muted mb-0">' + esc(t('These are the first {0} hits. More words narrow the search down.', results.first)) + '</p>' : '');
    $('term-picker').classList.remove('d-none');
}
// In the list, a choice the list cannot take now is named like a scanned code. unit: the piece that was scanned (itemStatus)
window.termPick = function (id, unit) {
    var chosen = (listed.items || []).find(function (r) { return r.id === id && !r.contents && !r.displayName; });
    if (scans.on()) scans.take(itemStatus(id, unit), chosen && chosen.name, { chosen: true }); else lookUp(itemStatus(id, unit));
};
window.termPickLocation = function () { if (listed.location) scans.on() ? scans.take(Promise.resolve(listed.location), listed.location.name, { chosen: true }) : showLocation(listed.location); };
window.termPickClient = function () { if (listed.client) scans.on() ? scans.take(Promise.resolve(listed.client), listed.client.displayName, { chosen: true }) : takeClient(listed.client, ++lookupNo, listed.before); };
window.termPickMachine = function (id) {
    var found = (listed.items || []).find(function (r) { return r.machine && r.machine.id === id; });
    if (found) scans.on() ? scans.take(Promise.resolve(found), found.machine.name, { chosen: true }) : lookUp(Promise.resolve(found), found.machine.name);
};

// ── The client everything is booked on ────────────────────────────
var picked = clientPick($('term-for'), {
    button: 'btn btn-link p-0 fs-6', bar: 'mb-0 py-2 px-3 fs-5', ask: 'd-flex gap-2', input: 'form-control term-input', close: 'btn btn-outline-secondary term-btn px-3'
}, {
    changed: function (client) {
        if (client) pickNo = lookupNo;
        if ($('term-kit-alert')) $('term-kit-alert').classList.add('d-none');    // its button books on the client of before
        if (client) { $('term-client-input').value = ''; $('term-client-id').value = ''; $('term-client-dd').classList.add('d-none'); }
        showPicked();
        if (scans && scans.on()) scans.client(client);
    },
    failed: function (message) { showAlert(message); }
});

// The card asks for a name only if nobody is picked
function showPicked() {
    var client = picked.get();
    ['term-client', 'term-kit-client'].forEach(function (id) { if ($(id)) $(id).classList.toggle('d-none', !!client); });
    $('term-checkout-text').textContent = client ? t('Check out to {0}', client.displayName) : t('Check Out');
    if ($('term-kit-text')) $('term-kit-text').textContent = client ? t('Check out to {0}', client.displayName) : t('Check Out Kit');
}

// A customer number was scanned. If an item was scanned just before, it is for this client. Let go of by hand (×) meanwhile: named (#51).
function takeClient(client, no, before, since, code) {
    if (no > pickNo && picked.late(since)) showAlert(t('{0}: ignored, the client was removed.', code || client.displayName), 'warning');
    else if (no > pickNo) { picked.set(client); pickNo = no; }
    if (no !== lookupNo) return;
    hideAllCards();
    currentItem = null;
    before.then(function (item) { if (item && no === lookupNo) bringBack(item); });
}

// A scanner typed a code into the client field of a card. Gives back what takes the client, once found: kept like one scanned into the
// search field, and as there (takeClient) not over a client that was scanned later or changed by hand meanwhile.
function scanIntoField() {
    var no = lookupNo, since = picked.hand();
    hideAlert();
    return function (client) {
        if (no < pickNo) return;
        if (picked.late(since)) { showAlert(t('{0}: ignored, the client was removed.', client.number), 'warning'); return; }
        picked.set(client);
        pickNo = no;
    };
}

function bringBack(item) {
    unbooked = Promise.resolve(item);
    if (cardItem !== item) { loadItem(item); return; }
    loadItemKeepingTyped(item);
}

// What was already typed for the item stays
function loadItemKeepingTyped(item) {
    var typed = ['term-client-input', 'term-client-id', 'term-co-qty', 'term-co-job', 'term-adjust-qty', 'term-adjust-job', 'term-kit-co-qty', 'term-kit-job']
        .filter($).map(function (id) { return [id, $(id).value]; });
    loadItem(item);
    typed.forEach(function (field) { if ($(field[0])) $(field[0]).value = field[1]; });
}

function showLocation(location) {
    var no = lookupNo;
    trail.show(location, function (box) { if (no === lookupNo) drawLocation(location, box); });
}
// before: the location scanned directly before this one, or null (box-card.js)
function drawLocation(location, before) {
    hideAllCards();
    $('term-location').classList.remove('d-none');
    var item = lastItem, no = lookupNo, mine = unbooked;
    showLocationCard($('term-location-box'), location, item,
        { title: 'fw-bold fs-3 lh-sm', move: 'btn btn-primary term-btn term-btn-lg w-100', second: 'btn btn-outline-primary term-btn term-btn-lg w-100', row: 'btn btn-outline-secondary term-btn text-start' },
        {
            open: termPick, scans: scans, box: before,
            openBox: function (inner) { trail.end(); lookUp(findLocation(inner.code), inner.code); },
            sending: function () { trail.used(location); },
            moved: function (message) {
                if (lastItem === item) lastItem = null;
                if (unbooked === mine) unbooked = nothingUnbooked;
                trail.changed();
                done(message || t('{0} moved to {1}.', scanPieces.title(item), location.name));
            },
            boxMoved: done,
            failed: function (message) { showAlert(message || t('Action failed.')); }
        });
    // Said, and the card is drawn with what is there now
    function done(message) {
        showAlert(message, 'success');
        if (no !== lookupNo) return;    // the next item was scanned meanwhile
        findLocation(location.code)
            .then(function (now) { if (no === lookupNo && now) showLocation(now); })
            .catch(function () {});
    }
}

window.termReset = function () {
    clearTimeout(liveTimer);
    lookupNo++;
    hideAllCards();
    hideAlert();
    currentItem = lastItem = null;
    trail.end();
    unbooked = nothingUnbooked;
    searchInput.value = '';
    searchInput.focus();
};

window.termStep = function (id, delta) {
    var el = $(id);
    var v = (parseInt(el.value) || 1) + delta;
    if (v < 1) v = 1;
    el.value = v;
};

// ── Actions ───────────────────────────────────────────────────────
function apiPost(url, body, btn) {
    if (btn) btn.disabled = true;
    var before = unbooked, no = lookupNo;
    unbooked = nothingUnbooked;    // now, because the next client can be scanned before the answer is here
    return apiSend(url, body).catch(function (msg) {
        if (no === lookupNo) unbooked = before;
        if (msg === noAnswer()) refreshKeepingTyped(no);    // it may have been booked: the card shows what is true now
        throw msg;
    }).finally(function () { if (btn) btn.disabled = false; });
}

window.termCheckout = function () {
    if (!currentItem) return;
    var client = picked.get();
    var name = client ? client.displayName : $('term-client-input').value.trim();
    var clientId = client ? client.id : parseInt($('term-client-id').value) || null;
    var qty = parseInt($('term-co-qty').value) || 1;
    if (!name) { showAlert(t('Enter a borrower name first.'), 'warning'); $('term-client-input').focus(); return; }
    var no = lookupNo;
    var sent = { itemId: currentItem.id, checkedOutBy: name, clientId: clientId, quantity: qty, notes: null, jobNumber: jobNumberFrom('term-co-job') };
    if (currentItem.unit) Object.assign(sent, { unitId: currentItem.unit.id, recordId: saidThere($('term-reusable')) });
    apiPost('/api/inventory/checkout', sent, $('term-checkout-btn'))
        .then(function (r) { return r.json(); })
        .then(function (record) { if (no === lookupNo) clearJobNumber('term-co-job'); showAlert(t('Checked out to {0}.', record.checkedOutBy), 'success'); refresh(no); })
        .catch(function (msg) { showAlert(msg || t('Check out failed.')); });
};

// The buttons of the card of a piece (unit-card.js) are off until it is shown again
function bookOne(url, body) {
    var buttons = $('term-reusable').querySelectorAll('[data-act]');
    buttons.forEach(function (b) { b.disabled = true; });
    return apiPost(url, body).catch(function (msg) { buttons.forEach(function (b) { b.disabled = false; }); throw msg; });
}

// unitId: the piece that came back, when the record does not name it yet (#10). The return of a piece can be undone (check-in-undo.js)
// A part comes out of its machine with the same button (parts-card.js); how many is asked below its row. The item is that of the card:
// it can still be pressed while the next code is looked up, and then there is no currentItem
window.termCheckin = function (recordId, check, unitId) {
    var no = lookupNo, item = cardItem, sent = { recordId: recordId, notes: null }, part = installedRecord(item, recordId);
    if (part && !unitId) return takeOut(part, {
        at: document.querySelector('#term-active-list [data-record="' + recordId + '"]'), look: { go: 'btn btn-primary term-btn px-3', btn: 'btn btn-outline-secondary term-btn px-3' },
        book: function (url, body) {
            return bookOne(url, body).then(function () { showAlert(t('Taken out.'), 'success'); refresh(no); }).catch(function (msg) { showAlert(msg || t('Action failed.')); });
        }
    });
    if (unitId) sent.unitId = unitId;
    bookOne('/api/inventory/checkin', sent)
        .then(function (r) { return r.json(); })
        .then(function (record) {
            showAlert(part ? t('Taken out.') : check ? t('Back in stock.') : t('Checked in.'), 'success');
            refresh(no);
            if (record.unit) offerPieceUndo(record, item.name, check, !!unitId);
        })
        .catch(function (msg) { showAlert(msg || t('Check in failed.')); });
};
// Undone, or too late for it: the card says who has the piece now. By then it can be that of the next item, with something typed
['checkin-undone', 'checkin-not-undone'].forEach(function (name) {
    document.addEventListener(name, function (e) { e.preventDefault(); hideDone(); refreshKeepingTyped(lookupNo); });
});

// For Admin and Manager, on the card of a piece: it turned up, or it is the one that was lost without its number
function termOnPiece(url, body, said) {
    var no = lookupNo;
    bookOne(url, body).then(function () { showAlert(said, 'success'); refresh(no); }).catch(function (msg) { showAlert(msg || t('Action failed.')); });
}

window.termConsume = function () {
    if (!currentItem) return;
    if (picked.expired()) { showAlert(t('The client was released because nothing was scanned for 10 minutes. Nothing was booked.'), 'warning'); return; }
    var qty = parseInt($('term-adjust-qty').value) || 1;
    var client = picked.get(), no = lookupNo;
    apiPost('/api/inventory/consume', { itemId: currentItem.id, quantity: qty, notes: null, jobNumber: jobNumberFrom('term-adjust-job'), clientId: client && client.id }, $('term-consume-btn'))
        .then(function () { if (no === lookupNo) clearJobNumber('term-adjust-job'); showAlert(consumedText(qty, client), 'success'); refresh(no); })
        .catch(function (msg) { showAlert(msg || t('Consume failed.')); });
};

window.termRestock = function () {
    if (!currentItem || !$('term-restock-btn')) return;
    var qty = parseInt($('term-adjust-qty').value) || 1;
    clearJobNumber('term-adjust-job');
    var no = lookupNo;
    apiPost('/api/inventory/restock', { itemId: currentItem.id, quantity: qty, notes: null }, $('term-restock-btn'))
        .then(function () { showAlert(tn(qty, 'Restocked {0} unit.', 'Restocked {0} units.'), 'success'); refresh(no); })
        .catch(function (msg) { showAlert(msg || t('Restock failed.')); });
};

clientField($('term-client-input'), $('term-client-id'), $('term-client-dd'), { scan: scanIntoField, failed: function (message) { showAlert(message); } });

// ── Scan several (scan-several.js) ────────────────────────────────
// Everything scanned goes into one list instead of onto the card, in the order it was scanned.
var scans = scanSeveral($('term-list-box'),
    { btn: 'btn btn-outline-primary term-btn', chosen: 'btn btn-primary term-btn', remove: 'btn btn-outline-danger term-btn px-3',
      input: 'form-control term-input', big: 'btn btn-primary term-btn term-btn-lg w-100 mt-2', close: 'btn btn-outline-secondary term-btn px-3' },
    {
        alert: showAlert, hide: hideAlert, alertBox: $('term-alert'), picked: picked, field: searchInput,
        active: function () { return !document.querySelector('.modal.show'); },
        begin: function () { lookupNo++; },
        pick: function (found, query) { showPicker(found, null, query); }, clear: hideAllCards,
        openKit: function (kitId) { lookUp(itemStatus(kitId)); },
        switched: function (on) {
            lookupNo++;
            hideAllCards();
            hideAlert();
            currentItem = lastItem = null;
            trail.end();
            unbooked = nothingUnbooked;
            $('term-list').classList.toggle('d-none', !on);
            $('term-for').classList.toggle('d-none', on);    // "Where to" of the list says to whom, only once on the screen
            $('term-app').classList.toggle('term-listing', on);
            $('term-list-btn').className = 'btn term-btn w-100 mt-2 ' + (on ? 'btn-primary' : 'btn-outline-primary');
            $('term-list-btn').setAttribute('aria-pressed', String(on));
            $('term-list-text').textContent = on ? t('One at a time') : t('Scan several');
        }
    });
window.termToggleList = scans.toggle;
scans.start();

// ── Camera scanning ───────────────────────────────────────────────
// ignored: a code in front of the camera that was read already (showPiece, terminal-item.js)
window.termStartScan = function (ignored) {
    if (!window.isSecureContext) { showAlert(t('Camera needs HTTPS. Type the SKU instead.'), 'warning'); return; }
    // The scan button stays visible at all times, so guard against starting a second
    // camera session if one is already running.
    if (scanCtl) return;
    $('term-scan-wrap').classList.remove('d-none');
    $('term-app').classList.add('term-camera');
    scanCtl = BarcodeScanner.scanFromVideo(videoEl, {
        // In the list the camera stays on: one label after the other, each counted once while it is in the picture
        continuous: scans.on, ignore: ignored,
        onResult: function (text, picture, near, format, counted) {
            if (scans.on()) { scans.camera(text, picture, near, format, counted); return; }
            termStopScan();
            searchInput.value = text;
            codeInField = searchInput.value.trim();    // as termSearch reads it: the field drops line breaks
            termSearch();
            cameraScan = { no: lookupNo, code: text };
        },
        onError: function (err) {
            termStopScan();
            showAlert(t('Camera unavailable: {0}', err.message || err), 'warning');
        }
    });
};

window.termStopScan = function () {
    if (scanCtl) { scanCtl.stop(); scanCtl = null; }
    if (videoEl.srcObject) {
        videoEl.srcObject.getTracks().forEach(function (t) { t.stop(); });
        videoEl.srcObject = null;
    }
    // The camera button lives next to the search box and is always available,
    // so we only need to close the live-camera card here.
    $('term-scan-wrap').classList.add('d-none');
    $('term-app').classList.remove('term-camera');
};

// ── Theme toggle ──────────────────────────────────────────────────
window.termToggleTheme = function () {
    var cur = document.documentElement.getAttribute('data-bs-theme') === 'dark' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-bs-theme', cur);
    localStorage.setItem('it-theme', cur);
    syncThemeIcon();
};
function syncThemeIcon() {
    var dark = document.documentElement.getAttribute('data-bs-theme') === 'dark';
    var ic = $('term-theme-icon');
    if (ic) ic.className = dark ? 'bi bi-sun' : 'bi bi-moon';
}
syncThemeIcon();
