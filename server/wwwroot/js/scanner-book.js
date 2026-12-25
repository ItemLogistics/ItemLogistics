// What is booked on the card of the scan window: hand out, check in, lost, use and restock. What it books on is in
// scanner.js, which comes after this file: here are only functions.

function setBtn(id, loading) {
    var btn = document.getElementById(id);
    if (!btn) return;
    btn.disabled = loading;
}

function book(url, body) {
    var before = unbooked, no = lookupNo;
    unbooked = nothingUnbooked;    // now, because the next client can be scanned before the answer is here
    return apiSend(url, body).catch(function (msg) {
        if (no === lookupNo) unbooked = before;
        if (msg === noAnswer()) refreshCurrentItem(no);    // it may have been booked: the card shows what is true now
        throw msg;
    });
}

window.doCheckout = function () {
    if (!currentItem) return;
    var client   = picked.get();
    var name     = client ? client.displayName : document.getElementById('checkout-client-input').value.trim();
    var clientId = client ? client.id : parseInt(document.getElementById('checkout-client-id').value) || null;
    var qty      = parseInt(document.getElementById('action-qty').value) || 1;
    var notes    = document.getElementById('action-notes').value.trim() || null;
    var nameErr  = document.getElementById('checkout-client-err');
    if (!name) { nameErr.classList.remove('d-none'); document.getElementById('checkout-client-input').focus(); return; }
    nameErr.classList.add('d-none');
    setBtn('btn-checkout', true);
    var no = lookupNo;
    var sent = { itemId: currentItem.id, checkedOutBy: name, clientId: clientId, quantity: qty, notes: notes, jobNumber: jobNumberFrom('action-job') };
    if (currentItem.unit) Object.assign(sent, { unitId: currentItem.unit.id, recordId: saidThere(document.getElementById('reusable-actions')) });
    book('/api/inventory/checkout', sent)
        .then(function () {
            if (no === lookupNo) {
                document.getElementById('checkout-client-input').value = '';
                document.getElementById('checkout-client-id').value = '';
                document.getElementById('checkout-client-dd').classList.add('d-none');
                clearJobNumber('action-job');
            }
            showActionAlert(client ? t('Checked out to {0}.', name) : t('Checked out successfully.'), 'success');
            _scannerDidAction = true;
            if (typeof loadAvailableItems === 'function') loadAvailableItems();
            refreshCurrentItem(no);
        })
        .catch(function (msg) { showActionAlert(msg || t('Check out failed.')); })
        .finally(function () { setBtn('btn-checkout', false); });
};

// Books on one record, with the buttons of the records and of the card of a piece (unit-card.js) off until the answer is there
function bookOne(url, body, said, failed) {
    var no = lookupNo, buttons = document.querySelectorAll('#checkout-list button, #reusable-actions [data-act]');
    buttons.forEach(function (b) { b.disabled = true; });
    return book(url, body)
        .then(function (answer) {
            showActionAlert(said, 'success');
            _scannerDidAction = true;
            if (typeof loadAvailableItems === 'function') loadAvailableItems();
            refreshCurrentItem(no);
            return answer.json().catch(function () { return null; });
        })
        .catch(function (msg) {
            buttons.forEach(function (b) { b.disabled = false; });
            showActionAlert(typeof msg === 'string' && msg || failed);
            return null;
        });
}

// unitId: the piece that came back, when the record does not name it yet (#10). The return of a piece can be undone (check-in-undo.js)
// A part comes out of its machine with the same button (parts-card.js); how many is asked below its row
window.doCheckin = function (recordId, check, unitId) {
    var item = currentItem, sent = { recordId: recordId, notes: null }, part = installedRecord(item, recordId);
    if (part && !unitId) return takeOut(part, {
        at: document.querySelector('#checkout-list [data-record="' + recordId + '"]'), look: { go: 'btn il-btn il-btn-go', btn: 'btn il-btn' },
        book: function (url, body) { return bookOne(url, body, t('Taken out.'), t('Action failed.')); }
    });
    if (unitId) sent.unitId = unitId;
    return bookOne('/api/inventory/checkin', sent, part ? t('Taken out.') : check ? t('Back in stock.') : t('Checked in successfully.'), t('Check in failed.'))
        .then(function (record) { if (record && record.unit) offerPieceUndo(record, item.name, check, !!unitId); });
};

window.doMarkLost = function (recordId) {
    if (!confirm(t('Mark this item as lost?'))) return;
    bookOne('/api/inventory/lost', { recordId: recordId, notes: null }, t('Item marked as lost.'), t('Action failed.'));
};

// For Admin and Manager, on the card of a piece: it turned up, or it is the one that was lost without its number
function doMarkFound(recordId) { bookOne('/api/inventory/found', { recordId: recordId, notes: null }, t('Marked as found.'), t('Action failed.')); }
function doLinkPiece(recordId, unitId) { bookOne('/api/inventory/units/link', { id: unitId, recordId: recordId }, t('Changes saved.'), t('Action failed.')); }

window.doConsume = function () {
    if (!currentItem) return;
    if (picked.expired()) { showActionAlert(t('The client was released because nothing was scanned for 10 minutes. Nothing was booked.'), 'warning'); return; }
    var qty   = parseInt(document.getElementById('consume-qty').value) || 1;
    var notes = document.getElementById('consume-notes').value.trim() || null;
    var client = picked.get();
    setBtn('btn-consume', true);
    var no = lookupNo;
    book('/api/inventory/consume', { itemId: currentItem.id, quantity: qty, notes: notes, jobNumber: jobNumberFrom('consume-job'), clientId: client && client.id })
        .then(function () {
            showActionAlert(consumedText(qty, client), 'success');
            _scannerDidAction = true;
            if (typeof loadAvailableItems === 'function') loadAvailableItems();
            refreshCurrentItem(no);
        })
        .catch(function (msg) { showActionAlert(msg || t('Consume failed.')); })
        .finally(function () { setBtn('btn-consume', false); });
};

window.doRestock = function () {
    if (!currentItem) return;
    // Quantity and notes are the fields that "Consume stock" reads too.
    var qty   = parseInt(document.getElementById('consume-qty').value) || 1;
    var notes = document.getElementById('consume-notes').value.trim() || null;
    setBtn('btn-restock', true);
    var no = lookupNo;
    clearJobNumber('consume-job');
    book('/api/inventory/restock', { itemId: currentItem.id, quantity: qty, notes: notes })
        .then(function () {
            showActionAlert(tn(qty, 'Restocked {0} unit.', 'Restocked {0} units.'), 'success');
            _scannerDidAction = true;
            if (typeof loadAvailableItems === 'function') loadAvailableItems();
            refreshCurrentItem(no);
        })
        .catch(function (msg) { showActionAlert(msg || t('Restock failed.')); })
        .finally(function () { setBtn('btn-restock', false); });
};
